//! Tournaments: recognised from the stored games, with standings, rounds and openings.
//!
//! The games are an excerpt (the broadcast reference leaves out everybody below 2000), so nothing here assumes that
//! a tournament is complete. Places and tie-breaks only exist where the games prove them.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    sync::{Arc, LazyLock, Mutex, PoisonError},
    time::SystemTime,
};

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Position};

use crate::{
    api::{App, Failure, Opening, Reply, blocking},
    chess,
    store::{OWN, Result, Store, StoreError},
};

pub fn routes() -> Router<App> {
    Router::new().route("/events", get(list)).route("/events/detail", get(detail))
}

/// Games of one event name that are further apart than this belong to different editions.
const EDITION_GAP_DAYS: i64 = 100;
const REUSED_GAP_DAYS: i64 = 60;
/// Sub-events of one festival start within this many days of each other.
const FAMILY_DAYS: i64 = 45;
const COLUMNS: &str =
    "id, white, black, white_elo, black_elo, result, date, event, round, eco, time_control, plies, extra, fingerprint";

struct Game {
    id: i64,
    white: String,
    black: String,
    white_elo: Option<u16>,
    black_elo: Option<u16>,
    result: String,
    date: String,
    event: String,
    round: String,
    eco: String,
    time_control: String,
    plies: u32,
    white_title: Option<String>,
    black_title: Option<String>,
    fingerprint: i64,
    /// Tournament and round of a Lichess broadcast, as written in its address.
    broadcast: Option<(String, String)>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    RoundRobin,
    Swiss,
    Knockout,
    Team,
    Match,
    Arena,
    /// Too few games to tell.
    Excerpt,
}

#[derive(Clone, Debug, Serialize)]
struct Name {
    name: String,
    title: Option<String>,
    elo: Option<u16>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    key: String,
    name: String,
    from: String,
    to: String,
    games: usize,
    players: usize,
    rounds: usize,
    average_elo: Option<u16>,
    top: Vec<Name>,
    kind: Kind,
    engines: bool,
    complete: bool,
}

struct Entry {
    summary: Summary,
    slug: String,
    family: Option<(String, String)>,
    filter: GamesFilter,
    ids: Vec<i64>,
}

struct Catalog {
    entries: Vec<Entry>,
    index: HashMap<String, usize>,
}

