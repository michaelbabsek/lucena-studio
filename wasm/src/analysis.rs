//! Evaluates whole games: many positions at a fixed depth or for a fixed time, spread over several Stockfish engines.
//! Results are stored in the user's database, so the same position is never calculated twice.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Color, Outcome, Position, uci::UciMove};
use tokio::sync::mpsc;

use crate::{
    api::{App, Failure, bad, blocking},
    chess,
    engine::{self, Definition, Kind, Limit},
    rt::{self, JoinSet},
    store::{Store, StoreError},
};

/// Score from White's point of view. `mate` counts moves, `mate: 0` means the side to move is checkmated.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Evaluation {
    pub cp: Option<i32>,
    pub mate: Option<i32>,
    /// Best move as UCI, castling as `e1g1`. Missing when the game is over.
    pub best: Option<String>,
    pub depth: u16,
}

impl Evaluation {
    /// Expected score for White from 0 to 100 (the curve Lichess uses). `white_to_move` decides `mate: 0`.
    pub fn win_percent(&self, white_to_move: bool) -> f64 {
        match (self.mate, self.cp) {
            (Some(0), _) => f64::from(u8::from(!white_to_move)) * 100.0,
            (Some(m), _) => f64::from(u8::from(m > 0)) * 100.0,
            (None, cp) => 50.0 + 50.0 * (2.0 / (1.0 + (-0.003_682_08 * f64::from(cp.unwrap_or(0))).exp()) - 1.0),
        }
    }
}

const TABLE: &str = "CREATE TABLE IF NOT EXISTS evaluation (
    hash INTEGER PRIMARY KEY, depth INTEGER NOT NULL, cp INTEGER, mate INTEGER, best INTEGER) STRICT";
/// Results of the other engines, which judge the same position differently.
const OTHERS: &str = "CREATE TABLE IF NOT EXISTS evaluation_by (
    engine TEXT NOT NULL, hash INTEGER NOT NULL, depth INTEGER NOT NULL, cp INTEGER, mate INTEGER, best INTEGER,
    PRIMARY KEY (engine, hash)) STRICT, WITHOUT ROWID";
/// Results of searches by time. How deep they came depends on the computer, so depths do not say which is good enough.
const TIMED: &str = "CREATE TABLE IF NOT EXISTS evaluation_timed (
    engine TEXT NOT NULL, hash INTEGER NOT NULL, millis INTEGER NOT NULL, depth INTEGER NOT NULL, cp INTEGER, mate INTEGER,
    best INTEGER, PRIMARY KEY (engine, hash)) STRICT, WITHOUT ROWID";
/// Stockfish's name there.
const STOCKFISH: &str = "stockfish";
/// Lc0 alone keeps the graphics processor busy.
const HEAVY_WORKERS: usize = 1;

/// `other` is the id of an engine that is not Stockfish.
fn known(conn: &Connection, other: Option<&str>, key: i64, limit: Limit) -> Result<Option<Evaluation>, StoreError> {
    let read = |r: &rusqlite::Row| {
        Ok(Evaluation {
            cp: r.get(0)?,
            mate: r.get(1)?,
            best: r.get::<_, Option<u16>>(2)?.and_then(chess::decode).map(|m| m.to_string()),
            depth: r.get(3)?,
        })
    };
    let row = match (limit, other) {
        (Limit::Time(millis), other) => conn
            .prepare_cached("SELECT cp, mate, best, depth FROM evaluation_timed WHERE engine = ? AND hash = ? AND millis >= ?")?
            .query_row(params![other.unwrap_or(STOCKFISH), key, millis], read),
        (Limit::Depth(depth), None) => conn
            .prepare_cached("SELECT cp, mate, best, depth FROM evaluation WHERE hash = ? AND depth >= ?")?
            .query_row(params![key, depth], read),
        (Limit::Depth(depth), Some(engine)) => conn
            .prepare_cached("SELECT cp, mate, best, depth FROM evaluation_by WHERE engine = ? AND hash = ? AND depth >= ?")?
            .query_row(params![engine, key, depth], read),
    };
    Ok(row.optional()?)
}

