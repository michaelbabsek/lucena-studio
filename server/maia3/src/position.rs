//! What the network sees of a game, and how its answers belong to the legal moves.

use std::collections::VecDeque;

use shakmaty::{CastlingMode, Chess, Position, Role, Square, fen::Fen, uci::UciMove};

use crate::network::{MOVES, Output, PLANES, SQUARES, softmax};

const HISTORY: usize = 8;
const KINDS: usize = PLANES / HISTORY;

pub struct Game {
    pos: Chess,
    /// The last positions, oldest first.
    history: VecDeque<Vec<f32>>,
}

/// A legal move and its share in percent.
pub type Chance = (UciMove, f32);

impl Game {
    /// Reads the part after `position`: `startpos` or `fen ...`, then optionally `moves ...`.
    pub fn parse(text: &str) -> Option<Self> {
        let (start, moves) = text.split_once("moves").unwrap_or((text, ""));
        let pos = match start.trim() {
            "startpos" => Chess::default(),
            other => other.strip_prefix("fen ")?.trim().parse::<Fen>().ok()?.into_position(CastlingMode::Standard).ok()?,
        };
        let mut this = Self { history: VecDeque::from([planes(&pos)]), pos };
        for word in moves.split_ascii_whitespace() {
            let m = word.parse::<UciMove>().ok()?.to_move(&this.pos).ok()?;
            this.pos.play_unchecked(m);
            if this.history.len() == HISTORY {
                this.history.pop_front();
            }
            this.history.push_back(planes(&this.pos));
        }
        Some(this)
    }

    pub fn is_over(&self) -> bool {
        self.pos.legal_moves().is_empty()
    }

    /// Input of the network. A short history is filled up with its oldest position.
    pub fn input(&self) -> Vec<f32> {
        let mut out = vec![0.0; SQUARES * PLANES];
        let missing = HISTORY - self.history.len();
        for slot in 0..HISTORY {
            let planes = &self.history[slot.saturating_sub(missing)];
            for (square, kinds) in planes.as_chunks::<KINDS>().0.iter().enumerate() {
                out[square * PLANES + slot * KINDS..][..KINDS].copy_from_slice(kinds);
            }
        }
        out
    }

    /// The scores of the legal moves.
    pub fn scores(&self, output: &Output) -> Vec<(UciMove, f32)> {
        let moves = self.pos.legal_moves();
        moves.iter().map(|m| m.to_uci(CastlingMode::Standard)).filter_map(|m| Some((m, output.moves[self.index(m)?]))).collect()
    }

    /// Most likely move first.
    pub fn chances(&self, output: &Output) -> Vec<Chance> {
        let (moves, mut scores): (Vec<_>, Vec<_>) = self.scores(output).into_iter().unzip();
        softmax(&mut scores);
        let mut chances: Vec<_> = moves.into_iter().zip(scores.into_iter().map(|s| s * 100.0)).collect();
        chances.sort_by(|a, b| b.1.total_cmp(&a.1));
        chances
    }

    /// The network always plays up the board, so Black's moves are mirrored.
    fn index(&self, m: UciMove) -> Option<usize> {
        let UciMove::Normal { from, to, promotion } = m else { return None };
        let [from, to] = [from, to].map(|s| if self.pos.turn().is_white() { s } else { s.flip_vertical() });
        let index = match promotion {
            None => from.to_usize() * SQUARES + to.to_usize(),
            Some(role) => {
                let role = [Role::Queen, Role::Rook, Role::Bishop, Role::Knight].iter().position(|r| *r == role)?;
                SQUARES * SQUARES + from.file().to_usize() * 32 + to.file().to_usize() * 4 + role
            }
        };
        (index < MOVES).then_some(index)
    }
}

/// One of twelve kinds per square: own pawn to king, then the opponent's, seen from the side to move.
fn planes(pos: &Chess) -> Vec<f32> {
    let mut out = vec![0.0; SQUARES * KINDS];
    for square in Square::ALL {
        if let Some(piece) = pos.board().piece_at(square) {
            let seen = if pos.turn().is_white() { square } else { square.flip_vertical() };
            let kind = usize::from(piece.role) - 1 + if piece.color == pos.turn() { 0 } else { KINDS / 2 };
            out[seen.to_usize() * KINDS + kind] = 1.0;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn games_are_checked() {
        assert!(Game::parse("startpos").is_some());
        assert!(Game::parse("startpos moves e2e4 e7e5").is_some());
        assert!(Game::parse("fen 8/P6k/8/8/8/8/8/K7 w - - 0 1 moves a7a8q").is_some());
        for bad in ["", "startpos moves e2e5", "fen nonsense", "fen 8/8/8/8/8/8/8/8 w - - 0 1", "other"] {
            assert!(Game::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_position_looks_the_same_from_both_sides() {
        let white = Game::parse("fen 4k3/8/8/8/8/8/4P3/4K3 w - - 0 1").unwrap();
        let black = Game::parse("fen 4k3/4p3/8/8/8/8/8/4K3 b - - 0 1").unwrap();
        assert_eq!(white.input(), black.input());
        assert_eq!(white.input().iter().sum::<f32>(), 24.0);
        let index = |game: &Game, m: &str| game.index(m.parse().unwrap()).unwrap();
        assert_eq!(index(&white, "e2e4"), 12 * 64 + 28);
        assert_eq!(index(&black, "e7e5"), 12 * 64 + 28);
        assert_eq!(index(&black, "h2h1n"), 4096 + 7 * 32 + 7 * 4 + 3);
    }
}
