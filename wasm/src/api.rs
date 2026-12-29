//! The interface between the windows and the storage. It has the form of HTTP, with routes, status codes and JSON, but no
//! request leaves the browser: the page hands them to the worker this code runs in.

use std::{
    collections::HashMap,
    io::{Cursor, Read},
    sync::{
        Arc, Mutex, PoisonError, RwLock,
        atomic::{AtomicU32, AtomicU64, Ordering},
    },
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{
    chess,
    engine::{Budget, Definition},
    level::Pool,
    list::List,
    pgn::{self, Broken},
    pitfalls::{self, Memory},
    report,
    rt::{self, Socket},
    store::{Filter, Inserted, Recent, Skip, Store, StoreError},
};

/// Id of the database with the fetched games of other people's accounts.
pub const ONLINE: &str = "online";

/// Games of one transaction.
const BATCH: usize = 1000;
/// Engines at the same time.
const SEATS: u16 = 16;
const MAX_REPORTED_ERRORS: usize = 200;

#[derive(Clone)]
pub struct App {
    pub inner: Arc<Inner>,
}

pub struct Inner {
    pub mine: Store,
    /// Games of other people's accounts, one folder per account. They never count as the user's own.
    pub online: Option<Store>,
    references: RwLock<Vec<Reference>>,
    pub engines: Vec<Definition>,
    pub openings: HashMap<i64, Opening>,
    pub budget: Budget,
    /// How many Stockfish engines work together on a list of positions.
    pub workers: usize,
    pub pool: Arc<Pool>,
    pub memory: Arc<Memory>,
    /// Lists over several databases. Those of one are kept by its store.
    pub lists: Recent<List>,
    jobs: Mutex<HashMap<u32, Arc<Job>>>,
    next_job: AtomicU32,
}

#[derive(Clone)]
pub struct Reference {
    pub id: String,
    pub name: String,
    pub games: i64,
    pub store: Store,
}

#[derive(Clone, Serialize)]
pub struct Opening {
    pub eco: String,
    pub name: String,
    /// The shortest known way there, as PGN movetext.
    #[serde(skip)]
    pub moves: String,
}

#[derive(Default)]
struct Job {
    total: AtomicU64,
    read: AtomicU64,
    state: Mutex<Progress>,
}

#[derive(Default, Clone, Serialize)]
struct Progress {
    imported: u64,
    duplicates: u64,
    failed: u64,
    errors: Vec<JobError>,
    done: bool,
    message: Option<String>,
}

#[derive(Clone, Serialize)]
struct JobError {
    game: u64,
    label: String,
    reason: String,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Error responses are JSON with a readable message; what went wrong inside also goes to the console of the browser.
pub struct Failure(pub StatusCode, pub String);

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl From<StoreError> for Failure {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::NotFound => Self(StatusCode::NOT_FOUND, e.to_string()),
            StoreError::Invalid(_) | StoreError::Chess(chess::ChessError::Fen(_)) => Self(StatusCode::BAD_REQUEST, e.to_string()),
            _ => {
                rt::warn(&format!("request failed: {e}"));
                Self(StatusCode::INTERNAL_SERVER_ERROR, format!("internal error: {e}"))
            }
        }
    }
}

impl From<std::io::Error> for Failure {
    fn from(e: std::io::Error) -> Self {
        StoreError::from(e).into()
    }
}

pub fn bad(message: &str) -> Failure {
    Failure(StatusCode::BAD_REQUEST, message.into())
}

pub type Reply<T> = Result<T, Failure>;

/// Work with the database. It has a thread of its own already: that of the worker.
#[allow(clippy::unused_async)]
pub async fn blocking<T>(work: impl FnOnce() -> Result<T, StoreError>) -> Reply<T> {
    Ok(work()?)
}

