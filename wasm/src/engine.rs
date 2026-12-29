//! Talks to the engines in UCI, the plain text protocol all of them have in common. In the browser each one runs in a
//! worker of its own (`web/src/engines/uci.ts`); the tests start programs.

use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Position, uci::UciMove};
use tokio::sync::{mpsc, oneshot};

use crate::{
    chess,
    rt::{self, Instant, sleep_until},
};

/// An engine of the list in `data/engines.json`.
#[derive(Debug, Clone, Deserialize)]
pub struct Definition {
    pub id: String,
    pub name: String,
    pub family: String,
    /// "search" for normal analysis, "policy" for one-node human move prediction (Maia).
    pub kind: Kind,
    /// Lowest and highest rating of a network whose strength can be set.
    #[serde(default)]
    pub elo: Option<[u16; 2]>,
    /// The program and its arguments, in the tests.
    #[cfg(not(target_arch = "wasm32"))]
    #[serde(default)]
    pub command: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Search,
    Policy,
}

/// A position for a policy network, with the moves that led there.
#[derive(Debug, Clone)]
pub struct Situation {
    pub start: Option<String>,
    pub moves: Vec<String>,
    /// Strength for networks that let one choose it.
    pub elo: Option<u16>,
}

const DEFAULT_ELO: u16 = 1500;

/// One principal variation; scores are from White's point of view.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Line {
    pub rank: u16,
    pub depth: u16,
    pub cp: Option<i32>,
    pub mate: Option<i32>,
    pub nps: Option<u64>,
    pub nodes: Option<u64>,
    pub pv: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Chance {
    pub uci: String,
    pub san: String,
    pub percent: f32,
}

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("{0}")]
    Chess(#[from] chess::ChessError),
    #[error("illegal move {0}")]
    IllegalMove(String),
    #[error("too many engines are running")]
    Busy,
    #[error("engine did not answer in time")]
    Timeout,
    #[error("engine stopped unexpectedly")]
    Exited,
}

/// Limits the number of engines at work.
#[derive(Clone)]
pub struct Budget {
    free: Arc<Mutex<u16>>,
}

pub struct Seat {
    budget: Budget,
}

impl Budget {
    pub fn new(engines: u16) -> Self {
        Self { free: Arc::new(Mutex::new(engines)) }
    }

    pub fn seat(&self) -> Result<Seat, EngineError> {
        let mut free = self.free.lock().unwrap_or_else(PoisonError::into_inner);
        *free = free.checked_sub(1).ok_or(EngineError::Busy)?;
        Ok(Seat { budget: self.clone() })
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        *self.budget.free.lock().unwrap_or_else(PoisonError::into_inner) += 1;
    }
}

/// Replays the moves, so that only validated text ever reaches the engine's input.
fn prepare(request: &Situation) -> Result<(Chess, String), EngineError> {
    let mut pos = match &request.start {
        Some(fen) => chess::parse_fen(fen)?,
        None => Chess::default(),
    };
    let mut command = match &request.start {
        Some(_) => format!("position fen {}", chess::to_fen(&pos)),
        None => "position startpos".into(),
    };
    for (i, text) in request.moves.iter().enumerate() {
        let illegal = || EngineError::IllegalMove(text.chars().take(8).collect());
        let uci: UciMove = text.parse().map_err(|_| illegal())?;
        let m = uci.to_move(&pos).map_err(|_| illegal())?;
        pos.play_unchecked(m);
        command.push_str(if i == 0 { " moves " } else { " " });
        command.push_str(&uci.to_string());
    }
    Ok((pos, command))
}

/// A running engine. It ends when this is dropped.
struct Process {
    input: mpsc::UnboundedSender<String>,
    output: mpsc::UnboundedReceiver<String>,
}

/// Long, because the first start also downloads the engine. One that fails says so at once.
const HANDSHAKE: Duration = Duration::from_secs(300);

