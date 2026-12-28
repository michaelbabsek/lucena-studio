//! Players in any database: their names and games.
//!
//! Names have no index in the database, so the headers of all games are kept in memory. Loading them takes a fraction of
//! a second and happens again only after games have changed.

pub mod people;

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex, PoisonError},
};

use axum::{Router, response::IntoResponse};
use serde::{Serialize, Serializer};
use shakmaty::{Chess, Position};

use crate::{
    api::{App, Opening},
    chess, names,
    store::{OWN, Result, SERIOUS, Store, StoreError},
};

/// Half-moves kept to name the opening.
const PLIES: usize = 16;

pub fn routes() -> Router<App> {
    people::routes()
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Outcome {
    Win,
    Draw,
    Loss,
    Open,
}

/// Year, month and day as one sortable number; unknown parts are zero.
#[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
struct Day(u32);

impl Day {
    fn parse(text: &str) -> Self {
        let mut parts = text.split('-').map(|p| p.parse::<u32>().unwrap_or(0));
        let mut next = |limit: u32| parts.next().unwrap_or(0).min(limit);
        Self(next(9999) * 10_000 + next(12) * 100 + next(31))
    }

    fn back(self, months: u32) -> Self {
        let month = (self.0 / 10_000 * 12 + (self.0 / 100 % 100).max(1) - 1).saturating_sub(months);
        Self(month / 12 * 10_000 + (month % 12 + 1) * 100 + (self.0 % 100).max(1))
    }
}

impl Serialize for Day {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        let (y, m, d) = (self.0 / 10_000, self.0 / 100 % 100, self.0 % 100);
        s.collect_str(&match (y, m, d) {
            (0, ..) => String::new(),
            (_, 0, _) => format!("{y:04}"),
            (_, _, 0) => format!("{y:04}-{m:02}"),
            _ => format!("{y:04}-{m:02}-{d:02}"),
        })
    }
}

struct Entry {
    id: i64,
    collection: i64,
    /// The same in every database that has this game.
    fingerprint: i64,
    /// White, black.
    players: [u32; 2],
    elo: [u16; 2],
    /// Half points for White, if the game was finished.
    score: Option<u8>,
    day: Day,
    event: u32,
    plies: u32,
    moves: [u16; PLIES],
    known: u8,
}

struct Player {
    name: String,
    search: String,
    peak: u16,
    /// Ordered by date.
    games: Vec<u32>,
}

#[derive(Default)]
struct Index {
    games: Vec<Entry>,
    /// Most games first.
    players: Vec<Player>,
    by_name: HashMap<String, u32>,
    events: Vec<String>,
}

impl Index {
    fn load(store: &Store) -> Result<Self> {
        let mut index = Self::default();
        let mut spellings: HashMap<String, (u32, u32)> = HashMap::new();
        let mut events: HashMap<String, u32> = HashMap::new();
        store.read(|c| {
            let mut q = c.prepare_cached(&format!(
                "SELECT id, white, black, white_elo, black_elo, result, date, event, plies,
                   CASE WHEN start_fen IS NULL THEN substr(moves, 1, {}) ELSE x'' END,
                   collection, fingerprint FROM game
                 WHERE {OWN} AND {SERIOUS}",
                PLIES * 2
            ))?;
            let mut rows = q.query([])?;
            while let Some(r) = rows.next()? {
                let mut player = |column: usize| -> Result<u32> {
                    let name = r.get_ref(column)?.as_str().unwrap_or_default();
                    if let Some((id, n)) = spellings.get_mut(name) {
                        *n += 1;
                        return Ok(*id);
                    }
                    // Same spelling apart from capitals, like a name in quotes in the filter of the game list.
                    let search = names::key(name);
                    let next = index.players.len() as u32;
                    let id = *index.by_name.entry(search.clone()).or_insert(next);
                    if id == next {
                        index.players.push(Player { name: String::new(), search, peak: 0, games: Vec::new() });
                    }
                    spellings.insert(name.to_owned(), (id, 1));
                    Ok(id)
                };
                let players = [player(1)?, player(2)?];
                let elo = [r.get::<_, Option<u16>>(3)?.unwrap_or(0), r.get::<_, Option<u16>>(4)?.unwrap_or(0)];
                let title = r.get_ref(7)?.as_str().unwrap_or_default();
                let event = match events.get(title) {
                    Some(id) => *id,
                    None => {
                        let id = index.events.len() as u32;
                        events.insert(title.to_owned(), id);
                        index.events.push(title.to_owned());
                        id
                    }
                };
                let packed = chess::unpack(r.get_ref(9)?.as_blob().unwrap_or_default());
                let mut moves = [0; PLIES];
                moves[..packed.len()].copy_from_slice(&packed);
                index.games.push(Entry {
                    id: r.get(0)?,
                    collection: r.get(10)?,
                    fingerprint: r.get(11)?,
                    players,
                    elo,
                    score: match r.get_ref(5)?.as_str().unwrap_or_default() {
                        "1-0" => Some(2),
                        "1/2-1/2" => Some(1),
                        "0-1" => Some(0),
                        _ => None,
                    },
                    day: Day::parse(r.get_ref(6)?.as_str().unwrap_or_default()),
                    event,
                    plies: r.get(8)?,
                    moves,
                    known: packed.len() as u8,
                });
            }
            Ok(())
        })?;
        index.finish(spellings);
        Ok(index)
    }

