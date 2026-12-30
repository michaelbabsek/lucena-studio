use std::collections::{BTreeMap, HashMap, HashSet};

use super::{
    games::{fingerprint, noted, parse},
    *,
};
use crate::{
    book, chess,
    classics::CLASSICS,
    pgn::{self, Game},
    store::{Filter, Sort, temp_dir},
    training,
};

/// The table in the cloud with its two functions, see supabase/migrations.
#[derive(Default)]
struct Cloud {
    version: i64,
    items: BTreeMap<String, Item>,
    page: usize,
}

impl Cloud {
    fn new() -> Self {
        Self { page: 500, ..Self::default() }
    }

    fn push(&mut self, seen: i64, items: &[Item]) -> Option<i64> {
        if seen != self.version {
            return None;
        }
        for item in items {
            self.version += 1;
            // The page reads and writes the JSON on the way.
            let text = serde_json::to_string(&Item { version: self.version, ..item.clone() }).unwrap();
            let there: Value = canonical(serde_json::from_str(&text).unwrap());
            self.items.insert(item.id.clone(), serde_json::from_value(there).unwrap());
        }
        Some(self.version)
    }

    fn pull(&self, seen: i64) -> (Vec<Item>, i64) {
        let mut news: Vec<_> = self.items.values().filter(|i| i.version > seen).cloned().collect();
        news.sort_by_key(|i| i.version);
        let next = news.iter().take(self.page).next_back().map_or(seen, |i| i.version);
        let page = news.into_iter().enumerate().filter(|(n, i)| *n < self.page || i.kind == "folder").map(|(_, i)| i);
        (page.collect(), next)
    }

    fn live(&self, kind: &str) -> usize {
        self.items.values().filter(|i| i.kind == kind && !i.deleted).count()
    }
}

struct Device(Store);

impl Device {
    /// As after the first start of the program.
    fn new() -> Self {
        let store = Store::open(&temp_dir("sync").join("db.sqlite")).unwrap();
        crate::classics::seed_supplied(&store);
        assert!(join(&store, &Account { user: "u".into(), email: String::new(), merge: false }).unwrap());
        Self(store)
    }

    /// Without the demo games.
    fn bare() -> Self {
        let device = Self::new();
        let demo = device.folder("Classics");
        device.0.delete_collection(demo).unwrap();
        device
    }

    fn pull(&self, cloud: &Cloud) -> Outcome {
        let mut sum = Outcome::default();
        loop {
            let seen = status(&self.0).unwrap().seen;
            let (items, next) = cloud.pull(seen);
            let last = next == cloud.version;
            let out = import(&self.0, items, next, last).unwrap();
            sum.copies += out.copies;
            sum.unreadable += out.unreadable;
            sum.changed |= out.changed;
            sum.games.extend(out.games);
            sum.removed.extend(out.removed);
            sum.settings.extend(out.settings);
            if last {
                return sum;
            }
        }
    }

    fn sync(&self, cloud: &mut Cloud) -> Outcome {
        let out = self.pull(cloud);
        loop {
            let items = export(&self.0, false).unwrap();
            if items.is_empty() {
                assert_eq!(status(&self.0).unwrap().pending, 0);
                return out;
            }
            let last = cloud.push(status(&self.0).unwrap().seen, &items).expect("knows everything");
            confirm(&self.0, &items.iter().map(|i| i.id.clone()).collect::<Vec<_>>(), last).unwrap();
        }
    }

    fn folder(&self, name: &str) -> i64 {
        self.0.collections().unwrap().into_iter().find(|f| f.name == name).unwrap_or_else(|| panic!("no folder {name}")).id
    }

    fn folders(&self) -> Vec<String> {
        let mut names: Vec<_> = self.0.collections().unwrap().into_iter().map(|f| f.name).collect();
        names.sort();
        names
    }

    fn add(&self, folder: &str, pgn: &str) -> i64 {
        self.0.create_game(self.folder(folder), &parse(pgn).unwrap()).unwrap()
    }

    fn write(&self, id: i64, pgn: &str) {
        self.0.replace_game(id, &parse(pgn).unwrap()).unwrap();
    }