/// Both ends of the conversation with a new engine.
#[cfg(target_arch = "wasm32")]
fn connect(def: &Definition) -> Process {
    let (input, output) = crate::browser::engine(&def.id);
    Process { input, output }
}

#[cfg(not(target_arch = "wasm32"))]
fn connect(def: &Definition) -> Process {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let (input, mut commands) = mpsc::unbounded_channel::<String>();
    let (lines, output) = mpsc::unbounded_channel();
    let command = def.command.clone();
    tokio::spawn(async move {
        let Some((program, args)) = command.split_first() else { return };
        let pipe = std::process::Stdio::piped;
        let mut process = tokio::process::Command::new(program);
        let Ok(mut child) = process.args(args).stdin(pipe()).stdout(pipe()).kill_on_drop(true).spawn() else { return };
        let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else { return };
        let mut stdout = BufReader::new(stdout).lines();
        loop {
            tokio::select! {
                command = commands.recv() => {
                    let Some(command) = command else { return };
                    if stdin.write_all(format!("{command}\n").as_bytes()).await.is_err() { return }
                }
                line = stdout.next_line() => {
                    let Ok(Some(line)) = line else { return };
                    if lines.send(line).is_err() { return }
                }
            }
        }
    });
    Process { input, output }
}

impl Process {
    async fn start(def: &Definition) -> Result<Self, EngineError> {
        let mut p = connect(def);
        p.send("uci")?;
        // A network may have to be downloaded first.
        p.wait_for("uciok", LOADING).await?;
        p.ready().await?;
        Ok(p)
    }

    fn send(&self, line: &str) -> Result<(), EngineError> {
        self.input.send(line.to_owned()).map_err(|_| EngineError::Exited)
    }

    async fn line(&mut self) -> Result<String, EngineError> {
        self.output.recv().await.ok_or(EngineError::Exited)
    }

    async fn wait_for(&mut self, token: &str, patience: Duration) -> Result<(), EngineError> {
        let wait = async {
            while self.line().await?.trim() != token {}
            Ok(())
        };
        rt::timeout(patience, wait).await.map_err(|_| EngineError::Timeout)?
    }

    async fn ready(&mut self) -> Result<(), EngineError> {
        self.send("isready")?;
        self.wait_for("readyok", LOADING).await
    }

    /// The best line within the limit.
    async fn search(&mut self, pos: &Chess, limit: Limit) -> Result<Option<Line>, EngineError> {
        match limit {
            Limit::Depth(depth) => self.go(pos, depth)?,
            Limit::Time(ms) => {
                self.send(&format!("position fen {}", chess::to_fen(pos)))?;
                self.send(&format!("go movetime {}", ms.clamp(1, MAX_TIME)))?;
            }
        }
        self.found(pos).await
    }

    fn go(&self, pos: &Chess, depth: u16) -> Result<(), EngineError> {
        self.send(&format!("position fen {}", chess::to_fen(pos)))?;
        self.send(&format!("go depth {}", depth.clamp(1, 40)))
    }

    /// Reads until the search ends. It may be given up at any point and called again.
    async fn found(&mut self, pos: &Chess) -> Result<Option<Line>, EngineError> {
        let mut best = None;
        loop {
            // A search by time may be silent until it ends.
            let patience = HANDSHAKE + Duration::from_millis(MAX_TIME.into());
            let line = rt::timeout(patience, self.line()).await.map_err(|_| EngineError::Timeout)??;
            if line.starts_with("bestmove") {
                return Ok(best);
            }
            best = parse_info(&line, pos.turn().is_white()).filter(|l| l.rank == 1).or(best);
        }
    }

    fn ended(&self) -> bool {
        self.input.is_closed()
    }
}

/// Starting includes the download of an engine or its network, the first time.
const LOADING: Duration = Duration::from_secs(15 * 60);