    /// Orders games by date and players by number of games, and picks the usual spelling of every name.
    fn finish(&mut self, spellings: HashMap<String, (u32, u32)>) {
        self.games.sort_unstable_by_key(|g| (g.day, g.id));
        for (i, game) in self.games.iter().enumerate() {
            for side in 0..2 {
                let player = &mut self.players[game.players[side] as usize];
                if player.games.last() != Some(&(i as u32)) {
                    player.games.push(i as u32);
                }
                player.peak = player.peak.max(game.elo[side]);
            }
        }
        let mut usual: HashMap<u32, (u32, String)> = HashMap::new();
        for (name, (id, n)) in spellings {
            let best = usual.entry(id).or_default();
            if n > best.0 || (n == best.0 && name > best.1) {
                *best = (n, name);
            }
        }
        for (id, (_, name)) in usual {
            self.players[id as usize].name = name;
        }
        let mut order: Vec<u32> = (0..self.players.len() as u32).collect();
        order.sort_by(|a, b| {
            let of = |i: &u32| &self.players[*i as usize];
            of(b).games.len().cmp(&of(a).games.len()).then_with(|| of(a).search.cmp(&of(b).search))
        });
        let mut place = vec![0; order.len()];
        for (new, old) in order.iter().enumerate() {
            place[*old as usize] = new as u32;
        }
        for game in &mut self.games {
            game.players = game.players.map(|p| place[p as usize]);
        }
        for id in self.by_name.values_mut() {
            *id = place[*id as usize];
        }
        let mut old: Vec<Option<Player>> = std::mem::take(&mut self.players).into_iter().map(Some).collect();
        self.players = order.iter().filter_map(|i| old[*i as usize].take()).collect();
    }
}

type Slot = Arc<Mutex<Option<(u64, Arc<Index>)>>>;

/// One slot per database file; the slot stays locked while loading, so parallel requests load only once.
fn index(store: &Store) -> Result<Arc<Index>> {
    static SLOTS: LazyLock<Mutex<HashMap<String, Slot>>> = LazyLock::new(Mutex::default);
    let path = store.read(|c| Ok(c.path().unwrap_or_default().to_owned()))?;
    let slot = SLOTS.lock().unwrap_or_else(PoisonError::into_inner).entry(path).or_default().clone();
    let mut slot = slot.lock().unwrap_or_else(PoisonError::into_inner);
    let now = store.revision();
    if let Some((then, index)) = &*slot
        && *then == now
    {
        return Ok(index.clone());
    }
    let index = Arc::new(Index::load(store)?);
    *slot = Some((now, index.clone()));
    Ok(index)
}

/// A game from the point of view of one player.
#[derive(Clone, Copy)]
struct View<'a> {
    index: &'a Index,
    /// Database of the game.
    source: &'a str,
    game: &'a Entry,
    side: usize,
}

impl<'a> View<'a> {
    fn own(self) -> u16 {
        self.game.elo[self.side]
    }

    fn other(self) -> u16 {
        self.game.elo[1 - self.side]
    }

    fn opponent(self) -> u32 {
        self.game.players[1 - self.side]
    }

    fn opponent_player(self) -> &'a Player {
        &self.index.players[self.opponent() as usize]
    }

    /// Half points for this player.
    fn score(self) -> Option<u8> {
        self.game.score.map(|s| if self.side == 0 { s } else { 2 - s })
    }

    fn outcome(self) -> Outcome {
        match self.score() {
            Some(2) => Outcome::Win,
            Some(1) => Outcome::Draw,
            Some(_) => Outcome::Loss,
            None => Outcome::Open,
        }
    }

    fn moves(self) -> &'a [u16] {
        &self.game.moves[..usize::from(self.game.known)]
    }
}

