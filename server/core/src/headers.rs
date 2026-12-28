//! What the headers of a game say beyond their columns: the kind of game by its time control, and headers by name.

use rusqlite::{
    Connection,
    functions::{Context, FunctionFlags},
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Speed {
    Classical,
    Rapid,
    Blitz,
    Bullet,
    Correspondence,
}

impl Speed {
    pub fn name(self) -> &'static str {
        match self {
            Self::Classical => "classical",
            Self::Rapid => "rapid",
            Self::Blitz => "blitz",
            Self::Bullet => "bullet",
            Self::Correspondence => "correspondence",
        }
    }
}

/// Time controls come as "180+2" (seconds), "15+10" (minutes) or free text; a clear word in the event wins.
pub fn speed(event: &str, site: &str, control: &str) -> Option<Speed> {
    let event = event.to_ascii_lowercase();
    let all = [Speed::Bullet, Speed::Blitz, Speed::Rapid, Speed::Classical, Speed::Correspondence];
    let mut named = all.iter().filter(|s| event.contains(s.name()));
    if let (Some(only), None) = (named.next(), named.next()) {
        return Some(*only);
    }
    let digits = |t: &str| t.chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().ok();
    let base = digits(control)?;
    let increment = control.split_once('+').and_then(|(_, t)| digits(t.trim())).unwrap_or(0);
    // Chess.com writes days per move as "1/86400".
    if control.strip_prefix("1/").and_then(digits).is_some_and(|seconds| seconds >= 86_400) {
        return Some(Speed::Correspondence);
    }
    // Games played on these sites always have seconds, and the sites name the kinds by the time for 40 moves.
    // Broadcasts of Lichess are games at the board.
    let site = site.to_ascii_lowercase();
    let chesscom = site.contains("chess.com");
    if !control.contains('/') && (chesscom || (site.contains("lichess.org/") && !site.contains("/broadcast"))) {
        return Some(match base.saturating_add(increment.saturating_mul(40)) {
            0..180 => Speed::Bullet,
            180..480 => Speed::Blitz,
            480..600 if chesscom => Speed::Blitz,
            1500.. if !chesscom => Speed::Classical,
            _ => Speed::Rapid,
        });
    }
    if control.contains('/') {
        return Some(Speed::Classical);
    }
    let base = if base >= 180 { base / 60 } else { base };
    Some(match base.saturating_add(increment) {
        60.. => Speed::Classical,
        11.. => Speed::Rapid,
        3.. => Speed::Blitz,
        _ => Speed::Bullet,
    })
}

/// Longest name of a header that can be asked for.
const LONGEST: usize = 40;

pub fn valid(name: &str) -> bool {
    (1..=LONGEST).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// The column of a header that has one and no filter of its own.
pub fn column(name: &str) -> Option<&'static str> {
    match name {
        "Site" => Some("site"),
        "Round" => Some("round"),
        "TimeControl" => Some("time_control"),
        _ => None,
    }
}

/// "Title" for "WhiteTitle" and "BlackTitle", nothing for the header of a whole game.
pub fn of_player(name: &str) -> Option<&str> {
    let rest = name.strip_prefix("White").or_else(|| name.strip_prefix("Black"))?;
    rest.starts_with(|c: char| c.is_ascii_uppercase()).then_some(rest)
}

/// The headers without a column, as they are stored in `extra`.
pub fn read(extra: &str) -> Vec<(String, String)> {
    serde_json::from_str(extra).unwrap_or_default()
}

/// The functions that filters use in SQL:
/// `speed(event, site, time_control)` is the name of the kind of game,
/// `header(extra, name)` the value of a header, and
/// `holds(value, part)` finds a part, given in lower case, in any case and also beyond ASCII, unlike LIKE.
/// All of them know NULL: nothing is found in it.
pub fn register(c: &Connection) -> rusqlite::Result<()> {
    let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC | FunctionFlags::SQLITE_INNOCUOUS;
    fn text<'a>(c: &'a Context<'_>, i: usize) -> &'a str {
        c.get_raw(i).as_str().unwrap_or_default()
    }
    c.create_scalar_function("speed", 3, flags, |c| Ok(speed(text(c, 0), text(c, 1), text(c, 2)).map(Speed::name)))?;
    c.create_scalar_function("header", 2, flags, |c| {
        let name = text(c, 1);
        Ok(read(text(c, 0)).into_iter().find(|(n, _)| n == name).map(|(_, value)| value))
    })?;
    c.create_scalar_function("holds", 2, flags, |c| Ok(text(c, 0).to_lowercase().contains(text(c, 1))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn time_controls() {
        let is = |event, control, want: Option<Speed>| assert!(speed(event, "", control) == want, "{event} {control}");
        is("Rated Bullet game", "60+0", Some(Speed::Bullet));
        is("Super Rapid & Blitz", "25+10", Some(Speed::Rapid));
        is("Super Rapid & Blitz", "5+2", Some(Speed::Blitz));
        is("Open", "180+2", Some(Speed::Blitz));
        is("Open", "90+30", Some(Speed::Classical));
        is("Open", "40/7200:0+10", Some(Speed::Classical));
        is("Open", "", None);
        is("Open", "60", Some(Speed::Classical));
        is("Casual correspondence game", "-", Some(Speed::Correspondence));
        is("Let's Play!", "1/86400", Some(Speed::Correspondence));
        is("Let's Play!", "1/1209600", Some(Speed::Correspondence));
        for control in ["90 min + 30 sec per move", "90min/40moves + 30min + 30sec/move", "40/9000", "5400+30", "G90' + 30"] {
            is("Open", control, if control.starts_with('G') { None } else { Some(Speed::Classical) });
        }
    }

    #[test]
    fn time_controls_of_online_games_are_seconds() {
        let is = |site, control, want| assert!(speed("Live Chess", site, control) == Some(want), "{site} {control}");
        for site in ["Chess.com", "https://lichess.org/abcdefgh"] {
            is(site, "60", Speed::Bullet);
            is(site, "120+1", Speed::Bullet);
            is(site, "180", Speed::Blitz);
            is(site, "180+2", Speed::Blitz);
            is(site, "300+3", Speed::Blitz);
            is(site, "600", Speed::Rapid);
            is(site, "900+10", Speed::Rapid);
        }
        is("Chess.com", "300+5", Speed::Blitz);
        is("https://lichess.org/abcdefgh", "300+5", Speed::Rapid);
        is("Chess.com", "1800", Speed::Rapid);
        is("https://lichess.org/abcdefgh", "1800+20", Speed::Classical);
        is("https://lichess.org/broadcast/open/round-1/abcdefgh", "90+30", Speed::Classical);
    }

    #[test]
    fn names_of_headers() {
        for speed in [Speed::Classical, Speed::Rapid, Speed::Blitz, Speed::Bullet, Speed::Correspondence] {
            assert_eq!(serde_json::to_value(speed).unwrap(), speed.name());
        }
        assert!(["Title", "White_Team2", &"x".repeat(40)].into_iter().all(valid));
        assert!(!["", "a b", "Ti\"tle", "Ä", &"x".repeat(41)].into_iter().any(valid));
        assert_eq!(
            ["WhiteTitle", "BlackFideId", "White", "Whitewater", "Title"].map(of_player),
            [Some("Title"), Some("FideId"), None, None, None]
        );
        assert!(read("no list").is_empty());
    }
}
