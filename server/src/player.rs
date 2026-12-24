//! Profiles of players in any database: results, openings, rating history.
//!
//! Names have no index in the database, so the headers of all games are kept in memory. Loading them takes a fraction of
//! a second and happens again only after the database file has changed.

use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
    sync::{Arc, LazyLock, Mutex, PoisonError},
    time::SystemTime,
};

use axum::{
    Router,
    extract::{Query, State},
    response::IntoResponse,
    routing::get,
};
use serde::{Deserialize, Serialize, Serializer};
use shakmaty::{Chess, Position};

use crate::{
    api::{App, Opening, Reply, bad, blocking},
    chess, names,
    store::{OWN, Result, SERIOUS, Store, StoreError},
};

/// Half-moves kept for the opening tree.
const PLIES: usize = 16;
/// Opponents within this many points count as equally strong.
const EQUAL: i32 = 50;
/// Most replies shown per position after the first moves.
const WIDEST: usize = 8;
const BUCKET: u32 = 10;
const LONGEST: u32 = 81;
const MAX_GAMES: usize = 500;

pub fn routes() -> Router<App> {
    Router::new().route("/players", get(search)).route("/players/profile", get(profile)).route("/players/games", get(games))
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
enum Speed {
    Classical,
    Rapid,
    Blitz,
    Bullet,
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
    /// White, black.
    players: [u32; 2],
    elo: [u16; 2],
    /// Half points for White, if the game was finished.
    score: Option<u8>,
    day: Day,
    event: u32,
    plies: u32,
    speed: Option<Speed>,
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

/// Time controls come as "180+2" (seconds), "15+10" (minutes) or free text; a clear word in the event wins.
fn speed(event: &str, control: &str) -> Option<Speed> {
    let event = event.to_ascii_lowercase();
    let words = [("bullet", Speed::Bullet), ("blitz", Speed::Blitz), ("rapid", Speed::Rapid), ("classical", Speed::Classical)];
    let mut named = words.iter().filter(|(w, _)| event.contains(w));
    if let (Some((_, only)), None) = (named.next(), named.next()) {
        return Some(*only);
    }
    let digits = |t: &str| t.chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().ok();
    let base = digits(control)?;
    if control.contains('/') {
        return Some(Speed::Classical);
    }
    let base = if base >= 180 { base / 60 } else { base };
    let increment = control.split_once('+').and_then(|(_, t)| digits(t.trim())).unwrap_or(0);
    Some(match base + increment {
        60.. => Speed::Classical,
        11.. => Speed::Rapid,
        3.. => Speed::Blitz,
        _ => Speed::Bullet,
    })
}

impl Index {
    fn load(store: &Store) -> Result<Self> {
        let mut index = Self::default();
        let mut spellings: HashMap<String, (u32, u32)> = HashMap::new();
        let mut events: HashMap<String, u32> = HashMap::new();
        store.read(|c| {
            let mut q = c.prepare_cached(&format!(
                "SELECT id, white, black, white_elo, black_elo, result, date, event, time_control, plies,
                   CASE WHEN start_fen IS NULL THEN substr(moves, 1, {}) ELSE x'' END FROM game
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
                let packed = chess::unpack(r.get_ref(10)?.as_blob().unwrap_or_default());
                let mut moves = [0; PLIES];
                moves[..packed.len()].copy_from_slice(&packed);
                index.games.push(Entry {
                    id: r.get(0)?,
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
                    plies: r.get(9)?,
                    speed: speed(title, r.get_ref(8)?.as_str().unwrap_or_default()),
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

    /// The entries of one person: whole names, in quotes or not, separated by semicolons. Most games first; unknown
    /// spellings do not matter as long as one is known.
    fn person(&self, names: &str) -> Result<Vec<u32>> {
        let whole = |n: &str| names::key(n.strip_prefix('"').and_then(|n| n.strip_suffix('"')).unwrap_or(n));
        let mut ids: Vec<u32> = names.split(';').filter_map(|n| self.by_name.get(&whole(n.trim())).copied()).collect();
        ids.sort_unstable();
        ids.dedup();
        if ids.is_empty() { Err(StoreError::NotFound) } else { Ok(ids) }
    }

    /// The games of one person as seen from that side, oldest first.
    fn of(&self, person: &[u32], from: Day) -> impl DoubleEndedIterator<Item = View<'_>> {
        let mut games: Vec<u32> = person.iter().flat_map(|id| &self.players[*id as usize].games).copied().collect();
        // Games are numbered by date. One between two spellings of the same person counts once.
        games.sort_unstable();
        games.dedup();
        let views: Vec<_> = games.into_iter().map(|i| View::new(&self.games[i as usize], person)).collect();
        views.into_iter().filter(move |v| v.game.day >= from)
    }
}

type Stamp = [Option<(SystemTime, u64)>; 2];
type Slot = Arc<Mutex<Option<(Stamp, Arc<Index>)>>>;

fn stamp(path: &str) -> Stamp {
    [path.to_owned(), format!("{path}-wal")].map(|p| {
        let meta = Path::new(&p).metadata().ok()?;
        Some((meta.modified().ok()?, meta.len()))
    })
}

/// One slot per database file; the slot stays locked while loading, so parallel requests load only once.
fn index(store: &Store) -> Result<Arc<Index>> {
    static SLOTS: LazyLock<Mutex<HashMap<String, Slot>>> = LazyLock::new(Mutex::default);
    let path = store.read(|c| Ok(c.path().unwrap_or_default().to_owned()))?;
    let slot = SLOTS.lock().unwrap_or_else(PoisonError::into_inner).entry(path.clone()).or_default().clone();
    let mut slot = slot.lock().unwrap_or_else(PoisonError::into_inner);
    let now = stamp(&path);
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
    game: &'a Entry,
    side: usize,
}

impl<'a> View<'a> {
    fn new(game: &'a Entry, person: &[u32]) -> Self {
        Self { game, side: usize::from(!person.contains(&game.players[0])) }
    }

    fn own(self) -> u16 {
        self.game.elo[self.side]
    }

    fn other(self) -> u16 {
        self.game.elo[1 - self.side]
    }

    fn opponent(self) -> u32 {
        self.game.players[1 - self.side]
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

    fn versus(self) -> Option<Versus> {
        if self.own() == 0 || self.other() == 0 {
            return None;
        }
        Some(match i32::from(self.other()) - i32::from(self.own()) {
            d if d > EQUAL => Versus::Stronger,
            d if d < -EQUAL => Versus::Weaker,
            _ => Versus::Equal,
        })
    }

    fn moves(self) -> &'a [u16] {
        &self.game.moves[..usize::from(self.game.known)]
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Versus {
    Stronger,
    Equal,
    Weaker,
}

#[derive(Default, Clone)]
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
}

fn rating(elo: u16) -> Option<u16> {
    (elo > 0).then_some(elo)
}

/// Every typed word must occur; names in which a word starts like the query come first, then the most frequent.
fn find<'a>(index: &'a Index, query: &str, min_elo: u16, limit: usize) -> Vec<Suggestion<'a>> {
    let words = names::words(query);
    let (mut first, mut rest) = (Vec::new(), Vec::new());
    for p in &index.players {
        if first.len() >= limit {
            break;
        }
        if p.peak < min_elo
            || matches!(p.search.as_str(), "" | "?")
            || !words.iter().all(|w| w.iter().any(|w| p.search.contains(w)))
        {
            continue;
        }
        let part =
            |w: &String| p.search.split([' ', ',', '-', '_', '\n']).any(|part| part.starts_with(w)) || p.search.starts_with(w);
        let starts = |w: &Vec<String>| w.iter().any(part);
        let hit = Suggestion { name: &p.name, games: p.games.len(), elo: rating(p.peak) };
        if words.iter().all(starts) {
            first.push(hit);
        } else if rest.len() < limit {
            rest.push(hit);
        }
    }
    first.extend(rest);
    first.truncate(limit);
    first
}

#[derive(Serialize)]
struct RatingPoint {
    date: Day,
    elo: u16,
    games: u32,
}

#[derive(Serialize)]
struct RatingLine {
    speed: Speed,
    peak: Peak,
    points: Vec<RatingPoint>,
}

/// One line per kind of game, because each has its own rating. Broadcasts often leave out the time control or give
/// the rating of another list; then the list with the matching last rating is the right one.
fn ratings<'a>(games: impl Iterator<Item = View<'a>>) -> Vec<RatingLine> {
    let mut lines: BTreeMap<Speed, Vec<RatingPoint>> = BTreeMap::new();
    let mut peaks: HashMap<Speed, Peak> = HashMap::new();
    for v in games.filter(|v| v.own() > 0 && v.game.day.0 > 0) {
        let elo = v.own();
        let last = |s: Speed| lines.get(&s).and_then(|l| l.last()).map(|p| p.elo.abs_diff(elo));
        let nearest = lines.keys().filter_map(|s| Some((last(*s)?, *s))).min();
        let speed = match (v.game.speed, nearest) {
            (Some(s), Some((0..=1, near))) if last(s).is_some_and(|d| d > 15) => near,
            (Some(s), _) => s,
            (None, Some((0..=5, near))) => near,
            (None, _) => Speed::Classical,
        };
        let peak = peaks.entry(speed).or_default();
        if elo > peak.elo {
            *peak = Peak { elo, date: v.game.day };
        }
        let line = lines.entry(speed).or_default();
        match line.last_mut() {
            Some(p) if p.date == v.game.day => {
                p.elo = elo;
                p.games += 1;
            }
            _ => line.push(RatingPoint { date: v.game.day, elo, games: 1 }),
        }
    }
    lines
        .into_iter()
        .map(|(speed, points)| RatingLine { speed, peak: peaks.remove(&speed).unwrap_or_default(), points })
        .collect()
}

#[derive(Serialize)]
struct Node {
    san: String,
    uci: String,
    fen: String,
    name: Option<String>,
    eco: Option<String>,
    #[serde(flatten)]
    tally: Tally,
    children: Vec<Node>,
}

/// Opening tree by position, so that transpositions count and every number matches a search for that position.
struct Tree<'a> {
    names: &'a HashMap<i64, Opening>,
    positions: HashMap<i64, (Tally, Vec<u16>)>,
    min: u32,
}

impl<'a> Tree<'a> {
    fn build(names: &'a HashMap<i64, Opening>, games: impl Iterator<Item = View<'a>>) -> Vec<Node> {
        let mut tree = Self { names, positions: HashMap::new(), min: 2 };
        for v in games {
            let mut pos = Chess::default();
            let mut seen = Vec::with_capacity(PLIES + 1);
            for (ply, code) in v.moves().iter().map(Some).chain([None]).enumerate() {
                let key = chess::key(&pos);
                let (tally, moves) = tree.positions.entry(key).or_default();
                if !seen.contains(&key) {
                    tally.add(v);
                    seen.push(key);
                }
                let Some(code) = code.filter(|_| ply < PLIES) else { break };
                let Some(m) = chess::decode(*code).and_then(|u| u.to_move(&pos).ok()) else { break };
                if !moves.contains(code) {
                    moves.push(*code);
                }
                pos.play_unchecked(m);
            }
        }
        let start = Chess::default();
        let total = tree.positions.get(&chess::key(&start)).map_or(0, |(t, _)| t.games);
        tree.min = (total / 120).max(2);
        tree.children(&start, 0)
    }

    fn children(&self, pos: &Chess, ply: usize) -> Vec<Node> {
        let Some((_, moves)) = self.positions.get(&chess::key(pos)) else { return Vec::new() };
        let mut out: Vec<(Node, Chess)> = Vec::new();
        for code in moves {
            let Some((san, uci)) = chess::describe(pos, *code) else { continue };
            let Some(m) = chess::decode(*code).and_then(|u| u.to_move(pos).ok()) else { continue };
            let mut after = pos.clone();
            after.play_unchecked(m);
            let key = chess::key(&after);
            let Some((tally, _)) = self.positions.get(&key) else { continue };
            // The first moves are always complete; further down single games would only be noise.
            if ply >= 2 && tally.games < self.min {
                continue;
            }
            let opening = self.names.get(&key);
            let node = Node {
                san,
                uci,
                fen: chess::to_fen(&after),
                name: opening.map(|o| o.name.clone()),
                eco: opening.map(|o| o.eco.clone()),
                tally: tally.clone(),
                children: Vec::new(),
            };
            out.push((node, after));
        }
        out.sort_by(|(a, _), (b, _)| b.tally.games.cmp(&a.tally.games).then_with(|| a.san.cmp(&b.san)));
        if ply >= 2 {
            out.truncate(WIDEST);
        }
        out.into_iter()
            .map(|(mut node, after)| {
                if ply + 1 < PLIES {
                    node.children = self.children(&after, ply + 1);
                }
                node
            })
            .collect()
    }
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
}

fn line<'a>(index: &'a Index, names: &'a HashMap<i64, Opening>, v: View<'_>) -> GameLine<'a> {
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
        opponent: &index.players[v.opponent() as usize].name,
        elo: rating(v.own()),
        opponent_elo: rating(v.other()),
        outcome: v.outcome(),
        date: v.game.day,
        event: &index.events[v.game.event as usize],
        plies: v.game.plies,
        opening,
    }
}

#[derive(Default, Serialize)]
struct Peak {
    elo: u16,
    date: Day,
}

#[derive(Serialize)]
struct Length {
    from: u32,
    to: Option<u32>,
    #[serde(flatten)]
    tally: Tally,
}

#[derive(Serialize)]
struct Opponent<'a> {
    name: &'a str,
    elo: Option<u16>,
    #[serde(flatten)]
    tally: Tally,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile<'a> {
    name: &'a str,
    /// Dates of all games, regardless of the chosen period.
    first: Day,
    last: Day,
    /// Start of the chosen period.
    from: Option<Day>,
    ratings: Vec<RatingLine>,
    total: Tally,
    white: Tally,
    black: Tally,
    stronger: Tally,
    equal: Tally,
    weaker: Tally,
    lengths: Vec<Length>,
    average_moves: Option<f64>,
    opponents: Vec<Opponent<'a>>,
    opponent_count: usize,
    form: Vec<GameLine<'a>>,
    white_openings: Vec<Node>,
    black_openings: Vec<Node>,
}

fn build<'a>(index: &'a Index, names: &'a HashMap<i64, Opening>, person: &[u32], from: Day) -> Profile<'a> {
    let views: Vec<View<'_>> = index.of(person, from).collect();
    let days: Vec<Day> = index.of(person, Day::default()).map(|v| v.game.day).collect();
    let mut sides = [Tally::default(), Tally::default()];
    let mut versus = [Tally::default(), Tally::default(), Tally::default()];
    let mut total = Tally::default();
    let mut opponents: HashMap<u32, (Tally, u16)> = HashMap::new();
    let mut lengths: Vec<Length> = (0..=LONGEST / BUCKET)
        .map(|i| Length {
            from: i * BUCKET + 1,
            to: ((i + 1) * BUCKET < LONGEST).then_some((i + 1) * BUCKET),
            tally: Tally::default(),
        })
        .collect();
    let mut plies = 0u64;
    for &v in &views {
        total.add(v);
        sides[v.side].add(v);
        if let Some(group) = v.versus() {
            versus[group as usize].add(v);
        }
        let opponent = opponents.entry(v.opponent()).or_default();
        opponent.0.add(v);
        opponent.1 = if v.other() > 0 { v.other() } else { opponent.1 };
        let moves = v.game.plies.div_ceil(2).clamp(1, LONGEST);
        lengths[((moves - 1) / BUCKET) as usize].tally.add(v);
        plies += u64::from(v.game.plies);
    }
    let opponent_count = opponents.len();
    let mut opponents: Vec<_> = opponents
        .into_iter()
        .map(|(id, (tally, elo))| Opponent { name: &index.players[id as usize].name, elo: rating(elo), tally })
        .collect();
    opponents.sort_by(|a, b| b.tally.games.cmp(&a.tally.games).then_with(|| b.elo.cmp(&a.elo)).then_with(|| a.name.cmp(b.name)));
    opponents.truncate(10);
    let [white, black] = sides;
    let [stronger, equal, weaker] = versus;
    let average_moves = (!views.is_empty()).then(|| (plies as f64 / 2.0 / views.len() as f64 * 10.0).round() / 10.0);
    let tree = |side: usize| Tree::build(names, views.iter().copied().filter(|v| v.side == side));
    Profile {
        name: person.first().map_or("", |id| &index.players[*id as usize].name),
        first: days.iter().find(|d| d.0 > 0).copied().unwrap_or_default(),
        last: days.last().copied().unwrap_or_default(),
        from: (from > Day::default()).then_some(from),
        ratings: ratings(views.iter().copied()),
        total,
        white,
        black,
        stronger,
        equal,
        weaker,
        lengths,
        average_moves,
        opponents,
        opponent_count,
        form: views.iter().rev().take(40).map(|v| line(index, names, *v)).collect(),
        white_openings: tree(0),
        black_openings: tree(1),
    }
}

fn mine() -> String {
    "mine".into()
}

/// The result borrows from the index, so it becomes text while the index is at hand.
fn text(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|e| StoreError::Invalid(e.to_string()))
}

