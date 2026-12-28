# Server

The server is an [axum](https://docs.rs/axum) program in [`server/src/`](../../server/src) on top of the library
[`server/core/`](../../server/core). The big picture is in [architecture.md](architecture.md), the database in
[data.md](data.md).

## Modules

| File | Responsibility |
| ---- | -------------- |
| [`main.rs`](../../server/src/main.rs) | Options, data folder, finding shipped files, seeding, start and stop. |
| [`instance.rs`](../../server/src/instance.rs) | One program per data folder. |
| [`api.rs`](../../server/src/api.rs) | Router, security layers, shared state `App`, error type, basic routes, import. |
| [`games.rs`](../../server/src/games.rs) | Game lists, the fields and values to filter by, and the export: of one database, or of a person in several. |
| [`engine.rs`](../../server/src/engine.rs) | UCI processes, interactive sessions, batch evaluation, thread budget. |
| [`analysis.rs`](../../server/src/analysis.rs) | Evaluates many positions with several Stockfish processes and caches the results. No routes. |
| [`pitfalls.rs`](../../server/src/pitfalls.rs) | Searches lines in which players of a given strength go wrong most often. |
| [`pitfalls/repertoire.rs`](../../server/src/pitfalls/repertoire.rs) | The same for every position of a repertoire, compared with its own moves. |
| [`report.rs`](../../server/src/report.rs) | Game Review: evaluation curve, engine line, where a game leaves a database. |
| [`atlas.rs`](../../server/src/atlas.rs) | Opening tree as a picture, from a compact in-memory copy of all openings. |
| [`events.rs`](../../server/src/events.rs) | Recognises tournaments in stored games: kind, standings, rounds, openings. |
| [`level.rs`](../../server/src/level.rs) | Which moves players of each strength choose (Maia), with its own long-lived processes. |
| [`player.rs`](../../server/src/player.rs) | In-memory index of players and their games, with the first 16 half-moves. |
| [`player/people.rs`](../../server/src/player/people.rs) | A person with several names in several databases: search, their games, each once, and explorer. |
| [`book.rs`](../../server/src/book.rs) | Stores the opening repertoires as PGN. The page does everything else with them. |
| [`training.rs`](../../server/src/training.rs) | Finds own mistakes, turns them into exercises with spaced repetition. |
| [`core/lib.rs`](../../server/core/src/lib.rs) | Crate root and the small `--name value` option parser. |
| [`core/chess.rs`](../../server/core/src/chess.rs) | FEN, position key, two-byte move encoding, SAN. |
| [`core/pgn.rs`](../../server/core/src/pgn.rs) | Streaming PGN import; validates every move, keeps annotations. |
| [`core/movetext.rs`](../../server/core/src/movetext.rs) | Pre-processes PGN: German piece letters, unreadable text becomes a marked comment. |
| [`core/names.rs`](../../server/core/src/names.rs) | Name comparison without capitals, accents and word order. |
| [`core/store.rs`](../../server/core/src/store.rs) | Schema, migrations, filters, explorer, reference builder. |
| [`core/list.rs`](../../server/core/src/list.rs) | Lists over one or more databases in one order, with tally, fields and values. |
| [`core/headers.rs`](../../server/core/src/headers.rs) | Kind of game by its time control, headers by name, and the SQL functions of the filters. |
| [`core/bin/lucena-index.rs`](../../server/core/src/bin/lucena-index.rs) | Builds a reference database. |

A feature module exposes `routes() -> Router<App>`, which `api.rs` merges. State that only one module needs is an
`Extension` layer (atlas cache, level processes, training scan) or a `static` (tournament and player caches).
[recipes.md](recipes.md) shows how to add one.

## Errors

Handlers return `Reply<T>`, which is `Result<T, Failure>`. A `Failure` is a status and a message, sent as
`{"error": "..."}`. `From<StoreError>` decides the status:

| `StoreError` | Status |
| ------------ | ------ |
| `NotFound` | 404 |
| `Invalid`, bad FEN | 400 |
| everything else | 500, "internal error, see the server log"; details only in the log |

Two exceptions to the JSON shape: axum's own rejections (malformed query string or JSON body) are plain text with 400,
415 or 422, and errors on a WebSocket are events (`{"type":"error","message":...}`).

The log goes to standard error at level `INFO`. There is no environment filter.

`unsafe` is forbidden and there is no `unwrap` outside tests and test helpers. A poisoned mutex is taken over with
`PoisonError::into_inner`.

## Blocking work

SQLite blocks, so database work runs on worker threads:

- `blocking(closure)` in `api.rs` wraps `spawn_blocking` and converts errors. Use it in every handler that touches a
  database.
- Import and export use `spawn_blocking` directly. The import runs in the background and reports through
  `/api/jobs/{id}`; the export streams chunks of 500 games over a channel.
- `events.rs` splits its catalogue over scoped threads inside one blocking call. `maia3-uci` does the same for
  several positions if it has no graphics processor.

Caches that can be expensive to fill hold their lock while loading, so that two windows do not do the same work twice.
`Store::write` allows one writer at a time and gives the database a new `Store::revision`. Game lists (`Recent`) and the
index of players are used again only for the same revisions; settings do not change it. Note that `training.rs` runs every request,
also reading ones, through `write`, and `analysis::stored` does so to create its table.

## Engines

[`engine.rs`](../../server/src/engine.rs) reads the engine list (format in [data.md](data.md#dataenginesjson)). Engines
start with an empty environment except `HOME`, the variables that choose the graphics processor (`PASSED_ON` in
`engine.rs`, among them `MAIA3_DEVICE=cpu`), in the temporary directory, with standard error discarded, and are
killed when their handle is dropped. Positions and moves are replayed on the server first, so only validated text
reaches an engine.

There are three ways an engine is used:

| Use | Function | Process lifetime |
| --- | -------- | ---------------- |
| Engine window | `engine::run` | As long as the WebSocket |
| Whole games, verdicts, training | `engine::evaluate` | One batch of positions |
| Moves by strength | `engine::run`, held by `level.rs` | Until 180 s without a question |

UCI is only safe in a fixed order: `stop`, wait for `bestmove`, change options, `isready`, `readyok`, `position`,
`go`. The session enforces it. A newer request replaces a waiting one, and output of a stopped search is dropped. Info
lines are collected for up to 120 ms so that all variations of a depth arrive together.

### Thread and process budget

`Budget` limits the number of engine processes (16) and shares the processor threads (number of cores minus one).

- A `Seat` is one of the 16 places. Without a free one the request fails with "too many engines are running".
- A seat asks for threads; it gets at most what is left, but always at least one.
- `analysis::evaluate` and the training search use up to six single-threaded processes. If only some seats are free,
  they run with fewer.
- `level.rs` has a separate budget (16 and 16), because these processes are almost always idle and must not use up
  the places of the engine windows.

## WebSockets

Both sockets are `GET` requests with an upgrade, so the guard requires an `Origin` header. All messages are JSON text
with a `type` field.

### `/api/engines/{id}/session`

Maximum message size 256 KiB. The client sends:

| Message | Fields |
| ------- | ------ |
| `analyse` | `id`, `start` (FEN or `null`), `moves` (UCI), `lines` (1-10), `threads`, `hash` (MB, 16-65536), `depth` (1-99, optional: without it, until stopped), `clock` (optional: `white`, `black`, `increment` in ms; the engine decides how long it thinks), `elo` (optional) |
| `stop` | |

The server answers:

| Event | Fields |
| ----- | ------ |
| `started` | `id`, `threads` granted |
| `info` | `id`, `lines`: `rank`, `depth`, `cp`, `mate`, `nps`, `nodes`, `pv`; scores from White's side |
| `policy` | `id`, `moves`: `uci`, `san`, `percent` (engines of kind `policy`) |
| `done` | `id` |
| `error` | `message` |

`hash` is only set for the family `stockfish`, `elo` only for engines with an `elo` range (default 1500). Unknown
fields are refused.

### `/api/report/session`

The client sends one message, at most 64 KiB: `{"start": null, "moves": [...], "time": 1000}` (`time` in ms for each position, 100-60000, at most
1000 moves), with the id of an `engine` that is not Stockfish if wanted. The server sends `evaluation` events (`ply`, `cp`, `mate`, `best`, `depth`), known ones first, then `done`
or `error`. Ply 0 is the start position. Closing the socket ends the engines; finished results are still stored.

## Environment variables

The program's variables are listed in [configuration.md](../configuration.md#environment-variables), those for
development and tests in [setup.md](setup.md#variables). How [`main.rs`](../../server/src/main.rs) resolves them:

- A variable that names one part (`LUCENA_WEB_DIR`, `LUCENA_ENGINES`, `LUCENA_OPENINGS`, `LUCENA_REFERENCES`) wins.
- Otherwise the part comes from `LUCENA_RESOURCES`, or else from `share/lucena-studio/` beside the program's
  folder.
- A part found in neither place is left out. `LUCENA_REFERENCES` set but empty means no reference databases.

## API reference

All paths start with `/api`. There are 45 `.route(` calls in the sources, serving 53 combinations of method and path.

Rules that hold everywhere:

- `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, otherwise 403.
- Every request other than a plain `GET`/`HEAD` needs `Origin: http://<that host>`. A `GET` may omit it, but a foreign
  `Origin` is always refused.
- `source` is `mine` or the `id` of a reference database. An unknown one gives 404.
- JSON bodies need `Content-Type: application/json` and are limited to axum's default of 2 MB.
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

### General, folders and games ([`api.rs`](../../server/src/api.rs))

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
| `POST /games/export` | `{source?, ids}`, `{source?, filter}`, `{who, filter}` or `{refs: [[source, id]]}` (up to 64 MB) | PGN download, streamed |
| `POST /games/delete` | `{ids}` | `{changed}` |
| `POST /games/move` | `{ids, collection}` | `{changed}` |
| `GET /games/{source}/{id}/pgn` | | One game as `application/x-chess-pgn` |

`sort` is one of `date`, `white`, `black`, `whiteElo`, `blackElo`, `elo`, `ownElo`, `opponentElo`, `opponent`,
`moves`, `result`, `event`, `eco`. Unknown values come last in either direction. With `who` the games of all databases
are in one order. `/games`, `/games/fields`, `/games/values` and the export are in
[`games.rs`](../../server/src/games.rs).

`tally` counts from the side of the player the list is about, and only that player's games; without one, it is White's
wins, draws and Black's wins.

`field` is `player`, `opponent`, `event`, `eco` or the name of a header. The values come from the games that have
everything else the filter asks for, so its own condition does not count.
The value in quotes finds exactly `games` games, except for `eco`, which is a prefix and
takes no quotes, and `event`, whose filter also looks at the addresses of broadcasts.

### Import, explorer, openings, settings, engines ([`api.rs`](../../server/src/api.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `POST /import` | `source` (`mine` or `online`), `collection`, `keepDuplicates`; body: PGN text | 202 `{job}`. Compressed files give 400, over 8 GiB 413, an unknown folder 404 |
| `GET /jobs/{id}` | | `{imported, duplicates, failed, errors: [{game, label, reason}], done, message, progress}` (at most 200 errors) |
| `GET /explorer` | `source`, `fen`, `filter` | `{total, moves: [{san, uci, white, draws, black, averageElo}], games: [GameRow]}` with up to 8 games |
| `GET /opening` | `fen` | `Opening` or `null` |
| `GET /openings` | `query` | Up to 12 openings whose name or ECO code has all typed words |
| `GET /settings/{key}` | key: `a-z`, `0-9`, `-`, up to 64 | The stored JSON, or `null` |
| `PUT /settings/{key}` | any JSON | 204 |
| `GET /engines` | | `[{id, name, family, kind, rating, elo}]`, without commands |
| `GET /engines/{id}/session` | WebSocket | See [above](#apienginesidsession) |
| `GET /networks/{id}` | | The network file of an engine, for the engines in the browser; 404 without one |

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
exact response fields are the `Serialize` types in [`events.rs`](../../server/src/events.rs), [`player.rs`](../../server/src/player.rs) and
[`player/people.rs`](../../server/src/player/people.rs).

### Moves by strength ([`level.rs`](../../server/src/level.rs))

`engine::predict` keeps one process per network. `maia3-uci` gets up to 16 questions without waiting for the answers
and computes what is waiting together, on the graphics processor (Metal, Vulkan) if that gives the same results in less
time than the main one; this is tried when the network is loaded.

All three take `{start?, moves, engine?}`: a line in UCI and the id of a network.

| Method and path | Response and purpose |
| --------------- | -------------------- |
| `POST /levels` | `{levels, moves: [{uci, san, percent: [...]}]}` for the final position |
| `POST /levels/verdict` | `{best, moves: [{uci, cp, mate, loss}]}`: how good the popular moves are (needs Stockfish) |
| `POST /levels/game` | `{levels, plies: [[...]]}`: share of each level for every move played (at most 600) |

### Pitfalls ([`pitfalls.rs`](../../server/src/pitfalls.rs))

`GET /pitfalls/session` is a WebSocket. The client sends `{start, moves, side, engine, elo, pace?, delta, lines?}` once
(`engine` is a policy network, `pace` `classical` or `blitz`, `delta` centipawns from 0 to 300, `lines` the length of the list from 1 to 20, normally
10) and gets `{type: "state", positions, seconds, done, lines}` about every 0.15 s for the first 8 s and every 0.7 s after that, each replacing the one before, or
`{type: "error", message}`. Closing the socket ends the search.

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
  left over. [`glance.rs`](../../server/src/pitfalls/glance.rs) says what is visible: captures, what they win back, and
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
  is often off by that much. Replies that cannot move the gain noticeably are left out. Processes reserved for these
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
- Four to six Stockfish processes (four cores stay free) come from the shared budget, one Maia process, which
  computes waiting positions together, from an own one. When a search ends, its processes stop calculating, give back
  their seats and wait three minutes for the next one (`engine::Reserve`). Starting them took longer than the first lines. Evaluations and Maia's answers stay in memory until the program ends, not in the database, so
  that a second search is faster; above `MAX_CACHE` evaluations the next search starts with an empty memory.
  `cargo build` uses `opt-level = 1` (`profile.dev`), because the unoptimised server kept the engines waiting. A search ends by itself after
  30 minutes.

`GET /pitfalls/repertoire` ([`pitfalls/repertoire.rs`](../../server/src/pitfalls/repertoire.rs)) is a WebSocket too. It
looks for moves that set more problems than those of a repertoire. The client sends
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
- The Game Review uses the same route for a game that was played. It sends each position as a `start` of its own without
  `moves`, so that `reach` is 100 for all: they did come up.
- The client sends every order of moves that leads to a position. They become one: `reach` adds up, `played` is put
  together, `at` is the index of the first, and `checked` and `total` count different positions.

### Report ([`report.rs`](../../server/src/report.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /report/session` | WebSocket | See [above](#apireportsession) |
| `POST /report/stored` | `{start?, moves, time, engine?}` | One evaluation or `null` per position, without starting an engine |
| `GET /report/line` | `fen`, `time` (ms, at most 3000 are used), `engine?` | The engine's main line as UCI moves |
| `POST /report/book` | `{source, start?, moves}` | `{ply, games, alternative: {uci, games}, latest: {id, white, black, date}}`: where the game is new |

### Opening repertoires ([`book.rs`](../../server/src/book.rs))

| Route | Parameters | Answer |
| ----- | ---------- | ------ |
| `GET /books` | | `[{id, name, side, revision}]` |
| `POST /books` | `{name, side, pgn}` (at most 64 MB) | 201 `{id}` |
| `GET /books/{id}` | | `{id, name, side, revision, pgn}` |
| `PUT /books/{id}` | `{name, side, pgn, revision}` | `{revision}`; 409 if it was changed since `revision` |
| `DELETE /books/{id}` | | 204 |

The page reads the PGN into one tree: [`lib/book.ts`](../../web/src/lib/book.ts) has the pure functions,
[`lib/books.ts`](../../web/src/lib/books.ts) the selected repertoire, which the window and the training share.

### Training ([`training.rs`](../../server/src/training.rs))

`deck` is `mine` (games of the names in the setting `player`) or `classics` (demo games).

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

## Trying it with curl

```sh
nix develop .#tools
cd server
cargo run -- --port 0 --data ../.data/api
# Lucena Studio is running: http://127.0.0.1:61771
```

Use any throwaway folder for `--data`; `.data/` is ignored by git. The `tools` shell has Stockfish and Lc0 but no
engine list, openings or reference databases, so set `LUCENA_ENGINES` if you want analysis; the default `nix develop`
sets everything.

```sh
u=http://127.0.0.1:61771        # the address printed at start

curl $u/api/health
# {"name":"lucena","version":"0.2.0"}

curl -H 'Host: evil.example' $u/api/health
# 403 {"error":"only the local app may use this server"}

curl -X POST -H 'Content-Type: application/json' $u/api/games/delete -d '{"ids":[]}'
# 403: no Origin

curl $u/api/collections
# [{"id":1,"name":"My games",...,"games":0,"sample":false},{"id":2,"name":"Classics",...,"games":12,"sample":true}]

curl -G $u/api/games --data-urlencode 'filter={"collection":2,"player":"morphy"}' -d limit=1
# {"total":1,"tally":{"win":1,"draw":0,"loss":0},"games":[{"id":1,...,"annotated":true,"source":"mine","side":"white",...}]}

curl -H "Origin: $u" -H 'Content-Type: application/json' $u/api/games \
  -d '{"collection":1,"pgn":"[White \"Me\"]\n\n1. e4 e5 *"}'
# 201 {"id":13}

curl -H "Origin: $u" "$u/api/import?collection=1" --data-binary '1. d4 d5 2. c4 *'
# 202 {"job":1}
curl $u/api/jobs/1
# {"done":true,"duplicates":0,"errors":[],"failed":0,"imported":1,"message":null,"progress":1.0}

curl -X PUT -H "Origin: $u" -H 'Content-Type: application/json' $u/api/settings/player -d '["Me"]'
# 204

curl "$u/api/report/line?time=500&fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201"
# ["e2e4","c7c5","g1f3",...]   (needs Stockfish in the engine list)
```