/// Finds the same games in the games window.
#[derive(Clone, Serialize)]
struct GamesFilter {
    event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Standing {
    #[serde(flatten)]
    player: Name,
    /// Separate round robins inside one tournament are counted from 0.
    group: usize,
    rank: Option<usize>,
    points: f64,
    games: usize,
    wins: usize,
    draws: usize,
    losses: usize,
    /// Rounds without a known game.
    missing: usize,
    opponents: Option<u16>,
    performance: Option<u16>,
    /// Sonneborn-Berger in round robins, Buchholz in Swiss tournaments.
    tiebreak: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Round {
    /// Set for plain rounds, which the app names in the user's language.
    number: Option<u32>,
    name: String,
    /// Tie-breaks and armageddon games do not count in the standings.
    extra: bool,
    from: String,
    to: String,
    /// Games that were played at least, judged by the board numbers.
    boards: usize,
    games: Vec<Pairing>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Pairing {
    id: i64,
    board: Option<u32>,
    /// Positions in the standings.
    white: usize,
    black: usize,
    result: String,
    eco: String,
    plies: u32,
}

struct Table {
    standings: Vec<Standing>,
    rounds: Vec<Round>,
    kind: Kind,
    groups: usize,
    complete: bool,
    /// Rounds the standings are about, including ones without any known game.
    expected_rounds: usize,
    missing_games: usize,
}

#[derive(Serialize)]
struct OpeningStat {
    eco: String,
    name: String,
    white: usize,
    draws: usize,
    black: usize,
    variations: Vec<OpeningStat>,
}

#[derive(Serialize)]
struct Sibling {
    key: String,
    name: String,
    games: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Detail {
    summary: Summary,
    siblings: Vec<Sibling>,
    filter: GamesFilter,
    time_control: Option<String>,
    groups: usize,
    expected_rounds: usize,
    missing_games: usize,
    standings: Vec<Standing>,
    rounds: Vec<Round>,
    openings: Vec<OpeningStat>,
}

// ---- Names ----

const BROADCAST: &str = "lichess.org/broadcast/";

fn broadcast(text: &str) -> Option<(String, String)> {
    let mut parts = text[text.find(BROADCAST)? + BROADCAST.len()..].split(['/', '"', '?']);
    let (event, round) = (parts.next()?, parts.next()?);
    (!event.is_empty() && !round.is_empty()).then(|| (event.to_owned(), round.to_owned()))
}

/// "norway-chess-2026--women" and "norway-chess-2026-women" are the same address before and after a change at Lichess.
fn single_dashes(slug: &str) -> String {
    slug.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-")
}

/// Large opens are broadcast in slices of boards or matches. Returns the address without the slice.
fn without_slice(slug: &str) -> Option<&str> {
    for end in ["-lower-boards", "-top-boards", "-upper-boards"] {
        if let Some(rest) = slug.strip_suffix(end) {
            return Some(rest);
        }
    }
    let number = |t: &str| !t.is_empty() && t.len() <= 3 && t.bytes().all(|b| b.is_ascii_digit());
    let (rest, _) = slug.rsplit_once('-').filter(|(_, n)| number(n))?;
    let (rest, range) = rest.rsplit_once('-').filter(|(_, n)| number(n)).map_or((rest, false), |(r, _)| (r, true));
    let (rest, word) = rest.rsplit_once('-')?;
    let slice = matches!(word, "boards" | "matches" | "tables" | "mecze" | "mecz") || range && matches!(word, "match" | "board");
    slice.then_some(rest)
}

/// Words that only name a part of a tournament.
fn is_part(token: &str) -> bool {
    const PARTS: [&str; 17] = [
        "open",
        "women",
        "men",
        "girls",
        "boys",
        "blitz",
        "rapid",
        "classical",
        "group",
        "masters",
        "challengers",
        "a",
        "b",
        "c",
        "d",
        "juniors",
        "seniors",
    ];
    PARTS.contains(&token) || (token.len() == 3 && token.starts_with(['u', 'o', 'g', 'b']) && token[1..].parse::<u8>().is_ok())
}

fn is_year(token: &str) -> bool {
    matches!(token.len(), 4 | 6 | 8) && token.starts_with("20") && token.bytes().all(|b| b.is_ascii_digit())
}

/// Splits the address into festival and sub-event, for example "norway-chess-2026" and "women".
fn family(raw: &str) -> (String, String) {
    let slug = single_dashes(raw);
    let tokens: Vec<&str> = slug.split('-').collect();
    if let Some(mut at) = tokens.iter().skip(1).position(|t| is_year(t)).map(|i| i + 2) {
        // A season such as "2025-26".
        let next = tokens[at - 1][2..].parse::<u32>().map(|y| y + 1);
        if tokens.get(at).is_some_and(|t| t.len() == 2 && t.parse() == next) {
            at += 1;
        }
        return (tokens[..at].join("-"), tokens[at..].join("-"));
    }
    if let Some((head, tail)) = raw.split_once("--") {
        return (single_dashes(head), single_dashes(tail));
    }
    let at = tokens.iter().rposition(|t| !is_part(t)).map_or(tokens.len(), |i| i + 1);
    (tokens[..at].join("-"), tokens[at..].join("-"))
}

fn pretty(slug: &str) -> String {
    const SMALL: [&str; 19] =
        ["of", "the", "and", "for", "in", "at", "de", "del", "la", "el", "do", "da", "di", "der", "des", "vs", "y", "with", "to"];
    const CAPITALS: [&str; 19] = [
        "fide", "gm", "im", "wgm", "wim", "fm", "wfm", "cm", "irt", "tcec", "gct", "usa", "us", "uk", "ny", "nz", "wr", "iccd",
        "gpu",
    ];
    let roman = |t: &str| t.len() > 1 && t.bytes().all(|b| matches!(b, b'i' | b'v' | b'x'));
    let mut out = String::new();
    for (i, token) in slug.split('-').filter(|t| !t.is_empty()).enumerate() {
        if i > 0 {
            out.push(' ');
        }
        let digits = token.bytes().all(|b| b.is_ascii_digit());
        let short = |from: usize| &token[from..];
        if digits && token.len() == 6 && token[2..4].parse::<u8>().ok().map(|y| y + 1) == short(4).parse().ok() {
            out.push_str(&format!("{}/{}", &token[..4], short(4)));
        } else if digits && token.len() == 8 && is_year(short(4)) {
            out.push_str(&format!("{}/{}", &token[..4], short(6)));
        } else if CAPITALS.contains(&token)
            || roman(token)
            || (token.len() > 1 && token.is_ascii() && short(1).parse::<u8>().is_ok())
        {
            out.push_str(&token.to_uppercase());
        } else if i > 0 && SMALL.contains(&token) {
            out.push_str(token);
        } else {
            let mut chars = token.chars();
            out.extend(chars.next().into_iter().flat_map(char::to_uppercase));
            out.push_str(chars.as_str());
        }
    }
    out
}

/// The same reduction Lichess applies to titles, as far as Latin letters go.
fn slugify(title: &str) -> String {
    let mut out = String::new();
    for c in title.chars().flat_map(char::to_lowercase) {
        match c {
            'a'..='z' | '0'..='9' => out.push(c),
            'à'..='å' | 'ă' | 'ą' | 'ā' => out.push('a'),
            'æ' => out.push_str("ae"),
            'ç' | 'ć' | 'č' => out.push('c'),
            'ď' | 'đ' => out.push('d'),
            'è'..='ë' | 'ę' | 'ě' | 'ē' | 'ė' => out.push('e'),
            'ğ' => out.push('g'),
            'ì'..='ï' | 'ı' | 'ī' => out.push('i'),
            'ł' | 'ľ' => out.push('l'),
            'ñ' | 'ń' | 'ň' => out.push('n'),
            'ò'..='ö' | 'ø' | 'ő' => out.push('o'),
            'ř' => out.push('r'),
            'ś' | 'š' | 'ş' | 'ș' => out.push('s'),
            'ß' => out.push_str("ss"),
            'ť' | 'ţ' | 'ț' => out.push('t'),
            'ù'..='ü' | 'ű' | 'ů' | 'ū' => out.push('u'),
            'ý' | 'ÿ' => out.push('y'),
            'ź' | 'ż' | 'ž' => out.push('z'),
            c if c.is_whitespace() || c == '-' => out.push('-'),
            _ => {}
        }
    }
    single_dashes(&out)
}

/// The organisers' own spelling is better than an address, but only if it says the same.
fn broadcast_name(slug: &str, games: &[&Game]) -> String {
    let (head, tail) = family(slug);
    let titles: HashSet<&str> = games.iter().map(|g| g.event.as_str()).filter(|e| e.chars().any(char::is_lowercase)).collect();
    let find = |wanted: &str| titles.iter().filter(|t| slugify(t) == wanted).min().map(|t| (*t).to_owned());
    if let Some(title) = find(&single_dashes(slug)) {
        return title;
    }
    if slug.split('-').all(is_part) {
        // "group-a-open" says nothing; take what the organiser wrote.
        let mut count: BTreeMap<&str, usize> = BTreeMap::new();
        for g in games.iter().filter(|g| is_tournament(&g.event) && !g.event.contains(": ")) {
            *count.entry(&g.event).or_default() += 1;
        }
        if let Some((title, _)) = count.into_iter().max_by_key(|(_, n)| *n) {
            return title.to_owned();
        }
    }
    let head = find(&head).unwrap_or_else(|| pretty(&head));
    if tail.is_empty() {
        return head;
    }
    // Without a clear cut in the address the last words simply belong to the name.
    let cut = slug.contains("--") || head.ends_with(|c: char| c.is_ascii_digit());
    format!("{head}{}{}", if cut { " · " } else { " " }, pretty(&tail))
}

/// Events that only describe the kind of game ("Rated Blitz game") are no tournaments.
fn is_tournament(event: &str) -> bool {
    let e = event.to_lowercase();
    let e = e.trim();
    let casual = (e.starts_with("rated ") || e.starts_with("casual ")) && e.ends_with("game");
    !(casual
        || matches!(e, "" | "?" | "-" | "live chess" | "live chess - chess960" | "let's play!" | "let's play" | "friendly game"))
}

fn words(name: &str) -> Vec<String> {
    let mut out: Vec<String> =
        name.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_owned).collect();
    out.sort_unstable();
    out
}

/// Whether one name is the other with left out or abbreviated parts: "Carlsen, M" and "Carlsen, Magnus".
fn shortened(a: &[String], b: &[String]) -> bool {
    let (short, long) = if (a.len(), a.concat().len()) <= (b.len(), b.concat().len()) { (a, b) } else { (b, a) };
    let mut left: Vec<&String> = long.iter().collect();
    let mut initials = Vec::new();
    let mut full = 0;
    for w in short {
        if let Some(i) = left.iter().position(|l| *l == w) {
            left.remove(i);
            full += usize::from(w.chars().count() > 2);
        } else {
            initials.push(w);
        }
    }
    // One common surname alone proves nothing.
    let enough = full >= 2 || (full == 1 && !initials.is_empty());
    enough
        && initials.iter().all(|w| {
            let mut chars = w.chars();
            let first = chars.next();
            let found = chars.next().is_none().then(|| left.iter().position(|l| l.chars().next() == first)).flatten();
            found.map(|i| left.remove(i)).is_some()
        })
}

// ---- Rounds ----

fn round_number(slug: &str) -> Option<u32> {
    let (word, n) = slug.split_once('-')?;
    let known = ["round", "runde", "ronda", "ronde", "runda", "rodada", "turno", "kolo", "tour", "game", "partie"];
    known.contains(&word).then(|| n.parse().ok()).flatten()
}

fn is_extra(slug: &str) -> bool {
    ["tiebreak", "tie-break", "armageddon", "stichkampf"].iter().any(|w| slug.contains(w))
}

/// Order of knockout stages when nothing better is known; 0 for ordinary rounds.
fn stage(slug: &str) -> u32 {
    let has = |list: &[&str]| list.iter().any(|w| slug.contains(w));
    if let Some(n) = slug.split("round-of-").nth(1).and_then(|r| r.split('-').next()?.parse::<u32>().ok()) {
        return 1000_u32.saturating_sub(n);
    }
    match () {
        () if has(&["quarter", "viertelfinale", "cuartos"]) => 2000,
        () if has(&["semi", "halve-finale", "halbfinal", "demi-final"]) => 3000,
        () if has(&["bronze", "3rd-place", "third-place"]) => 4000,
        () if has(&["final"]) => 5000,
        () => 0,
    }
}

fn is_team(slug: &str) -> bool {
    const WORDS: [&str; 16] = [
        "team",
        "teams",
        "league",
        "superleague",
        "olympiad",
        "4ncl",
        "equipos",
        "equipes",
        "equipas",
        "squadre",
        "druzynowe",
        "interclubes",
        "interclubs",
        "mm",
        "lig",
        "klubblag",
    ];
    let single =
        slug.contains("individual") || slug.contains("4ncl-easter") || slug.contains("mind-sports") || slug.contains("congress");
    let team = |t: &str| WORDS.contains(&t) || t.ends_with("liga") || t.contains("mannschaft");
    !single && (slug.contains("club-cup") || slug.split(['-', ' ']).any(team))
}

struct Group<'a> {
    key: String,
    /// Address without slices, or the event name.
    slug: String,
    /// The name alone does not identify the games.
    dated: bool,
    games: Vec<&'a Game>,
}

/// Board numbers are the second part of round tags such as "9.25".
fn split_round(tag: &str) -> (Option<u32>, Option<u32>) {
    let mut parts = tag.split('.').map(|p| p.trim().parse().ok());
    (parts.next().flatten(), parts.next().flatten())
}

fn days(date: &str) -> Option<i64> {
    let mut parts = date.split(['-', '.']).map(|p| p.parse::<i64>().ok());
    let y = parts.next()??;
    let (m, d) = (parts.next().flatten().unwrap_or(1), parts.next().flatten().unwrap_or(1));
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    Some(y * 365 + y / 4 - y / 100 + y / 400 + (m * 306 + 5) / 10 + d)
}

fn grouped(games: &[Game]) -> Vec<Group<'_>> {
    let mut broadcasts: BTreeMap<String, Vec<&Game>> = BTreeMap::new();
    let mut slugs: HashMap<&str, String> = HashMap::new();
    let mut others: BTreeMap<String, Vec<&Game>> = BTreeMap::new();
    for g in games {
        if let Some((event, _)) = &g.broadcast {
            let key = slugs.entry(event).or_insert_with(|| {
                let slug = single_dashes(event);
                without_slice(&slug).map(str::to_owned).unwrap_or(slug)
            });
            if let Some(list) = broadcasts.get_mut(key) {
                list.push(g);
            } else {
                broadcasts.insert(key.clone(), vec![g]);
            }
        } else if is_tournament(&g.event) {
            others.entry(g.event.trim().to_lowercase()).or_default().push(g);
        }
    }
    let mut out = Vec::new();
    for (slug, games) in broadcasts {
        // Several organisers use an address such as "group-a-open". Elsewhere a gap is more likely a wrong date.
        let parts = if slug.split('-').all(is_part) { editions(games, REUSED_GAP_DAYS) } else { vec![games] };
        let several = parts.len() > 1;
        for games in parts {
            let start = if several { games.first().map(|g| format!("@{}", g.date)).unwrap_or_default() } else { String::new() };
            out.push(Group { key: format!("broadcast/{slug}{start}"), slug: slug.clone(), dated: several, games });
        }
    }
    for (name, games) in others {
        for games in editions(games, EDITION_GAP_DAYS) {
            let start = games.first().map(|g| g.date.clone()).unwrap_or_default();
            out.push(Group { key: format!("event/{name}@{start}"), slug: name.clone(), dated: true, games });
        }
    }
    out
}

/// Splits games of one name where nothing was played for more than `gap` days.
fn editions(mut games: Vec<&Game>, gap: i64) -> Vec<Vec<&Game>> {
    games.sort_by(|a, b| (&a.date, a.id).cmp(&(&b.date, b.id)));
    let mut out: Vec<Vec<&Game>> = Vec::new();
    for g in games {
        let near = |last: &&Game| match (days(&last.date), days(&g.date)) {
            (Some(a), Some(b)) => b - a <= gap,
            (a, b) => a.is_none() && b.is_none(),
        };
        match out.last_mut().filter(|e| e.last().is_some_and(near)) {
            Some(edition) => edition.push(g),
            None => out.push(vec![g]),
        }
    }
    out
}

// ---- Standings ----

/// FIDE's table 8.1a: rating difference for a score of 50, 51, … 100 percent.
const DIFFERENCE: [i32; 51] = [
    0, 7, 14, 21, 29, 36, 43, 50, 57, 65, 72, 80, 87, 95, 102, 110, 117, 125, 133, 141, 149, 158, 166, 175, 184, 193, 202, 211,
    220, 230, 240, 251, 262, 273, 284, 296, 309, 322, 336, 351, 366, 383, 401, 422, 444, 470, 501, 538, 589, 677, 800,
];
/// Fewer games say nothing about a performance.
const PERFORMANCE_GAMES: usize = 4;

fn performance(opponents: u16, half_points: usize, games: usize) -> u16 {
    let percent = (half_points * 50 + games / 2) / games;
    let difference = if percent >= 50 { DIFFERENCE[percent - 50] } else { -DIFFERENCE[50 - percent] };
    u16::try_from(i32::from(opponents) + difference).unwrap_or(0)
}

fn mean(sum: u64, count: u64) -> Option<u16> {
    (count > 0).then(|| u16::try_from((sum + count / 2) / count).ok()).flatten()
}

#[derive(Default)]
struct Person {
    words: Vec<String>,
    spellings: BTreeMap<String, usize>,
    titles: BTreeMap<String, usize>,
    elo: (u64, u64),
    rounds: BTreeSet<usize>,
}

impl Person {
    fn rating(&self) -> Option<u16> {
        mean(self.elo.0, self.elo.1)
    }

