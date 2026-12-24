//! Compares the user's games with a reference database and finds unanswered moves.
//!
//! The own games of one colour become a tree of positions. Walking it from the start gives every position a `reach`:
//! the chance that it comes up. Own moves count as often as they were played (or fully, once an answer is fixed),
//! opponents' moves by their share in the reference database, corrected by what really happened in own games.

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::{
    Json, Router,
    extract::{Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use rusqlite::{Connection, OptionalExtension, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::json;
use shakmaty::{Chess, Color, Position, uci::UciMove};

use crate::{
    api::{App, Opening, Reply, bad, blocking},
    chess::{self, ChessError},
    store::{Name, OWN, Result, SERIOUS, Store, StoreError},
};

/// `mv` is the fixed answer; without one the position is marked as not important.
const TABLE: &str = "CREATE TABLE IF NOT EXISTS repertoire (
    hash INTEGER PRIMARY KEY, white INTEGER NOT NULL, line BLOB NOT NULL, mv INTEGER,
    adopted INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL DEFAULT (date('now', 'localtime'))) STRICT";

/// Positions that come up less often than this are ignored.
const MIN_REACH: f64 = 0.004;
/// The reference shares weigh as much as this many own games.
const PRIOR: f64 = 30.0;
/// From this many games on, own play counts as a habit.
const HABIT: u32 = 3;
const MAX_GAPS: usize = 150;
const MAX_LINE: usize = 60;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/repertoire", get(entries).put(save).delete(remove))
        .route("/repertoire/gaps", get(gaps))
        .route("/repertoire/players", get(players))
        .route("/repertoire/adopt", post(adopt).delete(unadopt))
        .route("/repertoire/pgn", get(export))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Side {
    White,
    Black,
}

impl From<Side> for Color {
    fn from(side: Side) -> Self {
        Self::from_white(side == Side::White)
    }
}

/// Games won, drawn and lost by White.
type Results = [i64; 3];

/// Points of `color` from 0 to 1.
fn points(r: Results, color: Color) -> Option<f64> {
    let total: i64 = r.iter().sum();
    let white = (r[0] as f64 + r[1] as f64 / 2.0) / total as f64;
    (total > 0).then_some(if color.is_white() { white } else { 1.0 - white })
}

#[derive(Default, Clone, Copy)]
struct Tally {
    games: u32,
    decided: u32,
    points: f64,
}

impl Tally {
    fn add(&mut self, points: Option<f64>) {
        self.games += 1;
        if let Some(p) = points {
            self.decided += 1;
            self.points += p;
        }
    }

    fn score(&self) -> Option<f64> {
        (self.decided > 0).then(|| self.points / f64::from(self.decided))
    }
}

#[derive(Default)]
struct Own {
    all: Tally,
    moves: BTreeMap<u16, Tally>,
    /// Games after the answer was fixed, and how many of them ignored it.
    since: (u32, u32),
}

impl Own {
    /// Most played move; the lower code wins a tie, so that results are stable.
    fn main(&self) -> Option<(u16, Tally)> {
        self.moves.iter().map(|(m, t)| (*m, *t)).max_by_key(|(m, t)| (t.games, std::cmp::Reverse(*m)))
    }

    /// The move the player reliably chooses here: half of all games, or simply often enough.
    fn habit(&self) -> Option<(u16, Tally)> {
        self.main().filter(|(_, t)| self.all.games >= HABIT && (t.games * 2 >= self.all.games || t.games >= 8))
    }
}

struct Fixed {
    mv: Option<u16>,
    /// Taken over from the games in bulk. It then still counts like the habit it was: without a decision by hand,
    /// poor results stay visible and other own moves keep their weight.
    adopted: bool,
    created: String,
}

impl Fixed {
    fn decided(&self) -> Option<u16> {
        self.mv.filter(|_| !self.adopted)
    }
}

struct Stored {
    moves: Vec<u16>,
    points: Option<f64>,
    date: String,
}

/// Several spellings are separated by semicolons. Each one matches exactly or, if there is no such name and it is not in
/// quotes, by its words.
fn own_games(c: &Connection, names: &str, color: Color, collection: Option<i64>, plies: usize) -> Result<Vec<Stored>> {
    let (column, win, loss) = if color.is_white() { ("white", "1-0", "0-1") } else { ("black", "0-1", "1-0") };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for name in names.split(';').map(str::trim).filter(|n| !n.is_empty()).take(10) {
        let tries = if name.starts_with('"') { Name::list(name) } else { vec![Name::exact(name), Name::words(name)] };
        for name in tries {
            let (test, values) = name.test(column);
            let mut args: Vec<Value> = vec![(plies as i64 * 2).into()];
            args.extend(values);
            let mut inside = OWN;
            if let Some(id) = collection {
                inside = "collection IN (WITH RECURSIVE tree(id) AS
                    (SELECT ? UNION SELECT c.id FROM collection c JOIN tree ON c.parent = tree.id) SELECT id FROM tree)";
                args.push(id.into());
            }
            let mut q = c.prepare_cached(&format!(
                "SELECT id, substr(moves, 1, ?), result, date FROM game WHERE {test} AND start_fen IS NULL AND {SERIOUS} AND {inside}"
            ))?;
            let mut rows = q.query(params_from_iter(args))?;
            let mut found = false;
            while let Some(r) = rows.next()? {
                found = true;
                if !seen.insert(r.get::<_, i64>(0)?) {
                    continue;
                }
                let result: String = r.get(2)?;
                let points = match result.as_str() {
                    r if r == win => Some(1.0),
                    r if r == loss => Some(0.0),
                    "1/2-1/2" => Some(0.5),
                    _ => None,
                };
                out.push(Stored { moves: chess::unpack(&r.get::<_, Vec<u8>>(1)?), points, date: r.get(3)? });
            }
            if found {
                break;
            }
        }
    }
    Ok(out)
}

fn play(pos: &Chess, code: u16) -> Option<Chess> {
    let m = chess::decode(code)?.to_move(pos).ok()?;
    let mut after = pos.clone();
    after.play_unchecked(m);
    Some(after)
}

fn own_tree(games: &[Stored], fixed: &HashMap<i64, Fixed>) -> HashMap<i64, Own> {
    let mut tree: HashMap<i64, Own> = HashMap::new();
    let mut visited = Vec::new();
    for game in games {
        let mut pos = Chess::default();
        visited.clear();
        for code in &game.moves {
            let Some(next) = play(&pos, *code) else { break };
            let key = chess::key(&pos);
            // A repeated position counts once per game.
            if !visited.contains(&key) {
                visited.push(key);
                let own = tree.entry(key).or_default();
                own.all.add(game.points);
                own.moves.entry(*code).or_default().add(game.points);
                if let Some(Fixed { mv: Some(mv), created, .. }) = fixed.get(&key)
                    && game.date > *created
                {
                    own.since.0 += 1;
                    own.since.1 += u32::from(mv != code);
                }
            }
            pos = next;
        }
    }
    tree
}

/// Moves of the reference in one position. Popular positions have precomputed totals.
fn reference_moves(c: &Connection, key: i64) -> Result<Vec<(u16, Results)>> {
    let read = |r: &rusqlite::Row<'_>| Ok((r.get(0)?, [r.get(1)?, r.get(2)?, r.get(3)?]));
    let mut hot = c.prepare_cached("SELECT mv, white, draws, black FROM explorer WHERE hash = ?")?;
    let moves: Vec<_> = hot.query_map([key], read)?.collect::<rusqlite::Result<_>>()?;
    if !moves.is_empty() {
        return Ok(moves);
    }
    let mut live = c.prepare_cached(
        "SELECT p.mv, sum(result = '1-0'), sum(result = '1/2-1/2'), sum(result = '0-1')
         FROM position p CROSS JOIN game ON game.id = p.game WHERE p.hash = ? AND p.mv IS NOT NULL GROUP BY p.mv",
    )?;
    Ok(live.query_map([key], read)?.collect::<rusqlite::Result<_>>()?)
}

fn sum(moves: &[(u16, Results)]) -> Results {
    moves.iter().fold([0; 3], |a, (_, r)| [a[0] + r[0], a[1] + r[1], a[2] + r[2]])
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Reason {
    /// The opponent's move was never or hardly ever met.
    Missing,
    /// Met several times, answered differently each time.
    Undecided,
    /// Fewer points than the reference and the player's level suggest.
    Weak,
    /// The usual move is one that hardly anybody plays.
    Offbeat,
    /// An answer is fixed, newer games ignore it.
    Strayed,
}

/// A position in which the player has to move.
struct Spot {
    key: i64,
    pos: Chess,
    line: Vec<u16>,
    reach: f64,
    share: f64,
    met: Results,
    known: bool,
    ignored: bool,
    /// The user has decided what to do here.
    settled: bool,
    expected: Option<f64>,
    gap: Option<(Reason, f64)>,
}

struct Walk<'a> {
    color: Color,
    plies: usize,
    own: &'a HashMap<i64, Own>,
    fixed: &'a HashMap<i64, Fixed>,
    reference: &'a Connection,
    /// How much better than the reference average the player scores with this colour.
    level: f64,
}

struct Step {
    pos: Chess,
    line: Vec<u16>,
    reach: f64,
    /// The largest single contribution; its line represents the position when lines transpose.
    best: f64,
    share: f64,
    met: Results,
}

impl Walk<'_> {
    fn run(&self) -> Result<Vec<Spot>> {
        let start = Step { pos: Chess::default(), line: Vec::new(), reach: 1.0, best: 1.0, share: 1.0, met: [0; 3] };
        let mut layer = BTreeMap::from([(chess::key(&start.pos), start)]);
        let mut done = HashSet::new();
        let mut spots = Vec::new();
        for _ in 0..self.plies {
            let mut next: BTreeMap<i64, Step> = BTreeMap::new();
            for (key, step) in layer {
                if step.reach < MIN_REACH || !done.insert(key) {
                    continue;
                }
                let children = if step.pos.turn() == self.color {
                    let spot = self.judge(key, &step)?;
                    // Behind a move without an answer nothing is known yet.
                    let open = !spot.known && spot.gap.is_some_and(|g| g.0 == Reason::Missing);
                    let ignored = spot.ignored;
                    spots.push(spot);
                    if open && !ignored { Vec::new() } else { self.own_moves(key) }
                } else {
                    self.replies(key)?
                };
                for (code, chance, share, met) in children {
                    let Some(pos) = play(&step.pos, code) else { continue };
                    let reach = step.reach * chance;
                    let line = || step.line.iter().copied().chain([code]).collect::<Vec<_>>();
                    let known = next.entry(chess::key(&pos)).or_insert_with(|| Step {
                        pos,
                        line: line(),
                        reach: 0.0,
                        best: 0.0,
                        share,
                        met,
                    });
                    known.reach += reach;
                    if reach > known.best {
                        (known.best, known.line, known.share, known.met) = (reach, line(), share, met);
                    }
                }
            }
            layer = next;
        }
        keep_last_weakness(&mut spots, self.own);
        Ok(spots)
    }

    fn own_moves(&self, key: i64) -> Vec<(u16, f64, f64, Results)> {
        if let Some(mv) = self.fixed.get(&key).and_then(Fixed::decided) {
            return vec![(mv, 1.0, 1.0, [0; 3])];
        }
        let Some(own) = self.own.get(&key) else { return Vec::new() };
        own.moves.iter().map(|(mv, t)| (*mv, f64::from(t.games) / f64::from(own.all.games), 1.0, [0; 3])).collect()
    }

    fn replies(&self, key: i64) -> Result<Vec<(u16, f64, f64, Results)>> {
        let reference = reference_moves(self.reference, key)?;
        let total = sum(&reference).iter().sum::<i64>() as f64;
        let own = self.own.get(&key);
        let mut moves: BTreeMap<u16, (f64, Results)> = BTreeMap::new();
        for (mv, r) in reference {
            // One-off tries of others are no reason to prepare something.
            let count = r.iter().sum::<i64>();
            if count >= 10 || own.is_some_and(|o| o.moves.contains_key(&mv)) {
                moves.insert(mv, (count as f64 / total.max(1.0), r));
            }
        }
        for mv in own.into_iter().flat_map(|o| o.moves.keys()) {
            moves.entry(*mv).or_default();
        }
        // A handful of reference games says little about the opponents' habits.
        let prior = PRIOR * (total / 20.0).min(1.0);
        let games = own.map_or(0.0, |o| f64::from(o.all.games));
        let met = |mv: &u16| own.and_then(|o| o.moves.get(mv)).map_or(0.0, |t| f64::from(t.games));
        Ok(moves.iter().map(|(mv, (share, r))| (*mv, (met(mv) + prior * share) / (games + prior).max(1.0), *share, *r)).collect())
    }

    fn judge(&self, key: i64, step: &Step) -> Result<Spot> {
        let none = Own::default();
        let own = self.own.get(&key).unwrap_or(&none);
        let fixed = self.fixed.get(&key);
        let answer = fixed.and_then(|f| f.mv);
        let games = own.all.games;
        // Playing several first moves with White is a choice, not a gap.
        let first = step.line.is_empty();
        let known = answer.is_some() || first || own.habit().is_some();
        let expected = (step.met.iter().sum::<i64>() >= 30)
            .then(|| points(step.met, self.color))
            .flatten()
            .map(|p| (p + self.level).clamp(0.05, 0.95));

        let mut found: Vec<(Reason, f64)> = Vec::new();
        let (since, strayed) = own.since;
        if strayed > 0 && strayed * 5 >= since {
            found.push((Reason::Strayed, 0.6 * f64::from(strayed) / f64::from(since)));
        }
        if !first && fixed.is_none_or(|f| f.adopted) {
            if known {
                // Only results and common practice can speak against a known answer.
            } else if games < HABIT {
                found.push((Reason::Missing, 1.0 / f64::from(1 + games)));
            } else {
                let main = own.main().map_or(0, |(_, t)| t.games);
                found.push((Reason::Undecided, 0.6 * (1.0 - f64::from(main) / f64::from(games))));
            }
            if let (Some(expected), Some(score)) = (expected, own.all.score()) {
                found.extend(weakness(score, expected, own.all.decided).map(|size| (Reason::Weak, size)));
            }
            if known && let Some((mv, _)) = own.main() {
                let fine = expected.zip(own.all.score()).is_some_and(|(e, s)| s >= e);
                let size = offbeat(&reference_moves(self.reference, key)?, mv, self.color);
                found.extend(size.map(|s| (Reason::Offbeat, if fine { s / 2.0 } else { s })));
            }
        }
        Ok(Spot {
            key,
            pos: step.pos.clone(),
            line: step.line.clone(),
            reach: step.reach,
            share: step.share,
            met: step.met,
            known,
            ignored: fixed.is_some_and(|f| f.mv.is_none()),
            settled: fixed.is_some_and(|f| !f.adopted),
            expected,
            gap: found.into_iter().max_by(|a, b| a.1.total_cmp(&b.1)),
        })
    }
}

