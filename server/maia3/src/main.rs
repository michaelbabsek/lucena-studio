//! `maia3-uci NETWORK`: predicts the moves of human players with a Maia-3 network, as a UCI engine.
//!
//! The option `Elo` sets the playing strength of both sides, `SelfElo` and `OppoElo` one of them. `go` always means a
//! single evaluation; it prints one line per legal move in the format that Lc0 uses with verbose move statistics.
//! `Levels` lists strengths that will be asked for one after the other: they are evaluated together and remembered
//! until the position changes.
//!
//! Unlike most engines it may be sent the next questions before it has answered: what is already waiting is evaluated
//! together, which a graphics processor does in little more time than a single position. Answers keep the order.

mod checkpoint;
mod gpu;
mod matrix;
mod network;
mod position;

use std::{
    collections::HashMap,
    io::{BufRead, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    path::{Path, PathBuf},
    process::ExitCode,
    sync::atomic::{AtomicUsize, Ordering},
    sync::{Mutex, mpsc},
    time::{Duration, Instant},
};

use checkpoint::Error;
use gpu::{BATCH, Gpu};
use network::{Network, Output, softmax};
use position::Game;

const DEFAULT_ELO: u16 = 1500;
const MAX_ELO: u16 = 5000;
const MAX_LEVELS: usize = 64;
/// Set to `cpu`, the graphics processor is not used.
const DEVICE: &str = "MAIA3_DEVICE";
/// Largest difference between both processors that is accepted at the start.
const TOLERANCE: f32 = 0.01;
/// Positions computed together at the start, and how often. The fastest run counts.
const BUNDLE: usize = 4;
const TRIES: usize = 5;

type Elos = (u16, u16);
/// A position as UCI text with the strength of both sides.
type Key = (String, Elos);

struct Engine {
    path: PathBuf,
    network: Option<Loaded>,
    elos: Elos,
    levels: Vec<u16>,
    position: String,
    /// Asked for, but not answered yet.
    waiting: Vec<Key>,
    known: HashMap<Key, Output>,
}

/// Evaluates on the graphics processor.
type Graphics = Box<dyn Fn(&Network, &[Vec<f32>]) -> Result<Vec<Output>, Error>>;

struct Loaded {
    network: Network,
    /// Then `network` has only its end.
    gpu: Option<Graphics>,
}

impl Loaded {
    fn new(path: &Path) -> Result<Self, Error> {
        let mut network = Self::read(path)?;
        let gpu = if std::env::var_os(DEVICE).is_some_and(|d| d == "cpu") { None } else { suitable(&network) };
        if gpu.is_some() {
            network.keep_only_the_end();
        }
        let gpu = gpu.map(|gpu| -> Graphics { Box::new(move |network, inputs| on_gpu(network, &gpu, inputs)) });
        Ok(Self { network, gpu })
    }

    fn read(path: &Path) -> Result<Network, Error> {
        Network::load(path).map_err(|e| format!("{}: {e}", path.display()).into())
    }

    /// `together`: the user waits for all of these at once, so more processors may help.
    fn evaluate(&mut self, path: &Path, inputs: &[Vec<f32>], together: bool) -> Result<Vec<Output>, Error> {
        if let Some(gpu) = self.gpu.take() {
            // Everything stays inside, also the end of the graphics processor: after a failure, that may fail as well.
            let network = &self.network;
            let result = attempt(move || gpu(network, inputs).map(|outputs| (outputs, gpu)));
            match result {
                Ok((outputs, gpu)) => {
                    self.gpu = Some(gpu);
                    return Ok(outputs);
                }
                Err(e) => eprintln!("maia3-uci: {e}; continuing without the graphics processor"),
            }
            self.network = Self::read(path)?;
        }
        // Half of the processors stay free for the engines that search, and most of them for a search in the background.
        let half = std::thread::available_parallelism().map_or(1, |n| n.get().div_ceil(2));
        Ok(on_cpu(&self.network, inputs, if together { half } else { half.min(2) }))
    }
}

/// The graphics processor, if there is one that gets the same results in less time.
fn suitable(network: &Network) -> Option<Gpu> {
    let start = Game::parse("startpos")?;
    let input = network.input(&start.input(), DEFAULT_ELO.into(), DEFAULT_ELO.into());
    let try_out = || -> Result<Gpu, Error> {
        let gpu = Gpu::new(network)?;
        let inputs = std::slice::from_ref(&input);
        let begin = Instant::now();
        let want = network.evaluate(&input);
        let slow = begin.elapsed();
        // The main processor may compute two positions of a bundle at the same time. A single position is measured less
        // reliably, so it may seem somewhat slower.
        let quick_enough = |single: Duration, several: Duration| single < slow * 3 / 2 && several < slow * BUNDLE as u32 / 2;
        // The graphics processor needs some work before it runs at full speed, so a bundle goes first.
        let bundle = vec![input.clone(); BUNDLE];
        let mut got = Vec::new();
        let (mut single, mut several) = (Duration::MAX, Duration::MAX);
        for _ in 0..TRIES {
            let begin = Instant::now();
            got = on_gpu(network, &gpu, &bundle)?;
            several = several.min(begin.elapsed());
            let begin = Instant::now();
            got.extend(on_gpu(network, &gpu, inputs)?);
            single = single.min(begin.elapsed());
            if quick_enough(single, several) {
                break;
            }
        }
        let difference = |a: &[f32], b: &[f32]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < TOLERANCE);
        if !got.iter().all(|got| difference(&got.moves, &want.moves) && difference(&got.result, &want.result)) {
            return Err(format!("{} computes something else", gpu.name).into());
        }
        if !quick_enough(single, several) {
            return Err(format!("{} is slower: {single:?}, {BUNDLE} in {several:?}, instead of {slow:?}", gpu.name).into());
        }
        Ok(gpu)
    };
    // Drivers differ a lot. Whatever goes wrong, there is still the main processor.
    attempt(try_out).inspect_err(|e| eprintln!("maia3-uci: using the main processor: {e}")).ok()
}

