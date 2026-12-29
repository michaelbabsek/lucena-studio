# Architecture

Lucena Studio is a page. Everything happens in the browser: storage, searches and engines. A small file host hands out
the page and its data, and nothing else. This page shows how the parts fit together and why. Details are in
[backend.md](backend.md), [data.md](data.md) and [web.md](web.md). For getting a working copy see [setup.md](setup.md), for
tests [testing.md](testing.md), for common changes [recipes.md](recipes.md).

## The parts

```mermaid
flowchart LR
    subgraph host ["File host (scripts/serve.mjs)"]
        files["page, WebAssembly"]
        data["/data/: engine list, networks,<br/>openings, reference databases"]
        config["/config.json"]
    end
    subgraph browser [Browser]
        page["The page (web/src)"]
        subgraph worker ["Worker with the storage"]
            rust["lucena (wasm/src)<br/>routes, searches"]
            core["lucena-core (wasm/core)<br/>PGN, chess helpers, SQLite"]
        end
        opfs[("private files of the page:<br/>mine, online, reference databases")]
        engines["Engines, a worker each:<br/>Stockfish, Lc0, Maia 3"]
    end
    online["lichess.org, explorer.lichess.org,<br/>api.chess.com"]
    cloud["Supabase"]

    files --> page
    data --> worker
    data --> engines
    config --> page
    page -- "backend(), connect()" --> rust
    rust --> core
    core --> opfs
    rust -- "UCI as messages" --> engines
    page -- "engine windows" --> engines
    page -. "only on user action" .-> online
    page -. "only if configured, with an account" .-> cloud
```

| Part | Role |
| ---- | ---- |
| [`web/src/`](../../web/src) | The interface, the engines in `engines/`, the worker with the storage in `backend/`, the account in `cloud/` |
| [`wasm/src/`](../../wasm/src) | Routes and analysis features in Rust, compiled to WebAssembly |
| [`wasm/core/`](../../wasm/core) | Storage and PGN. A separate crate, so that reference databases rebuild rarely |
| `lucena-index` | Turns PGN on stdin into a reference database, at build time only |
| [`scripts/serve.mjs`](../../scripts/serve.mjs), [`site.mjs`](../../scripts/site.mjs) | The local file host. Vite uses the same `site.mjs` in development |
| [`supabase/`](../../supabase) | Optional: tables and access rules for accounts ([cloud.md](cloud.md)) |

The page calls Lichess and Chess.com itself. The content security policy in [`site.mjs`](../../scripts/site.mjs) allows
exactly those hosts, and the address of Supabase if one is configured.

## A typical flow: open a game and analyse it

```mermaid
sequenceDiagram
    participant U as Page
    participant W as Worker with the storage
    participant D as SQLite
    participant E as Engine worker

    U->>W: GET /games?source=mine&sort=date
    W->>D: list
    D-->>W: ids, then one page of rows
    W-->>U: total and games
    U->>W: GET /games/mine/42/pgn
    W->>D: load game 42
    W-->>U: PGN text
    par moves played
        U->>W: GET /explorer?source=...&fen=...
        W-->>U: move statistics and games
    and analysis
        U->>E: start
        U->>E: analyse {id, start, moves, lines, threads}
        E-->>U: started, info (tagged with id)
        U->>E: analyse {id+1, ...} (the user made a move)
        E-->>U: done for id, then started for id+1
    end
    U->>E: terminate
```

