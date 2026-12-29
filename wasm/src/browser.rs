//! What the worker calls (`web/src/backend/worker.ts`), and what this code needs from the browser. The databases are
//! files in the private folder of the page (OPFS), which only a worker can open this way, and only one at a time.

use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, HashMap},
    future::Future,
    io::{self, Read},
    path::Path,
    pin::Pin,
    task::{Context, Poll, Waker},
    time::Duration,
};

use axum::{
    body::{Body, to_bytes},
    extract::Query,
    http::{Request, header},
};
use js_sys::{Function, Uint8Array};
use sqlite_wasm_rs::{
    WasmOsCallback,
    vfs::{
        VfsFilesManager,
        transfer::{DbTransfer, ExportSource},
    },
};
use sqlite_wasm_vfs::sahpool::{OpfsSAHPoolCfgBuilder, OpfsSAHPoolUtil, install};
use tokio::sync::{mpsc, oneshot};
use tower::ServiceExt;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;

use crate::{
    api::{App, Failure, ImportQuery, Reference, read_openings},
    engine::Definition,
    rt::{Instant, Socket},
    store::{Store, StoreError},
};

const MINE: &str = "/mine.sqlite";
/// Fetched games of other people have a file of their own, so that nothing can count them as the user's.
const ONLINE: &str = "/online.sqlite";
/// Where a file waits until it is complete.
const ARRIVING: &str = "/arriving.sqlite";
/// Bytes of a file that are in memory at a time.
const PIECE: usize = 4 << 20;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = setTimeout)]
    fn set_timeout(call: &Function, milliseconds: f64) -> JsValue;
    #[wasm_bindgen(js_namespace = console, js_name = warn)]
    pub fn warn(message: &str);
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn error(message: &str);

    /// An engine of `web/src/engines/uci.ts`.
    type UciEngine;
    #[wasm_bindgen(method, catch)]
    fn send(this: &UciEngine, line: &str) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch)]
    fn close(this: &UciEngine) -> Result<(), JsValue>;
}

fn failed(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

// ---- Timers ----

/// All timers share one of the browser. Many of them are dropped long before their time.
#[derive(Default)]
struct Timers {
    waiting: RefCell<BTreeMap<(Instant, u64), Waker>>,
    next: Cell<u64>,
    /// When the browser calls the next time.
    set: Cell<Option<Instant>>,
    call: RefCell<Option<Closure<dyn FnMut()>>>,
}

thread_local! {
    static TIMERS: Timers = Timers::default();
    static START: RefCell<Option<Function>> = const { RefCell::new(None) };
}

impl Timers {
    fn arrange(&self) {
        let Some(first) = self.waiting.borrow().keys().next().map(|(at, _)| *at) else { return };
        if self.set.get().is_some_and(|set| set <= first) {
            return;
        }
        self.set.set(Some(first));
        let mut call = self.call.borrow_mut();
        let call = call.get_or_insert_with(|| Closure::new(|| TIMERS.with(Self::ring)));
        let wait = first.saturating_duration_since(Instant::now()).as_secs_f64() * 1000.0;
        set_timeout(call.as_ref().unchecked_ref(), wait.ceil().min(f64::from(i32::MAX)));
    }

    fn ring(&self) {
        self.set.set(None);
        let now = Instant::now();
        let due = {
            let mut waiting = self.waiting.borrow_mut();
            let later = waiting.split_off(&(now, u64::MAX));
            std::mem::replace(&mut *waiting, later)
        };
        due.into_values().for_each(Waker::wake);
        self.arrange();
    }
}

pub struct Timer {
    key: (Instant, u64),
}

impl Timer {
    pub fn new(time: Duration) -> Self {
        let id = TIMERS.with(|t| t.next.replace(t.next.get() + 1));
        Self { key: (Instant::now() + time, id) }
    }
}

impl Future for Timer {
    type Output = ();

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        TIMERS.with(|t| {
            // Even one without a pause waits for one turn of the event loop.
            let rung = !t.waiting.borrow().contains_key(&self.key);
            if rung && self.key.1 & SEEN != 0 && Instant::now() >= self.key.0 {
                return Poll::Ready(());
            }
            let this = self.get_mut();
            t.waiting.borrow_mut().remove(&this.key);
            this.key.1 |= SEEN;
            t.waiting.borrow_mut().insert(this.key, cx.waker().clone());
            t.arrange();
            Poll::Pending
        })
    }
}

