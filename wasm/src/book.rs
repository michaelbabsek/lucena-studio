//! The user's opening repertoires. Each one is a tree of moves for one colour, stored as the PGN that the page writes.

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{
    api::{App, Failure, Reply, bad, blocking},
    store::{Result, Store, StoreError},
};

pub const TABLE: &str = "CREATE TABLE IF NOT EXISTS book(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, side TEXT NOT NULL CHECK(side IN ('white', 'black')), pgn TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1) STRICT";

/// Bought courses with many comments reach several megabytes.
const MAX_BODY: usize = 64 * 1024 * 1024;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/books", get(list).post(create))
        .route("/books/{id}", get(one).put(change).delete(remove))
        .layer(DefaultBodyLimit::max(MAX_BODY))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    White,
    Black,
}

impl Side {
    fn name(self) -> &'static str {
        match self {
            Self::White => "white",
            Self::Black => "black",
        }
    }
}

#[derive(Debug, Serialize)]
struct Book {
    id: i64,
    name: String,
    side: String,
    revision: i64,
    /// Left out in the list.
    #[serde(skip_serializing_if = "Option::is_none")]
    pgn: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Body {
    name: String,
    side: Side,
    pgn: String,
    /// The revision that the change is based on; a new repertoire has none.
    revision: Option<i64>,
}

impl Body {
    fn name(&self) -> Result<&str> {
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
            return Err(StoreError::Invalid("the name needs 1 to 80 characters".into()));
        }
        Ok(name)
    }
}

fn prepared(c: &Connection) -> Result<bool> {
    Ok(c.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'book'", [], |_| Ok(())).optional()?.is_some())
}

fn all(store: &Store) -> Result<Vec<Book>> {
    store.read(|c| {
        if !prepared(c)? {
            return Ok(Vec::new());
        }
        let mut q = c.prepare_cached("SELECT id, name, side, revision FROM book ORDER BY name COLLATE NOCASE, id")?;
        let rows =
            q.query_map([], |r| Ok(Book { id: r.get(0)?, name: r.get(1)?, side: r.get(2)?, revision: r.get(3)?, pgn: None }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })
}

fn load(store: &Store, id: i64) -> Result<Book> {
    store.read(|c| {
        if !prepared(c)? {
            return Err(StoreError::NotFound);
        }
        let mut q = c.prepare_cached("SELECT id, name, side, revision, pgn FROM book WHERE id = ?")?;
        let found = q
            .query_row([id], |r| {
                Ok(Book { id: r.get(0)?, name: r.get(1)?, side: r.get(2)?, revision: r.get(3)?, pgn: r.get(4)? })
            })
            .optional()?;
        found.ok_or(StoreError::NotFound)
    })
}

fn insert(store: &Store, body: &Body) -> Result<i64> {
    let name = body.name()?;
    store.write(|c| {
        c.execute_batch(TABLE)?;
        c.execute("INSERT INTO book(name, side, pgn) VALUES (?, ?, ?)", params![name, body.side.name(), body.pgn])?;
        Ok(c.last_insert_rowid())
    })
}

/// The new revision, or nothing if the repertoire has changed since the one that the change is based on.
fn update(store: &Store, id: i64, body: &Body) -> Result<Option<i64>> {
    let name = body.name()?;
    load(store, id)?;
    store.write(|c| {
        let changed = c.execute(
            "UPDATE book SET name = ?, side = ?, pgn = ?, revision = revision + 1 WHERE id = ? AND revision = ?",
            params![name, body.side.name(), body.pgn, id, body.revision],
        )?;
        if changed == 0 {
            return Ok(None);
        }
        Ok(Some(c.query_row("SELECT revision FROM book WHERE id = ?", [id], |r| r.get(0))?))
    })
}

fn delete(store: &Store, id: i64) -> Result<()> {
    load(store, id)?;
    store.write(|c| {
        c.execute("DELETE FROM book WHERE id = ?", [id])?;
        Ok(())
    })
}

async fn list(State(app): State<App>) -> Reply<impl IntoResponse> {
    let store = app.store("mine")?;
    Ok(Json(blocking(move || all(&store)).await?))
}

async fn one(State(app): State<App>, Path(id): Path<i64>) -> Reply<impl IntoResponse> {
    let store = app.store("mine")?;
    Ok(Json(blocking(move || load(&store, id)).await?))
}

async fn create(State(app): State<App>, Json(body): Json<Body>) -> Reply<impl IntoResponse> {
    let store = app.store("mine")?;
    let id = blocking(move || insert(&store, &body)).await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

async fn change(State(app): State<App>, Path(id): Path<i64>, Json(body): Json<Body>) -> Reply<impl IntoResponse> {
    if body.revision.is_none() {
        return Err(bad("revision is missing"));
    }
    let store = app.store("mine")?;
    let revision = blocking(move || update(&store, id, &body)).await?;
    let revision =
        revision.ok_or_else(|| Failure(StatusCode::CONFLICT, "the repertoire was changed in another window".into()))?;
    Ok(Json(json!({ "revision": revision })))
}

async fn remove(State(app): State<App>, Path(id): Path<i64>) -> Reply<StatusCode> {
    let store = app.store("mine")?;
    blocking(move || delete(&store, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::temp_dir;

    fn body(name: &str, pgn: &str, revision: Option<i64>) -> Body {
        Body { name: name.into(), side: Side::Black, pgn: pgn.into(), revision }
    }

    #[test]
    fn keeps_repertoires_and_refuses_stale_changes() {
        let store = Store::open(&temp_dir("book").join("db.sqlite")).unwrap();
        assert!(all(&store).unwrap().is_empty());
        assert!(matches!(load(&store, 1), Err(StoreError::NotFound)));
        assert!(insert(&store, &body(" ", "*", None)).is_err());

        let id = insert(&store, &body(" Najdorf ", "1. e4 c5 *", None)).unwrap();
        let first = load(&store, id).unwrap();
        assert_eq!((first.name.as_str(), first.side.as_str(), first.revision), ("Najdorf", "black", 1));

        assert_eq!(update(&store, id, &body("Sicilian", "1. e4 c5 2. Nf3 d6 *", Some(1))).unwrap(), Some(2));
        // Another window still has the first revision.
        assert_eq!(update(&store, id, &body("Najdorf", "*", Some(1))).unwrap(), None);
        let now = load(&store, id).unwrap();
        assert_eq!((now.name.as_str(), now.pgn.as_deref()), ("Sicilian", Some("1. e4 c5 2. Nf3 d6 *")));

        delete(&store, id).unwrap();
        assert!(matches!(delete(&store, id), Err(StoreError::NotFound)));
    }
}
