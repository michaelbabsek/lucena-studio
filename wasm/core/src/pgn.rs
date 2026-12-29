//! Streaming PGN import: every game is validated move by move, annotations are kept.

use std::{
    io::{ErrorKind, Read},
    ops::ControlFlow,
};

use pgn_reader::{KnownOutcome, Nag, Outcome, RawComment, RawTag, Reader, SanPlus, Skip, Visitor};
use shakmaty::{CastlingMode, Chess, Color, Position};

use crate::{
    chess,
    movetext::{self, Problem},
    names,
};

#[derive(Debug, Default, Clone)]
pub struct Game {
    pub white: String,
    pub black: String,
    pub white_elo: Option<u16>,
    pub black_elo: Option<u16>,
    pub result: String,
    pub date: String,
    pub event: String,
    pub site: String,
    pub round: String,
    pub eco: String,
    pub time_control: String,
    /// Remaining tags, so that an export returns what was imported.
    pub extra: Vec<(String, String)>,
    pub start_fen: Option<String>,
    pub moves: Vec<u16>,
    /// Position key before each mainline move, plus the final position.
    pub keys: Vec<i64>,
    /// Full movetext, only when the game has comments, glyphs or variations.
    pub annotated: Option<String>,
    /// Seconds left after each mainline move, `None` where the file has none. Only read when annotations are not kept,
    /// which then have them.
    pub clocks: Vec<Option<u16>>,
}

#[derive(Debug, Clone)]
pub struct Broken {
    pub label: String,
    pub reason: String,
}

#[derive(Default)]
struct Tags {
    game: Game,
    start: Option<Chess>,
    error: Option<String>,
}

struct Level {
    pos: Chess,
    before: Chess,
    needs_number: bool,
}

struct Movetext {
    game: Game,
    stack: Vec<Level>,
    text: String,
    annotated: bool,
    error: Option<String>,
    /// Beginning of a comment that did not fit into the buffer of the reader.
    comment: Vec<u8>,
    /// The result was read; prose after it does no harm.
    over: bool,
}

struct Importer {
    keep_annotations: bool,
}

/// Deeply nested variations are cut here instead of growing without bound.
const MAX_DEPTH: usize = 32;
/// Consecutive unreadable stretches after which a file is given up.
const MAX_FAILURES: usize = 100;

impl Movetext {
    fn space(&mut self) {
        if !self.text.is_empty() && !self.text.ends_with('(') {
            self.text.push(' ');
        }
    }

    fn fail(&mut self, what: &str, text: &str) {
        if let Some(level) = self.stack.last().filter(|_| self.error.is_none()) {
            let color = if level.pos.turn() == Color::White { "." } else { "..." };
            self.error = Some(format!("{what} {}{color} {text}", level.pos.fullmoves()));
        }
    }
}

fn clean(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim();
    if text == "?" { String::new() } else { text.chars().filter(|c| !c.is_control()).take(400).collect() }
}

/// The time in a comment such as "[%clk 1:30:56]", in seconds.
fn clock(comment: &[u8]) -> Option<u16> {
    let text = std::str::from_utf8(comment).ok()?;
    let (_, rest) = text.split_once("[%clk")?;
    let (time, _) = rest.split_once(']')?;
    let time = time.trim().split('.').next()?;
    let seconds = time.split(':').try_fold(0_u32, |sum, part| sum.checked_mul(60)?.checked_add(part.parse().ok()?))?;
    u16::try_from(seconds).ok()
}

/// "2026.12.13" becomes "2026-12-13", unknown parts are cut: "2026.??.??" becomes "2026".
fn date(raw: &str) -> String {
    let mut parts = Vec::new();
    for (part, len) in raw.split(['.', '-', '/']).zip([4, 2, 2]) {
        if part.len() != len || !part.bytes().all(|b| b.is_ascii_digit()) {
            break;
        }
        parts.push(part);
    }
    parts.join("-")
}

impl Visitor for Importer {
    type Tags = Tags;
    type Movetext = Movetext;
    type Output = Result<Game, Broken>;

    fn begin_tags(&mut self) -> ControlFlow<Self::Output, Tags> {
        ControlFlow::Continue(Tags::default())
    }

