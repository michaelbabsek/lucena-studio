//! Turns the user's own mistakes into exercises with spaced repetition.
//!
//! A scan evaluates stored games, checks every suspicious move again at a higher depth and keeps the ones that threw
//! away a real part of the expected score. Reviews follow a Leitner scheme, see `schedule`.

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Instant,
};

use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{delete, get, post},
};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use shakmaty::{CastlingMode, Chess, Color, Move, Position, Role, Square, uci::UciMove};
use tokio::{
    sync::mpsc,
    task::{AbortHandle, JoinSet},
};

use crate::{
    analysis::{self, Evaluation},
    api::{App, Failure, Reply, bad, blocking},
    chess,
    engine::{self, Kind, Limit, Line},
    names,
    store::{OWN, SERIOUS, StoreError},
};

/// `hash` is the position before the mistake. The same mistake in several games is one exercise.
const TABLES: &str = "
CREATE TABLE IF NOT EXISTS exercise(
  id INTEGER PRIMARY KEY, game INTEGER NOT NULL, ply INTEGER NOT NULL, white INTEGER NOT NULL, fen TEXT NOT NULL,
  hash INTEGER NOT NULL, played INTEGER NOT NULL, best INTEGER NOT NULL, loss REAL NOT NULL,
  best_score TEXT NOT NULL, played_score TEXT NOT NULL, phase TEXT NOT NULL, theme TEXT NOT NULL,
  box INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, reviews INTEGER NOT NULL DEFAULT 0,
  first_day INTEGER, last_day INTEGER, hidden INTEGER NOT NULL DEFAULT 0, UNIQUE(hash, played)) STRICT;
CREATE TABLE IF NOT EXISTS training_scan(
  game INTEGER NOT NULL, white INTEGER NOT NULL, PRIMARY KEY(game, white)) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS training_review(
  id INTEGER PRIMARY KEY, exercise INTEGER NOT NULL, day INTEGER NOT NULL, grade TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS training_review_day ON training_review(day);";

/// First pass over all positions, then the suspicious ones and the user's answers.
const DEPTH: u16 = 14;
const CHECK_DEPTH: u16 = 18;
/// Small batches show the first exercises early and lose little when the user stops the search.
const BATCH: usize = 4;
const WORKERS: usize = 6;
/// Smaller losses are never stored; the threshold the user picks filters what is stored.
const MIN_LOSS: f64 = 8.0;
/// Below this expected score the game was lost anyway, above the other one it is still won.
const LOST: f64 = 15.0;
const WON: f64 = 80.0;
/// An answer may cost this many percentage points compared with the best move.
const TOLERANCE: f64 = 5.0;
const NEW_PER_DAY: i64 = 10;
const PV: usize = 8;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/training", get(overview))
        .route("/training/next", get(next))
        .route("/training/scan", get(progress).post(start).delete(cancel))
        .route("/training/{id}", delete(hide))
        .route("/training/{id}/answer", post(answer))
        .route("/training/{id}/review", post(review))
        .layer(Extension(Arc::new(Scan::default())))
}

// ---- Schedule ----

/// Days until the next review per box. Each step roughly doubles the gap: the exercise returns shortly before it
/// would be forgotten, and a year of training needs only a handful of reviews per exercise.
const INTERVALS: [i64; 7] = [0, 1, 3, 7, 16, 35, 90];
const TOP: u16 = INTERVALS.len() as u16 - 1;
/// From this box on an exercise counts as learned: it was solved after a gap of a week.
const LEARNED: u16 = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Grade {
    /// Solved at the first try without help.
    Clean,
    /// Solved after a hint or a wrong try.
    Helped,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
struct Slot {
    #[serde(rename = "box")]
    level: u16,
    due: i64,
}

/// Clean answers move one box up, helped ones repeat the same gap, failed ones start again on the same day.
/// Practising before the due day proves nothing about the longer gap, so a clean early answer changes nothing.
fn schedule(now: Slot, grade: Grade, today: i64) -> Slot {
    let level = match grade {
        Grade::Clean if now.level > 0 && today < now.due => return now,
        Grade::Clean => (now.level + 1).min(TOP),
        Grade::Helped => now.level.clamp(1, TOP),
        Grade::Failed => 0,
    };
    Slot { level, due: today + INTERVALS[usize::from(level)] }
}

/// Days in a row up to today. Today may still be open, that does not break the row.
fn streak(days: &[i64], today: i64) -> i64 {
    let trained = |d: i64| days.binary_search(&d).is_ok();
    let end = if trained(today) { today } else { today - 1 };
    (0..).take_while(|n| trained(end - n)).count() as i64
}

// ---- Judging a move ----

fn value(role: Role) -> i32 {
    match role {
        Role::Pawn => 1,
        Role::Knight | Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 100,
    }
}

/// Material the side to move wins by capturing on `square`, if both sides take with the cheapest piece or stop.
fn exchange(pos: &Chess, square: Square) -> i32 {
    let captures = pos.legal_moves().into_iter().filter(|m| m.is_capture() && m.to() == square);
    captures.min_by_key(|m| value(m.role())).map_or(0, |m| gain(pos, m).max(0))
}

fn gain(pos: &Chess, m: Move) -> i32 {
    let mut after = pos.clone();
    after.play_unchecked(m);
    m.capture().map_or(0, value) - exchange(&after, m.to())
}

/// Only what can be decided with certainty gets a name, everything else is "other".
fn theme(pos: &Chess, played: Move, best: Move, before: &Evaluation, after: &Evaluation) -> &'static str {
    let sign = if pos.turn().is_white() { 1 } else { -1 };
    let mate = |e: &Evaluation| e.mate.map_or(0, |m| m * sign);
    if (1..=5).contains(&mate(before)) {
        return "missedMate";
    }
    if mate(after) < 0 {
        return "allowedMate";
    }
    let mut then = pos.clone();
    then.play_unchecked(played);
    let reply = after.best.as_deref().and_then(|m| m.parse::<UciMove>().ok()).and_then(|m| m.to_move(&then).ok());
    let piece = |m: Move| m.capture().is_some_and(|r| r != Role::Pawn);
    if let Some(reply) = reply.filter(|m| piece(*m))
        && gain(&then, reply) - played.capture().map_or(0, value) >= 2
    {
        return "hungPiece";
    }
    if piece(best) && gain(pos, best) >= 2 { "missedPiece" } else { "other" }
}