/// Marks a timer that the browser knows about.
const SEEN: u64 = 1 << 63;

impl Drop for Timer {
    fn drop(&mut self) {
        TIMERS.with(|t| t.waiting.borrow_mut().remove(&self.key));
    }
}

// ---- Engines ----

/// Starts an engine and gives both ends of the conversation with it. It ends when one of them is dropped.
pub fn engine(id: &str) -> (mpsc::UnboundedSender<String>, mpsc::UnboundedReceiver<String>) {
    let (input, mut commands) = mpsc::unbounded_channel::<String>();
    let (lines, output) = mpsc::unbounded_channel();
    let id = id.to_owned();
    spawn_local(async move {
        let (end, mut ended) = mpsc::unbounded_channel::<()>();
        let name = id.clone();
        let on_line = Closure::<dyn FnMut(String)>::new(move |line| drop(lines.send(line)));
        let on_end = Closure::<dyn FnMut(String)>::new(move |message: String| {
            warn(&format!("{name}: {message}"));
            let _ = end.send(());
        });
        let start = START.with_borrow(Clone::clone);
        let engine = start.map(|f| f.call3(&JsValue::NULL, &id.as_str().into(), on_line.as_ref(), on_end.as_ref()));
        let engine: UciEngine = match engine {
            Some(Ok(engine)) => engine.unchecked_into(),
            Some(Err(e)) => return warn(&format!("{id} does not start: {e:?}")),
            None => return,
        };
        loop {
            tokio::select! {
                command = commands.recv() => match command {
                    Some(command) if engine.send(&command).is_ok() => {}
                    _ => break,
                },
                _ = ended.recv() => break,
            }
        }
        let _ = engine.close();
    });
    (input, output)
}

// ---- Files ----

/// Reads through a function of the page: `(offset, length) => Uint8Array`, empty at the end.
struct Source {
    read: Function,
    offset: f64,
    piece: Vec<u8>,
    used: usize,
}

impl Source {
    fn new(read: Function) -> Self {
        Self { read, offset: 0.0, piece: Vec::new(), used: 0 }
    }

    fn next(&mut self) -> io::Result<()> {
        let unreadable = |_| io::Error::other("the file cannot be read");
        let bytes = self.read.call2(&JsValue::NULL, &self.offset.into(), &(PIECE as f64).into()).map_err(unreadable)?;
        self.piece = bytes.dyn_into::<Uint8Array>().map_err(unreadable)?.to_vec();
        self.offset += self.piece.len() as f64;
        self.used = 0;
        Ok(())
    }
}

impl Read for Source {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.used == self.piece.len() {
            self.next()?;
        }
        let n = out.len().min(self.piece.len() - self.used);
        out[..n].copy_from_slice(&self.piece[self.used..self.used + n]);
        self.used += n;
        Ok(n)
    }
}

/// Copies a finished database of `size` bytes into the folder.
fn copy(files: &OpfsSAHPoolUtil, name: &str, size: f64, read: Function) -> Result<(), JsError> {
    let (mut source, mut first) = (Source::new(read), true);
    files.remove(name).map_err(failed)?;
    let mut file = files.begin_import(name, size as u64).map_err(failed)?;
    loop {
        source.next().map_err(failed)?;
        if source.piece.is_empty() {
            break;
        }
        // A database that used a write-ahead log says so here, and could not be opened: there is none in the browser.
        if first && source.piece.len() > 19 {
            source.piece[18..20].fill(1);
        }
        first = false;
        file.write(&source.piece).map_err(failed)?;
    }
    file.finish().map_err(failed)
}

// ---- The way in ----

#[wasm_bindgen]
pub struct Backend {
    app: App,
    files: OpfsSAHPoolUtil,
    /// Requests that are being answered, to end those nobody waits for any more.
    running: RefCell<HashMap<u32, oneshot::Sender<()>>>,
}

#[wasm_bindgen(getter_with_clone)]
pub struct Answer {
    pub status: u16,
    pub kind: String,
    pub body: Vec<u8>,
}

/// One end of a conversation, for the page.
#[wasm_bindgen]
pub struct Session {
    incoming: mpsc::UnboundedSender<String>,
}

#[wasm_bindgen]
impl Session {
    pub fn send(&self, text: String) {
        let _ = self.incoming.send(text);
    }
}

