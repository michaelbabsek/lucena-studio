//! The half of the synchronisation that works on the user's database: it finds out what has changed since the last time
//! and takes over what other devices have changed. The page talks to the cloud, see docs/development/cloud.md.
//!
//! Row numbers differ between devices, so every synchronised row has a UUID in `sync_row`. Triggers note every change.

mod books;
mod exercises;
mod folders;
mod games;
mod packed;
mod settings;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::{get, post},
};
use rusqlite::{Connection, OptionalExtension, params, types::Value as Sql};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    api::{App, Failure, Reply, blocking},
    store::{Result, Store, StoreError},
};
pub(crate) use games::{parse, same_game};
use {
    books::take_books,
    exercises::{exercise_out, take_exercises},
    folders::take_folders,
    games::{drop_untouched, take_games},
    settings::{setting_out, take_settings},
};

/// `hash` is the content that the cloud has, `sent` the one on its way there, together with the number of changes until
/// then in `stamp`. A folder that was deleted elsewhere is `closing` until its games are gone; `label` is its name.
/// `game` is the game of an exercise that has not arrived yet. `older` is a game that the cloud has as PGN from before
/// [`packed`]: it is sent once more.
const TABLES: &str = "
CREATE TABLE IF NOT EXISTS sync_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sync_row(
  kind TEXT NOT NULL, local ANY NOT NULL, uuid TEXT UNIQUE, version INTEGER NOT NULL DEFAULT 0, hash TEXT, sent TEXT,
  stamp INTEGER, dirty INTEGER NOT NULL DEFAULT 1, gone INTEGER NOT NULL DEFAULT 0, closing INTEGER NOT NULL DEFAULT 0,
  changed INTEGER NOT NULL DEFAULT 0, label TEXT, game TEXT, older INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(kind, local)) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS sync_dirty ON sync_row(kind) WHERE dirty > 0;
CREATE INDEX IF NOT EXISTS sync_gone ON sync_row(kind) WHERE gone;";

/// Deleted rows keep their number only for a moment: SQLite gives it to the next new row, which is something else.
const NUMBERED: &str = "gone AND typeof(local) = 'integer'";

/// Raised when this program synchronises more than the one before, or in another way; [`upgrade`] says what happens then.
const FORMAT: i64 = 2;

/// The order is the one in which things refer to each other.
const KINDS: [(&str, &str, &str); 5] = [
    ("folder", "collection", "id"),
    ("game", "game", "id"),
    ("book", "book", "id"),
    ("exercise", "exercise", "id"),
    ("setting", "setting", "key"),
];

/// Everything else belongs to one device: open boards, running games, the selected repertoire. Of the workspace only the
/// layouts, the colours and the language travel.
const SETTINGS: &str =
    "'player', 'accounts', 'people', 'filters', 'level', 'levels-network', 'endgames', 'play-setup', 'tour', 'workspace'";

/// Milliseconds since 1970.
const NOW: &str = "CAST(unixepoch('now', 'subsec') * 1000 AS INTEGER)";
const UUID: &str = "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
  substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))";

/// One request to the cloud: so many rows, or so many bytes.
const BATCH: usize = 400;
const BATCH_BYTES: usize = 1_500_000;
/// A repertoire can have several megabytes, and a page of changes several of them.
const MAX_BODY: usize = 256 * 1024 * 1024;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/sync/state", get(state))
        .route("/sync/link", post(link))
        .route("/sync/unlink", post(unlink))
        .route("/sync/reset", post(reset))
        .route("/sync/changes", post(changes))
        .route("/sync/pushed", post(pushed))
        .route("/sync/apply", post(apply))
        .route("/sync/clear", post(clear))
        .layer(DefaultBodyLimit::max(MAX_BODY))
}

// ---- What is where ----

fn invalid(e: impl std::fmt::Display) -> StoreError {
    StoreError::Invalid(e.to_string())
}

fn meta(c: &Connection, key: &str) -> Result<Option<String>> {
    Ok(c.prepare_cached("SELECT value FROM sync_meta WHERE key = ?")?.query_row([key], |r| r.get(0)).optional()?)
}

fn set_meta(c: &Connection, key: &str, value: &str) -> Result<()> {
    c.execute("INSERT INTO sync_meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value])?;
    Ok(())
}

fn number(c: &Connection, key: &str) -> Result<i64> {
    Ok(meta(c, key)?.and_then(|v| v.parse().ok()).unwrap_or(0))
}

fn has_trigger(c: &Connection, table: &str) -> Result<bool> {
    let name = format!("sync_{table}_delete");
    Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?)", [name], |r| r.get(0))?)
}

