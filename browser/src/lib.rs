//! The storage of Lucena Studio in the browser: `lucena-core` with SQLite as WebAssembly. The databases are files in
//! the private folder of the page (OPFS), which only a worker can open this way, and only one page at a time.

use std::{
    collections::HashMap,
    io::{self, Read},
    path::Path,
};

use js_sys::{Function, Uint8Array};
use lucena_core::{
    pgn,
    store::{Filter, Inserted, Skip, Store},
};
use serde_json::json;
use sqlite_wasm_rs::{
    WasmOsCallback,
    vfs::{VfsFilesManager, transfer::DbTransfer},
};
use sqlite_wasm_vfs::sahpool::{OpfsSAHPoolCfgBuilder, OpfsSAHPoolUtil, install};
use wasm_bindgen::prelude::*;

const MINE: &str = "/mine.sqlite";
/// Games of one transaction. As in the server.
const BATCH: usize = 1000;
/// Bytes of a file that are in memory at a time.
const PIECE: usize = 4 << 20;

fn failed(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn answer(value: &impl serde::Serialize) -> Result<String, JsError> {
    serde_json::to_string(value).map_err(failed)
}

/// Reads through a function of the page: `(offset, length) => Uint8Array`, empty at the end.
struct Source<'a> {
    read: &'a Function,
    offset: f64,
    piece: Vec<u8>,
    used: usize,
}

impl<'a> Source<'a> {
    fn new(read: &'a Function) -> Self {
        Self {
            read,
            offset: 0.0,
            piece: Vec::new(),
            used: 0,
        }
    }

    fn next(&mut self) -> io::Result<&[u8]> {
        let bytes = self
            .read
            .call2(&JsValue::NULL, &self.offset.into(), &(PIECE as f64).into());
        let bytes = bytes.map_err(|_| io::Error::other("the file cannot be read"))?;
        self.piece = bytes
            .dyn_into::<Uint8Array>()
            .map_err(|_| io::Error::other("the file cannot be read"))?
            .to_vec();
        self.offset += self.piece.len() as f64;
        self.used = 0;
        Ok(&self.piece)
    }
}

impl Read for Source<'_> {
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

#[wasm_bindgen]
pub struct Database {
    files: OpfsSAHPoolUtil,
    mine: Store,
    references: HashMap<String, Store>,
}

#[wasm_bindgen]
impl Database {
    /// Opens the databases of this browser. The first time they are empty.
    pub async fn open() -> Result<Database, JsError> {
        let config = OpfsSAHPoolCfgBuilder::new()
            .directory("lucena")
            .initial_capacity(12)
            .build();
        let files = install::<WasmOsCallback>(&config, true)
            .await
            .map_err(failed)?;
        let mine = Store::open(Path::new(MINE)).map_err(failed)?;
        Ok(Self {
            files,
            mine,
            references: HashMap::new(),
        })
    }

    /// Whether the reference database `id` is stored here; opens it.
    pub fn has(&mut self, id: &str) -> Result<bool, JsError> {
        let path = format!("/{id}.sqlite");
        if !self.references.contains_key(id) && self.files.contains(&path).map_err(failed)? {
            self.references.insert(
                id.into(),
                Store::open_reference(Path::new(&path)).map_err(failed)?,
            );
        }
        Ok(self.references.contains_key(id))
    }

    /// Stores a finished reference database of `size` bytes.
    pub fn keep(&mut self, id: &str, size: f64, read: &Function) -> Result<(), JsError> {
        let mut source = Source::new(read);
        let mut file = self
            .files
            .begin_import(&format!("/{id}.sqlite"), size as u64)
            .map_err(failed)?;
        loop {
            let piece = source.next().map_err(failed)?;
            if piece.is_empty() {
                break;
            }
            file.write(piece).map_err(failed)?;
        }
        file.finish().map_err(failed)?;
        self.has(id).map(|_| ())
    }

    /// Adds the games of a PGN file to a folder, which is made if it is missing.
    pub fn import(&self, folder: &str, read: &Function) -> Result<String, JsError> {
        let known = self
            .mine
            .collections()
            .map_err(failed)?
            .into_iter()
            .find(|c| c.name == folder);
        let folder = match known {
            Some(c) => c.id,
            None => self.mine.create_collection(folder, None).map_err(failed)?,
        };
        let (mut imported, mut duplicates, mut broken) = (0, 0, 0);
        let mut batch = Vec::new();
        let mut store = |batch: &mut Vec<pgn::Game>| -> io::Result<()> {
            let done = self
                .mine
                .insert_unless(Skip::Anywhere, folder, batch)
                .map_err(io::Error::other)?;
            let fresh = done.iter().filter(|d| **d == Inserted::New).count();
            imported += fresh;
            duplicates += done.len() - fresh;
            batch.clear();
            Ok(())
        };
        pgn::read(Source::new(read), true, |game| {
            match game {
                Ok(g) => batch.push(g),
                Err(_) => broken += 1,
            }
            if batch.len() >= BATCH {
                store(&mut batch)
            } else {
                Ok(())
            }
        })
        .map_err(failed)?;
        store(&mut batch).map_err(failed)?;
        answer(&json!({ "imported": imported, "duplicates": duplicates, "failed": broken }))
    }

    /// The moves played in a position, as `/api/explorer` of the server answers. `filter` is JSON.
    pub fn explorer(&self, source: &str, fen: &str, filter: &str) -> Result<String, JsError> {
        let store = if source == "mine" {
            Some(&self.mine)
        } else {
            self.references.get(source)
        };
        let store = store.ok_or_else(|| JsError::new("unknown database"))?;
        let filter: Filter = serde_json::from_str(filter).map_err(failed)?;
        answer(&store.explorer(fen, &filter).map_err(failed)?)
    }
}
