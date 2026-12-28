//! Runs UCI engines as child processes, one per analysis window.
//!
//! UCI is only safe in a fixed order: `stop`, wait for `bestmove`, change options, `isready`, wait for
//! `readyok`, then `position` and `go`. `Session` enforces that order and tags all output with the request id.

use std::{
    collections::{BTreeMap, VecDeque},
    ffi::OsString,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Position, uci::UciMove};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::{mpsc, oneshot},
    time::{Instant, sleep_until},
};

use crate::chess;

/// Engine definition. Comes from the package or the user's config file, never from the browser.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Definition {
    pub id: String,
    pub name: String,
    pub family: String,
    /// "search" for normal analysis, "policy" for one-node human move prediction (Maia).
    pub kind: Kind,
    /// Lowest and highest rating of a network whose strength can be set.
    #[serde(default)]
    pub elo: Option<[u16; 2]>,
    pub command: PathBuf,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub options: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Search,
    Policy,
}

/// Reads the engine list. `{dir}` stands for the folder of the file, so that a list can move with its engines.
pub fn load(path: &Path) -> Result<Vec<Definition>, Box<dyn std::error::Error>> {
    let read = || -> Result<Vec<Definition>, Box<dyn std::error::Error>> {
        let path = std::path::absolute(path)?;
        let dir = path.parent().and_then(Path::to_str).ok_or("the folder name is not valid text")?;
        let mut list: Vec<Definition> = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
        for def in &mut list {
            if let Some(command) = def.command.to_str() {
                def.command = command.replace("{dir}", dir).into();
            }
            for text in def.args.iter_mut().chain(def.options.values_mut()) {
                *text = text.replace("{dir}", dir);
            }
        }
        Ok(list)
    };
    read().map_err(|e| format!("engine list {}: {e}", path.display()).into())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Analyse(Analyse),
    Stop,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Analyse {
    pub id: u32,
    pub start: Option<String>,
    pub moves: Vec<String>,
    #[serde(default = "one")]
    pub lines: u16,
    #[serde(default = "one")]
    pub threads: u16,
    #[serde(default = "default_hash")]
    pub hash: u32,
    pub depth: Option<u16>,
    /// With it the engine decides how long it thinks, and `depth` means nothing.
    #[serde(default)]
    pub clock: Option<Clock>,
    /// Strength for engines that let one choose it.
    pub elo: Option<u16>,
}

/// Time left in a game, in milliseconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Clock {
    pub white: u32,
    pub black: u32,
    pub increment: u32,
}

fn go(kind: Kind, depth: Option<u16>, clock: Option<Clock>) -> String {
    match (kind, clock, depth) {
        (Kind::Policy, ..) => "go nodes 1".into(),
        (Kind::Search, Some(Clock { white, black, increment }), _) => {
            format!("go wtime {} btime {} winc {increment} binc {increment}", white.max(1), black.max(1))
        }
        (Kind::Search, None, Some(d)) => format!("go depth {}", d.clamp(1, 99)),
        (Kind::Search, None, None) => "go infinite".into(),
    }
}

fn one() -> u16 {
    1
}

fn default_hash() -> u32 {
    256
}

const DEFAULT_ELO: u16 = 1500;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Started { id: u32, threads: u16 },
    Info { id: u32, lines: Vec<Line> },
    Policy { id: u32, moves: Vec<Chance> },
    Done { id: u32 },
    Error { message: String },
}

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
    #[error("engine failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("engine did not answer in time")]
    Timeout,
    #[error("engine stopped unexpectedly")]
    Exited,
}

/// Shares processor threads between all running engines and limits their number.
#[derive(Clone)]
pub struct Budget {
    state: Arc<Mutex<State>>,
}

struct State {
    free_threads: u16,
    free_engines: u16,
}

pub struct Seat {
    budget: Budget,
    threads: u16,
}

