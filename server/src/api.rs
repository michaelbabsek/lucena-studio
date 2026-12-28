//! HTTP and WebSocket interface. Everything is local: only same-origin requests are accepted.

use std::{
    collections::HashMap,
    io::Read,
    path::PathBuf,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicU32, AtomicU64, Ordering},
    },
};

use axum::{
    Json, Router,
    body::Body,
    extract::{
        DefaultBodyLimit, Path, Query, Request, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::{io::AsyncWriteExt, sync::mpsc};
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

use crate::{
    chess,
    engine::{self, Budget, Definition, Kind},
    list::List,
    pgn::{self, Broken},
    store::{Filter, Inserted, Recent, Skip, Store, StoreError},
};

/// Only the hosts for which the user starts a request (masters explorer, account import) are reachable.
/// Engines run in the page as WebAssembly, in workers.
const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; \
connect-src 'self' https://explorer.lichess.org https://lichess.org https://api.chess.com; \
object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/// Id of the database with the fetched games of other people's accounts.
pub const ONLINE: &str = "online";

const MAX_IMPORT: u64 = 8 << 30;
const MAX_REPORTED_ERRORS: usize = 200;

#[derive(Clone)]
pub struct App {
    pub inner: Arc<Inner>,
}

pub struct Inner {
    pub mine: Store,
    /// Games of other people's accounts, one folder per account. They never count as the user's own.
    online: Option<Store>,
    pub references: Vec<Reference>,
    pub engines: Vec<Definition>,
    pub openings: HashMap<i64, Opening>,
    pub budget: Budget,
    /// Lists over several databases. Those of one are kept by its store.
    pub lists: Recent<List>,
    jobs: Mutex<HashMap<u32, Arc<Job>>>,
    next_job: AtomicU32,
    tmp: PathBuf,
}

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

/// Error responses are JSON with a readable message; internals only go to the log.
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
                tracing::error!(error = %e, "request failed");
                Self(StatusCode::INTERNAL_SERVER_ERROR, "internal error, see the server log".into())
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

/// SQLite blocks, so it runs outside the async workers.
pub async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, StoreError> + Send + 'static) -> Reply<T> {
    match tokio::task::spawn_blocking(work).await {
        Ok(out) => Ok(out?),
        Err(e) => {
            tracing::error!(error = %e, "worker failed");
            Err(Failure(StatusCode::INTERNAL_SERVER_ERROR, "internal error, see the server log".into()))
        }
    }
}

impl App {
    pub fn new(
        mine: Store,
        references: Vec<Reference>,
        engines: Vec<Definition>,
        openings: HashMap<i64, Opening>,
        threads: u16,
        tmp: PathBuf,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                mine,
                online: None,
                references,
                engines,
                openings,
                budget: Budget::new(threads, 16),
                lists: Recent::default(),
                jobs: Mutex::default(),
                next_job: AtomicU32::new(1),
                tmp,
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

    pub fn store(&self, source: &str) -> Reply<Store> {
        let found = match source {
            "mine" => Some(&self.inner.mine),
            ONLINE => self.inner.online.as_ref(),
            _ => self.inner.references.iter().find(|r| r.id == source).map(|r| &r.store),
        };
        found.cloned().ok_or_else(|| Failure(StatusCode::NOT_FOUND, "unknown database".into()))
    }

    /// The two databases that take games. Reference databases never change.
    fn writable(&self, source: &str) -> Reply<Store> {
        let store = self.store(source)?;
        if matches!(source, "mine" | ONLINE) { Ok(store) } else { Err(bad("this database is read-only")) }
    }

    pub fn router(self, web: Option<PathBuf>, port: u16) -> Router {
        let api = Router::new()
            .route("/health", get(async || Json(json!({ "name": "lucena", "version": env!("CARGO_PKG_VERSION") }))))
            .route("/sources", get(sources))
            .route("/collections", get(collections).post(create_collection))
            .route("/collections/{id}", put(rename_collection).delete(delete_collection))
            .route("/games", post(create_game))
            .route("/games/{id}", put(replace_game))
            .route("/games/delete", post(delete_games))
            .route("/games/move", post(move_games))
            .route("/games/{source}/{id}/pgn", get(game_pgn))
            .route("/import", post(import).layer(DefaultBodyLimit::disable()))
            .route("/jobs/{id}", get(job))
            .route("/explorer", get(explorer))
            .route("/opening", get(opening))
            .route("/openings", get(openings))
            .route("/settings/{key}", get(setting).put(set_setting))
            .route("/engines", get(engines))
            .route("/engines/{id}/session", get(engine_session))
            .route("/networks/{id}", get(network))
            .merge(crate::atlas::routes())
            .merge(crate::book::routes())
            .merge(crate::events::routes())
            .merge(crate::games::routes())
            .merge(crate::level::routes())
            .merge(crate::pitfalls::routes())
            .merge(crate::player::routes())
            .merge(crate::report::routes())
            .merge(crate::training::routes())
            .fallback(async || Failure(StatusCode::NOT_FOUND, "no such endpoint".into()))
            .with_state(self);
        let mut router = Router::new().nest("/api", api);
        if let Some(dir) = web {
            router = router.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(dir.join("index.html"))));
        }
        let fixed = |name, value| SetResponseHeaderLayer::overriding(name, HeaderValue::from_static(value));
        router
            .layer(middleware::from_fn(move |request: Request, next: Next| guard(port, request, next)))
            .layer(fixed(header::CONTENT_SECURITY_POLICY, CSP))
            .layer(fixed(header::X_CONTENT_TYPE_OPTIONS, "nosniff"))
            .layer(fixed(header::REFERRER_POLICY, "no-referrer"))
            .layer(fixed(header::X_FRAME_OPTIONS, "DENY"))
            // Together they let the page use memory shared between threads, which Stockfish needs.
            .layer(fixed(HeaderName::from_static("cross-origin-opener-policy"), "same-origin"))
            .layer(fixed(HeaderName::from_static("cross-origin-embedder-policy"), "require-corp"))
    }
}

