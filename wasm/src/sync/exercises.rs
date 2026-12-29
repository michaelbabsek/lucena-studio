//! Exercises of the training with their reviews.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params, types::Value as Sql};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{Item, Known, Outcome, Parts, ROW, Row, Settled, content_in, differs, local_of, look_up, to_row, uuid_of};
use crate::{chess, store::Result, training};

pub(super) fn exercise_out(c: &Connection, local: &Sql) -> Result<Option<Value>> {
    let mut q = c.prepare_cached(
        "SELECT e.game, e.ply, e.white, e.fen, e.played, e.best, e.loss, e.best_score, e.played_score, e.phase, e.theme, e.box, e.due,
           e.reviews, e.first_day, e.last_day, e.hidden, r.game
         FROM exercise e LEFT JOIN sync_row r ON r.kind = 'exercise' AND r.local = e.id WHERE e.id = ?",
    )?;
    let row = |r: &rusqlite::Row<'_>| {
        let data = json!({
            "ply": r.get::<_, i64>(1)?, "white": r.get::<_, bool>(2)?, "fen": r.get::<_, String>(3)?,
            "played": r.get::<_, u16>(4)?, "best": r.get::<_, u16>(5)?, "loss": r.get::<_, f64>(6)?,
            // As text, so that the numbers in them stay as they are.
            "bestScore": r.get::<_, String>(7)?, "playedScore": r.get::<_, String>(8)?,
            "phase": r.get::<_, String>(9)?, "theme": r.get::<_, String>(10)?, "box": r.get::<_, i64>(11)?,
            "due": r.get::<_, i64>(12)?, "reviews": r.get::<_, i64>(13)?, "firstDay": r.get::<_, Option<i64>>(14)?,
            "lastDay": r.get::<_, Option<i64>>(15)?, "hidden": r.get::<_, bool>(16)?,
        });
        Ok((data, r.get::<_, i64>(0)?, r.get::<_, Option<String>>(17)?))
    };
    let Some((mut data, game, expected)) = q.query_row([local], row).optional()? else { return Ok(None) };
    data["game"] = json!(match expected {
        Some(uuid) => Some(uuid),
        None => uuid_of(c, "game", game)?,
    });
    let mut q = c.prepare_cached("SELECT day, grade FROM training_review WHERE exercise = ? ORDER BY day, grade")?;
    let history = q.query_map([local], |r| Ok(json!([r.get::<_, i64>(0)?, r.get::<_, String>(1)?])))?;
    data["history"] = history.collect::<rusqlite::Result<Vec<_>>>()?.into();
    Ok(Some(data))
}