/// Lichess draws the same line: an endgame has at most six pieces besides kings and pawns.
fn phase(pos: &Chess) -> &'static str {
    let board = pos.board();
    let pieces = (board.occupied() ^ board.kings() ^ board.pawns()).count();
    if pieces <= 6 {
        "endgame"
    } else if pos.fullmoves().get() <= 10 {
        "opening"
    } else {
        "middlegame"
    }
}

fn expected(e: &Evaluation, turn: Color, mover: Color) -> f64 {
    let white = e.win_percent(turn.is_white());
    if mover.is_white() { white } else { 100.0 - white }
}

/// The loss in percentage points if the move is worth an exercise.
fn mistake(before: &Evaluation, after: &Evaluation, mover: Color) -> Option<f64> {
    let loss = analysis::loss(before, after, mover);
    let open = expected(before, mover, mover) >= LOST && expected(after, !mover, mover) <= WON;
    (open && loss >= MIN_LOSS).then_some(loss)
}

/// Score of a move for the client; `win` is the expected score of the side that solves the exercise.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Score {
    cp: Option<i32>,
    mate: Option<i32>,
    win: f64,
    /// Continuation after the exercise position, starting with the move itself.
    line: Vec<String>,
}

impl Score {
    fn new(e: &Evaluation, turn: Color, mover: Color, line: Vec<String>) -> Self {
        Self { cp: e.cp, mate: e.mate, win: expected(e, turn, mover), line }
    }
}

/// Searches positions with their variations. `analysis::evaluate` keeps only the best move.
async fn search(app: &App, positions: Vec<Chess>, mut done: impl FnMut()) -> Reply<Vec<(Evaluation, Vec<String>)>> {
    let over = |p: &Chess| {
        let winner = p.outcome().is_known().then(|| p.outcome().winner())?;
        let (cp, mate) = if winner.is_some() { (None, Some(0)) } else { (Some(0), None) };
        Some((Evaluation { cp, mate, best: None, depth: CHECK_DEPTH }, Vec::new()))
    };
    let mut out: Vec<_> = positions.iter().map(over).collect();
    let open: Vec<usize> = (0..out.len()).rev().filter(|i| out[*i].is_none()).collect();
    if !open.is_empty() {
        let def = app.inner.engines.iter().find(|e| e.kind == Kind::Search && e.family == "stockfish");
        let def = def.ok_or_else(|| bad("this needs Stockfish, which is not installed"))?;
        let workers = open.len().min(WORKERS);
        let queue = Arc::new(Mutex::new(open));
        let positions = Arc::new(positions);
        let (results, mut incoming) = mpsc::channel::<(usize, Line)>(64);
        let mut tasks = JoinSet::new();
        for n in 0..workers {
            let seat = match app.inner.budget.seat() {
                Ok(seat) => seat,
                Err(_) if n > 0 => break,
                Err(e) => return Err(bad(&e.to_string())),
            };
            let (def, queue, positions, results) = (def.clone(), queue.clone(), positions.clone(), results.clone());
            tasks.spawn(async move {
                let next = || lock(&queue).pop().map(|i| (i, positions[i].clone()));
                engine::evaluate(&def, seat, Limit::Depth(CHECK_DEPTH), next, results).await
            });
        }
        drop(results);
        while let Some((i, line)) = incoming.recv().await {
            let e = Evaluation { cp: line.cp, mate: line.mate, best: line.pv.first().cloned(), depth: CHECK_DEPTH };
            out[i] = Some((e, line.pv.into_iter().take(PV).collect()));
            done();
        }
    }
    out.into_iter().collect::<Option<_>>().ok_or_else(|| bad("the engine stopped before all positions were evaluated"))
}

// ---- Scan ----

#[derive(Default)]
struct Scan {
    state: Mutex<Progress>,
    task: Mutex<Option<AbortHandle>>,
}