impl App {
    pub fn new(
        mine: Store,
        references: Vec<Reference>,
        engines: Vec<Definition>,
        openings: HashMap<i64, Opening>,
        workers: usize,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                mine,
                online: None,
                references: RwLock::new(references),
                engines,
                openings,
                budget: Budget::new(SEATS),
                workers: workers.max(1),
                pool: Arc::default(),
                memory: Arc::default(),
                lists: Recent::default(),
                jobs: Mutex::default(),
                next_job: AtomicU32::new(1),
            }),
        }
    }

    /// Adds the database for the accounts of other people. Only before the first clone of the app.
    pub fn with_online(mut self, store: Store) -> Self {
        if let Some(inner) = Arc::get_mut(&mut self.inner) {
            inner.online = Some(store);
        }
        self
    }

    /// The reference databases that are there. They are downloaded while the program already runs.
    pub fn references(&self) -> Vec<Reference> {
        self.inner.references.read().unwrap_or_else(PoisonError::into_inner).clone()
    }

    pub fn add_reference(&self, reference: Reference) {
        let mut all = self.inner.references.write().unwrap_or_else(PoisonError::into_inner);
        all.retain(|r| r.id != reference.id);
        all.push(reference);
        all.sort_by(|a, b| a.id.cmp(&b.id));
    }

    pub fn store(&self, source: &str) -> Reply<Store> {
        let found = match source {
            "mine" => Some(&self.inner.mine),
            ONLINE => self.inner.online.as_ref(),
            _ => None,
        };
        let reference = || self.references().into_iter().find(|r| r.id == source).map(|r| r.store);
        found.cloned().or_else(reference).ok_or_else(|| Failure(StatusCode::NOT_FOUND, "unknown database".into()))
    }

    /// The two databases that take games. Reference databases never change.
    fn writable(&self, source: &str) -> Reply<Store> {
        let store = self.store(source)?;
        if matches!(source, "mine" | ONLINE) { Ok(store) } else { Err(bad("this database is read-only")) }
    }

    pub fn router(self) -> Router {
        Router::new()
            .route("/health", get(async || Json(json!({ "name": "lucena", "version": env!("CARGO_PKG_VERSION") }))))
            .route("/sources", get(sources))
            .route("/collections", get(collections).post(create_collection))
            .route("/collections/{id}", put(rename_collection).delete(delete_collection))
            .route("/games", post(create_game))
            .route("/games/{id}", put(replace_game))
            .route("/games/delete", post(delete_games))
            .route("/games/move", post(move_games))
            .route("/games/{source}/{id}/pgn", get(game_pgn))
            .route("/jobs/{id}", get(job))
            .route("/explorer", get(explorer))
            .route("/opening", get(opening))
            .route("/openings", get(openings))
            .route("/settings/{key}", get(setting).put(set_setting))
            .route("/engines", get(engines))
            .merge(crate::atlas::routes())
            .merge(crate::book::routes())
            .merge(crate::events::routes())
            .merge(crate::games::routes())
            .merge(crate::level::routes())
            .merge(crate::player::routes())
            .merge(crate::report::routes())
            .merge(crate::sync::routes())
            .merge(crate::training::routes())
            .fallback(async || Failure(StatusCode::NOT_FOUND, "no such endpoint".into()))
            .with_state(self)
    }

    /// A conversation about work that takes a while. It lasts until one side drops its end.
    pub async fn session(self, path: &str, socket: Socket) {
        match path {
            "/report/session" => report::session(self, socket).await,
            "/pitfalls/session" => pitfalls::session(self, socket).await,
            "/pitfalls/repertoire" => pitfalls::repertoire::session(self, socket).await,
            _ => rt::warn(&format!("no such session: {path}")),
        }
    }

    /// Checks an import and gives its number, and the work that is left to do.
    pub fn import<R: Read>(&self, q: ImportQuery, size: u64, mut file: R) -> Reply<(u32, impl Future<Output = ()> + use<R>)> {
        let store = self.writable(&q.source)?;
        if !store.collections()?.iter().any(|c| c.id == q.collection) {
            return Err(Failure(StatusCode::NOT_FOUND, "unknown database".into()));
        }
        let mut begin = Vec::new();
        file.by_ref().take(8).read_to_end(&mut begin)?;
        if [&b"PK\x03\x04"[..], b"\x28\xb5\x2f\xfd", b"\x1f\x8b", b"7z\xbc\xaf", b"BZh"].iter().any(|m| begin.starts_with(m)) {
            return Err(bad("this file is compressed, please unpack it first"));
        }
        let id = self.inner.next_job.fetch_add(1, Ordering::Relaxed);
        let job = Arc::new(Job::default());
        job.total.store(size, Ordering::Relaxed);
        {
            let mut jobs = lock(&self.inner.jobs);
            jobs.retain(|old, j| *old + 50 > id || !lock(&j.state).done);
            jobs.insert(id, job.clone());
        }
        let skip = match (q.keep_duplicates, q.source.as_str()) {
            (true, _) => Skip::Nothing,
            // Two accounts that played each other both need the game, or one of them would lack it.
            (false, ONLINE) => Skip::InFolder,
            (false, _) => Skip::Anywhere,
        };
        let app = self.clone();
        let work = async move {
            let file = Counting { file: Cursor::new(begin).chain(file), job: &job };
            let result = run_import(&app.inner.openings, &store, file, q.collection, skip, &job).await;
            let mut state = lock(&job.state);
            if let Err(e) = result {
                rt::warn(&format!("import failed: {e}"));
                state.message = Some("the import stopped, games up to this point were kept".into());
            }
            state.done = true;
        };
        Ok((id, work))
    }
}