/// Every change of a row counts. Replacing a game deletes it and gives its number to a new one: it stays the same game.
fn triggers((kind, table, key): (&str, &str, &str)) -> String {
    let only = |row: &str| if kind == "setting" { format!("WHEN {row}.key IN ({SETTINGS})") } else { String::new() };
    let mark = format!(
        "INSERT INTO sync_row(kind, local, changed) VALUES ('{kind}', NEW.{key}, {NOW})
           ON CONFLICT(kind, local) DO UPDATE SET dirty = dirty + 1, gone = 0, changed = excluded.changed;"
    );
    let bury = format!(
        "DELETE FROM sync_row WHERE kind = '{kind}' AND local = OLD.{key} AND version = 0 AND sent IS NULL AND NOT gone;
         UPDATE sync_row SET dirty = dirty + 1, gone = 1, changed = {NOW} WHERE kind = '{kind}' AND local = OLD.{key}"
    );
    format!(
        "CREATE TRIGGER IF NOT EXISTS sync_{table}_insert AFTER INSERT ON {table} {} BEGIN {mark} END;
         CREATE TRIGGER IF NOT EXISTS sync_{table}_update AFTER UPDATE ON {table} {} BEGIN {mark} END;
         CREATE TRIGGER IF NOT EXISTS sync_{table}_renumber AFTER UPDATE OF {key} ON {table} WHEN OLD.{key} <> NEW.{key}
           BEGIN {bury}; END;
         CREATE TRIGGER IF NOT EXISTS sync_{table}_delete AFTER DELETE ON {table} {} BEGIN {bury}; END;",
        only("NEW"),
        only("NEW"),
        only("OLD"),
    )
}