/// Size of a weakness, or nothing if bad luck explains the result. 0.4 is the usual spread of one game's points.
fn weakness(score: f64, expected: f64, games: u32) -> Option<f64> {
    let (missing, n) = (expected - score, f64::from(games));
    (games >= 5 && missing >= 0.1 && missing * n.sqrt() / 0.4 >= 1.64).then(|| (2.5 * missing * n / (n + 8.0)).min(1.0))
}

/// Size of a deviation from common practice: small by itself, larger if the common moves score better.
fn offbeat(moves: &[(u16, Results)], mv: u16, color: Color) -> Option<f64> {
    let count = |r: &Results| r.iter().sum::<i64>();
    let total: i64 = count(&sum(moves));
    let played = moves.iter().find(|(m, _)| *m == mv).map_or([0; 3], |(_, r)| *r);
    if total < 100 || count(&played) * 20 >= total {
        return None;
    }
    let best = moves.iter().filter(|(_, r)| count(r) * 10 >= total).filter_map(|(_, r)| points(*r, color)).fold(0.0, f64::max);
    let missing = if count(&played) >= 20 { points(played, color).map_or(0.0, |p| (best - p).max(0.0)) } else { 0.0 };
    Some(0.15 + (2.0 * missing).min(0.5))
}

/// A bad line would show up at every move. Only the last position that most of its games share is reported,
/// and nothing once the user has decided on that position.
fn keep_last_weakness(spots: &mut [Spot], own: &HashMap<i64, Own>) {
    let games = |key: i64| own.get(&key).map_or(0, |o| o.all.games);
    let reported: Vec<(Vec<u16>, u32)> = spots
        .iter()
        .filter(|s| s.settled || s.gap.is_some_and(|g| g.0 == Reason::Weak))
        .map(|s| (s.line.clone(), games(s.key)))
        .collect();
    for spot in spots.iter_mut().filter(|s| s.gap.is_some_and(|g| g.0 == Reason::Weak)) {
        let mine = games(spot.key);
        let later =
            |(line, n): &(Vec<u16>, u32)| line.len() == spot.line.len() + 2 && line.starts_with(&spot.line) && n * 10 >= mine * 7;
        if reported.iter().any(later) {
            spot.gap = None;
        }
    }
}

