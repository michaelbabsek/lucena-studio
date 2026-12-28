//! Looks up a person: one or more names in one or more databases, seen as one player.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use axum::{
    Router,
    extract::{Query, State},
    response::IntoResponse,
    routing::get,
};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Position};

use super::{Day, GameLine, Index, PLIES, Tally, View, find, hit, index, json, line, rating, text};
use crate::{
    api::{App, ONLINE, Opening, Reply, bad, blocking, filter},
    chess,
    list::{self, Part, Seat, Side},
    names,
    store::{Filter, Result, Sort, Store, StoreError},
};

const MAX_MEMBERS: usize = 20;
/// Bytes of a name.
const MAX_NAME: usize = 200;
/// "Recently": months before the newest game of the person.
const RECENT: u32 = 12;
/// Games shown below the moves of a position.
const SHOWN: usize = 20;

pub fn routes() -> Router<App> {
    Router::new().route("/people", get(search)).route("/people/explorer", get(explorer)).route("/people/sources", get(counts))
}

/// One name in one database.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Member {
    source: String,
    name: String,
    /// Only games in this folder.
    #[serde(skip_serializing_if = "Option::is_none")]
    collection: Option<i64>,
}

struct Source {
    id: String,
    store: Store,
    index: Arc<Index>,
}

#[derive(Serialize)]
struct Count<'a> {
    source: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    collection: Option<i64>,
    name: &'a str,
    games: u32,
}

struct Person<'a> {
    /// All games, oldest first, each once.
    games: Vec<View<'a>>,
    /// The known members with the games each of them adds.
    counts: Vec<Count<'a>>,
}