/// When the search of a position ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Limit {
    Depth(u16),
    /// Milliseconds.
    Time(u32),
}
/// The longest search by time, in milliseconds.
pub const MAX_TIME: u32 = 60_000;

/// Evaluates positions one after the other with a single process, until `next` has no more work.
/// Used for whole games; The windows with an engine talk to it themselves.
pub async fn evaluate(
    def: &Definition,
    _seat: Seat,
    limit: Limit,
    next: impl Fn() -> Option<(usize, Chess)>,
    results: mpsc::Sender<(usize, Line)>,
) -> Result<(), EngineError> {
    let mut engine = Process::start(def).await?;
    engine.send("setoption name Threads value 1")?;
    engine.ready().await?;
    while let Some((index, pos)) = next() {
        if let Some(line) = engine.search(&pos, limit).await?
            && results.send((index, line)).await.is_err()
        {
            break;
        }
    }
    Ok(())
}

/// A position to evaluate, for `answer`.
pub struct Question {
    pub pos: Chess,
    pub depth: u16,
    pub reply: oneshot::Sender<Line>,
}

/// Engines that wait for the next work, so that it need not begin with starting them. They hold no seat: they do not
/// calculate.
pub struct Reserve {
    idle: Mutex<Vec<(Instant, Process)>>,
    most: usize,
    patience: Duration,
}

impl Reserve {
    pub fn new(most: usize, patience: Duration) -> Self {
        Self { idle: Mutex::default(), most, patience }
    }

    async fn take(&self, def: &Definition) -> Result<Process, EngineError> {
        while let Some((_, engine)) = self.pop() {
            // It may have crashed while nobody looked.
            if !engine.ended() {
                return Ok(engine);
            }
        }
        let mut engine = Process::start(def).await?;
        engine.send("setoption name Threads value 1")?;
        engine.ready().await?;
        Ok(engine)
    }

    fn pop(&self) -> Option<(Instant, Process)> {
        self.idle.lock().unwrap_or_else(PoisonError::into_inner).pop()
    }

    /// Keeps an engine for the next one who needs it, and ends those that waited too long.
    fn put(self: &Arc<Self>, engine: Process) {
        let mut idle = self.idle.lock().unwrap_or_else(PoisonError::into_inner);
        if idle.len() >= self.most {
            return;
        }
        idle.push((Instant::now(), engine));
        let (reserve, patience) = (Arc::downgrade(self), self.patience);
        rt::spawn(async move {
            rt::sleep(patience).await;
            if let Some(reserve) = reserve.upgrade() {
                let mut idle = reserve.idle.lock().unwrap_or_else(PoisonError::into_inner);
                idle.retain(|(since, _)| since.elapsed() < patience);
            }
        });
    }
}

/// Answers questions with a single process until nobody can ask any more, then puts it back. Several of these share one
/// queue.
pub async fn answer(
    def: &Definition,
    _seat: Seat,
    questions: &tokio::sync::Mutex<mpsc::Receiver<Question>>,
    reserve: &Arc<Reserve>,
) -> Result<(), EngineError> {
    let mut engine = reserve.take(def).await?;
    loop {
        let question = questions.lock().await.recv().await;
        let Some(Question { pos, depth, mut reply }) = question else { break };
        if reply.is_closed() {
            continue;
        }
        engine.go(&pos, depth)?;
        let line = tokio::select! {
            line = engine.found(&pos) => line?,
            () = reply.closed() => {
                engine.send("stop")?;
                engine.found(&pos).await?;
                continue;
            }
        };
        if let Some(line) = line {
            let _ = reply.send(line);
        }
    }
    reserve.put(engine);
    Ok(())
}

/// A question to a policy network, for `predict`. Dropping it tells the caller to try again.
pub struct Ask {
    pub request: Situation,
    pub reply: oneshot::Sender<Vec<Chance>>,
}

/// Questions that a network may have at once. It evaluates together what is waiting.
const AHEAD: usize = 16;