#[derive(Serialize)]
struct MoveName {
    san: String,
    uci: String,
}

fn describe(line: &[u16]) -> Vec<MoveName> {
    let mut pos = Chess::default();
    let mut out = Vec::with_capacity(line.len());
    for code in line {
        let (Some((san, uci)), Some(next)) = (chess::describe(&pos, *code), play(&pos, *code)) else { break };
        out.push(MoveName { san, uci });
        pos = next;
    }
    out
}

/// Name of the last known opening on the way.
fn opening(openings: &HashMap<i64, Opening>, line: &[u16]) -> Option<Opening> {
    let mut pos = Chess::default();
    let mut found = None;
    for code in line {
        pos = play(&pos, *code)?;
        found = openings.get(&chess::key(&pos)).or(found);
    }
    found.cloned()
}

#[derive(Serialize)]
struct OwnMove {
    san: String,
    uci: String,
    games: u32,
    score: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Gap {
    fen: String,
    line: Vec<MoveName>,
    reason: Reason,
    /// Chance that the position comes up in a game with this colour.
    reach: f64,
    importance: f64,
    /// How often the reference plays the last move, and in how many games.
    share: f64,
    reference_games: i64,
    games: u32,
    score: Option<f64>,
    expected: Option<f64>,
    moves: Vec<OwnMove>,
    answer: Option<MoveName>,
    adopted: bool,
    strayed: (u32, u32),
    opening: Option<Opening>,
}

#[derive(Serialize)]
struct Variant {
    line: Vec<MoveName>,
    opening: Option<Opening>,
    reach: f64,
    coverage: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    games: usize,
    score: Option<f64>,
    coverage: f64,
    variants: Vec<Variant>,
    gaps: Vec<Gap>,
    /// Habits that could become fixed answers.
    habits: usize,
}

/// Share of the positions in which an answer is known, weighted by how often they come up.
fn coverage<'a>(spots: impl Iterator<Item = &'a Spot>) -> f64 {
    let (known, all) = spots
        .filter(|s| !s.ignored && !s.line.is_empty())
        .fold((0.0, 0.0), |(k, a), s| (k + if s.known { s.reach } else { 0.0 }, a + s.reach));
    if all > 0.0 { known / all } else { 0.0 }
}

