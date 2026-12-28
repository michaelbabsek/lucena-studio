//! The opening tree of a database as one picture.
//!
//! The explorer counts positions, so with transpositions the moves after a position add up to more games than the
//! move that led there. A picture whose areas are shares needs every game exactly once per level. The atlas therefore
//! follows the move orders themselves, on a compact copy of all openings in memory.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, PoisonError},
};

use axum::{
    Extension, Json, Router,
    extract::{Query, State},
    response::IntoResponse,
    routing::get,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Position, uci::UciMove};

use crate::{
    api::{App, Opening, Reply, blocking},
    chess,
    store::{Filter, OWN, Store, StoreError},
};

/// Openings end well before this; it bounds the memory per game to 128 bytes.
const MAX_PLIES: usize = 64;
const MAX_DEPTH: usize = 8;
/// Branches with a smaller part of the picture than this would be thinner than a pixel. Zooming loads them.
const FINEST: u32 = 1500;

pub fn routes() -> Router<App> {
    Router::new().route("/atlas", get(atlas)).layer(Extension(Arc::new(Cache::default())))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AtlasQuery {
    source: String,
    fen: String,
    /// Moves in UCI from `fen` to the position the picture starts from, separated by commas.
    #[serde(default)]
    moves: String,
    #[serde(default = "default_depth")]
    depth: usize,
    /// Leaves out moves with fewer games.
    #[serde(default)]
    min: u32,
    min_elo: Option<u16>,
    player: Option<String>,
    color: Option<String>,
    /// Second database, whose games are counted along the same moves.
    against: Option<String>,
    against_min_elo: Option<u16>,
}

impl AtlasQuery {
    fn player(&self) -> Option<Filter> {
        let name = self.player.as_deref().map(str::trim).filter(|p| !p.is_empty())?;
        Some(Filter { player: Some(name.into()), color: self.color.clone(), ..Filter::default() })
    }
}

fn default_depth() -> usize {
    6
}

#[derive(Serialize)]
struct Atlas {
    /// Results as white wins, draws, black wins.
    games: [u32; 3],
    /// White's score in percent over all games of the selection, whatever the opening.
    average: f64,
    /// Games of the second database here.
    other: Option<u32>,
    opening: Option<Opening>,
    children: Vec<Branch>,
}

#[derive(Serialize)]
struct Branch {
    uci: String,
    san: String,
    games: [u32; 3],
    #[serde(skip_serializing_if = "Option::is_none")]
    other: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    opening: Option<Opening>,
    /// Branches with the same number reach the same position by different move orders.
    #[serde(skip_serializing_if = "Option::is_none")]
    twin: Option<u32>,
    #[serde(skip)]
    key: i64,
    children: Vec<Branch>,
}

async fn atlas(
    State(app): State<App>,
    Extension(cache): Extension<Arc<Cache>>,
    Query(q): Query<AtlasQuery>,
) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    let against = q.against.as_deref().map(|id| Ok::<_, crate::api::Failure>((id.to_owned(), app.store(id)?))).transpose()?;
    Ok(Json(
        blocking(move || {
            let (root, opening) = follow(&app.inner.openings, &q.fen, &q.moves)?;
            let depth = q.depth.clamp(1, MAX_DEPTH);
            let games = cache.games(&q.source, &store)?;
            let chosen = games.choose(&store, q.min_elo, q.player())?;
            let tree = games.tree(&games.reaching(&store, &root, chosen.as_ref())?, depth);
            let other = match &against {
                Some((id, store)) => {
                    let games = cache.games(id, store)?;
                    let chosen = games.choose(store, q.against_min_elo, None)?;
                    Some(games.tree(&games.reaching(store, &root, chosen.as_ref())?, depth))
                }
                None => None,
            };
            let average = games.average(chosen.as_ref());
            Ok(Atlas { opening, ..draw(&app.inner.openings, &root, &tree, other.as_deref(), q.min, average) })
        })
        .await?,
    ))
}

#[derive(Default)]
struct Cache {
    sources: Mutex<HashMap<String, Slot>>,
}

type Slot = Arc<Mutex<Option<(Signature, Arc<Games>)>>>;
type Signature = [i64; 4];

