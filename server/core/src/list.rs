//! Lists of games out of one or more databases in one order, with their tally, and the values one can filter by.

use std::{cmp::Ordering, collections::HashMap};

use rusqlite::{OptionalExtension, Row, params_from_iter, types::ValueRef};
use serde::{Deserialize, Serialize};

use crate::{
    headers, names,
    store::{Filter, GameRow, Result, Sort, Store, StoreError, View, columns, conditions, row},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    White,
    Black,
}

/// A game of a person and the side this person had.
#[derive(Debug, Clone, Copy)]
pub struct Seat {
    pub game: i64,
    pub side: Side,
}

/// What one database adds: all of its games, or only these games of a person, who is then the point of view.
#[derive(Clone, Copy)]
pub struct Part<'a> {
    pub store: &'a Store,
    pub seats: Option<&'a [Seat]>,
}

#[derive(Debug, Clone, Copy)]
pub struct Hit {
    pub id: i64,
    /// Position of the database among the parts.
    pub part: usize,
    /// The side of the player the list is about.
    pub side: Option<Side>,
}

/// Seen from the player the list is about, whose games alone count; without one, White's wins, draws and Black's wins.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Tally {
    pub win: u32,
    pub draw: u32,
    pub loss: u32,
}

impl Tally {
    fn add(&mut self, result: &str, side: Side) {
        match (result, side) {
            ("1-0", Side::White) | ("0-1", Side::Black) => self.win += 1,
            ("0-1", Side::White) | ("1-0", Side::Black) => self.loss += 1,
            ("1/2-1/2", _) => self.draw += 1,
            _ => {}
        }
    }
}

#[derive(Debug, Default)]
pub struct List {
    pub hits: Vec<Hit>,
    pub tally: Tally,
}

#[derive(Debug, Serialize)]
pub struct ListedGame {
    #[serde(flatten)]
    pub game: GameRow,
    pub source: String,
    pub side: Option<Side>,
    pub speed: Option<String>,
    pub round: String,
}

#[derive(Debug, Serialize)]
pub struct Page {
    pub total: usize,
    pub tally: Tally,
    pub games: Vec<ListedGame>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Count {
    pub value: String,
    pub games: u32,
}

/// What a list is ordered by. Texts are compared by their bytes, like in SQLite.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Number(i64),
    Text(String),
}

impl Key {
    fn of(value: ValueRef<'_>) -> Result<Option<Self>> {
        Ok(match value {
            ValueRef::Null => None,
            ValueRef::Integer(n) => Some(Self::Number(n)),
            other => Some(Self::Text(other.as_str().map_err(rusqlite::Error::from)?.to_owned())),
        })
    }
}

impl Part<'_> {
    fn view(&self, filter: &Filter) -> Result<Option<View>> {
        if self.seats.is_some() { View::seat(filter).map(Some) } else { View::of(filter) }
    }

    /// Reads `columns` of every game of the filter. They come after the side of the player in the row.
    fn each(
        &self,
        filter: &Filter,
        (columns, values): (&str, Vec<rusqlite::types::Value>),
        mut each: impl FnMut(Option<Side>, &Row<'_>) -> Result<()>,
    ) -> Result<()> {
        let view = self.view(filter)?;
        let (side, mut args) = view.as_ref().map_or_else(|| ("NULL".into(), Vec::new()), |v| v.pick("0", "1"));
        args.extend(values);
        let mut from = "game";
        if let Some(seats) = self.seats {
            // One number for game and side, so that the list is one bound value.
            let list: Vec<String> = seats.iter().map(|s| (s.game * 2 + i64::from(s.side == Side::Black)).to_string()).collect();
            args.push(format!("[{}]", list.join(",")).into());
            from =
                "(SELECT value >> 1 AS game, value & 1 AS side FROM json_each(?)) AS seat CROSS JOIN game ON game.id = seat.game";
        }
        let (clause, more) = conditions(filter, view.as_ref(), self.seats.is_none() && !self.store.read_only())?;
        args.extend(more);
        self.store.read(|c| {
            let mut q = c.prepare_cached(&format!("SELECT {side}, {columns} FROM {from} WHERE {clause}"))?;
            let mut rows = q.query(params_from_iter(args))?;
            while let Some(r) = rows.next()? {
                let side = match r.get(0)? {
                    Some(0) => Some(Side::White),
                    Some(_) => Some(Side::Black),
                    None::<i64> => None,
                };
                each(side, r)?;
            }
            Ok(())
        })
    }
}