    /// Folder and text of all games, in an order that does not depend on the device.
    fn games(&self) -> Vec<(String, String)> {
        let folders: HashMap<i64, String> = self.0.collections().unwrap().into_iter().map(|f| (f.id, f.name)).collect();
        let ids: Vec<(i64, i64)> = self
            .0
            .read(|c| {
                let mut q = c.prepare("SELECT id, collection FROM game")?;
                Ok(q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
            })
            .unwrap();
        let mut out: Vec<_> = ids.iter().map(|(id, f)| (folders[f].clone(), self.0.pgn(*id).unwrap())).collect();
        out.sort();
        out
    }

    fn sql(&self, sql: &str) {
        self.0.write(|c| Ok(c.execute_batch(sql)?)).unwrap();
    }

    fn text(&self, sql: &str) -> String {
        self.0.read(|c| Ok(c.query_row(sql, [], |r| r.get::<_, Option<String>>(0))?)).unwrap().unwrap_or_default()
    }

    fn book(&self, name: &str, pgn: &str) {
        self.sql(book::TABLE);
        self.0.write(|c| Ok(c.execute("INSERT INTO book(name, side, pgn) VALUES (?, 'white', ?)", [name, pgn])?)).unwrap();
    }

    fn books(&self) -> String {
        self.text("SELECT group_concat(name || '=' || pgn, '; ') FROM (SELECT * FROM book ORDER BY name)")
    }

    fn set(&self, key: &str, value: &Value) {
        self.0.set_setting(key, &value.to_string()).unwrap();
        // Two changes in the same millisecond are none of a user.
        std::thread::sleep(std::time::Duration::from_millis(3));
    }

    fn setting(&self, key: &str) -> Value {
        self.0.setting(key).unwrap().map(|t| serde_json::from_str(&t).unwrap()).unwrap_or_default()
    }
}

fn game(white: &str, moves: &str) -> String {
    format!("[White \"{white}\"]\n[Black \"Somebody\"]\n[Date \"2026.01.02\"]\n[Result \"1-0\"]\n\n{moves} 1-0\n")
}

/// Both devices synchronise until nothing is left to do, and then have the same.
fn settle(cloud: &mut Cloud, a: &Device, b: &Device) {
    for _ in 0..2 {
        a.sync(cloud);
        b.sync(cloud);
    }
    let version = cloud.version;
    let (x, y) = (a.sync(cloud), b.sync(cloud));
    assert!(!x.changed && !y.changed && cloud.version == version, "it never comes to rest");
    assert_eq!(a.games(), b.games());
    assert_eq!(a.folders(), b.folders());
    for device in [a, b] {
        // The search by position and the duplicates still work.
        let positions = "SELECT count(*) FROM position WHERE game NOT IN (SELECT id FROM game)";
        assert_eq!(device.0.read(|c| Ok(c.query_row(positions, [], |r| r.get::<_, i64>(0))?)).unwrap(), 0);
    }
}

#[test]
fn the_identity_of_a_game_is_that_of_the_store() {
    let device = Device::new();
    let ids = device.0.listed(&Filter { collection: Some(device.folder("Classics")), ..Filter::default() }, Sort::Date, false);
    let ids: Vec<i64> = ids.unwrap().hits.iter().map(|h| h.id).collect();
    assert!(!ids.is_empty());
    for id in ids {
        let stored: i64 =
            device.0.read(|c| Ok(c.query_row("SELECT fingerprint FROM game WHERE id = ?", [id], |r| r.get(0))?)).unwrap();
        let text = device.0.pgn(id).unwrap();
        let game = parse(&text).unwrap();
        assert_eq!(fingerprint(&game), stored);
        // Written and read again it stays the same: otherwise devices would never agree.
        let folder = device.folder("My games");
        let again = device.0.create_game(folder, &game).unwrap();
        assert_eq!(device.0.pgn(again).unwrap(), text);
    }
}

#[test]
fn everything_reaches_the_other_device() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::new());
    let top = a.0.create_collection("Openings", None).unwrap();
    a.0.create_collection("Sicilian", Some(top)).unwrap();
    let id = a.add("Sicilian", &game("Anna", "1. e4 { best by test } c5"));
    a.book("Najdorf", "1. e4 c5 *");
    a.set("player", &json!(["Anna"]));
    settle(&mut cloud, &a, &b);
    assert_eq!(b.folders(), ["My games", "Openings", "Sicilian"], "the untouched demo games are gone as well");
    let folders = b.0.collections().unwrap();
    let sicilian = folders.iter().find(|f| f.name == "Sicilian").unwrap();
    assert_eq!(sicilian.parent, Some(b.folder("Openings")));
    assert_eq!(b.games(), [("Sicilian".to_owned(), a.0.pgn(id).unwrap())]);
    assert_eq!(b.books(), "Najdorf=1. e4 c5 *");
    assert_eq!(b.setting("player"), json!(["Anna"]));

    // Changes, moves and deletions follow, in both directions.
    let there = b.0.ids(&Filter::default()).unwrap()[0];
    b.write(there, &game("Anna", "1. e4 c5 2. Nf3"));
    b.0.move_games(&[there], b.folder("Openings")).unwrap();
    b.0.delete_collection(b.folder("Sicilian")).unwrap();
    b.sql("DELETE FROM book");
    let out = {
        b.sync(&mut cloud);
        a.sync(&mut cloud)
    };
    assert_eq!(out.games, [id], "the boards that show it have to know");
    settle(&mut cloud, &a, &b);
    assert!(a.0.pgn(id).unwrap().contains("2. Nf3"));
    assert_eq!(a.games()[0].0, "Openings");
    assert_eq!((a.folders(), a.books()), (vec!["My games".to_owned(), "Openings".to_owned()], String::new()));
    a.0.delete_games(&[id]).unwrap();
    settle(&mut cloud, &a, &b);
    assert!(b.games().is_empty());
    assert!(cloud.items.values().filter(|i| i.deleted).all(|i| i.data.is_none()));
}