fn json(body: String) -> impl IntoResponse {
    ([(axum::http::header::CONTENT_TYPE, "application/json")], body)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchQuery {
    #[serde(default = "mine")]
    source: String,
    #[serde(default)]
    q: String,
    #[serde(default)]
    min_elo: u16,
    limit: Option<usize>,
}

async fn search(State(app): State<App>, Query(q): Query<SearchQuery>) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    if q.q.len() > 200 {
        return Err(bad("the name is too long"));
    }
    let limit = q.limit.unwrap_or(12).min(100);
    Ok(json(blocking(move || text(&find(&*index(&store)?, &q.q, q.min_elo, limit))).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileQuery {
    #[serde(default = "mine")]
    source: String,
    name: String,
    #[serde(default)]
    months: u32,
}

async fn profile(State(app): State<App>, Query(q): Query<ProfileQuery>) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    let body = blocking(move || {
        let index = index(&store)?;
        let person = index.person(&q.name)?;
        let last = index.of(&person, Day::default()).next_back().map_or(Day::default(), |v| v.game.day);
        let from = if q.months == 0 { Day::default() } else { last.back(q.months) };
        text(&build(&index, &app.inner.openings, &person, from))
    });
    Ok(json(body.await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GamesQuery {
    #[serde(default = "mine")]
    source: String,
    name: String,
    #[serde(default)]
    from: String,
    opponent: Option<String>,
    versus: Option<Versus>,
}

/// Newest first. Serves the two questions the filter of the game list cannot express: one opponent, and stronger or weaker.
async fn games(State(app): State<App>, Query(q): Query<GamesQuery>) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    let body = blocking(move || {
        let index = index(&store)?;
        let opponent = q.opponent.as_deref().map(|n| index.person(n)).transpose()?;
        let person = index.person(&q.name)?;
        let games = index.of(&person, Day::parse(&q.from)).rev();
        let wanted = games.filter(|v| {
            opponent.as_ref().is_none_or(|o| o.contains(&v.opponent())) && q.versus.is_none_or(|x| v.versus() == Some(x))
        });
        text(&wanted.take(MAX_GAMES).map(|v| line(&index, &app.inner.openings, v)).collect::<Vec<_>>())
    });
    Ok(json(body.await?))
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
    fn profile_counts_from_the_players_side() {
        let (dir, store, _) = sample("profile");
        let index = index(&store).unwrap();
        let names = HashMap::new();
        let id = &index.person("stein, emil").unwrap();
        let p = build(&index, &names, id, Day::default());
        assert_eq!(p.name, "Stein, Emil");
        assert_eq!((p.total.games, p.total.win, p.total.draw, p.total.loss), (3, 0, 1, 2));
        assert_eq!((p.white.games, p.black.games), (2, 1));
        assert_eq!((p.stronger.games, p.equal.games, p.weaker.games), (0, 0, 2));
        assert_eq!(p.ratings.iter().map(|l| l.peak.elo).collect::<Vec<_>>(), [2210]);
        // Expected 0.76 of a point per game, scored a quarter.
        assert!((p.total.expected - 1.519).abs() < 0.01 && p.total.rated == 2);
        // Both move orders reach the same position.
        let end = &p.white_openings[0].children[0].children[0].children[0];
        assert_eq!((end.san.as_str(), end.tally.games), ("e6", 2));
        assert!(Day::parse("2025-02-11").back(3) == Day::parse("2024-11-11"));
        assert_eq!(build(&index, &names, id, Day::parse("2025")).total.games, 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn search_ranks_and_follows_changes() {
        let (dir, store, collection) = sample("search");
        let names = |q: &str| find(&index(&store).unwrap(), q, 0, 10).iter().map(|s| s.name.to_owned()).collect::<Vec<_>>();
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
            assert_eq!(find(&index, q, 0, 10).iter().map(|s| s.games).collect::<Vec<_>>(), [2], "{q}");
        }
        assert_eq!(index.of(&index.person("özdemir, ali").unwrap(), Day::default()).count(), 2);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn several_names_of_one_person_share_a_profile() {
        let (dir, store, _) = sample("person");
        let index = index(&store).unwrap();
        let names = HashMap::new();
        let person = index.person("Nobody; \"berg, anna\"; Bergmann, Jo").unwrap();
        let p = build(&index, &names, &person, Day::default());
        assert_eq!((p.name, p.total.games, p.total.win, p.total.draw), ("Berg, Anna", 3, 2, 1));
        assert_eq!((p.white.games, p.black.games, p.opponent_count), (1, 2, 1));
        assert!(p.first == Day::parse("2023") && p.last == Day::parse("2025-04-02"));
        // Games between the names count once, with White.
        let both = index.person("Stein, Emil; Berg, Anna").unwrap();
        let p = build(&index, &names, &both, Day::default());
        assert_eq!((p.total.games, p.white.games, p.black.games), (3, 3, 0));
        assert!(matches!(index.person("Nobody; Berg"), Err(StoreError::NotFound)));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn games_against_the_computer_leave_the_profile_alone() {
        let (dir, store, collection) = sample("computer");
        let game = "[Site \"Lucena Trainer\"]\n[White \"Berg, Anna\"]\n[Black \"Maia 1500\"]\n[BlackElo \"1500\"]\n\n1. e4 0-1\n";
        let mut games = Vec::new();
        pgn::read::<_, std::io::Error>(game.as_bytes(), true, |g| {
            games.extend(g);
            Ok(())
        })
        .unwrap();
        store.insert(collection, &games, false).unwrap();
        assert_eq!(store.ids(&crate::store::Filter::default()).unwrap().len(), 4, "the list has all games");
        let index = index(&store).unwrap();
        assert_eq!(index.of(&index.person("Berg, Anna").unwrap(), Day::default()).count(), 2);
        assert!(find(&index, "maia", 0, 10).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn time_controls() {
        let is = |event, control, want: Option<Speed>| assert!(speed(event, control) == want, "{event} {control}");
        is("Rated Bullet game", "60+0", Some(Speed::Bullet));
        is("Super Rapid & Blitz", "25+10", Some(Speed::Rapid));
        is("Super Rapid & Blitz", "5+2", Some(Speed::Blitz));
        is("Open", "180+2", Some(Speed::Blitz));
        is("Open", "90+30", Some(Speed::Classical));
        is("Open", "40/7200:0+10", Some(Speed::Classical));
        is("Open", "", None);
    }

    #[test]
    fn ratings_of_different_lists_stay_apart() {
        let game = |id, day, elo, speed| Entry {
            id,
            players: [0, 1],
            elo: [elo, 2000],
            score: Some(2),
            day: Day(day),
            event: 0,
            plies: 0,
            speed,
            moves: [0; PLIES],
            known: 0,
        };
        let games = [
            game(1, 20260101, 2754, Some(Speed::Classical)),
            game(2, 20260102, 2700, Some(Speed::Rapid)),
            game(3, 20260103, 2700, None),
            game(4, 20260104, 2754, Some(Speed::Rapid)),
            game(5, 20260105, 2765, None),
        ];
        let lines = ratings(games.iter().map(|g| View::new(g, &[0])));
        let elos: Vec<Vec<u16>> = lines.iter().map(|l| l.points.iter().map(|p| p.elo).collect()).collect();
        assert_eq!(elos, [vec![2754, 2754, 2765], vec![2700, 2700]]);
    }
}
