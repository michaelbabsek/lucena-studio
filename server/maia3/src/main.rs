//! `maia3-uci NETWORK`: predicts the moves of human players with a Maia-3 network, as a UCI engine.
//!
//! The option `Elo` sets the playing strength of both sides, `SelfElo` and `OppoElo` one of them. `go` always means a
//! single evaluation; it prints one line per legal move in the format that Lc0 uses with verbose move statistics.
//! `Levels` lists strengths that will be asked for one after the other: they are evaluated together, on several
//! processors, and remembered until the position changes.

mod checkpoint;
mod matrix;
mod network;
mod position;

use std::{
    collections::HashMap,
    io::{BufRead, Write},
    path::PathBuf,
    process::ExitCode,
    sync::Mutex,
    sync::atomic::{AtomicUsize, Ordering},
};

use checkpoint::Error;
use network::{Network, Output, softmax};
use position::Game;

const DEFAULT_ELO: u16 = 1500;
const MAX_ELO: u16 = 5000;
const MAX_LEVELS: usize = 64;

type Elos = (u16, u16);

struct Engine {
    path: PathBuf,
    network: Option<Network>,
    elos: Elos,
    levels: Vec<u16>,
    position: String,
    known: HashMap<Elos, Output>,
}

impl Engine {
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

    fn load(&mut self) -> Result<&Network, Error> {
        if self.network.is_none() {
            self.network = Some(Network::load(&self.path).map_err(|e| format!("{}: {e}", self.path.display()))?);
        }
        self.network.as_ref().ok_or_else(|| "no network".into())
    }

    fn go(&mut self, out: &mut impl Write) -> Result<(), Error> {
        let game = Game::parse(&self.position).filter(|g| !g.is_over());
        let Some(game) = game else { return Ok(writeln!(out, "bestmove 0000")?) };
        if !self.known.contains_key(&self.elos) {
            let mut wanted = vec![self.elos];
            if self.elos.0 == self.elos.1 && self.levels.contains(&self.elos.0) {
                wanted = self.levels.iter().map(|l| (*l, *l)).collect();
            }
            let results = evaluate(self.load()?, &game.input(), &wanted);
            self.known.extend(results);
        }
        let output = &self.known[&self.elos];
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
}

/// Evaluates a position for several strengths, one per processor.
fn evaluate(network: &Network, input: &[f32], elos: &[Elos]) -> Vec<(Elos, Output)> {
    let run = |elos: Elos| (elos, network.evaluate(input, elos.0.into(), elos.1.into()));
    if let [only] = elos {
        return vec![run(*only)];
    }
    // Half of the processors stay free for the engines that search.
    let workers = std::thread::available_parallelism().map_or(1, |n| n.get().div_ceil(2)).min(elos.len());
    let (next, results) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                while let Some(elos) = elos.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let result = run(*elos);
                    results.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push(result);
                }
            });
        }
    });
    results.into_inner().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn serve(path: PathBuf) -> Result<(), Error> {
    let elos = (DEFAULT_ELO, DEFAULT_ELO);
    let mut engine = Engine { path, network: None, elos, levels: Vec::new(), position: "startpos".into(), known: HashMap::new() };
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let (command, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
        match command {
            "uci" => {
                writeln!(out, "id name Maia 3\nid author CSSLab, University of Toronto")?;
                for name in ["Elo", "SelfElo", "OppoElo"] {
                    writeln!(out, "option name {name} type spin default {DEFAULT_ELO} min 0 max {MAX_ELO}")?;
                }
                writeln!(out, "option name Levels type string default <empty>\nuciok")?;
            }
            "isready" => {
                engine.load()?;
                writeln!(out, "readyok")?;
            }
            "setoption" => engine.option(rest),
            "position" if engine.position != rest => {
                rest.clone_into(&mut engine.position);
                engine.known.clear();
            }
            "go" => engine.go(&mut out)?,
            "quit" => return Ok(()),
            _ => {}
        }
        out.flush()?;
    }
    Ok(())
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
            let mut worst = 0.0_f32;
            for case in cases {
                let start = case.start.map_or("startpos".into(), |fen| format!("fen {fen}"));
                let game = Game::parse(&format!("{start} moves {}", case.moves.join(" "))).unwrap();
                let begin = std::time::Instant::now();
                let output = network.evaluate(&game.input(), case.own.into(), case.other.into());
                let took = begin.elapsed();
                let scores = game.scores(&output);
                assert_eq!(scores.len(), case.logits.len());
                for (m, score) in scores {
                    worst = worst.max((score - case.logits[&m.to_string()]).abs());
                }
                for (got, want) in output.result.iter().zip(case.value) {
                    worst = worst.max((got - want).abs());
                }
                println!("{size}: {took:?}, largest difference so far {worst}");
            }
            assert!(worst < 5e-4, "{size}: {worst}");
        }
    }

    #[test]
    fn options_are_checked() {
        let elos = (DEFAULT_ELO, DEFAULT_ELO);
        let mut e =
            Engine { path: PathBuf::new(), network: None, elos, levels: vec![], position: String::new(), known: HashMap::new() };
        e.option("name Elo value 2600");
        assert_eq!(e.elos, (2600, 2600));
        e.option("name OppoElo value 9999");
        assert_eq!(e.elos, (2600, 5000));
        e.option("name SelfElo value x");
        e.option("name Levels value 600 x 2600 9999");
        assert_eq!((e.elos, e.levels.as_slice()), ((2600, 5000), &[600, 2600][..]));
        assert!(e.load().is_err());
    }
}
