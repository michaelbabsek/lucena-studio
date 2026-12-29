//! Folders. Their names are unique, which decides what is the same folder on two devices.

use rusqlite::{Connection, OptionalExtension, params, types::Value as Sql};

use super::{Item, Known, Outcome, Parts, ROW, Row, Settled, content_in, differs, local_of, look_up, to_row};
use crate::store::{Result, Store};

/// A name that is still free: "Openings", "Openings 2", …
pub(super) fn free(name: &str, limit: usize, taken: impl Fn(&str) -> Result<bool>) -> Result<String> {
    let mut candidate = name.to_owned();
    for n in 2.. {
        if !taken(&candidate)? {
            break;
        }
        let end = format!(" {n}");
        candidate = name.chars().take(limit - end.len()).collect::<String>() + &end;
    }
    Ok(candidate)
}

fn free_folder(c: &Connection, name: &str) -> Result<String> {
    free(name, 80, |n| Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM collection WHERE name = ?)", [n], |r| r.get(0))?))
}

pub(super) fn take_folders(c: &Connection, items: &[&Item], out: &mut Outcome) -> Result<()> {
    let mut settle = Vec::new();
    // Deleted ones first, they may have to give their name to a new one.
    let (gone, live): (Vec<_>, Vec<_>) = items.iter().partition(|i| i.data.is_none());
    for item in gone.into_iter().chain(live) {
        let row = match look_up(c, item)? {
            Known::Done => continue,
            Known::New => None,
            Known::Here(row) => Some(row),
        };
        let Some(data) = &item.data else {
            let Some(row) = row else { continue };
            let mine = content_in(c, "folder", &row.local)?.map(|d| Parts::new(&d));
            if row.touched(mine.as_ref()) {
                row.keep(c, item.version)?;
            } else {
                c.execute("UPDATE sync_row SET closing = 1, version = ? WHERE uuid = ?", params![item.version, item.id])?;
            }
            continue;
        };
        let (name, sample) = (item.text("name").trim(), data["sample"].as_bool().unwrap_or(false));
        if name.is_empty() || name.chars().count() > 80 {
            out.unreadable += 1;
            continue;
        }
        let row = match row {
            // The same name is the same folder, if no other device knows it yet.
            None => c
                .query_row(
                    &format!(
                        "SELECT {ROW} FROM sync_row JOIN collection f ON f.id = local
                         WHERE kind = 'folder' AND version = 0 AND NOT gone AND f.name = ? AND f.sample = ?"
                    ),
                    params![name, sample],
                    to_row,
                )
                .optional()?
                .map(|row| Row { changed: 0, ..row }),
            row => row,
        };
        let theirs = Parts::new(data);
        let take = match &row {
            None => true,
            Some(row) => {
                let mine = Parts::new(&content_in(c, "folder", &row.local)?.unwrap_or_default());
                let base = row.base();
                let (_, here) = differs(base.as_ref(), &mine);
                let (_, there) = differs(base.as_ref(), &theirs);
                there && (!here || item.changed >= row.changed)
            }
        };
        if take {
            let local = row.as_ref().map_or(0, Row::id);
            make_room(c, name, local)?;
            out.changed = true;
            if row.is_some() {
                c.execute("UPDATE collection SET name = ?, sample = ? WHERE id = ?", params![name, sample, local])?;
            } else {
                c.execute("INSERT INTO collection(name, sample) VALUES (?, ?)", params![name, sample])?;
            }
        }
        let local = row.as_ref().map_or_else(|| c.last_insert_rowid(), Row::id);
        // Known from now on, so that the folders below it find it.
        c.execute(
            "UPDATE sync_row SET uuid = ?, label = ?, version = ? WHERE kind = 'folder' AND local = ?",
            params![item.id, name, item.version, local],
        )?;
        settle.push((item, local, take, row.map_or(0, |r| r.changed)));
    }
    for (item, local, take, _) in &settle {
        if !take {
            continue;
        }
        let parent = item.data.as_ref().and_then(|d| d["parent"].as_str());
        let parent = parent.map(|p| local_of(c, "folder", p)).transpose()?.flatten();
        let within = "WITH RECURSIVE up(id) AS (SELECT ?1 UNION SELECT f.parent FROM collection f JOIN up ON f.id = up.id)
           SELECT EXISTS(SELECT 1 FROM up WHERE id = ?2)";
        let circle: bool = c.query_row(within, params![parent, local], |r| r.get(0))?;
        c.execute("UPDATE collection SET parent = ? WHERE id = ?", params![parent.filter(|_| !circle), local])?;
    }
    for (item, local, take, before) in settle {
        let now = content_in(c, "folder", &Sql::Integer(local))?.unwrap_or_default();
        Settled::new("folder", Sql::Integer(local), item, &now, (true, take), before).write(c)?;
    }
    Ok(())
}

/// Another folder with this name gets a number. This is no change by the user: whatever comes from the cloud goes first.
fn make_room(c: &Connection, name: &str, except: i64) -> Result<()> {
    let other: Option<i64> =
        c.query_row("SELECT id FROM collection WHERE name = ? AND id <> ?", params![name, except], |r| r.get(0)).optional()?;
    let Some(other) = other else { return Ok(()) };
    let before = Row::at(c, "folder", &Sql::Integer(other))?.filter(|r| r.dirty > 0).map_or(0, |r| r.changed);
    c.execute("UPDATE collection SET name = ? WHERE id = ?", params![free_folder(c, name)?, other])?;
    c.execute("UPDATE sync_row SET changed = ? WHERE kind = 'folder' AND local = ?", params![before, other])?;
    Ok(())
}

/// Where a game from the cloud goes, and whether that is the folder it names. A folder that was deleted here while
/// somebody put a game into it comes back.
pub(super) fn folder_for(store: &Store, uuid: &str) -> Result<(i64, bool)> {
    let row = store.read(|c| Row::of(c, uuid))?.filter(|r| r.kind == "folder");
    if let Some(row) = row.as_ref().filter(|r| !r.gone) {
        return Ok((row.id(), true));
    }
    store.write(|c| {
        if row.is_none() {
            let any = "SELECT id FROM collection WHERE NOT sample ORDER BY id LIMIT 1";
            if let Some(id) = c.query_row(any, [], |r| r.get(0)).optional()? {
                return Ok((id, false));
            }
        }
        let name = row.as_ref().and_then(|r| r.label.as_deref()).unwrap_or("My games");
        c.execute("INSERT INTO collection(name) VALUES (?)", [free_folder(c, name)?])?;
        let id = c.last_insert_rowid();
        let Some(row) = &row else { return Ok((id, false)) };
        row.forget(c)?;
        c.execute(
            "UPDATE sync_row SET uuid = ?, version = ?, hash = NULL, sent = NULL WHERE kind = 'folder' AND local = ?",
            params![uuid, row.version, id],
        )?;
        Ok((id, true))
    })
}