/// Main variations are the first two moves of the board, such as 1.e4 c5.
fn variants(spots: &[Spot], openings: &HashMap<i64, Opening>) -> Vec<Variant> {
    let mut groups: BTreeMap<&[u16], Vec<&Spot>> = BTreeMap::new();
    for spot in spots.iter().filter(|s| !s.line.is_empty() && (s.line.len() > 1 || !s.known)) {
        groups.entry(&spot.line[..spot.line.len().min(2)]).or_default().push(spot);
    }
    let mut out: Vec<Variant> = groups
        .into_iter()
        .map(|(line, spots)| {
            let entry = spots.iter().map(|s| s.line.len()).min().unwrap_or_default();
            Variant {
                line: describe(line),
                opening: opening(openings, line),
                reach: spots.iter().filter(|s| s.line.len() == entry).map(|s| s.reach).sum(),
                coverage: coverage(spots.into_iter()),
            }
        })
        .collect();
    out.sort_by(|a, b| b.reach.total_cmp(&a.reach));
    out.truncate(16);
    out
}

struct Analysis {
    games: usize,
    score: Option<f64>,
    own: HashMap<i64, Own>,
    spots: Vec<Spot>,
}

fn load_fixed(c: &Connection, color: Color) -> Result<HashMap<i64, Fixed>> {
    let mut q = c.prepare("SELECT hash, mv, adopted, created FROM repertoire WHERE white = ?")?;
    let rows =
        q.query_map([color.is_white()], |r| Ok((r.get(0)?, Fixed { mv: r.get(1)?, adopted: r.get(2)?, created: r.get(3)? })))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn analyse(mine: &Store, source: &Store, reference: &Store, q: &GapQuery) -> Result<Analysis> {
    let color = q.color.into();
    let plies = q.depth.clamp(3, 20) * 2;
    let fixed = mine.read(|c| load_fixed(c, color))?;
    let games = source.read(|c| own_games(c, &q.player, color, q.collection, plies))?;
    let own = own_tree(&games, &fixed);
    let start = chess::key(&Chess::default());
    let score = own.get(&start).and_then(|o| o.all.score());
    let spots = reference.read(|c| {
        let average = points(sum(&reference_moves(c, start)?), color);
        // A few games say little about the player's level, so the difference grows with their number.
        let n = own.get(&start).map_or(0.0, |o| f64::from(o.all.decided));
        let level = score.zip(average).map_or(0.0, |(s, a)| (s - a) * n / (n + 10.0));
        Walk { color, plies, own: &own, fixed: &fixed, reference: c, level }.run()
    })?;
    Ok(Analysis { games: games.len(), score, own, spots })
}

fn report(a: &Analysis, fixed: &HashMap<i64, Fixed>, openings: &HashMap<i64, Opening>) -> Report {
    let mut gaps: Vec<(&Spot, Reason, f64)> =
        a.spots.iter().filter(|s| !s.ignored).filter_map(|s| s.gap.map(|(reason, size)| (s, reason, s.reach * size))).collect();
    gaps.sort_by(|a, b| b.2.total_cmp(&a.2));
    gaps.truncate(MAX_GAPS);
    let none = Own::default();
    let gaps = gaps.into_iter().map(|(s, reason, importance)| {
        let own = a.own.get(&s.key).unwrap_or(&none);
        let mut moves: Vec<OwnMove> = own
            .moves
            .iter()
            .filter_map(|(mv, t)| {
                let (san, uci) = chess::describe(&s.pos, *mv)?;
                Some(OwnMove { san, uci, games: t.games, score: t.score() })
            })
            .collect();
        moves.sort_by_key(|m| std::cmp::Reverse(m.games));
        Gap {
            fen: chess::to_fen(&s.pos),
            line: describe(&s.line),
            reason,
            reach: s.reach,
            importance,
            share: s.share,
            reference_games: s.met.iter().sum(),
            games: own.all.games,
            score: own.all.score(),
            expected: s.expected,
            moves,
            answer: fixed
                .get(&s.key)
                .and_then(|f| f.mv)
                .and_then(|m| chess::describe(&s.pos, m))
                .map(|(san, uci)| MoveName { san, uci }),
            adopted: fixed.get(&s.key).is_some_and(|f| f.adopted),
            strayed: own.since,
            opening: opening(openings, &s.line),
        }
    });
    Report {
        games: a.games,
        score: a.score,
        coverage: coverage(a.spots.iter()),
        variants: variants(&a.spots, openings),
        gaps: gaps.collect(),
        habits: habits(a, fixed).len(),
    }
}

/// Habits as fixed answers. Lines that would need a different answer earlier on are left out.
fn habits<'a>(a: &'a Analysis, fixed: &HashMap<i64, Fixed>) -> Vec<(&'a Spot, u16)> {
    let mut chosen: HashMap<i64, u16> = fixed.iter().filter_map(|(k, f)| Some((*k, f.mv?))).collect();
    let mut out = Vec::new();
    // Spots are ordered by depth, so earlier answers are known first.
    for spot in a.spots.iter().filter(|s| !s.line.is_empty() && !fixed.contains_key(&s.key)) {
        let Some((mv, _)) = a.own.get(&spot.key).and_then(Own::habit) else { continue };
        let mut pos = Chess::default();
        let fits = spot.line.iter().all(|code| {
            let agrees = chosen.get(&chess::key(&pos)).is_none_or(|m| m == code);
            let Some(next) = play(&pos, *code) else { return false };
            pos = next;
            agrees
        });
        if fits {
            chosen.insert(spot.key, mv);
            out.push((spot, mv));
        }
    }
    out
}