impl Cache {
    fn games(&self, id: &str, store: &Store) -> Result<Arc<Games>, StoreError> {
        let slot = self.sources.lock().unwrap_or_else(PoisonError::into_inner).entry(id.to_owned()).or_default().clone();
        // Held while loading, so that two windows do not read the same database twice.
        let mut slot = slot.lock().unwrap_or_else(PoisonError::into_inner);
        store.read(|c| {
            // Reference databases never change. In the others, this scan notices every edit that matters here.
            let now = if matches!(id, "mine" | crate::api::ONLINE) { signature(c)? } else { [0; 4] };
            if let Some((then, games)) = slot.as_ref()
                && *then == now
            {
                return Ok(games.clone());
            }
            let games = Arc::new(Games::load(c)?);
            *slot = Some((now, games.clone()));
            Ok(games)
        })
    }
}

fn signature(c: &Connection) -> Result<Signature, StoreError> {
    let sql = format!(
        "SELECT count(*), ifnull(max(id), 0), ifnull(sum(fingerprint & 0xffffffff), 0),
           ifnull(sum(ifnull(white_elo, 0) * 7 + ifnull(black_elo, 0)), 0) FROM game WHERE {OWN}"
    );
    Ok(c.query_row(&sql, [], |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?]))?)
}

struct Game {
    id: i64,
    start: Option<Box<str>>,
    first: usize,
    len: usize,
    /// 0 white won, 1 draw, 2 black won.
    result: usize,
    elo: u16,
}

/// All finished games, ordered by their moves: neighbours share the longest possible beginning.
struct Games {
    list: Vec<Game>,
    moves: Vec<u16>,
}

#[derive(Clone, Default)]
struct Node {
    games: [u32; 3],
    children: Vec<(u16, usize)>,
}

fn total(games: [u32; 3]) -> u32 {
    games.iter().sum()
}

impl Games {
    fn load(c: &Connection) -> Result<Self, StoreError> {
        let mut out = Self { list: Vec::new(), moves: Vec::new() };
        let mut q = c.prepare(&format!(
            "SELECT id, start_fen, result, min(ifnull(white_elo, 0), ifnull(black_elo, 0)), substr(moves, 1, {}) FROM game
             WHERE {OWN}",
            MAX_PLIES * 2
        ))?;
        let mut rows = q.query([])?;
        while let Some(r) = rows.next()? {
            let result = match r.get_ref(2)?.as_str().unwrap_or_default() {
                "1-0" => 0,
                "1/2-1/2" => 1,
                "0-1" => 2,
                _ => continue,
            };
            let first = out.moves.len();
            out.moves.extend(chess::unpack(r.get_ref(4)?.as_blob().unwrap_or_default()));
            let start = r.get::<_, Option<String>>(1)?.map(String::into_boxed_str);
            out.list.push(Game { id: r.get(0)?, start, first, len: out.moves.len() - first, result, elo: r.get(3)? });
        }
        let moves = &out.moves;
        out.list.sort_unstable_by(|a, b| {
            let side = |g: &Game| g.first..g.first + g.len;
            a.start.cmp(&b.start).then_with(|| moves[side(a)].cmp(&moves[side(b)]))
        });
        Ok(out)
    }

    fn moves(&self, g: &Game) -> &[u16] {
        &self.moves[g.first..g.first + g.len]
    }

    /// Marks the games the filter lets through; `None` means all.
    fn choose(&self, store: &Store, min_elo: Option<u16>, player: Option<Filter>) -> Result<Option<Vec<bool>>, StoreError> {
        let ids = player.map(|f| store.ids(&f)).transpose()?.map(HashSet::<i64>::from_iter);
        let min = min_elo.unwrap_or(0);
        if min == 0 && ids.is_none() {
            return Ok(None);
        }
        Ok(Some(self.list.iter().map(|g| g.elo >= min && ids.as_ref().is_none_or(|ids| ids.contains(&g.id))).collect()))
    }

    fn average(&self, chosen: Option<&Vec<bool>>) -> f64 {
        let mut sum = [0; 3];
        for (i, g) in self.list.iter().enumerate() {
            if chosen.is_none_or(|c| c[i]) {
                sum[g.result] += 1;
            }
        }
        if total(sum) == 0 { 50.0 } else { (f64::from(sum[0]) + f64::from(sum[1]) / 2.0) / f64::from(total(sum)) * 100.0 }
    }

