//! What players of different strength choose in a position.
//!
//! One network imitates every strength (Maia 3). An answer takes a few milliseconds, starting the process takes much
//! longer. So the processes stay alive between questions and end by themselves after a while without work.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use axum::{Extension, Json, Router, extract::State, http::StatusCode, routing::post};
use serde::{Deserialize, Serialize};
use shakmaty::{CastlingMode, Chess, Position, uci::UciMove};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinSet,
};

use crate::{
    analysis,
    api::{App, Failure, Reply, bad},
    chess,
    engine::{self, Analyse, Ask, Budget, Chance, Definition, Kind},
};

const IDLE: Duration = Duration::from_secs(180);
const ANSWER: Duration = Duration::from_secs(40);
const MAX_LEVELS: u16 = 16;
/// Distance of the levels.
const STEP: u16 = 200;
const MAX_PLIES: usize = 600;
/// Positions per cache generation; two generations are kept.
const REMEMBERED: usize = 4_000;
/// Depth, smallest share and number of moves for which Stockfish says how good they are.
const DEPTH: u16 = 14;
const NOTICEABLE: f32 = 3.0;
const JUDGED: usize = 10;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/levels", post(position))
        .route("/levels/verdict", post(verdict))
        .route("/levels/game", post(game))
        .layer(Extension(Arc::new(Pool::default())))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Played {
    start: Option<String>,
    moves: Vec<String>,
    /// Id of a network. Without it the first one in the engine list.
    engine: Option<String>,
}

/// Percent per level, in the order of `Chances::levels`.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Choice {
    uci: String,
    san: String,
    percent: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Chances {
    levels: Vec<u16>,
    /// Most likely move first, measured by its best level.
    moves: Vec<Choice>,
}

#[derive(Default)]
struct Cache {
    fresh: HashMap<String, Arc<Chances>>,
    old: HashMap<String, Arc<Chances>>,
}

impl Cache {
    fn get(&mut self, key: &str) -> Option<Arc<Chances>> {
        if let Some(found) = self.fresh.get(key) {
            return Some(found.clone());
        }
        let (key, found) = self.old.remove_entry(key)?;
        self.put(key, found.clone());
        Some(found)
    }

    fn put(&mut self, key: String, chances: Arc<Chances>) {
        if self.fresh.len() >= REMEMBERED {
            self.old = std::mem::take(&mut self.fresh);
        }
        self.fresh.insert(key, chances);
    }
}

/// The networks have their own small budget: they are almost always idle and must not take the places of
/// the engine windows.
pub struct Pool {
    budget: Budget,
    workers: Mutex<HashMap<String, mpsc::Sender<Ask>>>,
    cache: Mutex<Cache>,
}

impl Default for Pool {
    fn default() -> Self {
        Self { budget: Budget::new(MAX_LEVELS, MAX_LEVELS), workers: Mutex::default(), cache: Mutex::default() }
    }
}

impl Pool {
    fn worker(&self, def: &Definition) -> Reply<mpsc::Sender<Ask>> {
        let mut workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(known) = workers.get(&def.id).filter(|w| !w.is_closed()) {
            return Ok(known.clone());
        }
        let seat = self.budget.seat().map_err(|e| Failure(StatusCode::SERVICE_UNAVAILABLE, e.to_string()))?;
        let (tx, asks) = mpsc::channel(32);
        tokio::spawn(serve(def.clone(), seat, asks));
        workers.insert(def.id.clone(), tx.clone());
        Ok(tx)
    }

    pub async fn ask(&self, def: &Definition, request: &Analyse) -> Reply<Vec<Chance>> {
        // The process may have ended just now (idle, crashed), so there is a second try with a new one.
        for _ in 0..2 {
            let (reply, answer) = oneshot::channel();
            if self.worker(def)?.send(Ask { request: request.clone(), reply }).await.is_ok()
                && let Ok(chances) = answer.await
            {
                return Ok(chances);
            }
        }
        Err(Failure(StatusCode::BAD_GATEWAY, format!("{} does not answer", def.name)))
    }