/// `engines` is the text of `data/engines.json`, `openings` those of the opening tables; `workers` says how many
/// Stockfish engines this computer can run side by side.
#[wasm_bindgen]
pub async fn open(engines: &str, openings: Vec<String>, workers: usize, start_uci: Function) -> Result<Backend, JsError> {
    std::panic::set_hook(Box::new(|info| error(&info.to_string())));
    let engines: Vec<Definition> = serde_json::from_str(engines).map_err(failed)?;
    START.set(Some(start_uci));
    let config = OpfsSAHPoolCfgBuilder::new().directory("lucena").initial_capacity(16).build();
    let files = install::<WasmOsCallback>(&config, true).await.map_err(failed)?;
    for name in [MINE, ONLINE] {
        replace(&files, name)?;
    }
    let mine = Store::open(Path::new(MINE)).map_err(failed)?;
    crate::seed(&mine).map_err(failed)?;
    crate::forget_answers(&mine).map_err(failed)?;
    crate::sync::start(&mine).map_err(failed)?;
    crate::classics::remove(&mine).map_err(failed)?;
    let online = Store::open(Path::new(ONLINE)).map_err(failed)?;
    let app = App::new(mine, Vec::new(), engines, read_openings(&openings), workers).with_online(online);
    Ok(Backend { app, files, running: RefCell::default() })
}

async fn answered(app: App, request: Request<Body>) -> Result<Answer, JsError> {
    let response = app.router().oneshot(request).await.map_err(failed)?;
    let kind = response.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
    let status = response.status().as_u16();
    let body = to_bytes(response.into_body(), usize::MAX).await.map_err(failed)?.to_vec();
    Ok(Answer { status, kind, body })
}

#[wasm_bindgen]
impl Backend {
    /// Answers one request. Nothing comes back if it was cancelled.
    pub async fn handle(&self, id: u32, method: String, path: String, body: Option<Vec<u8>>) -> Result<Option<Answer>, JsError> {
        let request = Request::builder().method(method.as_str()).uri(path).header(header::CONTENT_TYPE, "application/json");
        let request = request.body(Body::from(body.unwrap_or_default())).map_err(failed)?;
        let (cancel, cancelled) = oneshot::channel();
        self.running.borrow_mut().insert(id, cancel);
        let answer = tokio::select! {
            answer = answered(self.app.clone(), request) => answer.map(Some),
            _ = cancelled => Ok(None),
        };
        self.running.borrow_mut().remove(&id);
        answer
    }

    pub fn cancel(&self, id: u32) {
        self.running.borrow_mut().remove(&id);
    }

    /// Starts an import of `size` bytes and gives its number. `query` is that of `/import`.
    pub fn import(&self, query: &str, size: f64, read: Function) -> Result<Answer, JsError> {
        let uri = format!("/import?{query}").parse().map_err(failed)?;
        let query = Query::<ImportQuery>::try_from_uri(&uri).map_err(failed)?.0;
        let (status, body) = match self.app.import(query, size as u64, Source::new(read)) {
            Ok((job, work)) => {
                spawn_local(work);
                (202, serde_json::json!({ "job": job }))
            }
            Err(Failure(status, message)) => (status.as_u16(), serde_json::json!({ "error": message })),
        };
        Ok(Answer { status, kind: "application/json".into(), body: body.to_string().into_bytes() })
    }

    /// Begins a conversation. `on_text` gets what is said, `on_end` is called when it is over.
    pub fn session(&self, path: String, on_text: Function, on_end: Function) -> Session {
        let (incoming, from_page) = mpsc::unbounded_channel();
        let (outgoing, mut to_page) = mpsc::unbounded_channel::<String>();
        let app = self.app.clone();
        spawn_local(async move { app.session(&path, Socket { incoming: from_page, outgoing }).await });
        spawn_local(async move {
            while let Some(text) = to_page.recv().await {
                let _ = on_text.call1(&JsValue::NULL, &text.into());
            }
            let _ = on_end.call0(&JsValue::NULL);
        });
        Session { incoming }
    }

    /// Opens a reference database if this version of it is stored here.
    pub fn has(&self, id: &str, version: &str) -> Result<bool, JsError> {
        let name = format!("/{id}-{version}.sqlite");
        if !self.files.contains(&name).map_err(failed)? {
            return Ok(false);
        }
        let store = Store::open_reference(Path::new(&name)).map_err(failed)?;
        let info = store.collections().map_err(failed)?.pop().ok_or_else(|| failed("this reference database is empty"))?;
        self.app.add_reference(Reference { id: id.into(), name: info.name, games: info.games, store });
        Ok(true)
    }