/// The library for the graphics processor panics on some failures, for example when the device is lost.
fn attempt<T>(work: impl FnOnce() -> Result<T, Error>) -> Result<T, Error> {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_| Err("the graphics processor failed".into()))
}

fn on_gpu(network: &Network, gpu: &Gpu, inputs: &[Vec<f32>]) -> Result<Vec<Output>, Error> {
    let mut outputs = Vec::with_capacity(inputs.len());
    for inputs in inputs.chunks(BATCH) {
        outputs.extend(gpu.evaluate(inputs)?.into_iter().map(|[from, to, mean]| network.output(&from, &to, mean)));
    }
    Ok(outputs)
}

fn on_cpu(network: &Network, inputs: &[Vec<f32>], workers: usize) -> Vec<Output> {
    if let [only] = inputs {
        return vec![network.evaluate(only)];
    }
    let (next, results) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    std::thread::scope(|scope| {
        for _ in 0..workers.min(inputs.len()) {
            scope.spawn(|| {
                loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(input) = inputs.get(index) else { break };
                    let result = network.evaluate(input);
                    results.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push((index, result));
                }
            });
        }
    });
    let mut results = results.into_inner().unwrap_or_else(std::sync::PoisonError::into_inner);
    results.sort_by_key(|(index, _)| *index);
    results.into_iter().map(|(_, output)| output).collect()
}

impl Engine {
    fn new(path: PathBuf) -> Self {
        Self {
            path,
            network: None,
            elos: (DEFAULT_ELO, DEFAULT_ELO),
            levels: Vec::new(),
            position: "startpos".into(),
            waiting: Vec::new(),
            known: HashMap::new(),
        }
    }

