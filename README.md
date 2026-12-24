# Lucena Trainer

A chess database and analysis workbench that runs on your own machine and opens in your browser. It keeps your
games next to public collections, shows what was played in a position, and analyses with Stockfish, Lc0 and Maia.

![The workspace with board, notation, engines and explorer](docs/workspace.png)

![The start page](docs/start.png)

## Run it

You need [Nix](https://nixos.org/download/) with flakes enabled. The flake covers `aarch64-darwin`,
`aarch64-linux` and `x86_64-linux`. In the project folder:

```sh
nix run . -- --open
```

The server listens on `http://127.0.0.1:7327`. Stop it with Ctrl-C.

| Option       | Meaning                                                    |
| ------------ | ---------------------------------------------------------- |
| `--port N`   | Port on 127.0.0.1 (default 7327; `0` picks a free one)     |
| `--data DIR` | Folder for your games and settings                         |
| `--open`     | Open the app in the default browser                        |

## The first build

Nix downloads the data below once, pinned by hash, and builds two read-only reference databases from it.

| Data                                                     | Download |
| -------------------------------------------------------- | -------- |
| Lichess tournament broadcasts, April to November 2026    | 184 MB   |
| Lc0 network T1-256x10                                    | 37 MB    |
| Rated Lichess games, January 2013                        | 18 MB    |
| Maia networks, 1100 to 1900                              | 12 MB    |
| Opening names and the Inter Tight font                   | small    |

The two databases take about 230 MB on disk. "Broadcasts 2026" holds games in which both players are rated 2000
or higher and indexes the first 40 half-moves; "Lichess 2013" indexes the first 30. On top of this come Stockfish
(about 95 MB installed), Lc0, fonts and the build tools from nixpkgs.

## Where your data lives

| System | Folder                                                          |
| ------ | --------------------------------------------------------------- |
| macOS  | `~/Library/Application Support/Lucena Trainer`                  |
| Linux  | `$XDG_DATA_HOME/lucena-trainer` (`~/.local/share/lucena-trainer`) |

`--data DIR` or the variable `LUCENA_DATA_DIR` choose another folder. Your games, settings and layouts are in
`lucena.sqlite`. To back up, stop the program and copy the folder. A new database starts with an empty collection
"My games" and a few annotated classics.

## What goes over the network

The server makes no requests. Your browser contacts other services only when you ask for it:

- **Lichess Masters** in the explorer: every position you look at with that source is sent to
  `explorer.lichess.org`.
- **Account import**: your games are fetched from `lichess.org` or `api.chess.com` for the name you enter.

The page's content security policy allows no other hosts. Everything else works offline after the first build.

## Features

- Several boards and dockable windows, which can also move into their own browser window; saved layouts
- Database of your games with filters; PGN import (also ZIP and GZ) and export; import from Lichess and Chess.com
- Opening explorer over your games, the reference databases and Lichess Masters
- Stockfish, Lc0 and Maia side by side
- Game report: evaluation curve, move marks and the point where the game leaves known paths
- Training on your own mistakes, with spaced repetition
- Repertoire gaps: common replies you have no answer to
- Moves by playing strength: what the Maia networks of different ratings would play
- Player profiles, tournaments and an opening atlas
- Play against a human-like opponent and practise endgames
- Command palette for games, openings, positions and windows (⌘K or Ctrl-K)

## Your own engines

`LUCENA_ENGINES` names a JSON file that replaces the built-in engine list:

```json
[
  { "id": "stockfish", "name": "Stockfish", "family": "stockfish", "kind": "search", "command": "/path/to/stockfish" },
  { "id": "maia-1500", "name": "Maia 1500", "family": "maia", "kind": "policy", "rating": 1500,
    "command": "/path/to/lc0", "args": ["--weights=/path/to/maia-1500.pb.gz", "--verbose-move-stats=true"] }
]
```

`kind` is `search` for normal analysis or `policy` for move prediction. Optional fields are `rating`, `args` and
`options` (UCI options as strings). Functions that evaluate whole games need a search engine of the family
`stockfish`. Engines are programs that run with your rights, so only list ones you trust.

```sh
LUCENA_ENGINES=$PWD/engines.json nix run .
```

## Development

```sh
nix develop
```

Server, in `server/`:

```sh
cargo run                                          # http://127.0.0.1:7327
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

Web app with hot reload, in `web/`, while the server runs:

```sh
pnpm install --frozen-lockfile
mkdir -p public/fonts && cp -f "$LUCENA_FONTS"/* public/fonts/
pnpm dev                                           # http://127.0.0.1:5173
pnpm typecheck && pnpm test
```

From the project folder:

```sh
nix flake check   # server tests, web typecheck and tests, rustfmt, clippy
nix run .#e2e     # browser tests against the real program
nix run .#audit   # known vulnerabilities and licences (needs network)
```

See [AGENTS.md](AGENTS.md) for the structure and the rules for changes, and [SECURITY.md](SECURITY.md) for the
security model.

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). Engines, networks, game collections, fonts and libraries have their own
terms, listed in [THIRD_PARTY.md](THIRD_PARTY.md).