    fn absorb(&mut self, other: Self) {
        for (name, n) in other.spellings {
            *self.spellings.entry(name).or_default() += n;
        }
        for (title, n) in other.titles {
            *self.titles.entry(title).or_default() += n;
        }
        self.elo = (self.elo.0 + other.elo.0, self.elo.1 + other.elo.1);
        self.rounds.extend(other.rounds);
    }

    fn name(&self) -> Name {
        let common = self.spellings.iter().max_by_key(|(name, n)| (name.contains(','), **n));
        Name {
            name: common.map(|(n, _)| n.clone()).unwrap_or_default(),
            title: self.titles.iter().max_by_key(|(_, n)| **n).map(|(t, _)| t.clone()),
            elo: self.rating(),
        }
    }
}

/// Finds the people behind the names. Returns them and, per game, who played White and Black.
fn people(games: &[&Game], round_of: &[usize]) -> (Vec<Person>, Vec<(usize, usize)>) {
    let mut list: Vec<Person> = Vec::new();
    let mut by_name: HashMap<&str, usize> = HashMap::new();
    let mut by_words: HashMap<Vec<String>, usize> = HashMap::new();
    let mut seats = Vec::with_capacity(games.len());
    for (g, round) in games.iter().zip(round_of) {
        let mut seat = |name: &'_ str, elo: Option<u16>, title: &Option<String>, by_name_key: Option<usize>| {
            let i = by_name_key.unwrap_or_else(|| {
                let w = words(name);
                *by_words.entry(w.clone()).or_insert_with(|| {
                    list.push(Person { words: w, ..Person::default() });
                    list.len() - 1
                })
            });
            let p = &mut list[i];
            if let Some(n) = p.spellings.get_mut(name) {
                *n += 1;
            } else {
                p.spellings.insert(name.to_owned(), 1);
            }
            if let Some(t) = title {
                *p.titles.entry(t.clone()).or_default() += 1;
            }
            if let Some(e) = elo {
                p.elo = (p.elo.0 + u64::from(e), p.elo.1 + 1);
            }
            p.rounds.insert(*round);
            i
        };
        let w = seat(&g.white, g.white_elo, &g.white_title, by_name.get(g.white.as_str()).copied());
        let b = seat(&g.black, g.black_elo, &g.black_title, by_name.get(g.black.as_str()).copied());
        by_name.insert(&g.white, w);
        by_name.insert(&g.black, b);
        seats.push((w, b));
    }
    // Merge shortened names if nothing speaks against it: same rating, never in the same round, only one candidate.
    let mut shared: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, p) in list.iter().enumerate() {
        for w in p.words.iter().filter(|w| w.chars().count() > 2) {
            shared.entry(w).or_default().push(i);
        }
    }
    let mut same: Vec<Vec<usize>> = vec![Vec::new(); list.len()];
    for (i, p) in list.iter().enumerate() {
        let near: BTreeSet<usize> =
            p.words.iter().filter_map(|w| shared.get(w.as_str())).flatten().copied().filter(|j| *j > i).collect();
        for j in near {
            let q = &list[j];
            let close = p.rating().zip(q.rating()).is_some_and(|(a, b)| a.abs_diff(b) <= 20);
            if close && shortened(&p.words, &q.words) && p.rounds.is_disjoint(&q.rounds) {
                same[i].push(j);
                same[j].push(i);
            }
        }
    }
    let target: Vec<usize> = (0..list.len())
        .map(|i| match same[i].as_slice() {
            [j] if same[*j].len() == 1 => i.min(*j),
            _ => i,
        })
        .collect();
    let mut place = vec![0; list.len()];
    let mut out: Vec<Person> = Vec::new();
    for (i, p) in list.into_iter().enumerate() {
        if target[i] == i {
            place[i] = out.len();
            out.push(p);
        } else {
            place[i] = place[target[i]];
            out[place[i]].absorb(p);
        }
    }
    (out, seats.into_iter().map(|(w, b)| (place[w], place[b])).collect())
}

