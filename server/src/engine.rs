//! Runs UCI engines as child processes, one per analysis window.
//!
//! UCI is only safe in a fixed order: `stop`, wait for `bestmove`, change options, `isready`, wait for
//! `readyok`, then `position` and `go`. `Session` enforces that order and tags all output with the request id.

use std::{
    collections::BTreeMap,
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
    sync::mpsc,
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
    /// Playing strength a policy network imitates.
    #[serde(default)]
    pub rating: Option<u16>,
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
    /// Strength for engines that let one choose it.
    pub elo: Option<u16>,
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

struct Process {
    _child: Child,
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
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let input = child.stdin.take().ok_or(EngineError::Exited)?;
        let output = BufReader::new(child.stdout.take().ok_or(EngineError::Exited)?).lines();
        let mut p = Self { _child: child, input, output };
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
            engine
                .send(&match (def.kind, r.depth) {
                    (Kind::Policy, _) => "go nodes 1".into(),
                    (Kind::Search, Some(d)) => format!("go depth {}", d.clamp(1, 99)),
                    (Kind::Search, None) => "go infinite".into(),
                })
                .await?;
            let _ = events.send(Event::Started { id: r.id, threads: wanted.1 }).await;
            current = Some(job);
        }
    }
}

/// Evaluates positions one after the other with a single process, until `next` has no more work.
/// Used for whole games; `run` serves the interactive windows.
pub async fn evaluate(
    def: &Definition,
    mut seat: Seat,
    depth: u16,
    next: impl Fn() -> Option<(usize, Chess)>,
    results: mpsc::Sender<(usize, Line)>,
) -> Result<(), EngineError> {
    seat.grant(1);
    let mut engine = Process::start(def).await?;
    engine.send("setoption name Threads value 1").await?;
    engine.ready().await?;
    while let Some((index, pos)) = next() {
        engine.send(&format!("position fen {}", chess::to_fen(&pos))).await?;
        engine.send(&format!("go depth {}", depth.clamp(1, 40))).await?;
        let mut best = None;
        loop {
            let line = tokio::time::timeout(HANDSHAKE, engine.line()).await.map_err(|_| EngineError::Timeout)??;
            if line.starts_with("bestmove") {
                break;
            }
            best = parse_info(&line, pos.turn().is_white()).filter(|l| l.rank == 1).or(best);
        }
        if let Some(line) = best
            && results.send((index, line)).await.is_err()
        {
            break;
        }
    }
    Ok(())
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

/// Lc0 prints one `info string e7e5 … (P: 36.67%) …` per legal move with verbose move stats.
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
            rating: None,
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
                elo: None,
            })
            .is_err()
        };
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
