//! Lucena Trainer server: serves the web app, stores games and runs chess engines.

mod analysis;
mod api;
mod atlas;
mod chess;
mod engine;
mod events;
mod level;
mod pgn;
mod player;
mod repertoire;
mod report;
mod store;
mod training;

use std::{
    collections::HashMap,
    env,
    error::Error,
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    process::ExitCode,
};

use api::{App, Reference};
use engine::{Definition, Kind};
use store::{ReferenceBuilder, Store, StoreError};

pub const CLASSICS: &str = include_str!("../demo/classics.pgn");

const HELP: &str = "Lucena Trainer

Usage:
  lucena-trainer [--port N] [--data DIR] [--open]
  lucena-trainer build-reference --name NAME --out FILE [--min-elo N] [--max-ply N]   (PGN on stdin)

Options:
  --port N    port on 127.0.0.1 (default 7327)
  --data DIR  folder for your games and settings
  --open      open the app in the default browser
";

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> ExitCode {
    tracing_subscriber::fmt().with_target(false).with_max_level(tracing::Level::INFO).with_writer(std::io::stderr).init();
    let args: Vec<String> = env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("-h" | "--help") => {
            print!("{HELP}");
            Ok(())
        }
        Some("build-reference") => build_reference(&args[1..]),
        _ => serve(&args),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("lucena-trainer: {e}");
            ExitCode::FAILURE
        }
    }
}

/// `--name value` pairs; `flags` take no value. Unknown names are an error.
fn options(args: &[String], known: &[&str], flags: &[&str]) -> Result<HashMap<String, String>> {
    let mut out = HashMap::new();
    let mut args = args.iter();
    while let Some(name) = args.next() {
        let key = name.strip_prefix("--").ok_or_else(|| format!("unexpected argument {name}, see --help"))?;
        let value = if flags.contains(&key) {
            String::new()
        } else if known.contains(&key) {
            args.next().ok_or_else(|| format!("{name} needs a value"))?.clone()
        } else {
            return Err(format!("unknown option {name}, see --help").into());
        };
        out.insert(key.to_owned(), value);
    }
    Ok(out)
}

fn build_reference(args: &[String]) -> Result<()> {
    let opts = options(args, &["name", "out", "min-elo", "max-ply"], &[])?;
    let need = |k: &str| opts.get(k).ok_or_else(|| format!("--{k} is missing"));
    let min_elo: u16 = opts.get("min-elo").map_or(Ok(0), |v| v.parse())?;
    let max_ply: usize = opts.get("max-ply").map_or(Ok(40), |v| v.parse())?;
    let mut builder = ReferenceBuilder::create(&PathBuf::from(need("out")?), need("name")?, max_ply)?;
    let (mut skipped, mut broken) = (0_u64, 0_u64);
    pgn::read::<_, StoreError>(std::io::stdin().lock(), false, |game| {
        let Ok(mut game) = game else {
            broken += 1;
            return Ok(());
        };
        let strong = |e: Option<u16>| e.unwrap_or(0) >= min_elo;
        if !(strong(game.white_elo) && strong(game.black_elo))
            || game.result == "*"
            || game.start_fen.is_some()
            || game.moves.len() < 10
        {
            skipped += 1;
            return Ok(());
        }
        // Keep the source of each game, drop tags the app does not show.
        game.extra.retain(|(name, _)| matches!(name.as_str(), "GameURL" | "WhiteTitle" | "BlackTitle"));
        builder.add(&game)
    })?;
    let games = builder.finish()?;
    eprintln!("{games} games stored, {skipped} filtered out, {broken} unreadable");
    if games == 0 { Err("no games left".into()) } else { Ok(()) }
}

fn data_dir() -> Result<PathBuf> {
    if let Some(dir) = env::var_os("LUCENA_DATA_DIR") {
        return Ok(dir.into());
    }
    let home = PathBuf::from(env::var_os("HOME").ok_or("HOME is not set, use --data")?);
    Ok(if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Lucena Trainer")
    } else {
        env::var_os("XDG_DATA_HOME").map_or_else(|| home.join(".local/share"), PathBuf::from).join("lucena-trainer")
    })
}