/// Half points of White, or nothing for an unfinished game.
fn half_points(result: &str) -> Option<usize> {
    match result {
        "1-0" => Some(2),
        "1/2-1/2" => Some(1),
        "0-1" => Some(0),
        _ => None,
    }
}

/// How often everybody meets in a round robin, or nothing if the pairings do not look like one.
fn meetings(n: usize, pairs: &[usize], rounds: usize) -> Option<usize> {
    if !(4..=30).contains(&n) {
        return None;
    }
    let all = n * (n - 1) / 2;
    let met = pairs.len();
    // Few players who all play in every round and never meet twice: a round robin that is not finished yet.
    if n <= 14 && rounds >= 3 && met * 2 == rounds * n && met == pairs.iter().sum::<usize>() {
        return Some(1);
    }
    // Six rounds among ten players can still be a round robin that is cut off, but it can also be a Swiss tournament.
    if met * 100 < all * 95 && (met * 100 < all * 70 || rounds + 1 < n) {
        return None;
    }
    let mut counts: BTreeMap<usize, usize> = BTreeMap::new();
    for c in pairs {
        *counts.entry(*c).or_default() += 1;
    }
    counts.into_iter().max_by_key(|(times, pairs)| (*pairs, *times)).map(|(times, _)| times)
}

fn components(n: usize, pairs: &HashMap<(usize, usize), usize>) -> Vec<usize> {
    let mut root: Vec<usize> = (0..n).collect();
    fn find(root: &mut [usize], mut i: usize) -> usize {
        while root[i] != i {
            root[i] = root[root[i]];
            i = root[i];
        }
        i
    }
    for (a, b) in pairs.keys() {
        let (a, b) = (find(&mut root, *a), find(&mut root, *b));
        root[a.max(b)] = a.min(b);
    }
    (0..n).map(|i| find(&mut root, i)).collect()
}

struct RoundDraft {
    slug: String,
    number: Option<u32>,
    majors: BTreeSet<u32>,
    /// Lowest and highest board per broadcast slice.
    boards: BTreeMap<String, (u32, u32)>,
    games: Vec<usize>,
}

fn drafts(games: &[&Game]) -> Vec<RoundDraft> {
    let mut found: BTreeMap<String, RoundDraft> = BTreeMap::new();
    for (i, g) in games.iter().enumerate() {
        let (major, board) = split_round(&g.round);
        let slug = match &g.broadcast {
            Some((_, round)) => single_dashes(round),
            None => major.map_or_else(|| g.round.trim_matches(['?', '-', ' ']).to_owned(), |n| format!("round-{n}")),
        };
        let draft = found.entry(slug).or_insert_with_key(|slug| RoundDraft {
            slug: slug.clone(),
            number: round_number(slug),
            majors: BTreeSet::new(),
            boards: BTreeMap::new(),
            games: Vec::new(),
        });
        draft.majors.extend(major);
        if let Some(b) = board {
            let slice = g.broadcast.as_ref().map(|(event, _)| event.clone()).unwrap_or_default();
            let range = draft.boards.entry(slice).or_insert((b, b));
            *range = (range.0.min(b), range.1.max(b));
        }
        draft.games.push(i);
    }
    let mut out: Vec<RoundDraft> = found.into_values().collect();
    let majors: BTreeSet<_> = out.iter().filter(|d| d.majors.len() == 1).filter_map(|d| d.majors.first()).collect();
    if out.iter().all(|d| d.number.is_some()) {
        out.sort_by_key(|d| d.number);
    } else if majors.len() == out.len() {
        out.sort_by_key(|d| d.majors.first().copied());
    } else {
        let last = |s: &str| s.rsplit('-').find_map(|t| t.parse::<u32>().ok()).unwrap_or(0);
        out.sort_by_key(|d| (stage(&d.slug), is_extra(&d.slug), last(&d.slug), d.slug.clone()));
    }
    out
}

/// Slices such as "boards-67-126" may count from 1 again. Returns what is missing to the real board number.
fn board_offset(slice: &str, lowest: u32) -> u32 {
    let mut end = slice.rsplit('-');
    let (_, first, word) = (end.next(), end.next().and_then(|n| n.parse::<u32>().ok()), end.next());
    first.filter(|f| word == Some("boards") && lowest < *f).map_or(0, |f| f - 1)
}

/// Boards of all slices together.
fn board_count(ranges: &BTreeMap<String, (u32, u32)>) -> usize {
    let mut list: Vec<_> =
        ranges.iter().map(|(slice, r)| (r.0 + board_offset(slice, r.0), r.1 + board_offset(slice, r.0))).collect();
    list.sort_unstable();
    let separate = list.windows(2).all(|w| w[1].0 > w[0].1);
    let highest = list.iter().map(|r| r.1);
    (if separate { highest.max().unwrap_or(0) } else { highest.sum() }) as usize
}