    /// Every chosen game that reaches the position by any move order, with the ply at which it does.
    fn reaching(&self, store: &Store, root: &Chess, chosen: Option<&Vec<bool>>) -> Result<Vec<(usize, usize)>, StoreError> {
        let key = chess::key(root);
        let games = self.list.iter().enumerate().filter(|(i, _)| chosen.is_none_or(|c| c[*i]));
        let at_start = key == chess::key(&Chess::default());
        // Every game begins at the start, except the ones with a position of their own; reference databases have none.
        let ids = if at_start && self.list.iter().all(|g| g.start.is_none()) {
            HashSet::new()
        } else {
            store.read(|c| {
                let mut q = c.prepare_cached("SELECT game FROM position WHERE hash = ?")?;
                Ok(q.query_map([key], |r| r.get(0))?.collect::<rusqlite::Result<HashSet<i64>>>()?)
            })?
        };
        let mut out = Vec::with_capacity(ids.len());
        // Positions along the previous game; the next one only replays what differs.
        let mut start: Option<&Option<Box<str>>> = None;
        let mut played: &[u16] = &[];
        let mut positions: Vec<(Chess, i64)> = Vec::new();
        for (i, g) in games {
            if at_start && g.start.is_none() {
                out.push((i, 0));
                continue;
            }
            if !ids.contains(&g.id) {
                continue;
            }
            let moves = self.moves(g);
            if start == Some(&g.start) {
                let shared = played.iter().zip(moves).take_while(|(a, b)| a == b).count();
                positions.truncate(shared + 1);
            } else {
                let first = g.start.as_deref().map_or_else(|| Ok(Chess::default()), chess::parse_fen)?;
                positions.clear();
                positions.push((first.clone(), chess::key(&first)));
                start = Some(&g.start);
            }
            played = moves;
            let mut ply = positions.iter().position(|(_, k)| *k == key);
            while ply.is_none() {
                let done = positions.len() - 1;
                let Some((last, _)) = positions.last() else { break };
                let Some(m) = moves.get(done).and_then(|m| chess::decode(*m)?.to_move(last).ok()) else { break };
                let mut next = last.clone();
                next.play_unchecked(m);
                let k = chess::key(&next);
                positions.push((next, k));
                ply = (k == key).then_some(done + 1);
            }
            // Reached only after the moves kept here: the game counts, its next move is unknown.
            out.push((i, ply.unwrap_or(moves.len())));
        }
        Ok(out)
    }

    /// Counts the continuations of games from the given plies on. Node 0 is the position they share.
    fn tree(&self, games: &[(usize, usize)], depth: usize) -> Vec<Node> {
        let mut nodes = vec![Node::default()];
        for (i, ply) in games {
            let g = &self.list[*i];
            let mut at = 0;
            nodes[at].games[g.result] += 1;
            for m in self.moves(g)[*ply..].iter().take(depth) {
                let known = nodes[at].children.iter().find(|(c, _)| c == m).map(|(_, n)| *n);
                at = known.unwrap_or_else(|| {
                    let new = nodes.len();
                    nodes[at].children.push((*m, new));
                    nodes.push(Node::default());
                    new
                });
                nodes[at].games[g.result] += 1;
            }
        }
        nodes
    }
}

/// The position after the moves and the last opening name on the way there.
fn follow(openings: &HashMap<i64, Opening>, fen: &str, moves: &str) -> Result<(Chess, Option<Opening>), StoreError> {
    let mut pos = chess::parse_fen(fen)?;
    let mut opening = openings.get(&chess::key(&pos));
    for uci in moves.split(',').filter(|m| !m.is_empty()) {
        let m = uci.parse::<UciMove>().ok().and_then(|m| m.to_move(&pos).ok());
        pos.play_unchecked(m.ok_or_else(|| StoreError::Invalid("illegal move before the picture".into()))?);
        opening = openings.get(&chess::key(&pos)).or(opening);
    }
    Ok((pos, opening.cloned()))
}

fn draw(openings: &HashMap<i64, Opening>, root: &Chess, tree: &[Node], other: Option<&[Node]>, min: u32, average: f64) -> Atlas {
    let games = tree[0].games;
    let brush = Brush { openings, tree, other, min: min.max(total(games) / FINEST).max(1) };
    let mut children = brush.branches(root, 0, Some(0));
    let mut seen = HashMap::new();
    count_keys(&children, &mut seen);
    let mut numbers = HashMap::new();
    mark_twins(&mut children, &seen, &mut numbers);
    Atlas { games, average, other: other.map(|o| total(o[0].games)), opening: None, children }
}