#[test]
fn imports_from_before_the_first_time_are_no_doubles() {
    let (mut cloud, a, b) = (Cloud::new(), Device::new(), Device::new());
    let clocks = "1. d4 { [%clk 0:03:00] } d5 { [%clk 0:02:59] }";
    for (device, folder, moves) in [(&a, "My games", "1. d4 d5"), (&b, "Prep", clocks)] {
        if folder == "Prep" {
            device.0.create_collection(folder, None).unwrap();
        }
        device.add("My games", &game("Anna", "1. e4 e5"));
        device.add(folder, &game("Berta", moves));
    }
    b.add("My games", &game("Only here", "1. c4"));
    // Notes of one side win over none, notes of both stay.
    a.add("My games", &game("Noted", "1. f4 { bold } e5"));
    b.add("My games", &game("Noted", "1. f4 e5"));
    a.add("My games", &game("Twice", "1. b3 { mine } e5"));
    b.add("My games", &game("Twice", "1. b3 { other } e5"));
    a.book("Same", "1. e4 *");
    b.book("Same", "1. e4 *");
    settle(&mut cloud, &a, &b);
    let classics = a.games().iter().filter(|g| g.0 == "Classics").count();
    assert_eq!(classics, parse_all(CLASSICS));
    let own: Vec<_> = a.games().into_iter().filter(|g| g.0 != "Classics").collect();
    let count = |name: &str| own.iter().filter(|g| g.1.contains(&format!("\"{name}\""))).count();
    assert_eq!(["Anna", "Berta", "Only here", "Noted", "Twice"].map(count), [1, 1, 1, 1, 2]);
    assert!(own.iter().any(|g| g.1.contains("bold")));
    assert!(own.iter().any(|g| g.1.contains("%clk 0:02:59")), "clock times are not lost");
    assert_eq!(a.books(), "Same=1. e4 *");
    assert_eq!(b.books(), "Same=1. e4 *");
}

fn parse_all(text: &str) -> usize {
    pgn::Games::new(text.as_bytes(), true).count()
}

#[test]
fn changes_on_both_devices_stay_as_two_games() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    let id = a.add("My games", &game("Anna", "1. e4 e5"));
    a.book("White", "1. e4 *");
    settle(&mut cloud, &a, &b);
    let there = b.0.ids(&Filter::default()).unwrap()[0];
    a.write(id, &game("Anna", "1. e4 { from a } e5"));
    b.write(there, &game("Anna", "1. e4 { from b } e5"));
    a.sql("UPDATE book SET pgn = '1. e4 e5 *'");
    b.sql("UPDATE book SET pgn = '1. e4 c5 *'");
    a.sync(&mut cloud);
    let out = b.sync(&mut cloud);
    assert_eq!(out.copies, 2);
    assert!(b.0.pgn(there).unwrap().contains("from b"), "an open board still belongs to its own version");
    settle(&mut cloud, &a, &b);
    let texts = a.games();
    assert_eq!(texts.len(), 2);
    assert!(texts.iter().any(|g| g.1.contains("from a")) && texts.iter().any(|g| g.1.contains("from b")));
    assert_eq!(a.books(), "White=1. e4 e5 *; White 2=1. e4 c5 *");
    assert_eq!(b.books(), a.books());

    // The same change on both is no conflict, neither are a move here and a note there.
    let same = game("Anna", "1. e4 { from a } e5 2. Nf3");
    let find = |d: &Device, what: &str| {
        d.0.ids(&Filter::default()).unwrap().into_iter().find(|id| d.0.pgn(*id).unwrap().contains(what)).unwrap()
    };
    for device in [&a, &b] {
        device.write(find(device, "from a"), &same);
    }
    a.0.create_collection("Moved", None).unwrap();
    a.0.move_games(&[find(&a, "from b")], a.folder("Moved")).unwrap();
    b.write(find(&b, "from b"), &game("Anna", "1. e4 { from b } e5 2. f4"));
    settle(&mut cloud, &a, &b);
    assert_eq!(a.games().len(), 2);
    assert!(a.games().iter().any(|g| g.0 == "Moved" && g.1.contains("2. f4")));
}