/// Positions without a legal move or without mating material need no engine.
pub fn finished(pos: &Chess) -> Option<Evaluation> {
    let over = |cp, mate| Some(Evaluation { cp, mate, best: None, depth: 99 });
    match pos.outcome() {
        Outcome::Known(o) if o.winner().is_some() => over(None, Some(0)),
        Outcome::Known(_) => over(Some(0), None),
        Outcome::Unknown => None,
    }
}

/// Position, depth, score, mate, best move.
type Row = (i64, u16, Option<i32>, Option<i32>, Option<u16>);

/// Results that are not in the database yet. A cancelled run still stores what it has calculated.
struct Fresh {
    store: Store,
    other: Option<String>,
    limit: Limit,
    rows: Vec<Row>,
}

impl Fresh {
    async fn save(mut self) -> Result<(), Failure> {
        let (store, other, limit, rows) = (self.store.clone(), self.other.take(), self.limit, std::mem::take(&mut self.rows));
        blocking(move || save(&store, other.as_deref(), limit, &rows)).await
    }
}

impl Drop for Fresh {
    fn drop(&mut self) {
        let (store, other, limit, rows) = (self.store.clone(), self.other.take(), self.limit, std::mem::take(&mut self.rows));
        if !rows.is_empty()
            && let Err(e) = save(&store, other.as_deref(), limit, &rows)
        {
            rt::warn(&format!("evaluations were not stored: {e}"));
        }
    }
}

fn save(store: &Store, other: Option<&str>, limit: Limit, rows: &[Row]) -> Result<(), StoreError> {
    store.write(|conn| {
        if let Limit::Time(millis) = limit {
            let mut insert = conn.prepare_cached(
                "INSERT OR REPLACE INTO evaluation_timed (engine, hash, millis, depth, cp, mate, best) VALUES (?, ?, ?, ?, ?, ?, ?)",
            )?;
            for (key, depth, cp, mate, best) in rows {
                insert.execute(params![other.unwrap_or(STOCKFISH), key, millis, depth, cp, mate, best])?;
            }
        } else if let Some(engine) = other {
            let mut insert = conn.prepare_cached(
                "INSERT OR REPLACE INTO evaluation_by (engine, hash, depth, cp, mate, best) VALUES (?, ?, ?, ?, ?, ?)",
            )?;
            for (key, depth, cp, mate, best) in rows {
                insert.execute(params![engine, key, depth, cp, mate, best])?;
            }
        }
        if other.is_some() {
            return Ok(());
        }
        // What Stockfish found is of use to everything that asks for a depth, unless a deeper result is known.
        let mut insert = conn.prepare_cached(
            "INSERT INTO evaluation (hash, depth, cp, mate, best) VALUES (?, ?, ?, ?, ?) ON CONFLICT (hash) DO UPDATE
             SET depth = excluded.depth, cp = excluded.cp, mate = excluded.mate, best = excluded.best
             WHERE excluded.depth >= evaluation.depth",
        )?;
        for (key, depth, cp, mate, best) in rows {
            insert.execute(params![key, depth, cp, mate, best])?;
        }
        Ok(())
    })
}

/// What is already known about these positions, without starting an engine.
pub async fn stored(
    app: &App,
    engine: Option<&str>,
    positions: Vec<Chess>,
    limit: Limit,
) -> Result<Vec<Option<Evaluation>>, Failure> {
    let mine = app.inner.mine.clone();
    let other = other(app, engine)?;
    blocking(move || {
        mine.write(|conn| {
            conn.execute_batch(TABLE)?;
            conn.execute_batch(TIMED)?;
            Ok(conn.execute_batch(OTHERS)?)
        })?;
        mine.read(|conn| {
            positions
                .iter()
                .map(|p| finished(p).map_or_else(|| known(conn, other.as_deref(), chess::key(p), limit), |e| Ok(Some(e))))
                .collect()
        })
    })
    .await
}