fn table(slug: &str, all: &[&Game]) -> Table {
    let mut known = HashSet::new();
    let games: Vec<&Game> = all.iter().filter(|g| known.insert(g.fingerprint)).copied().collect();
    let drafts = drafts(&games);
    let mut round_of = vec![0; games.len()];
    for (r, d) in drafts.iter().enumerate() {
        for i in &d.games {
            round_of[*i] = r;
        }
    }
    let (persons, seats) = people(&games, &round_of);
    let n = persons.len();
    let extra: Vec<bool> = drafts.iter().map(|d| is_extra(&d.slug)).collect();
    let counted: Vec<usize> =
        (0..games.len()).filter(|i| !extra[round_of[*i]] && half_points(&games[*i].result).is_some()).collect();
    let mut pairs: HashMap<(usize, usize), usize> = HashMap::new();
    for i in &counted {
        let (a, b) = seats[*i];
        *pairs.entry((a.min(b), a.max(b))).or_default() += 1;
    }

    let main: Vec<&RoundDraft> = drafts.iter().zip(&extra).filter(|(_, x)| !**x).map(|(d, _)| d).collect();
    let has_rounds = main.iter().all(|d| !d.slug.is_empty());
    let highest = main.iter().map(|d| d.number).collect::<Option<Vec<_>>>().and_then(|v| v.into_iter().max());
    let mut expected_rounds = main.len().max(highest.map_or(0, |h| h.min(200) as usize));

    let stages = main.iter().filter(|d| stage(&d.slug) > 0).count();
    let named = |list: &[&str]| list.iter().any(|w| slug.contains(w));
    // A "semifinal" with many rounds is a tournament that qualifies for the final.
    let knockout = stages * 3 >= main.len().max(1)
        || named(&["knockout", "playoff", "-ko-", "bracket"])
        || (main.len() < 5 && named(&["quarterfinal", "semifinal"]));
    let root = components(n, &pairs);
    let mut roots: Vec<usize> = root.iter().copied().collect::<BTreeSet<_>>().into_iter().collect();
    let part = |r: usize| {
        let size = root.iter().filter(|x| **x == r).count();
        let met: Vec<usize> = pairs.iter().filter(|((a, _), _)| root[*a] == r).map(|(_, c)| *c).collect();
        (size, met)
    };
    let mut cycles: Vec<usize> = Vec::new();
    let kind = if slug.contains("lichess.org/tournament/") {
        Kind::Arena
    } else if n == 2 {
        Kind::Match
    } else if is_team(slug) {
        Kind::Team
    } else if games.len() < 4 {
        Kind::Excerpt
    } else if knockout {
        Kind::Knockout
    } else {
        cycles = roots.iter().map(|r| part(*r)).map_while(|(size, met)| meetings(size, &met, main.len())).collect();
        if cycles.len() == roots.len() {
            Kind::RoundRobin
        } else if games.len() < 2 * expected_rounds {
            Kind::Excerpt
        } else {
            Kind::Swiss
        }
    };
    if kind != Kind::RoundRobin {
        roots.truncate(1);
    }
    let group = |i: usize| if kind == Kind::RoundRobin { roots.iter().position(|r| *r == root[i]).unwrap_or(0) } else { 0 };

    let mut standings: Vec<Standing> = Vec::with_capacity(n);
    let mut half = vec![0_usize; n];
    let mut opponents: Vec<Vec<(usize, usize)>> = vec![Vec::new(); n];
    let mut played: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); n];
    for i in &counted {
        let (w, b) = seats[*i];
        let score = half_points(&games[*i].result).unwrap_or(0);
        for (me, other, s) in [(w, b, score), (b, w, 2 - score)] {
            half[me] += s;
            opponents[me].push((other, s));
            played[me].insert(round_of[*i]);
        }
    }

    // Board numbers without a game prove that games are missing.
    // Team events number their boards per match, and tie-breaks are not played on every board.
    let numbered = matches!(kind, Kind::RoundRobin | Kind::Swiss | Kind::Excerpt);
    let boards: Vec<usize> = drafts
        .iter()
        .zip(&extra)
        .map(|(d, x)| if numbered && !x { d.games.len().max(board_count(&d.boards)) } else { d.games.len() })
        .collect();
    let gaps: usize = drafts.iter().zip(&boards).zip(&extra).filter(|(_, x)| !**x).map(|((d, b), _)| b - d.games.len()).sum();
    let whole = |i: usize| played[i].len() == expected_rounds;
    let (complete, missing_games) = match kind {
        Kind::RoundRobin => {
            let mut missing = 0;
            let mut fits = true;
            for (r, times) in roots.iter().zip(&cycles) {
                let (size, met) = part(*r);
                let expected = times * size * (size - 1) / 2;
                missing += expected.saturating_sub(met.iter().sum());
                fits &= met.len() == size * (size - 1) / 2 && met.iter().all(|c| c == times);
                fits &= !has_rounds || expected_rounds == times * if size % 2 == 0 { size - 1 } else { size };
            }
            (fits && gaps == 0, missing.max(gaps))
        }
        Kind::Swiss => (has_rounds && gaps == 0 && expected_rounds > 2 && (0..n).all(whole), gaps),
        Kind::Match => (main.len() == expected_rounds && gaps == 0, gaps + expected_rounds - main.len()),
        _ => (false, gaps),
    };

    if has_rounds {
        // A round robin has a fixed length, also when its last rounds are unknown.
        let length = |(r, times): (&usize, &usize)| part(*r).0.next_multiple_of(2).saturating_sub(1) * times;
        expected_rounds = roots.iter().zip(&cycles).map(length).fold(expected_rounds, usize::max);
    }

    for (i, p) in persons.iter().enumerate() {
        let games = opponents[i].len();
        let (sum, count) =
            opponents[i].iter().filter_map(|(o, _)| persons[*o].rating()).fold((0, 0), |(s, c), e| (s + u64::from(e), c + 1));
        let rated = mean(sum, count);
        // Both tie-breaks need the final score of every opponent.
        let tiebreak = (complete && games > 0).then(|| match kind {
            Kind::RoundRobin => Some(opponents[i].iter().map(|(o, s)| half[*o] * s).sum::<usize>() as f64 / 4.0),
            Kind::Swiss => Some(opponents[i].iter().map(|(o, _)| half[*o]).sum::<usize>() as f64 / 2.0),
            _ => None,
        });
        let count_of = |s: usize| opponents[i].iter().filter(|(_, x)| *x == s).count();
        standings.push(Standing {
            player: p.name(),
            group: group(i),
            rank: None,
            points: half[i] as f64 / 2.0,
            games,
            wins: count_of(2),
            draws: count_of(1),
            losses: count_of(0),
            missing: if has_rounds { expected_rounds.saturating_sub(played[i].len()) } else { 0 },
            opponents: rated,
            performance: rated
                .filter(|_| games >= PERFORMANCE_GAMES && count as usize == games)
                .map(|o| performance(o, half[i], games)),
            tiebreak: tiebreak.flatten(),
        });
    }

    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|a, b| {
        let (x, y) = (&standings[*a], &standings[*b]);
        x.group
            .cmp(&y.group)
            .then(half[*b].cmp(&half[*a]))
            .then(y.tiebreak.unwrap_or(0.0).total_cmp(&x.tiebreak.unwrap_or(0.0)))
            .then(y.performance.cmp(&x.performance))
            .then(y.player.elo.cmp(&x.player.elo))
            .then(x.player.name.cmp(&y.player.name))
    });
    let mut place = vec![0; n];
    for (to, from) in order.iter().enumerate() {
        place[*from] = to;
    }
    if complete {
        for i in 0..n {
            let better = (0..n).filter(|j| standings[*j].group == standings[i].group && half[*j] > half[i]).count();
            standings[i].rank = Some(better + 1);
        }
    }
    let mut slots: Vec<Option<Standing>> = standings.into_iter().map(Some).collect();
    let standings: Vec<Standing> = order.iter().filter_map(|i| slots[*i].take()).collect();

    let rounds = drafts
        .iter()
        .enumerate()
        .map(|(r, d)| {
            let dates = || d.games.iter().map(|i| games[*i].date.as_str()).filter(|x| !x.is_empty());
            let board = |g: &Game| {
                let slice = g.broadcast.as_ref().map_or("", |(event, _)| event);
                let lowest = d.boards.get(slice)?.0;
                Some(split_round(&g.round).1? + board_offset(slice, lowest))
            };
            let mut list: Vec<Pairing> = d
                .games
                .iter()
                .map(|i| Pairing {
                    id: games[*i].id,
                    board: board(games[*i]),
                    white: place[seats[*i].0],
                    black: place[seats[*i].1],
                    result: games[*i].result.clone(),
                    eco: games[*i].eco.clone(),
                    plies: games[*i].plies,
                })
                .collect();
            let strength = |p: &Pairing| standings[p.white].player.elo.unwrap_or(0) + standings[p.black].player.elo.unwrap_or(0);
            list.sort_by_key(|p| (p.board.unwrap_or(u32::MAX), std::cmp::Reverse(strength(p)), p.id));
            Round {
                number: d.number.filter(|_| !d.slug.starts_with("game") && !d.slug.starts_with("partie")),
                name: round_name(d, &games),
                extra: extra[r],
                from: dates().min().unwrap_or_default().to_owned(),
                to: dates().max().unwrap_or_default().to_owned(),
                boards: boards[r],
                games: list,
            }
        })
        .collect();
    Table { standings, rounds, kind, groups: roots.len(), complete, expected_rounds, missing_games }
}