#[test]
fn deletions_never_take_what_was_changed_elsewhere() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    a.0.create_collection("Prep", None).unwrap();
    for name in ["Changed", "Untouched"] {
        a.add("Prep", &game(name, "1. e4 e5"));
    }
    settle(&mut cloud, &a, &b);
    // Deleted here, changed there.
    a.0.delete_collection(a.folder("Prep")).unwrap();
    let ids = b.0.ids(&Filter::default()).unwrap();
    let changed = ids.into_iter().find(|id| b.0.pgn(*id).unwrap().contains("Changed")).unwrap();
    b.write(changed, &game("Changed", "1. e4 { new } e5"));
    settle(&mut cloud, &a, &b);
    assert_eq!(a.folders(), ["My games", "Prep"]);
    assert_eq!(a.games().len(), 1);
    // The other way round: the change is in the cloud first.
    let id = a.0.ids(&Filter::default()).unwrap()[0];
    a.write(id, &game("Changed", "1. e4 { newer } e5"));
    a.add("Prep", &game("Fresh", "1. d4"));
    b.0.delete_collection(b.folder("Prep")).unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(b.games().len(), 2);
    assert!(b.games().iter().all(|g| g.0 == "Prep"), "the folder comes back with them");
    // Deleted on both.
    for device in [&a, &b] {
        device.0.delete_collection(device.folder("Prep")).unwrap();
    }
    settle(&mut cloud, &a, &b);
    assert!(a.games().is_empty() && cloud.live("game") == 0);
}

#[test]
fn numbers_of_deleted_games_are_used_again() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    a.add("My games", &game("First", "1. e4"));
    settle(&mut cloud, &a, &b);
    // On b the new game from the cloud gets the number of the one that was just deleted there.
    a.add("My games", &game("Second", "1. d4"));
    a.sync(&mut cloud);
    b.0.delete_games(&b.0.ids(&Filter::default()).unwrap()).unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(a.games().len(), 1);
    assert!(a.games()[0].1.contains("Second"));
    // And without a synchronisation in between.
    let id = b.0.ids(&Filter::default()).unwrap()[0];
    b.0.delete_games(&[id]).unwrap();
    assert_eq!(b.add("My games", &game("Third", "1. c4")), id);
    settle(&mut cloud, &a, &b);
    assert!(a.games().len() == 1 && a.games()[0].1.contains("Third"));
}

#[test]
fn folders_with_one_name_and_circles() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    for name in ["One", "Two"] {
        a.0.create_collection(name, None).unwrap();
    }
    settle(&mut cloud, &a, &b);
    // Names change places.
    let (one, two) = (a.folder("One"), a.folder("Two"));
    a.add("One", &game("In one", "1. e4"));
    a.0.rename_collection(one, "x").unwrap();
    a.0.rename_collection(two, "One").unwrap();
    a.0.rename_collection(one, "Two").unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(b.folders(), ["My games", "One", "Two"]);
    assert_eq!(b.games()[0].0, "Two");
    // The same new name for two known folders: both stay.
    a.0.rename_collection(one, "Same").unwrap();
    b.0.rename_collection(b.folder("One"), "Same").unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(a.folders(), ["My games", "Same", "Same 2"]);
    // Created on both: one folder.
    for device in [&a, &b] {
        device.0.create_collection("New", None).unwrap();
        device.add("New", &game("Both", "1. b4"));
    }
    settle(&mut cloud, &a, &b);
    assert_eq!(a.folders(), ["My games", "New", "Same", "Same 2"]);
    assert_eq!(a.games().iter().filter(|g| g.0 == "New").count(), 1);
    // Put into each other at the same time.
    let into = |d: &Device, child: &str, parent: &str| {
        d.sql(&format!("UPDATE collection SET parent = {} WHERE id = {}", d.folder(parent), d.folder(child)));
    };
    into(&a, "New", "Same");
    into(&b, "Same", "New");
    settle(&mut cloud, &a, &b);
    let parents = |d: &Device| d.0.collections().unwrap().iter().filter(|f| f.parent.is_some()).count();
    assert_eq!((parents(&a), parents(&b)), (1, 1));
}

#[test]
fn lost_answers_and_repeated_pages_change_nothing() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    let id = a.add("My games", &game("Anna", "1. e4 e5"));
    a.pull(&cloud);
    // The cloud has stored the batch, but the answer is lost, and the game is changed meanwhile.
    let items = export(&a.0, false).unwrap();
    assert!(cloud.push(0, &items).is_some());
    a.write(id, &game("Anna", "1. e4 { later } e5"));
    assert!(cloud.push(0, &items).is_none(), "a device that does not know everything cannot write");
    let gone = a.add("My games", &game("Gone", "1. a4"));
    assert_eq!(a.sync(&mut cloud).copies, 0);
    b.sync(&mut cloud);
    assert_eq!(b.games().len(), 2);
    // A deleted game does not return either.
    a.write(gone, &game("Gone", "1. a4 a5"));
    let seen = status(&a.0).unwrap().seen;
    cloud.push(seen, &export(&a.0, false).unwrap()).unwrap();
    a.0.delete_games(&[gone]).unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(b.games().len(), 1);
    let (all, next) = cloud.pull(0);
    let before = b.games();
    let out = import(&b.0, all, next, true).unwrap();
    assert!(!out.changed && out.copies == 0);
    assert_eq!((b.games(), export(&b.0, false).unwrap().len()), (before, 0));
}

