//! Games travel as PGN. The database reads and writes them itself, so all of this goes through its functions.

use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, types::Value as Sql};

use super::{Item, Known, Outcome, Parts, Settled, content, differs, folders::folder_for, invalid, look_up};
use crate::{
    CLASSICS, chess,
    pgn::{self, Game},
    store::{Result, Store},
};

pub(super) fn parse(text: &str) -> Option<Game> {
    pgn::Games::new(text.as_bytes(), true).next()?.ok()?.ok()
}

/// The same moves, headers and notes, however they are written.
fn same_game(a: &Game, b: &Game) -> bool {
    let texts = |g: &Game| {
        [&g.white, &g.black, &g.result, &g.date, &g.event, &g.site, &g.round, &g.eco, &g.time_control].map(String::clone)
    };
    texts(a) == texts(b)
        && (a.white_elo, a.black_elo) == (b.white_elo, b.black_elo)
        && a.extra == b.extra
        && a.start_fen == b.start_fen
        && a.moves == b.moves
        && a.annotated == b.annotated
}

/// Whether somebody wrote notes; clock times and evaluations come with every game of an online account.
pub(super) fn noted(game: &Game) -> bool {
    let mut text = game.annotated.clone().unwrap_or_default();
    for command in ["[%clk", "[%emt", "[%eval"] {
        while let Some(start) = text.find(command) {
            let end = text[start..].find(']').map_or(text.len(), |n| start + n + 1);
            text.replace_range(start..end, "");
        }
    }
    text.contains(['(', '$']) || text.split('{').skip(1).any(|comment| !comment.trim_start().starts_with('}'))
}

/// The identity with which the store finds duplicates, see `fingerprint` in the crate `lucena-core`.
pub(super) fn fingerprint(g: &Game) -> i64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut add = |bytes: &[u8]| {
        for b in bytes.iter().chain(&[0]) {
            hash = (hash ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3);
        }
    };
    for name in [&g.white, &g.black] {
        add(name.to_lowercase().replace([',', '.', ' '], "").as_bytes());
    }
    add(g.date.as_bytes());
    add(g.result.as_bytes());
    add(g.start_fen.as_deref().unwrap_or_default().as_bytes());
    add(&chess::pack(&g.moves));
    hash.cast_signed()
}

/// A game that is stored here already and will be the one from the cloud.
struct Match<'a> {
    item: &'a Item,
    local: i64,
    game: Game,
    folder: i64,
    text: bool,
    rest: bool,
    before: i64,
}

pub(super) fn take_games(store: &Store, items: &[&Item], out: &mut Outcome) -> Result<()> {
    let mut remove: Vec<(i64, &Item)> = Vec::new();
    let mut fresh: BTreeMap<i64, Vec<(&Item, Game, bool)>> = BTreeMap::new();
    let mut matches: Vec<Match> = Vec::new();
    let mut used = HashSet::new();
    let mut folders: HashMap<&str, (i64, bool)> = HashMap::new();
    // Most pages bring only new games, which need no write here.
    let known = store.read(|c| {
        let mut q = c.prepare_cached("SELECT version FROM sync_row WHERE uuid = ?")?;
        items.iter().map(|i| Ok(q.query_row([&i.id], |r| r.get::<_, i64>(0)).optional()?)).collect::<Result<Vec<_>>>()
    })?;
    let look = |c: &Connection| -> Result<Vec<Known>> {
        let news = items.iter().zip(&known).map(|(item, known)| match known {
            None if item.data.is_some() => Ok(Known::New),
            Some(version) if item.version > *version => look_up(c, item),
            _ => Ok(Known::Done),
        });
        news.collect()
    };
    let write = items.iter().zip(&known).any(|(item, known)| known.is_some_and(|v| item.version > v));
    let states = if write { store.write(look)? } else { store.read(look)? };
    for (item, state) in items.iter().zip(states) {
        let row = match state {
            Known::Done => continue,
            Known::New => None,
            Known::Here(row) => Some(row),
        };
        let Some(data) = &item.data else {
            if let Some(row) = row {
                let mine = content(store, "game", &row.local)?.map(|d| Parts::new(&d));
                if row.touched(mine.as_ref()) {
                    store.write(|c| row.keep(c, item.version))?;
                } else {
                    remove.push((row.id(), item));
                }
            }
            continue;
        };
        let Some(game) = parse(item.text("pgn")) else {
            out.unreadable += 1;
            continue;
        };
        let name = item.text("folder");
        let (folder, named) = match folders.get(name) {
            Some(known) => *known,
            None => *folders.entry(name).or_insert(folder_for(store, name)?),
        };
        let Some(row) = row else {
            match twin(store, &game, folder, &used)? {
                Some((local, text)) => {
                    used.insert(local);
                    matches.push(Match { item, local, game, folder, text, rest: true, before: 0 });
                }
                None => fresh.entry(folder).or_default().push((item, game, named)),
            }
            continue;
        };
        let mine = content(store, "game", &row.local)?.unwrap_or_default();
        let (here, there) = (Parts::new(&mine), Parts::new(data));
        let base = row.base();
        let ((text_here, rest_here), (text_there, rest_there)) = (differs(base.as_ref(), &here), differs(base.as_ref(), &there));
        let same = parse(mine["pgn"].as_str().unwrap_or_default()).is_some_and(|m| same_game(&m, &game));
        if text_here && text_there && !same {
            store.write(|c| row.detach(c))?;
            out.copies += 1;
            fresh.entry(folder).or_default().push((item, game, named));
            continue;
        }
        let rest = rest_there && (!rest_here || item.changed >= row.changed);
        // An equal game only takes over the hash.
        matches.push(Match { item, local: row.id(), game, folder, text: text_there || same, rest, before: row.changed });
    }

    let mut moves: BTreeMap<i64, Vec<i64>> = BTreeMap::new();
    for m in &matches {
        if m.text {
            let stored = parse(&store.pgn(m.local)?);
            if !stored.is_some_and(|s| same_game(&s, &m.game)) {
                store.replace_game(m.local, &m.game)?;
                out.games.push(m.local);
            }
        }
        if m.rest && store.read(|c| place(c, m.local))? != m.folder {
            moves.entry(m.folder).or_default().push(m.local);
        }
    }
    for (folder, ids) in &moves {
        store.move_games(ids, *folder)?;
    }
    let mut arrived = Vec::new();
    for (folder, games) in fresh {
        let before = store.read(newest)?;
        let (items, games): (Vec<_>, Vec<_>) = games.into_iter().map(|(item, game, named)| ((item, named), game)).unzip();
        store.insert(folder, &games, false)?;
        // One after the other they get the numbers after the highest one.
        if store.read(newest)? != before + games.len() as i64 {
            return Err(invalid("the new games were not stored in order"));
        }
        arrived.extend(items.into_iter().zip(before + 1..));
    }
    out.changed |= !out.games.is_empty() || !moves.is_empty() || !arrived.is_empty() || !remove.is_empty();
    if !remove.is_empty() {
        let ids: Vec<i64> = remove.iter().map(|r| r.0).collect();
        store.delete_games(&ids)?;
        out.removed.extend(ids);
    }

    let mut settled = Vec::new();
    for m in matches {
        let local = Sql::Integer(m.local);
        let now = content(store, "game", &local)?.unwrap_or_default();
        settled.push(Settled::new("game", local, m.item, &now, (m.text, m.rest), m.before));
    }
    for ((item, named), local) in arrived {
        let local = Sql::Integer(local);
        let now = content(store, "game", &local)?.unwrap_or_default();
        settled.push(Settled::new("game", local, item, &now, (true, named), 0));
    }
    if settled.is_empty() && remove.is_empty() {
        return Ok(());
    }
    store.write(|c| {
        for (id, _) in &remove {
            c.execute("DELETE FROM sync_row WHERE kind = 'game' AND local = ? AND gone", [id])?;
        }
        settled.iter().try_for_each(|s| s.write(c))
    })
}