/// Answers questions with one policy network until none came for `idle`. The answers keep the order of the questions.
pub async fn predict(
    def: &Definition,
    seat: Seat,
    asks: &mut mpsc::Receiver<Ask>,
    idle: Duration,
    patience: Duration,
) -> Result<(), EngineError> {
    let _seat = seat;
    let mut engine = Process::start(def).await?;
    let mut waiting: VecDeque<(Chess, oneshot::Sender<Vec<Chance>>)> = VecDeque::new();
    let mut chances = Vec::new();
    let mut strength = None;
    let mut heard = Instant::now();
    loop {
        let limit = heard + if waiting.is_empty() { idle } else { patience };
        tokio::select! {
            ask = asks.recv(), if waiting.len() < AHEAD => {
                let Some(Ask { request, reply }) = ask else { return Ok(()) };
                let Ok((pos, command)) = prepare(&request) else { continue };
                let elo = def.elo.map(|[low, high]| request.elo.unwrap_or(DEFAULT_ELO).max(low).min(high));
                if let Some(elo) = elo.filter(|_| elo != strength) {
                    engine.send(&format!("setoption name Elo value {elo}"))?;
                    strength = Some(elo);
                }
                engine.send(&command)?;
                engine.send("go nodes 1")?;
                if waiting.is_empty() {
                    heard = Instant::now();
                }
                waiting.push_back((pos, reply));
            }
            line = engine.line(), if !waiting.is_empty() => {
                let line = line?;
                if line.starts_with("bestmove") {
                    heard = Instant::now();
                    let mut chances: Vec<Chance> = std::mem::take(&mut chances);
                    chances.sort_by(|a, b| b.percent.total_cmp(&a.percent));
                    if let Some((_, reply)) = waiting.pop_front() {
                        let _ = reply.send(chances);
                    }
                } else if let Some((pos, _)) = waiting.front() {
                    chances.extend(parse_policy(&line, pos));
                }
            }
            () = sleep_until(limit) => {
                return if waiting.is_empty() { Ok(()) } else { Err(EngineError::Timeout) };
            }
        }
    }
}

/// Parses `info depth … score … pv …`. Bounds and lines without a variation are ignored.
fn parse_info(line: &str, white_to_move: bool) -> Option<Line> {
    let mut words = line.strip_prefix("info ")?.split_ascii_whitespace();
    let mut out = Line { rank: 1, depth: 0, cp: None, mate: None, nps: None, nodes: None, pv: Vec::new() };
    let sign = if white_to_move { 1 } else { -1 };
    while let Some(word) = words.next() {
        match word {
            "string" | "lowerbound" | "upperbound" => return None,
            "depth" => out.depth = words.next()?.parse().ok()?,
            "multipv" => out.rank = words.next()?.parse().ok()?,
            "nps" => out.nps = words.next()?.parse().ok(),
            "nodes" => out.nodes = words.next()?.parse().ok(),
            "cp" => out.cp = Some(words.next()?.parse::<i32>().ok()?.checked_mul(sign)?),
            "mate" => out.mate = Some(words.next()?.parse::<i32>().ok()?.checked_mul(sign)?),
            "pv" => out.pv = words.by_ref().take(40).map(str::to_owned).collect(),
            _ => {}
        }
    }
    (!out.pv.is_empty() && (out.cp.is_some() || out.mate.is_some())).then_some(out)
}