#[test]
fn changes_during_a_transfer_are_sent_later() {
    let (mut cloud, a) = (Cloud::new(), Device::bare());
    let id = a.add("My games", &game("Anna", "1. e4 e5"));
    let items = export(&a.0, false).unwrap();
    let last = cloud.push(0, &items).unwrap();
    a.write(id, &game("Anna", "1. e4 e5 2. Nc3"));
    confirm(&a.0, &items.iter().map(|i| i.id.clone()).collect::<Vec<_>>(), last).unwrap();
    assert_eq!(status(&a.0).unwrap().pending, 1);
    a.sync(&mut cloud);
    assert_eq!(cloud.live("game"), 1);
    assert!(cloud.items.values().any(|i| i.clone().unpack().text("pgn").contains("2. Nc3")));
}

#[test]
fn the_first_repertoire_waits_like_every_other_change() {
    let (mut cloud, a) = (Cloud::new(), Device::bare());
    a.0.write(|c| Ok(c.execute_batch("DROP TABLE IF EXISTS book")?)).unwrap();
    a.sync(&mut cloud);
    assert_eq!(status(&a.0).unwrap().pending, 0);
    a.0.write(|c| Ok(c.execute_batch(crate::book::TABLE)?)).unwrap();
    a.book("Najdorf", "1. e4 c5 *");
    assert_eq!(status(&a.0).unwrap().pending, 1);
    a.sync(&mut cloud);
    assert_eq!((status(&a.0).unwrap().pending, cloud.live("book")), (0, 1));
}

#[test]
fn many_games_in_small_pages() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    cloud.page = 37;
    let folders: Vec<i64> = (0..5).map(|n| a.0.create_collection(&format!("F{n}"), None).unwrap()).collect();
    let games: Vec<Game> = (0..1200).map(|n| parse(&game(&format!("P{n}"), "1. e4 e5 2. Nf3 Nc6")).unwrap()).collect();
    for (n, part) in games.chunks(240).enumerate() {
        a.0.insert(folders[n], part, true).unwrap();
    }
    a.sync(&mut cloud);
    // The folders are now newer than their games.
    for (n, id) in folders.iter().enumerate() {
        a.0.rename_collection(*id, &format!("Folder {n}")).unwrap();
    }
    settle(&mut cloud, &a, &b);
    assert_eq!(b.games().len(), 1200);
    assert_eq!(b.games().iter().filter(|g| g.0 == "Folder 3").count(), 240);
    let folder = b.folder("Folder 3");
    b.0.delete_collection(folder).unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(a.games().len(), 960);
}

fn exercise(device: &Device, game: i64) {
    device.sql(training::TABLES);
    let pos = chess::parse_fen("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2").unwrap();
    let score = json!({ "cp": 30, "mate": null, "win": 52.0, "line": ["g1f3"] }).to_string();
    device
        .0
        .write(|c| {
            Ok(c.execute(
                "INSERT INTO exercise(game, ply, white, fen, hash, played, best, loss, best_score, played_score, phase, theme)
                 VALUES (?, 2, 1, ?, ?, 1, 2, 12.0, ?4, ?4, 'opening', 'other')",
                params![game, chess::to_fen(&pos), chess::key(&pos), score],
            )?)
        })
        .unwrap();
}

fn train(device: &Device, day: i64, grade: &str) {
    device.sql(&format!(
        "UPDATE exercise SET box = box + 1, due = {day} + 1, reviews = reviews + 1, first_day = ifnull(first_day, {day}), last_day = {day};
         INSERT INTO training_review(exercise, day, grade) SELECT id, {day}, '{grade}' FROM exercise;"
    ));
}

#[test]
fn training_counts_from_all_devices() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    cloud.page = 2;
    let id = a.add("My games", &game("Anna", "1. e4 e5"));
    exercise(&a, id);
    train(&a, 100, "clean");
    a.sync(&mut cloud);
    // The game is now newer than its exercise and arrives after it.
    a.write(id, &game("Anna", "1. e4 e5 2. Qh5"));
    settle(&mut cloud, &a, &b);
    let state = "SELECT box || ' ' || due || ' ' || reviews || ' ' || first_day || ' ' || last_day || ' ' || loss || ' ' ||
        (SELECT count(*) FROM training_review r WHERE r.exercise = e.id) || ' ' ||
        (SELECT white FROM game g WHERE g.id = e.game) FROM exercise e";
    assert_eq!(b.text(state), "1 101 1 100 100 12.0 1 Anna");
    assert_eq!(b.text("SELECT best_score FROM exercise"), a.text("SELECT best_score FROM exercise"));
    train(&a, 101, "clean");
    train(&b, 101, "clean");
    train(&b, 102, "failed");
    settle(&mut cloud, &a, &b);
    assert_eq!(a.text(state), b.text(state));
    assert_eq!(a.text(state), "3 103 3 100 102 12.0 3 Anna");
    // A third device has found the same mistake by itself.
    let c = Device::bare();
    let own = c.add("My games", &game("Anna", "1. e4 e5 2. Qh5"));
    exercise(&c, own);
    settle(&mut cloud, &a, &c);
    assert_eq!(c.text(state), a.text(state));
    assert_eq!(cloud.live("exercise"), 1);
}