/// Other modules create their tables on first use. Whether changes are counted in all that are there.
fn watched(c: &Connection) -> Result<bool> {
    for (_, table, _) in KINDS {
        if c.table_exists(None, table)? && !has_trigger(c, table)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Looks for new tables every time. Writes only if needed, because every write lets the lists of games be searched
/// again.
fn prepare(store: &Store) -> Result<()> {
    let ready = store.read(|c| {
        if !c.table_exists(None, "sync_row")? || !watched(c)? {
            return Ok(false);
        }
        let open = format!(
            "SELECT EXISTS(SELECT 1 FROM sync_row WHERE uuid IS NULL) OR EXISTS(SELECT 1 FROM sync_row WHERE {NUMBERED})"
        );
        Ok(!c.query_row(&open, [], |r| r.get::<_, bool>(0))? && number(c, "format")? == FORMAT)
    })?;
    if ready {
        return Ok(());
    }
    store.write(|c| {
        c.execute_batch(TABLES)?;
        if !c.column_exists(None, "sync_row", "older")? {
            c.execute("ALTER TABLE sync_row ADD COLUMN older INTEGER NOT NULL DEFAULT 0", [])?;
        }
        for kind in KINDS {
            let (name, table, key) = kind;
            if !c.table_exists(None, table)? || has_trigger(c, table)? {
                continue;
            }
            c.execute_batch(&triggers(kind))?;
            let only = if name == "setting" { format!("WHERE key IN ({SETTINGS})") } else { String::new() };
            c.execute(&format!("INSERT OR IGNORE INTO sync_row(kind, local) SELECT '{name}', {key} FROM {table} {only}"), [])?;
        }
        c.execute(&format!("UPDATE sync_row SET uuid = {UUID} WHERE uuid IS NULL"), [])?;
        c.execute(&format!("UPDATE sync_row SET local = uuid WHERE {NUMBERED}"), [])?;
        let format = number(c, "format")?;
        if format != FORMAT {
            upgrade(c, format)?;
            set_meta(c, "format", &FORMAT.to_string())?;
        }
        Ok(())
    })
}

/// The cloud refuses programs with format 1, so nothing can have passed them unread since the games are packed.
fn upgrade(c: &Connection, from: i64) -> Result<()> {
    if from == 1 {
        c.execute("UPDATE sync_row SET older = 1, dirty = max(dirty, 1) WHERE kind = 'game' AND version > 0 AND NOT gone", [])?;
    } else {
        set_meta(c, "seen", "0")?;
    }
    Ok(())
}

/// Nothing is ever exchanged for another account than the one this database belongs to.
fn check(c: &Connection, user: &str) -> Result<()> {
    let known = c.table_exists(None, "sync_meta")? && meta(c, "user")?.as_deref() == Some(user);
    if known { Ok(()) } else { Err(StoreError::Invalid("the data on this device belongs to another account".into())) }
}

#[derive(Debug, Clone)]
struct Row {
    kind: String,
    local: Sql,
    version: i64,
    hash: Option<String>,
    sent: Option<String>,
    dirty: i64,
    gone: bool,
    changed: i64,
    label: Option<String>,
    older: bool,
}

const ROW: &str = "kind, local, version, hash, sent, dirty, gone, changed, label, older";

fn to_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Row> {
    Ok(Row {
        kind: r.get(0)?,
        local: r.get(1)?,
        version: r.get(2)?,
        hash: r.get(3)?,
        sent: r.get(4)?,
        dirty: r.get(5)?,
        gone: r.get(6)?,
        changed: r.get(7)?,
        label: r.get(8)?,
        older: r.get(9)?,
    })
}

impl Row {
    fn of(c: &Connection, uuid: &str) -> Result<Option<Self>> {
        Ok(c.prepare_cached(&format!("SELECT {ROW} FROM sync_row WHERE uuid = ?"))?.query_row([uuid], to_row).optional()?)
    }

    fn at(c: &Connection, kind: &str, local: &Sql) -> Result<Option<Self>> {
        let mut q = c.prepare_cached(&format!("SELECT {ROW} FROM sync_row WHERE kind = ? AND local = ?"))?;
        Ok(q.query_row(params![kind, local], to_row).optional()?)
    }

    fn id(&self) -> i64 {
        if let Sql::Integer(id) = self.local { id } else { 0 }
    }

    fn base(&self) -> Option<Parts> {
        Parts::read(self.hash.as_deref()?)
    }

    /// Changed by the user since the last synchronisation, not only renamed to make room for another folder.
    fn touched(&self, mine: Option<&Parts>) -> bool {
        self.dirty > 0 && self.changed > 0 && self.base().as_ref() != mine
    }

    fn forget(&self, c: &Connection) -> Result<()> {
        c.execute("DELETE FROM sync_row WHERE kind = ? AND local = ?", params![self.kind, self.local])?;
        Ok(())
    }

    /// Deleted elsewhere, but changed here: the row stays and goes to the cloud again.
    fn keep(&self, c: &Connection, version: i64) -> Result<()> {
        c.execute(
            "UPDATE sync_row SET version = ?, hash = NULL, sent = NULL, dirty = max(dirty, 1) WHERE kind = ? AND local = ?",
            params![version, self.kind, self.local],
        )?;
        Ok(())
    }

    /// The row gets a new identity, because the cloud has something else under the old one.
    fn detach(&self, c: &Connection) -> Result<()> {
        c.execute(
            &format!(
                "UPDATE sync_row SET uuid = {UUID}, version = 0, hash = NULL, sent = NULL, dirty = 1 WHERE kind = ? AND local = ?"
            ),
            params![self.kind, self.local],
        )?;
        Ok(())
    }
}

fn uuid_of(c: &Connection, kind: &str, local: i64) -> Result<Option<String>> {
    let mut q = c.prepare_cached("SELECT uuid FROM sync_row WHERE kind = ? AND local = ? AND NOT gone")?;
    Ok(q.query_row(params![kind, local], |r| r.get(0)).optional()?.flatten())
}

fn local_of(c: &Connection, kind: &str, uuid: &str) -> Result<Option<i64>> {
    let mut q = c.prepare_cached("SELECT local FROM sync_row WHERE uuid = ? AND kind = ? AND NOT gone")?;
    Ok(q.query_row([uuid, kind], |r| r.get(0)).optional()?)
}

// ---- Content of a row ----

/// Whole numbers are the same with and without a decimal point, and the cloud cannot store the character 0.
fn canonical(value: Value) -> Value {
    match value {
        Value::String(s) if s.contains('\0') => Value::String(s.replace('\0', "")),
        Value::Number(n) => match n.as_f64().filter(|f| n.is_f64() && f.fract() == 0.0 && f.abs() < 9e15) {
            Some(whole) => json!(whole as i64),
            None => Value::Number(n),
        },
        Value::Array(list) => list.into_iter().map(canonical).collect(),
        Value::Object(map) => map.into_iter().map(|(k, v)| (k.replace('\0', ""), canonical(v))).collect(),
        other => other,
    }
}

/// FNV-1a. Stored in the database, so it has to stay the same in every version of the program.
fn digest(text: &str) -> String {
    let hash = text.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{hash:016x}")
}

/// Hashes of the content. Text that the user writes is separate from the rest: a game that was moved here and annotated
/// elsewhere is no conflict.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Parts {
    text: String,
    rest: String,
}

/// Stands for the content of a deleted row in `sent`.
const GONE: &str = "gone";

impl Parts {
    fn new(data: &Value) -> Self {
        let text = data["pgn"].as_str().unwrap_or_default();
        let rest = match data {
            Value::Object(map) => map.iter().filter(|(k, _)| *k != "pgn").map(|(k, v)| format!("{k}={v}\n")).collect(),
            other => other.to_string(),
        };
        Self { text: digest(text), rest: digest(&rest) }
    }

    fn read(text: &str) -> Option<Self> {
        let (text, rest) = text.split_once(':')?;
        Some(Self { text: text.into(), rest: rest.into() })
    }

    fn write(&self) -> String {
        format!("{}:{}", self.text, self.rest)
    }
}

/// What the cloud gets of a row; nothing if the row does not exist or is not synchronised.
fn content(store: &Store, kind: &str, local: &Sql) -> Result<Option<Value>> {
    if kind != "game" {
        return store.read(|c| content_in(c, kind, local));
    }
    let Sql::Integer(id) = *local else { return Ok(None) };
    let pgn = match store.pgn(id) {
        Err(StoreError::NotFound) => return Ok(None),
        other => other?,
    };
    store.read(|c| {
        let folder: Option<i64> =
            c.prepare_cached("SELECT collection FROM game WHERE id = ?")?.query_row([id], |r| r.get(0)).optional()?;
        let folder = folder.map(|f| uuid_of(c, "folder", f)).transpose()?.flatten();
        Ok(Some(canonical(json!({ "folder": folder, "pgn": pgn }))))
    })
}

fn content_in(c: &Connection, kind: &str, local: &Sql) -> Result<Option<Value>> {
    let found = match kind {
        "folder" => {
            let mut q = c.prepare_cached("SELECT name, parent, sample FROM collection WHERE id = ?")?;
            let row = |r: &rusqlite::Row<'_>| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, bool>(2)?));
            let Some((name, parent, sample)) = q.query_row([local], row).optional()? else { return Ok(None) };
            let parent = parent.map(|p| uuid_of(c, "folder", p)).transpose()?.flatten();
            Some(json!({ "name": name, "parent": parent, "sample": sample }))
        }
        "book" => {
            let mut q = c.prepare_cached("SELECT name, side, pgn FROM book WHERE id = ?")?;
            let row = |r: &rusqlite::Row<'_>| {
                Ok(json!({ "name": r.get::<_, String>(0)?, "side": r.get::<_, String>(1)?, "pgn": r.get::<_, String>(2)? }))
            };
            q.query_row([local], row).optional()?
        }
        "exercise" => exercise_out(c, local)?,
        "setting" => {
            let mut q = c.prepare_cached("SELECT key, value FROM setting WHERE key = ?")?;
            let found = q.query_row([local], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).optional()?;
            let Some((key, text)) = found else { return Ok(None) };
            let Ok(value) = serde_json::from_str(&text) else { return Ok(None) };
            setting_out(c, &key, value)?.map(|value| json!({ "key": key, "value": value }))
        }
        _ => None,
    };
    Ok(found.map(canonical))
}