fn newest(c: &Connection) -> Result<i64> {
    Ok(c.query_row("SELECT ifnull(max(id), 0) FROM game", [], |r| r.get(0))?)
}

fn place(c: &Connection, game: i64) -> Result<i64> {
    Ok(c.prepare_cached("SELECT collection FROM game WHERE id = ?")?.query_row([game], |r| r.get(0))?)
}

/// The same game, stored here without any other device knowing it: both have imported it. Also says whether its text
/// comes from the cloud. If both have notes, they stay two games.
fn twin(store: &Store, game: &Game, folder: i64, used: &HashSet<i64>) -> Result<Option<(i64, bool)>> {
    let found: Vec<i64> = store.read(|c| {
        let mut q = c.prepare_cached(
            "SELECT g.id FROM game g JOIN sync_row r ON r.kind = 'game' AND r.local = g.id JOIN collection f ON f.id = g.collection
             WHERE g.fingerprint = ?1 AND r.version = 0 AND NOT r.gone AND f.sample = (SELECT sample FROM collection WHERE id = ?2)
             ORDER BY g.collection <> ?2, g.id",
        )?;
        let rows = q.query_map([fingerprint(game), folder], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })?;
    for id in found.into_iter().filter(|id| !used.contains(id)) {
        let Some(mine) = parse(&store.pgn(id)?) else { continue };
        if same_game(&mine, game) {
            return Ok(Some((id, true)));
        }
        match (noted(&mine), noted(game)) {
            (true, true) => {}
            (true, false) => return Ok(Some((id, false))),
            (false, true) => return Ok(Some((id, true))),
            (false, false) => return Ok(Some((id, game.annotated.is_some() || mine.annotated.is_none()))),
        }
    }
    Ok(None)
}

/// An account with data needs nothing of what a new installation starts with: otherwise every new device would bring back
/// the demo games that the user has deleted.
pub(super) fn drop_untouched(store: &Store, out: &mut Outcome) -> Result<()> {
    let folders: Vec<(i64, String, bool)> = store.read(|c| {
        let mut q = c.prepare(
            "SELECT f.id, f.name, f.sample FROM collection f JOIN sync_row r ON r.kind = 'folder' AND r.local = f.id
             WHERE r.version = 0 AND NOT EXISTS(SELECT 1 FROM collection b WHERE b.parent = f.id)",
        )?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })?;
    let demo: Vec<Game> = pgn::Games::new(CLASSICS.as_bytes(), true).filter_map(|g| g.ok()?.ok()).collect();
    for (id, name, sample) in folders {
        let games: Vec<i64> = store.read(|c| {
            let mut q = c.prepare_cached("SELECT id FROM game WHERE collection = ? LIMIT 100")?;
            Ok(q.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
        })?;
        let mut unchanged = if sample { games.len() <= demo.len() } else { games.is_empty() && name == "My games" };
        for game in games.iter().take_while(|_| sample) {
            unchanged = unchanged && parse(&store.pgn(*game)?).is_some_and(|g| demo.iter().any(|d| same_game(d, &g)));
        }
        let last: bool = store.read(|c| Ok(c.query_row("SELECT count(*) = 1 FROM collection", [], |r| r.get(0))?))?;
        if unchanged && !last {
            store.delete_collection(id)?;
            out.changed = true;
            out.removed.extend(games);
        }
    }
    Ok(())
}