#[test]
fn the_last_change_of_a_setting_wins() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    a.set("level", &json!(1500));
    a.set("player", &json!(["Anna"]));
    b.set("player", &json!(["anna", "Annchen"]));
    b.set("play", &json!({ "1": "running" }));
    settle(&mut cloud, &a, &b);
    assert_eq!(b.setting("level"), json!(1500));
    assert_eq!(a.setting("player").as_array().unwrap().len(), 2, "both lists before the first time");
    assert_eq!(a.setting("play"), Value::Null, "running games stay on their device");
    b.set("level", &json!(1800));
    a.set("level", &json!(1700));
    settle(&mut cloud, &b, &a);
    assert_eq!((a.setting("level"), b.setting("level")), (json!(1700), json!(1700)));
}

#[test]
fn folders_in_settings_are_those_of_the_device() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    for n in 0..3 {
        b.0.create_collection(&format!("Only b {n}"), None).unwrap();
    }
    let folder = a.0.create_collection("Lichess: anna", None).unwrap();
    let account = |collection: i64| json!({ "service": "lichess", "name": "anna", "collection": collection, "since": 17 });
    let other = json!({ "service": "lichess", "name": "rival", "collection": 1, "since": 5, "source": "online" });
    a.set("accounts", &json!([account(folder)]));
    b.set("accounts", &json!([other]));
    a.set("filters", &json!([{ "id": "f", "name": "Mine", "source": "mine", "filter": { "collection": folder } }]));
    let local = json!({ "source": "mine", "name": "Rival" });
    let online = json!({ "source": "online", "name": "rival", "collection": 1 });
    b.set("people", &json!([{ "who": [local, online], "pinned": false, "seen": 1 }]));
    settle(&mut cloud, &a, &b);
    let there = b.folder("Lichess: anna");
    assert_ne!(folder, there);
    assert_eq!(b.setting("accounts"), json!([account(there), other]));
    assert_eq!(a.setting("accounts"), json!([account(folder)]));
    assert_eq!(b.setting("filters")[0]["filter"]["collection"], json!(there));
    assert_eq!(a.setting("people"), json!([{ "who": [local], "pinned": false, "seen": 1 }]));
    a.set("people", &json!([{ "who": [local], "pinned": true, "seen": 2 }]));
    settle(&mut cloud, &a, &b);
    assert_eq!(b.setting("people"), json!([{ "who": [local, online], "pinned": true, "seen": 2 }]));
}

#[test]
fn layouts_wait_for_the_next_start() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    let space = |theme: &str, layouts: Value, board: &str| json!({ "version": 8, "theme": theme, "language": "en", "active": "analyse", "layouts": layouts, "boards": { "1": board } });
    let own = json!({ "id": "own", "name": "Own", "saved": { "grid": 1.5 }, "base": [1] });
    let plain = json!({ "id": "analyse", "template": "analyse", "working": { "grid": 7 } });
    b.set("workspace", &space("light", json!([plain]), "b"));
    a.set("workspace", &space("dark", json!([plain, own]), "a"));
    settle(&mut cloud, &a, &b);
    let version = cloud.version;
    // What is on the screen stays, however often the page saves it.
    b.set("workspace", &space("light", json!([plain]), "moved"));
    settle(&mut cloud, &a, &b);
    assert_eq!(cloud.version, version);
    start(&b.0).unwrap();
    let now = b.setting("workspace");
    assert_eq!((&now["theme"], &now["boards"]["1"]), (&json!("dark"), &json!("moved")));
    assert_eq!(now["layouts"], json!([plain, own]), "the windows of a known layout stay as they are");
    settle(&mut cloud, &a, &b);
    assert_eq!(cloud.version, version);
    b.set("workspace", &space("lucena", json!([plain]), "b"));
    settle(&mut cloud, &a, &b);
    start(&a.0).unwrap();
    assert_eq!(a.setting("workspace")["theme"], json!("lucena"));
    assert_eq!(a.setting("workspace")["layouts"], json!([plain]), "deleted on the other device");
}

#[test]
fn accounts_are_never_mixed_by_accident() {
    let (mut cloud, a) = (Cloud::new(), Device::bare());
    a.add("My games", &game("Anna", "1. e4 e5"));
    a.sync(&mut cloud);
    let other = |merge| Account { user: "v".into(), email: "v@example.org".into(), merge };
    assert!(!join(&a.0, &other(false)).unwrap());
    assert!(a.0.read(|c| check(c, "u")).is_ok() && a.0.read(|c| check(c, "v")).is_err());
    // Added on purpose, everything goes to the other account.
    assert!(join(&a.0, &other(true)).unwrap());
    let mut second = Cloud::new();
    a.sync(&mut second);
    assert_eq!(second.live("game"), 1);
    // Or it is removed first.
    a.set("play", &json!({ "1": 1 }));
    wipe(&a.0).unwrap();
    assert!(a.games().is_empty() && a.folders() == ["My games"] && a.setting("play").is_null());
    assert_eq!(status(&a.0).unwrap().user, None);
    assert!(join(&a.0, &other(false)).unwrap());
    a.sync(&mut second);
    assert_eq!((a.games().len(), second.live("game"), second.live("folder")), (1, 1, 1));
}