// ---- Changes for the cloud ----

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Item {
    id: String,
    kind: String,
    /// Missing if the row was deleted.
    data: Option<Value>,
    /// The PGN of a game on its way, see [`packed`]. Here it is `pgn` in `data`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    body: Option<String>,
    deleted: bool,
    changed: i64,
    /// Only what comes from the cloud has one.
    #[serde(default)]
    version: i64,
    /// Came as PGN, from before the games were packed.
    #[serde(skip)]
    older: bool,
}

impl Item {
    fn pack(mut self) -> Self {
        if self.kind == "game"
            && let Some(Value::Object(data)) = &mut self.data
            && let Some(Value::String(pgn)) = data.remove("pgn")
        {
            self.body = Some(packed::to_base64(&packed::pack(&pgn)));
        }
        self
    }

    /// Without a PGN afterwards if this program cannot read it.
    fn unpack(mut self) -> Self {
        let Some(Value::Object(data)) = &mut self.data else { return self };
        if let Some(body) = self.body.take() {
            if let Some(pgn) = packed::from_base64(&body).and_then(|b| packed::unpack(&b)) {
                data.insert("pgn".into(), pgn.into());
            }
        } else {
            self.older = self.kind == "game";
        }
        self
    }

    fn parts(&self) -> String {
        self.data.as_ref().map_or_else(|| GONE.into(), |d| Parts::new(d).write())
    }

