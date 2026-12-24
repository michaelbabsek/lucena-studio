//! Lucena Trainer server: serves the web app, stores games and runs chess engines.

mod analysis;
mod api;
mod atlas;
mod engine;
mod events;
mod level;
mod player;
mod repertoire;
mod report;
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
use lucena_core::{chess, options, pgn, store};
use store::{Store, StoreError};

pub const CLASSICS: &str = include_str!("../demo/classics.pgn");

const HELP: &str = "Lucena Trainer

Usage:
  lucena-trainer [--port N] [--data DIR] [--open]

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
