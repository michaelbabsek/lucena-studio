# Lucena Studio

A chess database and analysis workbench in your browser, served from your own machine. It keeps your games next to
public collections, shows what was played in a position, analyses with Stockfish, Lc0 and Maia, and turns your own
mistakes into exercises. No account, no cloud: your games stay in one file on your disk.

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

| Way | Runs on | You need | Takes |
| --- | ------- | -------- | ----- |
| [1. With Nix](#1-with-nix) | Mac with Apple Silicon, Linux (x86_64, aarch64) | Nix with flakes | 680 MB of data, plus build tools |
| [2. Without Nix](#2-without-nix) | macOS, Linux | Rust, Node.js, pnpm | about 5 minutes and 1.5 GB; quick start 1 minute |

### 1. With Nix

You need [Nix](https://nixos.org/download/) with flakes enabled. In the project folder:

```sh
nix run . -- --open        # opens the browser
```

The first start downloads the data, builds the program and two databases, and takes a while; later starts take a
moment. If it stops with an error, see [docs/install.md](docs/install.md#when-nix-run-fails).

### 2. Without Nix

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

## Use it

The server listens on `http://127.0.0.1:7327`; stop it with Ctrl-C. `--port N` chooses another port, `--data DIR`
another folder for your games, `--open` opens the browser. All options, variables and
[your own engines](docs/configuration.md#your-own-engines) are in [docs/configuration.md](docs/configuration.md).

Your games, settings and layouts are in one file, `lucena.sqlite`, and fetched games of other players in
`online.sqlite` beside it, in `~/Library/Application Support/Lucena Studio`
on a Mac and in `~/.local/share/lucena-studio` on Linux. To back up, stop the program and copy the folder.

## What goes over the network

The server makes no requests. The page contacts other services only when you ask for it:

- **Lichess Masters** in the explorer: every position you look at with that source is sent to
  `explorer.lichess.org`.
- **Account import**: your games, or those of a player you look up, are fetched from `lichess.org` or `api.chess.com`
  for the name you enter.

The page's content security policy allows no other hosts. Everything else works offline once the program is installed.

## Develop

With Nix and flakes enabled there is nothing else to install:

```sh
nix run .#dev              # server and web app from the source, with hot reload: http://127.0.0.1:5173
nix develop                # a shell with Rust, Node.js, pnpm, engines, browser and data
nix flake check            # all tests, lints and builds
nix run .#e2e              # browser tests against the real program
```

Development never touches your own games; it uses `.data/dev`. Without Nix, `scripts/dev.sh` does the same as
`nix run .#dev` after `scripts/setup.sh`.

**With Claude Code**, run `claude` in the project folder and trust it. A hook loads the development shell into every
command, [AGENTS.md](AGENTS.md) holds the rules, and there are skills for the usual tasks. More in
[docs/development/claude-code.md](docs/development/claude-code.md).

| Read | for |
| ---- | --- |
| [Setup](docs/development/setup.md) | the first hour: clone, run, change, check |
| [Architecture](docs/development/architecture.md) | the parts and how they work together |
| [Server](docs/development/server.md), [data](docs/development/data.md), [web app](docs/development/web.md) | the inside, all API routes, the database schema |
| [Recipes](docs/development/recipes.md) | add a window, a route, an engine, a migration, a data source |
| [Testing](docs/development/testing.md) | which check fits which change |
| [CONTRIBUTING.md](CONTRIBUTING.md) | branches, commits, pull requests |

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). Engines, networks, game collections, fonts and libraries have their own
terms, listed in [THIRD_PARTY.md](THIRD_PARTY.md). For the security model see [SECURITY.md](SECURITY.md).
