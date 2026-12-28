//! Lists of games, what they can be filtered by, and their export: of one database, or of a person in several.

use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Query, State},
    http::header,
    response::IntoResponse,
    routing::{get, post},
};
use serde::Deserialize;
use tokio::sync::mpsc;

use crate::{
    api::{App, Reply, bad, blocking, filter},
    list::{self, List, Part},
    player::people::{self, Member},
    store::{Filter, Result, Sort, Store, StoreError},
};

/// A selection can name every game by itself.
const MAX_SELECTION: usize = 64 << 20;
/// Bytes of what is typed to find a value.
const MAX_TYPED: usize = 200;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/games", get(games))
        .route("/games/fields", get(fields))
        .route("/games/values", get(values))
        .route("/games/export", post(export).layer(DefaultBodyLimit::max(MAX_SELECTION)))
}

/// Whose games are meant.
struct Origin {
    stores: Vec<(String, Store)>,
    /// Only the games of this person in these databases.
    who: Option<Vec<Member>>,
}

impl Origin {
    fn new(app: &App, source: Option<String>, who: Option<Vec<Member>>, filter: &Filter) -> Reply<Self> {
        if let Some(who) = who {
            if source.is_some() {
                return Err(bad("send either source or who"));
            }
            people::check(&who, filter)?;
            return Ok(Self { stores: people::stores(app, &who), who: Some(who) });
        }
        let source = source.unwrap_or_else(|| "mine".into());
        Ok(Self { stores: vec![(source.clone(), app.store(&source)?)], who: None })
    }

    fn query(app: &App, source: Option<String>, who: Option<&str>, filter: &Filter) -> Reply<Self> {
        Self::new(app, source, who.map(people::members).transpose()?, filter)
    }