    fn text(&self, key: &str) -> &str {
        self.data.as_ref().and_then(|d| d[key].as_str()).unwrap_or_default()
    }
}

/// The next batch, or nothing if the cloud has everything. Folders come before what is in them and are deleted last.
/// `gone` has only what was deleted, to make room in a full account. Folders wait: a game may have moved out of one, and
/// the cloud does not know that yet.
fn export(store: &Store, gone: bool) -> Result<Vec<Item>> {
    prepare(store)?;
    let mut items = Vec::new();
    let mut bytes = 0;
    while items.is_empty() {
        let waiting: Vec<(Row, String)> = store.read(|c| {
            let mut q = c.prepare_cached(&format!(
                "SELECT {ROW}, uuid FROM sync_row WHERE dirty > 0 AND (NOT ?1 OR gone AND kind <> 'folder')
                 ORDER BY CASE WHEN kind = 'folder' THEN gone * 3 WHEN kind = 'setting' THEN 2 ELSE 1 END, kind, local LIMIT {BATCH}"
            ))?;
            let rows = q.query_map([gone], |r| Ok((to_row(r)?, r.get(10)?)))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })?;
        if waiting.is_empty() {
            break;
        }
        let mut done = Vec::new();
        for (row, uuid) in waiting {
            let data = if row.gone {
                None
            } else {
                match content(store, &row.kind, &row.local) {
                    Ok(Some(data)) => Some(data),
                    // Nothing to synchronise, or a damaged game that no device could read either.
                    Ok(None) | Err(StoreError::Chess(_)) => {
                        done.push((row, None));
                        continue;
                    }
                    Err(e) => return Err(e),
                }
            };
            let item = Item {
                id: uuid,
                kind: row.kind.clone(),
                deleted: data.is_none(),
                data,
                body: None,
                changed: row.changed,
                version: 0,
                older: false,
            };
            let sent = item.parts();
            if (row.hash.as_ref() == Some(&sent) && !row.older) || (row.gone && row.version == 0 && row.sent.is_none()) {
                done.push((row, None));
                continue;
            }
            let item = item.pack();
            bytes += item.data.as_ref().map_or(0, |d| d.to_string().len()) + item.body.as_ref().map_or(0, String::len);
            if bytes > BATCH_BYTES && !items.is_empty() {
                break;
            }
            done.push((row, Some(sent)));
            items.push(item);
        }
        store.write(|c| {
            let mut send = c.prepare_cached(
                "UPDATE sync_row SET sent = ?, stamp = ?, label = ifnull(?, label) WHERE kind = ? AND local = ?",
            )?;
            let mut same = c.prepare_cached("UPDATE sync_row SET dirty = 0 WHERE kind = ? AND local = ? AND dirty = ?")?;
            let mut names = c.prepare_cached("SELECT name FROM collection WHERE id = ?")?;
            for (row, sent) in &done {
                if let Some(sent) = sent {
                    let folder = row.kind == "folder" && !row.gone;
                    let label: Option<String> =
                        if folder { names.query_row([&row.local], |r| r.get(0)).optional()? } else { None };
                    send.execute(params![sent, row.dirty, label, row.kind, row.local])?;
                } else if row.gone {
                    row.forget(c)?;
                } else {
                    same.execute(params![row.kind, row.local, row.dirty])?;
                }
            }
            Ok(())
        })?;
    }
    Ok(items)
}

/// The cloud has this batch now. The items got the versions up to `last`, in their order.
fn confirm(store: &Store, ids: &[String], last: i64) -> Result<()> {
    store.write(|c| {
        let mut q = c.prepare_cached(
            "UPDATE sync_row SET version = ?, hash = sent, sent = NULL, older = 0,
               dirty = CASE WHEN dirty = stamp THEN 0 ELSE dirty END
             WHERE uuid = ? AND sent IS NOT NULL",
        )?;
        for (id, version) in ids.iter().zip(last - ids.len() as i64 + 1..) {
            q.execute(params![version, id])?;
        }
        c.execute("DELETE FROM sync_row WHERE gone AND dirty = 0", [])?;
        set_meta(c, "seen", &last.to_string())
    })
}

/// The cloud had no room for these. They wait as if they had never been sent, so one that is deleted now needs no mark there.
fn release(store: &Store, ids: &[String]) -> Result<()> {
    store.write(|c| {
        let mut q = c.prepare_cached("UPDATE sync_row SET sent = NULL WHERE uuid = ?")?;
        for id in ids {
            q.execute([id])?;
        }
        Ok(())
    })
}