#[derive(Default)]
struct Tally {
    games: u32,
    win: u32,
    draw: u32,
    loss: u32,
    /// Finished games in which both ratings are known: the base for expectation and performance.
    rated: u32,
    points: f64,
    expected: f64,
    opposition: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    games: u32,
    win: u32,
    draw: u32,
    loss: u32,
    rated: u32,
    /// Share of points the ratings predict.
    expected: Option<f64>,
    /// Share of points above or below that prediction.
    gain: Option<f64>,
    performance: Option<i32>,
}

impl Tally {
    fn add(&mut self, view: View<'_>) {
        self.games += 1;
        let Some(score) = view.score() else { return };
        *match score {
            2 => &mut self.win,
            1 => &mut self.draw,
            _ => &mut self.loss,
        } += 1;
        if view.own() > 0 && view.other() > 0 {
            let (own, other) = (f64::from(view.own()), f64::from(view.other()));
            self.rated += 1;
            self.points += f64::from(score) / 2.0;
            self.expected += 1.0 / (1.0 + 10f64.powf((other - own) / 400.0));
            self.opposition += other;
        }
    }
}

impl Serialize for Tally {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        let n = f64::from(self.rated);
        let per_game = |v: f64| (self.rated > 0).then(|| (v / n * 1000.0).round() / 1000.0);
        let performance = (self.rated > 0).then(|| {
            let share = (self.points / n).clamp(0.01, 0.99);
            (self.opposition / n + 400.0 * (share / (1.0 - share)).log10()).round() as i32
        });
        Summary {
            games: self.games,
            win: self.win,
            draw: self.draw,
            loss: self.loss,
            rated: self.rated,
            expected: per_game(self.expected),
            gain: per_game(self.points - self.expected),
            performance,
        }
        .serialize(s)
    }
}

#[derive(Serialize)]
struct Suggestion<'a> {
    name: &'a str,
    games: usize,
    elo: Option<u16>,
    /// A word of the name starts with every typed word.
    #[serde(skip)]
    starts: bool,
}

fn rating(elo: u16) -> Option<u16> {
    (elo > 0).then_some(elo)
}

/// Whether every typed word occurs in the name, and if so, whether each of them starts a word of it.
fn hit(search: &str, words: &[Vec<String>]) -> Option<bool> {
    if matches!(search, "" | "?") || !words.iter().all(|w| w.iter().any(|w| search.contains(w))) {
        return None;
    }
    let part = |w: &String| search.split([' ', ',', '-', '_', '\n']).any(|part| part.starts_with(w)) || search.starts_with(w);
    Some(words.iter().all(|w| w.iter().any(part)))
}

/// Every typed word must occur; names in which a word starts like the query come first, then the most frequent.
fn find<'a>(index: &'a Index, query: &str, limit: usize) -> Vec<Suggestion<'a>> {
    let words = names::words(query);
    let (mut first, mut rest) = (Vec::new(), Vec::new());
    for p in &index.players {
        if first.len() >= limit {
            break;
        }
        let Some(starts) = hit(&p.search, &words) else { continue };
        let list = if starts { &mut first } else { &mut rest };
        if list.len() < limit {
            list.push(Suggestion { name: &p.name, games: p.games.len(), elo: rating(p.peak), starts });
        }
    }
    first.extend(rest);
    first.truncate(limit);
    first
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameLine<'a> {
    id: i64,
    white: bool,
    opponent: &'a str,
    elo: Option<u16>,
    opponent_elo: Option<u16>,
    outcome: Outcome,
    date: Day,
    event: &'a str,
    plies: u32,
    opening: Option<&'a str>,
    source: &'a str,
}

fn line<'a>(names: &'a HashMap<i64, Opening>, v: View<'a>) -> GameLine<'a> {
    let mut pos = Chess::default();
    let mut opening = None;
    for code in v.moves() {
        let Some(m) = chess::decode(*code).and_then(|u| u.to_move(&pos).ok()) else { break };
        pos.play_unchecked(m);
        opening = names.get(&chess::key(&pos)).map(|o| o.name.as_str()).or(opening);
    }
    GameLine {
        id: v.game.id,
        white: v.side == 0,
        opponent: &v.opponent_player().name,
        elo: rating(v.own()),
        opponent_elo: rating(v.other()),
        outcome: v.outcome(),
        date: v.game.day,
        event: &v.index.events[v.game.event as usize],
        plies: v.game.plies,
        opening,
        source: v.source,
    }
}

