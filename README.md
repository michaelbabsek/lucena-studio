# Lucena Studio

A chess database and analysis workbench in your browser. It keeps your games next to public collections, shows what was
played in a position, analyses with Stockfish, Lc0 and Maia, and turns your own mistakes into exercises. Everything is
stored and calculated on your own computer, without an account.

![A game opened from the file explorer, with notation, engines and the moves played](docs/images/workspace.png)

[Get it](#get-it) · [Guide with pictures](docs/guide/README.md) · [All documentation](docs/README.md) ·
[Start developing](docs/development/setup.md) · [Changelog](CHANGELOG.md)

## What it does

| | |
| --- | --- |
| **Your games and public ones side by side.** One click opens a game on the current board; a board with unsaved moves is never replaced. Whoever won is highlighted, and every header of a PGN can be a filter. [Games](docs/guide/games.md) | ![The game table with filters](docs/images/game-table.png) |
| **What was played, and how it went.** Explorer and opening atlas over your games, 97,000 tournament games of 2026 and Lichess Masters. [Openings](docs/guide/openings.md) | ![Openings in dark mode](docs/images/openings-dark.png) |
| **What is best, and what people play.** Stockfish and Lc0 next to Maia 3, which predicts the moves of players rated 600 to 2600. [Analysis](docs/guide/analysis.md) | ![Maia with the slider for the playing strength](docs/images/maia.png) |
| **Where the game turned.** The review shows the evaluation, marks the moves and finds the point where the game left known paths. [Game Review](docs/guide/analysis.md) | ![A finished Game Review](docs/images/report.png) |
| **Practice.** Your own mistakes with spaced repetition, games against a human-like opponent, and endgames. [Training](docs/guide/training.md) | ![An exercise from an own game](docs/images/training.png) |
| **Who you play next.** Type a name and see the games, won, drawn and lost, and what the player plays in the position on your board. Filter by everything a PGN holds. Also from Lichess and Chess.com accounts. [Players](docs/guide/players-and-tournaments.md) | ![The games and moves of a player](docs/images/player.png) |

Windows can be docked, stacked as tabs or moved into a browser window of their own, and layouts can be saved. Import
reads PGN, also ZIP and GZ and with German piece letters, and fetches games from Lichess and Chess.com; everything can
be exported again. The interface is in English and German, light, dark or in the colours of the club, and ⌘K or
Ctrl-K finds games, openings, positions and commands.

## Get it

There are two ways. Both give you the same program.

| Way | Runs on | You need | Download |
| --- | ------- | -------- | -------- |
| [1. With Nix](#1-with-nix) | Mac with Apple Silicon, Linux (x86_64, aarch64) | Nix with flakes | 680 MB of data, plus build tools |
| [2. Without Nix](#2-without-nix) | macOS, Linux | Rust with WebAssembly, clang, Node.js, pnpm | the same data, plus packages; quick start without the data |

You also need a current browser. Lc0 and Maia calculate on the graphics processor and need one with WebGPU, for example
Chrome or Edge; Stockfish and everything else do without. Private windows are not supported.

### 1. With Nix

You need [Nix](https://nixos.org/download/) with flakes enabled. In the project folder:

```sh
nix run . -- --open        # opens the browser
```

The first start downloads the data, builds the program and two databases, and takes a while; later starts take a
moment. If it stops with an error, see [docs/install.md](docs/install.md#when-nix-run-fails).

### 2. Without Nix

You need Rust 1.97 or later from rustup with the target for WebAssembly, a clang that knows WebAssembly, `wasm-bindgen`,
Node.js 24.2 or later and pnpm 11. On a Mac with [Homebrew](https://brew.sh), after installing
[Rust](https://rust-lang.org/tools/install):

```sh
xcode-select --install
rustup target add wasm32-unknown-unknown
brew install llvm node pnpm binaryen
```

For Linux see [docs/install.md](docs/install.md#linux). Then, in the project folder:

```sh
scripts/setup.sh           # builds and downloads, everything stays in this folder
scripts/run.sh --open
```

The scripts install nothing on your system. They tell you what is missing, also the command for the right version of
`wasm-bindgen`. `scripts/setup.sh --minimal` is the quick start: no reference databases, no engine networks, so
Stockfish is the only engine. You can run the full setup later.

## Use it

The program is at `http://127.0.0.1:7327` as long as it runs; stop it with Ctrl-C. `--port N` chooses another port,
`--open` opens the browser. More is in [docs/configuration.md](docs/configuration.md). At the first start the browser
gets the reference databases in the background, if any are offered; at the moment there are none. The bar at the top shows how far it is.

**Your games are in the browser**, with your settings and layouts. Each browser has its own, and so has each address and
port. **If you clear the site data of the browser, they are gone.** So make a backup now and then: **File → Save a backup of
everything** writes one file, and **File → Restore a backup…** brings it back, also in another browser or on another
computer. It replaces everything that is there.

**Do you have games in an earlier version?** They were in a folder on your disk and do not appear by themselves:

```sh
node scripts/move-data.mjs         # with Nix: nix develop .#tools --command node scripts/move-data.mjs
```

This writes `lucena.sqlite` and, if there is one, `online.sqlite` to the folder `lucena-data`. Choose both in **File →
Restore a backup…**. Do not take the files of the old folder itself: the last changes may be missing in them.
[More](docs/install.md#games-of-an-earlier-version)

## What goes over the network

Your games stay in your browser. The page contacts other services only when you ask for it:

- **Lichess Masters** in the explorer: every position you look at with that source is sent to
  `explorer.lichess.org`.
- **Account import**: your games, or those of a player you look up, are fetched from `lichess.org` or `api.chess.com`
  for the name you enter.
- **Synchronisation**, only if you set up a [Supabase](docs/development/cloud.md) project of your own for it: when you create
  an [account](docs/guide/account.md) there and sign in, your games, repertoires, training and settings are copied to it. Without
  this setup nothing of it is there.

The page's content security policy allows no other hosts. Everything else works without internet once the program is installed.

## Develop

With Nix and flakes enabled there is nothing else to install:

```sh
nix run .#dev              # the app from the source, with hot reload: http://127.0.0.1:5173
nix develop                # a shell with Rust, Node.js, pnpm, test browser and data
nix flake check            # all tests, lints and builds
nix run .#e2e              # browser tests against the real program
```

Development never touches your own games: on another port the browser keeps separate ones. Without Nix, `scripts/dev.sh`
does the same as `nix run .#dev` after `scripts/setup.sh`.

**With Claude Code**, run `claude` in the project folder and trust it. A hook loads the development shell into every
command, [AGENTS.md](AGENTS.md) holds the rules, and there are skills for the usual tasks. More in
[docs/development/claude-code.md](docs/development/claude-code.md).

| Read | for |
| ---- | --- |
| [Setup](docs/development/setup.md) | the first hour: clone, run, change, check |
| [Architecture](docs/development/architecture.md) | the parts and how they work together |
| [Storage and searches](docs/development/backend.md), [data](docs/development/data.md), [web app](docs/development/web.md) | the inside, all routes, the database schema |
| [Recipes](docs/development/recipes.md) | add a window, a route, an engine, a migration, a data source |
| [Testing](docs/development/testing.md) | which check fits which change |
| [CONTRIBUTING.md](CONTRIBUTING.md) | branches, commits, pull requests |

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). Engines, networks, game collections, fonts and libraries have their own
terms, listed in [THIRD_PARTY.md](THIRD_PARTY.md). For the security model see [SECURITY.md](SECURITY.md).
