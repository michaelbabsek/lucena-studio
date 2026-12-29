//! What a player sees at a glance: captures, what they win back, and mate in one.

use shakmaty::{CastlingMode, Chess, Color, Move, Position, Role, uci::UciMove};

/// Pawns. A mate is worth more than anything else on the board.
const MATE: i32 = 100;
/// Captures in a row that are looked at.
const PLIES: u8 = 8;

fn worth(role: Role) -> i32 {
    match role {
        Role::Pawn => 1,
        Role::Knight | Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 0,
    }
}

fn material(pos: &Chess) -> i32 {
    const ROLES: [Role; 5] = [Role::Pawn, Role::Knight, Role::Bishop, Role::Rook, Role::Queen];
    let count =
        |color: Color, role| i32::try_from((pos.board().by_color(color) & pos.board().by_role(role)).count()).unwrap_or(0);
    let side = |color| ROLES.into_iter().map(|role| worth(role) * count(color, role)).sum::<i32>();
    side(pos.turn()) - side(!pos.turn())
}

fn after(pos: &Chess, m: Move) -> Chess {
    let mut next = pos.clone();
    next.play_unchecked(m);
    next
}

/// Material for the side to move once all captures that pay are made. It may stop at any time, except in check.
fn settled(pos: &Chess, mut least: i32, most: i32, plies: u8) -> i32 {
    let check = pos.is_check();
    if !check {
        least = least.max(material(pos));
    }
    if plies == 0 || least >= most {
        return if check { material(pos) } else { least };
    }
    let mut moves = if check { pos.legal_moves() } else { pos.capture_moves() };
    if check && moves.is_empty() {
        return -MATE;
    }
    moves.sort_by_key(|m| std::cmp::Reverse(m.capture().map_or(0, worth) * 10 - worth(m.role())));
    let mut best = if check { -MATE } else { least };
    for m in moves {
        best = best.max(-settled(&after(pos, m), -most, -least.max(best), plies - 1));
        if best >= most {
            break;
        }
    }
    best
}

/// What the side to move has after this move, as far as one look tells.
fn outlook(pos: &Chess, m: Move) -> i32 {
    let next = after(pos, m);
    if next.is_checkmate() {
        return MATE;
    }
    if next.legal_moves().into_iter().any(|reply| after(&next, reply).is_checkmate()) {
        return -MATE;
    }
    -settled(&next, -MATE, MATE, PLIES)
}

/// Every legal move with the pawns it visibly loses against the best one, at most a queen.
pub fn losses(pos: &Chess) -> Vec<(UciMove, i32)> {
    let seen: Vec<_> = pos.legal_moves().into_iter().map(|m| (m.to_uci(CastlingMode::Standard), outlook(pos, m))).collect();
    let best = seen.iter().map(|(_, value)| *value).max().unwrap_or(0);
    seen.into_iter().map(|(m, value)| (m, (best - value).min(worth(Role::Queen)))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lost(fen: &str, uci: &str) -> i32 {
        let pos = crate::chess::parse_fen(fen).unwrap();
        losses(&pos).into_iter().find(|(m, _)| m.to_string() == uci).unwrap().1
    }

    #[test]
    fn a_piece_that_can_be_taken_is_seen() {
        // The bishop goes where a pawn takes it, or leaves the knight that was attacked.
        let fen = "4k3/8/1p6/8/3p4/2N5/8/2B1K3 w - - 0 1";
        assert_eq!((lost(fen, "c1a3"), lost(fen, "c3e4")), (3, 0));
        // Protected pieces are only worth the exchange: a rook for a knight loses two.
        assert_eq!(lost("4k3/8/8/3n4/8/2P5/8/3RK3 w - - 0 1", "d1d5"), 0);
        assert_eq!(lost("4k3/8/4p3/3n4/8/2P5/8/3RK3 w - - 0 1", "d1d5"), 2);
    }

    #[test]
    fn mate_in_one_is_seen_from_both_sides() {
        let fools = "rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2";
        assert_eq!((lost(fools, "g2g4"), lost(fools, "e2e4")), (9, 0));
        let back = "6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1";
        assert_eq!((lost(back, "a1a8"), lost(back, "a1a7")), (0, 9));
    }

    #[test]
    fn what_takes_more_than_captures_is_not_seen() {
        // 3...Bc5 loses a pawn only after 4.Nxe5 Nxe5 5.d4.
        assert_eq!(lost("r1bqkbnr/1ppp1ppp/p1n5/4p3/4P3/5N2/PPPPBPPP/RNBQK2R b KQkq - 1 4", "f8c5"), 0);
    }
}