/// The games of all parts in one order: unknown values last in either direction, equal ones by database and age.
pub fn list(parts: &[Part<'_>], filter: &Filter, sort: Sort, descending: bool) -> Result<List> {
    let mut found: Vec<(Option<Key>, Hit)> = Vec::new();
    let mut tally = Tally::default();
    for (at, part) in parts.iter().enumerate() {
        let view = part.view(filter)?;
        let (key, values) = sort.by(view.as_ref())?;
        part.each(filter, (&format!("id, result, {key}"), values), |side, r| {
            if let Some(side) = side.or(view.is_none().then_some(Side::White)) {
                tally.add(r.get_ref(2)?.as_str().unwrap_or_default(), side);
            }
            found.push((Key::of(r.get_ref(3)?)?, Hit { id: r.get(1)?, part: at, side }));
            Ok(())
        })?;
    }
    let turn = |o: Ordering| if descending { o.reverse() } else { o };
    found.sort_unstable_by(|(a, x), (b, y)| {
        let keys = match (a, b) {
            (Some(a), Some(b)) => turn(a.cmp(b)),
            _ => a.is_none().cmp(&b.is_none()),
        };
        keys.then_with(|| turn((x.part, x.id).cmp(&(y.part, y.id))))
    });
    Ok(List { hits: found.into_iter().map(|(_, hit)| hit).collect(), tally })
}

impl List {
    /// `stores` are the databases of the parts with their names.
    pub fn page(&self, stores: &[(String, Store)], limit: usize, offset: usize) -> Result<Page> {
        let hits = &self.hits[offset.min(self.hits.len())..];
        let mut games = Vec::new();
        for run in hits[..limit.min(1000).min(hits.len())].chunk_by(|a, b| a.part == b.part) {
            let Some((source, store)) = stores.get(run[0].part) else { continue };
            store.read(|c| {
                let sql = format!("SELECT {}, speed(event, site, time_control), round FROM game WHERE id = ?", columns());
                let mut q = c.prepare_cached(&sql)?;
                for hit in run {
                    let listed = |r: &Row<'_>| {
                        let (game, speed, round) = (row(r)?, r.get(12)?, r.get(13)?);
                        Ok(ListedGame { game, source: source.clone(), side: hit.side, speed, round })
                    };
                    games.extend(q.query_row([hit.id], listed).optional()?);
                }
                Ok(())
            })?;
        }
        Ok(Page { total: self.hits.len(), tally: self.tally, games })
    }
}

/// Most games first.
fn ranked(counts: impl Iterator<Item = Count>, limit: usize) -> Vec<Count> {
    let mut all: Vec<Count> = counts.collect();
    all.sort_unstable_by(|a, b| b.games.cmp(&a.games).then_with(|| a.value.cmp(&b.value)));
    all.truncate(limit);
    all
}

