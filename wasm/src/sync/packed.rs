//! A game on its way to the cloud and back, in about a tenth of the bytes of its PGN.
//!
//! The first byte names the format. What follows is compressed with Deflate, which knows [`DICTIONARY`] beforehand.
//!
//! - [`PLAIN`]: the PGN.
//! - [`GAME`]: three parts, the first two with their length in front (LEB128).
//!   1. The headers as in the PGN, an empty line, and one sign for everything in the moves: `m` a move, `c` a comment
//!      with nothing but a clock time, `(`, `)`, `$1 ` and `{comment}`. A `~` in a comment stands for a clock time, a
//!      `^` as "CurrentPosition" for the position after the last move.
//!   2. One byte for each move: its place among the legal moves, sorted as numbers (see `chess::encode`).
//!   3. The clock times, see [`Clocks`].
//!
//! The numbers of the moves, line breaks and the result follow from the rest. Every game is unpacked again before it is
//! used; what does not come out the same travels as [`PLAIN`]. So nothing is lost, whatever a PGN contains.
//!
//! **The accounts are full of this.** A format never changes, and neither does its dictionary: a better one gets a new
//! number.

use miniz_oxide::{
    deflate::core::{CompressorOxide, TDEFLFlush, TDEFLStatus, compress, create_comp_flags_from_zip_params},
    inflate::{
        TINFLStatus,
        core::{DecompressorOxide, decompress, inflate_flags::TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF},
    },
};
use shakmaty::{CastlingMode, Chess, Position, san::SanPlus};

use crate::chess;

const DICTIONARY: &[u8] = include_bytes!("dictionary-1.txt");
const PLAIN: u8 = 0;
const GAME: u8 = 1;
/// No game is longer; what claims to be is damaged.
const LONGEST: usize = 64 << 20;

pub fn pack(pgn: &str) -> Vec<u8> {
    if let Some(game) = game_out(pgn) {
        let packed = squeeze(GAME, &game);
        if unpack(&packed).as_deref() == Some(pgn) {
            return packed;
        }
    }
    squeeze(PLAIN, pgn.as_bytes())
}

/// Nothing if the bytes are damaged or from a newer version of the program.
pub fn unpack(packed: &[u8]) -> Option<String> {
    let (format, rest) = packed.split_first()?;
    let bytes = expand(rest)?;
    match *format {
        PLAIN => String::from_utf8(bytes).ok(),
        GAME => game_in(&bytes),
        _ => None,
    }
}

// ---- Deflate with a dictionary ----

fn squeeze(format: u8, data: &[u8]) -> Vec<u8> {
    let mut state = CompressorOxide::new(create_comp_flags_from_zip_params(9, -15, 0));
    // What the dictionary becomes is dropped. After the flush the data begins at a new byte and can refer to it.
    feed(&mut state, DICTIONARY, TDEFLFlush::Sync, &mut Vec::new());
    let mut out = vec![format];
    feed(&mut state, data, TDEFLFlush::Finish, &mut out);
    out
}

fn feed(state: &mut CompressorOxide, mut data: &[u8], flush: TDEFLFlush, out: &mut Vec<u8>) {
    let mut buffer = [0; 4096];
    loop {
        let (status, read, written) = compress(state, data, &mut buffer, flush);
        data = &data[read..];
        out.extend(&buffer[..written]);
        if status != TDEFLStatus::Okay || (data.is_empty() && written < buffer.len() && flush == TDEFLFlush::Sync) {
            return;
        }
    }
}

fn expand(mut data: &[u8]) -> Option<Vec<u8>> {
    let mut out = DICTIONARY.to_vec();
    let mut at = out.len();
    let mut state = DecompressorOxide::new();
    loop {
        out.resize((out.len() + 4096).max(out.len() * 5 / 4), 0);
        let (status, read, written) = decompress(&mut state, data, &mut out, at, TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF);
        data = &data[read..];
        at += written;
        match status {
            TINFLStatus::Done => {
                out.truncate(at);
                return Some(out.split_off(DICTIONARY.len()));
            }
            TINFLStatus::HasMoreOutput if at < LONGEST => {}
            _ => return None,
        }
    }
}

// ---- Numbers ----

fn put(out: &mut Vec<u8>, mut n: usize) {
    while n > 127 {
        out.push((n & 127) as u8 | 128);
        n >>= 7;
    }
    out.push(n as u8);
}