/// Maia prints, like Lc0, one `info string e7e5 … (P: 36.67%) …` per legal move.
fn parse_policy(line: &str, pos: &Chess) -> Option<Chance> {
    let rest = line.strip_prefix("info string ")?;
    let uci: UciMove = rest.split_ascii_whitespace().next()?.parse().ok()?;
    let percent = rest.split_once("(P:")?.1.split_once('%')?.0.trim().parse().ok()?;
    let (san, uci) = chess::describe(pos, chess::encode(uci)?)?;
    Some(Chance { uci, san, percent })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tiny engine that refuses to work when commands arrive in an unsafe order.
    const FAKE: &str = r#"#!/bin/sh
searching=0
while read -r line; do
  case "$line" in
    uci) echo "id name Fake"; echo uciok ;;
    isready) echo readyok ;;
    setoption*) [ $searching = 1 ] && exit 3 ;;
    position*) [ $searching = 1 ] && exit 4; echo "info string got $line" ;;
    "go nodes 1")
      echo "info string e7e5  (322 ) N: 0 (+ 0) (P: 60.50%) (WL: -)"
      echo "info string c7c5  (264 ) N: 0 (+ 0) (P: 39.50%) (WL: -)"
      echo "bestmove e7e5" ;;
    go*)
      searching=1
      echo "info depth 9 multipv 1 score cp 30 nodes 5 nps 100 pv e7e5 g1f3"
      echo "info depth 9 multipv 2 score cp 20 nodes 5 nps 100 pv c7c5 g1f3" ;;
    stop) searching=0; echo "bestmove e7e5" ;;
  esac
done
"#;

    #[tokio::test]
    async fn a_process_is_used_again_and_ends_after_a_while() {
        let (def, budget) = (fake(Kind::Search), Budget::new(1));
        let reserve = Arc::new(Reserve::new(1, Duration::from_millis(300)));
        let mut processes = Vec::new();
        for _ in 0..2 {
            let (tx, questions) = mpsc::channel(1);
            let (seat, reserve) = (budget.seat().unwrap(), reserve.clone());
            let worker = {
                let (def, reserve) = (def.clone(), reserve.clone());
                tokio::spawn(async move { answer(&def, seat, &tokio::sync::Mutex::new(questions), &reserve).await })
            };
            // The fake engine calculates until it is told to stop, which has to happen when nobody waits any more.
            let (reply, waiting) = oneshot::channel();
            tx.send(Question { pos: Chess::default(), depth: 9, reply }).await.ok().unwrap();
            tokio::time::sleep(Duration::from_millis(50)).await;
            drop((waiting, tx));
            tokio::time::timeout(Duration::from_secs(20), worker).await.unwrap().unwrap().unwrap();
            processes.push(reserve.idle.lock().unwrap()[0].1.input.clone());
        }
        assert!(processes[0].same_channel(&processes[1]));
        assert!(budget.seat().is_ok(), "a waiting process holds no seat");
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(reserve.idle.lock().unwrap().is_empty());
    }

    fn script(name: &str, text: &str) -> Vec<String> {
        let path = crate::store::temp_dir(name).join("fake.sh");
        std::fs::write(&path, text).unwrap();
        vec!["/bin/sh".into(), path.to_string_lossy().into_owned()]
    }

    fn fake(kind: Kind) -> Definition {
        let command = script("engine", FAKE);
        Definition { id: "fake".into(), name: "Fake".into(), family: "stockfish".into(), kind, elo: None, command }
    }

    fn after(moves: &[&str]) -> Situation {
        Situation { start: None, moves: moves.iter().map(|m| (*m).to_owned()).collect(), elo: None }
    }

    /// Answers only once two questions wait, with the first letter of the last move as share.
    #[tokio::test]
    async fn questions_to_maia_3_do_not_wait_for_each_other() {
        let text = r#"
while read -r line; do
  case "$line" in
    uci) echo uciok ;;
    isready) echo readyok ;;
    *e2e4) share=10 ;;
    *d2d4) share=20 ;;
    "go nodes 1")
      if [ -z "$first" ]; then first=$share; continue; fi
      for p in $first $share; do echo "info string e7e5  (P: $p.00%)"; echo "bestmove e7e5"; done
      first= ;;
  esac