/// Trained on two devices: the reviews of both count, and the plan of the one that trained last.
fn both_trained(mine: &Value, theirs: &Value) -> Value {
    let progress = |v: &Value| (v["lastDay"].as_i64(), v["reviews"].as_i64());
    let mut out = theirs.clone();
    if progress(mine) > progress(theirs) {
        for key in ["box", "due", "lastDay"] {
            out[key] = mine[key].clone();
        }
    }
    let mut counts: BTreeMap<(i64, String), [usize; 2]> = BTreeMap::new();
    for (i, v) in [mine, theirs].into_iter().enumerate() {
        for entry in v["history"].as_array().into_iter().flatten() {
            let key = (entry[0].as_i64().unwrap_or(0), entry[1].as_str().unwrap_or_default().to_owned());
            counts.entry(key).or_default()[i] += 1;
        }
    }
    let history: Vec<Value> =
        counts.into_iter().flat_map(|((day, grade), n)| std::iter::repeat_n(json!([day, grade]), n[0].max(n[1]))).collect();
    let most = [mine, theirs].into_iter().filter_map(|v| v["reviews"].as_i64()).max().unwrap_or(0);
    out["reviews"] = json!(most.max(history.len() as i64));
    out["history"] = history.into();
    out["firstDay"] = json!([mine, theirs].into_iter().filter_map(|v| v["firstDay"].as_i64()).min());
    out["hidden"] = json!(mine["hidden"] == json!(true) || theirs["hidden"] == json!(true));
    out
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Exercise {
    game: Option<String>,
    ply: i64,
    white: bool,
    fen: String,
    played: u16,
    best: u16,
    loss: f64,
    best_score: String,
    played_score: String,
    phase: String,
    theme: String,
    #[serde(rename = "box")]
    level: u16,
    due: i64,
    reviews: i64,
    first_day: Option<i64>,
    last_day: Option<i64>,
    hidden: bool,
    history: Vec<(i64, String)>,
}

pub(super) fn take_exercises(c: &Connection, items: &[&Item], out: &mut Outcome) -> Result<()> {
    if items.is_empty() {
        return Ok(());
    }
    c.execute_batch(training::TABLES)?;
    for item in items {
        let mut row = match look_up(c, item)? {
            Known::Done => continue,
            Known::New => None,
            Known::Here(row) => Some(row),
        };
        out.changed = true;
        let Some(data) = &item.data else {
            if let Some(row) = row {
                c.execute("DELETE FROM exercise WHERE id = ?", [&row.local])?;
                c.execute("DELETE FROM training_review WHERE exercise = ?", [&row.local])?;
                row.forget(c)?;
            }
            continue;
        };
        let read = |v: &Value| serde_json::from_value::<Exercise>(v.clone()).ok();
        // The number of the position is too long for the numbers of JavaScript, so it does not travel.
        let hash = read(data).and_then(|e| chess::parse_fen(&e.fen).ok().map(|pos| (chess::key(&pos), e.played)));
        let Some((hash, played)) = hash else {
            out.unreadable += 1;
            continue;
        };
        if row.is_none() {
            // The same mistake is the same exercise.
            let sql = format!(
                "SELECT {} FROM exercise e JOIN sync_row r ON r.kind = 'exercise' AND r.local = e.id WHERE e.hash = ? AND e.played = ?",
                ROW.split(", ").map(|n| format!("r.{n}")).collect::<Vec<_>>().join(", ")
            );
            row = c.query_row(&sql, params![hash, played], to_row).optional()?.map(|r| Row { hash: None, ..r });
        }
        let theirs = Parts::new(data);
        let (mut wanted, mut took) = (data.clone(), true);
        if let Some(own) = &row {
            let mine = content_in(c, "exercise", &own.local)?.unwrap_or_default();
            let (now, base) = (Parts::new(&mine), own.base());
            let ((_, here), (_, there)) = (differs(base.as_ref(), &now), differs(base.as_ref(), &theirs));
            if here && now != theirs {
                took = false;
                wanted = if there { both_trained(&mine, data) } else { mine };
            }
        }
        let Some(e) = read(&wanted) else { continue };
        let game = e.game.as_deref().map(|g| local_of(c, "game", g)).transpose()?.flatten();
        let local = row.as_ref().map(|r| r.local.clone()).unwrap_or(Sql::Null);
        // The game of an exercise that is here already stays until the other one has arrived.
        c.execute(
            "INSERT INTO exercise(id, game, ply, white, fen, hash, played, best, loss, best_score, played_score, phase, theme, box, due,
               reviews, first_day, last_day, hidden)
             VALUES (?1, ifnull(?2, 0), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
             ON CONFLICT(id) DO UPDATE SET game = ifnull(?2, game), ply = ?3, white = ?4, fen = ?5, hash = ?6, played = ?7, best = ?8,
               loss = ?9, best_score = ?10, played_score = ?11, phase = ?12, theme = ?13, box = ?14, due = ?15, reviews = ?16,
               first_day = ?17, last_day = ?18, hidden = ?19",
            params![
                local, game, e.ply, e.white, e.fen, hash, e.played, e.best, e.loss, e.best_score, e.played_score, e.phase, e.theme,
                e.level, e.due, e.reviews, e.first_day, e.last_day, e.hidden
            ],
        )?;
        let local = if row.is_some() { local } else { Sql::Integer(c.last_insert_rowid()) };
        c.execute("DELETE FROM training_review WHERE exercise = ?", [&local])?;
        let mut add = c.prepare_cached("INSERT INTO training_review(exercise, day, grade) VALUES (?, ?, ?)")?;
        for (day, grade) in &e.history {
            add.execute(params![local, day, grade])?;
        }
        let expected = e.game.filter(|_| game.is_none());
        c.execute(
            "INSERT INTO sync_row(kind, local, game) VALUES ('exercise', ?1, ?2) ON CONFLICT(kind, local) DO UPDATE SET game = ?2",
            params![local, expected],
        )?;
        let now = content_in(c, "exercise", &local)?.unwrap_or_default();
        Settled::new("exercise", local, item, &now, (true, took), row.map_or(0, |r| r.changed)).write(c)?;
    }
    Ok(())
}