    /// `pos` is the position after `moves`.
    async fn chances(
        self: &Arc<Self>,
        network: Option<&Network>,
        start: Option<&str>,
        moves: &[String],
        pos: &Chess,
    ) -> Reply<Arc<Chances>> {
        let Some(Network { def, levels }) = network else {
            return Ok(Arc::new(Chances { levels: Vec::new(), moves: Vec::new() }));
        };
        let levels = levels.clone();
        if pos.legal_moves().is_empty() {
            return Ok(Arc::new(Chances { levels, moves: Vec::new() }));
        }
        let key = format!("{}|{}|{}", def.id, start.unwrap_or_default(), moves.join(" "));
        if let Some(known) = self.cache.lock().unwrap_or_else(PoisonError::into_inner).get(&key) {
            return Ok(known);
        }
        let request = Analyse {
            id: 0,
            start: start.map(Into::into),
            moves: moves.to_vec(),
            lines: 1,
            threads: 1,
            hash: 16,
            depth: None,
            clock: None,
            elo: None,
        };
        let mut tasks = JoinSet::new();
        for (level, elo) in levels.iter().copied().enumerate() {
            let (pool, request) = (self.clone(), Analyse { elo: Some(elo), ..request.clone() });
            let def = def.clone();
            tasks.spawn(async move { (level, pool.ask(&def, &request).await) });
        }
        let mut answers = vec![Vec::new(); levels.len()];
        while let Some(done) = tasks.join_next().await {
            let (level, answer) = done.map_err(|e| Failure(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            answers[level] = answer?;
        }
        let chances = Arc::new(Chances { levels, moves: merge(pos, &answers) });
        self.cache.lock().unwrap_or_else(PoisonError::into_inner).put(key, chances.clone());
        Ok(chances)
    }
}

/// Owns one process.
async fn serve(def: Definition, seat: engine::Seat, mut asks: mpsc::Receiver<Ask>) {
    if let Err(e) = engine::predict(&def, seat, &mut asks, IDLE, ANSWER).await {
        tracing::warn!(engine = %def.id, error = %e, "network ended");
    }
    // The seat is free again before `asks` closes, so a successor always finds one.
    drop(asks);
}

/// Lc0 writes castling as "king takes rook"; everything else in the app uses the king's own move.
pub fn standard(pos: &Chess, uci: &str) -> Option<String> {
    let m = uci.parse::<UciMove>().ok()?.to_move(pos).ok()?;
    Some(m.to_uci(CastlingMode::Standard).to_string())
}

fn merge(pos: &Chess, answers: &[Vec<Chance>]) -> Vec<Choice> {
    let mut moves: Vec<Choice> = Vec::new();
    let mut index = HashMap::new();
    for (level, answer) in answers.iter().enumerate() {
        for c in answer {
            let i = *index.entry(c.uci.as_str()).or_insert_with(|| {
                let uci = standard(pos, &c.uci).unwrap_or_else(|| c.uci.clone());
                moves.push(Choice { uci, san: c.san.clone(), percent: vec![0.0; answers.len()] });
                moves.len() - 1
            });
            moves[i].percent[level] = c.percent;
        }
    }
    moves.sort_by(|a, b| peak(b).total_cmp(&peak(a)));
    moves
}

fn peak(choice: &Choice) -> f32 {
    choice.percent.iter().copied().fold(0.0, f32::max)
}

/// A network and the strengths it is asked for. The process is told all of them at the start, so that it can evaluate
/// them together.
struct Network {
    def: Definition,
    levels: Vec<u16>,
}

fn network(engines: &[Definition], wanted: Option<&str>) -> Option<Network> {
    let mut policy = engines.iter().filter(|e| e.kind == Kind::Policy && wanted.is_none_or(|w| w == e.id));
    let (def, [low, high]) = policy.find_map(|e| Some((e, e.elo?)))?;
    let levels: Vec<_> = (low..=high).step_by(STEP.into()).take(MAX_LEVELS.into()).collect();
    let mut def = def.clone();
    def.options.insert("Levels".into(), levels.iter().map(u16::to_string).collect::<Vec<_>>().join(" "));
    Some(Network { def, levels })
}

/// All positions of the line (one more than moves) and its moves in the notation the engines use.
fn replay(played: &Played) -> Reply<(Vec<Chess>, Vec<String>)> {
    if played.moves.len() > MAX_PLIES {
        return Err(bad("the game is too long"));
    }
    let mut pos = match &played.start {
        Some(fen) => chess::parse_fen(fen).map_err(|e| bad(&e.to_string()))?,
        None => Chess::default(),
    };
    let mut positions = vec![pos.clone()];
    let mut moves = Vec::with_capacity(played.moves.len());
    for text in &played.moves {
        let uci: UciMove = text.parse().map_err(|_| bad("invalid move"))?;
        let m = uci.to_move(&pos).map_err(|_| bad("illegal move"))?;
        moves.push(m.to_uci(CastlingMode::Standard).to_string());
        pos.play_unchecked(m);
        positions.push(pos.clone());
    }
    Ok((positions, moves))
}

async fn position(
    State(app): State<App>,
    Extension(pool): Extension<Arc<Pool>>,
    Json(played): Json<Played>,
) -> Reply<Json<Chances>> {
    let (positions, moves) = replay(&played)?;
    let pos = &positions[moves.len()];
    let network = network(&app.inner.engines, played.engine.as_deref());
    let chances = pool.chances(network.as_ref(), played.start.as_deref(), &moves, pos).await?;
    Ok(Json(Arc::unwrap_or_clone(chances)))
}

/// Score after the move from White's point of view, `loss` in percentage points of the expected score.
#[derive(Serialize)]
struct Judged {
    uci: String,
    cp: Option<i32>,
    mate: Option<i32>,
    loss: f64,
}

#[derive(Serialize)]
struct Verdict {
    best: Option<String>,
    moves: Vec<Judged>,
}

/// How good the moves are that people really play here, and which one is best.
async fn verdict(
    State(app): State<App>,
    Extension(pool): Extension<Arc<Pool>>,
    Json(played): Json<Played>,
) -> Reply<Json<Verdict>> {
    let (positions, moves) = replay(&played)?;
    let pos = &positions[moves.len()];
    let network = network(&app.inner.engines, played.engine.as_deref());
    let chances = pool.chances(network.as_ref(), played.start.as_deref(), &moves, pos).await?;
    let mut fens = vec![chess::to_fen(pos)];
    let mut names = Vec::new();
    for choice in chances.moves.iter().filter(|c| peak(c) >= NOTICEABLE).take(JUDGED) {
        let Some(m) = choice.uci.parse::<UciMove>().ok().and_then(|u| u.to_move(pos).ok()) else { continue };
        let mut after = pos.clone();
        after.play_unchecked(m);
        fens.push(chess::to_fen(&after));
        names.push(choice.uci.clone());
    }
    let scores = analysis::evaluate(&app, fens, DEPTH, |_, _| {}).await?;
    let before = &scores[0];
    let mut judged: Vec<_> = names
        .into_iter()
        .zip(&scores[1..])
        .map(|(uci, after)| Judged { uci, cp: after.cp, mate: after.mate, loss: analysis::loss(before, after, pos.turn()) })
        .collect();
    if let Some(best) = &before.best {
        judged.retain(|j| j.uci != *best);
        judged.insert(0, Judged { uci: best.clone(), cp: before.cp, mate: before.mate, loss: 0.0 });
    }
    Ok(Json(Verdict { best: before.best.clone(), moves: judged }))
}

#[derive(Serialize)]
struct Humanity {
    levels: Vec<u16>,
    /// For every move of the game how many percent of each level would have played it.
    plies: Vec<Vec<f32>>,
}

/// Also fills the cache, so that stepping through the game needs no engine at all.
async fn game(
    State(app): State<App>,
    Extension(pool): Extension<Arc<Pool>>,
    Json(played): Json<Played>,
) -> Reply<Json<Humanity>> {
    let (positions, moves) = replay(&played)?;
    let network = network(&app.inner.engines, played.engine.as_deref());
    let levels = network.as_ref().map_or_else(Vec::new, |n| n.levels.clone());
    let mut plies = Vec::with_capacity(moves.len());
    for (i, uci) in moves.iter().enumerate() {
        let chances = pool.chances(network.as_ref(), played.start.as_deref(), &moves[..i], &positions[i]).await?;
        let choice = chances.moves.iter().find(|c| c.uci == *uci);
        plies.push(choice.map_or_else(|| vec![0.0; levels.len()], |c| c.percent.clone()));
    }
    Ok(Json(Humanity { levels, plies }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::BTreeMap, path::Path};

    /// Answers differently for each strength, writes a line per start and dies after three positions with two levels.
    const FAKE: &str = r#"
echo start >> "$1"
n=0
share=
while read -r line; do
  case "$line" in
    uci) echo uciok ;;
    isready) echo readyok ;;
    "setoption name Elo value 1100") share=60.00 ;;
    "setoption name Elo value 1900") share=90.00 ;;
    "go nodes 1")
      n=$((n + 1))
      echo "info string e7e5  (322 ) N: 0 (+ 0) (P: $share%) (WL: -)"
      [ "$share" = 60.00 ] && echo "info string c7c5  (264 ) N: 0 (+ 0) (P: 40.00%) (WL: -)"
      echo "bestmove e7e5"
      [ $n = 6 ] && exit 0 ;;
  esac
