//! Settings. Some of them name folders, whose numbers differ between devices, and of some only a part is synchronised.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, types::Value as Sql};
use serde_json::{Map, Value, json};

use super::{
    Item, Known, Outcome, Parts, Row, SETTINGS, Settled, canonical, content_in, differs, digest, local_of, look_up, meta,
    set_meta, uuid_of,
};
use crate::store::{Result, Store};

/// The part of a setting that means something on other devices, with folders by their UUID.
pub(super) fn setting_out(c: &Connection, key: &str, value: Value) -> Result<Option<Value>> {
    let list = |value: Value| if let Value::Array(list) = value { list } else { Vec::new() };
    let folder = |v: &Value| -> Result<Value> { Ok(json!(v.as_i64().map(|id| uuid_of(c, "folder", id)).transpose()?.flatten())) };
    Ok(Some(match key {
        // Games of other people's accounts are not synchronised, so nothing about them is.
        "accounts" => {
            let mut out = Vec::new();
            for mut account in list(value).into_iter().filter(|a| a["source"].is_null() && a.is_object()) {
                account["collection"] = folder(&account["collection"])?;
                out.push(account);
            }
            out.into()
        }
        "people" => list(value).into_iter().filter_map(|p| members(p, false)).collect(),
        "filters" => {
            let mut out = Vec::new();
            for mut filter in list(value) {
                if filter["source"] == "mine" && !filter["filter"]["collection"].is_null() {
                    filter["filter"]["collection"] = folder(&filter["filter"]["collection"])?;
                }
                out.push(filter);
            }
            out.into()
        }
        "workspace" => {
            let mine = arrangement(&value);
            let waiting = meta(c, "workspace")?.and_then(|t| serde_json::from_str::<Value>(&t).ok());
            match waiting {
                None => mine,
                Some(w) if w["was"] == digest(&mine.to_string()) => w["data"].clone(),
                Some(w) => union("workspace", &mine, &w["data"]),
            }
        }
        _ => value,
    }))
}

/// A person with only the names in (`online`) or outside of the database with the accounts of other people.
fn members(mut person: Value, online: bool) -> Option<Value> {
    let who = person["who"].as_array_mut()?;
    who.retain(|m| (m["source"] == "online") == online);
    (!who.is_empty()).then_some(person)
}

/// Layouts as the user has saved them, without what is on the screen and on the boards.
fn arrangement(workspace: &Value) -> Value {
    let pick = |v: &Value, keys: &[&str]| -> Map<String, Value> {
        keys.iter().filter(|k| !v[**k].is_null()).map(|k| ((*k).to_owned(), v[*k].clone())).collect()
    };
    let mut out = pick(workspace, &["version", "theme", "language"]);
    let layouts = workspace["layouts"].as_array().into_iter().flatten().map(|l| {
        let saved = !l["saved"].is_null();
        Value::Object(pick(l, if saved { &["id", "name", "template", "saved", "base"] } else { &["id", "name", "template"] }))
    });
    out.insert("layouts".into(), layouts.collect());
    canonical(out.into())
}

/// Everything of `first`, and what only `second` has.
fn union(key: &str, first: &Value, second: &Value) -> Value {
    let name = |v: &Value| -> String {
        let text = |k: &str| v[k].as_str().unwrap_or_default().to_lowercase();
        match key {
            "accounts" => format!("{}:{}", text("service"), text("name")),
            "people" => v["who"][0].to_string().to_lowercase(),
            "workspace" => text("id"),
            _ if v.is_object() => text("name"),
            _ => v.to_string().to_lowercase(),
        }
    };
    match (first, second) {
        (Value::Object(a), Value::Object(b)) => {
            let mut out = a.clone();
            for (k, v) in b {
                let merged = match out.get(k) {
                    // Results of an endgame and parts of a layout belong together.
                    Some(known) if known.is_array() || (key == "endgames" && k == "progress") => union(key, known, v),
                    Some(_) => continue,
                    None => v.clone(),
                };
                out.insert(k.clone(), merged);
            }
            out.into()
        }
        (Value::Array(a), Value::Array(b)) => {
            let known: HashSet<String> = a.iter().map(name).collect();
            a.iter().chain(b.iter().filter(|v| !known.contains(&name(v)))).cloned().collect()
        }
        _ => first.clone(),
    }
}

/// Back into the form of this device. `mine` is the value that is stored here.
fn setting_in(c: &Connection, key: &str, value: Value, mine: &Value) -> Result<Value> {
    let folder = |v: &Value| -> Result<Value> {
        Ok(json!(v.as_str().map(|id| local_of(c, "folder", id)).transpose()?.flatten().unwrap_or(0)))
    };
    let own = || mine.as_array().into_iter().flatten().cloned();
    let Value::Array(mut list) = value else { return Ok(value) };
    match key {
        "accounts" => {
            for account in list.iter_mut().filter(|a| a.is_object()) {
                account["collection"] = folder(&account["collection"])?;
            }
            list.extend(own().filter(|a| a["source"] == "online"));
        }
        "people" => {
            // Names that only this device knows stay with their person.
            for person in own() {
                let Some(online) = members(person.clone(), true) else { continue };
                let rest = members(person, false).map(|p| p["who"].clone()).unwrap_or_default();
                let shared =
                    |p: &Value| rest.as_array().into_iter().flatten().any(|m| p["who"].as_array().is_some_and(|w| w.contains(m)));
                match list.iter_mut().find(|p| shared(p)).and_then(|p| p["who"].as_array_mut()) {
                    Some(who) => who.extend(online["who"].as_array().into_iter().flatten().cloned()),
                    None => list.push(online),
                }
            }
        }
        "filters" => {
            for filter in list.iter_mut().filter(|f| f["source"] == "mine" && f["filter"]["collection"].is_string()) {
                filter["filter"]["collection"] = folder(&filter["filter"]["collection"])?;
            }
        }
        _ => {}
    }
    Ok(list.into())
}