/// Broadcasts write "Quarterfinals | Game 2: White - Black" into the event tag.
fn round_name(d: &RoundDraft, games: &[&Game]) -> String {
    let from_event = d.games.iter().find_map(|i| {
        let (name, players) = games[*i].event.split_once(": ")?;
        (players.contains(" - ") && slugify(name) == d.slug).then(|| name.replace(" | ", " · "))
    });
    from_event.unwrap_or_else(|| pretty(&d.slug))
}

// ---- Catalogue ----

fn game(r: &Row<'_>) -> rusqlite::Result<Game> {
    let extra: Vec<(String, String)> =
        r.get_ref(12)?.as_str_or_null()?.and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
    let tag = |name: &str| extra.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()).filter(|v| !v.is_empty() && v != "-");
    Ok(Game {
        id: r.get(0)?,
        white: r.get(1)?,
        black: r.get(2)?,
        white_elo: r.get(3)?,
        black_elo: r.get(4)?,
        result: r.get(5)?,
        date: r.get(6)?,
        event: r.get(7)?,
        round: r.get(8)?,
        eco: r.get(9)?,
        time_control: r.get(10)?,
        plies: r.get(11)?,
        white_title: tag("WhiteTitle"),
        black_title: tag("BlackTitle"),
        fingerprint: r.get(13)?,
        broadcast: ["GameURL", "BroadcastURL"].iter().find_map(|t| broadcast(&tag(t)?)),
    })
}

fn summary(group: &Group<'_>, name: String, table: &Table) -> Summary {
    let dates = || group.games.iter().map(|g| g.date.as_str()).filter(|d| !d.is_empty());
    let (sum, count) = table.standings.iter().filter_map(|s| s.player.elo).fold((0, 0), |(s, c), e| (s + u64::from(e), c + 1));
    let average_elo = mean(sum, count);
    let bots = table.standings.iter().filter(|s| s.player.title.as_deref() == Some("BOT")).count();
    let mut top: Vec<Name> = table.standings.iter().map(|s| s.player.clone()).collect();
    top.sort_by_key(|p| std::cmp::Reverse(p.elo));
    top.truncate(3);
    Summary {
        key: group.key.clone(),
        name,
        from: dates().min().unwrap_or_default().to_owned(),
        to: dates().max().unwrap_or_default().to_owned(),
        games: table.rounds.iter().map(|r| r.games.len()).sum(),
        players: table.standings.len(),
        rounds: table.expected_rounds,
        average_elo,
        top,
        kind: table.kind,
        // No human tournament has an average rating like this.
        engines: bots * 2 > table.standings.len() || average_elo.is_some_and(|e| e > 2900),
        complete: table.complete,
    }
}

/// Runs `work` on all parts at once and joins the results in order.
fn parallel<P: Send, T: Send>(parts: Vec<P>, work: impl Fn(P) -> Result<Vec<T>> + Sync) -> Result<Vec<T>> {
    let work = &work;
    std::thread::scope(|scope| {
        let running: Vec<_> = parts.into_iter().map(|p| scope.spawn(move || work(p))).collect();
        let mut out = Vec::new();
        for thread in running {
            out.extend(thread.join().map_err(|_| StoreError::Invalid("tournament analysis failed".into()))??);
        }
        Ok(out)
    })
}

