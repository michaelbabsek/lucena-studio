//! Earlier versions came with a folder of famous games, "Classics". It goes, unless the user has worked in it.

use serde_json::{Value, json};

use crate::{
    pgn,
    store::{Result, Store},
    sync::{parse, same_game},
};

pub const CLASSICS: &str = include_str!("../demo/classics.pgn");

/// The games in this folder if all of them are as they were supplied; some may be missing.
pub fn supplied(store: &Store, folder: i64) -> Result<Option<Vec<i64>>> {
    let demo: Vec<pgn::Game> = pgn::Games::new(CLASSICS.as_bytes(), true).filter_map(|g| g.ok()?.ok()).collect();
    let games: Vec<i64> = store.read(|c| {
        let mut q = c.prepare_cached("SELECT id FROM game WHERE collection = ? LIMIT 100")?;
        Ok(q.query_map([folder], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    })?;
    if games.len() > demo.len() {
        return Ok(None);
    }
    for game in &games {
        if !parse(&store.pgn(*game)?).is_some_and(|g| demo.iter().any(|d| same_game(d, &g))) {
            return Ok(None);
        }
    }
    Ok(Some(games))
}

/// Deletes the untouched folder at the start of the program.
pub fn remove(store: &Store) -> Result<()> {
    let folders: Vec<i64> = store.read(|c| {
        let mut q =
            c.prepare("SELECT id FROM collection f WHERE sample AND NOT EXISTS(SELECT 1 FROM collection WHERE parent = f.id)")?;
        Ok(q.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    })?;
    for folder in folders {
        let Some(games) = supplied(store, folder)? else { continue };
        // First, because the numbers of deleted games are given out again: a board or a finished search must not
        // take another game for the one that is gone.
        release(store, &games)?;
        store.delete_collection(folder)?;
        if store.collections()?.is_empty() {
            store.create_collection("My games", None)?;
        }
    }
    Ok(())
}

/// Boards that show one of these games become empty; those with unsaved moves keep them as a new game.
fn release(store: &Store, games: &[i64]) -> Result<()> {
    store.write(|c| {
        if c.table_exists(None, "training_scan")? {
            for game in games {
                c.execute("DELETE FROM training_scan WHERE game = ?", [game])?;
            }
        }
        Ok(())
    })?;
    let Some(text) = store.setting("workspace")? else { return Ok(()) };
    let Ok(mut workspace) = serde_json::from_str::<Value>(&text) else { return Ok(()) };
    let mut changed = false;
    for board in workspace["boards"].as_object_mut().into_iter().flat_map(|b| b.values_mut()) {
        let Some(board) = board.as_object_mut() else { continue };
        if !board.get("stored").and_then(Value::as_i64).is_some_and(|id| games.contains(&id)) {
            continue;
        }
        board.remove("stored");
        board.remove("origin");
        if board.get("dirty") != Some(&json!(true)) {
            board.insert("pgn".into(), json!("*"));
            board.insert("path".into(), json!([]));
        }
        changed = true;
    }
    if changed { store.set_setting("workspace", &workspace.to_string()) } else { Ok(()) }
}

/// A new database as earlier versions made it: an empty folder and the famous games.
#[cfg(test)]
pub fn seed_supplied(store: &Store) {
    crate::seed(store).unwrap();
    let folder = store.create_collection("Classics", None).unwrap();
    store.mark_sample(folder).unwrap();
    let games: Vec<_> = pgn::read_all(CLASSICS).into_iter().map(|g| g.unwrap()).collect();
    store.insert(folder, &games, true).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::temp_dir;

    fn old() -> Store {
        let store = Store::open(&temp_dir("classics").join("db.sqlite")).unwrap();
        seed_supplied(&store);
        store
    }
    fn names(store: &Store) -> Vec<String> {
        store.collections().unwrap().into_iter().map(|c| c.name).collect()
    }

    #[test]
    fn a_new_database_has_only_an_empty_folder() {
        let store = Store::open(&temp_dir("classics").join("db.sqlite")).unwrap();
        crate::seed(&store).unwrap();
        remove(&store).unwrap();
        let folders = store.collections().unwrap();
        assert_eq!(folders.iter().map(|f| (f.name.as_str(), f.games)).collect::<Vec<_>>(), [("My games", 0)]);
    }

    #[test]
    fn the_untouched_folder_goes_and_boards_let_go_of_its_games() {
        let store = old();
        let own = pgn::read_all("[White \"Me\"]\n\n1. e4 *\n").remove(0).unwrap();
        let mine = store.create_game(1, &own).unwrap();
        let board = |stored: i64, dirty: bool| {
            json!({ "pgn": "1. d4 *", "path": [0], "flipped": true, "dirty": dirty, "stored": stored,
                    "origin": { "source": "mine", "id": stored } })
        };
        let boards = json!({ "1": board(2, false), "2": board(3, true), "3": board(mine, false) });
        store.set_setting("workspace", &json!({ "theme": "dark", "boards": boards }).to_string()).unwrap();
        store.write(|c| Ok(c.execute_batch(crate::training::TABLES)?)).unwrap();
        store.write(|c| Ok(c.execute("INSERT INTO training_scan VALUES (2, 1), (?, 1)", [mine])?)).unwrap();
        for _ in 0..2 {
            remove(&store).unwrap();
            assert_eq!(names(&store), ["My games"]);
            let now: Value = serde_json::from_str(&store.setting("workspace").unwrap().unwrap()).unwrap();
            assert_eq!(now["theme"], "dark");
            let boards = &now["boards"];
            assert_eq!(boards["1"], json!({ "pgn": "*", "path": [], "flipped": true, "dirty": false }));
            assert_eq!(boards["2"], json!({ "pgn": "1. d4 *", "path": [0], "flipped": true, "dirty": true }));
            assert_eq!(boards["3"], board(mine, false));
            let scanned: i64 = store.read(|c| Ok(c.query_row("SELECT sum(game) FROM training_scan", [], |r| r.get(0))?)).unwrap();
            assert_eq!(scanned, mine);
        }
    }

    #[test]
    fn a_folder_that_the_user_has_worked_in_stays() {
        let own = pgn::read_all("[White \"Me\"]\n\n1. e4 *\n").remove(0).unwrap();
        let added = old();
        added.create_game(2, &own).unwrap();
        let nested = old();
        nested.create_collection("Below", Some(2)).unwrap();
        for store in [added, nested] {
            let before = names(&store);
            remove(&store).unwrap();
            assert_eq!(names(&store), before);
        }
        // Without another folder, there is a new empty one.
        let only = old();
        only.delete_collection(1).unwrap();
        remove(&only).unwrap();
        assert_eq!(names(&only), ["My games"]);
    }
}
