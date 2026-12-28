//! Chess rules glue, PGN and game storage. Separate from the server, because the reference databases are
//! built with this crate and should only be rebuilt when it changes.

pub mod chess;
pub mod headers;
pub mod list;
mod movetext;
pub mod names;
pub mod pgn;
pub mod store;

use std::collections::HashMap;

/// `--name value` pairs; `flags` take no value. Unknown names are an error.
pub fn options(args: &[String], known: &[&str], flags: &[&str]) -> Result<HashMap<String, String>, String> {
    let mut out = HashMap::new();
    let mut args = args.iter();
    while let Some(name) = args.next() {
        let key = name.strip_prefix("--").ok_or_else(|| format!("unexpected argument {name}, see --help"))?;
        let value = if flags.contains(&key) {
            String::new()
        } else if known.contains(&key) {
            args.next().ok_or_else(|| format!("{name} needs a value"))?.clone()
        } else {
            return Err(format!("unknown option {name}, see --help"));
        };
        out.insert(key.to_owned(), value);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_line() {
        let parse = |a: &[&str]| options(&a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>(), &["port"], &["open"]);
        assert_eq!(parse(&["--port", "1", "--open"]).unwrap()["port"], "1");
        assert!(parse(&["--port"]).is_err());
        assert!(parse(&["--nope"]).is_err());
        assert!(parse(&["serve"]).is_err());
    }
}