fn catalog(store: &Store) -> Result<Catalog> {
    let workers = std::thread::available_parallelism().map_or(2, usize::from).min(8);
    let highest: i64 = store.read(|c| Ok(c.query_row("SELECT coalesce(max(id), 0) FROM game", [], |r| r.get(0))?))?;
    let step = highest / i64::try_from(workers).unwrap_or(1) + 1;
    let ranges = (0..).map(|i| i * step).take_while(|from| *from <= highest).collect();
    let games = parallel(ranges, |from: i64| {
        store.read(|conn| {
            let sql = format!("SELECT {COLUMNS} FROM game WHERE id >= ? AND id < ? AND event NOT LIKE 'Rated % game' AND {OWN}");
            let mut q = conn.prepare_cached(&sql)?;
            Ok(q.query_map([from, from + step], game)?.collect::<rusqlite::Result<_>>()?)
        })
    })?;
    let groups = grouped(&games);
    let parts = groups.chunks(groups.len().div_ceil(workers * 4).max(1)).collect();
    let entries: Vec<Entry> = parallel(parts, |part: &[Group<'_>]| Ok(part.iter().map(entry).collect()))?;
    let index = entries.iter().enumerate().map(|(i, e)| (e.summary.key.clone(), i)).collect();
    Ok(Catalog { entries, index })
}

fn entry(group: &Group<'_>) -> Entry {
    let table = table(&group.slug, &group.games);
    let first = group.games.first();
    let raw = first.and_then(|g| g.broadcast.as_ref()).map(|(event, _)| event.as_str());
    let date = |d: Option<&&Game>| d.map(|g| g.date.clone()).filter(|d| group.dated && !d.is_empty());
    let (from, to) = (date(group.games.first()), date(group.games.last()));
    let (name, family, event) = match raw {
        Some(raw) => {
            let sliced = single_dashes(raw) != group.slug;
            let words = group.slug.replace('-', " ");
            let raw = if sliced { &group.slug } else { raw };
            (broadcast_name(raw, &group.games), Some(family(raw)), if sliced { words } else { format!("\"{words}\"") })
        }
        None => {
            let name = first.map(|g| g.event.trim().to_owned()).unwrap_or_default();
            (name.clone(), None, format!("\"{name}\""))
        }
    };
    let filter = GamesFilter { event, from, to };
    let ids = group.games.iter().map(|g| g.id).collect();
    Entry { summary: summary(group, name, &table), slug: group.slug.clone(), family, filter, ids }
}

/// Changes whenever the file or its write-ahead log changes. References never do.
type Version = [Option<(SystemTime, u64)>; 2];
type Catalogs = HashMap<String, (Version, Arc<Catalog>)>;
static CATALOGS: LazyLock<Mutex<Catalogs>> = LazyLock::new(Mutex::default);

fn version(conn: &Connection) -> Version {
    let path = conn.path().unwrap_or_default();
    [path.to_owned(), format!("{path}-wal")].map(|p| std::fs::metadata(p).ok().and_then(|m| Some((m.modified().ok()?, m.len()))))
}

fn cached(store: &Store) -> Result<Arc<Catalog>> {
    let (path, now) = store.read(|conn| Ok((conn.path().unwrap_or_default().to_owned(), version(conn))))?;
    // Held while computing, so that several windows do not do the same work at once.
    let mut all = CATALOGS.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((known, catalog)) = all.get(&path)
        && *known == now
    {
        return Ok(catalog.clone());
    }
    let fresh = Arc::new(catalog(store)?);
    all.insert(path, (now, fresh.clone()));
    Ok(fresh)
}

#[derive(Deserialize)]
struct ListQuery {
    source: String,
}

async fn list(State(app): State<App>, Query(q): Query<ListQuery>) -> Reply<Json<Vec<Summary>>> {
    let store = app.store(&q.source)?;
    let catalog = blocking(move || cached(&store)).await?;
    Ok(Json(catalog.entries.iter().map(|e| e.summary.clone()).collect()))
}

#[derive(Deserialize)]
struct DetailQuery {
    source: String,
    key: String,
}

async fn detail(State(app): State<App>, Query(q): Query<DetailQuery>) -> Reply<Json<Detail>> {
    let store = app.store(&q.source)?;
    let found = blocking(move || {
        let catalog = cached(&store)?;
        let Some(entry) = catalog.index.get(&q.key).map(|i| &catalog.entries[*i]) else { return Ok(None) };
        store.read(|conn| load(conn, &catalog, entry, &app.inner.openings)).map(Some)
    });
    found.await?.map(Json).ok_or_else(|| Failure(StatusCode::NOT_FOUND, "unknown tournament".into()))
}

fn load(conn: &Connection, catalog: &Catalog, entry: &Entry, names: &HashMap<i64, Opening>) -> Result<Detail> {
    let mut games = Vec::with_capacity(entry.ids.len());
    let mut moves = Vec::with_capacity(entry.ids.len());
    let mut q = conn.prepare_cached(&format!("SELECT {COLUMNS}, start_fen IS NULL, moves FROM game WHERE id = ?"))?;
    for id in &entry.ids {
        let mut rows = q.query([id])?;
        if let Some(r) = rows.next()? {
            games.push(game(r)?);
            moves.push(if r.get(14)? { chess::unpack(&r.get::<_, Vec<u8>>(15)?) } else { Vec::new() });
        }
    }
    let list: Vec<&Game> = games.iter().collect();
    let table = table(&entry.slug, &list);
    let start = |s: &Summary| days(&s.from);
    let siblings = catalog
        .entries
        .iter()
        .filter(|e| {
            let near = start(&e.summary).zip(start(&entry.summary)).is_some_and(|(a, b)| (a - b).abs() <= FAMILY_DAYS);
            near && entry.family.is_some() && e.family.as_ref().map(|f| &f.0) == entry.family.as_ref().map(|f| &f.0)
        })
        .map(|e| {
            let part = e.family.as_ref().map(|f| pretty(&f.1)).filter(|p| !p.is_empty());
            Sibling { key: e.summary.key.clone(), name: part.unwrap_or_else(|| e.summary.name.clone()), games: e.summary.games }
        })
        .collect::<Vec<_>>();
    let controls: BTreeSet<&str> =
        games.iter().map(|g| g.time_control.as_str()).filter(|t| !matches!(*t, "" | "-" | "?")).collect();
    Ok(Detail {
        summary: entry.summary.clone(),
        siblings: if siblings.len() > 1 { siblings } else { Vec::new() },
        filter: entry.filter.clone(),
        time_control: controls.first().filter(|_| controls.len() == 1).map(|t| (*t).to_owned()),
        groups: table.groups,
        expected_rounds: table.expected_rounds,
        missing_games: table.missing_games,
        standings: table.standings,
        rounds: table.rounds,
        openings: openings(&games, &moves, names),
    })
}

/// The last position with a name decides. Names look like "Sicilian Defense: Najdorf Variation".
fn opening_of<'a>(moves: &[u16], names: &'a HashMap<i64, Opening>) -> Option<&'a Opening> {
    let mut pos = Chess::default();
    let mut found = None;
    for code in moves.iter().take(36) {
        let Some(m) = chess::decode(*code).and_then(|u| u.to_move(&pos).ok()) else { break };
        pos.play_unchecked(m);
        found = names.get(&chess::key(&pos)).or(found);
    }
    found
}