/// Blocks other websites: a foreign Host means DNS rebinding, a foreign Origin means cross-site access.
async fn guard(port: u16, request: Request, next: Next) -> Response {
    let headers = request.headers();
    let text = |name| headers.get(name).and_then(|v: &HeaderValue| v.to_str().ok());
    let hosts = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    let host_ok = text(header::HOST).is_some_and(|h| hosts.iter().any(|own| own == h));
    let safe = matches!(*request.method(), Method::GET | Method::HEAD) && !headers.contains_key(header::UPGRADE);
    let origin_ok = match text(header::ORIGIN) {
        Some(origin) => origin.strip_prefix("http://").is_some_and(|o| hosts.iter().any(|own| own == o)),
        None => safe && !headers.contains_key(header::ORIGIN),
    };
    if !host_ok || !origin_ok {
        return Failure(StatusCode::FORBIDDEN, "only the local app may use this server".into()).into_response();
    }
    let is_asset = request.uri().path().starts_with("/assets/");
    let mut response = next.run(request).await;
    let cache = if is_asset { "public, max-age=31536000, immutable" } else { "no-cache" };
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    response
}

async fn sources(State(app): State<App>) -> Reply<impl IntoResponse> {
    let mut list: Vec<_> = app.inner.references.iter().map(|r| json!({ "id": r.id, "name": r.name, "games": r.games })).collect();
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
struct ImportQuery {
    #[serde(default = "mine")]
    source: String,
    collection: i64,
    #[serde(default)]
    keep_duplicates: bool,
}

/// Stores the upload in a temporary file, then imports it in the background.
async fn import(State(app): State<App>, Query(q): Query<ImportQuery>, body: Body) -> Reply<impl IntoResponse> {
    let store = app.writable(&q.source)?;
    let reader = store.clone();
    let known = blocking(move || reader.collections()).await?;
    if !known.iter().any(|c| c.id == q.collection) {
        return Err(Failure(StatusCode::NOT_FOUND, "unknown database".into()));
    }
    let id = app.inner.next_job.fetch_add(1, Ordering::Relaxed);
    let path = app.inner.tmp.join(format!("import-{}-{id}.pgn", std::process::id()));
    let upload = Upload(path.clone());
    let mut file = tokio::fs::File::create(&path).await?;
    let mut size = 0;
    let mut stream = body.into_data_stream();
    while let Some(chunk) = next_chunk(&mut stream).await {
        let chunk = chunk.map_err(|_| bad("the upload was interrupted"))?;
        if size == 0
            && [&b"PK\x03\x04"[..], b"\x28\xb5\x2f\xfd", b"\x1f\x8b", b"7z\xbc\xaf", b"BZh"].iter().any(|m| chunk.starts_with(m))
        {
            return Err(bad("this file is compressed, please unpack it first"));
        }
        size += chunk.len() as u64;
        if size > MAX_IMPORT {
            return Err(Failure(StatusCode::PAYLOAD_TOO_LARGE, "the file is larger than 8 GB".into()));
        }
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    drop(file);
    let job = Arc::new(Job::default());
    job.total.store(size, Ordering::Relaxed);
    {
        let mut jobs = lock(&app.inner.jobs);
        jobs.retain(|old, j| *old + 50 > id || !lock(&j.state).done);
        jobs.insert(id, job.clone());
    }
    tokio::task::spawn_blocking(move || {
        let skip = match (q.keep_duplicates, q.source.as_str()) {
            (true, _) => Skip::Nothing,
            // Two accounts that played each other both need the game, or one of them would lack it.
            (false, ONLINE) => Skip::InFolder,
            (false, _) => Skip::Anywhere,
        };
        let result = run_import(&app.inner.openings, &store, &upload.0, q.collection, skip, &job);
        let mut state = lock(&job.state);
        if let Err(e) = result {
            tracing::error!(error = %e, "import failed");
            state.message = Some("the import stopped, games up to this point were kept".into());
        }
        state.done = true;
    });
    Ok((StatusCode::ACCEPTED, Json(json!({ "job": id }))))
}

async fn next_chunk(stream: &mut axum::body::BodyDataStream) -> Option<Result<axum::body::Bytes, axum::Error>> {
    std::future::poll_fn(|cx| futures_core::Stream::poll_next(std::pin::Pin::new(stream), cx)).await
}

/// Deletes the temporary file on every path, including errors.
struct Upload(PathBuf);

impl Drop for Upload {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

struct Counting<'a> {
    file: std::fs::File,
    job: &'a Job,
}

impl Read for Counting<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.file.read(buf)?;
        self.job.read.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
}

fn run_import(
    openings: &HashMap<i64, Opening>,
    store: &Store,
    path: &std::path::Path,
    collection: i64,
    skip: Skip,
    job: &Job,
) -> Result<(), StoreError> {
    let mut batch = Vec::new();
    let mut number = 0;
    let commit = |batch: &mut Vec<pgn::Game>| -> Result<(), StoreError> {
        let done = store.insert_unless(skip, collection, batch)?;
        let fresh = done.iter().filter(|d| **d == Inserted::New).count() as u64;
        let mut state = lock(&job.state);
        state.imported += fresh;
        state.duplicates += done.len() as u64 - fresh;
        batch.clear();
        Ok(())
    };
    let file = std::fs::File::open(path)?;
    pgn::read(Counting { file, job }, true, |game| {
        number += 1;
        match game {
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
        if batch.len() >= 1000 { commit(&mut batch) } else { Ok(()) }
    })?;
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

/// The network of an engine, for engines that run in the browser. Only files of the engine list can be asked for.
async fn network(State(app): State<App>, Path(id): Path<String>, request: Request) -> Reply<Response> {
    let missing = || Failure(StatusCode::NOT_FOUND, "this engine has no network".into());
    let def = app.inner.engines.iter().find(|e| e.id == id).ok_or_else(missing)?;
    let file = def.args.iter().map(|a| a.strip_prefix("--weights=").unwrap_or(a)).find(|a| !a.starts_with("--"));
    let served = ServeFile::new(file.ok_or_else(missing)?).try_call(request).await;
    Ok(served.map_err(|e| Failure(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?.into_response())
}

async fn engine_session(
    State(app): State<App>,
    Path(id): Path<String>,
    _: HeaderMap,
    _: Uri,
    ws: WebSocketUpgrade,
) -> Reply<Response> {
    let def = app.inner.engines.iter().find(|e| e.id == id).cloned();
    let def = def.ok_or_else(|| Failure(StatusCode::NOT_FOUND, "unknown engine".into()))?;
    let budget = app.inner.budget.clone();
    Ok(ws.max_message_size(256 << 10).on_upgrade(move |socket| serve_engine(def, budget, socket)))
}

async fn serve_engine(def: Definition, budget: Budget, mut socket: WebSocket) {
    let send = async |socket: &mut WebSocket, event: &engine::Event| match serde_json::to_string(event) {
        Ok(text) => socket.send(Message::Text(text.into())).await.is_ok(),
        Err(_) => false,
    };
    let seat = match budget.seat() {
        Ok(seat) => seat,
        Err(e) => {
            send(&mut socket, &engine::Event::Error { message: e.to_string() }).await;
            return;
        }
    };
    let (requests, rx) = mpsc::channel(16);
    let (events, mut out) = mpsc::channel(64);
    let task = tokio::spawn(engine::run(def, seat, rx, events));
    loop {
        tokio::select! {
            event = out.recv() => {
                let Some(event) = event else { break };
                if !send(&mut socket, &event).await {
                    break;
                }
            }
            message = socket.recv() => match message {
                Some(Ok(Message::Text(text))) => match serde_json::from_str(&text) {
                    Ok(request) => {
                        // The engine task may be busy; waiting here would block its events.
                        if requests.try_send(request).is_err() {
                            send(&mut socket, &engine::Event::Error { message: "too many requests".into() }).await;
                        }
                    }
                    Err(e) => {
                        send(&mut socket, &engine::Event::Error { message: format!("invalid request: {e}") }).await;
                    }
                },
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
        }
    }
    // Aborting drops the child handle, which kills the engine process.
    task.abort();
}

/// Reads the opening tables (`eco<TAB>name<TAB>pgn`) and indexes them by position.
pub fn read_openings(dir: &std::path::Path) -> std::io::Result<HashMap<i64, Opening>> {
    let mut out = HashMap::new();
    for letter in ["a", "b", "c", "d", "e"] {
        let text = std::fs::read_to_string(dir.join(format!("{letter}.tsv")))?;
        for line in text.lines().skip(1) {
            let mut fields = line.split('\t');
            let (Some(eco), Some(name), Some(moves)) = (fields.next(), fields.next(), fields.next()) else { continue };
            pgn::read::<_, std::io::Error>(moves.as_bytes(), false, |g| {
                if let Some(key) = g.ok().and_then(|g| g.keys.last().copied()) {
                    out.insert(key, Opening { eco: eco.into(), name: name.into(), moves: moves.into() });
                }
                Ok(())
            })?;
        }
    }
    Ok(out)
}

/// Family lookup used by the start-up log.
pub fn count(engines: &[Definition], kind: Kind) -> usize {
    engines.iter().filter(|e| e.kind == kind).count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    struct Client {
        router: Router,
        dir: PathBuf,
    }

    fn client() -> Client {
        let dir = crate::store::temp_dir("api");
        let store = Store::open(&dir.join("db.sqlite")).unwrap();
        crate::seed(&store).unwrap();
        std::fs::write(dir.join("index.html"), "<title>app</title>").unwrap();
        let app = App::new(store, vec![], vec![], HashMap::new(), 2, dir.clone())
            .with_online(Store::open(&dir.join("online.sqlite")).unwrap());
        Client { router: app.router(Some(dir.clone()), 7327), dir }
    }

    impl Client {
        async fn send(
            &self,
            method: &str,
            uri: &str,
            headers: &[(&str, &str)],
            body: impl Into<Body>,
        ) -> (StatusCode, HeaderMap, String) {
            let mut request = axum::http::Request::builder().method(method).uri(uri);
            for (k, v) in headers {
                request = request.header(*k, *v);
            }
            let response = self.router.clone().oneshot(request.body(body.into()).unwrap()).await.unwrap();
            let (parts, body) = response.into_parts();
            let bytes = body.collect().await.unwrap().to_bytes();
            (parts.status, parts.headers, String::from_utf8(bytes.to_vec()).unwrap())
        }

        async fn get(&self, uri: &str) -> serde_json::Value {
            let (status, _, body) = self.send("GET", uri, &[("host", "127.0.0.1:7327")], "").await;
            assert_eq!(status, 200, "{uri}: {body}");
            serde_json::from_str(&body).unwrap()
        }

        async fn post(&self, uri: &str, body: String) -> (StatusCode, String) {
            let headers = [("host", "127.0.0.1:7327"), ("origin", "http://127.0.0.1:7327"), ("content-type", "application/json")];
            let (status, _, body) = self.send("POST", uri, &headers, body).await;
            (status, body)
        }

        async fn import(&self, pgn: &str) -> serde_json::Value {
            self.import_to("collection=1", pgn).await
        }

        async fn import_to(&self, target: &str, pgn: &str) -> serde_json::Value {
            let (status, body) = self.post(&format!("/api/import?{target}"), pgn.into()).await;
            assert_eq!(status, 202, "{body}");
            let job = serde_json::from_str::<serde_json::Value>(&body).unwrap()["job"].to_string();
            for _ in 0..500 {
                let state = self.get(&format!("/api/jobs/{job}")).await;
                if state["done"] == true {
                    return state;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            panic!("import did not finish");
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
    async fn foreign_sites_are_locked_out() {
        let c = client();
        let own = ("host", "127.0.0.1:7327");
        let status =
            async |method: &str, headers: &[(&str, &str)]| c.send(method, "/api/games/delete", headers, "{\"ids\":[1]}").await.0;
        let json = ("content-type", "application/json");
        assert_eq!(status("POST", &[own, json]).await, 403, "missing origin");
        assert_eq!(status("POST", &[own, json, ("origin", "https://evil.example")]).await, 403);
        assert_eq!(status("POST", &[own, json, ("origin", "null")]).await, 403);
        assert_eq!(status("POST", &[own, json, ("origin", "http://localhost:7327")]).await, 200);
        assert_eq!(c.send("GET", "/api/health", &[("host", "evil.example:7327")], "").await.0, 403, "DNS rebinding");
        assert_eq!(c.send("GET", "/api/health", &[own, ("origin", "https://evil.example")], "").await.0, 403);
        let socket = [own, ("upgrade", "websocket"), ("connection", "upgrade")];
        assert_eq!(c.send("GET", "/api/engines/stockfish/session", &socket, "").await.0, 403);
    }

    #[tokio::test]
    async fn pages_get_security_headers_and_a_fallback() {
        let c = client();
        let (status, headers, body) = c.send("GET", "/some/page", &[("host", "localhost:7327")], "").await;
        assert_eq!((status.as_u16(), body.as_str()), (200, "<title>app</title>"));
        assert!(headers["content-security-policy"].to_str().unwrap().contains("default-src 'self'"));
        assert_eq!(headers["cross-origin-opener-policy"], "same-origin");
        assert_eq!(headers["cross-origin-embedder-policy"], "require-corp");
        assert_eq!(c.send("GET", "/api/networks/nope", &[("host", "localhost:7327")], "").await.0, 404);
        let (status, _, _) = c.send("GET", "/../../etc/passwd", &[("host", "localhost:7327")], "").await;
        assert_ne!(status, 500);
        assert_eq!(c.send("GET", "/api/nope", &[("host", "localhost:7327")], "").await.0, 404);
    }

    #[tokio::test]
    async fn demo_games_are_complete_and_annotated() {
        let c = client();
        let folder = |id: i64| format!("/api/games?filter={}", format!("{{\"collection\":{id}}}").replace('"', "%22"));
        assert_eq!(c.get(&folder(2)).await["total"], 12);
        assert_eq!(c.get("/api/games").await["total"], 0, "they are not the user's games");
        let marks = c.get("/api/collections").await;
        assert_eq!([&marks[0]["sample"], &marks[1]["sample"]], [&json!(false), &json!(true)]);
        let ends: Vec<_> = crate::pgn::read_all(crate::CLASSICS).into_iter().map(|g| g.unwrap()).collect();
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
        assert_eq!(
            std::fs::read_dir(&c.dir)
                .unwrap()
                .filter(|f| f.as_ref().unwrap().file_name().to_string_lossy().starts_with("import-"))
                .count(),
            0
        );

        let filter = json!({ "filter": { "player": "W24" } }).to_string();
        let (status, text) = c.post("/api/games/export", filter).await;
        assert_eq!((status.as_u16(), text.matches("[White ").count()), (200, 111));
        assert_eq!(c.post("/api/games/export", "{}".into()).await.0, 400);
        assert_eq!(c.post("/api/import?collection=1", "PK\u{3}\u{4}zip".into()).await.0, 400);
        assert_eq!(c.post("/api/import?collection=99", "1. e4 *".into()).await.0, 404);
    }

    #[tokio::test]
    async fn games_of_other_accounts_stay_apart_from_the_own_ones() {
        let c = client();
        assert_eq!(c.get("/api/sources").await, json!([]), "an empty database is not listed");
        let folder = async |name: &str| {
            let (status, body) = c.post("/api/collections?source=online", json!({ "name": name }).to_string()).await;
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
        let folders = c.get("/api/collections?source=online").await;
        assert_eq!([&folders[0]["games"], &folders[1]["games"]], [&json!(1), &json!(1)]);
        assert_eq!(c.get("/api/sources").await, json!([{ "id": "online", "name": "Online", "games": 2 }]));

        let own = c.get("/api/collections").await;
        assert!(own.as_array().unwrap().iter().all(|f| f["name"] != "Lichess: anna"));
        assert_eq!(c.get("/api/games").await["total"], 0, "none of them is the user's");
        let start = "fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201";
        assert_eq!(c.get(&format!("/api/explorer?{start}")).await["total"], 0);
        assert_eq!(c.import("[White \"anna\"]\n[Black \"ben\"]\n[Date \"2026.01.02\"]\n\n1. e4 e5 1-0\n").await["imported"], 1);

        assert_eq!(c.get("/api/games?source=online").await["total"], 2);
        assert_eq!(c.get(&format!("/api/explorer?source=online&{start}")).await["moves"][0]["san"], "e4");
        let host = [("host", "127.0.0.1:7327")];
        let (status, _, text) = c.send("GET", "/api/games/online/1/pgn", &host, "").await;
        assert!(status == 200 && text.contains("[White \"anna\"]"), "{text}");
        assert_eq!(c.get("/api/events?source=online").await["error"], json!(null));

        let headers = [host[0], ("origin", "http://127.0.0.1:7327")];
        assert_eq!(c.send("DELETE", &format!("/api/collections/{anna}?source=online"), &headers, "").await.0, 204);
        assert_eq!(c.get("/api/games?source=online").await["total"], 1);
        assert_eq!(c.get("/api/games").await["total"], 1);
        assert_eq!(c.get("/api/collections").await.as_array().unwrap().len(), 2);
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
        let app = App::new(mine, vec![reference], vec![], HashMap::new(), 2, dir.clone());
        let c = Client { router: app.router(None, 7327), dir };
        assert_eq!(c.post("/api/collections?source=test", "{\"name\":\"X\"}".into()).await.0, 400);
        assert_eq!(c.post("/api/import?source=test&collection=1", "1. e4 *".into()).await.0, 400);
        assert_eq!(c.post("/api/import?source=nope&collection=1", "1. e4 *".into()).await.0, 404);
        assert_eq!(c.get("/api/sources").await.as_array().unwrap().len(), 1, "no online database, no entry");
    }

    #[tokio::test]
    async fn single_games_can_be_saved() {
        let c = client();
        let body = |pgn: &str| json!({ "pgn": pgn, "collection": 1 }).to_string();
        let (status, reply) = c.post("/api/games", body("[White \"Me\"]\n\n1. e4 {ok} *")).await;
        assert_eq!((status.as_u16(), reply.as_str()), (201, "{\"id\":13}"));
        assert_eq!(c.post("/api/games", body("1. e5 *")).await.0, 400);
        assert_eq!(c.post("/api/games", body("")).await.0, 400);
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
        let c = Client { router: App::new(store, vec![], vec![], openings, 2, dir.clone()).router(None, 7327), dir };
        c.import("1. e4 e5 2. Sf3 d5 *\n\n[ECO \"C99\"]\n\n1. e4 c5 *\n\n1. d4 *\n").await;
        assert_eq!(c.post("/api/games", json!({ "pgn": "1. e4 *", "collection": 1 }).to_string()).await.0, 201);
        let page = c.get("/api/games").await;
        let codes: Vec<_> = page["games"].as_array().unwrap().iter().map(|g| g["eco"].as_str().unwrap()).collect();
        assert_eq!(codes, ["C40", "C99", "", "B00"]);
    }

    /// Takes the database back to version 1, in which only the name marked the folder.
    #[test]
    fn the_demo_folder_of_older_databases_is_recognised() {
        let path = crate::store::temp_dir("demo").join("db.sqlite");
        let store = Store::open(&path).unwrap();
        crate::seed(&store).unwrap();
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
        let start = "/api/explorer?fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201";
        assert_eq!(c.get(start).await["total"], 0);
        let out = c.get(&format!("{start}&filter=%7B%22collection%22%3A2%7D")).await;
        assert_eq!((&out["total"], &out["moves"][0]["san"]), (&json!(11), &json!("e4")));
        let host = ("host", "127.0.0.1:7327");
        assert_eq!(c.send("GET", "/api/explorer?fen=x", &[host], "").await.0, 400);
        assert_eq!(c.send("GET", "/api/games?filter=%7B%22nope%22%3A1%7D", &[host], "").await.0, 400);
        assert_eq!(c.send("GET", "/api/games?source=other", &[host], "").await.0, 404);
        let headers = [host, ("origin", "http://127.0.0.1:7327"), ("content-type", "application/json")];
        assert_eq!(c.send("PUT", "/api/settings/layouts", &headers, "[1,2]").await.0, 204);
        assert_eq!(c.get("/api/settings/layouts").await, json!([1, 2]));
        assert_eq!(c.send("PUT", "/api/settings/Bad%20Key", &headers, "1").await.0, 400);
    }
}