/// A new database starts with an empty collection for the user and a few annotated classics.
fn seed(store: &Store) -> std::result::Result<(), StoreError> {
    if store.setting("seeded")?.is_some() {
        return Ok(());
    }
    if store.collections()?.is_empty() {
        store.create_collection("My games", None)?;
        let classics = store.create_collection("Classics", None)?;
        let mut games = Vec::new();
        pgn::read::<_, StoreError>(CLASSICS.as_bytes(), true, |g| {
            games.extend(g);
            Ok(())
        })?;
        store.insert(classics, &games, true)?;
    }
    store.set_setting("seeded", "true")
}

fn engines() -> Result<Vec<Definition>> {
    match env::var_os("LUCENA_ENGINES") {
        Some(path) => Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?),
        None => Ok(Vec::new()),
    }
}

fn references() -> Result<Vec<Reference>> {
    let list = env::var("LUCENA_REFERENCES").unwrap_or_default();
    let mut out = Vec::new();
    for path in list.split(':').filter(|p| !p.is_empty()).map(PathBuf::from) {
        let id = path.file_stem().and_then(|s| s.to_str()).ok_or("invalid reference path")?.to_owned();
        let store = Store::open_reference(&path)?;
        let info = store.collections()?.pop().ok_or("empty reference database")?;
        out.push(Reference { id, name: info.name, games: info.games, store });
    }
    Ok(out)
}

fn serve(args: &[String]) -> Result<()> {
    let opts = options(args, &["port", "data"], &["open"])?;
    let port: u16 = opts.get("port").map_or(Ok(7327), |p| p.parse()).map_err(|_| "--port needs a number")?;
    let data = opts.get("data").map_or_else(data_dir, |d| Ok(d.into()))?;
    let tmp = data.join("tmp");
    std::fs::create_dir_all(&tmp)?;
    let store = Store::open(&data.join("lucena.sqlite"))?;
    seed(&store)?;
    let engines = engines()?;
    let references = references()?;
    let openings =
        env::var_os("LUCENA_OPENINGS").map_or_else(|| Ok(HashMap::new()), |d| api::read_openings(&PathBuf::from(d)))?;
    let cores = std::thread::available_parallelism().map_or(2, usize::from);
    let threads = u16::try_from(cores.saturating_sub(1).max(1)).unwrap_or(u16::MAX);
    tracing::info!(
        engines = engines.len(),
        human_models = api::count(&engines, Kind::Policy),
        databases = references.len(),
        openings = openings.len(),
        threads,
        "ready"
    );
    let web = env::var_os("LUCENA_WEB_DIR").map(PathBuf::from);
    let app = App::new(store, references, engines, openings, threads, tmp);
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    runtime.block_on(async {
        // Loopback only: the app has no login.
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
        let listener = tokio::net::TcpListener::bind(address)
            .await
            .map_err(|e| format!("cannot listen on {address}: {e}. Is it already running? Try --port"))?;
        let port = listener.local_addr()?.port();
        let url = format!("http://127.0.0.1:{port}");
        println!("Lucena Trainer is running: {url}");
        if opts.contains_key("open") {
            let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
            if let Err(e) = tokio::process::Command::new(opener).arg(&url).spawn() {
                tracing::warn!(error = %e, "could not open the browser");
            }
        }
        tokio::select! {
            result = async { axum::serve(listener, app.router(web, port)).await } => result?,
            _ = tokio::signal::ctrl_c() => {}
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_line() {
        let parse = |a: &[&str]| options(&a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>(), &["port"], &["open"]);
        assert_eq!(parse(&["--port", "1", "--open"]).unwrap()["port"], "1");
        assert!(parse(&["--port"]).is_err());
        assert!(parse(&["--nope"]).is_err());
        assert!(parse(&["serve"]).is_err());
    }
}
