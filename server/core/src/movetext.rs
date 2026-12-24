//! Prepares PGN for the reader, which skips whatever it does not understand without a word.
//!
//! In the moves, German piece letters become English ones. Text that is no move is replaced by a comment that starts
//! with a NUL byte (see [`Problem`]), so that the importer hears about it at the right place. NUL bytes of the file
//! itself are removed. Everything else passes unchanged, above all tags, comments and English moves.

use std::io::{self, Read};

use pgn_reader::SanPlus;

/// What the importer finds in a comment made here.
#[derive(Debug, PartialEq, Eq)]
pub enum Problem {
    Unreadable(String),
    /// German and English piece letters in one game: it is unclear which piece is meant.
    Mixed(String),
}

impl Problem {
    pub fn parse(comment: &[u8]) -> Option<Self> {
        let (kind, text) = comment.strip_prefix(b"\0")?.split_first()?;
        let text = String::from_utf8_lossy(text).into_owned();
        Some(if *kind == b'~' { Self::Mixed(text) } else { Self::Unreadable(text) })
    }
}

#[derive(Clone, Copy)]
enum State {
    /// Between games and among the tags. A line that starts with "%" is a comment.
    Header {
        fresh_line: bool,
    },
    TagName,
    TagValue,
    TagEscape,
    Moves,
    /// After a line break, and after a carriage return behind it: an empty line ends the game.
    Break,
    BreakReturn,
    Glyph,
    Comment,
    LineComment {
        header: bool,
    },
}

/// Longer words are cut; no move needs so much.
const LONGEST: usize = 64;
/// Characters of an unreadable word that are reported.
const SHOWN: usize = 20;

pub struct Movetext<R> {
    input: R,
    state: State,
    word: Vec<u8>,
    german: bool,
    english: bool,
    out: Vec<u8>,
    given: usize,
}

/// The same characters as in the PGN reader.
fn ends_word(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'{' | b'}' | b'(' | b')' | b'!' | b'?' | b'$' | b';' | b'.' | b'*')
}

/// The move at the start of a word, if only signs without a meaning for the move follow, as in "Nf3+-" or "exd6ep".
fn leading_move(word: &[u8]) -> Option<&[u8]> {
    let (_, len) = SanPlus::from_ascii_prefix(word).ok()?;
    let (san, rest) = word.split_at_checked(len)?;
    let harmless = matches!(rest, b"e" | b"ep") || !String::from_utf8_lossy(rest).contains(char::is_alphanumeric);
    harmless.then_some(san)
}

/// Rewrites German letters and the spellings "e2-e4", "S:e5" and "e8D"; also tells whether a letter was German.
fn standard(word: &[u8]) -> (Vec<u8>, bool) {
    let mut out: Vec<u8> = Vec::with_capacity(word.len() + 1);
    let mut german = false;
    let pawn = word.first().is_some_and(|b| matches!(b, b'a'..=b'h'));
    for (i, b) in word.iter().enumerate() {
        let letter = match b {
            b'S' => b'N',
            b'L' => b'B',
            b'T' => b'R',
            b'D' => b'Q',
            b':' => b'x',
            _ => *b,
        };
        german |= letter != *b && *b != b':';
        let last = out.last().copied().unwrap_or_default();
        if *b == b'-' && last.is_ascii_digit() && word.get(i + 1).is_some_and(|n| matches!(n, b'a'..=b'h')) {
            continue;
        }
        if pawn && matches!(letter, b'N' | b'B' | b'R' | b'Q') && matches!(last, b'1' | b'8') {
            out.push(b'=');
        }
        out.push(letter);
    }
    (out, german)
}

impl<R: Read> Movetext<R> {
    pub fn new(input: R) -> Self {
        let state = State::Header { fresh_line: true };
        Self { input, state, word: Vec::new(), german: false, english: false, out: Vec::new(), given: 0 }
    }

    fn step(&mut self, b: u8) {
        if b == 0 {
            return;
        }
        match self.state {
            State::Header { fresh_line } => {
                self.state = match b {
                    b'[' => State::TagName,
                    b'%' if fresh_line => State::LineComment { header: true },
                    b'\n' => State::Header { fresh_line: true },
                    // The last three are a byte order mark.
                    b' ' | b'\t' | b'\r' | b']' | 0xef | 0xbb | 0xbf => self.state,
                    _ => {
                        (self.german, self.english) = (false, false);
                        return self.moves(b);
                    }
                };
            }
            State::TagName => match b {
                b'"' => self.state = State::TagValue,
                b'\n' | b']' => self.state = State::Header { fresh_line: b == b'\n' },
                _ => {}
            },
            State::TagValue => match b {
                b'\\' => self.state = State::TagEscape,
                b'"' | b'\n' => self.state = State::Header { fresh_line: b == b'\n' },
                _ => {}
            },
            State::TagEscape => self.state = State::TagValue,
            State::Moves => return self.moves(b),
            State::Break => match b {
                b'%' => self.state = State::LineComment { header: false },
                b'[' => self.state = State::TagName,
                b'\n' => self.state = State::Header { fresh_line: true },
                b'\r' => self.state = State::BreakReturn,
                _ => return self.moves(b),
            },
            State::BreakReturn => match b {
                b'\n' => self.state = State::Header { fresh_line: true },
                _ => return self.moves(b),
            },
            State::Glyph if ends_word(b) => return self.moves(b),
            State::Glyph => {}
            State::Comment => {
                if b == b'}' {
                    self.state = State::Moves;
                }
            }
            State::LineComment { header: false } if b == b'\n' => return self.moves(b),
            State::LineComment { header: true } if b == b'\n' => self.state = State::Header { fresh_line: true },
            State::LineComment { .. } => {}
        }
        self.out.push(b);
    }