fn take(data: &mut &[u8]) -> Option<usize> {
    let mut n = 0;
    for shift in (0..28).step_by(7) {
        let (first, rest) = data.split_first()?;
        *data = rest;
        n |= usize::from(first & 127) << shift;
        if first & 128 == 0 {
            return Some(n);
        }
    }
    None
}

fn part<'a>(data: &mut &'a [u8]) -> Option<&'a [u8]> {
    let len = take(data)?;
    let (part, rest) = data.split_at_checked(len)?;
    *data = rest;
    Some(part)
}

// ---- Clock times ----

/// Every time is the difference to the last one of the same player, in tenths of a second, or in seconds if the game has
/// no tenths; the first byte is that unit in tenths. The increment is taken off, so that a move costs what the player
/// thought about it. [`BIAS`] more makes small gains positive. Larger ones are a 0, followed by the gain.
struct Clocks {
    before: [i64; 2],
    increment: i64,
}

const BIAS: i64 = 9;
const COMMAND: &str = "[%clk ";

impl Clocks {
    /// `control` is the header "TimeControl": "180+2". Something else makes the differences larger, nothing more.
    fn new(control: &str, unit: i64) -> Self {
        let (base, increment) = control.split_once('+').unwrap_or((control, "0"));
        let units = |text: &str| i64::from(text.parse::<u16>().unwrap_or(0)) * 10 / unit;
        Self { before: [units(base); 2], increment: units(increment) }
    }

    fn put(&mut self, out: &mut Vec<u8>, time: i64) {
        let cost = self.before[0] + self.increment - time + BIAS;
        if cost > 0 {
            put(out, cost as usize);
        } else {
            out.push(0);
            put(out, cost.unsigned_abs() as usize);
        }
        self.before = [self.before[1], time];
    }

    fn take(&mut self, data: &mut &[u8]) -> Option<i64> {
        let cost = match take(data)? {
            0 => -(take(data)? as i64),
            cost => cost as i64,
        };
        let time = self.before[0] + self.increment + BIAS - cost;
        self.before = [self.before[1], time];
        Some(time)
    }
}

/// "0:02:57.9" in tenths of a second.
fn tenths(text: &str) -> Option<i64> {
    let (whole, tenth) = text.split_once('.').unwrap_or((text, "0"));
    let mut parts = whole.split(':').map(|p| p.parse::<u16>().ok().map(i64::from));
    let (hours, minutes, seconds) = (parts.next()??, parts.next()??, parts.next()??);
    Some((hours * 3600 + minutes * 60 + seconds) * 10 + tenth.parse::<u8>().ok().map(i64::from)?)
}

fn clock(time: i64) -> String {
    let (s, tenth) = (time / 10, time % 10);
    let whole = format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60);
    if tenth == 0 { whole } else { format!("{whole}.{tenth}") }
}

/// The comment with a `~` for every time, and the times.
fn without_clocks(mut comment: &str, times: &mut Vec<i64>) -> String {
    let mut out = String::new();
    while let Some((before, rest)) = comment.split_once(COMMAND) {
        out.push_str(before);
        let time = rest.split_once(']').and_then(|(text, rest)| Some((tenths(text).filter(|t| clock(*t) == text)?, rest)));
        if let Some((time, rest)) = time {
            times.push(time);
            out.push('~');
            comment = rest;
        } else {
            out.push_str(COMMAND);
            comment = rest;
        }
    }
    out + comment
}

// ---- Games ----

/// The value of a header, as it is written.
fn header<'a>(headers: &'a str, name: &str) -> Option<&'a str> {
    headers.lines().find_map(|line| line.strip_prefix('[')?.strip_prefix(name)?.strip_prefix(" \"")?.strip_suffix("\"]"))
}

const POSITION: &str = "CurrentPosition";

/// Online accounts name the position after the last move: "8/8/8/4k3/8/4K3/8/8 w - -".
fn position(pos: &Chess) -> String {
    format!("[{POSITION} \"{}\"]\n", chess::to_fen(pos).splitn(5, ' ').take(4).collect::<Vec<_>>().join(" "))
}

fn start(headers: &str) -> Option<Chess> {
    header(headers, "FEN").map_or_else(|| Some(Chess::default()), |fen| chess::parse_fen(fen).ok())
}

