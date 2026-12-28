# Architecture

Lucena Studio is one local web server, one web page and a few engine programs. This page shows how they fit together
and why. Details are in [server.md](server.md), [data.md](data.md) and [web.md](web.md). For getting a working copy
see [setup.md](setup.md), for tests [testing.md](testing.md), for common changes [recipes.md](recipes.md).

## The parts

```mermaid
flowchart LR
    browser["Browser: the web app (web/)"]
    subgraph server ["lucena (server/src)"]
        api[HTTP and WebSocket API]
        static[Static web files]
    end
    core["lucena-core (server/core)<br/>PGN, chess helpers, SQLite"]
    mine[("lucena.sqlite<br/>user's database")]
    other[("online.sqlite<br/>accounts of other players")]
    refs[("reference databases<br/>read-only")]
    sf[Stockfish]
    lc0["Lc0<br/>(Lc0 network)"]
    maia["maia3-uci<br/>(server/maia3)"]
    index[lucena-index]
    online["lichess.org, explorer.lichess.org,<br/>api.chess.com"]

    browser -- "127.0.0.1" --> api
    browser --> static
    browser -. "only on user action" .-> online
    api --> core
    core --> mine
    core --> other
    core --> refs
    api -- "UCI over pipes" --> sf
    api -- "UCI over pipes" --> lc0
    api -- "UCI over pipes" --> maia
    index -- "built with lucena-core" --> refs
```

| Part                              | Role                                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| [`web/`](../../web)               | The whole interface. Talks only to its own server, apart from the two online cases. |
| [`server/src/`](../../server/src) | API, static files, engine processes, analysis features.                             |
| [`server/core/`](../../server/core) | Storage and PGN. A separate crate, so that reference databases rebuild rarely.    |
| `lucena-index`                    | Turns PGN on stdin into a reference database, at build time only.                   |
| [`server/maia3/`](../../server/maia3) | A UCI engine of its own that runs the Maia 3 networks.                          |

The server makes no outgoing requests. The page calls Lichess Masters and imports accounts itself; the content security
policy in [`api.rs`](../../server/src/api.rs) allows exactly those hosts.

## A typical flow: open a game and analyse it

```mermaid
sequenceDiagram
    participant U as Page
    participant S as lucena
    participant D as SQLite
    participant E as Engine process

    U->>S: GET /api/games?source=mine&sort=date
    S->>D: list (worker thread)
    D-->>S: ids, then one page of rows
    S-->>U: total and games
    U->>S: GET /api/games/mine/42/pgn
    S->>D: load game 42
    S-->>U: PGN text
    par moves played
        U->>S: GET /api/explorer?source=...&fen=...
        S-->>U: move statistics and games
    and analysis
        U->>S: WebSocket /api/engines/stockfish/session
        S->>E: start, uci, isready
        U->>S: analyse {id, start, moves, lines, threads}
        S->>E: setoption, position, go
        E-->>S: info lines
        S-->>U: started, info (tagged with id)
        U->>S: analyse {id+1, ...} (the user made a move)
        S->>E: stop
        E-->>S: bestmove
        S-->>U: done
        S->>E: position, go
    end
    U->>S: close the socket
    S->>E: process is killed
```

The request id lets the page drop output that belongs to an earlier position.

## Start of the program

[`main.rs`](../../server/src/main.rs) does this, in order:

1. Read `--port`, `--data`, `--open`; create the data folder, or rename the one of Lucena Trainer.
2. Claim the data folder (see below).
3. Open `lucena.sqlite`, upgrading it if needed. A new database gets "My games" and the demo games in
   [`classics.pgn`](../../server/demo/classics.pgn). Then open `online.sqlite`, which starts empty.
4. Find the shipped files (web app, engine list, openings, reference databases), each of which an environment variable
   can override ([server.md](server.md#environment-variables)).
5. Listen on `127.0.0.1`, write the address into the lock file, print `Lucena Studio is running: <url>`.

Everything is optional except the database: without engines there is no analysis, without a web folder only the API.

The server ends on Ctrl-C. It waits at most five seconds for worker threads; SQLite rolls back an unfinished import batch.

## One program per data folder

[`instance.rs`](../../server/src/instance.rs) takes an exclusive file lock on `running.lock`. The system releases it
even after a crash, so there is no stale state to clean up. The holder writes its address into the file.

What a second start does depends on `--open`:

| Second start   | Behaviour                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `--open`       | Opens the running program in the browser and exits.                                              |
| without it     | Logs a warning and starts anyway. Two programs then share the database.                          |

## Two ways to build

```mermaid
flowchart LR
    data["data/sources.json<br/>data/engines.json"]
    subgraph nix [With Nix]
        flake["flake.nix, nix/"] --> store["packages in the Nix store"]
        store --> wrapper["lucena-studio wrapper<br/>sets LUCENA_* variables"]
    end
    subgraph scripts [Without Nix]
        setup["scripts/setup.sh<br/>scripts/data.mjs"] --> res[".data/resources"]
        res --> run["scripts/run.sh<br/>LUCENA_RESOURCES"]
    end
    data --> flake
    data --> setup
```

Nix gives pinned, reproducible builds. The scripts exist for people without Nix; they name missing tools and install
nothing. To keep both equal, downloads and engines are declared once in [`data/`](../../data) and read by both
([data.md](data.md#datasourcesjson)).

## Decisions and their reasons

| Decision | Reason |
| -------- | ------ |
| Listen on loopback only | There is no login. Whoever reaches the port can read and change the games ([SECURITY.md](../../SECURITY.md)). |
| Check `Host` and `Origin` | Loopback alone does not stop other web pages in the same browser, or DNS rebinding. |
| Engines are separate processes | UCI is the common interface. The list comes from a file, never from the browser. |
| `maia3-uci` is its own program | It is rebuilt after the original AGPL-3.0 code, so it is AGPL-3.0; the rest is GPL-3.0-or-later. It only talks UCI to the server ([README](../../server/maia3/README.md)). |
| `lucena-core` is its own crate | Nix rebuilds the reference databases only when storage code or dependencies change. |
| One schema for all databases | Lists, filters and the explorer work the same on the user's and the reference databases. |
| Two build ways | See above. |