impl<'a> Person<'a> {
    fn gather(sources: &'a [Source], who: &[Member]) -> Result<Self> {
        let known: Vec<(usize, u32, Option<i64>)> = who
            .iter()
            .filter_map(|m| {
                let at = sources.iter().position(|s| s.id == m.source)?;
                let index = &sources[at].index;
                let id = *index.by_name.get(&names::key(&m.name))?;
                let mut games = index.players[id as usize].games.iter().map(|i| &index.games[*i as usize]);
                games.any(|g| m.collection.is_none_or(|c| g.collection == c)).then_some((at, id, m.collection))
            })
            .collect();
        let mut games: Vec<(usize, View<'a>)> = Vec::new();
        let mut counts = Vec::new();
        let mut taken: HashSet<(usize, u32)> = HashSet::new();
        // The same game in another database counts once. Two equal ones in one database are two: results without moves
        // look alike. Accounts are fetched separately, so each of them is like a database of its own.
        let mut prints: HashMap<i64, (usize, i64)> = HashMap::new();
        for (at, id, collection) in &known {
            let Source { id: source, index, .. } = &sources[*at];
            let player = &index.players[*id as usize];
            let mut added = 0;
            for i in &player.games {
                let game = &index.games[*i as usize];
                if collection.is_some_and(|c| c != game.collection) || !taken.insert((*at, *i)) {
                    continue;
                }
                let origin = (*at, if source == ONLINE { game.collection } else { 0 });
                if *prints.entry(game.fingerprint).or_insert(origin) != origin {
                    continue;
                }
                // One between two names of the person is seen from White's side.
                let white = |(a, id, c): &(usize, u32, Option<i64>)| {
                    a == at && *id == game.players[0] && c.is_none_or(|c| c == game.collection)
                };
                games.push((*at, View { index, source, game, side: usize::from(!known.iter().any(white)) }));
                added += 1;
            }
            counts.push(Count { source, collection: *collection, name: &player.name, games: added });
        }
        games.sort_unstable_by_key(|(at, v)| (v.game.day, *at, v.game.id));
        Ok(Self { games: games.into_iter().map(|(_, v)| v).collect(), counts })
    }

    fn last(&self) -> Day {
        self.games.last().map(|v| v.game.day).unwrap_or_default()
    }

    fn recent(&self) -> Day {
        self.last().back(RECENT)
    }

    /// The games in each of the databases.
    fn seats(&self, sources: &[Source]) -> Vec<Vec<Seat>> {
        let of = |source: &Source| {
            let games = self.games.iter().filter(|v| v.source == source.id);
            games.map(|v| Seat { game: v.game.id, side: if v.side == 0 { Side::White } else { Side::Black } }).collect()
        };
        sources.iter().map(of).collect()
    }

    /// Leaves only the games of the filter.
    fn choose(&mut self, sources: &[Source], filter: &Filter) -> Result<()> {
        let seats = self.seats(sources);
        let parts: Vec<_> = sources.iter().zip(&seats).map(|(s, seats)| Part { store: &s.store, seats: Some(seats) }).collect();
        let list = list::list(&parts, filter, Sort::Date, false)?;
        let kept: HashSet<(&str, i64)> = list.hits.iter().map(|h| (sources[h.part].id.as_str(), h.id)).collect();
        self.games.retain(|v| kept.contains(&(v.source, v.game.id)));
        Ok(())
    }
}

/// Results of a group of games, with the date of the newest and the number of recent ones.
#[derive(Default)]
struct Record {
    tally: Tally,
    last: Day,
    recent: u32,
}

impl Record {
    fn add(&mut self, v: View<'_>, recent: Day) {
        self.tally.add(v);
        self.last = self.last.max(v.game.day);
        self.recent += u32::from(v.game.day >= recent);
    }
}

/// The games among `ids` (ascending) that reached the position, with the move played there.
fn reached(store: &Store, key: i64, ids: &[i64]) -> Result<Vec<(i64, Option<u16>)>> {
    let (Some(first), Some(last)) = (ids.first(), ids.last()) else { return Ok(Vec::new()) };
    store.read(|c| {
        let mut out = Vec::new();
        // Reading on in the index is several times cheaper than looking up a game. Most positions are rare, so all
        // their games are read; only the common ones of a big database are worth a lookup per game.
        let limit = ids.len() * 8 + 1000;
        let mut q =
            c.prepare_cached("SELECT game, mv FROM position WHERE hash = ? AND game BETWEEN ? AND ? ORDER BY game LIMIT ?")?;
        let mut rows = q.query(params![key, first, last, limit as i64])?;
        let (mut read, mut next) = (0, 0);
        while let Some(r) = rows.next()? {
            let id: i64 = r.get(0)?;
            read += 1;
            while ids.get(next).is_some_and(|i| *i < id) {
                next += 1;
            }
            if ids.get(next) == Some(&id) {
                out.push((id, r.get(1)?));
            }
        }
        if read < limit {
            return Ok(out);
        }
        // Everything before the last game read is complete.
        let mut q = c.prepare_cached("SELECT mv FROM position WHERE hash = ? AND game = ?")?;
        let done = out.last().map_or(0, |(id, _)| ids.partition_point(|i| i <= id)).max(next);
        for id in &ids[done..] {
            let mut rows = q.query([key, *id])?;
            if let Some(r) = rows.next()? {
                out.push((*id, r.get(0)?));
            }
        }
        Ok(out)
    })
}

/// The same for the games of a reference database, whose index of positions ends after the first moves (`maxPly` in
/// `data/sources.json`): the games of one person are few enough to play them through.
fn replayed(store: &Store, pos: &Chess, ids: impl Iterator<Item = i64>) -> Result<Vec<(i64, Option<u16>)>> {
    let (key, men) = (chess::key(pos), pos.board().occupied().count());
    store.read(|c| {
        let mut q = c.prepare_cached("SELECT start_fen, moves FROM game WHERE id = ?")?;
        let mut out = Vec::new();
        for id in ids {
            let (start, blob): (Option<String>, Vec<u8>) = q.query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let mut at = start.map_or_else(|| Ok(Chess::default()), |fen| chess::parse_fen(&fen))?;
            for code in chess::unpack(&blob).into_iter().map(Some).chain([None]) {
                let left = at.board().occupied().count();
                // What has been taken never comes back.
                if left < men {
                    break;
                }
                if left == men && at.turn() == pos.turn() && chess::key(&at) == key {
                    out.push((id, code));
                    break;
                }
                let Some(m) = code.and_then(chess::decode).and_then(|u| u.to_move(&at).ok()) else { break };
                at.play_unchecked(m);
            }
        }
        Ok(out)
    })
}

#[derive(Serialize)]
struct PlayerMove {
    san: String,
    uci: String,
    tally: Tally,
    last: Day,
    recent: u32,
}

#[derive(Serialize)]
struct PlayerExplorer<'a> {
    total: Tally,
    moves: Vec<PlayerMove>,
    games: Vec<GameLine<'a>>,
}

/// The games that reached a position, by database and id, with the move played there.
type Reached<'a> = HashMap<(&'a str, i64), Option<u16>>;