    /// Stores a reference database of `size` bytes and opens it.
    pub async fn keep(&self, id: String, version: String, size: f64, read: Function) -> Result<(), JsError> {
        self.room().await?;
        copy(&self.files, ARRIVING, size, read)?;
        self.files.rename(ARRIVING, &format!("/{id}-{version}.sqlite")).map_err(failed)?;
        self.has(&id, &version).map(|_| ())
    }

    /// Deletes the reference databases that are not in this list of "id-version". Only before any is opened.
    pub fn tidy(&self, wanted: Vec<String>) -> Result<(), JsError> {
        for name in self.files.names().map_err(failed)? {
            let main = name.trim_end_matches("-journal").trim_end_matches("-wal").trim_end_matches("-shm");
            let own = [MINE, ONLINE].contains(&main) || name.starts_with("/next-");
            if !own && !wanted.iter().any(|w| name == format!("/{w}.sqlite")) {
                self.files.remove(&name).map_err(failed)?;
            }
        }
        Ok(())
    }

    /// Hands the own games, repertoires and settings out as a database file, in pieces, or the games from other accounts.
    pub async fn backup(&self, online: bool, piece: Function) -> Result<(), JsError> {
        self.room().await?;
        self.files.remove(ARRIVING).map_err(failed)?;
        let store = if online { self.app.inner.online.as_ref() } else { Some(&self.app.inner.mine) };
        let store = store.ok_or_else(|| failed("there is no such database"))?;
        let copied = store.read(|c| Ok(c.execute("VACUUM INTO ?", [ARRIVING])?));
        copied.map_err(failed)?;
        let given = self.give(&piece);
        self.files.remove(ARRIVING).map_err(failed)?;
        given
    }

    fn give(&self, piece: &Function) -> Result<(), JsError> {
        let mut file = self.files.open_export(ARRIVING).map_err(failed)?;
        let mut bytes = vec![0; PIECE];
        let mut offset = 0;
        while offset < file.size() {
            let n = file.read_at(offset, &mut bytes).map_err(failed)?;
            if n == 0 {
                break;
            }
            offset += n as u64;
            let call = piece.call1(&JsValue::NULL, &Uint8Array::from(&bytes[..n]).into());
            call.map_err(|_| failed("the file cannot be written"))?;
        }
        Ok(())
    }

    /// Takes a database file that replaces the own one, or the one with the accounts of others, at the next start.
    pub async fn restore(&self, online: bool, size: f64, read: Function) -> Result<(), JsError> {
        self.room().await?;
        copy(&self.files, ARRIVING, size, read)?;
        // Brings an older one up to date, and refuses what is none. One without any folder was never used: such a file is
        // left when the changes of a database are still in its log, and it must not replace anything.
        let checked = Store::open(Path::new(ARRIVING)).and_then(|store| match (online, store.collections()?.len()) {
            (false, 0) => Err(StoreError::Invalid("this database is empty".into())),
            _ => Ok(()),
        });
        if let Err(e) = checked {
            self.files.remove(ARRIVING).map_err(failed)?;
            return Err(failed(e));
        }
        let name = next(if online { ONLINE } else { MINE });
        self.files.remove(&name).map_err(failed)?;
        self.files.rename(ARRIVING, &name).map_err(failed)
    }

    /// Takes nothing from `restore` after all.
    pub fn keep_own(&self) -> Result<(), JsError> {
        for name in [MINE, ONLINE] {
            self.files.remove(&next(name)).map_err(failed)?;
        }
        Ok(())
    }

    /// Makes sure that there is a place for a few more files.
    async fn room(&self) -> Result<(), JsError> {
        self.files.ensure_capacity(self.files.len().map_err(failed)? + 6).await.map_err(failed)
    }
}

fn next(name: &str) -> String {
    format!("/next-{}", &name[1..])
}

/// Puts a restored database in its place. If this is interrupted, the next start does it again.
fn replace(files: &OpfsSAHPoolUtil, name: &str) -> Result<(), JsError> {
    if files.contains(&next(name)).map_err(failed)? {
        for old in [name.to_owned(), format!("{name}-journal"), format!("{name}-wal")] {
            files.remove(&old).map_err(failed)?;
        }
        files.rename(&next(name), name).map_err(failed)?;
    }
    Ok(())
}
