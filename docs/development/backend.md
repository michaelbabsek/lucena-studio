# Storage and searches

Everything that is not interface: the database, the explorer, the searches with engines, the synchronisation. It is Rust
in [`wasm/src/`](../../wasm/src) on top of the library [`wasm/core/`](../../wasm/core), compiled to WebAssembly, and runs
in a worker of the page. The big picture is in [architecture.md](architecture.md), the database in [data.md](data.md).

It keeps the form of a web server, with routes, status codes and JSON, because that is easy to test and to read. The
router is that of [axum](https://docs.rs/axum), called in the same process. No request leaves the browser.

## The way from a window to the database

| Part | Task |
| ---- | ---- |
| [`lib/backend.ts`](../../web/src/lib/backend.ts) | For the page: `backend(path, options)` in place of `fetch`, `connect(path)` in place of a WebSocket |
| [`backend/worker.ts`](../../web/src/backend/worker.ts) | One worker per tab. The one that owns the storage does the work for all, and downloads the reference databases |
| [`backend/relay.ts`](../../web/src/backend/relay.ts) | Brings questions to the tab that owns the storage, and answers back |
| [`backend/messages.ts`](../../web/src/backend/messages.ts) | What they say to each other |
| `web/src/backend/pkg/` | The compiled program, written by [`wasm/build.sh`](../../wasm/build.sh), not in git |
| [`wasm/src/browser.rs`](../../wasm/src/browser.rs) | The way in: `open`, `handle`, `session`, `import`, `backup`, `restore`, and what the code needs from the browser |

### Several tabs

The files of the databases can be open only once. The worker that holds the Web Lock `lucena-storage` owns them. The
others send their questions through the `BroadcastChannel` `lucena`. When the owner's tab is closed, the next one gets the
lock and opens the databases:

- Questions that only read (`GET`) are asked again.
- A change without an answer fails with 503, because nobody knows whether it was made.
- Conversations are closed, and imports end. Games stored up to then stay.

Each tab holds a lock `lucena-tab-…`. When it is gone, the owner ends the conversations of that tab.

A request that the page aborts is taken back: before its turn it never starts, later its future is dropped.

## Modules

| File | Responsibility |
| ---- | -------------- |
| [`lib.rs`](../../wasm/src/lib.rs) | Crate root, the content of a new database. |
| [`browser.rs`](../../wasm/src/browser.rs) | The way in from the worker; files, timers and engines of the browser. Only compiled for WebAssembly. |
| [`rt.rs`](../../wasm/src/rt.rs) | What a runtime does: tasks, timers, sockets. In the browser its event loop, in the tests tokio. |
| [`api.rs`](../../wasm/src/api.rs) | Router, shared state `App`, error type, basic routes, import. |
| [`games.rs`](../../wasm/src/games.rs) | Game lists, the fields and values to filter by, and the export: of one database, or of a person in several. |
| [`engine.rs`](../../wasm/src/engine.rs) | UCI: starts engines, evaluates lists of positions, asks Maia, limits how many run. |
| [`analysis.rs`](../../wasm/src/analysis.rs) | Evaluates many positions with several Stockfish engines and caches the results. No routes. |
| [`pitfalls.rs`](../../wasm/src/pitfalls.rs) | Searches lines in which players of a given strength go wrong most often. |
| [`pitfalls/repertoire.rs`](../../wasm/src/pitfalls/repertoire.rs) | The same for every position of a repertoire, compared with its own moves. |
| [`report.rs`](../../wasm/src/report.rs) | Game Review: evaluation curve, engine line, where a game leaves a database. |
| [`atlas.rs`](../../wasm/src/atlas.rs) | Opening tree as a picture, from a compact in-memory copy of all openings. |
| [`events.rs`](../../wasm/src/events.rs) | Recognises tournaments in stored games: kind, standings, rounds, openings. |
| [`level.rs`](../../wasm/src/level.rs) | Which moves players of each strength choose (Maia), with its own long-lived engines. |
| [`player.rs`](../../wasm/src/player.rs) | In-memory index of players and their games, with the first 16 half-moves. |
| [`player/people.rs`](../../wasm/src/player/people.rs) | A person with several names in several databases: search, their games, each once, and explorer. |
| [`book.rs`](../../wasm/src/book.rs) | Stores the opening repertoires as PGN. The page does everything else with them. |
| [`training.rs`](../../wasm/src/training.rs) | Finds own mistakes, turns them into exercises with spaced repetition. |
| [`sync.rs`](../../wasm/src/sync.rs), `sync/` | What has changed for the account of the user, and putting in what arrives ([cloud.md](cloud.md)). |
| [`core/lib.rs`](../../wasm/core/src/lib.rs) | Crate root and the option parser of `lucena-index`. |
| [`core/chess.rs`](../../wasm/core/src/chess.rs) | FEN, position key, two-byte move encoding, SAN. |
| [`core/pgn.rs`](../../wasm/core/src/pgn.rs) | Streaming PGN import; validates every move, keeps annotations. |
| [`core/movetext.rs`](../../wasm/core/src/movetext.rs) | Pre-processes PGN: German piece letters, unreadable text becomes a marked comment. |
| [`core/names.rs`](../../wasm/core/src/names.rs) | Name comparison without capitals, accents and word order. |
| [`core/store.rs`](../../wasm/core/src/store.rs) | Schema, migrations, filters, explorer, reference builder. |
| [`core/list.rs`](../../wasm/core/src/list.rs) | Lists over one or more databases in one order, with tally, fields and values. |
| [`core/headers.rs`](../../wasm/core/src/headers.rs) | Kind of game by its time control, headers by name, and the SQL functions of the filters. |
| [`core/bin/lucena-index.rs`](../../wasm/core/src/bin/lucena-index.rs) | Builds a reference database. |

A feature module exposes `routes() -> Router<App>`, which `App::router` merges. Work that takes a while is a
conversation instead, with an entry in `App::session`. State that only one module needs is in `Inner` of `api.rs`, an
`Extension` layer (atlas cache, training scan) or a `static` (tournament and player caches).
[recipes.md](recipes.md) shows how to add one.

## Errors

Handlers return `Reply<T>`, which is `Result<T, Failure>`. A `Failure` is a status and a message, sent as
`{"error": "..."}`. `From<StoreError>` decides the status:

| `StoreError` | Status |
| ------------ | ------ |
| `NotFound` | 404 |
| `Invalid`, bad FEN | 400 |
| everything else | 500, "internal error: ..."; also in the console of the browser |

`worker.ts` answers 503 if the storage cannot be opened or something fails outside the router. The next question then
tries to open it again. Two exceptions to the JSON shape: axum's own rejections (malformed query string or JSON body) are
plain text with 400, 415 or 422, and errors in a conversation are events (`{"type":"error","message":...}`).

A panic ends the whole program of the worker. There is no `unsafe` in own code (only the generated bindings use it) and
no `unwrap` outside tests and test helpers. A poisoned mutex is taken over with `PoisonError::into_inner`.

## One thread

The worker has one thread, so whatever a query takes, everything else waits: other windows, other tabs, and the
conversation with the engines.

- `blocking(closure)` in `api.rs` runs database work and converts errors. Nothing else runs meanwhile, so keep single
  queries short.
- Long work goes in steps with `rt::breathe().await` between them, which lets the others have their turn: the import after
  every 1000 games, the export after every 500.
- Requests start one after the other, with a pause in which one that nobody needs any more can still be taken back
  (`Queue` in `relay.ts`).
- What only calculates in the interface, such as reading a repertoire, stays in the page.

`Store::write` gives the database a new `Store::revision`. Game lists (`Recent`) and the index of players are used again
only for the same revisions; settings do not change it. Note that `training.rs` runs every request, also reading ones,
through `write`, and `analysis::stored` does so to create its table.

## Engines

An engine is a worker of its own. [`engines/uci.ts`](../../web/src/engines/uci.ts) gives it the form of a UCI program:
lines of text in both directions. Stockfish speaks UCI itself; for Lc0 and Maia the lines are translated into the messages of
[`session.ts`](../../web/src/engines/session.ts) and back. [`engine.rs`](../../wasm/src/engine.rs) talks to them
over channels and ends an engine when its handle is dropped. The list is [`data/engines.json`](data.md#dataenginesjson).
Positions and moves are replayed first, so only validated text reaches an engine.

| Use | Function | How long the engine lives |
| --- | -------- | ------------------------- |
| Whole games, verdicts, training | `engine::evaluate` | One batch of positions |
| Pitfalls | `engine::answer` | The search, then 180 s in reserve |
| Moves by strength, Maia in the pitfalls | `engine::predict`, held by `level.rs` | Until 180 s without a question |

Windows with an engine, and games against one, do not come through here. They start their own
([web.md](web.md#engines)).

A start may take as long as the download of the engine or its network, hence the patience of 15 minutes (`LOADING`). In
the tests an engine is a program with a `command`; that field does not exist in the browser.

### How many at once

- `worker.ts` decides how many Stockfish engines work together on a list of positions (`workers`): four, or two on a device with
  4 GB of memory or less, and never more than half of the processors. Each takes about 330 MB, and more were no
  faster. Each uses one thread.
- Lc0 gets one engine, which keeps the graphics processor busy alone (`HEAVY_WORKERS`).
- `Budget` allows 16 engines at the same time for searches. Without a free `Seat` a request fails with "too many engines
  are running". `level.rs` has a separate budget of 16, because its engines are almost always idle.

## Conversations

`connect(path)` returns an object that is used like a WebSocket. All messages are JSON text; answers have a `type`. Closing it
ends the work. There are three: `/report/session` (below), `/pitfalls/session` and `/pitfalls/repertoire`
([Pitfalls](#pitfalls-pitfallsrs)).

### `/report/session`

The window sends one message: `{"start": null, "moves": [...], "time": 1000}` (`time` in ms for each position,
100-60000, at most 1000 moves), with the id of an `engine` that is not Stockfish if wanted. It gets `evaluation` events
(`ply`, `cp`, `mate`, `best`, `depth`), known ones first, then `done` or `error`. Ply 0 is the start position. Closing
ends the engines; finished results are still stored.

## API reference

Rules that hold everywhere:

- `source` is `mine` or the `id` of a reference database. An unknown one gives 404.
- JSON bodies are limited to axum's default of 2 MB where nothing else is said. The type of a body need not be named.
- `fen` and `filter` must be URL encoded.

### Shared types

`ListedGame`: a `GameRow` with `source`, `side` (`white`, `black` or `null`: that of the player the list is about), `speed`
(or `null`) and `round`.

`Count`: `value`, `games`.

`GameRow`: `id`, `collection`, `white`, `black`, `whiteElo`, `blackElo`, `result`, `date`, `event`, `eco`, `plies`,
`annotated`.

`Filter` (JSON; all optional, unknown fields are refused with 400): `collection` (with its sub-folders), `player` (words
of a name, or a whole name in quotes; spellings separated by `;`), `opponent` (who
plays against `player`; written the same way), `color` (`white`, `black`), `result` (`1-0`, `0-1`,
`1/2-1/2`, `*`, `win`, `loss`), `minElo`, `maxElo`, `eloOf` (`both`, `any`, `own`, `opponent`), `from`, `to`, `eco`
(prefix), `event`, `minMoves`, `maxMoves`, `annotated`, `fen`, `speeds` (`classical`, `rapid`, `blitz`, `bullet`,
`correspondence`; games without a known time control are then left out), `tags`. Without `collection`, the demo games are
left out of the user's database.

`tags` are headers of the PGN by name, `{"Round": "4", "Title": "\"GM\""}`: at most 10, names of letters, digits and `_` up
to 40 characters. A part of the value in any case is enough; quotes ask for exactly this value. A name without `White`
or `Black` in front also means the headers of the players: `Title` is `WhiteTitle` or `BlackTitle`, and only that of the
opponent if there is a `player` or a `who`.

`opponent`, `win`, `loss`, `own` and the orders below need a player whose side is meant.

`who` is a person: JSON `[{source, name, collection?}]` with 1 to 20 whole names; `collection` keeps to the games in that
folder. Unknown names and databases have no games. A game that several databases have
counts once, for the first name. Demo games and games against the computer are left out. The person is the point of view,
so `player` and `collection` in the filter give 400.

`Opening`: `eco`, `name`, `moves` (PGN movetext).

### General, folders and games ([`api.rs`](../../wasm/src/api.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /health` | | `{name, version}` |
| `GET /sources` | | Reference databases: `[{id, name, games}]`; `online` comes last, once it has games |
| `GET /collections` | `source` (`mine` or `online`) | `[{id, name, parent, games, sample}]`: the user's folders, or the accounts of other players |
| `POST /collections` | `source`; `{name, parent?}` | 201 `{id}` |
| `PUT /collections/{id}` | `{name}` (`parent` is ignored) | 204; renames |
| `DELETE /collections/{id}` | `source` | 204; deletes the folder and its games, sub-folders move to the top |
| `GET /games` | `source` or `who`, `sort`, `descending`, `limit` (100, at most 1000), `offset`, `filter` | `{total, tally: {win, draw, loss}, games: [ListedGame]}` |
| `GET /games/fields` | `source` or `who` | `[Count]`: the headers `tags` can ask for, most games first; `Title` stands for both players |
| `GET /games/values` | `source` or `who`, `filter`, `field`, `q` (typed words, up to 200 bytes), `limit` (20, at most 100) | `[Count]`: values of a field, most games first |
| `POST /games` | `{collection, pgn}` | 201 `{id}`; saves the first game of the PGN, duplicates allowed |
| `PUT /games/{id}` | `{pgn}` | 204; replaces a game, keeping id and folder |
| `POST /games/export` | `{source?, ids}`, `{source?, filter}`, `{who, filter}` or `{refs: [[source, id]]}` (up to 64 MB) | All games as one PGN text |
| `POST /games/delete` | `{ids}` | `{changed}` |
| `POST /games/move` | `{ids, collection}` | `{changed}` |
| `GET /games/{source}/{id}/pgn` | | One game as `application/x-chess-pgn` |

`sort` is one of `date`, `white`, `black`, `whiteElo`, `blackElo`, `elo`, `ownElo`, `opponentElo`, `opponent`,
`moves`, `result`, `event`, `eco`. Unknown values come last in either direction. With `who` the games of all databases
are in one order. `/games`, `/games/fields`, `/games/values` and the export are in
[`games.rs`](../../wasm/src/games.rs).

`tally` counts from the side of the player the list is about, and only that player's games; without one, it is White's
wins, draws and Black's wins.

`field` is `player`, `opponent`, `event`, `eco` or the name of a header. The values come from the games that have
everything else the filter asks for, so its own condition does not count.
The value in quotes finds exactly `games` games, except for `eco`, which is a prefix and
takes no quotes, and `event`, whose filter also looks at the addresses of broadcasts.

### Import, explorer, openings, settings, engines ([`api.rs`](../../wasm/src/api.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `POST /import` | `source` (`mine` or `online`), `collection`, `keepDuplicates`; body: PGN text or a file | 202 `{job}`. Compressed files give 400, an unknown folder 404. Read in pieces, so that a large file never is in memory as a whole |
| `GET /jobs/{id}` | | `{imported, duplicates, failed, errors: [{game, label, reason}], done, message, progress}` (at most 200 errors) |
| `GET /explorer` | `source`, `fen`, `filter` | `{total, moves: [{san, uci, white, draws, black, averageElo}], games: [GameRow]}` with up to 8 games |
| `GET /opening` | `fen` | `Opening` or `null` |
| `GET /openings` | `query` | Up to 12 openings whose name or ECO code has all typed words |
| `GET /settings/{key}` | key: `a-z`, `0-9`, `-`, up to 64 | The stored JSON, or `null` |
| `PUT /settings/{key}` | any JSON | 204 |
| `GET /engines` | | `[{id, name, family, kind, elo}]` |

### Backup and restore ([`worker.ts`](../../web/src/backend/worker.ts))

These need the files themselves, so the worker answers them before the router, as it does with `/import`.

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /backup` | | A database as one SQLite file, a clean copy made with `VACUUM INTO`: the user's, or with `source=online` the games of other players. Never the reference databases |
| `POST /restore` | `source` (`mine` or `online`); body: such a file | 204. Checks the file, brings an older one up to date and lays it ready. It takes the place of the database at the next start. 503 if it is none, is newer than the program or has no folder |
| `POST /restart` | | Tells all tabs to load again. No answer |

### Atlas, tournaments, players

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /atlas` | `source`, `fen`, `moves` (UCI, comma separated), `depth` (6, 1-8), `min`, `minElo`, `player`, `color`, `against` (second database), `againstMinElo` | `{games: [white, draws, black], average, other, opening, children: [{uci, san, games, other?, opening?, twin?, children}]}` |
| `GET /events` | `source` | Tournaments: `[{key, name, from, to, games, players, rounds, averageElo, top, kind, engines, complete}]` |
| `GET /events/detail` | `source`, `key` | `{summary, siblings, filter, timeControl, groups, expectedRounds, missingGames, standings, rounds, openings}` |
| `GET /people` | `q` (up to 200 bytes), `limit` (12, at most 100) | Names in all databases: `[{who, games, elo, last}]`, those in which a word starts with the query first, then by games. In `online` only the accounts themselves. Without `q` the players with the most games |
| `GET /people/sources` | `who` | `[{source, collection?, name, games}]`: the known names, with the games each of them adds |
| `GET /people/explorer` | `who`, `side` (`white`, `black`), `fen`, `filter` | `{total, moves: [{san, uci, tally, last, recent}], games}`: what the person played in a position, with the 20 newest games |

`recent` counts the 12 months before the person's newest game. The explorer has its own position, so `fen` in its filter is
ignored. It asks the position index, so transpositions count and any depth works. Reference databases are indexed only up to
`maxPly` in `data/sources.json`; beyond that the games of the person are played through. Lists with `who` find positions in
the same way.

`twin` marks branches that reach the same position by different move orders. Tournaments leave out demo games. The
exact response fields are the `Serialize` types in [`events.rs`](../../wasm/src/events.rs), [`player.rs`](../../wasm/src/player.rs) and
[`player/people.rs`](../../wasm/src/player/people.rs).

### Moves by strength ([`level.rs`](../../wasm/src/level.rs))

`engine::predict` keeps one engine per network. Maia gets up to 16 questions without waiting for the answers and
computes what is waiting together, fewer at a time on a slow graphics processor.

All three take `{start?, moves, engine?}`: a line in UCI and the id of a network.

| Method and path | Response and purpose |
| --------------- | -------------------- |
| `POST /levels` | `{levels, moves: [{uci, san, percent: [...]}]}` for the final position |
| `POST /levels/verdict` | `{best, moves: [{uci, cp, mate, loss}]}`: how good the popular moves are (needs Stockfish) |
| `POST /levels/game` | `{levels, plies: [[...]]}`: share of each level for every move played (at most 600) |

### Pitfalls ([`pitfalls.rs`](../../wasm/src/pitfalls.rs))

`/pitfalls/session` is a [conversation](#conversations). The window sends `{start, moves, side, engine, elo, pace?, delta, lines?}` once
(`engine` is a policy network, `pace` `classical` or `blitz`, `delta` centipawns from 0 to 300, `lines` the length of the list from 1 to 20, normally
10) and gets `{type: "state", positions, seconds, done, lines}` about every 0.15 s for the first 8 s and every 0.7 s after that, each replacing the one before, or
`{type: "error", message}`. Closing it ends the search.

- **Gain** of a line: for every decision of the opponent on the way, the chance to get there times the average loss,
  in percentage points of the expected score, less what the user's moves give away on the same scale (`price`). What
  is too small to count as a gain makes up for the price, at most down to zero (`Spot::decided`). Otherwise 5...b5 in
  the Two Knights, which only 6.Bf1 refutes, would pay in full although 98 % miss that move. The
  shares come from Maia, the losses from Stockfish. Only moves that at least 10 % choose are followed and count
  (`COMMON`). Losses up to 5 points count nothing, from 10 on fully. The opponent has to
  give away at least half a point on a line (`Pace::least`; 0.2 in classical games); `price` only decides about its
  place.
- **Pace.** Maia learned from fast games. In classical ones (`pace`, the default) a move that loses something is less
  likely by `exp(-loss / CARE)`, and by `SEEN` on top if it visibly gives away material; the other moves get what is
  left over. [`glance.rs`](../../wasm/src/pitfalls/glance.rs) says what is visible: captures, what they win back, and
  mate in one. The constants come from 7500 positions of classical games in "Broadcasts 2026" (players of 1980 to 2480):
  moves that lose 10 points or more came up 0.28 times as often as Maia says, those that visibly give away material
  0.12 times, sound sacrifices as often as it says or more. 2400 positions with the largest network, not used for
  fitting, showed the same. Weaker players were not measured. The limit of 10 % (`COMMON`) stays with what Maia says: it
  is about what tempts people.
- **Cost** of a line: what the user's moves lose against the best ones, added up in centipawns. A line above `delta`
  is dropped, also when that shows only at a higher depth.
- A quick pass comes first (`QUICK`): all first moves at depth 8, then the most promising positions up to three half
  moves on, `QUICK_NODES` in all, without checks. Its lines have a `depth` below 12, which the window marks as
  provisional. Afterwards the same tree is gone through again at depth 12: own moves are chosen anew, and what was found
  behind a move that stays is kept.
- After that the tree grows best first at depth 12. Of the user's moves, a glance at depth 7 picks at most ten for that, plus the
  one the engine preferred before; only in the first position all are searched. Replies below `COMMON` wait until
  their line is listed.
- Like an engine prunes, a position is put off when even `HOPE` more points from there would not beat the last line of
  the list. It is looked at once the list is checked, or when a line drops out. Using that bound as the order of the
  search was tried and found fewer lines.
- Meanwhile the positions behind the listed lines are searched again (`CHECKS`): the best 8 at depth 12 and 15 first, then
  what else the quick pass left in the list, then the others up to 18, and the best 8 at 22;
  less often at the slow depths. Lines up to 0.3 pawns above `delta` are checked too, but not shown, because a low depth
  is often off by that much. Replies that cannot move the gain noticeably are left out. Engines reserved for these
  checks were tried and confirmed fewer lines.
- If fewer lines than wanted reach `Pace::least`, others within `delta` fill up the list after them, marked `quiet`:
  first with different beginnings, then any (`fill`). They are checked last, at depth 15, and never count for `bar`, so
  they do not hold up the search for the others.
- Of lines that contain each other only the better one is listed. At most five, and no more than half of the list
  (rounded up), begin with the same own move.
- Positions that fewer than 1 % of opponents reach are not searched (`MIN_REACH`).
- A search that shares out its visits like Monte Carlo tree search was tried instead (own moves by value and how little
  they were looked at, replies by likelihood, deeper with every few visits). In six openings with three runs each it
  was no faster and lost good moves more often.
- Up to `workers` Stockfish engines come from the shared budget, one Maia, which computes waiting positions together, from
  that of `level.rs`. When a search ends, its Stockfish engines stop calculating, give back their seats and wait three
  minutes for the next one (`engine::Reserve`), because starting them takes longer than the first lines. Evaluations and
  Maia's answers stay in memory until the tab that owns the storage is closed, not in the database, so that a second
  search is faster; above `MAX_CACHE` evaluations the next search starts with an empty memory. Debug builds use
  `opt-level = 1` (`profile.dev`), because unoptimised code kept the engines waiting. A search ends by itself after
  30 minutes.

`/pitfalls/repertoire` ([`pitfalls/repertoire.rs`](../../wasm/src/pitfalls/repertoire.rs)) is a conversation too. It
looks for moves that set more problems than those of a repertoire. The window sends
`{side, engine, elo, pace?, delta, lines?, decisions: [{start, moves, played}]}` once: every position where the user is to move,
at most 2000, with the moves of the repertoire there. `delta` is what an idea may cost more than the move of the
repertoire, `lines` from 1 to 50 (normally 20). It gets
`{type: "state", checked, total, positions, seconds, done, ideas}` about every 0.7 s, or `{type: "error", message}`.

- An idea is `{at, played, moves, cost, better, gain, before, reach, depth, steps}`. `gain` and `before` are what the
  idea and the move of the repertoire bring, both less their price against the best move, and `better` is the difference.
  It has to be at least 0.5 (classical 0.2) with and without the price: the opponent must give away more, a slightly better evaluation
  alone is noise. `cost` is negative if the idea is also the better move. `moves` ends where the opponent goes wrong
  most.
- Here a move is worth an **average**: over all common replies (`COMMON`), with the best own move after each. The move of
  the repertoire is judged in the same way and equally far. Small losses make up for the price here, too, but do not
  count as giving away more.
- Every position is looked at twice: six candidates with their replies, then the best two one decision further. Ideas
  are checked at depth 15 and 18, always together with the move they are compared with, and only sent after the first of
  these checks. At depth 12 a comparison is off by up to 3 points, so the best move that misses by less is checked at 15
  as well (`NOISE`). As positions share evaluations, every check may change other ideas, too.
- Moves that are as good as the one of the repertoire but below that limit fill up the list, marked `quiet`: one for
  every position before any gets a second one. They are not checked again.
- `reach` is the percent of games that come to the position; the user's own moves count as certain. Common positions come
  first, and the list is sorted by `better` times `reach`, with at most two ideas for a position.
- The Game Review uses the same conversation for a game that was played. It sends each position as a `start` of its own without
  `moves`, so that `reach` is 100 for all: they did come up.
- The window sends every order of moves that leads to a position. They become one: `reach` adds up, `played` is put
  together, `at` is the index of the first, and `checked` and `total` count different positions.

### Report ([`report.rs`](../../wasm/src/report.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `POST /report/stored` | `{start?, moves, time, engine?}` | One evaluation or `null` per position, without starting an engine |
| `POST /report/deeper` | `{fen, engine?, cp, mate, best, depth}` | Puts a result of an engine window in the place of a stored one that is not deeper; `true` if there was one |
| `GET /report/line` | `fen`, `time` (ms, at most 3000 are used), `engine?` | The engine's main line as UCI moves |
| `POST /report/book` | `{source, start?, moves}` | `{ply, games, alternative: {uci, games}, latest: {id, white, black, date}}`: where the game is new |

### Opening repertoires ([`book.rs`](../../wasm/src/book.rs))

| Route | Parameters | Answer |
| ----- | ---------- | ------ |
| `GET /books` | | `[{id, name, side, revision}]` |
| `POST /books` | `{name, side, pgn}` (at most 64 MB) | 201 `{id}` |
| `GET /books/{id}` | | `{id, name, side, revision, pgn}` |
| `PUT /books/{id}` | `{name, side, pgn, revision}` | `{revision}`; 409 if it was changed since `revision` |
| `DELETE /books/{id}` | | 204 |

The page reads the PGN into one tree: [`lib/book.ts`](../../web/src/lib/book.ts) has the pure functions,
[`lib/books.ts`](../../web/src/lib/books.ts) the selected repertoire, which the window and the training share.

### Training ([`training.rs`](../../wasm/src/training.rs))

`deck` is `mine` (games of the names in the setting `player`) or `classics` (the demo games of earlier versions).

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /training` | `deck`, `threshold` (loss in percentage points) | Overview: names, suggestions, counts, boxes, groups, streak, activity |
| `GET /training/next` | `deck`, `threshold`, `focus`, `more`, `skip` | `{exercise, left}` |
| `GET /training/scan` | | `{running, games, done, found, progress, seconds, message}` |
| `POST /training/scan` | `{deck, games}` | 202; 409 if a scan is running |
| `DELETE /training/scan` | | 204; cancels |
| `DELETE /training/{id}` | | 204; never show this exercise again |
| `POST /training/{id}/answer` | `{uci}` | `{verdict: best, good, better or wrong, score: {cp, mate, win, line}}` |
| `POST /training/{id}/review` | `{grade: clean, helped or failed}` | `{box, due, days}` |

### Synchronisation ([`sync.rs`](../../wasm/src/sync.rs))

The half that works on the user's database. The page talks to the cloud; how both play together is in
[cloud.md](cloud.md). `user` is the id of the account; `changes`, `pushed` and `apply` give 400 if the data on this device
belongs to another one. Bodies may have up to 256 MB.

| Method and path | Body | Response and purpose |
| --------------- | ---- | -------------------- |
| `GET /sync/state` | | `{user, email, seen, pending}`: whose data this is, up to which version the cloud is known, how many changes wait |
| `POST /sync/link` | `{user, email?, merge?}` | The same state. Ties the data to an account; 409 if it belongs to another one and `merge` is not set |
| `POST /sync/unlink` | | 204; the data belongs to no account any more and stays |
| `POST /sync/reset` | | 204; everything counts as new again and is merged in the next round |
| `POST /sync/changes` | `{user, gone}` | The next batch for the cloud: `[{id, kind, data, deleted, changed, version}]`, empty if there is none; with `gone` only what was deleted |
| `POST /sync/pushed` | `{user, ids, last, refused}` | 204; the cloud has `ids`, with the versions up to `last`, and had no room for `refused` |
| `POST /sync/apply` | `{user, items, next, last}` | `{changed, games, removed, books, settings, copies, unreadable}`; puts in one page of changes. `last` marks the last page |
| `POST /sync/clear` | | 204; deletes games, folders, repertoires, training and settings on this device |

## Trying it out

`window.lucena.backend` asks the storage of the page, in the console of the browser or in a browser test. It takes the
same options as `fetch`. Do it on a development port, not where your own games are.

```js
const ask = async (path, options) => (await lucena.backend(path, options)).json();

await ask("/health");
// {name: "lucena", version: "0.2.0"}

await ask("/collections");
// [{id: 1, name: "My games", ..., games: 0, sample: false}]

await ask("/games?limit=1&filter=" + encodeURIComponent('{"player":"morphy"}'));
// {total: 1, tally: {win: 1, draw: 0, loss: 0}, games: [{id: 1, ..., source: "mine", side: "white", ...}]}

await ask("/import?collection=1", { method: "POST", body: "1. d4 d5 2. c4 *" });
// {job: 1}
await ask("/jobs/1");
// {done: true, duplicates: 0, errors: [], failed: 0, imported: 1, message: null, progress: 1}
```

`lucena.connect(path)` opens a conversation. In a browser test use `api` from [`e2e/app.ts`](../../web/e2e/app.ts).