struct Brush<'a> {
    openings: &'a HashMap<i64, Opening>,
    tree: &'a [Node],
    other: Option<&'a [Node]>,
    min: u32,
}

impl Brush<'_> {
    fn branches(&self, pos: &Chess, node: usize, other: Option<usize>) -> Vec<Branch> {
        let mut out: Vec<Branch> = self.tree[node]
            .children
            .iter()
            .filter(|(_, n)| total(self.tree[*n].games) >= self.min)
            .filter_map(|(m, n)| {
                let (san, uci) = chess::describe(pos, *m)?;
                let mut after = pos.clone();
                after.play_unchecked(chess::decode(*m)?.to_move(pos).ok()?);
                let key = chess::key(&after);
                let there = self.other.zip(other).and_then(|(o, n)| o[n].children.iter().find(|(c, _)| c == m).map(|(_, n)| *n));
                Some(Branch {
                    uci,
                    san,
                    games: self.tree[*n].games,
                    other: self.other.map(|o| there.map_or(0, |t| total(o[t].games))),
                    opening: self.openings.get(&key).cloned(),
                    twin: None,
                    key,
                    children: self.branches(&after, *n, there),
                })
            })
            .collect();
        out.sort_by(|a, b| total(b.games).cmp(&total(a.games)).then_with(|| a.san.cmp(&b.san)));
        out
    }
}

fn count_keys(branches: &[Branch], seen: &mut HashMap<i64, u32>) {
    for b in branches {
        *seen.entry(b.key).or_default() += 1;
        count_keys(&b.children, seen);
    }
}