impl Budget {
    pub fn new(threads: u16, engines: u16) -> Self {
        Self { state: Arc::new(Mutex::new(State { free_threads: threads.max(1), free_engines: engines })) }
    }

    pub fn seat(&self) -> Result<Seat, EngineError> {
        let mut s = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        s.free_engines = s.free_engines.checked_sub(1).ok_or(EngineError::Busy)?;
        Ok(Seat { budget: self.clone(), threads: 0 })
    }
}

impl Seat {
    /// Grants up to `wanted` threads. Every engine gets at least one, even when the budget is used up.
    fn grant(&mut self, wanted: u16) -> u16 {
        let mut s = self.budget.state.lock().unwrap_or_else(PoisonError::into_inner);
        s.free_threads += self.threads;
        self.threads = wanted.clamp(1, 512).min(s.free_threads);
        s.free_threads -= self.threads;
        self.threads.max(1)
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut s = self.budget.state.lock().unwrap_or_else(PoisonError::into_inner);
        s.free_threads += self.threads;
        s.free_engines += 1;
    }
}

struct Job {
    request: Analyse,
    pos: Chess,
    command: String,
}

/// Replays the moves, so that only validated text ever reaches the engine's input.
fn prepare(request: Analyse) -> Result<Job, EngineError> {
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
    Ok(Job { request, pos, command })
}

/// The only variables an engine gets from the user: the choice of the processor for Maia 3, and where Vulkan finds its
/// drivers.
const PASSED_ON: [&str; 4] = ["MAIA3_DEVICE", "VK_DRIVER_FILES", "VK_ICD_FILENAMES", "XDG_DATA_DIRS"];

fn passed_on(get: impl Fn(&str) -> Option<OsString>) -> Vec<(&'static str, OsString)> {
    PASSED_ON.into_iter().filter_map(|name| Some((name, get(name)?))).collect()
}

struct Process {
    child: Child,
    input: ChildStdin,
    output: Lines<BufReader<ChildStdout>>,
}

const HANDSHAKE: Duration = Duration::from_secs(30);
const STOP: Duration = Duration::from_secs(10);
const FLUSH: Duration = Duration::from_millis(120);
/// Engines print the variations of one depth back to back; this keeps them in one update.
const GROUP: Duration = Duration::from_millis(15);

impl Process {
    async fn start(def: &Definition) -> Result<Self, EngineError> {
        let mut child = Command::new(&def.command)
            .args(&def.args)
            .env_clear()
            .env("HOME", std::env::temp_dir())
            .envs(passed_on(|name| std::env::var_os(name)))
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let input = child.stdin.take().ok_or(EngineError::Exited)?;
        let output = BufReader::new(child.stdout.take().ok_or(EngineError::Exited)?).lines();
        let mut p = Self { child, input, output };
        p.send("uci").await?;
        p.wait_for("uciok").await?;
        for (name, value) in &def.options {
            p.send(&format!("setoption name {name} value {value}")).await?;
        }
        p.ready().await?;
        Ok(p)
    }

    async fn send(&mut self, line: &str) -> Result<(), EngineError> {
        self.input.write_all(format!("{line}\n").as_bytes()).await?;
        Ok(())
    }

    async fn line(&mut self) -> Result<String, EngineError> {
        self.output.next_line().await?.ok_or(EngineError::Exited)
    }

    async fn wait_for(&mut self, token: &str) -> Result<(), EngineError> {
        let wait = async {
            while self.line().await?.trim() != token {}
            Ok(())
        };
        tokio::time::timeout(HANDSHAKE, wait).await.map_err(|_| EngineError::Timeout)?
    }

    async fn ready(&mut self) -> Result<(), EngineError> {
        self.send("isready").await?;
        self.wait_for("readyok").await
    }