fn depth() -> usize {
    10
}

fn mine() -> String {
    "mine".into()
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct GapQuery {
    /// Database with the player's games: "mine" or the id of a reference database.
    #[serde(default = "mine")]
    source: String,
    player: String,
    color: Side,
    collection: Option<i64>,
    reference: String,
    /// Full moves.
    #[serde(default = "depth")]
    depth: usize,
}

fn stores(app: &App, q: &GapQuery) -> Reply<(Store, Store, Store)> {
    if q.player.split(';').all(|n| n.trim().is_empty()) {
        return Err(bad("choose a player"));
    }
    if q.reference == "mine" {
        return Err(bad("the comparison needs a reference database"));
    }
    Ok((app.inner.mine.clone(), app.store(&q.source)?, app.store(&q.reference)?))
}

fn prepare(store: &Store) -> Result<()> {
    let known = store.read(|c| {
        Ok(c.query_row("SELECT 1 FROM sqlite_master WHERE name = 'repertoire'", [], |_| Ok(())).optional()?.is_some())
    })?;
    if known { Ok(()) } else { store.write(|c| Ok(c.execute_batch(TABLE)?)) }
}

async fn gaps(State(app): State<App>, Query(q): Query<GapQuery>) -> Reply<impl IntoResponse> {
    let (own, source, reference) = stores(&app, &q)?;
    let out = blocking(move || {
        prepare(&own)?;
        let analysis = analyse(&own, &source, &reference, &q)?;
        let fixed = own.read(|c| load_fixed(c, q.color.into()))?;
        Ok(report(&analysis, &fixed, &app.inner.openings))
    });
    Ok(Json(out.await?))
}

async fn adopt(State(app): State<App>, Json(q): Json<GapQuery>) -> Reply<impl IntoResponse> {
    let (own, source, reference) = stores(&app, &q)?;
    let n = blocking(move || {
        prepare(&own)?;
        let analysis = analyse(&own, &source, &reference, &q)?;
        own.write(|c| {
            let habits = habits(&analysis, &load_fixed(c, q.color.into())?);
            let mut insert =
                c.prepare("INSERT OR IGNORE INTO repertoire(hash, white, line, mv, adopted) VALUES (?, ?, ?, ?, 1)")?;
            for (spot, mv) in &habits {
                insert.execute(params![spot.key, q.color == Side::White, chess::pack(&spot.line), mv])?;
            }
            Ok(habits.len())
        })
    });
    Ok(Json(json!({ "changed": n.await? })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ColorQuery {
    color: Side,
}

/// Takes back the answers that came from habits; answers chosen by hand stay.
async fn unadopt(State(app): State<App>, Query(q): Query<ColorQuery>) -> Reply<impl IntoResponse> {
    let store = app.inner.mine.clone();
    let n = blocking(move || {
        prepare(&store)?;
        store.write(|c| Ok(c.execute("DELETE FROM repertoire WHERE white = ? AND adopted = 1", [q.color == Side::White])?))
    });
    Ok(Json(json!({ "changed": n.await? })))
}

#[derive(Serialize)]
struct Entry {
    fen: String,
    line: Vec<MoveName>,
    /// Missing if the position is marked as not important.
    answer: Option<MoveName>,
    adopted: bool,
    opening: Option<Opening>,
}

/// Line, answer, and whether the answer came from a habit.
type EntryRow = (Vec<u16>, Option<u16>, bool);

fn load_entries(c: &Connection, color: Color) -> Result<Vec<EntryRow>> {
    let mut q = c.prepare("SELECT line, mv, adopted FROM repertoire WHERE white = ?")?;
    let rows = q.query_map([color.is_white()], |r| Ok((chess::unpack(&r.get::<_, Vec<u8>>(0)?), r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

async fn entries(State(app): State<App>, Query(q): Query<ColorQuery>) -> Reply<impl IntoResponse> {
    let out = blocking(move || {
        let store = &app.inner.mine;
        prepare(store)?;
        let entries = store.read(|c| load_entries(c, q.color.into()))?;
        let mut out: Vec<Entry> = entries
            .into_iter()
            .filter_map(|(line, mv, adopted)| {
                let pos = line.iter().try_fold(Chess::default(), |pos, code| play(&pos, *code))?;
                let answer = mv.and_then(|m| chess::describe(&pos, m)).map(|(san, uci)| MoveName { san, uci });
                let opening = opening(&app.inner.openings, &line);
                Some(Entry { fen: chess::to_fen(&pos), line: describe(&line), answer, adopted, opening })
            })
            .collect();
        out.sort_by(|a, b| a.line.iter().map(|m| &m.san).cmp(b.line.iter().map(|m| &m.san)));
        Ok(out)
    });
    Ok(Json(out.await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    /// UCI moves from the start position.
    line: Vec<String>,
    /// UCI move, or nothing to mark the position as not important.
    answer: Option<String>,
    /// Only to undo a change of an answer that came from a habit.
    #[serde(default)]
    adopted: bool,
}

fn encode(pos: &Chess, uci: &str) -> Result<(u16, Chess)> {
    let legal = || {
        let m = uci.parse::<UciMove>().ok()?.to_move(pos).ok()?;
        // Normalises castling to the king's move.
        let code = chess::encode(m.to_uci(shakmaty::CastlingMode::Standard))?;
        Some((code, play(pos, code)?))
    };
    legal().ok_or_else(|| StoreError::Invalid(format!("illegal move {}", uci.chars().take(10).collect::<String>())))
}

fn save_answer(store: &Store, body: &Answer) -> Result<()> {
    if body.line.len() > MAX_LINE {
        return Err(StoreError::Invalid("the line is too long".into()));
    }
    let mut pos = Chess::default();
    let mut line = Vec::with_capacity(body.line.len());
    for uci in &body.line {
        let (code, next) = encode(&pos, uci)?;
        line.push(code);
        pos = next;
    }
    let mv = body.answer.as_deref().map(|uci| encode(&pos, uci)).transpose()?.map(|(code, _)| code);
    store.write(|c| {
        c.execute(
            "INSERT OR REPLACE INTO repertoire(hash, white, line, mv, adopted) VALUES (?, ?, ?, ?, ?)",
            params![chess::key(&pos), pos.turn().is_white(), chess::pack(&line), mv, body.adopted],
        )?;
        Ok(())
    })
}

async fn save(State(app): State<App>, Json(body): Json<Answer>) -> Reply<StatusCode> {
    blocking(move || {
        prepare(&app.inner.mine)?;
        save_answer(&app.inner.mine, &body)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FenQuery {
    fen: String,
}

async fn remove(State(app): State<App>, Query(q): Query<FenQuery>) -> Reply<StatusCode> {
    blocking(move || {
        let key = chess::key(&chess::parse_fen(&q.fen)?);
        let store = &app.inner.mine;
        prepare(store)?;
        store.write(|c| Ok(c.execute("DELETE FROM repertoire WHERE hash = ?", [key])?))
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Default)]
struct Branch {
    moves: BTreeMap<u16, Branch>,
    size: usize,
}

impl Branch {
    fn insert(&mut self, line: &[u16]) {
        self.size += 1;
        if let Some((head, rest)) = line.split_first() {
            self.moves.entry(*head).or_default().insert(rest);
        }
    }

    /// Writes the largest branch as main line and the others as variations.
    fn write(
        &self,
        pos: &Chess,
        answers: &HashMap<i64, u16>,
        force: bool,
        out: &mut String,
    ) -> std::result::Result<(), ChessError> {
        let answer = answers.get(&chess::key(pos));
        let mut moves: Vec<_> = self.moves.iter().filter(|(mv, _)| answer.is_none_or(|a| a == *mv)).collect();
        moves.sort_by_key(|(mv, b)| (std::cmp::Reverse(b.size), **mv));
        let Some(((main, below), others)) = moves.split_first() else { return Ok(()) };
        let write_move = |code: u16, force: bool, out: &mut String| {
            let (san, _) = chess::describe(pos, code).ok_or(ChessError::Move)?;
            chess::number(out, pos, force);
            out.push_str(&san);
            out.push(' ');
            play(pos, code).ok_or(ChessError::Move)
        };
        let next = write_move(**main, force, out)?;
        for (code, branch) in others {
            out.push('(');
            let after = write_move(**code, true, out)?;
            branch.write(&after, answers, false, out)?;
            out.truncate(out.trim_end().len());
            out.push_str(") ");
        }
        below.write(&next, answers, !others.is_empty(), out)
    }
}

/// All fixed answers of one colour as a single game with variations.
fn pgn(c: &Connection, color: Color) -> Result<String> {
    let mut root = Branch::default();
    let mut answers = HashMap::new();
    for (line, mv, _) in load_entries(c, color)? {
        let (Some(mv), Some(pos)) = (mv, line.iter().try_fold(Chess::default(), |pos, code| play(&pos, *code))) else { continue };
        answers.insert(chess::key(&pos), mv);
        root.insert(&line.into_iter().chain([mv]).collect::<Vec<_>>());
    }
    let name = if color.is_white() { "White" } else { "Black" };
    let mut text = String::new();
    root.write(&Chess::default(), &answers, true, &mut text)?;
    let mut out = format!(
        "[Event \"Repertoire {name}\"]\n[Site \"?\"]\n[Date \"????.??.??\"]\n[Round \"?\"]\n[White \"Repertoire\"]\n[Black \"{name}\"]\n[Result \"*\"]\n\n"
    );
    let mut width = 0;
    for word in text.split_whitespace().chain(["*"]) {
        if width > 0 && width + 1 + word.len() > 79 {
            out.push('\n');
            width = 0;
        } else if width > 0 {
            out.push(' ');
            width += 1;
        }
        out.push_str(word);
        width += word.len();
    }
    out.push('\n');
    Ok(out)
}

async fn export(State(app): State<App>, Query(q): Query<ColorQuery>) -> Reply<impl IntoResponse> {
    let text = blocking(move || {
        prepare(&app.inner.mine)?;
        app.inner.mine.read(|c| pgn(c, q.color.into()))
    });
    Ok(([(header::CONTENT_TYPE, "application/x-chess-pgn; charset=utf-8")], text.await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PlayerQuery {
    #[serde(default = "mine")]
    source: String,
    #[serde(default)]
    search: String,
}

#[derive(Serialize)]
struct Player {
    name: String,
    games: i64,
}

fn find_players(store: &Store, search: &str) -> Result<Vec<Player>> {
    let [(white, mut args), (black, more)] = ["white", "black"].map(|side| Name::words(search).test(side));
    args.extend(more);
    let [white, black] = [white, black].map(|test| {
        let test = if test.is_empty() { "1=1" } else { &test };
        format!("{test} AND {OWN} AND {SERIOUS}")
    });
    store.read(|c| {
        let mut q = c.prepare_cached(&format!(
            "SELECT name, sum(n) FROM (
               SELECT white AS name, count(*) AS n FROM game WHERE {white} GROUP BY white
               UNION ALL SELECT black, count(*) FROM game WHERE {black} GROUP BY black)
             WHERE name NOT IN ('', '?') GROUP BY name ORDER BY 2 DESC, 1 LIMIT 12"
        ))?;
        let rows = q.query_map(params_from_iter(args), |r| Ok(Player { name: r.get(0)?, games: r.get(1)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })
}

/// Names with the most games, for the choice of the player.
async fn players(State(app): State<App>, Query(q): Query<PlayerQuery>) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    Ok(Json(blocking(move || find_players(&store, &q.search)).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{pgn::read_all, store::temp_dir};

    fn database(games: &[(&str, &str, &str, usize)]) -> Store {
        let store = Store::open(&temp_dir("repertoire").join("db.sqlite")).unwrap();
        prepare(&store).unwrap();
        let id = store.create_collection("Games", None).unwrap();
        let mut pgn = String::new();
        for (white, moves, result, times) in games {
            for i in 0..*times {
                pgn.push_str(&format!(
                    "[White \"{white}\"]\n[Black \"Opponent {i}\"]\n[Date \"2020.01.01\"]\n[Result \"{result}\"]\n\n{moves} {result}\n\n"
                ));
            }
        }
        let games: Vec<_> = read_all(&pgn).into_iter().map(|g| g.unwrap()).collect();
        store.insert(id, &games, false).unwrap();
        store
    }

    fn reference() -> Store {
        database(&[
            ("A", "1. e4 c5 2. Nf3 e6 3. d4", "1-0", 30),
            ("A", "1. e4 c5 2. Nf3 e6 3. c4", "0-1", 10),
            ("A", "1. e4 c5 2. Nf3 d6 3. d4", "1/2-1/2", 40),
            ("A", "1. e4 c5 2. a3 d6", "0-1", 12),
            ("A", "1. e4 e5 2. Nf3", "1/2-1/2", 40),
        ])
    }

    fn query(color: Side) -> GapQuery {
        GapQuery { source: mine(), player: "me, myself".into(), color, collection: None, reference: "r".into(), depth: 6 }
    }

    fn run(store: &Store, reference: &Store) -> Report {
        let q = query(Side::White);
        let fixed = store.read(|c| load_fixed(c, Color::White)).unwrap();
        report(&analyse(store, store, reference, &q).unwrap(), &fixed, &HashMap::new())
    }

    fn sans(line: &[MoveName]) -> String {
        line.iter().map(|m| m.san.as_str()).collect::<Vec<_>>().join(" ")
    }

    fn found(r: &Report) -> Vec<(String, Reason)> {
        r.gaps.iter().map(|g| (sans(&g.line), g.reason)).collect()
    }

    fn answer(store: &Store, line: &str, mv: Option<&str>) {
        let line = line.split_whitespace().map(str::to_owned).collect();
        save_answer(store, &Answer { line, answer: mv.map(str::to_owned), adopted: false }).unwrap();
    }

    #[test]
    fn unmet_replies_are_ordered_by_how_often_they_come_up() {
        let store = database(&[("Me, Myself", "1. e4 c5 2. Nf3 d6 3. d4", "1-0", 6)]);
        let r = run(&store, &reference());
        assert_eq!(r.games, 6);
        // 1...e5 has a third of the reference, but six own games without it make the Sicilian more likely.
        assert_eq!(found(&r), [("e4 c5 Nf3 e6".into(), Reason::Missing), ("e4 e5".into(), Reason::Missing)]);
        assert!((r.gaps[0].share - 0.5).abs() < 1e-9, "40 of 80 reference games");
        assert_eq!(r.gaps[0].reference_games, 40);
        assert!(r.coverage > 0.0 && r.coverage < 1.0);
        assert_eq!(r.variants.iter().map(|v| sans(&v.line)).collect::<Vec<_>>(), ["e4 c5", "e4 e5"]);
        assert_eq!(r.variants[1].coverage, 0.0);
    }

    #[test]
    fn a_fixed_answer_closes_the_gap_and_opens_the_next_level() {
        let store = database(&[("Me, Myself", "1. e4 c5 2. Nf3 d6 3. d4", "1-0", 6)]);
        let reference = reference();
        let before = run(&store, &reference).coverage;
        answer(&store, "e2e4 e7e5", Some("g1f3"));
        let r = run(&store, &reference);
        assert_eq!(found(&r), [("e4 c5 Nf3 e6".into(), Reason::Missing)]);
        assert!(r.coverage > before);
        answer(&store, "e2e4 c7c5 g1f3 e7e6", None);
        let r = run(&store, &reference);
        assert!(r.gaps.is_empty(), "positions marked as not important disappear");
        assert_eq!(r.coverage, 1.0);
        // A different second move leads to a position nobody has prepared.
        answer(&store, "e2e4 c7c5", Some("a2a3"));
        assert!(found(&run(&store, &reference)).contains(&("e4 c5 a3 d6".into(), Reason::Missing)));
    }

    #[test]
    fn changing_answers_are_a_gap_but_a_habit_is_not() {
        let store = database(&[
            ("Me, Myself", "1. e4 e5 2. Nf3", "1-0", 1),
            ("Me, Myself", "1. e4 e5 2. Nc3", "1-0", 1),
            ("Me, Myself", "1. e4 e5 2. Bc4", "1-0", 1),
            ("Me, Myself", "1. e4 c5 2. Nf3", "1-0", 3),
        ]);
        let r = run(&store, &reference());
        assert!(found(&r).contains(&("e4 e5".into(), Reason::Undecided)));
        assert!(!found(&r).iter().any(|(line, _)| line == "e4 c5"));
        assert_eq!(r.gaps.iter().find(|g| g.reason == Reason::Undecided).unwrap().moves.len(), 3);
    }

    #[test]
    fn bad_results_are_reported_once_at_the_last_common_position() {
        let store =
            database(&[("Me, Myself", "1. e4 c5 2. Nf3 d6 3. d4", "0-1", 12), ("Me, Myself", "1. e4 e5 2. Nf3", "1-0", 24)]);
        let r = run(&store, &reference());
        let weak: Vec<_> = r.gaps.iter().filter(|g| g.reason == Reason::Weak).collect();
        assert_eq!(weak.iter().map(|g| sans(&g.line)).collect::<Vec<_>>(), ["e4 c5 Nf3 d6"]);
        assert_eq!(weak[0].score, Some(0.0));
        assert!(weakness(0.4, 0.55, 5).is_none(), "five games prove nothing");
        assert!(weakness(0.3, 0.55, 40).is_some());
    }

    #[test]
    fn rare_habits_and_ignored_answers_are_deviations() {
        let moves = [(1, [40, 40, 20]), (2, [5, 10, 25]), (3, [0, 1, 1])];
        assert!(offbeat(&moves, 1, Color::White).is_none());
        assert!(offbeat(&moves, 3, Color::White).is_some());
        assert!(offbeat(&moves[..1], 9, Color::White).is_some(), "not in the reference at all");
        assert!(offbeat(&[(1, [5, 5, 5])], 9, Color::White).is_none(), "too few games to compare");

        let store = database(&[("Me, Myself", "1. e4 e5 2. Nc3", "1-0", 4)]);
        answer(&store, "e2e4 e7e5", Some("g1f3"));
        let strayed = |r: &Report| r.gaps.iter().any(|g| g.reason == Reason::Strayed);
        assert!(!strayed(&run(&store, &reference())), "older games do not count");
        store.write(|c| Ok(c.execute("UPDATE repertoire SET created = '2019-12-31'", [])?)).unwrap();
        assert!(strayed(&run(&store, &reference())));
    }

    #[test]
    fn names_match_exactly_first_and_in_several_spellings() {
        let store = database(&[("Oz", "1. e4", "1-0", 2), ("Ozzy", "1. d4", "1-0", 3)]);
        let count = |name: &str| store.read(|c| own_games(c, name, Color::White, None, 10)).unwrap().len();
        assert_eq!([count("oz"), count("ozz"), count("Oz; Ozzy"), count("%")], [2, 3, 5, 0]);
        assert_eq!(find_players(&store, "oz").unwrap()[0].name, "Ozzy");
        assert_eq!([count("\"oz\""), count("\"ozz\"")], [2, 0]);

        let store = database(&[("Öz, Kim", "1. e4", "1-0", 2)]);
        let count = |collection| store.read(|c| own_games(c, "kim oz", Color::White, collection, 10)).unwrap().len();
        assert_eq!((count(None), find_players(&store, "oez").unwrap().len()), (2, 1));
        // Against the computer one tries things out.
        store.write(|c| Ok(c.execute("UPDATE game SET site = 'Lucena Trainer' WHERE id = 1", [])?)).unwrap();
        assert_eq!((count(None), count(Some(1)), find_players(&store, "oez").unwrap()[0].games), (1, 1, 1));
        store.write(|c| Ok(c.execute("UPDATE game SET site = ''", [])?)).unwrap();
        store.mark_sample(1).unwrap();
        assert_eq!((count(None), count(Some(1)), find_players(&store, "").unwrap().len()), (0, 2, 0), "demo games");
    }

    #[test]
    fn habits_become_answers_and_the_export_is_one_game_with_variations() {
        let store = database(&[
            ("Me, Myself", "1. e4 c5 2. Nf3 d6 3. d4", "1-0", 4),
            ("Me, Myself", "1. e4 c5 2. Nf3 e6 3. c4", "1-0", 3),
            ("Me, Myself", "1. e4 c5 2. a3 d6 3. b3", "1-0", 3),
            ("Me, Myself", "1. e4 e5 2. Nf3", "1-0", 3),
        ]);
        let analysis = analyse(&store, &store, &reference(), &query(Side::White)).unwrap();
        for (spot, mv) in habits(&analysis, &HashMap::new()) {
            let line: Vec<_> = describe(&spot.line).into_iter().map(|m| m.uci).collect();
            answer(&store, &line.join(" "), Some(&chess::decode(mv).unwrap().to_string()));
        }
        let text = store.read(|c| pgn(c, Color::White)).unwrap();
        assert!(text.ends_with("\n1. e4 c5 (1... e5 2. Nf3) 2. Nf3 d6 (2... e6 3. c4) 3. d4 *\n"), "{text}");
        assert_eq!(read_all(&text).len(), 1);
        assert!(!text.contains("a3"), "a line behind another answer is left out");
    }

    #[test]
    fn taking_over_habits_changes_neither_coverage_nor_weak_results() {
        let store = database(&[
            ("Me, Myself", "1. e4 c5 2. Nf3 d6 3. d4", "0-1", 12),
            ("Me, Myself", "1. e4 c5 2. a3 d6", "0-1", 2),
            ("Me, Myself", "1. e4 e5 2. Nf3", "1-0", 24),
        ]);
        let before = run(&store, &reference());
        let adopt = |adopted| {
            let line = "e2e4 c7c5 g1f3 d7d6".split(' ').map(str::to_owned).collect();
            save_answer(&store, &Answer { line, answer: Some("d2d4".into()), adopted }).unwrap();
        };
        adopt(true);
        let after = run(&store, &reference());
        assert_eq!(before.coverage, after.coverage);
        assert_eq!(found(&before), found(&after));
        adopt(false);
        assert!(!found(&run(&store, &reference())).iter().any(|(_, r)| *r == Reason::Weak), "a decision by hand settles it");
    }

    #[test]
    fn illegal_answers_are_rejected_and_castling_is_normalised() {
        let store = database(&[]);
        let bad = Answer { line: vec!["e2e5".into()], answer: None, adopted: false };
        assert!(matches!(save_answer(&store, &bad), Err(StoreError::Invalid(_))));
        answer(&store, "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5", Some("e1g1"));
        assert!(store.read(|c| pgn(c, Color::White)).unwrap().contains("4. O-O *"));
    }
}