The request id lets the page drop output that belongs to an earlier position. An engine window has an engine of its own.
Work over many positions, such as the Game Review and the pitfalls, is a conversation with the worker that owns the
storage, which starts its own engines ([backend.md](backend.md#engines)).

## Start of the program

1. The page loads the saved workspace, which starts the worker ([`worker.ts`](../../web/src/backend/worker.ts)).
2. The worker asks for the Web Lock `lucena-storage`. The tab that gets it owns the storage; the others hand their questions
   on to it ([backend.md](backend.md#several-tabs)).
3. The owner loads the engine list, the opening names and the WebAssembly, and opens the files. If a restored backup is
   waiting, it takes its place first.
4. The user's database is upgraded if needed. A new one gets "My games" and the demo games in
   [`classics.pgn`](../../wasm/demo/classics.pgn).
5. Reference databases that are missing or have a new version are downloaded one after the other. The page works
   meanwhile and shows the progress in the bar at the top.

If the storage cannot be opened, the page says so and keeps trying. It never starts empty in place of the saved workspace.

## The file host

`serve.mjs` listens on `127.0.0.1` and answers `GET` and `HEAD` for files. What any host of the page has to do is in
[`site.mjs`](../../scripts/site.mjs):

| Path | Content |
| ---- | ------- |
| `/`, `/assets/` | The built page. Files in `assets/` have a hash in their name and may be kept for good |
| `/data/engines.json`, `/data/networks/` | The engine list and its networks |
| `/data/openings/` | `a.tsv` to `e.tsv` |
| `/data/references/` | `index.json` and the reference databases |
| `/config.json` | `{}`, or address and public key of Supabase |

- **COOP and COEP** (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`) let the page
  use memory shared between threads. Without them Stockfish does not run.
- The **content security policy** says which hosts the page may reach.
- Requests with a foreign `Host` or `Origin` get 403. This belongs to the local host only.

A second start on the same port finds the running one: with `--open` it opens that in the browser, without it ends with
an error.

There is no setup for hosting the page for others yet. What to clear up before is in
[releasing.md](../releasing.md#before-you-pass-it-on).

## Two ways to build

```mermaid
flowchart LR
    data["data/sources.json<br/>data/engines.json"]
    subgraph nix [With Nix]
        flake["flake.nix, nix/"] --> store["packages in the Nix store"]
        store --> wrapper["lucena-studio<br/>sets LUCENA_WEB_DIR, LUCENA_SITE_DATA"]
    end
    subgraph scripts [Without Nix]
        setup["scripts/setup.sh<br/>scripts/data.mjs"] --> res[".data/resources"]
        res --> run["scripts/run.sh"]
    end
    wrapper --> serve["scripts/serve.mjs"]
    run --> serve
    data --> flake
    data --> setup
```

Both use [`wasm/build.sh`](../../wasm/build.sh) for the WebAssembly. Nix gives pinned, reproducible builds. The scripts
exist for people without Nix; they name missing tools and install nothing. To keep both equal, downloads and engines are
declared once in [`data/`](../../data) and read by both ([data.md](data.md#datasourcesjson)).

## Decisions and their reasons

| Decision | Reason |
| -------- | ------ |
| Everything in the browser | It works on every system without an installation, and games do not leave the computer. |
| One tab owns the storage | The files of the databases can be open only once. |
| Routes and JSON, although nothing is sent | The Rust code is tested through its routes, natively and quickly; windows ask in one way for everything. |
| Rust runs natively in the tests | Faster than in a browser, and with a real Stockfish. |
| Engines speak UCI to the Rust code | It is the common interface. The list comes from a file of the build. |
| `lucena-core` is its own crate | Nix rebuilds the reference databases only when storage code or dependencies change. |
| One schema for all databases | Lists, filters and the explorer work the same on the user's and the reference databases. |
| 64 KiB pages in reference databases | Every page read is a call in the browser. With large pages, going through all games takes a fraction of the time. |
| Listen on loopback only, check `Host` and `Origin` | The host is for one person. Other websites cannot reach it through the browser, also not by DNS rebinding ([SECURITY.md](../../SECURITY.md)). |
| Maia 3 in a folder of its own | It is rebuilt after the original AGPL-3.0 code, so [`engines/maia3`](../../web/src/engines/maia3) is AGPL-3.0; the rest is GPL-3.0-or-later. |
| Two build ways | See above. |