    fn tag(&mut self, tags: &mut Tags, name: &[u8], value: RawTag<'_>) -> ControlFlow<Self::Output> {
        let text = clean(&value.decode());
        let game = &mut tags.game;
        match name {
            b"White" => game.white = names::tidy(&text),
            b"Black" => game.black = names::tidy(&text),
            b"WhiteElo" => game.white_elo = text.parse().ok().filter(|e| *e > 0),
            b"BlackElo" => game.black_elo = text.parse().ok().filter(|e| *e > 0),
            b"Result" => game.result = text,
            b"Date" => game.date = date(&text),
            b"UTCDate" if game.date.is_empty() => game.date = date(&text),
            b"Event" => game.event = text,
            b"Site" => game.site = text,
            b"Round" => game.round = text,
            b"ECO" => game.eco = text,
            b"TimeControl" => game.time_control = text,
            b"FEN" => match chess::parse_fen(&text) {
                Ok(pos) => {
                    game.start_fen = Some(chess::to_fen(&pos));
                    tags.start = Some(pos);
                }
                Err(e) => tags.error = Some(e.to_string()),
            },
            b"SetUp" => {}
            b"Variant" if !matches!(text.as_str(), "Standard" | "From Position" | "Chess") => {
                tags.error = Some(format!("variant {text} is not supported"));
            }
            _ => {
                let name = clean(name);
                if game.extra.len() < 40 && !text.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                    game.extra.push((name, text));
                }
            }
        }
        ControlFlow::Continue(())
    }

    fn begin_movetext(&mut self, tags: Tags) -> ControlFlow<Self::Output, Movetext> {
        let pos = tags.start.unwrap_or_default();
        ControlFlow::Continue(Movetext {
            game: tags.game,
            stack: vec![Level { before: pos.clone(), pos, needs_number: true }],
            text: String::new(),
            annotated: false,
            error: tags.error,
            comment: Vec::new(),
            over: false,
        })
    }

    fn san(&mut self, m: &mut Movetext, san: SanPlus) -> ControlFlow<Self::Output> {
        if m.error.is_some() {
            return ControlFlow::Continue(());
        }
        let main = m.stack.len() == 1;
        let keep = self.keep_annotations;
        if keep {
            m.space();
        }
        let Some(level) = m.stack.last_mut() else { return ControlFlow::Continue(()) };
        let Ok(mv) = san.san.to_move(&level.pos) else {
            m.fail("illegal move", &san.to_string());
            return ControlFlow::Continue(());
        };
        if keep {
            chess::number(&mut m.text, &level.pos, level.needs_number);
            level.needs_number = false;
        }
        if main {
            m.game.keys.push(chess::key(&level.pos));
            if let Some(code) = chess::encode(mv.to_uci(CastlingMode::Standard)) {
                m.game.moves.push(code);
            }
        }
        level.before = level.pos.clone();
        let full = SanPlus::from_move_and_play_unchecked(&mut level.pos, mv);
        if keep {
            m.text.push_str(&full.to_string());
        }
        ControlFlow::Continue(())
    }

    fn nag(&mut self, m: &mut Movetext, nag: Nag) -> ControlFlow<Self::Output> {
        if self.keep_annotations && m.error.is_none() {
            m.space();
            m.text.push_str(&nag.to_string());
            m.annotated = true;
        }
        ControlFlow::Continue(())
    }

    /// Long comments may come in pieces; cutting them could tear a command like "[%cal ...]" apart.
    fn partial_comment(&mut self, m: &mut Movetext, comment: RawComment<'_>) -> ControlFlow<Self::Output> {
        m.comment.extend(comment.as_bytes());
        ControlFlow::Continue(())
    }

    fn comment(&mut self, m: &mut Movetext, comment: RawComment<'_>) -> ControlFlow<Self::Output> {
        if let Some(problem) = Problem::parse(comment.as_bytes()) {
            match problem {
                _ if m.over => {}
                Problem::Unreadable(text) => m.fail("unreadable move", &text),
                Problem::Mixed(text) => m.fail("German and English piece letters are mixed at", &text),
            }
            return ControlFlow::Continue(());
        }
        let mut whole = std::mem::take(&mut m.comment);
        whole.extend(comment.as_bytes());
        if !self.keep_annotations
            && m.stack.len() == 1
            && let Some(last) = m.game.moves.len().checked_sub(1)
            && let Some(time) = clock(&whole)
        {
            m.game.clocks.resize(last, None);
            m.game.clocks.push(Some(time));
        }
        if self.keep_annotations && m.error.is_none() {
            let text = String::from_utf8_lossy(&whole).replace(['{', '}'], "");
            let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
            if !text.is_empty() {
                m.space();
                m.text.push_str(&format!("{{ {text} }}"));
                m.annotated = true;
                if let Some(level) = m.stack.last_mut() {
                    level.needs_number = true;
                }
            }
        }
        ControlFlow::Continue(())
    }

    fn begin_variation(&mut self, m: &mut Movetext) -> ControlFlow<Self::Output, Skip> {
        if !self.keep_annotations || m.error.is_some() || m.stack.len() >= MAX_DEPTH {
            return ControlFlow::Continue(Skip(true));
        }
        let Some(level) = m.stack.last() else { return ControlFlow::Continue(Skip(true)) };
        let before = level.before.clone();
        m.space();
        m.text.push('(');
        m.annotated = true;
        m.stack.push(Level { pos: before.clone(), before, needs_number: true });
        ControlFlow::Continue(Skip(false))
    }

    fn end_variation(&mut self, m: &mut Movetext) -> ControlFlow<Self::Output> {
        if m.stack.len() > 1 {
            m.stack.pop();
            m.text.push(')');
            if let Some(level) = m.stack.last_mut() {
                level.needs_number = true;
            }
        }
        ControlFlow::Continue(())
    }

    fn outcome(&mut self, m: &mut Movetext, outcome: Outcome) -> ControlFlow<Self::Output> {
        let text = match outcome {
            Outcome::Known(KnownOutcome::Decisive { winner: Color::White }) => "1-0",
            Outcome::Known(KnownOutcome::Decisive { winner: Color::Black }) => "0-1",
            Outcome::Known(KnownOutcome::Draw) => "1/2-1/2",
            Outcome::Unknown => "*",
        };
        m.over |= m.stack.len() == 1;
        if text != "*" || m.game.result.is_empty() {
            m.game.result = text.into();
        }
        ControlFlow::Continue(())
    }

    fn end_game(&mut self, mut m: Movetext) -> Self::Output {
        if !matches!(m.game.result.as_str(), "1-0" | "0-1" | "1/2-1/2") {
            m.game.result = "*".into();
        }
        let label = format!("{} – {}", or_unknown(&m.game.white), or_unknown(&m.game.black));
        if let Some(reason) = m.error {
            return Err(Broken { label, reason });
        }
        if m.game.moves.is_empty() && m.game.start_fen.is_none() {
            return Err(Broken { label, reason: "no moves".into() });
        }
        if let Some(level) = m.stack.first() {
            m.game.keys.push(chess::key(&level.pos));
        }
        if m.annotated {
            m.game.annotated = Some(m.text);
        }
        Ok(m.game)
    }
}