#[test]
fn a_cloud_from_a_backup_is_merged_again() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    a.add("My games", &game("Anna", "1. e4 e5"));
    settle(&mut cloud, &a, &b);
    let (version, items) = (cloud.version, cloud.items.clone());
    a.add("My games", &game("Berta", "1. e4 e5"));
    a.sync(&mut cloud);
    (cloud.version, cloud.items) = (version, items);
    assert!(status(&a.0).unwrap().seen > cloud.version);
    forget(&a.0).unwrap();
    settle(&mut cloud, &a, &b);
    assert_eq!(b.games().len(), 2);
}

#[test]
fn unreadable_items_do_not_stop_the_others() {
    let (mut cloud, a) = (Cloud::new(), Device::bare());
    a.sync(&mut cloud);
    let folder = a.0.read(|c| uuid_of(c, "folder", a.folder("My games"))).unwrap();
    let item = |id: &str, kind: &str, data: Value| Item {
        id: id.into(),
        kind: kind.into(),
        data: Some(data),
        deleted: false,
        changed: 1,
        version: 0,
        body: None,
        older: false,
    };
    let items = [
        item("1", "game", json!({ "folder": folder, "pgn": "[White \"X\"]\n\n1. e5 *" })),
        item("2", "book", json!({ "name": "B", "side": "green", "pgn": "*" })),
        item("3", "exercise", json!({ "fen": 1 })),
        item("4", "setting", json!({ "key": "seeded", "value": false })),
        item("5", "future", json!({})),
        item("6", "game", json!({ "folder": "unknown", "pgn": game("Good", "1. e4") })),
        item("7", "folder", json!({ "name": "" })),
    ];
    cloud.push(cloud.version, &items).unwrap();
    let out = a.sync(&mut cloud);
    assert_eq!(out.unreadable, 4);
    assert_eq!(a.games().len(), 1);
    assert_eq!(a.setting("seeded"), json!(true));
}

#[test]
fn notes_are_what_somebody_wrote() {
    let noted = |moves: &str| noted(&parse(&game("A", moves)).unwrap());
    assert!(!noted("1. e4 e5"));
    assert!(!noted("1. e4 { [%eval 0.3] [%clk 0:03:00] } e5 { [%clk 0:02:59] }"));
    for text in ["1. e4 { [%clk 0:03:00] good } e5", "1. e4! e5", "1. e4 (1. d4) e5", "1. e4 { [%cal Ge2e4] } e5"] {
        assert!(noted(text), "{text}");
    }
}

/// Three devices do anything at random. In the end they agree, and nothing that was written in the last round is lost.
#[test]
fn any_order_of_changes_ends_in_the_same_state() {
    let mut seed = 7_u64;
    let mut random = |n: usize| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
        (seed >> 33) as usize % n
    };
    for page in [3, 500] {
        let mut cloud = Cloud { page, ..Cloud::default() };
        let devices = [Device::bare(), Device::bare(), Device::bare()];
        let mut number = 0;
        for round in 0..40 {
            let mut written = Vec::new();
            for device in &devices {
                let mut busy = HashSet::new();
                for _ in 0..random(6) {
                    number += 1;
                    let folders: Vec<i64> = device.0.collections().unwrap().iter().map(|f| f.id).collect();
                    let folder = folders[random(folders.len())];
                    let games: Vec<i64> = device.0.ids(&Filter::default()).unwrap();
                    let id = if games.is_empty() { 0 } else { games[random(games.len())] };
                    match random(8) {
                        0 | 1 => {
                            let text = format!("note {number}.");
                            let new = parse(&game(&format!("P{}", random(5)), &format!("1. e4 {{ {text} }} e5"))).unwrap();
                            busy.insert(device.0.create_game(folder, &new).unwrap());
                            written.push(text);
                        }
                        2 | 3 if id > 0 && !busy.contains(&id) => {
                            let text = format!("note {number}.");
                            device.write(id, &game("Edited", &format!("1. d4 {{ {text} }} d5")));
                            busy.insert(id);
                            written.push(text);
                        }
                        4 if id > 0 && !busy.contains(&id) => drop(device.0.delete_games(&[id]).unwrap()),
                        5 if id > 0 => drop(device.0.move_games(&[id], folder).unwrap()),
                        6 => {
                            let name = format!("F{}", random(6));
                            if random(2) == 0 {
                                let _ = device.0.create_collection(&name, Some(folder));
                            } else {
                                let _ = device.0.rename_collection(folder, &name);
                            }
                        }
                        7 if folders.len() > 1 => {
                            let used = device.0.read(|c| {
                                Ok(c.prepare("SELECT id FROM game WHERE collection = ?")?
                                    .query_map([folder], |r| r.get::<_, i64>(0))?
                                    .collect::<rusqlite::Result<Vec<_>>>()?)
                            });
                            if !used.unwrap().iter().any(|id| busy.contains(id)) {
                                device.0.delete_collection(folder).unwrap();
                            }
                        }
                        _ => {}
                    }
                }
                if random(3) > 0 {
                    device.sync(&mut cloud);
                }
            }
            for _ in 0..2 {
                devices.iter().for_each(|d| drop(d.sync(&mut cloud)));
            }
            settle(&mut cloud, &devices[0], &devices[1]);
            settle(&mut cloud, &devices[1], &devices[2]);
            let games = devices[2].games();
            for text in &written {
                assert!(games.iter().any(|g| g.1.contains(text.as_str())), "round {round}: {text} is lost");
            }
            assert_eq!(cloud.live("game"), games.len());
        }
    }
}

