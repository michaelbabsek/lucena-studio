# Lucena Trainer

A chess database and analysis workbench that runs on your own machine, as a Mac app or in your browser. It keeps your
games next to public collections, shows what was played in a position, analyses with Stockfish, Lc0 and Maia, and
turns your own mistakes into exercises. No account, no cloud: your games stay in one file on your disk.

![A game opened from the file explorer, with notation, engines and the moves played](docs/images/workspace.png)

[Get it](#get-it) · [Guide with pictures](docs/guide/README.md) · [All documentation](docs/README.md) ·
[Start developing](docs/development/setup.md) · [Changelog](CHANGELOG.md)

## What it does

| | |
| --- | --- |
| **Your games and public ones side by side.** One click opens a game on the current board; a board with unsaved moves is never replaced. Tell it your name once, and your games read as "me against someone". [Games](docs/guide/games.md) | ![The game table with filters](docs/images/game-table.png) |
| **What was played, and how it went.** Explorer and opening atlas over your games, 97,000 tournament games of 2026 and Lichess Masters. Repertoire gaps shows common replies you have no answer to. [Openings](docs/guide/openings.md) | ![Openings in dark mode](docs/images/openings-dark.png) |
| **What is best, and what people play.** Stockfish and Lc0 next to Maia 3, which predicts the moves of players rated 600 to 2600. [Analysis](docs/guide/analysis.md) | ![Maia with the slider for the playing strength](docs/images/maia.png) |
| **Where the game turned.** The report shows the evaluation, marks the moves and finds the point where the game left known paths. [Game report](docs/guide/analysis.md) | ![A finished game report](docs/images/report.png) |
| **Practice.** Your own mistakes with spaced repetition, games against a human-like opponent, and endgames. [Training](docs/guide/training.md) | ![An exercise from an own game](docs/images/training.png) |
| **Who you play next.** Player profiles, comparison, preparation and tournaments. [Players](docs/guide/players-and-tournaments.md) | ![The profile of a player](docs/images/player.png) |

Windows can be docked, stacked as tabs or moved into a browser window of their own, and layouts can be saved. Import
reads PGN, also ZIP and GZ and with German piece letters, and fetches games from Lichess and Chess.com; everything can
be exported again. The interface is in English and German, light and dark, and ⌘K or Ctrl-K finds games, openings,
positions and commands.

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

The first start downloads the data, builds the program and two databases, and takes a while; later starts take a
moment. If it stops with an error, see [docs/install.md](docs/install.md#when-nix-run-fails). With nix-darwin,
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
stop it with Ctrl-C. `--port N` chooses another port, `--data DIR` another folder for your games, `--open` opens the
browser. All options, variables and [your own engines](docs/configuration.md#your-own-engines) are in
[docs/configuration.md](docs/configuration.md).

Your games, settings and layouts are in one file, `lucena.sqlite`, in `~/Library/Application Support/Lucena Trainer`
on a Mac and in `~/.local/share/lucena-trainer` on Linux. To back up, stop the program and copy the folder.

## What goes over the network

The server makes no requests. The page contacts other services only when you ask for it:

- **Lichess Masters** in the explorer: every position you look at with that source is sent to
  `explorer.lichess.org`.
- **Account import**: your games are fetched from `lichess.org` or `api.chess.com` for the name you enter.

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