done
"#;

    fn fake(dir: &Path, id: &str) -> Definition {
        let script = dir.join("fake.sh");
        std::fs::write(&script, FAKE).unwrap();
        let args = [script, dir.join("starts")];
        Definition {
            id: id.into(),
            name: "Fake".into(),
            family: "maia".into(),
            kind: Kind::Policy,
            elo: Some([600, 2600]),
            command: "/bin/sh".into(),
            args: args.iter().map(|a| a.to_string_lossy().into_owned()).collect(),
            options: BTreeMap::new(),
        }
    }

    fn played(moves: &[&str]) -> Played {
        Played { start: None, moves: moves.iter().map(|m| (*m).to_owned()).collect(), engine: None }
    }

    #[tokio::test]
    async fn processes_stay_warm_and_are_replaced_when_they_die() {
        let dir = crate::store::temp_dir("level");
        let network = Network { def: fake(&dir, "maia"), levels: vec![1100, 1900] };
        let starts = || std::fs::read_to_string(dir.join("starts")).unwrap().lines().count();
        let pool = Arc::new(Pool::default());
        let first = ["e2e4", "d2d4", "g1f3", "c2c4", "b1c3"];
        for (n, m) in first.iter().enumerate() {
            let (positions, moves) = replay(&played(&[m])).ok().unwrap();
            let got = pool.chances(Some(&network), None, &moves, &positions[1]).await.ok().unwrap();
            assert_eq!(got.levels, [1100, 1900]);
            assert_eq!((got.moves[0].san.as_str(), got.moves[0].percent.as_slice()), ("e5", &[60.0, 90.0][..]));
            assert_eq!((got.moves[1].san.as_str(), got.moves[1].percent.as_slice()), ("c5", &[40.0, 0.0][..]));
            assert_eq!(starts(), 1 + n / 3);
        }
        // Known positions ask nobody.
        for m in first {
            let (positions, moves) = replay(&played(&[m])).ok().unwrap();
            assert!(pool.chances(Some(&network), None, &moves, &positions[1]).await.is_ok());
        }
        assert_eq!(starts(), 2);
    }

    #[test]
    fn levels_cover_the_range_of_the_wanted_network() {
        let dir = crate::store::temp_dir("level-choice");
        let search = Definition { kind: Kind::Search, elo: None, ..fake(&dir, "stockfish") };
        let all = [search, fake(&dir, "large"), fake(&dir, "small")];
        let found = network(&all, None).unwrap();
        assert_eq!((found.def.id.as_str(), found.levels.len()), ("large", 11));
        assert_eq!(found.def.options["Levels"], "600 800 1000 1200 1400 1600 1800 2000 2200 2400 2600");
        assert_eq!(network(&all, Some("small")).unwrap().def.id, "small");
        assert!(network(&all, Some("gone")).is_none() && network(&all[..1], None).is_none());
    }

    #[test]
    fn lines_are_checked_and_normalised() {
        let (positions, moves) = replay(&played(&["e2e4", "e7e5", "g1f3", "g8f6", "f1c4", "f8c5", "e1h1"])).ok().unwrap();
        assert_eq!((positions.len(), moves[6].as_str()), (8, "e1g1"));
        assert_eq!(standard(&positions[6], "e1h1").unwrap(), "e1g1");
        assert!(replay(&played(&["e2e5"])).is_err());
        assert!(replay(&played(&["e2e4\nquit"])).is_err());
        assert!(replay(&Played { start: Some("nonsense".into()), moves: vec![], engine: None }).is_err());
    }

    #[test]
    fn cache_forgets_the_oldest_generation() {
        let empty = || Arc::new(Chances { levels: vec![], moves: vec![] });
        let mut cache = Cache::default();
        cache.put("kept".into(), empty());
        cache.put("lost".into(), empty());
        for i in 0..2 * REMEMBERED {
            assert!(cache.get("kept").is_some());
            cache.put(i.to_string(), empty());
        }
        assert!(cache.get("lost").is_none());
        assert!(cache.fresh.len() + cache.old.len() <= 2 * REMEMBERED);
    }
}