#[derive(Default, Clone, Serialize)]
struct Progress {
    running: bool,
    games: usize,
    done: usize,
    found: usize,
    /// 0 to 1, moves on within a game as well.
    progress: f64,
    seconds: f64,
    message: Option<String>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Source {
    id: i64,
    start: Option<String>,
    moves: Vec<u16>,
    white: bool,
    black: bool,
}

struct Found {
    game: i64,
    ply: usize,
    pos: Chess,
    played: Move,
    after: Chess,
}

fn replay(source: &Source) -> Result<(Vec<Chess>, Vec<Move>), StoreError> {
    let mut pos = source.start.as_deref().map_or_else(|| Ok(Chess::default()), chess::parse_fen)?;
    let (mut positions, mut moves) = (vec![pos.clone()], Vec::new());
    for code in &source.moves {
        let m = chess::decode(*code).and_then(|u| u.to_move(&pos).ok()).ok_or(chess::ChessError::Move)?;
        pos.play_unchecked(m);
        moves.push(m);
        positions.push(pos.clone());
    }
    Ok((positions, moves))
}

/// Which games belong to the training: `?1` holds the keys of the user's names as JSON, NULL stands for the demo games.
const OWN_WHITE: &str = "(?1 IS NULL) = (g.collection IN (SELECT id FROM collection WHERE sample))
  AND (?1 IS NULL OR g.white_key IN (SELECT value FROM json_each(?1)))";
const OWN_BLACK: &str = "(?1 IS NULL) = (g.collection IN (SELECT id FROM collection WHERE sample))
  AND (?1 IS NULL OR g.black_key IN (SELECT value FROM json_each(?1)))";

/// Games with a side that was not searched yet, newest first.
fn unsearched(c: &Connection, names: Option<&str>, limit: u32) -> Result<Vec<Source>, StoreError> {
    let open = |white: u8| format!("NOT EXISTS(SELECT 1 FROM training_scan s WHERE s.game = g.id AND s.white = {white})");
    let sql = format!(
        "SELECT * FROM (SELECT g.id, g.start_fen, g.moves, {OWN_WHITE} AND {} AS w, {OWN_BLACK} AND {} AS b, g.date FROM game g)
         WHERE w OR b ORDER BY date DESC, id DESC LIMIT ?2",
        open(1),
        open(0)
    );
    let mut q = c.prepare_cached(&sql)?;
    let rows = q.query_map(params![names, limit], |r| {
        let moves = chess::unpack(&r.get::<_, Vec<u8>>(2)?);
        Ok(Source { id: r.get(0)?, start: r.get(1)?, moves, white: r.get(3)?, black: r.get(4)? })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

async fn scan(app: &App, scan: &Scan, names: Option<String>, limit: u32) -> Reply<()> {
    let begin = Instant::now();
    let todo = db(app, move |c| unsearched(c, names.as_deref(), limit)).await?;
    lock(&scan.state).games = todo.len();
    let total = todo.len() as f64;
    let mut todo = todo.into_iter().peekable();
    let mut finished = 0;
    while todo.peek().is_some() {
        let batch: Vec<Source> = todo.by_ref().take(BATCH).collect();
        let size = batch.len();
        // The second pass has fewer but slower positions; the bar gives it the last third.
        let show = |part: f64| {
            let mut state = lock(&scan.state);
            state.progress = (finished as f64 + size as f64 * part) / total;
            state.seconds = begin.elapsed().as_secs_f64();
        };

        let mut fens = Vec::new();
        let mut games = Vec::new();
        for source in &batch {
            let Ok((positions, moves)) = replay(source) else { continue };
            games.push((source, fens.len(), moves));
            fens.extend(positions);
        }
        let texts: Vec<String> = fens.iter().map(chess::to_fen).collect();
        let (mut n, all) = (0, texts.len() as f64);
        let evals = analysis::evaluate(app, texts, DEPTH, |_, _| {
            n += 1;
            show(f64::from(n) / all * 0.67);
        })
        .await?;

        let mut found = Vec::new();
        for (source, offset, moves) in games {
            for (ply, m) in moves.into_iter().enumerate() {
                let (i, pos) = (offset + ply, &fens[offset + ply]);
                let mover = pos.turn();
                if (if mover.is_white() { source.white } else { source.black })
                    && mistake(&evals[i], &evals[i + 1], mover).is_some()
                {
                    found.push(Found { game: source.id, ply, pos: pos.clone(), played: m, after: fens[i + 1].clone() });
                }
            }
        }
        let pairs: Vec<Chess> = found.iter().flat_map(|f| [f.pos.clone(), f.after.clone()]).collect();
        let (mut n, all) = (0, pairs.len() as f64);
        let checked = search(app, pairs, || {
            n += 1;
            show(0.67 + f64::from(n) / all * 0.33);
        })
        .await?;
        let fresh = db(app, move |c| {
            let mut fresh = 0;
            for (f, pair) in found.iter().zip(checked.as_chunks::<2>().0) {
                fresh += usize::from(keep(c, f, &pair[0], &pair[1])?);
            }
            let mut mark = c.prepare_cached("INSERT OR IGNORE INTO training_scan VALUES (?, ?)")?;
            for source in &batch {
                for (side, wanted) in [(1, source.white), (0, source.black)] {
                    if wanted {
                        mark.execute([source.id, side])?;
                    }
                }
            }
            Ok(fresh)
        })
        .await?;
        finished += size;
        let mut state = lock(&scan.state);
        state.done = finished;
        state.found += fresh;
        state.progress = finished as f64 / total;
        state.seconds = begin.elapsed().as_secs_f64();
    }
    Ok(())
}

type Searched = (Evaluation, Vec<String>);

/// Stores a mistake that the deeper search confirms. Returns whether it is a new exercise.
fn keep(c: &Connection, f: &Found, before: &Searched, after: &Searched) -> Result<bool, StoreError> {
    let mover = f.pos.turn();
    let best = before.0.best.as_deref().and_then(|m| m.parse::<UciMove>().ok()).and_then(|m| m.to_move(&f.pos).ok());
    let (Some(loss), Some(best)) = (mistake(&before.0, &after.0, mover), best.filter(|m| *m != f.played)) else {
        return Ok(false);
    };
    let code = |m: Move| chess::encode(m.to_uci(CastlingMode::Standard));
    let line = std::iter::once(f.played.to_uci(CastlingMode::Standard).to_string()).chain(after.1.iter().cloned()).collect();
    let json = |s: Score| serde_json::to_string(&s).map_err(|e| StoreError::Invalid(e.to_string()));
    // The user may have deleted the game an older copy of this exercise came from.
    let changed = c
        .prepare_cached(
            "INSERT INTO exercise(game, ply, white, fen, hash, played, best, loss, best_score, played_score, phase, theme)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(hash, played) DO UPDATE SET game = excluded.game, ply = excluded.ply
             WHERE NOT EXISTS(SELECT 1 FROM position p WHERE p.hash = exercise.hash AND p.game = exercise.game)",
        )?
        .execute(params![
            f.game,
            f.ply as i64,
            mover.is_white(),
            chess::to_fen(&f.pos),
            chess::key(&f.pos),
            code(f.played),
            code(best),
            loss,
            json(Score::new(&before.0, mover, mover, before.1.clone()))?,
            json(Score::new(&after.0, !mover, mover, line))?,
            phase(&f.pos),
            theme(&f.pos, f.played, best, &before.0, &after.0),
        ])?;
    Ok(changed > 0)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ScanBody {
    deck: Deck,
    games: u32,
}

async fn start(State(app): State<App>, Extension(job): Extension<Arc<Scan>>, Json(body): Json<ScanBody>) -> Reply<StatusCode> {
    let names = names_for(&app, body.deck).await?;
    {
        let mut state = lock(&job.state);
        if state.running {
            return Err(Failure(StatusCode::CONFLICT, "a search is already running".into()));
        }
        *state = Progress { running: true, ..Progress::default() };
    }
    let work = job.clone();
    let task = tokio::spawn(async move {
        let result = scan(&app, &work, names, body.games).await;
        let mut state = lock(&work.state);
        state.message = result.err().map(|e| e.1);
        state.running = false;
    });
    *lock(&job.task) = Some(task.abort_handle());
    Ok(StatusCode::ACCEPTED)
}

async fn progress(Extension(job): Extension<Arc<Scan>>) -> Json<Progress> {
    Json(lock(&job.state).clone())
}

/// Exercises from finished games stay; aborting drops the engine processes.
async fn cancel(Extension(job): Extension<Arc<Scan>>) -> StatusCode {
    if let Some(task) = lock(&job.task).take() {
        task.abort();
    }
    lock(&job.state).running = false;
    StatusCode::NO_CONTENT
}

// ---- Exercises ----

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Deck {
    Mine,
    Classics,
}

/// Runs in the user's database and creates the tables on first use.
async fn db<T: Send + 'static>(app: &App, work: impl FnOnce(&Connection) -> Result<T, StoreError> + Send + 'static) -> Reply<T> {
    let store = app.inner.mine.clone();
    blocking(move || {
        store.write(|c| {
            c.execute_batch(TABLES)?;
            work(c)
        })
    })
    .await
}

/// The setting is a list of names; a single name is accepted as well.
fn own_names(c: &Connection) -> Result<Vec<String>, StoreError> {
    let text: Option<String> = c.query_row("SELECT value FROM setting WHERE key = 'player'", [], |r| r.get(0)).optional()?;
    let text = text.unwrap_or_default();
    let one = |t: &str| serde_json::from_str::<String>(t).map(|n| vec![n]);
    let names = serde_json::from_str::<Vec<String>>(&text).or_else(|_| one(&text)).unwrap_or_default();
    Ok(names.into_iter().map(|n| n.trim().to_owned()).filter(|n| !n.is_empty()).collect())
}

/// JSON list for `?1`, or nothing for the demo games.
fn names_json(c: &Connection, deck: Deck) -> Result<Option<String>, StoreError> {
    match deck {
        Deck::Classics => Ok(None),
        Deck::Mine => {
            let keys: Vec<_> = own_names(c)?.iter().map(|n| names::key(n)).collect();
            Ok(Some(serde_json::json!(keys).to_string()))
        }
    }
}

async fn names_for(app: &App, deck: Deck) -> Reply<Option<String>> {
    db(app, move |c| names_json(c, deck)).await
}

/// Day number in local time, so that "today" ends at the user's midnight.
fn today(c: &Connection) -> Result<i64, StoreError> {
    Ok(c.query_row("SELECT unixepoch('now', 'localtime', 'start of day') / 86400", [], |r| r.get(0))?)
}

/// Exercises of a deck above the threshold `?2`. Games that were deleted or cut short no longer match a position.
fn deck_sql() -> String {
    format!(
        "FROM exercise e JOIN game g ON g.id = e.game
         WHERE CASE e.white WHEN 1 THEN {OWN_WHITE} ELSE {OWN_BLACK} END AND e.loss >= ?2 AND NOT e.hidden
           AND EXISTS(SELECT 1 FROM position p WHERE p.hash = e.hash AND p.game = e.game)"
    )
}

#[derive(Debug, Clone, Deserialize)]
struct DeckQuery {
    deck: Deck,
    threshold: f64,
    /// A phase or theme; shows everything that fits, not only what is due.
    focus: Option<String>,
    /// More new exercises than planned for the day.
    #[serde(default)]
    more: bool,
    /// The exercise that was just shown.
    skip: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GameInfo {
    id: i64,
    white: String,
    black: String,
    date: String,
    event: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Exercise {
    id: i64,
    game: GameInfo,
    ply: i64,
    fen: String,
    /// The opponent's move that led to the position.
    previous: Option<String>,
    played: String,
    best: String,
    loss: f64,
    best_score: Score,
    played_score: Score,
    phase: String,
    theme: String,
    #[serde(rename = "box")]
    level: i64,
    reviews: i64,
    /// Games in which the user made this very mistake.
    times: i64,
}

const EXERCISE: &str = "e.id, g.id, g.white, g.black, g.date, g.event, e.ply, e.fen, e.played, e.best, e.loss, e.best_score,
  e.played_score, e.phase, e.theme, e.box, e.reviews, CASE WHEN e.ply > 0 THEN substr(g.moves, e.ply * 2 - 1, 2) END, e.hash";

fn exercise(r: &Row<'_>) -> rusqlite::Result<(Exercise, i64)> {
    let uci = |code: u16| chess::decode(code).map(|m| m.to_string()).unwrap_or_default();
    let score = |i: usize| -> rusqlite::Result<Score> {
        serde_json::from_str(&r.get::<_, String>(i)?)
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e)))
    };
    let previous = r.get::<_, Option<Vec<u8>>>(17)?.and_then(|b| chess::unpack(&b).first().copied());
    let out = Exercise {
        id: r.get(0)?,
        game: GameInfo { id: r.get(1)?, white: r.get(2)?, black: r.get(3)?, date: r.get(4)?, event: r.get(5)? },
        ply: r.get(6)?,
        fen: r.get(7)?,
        previous: previous.map(uci),
        played: uci(r.get(8)?),
        best: uci(r.get(9)?),
        loss: r.get(10)?,
        best_score: score(11)?,
        played_score: score(12)?,
        phase: r.get(13)?,
        theme: r.get(14)?,
        level: r.get(15)?,
        reviews: r.get(16)?,
        times: 1,
    };
    Ok((out, r.get(18)?))
}

#[derive(Debug, Serialize)]
struct Next {
    exercise: Option<Exercise>,
    /// Exercises left for this session, including this one.
    left: i64,
}

/// New exercises that may still start today. Every deck has its own share, so a look at the demo costs nothing.
fn quota(c: &Connection, names: Option<&str>, threshold: f64, day: i64) -> Result<i64, StoreError> {
    let mut query = c.prepare_cached(&format!("SELECT count(*) {} AND e.first_day = ?3", deck_sql()))?;
    let started: i64 = query.query_row(params![names, threshold, day], |r| r.get(0))?;
    Ok((NEW_PER_DAY - started).max(0))
}

/// Due reviews first, then new exercises with the biggest loss, then the ones that failed today.
fn pick(c: &Connection, q: &DeckQuery, day: i64) -> Result<Next, StoreError> {
    let names = names_json(c, q.deck)?;
    let new = if q.more || q.focus.is_some() { i64::MAX } else { quota(c, names.as_deref(), q.threshold, day)? };
    let sql = format!(
        "SELECT {EXERCISE}, e.reviews = 0 AS fresh, e.last_day IS ?3 AS again {}
         AND (?4 IS NULL OR e.phase = ?4 OR e.theme = ?4)
         AND (e.reviews = 0 OR e.due <= ?3 OR (?4 IS NOT NULL AND NOT again))
         ORDER BY again, fresh, e.due, e.loss DESC, e.id",
        deck_sql()
    );
    let mut query = c.prepare_cached(&sql)?;
    let mut rows = query.query(params![names, q.threshold, day, q.focus])?;
    let (mut first, mut second, mut left, mut started) = (None, None, 0, 0);
    while let Some(r) = rows.next()? {
        if r.get::<_, bool>(19)? {
            if started >= new {
                continue;
            }
            started += 1;
        }
        left += 1;
        if Some(r.get::<_, i64>(0)?) == q.skip {
            second = Some(exercise(r)?);
        } else if first.is_none() {
            first = Some(exercise(r)?);
        }
    }
    let Some((mut found, hash)) = first.or(second) else { return Ok(Next { exercise: None, left: 0 }) };
    if let Some(names) = names {
        let white = chess::parse_fen(&found.fen)?.turn().is_white();
        found.times = c
            .prepare_cached(&format!(
                "SELECT count(*) FROM position p JOIN game g ON g.id = p.game WHERE p.hash = ?2 AND {} AND p.mv = ?3",
                if white { OWN_WHITE } else { OWN_BLACK }
            ))?
            .query_row(params![names, hash, found.played.parse::<UciMove>().ok().and_then(chess::encode)], |r| r.get(0))?;
    }
    Ok(Next { exercise: Some(found), left })
}

async fn next(State(app): State<App>, Query(q): Query<DeckQuery>) -> Reply<Json<Next>> {
    Ok(Json(db(&app, move |c| pick(c, &q, today(c)?)).await?))
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Overview {
    names: Vec<String>,
    suggestions: Vec<Suggestion>,
    /// Games of this deck and how many of them were searched.
    games: i64,
    searched: i64,
    classics: i64,
    exercises: i64,
    learned: i64,
    due: i64,
    /// New exercises planned for today and all that wait.
    fresh: i64,
    waiting: i64,
    boxes: [i64; INTERVALS.len()],
    groups: BTreeMap<String, Group>,
    next_due: Option<i64>,
    today: i64,
    streak: i64,
    activity: Vec<Activity>,
}

#[derive(Debug, Serialize)]
struct Suggestion {
    name: String,
    games: i64,
}

#[derive(Debug, Default, Serialize)]
struct Group {
    count: i64,
    learned: i64,
}

#[derive(Debug, Serialize)]
struct Activity {
    day: i64,
    count: i64,
    solved: i64,
}

fn summary(c: &Connection, q: &DeckQuery, day: i64) -> Result<Overview, StoreError> {
    let names = names_json(c, q.deck)?;
    let mut out = Overview { names: own_names(c)?, today: day, ..Overview::default() };

    let mut query = c.prepare_cached(&format!(
        "SELECT name, count(*) AS n FROM (
           SELECT white AS name, collection, site FROM game UNION ALL SELECT black, collection, site FROM game)
         WHERE name NOT IN ('', '?') AND {OWN} AND {SERIOUS}
         GROUP BY name ORDER BY n DESC, name LIMIT 30"
    ))?;
    let rows = query.query_map([], |r| Ok(Suggestion { name: r.get(0)?, games: r.get(1)? }))?;
    out.suggestions = rows.collect::<rusqlite::Result<_>>()?;
    out.classics =
        c.query_row("SELECT count(*) FROM game WHERE collection IN (SELECT id FROM collection WHERE sample)", [], |r| r.get(0))?;
    let searched = |white: u8| format!("EXISTS(SELECT 1 FROM training_scan s WHERE s.game = g.id AND s.white = {white})");
    (out.games, out.searched) = c
        .prepare_cached(&format!(
            "SELECT count(*), ifnull(sum((NOT w OR {}) AND (NOT b OR {})), 0)
             FROM (SELECT g.id, {OWN_WHITE} AS w, {OWN_BLACK} AS b FROM game g) g WHERE w OR b",
            searched(1),
            searched(0)
        ))?
        .query_row([&names], |r| Ok((r.get(0)?, r.get(1)?)))?;

    let mut query = c.prepare_cached(&format!("SELECT e.box, e.due, e.reviews, e.phase, e.theme {}", deck_sql()))?;
    let mut rows = query.query(params![names, q.threshold])?;
    while let Some(r) = rows.next()? {
        let (level, due): (u16, i64) = (r.get(0)?, r.get(1)?);
        out.exercises += 1;
        let learned = i64::from(level >= LEARNED);
        out.learned += learned;
        if r.get::<_, i64>(2)? == 0 {
            out.waiting += 1;
        } else {
            if let Some(n) = out.boxes.get_mut(usize::from(level)) {
                *n += 1;
            }
            if due <= day {
                out.due += 1;
            } else {
                out.next_due = Some(out.next_due.map_or(due, |d| d.min(due)));
            }
        }
        for name in [r.get::<_, String>(3)?, r.get(4)?] {
            let group = out.groups.entry(name).or_default();
            group.count += 1;
            group.learned += learned;
        }
    }
    out.fresh = out.waiting.min(quota(c, names.as_deref(), q.threshold, day)?);

    let mut query = c.prepare_cached(
        "SELECT day, count(*), sum(grade <> 'failed') FROM training_review WHERE day > ? GROUP BY day ORDER BY day",
    )?;
    let rows = query.query_map([day - 400], |r| Ok(Activity { day: r.get(0)?, count: r.get(1)?, solved: r.get(2)? }))?;
    out.activity = rows.collect::<rusqlite::Result<_>>()?;
    out.streak = streak(&out.activity.iter().map(|a| a.day).collect::<Vec<_>>(), day);
    Ok(out)
}

async fn overview(State(app): State<App>, Query(q): Query<DeckQuery>) -> Reply<Json<Overview>> {
    Ok(Json(db(&app, move |c| summary(c, &q, today(c)?)).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AnswerBody {
    uci: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Verdict {
    Best,
    /// Nearly as good as the best move.
    Good,
    /// Clearly better than the move in the game, but not good enough.
    Better,
    Wrong,
}

fn judge(win: f64, best: f64, played: f64) -> Verdict {
    if best - win <= TOLERANCE {
        Verdict::Good
    } else if win - played >= (best - played) / 2.0 {
        Verdict::Better
    } else {
        Verdict::Wrong
    }
}

#[derive(Serialize)]
struct Judged {
    verdict: Verdict,
    score: Score,
}

async fn answer(State(app): State<App>, Path(id): Path<i64>, Json(body): Json<AnswerBody>) -> Reply<Json<Judged>> {
    let sql = format!("SELECT {EXERCISE} FROM exercise e JOIN game g ON g.id = e.game WHERE e.id = ?");
    let found = db(&app, move |c| Ok(c.query_row(&sql, [id], exercise).optional()?)).await?;
    let (e, _) = found.ok_or(StoreError::NotFound)?;
    let pos = chess::parse_fen(&e.fen).map_err(StoreError::from)?;
    let m = body.uci.parse::<UciMove>().ok().and_then(|u| u.to_move(&pos).ok()).ok_or_else(|| bad("illegal move"))?;
    let uci = m.to_uci(CastlingMode::Standard).to_string();
    if uci == e.best {
        return Ok(Json(Judged { verdict: Verdict::Best, score: e.best_score }));
    }
    if uci == e.played {
        return Ok(Json(Judged { verdict: Verdict::Wrong, score: e.played_score }));
    }
    let mut after = pos.clone();
    after.play_unchecked(m);
    let turn = after.turn();
    let (eval, reply) = search(&app, vec![after], || {}).await?.pop().ok_or_else(|| bad("no evaluation"))?;
    let score = Score::new(&eval, turn, pos.turn(), std::iter::once(uci).chain(reply).collect());
    Ok(Json(Judged { verdict: judge(score.win, e.best_score.win, e.played_score.win), score }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReviewBody {
    grade: Grade,
}

#[derive(Debug, Serialize)]
struct Reviewed {
    #[serde(flatten)]
    slot: Slot,
    /// Days until the exercise returns.
    days: i64,
}

fn record(c: &Connection, id: i64, grade: Grade, day: i64) -> Result<Reviewed, StoreError> {
    let now = c
        .query_row("SELECT box, due FROM exercise WHERE id = ?", [id], |r| Ok(Slot { level: r.get(0)?, due: r.get(1)? }))
        .optional()?
        .ok_or(StoreError::NotFound)?;
    let slot = schedule(now, grade, day);
    c.execute(
        "UPDATE exercise SET box = ?, due = ?, reviews = reviews + 1, first_day = ifnull(first_day, ?3), last_day = ?3 WHERE id = ?4",
        params![slot.level, slot.due, day, id],
    )?;
    let name = match grade {
        Grade::Clean => "clean",
        Grade::Helped => "helped",
        Grade::Failed => "failed",
    };
    c.execute("INSERT INTO training_review(exercise, day, grade) VALUES (?, ?, ?)", params![id, day, name])?;
    Ok(Reviewed { slot, days: slot.due - day })
}

async fn review(State(app): State<App>, Path(id): Path<i64>, Json(body): Json<ReviewBody>) -> Reply<Json<Reviewed>> {
    Ok(Json(db(&app, move |c| record(c, id, body.grade, today(c)?)).await?))
}

/// The user does not want to see this exercise again.
async fn hide(State(app): State<App>, Path(id): Path<i64>) -> Reply<StatusCode> {
    let changed = db(&app, move |c| Ok(c.execute("UPDATE exercise SET hidden = 1 WHERE id = ?", [id])?)).await?;
    if changed == 0 { Err(StoreError::NotFound.into()) } else { Ok(StatusCode::NO_CONTENT) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{pgn::read_all, store::Store};

    fn eval(cp: Option<i32>, mate: Option<i32>, best: Option<&str>) -> Evaluation {
        Evaluation { cp, mate, best: best.map(Into::into), depth: 1 }
    }

    fn mv(pos: &Chess, uci: &str) -> Move {
        uci.parse::<UciMove>().unwrap().to_move(pos).unwrap()
    }

    #[test]
    fn gaps_grow_with_clean_answers_and_restart_after_a_failure() {
        let mut slot = Slot { level: 0, due: 0 };
        let mut day = 100;
        let mut gaps = Vec::new();
        for _ in 0..7 {
            slot = schedule(slot, Grade::Clean, day);
            gaps.push(slot.due - day);
            day = slot.due;
        }
        assert_eq!(gaps, [1, 3, 7, 16, 35, 90, 90]);
        let failed = schedule(slot, Grade::Failed, day);
        assert_eq!(failed, Slot { level: 0, due: day }, "comes back on the same day");
        assert_eq!(schedule(failed, Grade::Clean, day), Slot { level: 1, due: day + 1 });
    }

    #[test]
    fn help_keeps_the_gap_and_early_practice_changes_nothing() {
        let slot = Slot { level: 3, due: 50 };
        assert_eq!(schedule(slot, Grade::Helped, 50), Slot { level: 3, due: 57 });
        assert_eq!(schedule(Slot { level: 0, due: 0 }, Grade::Helped, 50), Slot { level: 1, due: 51 });
        assert_eq!(schedule(slot, Grade::Clean, 48), slot);
        assert_eq!(schedule(slot, Grade::Failed, 48), Slot { level: 0, due: 48 });
        assert_eq!(schedule(slot, Grade::Clean, 80), Slot { level: 4, due: 96 }, "late answers count from today");
    }

    #[test]
    fn streaks_survive_until_the_day_is_over() {
        assert_eq!(streak(&[7, 8, 9, 10], 10), 4);
        assert_eq!(streak(&[7, 8, 9], 10), 3);
        assert_eq!(streak(&[7, 8], 10), 0);
        assert_eq!(streak(&[], 10), 0);
    }

    #[test]
    fn mistakes_only_count_while_the_game_is_open() {
        let e = |cp| eval(Some(cp), None, None);
        assert!(mistake(&e(20), &e(-300), Color::White).unwrap() > 20.0);
        assert!(mistake(&e(20), &e(-300), Color::Black).is_none(), "good for Black");
        assert!(mistake(&e(-20), &e(300), Color::Black).is_some());
        assert!(mistake(&eval(None, Some(3), None), &e(900), Color::White).is_none(), "still won");
        assert!(mistake(&e(-600), &eval(None, Some(-2), None), Color::White).is_none(), "lost anyway");
    }

    #[test]
    fn themes_are_named_only_when_certain() {
        let hangs = |fen: &str| {
            let pos = chess::parse_fen(fen).unwrap();
            let after = eval(Some(-500), None, Some("f6g5"));
            theme(&pos, mv(&pos, "d2g5"), mv(&pos, "e1e2"), &eval(Some(0), None, None), &after)
        };
        assert_eq!(hangs("4k3/8/5p2/8/8/8/3Q4/4K3 w - - 0 1"), "hungPiece");
        assert_eq!(hangs("4k3/8/5p2/6n1/8/8/3B4/4K3 w - - 0 1"), "other", "an even trade");

        // The rook on a5 is attacked by bishop and queen and protected by the other rook.
        let pos = chess::parse_fen("4k3/8/8/r3r3/8/2B5/8/Q5K1 w - - 0 1").unwrap();
        let of = |best, before, after| theme(&pos, mv(&pos, "g1f1"), mv(&pos, best), &before, &after);
        let draw = || eval(Some(0), None, None);
        assert_eq!(of("c3a5", eval(Some(500), None, None), draw()), "missedPiece");
        assert_eq!(of("a1a5", eval(Some(500), None, None), draw()), "other", "the queen is too expensive");
        assert_eq!(of("c3a5", eval(None, Some(2), None), draw()), "missedMate");
        assert_eq!(of("c3a5", draw(), eval(None, Some(-4), None)), "allowedMate");
    }

    #[test]
    fn exchanges_stop_when_they_get_too_expensive() {
        // A queen could take a pawn that is protected by another pawn.
        let pos = chess::parse_fen("4k3/8/2p5/3p4/8/8/3Q4/4K3 w - - 0 1").unwrap();
        assert_eq!(exchange(&pos, Square::D5), 0);
        assert_eq!(gain(&pos, mv(&pos, "d2d5")), 1 - 9);
    }

    #[test]
    fn phases_follow_the_material() {
        let at = |fen| phase(&chess::parse_fen(fen).unwrap());
        assert_eq!(at("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), "opening");
        assert_eq!(at("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 18"), "middlegame");
        assert_eq!(at("4k3/pppp4/8/8/8/8/PPPP4/R3K2R w KQ - 0 9"), "endgame");
    }

    #[test]
    fn answers_are_judged_by_expected_score() {
        assert_eq!(judge(58.0, 60.0, 20.0), Verdict::Good);
        assert_eq!(judge(45.0, 60.0, 20.0), Verdict::Better);
        assert_eq!(judge(30.0, 60.0, 20.0), Verdict::Wrong);
    }

    const GAMES: &str = "[White \"Me\"]\n[Black \"A\"]\n[Date \"2026.01.02\"]\n\n1. e4 e5 2. Qh5 Nc6 3. Qxf7+ Kxf7 0-1\n\n\
        [White \"B\"]\n[Black \"me\"]\n[Date \"2026.01.01\"]\n\n1. f3 e5 2. g4 a6 *\n\n\
        [White \"Me\"]\n[Black \"C\"]\n[Date \"2025.01.01\"]\n\n1. e4 e5 2. Qh5 Nc6 3. Qxf7+ Kxf7 4. d4 0-1\n";

    fn store() -> Store {
        let store = Store::open(&crate::store::temp_dir("training").join("db.sqlite")).unwrap();
        crate::seed(&store).unwrap();
        let games: Vec<_> = read_all(GAMES).into_iter().map(|g| g.unwrap()).collect();
        store.insert(1, &games, true).unwrap();
        store.set_setting("player", "[\"Me\"]").unwrap();
        store.write(|c| Ok(c.execute_batch(TABLES)?)).unwrap();
        store
    }

    /// Stores the move at `ply` as a mistake without asking an engine.
    fn add(c: &Connection, source: &Source, ply: usize, best: &str, after: i32) -> bool {
        let (positions, moves) = replay(source).unwrap();
        let f =
            Found { game: source.id, ply, pos: positions[ply].clone(), played: moves[ply], after: positions[ply + 1].clone() };
        let before = (eval(Some(0), None, Some(best)), vec![best.to_owned()]);
        keep(c, &f, &before, &(eval(Some(after), None, None), vec![])).unwrap()
    }

    fn query(deck: Deck) -> DeckQuery {
        DeckQuery { deck, threshold: 15.0, focus: None, more: false, skip: None }
    }

    #[test]
    fn own_games_are_found_for_either_side() {
        store()
            .write(|c| {
                let todo = unsearched(c, names_json(c, Deck::Mine)?.as_deref(), 10)?;
                assert_eq!(
                    todo.iter().map(|s| (s.id, s.white, s.black)).collect::<Vec<_>>(),
                    [(13, true, false), (14, false, true), (15, true, false)]
                );
                c.execute("INSERT INTO training_scan VALUES (13, 1)", [])?;
                assert_eq!(unsearched(c, names_json(c, Deck::Mine)?.as_deref(), 10)?.len(), 2);
                assert!(unsearched(c, None, 100)?.iter().all(|s| s.white && s.black && s.id <= 12));
                let s = summary(c, &query(Deck::Mine), 5)?;
                assert_eq!((s.games, s.searched, s.classics), (3, 1, 12));
                assert_eq!(s.suggestions[0].name, "Me");
                c.execute("UPDATE setting SET value = '\"B\"' WHERE key = 'player'", [])?;
                assert_eq!(own_names(c)?, ["B"], "a single name works too");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn demo_games_are_known_by_their_mark() {
        let store = store();
        store.rename_collection(2, "Klassiker").unwrap();
        let demo = store.create_collection("Classics", None).unwrap();
        store.move_games(&[13], demo).unwrap();
        store
            .write(|c| {
                assert_eq!(unsearched(c, None, 100)?.len(), 12);
                let s = summary(c, &query(Deck::Mine), 5)?;
                assert_eq!((s.games, s.classics), (3, 12), "an own folder may have any name");
                Ok(())
            })
            .unwrap();
        store.move_games(&[13], 2).unwrap();
        assert_eq!(store.write(|c| summary(c, &query(Deck::Mine), 5)).unwrap().games, 2);
    }

    #[test]
    fn games_against_the_computer_give_exercises_but_no_name() {
        let store = store();
        let game = "[Site \"Lucena Studio\"]\n[White \"Me\"]\n[Black \"Maia 1500\"]\n\n1. e4 e5 2. Ke2 0-1\n";
        store.insert(1, &[read_all(game).remove(0).unwrap()], true).unwrap();
        store
            .write(|c| {
                assert!(unsearched(c, names_json(c, Deck::Mine)?.as_deref(), 10)?.iter().any(|s| s.id == 16));
                let s = summary(c, &query(Deck::Mine), 5)?;
                assert_eq!(s.games, 4);
                assert!(s.suggestions.iter().all(|n| n.name != "Maia 1500"));
                assert_eq!(s.suggestions[0].games, 2, "neither does the game count for the own name");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_session_runs_from_new_to_learned() {
        let store = store();
        store
            .write(|c| {
                let todo = unsearched(c, names_json(c, Deck::Mine)?.as_deref(), 10)?;
                assert!(add(c, &todo[0], 4, "g1f3", -900));
                assert!(!add(c, &todo[2], 4, "g1f3", -900), "the same mistake is one exercise");
                assert!(add(c, &todo[1], 3, "d8h4", 400));
                assert!(!add(c, &todo[0], 2, "g1f3", -20), "too small");
                let q = query(Deck::Mine);
                let first = pick(c, &q, 100)?;
                let e = first.exercise.unwrap();
                assert_eq!((first.left, e.played.as_str(), e.previous.as_deref(), e.times), (2, "h5f7", Some("b8c6"), 2));
                assert_eq!(pick(c, &DeckQuery { skip: Some(e.id), ..q.clone() }, 100)?.exercise.unwrap().played, "a7a6");
                assert_eq!(pick(c, &DeckQuery { threshold: 99.0, ..q.clone() }, 100)?.left, 0);
                assert_eq!(pick(c, &query(Deck::Classics), 100)?.left, 0);

                record(c, e.id, Grade::Failed, 100)?;
                let other = pick(c, &q, 100)?;
                assert_eq!(other.left, 2);
                let other = other.exercise.unwrap();
                assert_ne!(other.id, e.id, "failed exercises go to the end");
                assert_eq!(record(c, other.id, Grade::Clean, 100)?.days, 1);
                assert_eq!(pick(c, &q, 100)?.exercise.unwrap().id, e.id);
                assert_eq!(record(c, e.id, Grade::Clean, 100)?.days, 1);
                assert!(pick(c, &q, 100)?.exercise.is_none());
                assert_eq!(pick(c, &q, 101)?.left, 2);
                let s = summary(c, &q, 101)?;
                assert_eq!((s.due, s.fresh, s.exercises, s.streak), (2, 0, 2, 1));
                assert_eq!((s.activity[0].count, s.activity[0].solved), (3, 2));

                for day in [101, 104, 111] {
                    record(c, e.id, Grade::Clean, day)?;
                }
                assert_eq!(summary(c, &q, 111)?.learned, 1);
                Ok(())
            })
            .unwrap();

        store.delete_games(&[13]).unwrap();
        store
            .write(|c| {
                assert_eq!(summary(c, &query(Deck::Mine), 111)?.exercises, 1, "exercises vanish with their game");
                let todo = unsearched(c, names_json(c, Deck::Mine)?.as_deref(), 10)?;
                assert!(add(c, &todo[1], 4, "g1f3", -900));
                assert_eq!(summary(c, &query(Deck::Mine), 111)?.learned, 1, "and return with their progress");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn every_deck_has_its_own_daily_share() {
        store()
            .write(|c| {
                let names = names_json(c, Deck::Mine)?;
                let left = |names: Option<&str>, day| quota(c, names, 15.0, day);
                assert_eq!(left(names.as_deref(), 7)?, 10);
                let todo = unsearched(c, names.as_deref(), 10)?;
                add(c, &todo[0], 4, "g1f3", -900);
                record(c, 1, Grade::Clean, 7)?;
                assert_eq!([left(names.as_deref(), 7)?, left(names.as_deref(), 8)?, left(None, 7)?], [9, 10, 10]);
                Ok(())
            })
            .unwrap();
    }
}
