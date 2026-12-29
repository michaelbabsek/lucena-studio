# Data

Where data lives, what the database looks like and where the downloads come from. The storage code is
[`store.rs`](../../wasm/core/src/store.rs).

## Files in the browser

The databases are SQLite files in the private file system of the page (OPFS). The browser keeps it separately for every
address, that is host **and** port, and for every browser profile. So a development build on port 5173 never sees the games
on port 7327.

The files are in the folder `lucena`, managed by the VFS `sahpool` of
[sqlite-wasm-vfs](https://crates.io/crates/sqlite-wasm-vfs), which gives them names of its own:

| Database | Content |
| -------- | ------- |
| `mine.sqlite` | Games, folders, settings and what the features compute |
| `online.sqlite` | Fetched games of other players, one folder per account ([below](#accounts-of-other-players)) |
| `<id>-<version>.sqlite` | A reference database. The version is the beginning of its SHA-256, so a new one is downloaded again and the old one is deleted |
| `next-mine.sqlite`, `next-online.sqlite` | A restored backup, which takes its place at the next start |
| `arriving.sqlite` | A copy that is not complete yet |

Beside that the browser keeps Stockfish and the networks of Maia in its Cache API, and for a moment a workspace that could not
be saved while the page was closing in `localStorage`.

With the first change the page asks the browser to keep all this also when the disk gets full (`navigator.storage.persist`).
Whether it does is up to the browser. Clearing the site data deletes everything.

### Backup

"Save a backup of everything" writes `mine.sqlite` as one file (`GET /backup`). `online.sqlite` is not in it, because it can
be fetched again. "Restore a backup…" takes such a file; one whose name begins with `online` replaces `online.sqlite`. An
older schema is upgraded, a newer one is refused. A database without any folder is refused as well: that is what the
file of a running program looks like when everything is still in its `-wal` file.

[`scripts/move-data.mjs`](../../scripts/move-data.mjs) makes such files from the data folder of the versions with a server
program. It reads them through SQLite, so the changes in the `-wal` file are included.

## Accounts of other players

Games fetched for looking somebody up are in a database of their own, `online.sqlite`, with the same schema. Its id is
`online`, `mine` is the user's. Two files, so that no query for the user's own games has to remember to leave them out.

- Each account has one folder, named "Lichess: name" or "Chess.com: name".
- A game that is there already is skipped only within its folder: two accounts that played each other both keep it.
- `GET /sources` lists the database once it has games. Import and folders take `source=online`.
- Which accounts were fetched, how far (`since`) and from when on (`from`) is in the setting `accounts` of
  the user's database, marked with `source: "online"`; which names are one person is in the setting `people`.
- Deleting it loses nothing that cannot be fetched again. The next update makes the folder anew.

## Schema

The user's database and the reference databases share the core tables. They have the schema version 2.

```mermaid
erDiagram
    collection ||--o{ game : holds
    collection |o--o{ collection : "parent"
    game ||--o{ position : "indexed as"
    collection {
        int id
        text name
        int parent
        int sample
    }
    game {
        int id
        int collection
        blob moves
        text annotated
        int fingerprint
    }
    position {
        int hash
        int game
        int mv
    }
```

### `collection`

`id`, `name` (unique, 1-80 characters), `parent` (folder, set to `NULL` when the parent is deleted), `created`,
`sample` (1 for demo games, which count only when their folder is asked for).

### `game`

| Column | Meaning |
| ------ | ------- |
| `id`, `collection` | Key and folder; deleting a folder deletes its games |
| `white`, `black`, `white_elo`, `black_elo` | Names with one space after commas; ratings or `NULL` |
| `white_key`, `black_key` | Search and sort keys of the names, several variants separated by line breaks ([`names.rs`](../../wasm/core/src/names.rs)) |
| `result` | `1-0`, `0-1`, `1/2-1/2` or `*` |
| `date` | `YYYY`, `YYYY-MM`, `YYYY-MM-DD` or empty |
| `event`, `site`, `round`, `eco`, `time_control` | As in the PGN; empty if unknown. Games against an engine have `site` = "Lucena Studio", older ones "Lucena Trainer" |
| `plies` | Number of half-moves |
| `extra` | Other tags as a JSON list of pairs, so that export returns what was imported |
| `start_fen` | Only for games that do not start from the initial position |
| `moves` | Main line, two bytes per move |
| `annotated` | Full movetext without result, only if there are comments, glyphs or variations |
| `fingerprint` | FNV-1a over names, date, result, start position and moves: used to skip duplicates on import |

`annotated` also holds clock times and evaluations. Those alone do not make a game one "with comments": see `NOTES` in
`store.rs`. A duplicate in an import adds its clock times to a stored game that has no movetext of its own.

Reference databases have no `annotated`, but the table `clock(game, times)`: two bytes per move with the seconds left,
65535 where the source has none. `Store::pgn` puts them back into the moves.

Indexes: `game_collection`, `game_fingerprint`, `game_date`. Players have no index; the features that need one keep
game headers in memory.

`id` has no `AUTOINCREMENT`. SQLite can give the id of the deleted newest game to the next one; keep that in mind for
tables that refer to games.

### Positions and moves

- A **move** is 16 bits: 6 bits from, 6 bits to, 3 bits promotion piece. Castling is the king's move (`e1g1`).
  `moves` is these values in little-endian order ([`chess.rs`](../../wasm/core/src/chess.rs)).
- A **position key** (`hash`) is the Polyglot-compatible Zobrist hash, stored as a signed 64-bit integer.
  Transpositions therefore share a key.
- `position(hash, game, mv)` has one row for each distinct position of each game, with the move played there, or `NULL`
  where the game ends. The primary key is `(hash, game)`, the table is `WITHOUT ROWID`. If a game reaches a position
  twice, only one of the rows is kept.
- `position_end` is a partial index on `hash` where `mv IS NULL`, so the explorer can count games ending there.

There is no foreign key on `position`; the code deletes its rows together with the games.

### `explorer` and `setting`

`explorer(hash, mv, white, draws, black, elo_sum, elo_count)` holds totals per position and move. It is filled only in
reference databases, for positions that occur in more than 200 games. Without totals, or with a filter, the explorer
counts from `position` and `game`.

`setting(key, value)` stores small JSON values. The Rust code uses `seeded` and `player` (whose mistakes the training searches). The page
stores `player`, `workspace`, `play`, `play-setup`, `endgames`, `filters`, `accounts`, `people`, `level`, `levels-network` and `tour` through
`/settings/{key}`. Which of them go to an account is in [cloud.md](cloud.md).

## Migrations

`PRAGMA user_version` holds the schema version. `Store::open`:

1. refuses a version above the one it knows, so an old program never damages newer data,
2. otherwise upgrades in one `IMMEDIATE` transaction, step by step, from the found version.

A new database runs the same steps from 0, so old and new databases are identical. `Store::open_reference` accepts
only the exact current version; reference databases are rebuilt instead of migrated. How to write a step is in
[recipes.md](recipes.md), the rules are in [AGENTS.md](../../AGENTS.md#database).

## Tables of the features

These are created by the module that uses them, with `CREATE TABLE IF NOT EXISTS ... STRICT`, and only exist in the
user's database. They are outside `user_version`: `IF NOT EXISTS` does not change an existing table, so altering one of
them needs its own upgrade code.

| Table | Module | Content |
| ----- | ------ | ------- |
| `evaluation` | [`analysis.rs`](../../wasm/src/analysis.rs) | `hash`, `depth`, `cp`, `mate`, `best`: engine results by position, reused when deep enough |
| `evaluation_timed` | [`analysis.rs`](../../wasm/src/analysis.rs) | `engine`, `hash`, `millis`, `depth`, `cp`, `mate`, `best`: results of the Game Review by time, reused for the same time or less |
| `evaluation_by` | [`analysis.rs`](../../wasm/src/analysis.rs) | The same with `engine`, for engines other than Stockfish. Holds results from before the Game Review went by time |
| `book` | [`book.rs`](../../wasm/src/book.rs) | `id`, `name`, `side`, `pgn` (one game with variations), `revision` |
| `exercise` | [`training.rs`](../../wasm/src/training.rs) | One mistake: `game`, `ply`, `fen`, `hash`, `played`, `best`, `loss`, both scores as JSON, `phase`, `theme`, and the schedule (`box`, `due`, `reviews`, `first_day`, `last_day`, `hidden`); unique per `(hash, played)` |
| `training_scan` | [`training.rs`](../../wasm/src/training.rs) | `(game, white)` sides that were already searched |
| `training_review` | [`training.rs`](../../wasm/src/training.rs) | `exercise`, `day`, `grade`; indexed by `day` |
| `sync_row`, `sync_meta` | [`sync.rs`](../../wasm/src/sync.rs) | What the cloud knows of each row, and the account; made at the first login ([cloud.md](cloud.md#on-the-device)) |

Scores are from White's point of view. Days are day numbers in local time.

## Connections

[`Store`](../../wasm/core/src/store.rs) keeps up to eight idle connections and one writer lock. The user's database runs
with `synchronous = NORMAL`, foreign keys and a busy timeout of 10 s. It asks for a write-ahead log, which only the
native tests get; the files in the browser have none and use a rollback journal. Reference databases are opened
`immutable`. The ids of the last eight filtered lists are kept, so paging does not sort again.

## Reference databases

Only those with `"offered": true` in [`sources.json`](../../data/sources.json) come with the page; **at the moment that is none**.
The others stay pinned, and `nix build .#broadcasts` still builds one. After a change `nix run .#cloudflare -- --deploy`
brings it online. A browser deletes a database that is no longer in the list at its next start.

`lucena-index --name NAME --out FILE [--min-elo N] [--max-ply N]` reads PGN from standard input
([source](../../wasm/core/src/bin/lucena-index.rs)).

- Kept: both players rated at least `min-elo`, a result, the normal start position, at least ten half-moves.
- Dropped: annotations and all extra tags except `GameURL`, `WhiteTitle` and `BlackTitle`.
- Only the first `max-ply` positions of a game are indexed.
- Pages have 64 KiB, because every page read is a call in the browser.
- At the end it writes the `explorer` totals, then runs `ANALYZE` and `VACUUM`.

There is one folder (id 1) with an empty creation date, which keeps the build reproducible. The file name without
extension is the database `id` in the API.

[`references.mjs`](../../scripts/references.mjs) then writes `references/index.json` with `id`, `name`, `games`, `size` and
`version` of each database. From this list the page knows what to download. Up to its last byte a download goes to a file of
its own, so the database never has to be in memory; one that breaks off starts from the beginning the next time.

## `data/sources.json`

[`sources.json`](../../data/sources.json) pins every download by URL and SRI hash. Nix and
[`data.mjs`](../../scripts/data.mjs) read the same file.

| Section | Content |
| ------- | ------- |
| `references` | Per database `id`, `name`, `minElo`, `maxPly`, `files`: broadcasts April to November 2026, Lichess January 2013 |
| `openings` | `a.tsv` to `e.tsv` of lichess-org/chess-openings at a fixed commit |
| `networks` | Three Maia 3 networks, one Lc0 network |
| `fonts` | Inter Tight and Inter |

To add or refresh data see [recipes.md](recipes.md).

### Lichess rate limit

Lichess answers 429 when one address opens more than five connections. Nix would start all downloads at once, so
[`nix/data.nix`](../../nix/data.nix) chains the game files (`fetchInTurn`): each waits for the one before, with
retries. The store paths stay those of a plain `fetchurl`. `data.mjs` downloads one file after the other anyway.

### Where downloads end up

| | With Nix | With the scripts |
| --- | --- | --- |
| Downloads | Nix store | `.data/downloads` |
| Networks, openings | store paths `lucena-networks`, `lucena-openings` | `.data/resources/{networks,openings}` |
| Reference databases | `lucena-reference-<id>/<id>.sqlite`, linked in `lucena-site-data` | `.data/resources/references/<id>.sqlite` |
| Engine list | `lucena-engines/engines.json` | `.data/resources/engines.json` |
| Fonts | [`nix/fonts.nix`](../../nix/fonts.nix), partly from nixpkgs | `web/public/fonts` |

`.data/resources` and `lucena-site-data` are the folder `/data/` of the page (`LUCENA_SITE_DATA`).

The scripts rebuild a database when its entry or a `.rs` file of `wasm/core/src` changes; Nix also when
`Cargo.lock` changes.

## `data/engines.json`

[`engines.json`](../../data/engines.json) is the list of engines, served to the page as `/data/engines.json`. Both build
ways put the networks it names into `networks/` beside it. `scripts/setup.sh --minimal` leaves out the engines with a
network, so that only Stockfish is left. Stockfish itself comes from the npm package `stockfish` and is part of the page.

| Field | Meaning |
| ----- | ------- |
| `id`, `name` | Identifier in the program, and the label |
| `family` | `stockfish`, `lc0`, `maia`: colour in the interface; training and pitfalls need `stockfish` |
| `kind` | `search` (analysis) or `policy` (predicts human moves) |
| `elo` | `[low, high]` for a network whose strength can be set |
| `network` | File of the network, from `networks` in `sources.json` |

Licences of all data are in [THIRD_PARTY.md](../../THIRD_PARTY.md).