// ---- Changes from the cloud ----

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Outcome {
    /// Something in the lists is different now.
    changed: bool,
    /// Stored games with other moves or headers, for the boards that show them.
    games: Vec<i64>,
    removed: Vec<i64>,
    books: bool,
    settings: Vec<String>,
    /// Games and repertoires that were changed here and elsewhere, and exist twice now.
    copies: usize,
    /// Items this program does not understand.
    unreadable: usize,
}

/// A row as it is after the merge.
struct Settled {
    kind: &'static str,
    local: Sql,
    uuid: String,
    version: i64,
    /// What the cloud has.
    base: Parts,
    now: Parts,
    changed: i64,
    older: bool,
}

impl Settled {
    /// `text` and `rest` say which parts were taken over. Those count as equal, even if this program writes them in
    /// another way.
    fn new(kind: &'static str, local: Sql, item: &Item, now: &Value, (text, rest): (bool, bool), before: i64) -> Self {
        let (now, theirs) = (Parts::new(now), Parts::new(item.data.as_ref().unwrap_or(&Value::Null)));
        let base = Parts {
            text: if text { now.text.clone() } else { theirs.text },
            rest: if rest { now.rest.clone() } else { theirs.rest },
        };
        let changed = if base == now { item.changed } else { before };
        Self { kind, local, uuid: item.id.clone(), version: item.version, base, now, changed, older: item.older }
    }

    fn write(&self, c: &Connection) -> Result<()> {
        c.prepare_cached(
            "INSERT INTO sync_row(kind, local, uuid, version, hash, dirty, changed, older)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(kind, local) DO UPDATE SET uuid = ?3, version = ?4, hash = ?5, dirty = ?6, changed = ?7, older = ?8,
               sent = NULL, gone = 0, closing = 0",
        )?
        .execute(params![
            self.kind,
            self.local,
            self.uuid,
            self.version,
            self.base.write(),
            self.older || self.base != self.now,
            self.changed,
            self.older
        ])?;
        Ok(())
    }
}

/// Who changed a part since the last common state.
fn differs(base: Option<&Parts>, now: &Parts) -> (bool, bool) {
    base.map_or((true, true), |b| (b.text != now.text, b.rest != now.rest))
}

/// The own change of a batch whose answer got lost comes back like a change of somebody else.
fn own(c: &Connection, row: &Row, item: &Item) -> Result<bool> {
    if row.sent.as_deref() != Some(&item.parts()) {
        return Ok(false);
    }
    confirm_one(c, row, item.version)?;
    Ok(true)
}

fn confirm_one(c: &Connection, row: &Row, version: i64) -> Result<()> {
    c.execute(
        "UPDATE sync_row SET version = ?, hash = sent, sent = NULL, older = 0,
           dirty = CASE WHEN dirty = stamp THEN 0 ELSE dirty END
         WHERE kind = ? AND local = ?",
        params![version, row.kind, row.local],
    )?;
    c.execute("DELETE FROM sync_row WHERE kind = ? AND local = ? AND gone AND dirty = 0", params![row.kind, row.local])?;
    Ok(())
}

/// What there is to do for one item.
enum Known {
    /// Nothing, it is done.
    Done,
    New,
    Here(Row),
}

fn look_up(c: &Connection, item: &Item) -> Result<Known> {
    let Some(row) = Row::of(c, &item.id)? else {
        return Ok(if item.data.is_none() { Known::Done } else { Known::New });
    };
    if item.version <= row.version || row.kind != item.kind || own(c, &row, item)? {
        return Ok(Known::Done);
    }
    if row.gone {
        // Deleted here. What was changed elsewhere since then comes back, a second deletion changes nothing.
        let news = item.data.is_some() && row.hash.as_deref() != Some(&item.parts()) && item.kind != "folder";
        if news || item.data.is_none() {
            row.forget(c)?;
            return Ok(if news { Known::New } else { Known::Done });
        }
        c.execute(
            "UPDATE sync_row SET version = ?, label = ? WHERE uuid = ?",
            params![item.version, item.data.as_ref().and_then(|d| d["name"].as_str()), item.id],
        )?;
        return Ok(Known::Done);
    }
    Ok(Known::Here(row))
}