/// Replaces the stored result of a position by one that is at least as deep. It still counts for the time of the old one.
fn replace(store: &Store, other: Option<&str>, row: Row) -> Result<bool, StoreError> {
    let (key, depth, cp, mate, best) = row;
    let changed = store.write(|conn| {
        conn.execute_batch(TIMED)?;
        Ok(conn.execute(
            "UPDATE evaluation_timed SET depth = ?3, cp = ?4, mate = ?5, best = ?6 WHERE engine = ?1 AND hash = ?2 AND depth <= ?3",
            params![other.unwrap_or(STOCKFISH), key, depth, cp, mate, best],
        )?)
    })?;
    if changed > 0 && other.is_none() {
        store.write(|conn| Ok(conn.execute_batch(TABLE)?))?;
        save(store, None, Limit::Depth(depth), &[row])?;
    }
    Ok(changed > 0)
}

/// Takes over what an engine window has found about a position that a report has evaluated. Says whether it was of use.
pub async fn improve(app: &App, engine: Option<&str>, fen: &str, found: Evaluation) -> Result<bool, Failure> {
    let pos = chess::parse_fen(fen).map_err(|e| bad(&e.to_string()))?;
    let illegal = || bad("this move is not possible here");
    let best: UciMove = found.best.as_deref().and_then(|m| m.parse().ok()).ok_or_else(illegal)?;
    best.to_move(&pos).map_err(|_| illegal())?;
    let row = (chess::key(&pos), found.depth, found.cp, found.mate, chess::encode(best));
    let (store, other) = (app.inner.mine.clone(), other(app, engine)?);
    blocking(move || replace(&store, other.as_deref(), row)).await
}

/// The engine with this id, Stockfish without one.
pub fn searcher(app: &App, engine: Option<&str>) -> Result<Definition, Failure> {
    let mut list = app.inner.engines.iter().filter(|e| e.kind == Kind::Search);
    match engine {
        None => list.find(|e| e.family == "stockfish").ok_or_else(|| bad("this needs Stockfish, which is not installed")),
        Some(id) => list.find(|e| e.id == id).ok_or_else(|| bad("this engine cannot evaluate positions")),
    }
    .cloned()
}

/// The id under which results are kept apart from those of Stockfish, which every other feature uses.
fn other(app: &App, engine: Option<&str>) -> Result<Option<String>, Failure> {
    let Some(id) = engine else { return Ok(None) };
    let def = searcher(app, Some(id))?;
    Ok((def.family != "stockfish").then_some(def.id))
}

/// Principal variation from one position as UCI moves. Empty when the game is over.
pub async fn line(app: &App, engine: Option<&str>, fen: &str, limit: Limit) -> Result<Vec<String>, Failure> {
    let pos = chess::parse_fen(fen).map_err(|e| bad(&e.to_string()))?;
    if finished(&pos).is_some() {
        return Ok(Vec::new());
    }
    let def = searcher(app, engine)?;
    let seat = app.inner.budget.seat().map_err(|e| bad(&e.to_string()))?;
    let work = Mutex::new(Some((0, pos)));
    let next = || work.lock().unwrap_or_else(PoisonError::into_inner).take();
    let (results, mut incoming) = mpsc::channel(1);
    engine::evaluate(&def, seat, limit, next, results).await.map_err(|e| bad(&e.to_string()))?;
    Ok(incoming.recv().await.map(|(_, line)| line.pv).unwrap_or_default())
}

/// Returns one evaluation per FEN, in order. `progress` gets every result as soon as it is known, stored ones first.
/// Dropping the future ends all engines.
pub async fn evaluate(
    app: &App,
    fens: Vec<String>,
    depth: u16,
    progress: impl FnMut(usize, &Evaluation),
) -> Result<Vec<Evaluation>, Failure> {
    evaluate_with(app, None, fens, Limit::Depth(depth), progress).await
}