    /// `work` gets the games together with what is left of the filter.
    fn parts<T>(&self, filter: &Filter, work: impl FnOnce(&[Part<'_>], &Filter) -> Result<T>) -> Result<T> {
        let Some(who) = &self.who else {
            let parts: Vec<_> = self.stores.iter().map(|(_, store)| Part { store, seats: None }).collect();
            return work(&parts, filter);
        };
        let seats = people::seats(&self.stores, who, filter.fen.as_deref())?;
        let parts: Vec<_> = self.stores.iter().zip(&seats).map(|((_, store), s)| Part { store, seats: Some(s) }).collect();
        work(&parts, &Filter { fen: None, ..filter.clone() })
    }

    fn list(&self, app: &App, filter: &Filter, sort: Sort, descending: bool) -> Result<std::sync::Arc<List>> {
        match (&self.who, self.stores.as_slice()) {
            (None, [(_, store)]) => store.listed(filter, sort, descending),
            (who, stores) => {
                let revisions = stores.iter().map(|(_, store)| store.revision()).collect();
                let find = || self.parts(filter, |parts, filter| list::list(parts, filter, sort, descending));
                app.inner.lists.get(format!("{who:?} {filter:?} {sort:?} {descending}"), revisions, find)
            }
        }
    }
}

fn page_size() -> usize {
    100
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GamesQuery {
    source: Option<String>,
    who: Option<String>,
    #[serde(default)]
    sort: Sort,
    #[serde(default)]
    descending: bool,
    #[serde(default = "page_size")]
    limit: usize,
    #[serde(default)]
    offset: usize,
    filter: Option<String>,
}

async fn games(State(app): State<App>, Query(q): Query<GamesQuery>) -> Reply<impl IntoResponse> {
    let filter = filter(q.filter.as_deref())?;
    let origin = Origin::query(&app, q.source, q.who.as_deref(), &filter)?;
    let page = move || origin.list(&app, &filter, q.sort, q.descending)?.page(&origin.stores, q.limit, q.offset);
    Ok(Json(blocking(page).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FieldsQuery {
    source: Option<String>,
    who: Option<String>,
}

async fn fields(State(app): State<App>, Query(q): Query<FieldsQuery>) -> Reply<impl IntoResponse> {
    let all = Filter::default();
    let origin = Origin::query(&app, q.source, q.who.as_deref(), &all)?;
    Ok(Json(blocking(move || origin.parts(&all, |parts, _| list::fields(parts))).await?))
}

fn few() -> usize {
    20
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ValuesQuery {
    source: Option<String>,
    who: Option<String>,
    filter: Option<String>,
    field: String,
    #[serde(default)]
    q: String,
    #[serde(default = "few")]
    limit: usize,
}

async fn values(State(app): State<App>, Query(q): Query<ValuesQuery>) -> Reply<impl IntoResponse> {
    if q.q.len() > MAX_TYPED {
        return Err(bad("the text is too long"));
    }
    let filter = filter(q.filter.as_deref())?;
    let origin = Origin::query(&app, q.source, q.who.as_deref(), &filter)?;
    let find = move || origin.parts(&filter, |parts, filter| list::values(parts, filter, &q.field, &q.q, q.limit.min(100)));
    Ok(Json(blocking(find).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    source: Option<String>,
    ids: Option<Vec<i64>>,
    who: Option<Vec<Member>>,
    filter: Option<serde_json::Value>,
    refs: Option<Vec<(String, i64)>>,
}

/// The databases, and the games as places in that list with their ids.
type Chosen = (Vec<(String, Store)>, Vec<(usize, i64)>);

async fn chosen(app: App, body: Selection) -> Reply<Chosen> {
    match body {
        Selection { source, ids: Some(ids), who: None, filter: None, refs: None } => {
            let origin = Origin::new(&app, source, None, &Filter::default())?;
            Ok((origin.stores, ids.into_iter().map(|id| (0, id)).collect()))
        }
        Selection { source, ids: None, who, filter: Some(filter), refs: None } => {
            let filter = serde_json::from_value(filter).map_err(|e| bad(&format!("invalid filter: {e}")))?;
            let origin = Origin::new(&app, source, who, &filter)?;
            blocking(move || {
                let list = origin.list(&app, &filter, Sort::Date, false)?;
                Ok((origin.stores, list.hits.iter().map(|h| (h.part, h.id)).collect()))
            })
            .await
        }
        Selection { source: None, ids: None, who: None, filter: None, refs: Some(refs) } => {
            let mut stores: Vec<(String, Store)> = Vec::new();
            let mut games = Vec::with_capacity(refs.len());
            for (source, id) in refs {
                let at = match stores.iter().position(|(known, _)| *known == source) {
                    Some(at) => at,
                    None => {
                        let store = app.store(&source)?;
                        stores.push((source, store));
                        stores.len() - 1
                    }
                };
                games.push((at, id));
            }
            Ok((stores, games))
        }
        _ => Err(bad("send either ids, refs or a filter")),
    }
}

/// Streams the export in chunks, so that its size is not limited by memory.
async fn export(State(app): State<App>, Json(body): Json<Selection>) -> Reply<impl IntoResponse> {
    let (stores, games) = chosen(app, body).await?;
    let (tx, rx) = mpsc::channel::<Result<String>>(4);
    tokio::task::spawn_blocking(move || {
        for chunk in games.chunks(500) {
            let runs = chunk.chunk_by(|a, b| a.0 == b.0);
            let text: Result<String> =
                runs.map(|run| stores[run[0].0].1.pgn_batch(&run.iter().map(|(_, id)| *id).collect::<Vec<_>>())).collect();
            let failed = text.is_err();
            if tx.blocking_send(text).is_err() || failed {
                break;
            }
        }
    });
    let headers = [
        (header::CONTENT_TYPE, "application/x-chess-pgn; charset=utf-8"),
        (header::CONTENT_DISPOSITION, "attachment; filename=\"lucena-export.pgn\""),
    ];
    Ok((headers, Body::from_stream(Chunks(rx))))
}

struct Chunks(mpsc::Receiver<Result<String>>);

impl futures_core::Stream for Chunks {
    type Item = std::result::Result<String, StoreError>;

    fn poll_next(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::people::tests::{ANNA, Client, client, parse};
    use axum::http::Request;
    use http_body_util::BodyExt;
    use serde_json::{Value, json};
    use tower::ServiceExt;

    async fn list(c: &Client, query: &[(&str, &str)]) -> Vec<String> {
        let page = c.get("/games", query).await;
        let games = page["games"].as_array().unwrap();
        games.iter().map(|g| format!("{} {}", g["source"].as_str().unwrap(), g["id"])).collect()
    }

    async fn export(c: &Client, body: Value) -> (u16, String) {
        let request = Request::post("/api/games/export")
            .header("host", "127.0.0.1:7327")
            .header("origin", "http://127.0.0.1:7327")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()));
        let response = c.app.clone().router(None, 7327).oneshot(request.unwrap()).await.unwrap();
        let status = response.status().as_u16();
        (status, String::from_utf8(response.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap())
    }

    #[tokio::test]
    async fn games_of_a_person_come_from_every_database_once() {
        let c = client();
        let page = c.get("/games", &[("who", ANNA), ("limit", "2")]).await;
        assert_eq!((&page["total"], &page["tally"]), (&json!(6), &json!({ "win": 3, "draw": 1, "loss": 2 })));
        assert_eq!(
            page["games"][1],
            json!({
                "id": 1, "collection": 1, "white": "Berg, Anna", "black": "Stein, Emil", "whiteElo": 2000, "blackElo": 2200,
                "result": "1-0", "date": "2024-03-01", "event": "Club", "eco": "", "plies": 5, "annotated": false,
                "source": "mine", "side": "white", "speed": "classical", "round": ""
            })
        );
        // Game 1 of "ref" is game 1 of "mine".
        let oldest = ["mine 2", "mine 1", "ref 2", "mine 3", "online 1", "online 2"];
        assert_eq!(list(&c, &[("who", ANNA)]).await, oldest);
        let newest: Vec<_> = oldest.iter().rev().copied().collect();
        assert_eq!(list(&c, &[("who", ANNA), ("descending", "true")]).await, newest);
        assert_eq!(list(&c, &[("who", ANNA), ("descending", "true"), ("limit", "2"), ("offset", "3")]).await, newest[3..5]);
        // Unknown ratings are last in either direction.
        let by = async |descending| list(&c, &[("who", ANNA), ("sort", "ownElo"), ("descending", descending)]).await;
        assert_eq!(by("false").await, ["online 1", "online 2", "mine 1", "ref 2", "mine 3", "mine 2"]);
        assert_eq!(by("true").await, ["mine 3", "ref 2", "mine 1", "online 2", "online 1", "mine 2"]);
    }

    #[tokio::test]
    async fn equal_results_in_one_database_are_two_games() {
        let c = client();
        let folder = c.app.inner.mine.create_collection("Results", None).unwrap();
        let game = "[White \"Doe, Jo\"]\n[Black \"Roe, Al\"]\n[Result \"1-0\"]\n\n1. e4 1-0\n\n".repeat(2);
        c.app.inner.mine.insert(folder, &parse(&game), false).unwrap();
        assert_eq!(list(&c, &[("who", r#"[{"source":"mine","name":"Doe, Jo"}]"#)]).await.len(), 2);
    }

    #[tokio::test]
    async fn filters_mean_the_side_of_the_person() {
        let c = client();
        let find = async |filter: &str| list(&c, &[("who", ANNA), ("filter", filter)]).await;
        assert_eq!(find(r#"{"result":"loss"}"#).await, ["mine 2", "online 2"]);
        assert_eq!(find(r#"{"color":"black"}"#).await, ["mine 3", "online 2"]);
        assert_eq!(find(r#"{"opponent":"stein"}"#).await, ["mine 1", "ref 2"]);
        assert_eq!(find(r#"{"speeds":["rapid","correspondence"]}"#).await, ["online 1", "online 2"]);
        assert_eq!(find(r#"{"minElo":2100,"eloOf":"opponent"}"#).await, ["mine 1", "ref 2"]);
        // 1. e4 c5 2. Nf3 d6, once by transposition; the position is found in every database.
        let fen = "rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3";
        assert_eq!(find(&json!({ "fen": fen }).to_string()).await, ["mine 2", "mine 1", "ref 2"]);
        assert_eq!(c.ask("/games", &[("who", ANNA), ("filter", r#"{"fen":"x"}"#)]).await.0, 400);
    }

    #[tokio::test]
    async fn lists_follow_changes() {
        let c = client();
        assert_eq!(list(&c, &[("who", ANNA)]).await.len(), 6);
        c.app.inner.mine.delete_games(&[2]).unwrap();
        assert_eq!(list(&c, &[("who", ANNA)]).await.len(), 5);
    }

    #[tokio::test]
    async fn fields_and_values_span_the_databases() {
        let c = client();
        let anna = [("who", ANNA)];
        let count = |value: &str, games: u32| json!({ "value": value, "games": games });
        assert_eq!(c.get("/games/fields", &anna).await, json!([count("TimeControl", 5), count("Site", 2)]));
        assert_eq!(c.get("/games/fields", &[("source", "ref")]).await, json!([count("TimeControl", 2)]));
        let values = async |query: &[(&str, &str)]| c.get("/games/values", &[&anna[..], query].concat()).await;
        let stein = values(&[("field", "opponent"), ("filter", r#"{"opponent":"rival"}"#), ("limit", "2")]).await;
        assert_eq!(stein, json!([count("Stein, Emil", 2), count("rival", 2)]));
        assert_eq!(values(&[("field", "opponent"), ("q", "jo")]).await, json!([count("Bergmann, Jo", 1)]));
        assert_eq!(values(&[("field", "event"), ("filter", r#"{"color":"black"}"#)]).await, json!([count("Let's Play!", 1)]));
        assert_eq!(values(&[("field", "TimeControl"), ("q", "90")]).await, json!([count("90+30", 2)]));
        assert_eq!(c.ask("/games/values", &[("source", "ref"), ("field", "opponent")]).await.0, 400);
        assert_eq!(c.ask("/games/values", &[("source", "ref"), ("field", "a b")]).await.0, 400);
    }

    #[tokio::test]
    async fn selections_from_several_databases_are_exported() {
        let c = client();
        let whites = async |body: Value| {
            let (status, text) = export(&c, body).await;
            assert_eq!(status, 200, "{text}");
            text.lines().filter_map(|l| l.strip_prefix("[White \"")?.strip_suffix("\"]")).map(str::to_owned).collect::<Vec<_>>()
        };
        let refs = json!({ "refs": [["online", 2], ["mine", 3], ["online", 1], ["mine", 99]] });
        assert_eq!(whites(refs).await, ["rival", "Holm, Pia", "annab"], "in the order asked for");
        assert_eq!(whites(json!({ "source": "online", "ids": [3] })).await, ["annab"]);
        let who: Value = serde_json::from_str(ANNA).unwrap();
        let all = ["Berg, Anna", "Berg, Anna", "Berg, Anna", "Holm, Pia", "annab", "rival"];
        assert_eq!(whites(json!({ "who": who, "filter": {} })).await, all);
        assert_eq!(whites(json!({ "who": who, "filter": { "result": "1/2-1/2" } })).await, ["Holm, Pia"]);
    }

    #[tokio::test]
    async fn odd_requests_are_refused() {
        let c = client();
        let who: Value = serde_json::from_str(ANNA).unwrap();
        for (body, status) in [
            (json!({}), 400),
            (json!({ "refs": [["gone", 1]] }), 404),
            (json!({ "refs": [], "ids": [] }), 400),
            (json!({ "source": "mine", "refs": [] }), 400),
            (json!({ "source": "mine", "who": who, "filter": {} }), 400),
            (json!({ "who": who, "ids": [1] }), 400),
            (json!({ "who": who, "filter": { "player": "x" } }), 400),
            (json!({ "filter": { "speeds": ["slow"] } }), 400),
            (json!({ "filter": { "tags": { "a b": "x" } } }), 400),
        ] {
            assert_eq!(export(&c, body.clone()).await.0, status, "{body}");
        }
        for filter in [r#"{"me":"x"}"#, r#"{"player":"x"}"#, r#"{"collection":1}"#, r#"{"speeds":"rapid"}"#] {
            assert_eq!(c.ask("/games", &[("who", ANNA), ("filter", filter)]).await.0, 400, "{filter}");
        }
        assert_eq!(c.ask("/games", &[("who", ANNA), ("source", "mine")]).await.0, 400);
        for filter in [r#"{"opponent":"x"}"#, r#"{"tags":{"":"x"}}"#, r#"{"tags":{"Title":1}}"#] {
            let (status, body) = c.ask("/games", &[("filter", filter)]).await;
            assert!(status == 400 && body["error"].is_string(), "{filter}");
        }
    }
}
