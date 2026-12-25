# Data

Where data lives, what the database looks like and where the downloads come from. The storage code is
[`store.rs`](../../server/core/src/store.rs).

## Data folder

The default places are listed in [configuration.md](../configuration.md#where-your-data-lives); `--data` or
`LUCENA_DATA_DIR` choose another one. The development shells and scripts use `.data/dev` in the project, so that a
newer schema never locks the installed program out of your own games.

| Entry | Content |
| ----- | ------- |
| `lucena.sqlite` (with `-wal`, `-shm`) | Games, folders, settings and what the features compute |
| `running.lock` | Lock and address of the running program ([architecture.md](architecture.md#one-program-per-data-folder)) |
| `tmp/` | Uploads while they are imported (`import-<pid>-<job>.pgn`), removed afterwards |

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
| `white_key`, `black_key` | Search and sort keys of the names, several variants separated by line breaks ([`names.rs`](../../server/core/src/names.rs)) |
| `result` | `1-0`, `0-1`, `1/2-1/2` or `*` |
| `date` | `YYYY`, `YYYY-MM`, `YYYY-MM-DD` or empty |
| `event`, `site`, `round`, `eco`, `time_control` | As in the PGN; empty if unknown. Games against an engine have `site` = "Lucena Trainer" |
| `plies` | Number of half-moves |
| `extra` | Other tags as a JSON list of pairs, so that export returns what was imported |
| `start_fen` | Only for games that do not start from the initial position |
| `moves` | Main line, two bytes per move |
| `annotated` | Full movetext without result, only if there are comments, glyphs or variations |
| `fingerprint` | FNV-1a over names, date, result, start position and moves: used to skip duplicates on import |

Indexes: `game_collection`, `game_fingerprint`, `game_date`. Players have no index; the features that need one keep
game headers in memory.

`id` has no `AUTOINCREMENT`. SQLite can give the id of the deleted newest game to the next one; keep that in mind for
tables that refer to games.

### Positions and moves

- A **move** is 16 bits: 6 bits from, 6 bits to, 3 bits promotion piece. Castling is the king's move (`e1g1`).
  `moves` is these values in little-endian order ([`chess.rs`](../../server/core/src/chess.rs)).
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

`setting(key, value)` stores small JSON values. The server uses `seeded` and `player` (the user's names). The page
stores `player`, `workspace`, `play`, `endgames`, `filters`, `accounts`, `level`, `levels-network` and `tour` through
`/api/settings/{key}`.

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
| `evaluation` | [`analysis.rs`](../../server/src/analysis.rs) | `hash`, `depth`, `cp`, `mate`, `best`: engine results by position, reused when deep enough |
| `repertoire` | [`repertoire.rs`](../../server/src/repertoire.rs) | `hash`, `white`, `line`, `mv` (`NULL`: not important), `adopted`, `created` |
| `exercise` | [`training.rs`](../../server/src/training.rs) | One mistake: `game`, `ply`, `fen`, `hash`, `played`, `best`, `loss`, both scores as JSON, `phase`, `theme`, and the schedule (`box`, `due`, `reviews`, `first_day`, `last_day`, `hidden`); unique per `(hash, played)` |
| `training_scan` | [`training.rs`](../../server/src/training.rs) | `(game, white)` sides that were already searched |
| `training_review` | [`training.rs`](../../server/src/training.rs) | `exercise`, `day`, `grade`; indexed by `day` |

Scores are from White's point of view. Days are day numbers in local time.

## Connections

[`Store`](../../server/core/src/store.rs) keeps up to eight idle connections and one writer lock. The user's database
runs with WAL, `synchronous = NORMAL`, foreign keys and a busy timeout of 10 s. Reference databases are opened
`immutable`, so that no journal files appear next to a file in the Nix store. The ids of the last eight filtered lists
are kept, so paging does not sort again.

## Reference databases

`lucena-index --name NAME --out FILE [--min-elo N] [--max-ply N]` reads PGN from standard input
([source](../../server/core/src/bin/lucena-index.rs)).

- Kept: both players rated at least `min-elo`, a result, the normal start position, at least ten half-moves.
- Dropped: annotations and all extra tags except `GameURL`, `WhiteTitle` and `BlackTitle`.
- Only the first `max-ply` positions of a game are indexed.
- At the end it writes the `explorer` totals, then runs `ANALYZE` and `VACUUM`.

There is one folder (id 1) with an empty creation date, which keeps the build reproducible. The file name without
extension is the database `id` in the API.

## `data/sources.json`

[`sources.json`](../../data/sources.json) pins every download by URL and SRI hash. Nix and
[`data.mjs`](../../scripts/data.mjs) read the same file.

| Section | Content |
| ------- | ------- |
| `references` | Per database `id`, `name`, `minElo`, `maxPly`, `files`: broadcasts April to November 2026, Lichess January 2013 |
| `openings` | `a.tsv` to `e.tsv` of lichess-org/chess-openings at a fixed commit |
| `networks` | Three Maia 3 networks, nine Maia 1 networks, one Lc0 network |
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
| Reference databases | `lucena-reference-<id>/<id>.sqlite` | `.data/resources/references/<id>.sqlite` |
| Engine list | store file from `engineList` | `.data/resources/engines.json` |
| Fonts | [`nix/fonts.nix`](../../nix/fonts.nix), partly from nixpkgs | `web/public/fonts` |

The scripts rebuild a database when its entry or a `.rs` file of `server/core/src` changes; Nix also when
`Cargo.lock` changes. The Mac app copies everything into `Contents/Resources`.

## `data/engines.json`

[`engines.json`](../../data/engines.json) is the template of the engine list. Each build replaces the placeholders
with its own places:

| Placeholder | Nix | Scripts | Mac bundle |
| ----------- | --- | ------- | ---------- |
| `{stockfish}`, `{lc0}`, `{maia3}` | store paths | programs found in `PATH`; `maia3-uci` from the Cargo build | `{dir}/../Helpers/...` |
| `{networks}` | store path | `{dir}/networks` | `{dir}/networks` |
| `{stockfishName}`, `{lc0Name}` | package version | what the engine says on `uci` | given to `bundle.py` |

`{dir}` is the folder of the list itself and is replaced when the server reads it, so a list can move with its
engines. The scripts leave out engines whose program is missing and copy only the networks that are used;
`--minimal` leaves out Lc0 and Maia 3. `bundle.py --public` removes the Lc0 network, whose licence is not stated
([releasing.md](../releasing.md)).

Fields of an entry (unknown ones are refused):

| Field | Meaning |
| ----- | ------- |
| `id`, `name` | Identifier in the API, and the label |
| `family` | `stockfish`, `lc0`, `maia`: colour in the interface; game-wide functions need `stockfish` |
| `kind` | `search` (analysis) or `policy` (predicts human moves) |
| `rating` | Fixed strength of a network |
| `elo` | `[low, high]` for a network whose strength is set with the UCI option `Elo` |
| `command`, `args`, `options` | Program, arguments, UCI options |

How users replace the list is in [configuration.md](../configuration.md#your-own-engines). Licences of all data are in
[THIRD_PARTY.md](../../THIRD_PARTY.md).