    /// The best line within the limit.
    async fn search(&mut self, pos: &Chess, limit: Limit) -> Result<Option<Line>, EngineError> {
        match limit {
            Limit::Depth(depth) => self.go(pos, depth).await?,
            Limit::Time(ms) => {
                self.send(&format!("position fen {}", chess::to_fen(pos))).await?;
                self.send(&format!("go movetime {}", ms.clamp(1, MAX_TIME))).await?;
            }
        }
        self.found(pos).await
    }

    async fn go(&mut self, pos: &Chess, depth: u16) -> Result<(), EngineError> {
        self.send(&format!("position fen {}", chess::to_fen(pos))).await?;
        self.send(&format!("go depth {}", depth.clamp(1, 40))).await
    }

    /// Reads until the search ends. It may be given up at any point and called again.
    async fn found(&mut self, pos: &Chess) -> Result<Option<Line>, EngineError> {
        let mut best = None;
        loop {
            // A search by time may be silent until it ends.
            let patience = HANDSHAKE + Duration::from_millis(MAX_TIME.into());
            let line = tokio::time::timeout(patience, self.line()).await.map_err(|_| EngineError::Timeout)??;
            if line.starts_with("bestmove") {
                return Ok(best);
            }
            best = parse_info(&line, pos.turn().is_white()).filter(|l| l.rank == 1).or(best);
        }
    }
}

enum Step {
    Request(Option<Request>),
    Line(Result<String, EngineError>),
    Flush,
    Late,
}

/// Serves one window until `requests` closes. The child process ends with this function.
pub async fn run(def: Definition, seat: Seat, requests: mpsc::Receiver<Request>, events: mpsc::Sender<Event>) {
    if let Err(e) = session(&def, seat, requests, &events).await {
        tracing::warn!(engine = %def.id, error = %e, "engine session ended");
        let _ = events.send(Event::Error { message: e.to_string() }).await;
    }
}

