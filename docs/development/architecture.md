# Architecture

Lucena Trainer is one local web server, one web page and a few engine programs. This page shows how they fit together
and why. Details are in [server.md](server.md), [data.md](data.md) and [web.md](web.md). For getting a working copy
see [setup.md](setup.md), for tests [testing.md](testing.md), for common changes [recipes.md](recipes.md).

## The parts

```mermaid
flowchart LR
    subgraph ui [User interface: the same web app]
        browser[Browser]
        shell["Mac app shell (desktop/macos)<br/>WKWebView"]
    end
    subgraph server ["lucena (server/src)"]
        api[HTTP and WebSocket API]
        static[Static web files]
    end
    core["lucena-core (server/core)<br/>PGN, chess helpers, SQLite"]
    mine[("lucena.sqlite<br/>user's database")]
    refs[("reference databases<br/>read-only")]
    sf[Stockfish]
    lc0["Lc0<br/>(Lc0 network, Maia 1)"]
    maia["maia3-uci<br/>(server/maia3)"]
    index[lucena-index]
    online["lichess.org, explorer.lichess.org,<br/>api.chess.com"]

    browser -- "127.0.0.1" --> api
    browser --> static
    shell -- "starts with --desktop, then loads the page" --> server
    browser -. "only on user action" .-> online
    api --> core
    core --> mine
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
| [`desktop/macos/`](../../desktop/macos) | A small Objective-C shell, the bundle script and the disk image tools.        |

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

1. Read `--port`, `--data`, `--open`, `--desktop`; create the data folder.
2. Claim the data folder (see below).
3. Open `lucena.sqlite`, upgrading it if needed. A new database gets "My games" and the demo games in
   [`classics.pgn`](../../server/demo/classics.pgn).
4. Find the shipped files (web app, engine list, openings, reference databases), each of which an environment variable
   can override ([server.md](server.md#environment-variables)).
5. Listen on `127.0.0.1`, write the address into the lock file, print `Lucena Trainer is running: <url>`.

Everything is optional except the database: without engines there is no analysis, without a web folder only the API.

The server ends on Ctrl-C and, with `--desktop`, when standard input closes. It waits at most five seconds for worker
threads; SQLite rolls back an unfinished import batch.

## One program per data folder

[`instance.rs`](../../server/src/instance.rs) takes an exclusive file lock on `running.lock`. The system releases it
even after a crash, so there is no stale state to clean up. The holder writes its address into the file.

What a second start does depends on its options:

| Second start   | Behaviour                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `--desktop`    | Prints the running address, waits until that program ends, then takes over with its own server.  |
| `--open`       | Opens the running program in the browser and exits.                                              |
| neither        | Logs a warning and starts anyway. Two programs then share the database.                          |

## The Mac shell

The shell contains no chess logic. [`Server.m`](../../desktop/macos/Server.m) starts the bundled server as
`lucena-server --desktop --port 0` and reads the address from its standard output. The pipe to standard input is the
life line: when the app quits or crashes, the pipe closes and the server stops. Messages of the server go to
`~/Library/Logs/Lucena Trainer.log`. [`Browser.m`](../../desktop/macos/Browser.m) keeps navigation on the server's
address and hands web links to the default browser. The port changes with every start, so the web view keeps no data;
everything that must survive is in the database. See also [install.md](../install.md).

[`bundle.py`](../../desktop/macos/bundle.py) puts server, engines, networks, databases and web files into the app,
copies non-system libraries and signs from the inside out.

## Two ways to build

```mermaid
flowchart LR
    data["data/sources.json<br/>data/engines.json"]
    subgraph nix [With Nix]
        flake["flake.nix, nix/"] --> store["packages in the Nix store"]
        store --> wrapper["lucena-trainer wrapper<br/>sets LUCENA_* variables"]
        store --> macapp["Mac app and DMG"]
    end
    subgraph scripts [Without Nix]
        setup["scripts/setup.sh<br/>scripts/data.mjs"] --> res[".data/resources"]
        res --> run["scripts/run.sh<br/>LUCENA_RESOURCES"]
        res --> dmg["scripts/make-dmg.sh"]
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