/// Takes over a page of changes. `next` is the version up to which the cloud is known then; the last call of a round also
/// finishes what had to wait for all pages.
fn import(store: &Store, items: Vec<Item>, next: i64, last: bool) -> Result<Outcome> {
    prepare(store)?;
    let items: Vec<Item> = items.into_iter().map(Item::unpack).collect();
    let mut out = Outcome::default();
    let of = |kind: &str| items.iter().filter(|i| i.kind == kind).collect::<Vec<_>>();
    let folders = of("folder");
    if !folders.is_empty() {
        store.write(|c| take_folders(c, &folders, &mut out))?;
    }
    take_games(store, &of("game"), &mut out)?;
    let (books, exercises, settings) = (of("book"), of("exercise"), of("setting"));
    if books.len() + exercises.len() + settings.len() > 0 {
        store.write(|c| {
            take_books(c, &books, &mut out)?;
            take_exercises(c, &exercises, &mut out)?;
            take_settings(c, &settings, &mut out)
        })?;
    }
    // Tables may be new and rows without a UUID.
    prepare(store)?;
    if last {
        finish(store, next, &mut out)?;
    }
    if next != store.read(|c| number(c, "seen"))? {
        store.write(|c| set_meta(c, "seen", &next.to_string()))?;
    }
    Ok(out)
}

/// Puts the layouts of other devices in place, when the program starts.
pub fn start(store: &Store) -> Result<()> {
    settings::start(store)
}

// ---- After the last page ----

fn finish(store: &Store, next: i64, out: &mut Outcome) -> Result<()> {
    let (closing, open, joined) = store.read(|c| {
        let mut q = c.prepare_cached("SELECT local FROM sync_row WHERE kind = 'folder' AND closing AND NOT gone")?;
        let closing: Vec<i64> = q.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let open: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM sync_row WHERE game IS NOT NULL)", [], |r| r.get(0))?;
        Ok((closing, open, number(c, "joined")? == 1))
    })?;
    if !closing.is_empty() || open {
        store.write(|c| {
            for id in closing {
                let used: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM game WHERE collection = ?)", [id], |r| r.get(0))?;
                if used {
                    // Only games that were changed here are left.
                    c.execute(
                        &format!(
                            "UPDATE sync_row SET closing = 0, hash = NULL, dirty = max(dirty, 1), changed = {NOW}
                             WHERE kind = 'folder' AND local = ?"
                        ),
                        [id],
                    )?;
                } else {
                    c.execute("DELETE FROM collection WHERE id = ?", [id])?;
                    c.execute("DELETE FROM sync_row WHERE kind = 'folder' AND local = ?", [id])?;
                    out.changed = true;
                }
            }
            let mut q =
                c.prepare("SELECT r.local, g.local FROM sync_row r JOIN sync_row g ON g.uuid = r.game WHERE NOT g.gone")?;
            let found: Vec<(i64, i64)> = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
            for (exercise, game) in found {
                let kept: (i64, i64) =
                    c.query_row("SELECT dirty, changed FROM sync_row WHERE kind = 'exercise' AND local = ?", [exercise], |r| {
                        Ok((r.get(0)?, r.get(1)?))
                    })?;
                c.execute("UPDATE exercise SET game = ? WHERE id = ?", [game, exercise])?;
                c.execute(
                    "UPDATE sync_row SET game = NULL, dirty = ?, changed = ? WHERE kind = 'exercise' AND local = ?",
                    [kept.0, kept.1, exercise],
                )?;
                out.changed = true;
            }
            Ok(())
        })?;
    }
    if !joined {
        if next > 0 {
            drop_untouched(store, out)?;
        }
        store.write(|c| set_meta(c, "joined", "1"))?;
    }
    Ok(())
}

// ---- Accounts ----

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
struct Status {
    /// The account that the data on this device belongs to.
    user: Option<String>,
    email: Option<String>,
    /// The cloud is known up to here.
    seen: i64,
    /// Changes that the cloud does not have yet.
    pending: i64,
}

fn status(store: &Store) -> Result<Status> {
    // The first repertoire is a change that waits, too.
    if store.read(|c| Ok(c.table_exists(None, "sync_row")? && !watched(c)?))? {
        prepare(store)?;
    }
    store.read(|c| {
        if !c.table_exists(None, "sync_row")? {
            return Ok(Status::default());
        }
        Ok(Status {
            user: meta(c, "user")?,
            email: meta(c, "email")?,
            seen: number(c, "seen")?,
            // The workspace is saved after every move, mostly without anything for other devices.
            pending: c.query_row("SELECT count(*) FROM sync_row WHERE dirty > 0 AND local <> 'workspace'", [], |r| r.get(0))?,
        })
    })
}