/// The result borrows from the index, so it becomes text while the index is at hand.
fn text(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|e| StoreError::Invalid(e.to_string()))
}

fn json(body: String) -> impl IntoResponse {
    ([(axum::http::header::CONTENT_TYPE, "application/json")], body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pgn;

    const PGN: &str = r#"
[White "Berg, Anna"]
[Black "Stein, Emil"]
[WhiteElo "2000"]
[BlackElo "2200"]
[Date "2024.03.01"]
[Result "1-0"]

1. e4 c5 2. Nf3 d6 1-0

[White "STEIN, Emil"]
[Black "Berg, Anna"]
[WhiteElo "2210"]
[BlackElo "2010"]
[Date "2025.04.02"]
[Result "1/2-1/2"]

1. d4 Nf6 2. c4 e6 1/2-1/2

[White "Stein, Emil"]
[Black "Bergmann, Jo"]
[Date "2023"]
[Result "0-1"]

1. c4 Nf6 2. d4 e6 0-1
"#;

    fn sample(name: &str) -> (std::path::PathBuf, Store, i64) {
        let dir = std::env::temp_dir().join(format!("lucena-player-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::open(&dir.join("test.sqlite")).unwrap();
        let id = store.create_collection("Test", None).unwrap();
        let mut games = Vec::new();
        pgn::read::<_, std::io::Error>(PGN.as_bytes(), true, |g| {
            games.push(g.unwrap_or_else(|e| panic!("{}", e.reason)));
            Ok(())
        })
        .unwrap();
        store.insert(id, &games, false).unwrap();
        (dir, store, id)
    }

    #[test]
    fn search_ranks_and_follows_changes() {
        let (dir, store, collection) = sample("search");
        let names = |q: &str| find(&index(&store).unwrap(), q, 10).iter().map(|s| s.name.to_owned()).collect::<Vec<_>>();
        assert_eq!(names(""), ["Stein, Emil", "Berg, Anna", "Bergmann, Jo"]);
        assert_eq!(names("jo berg"), ["Bergmann, Jo"]);
        assert_eq!(names("ann"), ["Berg, Anna", "Bergmann, Jo"]);
        assert!(names("nobody").is_empty());
        let mut game = None;
        pgn::read::<_, std::io::Error>("[White \"Neu, Ida\"]\n\n1. e4 *".as_bytes(), true, |g| {
            game = g.ok();
            Ok(())
        })
        .unwrap();
        store.create_game(collection, &game.unwrap()).unwrap();
        assert_eq!(names("neu"), ["Neu, Ida"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn spellings_join_and_demo_games_do_not_count() {
        let (dir, store, collection) = sample("spellings");
        let add = |folder, name: &str| {
            let mut games = Vec::new();
            pgn::read::<_, std::io::Error>(format!("[White \"{name}\"]\n\n1. e4 *").as_bytes(), true, |g| {
                games.extend(g);
                Ok(())
            })
            .unwrap();
            store.insert(folder, &games, false).unwrap();
        };
        add(collection, "Özdemir,Ali");
        add(collection, "ÖZDEMIR, Ali");
        let demo = store.create_collection("Demo", None).unwrap();
        store.mark_sample(demo).unwrap();
        add(demo, "Özdemir, Ali");
        let index = index(&store).unwrap();
        for q in ["ali özdemir", "ozdemir", "oezdemir"] {
            assert_eq!(find(&index, q, 10).iter().map(|s| s.games).collect::<Vec<_>>(), [2], "{q}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn games_against_the_computer_leave_the_profile_alone() {
        let (dir, store, collection) = sample("computer");
        let game = |site| {
            format!("[Site \"{site}\"]\n[White \"Berg, Anna\"]\n[Black \"Maia 1500\"]\n[BlackElo \"1500\"]\n\n1. e4 0-1\n")
        };
        let mut games = Vec::new();
        for site in ["Lucena Studio", "Lucena Trainer"] {
            pgn::read::<_, std::io::Error>(game(site).as_bytes(), true, |g| {
                games.extend(g);
                Ok(())
            })
            .unwrap();
        }
        store.insert(collection, &games, false).unwrap();
        assert_eq!(store.ids(&crate::store::Filter::default()).unwrap().len(), 5, "the list has all games");
        let index = index(&store).unwrap();
        assert_eq!(find(&index, "berg, anna", 10)[0].games, 2);
        assert!(find(&index, "maia", 10).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