fn openings(games: &[Game], moves: &[Vec<u16>], names: &HashMap<i64, Opening>) -> Vec<OpeningStat> {
    let mut families: BTreeMap<&str, BTreeMap<&str, OpeningStat>> = BTreeMap::new();
    for (g, m) in games.iter().zip(moves) {
        let (Some(score), Some(opening)) = (half_points(&g.result), opening_of(m, names)) else { continue };
        let (name, variation) = opening.name.split_once(": ").unwrap_or((&opening.name, ""));
        // "Najdorf Variation, English Attack" counts as Najdorf.
        let variation = variation.split(',').next().unwrap_or_default();
        let stat = families.entry(name).or_default().entry(variation).or_insert_with(|| OpeningStat {
            eco: opening.eco.clone(),
            name: variation.to_owned(),
            white: 0,
            draws: 0,
            black: 0,
            variations: Vec::new(),
        });
        match score {
            2 => stat.white += 1,
            1 => stat.draws += 1,
            _ => stat.black += 1,
        }
    }
    let total = |s: &OpeningStat| s.white + s.draws + s.black;
    let mut out: Vec<OpeningStat> = families
        .into_iter()
        .map(|(name, parts)| {
            let mut variations: Vec<OpeningStat> = parts.into_values().collect();
            variations.sort_by_key(|v| std::cmp::Reverse(total(v)));
            let sum = |f: fn(&OpeningStat) -> usize| variations.iter().map(f).sum();
            OpeningStat {
                eco: variations.first().map(|v| v.eco.clone()).unwrap_or_default(),
                name: name.to_owned(),
                white: sum(|v| v.white),
                draws: sum(|v| v.draws),
                black: sum(|v| v.black),
                variations,
            }
        })
        .collect();
    out.sort_by_key(|o| std::cmp::Reverse(total(o)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn played(id: i64, white: &str, black: &str, result: &str, round: &str) -> Game {
        Game {
            id,
            white: white.into(),
            black: black.into(),
            white_elo: Some(2400),
            black_elo: Some(2400),
            result: result.into(),
            date: "2026-05-01".into(),
            event: "Club Masters".into(),
            round: round.into(),
            eco: String::new(),
            time_control: String::new(),
            plies: 60,
            white_title: None,
            black_title: None,
            fingerprint: id,
            broadcast: None,
        }
    }

    fn four_players() -> Vec<Game> {
        vec![
            played(1, "Alpha, Anna", "Delta, Dora", "1-0", "1.1"),
            played(2, "Beta, Bert", "Gamma, Gil", "1/2-1/2", "1.2"),
            played(3, "Delta, Dora", "Gamma, Gil", "0-1", "2.1"),
            played(4, "Alpha, Anna", "Beta, Bert", "1-0", "2.2"),
            played(5, "Beta, Bert", "Delta, Dora", "1-0", "3.1"),
            played(6, "Gamma, Gil", "Alpha, Anna", "1/2-1/2", "3.2"),
        ]
    }

    fn table_of(games: &[Game]) -> Table {
        table("club masters", &games.iter().collect::<Vec<_>>())
    }

    #[test]
    fn demo_games_are_no_tournament() {
        let store = Store::open(&crate::store::temp_dir("events").join("db.sqlite")).unwrap();
        for (name, event) in [("Mine", "Club Masters"), ("Demo", "New York")] {
            let folder = store.create_collection(name, None).unwrap();
            let pgn = format!("[Event \"{event}\"]\n[White \"A\"]\n[Black \"B\"]\n[Date \"2026.05.01\"]\n\n1. e4 1-0\n");
            let games: Vec<_> = crate::pgn::read_all(&pgn).into_iter().map(|g| g.unwrap()).collect();
            store.insert(folder, &games, false).unwrap();
        }
        let names = |s: &Store| catalog(s).unwrap().entries.into_iter().map(|e| e.summary.name).collect::<Vec<_>>();
        assert_eq!(names(&store).len(), 2);
        store.mark_sample(2).unwrap();
        assert_eq!(names(&store), ["Club Masters"]);
    }

    #[test]
    fn a_full_round_robin_gets_places_and_sonneborn_berger() {
        let t = table_of(&four_players());
        assert_eq!((t.kind, t.complete, t.expected_rounds, t.missing_games), (Kind::RoundRobin, true, 3, 0));
        let rows: Vec<_> = t.standings.iter().map(|s| (s.player.name.as_str(), s.rank, s.points, s.tiebreak)).collect();
        // Anna: beat Dora (0) and Bert (1.5), drew with Gil (2) = 2.5.
        assert_eq!(rows[0], ("Alpha, Anna", Some(1), 2.5, Some(2.5)));
        assert_eq!(rows[1], ("Gamma, Gil", Some(2), 2.0, Some(2.0)));
        assert_eq!(rows[3], ("Delta, Dora", Some(4), 0.0, Some(0.0)));
    }

    #[test]
    fn gaps_are_reported_and_take_the_places_away() {
        let mut games = four_players();
        games.remove(2);
        let t = table_of(&games);
        assert_eq!((t.kind, t.complete, t.missing_games), (Kind::RoundRobin, false, 1));
        assert!(t.standings.iter().all(|s| s.rank.is_none() && s.tiebreak.is_none()));
        assert_eq!(t.rounds[1].boards, 2);
        assert_eq!(t.standings.iter().map(|s| s.missing).sum::<usize>(), 2);
    }

    #[test]
    fn rounds_beyond_the_pairings_reveal_unknown_players() {
        let mut games = four_players();
        games[5].round = "5.1".into();
        let t = table_of(&games);
        assert_eq!((t.kind, t.complete, t.expected_rounds), (Kind::RoundRobin, false, 5));
    }

    #[test]
    fn an_unfinished_round_robin_shows_its_open_rounds() {
        let games: Vec<Game> = (0..3)
            .flat_map(|round| {
                // Six players, the first three rounds of the circle method.
                [(0, 5), (1, 4), (2, 3)].into_iter().enumerate().map(move |(board, (a, b))| {
                    let seat = |p: usize| if p == 0 { 0 } else { (p - 1 + round) % 5 + 1 };
                    let name = |p: usize| ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"][seat(p)];
                    let id = i64::try_from(round * 3 + board).unwrap();
                    played(id, name(a), name(b), "1/2-1/2", &format!("{}.{}", round + 1, board + 1))
                })
            })
            .collect();
        let t = table_of(&games);
        assert_eq!((t.kind, t.complete, t.expected_rounds, t.missing_games), (Kind::RoundRobin, false, 5, 6));
    }

    #[test]
    fn duplicates_and_tiebreaks_do_not_score() {
        let mut games = four_players();
        games.push(played(1, "Alpha, Anna", "Delta, Dora", "1-0", "1.1"));
        for (i, g) in games.iter_mut().enumerate() {
            let round = if i == 5 { "tiebreaks".into() } else { format!("round-{}", &g.round[..1]) };
            g.broadcast = Some(("club-masters".into(), round));
        }
        let t = table("club-masters", &games.iter().collect::<Vec<_>>());
        assert_eq!(t.standings.iter().map(|s| s.points).sum::<f64>(), 5.0);
        assert!(t.rounds.last().unwrap().extra);
    }

    #[test]
    fn spellings_of_one_player_are_joined() {
        let same = |a, b| shortened(&words(a), &words(b));
        assert!(same("Carlsen, M", "Carlsen, Magnus"));
        assert!(same("Samant, Aditya S", "Samant, Aditya"));
        assert!(!same("Carlsen", "Carlsen, Magnus"));
        assert!(!same("Zhang, Xiao", "Zhang, Xiaowen"));
        assert_eq!(words("Fandi,Mazen."), words("Mazen Fandi"));

        let mut games = four_players();
        games[3].white = "Alpha, A".into();
        assert_eq!(table_of(&games).standings.len(), 4);
        // In the same round they are two people.
        games[1].white = "Alpha, A".into();
        assert!(table_of(&games).standings.len() > 4);
    }

    #[test]
    fn addresses_become_groups_and_names() {
        assert_eq!(without_slice("euro-2026-boards-67-126"), Some("euro-2026"));
        assert_eq!(without_slice("olympiad-open-matches-11"), Some("olympiad-open"));
        assert_eq!(without_slice("lisbon-open-2026"), None);
        assert_eq!(family("norway-chess-2026--women"), family("norway-chess-2026-women"));
        assert_eq!(family("german-cup-2025-26-blitz").0, "german-cup-2025-26");
        assert_eq!(pretty("german-bundesliga-202526"), "German Bundesliga 2025/26");
        assert_eq!(pretty("xviii-memorial-of-fide-u16"), "XVIII Memorial of FIDE U16");
        assert_eq!(slugify("Trophée Adim 2026"), "trophee-adim-2026");
        assert_eq!(broadcast_name("2026-us-masters", &[]), "2026 US Masters");
        assert_eq!(broadcast_name("norway-chess-2026-women", &[]), "Norway Chess 2026 · Women");
        assert_eq!(broadcast("https://lichess.org/broadcast/a-b/round-1/x/y"), Some(("a-b".into(), "round-1".into())));
        assert!(!is_tournament("Rated Blitz game") && is_tournament("Rated Blitz tournament https://lichess.org/tournament/x"));
    }

    #[test]
    fn slices_of_boards_are_put_together() {
        let ranges = |list: &[(&str, u32, u32)]| list.iter().map(|(s, a, b)| ((*s).to_owned(), (*a, *b))).collect();
        assert_eq!(board_count(&ranges(&[("euro--boards-1-66", 1, 66), ("euro--boards-67-126", 2, 58)])), 124);
        assert_eq!(board_count(&ranges(&[("euro--boards-1-66", 1, 66), ("euro--boards-67-126", 67, 126)])), 126);
        assert_eq!(board_count(&ranges(&[("open", 1, 40), ("open-lower-boards", 1, 30)])), 70);
    }

    #[test]
    fn editions_of_one_event_are_separate() {
        let mut games = four_players();
        games[4].date = "2025-05-01".into();
        games[5].date = "2025-05-02".into();
        assert_eq!(grouped(&games).iter().map(|g| g.games.len()).collect::<Vec<_>>(), [2, 4]);
    }

    #[test]
    fn performance_follows_the_fide_table() {
        assert_eq!(performance(2500, 8, 8), 2500);
        assert_eq!(performance(2500, 12, 8), 2693);
        assert_eq!(performance(2500, 4, 8), 2307);
        assert_eq!(performance(2500, 18, 9), 3300);
    }
}
