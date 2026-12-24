//! Lucena Trainer server: serves the web app, stores games and runs chess engines.

mod analysis;
mod api;
mod atlas;
mod engine;
mod events;
mod instance;
mod level;
mod player;
mod repertoire;
mod report;
mod training;

use std::{
    collections::HashMap,
    env,
    error::Error,
    io::IsTerminal,
    net::{Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    process::ExitCode,
    time::Duration,
};

use api::{App, Reference};
use engine::Kind;
use instance::{Claim, Instance};
use lucena_core::{chess, names, options, pgn, store};
use store::{Store, StoreError};

pub const CLASSICS: &str = include_str!("../demo/classics.pgn");

const HELP: &str = "Lucena Trainer

Usage:
  lucena-trainer [--port N] [--data DIR] [--open] [--desktop]

Options:
  --port N    port on 127.0.0.1 (default 7327, 0 picks a free one)
  --data DIR  folder for your games and settings
  --open      open the app in the default browser; if it already runs with
              this folder, open the running one
  --desktop   for the desktop app: stop when standard input closes, and use
              a program that already runs with this folder until it ends
";

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_target(false)
        .with_max_level(tracing::Level::INFO)
        .with_ansi(std::io::stderr().is_terminal())
        .with_writer(std::io::stderr)
        .init();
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
        store.mark_sample(classics)?;
        let mut games = Vec::new();
        pgn::read::<_, StoreError>(CLASSICS.as_bytes(), true, |g| {
            games.extend(g);
            Ok(())
        })?;
        store.insert(classics, &games, true)?;
    }
    store.set_setting("seeded", "true")
}

/// Files that ship with the program: next to it in the app bundle or in an installation.
fn resources() -> Option<PathBuf> {
    if let Some(dir) = env::var_os("LUCENA_RESOURCES") {
        return Some(dir.into());
    }
    let program = env::current_exe().ok()?.canonicalize().ok()?;
    let root = program.parent()?.parent()?;
    ["Resources", "share/lucena-trainer"].iter().map(|dir| root.join(dir)).find(|dir| dir.join("web/index.html").is_file())
}

/// A variable names one part of the resources explicitly; otherwise it comes from the shipped files, if present.
fn part(variable: &str, shipped: Option<&Path>, name: &str) -> Option<PathBuf> {
    match env::var_os(variable) {
        Some(path) => Some(path.into()),
        None => shipped.map(|dir| dir.join(name)).filter(|path| path.exists()),
    }
}

fn reference_files(shipped: Option<&Path>) -> Result<Vec<PathBuf>> {
    if let Ok(list) = env::var("LUCENA_REFERENCES") {
        return Ok(list.split(':').filter(|p| !p.is_empty()).map(PathBuf::from).collect());
    }
    let Some(dir) = shipped.map(|dir| dir.join("references")).filter(|dir| dir.is_dir()) else {
        return Ok(Vec::new());
    };
    let mut files = std::fs::read_dir(dir)?.map(|entry| Ok(entry?.path())).collect::<std::io::Result<Vec<_>>>()?;
    files.retain(|path| path.extension().is_some_and(|e| e == "sqlite"));
    files.sort();
    Ok(files)
}

fn references(files: Vec<PathBuf>) -> Result<Vec<Reference>> {
    let mut out = Vec::new();
    for path in files {
        let id = path.file_stem().and_then(|s| s.to_str()).ok_or("invalid reference path")?.to_owned();
        let store = Store::open_reference(&path)?;
        let info = store.collections()?.pop().ok_or("empty reference database")?;
        out.push(Reference { id, name: info.name, games: info.games, store });
    }
    Ok(out)
}

fn open_browser(url: &str) {
    let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
    if let Err(e) = std::process::Command::new(opener).arg(url).spawn() {
        tracing::warn!(error = %e, "could not open the browser");
    }
}

fn announce(url: &str) {
    println!("Lucena Trainer is running: {url}");
}

fn serve(args: &[String]) -> Result<()> {
    let opts = options(args, &["port", "data"], &["open", "desktop"])?;
    let port: u16 = opts.get("port").map_or(Ok(7327), |p| p.parse()).map_err(|_| "--port needs a number")?;
    let data = opts.get("data").map_or_else(data_dir, |d| Ok(d.into()))?;
    let (open, desktop) = (opts.contains_key("open"), opts.contains_key("desktop"));
    std::fs::create_dir_all(&data)?;
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    let result = runtime.block_on(async {
        tokio::select! {
            result = run(port, &data, open, desktop) => result,
            () = instance::input_closed(), if desktop => Ok(()),
            _ = tokio::signal::ctrl_c() => Ok(()),
        }
    });
    // Ends the engines. A long import must not keep a closed app alive; SQLite rolls it back.
    runtime.shutdown_timeout(Duration::from_secs(5));
    result
}

async fn run(port: u16, data: &Path, open: bool, desktop: bool) -> Result<()> {
    let mut instance: Option<Instance> = match Instance::claim(data) {
        Ok(Claim::Ours(own)) => Some(own),
        Ok(Claim::Taken(other)) => {
            let url = other.address().await?;
            if desktop {
                announce(&url);
                Some(other.ended().await?)
            } else if open {
                println!("Lucena Trainer is already running: {url}");
                open_browser(&url);
                return Ok(());
            } else {
                tracing::warn!(url, "another program is using this data folder");
                None
            }
        }
        Err(e) => {
            tracing::warn!(error = %e, "cannot lock the data folder");
            None
        }
    };

    let tmp = data.join("tmp");
    std::fs::create_dir_all(&tmp)?;
    let store = Store::open(&data.join("lucena.sqlite"))?;
    seed(&store)?;
    let shipped = resources();
    let shipped = shipped.as_deref();
    let engines = part("LUCENA_ENGINES", shipped, "engines.json").map_or_else(|| Ok(Vec::new()), |path| engine::load(&path))?;
    let references = references(reference_files(shipped)?)?;
    let openings =
        part("LUCENA_OPENINGS", shipped, "openings").map_or_else(|| Ok(HashMap::new()), |dir| api::read_openings(&dir))?;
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
    let web = part("LUCENA_WEB_DIR", shipped, "web");
    let app = App::new(store, references, engines, openings, threads, tmp);
    // Loopback only: the app has no login.
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .map_err(|e| format!("cannot listen on {address}: {e}. Is it already running? Try --port"))?;
    let port = listener.local_addr()?.port();
    let url = format!("http://127.0.0.1:{port}");
    if let Some(own) = &mut instance {
        own.publish(&url)?;
    }
    announce(&url);
    if open {
        open_browser(&url);
    }
    Ok(axum::serve(listener, app.router(web, port)).await?)
}
