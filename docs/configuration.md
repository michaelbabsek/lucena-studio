# Configuration

Nothing here is needed for normal use. Options go after `--`: `nix run . -- --port 8000`, or directly after
`scripts/run.sh`.

## Options

| Option       | Meaning                                                                             |
| ------------ | ----------------------------------------------------------------------------------- |
| `--port N`   | Port on 127.0.0.1 (default 7327; `0` picks a free one)                              |
| `--data DIR` | Folder for your games and settings                                                  |
| `--open`     | Open the app in the default browser, also one that already runs with this folder    |
| `--desktop`  | For the Mac app: stop when standard input closes, share a program that already runs |

## Environment variables

| Variable | Meaning |
| -------- | ------- |
| `LUCENA_DATA_DIR` | Folder for your games and settings; `--data` wins |
| `LUCENA_ENGINES` | The engine list, see [below](#your-own-engines) |
| `LUCENA_REFERENCES` | Reference databases (`.sqlite`), separated by `:`; empty for none |
| `LUCENA_OPENINGS` | Folder with the opening names |
| `LUCENA_WEB_DIR` | Folder with the built web app |
| `LUCENA_RESOURCES` | Folder that holds all of these: `web`, `openings`, `references`, `engines.json` |

Those for development are in [development/setup.md](development/setup.md#variables).

## Where your data lives

| System | Folder                                                          |
| ------ | --------------------------------------------------------------- |
| macOS  | `~/Library/Application Support/Lucena Trainer`                  |
| Linux  | `$XDG_DATA_HOME/lucena-trainer` (`~/.local/share/lucena-trainer`) |

The Mac app and the program in the browser use the same folder. If one of them runs already, the Mac app shows that
one. `--data DIR` or the variable `LUCENA_DATA_DIR` choose another folder. Your games, settings and layouts are in
`lucena.sqlite`. To back up, stop the program and copy the folder. A new database starts with an empty folder "My games"
and a few annotated classics, which do not count as your own games.

## Your own engines

`LUCENA_ENGINES` names a JSON file that replaces the built-in engine list. `{dir}` stands for the folder of this file:

```json
[
  { "id": "stockfish", "name": "Stockfish", "family": "stockfish", "kind": "search", "command": "/path/to/stockfish" },
  { "id": "maia-1500", "name": "Maia 1500", "family": "maia", "kind": "policy", "rating": 1500,
    "command": "/path/to/lc0", "args": ["--weights={dir}/maia-1500.pb.gz", "--verbose-move-stats=true"] },
  { "id": "maia3-5m", "name": "Maia 3 5M", "family": "maia", "kind": "policy", "elo": [600, 2600],
    "command": "/path/to/maia3-uci", "args": ["{dir}/maia3-5m.pt"] }
]
```

`kind` is `search` for normal analysis or `policy` for move prediction. Optional fields are `rating` (the fixed
strength of a network), `elo` (lowest and highest strength, set with the UCI option `Elo`), `args` and `options` (UCI
options as strings). Functions that evaluate whole games need a search engine of the family
`stockfish`. Engines are programs that run with your rights, so only list ones you trust.

```sh
LUCENA_ENGINES=$PWD/engines.json nix run .          # or: scripts/run.sh
```

## Data in the package

The downloads are pinned by hash in [data/sources.json](../data/sources.json), for Nix and for the scripts. Two
read-only reference databases are built from them.

| Data                                                     | Download |
| -------------------------------------------------------- | -------- |
| Lichess tournament broadcasts, April to November 2026    | 184 MB   |
| Lc0 network T1-256x10                                    | 37 MB    |
| Rated Lichess games, January 2013                        | 18 MB    |
| Maia 3 networks 79M, 23M and 5M                         | 428 MB   |
| Maia 1 networks, 1100 to 1900                            | 12 MB    |
| Opening names and the Inter Tight font                   | small    |

The two databases take about 250 MB on disk. "Broadcasts 2026" holds games in which both players are rated 2000
or higher and indexes the first 40 half-moves; "Lichess 2013" indexes the first 30. On top of this come Stockfish
(about 95 MB installed), Lc0 and fonts. How the databases are built is in [development/data.md](development/data.md).