fn mark_twins(branches: &mut [Branch], seen: &HashMap<i64, u32>, numbers: &mut HashMap<i64, u32>) {
    for b in branches {
        if seen.get(&b.key).is_some_and(|n| *n > 1) {
            let next = numbers.len() as u32;
            b.twin = Some(*numbers.entry(b.key).or_insert(next));
        }
        mark_twins(&mut b.children, seen, numbers);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pgn;

    const START: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const GAMES: &str = "[White \"A\"]\n[WhiteElo \"2500\"]\n[BlackElo \"2400\"]\n[Result \"1-0\"]\n\n1. d4 Nf6 2. c4 e6 3. Nc3 1-0\n\n\
        [White \"B\"]\n[Result \"1/2-1/2\"]\n\n1. c4 e6 2. d4 Nf6 3. Nf3 1/2-1/2\n\n\
        [White \"B\"]\n[Result \"0-1\"]\n\n1. d4 Nf6 2. c4 e6 3. Nf3 0-1\n\n\
        [White \"C\"]\n[Result \"*\"]\n\n1. e4 *\n";

    fn store(name: &str) -> (std::path::PathBuf, Store) {
        let dir = std::env::temp_dir().join(format!("lucena-atlas-{name}-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        let store = Store::open(&dir.join("test.sqlite")).unwrap();
        let id = store.create_collection("Test", None).unwrap();
        let games: Vec<_> = pgn::read_all(GAMES).into_iter().map(|g| g.unwrap()).collect();
        store.insert(id, &games, false).unwrap();
        (dir, store)
    }

    fn query(player: Option<&str>, min_elo: Option<u16>) -> AtlasQuery {
        AtlasQuery {
            source: "mine".into(),
            fen: START.into(),
            moves: String::new(),
            depth: 6,
            min: 0,
            min_elo,
            player: player.map(Into::into),
            color: None,
            against: None,
            against_min_elo: None,
        }
    }

    fn picture(store: &Store, fen: &str, q: &AtlasQuery) -> Atlas {
        let games = store.read(Games::load).unwrap();
        let root = chess::parse_fen(fen).unwrap();
        let chosen = games.choose(store, q.min_elo, q.player()).unwrap();
        let tree = games.tree(&games.reaching(store, &root, chosen.as_ref()).unwrap(), 6);
        draw(&HashMap::new(), &root, &tree, Some(&tree), 0, games.average(chosen.as_ref()))
    }

    #[test]
    fn every_game_counts_once_per_level() {
        let (dir, store) = store("levels");
        let all = picture(&store, START, &query(None, None));
        assert_eq!((all.games, all.average), ([1, 1, 1], 50.0));
        let first: Vec<_> = all.children.iter().map(|b| (b.san.as_str(), b.games, b.other)).collect();
        assert_eq!(first, [("d4", [1, 0, 1], Some(2)), ("c4", [0, 1, 0], Some(1))]);
        let king = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        assert_eq!(picture(&store, king, &query(None, None)).games, [0; 3], "unfinished games have no result");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn totals_agree_with_the_explorer_and_leave_out_demo_games() {
        let (dir, store) = store("totals");
        let from_start = "[FEN \"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1\"]\n\n1. d4 1-0\n\n";
        // Knights go back and forth, so that the last move comes long after the moves the atlas keeps.
        let long = format!("1. d4 d5 {} e6 1-0\n\n", "Nf3 Nf6 Ng1 Ng8 ".repeat(20) + "e3");
        let add = |folder, pgn: &str| {
            let games: Vec<_> = pgn::read_all(pgn).into_iter().map(|g| g.unwrap()).collect();
            store.insert(folder, &games, false).unwrap();
        };
        add(1, &format!("{from_start}{long}"));
        let demo = store.create_collection("Demo", None).unwrap();
        store.mark_sample(demo).unwrap();
        add(demo, "[White \"B\"]\n\n1. d4 Nf6 1-0\n");
        let mut found = Vec::new();
        for line in ["", "d4", "d4 Nf6 c4 e6 Nf3", "d4 Nf6", "d4 d5 e3 e6", "e4"] {
            let game = pgn::read_all(&format!("{line} *")).remove(0);
            let key = |pos: &Chess| chess::to_fen(pos);
            let mut pos = Chess::default();
            for code in game.map(|g| g.moves).unwrap_or_default() {
                pos.play_unchecked(chess::decode(code).unwrap().to_move(&pos).unwrap());
            }
            for player in [None, Some("B")] {
                let q = query(player, None);
                let filter = q.player().unwrap_or_default();
                let explorer = store.explorer(&key(&pos), &filter).unwrap().total;
                assert_eq!(i64::from(total(picture(&store, &key(&pos), &q).games)), explorer, "{line} {player:?}");
                found.push(explorer);
            }
        }
        assert_eq!(found, [5, 2, 4, 1, 2, 2, 2, 1, 1, 0, 0, 0]);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn move_orders_stay_apart_from_the_start_and_join_at_the_position() {
        let (dir, store) = store("orders");
        let all = picture(&store, START, &query(None, None));
        let end = |b: &Branch| b.children[0].children[0].children[0].twin;
        assert!(end(&all.children[0]).is_some());
        assert_eq!(end(&all.children[0]), end(&all.children[1]));

        let joined = "rnbqkb1r/pppp1ppp/4pn2/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3";
        let here = picture(&store, joined, &query(None, None));
        let next: Vec<_> = here.children.iter().map(|b| (b.san.as_str(), b.games)).collect();
        assert_eq!((here.games, next), ([1, 1, 1], vec![("Nf3", [0, 1, 1]), ("Nc3", [1, 0, 0])]));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_last_opening_name_stays_until_the_next_one() {
        let (pawn, _) = follow(&HashMap::new(), START, "e2e4").unwrap();
        let openings = HashMap::from([(
            chess::key(&pawn),
            Opening { eco: "B00".into(), name: "King's Pawn Game".into(), moves: "1. e4".into() },
        )]);
        let (pos, opening) = follow(&openings, START, "e2e4,e7e5,g1f3,b8c6,f1c4,f8c5,e1g1").unwrap();
        assert_eq!(opening.unwrap().eco, "B00");
        assert!(chess::to_fen(&pos).starts_with("r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b"));
        assert!(follow(&openings, START, "e2e4,e2e4").is_err());
    }

    #[test]
    fn filters_by_player_and_rating() {
        let (dir, store) = store("filter");
        assert_eq!(picture(&store, START, &query(Some("B"), None)).games, [0, 1, 1]);
        assert_eq!(picture(&store, START, &query(None, Some(2400))).games, [1, 0, 0]);
        assert_eq!(picture(&store, START, &query(None, Some(2450))).games, [0; 3]);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn edits_to_own_games_are_noticed() {
        let (dir, store) = store("edits");
        let cache = Cache::default();
        let before = cache.games("mine", &store).unwrap();
        assert!(Arc::ptr_eq(&before, &cache.games("mine", &store).unwrap()));
        store.delete_games(&[1]).unwrap();
        assert_eq!(cache.games("mine", &store).unwrap().list.len(), 2);
        std::fs::remove_dir_all(dir).ok();
    }
}