/// Everything counts as new again, and the next synchronisation merges it with what the cloud has.
fn forget(store: &Store) -> Result<()> {
    prepare(store)?;
    store.write(|c| {
        c.execute_batch(
            "DELETE FROM sync_row WHERE gone;
             UPDATE sync_row SET version = 0, hash = NULL, sent = NULL, dirty = 1, changed = 0, closing = 0, older = 0;
             DELETE FROM sync_meta WHERE key IN ('seen', 'joined');",
        )?;
        Ok(())
    })
}

/// Removes everything that is synchronised, and all other settings, from this device.
fn wipe(store: &Store) -> Result<()> {
    prepare(store)?;
    store.write(|c| {
        for table in ["position", "game", "collection", "book", "exercise", "training_review", "training_scan"] {
            if c.table_exists(None, table)? {
                c.execute(&format!("DELETE FROM {table}"), [])?;
            }
        }
        c.execute_batch(
            "DELETE FROM setting WHERE key <> 'seeded';
             DELETE FROM sync_row;
             DELETE FROM sync_meta WHERE key <> 'format';
             INSERT INTO collection(name) VALUES ('My games');
             UPDATE sync_row SET changed = 0;",
        )?;
        Ok(())
    })
}

#[derive(Debug, Deserialize)]
struct Account {
    user: String,
    #[serde(default)]
    email: String,
    /// The data of another account may be added to this one.
    #[serde(default)]
    merge: bool,
}

fn join(store: &Store, account: &Account) -> Result<bool> {
    prepare(store)?;
    let known = store.read(|c| meta(c, "user"))?;
    match known {
        Some(known) if known != account.user => {
            if !account.merge {
                return Ok(false);
            }
            forget(store)?;
        }
        _ => {}
    }
    store.write(|c| {
        set_meta(c, "user", &account.user)?;
        set_meta(c, "email", &account.email)
    })?;
    Ok(true)
}

async fn state(State(app): State<App>) -> Reply<Json<Status>> {
    let store = app.inner.mine.clone();
    Ok(Json(blocking(move || status(&store)).await?))
}

async fn link(State(app): State<App>, Json(account): Json<Account>) -> Reply<Json<Status>> {
    let store = app.inner.mine.clone();
    let found = blocking(move || Ok(if join(&store, &account)? { Some(status(&store)?) } else { None })).await?;
    found.map(Json).ok_or_else(|| Failure(StatusCode::CONFLICT, "the data on this device belongs to another account".into()))
}

async fn unlink(State(app): State<App>) -> Reply<StatusCode> {
    let store = app.inner.mine.clone();
    blocking(move || {
        forget(&store)?;
        store.write(|c| Ok(c.execute("DELETE FROM sync_meta WHERE key IN ('user', 'email')", [])?))
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reset(State(app): State<App>) -> Reply<StatusCode> {
    let store = app.inner.mine.clone();
    blocking(move || forget(&store)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn clear(State(app): State<App>) -> Reply<StatusCode> {
    let store = app.inner.mine.clone();
    blocking(move || wipe(&store)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Wanted {
    user: String,
    /// Only what was deleted.
    #[serde(default)]
    gone: bool,
}

async fn changes(State(app): State<App>, Json(body): Json<Wanted>) -> Reply<Json<Vec<Item>>> {
    let store = app.inner.mine.clone();
    let work = move || {
        store.read(|c| check(c, &body.user))?;
        export(&store, body.gone)
    };
    Ok(Json(blocking(work).await?))
}

#[derive(Deserialize)]
struct Pushed {
    user: String,
    ids: Vec<String>,
    last: i64,
    /// Items of the batch that did not fit into the account.
    #[serde(default)]
    refused: Vec<String>,
}

async fn pushed(State(app): State<App>, Json(body): Json<Pushed>) -> Reply<StatusCode> {
    let store = app.inner.mine.clone();
    let work = move || {
        store.read(|c| check(c, &body.user))?;
        release(&store, &body.refused)?;
        confirm(&store, &body.ids, body.last)
    };
    blocking(work).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Pulled {
    user: String,
    items: Vec<Item>,
    next: i64,
    last: bool,
}

async fn apply(State(app): State<App>, Json(body): Json<Pulled>) -> Reply<Json<Outcome>> {
    let store = app.inner.mine.clone();
    let work = move || {
        store.read(|c| check(c, &body.user))?;
        import(&store, body.items, body.next, body.last)
    };
    Ok(Json(blocking(work).await?))
}

#[cfg(test)]
mod tests;
