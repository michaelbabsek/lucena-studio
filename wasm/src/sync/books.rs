//! Repertoires.

use rusqlite::{Connection, params, types::Value as Sql};

use super::{Item, Known, Outcome, Parts, ROW, Row, Settled, content_in, differs, folders::free, look_up, to_row};
use crate::{book, store::Result};

pub(super) fn take_books(c: &Connection, items: &[&Item], out: &mut Outcome) -> Result<()> {
    if items.is_empty() {
        return Ok(());
    }
    c.execute_batch(book::TABLE)?;
    for item in items {
        let mut row = match look_up(c, item)? {
            Known::Done => continue,
            Known::New => None,
            Known::Here(row) => Some(row),
        };
        out.books = true;
        let Some(data) = &item.data else {
            if let Some(row) = row {
                let mine = content_in(c, "book", &row.local)?.map(|d| Parts::new(&d));
                if row.touched(mine.as_ref()) {
                    row.keep(c, item.version)?;
                } else {
                    c.execute("DELETE FROM book WHERE id = ?", [&row.local])?;
                    row.forget(c)?;
                }
            }
            continue;
        };
        let (name, side, text) = (item.text("name"), item.text("side"), item.text("pgn"));
        if name.is_empty() || !matches!(side, "white" | "black") {
            out.unreadable += 1;
            continue;
        }
        let theirs = Parts::new(data);
        if row.is_none() {
            // Both devices have imported the same one.
            let sql = format!("SELECT {ROW} FROM sync_row WHERE kind = 'book' AND version = 0 AND NOT gone");
            for own in c.prepare(&sql)?.query_map([], to_row)?.collect::<rusqlite::Result<Vec<_>>>()? {
                let mine = content_in(c, "book", &own.local)?.unwrap_or_default();
                if mine["side"] == data["side"] && Parts::new(&mine).text == theirs.text {
                    row = Some(Row { changed: 0, ..own });
                    break;
                }
            }
        }
        let mut took = (true, true);
        if let Some(own) = &row {
            let mine = Parts::new(&content_in(c, "book", &own.local)?.unwrap_or_default());
            let base = own.base();
            let ((text_here, rest_here), (text_there, rest_there)) =
                (differs(base.as_ref(), &mine), differs(base.as_ref(), &theirs));
            if text_here && text_there && mine.text != theirs.text {
                let taken = |n: &str| Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM book WHERE name = ?)", [n], |r| r.get(0))?);
                let old: String = c.query_row("SELECT name FROM book WHERE id = ?", [&own.local], |r| r.get(0))?;
                let copy = free(&old, 80, taken)?;
                c.execute("UPDATE book SET name = ?, revision = revision + 1 WHERE id = ?", params![copy, own.local])?;
                own.detach(c)?;
                out.copies += 1;
                row = None;
            } else {
                took = (text_there, rest_there && (!rest_here || item.changed >= own.changed));
            }
        }
        let (local, before) = match &row {
            None => {
                c.execute("INSERT INTO book(name, side, pgn) VALUES (?, ?, ?)", [name, side, text])?;
                (Sql::Integer(c.last_insert_rowid()), 0)
            }
            Some(row) => {
                c.execute(
                    "UPDATE book SET name = iif(?1, ?2, name), side = iif(?1, ?3, side), pgn = iif(?4, ?5, pgn), revision = revision + 1
                     WHERE id = ?6 AND (?1 OR ?4)",
                    params![took.1, name, side, took.0, text, row.local],
                )?;
                (row.local.clone(), row.changed)
            }
        };
        let now = content_in(c, "book", &local)?.unwrap_or_default();
        Settled::new("book", local, item, &now, took, before).write(c)?;
    }
    Ok(())
}
