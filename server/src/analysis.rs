//! Evaluates whole games: many positions at a fixed depth, spread over several Stockfish processes.
//! Results are stored in the user's database, so the same position is never calculated twice.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use shakmaty::{Chess, Color, Outcome, Position, uci::UciMove};
use tokio::{sync::mpsc, task::JoinSet};

use crate::{
    api::{App, Failure, bad, blocking},
    chess,
    engine::{self, Definition, Kind},
    store::{Store, StoreError},
};

/// Score from White's point of view. `mate` counts moves, `mate: 0` means the side to move is checkmated.
#[derive(Debug, Clone, PartialEq, Serialize)]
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
const WORKERS: usize = 6;

fn known(conn: &Connection, key: i64, depth: u16) -> Result<Option<Evaluation>, StoreError> {
    let row = conn
        .prepare_cached("SELECT cp, mate, best, depth FROM evaluation WHERE hash = ? AND depth >= ?")?
        .query_row(params![key, depth], |r| {
            Ok(Evaluation {
                cp: r.get(0)?,
                mate: r.get(1)?,
                best: r.get::<_, Option<u16>>(2)?.and_then(chess::decode).map(|m| m.to_string()),
                depth: r.get(3)?,
            })
        })
        .optional()?;
    Ok(row)
}

/// Positions without a legal move or without mating material need no engine.
fn finished(pos: &Chess) -> Option<Evaluation> {
    let over = |cp, mate| Some(Evaluation { cp, mate, best: None, depth: 99 });
    match pos.outcome() {
        Outcome::Known(o) if o.winner().is_some() => over(None, Some(0)),
        Outcome::Known(_) => over(Some(0), None),
        Outcome::Unknown => None,
    }
}

type Row = (i64, Option<i32>, Option<i32>, Option<u16>);

/// Results that are not in the database yet. A cancelled run still stores what it has calculated.
struct Fresh {
    store: Store,
    depth: u16,
    rows: Vec<Row>,
}

impl Fresh {
    async fn save(mut self) -> Result<(), Failure> {
        let (store, depth, rows) = (self.store.clone(), self.depth, std::mem::take(&mut self.rows));
        blocking(move || save(&store, depth, &rows)).await
    }
}

impl Drop for Fresh {
    fn drop(&mut self) {
        let (store, depth, rows) = (self.store.clone(), self.depth, std::mem::take(&mut self.rows));
        if let (false, Ok(runtime)) = (rows.is_empty(), tokio::runtime::Handle::try_current()) {
            runtime.spawn_blocking(move || {
                if let Err(e) = save(&store, depth, &rows) {
                    tracing::warn!(error = %e, "evaluations were not stored");
                }
            });
        }
    }
}

fn save(store: &Store, depth: u16, rows: &[Row]) -> Result<(), StoreError> {
    store.write(|conn| {
        let mut insert =
            conn.prepare_cached("INSERT OR REPLACE INTO evaluation (hash, depth, cp, mate, best) VALUES (?, ?, ?, ?, ?)")?;
        for (key, cp, mate, best) in rows {
            insert.execute(params![key, depth, cp, mate, best])?;
        }
        Ok(())
    })
}

/// What is already known about these positions, without starting an engine.
pub async fn stored(app: &App, positions: Vec<Chess>, depth: u16) -> Result<Vec<Option<Evaluation>>, Failure> {
    let mine = app.inner.mine.clone();
    blocking(move || {
        mine.write(|conn| Ok(conn.execute_batch(TABLE)?))?;
        mine.read(|conn| {
            positions.iter().map(|p| finished(p).map_or_else(|| known(conn, chess::key(p), depth), |e| Ok(Some(e)))).collect()
        })
    })
    .await
}

fn stockfish(app: &App) -> Result<Definition, Failure> {
    let def = app.inner.engines.iter().find(|e| e.kind == Kind::Search && e.family == "stockfish");
    def.cloned().ok_or_else(|| bad("this needs Stockfish, which is not installed"))
}

/// Principal variation from one position as UCI moves. Empty when the game is over.
pub async fn line(app: &App, fen: &str, depth: u16) -> Result<Vec<String>, Failure> {
    let pos = chess::parse_fen(fen).map_err(|e| bad(&e.to_string()))?;
    if finished(&pos).is_some() {
        return Ok(Vec::new());
    }
    let def = stockfish(app)?;
    let seat = app.inner.budget.seat().map_err(|e| bad(&e.to_string()))?;
    let work = Mutex::new(Some((0, pos)));
    let next = || work.lock().unwrap_or_else(PoisonError::into_inner).take();
    let (results, mut incoming) = mpsc::channel(1);
    engine::evaluate(&def, seat, depth, next, results).await.map_err(|e| bad(&e.to_string()))?;
    Ok(incoming.recv().await.map(|(_, line)| line.pv).unwrap_or_default())
}

/// Returns one evaluation per FEN, in order. `progress` gets every result as soon as it is known, stored ones first.
/// Dropping the future ends all engine processes.
pub async fn evaluate(
    app: &App,
    fens: Vec<String>,
    depth: u16,
    mut progress: impl FnMut(usize, &Evaluation),
) -> Result<Vec<Evaluation>, Failure> {
    let positions = fens.iter().map(|f| chess::parse_fen(f)).collect::<Result<Vec<_>, _>>().map_err(|e| bad(&e.to_string()))?;
    let mut out = stored(app, positions.clone(), depth).await?;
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
        let def = stockfish(app)?;
        let mut order: Vec<usize> = same.values().map(|v| v[0]).collect();
        order.sort_unstable_by(|a, b| b.cmp(a));
        let workers = order.len().min(WORKERS);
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
                engine::evaluate(&def, seat, depth, next, results).await
            });
        }
        drop(results);
        let mut fresh = Fresh { store: app.inner.mine.clone(), depth, rows: Vec::new() };
        while let Some((i, line)) = incoming.recv().await {
            let key = chess::key(&positions[i]);
            let best = line.pv.first().and_then(|m| m.parse::<UciMove>().ok()).and_then(chess::encode);
            fresh.rows.push((key, line.cp, line.mate, best));
            let e = Evaluation { cp: line.cp, mate: line.mate, best: line.pv.first().cloned(), depth };
            for &same in &same[&key] {
                progress(same, &e);
                out[same] = Some(e.clone());
            }
        }
        while let Some(done) = tasks.join_next().await {
            match done {
                Ok(Ok(())) => {}
                Ok(Err(e)) => tracing::warn!(error = %e, "engine worker ended"),
                Err(e) => tracing::warn!(error = %e, "engine worker failed"),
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
    fn finished_games_need_no_engine() {
        let pos = |fen| chess::parse_fen(fen).unwrap();
        assert_eq!(finished(&pos("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3")).unwrap().mate, Some(0));
        assert_eq!(finished(&pos("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).unwrap().cp, Some(0));
        assert!(finished(&Chess::default()).is_none());
    }
}