/// The same with a chosen engine.
pub async fn evaluate_with(
    app: &App,
    engine: Option<&str>,
    fens: Vec<String>,
    limit: Limit,
    mut progress: impl FnMut(usize, &Evaluation),
) -> Result<Vec<Evaluation>, Failure> {
    let positions = fens.iter().map(|f| chess::parse_fen(f)).collect::<Result<Vec<_>, _>>().map_err(|e| bad(&e.to_string()))?;
    let mut out = stored(app, engine, positions.clone(), limit).await?;
    for (i, e) in out.iter().enumerate() {
        if let Some(e) = e {
            progress(i, e);
        }
    }

    // A repeated position is calculated once.
    let mut same: HashMap<i64, Vec<usize>> = HashMap::new();
    for i in (0..out.len()).filter(|i| out[*i].is_none()) {
        same.entry(chess::key(&positions[i])).or_default().push(i);
    }
    if !same.is_empty() {
        let def = searcher(app, engine)?;
        let mut order: Vec<usize> = same.values().map(|v| v[0]).collect();
        order.sort_unstable_by(|a, b| b.cmp(a));
        let workers = order.len().min(if def.family == "lc0" { HEAVY_WORKERS } else { app.inner.workers });
        let queue = Arc::new(Mutex::new(order));
        let (results, mut incoming) = mpsc::channel(64);
        let mut tasks = JoinSet::new();
        for n in 0..workers {
            let seat = match app.inner.budget.seat() {
                Ok(seat) => seat,
                // Fewer free places only make it slower.
                Err(_) if n > 0 => break,
                Err(e) => return Err(bad(&e.to_string())),
            };
            let (def, queue, positions, results) = (def.clone(), queue.clone(), positions.clone(), results.clone());
            tasks.spawn(async move {
                let next = || {
                    let i = queue.lock().unwrap_or_else(PoisonError::into_inner).pop()?;
                    Some((i, positions[i].clone()))
                };
                engine::evaluate(&def, seat, limit, next, results).await
            });
        }
        drop(results);
        let mut fresh = Fresh { store: app.inner.mine.clone(), other: other(app, engine)?, limit, rows: Vec::new() };
        while let Some((i, line)) = incoming.recv().await {
            let key = chess::key(&positions[i]);
            let best = line.pv.first().and_then(|m| m.parse::<UciMove>().ok()).and_then(chess::encode);
            let depth = if let Limit::Depth(depth) = limit { depth } else { line.depth };
            fresh.rows.push((key, depth, line.cp, line.mate, best));
            let e = Evaluation { cp: line.cp, mate: line.mate, best: line.pv.first().cloned(), depth };
            for &same in &same[&key] {
                progress(same, &e);
                out[same] = Some(e.clone());
            }
        }
        while let Some(done) = tasks.join_next().await {
            if let Err(e) = done {
                rt::warn(&format!("engine worker ended: {e}"));
            }
        }
        fresh.save().await?;
    }
    out.into_iter().collect::<Option<Vec<_>>>().ok_or_else(|| bad("the engine stopped before all positions were evaluated"))
}

