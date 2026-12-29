# Configuration

Nothing here is needed for normal use. Options go after `--`: `nix run . -- --port 8000`, or directly after
`scripts/run.sh`.

## Options

| Option     | Meaning                                                                               |
| ---------- | ------------------------------------------------------------------------------------- |
| `--port N` | Port on 127.0.0.1 (default 7327; `0` picks a free one)                                |
| `--open`   | Open the app in the default browser, also one that already runs on this port          |

The browser keeps games and settings separately for each port. With another port you start with an empty program; your games
are still there under the old one.

## Environment variables

| Variable | Meaning |
| -------- | ------- |
| `LUCENA_WEB_DIR` | Folder with the built page |
| `LUCENA_SITE_DATA` | Folder with `engines.json`, `networks`, `openings` and `references` |
| `LUCENA_SUPABASE_URL` | Address of a Supabase project, for [accounts and synchronisation](development/cloud.md) |
| `LUCENA_SUPABASE_KEY` | Its public key (publishable or anon). A secret key is refused |
| `LUCENA_SUPABASE_PROVIDERS` | [Ways to sign in](development/cloud.md#more-ways-to-sign-in), with commas: `email` (the default), `google`, `apple`, `custom:lichess`, `custom:chesscom` |
| `LUCENA_LEGAL_NAME`, `LUCENA_LEGAL_ADDRESS`, `LUCENA_LEGAL_EMAIL`, `LUCENA_LEGAL_SOURCE` | Who runs an installation that is open to others, and where its source is: switches on the [legal pages](development/legal.md) |
| `LUCENA_LEGAL_PHONE`, `LUCENA_LEGAL_VAT`, `LUCENA_LEGAL_BUSINESS_ID` | Optional entries of the legal notice |

Address and key belong together, and without them there are no accounts. All of these may also be in a file `.env` in the project
folder, one `NAME=value` in each line; the environment wins. The program built by Nix finds this file if you start it in the
project folder.

Those for development are in [development/setup.md](development/setup.md#variables).

## Where your data lives

In the browser, in the private storage that it keeps for the address of the page. So there are separate games for

- every browser, and every profile in it,
- every port, and also for `127.0.0.1` and `localhost`. Use the address that the program prints.

**If you clear the site data for this address, your games are deleted.** The page asks the browser to keep them also when the
disk gets full, but the browser decides.

**File → Save a backup of everything** writes one file, `lucena-<date>.sqlite`, with your games, folders, repertoires, training,
settings and layouts. Games fetched from accounts of other players are not in it; fetch them again.
**File → Restore a backup…** replaces everything in this browser with such a file, and all open tabs load again. A backup of
a newer version does not open in an older one.

A new installation starts with an empty folder "My games". How to take over the games of an earlier version is in
[install.md](install.md#games-of-an-earlier-version).

## Data in the package

The engines are listed in [data/engines.json](../data/engines.json). The downloads are pinned by hash in
[data/sources.json](../data/sources.json), for Nix and for the scripts. Two read-only reference databases are built from
them.

| Data                                                     | Download |
| -------------------------------------------------------- | -------- |
| Lichess tournament broadcasts, April to November 2026    | 184 MB   |
| Lc0 network T1-256x10                                    | 37 MB    |
| Rated Lichess games, January 2013                        | 18 MB    |
| Maia 3 networks 79M, 23M and 5M                         | 428 MB   |
| Opening names and the Inter Tight font                   | small    |

**Both databases are left out at the moment** (`"offered": false` in `data/sources.json`), so they are neither downloaded nor built.
"Broadcasts 2026" holds games in which both players are rated 2000 or higher and indexes the first 40 half-moves;
"Lichess 2013" indexes the first 30. How the databases are built is in [development/data.md](development/data.md).

The browser gets from this only what it needs, and keeps it:

| What | When | Size |
| ---- | ---- | ---- |
| Reference databases | at the first start, in the background | about 250 MB, at the moment none |
| Stockfish | when it is first used | about 100 MB |
| A network of Maia | when it is first used | that of the network |

All of it comes from the program on your own computer, not from the internet.
