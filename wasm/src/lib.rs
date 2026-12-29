//! Lucena Studio without its windows: stores games, searches them and has positions evaluated by engines. Runs as
//! WebAssembly in a worker of the page; `browser.rs` is the way in.

// The way in is `browser.rs`; the tests do not need everything that it uses.
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

mod analysis;
mod api;
mod atlas;
mod book;
#[cfg(target_arch = "wasm32")]
mod browser;
mod engine;
mod events;
mod games;
mod level;
mod pitfalls;
mod player;
mod report;
mod rt;
mod sync;
mod training;

use lucena_core::{chess, list, names, pgn, store};
use store::{Store, StoreError};

pub const CLASSICS: &str = include_str!("../demo/classics.pgn");

/// A new database starts with an empty collection for the user and a few annotated classics.
fn seed(store: &Store) -> Result<(), StoreError> {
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
fn forget_answers(store: &Store) -> Result<(), StoreError> {
    if store.read(|c| Ok(c.table_exists(None, "repertoire")?))? {
        store.write(|c| Ok(c.execute_batch("DROP TABLE IF EXISTS repertoire")?))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