/// How a move changed the expected score of the side that played it, in percentage points. Positive is a loss.
pub fn loss(before: &Evaluation, after: &Evaluation, mover: Color) -> f64 {
    let (b, a) = (before.win_percent(mover.is_white()), after.win_percent(!mover.is_white()));
    (if mover.is_white() { b - a } else { a - b }).max(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_become_percentages() {
        let e = |cp, mate| Evaluation { cp, mate, best: None, depth: 1 };
        assert!((e(Some(0), None).win_percent(true) - 50.0).abs() < 1e-9);
        assert!(e(Some(300), None).win_percent(true) > 70.0);
        assert_eq!(e(None, Some(-3)).win_percent(true), 0.0);
        // Checkmate: the side to move has lost.
        assert_eq!(e(None, Some(0)).win_percent(true), 0.0);
        assert_eq!(e(None, Some(0)).win_percent(false), 100.0);
        assert!(loss(&e(Some(0), None), &e(Some(-300), None), Color::White) > 20.0);
        assert_eq!(loss(&e(Some(0), None), &e(Some(-300), None), Color::Black), 0.0);
    }

    #[test]
    fn engines_keep_their_own_results() {
        let store = Store::open(&crate::store::temp_dir("analysis").join("db.sqlite")).unwrap();
        store
            .write(|c| {
                c.execute_batch(TABLE)?;
                c.execute_batch(TIMED)?;
                Ok(c.execute_batch(OTHERS)?)
            })
            .unwrap();
        save(&store, None, Limit::Depth(14), &[(7, 14, Some(30), None, None)]).unwrap();
        save(&store, Some("lc0"), Limit::Depth(5), &[(7, 5, Some(-10), None, None)]).unwrap();
        let cp = |other, depth| store.read(|c| known(c, other, 7, Limit::Depth(depth))).unwrap().and_then(|e| e.cp);
        assert_eq!((cp(None, 14), cp(Some("lc0"), 5)), (Some(30), Some(-10)));
        assert_eq!((cp(None, 18), cp(Some("lc0"), 6), cp(Some("other"), 1)), (None, None, None));

        // A search by time counts for its time, and for its depth only where that is not less than what is known.
        let timed = |other, millis| store.read(|c| known(c, other, 7, Limit::Time(millis))).unwrap().and_then(|e| e.cp);
        assert_eq!(timed(None, 1), None);
        save(&store, None, Limit::Time(1000), &[(7, 12, Some(50), None, None)]).unwrap();
        assert_eq!((timed(None, 500), timed(None, 1000), timed(None, 2000), cp(None, 14)), (Some(50), Some(50), None, Some(30)));
        save(&store, None, Limit::Time(5000), &[(7, 22, Some(40), None, None)]).unwrap();
        assert_eq!((timed(None, 2000), cp(None, 18), timed(Some("lc0"), 1)), (Some(40), Some(40), None));
        save(&store, Some("lc0"), Limit::Time(5000), &[(7, 9, Some(-20), None, None)]).unwrap();
        assert_eq!((timed(Some("lc0"), 5000), cp(None, 22), cp(Some("lc0"), 5)), (Some(-20), Some(40), Some(-10)));
    }

    #[test]
    fn a_deeper_result_takes_the_place_of_the_stored_one() {
        let store = Store::open(&crate::store::temp_dir("deeper").join("db.sqlite")).unwrap();
        store.write(|c| Ok(c.execute_batch(&format!("{TABLE};{TIMED};{OTHERS}"))?)).unwrap();
        let cp = |other, limit| store.read(|c| known(c, other, 7, limit)).unwrap().and_then(|e| e.cp);
        assert!(!replace(&store, None, (7, 30, Some(90), None, None)).unwrap(), "no report has asked for this position");
        assert_eq!(cp(None, Limit::Time(1)), None);
        for engine in [None, Some("lc0")] {
            save(&store, engine, Limit::Time(1000), &[(7, 18, Some(50), None, None)]).unwrap();
            assert!(!replace(&store, engine, (7, 17, Some(10), None, None)).unwrap());
            assert!(replace(&store, engine, (7, 26, Some(-80), None, None)).unwrap());
            assert_eq!((cp(engine, Limit::Time(1000)), cp(engine, Limit::Time(2000))), (Some(-80), None));
        }
        assert_eq!(cp(None, Limit::Depth(26)), Some(-80));
    }

    #[test]
    fn finished_games_need_no_engine() {
        let pos = |fen| chess::parse_fen(fen).unwrap();
        assert_eq!(finished(&pos("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3")).unwrap().mate, Some(0));
        assert_eq!(finished(&pos("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).unwrap().cp, Some(0));
        assert!(finished(&Chess::default()).is_none());
    }
}