pub(super) fn take_settings(c: &Connection, items: &[&Item], out: &mut Outcome) -> Result<()> {
    for item in items {
        let row = match look_up(c, item)? {
            Known::Done => continue,
            Known::New => None,
            Known::Here(row) => Some(row),
        };
        let Some(data) = &item.data else { continue };
        let key = item.text("key");
        // A newer program may know more settings.
        if !SETTINGS.contains(&format!("'{key}'")) || key.contains('\'') {
            continue;
        }
        let local = Sql::Text(key.to_owned());
        let row = match row {
            None => Row::at(c, "setting", &local)?.map(|r| Row { hash: None, ..r }),
            row => row,
        };
        let stored: Option<String> = c.query_row("SELECT value FROM setting WHERE key = ?", [key], |r| r.get(0)).optional()?;
        let raw: Value = stored.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let mine = content_in(c, "setting", &local)?;
        let mut wanted = Some(data["value"].clone());
        let mut took = true;
        if let (Some(row), Some(mine)) = (&row, &mine) {
            let (base, now) = (row.base(), Parts::new(mine));
            let first = base.is_none() && row.version == 0;
            let (_, here) = differs(base.as_ref(), &now);
            let (_, there) = differs(base.as_ref(), &Parts::new(data));
            let later = item.changed >= row.changed;
            if first || (key == "workspace" && here && there) {
                // Both devices have something of their own, which belongs together.
                let (one, other) = if later { (&data["value"], &mine["value"]) } else { (&mine["value"], &data["value"]) };
                wanted = Some(union(key, one, other));
                took = false;
            } else if here && !(there && later) {
                wanted = None;
                took = false;
            }
        }
        if let Some(value) = wanted {
            out.settings.push(key.to_owned());
            if key == "workspace" {
                // The page would overwrite it with what is on the screen. `start` takes it over.
                let was = digest(&arrangement(&raw).to_string());
                set_meta(c, "workspace", &json!({ "data": value, "was": was }).to_string())?;
                c.execute("INSERT OR IGNORE INTO setting VALUES ('workspace', 'null')", [])?;
            } else {
                let value = setting_in(c, key, value, &raw)?.to_string();
                let sql = "INSERT INTO setting VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
                c.execute(sql, [key, &value])?;
            }
        }
        let now = content_in(c, "setting", &local)?.unwrap_or_default();
        Settled::new("setting", local, item, &now, (true, took), row.map_or(0, |r| r.changed)).write(c)?;
    }
    Ok(())
}

/// Puts the layouts of other devices in place. Only before a page has read the workspace: nothing may jump while somebody
/// works.
pub(super) fn start(store: &Store) -> Result<()> {
    let waiting = store.read(|c| if c.table_exists(None, "sync_meta")? { meta(c, "workspace") } else { Ok(None) })?;
    let Some(waiting) = waiting.and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return Ok(()) };
    let mine = store.setting("workspace")?.and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or_default();
    // Without a workspace there was no page yet. Another version of the program may mean something else.
    if !mine.is_object() || mine["version"] != waiting["data"]["version"] {
        return Ok(());
    }
    let now = arrangement(&mine);
    let data = if waiting["was"] == digest(&now.to_string()) {
        waiting["data"].clone()
    } else {
        union("workspace", &now, &waiting["data"])
    };
    let mut next = mine.clone();
    for key in ["theme", "language"] {
        if !data[key].is_null() {
            next[key] = data[key].clone();
        }
    }
    let known: HashMap<String, (&Value, &Value)> = now["layouts"]
        .as_array()
        .into_iter()
        .flatten()
        .zip(mine["layouts"].as_array().into_iter().flatten())
        .map(|(short, whole)| (short["id"].to_string(), (short, whole)))
        .collect();
    let layouts: Vec<Value> = data["layouts"].as_array().into_iter().flatten().cloned().collect();
    if !layouts.is_empty() {
        // One that is the same here keeps its windows as they are on the screen.
        let whole = |l: Value| match known.get(&l["id"].to_string()) {
            Some((short, whole)) if **short == l => (*whole).clone(),
            _ => l,
        };
        next["layouts"] = layouts.into_iter().map(whole).collect();
    }
    store.set_setting("workspace", &next.to_string())?;
    store.write(|c| {
        c.execute("DELETE FROM sync_meta WHERE key = 'workspace'", [])?;
        Ok(())
    })
}
