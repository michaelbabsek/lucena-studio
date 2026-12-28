//! Lucena Studio server: serves the web app, stores games and runs chess engines.

mod analysis;
mod api;
mod atlas;
mod book;
mod engine;
mod events;
mod games;
mod instance;
mod level;
mod pitfalls;
mod player;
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
use lucena_core::{chess, list, names, options, pgn, store};
use store::{Store, StoreError};

pub const CLASSICS: &str = include_str!("../demo/classics.pgn");

const HELP: &str = "Lucena Studio

Usage:
  lucena-studio [--port N] [--data DIR] [--open]

Options:
  --port N    port on 127.0.0.1 (default 7327, 0 picks a free one)
  --data DIR  folder for your games and settings
  --open      open the app in the default browser; if it already runs with
              this folder, open the running one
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
            eprintln!("lucena-studio: {e}");
            ExitCode::FAILURE
        }
    }
}

fn data_dir() -> Result<PathBuf> {
    if let Some(dir) = env::var_os("LUCENA_DATA_DIR") {
        return Ok(dir.into());
    }
    let home = PathBuf::from(env::var_os("HOME").ok_or("HOME is not set, use --data")?);
    let (parent, old, new) = if cfg!(target_os = "macos") {
        (home.join("Library/Application Support"), "Lucena Trainer", "Lucena Studio")
    } else {
        let parent = env::var_os("XDG_DATA_HOME").map_or_else(|| home.join(".local/share"), PathBuf::from);
        (parent, "lucena-trainer", "lucena-studio")
    };
    Ok(moved(&parent.join(old), parent.join(new)))
}

/// The program was called Lucena Trainer once. Its data folder gets the new name, unless there is one already or a
/// program is still working in the old one; that is used as it is then, and moves another time.
fn moved(old: &Path, new: PathBuf) -> PathBuf {
    if new.exists() || !old.is_dir() {
        return new;
    }
    let result = match Instance::claim(old) {
        // The lock is held until the folder has its new name.
        Ok(Claim::Ours(_lock)) => std::fs::rename(old, &new),
        Ok(Claim::Taken(_)) => return old.into(),
        Err(e) => Err(e),
    };
    match result {
        Ok(()) => new,
        Err(e) => {
            eprintln!("lucena-studio: {} keeps its old name: {e}", old.display());
            old.into()
        }
    }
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

/// The window "Repertoire gaps" kept its answers in a table of its own. Both are gone; the repertoires are in `book`.
fn forget_answers(store: &Store) -> std::result::Result<(), StoreError> {
    if store.read(|c| Ok(c.table_exists(None, "repertoire")?))? {
        store.write(|c| Ok(c.execute_batch("DROP TABLE IF EXISTS repertoire")?))?;
    }
    Ok(())
}

/// Files that ship with the program: beside it in an installation.
fn resources() -> Option<PathBuf> {
    if let Some(dir) = env::var_os("LUCENA_RESOURCES") {
        return Some(dir.into());
    }
    let program = env::current_exe().ok()?.canonicalize().ok()?;
    let root = program.parent()?.parent()?;
    Some(root.join("share/lucena-studio")).filter(|dir| dir.join("web/index.html").is_file())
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
    println!("Lucena Studio is running: {url}");
}

fn serve(args: &[String]) -> Result<()> {
    let opts = options(args, &["port", "data"], &["open"])?;
    let port: u16 = opts.get("port").map_or(Ok(7327), |p| p.parse()).map_err(|_| "--port needs a number")?;
    let data = opts.get("data").map_or_else(data_dir, |d| Ok(d.into()))?;
    let open = opts.contains_key("open");
    std::fs::create_dir_all(&data)?;
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    let result = runtime.block_on(async {
        tokio::select! {
            result = run(port, &data, open) => result,
            _ = tokio::signal::ctrl_c() => Ok(()),
        }
    });
    // Ends the engines. A long import must not keep the program alive; SQLite rolls it back.
    runtime.shutdown_timeout(Duration::from_secs(5));
    result
}

async fn run(port: u16, data: &Path, open: bool) -> Result<()> {
    let mut instance: Option<Instance> = match Instance::claim(data) {
        Ok(Claim::Ours(own)) => Some(own),
        Ok(Claim::Taken(other)) => {
            let url = other.address().await?;
            if open {
                println!("Lucena Studio is already running: {url}");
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
    forget_answers(&store)?;
    // Fetched games of other people have a file of their own, so that nothing can count them as the user's.
    let online = Store::open(&data.join("online.sqlite"))?;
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
    let app = App::new(store, references, engines, openings, threads, tmp).with_online(online);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_data_folder_follows_the_new_name_of_the_program() {
        let dir = lucena_core::store::temp_dir("moved");
        let (old, new) = (dir.join("Lucena Trainer"), dir.join("Lucena Studio"));
        // A new installation.
        assert_eq!(moved(&old, new.clone()), new);
        assert!(!new.exists());

        std::fs::create_dir(&old).unwrap();
        std::fs::write(old.join("lucena.sqlite"), "games").unwrap();
        let Ok(Claim::Ours(running)) = Instance::claim(&old) else { panic!("the folder is free") };
        assert_eq!(moved(&old, new.clone()), old, "another program works in it");
        assert!(old.join("lucena.sqlite").exists() && !new.exists());
        drop(running);
        assert_eq!(moved(&old, new.clone()), new);
        assert_eq!(std::fs::read_to_string(new.join("lucena.sqlite")).unwrap(), "games");
        assert!(!old.exists());

        // An old program that was started once more does not replace anything.
        std::fs::create_dir(&old).unwrap();
        std::fs::write(old.join("lucena.sqlite"), "empty").unwrap();
        assert_eq!(moved(&old, new.clone()), new);
        assert_eq!(std::fs::read_to_string(new.join("lucena.sqlite")).unwrap(), "games");
        assert!(old.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_answers_of_repertoire_gaps_are_deleted_and_nothing_else() {
        let store = Store::open(&lucena_core::store::temp_dir("answers").join("db.sqlite")).unwrap();
        seed(&store).unwrap();
        forget_answers(&store).unwrap();
        store.set_setting("repertoire-selected", "1").unwrap();
        store
            .write(|c| {
                c.execute_batch(
                    "CREATE TABLE repertoire (hash INTEGER PRIMARY KEY, mv INTEGER) STRICT;
                     INSERT INTO repertoire VALUES (1, 2);
                     CREATE TABLE book (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT;
                     INSERT INTO book VALUES (1, 'Najdorf');",
                )?;
                Ok(())
            })
            .unwrap();
        let count = |table: &str| -> i64 {
            store.read(|c| Ok(c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?)).unwrap()
        };
        let games = count("game");
        assert!(games > 0);
        for _ in 0..2 {
            forget_answers(&store).unwrap();
            assert!(!store.read(|c| Ok(c.table_exists(None, "repertoire")?)).unwrap());
            assert_eq!((count("game"), count("book")), (games, 1));
            assert_eq!(store.setting("repertoire-selected").unwrap().as_deref(), Some("1"));
        }
    }
}