async fn sources(State(app): State<App>) -> Reply<impl IntoResponse> {
    let mut list: Vec<_> = app.references().iter().map(|r| json!({ "id": r.id, "name": r.name, "games": r.games })).collect();
    if let Some(store) = app.inner.online.clone() {
        let games: i64 = blocking(move || store.collections()).await?.iter().map(|c| c.games).sum();
        // An empty database would only be one more name in every list.
        if games > 0 {
            list.push(json!({ "id": ONLINE, "name": "Online", "games": games }));
        }
    }
    Ok(Json(list))
}

/// Which of the two writable databases is meant.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    #[serde(default = "mine")]
    source: String,
}

async fn collections(State(app): State<App>, Query(q): Query<Target>) -> Reply<impl IntoResponse> {
    let store = app.writable(&q.source)?;
    Ok(Json(blocking(move || store.collections()).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CollectionBody {
    name: String,
    #[serde(default)]
    parent: Option<i64>,
}

async fn create_collection(
    State(app): State<App>,
    Query(q): Query<Target>,
    Json(body): Json<CollectionBody>,
) -> Reply<impl IntoResponse> {
    let store = app.writable(&q.source)?;
    let id = blocking(move || store.create_collection(&body.name, body.parent)).await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

async fn rename_collection(State(app): State<App>, Path(id): Path<i64>, Json(body): Json<CollectionBody>) -> Reply<StatusCode> {
    let store = app.inner.mine.clone();
    blocking(move || store.rename_collection(id, &body.name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_collection(State(app): State<App>, Path(id): Path<i64>, Query(q): Query<Target>) -> Reply<StatusCode> {
    let store = app.writable(&q.source)?;
    blocking(move || store.delete_collection(id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn mine() -> String {
    "mine".into()
}

pub fn filter(text: Option<&str>) -> Reply<Filter> {
    text.map_or(Ok(Filter::default()), |t| serde_json::from_str(t).map_err(|e| bad(&format!("invalid filter: {e}"))))
}

async fn game_pgn(State(app): State<App>, Path((source, id)): Path<(String, i64)>) -> Reply<impl IntoResponse> {
    let store = app.store(&source)?;
    let text = blocking(move || store.pgn(id)).await?;
    Ok(([(header::CONTENT_TYPE, "application/x-chess-pgn; charset=utf-8")], text))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GameBody {
    pgn: String,
    collection: Option<i64>,
}

fn single_game(text: &str) -> Reply<pgn::Game> {
    let mut first = None;
    pgn::read::<_, std::io::Error>(text.as_bytes(), true, |g| {
        first.get_or_insert(g);
        Ok(())
    })?;
    match first {
        Some(Ok(game)) => Ok(game),
        Some(Err(e)) => Err(bad(&e.reason)),
        None => Err(bad("no game found")),
    }
}

async fn create_game(State(app): State<App>, Json(body): Json<GameBody>) -> Reply<impl IntoResponse> {
    let collection = body.collection.ok_or_else(|| bad("collection is missing"))?;
    let mut game = single_game(&body.pgn)?;
    classify(&mut game, &app.inner.openings);
    let store = app.inner.mine.clone();
    let id = blocking(move || store.create_game(collection, &game)).await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

async fn replace_game(State(app): State<App>, Path(id): Path<i64>, Json(body): Json<GameBody>) -> Reply<StatusCode> {
    let game = single_game(&body.pgn)?;
    let store = app.inner.mine.clone();
    blocking(move || store.replace_game(id, &game)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Games without an ECO code get the one of the last position that the opening book knows.
fn classify(game: &mut pgn::Game, openings: &HashMap<i64, Opening>) {
    if game.eco.is_empty()
        && let Some(opening) = game.keys.iter().rev().find_map(|key| openings.get(key))
    {
        game.eco.clone_from(&opening.eco);
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ids {
    ids: Vec<i64>,
    collection: Option<i64>,
}

async fn delete_games(State(app): State<App>, Json(body): Json<Ids>) -> Reply<impl IntoResponse> {
    let store = app.inner.mine.clone();
    let n = blocking(move || store.delete_games(&body.ids)).await?;
    Ok(Json(json!({ "changed": n })))
}

async fn move_games(State(app): State<App>, Json(body): Json<Ids>) -> Reply<impl IntoResponse> {
    let collection = body.collection.ok_or_else(|| bad("collection is missing"))?;
    let store = app.inner.mine.clone();
    let n = blocking(move || store.move_games(&body.ids, collection)).await?;
    Ok(Json(json!({ "changed": n })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportQuery {
    #[serde(default = "mine")]
    source: String,
    collection: i64,
    #[serde(default)]
    keep_duplicates: bool,
}

struct Counting<'a, R> {
    file: R,
    job: &'a Job,
}

impl<R: Read> Read for Counting<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.file.read(buf)?;
        self.job.read.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
}

async fn run_import(
    openings: &HashMap<i64, Opening>,
    store: &Store,
    file: impl Read,
    collection: i64,
    skip: Skip,
    job: &Job,
) -> Result<(), StoreError> {
    let mut batch = Vec::new();
    let commit = |batch: &mut Vec<pgn::Game>| -> Result<(), StoreError> {
        let done = store.insert_unless(skip, collection, batch)?;
        let fresh = done.iter().filter(|d| **d == Inserted::New).count() as u64;
        let mut state = lock(&job.state);
        state.imported += fresh;
        state.duplicates += done.len() as u64 - fresh;
        batch.clear();
        Ok(())
    };
    for (number, game) in (1..).zip(pgn::Games::new(file, true)) {
        match game? {
            Ok(mut g) => {
                classify(&mut g, openings);
                batch.push(g);
            }
            Err(Broken { label, reason }) => {
                let mut state = lock(&job.state);
                state.failed += 1;
                if state.errors.len() < MAX_REPORTED_ERRORS {
                    state.errors.push(JobError { game: number, label, reason });
                }
            }
        }
        if batch.len() >= BATCH {
            commit(&mut batch)?;
            // The windows ask how far it is, and want to go on with other things.
            rt::breathe().await;
        }
    }
    commit(&mut batch)
}

async fn job(State(app): State<App>, Path(id): Path<u32>) -> Reply<impl IntoResponse> {
    let job = lock(&app.inner.jobs).get(&id).cloned();
    let job = job.ok_or_else(|| Failure(StatusCode::NOT_FOUND, "unknown import".into()))?;
    let state = lock(&job.state).clone();
    let (read, total) = (job.read.load(Ordering::Relaxed), job.total.load(Ordering::Relaxed));
    let mut out = serde_json::to_value(state).unwrap_or_default();
    out["progress"] = json!(if total == 0 { 1.0 } else { read as f64 / total as f64 });
    Ok(Json(out))
}

#[derive(Deserialize)]
struct ExplorerQuery {
    #[serde(default = "mine")]
    source: String,
    fen: String,
    filter: Option<String>,
}

async fn explorer(State(app): State<App>, Query(q): Query<ExplorerQuery>) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    let filter = filter(q.filter.as_deref())?;
    Ok(Json(blocking(move || store.explorer(&q.fen, &filter)).await?))
}

#[derive(Deserialize)]
struct OpeningQuery {
    fen: String,
}

#[derive(Deserialize)]
struct OpeningSearch {
    query: String,
}

/// Lower case, with punctuation as spaces and without apostrophes: "Queen's" is found by "queens".
fn plain(text: &str) -> String {
    let kept = text.chars().filter(|c| !matches!(c, '\'' | '\u{2019}'));
    kept.map(|c| if c.is_alphanumeric() { c.to_ascii_lowercase() } else { ' ' }).collect()
}

/// Openings whose name or ECO code contains every typed word; short names (the main lines) first.
fn find_openings<'a>(all: impl Iterator<Item = &'a Opening>, query: &str, limit: usize) -> Vec<&'a Opening> {
    let query = plain(query);
    let words: Vec<&str> = query.split_whitespace().take(8).collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut found: Vec<_> = all
        .filter_map(|o| {
            let text = format!("{} {}", plain(&o.eco), plain(&o.name));
            // Words match at their start, so that "dutch" does not find parts of other words.
            let hit = |w: &&str| text.split_whitespace().any(|t| t.starts_with(w));
            words.iter().all(hit).then_some(((o.name.len(), o.moves.len(), &o.name), o))
        })
        .collect();
    found.sort_unstable_by_key(|(rank, _)| *rank);
    found.dedup_by_key(|(_, o)| &o.name);
    found.into_iter().take(limit).map(|(_, o)| o).collect()
}

async fn openings(State(app): State<App>, Query(q): Query<OpeningSearch>) -> impl IntoResponse {
    let found = find_openings(app.inner.openings.values(), &q.query, 12);
    Json(found.iter().map(|o| json!({ "eco": o.eco, "name": o.name, "moves": o.moves })).collect::<Vec<_>>())
}

async fn opening(State(app): State<App>, Query(q): Query<OpeningQuery>) -> Reply<impl IntoResponse> {
    let pos = chess::parse_fen(&q.fen).map_err(StoreError::from)?;
    Ok(Json(app.inner.openings.get(&chess::key(&pos)).cloned()))
}

fn valid_key(key: &str) -> Reply<()> {
    let ok = !key.is_empty() && key.len() <= 64 && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if ok { Ok(()) } else { Err(bad("invalid setting name")) }
}

async fn setting(State(app): State<App>, Path(key): Path<String>) -> Reply<impl IntoResponse> {
    valid_key(&key)?;
    let store = app.inner.mine.clone();
    let value = blocking(move || store.setting(&key)).await?.unwrap_or_else(|| "null".into());
    Ok(([(header::CONTENT_TYPE, "application/json")], value))
}

async fn set_setting(State(app): State<App>, Path(key): Path<String>, Json(value): Json<serde_json::Value>) -> Reply<StatusCode> {
    valid_key(&key)?;
    let store = app.inner.mine.clone();
    blocking(move || store.set_setting(&key, &value.to_string())).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn engines(State(app): State<App>) -> impl IntoResponse {
    let list: Vec<_> = app
        .inner
        .engines
        .iter()
        .map(|e| json!({ "id": e.id, "name": e.name, "family": e.family, "kind": e.kind, "elo": e.elo }))
        .collect();
    Json(list)
}

/// Reads the opening tables (`eco<TAB>name<TAB>pgn`) and indexes them by position.
pub fn read_openings(tables: &[String]) -> HashMap<i64, Opening> {
    let mut out = HashMap::new();
    for line in tables.iter().flat_map(|text| text.lines().skip(1)) {
        let mut fields = line.split('\t');
        let (Some(eco), Some(name), Some(moves)) = (fields.next(), fields.next(), fields.next()) else { continue };
        for game in pgn::Games::new(moves.as_bytes(), false) {
            if let Some(key) = game.ok().and_then(Result::ok).and_then(|g| g.keys.last().copied()) {
                out.insert(key, Opening { eco: eco.into(), name: name.into(), moves: moves.into() });
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    struct Client(App);

    fn client() -> Client {
        let dir = crate::store::temp_dir("api");
        let store = Store::open(&dir.join("db.sqlite")).unwrap();
        crate::classics::seed_supplied(&store);
        let app = App::new(store, vec![], vec![], HashMap::new(), 2);
        Client(app.with_online(Store::open(&dir.join("online.sqlite")).unwrap()))
    }

    impl Client {
        async fn send(&self, method: &str, uri: &str, body: String) -> (StatusCode, String) {
            let request = axum::http::Request::builder().method(method).uri(uri).header("content-type", "application/json");
            let response = self.0.clone().router().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
            let status = response.status();
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            (status, String::from_utf8(bytes.to_vec()).unwrap())
        }

        async fn get(&self, uri: &str) -> serde_json::Value {
            let (status, body) = self.send("GET", uri, String::new()).await;
            assert_eq!(status, 200, "{uri}: {body}");
            serde_json::from_str(&body).unwrap()
        }

        async fn post(&self, uri: &str, body: String) -> (StatusCode, String) {
            self.send("POST", uri, body).await
        }

        async fn import(&self, pgn: &str) -> serde_json::Value {
            self.import_to("collection=1", pgn).await
        }

        /// The status if it is refused, or how it ended.
        async fn try_import(&self, target: &str, pgn: &str) -> Result<serde_json::Value, u16> {
            let uri = format!("/import?{target}").parse().unwrap();
            let Query(q) = Query::<ImportQuery>::try_from_uri(&uri).unwrap();
            let (job, work) = self.0.import(q, pgn.len() as u64, pgn.as_bytes()).map_err(|e| e.0.as_u16())?;
            work.await;
            let state = self.get(&format!("/jobs/{job}")).await;
            assert_eq!((&state["done"], &state["progress"]), (&json!(true), &json!(1.0)));
            Ok(state)
        }

        async fn import_to(&self, target: &str, pgn: &str) -> serde_json::Value {
            self.try_import(target, pgn).await.unwrap()
        }
    }

    #[test]
    fn openings_by_name() {
        let of = |eco: &str, name: &str, moves: &str| Opening { eco: eco.into(), name: name.into(), moves: moves.into() };
        let all = [
            of("B90", "Sicilian Defense: Najdorf Variation", "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6"),
            of("B20", "Sicilian Defense", "1. e4 c5"),
            of("D06", "Queen's Gambit", "1. d4 d5 2. c4"),
            of("D06", "Queen's Gambit", "1. c4 d5 2. d4"),
        ];
        let names = |q: &str| find_openings(all.iter(), q, 5).iter().map(|o| o.name.as_str()).collect::<Vec<_>>();
        assert_eq!(names("sicil"), ["Sicilian Defense", "Sicilian Defense: Najdorf Variation"]);
        assert_eq!(names("najdorf SIC"), ["Sicilian Defense: Najdorf Variation"]);
        assert_eq!(names("b90"), ["Sicilian Defense: Najdorf Variation"]);
        assert_eq!(names("queens gam"), ["Queen's Gambit"], "one entry per name, apostrophe optional");
        assert!(names("  ").is_empty() && names("lian").is_empty());
    }

    #[tokio::test]
    async fn demo_games_are_complete_and_annotated() {
        let c = client();
        let folder = |id: i64| format!("/games?filter={}", format!("{{\"collection\":{id}}}").replace('"', "%22"));
        assert_eq!(c.get(&folder(2)).await["total"], 12);
        assert_eq!(c.get("/games").await["total"], 0, "they are not the user's games");
        let marks = c.get("/collections").await;
        assert_eq!([&marks[0]["sample"], &marks[1]["sample"]], [&json!(false), &json!(true)]);
        let ends: Vec<_> = crate::pgn::read_all(crate::classics::CLASSICS).into_iter().map(|g| g.unwrap()).collect();
        let mates =
            ends.iter().filter(|g| chess::movetext(g.start_fen.as_deref(), &g.moves, &[]).unwrap().ends_with('#')).count();
        assert_eq!(mates, 6);
    }

    #[tokio::test]
    async fn bulk_import_reports_every_outcome() {
        let c = client();
        let mut pgn: String = (0..2500).map(|i| format!("[White \"W{i}\"]\n[Black \"B\"]\n\n1. e4 e5 1-0\n\n")).collect();
        pgn.push_str("[White \"W1\"]\n[Black \"B\"]\n\n1. e4 e5 1-0\n\n[White \"Broken\"]\n[Black \"B\"]\n\n1. e5 *\n");
        let state = c.import(&pgn).await;
        assert_eq!((&state["imported"], &state["duplicates"], &state["failed"]), (&json!(2500), &json!(1), &json!(1)));
        assert_eq!(state["errors"][0]["game"], 2502);
        assert_eq!(state["errors"][0]["label"], "Broken – B");

        let filter = json!({ "filter": { "player": "W24" } }).to_string();
        let (status, text) = c.post("/games/export", filter).await;
        assert_eq!((status.as_u16(), text.matches("[White ").count()), (200, 111));
        assert_eq!(c.post("/games/export", "{}".into()).await.0, 400);
        assert_eq!(c.try_import("collection=1", "PK\u{3}\u{4}zip").await, Err(400));
        assert_eq!(c.try_import("collection=99", "1. e4 *").await, Err(404));
    }

    #[tokio::test]
    async fn games_of_other_accounts_stay_apart_from_the_own_ones() {
        let c = client();
        assert_eq!(c.get("/sources").await, json!([]), "an empty database is not listed");
        let folder = async |name: &str| {
            let (status, body) = c.post("/collections?source=online", json!({ "name": name }).to_string()).await;
            assert_eq!(status, 201, "{body}");
            serde_json::from_str::<serde_json::Value>(&body).unwrap()["id"].as_i64().unwrap()
        };
        let (anna, ben) = (folder("Lichess: anna").await, folder("Lichess: ben").await);
        let pgn = "[White \"anna\"]\n[Black \"ben\"]\n[Date \"2026.01.02\"]\n\n1. e4 e5 1-0\n";
        for _ in 0..2 {
            c.import_to(&format!("source=online&collection={anna}"), pgn).await;
        }
        let both = c.import_to(&format!("source=online&collection={ben}"), pgn).await;
        assert_eq!(both["imported"], 1, "each account has all of its games");
        let folders = c.get("/collections?source=online").await;
        assert_eq!([&folders[0]["games"], &folders[1]["games"]], [&json!(1), &json!(1)]);
        assert_eq!(c.get("/sources").await, json!([{ "id": "online", "name": "Online", "games": 2 }]));

        let own = c.get("/collections").await;
        assert!(own.as_array().unwrap().iter().all(|f| f["name"] != "Lichess: anna"));
        assert_eq!(c.get("/games").await["total"], 0, "none of them is the user's");
        let start = "fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201";
        assert_eq!(c.get(&format!("/explorer?{start}")).await["total"], 0);
        assert_eq!(c.import("[White \"anna\"]\n[Black \"ben\"]\n[Date \"2026.01.02\"]\n\n1. e4 e5 1-0\n").await["imported"], 1);

        assert_eq!(c.get("/games?source=online").await["total"], 2);
        assert_eq!(c.get(&format!("/explorer?source=online&{start}")).await["moves"][0]["san"], "e4");
        let (status, text) = c.send("GET", "/games/online/1/pgn", String::new()).await;
        assert!(status == 200 && text.contains("[White \"anna\"]"), "{text}");
        assert_eq!(c.get("/events?source=online").await["error"], json!(null));

        assert_eq!(c.send("DELETE", &format!("/collections/{anna}?source=online"), String::new()).await.0, 204);
        assert_eq!(c.get("/games?source=online").await["total"], 1);
        assert_eq!(c.get("/games").await["total"], 1);
        assert_eq!(c.get("/collections").await.as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn references_take_no_games() {
        let dir = crate::store::temp_dir("read-only");
        let path = dir.join("r.sqlite");
        let mut builder = crate::store::ReferenceBuilder::create(&path, "Test", 40).unwrap();
        builder.add(&pgn::read_all("1. e4 *").remove(0).unwrap()).unwrap();
        builder.finish().unwrap();
        let reference =
            Reference { id: "test".into(), name: "Test".into(), games: 1, store: Store::open_reference(&path).unwrap() };
        let mine = Store::open(&dir.join("db.sqlite")).unwrap();
        let c = Client(App::new(mine, vec![], vec![], HashMap::new(), 2));
        assert_eq!(c.get("/sources").await, json!([]));
        c.0.add_reference(reference);
        assert_eq!(c.post("/collections?source=test", "{\"name\":\"X\"}".into()).await.0, 400);
        assert_eq!(c.try_import("source=test&collection=1", "1. e4 *").await, Err(400));
        assert_eq!(c.try_import("source=nope&collection=1", "1. e4 *").await, Err(404));
        assert_eq!(c.get("/sources").await.as_array().unwrap().len(), 1, "no online database, no entry");
    }

    #[tokio::test]
    async fn single_games_can_be_saved() {
        let c = client();
        let body = |pgn: &str| json!({ "pgn": pgn, "collection": 1 }).to_string();
        let (status, reply) = c.post("/games", body("[White \"Me\"]\n\n1. e4 {ok} *")).await;
        assert_eq!((status.as_u16(), reply.as_str()), (201, "{\"id\":13}"));
        assert_eq!(c.post("/games", body("1. e5 *")).await.0, 400);
        assert_eq!(c.post("/games", body("")).await.0, 400);
    }

    #[tokio::test]
    async fn games_without_a_code_get_it_from_the_opening_book() {
        let dir = crate::store::temp_dir("eco");
        let store = Store::open(&dir.join("db.sqlite")).unwrap();
        store.create_collection("Mine", None).unwrap();
        let mut openings = HashMap::new();
        for (eco, moves) in [("B00", "1. e4"), ("C40", "1. e4 e5 2. Nf3")] {
            let key = pgn::read_all(moves).remove(0).unwrap().keys.pop().unwrap();
            openings.insert(key, Opening { eco: eco.into(), name: String::new(), moves: moves.into() });
        }
        let c = Client(App::new(store, vec![], vec![], openings, 2));
        c.import("1. e4 e5 2. Sf3 d5 *\n\n[ECO \"C99\"]\n\n1. e4 c5 *\n\n1. d4 *\n").await;
        assert_eq!(c.post("/games", json!({ "pgn": "1. e4 *", "collection": 1 }).to_string()).await.0, 201);
        let page = c.get("/games").await;
        let codes: Vec<_> = page["games"].as_array().unwrap().iter().map(|g| g["eco"].as_str().unwrap()).collect();
        assert_eq!(codes, ["C40", "C99", "", "B00"]);
    }

    /// Takes the database back to version 1, in which only the name marked the folder.
    #[test]
    fn the_demo_folder_of_older_databases_is_recognised() {
        let path = crate::store::temp_dir("demo").join("db.sqlite");
        let store = Store::open(&path).unwrap();
        crate::classics::seed_supplied(&store);
        let back = "DROP INDEX position_end; ALTER TABLE collection DROP COLUMN sample; ALTER TABLE game DROP COLUMN white_key;
                    ALTER TABLE game DROP COLUMN black_key; PRAGMA user_version = 1;";
        store.write(|c| Ok(c.execute_batch(back)?)).unwrap();
        // One of the demo games is enough.
        store.write(|c| Ok(c.execute("DELETE FROM game WHERE id > 1", [])?)).unwrap();
        drop(store);
        let folders = Store::open(&path).unwrap().collections().unwrap();
        assert_eq!(folders.iter().map(|f| (f.games, f.sample)).collect::<Vec<_>>(), [(0, false), (1, true)]);
    }

    #[tokio::test]
    async fn explorer_settings_and_bad_input() {
        let c = client();
        let start = "/explorer?fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201";
        assert_eq!(c.get(start).await["total"], 0);
        let out = c.get(&format!("{start}&filter=%7B%22collection%22%3A2%7D")).await;
        assert_eq!((&out["total"], &out["moves"][0]["san"]), (&json!(11), &json!("e4")));
        assert_eq!(c.send("GET", "/explorer?fen=x", String::new()).await.0, 400);
        assert_eq!(c.send("GET", "/games?filter=%7B%22nope%22%3A1%7D", String::new()).await.0, 400);
        assert_eq!(c.send("GET", "/games?source=other", String::new()).await.0, 404);
        assert_eq!(c.send("PUT", "/settings/layouts", "[1,2]".into()).await.0, 204);
        assert_eq!(c.get("/settings/layouts").await, json!([1, 2]));
        assert_eq!(c.send("PUT", "/settings/Bad%20Key", "1".into()).await.0, 400);
    }
}