#[test]
fn a_full_account_takes_deletions_first_and_keeps_the_rest_waiting() {
    let (mut cloud, a) = (Cloud::new(), Device::bare());
    let old = a.add("My games", &game("Old", "1. e4"));
    a.0.create_collection("Empty", None).unwrap();
    a.sync(&mut cloud);
    let new = [a.add("My games", &game("One", "1. d4")), a.add("My games", &game("Two", "1. c4"))];

    // The cloud takes only the first of two.
    let items = export(&a.0, false).unwrap();
    assert_eq!(items.len(), 2);
    let last = cloud.push(status(&a.0).unwrap().seen, &items[..1]).unwrap();
    release(&a.0, &[items[1].id.clone()]).unwrap();
    confirm(&a.0, &[items[0].id.clone()], last).unwrap();
    assert_eq!(status(&a.0).unwrap().pending, 1);
    assert_eq!(export(&a.0, false).unwrap()[0].id, items[1].id, "it is sent again");
    release(&a.0, &[items[1].id.clone()]).unwrap();

    // One that never got there leaves nothing to delete there.
    a.0.delete_games(&[old, new[1]]).unwrap();
    a.0.delete_collection(a.folder("Empty")).unwrap();
    let gone = export(&a.0, true).unwrap();
    assert_eq!(gone.iter().map(|i| (i.kind.as_str(), i.deleted)).collect::<Vec<_>>(), [("game", true)]);
    a.sync(&mut cloud);
    assert_eq!((cloud.live("game"), status(&a.0).unwrap().pending), (1, 0));
}

/// Turns the games of a cloud into those that earlier versions of the program have sent.
fn as_before(cloud: &mut Cloud) {
    for item in cloud.items.values_mut() {
        *item = item.clone().unpack();
    }
}

fn packed(cloud: &Cloud) -> usize {
    cloud.items.values().filter(|i| i.body.is_some() && i.data.as_ref().is_some_and(|d| d.get("pgn").is_none())).count()
}

#[test]
fn games_from_before_are_packed_by_the_first_device() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    let ids = ["1. e4 e5", "1. d4 { calm } d5", "1. c4", "1. Nf3"].map(|moves| a.add("My games", &game("Anna", moves)));
    settle(&mut cloud, &a, &b);
    assert_eq!(packed(&cloud), 4);
    as_before(&mut cloud);
    for device in [&a, &b] {
        device.sql("ALTER TABLE sync_row DROP COLUMN older; UPDATE sync_meta SET value = '1' WHERE key = 'format'");
    }
    // Meanwhile one game was changed here and another one deleted there.
    a.write(ids[0], &game("Anna", "1. e4 e5 2. Nf3"));
    let there = b.0.ids(&Filter::default()).unwrap();
    let calm = there.iter().find(|id| b.0.pgn(**id).unwrap().contains("calm")).unwrap();
    b.0.delete_games(&[*calm]).unwrap();
    let before = cloud.version;
    assert_eq!(a.sync(&mut cloud).copies, 0);
    assert_eq!((packed(&cloud), cloud.version), (4, before + 4), "each is sent once");
    assert_eq!(b.sync(&mut cloud).copies, 0);
    settle(&mut cloud, &a, &b);
    assert_eq!((packed(&cloud), a.games().len()), (3, 3));
    assert!(a.games().iter().any(|(_, text)| text.contains("2. Nf3")));
}

#[test]
fn a_new_device_packs_games_from_before_too() {
    let (mut cloud, a, b) = (Cloud::new(), Device::bare(), Device::bare());
    a.add("My games", &game("Anna", "1. e4 e5"));
    a.sync(&mut cloud);
    as_before(&mut cloud);
    b.sync(&mut cloud);
    assert_eq!(packed(&cloud), 1);
    settle(&mut cloud, &a, &b);
    assert_eq!(a.games().len(), 1);
}
