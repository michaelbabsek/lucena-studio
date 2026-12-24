//! Builds a read-only reference database from PGN on stdin:
//! `lucena-index --name NAME --out FILE [--min-elo N] [--max-ply N]`

use std::{error::Error, path::PathBuf};

use lucena_core::{
    options, pgn,
    store::{ReferenceBuilder, StoreError},
};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let opts = options(&args, &["name", "out", "min-elo", "max-ply"], &[])?;
    let need = |k: &str| opts.get(k).ok_or_else(|| format!("--{k} is missing"));
    let min_elo: u16 = opts.get("min-elo").map_or(Ok(0), |v| v.parse())?;
    let max_ply: usize = opts.get("max-ply").map_or(Ok(40), |v| v.parse())?;
    let mut builder = ReferenceBuilder::create(&PathBuf::from(need("out")?), need("name")?, max_ply)?;
    let (mut skipped, mut broken) = (0_u64, 0_u64);
    pgn::read::<_, StoreError>(std::io::stdin().lock(), false, |game| {
        let Ok(mut game) = game else {
            broken += 1;
            return Ok(());
        };
        let strong = |e: Option<u16>| e.unwrap_or(0) >= min_elo;
        if !(strong(game.white_elo) && strong(game.black_elo))
            || game.result == "*"
            || game.start_fen.is_some()
            || game.moves.len() < 10
        {
            skipped += 1;
            return Ok(());
        }
        // Keep the source of each game, drop tags the app does not show.
        game.extra.retain(|(name, _)| matches!(name.as_str(), "GameURL" | "WhiteTitle" | "BlackTitle"));
        builder.add(&game)
    })?;
    let games = builder.finish()?;
    eprintln!("{games} games stored, {skipped} filtered out, {broken} unreadable");
    if games == 0 { Err("no games left".into()) } else { Ok(()) }
}