fn reaching<'a>(sources: &'a [Source], pos: &Chess, games: &[View<'_>]) -> Result<Reached<'a>> {
    let key = chess::key(pos);
    let mut found = Reached::new();
    for source in sources {
        let mut ids: Vec<i64> = games.iter().filter(|v| v.source == source.id).map(|v| v.game.id).collect();
        ids.sort_unstable();
        let mut hits = reached(&source.store, key, &ids)?;
        let ply = (pos.fullmoves().get() - 1) * 2 + u32::from(pos.turn().is_black());
        if ply as usize >= PLIES && source.id != "mine" && source.id != ONLINE {
            let known: HashSet<i64> = hits.iter().map(|(id, _)| *id).collect();
            hits.extend(replayed(&source.store, pos, ids.into_iter().filter(|id| !known.contains(id)))?);
        }
        found.extend(hits.into_iter().map(|(id, code)| ((source.id.as_str(), id), code)));
    }
    Ok(found)
}

/// `games` are oldest first.
fn explore<'a>(
    sources: &[Source],
    names: &'a HashMap<i64, Opening>,
    pos: &Chess,
    games: &[View<'a>],
    recent: Day,
) -> Result<PlayerExplorer<'a>> {
    let found = reaching(sources, pos, games)?;
    let mut total = Tally::default();
    let mut moves: HashMap<u16, Record> = HashMap::new();
    let mut here: Vec<View<'a>> = Vec::new();
    for v in games {
        let Some(code) = found.get(&(v.source, v.game.id)) else { continue };
        total.add(*v);
        here.push(*v);
        if let Some(code) = code {
            moves.entry(*code).or_default().add(*v, recent);
        }
    }
    let mut moves: Vec<PlayerMove> = moves
        .into_iter()
        .filter_map(|(code, Record { tally, last, recent })| {
            let (san, uci) = chess::describe(pos, code)?;
            Some(PlayerMove { san, uci, tally, last, recent })
        })
        .collect();
    moves.sort_by(|a, b| b.tally.games.cmp(&a.tally.games).then_with(|| a.san.cmp(&b.san)));
    Ok(PlayerExplorer { total, moves, games: here.iter().rev().take(SHOWN).map(|v| line(names, *v)).collect() })
}

#[derive(Serialize)]
struct Found {
    who: Member,
    games: usize,
    elo: Option<u16>,
    last: Day,
    #[serde(skip)]
    starts: bool,
}

/// The accounts themselves; their opponents are only there because they played against them.
fn accounts(source: &Source, q: &str) -> Result<Vec<Found>> {
    let words = names::words(q);
    let index = &source.index;
    let found = source.store.collections()?.into_iter().filter_map(|c| {
        let name = c.name.strip_prefix("Lichess: ").or_else(|| c.name.strip_prefix("Chess.com: "))?.trim();
        let key = names::key(name);
        let starts = hit(&key, &words)?;
        let id = *index.by_name.get(&key)?;
        let games = index.players[id as usize].games.iter().map(|i| &index.games[*i as usize]);
        let (mut n, mut peak, mut last) = (0, 0, Day::default());
        for game in games.filter(|g| g.collection == c.id) {
            n += 1;
            peak = peak.max(game.elo[usize::from(game.players[0] != id)]);
            last = last.max(game.day);
        }
        let who = Member { source: source.id.clone(), name: name.to_owned(), collection: Some(c.id) };
        (n > 0).then_some(Found { who, games: n, elo: rating(peak), last, starts })
    });
    Ok(found.collect())
}

/// Over all databases: names in which a word starts like the query first, then the most games.
fn lookup(sources: &[Source], q: &str, limit: usize) -> Result<Vec<Found>> {
    let mut all = Vec::new();
    for source in sources {
        if source.id == ONLINE {
            all.extend(accounts(source, q)?);
            continue;
        }
        let index = &source.index;
        all.extend(find(index, q, limit).into_iter().map(|s| {
            let newest = index.by_name.get(&names::key(s.name)).and_then(|id| index.players[*id as usize].games.last());
            Found {
                who: Member { source: source.id.clone(), name: s.name.to_owned(), collection: None },
                games: s.games,
                elo: s.elo,
                last: newest.map(|i| index.games[*i as usize].day).unwrap_or_default(),
                starts: s.starts,
            }
        }));
    }
    all.sort_by(|a, b| b.starts.cmp(&a.starts).then(b.games.cmp(&a.games)).then_with(|| a.who.name.cmp(&b.who.name)));
    all.truncate(limit);
    Ok(all)
}