fn or_unknown(name: &str) -> &str {
    if name.is_empty() { "?" } else { name }
}

/// The games of a file, one after the other.
pub struct Games<R: Read> {
    reader: Reader<movetext::Movetext<R>>,
    visitor: Importer,
    failures: usize,
}

impl<R: Read> Games<R> {
    pub fn new(input: R, keep_annotations: bool) -> Self {
        Self { reader: Reader::new(movetext::Movetext::new(input)), visitor: Importer { keep_annotations }, failures: 0 }
    }
}

impl<R: Read> Iterator for Games<R> {
    type Item = std::io::Result<Result<Game, Broken>>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.failures >= MAX_FAILURES {
            return None;
        }
        match self.reader.read_game(&mut self.visitor) {
            Ok(Some(game)) => {
                self.failures = 0;
                Some(Ok(game))
            }
            Ok(None) => None,
            // Broken syntax costs one game, not the rest of the file.
            Err(e) if e.kind() == ErrorKind::InvalidData => {
                self.failures += 1;
                Some(Ok(Err(Broken { label: String::new(), reason: e.to_string() })))
            }
            Err(e) => Some(Err(e)),
        }
    }
}

/// Calls `each` for every game; stops early when it returns an error.
pub fn read<R: Read, E: From<std::io::Error>>(
    input: R,
    keep_annotations: bool,
    mut each: impl FnMut(Result<Game, Broken>) -> Result<(), E>,
) -> Result<(), E> {
    for game in Games::new(input, keep_annotations) {
        each(game?)?;
    }
    Ok(())
}