    fn moves(&mut self, b: u8) {
        self.state = State::Moves;
        if ends_word(b) {
            let word = std::mem::take(&mut self.word);
            self.finish(&word);
            self.state = match b {
                b'\n' => State::Break,
                b'{' => State::Comment,
                b';' => State::LineComment { header: false },
                b'$' => State::Glyph,
                _ => State::Moves,
            };
        } else if !(self.word.is_empty() && b.is_ascii_digit()) {
            if self.word.len() < LONGEST {
                self.word.push(b);
            }
            return;
        }
        // Move numbers and the first digit of a result belong to no word.
        self.out.push(b);
    }

    fn finish(&mut self, word: &[u8]) {
        if word.is_empty() {
            return;
        }
        if leading_move(word) == Some(word) {
            return self.play(word, false);
        }
        let text = String::from_utf8_lossy(word);
        let gap = |c: char| c.is_whitespace() || matches!(c, '…' | '\u{200b}' | '\u{feff}');
        if text.contains(gap) {
            for part in text.split(gap) {
                self.finish(part.as_bytes());
                self.out.push(b' ');
            }
            return;
        }
        let (rewritten, german) = standard(word);
        if let Some(san) = leading_move(&rewritten) {
            self.play(san, german);
        } else if !text.contains(char::is_alphabetic) {
            // Results and signs like "+-" or "=". Every move has a letter, except castling with zeros.
            self.out.extend(word);
        } else if !matches!(word, b"e" | b"p" | b"ep") {
            self.report(b'?', &text);
        }
    }

    fn play(&mut self, san: &[u8], german: bool) {
        self.german |= german;
        self.english |= !german && san.iter().any(|b| matches!(b, b'N' | b'B' | b'R' | b'Q' | b'P'));
        if self.german && self.english {
            self.report(b'~', &String::from_utf8_lossy(san));
        } else {
            self.out.extend(san);
        }
    }

    fn report(&mut self, kind: u8, text: &str) {
        self.out.extend([b'{', 0, kind]);
        let shown: String = text.chars().filter(|c| !c.is_control()).take(SHOWN).collect();
        self.out.extend(shown.as_bytes());
        self.out.push(b'}');
    }
}

impl<R: Read> Read for Movetext<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        while self.given == self.out.len() {
            self.out.clear();
            self.given = 0;
            let mut chunk = [0; 1 << 14];
            let n = self.input.read(&mut chunk)?;
            if n == 0 && self.word.is_empty() {
                return Ok(0);
            }
            if n == 0 {
                let word = std::mem::take(&mut self.word);
                self.finish(&word);
            }
            let mut rest = &chunk[..n];
            while let Some((b, after)) = rest.split_first() {
                // Broadcasts consist mostly of comments, so these are copied at once.
                if matches!(self.state, State::Comment)
                    && let len @ 1.. = rest.iter().take_while(|b| !matches!(b, b'}' | 0)).count()
                {
                    self.out.extend(&rest[..len]);
                    rest = &rest[len..];
                    continue;
                }
                self.step(*b);
                rest = after;
            }
        }
        let n = buf.len().min(self.out.len() - self.given);
        buf[..n].copy_from_slice(&self.out[self.given..self.given + n]);
        self.given += n;
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prepared(text: &str) -> String {
        let mut out = String::new();
        Movetext::new(text.as_bytes()).read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn everything_but_foreign_moves_passes_unchanged() {
        let text = "\u{feff}% Sf3\n[White \"Sf3, \\\"D\\\" {\"]\r\n[Black \"T]\"]\r\n\r\n1. e4 $1 {Sf3 stays} e5!? 2.Nf3 (2. f4 +- ; Sf3\n) Nc6\r\n\
            % Lb5\n3. O-O-O+ 0-0 exd8=Q# 1/2-1/2\r\n\r\n[White \"Tal\"]\n\n1. -- * 1-0 ½-½ 0–1\n";
        assert_eq!(prepared(text), text);
    }

    #[test]
    fn german_moves_become_english() {
        let german = "1. Sf3 Lxb4+ 2.Tad1 Dd8# 3. Kf1 e8=D+ 4. bxa1S d8=T 5. Sg1-f3 S:e5 6. exd6e.p. {Sf3} (6. Dd4!) *";
        let english = "1. Nf3 Bxb4+ 2.Rad1 Qd8# 3. Kf1 e8=Q+ 4. bxa1=N d8=R 5. Ng1f3 Nxe5 6. exd6.. {Sf3} (6. Qd4!) *";
        assert_eq!(prepared(german), english);
        assert_eq!(prepared("1…e5 e4\u{a0}e5").split_whitespace().collect::<Vec<_>>(), ["1", "e5", "e4", "e5"]);
    }

    #[test]
    fn other_text_is_reported() {
        assert_eq!(prepared("1. Cf3 d5"), "1. {\0?Cf3} d5");
        assert_eq!(prepared("1. Sf3 Nc6"), "1. Nf3 {\0~Nc6}");
        assert_eq!(prepared("1. Sf3 *\n\n1. Nf3 *"), "1. Nf3 *\n\n1. Nf3 *", "every game has its own language");
        assert_eq!(prepared("a\0b"), "{\0?ab}");
        assert_eq!(Problem::parse(b"\0?Cf3"), Some(Problem::Unreadable("Cf3".into())));
        assert_eq!(Problem::parse(b"~ good"), None);
    }
}