/// Loads the databases side by side; only the first request after a start or a change takes time.
fn open(stores: Vec<(String, Store)>) -> Result<Vec<Source>> {
    std::thread::scope(|scope| {
        let started: Vec<_> =
            stores.into_iter().map(|(id, store)| scope.spawn(move || Ok(Source { index: index(&store)?, id, store }))).collect();
        let failed = |_| Err(StoreError::Invalid("a database could not be read".into()));
        started.into_iter().map(|t| t.join().unwrap_or_else(failed)).collect()
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SearchQuery {
    #[serde(default)]
    q: String,
    limit: Option<usize>,
}

async fn search(State(app): State<App>, Query(q): Query<SearchQuery>) -> Reply<impl IntoResponse> {
    if q.q.len() > MAX_NAME {
        return Err(bad("the name is too long"));
    }
    let ids = std::iter::once("mine").chain(app.inner.references.iter().map(|r| r.id.as_str())).chain([ONLINE]);
    let stores = ids.filter_map(|id| Some((id.to_owned(), app.store(id).ok()?))).collect();
    let limit = q.limit.unwrap_or(12).min(100);
    Ok(json(blocking(move || text(&lookup(&open(stores)?, &q.q, limit)?)).await?))
}

pub fn members(who: &str) -> Reply<Vec<Member>> {
    serde_json::from_str(who).map_err(|e| bad(&format!("invalid who: {e}")))
}

/// Whether games of these members can be asked for with this filter.
pub fn check(who: &[Member], filter: &Filter) -> Reply<()> {
    if who.is_empty() || who.len() > MAX_MEMBERS {
        return Err(bad(&format!("who needs 1 to {MAX_MEMBERS} names")));
    }
    if who.iter().any(|m| m.name.len() > MAX_NAME) {
        return Err(bad("the name is too long"));
    }
    if filter.player.is_some() || filter.collection.is_some() {
        return Err(bad("who already says whose games are meant: no player or collection in the filter"));
    }
    Ok(())
}

/// The known databases of the members, in a fixed order, so that games of one day keep their places.
pub fn stores(app: &App, who: &[Member]) -> Vec<(String, Store)> {
    let mut ids: Vec<&String> = who.iter().map(|m| &m.source).collect();
    ids.sort_unstable();
    ids.dedup();
    ids.into_iter().filter_map(|id| Some((id.clone(), app.store(id).ok()?))).collect()
}

/// The games of a person in each of the databases, every game once; with `fen` only those that reached this position.
pub fn seats(stores: &[(String, Store)], who: &[Member], fen: Option<&str>) -> Result<Vec<Vec<Seat>>> {
    let sources = open(stores.to_vec())?;
    let mut person = Person::gather(&sources, who)?;
    if let Some(fen) = fen.filter(|f| !f.trim().is_empty()) {
        let found = reaching(&sources, &chess::parse_fen(fen)?, &person.games)?;
        person.games.retain(|v| found.contains_key(&(v.source, v.game.id)));
    }
    Ok(person.seats(&sources))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PersonQuery {
    who: String,
}

/// What each name adds.
async fn counts(State(app): State<App>, Query(q): Query<PersonQuery>) -> Reply<impl IntoResponse> {
    let who = members(&q.who)?;
    check(&who, &Filter::default())?;
    let stores = stores(&app, &who);
    let body = blocking(move || text(&Person::gather(&open(stores)?, &who)?.counts));
    Ok(json(body.await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExplorerQuery {
    who: String,
    side: Side,
    fen: String,
    filter: Option<String>,
}

async fn explorer(State(app): State<App>, Query(q): Query<ExplorerQuery>) -> Reply<impl IntoResponse> {
    let pos = chess::parse_fen(&q.fen).map_err(StoreError::from)?;
    // The position is that of the explorer.
    let filter = Filter { fen: None, ..filter(q.filter.as_deref())? };
    let who = members(&q.who)?;
    check(&who, &filter)?;
    let stores = stores(&app, &who);
    let body = blocking(move || {
        let sources = open(stores)?;
        let mut person = Person::gather(&sources, &who)?;
        // Counted back from the newest game of all, whatever the filter.
        let recent = person.recent();
        person.games.retain(|v| v.side == usize::from(q.side == Side::Black));
        person.choose(&sources, &filter)?;
        text(&explore(&sources, &app.inner.openings, &pos, &person.games, recent)?)
    });
    Ok(json(body.await?))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::{
        api::Reference,
        pgn,
        store::{ReferenceBuilder, temp_dir},
    };
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use serde_json::{Value, json};
    use tower::ServiceExt;

    const FIRST: &str = "[Event \"Club\"]\n[White \"Berg, Anna\"]\n[Black \"Stein, Emil\"]\n[WhiteElo \"2000\"]\n[BlackElo \"2200\"]\n[Date \"2024.03.01\"]\n[TimeControl \"90+30\"]\n[Result \"1-0\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 1-0\n\n";
    const MINE: &str = r#"
[White "Berg, Anna"]
[Black "Bergmann, Jo"]
[Date "2023.01.05"]
[Result "0-1"]

1. Nf3 c5 2. e4 d6 0-1

[White "Holm, Pia"]
[Black "Berg, Anna"]
[WhiteElo "1900"]
[BlackElo "2010"]
[Date "2024.06.01"]
[TimeControl "180+2"]
[Result "1/2-1/2"]

1. Nf3 Nf6 1/2-1/2
"#;
    const ACCOUNT: &str = r#"
[Event "Live Chess"]
[Site "Chess.com"]
[White "annab"]
[Black "rival"]
[WhiteElo "1800"]
[BlackElo "1700"]
[Date "2025.02.01"]
[TimeControl "600"]
[Result "1-0"]

1. e4 c5 2. Nc3 1-0

[Event "Let's Play!"]
[Site "Chess.com"]
[White "rival"]
[Black "annab"]
[WhiteElo "1710"]
[BlackElo "1810"]
[Date "2025.02.02"]
[TimeControl "1/86400"]
[Result "1-0"]

1. e4 e5 1-0
"#;
    const START: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    pub fn parse(text: &str) -> Vec<pgn::Game> {
        let mut games = Vec::new();
        pgn::read::<_, std::io::Error>(text.as_bytes(), true, |g| {
            games.push(g.unwrap_or_else(|e| panic!("{}", e.reason)));
            Ok(())
        })
        .unwrap();
        games
    }

    fn play(moves: &str) -> Chess {
        let mut pos = Chess::default();
        for san in moves.split(' ').filter(|m| !m.is_empty()) {
            let m = san.parse::<shakmaty::san::San>().unwrap().to_move(&pos).unwrap();
            pos.play_unchecked(m);
        }
        pos
    }

    fn book() -> HashMap<i64, Opening> {
        let list = [
            ("e4", "B00", "King's Pawn Game"),
            ("d4", "A40", "Queen's Pawn Game"),
            ("Nf3", "A04", "Zukertort Opening"),
            ("e4 e5", "C20", "King's Pawn Game"),
            ("e4 c5", "B20", "Sicilian Defense"),
            ("e4 c5 Nc3", "B23", "Sicilian Defense: Closed"),
            ("e4 c5 Nf3 d6", "B50", "Sicilian Defense: Modern Variations"),
        ];
        let entry = |(moves, eco, name): (&str, &str, &str)| {
            (chess::key(&play(moves)), Opening { eco: eco.into(), name: name.into(), moves: moves.into() })
        };
        list.into_iter().map(entry).collect()
    }

    pub struct Client {
        pub app: App,
        dir: std::path::PathBuf,
    }

    /// "mine" and "ref" share one game; in "online" there are accounts of the same name on both sites.
    pub fn client() -> Client {
        let dir = temp_dir("people");
        let mine = Store::open(&dir.join("mine.sqlite")).unwrap();
        let folder = mine.create_collection("Test", None).unwrap();
        mine.insert(folder, &parse(&format!("{FIRST}{MINE}")), false).unwrap();
        let mut reference = ReferenceBuilder::create(&dir.join("ref.sqlite"), "Ref", 40).unwrap();
        for game in parse(&format!("{FIRST}{}", FIRST.replace("2024.03.01", "2024.03.02"))) {
            reference.add(&game).unwrap();
        }
        reference.finish().unwrap();
        let store = Store::open_reference(&dir.join("ref.sqlite")).unwrap();
        let references = vec![Reference { id: "ref".into(), name: "Ref".into(), games: 2, store }];
        let online = Store::open(&dir.join("online.sqlite")).unwrap();
        let account = online.create_collection("Chess.com: AnnaB", None).unwrap();
        online.insert(account, &parse(ACCOUNT), false).unwrap();
        let other = online.create_collection("Lichess: annab", None).unwrap();
        online.insert(other, &parse("[White \"annab\"]\n[Black \"x\"]\n[Date \"2020.01.01\"]\n\n1. d4 *"), false).unwrap();
        let app = App::new(mine, references, vec![], book(), 2, dir.clone()).with_online(online);
        Client { app, dir }
    }

    impl Client {
        pub async fn ask(&self, path: &str, query: &[(&str, &str)]) -> (u16, Value) {
            let encode = |t: &str| {
                t.bytes()
                    .map(|b| if b.is_ascii_alphanumeric() { char::from(b).to_string() } else { format!("%{b:02X}") })
                    .collect::<String>()
            };
            let query: Vec<_> = query.iter().map(|(k, v)| format!("{k}={}", encode(v))).collect();
            let request = Request::builder().uri(format!("/api{path}?{}", query.join("&"))).header("host", "127.0.0.1:7327");
            let response = self.app.clone().router(None, 7327).oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
            let status = response.status().as_u16();
            let body = response.into_body().collect().await.unwrap().to_bytes();
            (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
        }

        pub async fn get(&self, path: &str, query: &[(&str, &str)]) -> Value {
            let (status, body) = self.ask(path, query).await;
            assert_eq!(status, 200, "{path} {body}");
            body
        }
    }

    impl Drop for Client {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    pub const ANNA: &str = r#"[{"source":"mine","name":"berg, anna"},{"source":"ref","name":"Berg, Anna"},{"source":"mine","name":"Nobody"},{"source":"gone","name":"Berg, Anna"},{"source":"online","name":"annab","collection":1}]"#;

    #[tokio::test]
    async fn people_are_found_in_every_database() {
        let c = client();
        let found = c.get("/people", &[("q", "berg")]).await;
        let hits: Vec<_> = found
            .as_array()
            .unwrap()
            .iter()
            .map(|f| (f["who"]["source"].as_str().unwrap(), f["games"].as_i64().unwrap()))
            .collect();
        assert_eq!(hits, [("mine", 3), ("ref", 2), ("mine", 1)]);
        assert_eq!(
            found[0],
            json!({ "who": { "source": "mine", "name": "Berg, Anna" }, "games": 3, "elo": 2010, "last": "2024-06-01" })
        );
        // Accounts are listed one by one, their opponents not at all.
        assert_eq!(
            c.get("/people", &[("q", "annab")]).await,
            json!([
                { "who": { "source": "online", "name": "AnnaB", "collection": 1 }, "games": 2, "elo": 1810, "last": "2025-02-02" },
                { "who": { "source": "online", "name": "annab", "collection": 2 }, "games": 1, "elo": null, "last": "2020-01-01" },
            ])
        );
        assert_eq!(c.get("/people", &[("q", "rival")]).await, json!([]));
        // The start of a word beats more games.
        assert_eq!(c.get("/people", &[("q", "mann")]).await.as_array().unwrap().len(), 1);
        let all = c.get("/people", &[("limit", "2")]).await;
        assert_eq!((all.as_array().unwrap().len(), &all[0]["who"]["name"]), (2, &json!("Berg, Anna")));
        assert_eq!(c.ask("/people", &[("q", &"x".repeat(201))]).await.0, 400);
    }

    #[tokio::test]
    async fn a_person_is_the_union_of_all_names() {
        let c = client();
        // The game that both databases have counts for the first.
        assert_eq!(
            c.get("/people/sources", &[("who", ANNA)]).await,
            json!([
                { "source": "mine", "name": "Berg, Anna", "games": 3 },
                { "source": "ref", "name": "Berg, Anna", "games": 1 },
                { "source": "online", "collection": 1, "name": "annab", "games": 2 },
            ])
        );
        let games = async |who: &str| {
            let counts = c.get("/people/sources", &[("who", who)]).await;
            counts.as_array().unwrap().iter().map(|c| c["games"].as_u64().unwrap()).collect::<Vec<_>>()
        };
        assert_eq!(games(r#"[{"source":"online","name":"annab"}]"#).await, [3], "without a folder both accounts of the name");
        let twice = r#"[{"source":"mine","name":"Berg, Anna"},{"source":"mine","name":"Stein, Emil"},{"source":"mine","name":"BERG,Anna"}]"#;
        assert_eq!(games(twice).await, [3, 0, 0]);
    }

    #[tokio::test]
    async fn the_explorer_takes_the_filter_of_the_lists() {
        let c = client();
        let games = async |side: &str, filter: &str| {
            let query = [("who", ANNA), ("side", side), ("fen", START), ("filter", filter)];
            c.get("/people/explorer", &query).await["total"]["games"].as_u64().unwrap()
        };
        assert_eq!(games("white", "{}").await, 4);
        assert_eq!(games("white", r#"{"speeds":["classical"]}"#).await, 2);
        assert_eq!(games("black", r#"{"speeds":["classical"]}"#).await, 0);
        assert_eq!(games("white", r#"{"opponent":"stein","result":"win"}"#).await, 2);
        assert_eq!(games("white", r#"{"from":"2025"}"#).await, 1);
        assert_eq!(games("white", r#"{"minElo":1700,"eloOf":"opponent"}"#).await, 3);
        assert_eq!(games("white", r#"{"tags":{"Site":"chess.com"}}"#).await, 1);
        assert_eq!(games("white", r#"{"fen":"4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"}"#).await, 4, "the explorer has its own position");
    }

    #[tokio::test]
    async fn the_explorer_counts_transpositions_and_ends() {
        let c = client();
        let at = async |moves: &str, side: &str| {
            let fen = chess::to_fen(&play(moves));
            c.get("/people/explorer", &[("who", ANNA), ("side", side), ("fen", &fen)]).await
        };
        let start = at("", "white").await;
        assert_eq!(
            (&start["total"]["games"], &start["moves"][0]["san"], &start["moves"][0]["uci"]),
            (&json!(4), &json!("e4"), &json!("e2e4"))
        );
        assert_eq!((&start["moves"][0]["tally"]["games"], &start["moves"][0]["recent"]), (&json!(3), &json!(3)));
        assert_eq!((&start["moves"][1]["last"], &start["moves"][1]["recent"]), (&json!("2023-01-05"), &json!(0)));
        assert_eq!((&start["games"][0]["date"], &start["games"][0]["source"]), (&json!("2025-02-01"), &json!("online")));
        // 1. Nf3 c5 2. e4 d6 ends here, so there is a game more than moves.
        let modern = at("e4 c5 Nf3 d6", "white").await;
        assert_eq!((&modern["total"]["games"], &modern["moves"][0]["tally"]["games"]), (&json!(3), &json!(2)));
        assert_eq!(at("e4 c5", "white").await["total"]["games"], 3);
        assert_eq!(at("e4 c5", "black").await["total"]["games"], 0);
        assert_eq!(at("", "black").await["total"]["games"], 2);
    }

    #[tokio::test]
    async fn the_explorer_goes_deeper_than_the_index_in_memory() {
        let c = client();
        let folder = c.app.inner.mine.create_collection("Long", None).unwrap();
        let line = "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7";
        c.app.inner.mine.insert(folder, &parse(&format!("[White \"Doe, Jo\"]\n\n{line} *")), false).unwrap();
        let fen = chess::to_fen(&play(line.strip_suffix(" Qc7").unwrap()));
        let who = r#"[{"source":"mine","name":"Doe, Jo"}]"#;
        let e = c.get("/people/explorer", &[("who", who), ("side", "white"), ("fen", &fen)]).await;
        assert_eq!((&e["total"]["games"], &e["moves"][0]["san"]), (&json!(1), &json!("Qc7")));
    }

    #[test]
    fn games_of_reference_databases_are_known_to_the_end() {
        let dir = temp_dir("replayed");
        let line = "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7";
        let mut reference = ReferenceBuilder::create(&dir.join("ref.sqlite"), "Ref", 4).unwrap();
        for game in parse(&format!("[White \"Doe, Jo\"]\n\n{line} *\n\n[White \"Doe, Jo\"]\n\n1. e4 d5 2. exd5 *")) {
            reference.add(&game).unwrap();
        }
        reference.finish().unwrap();
        let store = Store::open_reference(&dir.join("ref.sqlite")).unwrap();
        let source = Source { id: "ref".into(), index: index(&store).unwrap(), store };
        let game = |i: usize| View { index: &source.index, source: "ref", game: &source.index.games[i], side: 0 };
        let games = [game(0), game(1)];
        let names = HashMap::new();
        let sources = std::slice::from_ref(&source);
        let at = |moves: &str| explore(sources, &names, &play(moves), &games, Day::default()).unwrap();
        let before = at(line.strip_suffix(" Qc7").unwrap());
        assert_eq!((before.total.games, before.moves[0].san.as_str()), (1, "Qc7"));
        let end = at(line);
        assert_eq!((end.total.games, end.moves.len()), (1, 0));
        assert_eq!(at("").total.games, 2);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn common_positions_are_looked_up_game_by_game() {
        let dir = temp_dir("reached");
        let store = Store::open(&dir.join("db.sqlite")).unwrap();
        let folder = store.create_collection("Many", None).unwrap();
        let mut games = parse("1. e4 *\n\n1. d4 *\n\n1. e4 e5 *").into_iter().cycle();
        let games: Vec<_> = (0..3000).filter_map(|_| games.next()).collect();
        store.insert(folder, &games, false).unwrap();
        let start = chess::key(&Chess::default());
        // Few games far apart: reading stops at the limit, and the rest is looked up.
        for ids in [vec![1, 2, 1016, 1017, 1500, 2999, 3000], vec![1, 3000], (1..=3000).collect(), vec![7], vec![9000]] {
            let found = reached(&store, start, &ids).unwrap();
            let want: Vec<i64> = ids.iter().copied().filter(|i| *i <= 3000).collect();
            assert_eq!(found.iter().map(|(id, _)| *id).collect::<Vec<_>>(), want);
            assert!(found.iter().all(|(_, code)| code.is_some()));
        }
        let e4 = chess::key(&play("e4"));
        let all: Vec<i64> = (1..=3000).collect();
        let found = reached(&store, e4, &all).unwrap();
        assert_eq!((found.len(), found.iter().filter(|(_, code)| code.is_none()).count()), (2000, 1000));
        assert!(reached(&store, start, &[]).unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn nobody_has_no_games() {
        let c = client();
        for who in [
            r#"[{"source":"mine","name":"Nobody"}]"#,
            r#"[{"source":"gone","name":"Berg, Anna"}]"#,
            r#"[{"source":"mine","name":"Berg, Anna","collection":99}]"#,
        ] {
            assert_eq!(c.ask("/people/sources", &[("who", who)]).await, (200, json!([])), "{who}");
            for query in [vec![("who", who)], vec![("who", who), ("filter", r#"{"result":"win"}"#)]] {
                let (status, body) = c.ask("/games", &query).await;
                assert_eq!((status, &body["total"], &body["games"]), (200, &json!(0), &json!([])), "{who}");
            }
            let (status, body) = c.ask("/people/explorer", &[("who", who), ("side", "white"), ("fen", START)]).await;
            assert_eq!((status, &body["moves"]), (200, &json!([])), "{who}");
            assert_eq!(c.ask("/games/fields", &[("who", who)]).await, (200, json!([])), "{who}");
        }
    }

    #[tokio::test]
    async fn odd_requests_are_refused() {
        let c = client();
        let status = async |path: &str, query: &[(&str, &str)]| c.ask(path, query).await.0;
        let one = r#"{"source":"mine","name":"Berg, Anna"}"#;
        let long = format!(r#"[{{"source":"mine","name":"{}"}}]"#, "x".repeat(201));
        for who in ["", "[]", "{}", r#"[{"source":"mine","name":"x","sql":1}]"#, &long, &format!("[{}]", [one; 21].join(","))] {
            for path in ["/people/sources", "/games", "/games/fields"] {
                assert_eq!(status(path, &[("who", who)]).await, 400, "{path} {who}");
            }
        }
        for filter in
            ["", r#"{"speeds":["slow"]}"#, r#"{"months":1}"#, r#"{"minElo":99999}"#, r#"{"me":"x"}"#, r#"{"tags":{"a b":"x"}}"#]
        {
            let query = [("who", ANNA), ("side", "white"), ("fen", START), ("filter", filter)];
            assert_eq!(status("/people/explorer", &query).await, 400, "{filter}");
        }
        assert_eq!(status("/people/explorer", &[("who", ANNA), ("side", "white"), ("fen", "nonsense")]).await, 400);
        assert_eq!(status("/people/explorer", &[("who", ANNA), ("side", "green"), ("fen", START)]).await, 400);
        for path in ["/people/openings", "/people/games", "/people/profile"] {
            assert_eq!(status(path, &[("who", ANNA)]).await, 404);
        }
    }
}