/// The headers that a filter can ask for by name; those of the two players are one.
pub fn fields(parts: &[Part<'_>]) -> Result<Vec<Count>> {
    const COLUMNS: [&str; 3] = ["Site", "Round", "TimeControl"];
    let mut counts: HashMap<String, u32> = HashMap::new();
    let mut add = |name: &str| match counts.get_mut(name) {
        Some(n) => *n += 1,
        None => drop(counts.insert(name.to_owned(), 1)),
    };
    for part in parts {
        part.each(&Filter::default(), ("site, round, time_control, extra", Vec::new()), |_, r| {
            for (i, name) in COLUMNS.into_iter().enumerate() {
                if !r.get_ref(i + 1)?.as_str().unwrap_or_default().is_empty() {
                    add(name);
                }
            }
            let extra = headers::read(r.get_ref(4)?.as_str().unwrap_or_default());
            let mut own: Vec<&str> = extra.iter().map(|(name, _)| headers::of_player(name).unwrap_or(name)).collect();
            own.sort_unstable();
            own.dedup();
            own.into_iter().filter(|name| headers::valid(name) && !COLUMNS.contains(name)).for_each(&mut add);
            Ok(())
        })?;
    }
    Ok(ranked(counts.into_iter().map(|(value, games)| Count { value, games }), usize::MAX))
}

/// Games by value. Names that differ only in capitals are one, shown in the usual spelling.
#[derive(Default)]
struct Values(HashMap<String, (u32, Vec<(String, u32)>)>);

impl Values {
    fn add(&mut self, key: &str, spelling: Option<&str>) {
        if key.is_empty() {
            return;
        }
        if !self.0.contains_key(key) {
            self.0.insert(key.to_owned(), Default::default());
        }
        let Some((games, spellings)) = self.0.get_mut(key) else { return };
        *games += 1;
        let Some(spelling) = spelling else { return };
        match spellings.iter_mut().find(|(s, _)| s == spelling) {
            Some((_, n)) => *n += 1,
            None => spellings.push((spelling.to_owned(), 1)),
        }
    }

    /// Those in which every typed word occurs.
    fn find(self, typed: &str, limit: usize) -> Vec<Count> {
        let words = names::words(typed);
        let hit = |key: &str| words.iter().all(|forms| forms.iter().any(|w| key.contains(w)));
        let found = self.0.into_iter().filter(|(key, _)| words.is_empty() || hit(&names::key(key)));
        let count = |(key, (games, spellings)): (String, (u32, Vec<(String, u32)>))| {
            let usual = spellings.into_iter().max_by(|(a, n), (b, m)| n.cmp(m).then_with(|| a.cmp(b)));
            Count { value: usual.map_or(key, |(spelling, _)| spelling), games }
        };
        ranked(found.map(count), limit)
    }
}

/// The values of a field among the games that have everything else the filter asks for: "player", "opponent", "event",
/// "eco" or the name of a header, which means the same as in the filter.
pub fn values(parts: &[Part<'_>], filter: &Filter, field: &str, typed: &str, limit: usize) -> Result<Vec<Count>> {
    let filter = filter.without(field);
    let mut found = Values::default();
    for part in parts {
        match field {
            "player" | "opponent" => {
                let opponent = field == "opponent";
                if opponent && part.view(&filter)?.is_none() {
                    return Err(StoreError::Invalid("an opponent needs a player".into()));
                }
                part.each(&filter, ("white_key, white, black_key, black", Vec::new()), |side, r| {
                    let text = |i| Ok::<_, rusqlite::Error>(r.get_ref(i)?.as_str().unwrap_or_default());
                    let [white, black] = [(text(1)?, text(2)?), (text(3)?, text(4)?)];
                    let shown = match side {
                        Some(Side::White) if opponent => [None, Some(black)],
                        Some(Side::Black) if opponent => [Some(white), None],
                        None if opponent => [None, None],
                        _ => [Some(white), Some(black).filter(|b| b.0 != white.0)],
                    };
                    shown.into_iter().flatten().for_each(|(key, name)| found.add(key, Some(name)));
                    Ok(())
                })?;
            }
            _ => {
                let column = if matches!(field, "event" | "eco") { Some(field) } else { headers::column(field) };
                if let Some(column) = column {
                    part.each(&filter, (column, Vec::new()), |_, r| {
                        found.add(r.get_ref(1)?.as_str().unwrap_or_default(), None);
                        Ok(())
                    })?;
                    continue;
                }
                if !headers::valid(field) {
                    return Err(StoreError::Invalid("unknown field".into()));
                }
                let seen = part.view(&filter)?.is_some();
                let of_player = headers::of_player(field).is_none().then(|| [format!("White{field}"), format!("Black{field}")]);
                // Most games do not have a rare header, and looking for its name is cheaper than reading them all.
                let extra = "CASE WHEN instr(extra, ?) > 0 THEN extra END";
                part.each(&filter, (extra, vec![field.to_owned().into()]), |side, r| {
                    let all = headers::read(r.get_ref(1)?.as_str().unwrap_or_default());
                    let value = |name: &str| all.iter().find(|(n, _)| n == name).map(|(_, value)| value.as_str());
                    let mut here = vec![value(field)];
                    if let Some([white, black]) = &of_player {
                        here.push(value(white).filter(|_| !seen || side == Some(Side::Black)));
                        here.push(value(black).filter(|_| !seen || side == Some(Side::White)));
                    }
                    here.sort_unstable();
                    here.dedup();
                    here.into_iter().flatten().for_each(|value| found.add(value, None));
                    Ok(())
                })?;
            }
        }
    }
    Ok(found.find(typed, limit))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{headers::Speed, pgn::read_all, store::temp_dir};

    /// Muster has White in 1, 2 and 5 and Black in 3 and 4; game 6 is without them.
    const GAMES: &str = r#"
[Event "Tata Steel"]
[Site "Wijk aan Zee"]
[Round "4.1"]
[White "Muster, Kim"]
[Black "Rick, Ada"]
[Date "2026.01.01"]
[Result "1-0"]
[WhiteTitle "GM"]
[BlackTitle "IM"]
[TimeControl "90+30"]

1. e4 e5 1-0

[Event "Club Blitz"]
[Site "Zürich"]
[Round "4"]
[White "Muster, Kim"]
[Black "Zoe"]
[Date "2026.01.02"]
[Result "0-1"]
[WhiteTitle "GM"]
[BlackTitle "WGM"]
[TimeControl "180+2"]

1. d4 0-1

[Event "tata Challengers"]
[White "RICK, Ada"]
[Black "Muster, Kim"]
[Date "2026.01.03"]
[Result "1/2-1/2"]
[WhiteTitle "GM"]
[ECO "B20"]

1. e4 c5 1/2-1/2

[White "Rick, Ada"]
[Black "Muster, Kim"]
[Date "2026.01.04"]
[Result "0-1"]
[Title "GM"]
[Opening "Queen's \"Gambit\""]

1. d4 d5 0-1

[White "Muster, Kim"]
[Black "Zoe"]
[Date "2026.01.05"]
[Result "*"]

1. c4 *

[White "Rick, Ada"]
[Black "Zoe"]
[Date "2026.01.06"]
[Result "1-0"]
[WhiteTitle "IM"]
[BlackTitle "IM"]
[TimeControl "900"]

1. b3 1-0
"#;

    fn store(pgn: &str) -> Store {
        let store = Store::open(&temp_dir("list").join("db.sqlite")).unwrap();
        let folder = store.create_collection("Test", None).unwrap();
        let games: Vec<_> = read_all(pgn).into_iter().map(|g| g.unwrap()).collect();
        store.insert(folder, &games, false).unwrap();
        store
    }

    fn filter(json: serde_json::Value) -> Filter {
        serde_json::from_value(json).unwrap()
    }

    fn all(store: &Store) -> [Part<'_>; 1] {
        [Part { store, seats: None }]
    }

    macro_rules! filter {
        ($($json:tt)*) => { filter(serde_json::json!({ $($json)* })) };
    }

    fn shown(counts: Vec<Count>) -> Vec<(String, u32)> {
        counts.into_iter().map(|c| (c.value, c.games)).collect()
    }

    fn pairs(list: &[(&str, u32)]) -> Vec<(String, u32)> {
        list.iter().map(|(v, n)| ((*v).to_owned(), *n)).collect()
    }

    #[test]
    fn opponents_need_a_point_of_view() {
        let s = store(GAMES);
        assert_eq!(s.ids(&filter!("player": "muster", "opponent": "rick")).unwrap(), [1, 3, 4]);
        assert_eq!(s.ids(&filter!("player": "muster", "opponent": "rick", "color": "black")).unwrap(), [3, 4]);
        assert!(s.ids(&filter!("player": "muster", "opponent": "muster")).unwrap().is_empty());
        assert!(matches!(s.ids(&filter!("opponent": "rick")), Err(StoreError::Invalid(_))));
        assert_eq!(s.ids(&filter!("opponent": " ")).unwrap().len(), 6);
    }

    #[test]
    fn kinds_of_games_are_filtered() {
        let s = store(GAMES);
        assert_eq!(s.ids(&filter!("speeds": ["classical"])).unwrap(), [1]);
        assert_eq!(s.ids(&filter!("speeds": ["blitz", "rapid"])).unwrap(), [2, 6]);
        assert_eq!(s.ids(&filter!("speeds": [])).unwrap().len(), 6);
        let page = s.listed(&Filter::default(), Sort::Date, false).unwrap().page(&[("x".into(), s.clone())], 9, 0).unwrap();
        for (game, speed) in
            page.games.iter().zip([Some(Speed::Classical), Some(Speed::Blitz), None, None, None, Some(Speed::Rapid)])
        {
            assert_eq!(game.speed.as_deref(), speed.map(Speed::name));
        }
        assert_eq!([&page.games[0].round, &page.games[2].round], ["4.1", ""]);
    }

    #[test]
    fn headers_are_filtered_by_name() {
        let s = store(GAMES);
        let ids = |tags: serde_json::Value| s.ids(&filter!("tags": tags)).unwrap();
        let tags = |name: &str, value: &str| ids(serde_json::json!({ name: value }));
        assert_eq!(tags("Round", "4"), [1, 2]);
        assert_eq!(tags("Round", "\"4\""), [2]);
        assert_eq!(tags("Site", "ZÜR"), [2], "in any case, beyond ASCII");
        assert_eq!(tags("TimeControl", "+"), [1, 2]);
        assert_eq!(tags("Title", "gm"), [1, 2, 3, 4]);
        assert_eq!(tags("Title", "\"IM\""), [1, 6]);
        assert!(tags("Title", "\"im\"").is_empty(), "quotes ask for exactly this value");
        assert_eq!(tags("WhiteTitle", "\"IM\""), [6]);
        assert_eq!(tags("Opening", "\"Queen's \"Gambit\"\""), [4]);
        assert!(tags("Opening", "%").is_empty());
        assert!(tags("Nothing", "x").is_empty());
        assert_eq!(tags("Title", " ").len(), 6, "nothing is asked for");
        assert_eq!(ids(serde_json::json!({ "Title": "\"IM\"", "Round": "4" })), [1]);
        for name in ["", "a b", "Ti\"tle", "x' OR 1=1 --", "Größe", &"x".repeat(41)] {
            assert!(matches!(s.ids(&filter!("tags": { name: "x" })), Err(StoreError::Invalid(_))), "{name}");
        }
        let many = |n: usize| (0..n).map(|i| (format!("H{i}"), String::new())).collect();
        assert!(s.ids(&Filter { tags: many(10), ..Filter::default() }).is_ok());
        assert!(s.ids(&Filter { tags: many(11), ..Filter::default() }).is_err());
    }

    #[test]
    fn a_title_is_that_of_the_opponent() {
        let s = store(GAMES);
        let title = |title: &str| s.ids(&filter!("player": "muster", "tags": { "Title": title })).unwrap();
        assert_eq!(title("\"GM\""), [3, 4], "the header of the whole game counts as well");
        assert_eq!(title("\"IM\""), [1]);
        let own = filter!("player": "muster", "tags": { "WhiteTitle": "\"GM\"" });
        assert_eq!(s.ids(&own).unwrap(), [1, 2, 3], "a header with a colour is just this one");
        let white = filter!("player": "muster", "color": "white", "tags": { "Title": "GM" });
        assert_eq!(s.ids(&white).unwrap(), [2]);
        // The explorer takes the same filter.
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        assert_eq!(s.explorer(start, &white).unwrap().total, 1);
        assert_eq!(s.explorer(start, &filter!("speeds": ["blitz", "classical"])).unwrap().total, 2);
    }

    #[test]
    fn results_are_counted_from_the_side_of_the_player() {
        let s = store(GAMES);
        let list = |f: Filter| s.listed(&f, Sort::Date, false).unwrap();
        let tally = |f| {
            let Tally { win, draw, loss } = list(f).tally;
            [win, draw, loss]
        };
        assert_eq!(tally(Filter::default()), [2, 1, 2], "White, draw, Black");
        assert_eq!(tally(filter!("player": "muster")), [2, 1, 1]);
        assert_eq!(tally(filter!("player": "muster", "color": "black")), [1, 1, 0]);
        let sides = |f| list(f).hits.iter().map(|h| h.side).collect::<Vec<_>>();
        let (white, black) = (Some(Side::White), Some(Side::Black));
        assert_eq!(sides(filter!("player": "muster")), [white, white, black, black, white]);
        assert_eq!(sides(filter!("result": "1-0")), [None, None]);
    }

    #[test]
    fn fields_are_the_headers_without_a_filter_of_their_own() {
        let s = store(GAMES);
        let want = [("Title", 5), ("TimeControl", 3), ("Round", 2), ("Site", 2), ("Opening", 1)];
        assert_eq!(shown(fields(&all(&s)).unwrap()), pairs(&want));
    }

    #[test]
    fn values_leave_out_their_own_condition_only() {
        let s = store(GAMES);
        let get = |f: Filter, field: &str, typed: &str| shown(values(&all(&s), &f, field, typed, 20).unwrap());
        let none = Filter::default;
        assert_eq!(get(none(), "player", ""), pairs(&[("Muster, Kim", 5), ("Rick, Ada", 4), ("Zoe", 3)]));
        assert_eq!(get(none(), "player", "ada RI"), pairs(&[("Rick, Ada", 4)]));
        assert_eq!(get(none(), "event", "tata"), pairs(&[("Tata Steel", 1), ("tata Challengers", 1)]));
        assert_eq!(get(none(), "Site", "zurich"), pairs(&[("Zürich", 1)]), "typed without accents");
        assert_eq!(get(none(), "eco", ""), pairs(&[("B20", 1)]));
        // One game between two players with the same title is one game.
        assert_eq!(get(none(), "Title", ""), pairs(&[("GM", 4), ("IM", 2), ("WGM", 1)]));
        assert_eq!(get(none(), "WhiteTitle", ""), pairs(&[("GM", 3), ("IM", 1)]));

        let view = |more: serde_json::Value| {
            let mut json = serde_json::json!({ "player": "muster" });
            json.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            filter(json)
        };
        let titles = get(view(serde_json::json!({ "tags": { "Title": "IM" } })), "Title", "");
        assert_eq!(titles, pairs(&[("GM", 2), ("IM", 1), ("WGM", 1)]));
        let rick = view(serde_json::json!({ "opponent": "rick" }));
        assert_eq!(get(rick.clone(), "opponent", ""), pairs(&[("Rick, Ada", 3), ("Zoe", 2)]));
        assert_eq!(get(rick.clone(), "event", ""), pairs(&[("Tata Steel", 1), ("tata Challengers", 1)]));
        // Without the player nobody can win or be an opponent.
        let win = Filter { result: Some("win".into()), color: Some("white".into()), ..rick };
        assert_eq!(get(win, "player", "muster"), pairs(&[("Muster, Kim", 5)]));

        // Every value finds as many games as it promises.
        for (field, base) in [("Title", none()), ("Title", view(serde_json::json!({}))), ("Round", none()), ("Site", none())] {
            for (value, games) in get(base.clone(), field, "") {
                let tags = [(field.to_owned(), format!("\"{value}\""))].into();
                assert_eq!(s.ids(&Filter { tags, ..base.clone() }).unwrap().len(), games as usize, "{field} {value}");
            }
        }
        assert_eq!(values(&all(&s), &none(), "player", "", 1).unwrap().len(), 1);
        for field in ["opponent", "", "a b", "white; --"] {
            assert!(matches!(values(&all(&s), &none(), field, "", 9), Err(StoreError::Invalid(_))), "{field}");
        }
    }

    #[test]
    fn several_databases_have_one_order() {
        let game = |white: &str, date: &str, elo: &str, event: &str| {
            format!("[White \"{white}\"]\n[Date \"{date}\"]\n[WhiteElo \"{elo}\"]\n[Event \"{event}\"]\n\n1. e4 *\n\n")
        };
        let games = [
            game("a", "2026.01.03", "2000", "b"),
            game("b", "2026.01.01", "", ""),
            game("c", "2026.01.02", "2100", "A"),
            game("d", "2026.01.03", "2000", "C"),
            game("e", "", "2050", "a"),
        ];
        let (one, first, second) = (store(&games.concat()), store(&games[..2].concat()), store(&games[2..].concat()));
        let seat = |game| Seat { game, side: Side::White };
        let (x, y) = ([seat(1), seat(2)], [seat(1), seat(2), seat(3)]);
        let parts = [Part { store: &first, seats: Some(&x) }, Part { store: &second, seats: Some(&y) }];
        for sort in [Sort::Date, Sort::White, Sort::WhiteElo, Sort::OwnElo, Sort::Event, Sort::Moves] {
            for descending in [false, true] {
                let both = list(&parts, &Filter::default(), sort, descending).unwrap();
                let both: Vec<i64> = both.hits.iter().map(|h| h.id + 2 * h.part as i64).collect();
                let whole =
                    list(&[Part { store: &one, seats: Some(&[1, 2, 3, 4, 5].map(seat)) }], &Filter::default(), sort, descending);
                let whole: Vec<i64> = whole.unwrap().hits.iter().map(|h| h.id).collect();
                assert_eq!(both, whole, "{sort:?} {descending}");
            }
        }
        let list = list(&parts, &Filter::default(), Sort::WhiteElo, true).unwrap();
        let named = [("first".to_owned(), first.clone()), ("second".to_owned(), second.clone())];
        let page = |limit, offset| {
            let page = list.page(&named, limit, offset).unwrap();
            assert_eq!(page.total, 5);
            page.games.into_iter().map(|g| format!("{} {}", g.source, g.game.white)).collect::<Vec<_>>()
        };
        assert_eq!(page(9, 0), ["second c", "second e", "second d", "first a", "first b"]);
        assert_eq!(page(2, 2), ["second d", "first a"]);
        assert!(page(9, 5).is_empty() && page(9, 99).is_empty());
    }

    #[test]
    fn games_of_a_person_come_with_their_side() {
        let s = store(GAMES);
        let seats =
            [Seat { game: 3, side: Side::Black }, Seat { game: 1, side: Side::White }, Seat { game: 6, side: Side::Black }];
        let parts = [Part { store: &s, seats: Some(&seats) }];
        let ids = |f: Filter| list(&parts, &f, Sort::Date, false).unwrap().hits.iter().map(|h| h.id).collect::<Vec<_>>();
        assert_eq!(ids(Filter::default()), [1, 3, 6]);
        assert_eq!(ids(filter!("color": "black")), [3, 6]);
        assert_eq!(ids(filter!("result": "loss")), [6]);
        assert_eq!(ids(filter!("opponent": "rick")), [1, 3, 6]);
        assert_eq!(ids(filter!("tags": { "Title": "\"IM\"" })), [1, 6]);
        assert_eq!(shown(values(&parts, &Filter::default(), "opponent", "", 9).unwrap()), pairs(&[("Rick, Ada", 3)]));
        assert!(list(&[Part { store: &s, seats: Some(&[]) }], &Filter::default(), Sort::Date, false).unwrap().hits.is_empty());
    }

    #[test]
    fn answers_are_used_until_a_game_changes() {
        let s = store(GAMES);
        let list = || s.listed(&Filter::default(), Sort::Date, false).unwrap();
        let before = list();
        s.set_setting("key", "1").unwrap();
        assert!(std::sync::Arc::ptr_eq(&before, &list()), "settings change no game");
        s.delete_games(&[1]).unwrap();
        assert_eq!(list().hits.len(), 5);
    }
}