fn legal(pos: &Chess) -> Vec<u16> {
    let mut all: Vec<u16> = pos.legal_moves().iter().filter_map(|m| chess::encode(m.to_uci(CastlingMode::Standard))).collect();
    all.sort_unstable();
    all
}

/// Where a line stands, and one move earlier, where a variation begins.
struct Line {
    pos: Chess,
    before: Chess,
    number: bool,
}

impl Line {
    fn new(pos: Chess) -> Self {
        Self { before: pos.clone(), pos, number: true }
    }

    fn play(&mut self, code: u16) -> Option<String> {
        let m = chess::decode(code)?.to_move(&self.pos).ok()?;
        self.before = self.pos.clone();
        Some(SanPlus::from_move_and_play_unchecked(&mut self.pos, m).to_string())
    }
}

fn game_out(pgn: &str) -> Option<Vec<u8>> {
    let (headers, moves) = pgn.split_once("\n\n")?;
    let headers = format!("{headers}\n");
    let words = moves.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut rest = words.strip_suffix(header(&headers, "Result")?)?;
    let mut lines = vec![Line::new(start(&headers)?)];
    let (mut signs, mut played, mut times) = (String::new(), Vec::new(), Vec::new());
    loop {
        rest = rest.trim_start();
        let Some(first) = rest.chars().next() else { break };
        let line = lines.last_mut()?;
        match first {
            '(' => {
                let before = line.before.clone();
                lines.push(Line::new(before));
            }
            ')' => {
                lines.pop();
            }
            '{' => {
                let (comment, after) = rest[1..].split_once('}')?;
                match without_clocks(comment.trim(), &mut times).as_str() {
                    "~" => signs.push('c'),
                    text => signs.extend(["{", text, "}"]),
                }
                rest = after;
                continue;
            }
            _ => {
                let (word, after) = rest.split_at(rest.find([' ', ')']).unwrap_or(rest.len()));
                rest = after;
                if first == '$' {
                    signs.extend([word, " "]);
                } else if !word.ends_with('.') {
                    let m = word.parse::<SanPlus>().ok()?.san.to_move(&line.pos).ok()?;
                    let code = chess::encode(m.to_uci(CastlingMode::Standard))?;
                    played.push(u8::try_from(legal(&line.pos).binary_search(&code).ok()?).ok()?);
                    line.play(code)?;
                    signs.push('m');
                }
                continue;
            }
        }
        signs.push(first);
        rest = &rest[1..];
    }
    let text = headers.replace(&position(&lines.first()?.pos), &format!("[{POSITION} \"^\"]\n")) + "\n" + &signs;
    let mut out = Vec::new();
    for part in [text.as_bytes(), &played] {
        put(&mut out, part.len());
        out.extend(part);
    }
    if !times.is_empty() {
        let unit = if times.iter().all(|t| t % 10 == 0) { 10 } else { 1 };
        out.push(unit as u8);
        let mut clocks = Clocks::new(header(&headers, "TimeControl").unwrap_or_default(), unit);
        times.iter().for_each(|t| clocks.put(&mut out, t / unit));
    }
    Some(out)
}

fn game_in(mut data: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(part(&mut data)?).ok()?;
    let mut played = part(&mut data)?.iter();
    let (headers, mut signs) = text.split_once("\n\n")?;
    let mut headers = format!("{headers}\n");
    let mut lines = vec![Line::new(start(&headers)?)];
    let unit = data.split_off_first().map_or(1, |u| i64::from(*u).max(1));
    let mut clocks = Clocks::new(header(&headers, "TimeControl").unwrap_or_default(), unit);
    let mut time = || Some(format!("{COMMAND}{}]", clock(clocks.take(&mut data)?.checked_mul(unit)?.max(0))));
    // The same rules as in `lucena_core::pgn`, which writes the text of a game with notes.
    let mut out = String::new();
    let space = |out: &mut String| {
        if !out.is_empty() && !out.ends_with('(') {
            out.push(' ');
        }
    };
    while let Some(sign) = signs.chars().next() {
        signs = &signs[sign.len_utf8()..];
        let line = lines.last_mut()?;
        if sign != ')' {
            space(&mut out);
        }
        match sign {
            'm' => {
                let code = *legal(&line.pos).get(usize::from(*played.next()?))?;
                chess::number(&mut out, &line.pos, line.number);
                line.number = false;
                out.push_str(&line.play(code)?);
            }
            'c' => {
                out.push_str(&format!("{{ {} }}", time()?));
                line.number = true;
            }
            '{' => {
                let (comment, rest) = signs.split_once('}')?;
                signs = rest;
                let mut parts = comment.split('~');
                let mut text = parts.next()?.to_owned();
                for part in parts {
                    text += &time()?;
                    text += part;
                }
                out.push_str(&format!("{{ {text} }}"));
                line.number = true;
            }
            '$' => {
                let (number, rest) = signs.split_once(' ')?;
                signs = rest;
                out.push_str(&format!("${number}"));
            }
            '(' => {
                out.push('(');
                let before = line.before.clone();
                lines.push(Line::new(before));
            }
            ')' => {
                lines.pop();
                out.push(')');
                lines.last_mut()?.number = true;
            }
            _ => return None,
        }
    }
    headers = headers.replace(&format!("[{POSITION} \"^\"]\n"), &position(&lines.first()?.pos));
    let result = header(&headers, "Result")?.to_owned();
    Some(format!("{headers}\n{}\n", wrapped(&out, &result)))
}

