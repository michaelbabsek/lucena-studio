# Lucena Trainer

A chess database and analysis workbench that runs on your own machine, as a Mac app or in your browser. It keeps your
games next to public collections, shows what was played in a position, and analyses with Stockfish, Lc0 and Maia.

![A game opened from the file explorer, with notation, engines and the moves played](docs/workspace.png)

![Openings: what was played, the opening atlas and the board, in dark mode](docs/openings.png)

## Get it

There are three ways. All of them give you the same program.

| Way | Runs on | You need | Takes |
| --- | ------- | -------- | ----- |
| [1. App (DMG)](#1-app-dmg) | Mac with Apple Silicon, macOS 14 or later | nothing else | 620 MB download, 810 MB installed |
| [2. With Nix](#2-with-nix) | Mac with Apple Silicon, Linux (x86_64, aarch64) | Nix with flakes | 680 MB of data, plus build tools |
| [3. Without Nix](#3-without-nix) | macOS, Linux | Rust, Node.js, pnpm | about 5 minutes and 1.5 GB; quick start 1 minute |

### 1. App (DMG)

1. Open `Lucena-Trainer-<version>.dmg` and drag **Lucena Trainer** onto **Applications**.
2. Open the app. macOS refuses the first time, because the app is not signed with an Apple developer certificate.
3. Go to **System Settings → Privacy & Security**, scroll down to the message about Lucena Trainer and choose
   **Open Anyway**. This is needed once per version.

Engines, networks, openings and both reference databases are inside; nothing is downloaded later. The image is attached
to each [release](https://github.com/chrisbabsek/lucena-trainer/releases); you can also
[build it](#build-the-dmg) yourself.

### 2. With Nix

You need [Nix](https://nixos.org/download/) with flakes enabled. In the project folder:

```sh
nix run . -- --open        # in the browser, macOS and Linux
nix build .#app            # the Mac app: result/Applications/Lucena Trainer.app
```

The first start downloads the data and builds two databases from it; later starts take a moment. With nix-darwin,
`programs.lucena-trainer.enable = true` puts the app into /Applications, see [docs/install.md](docs/install.md).

### 3. Without Nix

You need Rust 1.97 or later, Node.js 24 or later, pnpm 11 and a C compiler. Stockfish and Lc0 are optional; without
them the program runs without analysis. On a Mac with [Homebrew](https://brew.sh):

```sh
xcode-select --install
brew install rust node pnpm stockfish lc0
```

For Linux see [docs/install.md](docs/install.md#linux). Then, in the project folder:

```sh
scripts/setup.sh           # builds and downloads, everything stays in this folder
scripts/run.sh --open
```

`scripts/setup.sh --minimal` is the quick start: no reference databases, no engine networks. You can run the full
setup later. The scripts install nothing on your system; they tell you what is missing.

## Build the DMG

On a Mac with Apple Silicon, either way:

```sh
nix build .#dmg            # with Nix: result/Lucena-Trainer-<version>.dmg
scripts/make-dmg.sh        # without Nix, after a full scripts/setup.sh: build.noindex/Lucena-Trainer-<version>.dmg
```

The image runs on Macs without Nix and without Homebrew. **Before you pass it on**, read
[docs/releasing.md](docs/releasing.md): one bundled network has no stated licence, `nix build .#dmg-public` leaves it
out, and with an Apple developer account the app can be notarized so that it opens without the detour above.

## Use it

The Mac app stops its server when you quit. Started from a terminal, the server listens on `http://127.0.0.1:7327`;
stop it with Ctrl-C.

| Option       | Meaning                                                                             |
| ------------ | ----------------------------------------------------------------------------------- |
| `--port N`   | Port on 127.0.0.1 (default 7327; `0` picks a free one)                              |
| `--data DIR` | Folder for your games and settings                                                  |
| `--open`     | Open the app in the default browser, also one that already runs with this folder    |
| `--desktop`  | For the Mac app: stop when standard input closes, share a program that already runs |

## Data in the package

The downloads are pinned by hash in [data/sources.json](data/sources.json), for Nix and for the scripts. Two
read-only reference databases are built from them.

| Data                                                     | Download |
| -------------------------------------------------------- | -------- |
| Lichess tournament broadcasts, April to November 2026    | 184 MB   |
| Lc0 network T1-256x10                                    | 37 MB    |
| Rated Lichess games, January 2013                        | 18 MB    |
| Maia 3 networks 79M, 23M and 5M                         | 428 MB   |
| Maia 1 networks, 1100 to 1900                            | 12 MB    |
| Opening names and the Inter Tight font                   | small    |

The two databases take about 230 MB on disk. "Broadcasts 2026" holds games in which both players are rated 2000
or higher and indexes the first 40 half-moves; "Lichess 2013" indexes the first 30. On top of this come Stockfish
(about 95 MB installed), Lc0 and fonts.

## Where your data lives

| System | Folder                                                          |
| ------ | --------------------------------------------------------------- |
| macOS  | `~/Library/Application Support/Lucena Trainer`                  |
| Linux  | `$XDG_DATA_HOME/lucena-trainer` (`~/.local/share/lucena-trainer`) |

The Mac app and the program in the browser use the same folder. If one of them runs already, the Mac app shows that
one. `--data DIR` or the variable `LUCENA_DATA_DIR` choose another folder. Your games, settings and layouts are in
`lucena.sqlite`. To back up, stop the program and copy the folder. A new database starts with an empty folder "My games"
and a few annotated classics, which do not count as your own games.

## What goes over the network

The server makes no requests. The page contacts other services only when you ask for it:

- **Lichess Masters** in the explorer: every position you look at with that source is sent to
  `explorer.lichess.org`.
- **Account import**: your games are fetched from `lichess.org` or `api.chess.com` for the name you enter.

The page's content security policy allows no other hosts. Everything else works offline once the program is installed.

## Features

- File explorer beside the boards: your folders and the public databases. One click opens a game on the current board;
  a board with unsaved moves is never replaced
- Several boards and dockable windows, which can also move into a window of their own; saved layouts. The program
  starts where you left it
- Tell it your name once, and your games read as "me against someone": result, colour and rating are yours or your
  opponent's, for sorting ("strongest opponents first") and for filters
- Import of PGN files, also ZIP and GZ and with German piece letters, and from Lichess and Chess.com; export of single
  games, selections and everything
- Opening explorer over your games, the reference databases and Lichess Masters
- Stockfish, Lc0 and Maia side by side. Maia 3 plays and predicts like people rated 600 to 2600 on Lichess, with three
  networks to choose from
- Game report: evaluation curve, move marks and the point where the game leaves known paths
- Training on your own mistakes, with spaced repetition
- Repertoire gaps: common replies you have no answer to
- Moves by playing strength: what people rated 600 to 2600 would play, according to Maia
- Player profiles, tournaments and an opening atlas
- Play against a human-like opponent and practise endgames
- Command palette for games, openings, positions and windows (⌘K or Ctrl-K)

## Your own engines

`LUCENA_ENGINES` names a JSON file that replaces the built-in engine list. `{dir}` stands for the folder of this file:

```json
[
  { "id": "stockfish", "name": "Stockfish", "family": "stockfish", "kind": "search", "command": "/path/to/stockfish" },
  { "id": "maia-1500", "name": "Maia 1500", "family": "maia", "kind": "policy", "rating": 1500,
    "command": "/path/to/lc0", "args": ["--weights={dir}/maia-1500.pb.gz", "--verbose-move-stats=true"] },
  { "id": "maia3-5m", "name": "Maia 3 5M", "family": "maia", "kind": "policy", "elo": [600, 2600],
    "command": "/path/to/maia3-uci", "args": ["{dir}/maia3-5m.pt"] }
]
```

`kind` is `search` for normal analysis or `policy` for move prediction. Optional fields are `rating` (the fixed
strength of a network), `elo` (lowest and highest strength, set with the UCI option `Elo`), `args` and `options` (UCI
options as strings). Functions that evaluate whole games need a search engine of the family
`stockfish`. Engines are programs that run with your rights, so only list ones you trust.

```sh
LUCENA_ENGINES=$PWD/engines.json nix run .          # or: scripts/run.sh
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
nix flake check        # server tests, web typecheck and tests, rustfmt, clippy, app bundle, scripts
nix run .#e2e          # browser tests against the real program
nix run .#mac-checks   # signature, disk image and installer with Apple's tools (macOS)
nix run .#audit        # known vulnerabilities and licences (needs network)
```

Without Nix, install the tools listed [above](#3-without-nix); the commands in `server/` and `web/` are the same.

See [AGENTS.md](AGENTS.md) for the structure and the rules for changes, and [SECURITY.md](SECURITY.md) for the
security model.

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). Engines, networks, game collections, fonts and libraries have their own
terms, listed in [THIRD_PARTY.md](THIRD_PARTY.md).