    fn option(&mut self, text: &str) {
        let Some((name, value)) = text.trim().strip_prefix("name ").and_then(|t| t.split_once(" value ")) else { return };
        let elo = value.trim().parse::<u16>().map(|v| v.min(MAX_ELO));
        match (name.trim().to_ascii_lowercase().as_str(), elo) {
            ("elo", Ok(elo)) => self.elos = (elo, elo),
            ("selfelo", Ok(elo)) => self.elos.0 = elo,
            ("oppoelo", Ok(elo)) => self.elos.1 = elo,
            ("levels", _) => {
                let levels = value.split_ascii_whitespace().filter_map(|w| w.parse().ok()).filter(|l| *l <= MAX_ELO);
                self.levels = levels.take(MAX_LEVELS).collect();
            }
            _ => {}
        }
    }

    fn load(&mut self) -> Result<&mut Loaded, Error> {
        if self.network.is_none() {
            self.network = Some(Loaded::new(&self.path)?);
        }
        self.network.as_mut().ok_or_else(|| "no network".into())
    }

    /// Everything that has to be evaluated for the waiting questions. The flag says whether these are only the levels of
    /// one position.
    fn missing(&self) -> (Vec<Key>, bool) {
        let mut missing: Vec<Key> = Vec::new();
        for (position, elos) in &self.waiting {
            let mut wanted = vec![*elos];
            if elos.0 == elos.1 && self.levels.contains(&elos.0) {
                wanted.extend(self.levels.iter().map(|l| (*l, *l)));
            }
            for elos in wanted {
                let key = (position.clone(), elos);
                if !self.known.contains_key(&key) && !missing.contains(&key) {
                    missing.push(key);
                }
            }
        }
        let same = missing.iter().all(|(position, _)| *position == missing[0].0);
        (missing, same)
    }

    /// Answers all waiting questions.
    fn answer(&mut self, out: &mut impl Write) -> Result<(), Error> {
        if self.waiting.is_empty() {
            return Ok(());
        }
        let (missing, same) = self.missing();
        let games: HashMap<_, _> =
            self.waiting.iter().map(|(p, _)| (p.clone(), Game::parse(p).filter(|g| !g.is_over()))).collect();
        let (keys, planes): (Vec<_>, Vec<_>) =
            missing.into_iter().filter_map(|key| Some((games[&key.0].as_ref()?.input(), key))).map(|(p, k)| (k, p)).unzip();
        if !keys.is_empty() {
            let path = self.path.clone();
            let loaded = self.load()?;
            let input = |(key, planes): (&Key, &Vec<f32>)| loaded.network.input(planes, key.1.0.into(), key.1.1.into());
            let inputs: Vec<_> = keys.iter().zip(&planes).map(input).collect();
            let outputs = loaded.evaluate(&path, &inputs, same)?;
            self.known.extend(keys.into_iter().zip(outputs));
        }
        for key in std::mem::take(&mut self.waiting) {
            match &games[&key.0] {
                Some(game) => write_answer(out, game, &self.known[&key])?,
                None => writeln!(out, "bestmove 0000")?,
            }
        }
        self.known.retain(|(position, _), _| *position == self.position);
        Ok(())
    }
}

fn write_answer(out: &mut impl Write, game: &Game, output: &Output) -> Result<(), Error> {
    let chances = game.chances(output);
    let mut result = output.result;
    softmax(&mut result);
    let [loss, draw, win] = result.map(|r| (r * 1000.0).round() as i32);
    for (m, percent) in &chances {
        writeln!(out, "info string {m}  (P: {percent:.2}%)")?;
    }
    let Some((best, _)) = chances.first() else { return Ok(writeln!(out, "bestmove 0000")?) };
    writeln!(out, "info depth 1 score cp {} wdl {win} {draw} {loss} nodes 1 pv {best}", win - loss)?;
    writeln!(out, "bestmove {best}")?;
    Ok(())
}

