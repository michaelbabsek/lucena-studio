# Server

The server is an [axum](https://docs.rs/axum) program in [`server/src/`](../../server/src) on top of the library
[`server/core/`](../../server/core). The big picture is in [architecture.md](architecture.md), the database in
[data.md](data.md).

## Modules

| File | Responsibility |
| ---- | -------------- |
| [`main.rs`](../../server/src/main.rs) | Options, data folder, finding shipped files, seeding, start and stop. |
| [`instance.rs`](../../server/src/instance.rs) | One program per data folder. |
| [`api.rs`](../../server/src/api.rs) | Router, security layers, shared state `App`, error type, basic routes, import and export. |
| [`engine.rs`](../../server/src/engine.rs) | UCI processes, interactive sessions, batch evaluation, thread budget. |
| [`analysis.rs`](../../server/src/analysis.rs) | Evaluates many positions with several Stockfish processes and caches the results. No routes. |
| [`report.rs`](../../server/src/report.rs) | Game report: evaluation curve, engine line, where a game leaves a database. |
| [`atlas.rs`](../../server/src/atlas.rs) | Opening tree as a picture, from a compact in-memory copy of all openings. |
| [`events.rs`](../../server/src/events.rs) | Recognises tournaments in stored games: kind, standings, rounds, openings. |
| [`level.rs`](../../server/src/level.rs) | Which moves players of each strength choose (Maia), with its own long-lived processes. |
| [`player.rs`](../../server/src/player.rs) | Player search and profiles, from an in-memory index of game headers. |
| [`repertoire.rs`](../../server/src/repertoire.rs) | Compares own games with a reference database, finds gaps, stores answers. |
| [`training.rs`](../../server/src/training.rs) | Finds own mistakes, turns them into exercises with spaced repetition. |
| [`core/lib.rs`](../../server/core/src/lib.rs) | Crate root and the small `--name value` option parser. |
| [`core/chess.rs`](../../server/core/src/chess.rs) | FEN, position key, two-byte move encoding, SAN. |
| [`core/pgn.rs`](../../server/core/src/pgn.rs) | Streaming PGN import; validates every move, keeps annotations. |
| [`core/movetext.rs`](../../server/core/src/movetext.rs) | Pre-processes PGN: German piece letters, unreadable text becomes a marked comment. |
| [`core/names.rs`](../../server/core/src/names.rs) | Name comparison without capitals, accents and word order. |
| [`core/store.rs`](../../server/core/src/store.rs) | Schema, migrations, filters, lists, explorer, reference builder. |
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
- `events.rs` splits its catalogue over scoped threads inside one blocking call. `maia3-uci` does the same for several
  strengths.

Caches that can be expensive to fill hold their lock while loading, so that two windows do not do the same work twice.
`Store::write` allows one writer at a time and drops the cached game lists. Note that `training.rs` runs every request,
also reading ones, through `write`, and `analysis::stored` does so to create its table.

## Engines

[`engine.rs`](../../server/src/engine.rs) reads the engine list (format in [data.md](data.md#dataenginesjson)). Engines
start with an empty environment except `HOME`, in the temporary directory, with standard error discarded, and are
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

`Budget` limits the number of engine processes (12) and shares the processor threads (number of cores minus one).

- A `Seat` is one of the 12 places. Without a free one the request fails with "too many engines are running".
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
| `analyse` | `id`, `start` (FEN or `null`), `moves` (UCI), `lines` (1-10), `threads`, `hash` (MB, 16-65536), `depth` (1-99, optional: without it, until stopped), `elo` (optional) |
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

The client sends one message, at most 64 KiB: `{"start": null, "moves": [...], "depth": 14}` (depth 6-30, at most
1000 moves). The server sends `evaluation` events (`ply`, `cp`, `mate`, `best`, `depth`), known ones first, then `done`
or `error`. Ply 0 is the start position. Closing the socket ends the engines; finished results are still stored.

## Environment variables

The program's variables are listed in [configuration.md](../configuration.md#environment-variables), those for
development and tests in [setup.md](setup.md#variables). How [`main.rs`](../../server/src/main.rs) resolves them:

- A variable that names one part (`LUCENA_WEB_DIR`, `LUCENA_ENGINES`, `LUCENA_OPENINGS`, `LUCENA_REFERENCES`) wins.
- Otherwise the part comes from `LUCENA_RESOURCES`, or else from `Resources/` or `share/lucena-trainer/` beside the
  program's folder.
- A part found in neither place is left out. `LUCENA_REFERENCES` set but empty means no reference databases.

## API reference

All paths start with `/api`. There are 42 `.route(` calls in the sources, serving 51 combinations of method and path.

Rules that hold everywhere:

- `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, otherwise 403.
- Every request other than a plain `GET`/`HEAD` needs `Origin: http://<that host>`. A `GET` may omit it, but a foreign
  `Origin` is always refused.
- `source` is `mine` or the `id` of a reference database. An unknown one gives 404.
- JSON bodies need `Content-Type: application/json` and are limited to axum's default of 2 MB.
- `fen` and `filter` must be URL encoded.

### Shared types

`GameRow`: `id`, `collection`, `white`, `black`, `whiteElo`, `blackElo`, `result`, `date`, `event`, `eco`, `plies`,
`annotated`.

`Filter` (JSON; all optional, unknown fields are refused): `collection` (with its sub-folders), `player` (words of a
name, or a whole name in quotes; spellings separated by `;`), `me` (the user, written like `player`), `color`
(`white`, `black`), `result` (`1-0`, `0-1`, `1/2-1/2`, `*`, `win`, `loss`), `minElo`, `maxElo`, `eloOf` (`both`,
`any`, `own`, `opponent`), `from`, `to`, `eco` (prefix), `event`, `minMoves`, `maxMoves`, `annotated`, `fen`. Without
`collection`, the demo games are left out of the user's database.

`Opening`: `eco`, `name`, `moves` (PGN movetext).

### General, folders and games ([`api.rs`](../../server/src/api.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /health` | | `{name, version}` |
| `GET /sources` | | Reference databases: `[{id, name, games}]` |
| `GET /collections` | | `[{id, name, parent, games, sample}]`: the user's folders |
| `POST /collections` | `{name, parent?}` | 201 `{id}` |
| `PUT /collections/{id}` | `{name}` (`parent` is ignored) | 204; renames |
| `DELETE /collections/{id}` | | 204; deletes the folder and its games, sub-folders move to the top |
| `GET /games` | `source`, `sort`, `descending`, `limit` (100, at most 1000), `offset`, `filter` | `{total, games: [GameRow]}` |
| `POST /games` | `{collection, pgn}` | 201 `{id}`; saves the first game of the PGN, duplicates allowed |
| `PUT /games/{id}` | `{pgn}` | 204; replaces a game, keeping id and folder |
| `POST /games/export` | `{source?, ids}` or `{source?, filter}` | PGN download, streamed |
| `POST /games/delete` | `{ids}` | `{changed}` |
| `POST /games/move` | `{ids, collection}` | `{changed}` |
| `GET /games/{source}/{id}/pgn` | | One game as `application/x-chess-pgn` |

`sort` is one of `date`, `white`, `black`, `whiteElo`, `blackElo`, `elo`, `ownElo`, `opponentElo`, `opponent`,
`moves`, `result`, `event`, `eco`. The orders "own" and "opponent" need `me` or `player` in the filter.

### Import, explorer, openings, settings, engines ([`api.rs`](../../server/src/api.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `POST /import` | `collection`, `keepDuplicates`; body: PGN text | 202 `{job}`. Compressed files give 400, over 8 GiB 413, an unknown folder 404 |
| `GET /jobs/{id}` | | `{imported, duplicates, failed, errors: [{game, label, reason}], done, message, progress}` (at most 200 errors) |
| `GET /explorer` | `source`, `fen`, `filter` | `{total, moves: [{san, uci, white, draws, black, averageElo}], games: [GameRow]}` with up to 8 games |
| `GET /opening` | `fen` | `Opening` or `null` |
| `GET /openings` | `query` | Up to 12 openings whose name or ECO code has all typed words |
| `GET /settings/{key}` | key: `a-z`, `0-9`, `-`, up to 64 | The stored JSON, or `null` |
| `PUT /settings/{key}` | any JSON | 204 |
| `GET /engines` | | `[{id, name, family, kind, rating, elo}]`, without commands |
| `GET /engines/{id}/session` | WebSocket | See [above](#apienginesidsession) |

### Atlas, tournaments, players

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /atlas` | `source`, `fen`, `moves` (UCI, comma separated), `depth` (6, 1-8), `min`, `minElo`, `player`, `color`, `against` (second database), `againstMinElo` | `{games: [white, draws, black], average, other, opening, children: [{uci, san, games, other?, opening?, twin?, children}]}` |
| `GET /events` | `source` | Tournaments: `[{key, name, from, to, games, players, rounds, averageElo, top, kind, engines, complete}]` |
| `GET /events/detail` | `source`, `key` | `{summary, siblings, filter, timeControl, groups, expectedRounds, missingGames, standings, rounds, openings}` |
| `GET /players` | `source`, `q` (up to 200 bytes), `minElo`, `limit` (12, at most 100) | `[{name, games, elo}]` |
| `GET /players/profile` | `source`, `name`, `months` (0: all time, counted back from the last game) | Profile: ratings, tallies by colour and strength, game lengths, opponents, form, opening trees |
| `GET /players/games` | `source`, `name`, `from` (date), `opponent`, `versus` (`stronger`, `equal`, `weaker`) | Up to 500 games, newest first |

`twin` marks branches that reach the same position by different move orders. Profiles and tournaments leave out demo
games; profiles also leave out games against the computer. The exact response fields are the `Serialize` types in
[`events.rs`](../../server/src/events.rs) and [`player.rs`](../../server/src/player.rs).

### Moves by strength ([`level.rs`](../../server/src/level.rs))

All three take `{start?, moves, engine?}`: a line in UCI and the id of an adjustable network or `maia-1`.

| Method and path | Response and purpose |
| --------------- | -------------------- |
| `POST /levels` | `{levels, moves: [{uci, san, percent: [...]}]}` for the final position |
| `POST /levels/verdict` | `{best, moves: [{uci, cp, mate, loss}]}`: how good the popular moves are (needs Stockfish) |
| `POST /levels/game` | `{levels, plies: [[...]]}`: share of each level for every move played (at most 600) |

### Report ([`report.rs`](../../server/src/report.rs))

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /report/session` | WebSocket | See [above](#apireportsession) |
| `POST /report/stored` | `{start?, moves, depth}` | One evaluation or `null` per position, without starting an engine |
| `GET /report/line` | `fen`, `depth` (6-30) | Stockfish's main line as UCI moves |
| `POST /report/book` | `{source, start?, moves}` | `{ply, games, alternative: {uci, games}, latest: {id, white, black, date}}`: where the game is new |

### Repertoire ([`repertoire.rs`](../../server/src/repertoire.rs))

`color` is `white` or `black`. The gap query is `source`, `player`, `color`, `collection`, `reference`, `depth` (full
moves, 10, 3-20); `reference` must not be `mine`.

| Method and path | Parameters or body | Response and purpose |
| --------------- | ------------------ | -------------------- |
| `GET /repertoire` | `color` | Stored answers: `[{fen, line, answer, adopted, opening}]` |
| `PUT /repertoire` | `{line, answer?, adopted?}` (UCI, at most 60 moves) | 204; without `answer` the position is "not important" |
| `DELETE /repertoire` | `fen` | 204 |
| `GET /repertoire/gaps` | gap query | `{games, score, coverage, variants, gaps, habits}` (at most 150 gaps) |
| `GET /repertoire/players` | `source`, `search` | Up to 12 `{name, games}` |
| `POST /repertoire/adopt` | gap query as JSON body | `{changed}`: takes habits over as answers |
| `DELETE /repertoire/adopt` | `color` | `{changed}`: removes adopted answers, keeps hand-made ones |
| `GET /repertoire/pgn` | `color` | All answers as one PGN game with variations |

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
# Lucena Trainer is running: http://127.0.0.1:61771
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
# {"total":1,"games":[{"id":1,"collection":2,"white":"Morphy, Paul",...,"eco":"C41","plies":33,"annotated":true}]}

curl -H "Origin: $u" -H 'Content-Type: application/json' $u/api/games \
  -d '{"collection":1,"pgn":"[White \"Me\"]\n\n1. e4 e5 *"}'
# 201 {"id":13}

curl -H "Origin: $u" "$u/api/import?collection=1" --data-binary '1. d4 d5 2. c4 *'
# 202 {"job":1}
curl $u/api/jobs/1
# {"done":true,"duplicates":0,"errors":[],"failed":0,"imported":1,"message":null,"progress":1.0}

curl -X PUT -H "Origin: $u" -H 'Content-Type: application/json' $u/api/settings/player -d '["Me"]'
# 204

curl "$u/api/report/line?depth=8&fen=rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR%20w%20KQkq%20-%200%201"
# ["e2e4","c7c5","g1f3",...]   (needs Stockfish in the engine list)
```