/// Lines of at most 79 characters, as the store writes them.
fn wrapped(text: &str, result: &str) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    let mut width = 0;
    for word in text.split(' ').chain([result]).filter(|w| !w.is_empty()) {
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
    out
}

// ---- As text, because the cloud is asked in JSON ----

const SIGNS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn to_base64(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for three in data.chunks(3) {
        let bits = three.iter().enumerate().fold(0, |sum, (i, b)| sum | u32::from(*b) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= three.len() { char::from(SIGNS[(bits >> (18 - 6 * i) & 63) as usize]) } else { '=' });
        }
    }
    out
}

pub fn from_base64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut bits, mut count) = (0_u32, 0);
    for b in text.trim_end_matches('=').bytes() {
        bits = bits << 6 | SIGNS.iter().position(|s| *s == b)? as u32;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        classics::CLASSICS,
        pgn,
        store::{Store, temp_dir},
    };

    /// As the store writes it, because only that travels.
    fn written(text: &str) -> Vec<String> {
        let store = Store::open(&temp_dir("packed").join("db.sqlite")).unwrap();
        let folder = store.create_collection("A", None).unwrap();
        let games = pgn::Games::new(text.as_bytes(), true).map(|g| g.unwrap().unwrap());
        games.map(|g| store.pgn(store.create_game(folder, &g).unwrap()).unwrap()).collect()
    }

    fn check(text: &str, format: u8) -> Vec<u8> {
        let packed = pack(text);
        assert_eq!(unpack(&packed).as_deref(), Some(text));
        assert_eq!(packed[0], format, "{text}");
        assert_eq!(from_base64(&to_base64(&packed)).unwrap(), packed);
        packed
    }

    /// A blitz game as Chess.com writes it, with invented names.
    fn online() -> String {
        let moves = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Nc3 Nxe4 O-O Bxc3 d5 Bf6 Re1 Ne7 Rxe4 d6 Bg5 Bxg5 Nxg5 h6";
        let mut text = String::new();
        for (i, san) in moves.split(' ').enumerate() {
            let left = 1800 - i as i64 / 2 * 37 + i as i64 % 2 * 11;
            let dots = if i % 2 == 0 { "." } else { "..." };
            text += &format!("{}{dots} {san} {{[%clk {}]}} ", i / 2 + 1, clock(left));
        }
        format!(
            "[Event \"Live Chess\"]\n[Site \"Chess.com\"]\n[Date \"2026.03.04\"]\n[Round \"-\"]\n[White \"anna_example\"]\n\
             [Black \"BertaExample\"]\n[Result \"1-0\"]\n\
             [CurrentPosition \"r1bqk2r/ppp1npp1/3p3p/3P2N1/2B1R3/8/PP3PPP/R2Q2K1 w kq -\"]\n[Timezone \"UTC\"]\n[ECO \"C54\"]\n\
             [ECOUrl \"https://www.chess.com/openings/Italian-Game-Giuoco-Piano-Main-Line\"]\n[UTCDate \"2026.03.04\"]\n\
             [UTCTime \"18:20:31\"]\n[WhiteElo \"1432\"]\n[BlackElo \"1418\"]\n[TimeControl \"180+2\"]\n\
             [Termination \"anna_example won by resignation\"]\n[StartTime \"18:20:31\"]\n[EndDate \"2026.03.04\"]\n\
             [EndTime \"18:25:12\"]\n[Link \"https://www.chess.com/game/live/100000000001\"]\n\n{text}1-0\n"
        )
    }

    #[test]
    fn a_game_with_clock_times_becomes_small() {
        let text = written(&online()).remove(0);
        let packed = check(&text, GAME);
        assert!(packed.len() * 5 < text.len(), "{} of {}", packed.len(), text.len());
        let bytes = expand(&packed[1..]).unwrap();
        assert!(String::from_utf8_lossy(&bytes).contains("CurrentPosition \"^\""), "the position follows from the moves");
    }

    #[test]
    fn everything_comes_back_as_it_was() {
        for text in written(CLASSICS) {
            check(&text, GAME);
        }
        for moves in [
            "1. e4 $1 {best} e5 (1... c5 $14 2. Nf3 (2. c3 {[%cal Gd2d4] slow}) 2... d6) 2. Nf3 $10",
            "{Before} 1. e4 {[%eval 0.3] [%clk 0:03:00]} e5 {[%clk 0:02:59.5] {odd} 2. Nf3 (2. f4 {[%clk 0:00:01]}) Nc6",
            // Times that are written in another way, or run backwards.
            "1. e4 {[%clk 00:03:00]} e5 {[%clk 0:3:0]} 2. d4 {[%clk 17:59:59]} d5 {[%clk 0:00:00.0]} 3. c4 {[%clk 12:00:00.7]}",
            "1. d4 {Größer ♞ [%clk } d5 {[%clk 1]}",
            "1. e4",
        ] {
            for headers in
                ["", "[White \"Muster, \\\"Kim\\\" \\\\\"]\n[TimeControl \"40/7200:3600+30\"]\n[Result \"1/2-1/2\"]\n\n"]
            {
                written(&format!("{headers}{moves} *\n")).iter().for_each(|text| drop(check(text, GAME)));
            }
        }
        for fen in ["8/8/8/4k3/8/4K3/4P3/8 b - - 0 40", "4k2r/6P1/8/8/8/8/8/R3K3 w Qk - 0 1"] {
            let moves = if fen.contains("40") { "40... Kd5 41. Kf4" } else { "1. gxh8=Q+ Ke7 2. O-O-O" };
            written(&format!("[SetUp \"1\"]\n[FEN \"{fen}\"]\n\n{moves} *\n")).iter().for_each(|text| drop(check(text, GAME)));
        }
    }

    #[test]
    fn what_is_no_such_game_travels_as_text() {
        let own_sign = written("1. e4 {about ~ 3 pawns} *").remove(0);
        for text in
            ["", "no game", "[Result \"*\"]\n\n1. e5 *\n", "[Result \"*\"]\n\n1. e4   e5 *\n", &own_sign, &"Ä".repeat(100_000)]
        {
            check(text, PLAIN);
        }
    }

    #[test]
    fn damaged_bytes_are_refused() {
        let packed = pack(&written(&online()).remove(0));
        assert_eq!((unpack(&[]), unpack(&[2, 3, 0]), from_base64("ab*d")), (None, None, None));
        for i in 0..packed.len() {
            let mut other = packed.clone();
            other[i] ^= 0x55;
            let _ = (unpack(&other), unpack(&packed[..i]));
        }
    }

    /// The accounts have games like this. If this fails, the format or its dictionary has changed, and they cannot be
    /// read any more.
    #[test]
    fn games_from_the_first_version_stay_readable() {
        let text = written(&online()).remove(0);
        assert_eq!(unpack(&from_base64(FIRST).unwrap()).as_deref(), Some(text.as_str()));
    }

    const FIRST: &str = "Ab2avwqDMBDGsYZSSgmhhRYqdncoJDEFyVjwOSSDm6KDg8/oUxn/kEQloA7eGEICx/3ujo+vAXsIw91YthAmdT2RpLXIyyw1YJNicyVifWzvpiyk\
        M+4YiYxNlB01KMc9cbRl9Wbqb2emLrQAugRRpUaDGHGKeUgWIJqZWgGl8cwUSvWlhlLe/XFCN0CJVQx87qilNwI3hC7w9QS+c3aB+/FODw8G1wA6/v1viRY=";
}