async fn session(
    def: &Definition,
    mut seat: Seat,
    mut requests: mpsc::Receiver<Request>,
    events: &mpsc::Sender<Event>,
) -> Result<(), EngineError> {
    let mut engine = Process::start(def).await?;
    let mut current: Option<Job> = None;
    let mut next: Option<Job> = None;
    let mut lines: BTreeMap<u16, Line> = BTreeMap::new();
    let mut policy: Vec<Chance> = Vec::new();
    let mut applied = (0, 0, 0);
    let mut strength = None;
    let mut stopping: Option<Instant> = None;
    let mut due: Option<Instant> = None;
    let mut flushed = Instant::now();

    loop {
        let late = stopping.unwrap_or_else(Instant::now);
        let step = tokio::select! {
            r = requests.recv() => Step::Request(r),
            l = engine.line() => Step::Line(l),
            () = sleep_until(due.unwrap_or(late)), if due.is_some() => Step::Flush,
            () = sleep_until(late), if stopping.is_some() => Step::Late,
        };
        match step {
            Step::Request(None) => return Ok(()),
            Step::Late => return Err(EngineError::Timeout),
            Step::Request(Some(request)) => {
                next = match request {
                    Request::Stop => None,
                    Request::Analyse(a) => match prepare(a) {
                        Ok(job) => Some(job),
                        Err(e) => {
                            let _ = events.send(Event::Error { message: e.to_string() }).await;
                            None
                        }
                    },
                };
                if current.is_some() && stopping.is_none() {
                    engine.send("stop").await?;
                    stopping = Some(Instant::now() + STOP);
                }
            }
            Step::Flush => {
                flush(&current, &mut lines, stopping.is_some(), events).await;
                due = None;
                flushed = Instant::now();
            }
            Step::Line(line) => {
                let line = line?;
                let Some(job) = &current else { continue };
                if line.starts_with("bestmove") {
                    let id = job.request.id;
                    if stopping.is_none() {
                        flush(&current, &mut lines, false, events).await;
                        if def.kind == Kind::Policy {
                            policy.sort_by(|a, b| b.percent.total_cmp(&a.percent));
                            let _ = events.send(Event::Policy { id, moves: std::mem::take(&mut policy) }).await;
                        }
                    }
                    let _ = events.send(Event::Done { id }).await;
                    lines.clear();
                    policy.clear();
                    due = None;
                    current = None;
                    stopping = None;
                } else if def.kind == Kind::Policy && line.starts_with("info string ") {
                    policy.extend(parse_policy(&line, &job.pos));
                } else if let Some(l) = parse_info(&line, job.pos.turn().is_white()) {
                    lines.insert(l.rank, l);
                    due.get_or_insert_with(|| (flushed + FLUSH).max(Instant::now() + GROUP));
                }
            }
        }
        if current.is_none()
            && let Some(job) = next.take()
        {
            let r = &job.request;
            let wanted = (r.lines.clamp(1, 10), seat.grant(r.threads), r.hash.clamp(16, 65_536));
            if def.kind == Kind::Search && wanted != applied {
                engine.send(&format!("setoption name MultiPV value {}", wanted.0)).await?;
                engine.send(&format!("setoption name Threads value {}", wanted.1)).await?;
                if def.family == "stockfish" {
                    engine.send(&format!("setoption name Hash value {}", wanted.2)).await?;
                }
                engine.ready().await?;
                applied = wanted;
            }
            let elo = def.elo.map(|[low, high]| r.elo.unwrap_or(DEFAULT_ELO).max(low).min(high));
            if let Some(elo) = elo.filter(|_| elo != strength) {
                engine.send(&format!("setoption name Elo value {elo}")).await?;
                strength = Some(elo);
            }
            engine.send(&job.command).await?;
            engine.send(&go(def.kind, r.depth, r.clock)).await?;
            let _ = events.send(Event::Started { id: r.id, threads: wanted.1 }).await;
            current = Some(job);
        }
    }
}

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
/// Used for whole games; `run` serves the interactive windows.
pub async fn evaluate(
    def: &Definition,
    mut seat: Seat,
    limit: Limit,
    next: impl Fn() -> Option<(usize, Chess)>,
    results: mpsc::Sender<(usize, Line)>,
) -> Result<(), EngineError> {
    seat.grant(1);
    let mut engine = Process::start(def).await?;
    engine.send("setoption name Threads value 1").await?;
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

/// Processes of one engine that wait for the next work, so that it need not begin with starting them. They hold no seat:
/// they do not calculate.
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
        while let Some((_, mut engine)) = self.pop() {
            // It may have crashed while nobody looked.
            if matches!(engine.child.try_wait(), Ok(None)) {
                return Ok(engine);
            }
        }
        let mut engine = Process::start(def).await?;
        engine.send("setoption name Threads value 1").await?;
        engine.ready().await?;
        Ok(engine)
    }

    fn pop(&self) -> Option<(Instant, Process)> {
        self.idle.lock().unwrap_or_else(PoisonError::into_inner).pop()
    }

    /// Keeps a process for the next one who needs it, and ends those that waited too long.
    fn put(self: &Arc<Self>, engine: Process) {
        let mut idle = self.idle.lock().unwrap_or_else(PoisonError::into_inner);
        if idle.len() >= self.most {
            return;
        }
        idle.push((Instant::now(), engine));
        let (reserve, patience) = (Arc::downgrade(self), self.patience);
        tokio::spawn(async move {
            tokio::time::sleep(patience).await;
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
    mut seat: Seat,
    questions: &tokio::sync::Mutex<mpsc::Receiver<Question>>,
    reserve: &Arc<Reserve>,
) -> Result<(), EngineError> {
    seat.grant(1);
    let mut engine = reserve.take(def).await?;
    loop {
        let question = questions.lock().await.recv().await;
        let Some(Question { pos, depth, mut reply }) = question else { break };
        if reply.is_closed() {
            continue;
        }
        engine.go(&pos, depth).await?;
        let line = tokio::select! {
            line = engine.found(&pos) => line?,
            () = reply.closed() => {
                engine.send("stop").await?;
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
    pub request: Analyse,
    pub reply: oneshot::Sender<Vec<Chance>>,
}

/// Questions that `maia3-uci` may have at once. It evaluates together what is waiting.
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
                let Ok(job) = prepare(request) else { continue };
                let elo = def.elo.map(|[low, high]| job.request.elo.unwrap_or(DEFAULT_ELO).max(low).min(high));
                if let Some(elo) = elo.filter(|_| elo != strength) {
                    engine.send(&format!("setoption name Elo value {elo}")).await?;
                    strength = Some(elo);
                }
                engine.send(&job.command).await?;
                engine.send("go nodes 1").await?;
                if waiting.is_empty() {
                    heard = Instant::now();
                }
                waiting.push_back((job.pos, reply));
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

async fn flush(job: &Option<Job>, lines: &mut BTreeMap<u16, Line>, stale: bool, events: &mpsc::Sender<Event>) {
    let lines = std::mem::take(lines);
    if let Some(job) = job
        && !stale
        && !lines.is_empty()
    {
        let _ = events.send(Event::Info { id: job.request.id, lines: lines.into_values().collect() }).await;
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

/// `maia3-uci` prints, like Lc0, one `info string e7e5 … (P: 36.67%) …` per legal move.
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
    use std::os::unix::fs::PermissionsExt;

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
        let (def, budget) = (fake(Kind::Search), Budget::new(4, 1));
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
            processes.push(reserve.idle.lock().unwrap()[0].1.child.id());
        }
        assert!(processes[0].is_some() && processes[0] == processes[1]);
        assert!(budget.seat().is_ok(), "a waiting process holds no seat");
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(reserve.idle.lock().unwrap().is_empty());
    }

    #[test]
    fn engine_list_moves_with_its_folder() {
        let dir = crate::store::temp_dir("engine-list");
        let list = r#"[{ "id": "a", "name": "A", "family": "maia", "kind": "policy", "command": "{dir}/../bin/lc0",
            "args": ["--weights={dir}/a.pb.gz"], "options": { "Path": "{dir}" } }]"#;
        std::fs::write(dir.join("engines.json"), list).unwrap();
        let def = load(&dir.join("engines.json")).unwrap().remove(0);
        assert_eq!(def.command, dir.join("../bin/lc0"));
        assert_eq!(def.args, [format!("--weights={}/a.pb.gz", dir.display())]);
        assert_eq!(def.options["Path"], dir.to_string_lossy());
        assert!(load(&dir.join("missing.json")).is_err());
    }

    fn fake(kind: Kind) -> Definition {
        let path = crate::store::temp_dir("engine").join("fake.sh");
        std::fs::write(&path, FAKE).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        Definition {
            id: "fake".into(),
            name: "Fake".into(),
            family: "stockfish".into(),
            kind,
            elo: None,
            command: "/bin/sh".into(),
            args: vec![path.to_string_lossy().into_owned()],
            options: BTreeMap::new(),
        }
    }

    fn analyse(id: u32, moves: &[&str]) -> Request {
        Request::Analyse(Analyse {
            id,
            start: None,
            moves: moves.iter().map(|m| (*m).to_owned()).collect(),
            lines: u16::try_from(id).unwrap(),
            threads: 2,
            hash: 64,
            depth: None,
            clock: None,
            elo: None,
        })
    }

    async fn next(rx: &mut mpsc::Receiver<Event>) -> Event {
        tokio::time::timeout(Duration::from_secs(20), rx.recv()).await.unwrap().unwrap()
    }

    #[tokio::test]
    async fn fast_position_changes_never_mix_results() {
        let budget = Budget::new(4, 1);
        let (tx, requests) = mpsc::channel(32);
        let (events, mut rx) = mpsc::channel(64);
        let task = tokio::spawn(run(fake(Kind::Search), budget.seat().unwrap(), requests, events));
        assert!(matches!(budget.seat(), Err(EngineError::Busy)));
        for id in 1..=6 {
            tx.send(analyse(id, &["e2e4"])).await.unwrap();
        }
        // The last request wins, and its score is reported from White's side.
        loop {
            if let Event::Info { id: 6, lines } = next(&mut rx).await {
                assert_eq!((lines[0].cp, lines[0].depth, lines[0].pv.len()), (Some(-30), 9, 2));
                break;
            }
        }
        tx.send(analyse(7, &["e2e5"])).await.unwrap();
        while !matches!(next(&mut rx).await, Event::Error { message } if message == "illegal move e2e5") {}
        drop(tx);
        task.await.unwrap();
        assert!(budget.seat().is_ok(), "seat returned");
    }

    #[tokio::test]
    async fn variations_of_one_depth_arrive_together() {
        let (tx, requests) = mpsc::channel(4);
        let (events, mut rx) = mpsc::channel(16);
        tokio::spawn(run(fake(Kind::Search), Budget::new(1, 1).seat().unwrap(), requests, events));
        // The pause matters: a quiet engine must not save up updates.
        for id in 2..=4 {
            tx.send(analyse(id, &["e2e4"])).await.unwrap();
            loop {
                if let Event::Info { lines, .. } = next(&mut rx).await {
                    assert_eq!(lines.iter().map(|l| l.rank).collect::<Vec<_>>(), [1, 2]);
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    }

    #[tokio::test]
    async fn policy_networks_report_probabilities() {
        let (tx, requests) = mpsc::channel(4);
        let (events, mut rx) = mpsc::channel(16);
        tokio::spawn(run(fake(Kind::Policy), Budget::new(1, 1).seat().unwrap(), requests, events));
        tx.send(analyse(1, &["e2e4"])).await.unwrap();
        loop {
            if let Event::Policy { id, moves } = next(&mut rx).await {
                assert_eq!((id, moves.len(), moves[0].san.as_str(), moves[0].percent), (1, 2, "e5", 60.5));
                break;
            }
        }
    }

    #[test]
    fn engines_get_only_the_variables_for_the_graphics_processor() {
        let set = ["PATH", "LUCENA_DATA_DIR", "MAIA3_DEVICE", "XDG_DATA_DIRS"];
        let got = passed_on(|name| set.contains(&name).then(|| name.to_lowercase().into()));
        assert_eq!(got, [("MAIA3_DEVICE", "maia3_device".into()), ("XDG_DATA_DIRS", "xdg_data_dirs".into())]);
    }

    /// Answers only once two questions wait, with the first letter of the last move as share.
    #[tokio::test]
    async fn questions_to_maia_3_do_not_wait_for_each_other() {
        let script = crate::store::temp_dir("engine-ahead").join("fake.sh");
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
        std::fs::write(&script, text).unwrap();
        let args = vec![script.to_string_lossy().into_owned()];
        let def = Definition { elo: Some([600, 2600]), args, ..fake(Kind::Policy) };
        let (tx, mut asks) = mpsc::channel(8);
        let mut answers = Vec::new();
        for m in ["e2e4", "e2e5", "d2d4"] {
            let Request::Analyse(request) = analyse(1, &[m]) else { unreachable!() };
            let (reply, answer) = oneshot::channel();
            tx.send(Ask { request, reply }).await.unwrap();
            answers.push(answer);
        }
        let long = Duration::from_secs(20);
        let task = tokio::spawn(async move { predict(&def, Budget::new(1, 1).seat().unwrap(), &mut asks, long, long).await });
        let last = answers.pop().unwrap().await.unwrap();
        assert!(answers.pop().unwrap().await.is_err(), "an illegal move has no answer");
        assert_eq!((answers.pop().unwrap().await.unwrap()[0].percent, last[0].percent), (10.0, 20.0));
        drop(tx);
        assert!(task.await.unwrap().is_ok());
    }

    #[tokio::test]
    async fn strength_is_set_within_the_limits_of_the_network() {
        let dir = crate::store::temp_dir("engine-elo");
        let script = dir.join("elo.sh");
        let answer = r#"while read -r line; do
  case "$line" in
    uci) echo uciok ;;
    isready) echo readyok ;;
    "setoption name Elo value "*) elo=${line##* } ;;
    go*) echo "info string e2e4  (P: ${elo%00}.00%)"; echo "bestmove e2e4" ;;
  esac
done"#;
        std::fs::write(&script, answer).unwrap();
        let args = vec![script.to_string_lossy().into_owned()];
        let def = Definition { elo: Some([600, 2600]), args, ..fake(Kind::Policy) };
        let (tx, requests) = mpsc::channel(8);
        let (events, mut rx) = mpsc::channel(32);
        tokio::spawn(run(def, Budget::new(1, 1).seat().unwrap(), requests, events));
        for (id, elo, used) in [(1, None, 15.0), (2, Some(2600), 26.0), (3, Some(9000), 26.0), (4, Some(1), 6.0)] {
            let Request::Analyse(request) = analyse(id, &[]) else { unreachable!() };
            tx.send(Request::Analyse(Analyse { elo, ..request })).await.unwrap();
            loop {
                if let Event::Policy { id: of, moves } = next(&mut rx).await {
                    assert_eq!((of, moves[0].percent), (id, used));
                    break;
                }
            }
        }
    }

    #[test]
    fn budget_is_shared() {
        let budget = Budget::new(4, 3);
        let (mut a, mut b, mut c) = (budget.seat().unwrap(), budget.seat().unwrap(), budget.seat().unwrap());
        assert_eq!((a.grant(3), b.grant(3), c.grant(3)), (3, 1, 1));
        drop(a);
        assert_eq!(c.grant(3), 3);
    }

    #[test]
    fn input_cannot_smuggle_commands() {
        let bad = |start: Option<&str>, moves: &[&str]| {
            prepare(Analyse {
                id: 1,
                start: start.map(Into::into),
                moves: moves.iter().map(|m| (*m).to_owned()).collect(),
                lines: 1,
                threads: 1,
                hash: 16,
                depth: None,
                clock: None,
                elo: None,
            })
            .is_err()
        };
        assert!(bad(None, &["e2e4\nquit"]));
        assert!(bad(Some("8/8/8/8/8/8/8/8 w - - 0 1\nsetoption name X value Y"), &[]));
    }

    #[test]
    fn a_clock_lets_the_engine_decide() {
        let clock = Some(Clock { white: 60_000, black: 0, increment: 2000 });
        assert_eq!(go(Kind::Search, Some(4), clock), "go wtime 60000 btime 1 winc 2000 binc 2000");
        assert_eq!(go(Kind::Search, Some(4), None), "go depth 4");
        assert_eq!(go(Kind::Policy, None, clock), "go nodes 1");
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
        let def = Definition { command: command.into(), args: vec![], ..fake(Kind::Search) };
        let (tx, requests) = mpsc::channel(4);
        let (events, mut rx) = mpsc::channel(256);
        tokio::spawn(run(def, Budget::new(1, 1).seat().unwrap(), requests, events));
        let mut a = match analyse(1, &["f2f3", "e7e5", "g2g4"]) {
            Request::Analyse(a) => a,
            Request::Stop => unreachable!(),
        };
        a.depth = Some(6);
        tx.send(Request::Analyse(a)).await.unwrap();
        loop {
            match next(&mut rx).await {
                Event::Info { lines, .. } if lines[0].mate == Some(-1) => {
                    assert_eq!(lines[0].pv, ["d8h4"]);
                    break;
                }
                Event::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
    }
}