fn serve(path: PathBuf) -> Result<(), Error> {
    // Read ahead, so that waiting questions can be evaluated together. The thread ends with the input or the program.
    let (sender, lines) = mpsc::channel();
    std::thread::spawn(move || std::io::stdin().lock().lines().try_for_each(|line| sender.send(line).map_err(|_| ())));
    let mut engine = Engine::new(path);
    let mut out = std::io::stdout().lock();
    loop {
        let line = match lines.try_recv() {
            Ok(line) => line?,
            Err(_) => {
                engine.answer(&mut out)?;
                out.flush()?;
                let Ok(line) = lines.recv() else { return Ok(()) };
                line?
            }
        };
        let (command, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
        match command {
            "position" => rest.clone_into(&mut engine.position),
            "go" => {
                engine.waiting.push((engine.position.clone(), engine.elos));
                if engine.waiting.len() == BATCH {
                    engine.answer(&mut out)?;
                }
            }
            "setoption" => engine.option(rest),
            "uci" => {
                engine.answer(&mut out)?;
                writeln!(out, "id name Maia 3\nid author CSSLab, University of Toronto")?;
                for name in ["Elo", "SelfElo", "OppoElo"] {
                    writeln!(out, "option name {name} type spin default {DEFAULT_ELO} min 0 max {MAX_ELO}")?;
                }
                writeln!(out, "option name Levels type string default <empty>\nuciok")?;
            }
            "isready" => {
                engine.answer(&mut out)?;
                engine.load()?;
                writeln!(out, "readyok")?;
            }
            "quit" => return Ok(()),
            _ => {}
        }
        out.flush()?;
    }
}

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    let (Some(path), None) = (args.next(), args.next()) else {
        eprintln!("usage: maia3-uci NETWORK.pt");
        return ExitCode::from(2);
    };
    match serve(path.into()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("maia3-uci: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Case {
        start: Option<String>,
        moves: Vec<String>,
        own: u16,
        other: u16,
        logits: HashMap<String, f32>,
        value: [f32; 3],
    }

    /// The numbers come from the published Python code (commit 1e13597), see README.md. The networks are large, so
    /// only the package check has them; it names their folder in `LUCENA_TEST_MAIA3`.
    #[test]
    fn results_match_the_published_code() {
        let Some(dir) = std::env::var_os("LUCENA_TEST_MAIA3").map(PathBuf::from) else { return };
        let all: HashMap<String, Vec<Case>> = serde_json::from_str(include_str!("../tests/reference.json")).unwrap();
        assert_eq!(all.len(), 3);
        for (size, cases) in all {
            let network = Network::load(&dir.join(format!("maia3-{size}.pt"))).unwrap();
            let games: Vec<_> = cases
                .iter()
                .map(|case| {
                    let start = case.start.as_ref().map_or("startpos".into(), |fen| format!("fen {fen}"));
                    Game::parse(&format!("{start} moves {}", case.moves.join(" "))).unwrap()
                })
                .collect();
            let inputs: Vec<_> = cases
                .iter()
                .zip(&games)
                .map(|(case, game)| network.input(&game.input(), case.own.into(), case.other.into()))
                .collect();
            let check = |name: &str, outputs: Vec<Output>| {
                let mut worst = 0.0_f32;
                assert_eq!(outputs.len(), cases.len());
                for ((case, game), output) in cases.iter().zip(&games).zip(outputs) {
                    let scores = game.scores(&output);
                    assert_eq!(scores.len(), case.logits.len());
                    for (m, score) in scores {
                        worst = worst.max((score - case.logits[&m.to_string()]).abs());
                    }
                    for (got, want) in output.result.iter().zip(case.value) {
                        worst = worst.max((got - want).abs());
                    }
                }
                println!("{size} on {name}: largest difference {worst}");
                assert!(worst < 5e-4, "{size} on {name}: {worst}");
            };
            check("the main processor", on_cpu(&network, &inputs, 2));
            // The build sandbox has no graphics processor.
            match Gpu::new(&network) {
                Ok(gpu) => {
                    check(&gpu.name, on_gpu(&network, &gpu, &inputs).unwrap());
                    let one_by_one = inputs.iter().map(|i| on_gpu(&network, &gpu, std::slice::from_ref(i)).unwrap().remove(0));
                    check(&gpu.name, one_by_one.collect());
                }
                Err(e) => println!("{size}: no graphics processor, {e}"),
            }
        }
    }

    #[test]
    fn options_are_checked() {
        let mut e = Engine::new(PathBuf::new());
        e.option("name Elo value 2600");
        assert_eq!(e.elos, (2600, 2600));
        e.option("name OppoElo value 9999");
        assert_eq!(e.elos, (2600, 5000));
        e.option("name SelfElo value x");
        e.option("name Levels value 600 x 2600 9999");
        assert_eq!((e.elos, e.levels.as_slice()), ((2600, 5000), &[600, 2600][..]));
        assert!(e.load().is_err());
    }

    #[test]
    fn panics_become_errors() {
        assert_eq!(attempt(|| Ok(1)).unwrap(), 1);
        assert!(attempt(|| -> Result<(), Error> { panic!("lost") }).is_err());
    }

    #[test]
    fn the_main_processor_goes_on_when_the_graphics_processor_fails() {
        struct Lost;
        impl Drop for Lost {
            fn drop(&mut self) {
                assert!(std::thread::panicking(), "fails at the end as well");
            }
        }
        let Some(dir) = std::env::var_os("LUCENA_TEST_MAIA3") else { return };
        let path = PathBuf::from(dir).join("maia3-5m.pt");
        let network = Network::load(&path).unwrap();
        let inputs = vec![network.input(&Game::parse("startpos").unwrap().input(), 1500.0, 1500.0); 2];
        let want = network.evaluate(&inputs[0]);
        let failures: [Graphics; 3] = [
            Box::new(|_, _| Err("no memory".into())),
            Box::new(|_, _| panic!("device lost")),
            Box::new({
                let lost = Lost;
                move |_, _| {
                    let _ = &lost;
                    Err("device lost".into())
                }
            }),
        ];
        for gpu in failures {
            let mut network = Network::load(&path).unwrap();
            network.keep_only_the_end();
            let mut loaded = Loaded { network, gpu: Some(gpu) };
            for _ in 0..2 {
                let got = loaded.evaluate(&path, &inputs, false).unwrap();
                assert!(got.len() == 2 && got.iter().all(|got| got.moves == want.moves && got.result == want.result));
                assert!(loaded.gpu.is_none());
            }
        }
    }

    #[test]
    fn waiting_questions_are_answered_in_order() {
        let mut e = Engine::new(PathBuf::new());
        e.levels = vec![600, 800];
        let output = |best: usize| {
            let mut moves = vec![0.0; network::MOVES];
            moves[best] = 9.0;
            Output { moves, result: [0.0; 3] }
        };
        // From-to pairs: a2 to a3 and e2 to e4.
        let (first, second) = ("startpos".to_owned(), "startpos moves e2e4 e7e5".to_owned());
        e.known.insert((first.clone(), (600, 600)), output(8 * 64 + 16));
        e.known.insert((first.clone(), (800, 800)), output(12 * 64 + 28));
        e.known.insert((second.clone(), (900, 900)), output(8 * 64 + 16));
        let over = "startpos moves f2f3 e7e5 g2g4 d8h4".to_owned();
        e.waiting = vec![(first.clone(), (800, 800)), (over, (900, 900)), (second.clone(), (900, 900)), (first, (600, 600))];
        e.position.clone_from(&second);
        let mut out = Vec::new();
        e.answer(&mut out).unwrap();
        let text = String::from_utf8(out).unwrap();
        let best: Vec<_> = text.lines().filter_map(|l| l.strip_prefix("bestmove ")).collect();
        assert_eq!(best, ["e2e4", "0000", "a2a3", "a2a3"]);
        assert!(e.waiting.is_empty() && e.known.len() == 1);

        // A listed strength brings the others along, an unlisted one does not.
        e.waiting = vec![(second.clone(), (600, 600)), (second.clone(), (700, 700)), (second, (900, 900))];
        let (missing, same) = e.missing();
        assert_eq!(missing.iter().map(|(_, elos)| elos.0).collect::<Vec<_>>(), [600, 800, 700]);
        assert!(same);
    }
}
