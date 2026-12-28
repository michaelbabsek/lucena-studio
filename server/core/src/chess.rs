//! Position helpers: parsing, hashing and a compact move encoding.

use shakmaty::{CastlingMode, Chess, EnPassantMode, Position, fen::Fen, san::SanPlus, uci::UciMove, zobrist::Zobrist64};

#[derive(Debug, thiserror::Error)]
pub enum ChessError {
    #[error("invalid position: {0}")]
    Fen(String),
    #[error("illegal move in stored game")]
    Move,
}

pub fn parse_fen(fen: &str) -> Result<Chess, ChessError> {
    let fen: Fen = fen.parse().map_err(|_| ChessError::Fen(short(fen)))?;
    fen.into_position(CastlingMode::Standard).map_err(|e| ChessError::Fen(e.to_string()))
}

fn short(text: &str) -> String {
    text.chars().take(100).collect()
}

pub fn to_fen(pos: &Chess) -> String {
    Fen::from_position(pos, EnPassantMode::Legal).to_string()
}

/// Polyglot-compatible key, stored as SQLite's signed integer.
pub fn key(pos: &Chess) -> i64 {
    let hash: Zobrist64 = pos.zobrist_hash(EnPassantMode::Legal);
    hash.0.cast_signed()
}

/// 6 bits from, 6 bits to, 3 bits promotion role. Castling is stored as the king's move.
pub fn encode(uci: UciMove) -> Option<u16> {
    match uci {
        UciMove::Normal { from, to, promotion } => {
            Some(u16::from(from) | u16::from(to) << 6 | promotion.map_or(0, u16::from) << 12)
        }
        _ => None,
    }
}

pub fn decode(code: u16) -> Option<UciMove> {
    let promotion = match code >> 12 {
        0 => None,
        role => Some(shakmaty::Role::try_from(role).ok()?),
    };
    Some(UciMove::Normal {
        from: shakmaty::Square::new(u32::from(code & 63)),
        to: shakmaty::Square::new(u32::from(code >> 6 & 63)),
        promotion,
    })
}

/// SAN and UCI for a stored move in the given position.
pub fn describe(pos: &Chess, code: u16) -> Option<(String, String)> {
    let uci = decode(code)?;
    let m = uci.to_move(pos).ok()?;
    let mut after = pos.clone();
    Some((SanPlus::from_move_and_play_unchecked(&mut after, m).to_string(), uci.to_string()))
}

pub fn pack(moves: &[u16]) -> Vec<u8> {
    moves.iter().flat_map(|m| m.to_le_bytes()).collect()
}

pub fn unpack(blob: &[u8]) -> Vec<u16> {
    blob.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect()
}

/// Numbered movetext for a stored mainline, without the result token. `clocks` are the seconds left after each move.
pub fn movetext(start: Option<&str>, moves: &[u16], clocks: &[Option<u16>]) -> Result<String, ChessError> {
    let mut pos = match start {
        Some(fen) => parse_fen(fen)?,
        None => Chess::default(),
    };
    let mut out = String::with_capacity(moves.len() * 6);
    for (i, code) in moves.iter().enumerate() {
        let m = decode(*code).and_then(|u| u.to_move(&pos).ok()).ok_or(ChessError::Move)?;
        if i > 0 {
            out.push(' ');
        }
        let clock = |i: usize| clocks.get(i).copied().flatten();
        number(&mut out, &pos, i.checked_sub(1).is_none_or(|before| clock(before).is_some()));
        out.push_str(&SanPlus::from_move_and_play_unchecked(&mut pos, m).to_string());
        if let Some(s) = clock(i) {
            out.push_str(&format!(" {{ [%clk {}:{:02}:{:02}] }}", s / 3600, s / 60 % 60, s % 60));
        }
    }
    Ok(out)
}

/// Appends "12. " before a white move, or "12... " before a black move that needs it.
pub fn number(out: &mut String, pos: &Chess, force: bool) {
    let n = pos.fullmoves();
    if pos.turn().is_white() {
        out.push_str(&format!("{n}. "));
    } else if force {
        out.push_str(&format!("{n}... "));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_start_move_survives_the_encoding() {
        for fen in
            ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", "n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1"]
        {
            let pos = parse_fen(fen).unwrap();
            for m in &pos.legal_moves() {
                let uci = m.to_uci(CastlingMode::Standard);
                let back = decode(encode(uci).unwrap()).unwrap();
                assert_eq!(uci, back);
                assert_eq!(back.to_move(&pos).unwrap(), *m);
            }
        }
    }

    #[test]
    fn transpositions_share_a_key() {
        let play = |line: &str| {
            let mut pos = Chess::default();
            for san in line.split(' ') {
                let m = san.parse::<shakmaty::san::San>().unwrap().to_move(&pos).unwrap();
                pos.play_unchecked(m);
            }
            key(&pos)
        };
        assert_eq!(play("d4 Nf6 c4 e6"), play("c4 e6 d4 Nf6"));
        assert_ne!(play("d4 Nf6 c4 e6"), play("d4 Nf6 c4 g6"));
    }

    #[test]
    fn rejects_broken_positions() {
        assert!(parse_fen("not a fen").is_err());
        assert!(parse_fen("8/8/8/8/8/8/8/8 w - - 0 1").is_err());
    }
}