done
"#;
        let def = Definition { elo: Some([600, 2600]), command: script("engine-ahead", text), ..fake(Kind::Policy) };
        let (tx, mut asks) = mpsc::channel(8);
        let mut answers = Vec::new();
        for m in ["e2e4", "e2e5", "d2d4"] {
            let (reply, answer) = oneshot::channel();
            tx.send(Ask { request: after(&[m]), reply }).await.unwrap();
            answers.push(answer);
        }
        let long = Duration::from_secs(20);
        let task = tokio::spawn(async move { predict(&def, Budget::new(1).seat().unwrap(), &mut asks, long, long).await });
        let last = answers.pop().unwrap().await.unwrap();
        assert!(answers.pop().unwrap().await.is_err(), "an illegal move has no answer");
        assert_eq!((answers.pop().unwrap().await.unwrap()[0].percent, last[0].percent), (10.0, 20.0));
        drop(tx);
        assert!(task.await.unwrap().is_ok());
    }

    #[tokio::test]
    async fn strength_is_set_within_the_limits_of_the_network() {
        let text = r#"while read -r line; do
  case "$line" in
    uci) echo uciok ;;
    isready) echo readyok ;;
    "setoption name Elo value "*) elo=${line##* } ;;
    go*) echo "info string e2e4  (P: ${elo%00}.00%)"; echo "bestmove e2e4" ;;
  esac
done"#;
        let def = Definition { elo: Some([600, 2600]), command: script("engine-elo", text), ..fake(Kind::Policy) };
        let (tx, mut asks) = mpsc::channel(8);
        let long = Duration::from_secs(20);
        tokio::spawn(async move { predict(&def, Budget::new(1).seat().unwrap(), &mut asks, long, long).await });
        for (elo, used) in [(None, 15.0), (Some(2600), 26.0), (Some(9000), 26.0), (Some(1), 6.0)] {
            let (reply, answer) = oneshot::channel();
            tx.send(Ask { request: Situation { elo, ..after(&[]) }, reply }).await.unwrap();
            assert_eq!(answer.await.unwrap()[0].percent, used);
        }
    }

    #[test]
    fn budget_is_shared() {
        let budget = Budget::new(2);
        let (a, _b) = (budget.seat().unwrap(), budget.seat().unwrap());
        assert!(matches!(budget.seat(), Err(EngineError::Busy)));
        drop(a);
        assert!(budget.seat().is_ok());
    }

    #[test]
    fn input_cannot_smuggle_commands() {
        let bad =
            |start: Option<&str>, moves: &[&str]| prepare(&Situation { start: start.map(Into::into), ..after(moves) }).is_err();
        assert!(bad(None, &["e2e4\nquit"]));
        assert!(bad(Some("8/8/8/8/8/8/8/8 w - - 0 1\nsetoption name X value Y"), &[]));
    }

    #[test]
    fn info_lines() {
        let l = parse_info("info depth 20 seldepth 30 multipv 2 score mate -3 nodes 10 nps 5 hashfull 1 time 2 pv a2a4", false)
            .unwrap();
        assert_eq!((l.rank, l.mate, l.cp), (2, Some(3), None));
        assert!(parse_info("info depth 5 score cp 3 upperbound pv e2e4", true).is_none());
        assert!(parse_info("info depth 5 currmove e2e4 currmovenumber 1", true).is_none());
    }

    /// Runs against the real engine when the package check provides one.
    #[tokio::test]
    async fn real_stockfish_finds_a_mate() {
        let Ok(command) = std::env::var("LUCENA_TEST_STOCKFISH") else { return };
        let def = Definition { command: vec![command], ..fake(Kind::Search) };
        let (pos, _) = prepare(&after(&["f2f3", "e7e5", "g2g4"])).unwrap();
        for limit in [Limit::Depth(6), Limit::Time(200)] {
            let mut engine = Process::start(&def).await.unwrap();
            let line = engine.search(&pos, limit).await.unwrap().unwrap();
            assert_eq!((line.mate, line.pv), (Some(-1), vec!["d8h4".to_owned()]));
        }
    }
}
