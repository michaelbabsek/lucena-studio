//! SQLite storage. The user's database and the read-only reference databases share one schema.

use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
};

use rusqlite::{
    Connection, OpenFlags, OptionalExtension, Row, Transaction, TransactionBehavior, params, params_from_iter, types::Value,
};
use serde::{Deserialize, Serialize};
use shakmaty::Position;

use crate::{
    chess,
    headers::{self, Speed},
    list::{self, List, Part},
    names,
    pgn::Game,
};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("database error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Chess(#[from] chess::ChessError),
    #[error("not found")]
    NotFound,
    #[error("{0}")]
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, StoreError>;

/// Version 1. Newer versions are always reached by the steps in [`migrate`], so that old and new databases are the same.
const SCHEMA: &str = "
CREATE TABLE collection(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, parent INTEGER REFERENCES collection(id) ON DELETE SET NULL,
  created TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE game(
  id INTEGER PRIMARY KEY, collection INTEGER NOT NULL REFERENCES collection(id) ON DELETE CASCADE,
  white TEXT NOT NULL, black TEXT NOT NULL, white_elo INTEGER, black_elo INTEGER, result TEXT NOT NULL,
  date TEXT NOT NULL, event TEXT NOT NULL, site TEXT NOT NULL, round TEXT NOT NULL, eco TEXT NOT NULL,
  time_control TEXT NOT NULL, plies INTEGER NOT NULL, extra TEXT, start_fen TEXT, moves BLOB NOT NULL,
  annotated TEXT, fingerprint INTEGER NOT NULL);
CREATE INDEX game_collection ON game(collection);
CREATE INDEX game_fingerprint ON game(fingerprint);
CREATE INDEX game_date ON game(date);
CREATE TABLE position(hash INTEGER NOT NULL, game INTEGER NOT NULL, mv INTEGER, PRIMARY KEY(hash, game)) WITHOUT ROWID;
CREATE TABLE explorer(hash INTEGER NOT NULL, mv INTEGER NOT NULL, white INTEGER NOT NULL, draws INTEGER NOT NULL,
  black INTEGER NOT NULL, elo_sum INTEGER NOT NULL, elo_count INTEGER NOT NULL, PRIMARY KEY(hash, mv)) WITHOUT ROWID;
CREATE TABLE setting(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
";

const VERSION: i64 = 2;

/// The user's games: demo games count only when their folder is asked for.
pub const OWN: &str = "collection NOT IN (SELECT id FROM collection WHERE sample)";

/// Leaves out games against the computer. The app writes its own name into their site; they stay in the lists, but say
/// little about the strength and the openings of the user. Older games have the name from before version 0.3.
pub const SERIOUS: &str = "site NOT IN ('Lucena Studio', 'Lucena Trainer')";

/// The demo games as version 1 stored them (see [`fingerprint`]). Their folder had no mark, only the name "Classics".
const DEMO: [i64; 12] = [
    4737738678320798659,
    5608516136436610112,
    3303901731050161119,
    -5686379666268362290,
    6414463882366249142,
    -2086442517835856405,
    -6564968841243454448,
    6772355107169473527,
    -5571863107627904614,
    -3220894285003243694,
    1123304807277126798,
    -1221905325578098588,
];

/// Creates or upgrades the tables. `conn` has to be inside a transaction.
fn migrate(conn: &Connection, version: i64) -> Result<()> {
    if version < 1 {
        conn.execute_batch(SCHEMA)?;
    }
    if version < 2 {
        conn.execute_batch(
            "ALTER TABLE collection ADD COLUMN sample INTEGER NOT NULL DEFAULT 0;
             ALTER TABLE game ADD COLUMN white_key TEXT NOT NULL DEFAULT '';
             ALTER TABLE game ADD COLUMN black_key TEXT NOT NULL DEFAULT '';",
        )?;
        let names = |r: &Row<'_>| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?));
        let games: Vec<_> =
            conn.prepare("SELECT id, white, black FROM game")?.query_map([], names)?.collect::<rusqlite::Result<_>>()?;
        let mut q = conn.prepare("UPDATE game SET white_key = ?, black_key = ? WHERE id = ?")?;
        for (id, white, black) in games {
            q.execute(params![names::key(&white), names::key(&black), id])?;
        }
        // Games that end in a position have no move there; the explorer counts them.
        conn.execute_batch("CREATE INDEX position_end ON position(hash) WHERE mv IS NULL;")?;
        let demo = vec!["?"; DEMO.len()].join(",");
        conn.execute(
            &format!(
                "UPDATE collection SET sample = 1 WHERE name = 'Classics'
                   AND EXISTS(SELECT 1 FROM game WHERE collection = collection.id AND fingerprint IN ({demo}))"
            ),
            params_from_iter(DEMO),
        )?;
    }
    Ok(conn.pragma_update(None, "user_version", VERSION)?)
}

/// Positions seen in more games than this get precomputed totals in reference databases.
const HOT: usize = 200;

/// Small connection pool; SQLite calls run on blocking threads.
#[derive(Clone)]
pub struct Store {
    inner: Arc<Inner>,
}

struct Inner {
    path: PathBuf,
    read_only: bool,
    idle: Mutex<Vec<Connection>>,
    writer: Mutex<()>,
    listed: Recent<List>,
    revision: AtomicU64,
}

/// Every store has numbers of its own, so that a revision never means two states.
static REVISIONS: AtomicU64 = AtomicU64::new(1);

/// The answers used last. Paging through a list needs no new search as long as the databases stay as they are.
pub struct Recent<T>(Mutex<Vec<Answer<T>>>);

struct Answer<T> {
    question: String,
    /// Of all databases that the answer comes from.
    revisions: Vec<u64>,
    value: Arc<T>,
}

impl<T> Default for Recent<T> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

impl<T> Recent<T> {
    const KEPT: usize = 8;

    /// `revisions` have to be read before: an answer from before a change is then not used after it.
    pub fn get(&self, question: String, revisions: Vec<u64>, find: impl FnOnce() -> Result<T>) -> Result<Arc<T>> {
        {
            let mut kept = lock(&self.0);
            if let Some(at) = kept.iter().position(|a| a.question == question) {
                let known = kept.remove(at);
                if known.revisions == revisions {
                    let value = known.value.clone();
                    kept.push(known);
                    return Ok(value);
                }
            }
        }
        let value = Arc::new(find()?);
        let mut kept = lock(&self.0);
        if kept.len() >= Self::KEPT {
            kept.remove(0);
        }
        kept.push(Answer { question, revisions, value: value.clone() });
        Ok(value)
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameRow {
    pub id: i64,
    pub collection: i64,
    pub white: String,
    pub black: String,
    pub white_elo: Option<u16>,
    pub black_elo: Option<u16>,
    pub result: String,
    pub date: String,
    pub event: String,
    pub eco: String,
    pub plies: u32,
    pub annotated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub parent: Option<i64>,
    pub games: i64,
    /// Holds demo games, which are not the user's own.
    pub sample: bool,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Filter {
    pub collection: Option<i64>,
    /// Words of either player's name, or the whole name in quotes; several spellings are separated by semicolons.
    pub player: Option<String>,
    /// Restricts `player` to one side: "white" or "black".
    pub color: Option<String>,
    /// "1-0", "0-1", "1/2-1/2", or as seen from `player`: "win", "loss".
    pub result: Option<String>,
    pub min_elo: Option<u16>,
    pub max_elo: Option<u16>,
    /// Whose rating has to be within the limits.
    pub elo_of: EloOf,
    pub from: Option<String>,
    pub to: Option<String>,
    pub eco: Option<String>,
    pub event: Option<String>,
    pub min_moves: Option<u32>,
    pub max_moves: Option<u32>,
    pub annotated: Option<bool>,
    pub fen: Option<String>,
    /// Who plays against `player`; written the same way.
    pub opponent: Option<String>,
    /// Games whose time control is not known are of no kind.
    pub speeds: Vec<Speed>,
    /// Headers by name. A part of the value in any case is enough, quotes ask for exactly this value. "Title" also means
    /// "WhiteTitle" and "BlackTitle": that of the opponent if there is a point of view, otherwise either of them.
    pub tags: BTreeMap<String, String>,
}

/// Most headers that one filter asks for.
const MAX_TAGS: usize = 10;

impl Filter {
    /// Without the condition on a field, so that its other values can be offered: "player", "opponent", "event", "eco" or
    /// the name of a header.
    pub fn without(&self, field: &str) -> Self {
        let mut out = self.clone();
        match field {
            "player" => {
                out.player = None;
                // What is meant from the side of this player goes as well.
                (out.color, out.opponent) = (None, None);
                out.result = out.result.filter(|r| !matches!(r.trim(), "win" | "loss"));
                if matches!(out.elo_of, EloOf::Own | EloOf::Opponent) {
                    (out.min_elo, out.max_elo) = (None, None);
                }
            }
            "opponent" => out.opponent = None,
            "event" => out.event = None,
            "eco" => out.eco = None,
            header => drop(out.tags.remove(header)),
        }
        out
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EloOf {
    #[default]
    Both,
    Any,
    /// The rating of `player`.
    Own,
    /// The rating of whoever plays against them.
    Opponent,
}

#[derive(Debug, Default, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sort {
    #[default]
    Date,
    White,
    Black,
    WhiteElo,
    BlackElo,
    /// The stronger of the two players.
    Elo,
    /// The next three as seen from `player` of the filter.
    OwnElo,
    OpponentElo,
    Opponent,
    Moves,
    Result,
    Event,
    Eco,
}

impl Sort {
    /// SQL expression and the values bound in it. Unknown values are NULL.
    pub(crate) fn by(self, view: Option<&View>) -> Result<(String, Vec<Value>)> {
        let (white, black) = match self {
            Self::OwnElo => ("white_elo", "black_elo"),
            Self::OpponentElo => ("black_elo", "white_elo"),
            Self::Opponent => ("nullif(black_key,'')", "nullif(white_key,'')"),
            _ => return Ok((self.column().to_owned(), Vec::new())),
        };
        Ok(view.ok_or_else(|| StoreError::Invalid("this order needs a player".into()))?.pick(white, black))
    }

    fn column(self) -> &'static str {
        match self {
            Self::Date => "nullif(date,'')",
            Self::White | Self::Opponent => "nullif(white_key,'')",
            Self::Black => "nullif(black_key,'')",
            Self::WhiteElo | Self::OwnElo => "white_elo",
            Self::BlackElo | Self::OpponentElo => "black_elo",
            Self::Elo => "nullif(max(ifnull(white_elo,0),ifnull(black_elo,0)),0)",
            Self::Moves => "plies",
            Self::Result => "result",
            Self::Event => "lower(nullif(event,''))",
            Self::Eco => "nullif(eco,'')",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveStat {
    pub san: String,
    pub uci: String,
    pub white: i64,
    pub draws: i64,
    pub black: i64,
    pub average_elo: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct Explorer {
    pub total: i64,
    pub moves: Vec<MoveStat>,
    pub games: Vec<GameRow>,
}

/// Which games that are stored already are left out.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    Nothing,
    Anywhere,
    /// Only those of the same folder.
    InFolder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Inserted {
    New,
    Duplicate,
}

pub(crate) fn columns() -> String {
    format!("id, collection, white, black, white_elo, black_elo, result, date, event, eco, plies, {NOTES}")
}

/// Whether a game has comments, symbols, drawings or variations. Clock times and evaluations alone are none: every game
/// of an online account has them.
const NOTES: &str = "coalesce(annotated GLOB '*{ [^[]*' OR annotated GLOB '*] [^[}]*' OR annotated GLOB '*$*' \
    OR annotated GLOB '*(*' OR annotated GLOB '*[[]%c[as]l *', 0)";

pub(crate) fn row(r: &Row<'_>) -> rusqlite::Result<GameRow> {
    Ok(GameRow {
        id: r.get(0)?,
        collection: r.get(1)?,
        white: r.get(2)?,
        black: r.get(3)?,
        white_elo: r.get(4)?,
        black_elo: r.get(5)?,
        result: r.get(6)?,
        date: r.get(7)?,
        event: r.get(8)?,
        eco: r.get(9)?,
        plies: r.get(10)?,
        annotated: r.get(11)?,
    })
}

/// FNV-1a over players, date, result and mainline: the identity used to find duplicates.
fn fingerprint(g: &Game) -> i64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut add = |bytes: &[u8]| {
        for b in bytes.iter().chain(&[0]) {
            hash = (hash ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3);
        }
    };
    for text in [&g.white, &g.black] {
        add(text.to_lowercase().replace([',', '.', ' '], "").as_bytes());
    }
    add(g.date.as_bytes());
    add(g.result.as_bytes());
    add(g.start_fen.as_deref().unwrap_or_default().as_bytes());
    add(&chess::pack(&g.moves));
    hash.cast_signed()
}

/// Escapes LIKE wildcards, so a typed "%" is searched literally.
fn like(text: &str) -> String {
    let mut out = String::from("%");
    for c in text.trim().chars().take(200) {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

/// One spelling of a name as SQL tests for `white_key` or `black_key`: of every group at least one has to hold.
pub struct Name(Vec<Vec<(&'static str, String)>>);

impl Name {
    /// Exactly this name, apart from capitals.
    pub fn exact(name: &str) -> Self {
        Self(vec![vec![("= ?", names::key(name))]])
    }

    /// Every word occurs in the name, in any order. A single letter has to start a word, as in "Muster, K".
    pub fn words(name: &str) -> Self {
        let test = |form: String| {
            let anywhere = like(&form);
            let mut chars = form.chars();
            match (chars.next().filter(|c| c.is_alphabetic()), chars.next()) {
                (Some(_), None) => vec![
                    ("LIKE ? ESCAPE '\\'", anywhere[1..].to_owned()),
                    ("LIKE ? ESCAPE '\\'", format!("% {}", &anywhere[1..])),
                ],
                _ => vec![("LIKE ? ESCAPE '\\'", anywhere)],
            }
        };
        Self(names::words(name).into_iter().map(|forms| forms.into_iter().flat_map(test).collect()).collect())
    }

    /// Names separated by semicolons. Quotes ask for exactly this name, otherwise "Carlsen" also finds "Carlsen, Magnus".
    pub fn list(names: &str) -> Vec<Self> {
        let names = names.split(';').map(str::trim).filter(|n| !n.is_empty()).take(20);
        let one = |name: &str| match name.strip_prefix('"').and_then(|n| n.strip_suffix('"')) {
            Some(exact) if !exact.trim().is_empty() => Self::exact(exact),
            _ => Self::words(name),
        };
        names.map(one).collect()
    }

    /// `side` is "white" or "black".
    pub fn test(&self, side: &str) -> (String, Vec<Value>) {
        let group = |tests: &Vec<(&str, String)>| {
            let tests: Vec<_> = tests.iter().map(|(test, _)| format!("{side}_key {test}")).collect();
            format!("({})", tests.join(" OR "))
        };
        let groups: Vec<_> = self.0.iter().map(group).collect();
        (groups.join(" AND "), self.0.iter().flatten().map(|(_, value)| value.clone().into()).collect())
    }
}

/// The trimmed text of a filter field, if there is any.
fn text(field: &Option<String>) -> Option<&str> {
    field.as_deref().map(str::trim).filter(|t| !t.is_empty())
}

/// The text between quotes, which ask for exactly this value.
fn quoted(value: &str) -> Option<&str> {
    value.strip_prefix('"').and_then(|v| v.strip_suffix('"')).filter(|v| !v.is_empty())
}

/// The player from whose side a game is seen.
pub(crate) struct View {
    whose: Whose,
    color: Option<String>,
}

enum Whose {
    /// The player the filter looks for.
    Named(Vec<Name>),
    /// The games come with the side, see [`list::Seat`].
    Seated,
}

impl View {
    pub(crate) fn of(f: &Filter) -> Result<Option<Self>> {
        let Some(names) = text(&f.player).map(Name::list).filter(|n| !n.is_empty()) else { return Ok(None) };
        Self::with(Whose::Named(names), f).map(Some)
    }

    pub(crate) fn seat(f: &Filter) -> Result<Self> {
        Self::with(Whose::Seated, f)
    }

    fn with(whose: Whose, f: &Filter) -> Result<Self> {
        let color = text(&f.color).map(str::to_owned);
        if color.as_deref().is_some_and(|c| !matches!(c, "white" | "black")) {
            return Err(StoreError::Invalid("unknown colour filter".into()));
        }
        Ok(Self { whose, color })
    }

    /// The filter looks for the games of this player, which are not already chosen.
    fn wanted(&self) -> bool {
        matches!(self.whose, Whose::Named(_))
    }

    fn anyone(names: &[Name], side: &str) -> (String, Vec<Value>) {
        let (tests, values): (Vec<_>, Vec<_>) = names.iter().map(|n| n.test(side)).unzip();
        (format!("({})", tests.join(" OR ")), values.concat())
    }

    /// "Our player has this colour", or nothing if another colour is wanted.
    fn plays(&self, side: &str) -> Option<(String, Vec<Value>)> {
        if self.color.as_deref().is_some_and(|c| c != side) {
            return None;
        }
        let Whose::Named(names) = &self.whose else {
            return Some((format!("seat.side = {}", i32::from(side == "black")), Vec::new()));
        };
        Some(Self::anyone(names, side))
    }

    /// One of two SQL expressions, depending on the colour of our player; NULL without our player.
    pub(crate) fn pick(&self, white: &str, black: &str) -> (String, Vec<Value>) {
        let (mut sql, mut args) = (String::from("CASE"), Vec::new());
        for (side, value) in [("white", white), ("black", black)] {
            if let Some((test, names)) = self.plays(side) {
                sql.push_str(&format!(" WHEN {test} THEN {value}"));
                args.extend(names);
            }
        }
        (sql + " END", args)
    }

    /// Our player takes part and has the wanted colour.
    fn takes_part(&self) -> (String, Vec<Value>) {
        let (tests, values): (Vec<_>, Vec<_>) = ["white", "black"].into_iter().filter_map(|s| self.plays(s)).unzip();
        (format!("({})", tests.join(" OR ")), values.concat())
    }
}

/// The condition on one header. Whose header "Title" is depends on the side of our player.
fn tag(name: &str, value: &str, view: Option<&View>) -> (String, Vec<Value>) {
    let exact = quoted(value);
    let test = |of: &str| if exact.is_some() { format!("{of} = ?") } else { format!("holds({of}, ?)") };
    let wanted = exact.map_or_else(|| value.to_lowercase(), str::to_owned);
    if let Some(column) = headers::column(name) {
        return (test(column), vec![wanted.into()]);
    }
    let header = test("header(extra, ?)");
    // The name alone rules out most games and is much cheaper to look for.
    let mut tests = vec![header.clone()];
    let mut values: Vec<Value> = vec![name.to_owned().into(), name.to_owned().into(), wanted.clone().into()];
    if headers::of_player(name).is_none() {
        for (prefix, other) in [("White", "black"), ("Black", "white")] {
            match view.map(|v| v.plays(other)) {
                Some(None) => continue,
                Some(Some((plays, names))) => {
                    tests.push(format!("({plays} AND {header})"));
                    values.extend(names);
                }
                None => tests.push(header.clone()),
            }
            values.extend([format!("{prefix}{name}").into(), wanted.clone().into()]);
        }
    }
    (format!("(instr(extra, ?) > 0 AND ({}))", tests.join(" OR ")), values)
}

/// WHERE clause and bound values; user input never becomes part of the SQL text. `view` is that of the filter.
/// `own` is the user's database, in which demo games only count when their folder is asked for.
pub(crate) fn conditions(f: &Filter, view: Option<&View>, own: bool) -> Result<(String, Vec<Value>)> {
    let mut sql = String::from("1=1");
    let mut args: Vec<Value> = Vec::new();
    let mut add = |clause: &str, values: Vec<Value>| {
        sql.push_str(" AND ");
        sql.push_str(clause);
        args.extend(values);
    };
    if let Some(fen) = text(&f.fen) {
        let key = chess::key(&chess::parse_fen(fen)?);
        add("id IN (SELECT game FROM position WHERE hash = ?)", vec![key.into()]);
    }
    if let Some(id) = f.collection {
        add(
            "collection IN (WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT c.id FROM collection c JOIN tree ON c.parent = tree.id) SELECT id FROM tree)",
            vec![id.into()],
        );
    } else if own {
        add(OWN, vec![]);
    }
    if let Some(view) = view.filter(|v| v.wanted() || v.color.is_some()) {
        let (test, values) = view.takes_part();
        add(&test, values);
    }
    if let Some(player) = text(&f.player).map(Name::list).filter(|n| !n.is_empty() && view.is_some_and(|v| !v.wanted())) {
        let [(white, mut values), (black, more)] = ["white", "black"].map(|side| View::anyone(&player, side));
        values.extend(more);
        add(&format!("({white} OR {black})"), values);
    }
    let plays = |side: &str| view.and_then(|v| v.plays(side));
    if let Some(opponent) = text(&f.opponent).map(Name::list).filter(|n| !n.is_empty()) {
        if view.is_none() {
            return Err(StoreError::Invalid("an opponent needs a player".into()));
        }
        let (mut tests, mut values) = (Vec::new(), Vec::new());
        for (side, other) in [("white", "black"), ("black", "white")] {
            if let Some((test, names)) = plays(side) {
                let (against, more) = View::anyone(&opponent, other);
                tests.push(format!("({test} AND {against})"));
                values.extend(names.into_iter().chain(more));
            }
        }
        add(&format!("({})", tests.join(" OR ")), values);
    }
    if let Some(result) = text(&f.result) {
        let (white, black) = match result {
            "win" => ("1-0", "0-1"),
            "loss" => ("0-1", "1-0"),
            "1-0" | "0-1" | "1/2-1/2" | "*" => (result, ""),
            _ => return Err(StoreError::Invalid("unknown result filter".into())),
        };
        if black.is_empty() {
            add("result = ?", vec![white.to_owned().into()]);
        } else {
            if view.is_none() {
                return Err(StoreError::Invalid("win and loss need a player".into()));
            }
            let mut tests = Vec::new();
            let mut values = Vec::new();
            for (side, result) in [("white", white), ("black", black)] {
                if let Some((test, names)) = plays(side) {
                    tests.push(format!("(result = ? AND {test})"));
                    values.push(result.to_owned().into());
                    values.extend(names);
                }
            }
            add(&format!("({})", tests.join(" OR ")), values);
        }
    }
    if f.min_elo.is_some() || f.max_elo.is_some() {
        // An unknown rating is never within the limits.
        let limits = [f.min_elo.unwrap_or(0).into(), f.max_elo.unwrap_or(u16::MAX).into()];
        let within = |side: &str| format!("{side}_elo BETWEEN ? AND ?");
        let relative = matches!(f.elo_of, EloOf::Own | EloOf::Opponent);
        if relative && view.is_none() {
            return Err(StoreError::Invalid("own and opponent ratings need a player".into()));
        }
        let mut tests = Vec::new();
        let mut values: Vec<Value> = Vec::new();
        for (side, other) in [("white", "black"), ("black", "white")] {
            if !relative {
                tests.push(within(side));
                values.extend(limits.clone());
            } else if let Some((test, names)) = plays(side) {
                tests.push(format!("({test} AND {})", within(if f.elo_of == EloOf::Own { side } else { other })));
                values.extend(names);
                values.extend(limits.clone());
            }
        }
        add(&format!("({})", tests.join(if f.elo_of == EloOf::Both { " AND " } else { " OR " })), values);
    }
    if let Some(v) = text(&f.from) {
        add("date >= ?", vec![v.to_owned().into()]);
    }
    if let Some(v) = text(&f.to) {
        // "2026" as upper bound includes all of 2026.
        add("date <> '' AND date <= ?", vec![format!("{v}~").into()]);
    }
    if let Some(v) = text(&f.eco) {
        add("eco LIKE ? ESCAPE '\\'", vec![like(v)[1..].to_owned().into()]);
    }
    if let Some(v) = text(&f.event) {
        // Broadcast games are often named after their pairing; the tournament is then only in the address
        // ".../broadcast/norway-chess-2026-women/round-1/...". Quotes ask for exactly this tournament.
        let address = "replace(replace(extra, '--', '-'), '-', ' ') LIKE ? ESCAPE '\\'";
        let quoted = quoted(v);
        let (compare, name) = quoted.map_or(("LIKE ? ESCAPE '\\'", like(v)), |t| ("= ?", t.to_owned()));
        let part = like(&quoted.unwrap_or(v).replace('-', " "));
        let part =
            if quoted.is_some() { format!("%/broadcast/{}/%", &part[1..part.len() - 1]) } else { format!("%/broadcast/{part}") };
        // The longest word alone rules out almost every game and is much cheaper to look for.
        let word = v.split(|c: char| !c.is_alphanumeric()).max_by_key(|w| w.len()).unwrap_or_default().to_lowercase();
        add(&format!("(event {compare} OR (instr(extra, ?) > 0 AND {address}))"), vec![name.into(), word.into(), part.into()]);
    }
    if let Some(v) = f.min_moves {
        add("plies >= ?", vec![(i64::from(v) * 2 - 1).into()]);
    }
    if let Some(v) = f.max_moves {
        add("plies <= ?", vec![(i64::from(v) * 2).into()]);
    }
    if let Some(v) = f.annotated {
        add(&format!("{NOTES} = ?"), vec![i64::from(v).into()]);
    }
    if !f.speeds.is_empty() {
        let kinds: Vec<Value> = f.speeds.iter().map(|s| s.name().to_owned().into()).collect();
        add(&format!("speed(event, site, time_control) IN ({})", vec!["?"; kinds.len()].join(",")), kinds);
    }
    if f.tags.len() > MAX_TAGS || !f.tags.keys().all(|name| headers::valid(name)) {
        return Err(StoreError::Invalid("unknown header in the filter".into()));
    }
    for (name, value) in f.tags.iter().filter(|(_, value)| !value.trim().is_empty()) {
        let (test, values) = tag(name, value.trim(), view);
        add(&test, values);
    }
    Ok((sql, args))
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let store = Self::with(path, false);
        let conn = store.connect()?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if !(0..=VERSION).contains(&version) {
            return Err(StoreError::Invalid(format!("database version {version} is newer than this program")));
        }
        if version < VERSION {
            let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
            // Asked again under the lock, in case another program was faster.
            let version = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
            if version < VERSION {
                migrate(&tx, version)?;
            }
            tx.commit()?;
        }
        store.put_back(conn);
        Ok(store)
    }

    /// Opens a finished reference database, which may live in a read-only directory.
    pub fn open_reference(path: &Path) -> Result<Self> {
        let store = Self::with(path, true);
        let conn = store.connect()?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version != VERSION {
            return Err(StoreError::Invalid(format!("this reference database has version {version} instead of {VERSION}")));
        }
        store.put_back(conn);
        Ok(store)
    }

    fn with(path: &Path, read_only: bool) -> Self {
        Self {
            inner: Arc::new(Inner {
                path: path.into(),
                read_only,
                idle: Mutex::default(),
                writer: Mutex::default(),
                listed: Recent::default(),
                revision: AtomicU64::new(REVISIONS.fetch_add(1, Ordering::SeqCst)),
            }),
        }
    }

    fn connect(&self) -> Result<Connection> {
        if self.inner.read_only {
            // immutable: no lock or journal files next to a database in the Nix store.
            let path = self.inner.path.to_string_lossy().replace('%', "%25").replace('?', "%3f").replace('#', "%23");
            let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX;
            let conn = Connection::open_with_flags(format!("file:{path}?immutable=1"), flags)?;
            conn.execute_batch("PRAGMA mmap_size = 1073741824; PRAGMA cache_size = -32000;")?;
            headers::register(&conn)?;
            return Ok(conn);
        }
        let conn = Connection::open(&self.inner.path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 10000; PRAGMA cache_size = -64000; PRAGMA temp_store = MEMORY;",
        )?;
        headers::register(&conn)?;
        Ok(conn)
    }

    fn put_back(&self, conn: Connection) {
        let mut idle = lock(&self.inner.idle);
        if idle.len() < 8 {
            idle.push(conn);
        }
    }

    pub fn read<T>(&self, work: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let idle = lock(&self.inner.idle).pop();
        let conn = match idle {
            Some(c) => c,
            None => self.connect()?,
        };
        let out = work(&conn);
        self.put_back(conn);
        out
    }

    /// Runs `work` in one transaction; there is a single writer at a time.
    pub fn write<T>(&self, work: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let out = self.transaction(work)?;
        self.inner.revision.store(REVISIONS.fetch_add(1, Ordering::SeqCst), Ordering::SeqCst);
        Ok(out)
    }

    /// Another number after every write, except for settings, which change no game.
    pub fn revision(&self) -> u64 {
        self.inner.revision.load(Ordering::SeqCst)
    }

    pub(crate) fn read_only(&self) -> bool {
        self.inner.read_only
    }

    fn transaction<T>(&self, work: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        if self.inner.read_only {
            return Err(StoreError::Invalid("this database is read-only".into()));
        }
        let _guard = lock(&self.inner.writer);
        self.read(|conn| {
            let tx = conn.unchecked_transaction()?;
            let out = work(&tx)?;
            tx.commit()?;
            Ok(out)
        })
    }

    pub fn collections(&self) -> Result<Vec<Collection>> {
        self.read(|c| {
            let mut q = c.prepare_cached(
                "SELECT c.id, c.name, c.parent, (SELECT count(*) FROM game g WHERE g.collection = c.id), c.sample
                 FROM collection c ORDER BY c.id",
            )?;
            let rows = q.query_map([], |r| {
                Ok(Collection { id: r.get(0)?, name: r.get(1)?, parent: r.get(2)?, games: r.get(3)?, sample: r.get(4)? })
            })?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    pub fn create_collection(&self, name: &str, parent: Option<i64>) -> Result<i64> {
        let name = valid_name(name)?;
        self.write(|c| {
            let taken: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM collection WHERE name = ?)", [&name], |r| r.get(0))?;
            if taken {
                return Err(StoreError::Invalid("a database with this name already exists".into()));
            }
            c.execute("INSERT INTO collection(name, parent) VALUES (?, ?)", params![name, parent])?;
            Ok(c.last_insert_rowid())
        })
    }

    /// Marks a collection as demo games, whatever its name becomes.
    pub fn mark_sample(&self, id: i64) -> Result<()> {
        self.write(|c| found(c.execute("UPDATE collection SET sample = 1 WHERE id = ?", [id])?))
    }

    pub fn rename_collection(&self, id: i64, name: &str) -> Result<()> {
        let name = valid_name(name)?;
        self.write(|c| found(c.execute("UPDATE OR IGNORE collection SET name = ? WHERE id = ?", params![name, id])?))
    }

    pub fn delete_collection(&self, id: i64) -> Result<()> {
        self.write(|c| {
            c.execute("DELETE FROM position WHERE game IN (SELECT id FROM game WHERE collection = ?)", [id])?;
            c.execute("DELETE FROM game WHERE collection = ?", [id])?;
            found(c.execute("DELETE FROM collection WHERE id = ?", [id])?)
        })
    }

    pub fn delete_games(&self, ids: &[i64]) -> Result<i64> {
        self.write(|c| {
            let mut positions = c.prepare("DELETE FROM position WHERE hash = ? AND game = ?")?;
            let mut game = c.prepare("DELETE FROM game WHERE id = ?")?;
            let mut n = 0;
            for id in ids {
                let Some(stored) = load(c, *id)? else { continue };
                for key in stored.keys()? {
                    positions.execute([key, *id])?;
                }
                n += game.execute([id])? as i64;
            }
            Ok(n)
        })
    }

    pub fn move_games(&self, ids: &[i64], collection: i64) -> Result<i64> {
        self.write(|c| {
            let mut q = c.prepare("UPDATE game SET collection = ? WHERE id = ?")?;
            let mut n = 0;
            for id in ids {
                n += q.execute([collection, *id])? as i64;
            }
            Ok(n)
        })
    }

    pub fn ids(&self, filter: &Filter) -> Result<Vec<i64>> {
        Ok(self.listed(filter, Sort::Date, false)?.hits.iter().map(|h| h.id).collect())
    }

    pub fn listed(&self, filter: &Filter, sort: Sort, descending: bool) -> Result<Arc<List>> {
        let find = || list::list(&[Part { store: self, seats: None }], filter, sort, descending);
        self.inner.listed.get(format!("{filter:?} {sort:?} {descending}"), vec![self.revision()], find)
    }

    /// A game with the clock times, which a reference database keeps apart from the moves.
    fn complete(&self, c: &Connection, id: i64) -> Result<Option<Game>> {
        let Some(mut game) = load(c, id)? else { return Ok(None) };
        // Databases built by older versions have no such table.
        if self.inner.read_only && c.table_exists(None, "clock")? {
            let times: Option<Vec<u8>> =
                c.prepare_cached("SELECT times FROM clock WHERE game = ?")?.query_row([id], |r| r.get(0)).optional()?;
            game.clocks = times.map(|t| unpack_clocks(&t)).unwrap_or_default();
        }
        Ok(Some(game))
    }

    pub fn pgn(&self, id: i64) -> Result<String> {
        self.read(|c| self.complete(c, id)?.ok_or(StoreError::NotFound)?.pgn())
    }

    /// Several games in one string; missing ids are skipped.
    pub fn pgn_batch(&self, ids: &[i64]) -> Result<String> {
        self.read(|c| {
            let mut out = String::new();
            for id in ids {
                if let Some(g) = self.complete(c, *id)? {
                    out.push_str(&g.pgn()?);
                    out.push('\n');
                }
            }
            Ok(out)
        })
    }

    pub fn insert(&self, collection: i64, games: &[Game], skip_duplicates: bool) -> Result<Vec<Inserted>> {
        self.insert_unless(if skip_duplicates { Skip::Anywhere } else { Skip::Nothing }, collection, games)
    }

    pub fn insert_unless(&self, skip: Skip, collection: i64, games: &[Game]) -> Result<Vec<Inserted>> {
        self.write(|c| {
            let within = (skip == Skip::InFolder).then_some(collection);
            let mut exists =
                c.prepare("SELECT EXISTS(SELECT 1 FROM game WHERE fingerprint = ?1 AND (?2 IS NULL OR collection = ?2))")?;
            let mut add_times = c.prepare("UPDATE game SET annotated = ? WHERE fingerprint = ? AND annotated IS NULL")?;
            let mut out = Vec::with_capacity(games.len());
            let mut positions = Vec::new();
            for g in games {
                let print = fingerprint(g);
                if skip != Skip::Nothing && exists.query_row(params![print, within], |r| r.get::<_, bool>(0))? {
                    // Games fetched by older versions came without clock times. Notes of the user are never touched.
                    if let Some(text) = g.annotated.as_ref().filter(|t| t.contains("[%clk ")) {
                        add_times.execute(params![text, print])?;
                    }
                    out.push(Inserted::Duplicate);
                    continue;
                }
                let id = insert_game(c, collection, g, print)?;
                collect(&mut positions, id, g, usize::MAX);
                out.push(Inserted::New);
            }
            insert_positions(c, &mut positions)?;
            Ok(out)
        })
    }

    /// Adds a single game and returns its id; duplicates are allowed, the user asked for this one.
    pub fn create_game(&self, collection: i64, g: &Game) -> Result<i64> {
        self.write(|c| {
            let known: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM collection WHERE id = ?)", [collection], |r| r.get(0))?;
            if !known {
                return Err(StoreError::NotFound);
            }
            let id = insert_game(c, collection, g, fingerprint(g))?;
            index(c, id, g)?;
            Ok(id)
        })
    }

    /// Overwrites a stored game in place, so it keeps its id and collection.
    pub fn replace_game(&self, id: i64, g: &Game) -> Result<()> {
        self.write(|c| {
            let old = load(c, id)?.ok_or(StoreError::NotFound)?;
            let collection: i64 = c.query_row("SELECT collection FROM game WHERE id = ?", [id], |r| r.get(0))?;
            let mut delete = c.prepare("DELETE FROM position WHERE hash = ? AND game = ?")?;
            for key in old.keys()? {
                delete.execute([key, id])?;
            }
            c.execute("DELETE FROM game WHERE id = ?", [id])?;
            let new = insert_game(c, collection, g, fingerprint(g))?;
            c.execute("UPDATE game SET id = ? WHERE id = ?", [id, new])?;
            index(c, id, g)
        })
    }

    pub fn explorer(&self, fen: &str, filter: &Filter) -> Result<Explorer> {
        let pos = chess::parse_fen(fen)?;
        let key = chess::key(&pos);
        let filter = Filter { fen: None, ..filter.clone() };
        let (clause, args) = conditions(&filter, View::of(&filter)?.as_ref(), !self.inner.read_only)?;
        let plain = clause == "1=1";
        self.read(|c| {
            let mut stats: HashMap<u16, [i64; 5]> = HashMap::new();
            if plain {
                let mut q = c.prepare_cached("SELECT mv, white, draws, black, elo_sum, elo_count FROM explorer WHERE hash = ?")?;
                let mut rows = q.query([key])?;
                while let Some(r) = rows.next()? {
                    stats.insert(r.get(0)?, [r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?]);
                }
            }
            if stats.is_empty() {
                let mut q = c.prepare_cached(&format!(
                    "SELECT p.mv, sum(result = '1-0'), sum(result = '1/2-1/2'), sum(result = '0-1'),
                       ifnull(sum((white_elo + black_elo) / 2), 0), count(white_elo + black_elo)
                     FROM position p CROSS JOIN game ON game.id = p.game
                     WHERE p.hash = ? AND p.mv IS NOT NULL AND {clause} GROUP BY p.mv"
                ))?;
                let all = std::iter::once(Value::from(key)).chain(args.iter().cloned());
                let mut rows = q.query(params_from_iter(all))?;
                while let Some(r) = rows.next()? {
                    stats.insert(r.get(0)?, [r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?]);
                }
            }
            let mut moves: Vec<MoveStat> = stats
                .into_iter()
                .filter_map(|(code, [white, draws, black, sum, count])| {
                    let (san, uci) = chess::describe(&pos, code)?;
                    let average_elo = sum.checked_div(count).and_then(|e| u32::try_from(e).ok());
                    Some(MoveStat { san, uci, white, draws, black, average_elo })
                })
                .collect();
            moves.sort_by(|a, b| (b.white + b.draws + b.black).cmp(&(a.white + a.draws + a.black)).then_with(|| a.san.cmp(&b.san)));
            // Finished games that end here belong to the total as well, like in the atlas.
            let mut ended = c.prepare_cached(&format!(
                "SELECT count(*) FROM position p INDEXED BY position_end CROSS JOIN game ON game.id = p.game
                 WHERE p.hash = ? AND p.mv IS NULL AND result <> '*' AND {clause}"
            ))?;
            let all = std::iter::once(Value::from(key)).chain(args.iter().cloned());
            let ended: i64 = ended.query_row(params_from_iter(all), |r| r.get(0))?;
            let total = ended + moves.iter().map(|m| m.white + m.draws + m.black).sum::<i64>();
            let sql = if plain && total > HOT as i64 * 50 {
                // Newest games by id; sorting hundreds of thousands of rows would be slow.
                format!("SELECT {} FROM game WHERE id IN (SELECT game FROM position WHERE hash = ? ORDER BY game DESC LIMIT 8) AND {clause} ORDER BY date DESC", columns())
            } else {
                format!("SELECT {} FROM game WHERE id IN (SELECT game FROM position WHERE hash = ?) AND {clause} ORDER BY date DESC, id DESC LIMIT 8", columns())
            };
            let all = std::iter::once(Value::from(key)).chain(args.iter().cloned());
            let games = c.prepare_cached(&sql)?.query_map(params_from_iter(all), row)?.collect::<rusqlite::Result<_>>()?;
            Ok(Explorer { total, moves, games })
        })
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        self.read(|c| Ok(c.query_row("SELECT value FROM setting WHERE key = ?", [key], |r| r.get(0)).optional()?))
    }

    /// Settings are saved often and change no list, so the lists stay.
    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.transaction(|c| {
            c.execute("INSERT INTO setting VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value])?;
            Ok(())
        })
    }
}

fn valid_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return Err(StoreError::Invalid("the name needs 1 to 80 characters".into()));
    }
    Ok(name.into())
}

fn found(changed: usize) -> Result<()> {
    if changed == 0 { Err(StoreError::NotFound) } else { Ok(()) }
}

type PositionRow = (i64, i64, Option<u16>);

fn collect(out: &mut Vec<PositionRow>, id: i64, g: &Game, max_ply: usize) {
    for (i, key) in g.keys.iter().enumerate().take(max_ply) {
        out.push((*key, id, g.moves.get(i).copied()));
    }
}

fn index(c: &Connection, id: i64, g: &Game) -> Result<()> {
    let mut positions = Vec::new();
    collect(&mut positions, id, g, usize::MAX);
    insert_positions(c, &mut positions)
}

/// Sorted inserts keep the B-tree compact and avoid random page writes.
fn insert_positions(c: &Connection, rows: &mut [PositionRow]) -> Result<()> {
    rows.sort_unstable();
    let mut q = c.prepare("INSERT OR IGNORE INTO position VALUES (?, ?, ?)")?;
    for (hash, game, mv) in rows.iter() {
        q.execute(params![hash, game, mv])?;
    }
    Ok(())
}

fn insert_game(c: &Connection, collection: i64, g: &Game, print: i64) -> Result<i64> {
    let extra = if g.extra.is_empty() { None } else { serde_json::to_string(&g.extra).ok() };
    c.prepare_cached(
        "INSERT INTO game(collection, white, black, white_elo, black_elo, result, date, event, site, round, eco,
           time_control, plies, extra, start_fen, moves, annotated, fingerprint, white_key, black_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?
    .execute(params![
        collection,
        g.white,
        g.black,
        g.white_elo,
        g.black_elo,
        g.result,
        g.date,
        g.event,
        g.site,
        g.round,
        g.eco,
        g.time_control,
        g.moves.len() as i64,
        extra,
        g.start_fen,
        chess::pack(&g.moves),
        g.annotated,
        print,
        names::key(&g.white),
        names::key(&g.black)
    ])?;
    Ok(c.last_insert_rowid())
}

fn load(c: &Connection, id: i64) -> Result<Option<Game>> {
    let mut q = c.prepare_cached(
        "SELECT white, black, white_elo, black_elo, result, date, event, site, round, eco, time_control, extra,
           start_fen, moves, annotated FROM game WHERE id = ?",
    )?;
    Ok(q.query_row([id], |r| {
        Ok(Game {
            white: r.get(0)?,
            black: r.get(1)?,
            white_elo: r.get(2)?,
            black_elo: r.get(3)?,
            result: r.get(4)?,
            date: r.get(5)?,
            event: r.get(6)?,
            site: r.get(7)?,
            round: r.get(8)?,
            eco: r.get(9)?,
            time_control: r.get(10)?,
            extra: r.get::<_, Option<String>>(11)?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default(),
            start_fen: r.get(12)?,
            moves: chess::unpack(&r.get::<_, Vec<u8>>(13)?),
            keys: Vec::new(),
            annotated: r.get(14)?,
            clocks: Vec::new(),
        })
    })
    .optional()?)
}

impl Game {
    fn keys(&self) -> Result<Vec<i64>> {
        let mut pos = match &self.start_fen {
            Some(fen) => chess::parse_fen(fen)?,
            None => shakmaty::Chess::default(),
        };
        let mut keys = vec![chess::key(&pos)];
        for code in &self.moves {
            let m = chess::decode(*code).and_then(|u| u.to_move(&pos).ok()).ok_or(chess::ChessError::Move)?;
            pos.play_unchecked(m);
            keys.push(chess::key(&pos));
        }
        Ok(keys)
    }

    fn pgn(&self) -> Result<String> {
        let mut out = String::new();
        let mut tag = |name: &str, value: &str| {
            out.push_str(&format!("[{name} \"{}\"]\n", value.replace('\\', "\\\\").replace('"', "\\\"")));
        };
        let or = |v: &str, fallback: &str| if v.is_empty() { fallback.to_owned() } else { v.to_owned() };
        let mut date: Vec<&str> = self.date.split('-').filter(|p| !p.is_empty()).collect();
        for unknown in ["????", "??", "??"].iter().skip(date.len()) {
            date.push(unknown);
        }
        tag("Event", &or(&self.event, "?"));
        tag("Site", &or(&self.site, "?"));
        tag("Date", &date.join("."));
        tag("Round", &or(&self.round, "?"));
        tag("White", &or(&self.white, "?"));
        tag("Black", &or(&self.black, "?"));
        tag("Result", &self.result);
        for (name, elo) in [("WhiteElo", self.white_elo), ("BlackElo", self.black_elo)] {
            if let Some(elo) = elo {
                tag(name, &elo.to_string());
            }
        }
        if !self.eco.is_empty() {
            tag("ECO", &self.eco);
        }
        if !self.time_control.is_empty() {
            tag("TimeControl", &self.time_control);
        }
        for (name, value) in &self.extra {
            tag(name, value);
        }
        if let Some(fen) = &self.start_fen {
            tag("SetUp", "1");
            tag("FEN", fen);
        }
        out.push('\n');
        let text = match &self.annotated {
            Some(text) => text.clone(),
            None => chess::movetext(self.start_fen.as_deref(), &self.moves, &self.clocks)?,
        };
        let mut width = 0;
        for word in text.split(' ').chain([self.result.as_str()]).filter(|w| !w.is_empty()) {
            let len = word.chars().count();
            if width > 0 && width + 1 + len > 79 {
                out.push('\n');
                width = 0;
            } else if width > 0 {
                out.push(' ');
                width += 1;
            }
            out.push_str(word);
            width += len;
        }
        out.push('\n');
        Ok(out)
    }
}

/// Marks a move without a time.
const NO_TIME: u16 = u16::MAX;

fn pack_clocks(clocks: &[Option<u16>]) -> Vec<u8> {
    clocks.iter().flat_map(|s| s.unwrap_or(NO_TIME).to_le_bytes()).collect()
}

fn unpack_clocks(bytes: &[u8]) -> Vec<Option<u16>> {
    let all = bytes.as_chunks::<2>().0.iter().map(|b| u16::from_le_bytes(*b));
    all.map(|s| (s != NO_TIME).then_some(s)).collect()
}

/// Builds a read-only reference database at package build time.
pub struct ReferenceBuilder {
    conn: Connection,
    positions: Vec<PositionRow>,
    results: Vec<(u8, u16)>,
    max_ply: usize,
}

impl ReferenceBuilder {
    pub fn create(path: &Path, name: &str, max_ply: usize) -> Result<Self> {
        let conn = Connection::open(path)?;
        // In the browser every page read is a call of its own. With large pages, going through all games takes a fraction.
        conn.execute_batch("PRAGMA page_size = 65536; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; BEGIN;")?;
        migrate(&conn, 0)?;
        // Two bytes per move instead of the text of the comments, which would be larger than everything else together.
        conn.execute_batch("CREATE TABLE clock(game INTEGER PRIMARY KEY, times BLOB NOT NULL);")?;
        // A fixed timestamp keeps the build reproducible.
        conn.execute("INSERT INTO collection(id, name, created) VALUES (1, ?, '')", [name])?;
        Ok(Self { conn, positions: Vec::new(), results: vec![(0, 0)], max_ply })
    }

    pub fn add(&mut self, g: &Game) -> Result<()> {
        let id = insert_game(&self.conn, 1, g, fingerprint(g))?;
        if !g.clocks.is_empty() {
            self.conn.prepare_cached("INSERT INTO clock VALUES (?, ?)")?.execute(params![id, pack_clocks(&g.clocks)])?;
        }
        collect(&mut self.positions, id, g, self.max_ply);
        let result = match g.result.as_str() {
            "1-0" => 1,
            "1/2-1/2" => 2,
            "0-1" => 3,
            _ => 0,
        };
        let elo = g.white_elo.zip(g.black_elo).map_or(0, |(a, b)| a.midpoint(b));
        self.results.push((result, elo));
        Ok(())
    }

    pub fn finish(mut self) -> Result<usize> {
        let games = self.results.len() - 1;
        self.positions.sort_unstable();
        self.positions.dedup_by_key(|p| (p.0, p.1));
        insert_positions(&self.conn, &mut self.positions)?;
        {
            let mut q = self.conn.prepare("INSERT INTO explorer VALUES (?, ?, ?, ?, ?, ?, ?)")?;
            for group in self.positions.chunk_by(|a, b| a.0 == b.0).filter(|g| g.len() > HOT) {
                let mut stats: std::collections::BTreeMap<u16, [i64; 5]> = std::collections::BTreeMap::new();
                for (_, id, mv) in group {
                    let (Some(mv), Some((result, elo))) = (mv, usize::try_from(*id).ok().and_then(|i| self.results.get(i)))
                    else {
                        continue;
                    };
                    let s = stats.entry(*mv).or_default();
                    if (1..=3).contains(result) {
                        s[usize::from(*result) - 1] += 1;
                    }
                    if *elo > 0 {
                        s[3] += i64::from(*elo);
                        s[4] += 1;
                    }
                }
                for (mv, s) in stats {
                    q.execute(params![group[0].0, mv, s[0], s[1], s[2], s[3], s[4]])?;
                }
            }
        }
        self.conn.execute_batch("COMMIT; ANALYZE; VACUUM;")?;
        Ok(games)
    }
}

#[cfg(any(test, feature = "test-util"))]
pub fn temp_dir(name: &str) -> PathBuf {
    use std::sync::atomic::{AtomicU32, Ordering};
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!("lucena-{name}-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pgn::read_all;

    const GAMES: &str = "[White \"Morphy, Paul\"]\n[Black \"Allies\"]\n[Date \"1858.11.02\"]\n[Result \"1-0\"]\n[WhiteElo \"2600\"]\n[BlackElo \"2000\"]\n[ECO \"C41\"]\n[Annotator \"A \\\"B\\\"\"]\n\n1. e4 e5 2. Nf3 d6 {solid} 3. d4 1-0\n\n[White \"100% Bot\"]\n[Black \"Morphy, Paul\"]\n[Date \"1859.??.??\"]\n\n1. e4 c5 1/2-1/2\n\n[White \"Other\"]\n[Black \"Morphy, Paul\"]\n[Date \"1860.01.01\"]\n\n1. d4 d5 1-0\n";

    fn store() -> (Store, i64) {
        let s = Store::open(&temp_dir("store").join("db.sqlite")).unwrap();
        let id = s.create_collection("Mine", None).unwrap();
        let games: Vec<_> = read_all(GAMES).into_iter().map(|g| g.unwrap()).collect();
        assert_eq!(s.insert(id, &games, true).unwrap(), [Inserted::New; 3]);
        (s, id)
    }

    impl Store {
        fn list(&self, filter: &Filter, sort: Sort, descending: bool, limit: usize, offset: usize) -> Result<list::Page> {
            self.listed(filter, sort, descending)?.page(&[("test".into(), self.clone())], limit, offset)
        }
    }

    fn count(s: &Store, f: Filter) -> usize {
        s.list(&f, Sort::Date, true, 50, 0).unwrap().total
    }

    #[test]
    fn duplicates_are_skipped_unless_wanted() {
        let (s, id) = store();
        let games: Vec<_> = read_all(GAMES).into_iter().map(|g| g.unwrap()).collect();
        assert_eq!(s.insert(id, &games, true).unwrap(), [Inserted::Duplicate; 3]);
        assert_eq!(s.insert(id, &games[..1], false).unwrap(), [Inserted::New]);
        // Duplicates inside one batch are found as well.
        let fresh = read_all("[White \"X\"]\n\n1. c4 *\n\n[White \"X\"]\n\n1. c4 *\n")
            .into_iter()
            .map(|g| g.unwrap())
            .collect::<Vec<_>>();
        assert_eq!(s.insert(id, &fresh, true).unwrap(), [Inserted::New, Inserted::Duplicate]);
    }

    #[test]
    fn clock_times_are_added_later_and_are_no_comment() {
        let (s, id) = store();
        let one = |moves: &str| vec![read_all(&format!("[White \"Anna\"]\n\n{moves} *")).remove(0).unwrap()];
        let timed = "1. e4 { [%clk 0:03:00] } e5 { [%eval 0.2] [%clk 0:02:59.9] }";
        s.insert(id, &one("1. e4 e5"), true).unwrap();
        assert_eq!(s.insert(id, &one(timed), true).unwrap(), [Inserted::Duplicate]);
        assert!(s.pgn(4).unwrap().contains("1... e5 { [%eval 0.2] [%clk 0:02:59.9] }"));
        let noted = || count(&s, Filter { annotated: Some(true), player: Some("Anna".into()), ..Filter::default() });
        assert_eq!(noted(), 0);
        for moves in [
            "1. d4 { good }",
            "1. d4 { [%clk 0:03:00] good }",
            "1. d4 $1",
            "1. d4 (1. e4)",
            "1. d4 { [%cal Ge2e4] }",
            "1. d4 { [%clk 0:03:00] } { [%csl Gd4] }",
        ] {
            let new = s.create_game(id, &one(moves)[0]).unwrap();
            assert_eq!(noted(), 1, "{moves}");
            // Notes are never replaced by times.
            let before = s.pgn(new).unwrap();
            s.insert(id, &one("1. d4 { [%clk 0:01:00] }"), true).unwrap();
            assert_eq!(s.pgn(new).unwrap(), before);
            s.delete_games(&[new]).unwrap();
        }
    }

    #[test]
    fn a_reference_keeps_the_clock_times_of_the_main_line() {
        let path = temp_dir("clocks").join("r.sqlite");
        let mut b = ReferenceBuilder::create(&path, "Test", 40).unwrap();
        let pgn = "[White \"A\"]\n\n1. e4 { [%eval 0.1] [%clk 1:30:56] } (1. d4 { [%clk 0:00:01] }) e5 2. Nf3 { good } { [%clk 0:09:05] } Nc6 *\n\n[White \"B\"]\n\n1. e4 *\n";
        crate::pgn::read::<_, StoreError>(pgn.as_bytes(), false, |g| b.add(&g.unwrap())).unwrap();
        assert_eq!(b.finish().unwrap(), 2);
        let s = Store::open_reference(&path).unwrap();
        let text = s.pgn(1).unwrap().replace('\n', " ");
        assert!(text.contains("1. e4 { [%clk 1:30:56] } 1... e5 2. Nf3 { [%clk 0:09:05] } 2... Nc6 *"), "{text}");
        assert!(s.pgn(2).unwrap().contains("\n1. e4 *"));
    }

    #[test]
    fn filters_combine() {
        let (s, id) = store();
        let player = |p: &str| Filter { player: Some(p.into()), ..Filter::default() };
        assert_eq!(count(&s, Filter::default()), 3);
        assert_eq!(count(&s, player("morphy")), 3);
        assert_eq!(count(&s, player("%")), 1, "wildcards are literal");
        assert_eq!(count(&s, Filter { color: Some("black".into()), ..player("Morphy") }), 2);
        assert_eq!(count(&s, Filter { result: Some("win".into()), ..player("Morphy") }), 1);
        assert_eq!(count(&s, Filter { result: Some("loss".into()), color: Some("black".into()), ..player("Morphy") }), 1);
        assert_eq!(count(&s, Filter { to: Some("1859".into()), ..Filter::default() }), 2);
        assert_eq!(count(&s, Filter { min_elo: Some(1900), ..Filter::default() }), 1);
        assert_eq!(count(&s, Filter { annotated: Some(true), collection: Some(id), ..Filter::default() }), 1);
        let fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        assert_eq!(count(&s, Filter { fen: Some(fen.into()), ..Filter::default() }), 2);
        assert!(s.list(&Filter { result: Some("win".into()), ..Filter::default() }, Sort::Date, true, 1, 0).is_err());
    }

    #[test]
    fn rating_limits_apply_to_the_chosen_player() {
        let (s, id) = store();
        s.delete_games(&[1, 2, 3]).unwrap();
        let pgn = "[White \"Me\"]\n[Black \"x\"]\n[WhiteElo \"1500\"]\n[BlackElo \"2100\"]\n\n1. a3 1-0\n\n[White \"y\"]\n[Black \"Me too\"]\n[WhiteElo \"1600\"]\n[BlackElo \"1700\"]\n\n1. b3 1-0\n\n[White \"Me\"]\n[Black \"z\"]\n[WhiteElo \"2200\"]\n\n1. c3 1-0\n";
        let games: Vec<_> = read_all(pgn).into_iter().map(|g| g.unwrap()).collect();
        s.insert(id, &games, true).unwrap();
        let me = || Filter { player: Some("\"me\"; \"Me too\"".into()), ..Filter::default() };
        assert_eq!(count(&s, me()), 3, "several spellings are one player");
        let from = |elo_of, min| count(&s, Filter { min_elo: Some(min), elo_of, ..me() });
        assert_eq!([1500, 1650, 2150].map(|min| from(EloOf::Opponent, min)), [2, 1, 0]);
        assert_eq!([1500, 1650, 2150].map(|min| from(EloOf::Own, min)), [3, 2, 1]);
        assert_eq!([1500, 1650, 2150].map(|min| from(EloOf::Any, min)), [3, 3, 1]);
        assert_eq!([1500, 1650, 2150].map(|min| from(EloOf::Both, min)), [2, 0, 0]);
        // Both limits have to hold for the same player.
        let between = Filter { min_elo: Some(1550), max_elo: Some(2000), elo_of: EloOf::Any, ..me() };
        assert_eq!(count(&s, between), 1);
        let black = Filter { min_elo: Some(1500), elo_of: EloOf::Own, color: Some("black".into()), ..me() };
        assert_eq!(count(&s, black), 1);
        let nobody = Filter { min_elo: Some(1500), elo_of: EloOf::Own, ..Filter::default() };
        assert!(s.list(&nobody, Sort::Date, true, 1, 0).is_err());
    }

    #[test]
    fn each_rating_column_has_its_own_order_with_unknown_ratings_last() {
        let (s, id) = store();
        let pgn = "[White \"A\"]\n[Black \"x\"]\n[WhiteElo \"1500\"]\n[BlackElo \"2100\"]\n\n1. a3 1-0\n\n[White \"B\"]\n[Black \"y\"]\n[WhiteElo \"1700\"]\n[BlackElo \"1600\"]\n\n1. b3 1-0\n";
        let games: Vec<_> = read_all(pgn).into_iter().map(|g| g.unwrap()).collect();
        s.insert(id, &games, true).unwrap();
        let order = |sort, descending| {
            let page = s.list(&Filter::default(), sort, descending, 9, 0).unwrap();
            page.games.into_iter().map(|g| g.game).filter(|g| g.white_elo.is_some()).map(|g| g.white).collect::<String>()
        };
        assert_eq!(order(Sort::WhiteElo, true), "Morphy, PaulBA");
        assert_eq!(order(Sort::WhiteElo, false), "ABMorphy, Paul");
        assert_eq!(order(Sort::BlackElo, true), "AMorphy, PaulB");
        assert_eq!(order(Sort::Elo, true), "Morphy, PaulAB");
        let last = |descending| s.list(&Filter::default(), Sort::WhiteElo, descending, 9, 0).unwrap().games.pop().unwrap().game;
        assert!(last(true).white_elo.is_none() && last(false).white_elo.is_none());
    }

    #[test]
    fn lists_are_paged_in_order_and_follow_changes() {
        let (s, _) = store();
        let page = |offset| s.list(&Filter::default(), Sort::White, false, 2, offset).unwrap();
        let names = |p: list::Page| p.games.into_iter().map(|g| g.game.white).collect::<Vec<_>>();
        assert_eq!(names(page(0)), ["100% Bot", "Morphy, Paul"]);
        assert_eq!(names(page(2)), ["Other"]);
        assert_eq!((page(9).total, page(9).games.len()), (3, 0));
        s.delete_games(&[2]).unwrap();
        assert_eq!((page(0).total, names(page(0))), (2, vec!["Morphy, Paul".into(), "Other".into()]));
    }

    #[test]
    fn quoted_player_names_match_exactly() {
        let (s, _) = store();
        let find = |t: &str| count(&s, Filter { player: Some(t.into()), ..Filter::default() });
        assert_eq!(find("morphy"), 3);
        assert_eq!(find("\"morphy\""), 0);
        assert_eq!(find("\"morphy, paul\""), 3);
        assert_eq!(find("\"100% Bot\""), 1);
    }

    fn add(s: &Store, collection: i64, pgn: &str) {
        let games: Vec<_> = read_all(pgn).into_iter().map(|g| g.unwrap()).collect();
        s.insert(collection, &games, false).unwrap();
    }

    fn whites(s: &Store, filter: &Filter, sort: Sort, descending: bool) -> Vec<String> {
        s.list(filter, sort, descending, 50, 0).unwrap().games.into_iter().map(|g| g.game.white).collect()
    }

    #[test]
    fn names_are_found_without_accents_and_in_any_order() {
        let (s, id) = store();
        add(
            &s,
            id,
            "[White \"Özdemir, Ali\"]\n\n1. e4 *\n\n[White \"Muster,Kim\"]\n\n1. d4 *\n\n[White \"Müller, Erik\"]\n\n1. c4 *\n\n[White \"Ozdemir, Ali\"]\n\n1. b4 *\n",
        );
        let find = |t: &str| count(&s, Filter { player: Some(t.into()), ..Filter::default() });
        assert_eq!(["özdemir", "Özdemir", "OZDEMIR", "oezdemir"].map(find), [2, 2, 2, 1]);
        assert_eq!(["mueller", "muller", "MÜLLER", "erik mull"].map(find), [1; 4]);
        assert_eq!(["Kim Muster", "muster kim", "Muster, K", "k. muster"].map(find), [1; 4]);
        assert_eq!(["Muster, U", "kim erik"].map(find), [0, 0], "a letter starts a word, and all words belong to one player");
        assert_eq!(["\"özdemir, ALI\"", "\"ozdemir, ali\"", "\"Kim Muster\"", "\"Muster,Kim\""].map(find), [1, 1, 0, 1]);
        assert_eq!(find("kim muster; \"müller, erik\""), 2);
        let sorted = whites(&s, &Filter::default(), Sort::White, false);
        let names = ["100% Bot", "Morphy, Paul", "Müller, Erik", "Muster, Kim", "Other", "Ozdemir, Ali", "Özdemir, Ali"];
        assert_eq!(sorted, names);
    }

    /// Muster plays White against Rick, Black against Rick and Ada, and against himself; one game is without him.
    fn club() -> Store {
        let (s, id) = store();
        s.delete_games(&[1, 2, 3]).unwrap();
        let game = |white: &str, black: &str, elo: [&str; 2], result: &str| {
            format!(
                "[White \"{white}\"]\n[Black \"{black}\"]\n[WhiteElo \"{}\"]\n[BlackElo \"{}\"]\n\n1. e4 {result}\n\n",
                elo[0], elo[1]
            )
        };
        let me = "Muster, Kim";
        add(&s, id, &game(me, "Rick, A", ["1500", "1900"], "1-0"));
        add(&s, id, &game("Rick, A", me, ["1950", "1600"], "1-0"));
        add(&s, id, &game("Ada", me, ["1700", "?"], "0-1"));
        add(&s, id, &game(me, me, ["1400", "1450"], "0-1"));
        add(&s, id, &game("Rick, A", "Zoe", ["1990", "2100"], "1-0"));
        s
    }

    fn ids(s: &Store, filter: &Filter, sort: Sort, descending: bool) -> Vec<i64> {
        s.list(filter, sort, descending, 50, 0).unwrap().games.into_iter().map(|g| g.game.id).collect()
    }

    #[test]
    fn games_are_ordered_from_the_side_of_the_player() {
        let s = club();
        let player = Filter { player: Some("\"muster, kim\"".into()), ..Filter::default() };
        // Game 3 has no own rating: it stays at the end in either direction.
        assert_eq!(ids(&s, &player, Sort::OwnElo, true), [2, 1, 4, 3]);
        assert_eq!(ids(&s, &player, Sort::OwnElo, false), [4, 1, 2, 3]);
        assert_eq!(ids(&s, &player, Sort::OpponentElo, true), [2, 1, 3, 4]);
        assert_eq!(ids(&s, &player, Sort::Opponent, false), [3, 4, 1, 2]);
        let black = Filter { color: Some("black".into()), ..player };
        assert_eq!(ids(&s, &black, Sort::OwnElo, false), [4, 2, 3]);
        for sort in [Sort::OwnElo, Sort::OpponentElo, Sort::Opponent] {
            assert!(matches!(s.list(&Filter::default(), sort, true, 1, 0), Err(StoreError::Invalid(_))));
        }
    }

    #[test]
    fn demo_games_only_count_in_their_folder() {
        let (s, id) = store();
        let demo = s.create_collection("Demo", None).unwrap();
        s.mark_sample(demo).unwrap();
        s.rename_collection(demo, "Klassiker").unwrap();
        s.move_games(&[1], demo).unwrap();
        assert_eq!(s.collections().unwrap().iter().map(|c| c.sample).collect::<Vec<_>>(), [false, true]);
        assert_eq!(s.ids(&Filter::default()).unwrap().len(), 2);
        assert_eq!(s.ids(&Filter { collection: Some(id), ..Filter::default() }).unwrap().len(), 2);
        assert_eq!(s.ids(&Filter { collection: Some(demo), ..Filter::default() }).unwrap(), [1]);
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        assert_eq!(s.explorer(start, &Filter::default()).unwrap().total, 2);
        assert_eq!(s.explorer(start, &Filter { collection: Some(demo), ..Filter::default() }).unwrap().total, 1);
    }

    #[test]
    fn games_that_end_in_a_position_count_there() {
        let (s, _) = store();
        let after = "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
        let out = s.explorer(after, &Filter::default()).unwrap();
        assert_eq!((out.total, out.moves.len(), out.games.len()), (1, 0, 1));
    }

    #[test]
    fn a_database_of_version_1_is_upgraded_to_the_same_as_a_new_one() {
        let path = temp_dir("upgrade").join("db.sqlite");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(SCHEMA).unwrap();
        old.execute_batch(
            "INSERT INTO collection(id, name) VALUES (1, 'My games'), (2, 'Classics'), (3, 'Other');
             INSERT INTO setting VALUES ('player', '[\"Müller, Jo\"]');",
        )
        .unwrap();
        let mut game = old
            .prepare(
                "INSERT INTO game(collection, white, black, result, date, event, site, round, eco, time_control, plies, moves,
                   annotated, fingerprint) VALUES (?, ?, 'B', '1-0', '', '', '', '', '', '', 1, ?, ?, ?)",
            )
            .unwrap();
        let e4 = chess::pack(&read_all("1. e4 *").remove(0).unwrap().moves);
        for (collection, white, print) in [(1, "Müller,Jo", 7), (2, "Morphy, Paul", DEMO[0]), (3, "Morphy, Paul", DEMO[1])] {
            game.execute(params![collection, white, e4, "1. e4 { [%clk 1:00] }", print]).unwrap();
        }
        drop(game);
        old.execute_batch("INSERT INTO position VALUES (5, 1, 9), (6, 1, NULL); PRAGMA user_version = 1;").unwrap();
        drop(old);

        let new = Store::open(&temp_dir("upgrade").join("db.sqlite")).unwrap();
        // The second time nothing is left to do.
        for _ in 0..2 {
            let s = Store::open(&path).unwrap();
            let schema = |s: &Store| {
                s.read(|c| {
                    let mut q = c.prepare("SELECT name, sql FROM sqlite_master ORDER BY name")?;
                    let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?;
                    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
                    Ok((version, rows.collect::<rusqlite::Result<Vec<_>>>()?))
                })
                .unwrap()
            };
            assert_eq!(schema(&s), schema(&new));
            assert_eq!(schema(&s).0, 2);
            let folders: Vec<_> = s.collections().unwrap().into_iter().map(|c| (c.name, c.games, c.sample)).collect();
            assert_eq!(folders, [("My games".into(), 1, false), ("Classics".into(), 1, true), ("Other".into(), 1, false)]);
            assert_eq!(s.setting("player").unwrap().as_deref(), Some("[\"Müller, Jo\"]"));
            assert_eq!(
                whites(&s, &Filter { player: Some("jo mueller".into()), ..Filter::default() }, Sort::White, true),
                ["Müller,Jo"]
            );
            assert!(s.pgn(1).unwrap().contains("1. e4 { [%clk 1:00] } 1-0"));
            let left: i64 = s.read(|c| Ok(c.query_row("SELECT count(*) FROM position", [], |r| r.get(0))?)).unwrap();
            assert_eq!(left, 2);
        }
    }

    #[test]
    fn a_folder_of_own_games_named_classics_is_no_demo_and_newer_databases_are_refused() {
        let path = temp_dir("upgrade").join("db.sqlite");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(&format!("{SCHEMA} INSERT INTO collection(name) VALUES ('Classics'); PRAGMA user_version = 1;"))
            .unwrap();
        assert!(!Store::open(&path).unwrap().collections().unwrap()[0].sample);
        old.execute_batch("PRAGMA user_version = 3;").unwrap();
        assert!(matches!(Store::open(&path), Err(StoreError::Invalid(_))));
        let reference = temp_dir("upgrade").join("old.sqlite");
        Connection::open(&reference).unwrap().execute_batch(&format!("{SCHEMA} PRAGMA user_version = 1;")).unwrap();
        assert!(matches!(Store::open_reference(&reference), Err(StoreError::Invalid(_))));
    }

    #[test]
    fn broadcasts_are_found_by_their_address() {
        let (s, c) = store();
        for (event, address) in
            [("Round 1: A - B", "norway-chess-2026--women"), ("Norway Chess 2026 Open", "norway-chess-2026-open")]
        {
            let pgn = format!(
                "[Event \"{event}\"]\n[White \"{address}\"]\n[GameURL \"https://lichess.org/broadcast/{address}/round-1/a/b\"]\n\n1. e4 e5 *\n"
            );
            crate::pgn::read::<_, StoreError>(pgn.as_bytes(), true, |g| s.create_game(c, &g.unwrap()).map(drop)).unwrap();
        }
        let find = |t: &str| count(&s, Filter { event: Some(t.into()), ..Filter::default() });
        assert_eq!(find("Norway Chess"), 2);
        assert_eq!(find("\"norway chess 2026 women\""), 1);
        assert_eq!(find("\"norway chess 2026\""), 0);
        assert_eq!(find("\"Norway Chess 2026 Open\""), 1);
    }

    #[test]
    fn export_round_trips() {
        let (s, _) = store();
        let ids = s.ids(&Filter::default()).unwrap();
        let text = s.pgn_batch(&ids).unwrap();
        assert!(text.contains("[Date \"1859.??.??\"]"));
        assert!(text.contains("[Annotator \"A \\\"B\\\"\"]"));
        assert!(text.contains("2. Nf3 d6 { solid } 3. d4 1-0"));
        let again: Vec<_> = read_all(&text).into_iter().map(|g| g.unwrap()).collect();
        assert_eq!(s.insert(1, &again, true).unwrap(), [Inserted::Duplicate; 3]);
    }

    #[test]
    fn deleting_games_cleans_the_position_index() {
        let (s, id) = store();
        assert_eq!(s.delete_games(&s.ids(&Filter::default()).unwrap()).unwrap(), 3);
        let left: i64 = s.read(|c| Ok(c.query_row("SELECT count(*) FROM position", [], |r| r.get(0))?)).unwrap();
        assert_eq!(left, 0);
        s.delete_collection(id).unwrap();
        assert!(s.collections().unwrap().is_empty());
    }

    #[test]
    fn edited_games_keep_their_id_and_update_the_index() {
        let (s, id) = store();
        let one = |pgn: &str| read_all(pgn).remove(0).unwrap();
        s.replace_game(1, &one("[White \"New\"]\n\n1. c4 {mine} e5 *")).unwrap();
        assert!(s.pgn(1).unwrap().contains("1. c4 { mine }"));
        let at = |fen: &str| count(&s, Filter { fen: Some(fen.into()), ..Filter::default() });
        assert_eq!(at("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"), 1);
        assert_eq!(at("rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b KQkq - 0 1"), 1);
        assert_eq!(s.create_game(id, &one("1. e4 *")).unwrap(), 4);
        assert!(matches!(s.create_game(77, &one("1. e4 *")), Err(StoreError::NotFound)));
        assert!(matches!(s.replace_game(77, &one("1. e4 *")), Err(StoreError::NotFound)));
    }

    #[test]
    fn child_collections_are_included() {
        let (s, id) = store();
        let child = s.create_collection("Club", Some(id)).unwrap();
        s.move_games(&[1], child).unwrap();
        assert_eq!(count(&s, Filter { collection: Some(id), ..Filter::default() }), 3);
        assert_eq!(count(&s, Filter { collection: Some(child), ..Filter::default() }), 1);
    }

    #[test]
    fn explorer_agrees_between_precomputed_and_live_counts() {
        let path = temp_dir("reference").join("r.sqlite");
        let mut b = ReferenceBuilder::create(&path, "Test", 40).unwrap();
        let mut pgn = String::new();
        for i in 0..260 {
            let (reply, result) = [("e5", "1-0"), ("c5", "0-1"), ("e6", "1/2-1/2")][i % 3];
            pgn.push_str(&format!("[White \"P{i}\"]\n[WhiteElo \"2400\"]\n[BlackElo \"2500\"]\n\n1. e4 {reply} {result}\n\n"));
        }
        let games: Vec<_> = read_all(&pgn).into_iter().map(|g| g.unwrap()).collect();
        for g in &games {
            b.add(g).unwrap();
        }
        assert_eq!(b.finish().unwrap(), 260);
        let reference = Store::open_reference(&path).unwrap();
        let live = Store::open(&temp_dir("live").join("db.sqlite")).unwrap();
        let id = live.create_collection("Live", None).unwrap();
        live.insert(id, &games, true).unwrap();
        for fen in [
            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        ] {
            let [a, b] = [&reference, &live].map(|s| s.explorer(fen, &Filter::default()).unwrap());
            assert_eq!((a.total, b.total), (260, 260));
            assert_eq!(serde_json::to_value(a.moves).unwrap(), serde_json::to_value(b.moves).unwrap());
        }
        assert_eq!(
            reference.explorer("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", &Filter::default()).unwrap().moves[0]
                .average_elo,
            Some(2450)
        );
        assert!(reference.write(|_| Ok(())).is_err());
    }
}