#[cfg(any(test, feature = "test-util"))]
pub fn read_all(pgn: &str) -> Vec<Result<Game, Broken>> {
    let mut out = Vec::new();
    read(std::io::Cursor::new(pgn.as_bytes().to_vec()), true, |g| {
        out.push(g);
        Ok::<_, std::io::Error>(())
    })
    .unwrap();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_comments_glyphs_and_variations() {
        let pgn = "[White \"A\"]\n[Black \"B\"]\n[Date \"2026.12.??\"]\n\n1. e4! {best} e5 (1... c5 2. Nf3 (2. c3)) 2. Nf3 1-0\n";
        let game = read_all(pgn).remove(0).unwrap();
        assert_eq!(game.annotated.as_deref(), Some("1. e4 $1 { best } 1... e5 (1... c5 2. Nf3 (2. c3)) 2. Nf3"));
        assert_eq!(game.moves.len(), 3);
        assert_eq!(game.keys.len(), 4);
        assert_eq!(game.date, "2026-12");
        // The serialised form reads back identically.
        let again = read_all(&format!("{} *", game.annotated.clone().unwrap())).remove(0).unwrap();
        assert_eq!(again.annotated, game.annotated);
    }

    #[test]
    fn reports_illegal_games_and_continues() {
        let games = read_all("[White \"A\"]\n\n1. e4 e5 2. Ke3 *\n\n[White \"C\"]\n\n1. d4 *\n");
        assert_eq!(games[0].as_ref().unwrap_err().reason, "illegal move 2. Ke3");
        assert!(games[1].is_ok());
    }

    const ENGLISH: &str =
        "[White \"A\"]\n\n1. e4 {Sf3 is next} e5 2. Nf3 Nc6 3. Bb5 a6 (3... Nf6 4. O-O Nxe4 5. Qe2) 4. Rg1 Nf6 1-0\n";

    #[test]
    fn reads_german_moves() {
        let german = ENGLISH.replace("Nf3", "Sf3").replace("Nc6", "Sc6").replace("Nf6", "Sf6").replace("Nxe4", "Sxe4");
        let german = german.replace("Bb5", "Lb5").replace("Rg1", "Tg1").replace("Qe2", "De2").replace("O-O", "0-0");
        let [a, b] = [ENGLISH, &german].map(|t| read_all(t).remove(0).unwrap());
        assert_eq!((a.moves.len(), &a.moves, &a.annotated), (8, &b.moves, &b.annotated));
        let promotion = "[FEN \"3n3k/2P5/8/8/8/8/8/K7 w - - 0 1\"]\n\n";
        let of = |moves: &str| read_all(&format!("{promotion}{moves} *")).remove(0).unwrap().moves;
        assert_eq!([of("1. c8=D"), of("1. c8D"), of("1. cxd8=S")], [of("1. c8=Q"), of("1. c8=Q"), of("1. cxd8=N")]);
    }

    #[test]
    fn unreadable_moves_are_never_skipped() {
        let reason = |moves: &str| read_all(&format!("{moves}\n")).remove(0).unwrap_err().reason;
        assert_eq!(reason("1. e4 e5 2. Cf3 Cc6 3. Fb5 1-0"), "unreadable move 2. Cf3");
        assert_eq!(reason("1. e4 o-o 1-0"), "unreadable move 1... o-o");
        assert_eq!(reason("1. e4 (1. Xy) e5 1-0"), "unreadable move 1. Xy");
        assert_eq!(reason("1. Sf3 Nf6 *"), "German and English piece letters are mixed at 1... Nf6");
        // Signs, a note on capturing in passing and words after the result are no moves.
        let harmless = "1. e4+= Nf6 +- 2. e5 d5 3. exd6 e.p. cxd6 1-0 Black lost on time";
        assert_eq!(read_all(harmless).remove(0).unwrap().moves.len(), 6);
    }

    #[test]
    fn long_comments_stay_in_one_piece() {
        // Longer than the buffer of the reader, which hands such comments over in parts.
        let arrows = format!("[%cal {}]", vec!["Ga1a2"; 9000].join(","));
        let game = read_all(&format!("1. e4 {{ {arrows} }} e5 *")).remove(0).unwrap();
        assert!(game.annotated.unwrap().contains(&arrows));
    }

    #[test]
    fn names_have_a_space_after_the_comma() {
        let game = read_all("[White \"Muster,Kim\"]\n[Black \"Muster ,  K\"]\n\n1. e4 *").remove(0).unwrap();
        assert_eq!([game.white, game.black], ["Muster, Kim", "Muster, K"]);
    }

    #[test]
    fn supports_custom_start_and_rejects_variants() {
        let games = read_all(
            "[SetUp \"1\"]\n[FEN \"1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1\"]\n\n1. Rd1+ Ke7 *\n\n[Variant \"Atomic\"]\n\n1. e4 *\n",
        );
        assert_eq!(games[0].as_ref().unwrap().moves.len(), 2);
        assert!(games[1].as_ref().unwrap_err().reason.contains("Atomic"));
    }

    #[test]
    fn survives_garbage() {
        for junk in ["", "\u{feff}", "((((", "{ never closed", "[White \"x", "1. e4 ) ) e5 *", "\0\0\0"] {
            let _ = read_all(junk);
        }
        let games = read_all("1. e4 {open\n\n[White \"x\"]\n\n1. d4 *\n");
        assert!(games[0].is_err());
        let deep = format!("1. e4 {} *", "(1. d4 ".repeat(5000));
        let _ = read_all(&deep);
    }
}
