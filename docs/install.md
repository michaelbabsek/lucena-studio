# Installation in detail

The two ways in short are in the [README](../README.md#get-it).

## When `nix run` fails

| Message | Reason and remedy |
| ------- | ----------------- |
| `experimental Nix feature 'nix-command' is disabled` | Flakes are off. Add `experimental-features = nix-command flakes` to `~/.config/nix/nix.conf` |
| `error: 429` for a file of `database.lichess.org` | Lichess allows five connections per address at a time. Since the version after 0.2.0 the files are fetched one after the other. Update the source (`git pull`), wait a minute and start again; finished downloads are kept |
| `hash mismatch in fixed-output derivation` for a Lichess file | Lichess has regenerated that month. Update the source, or take over the new hash as in [recipes.md](development/recipes.md) |
| `HTTP error 404` for `github:chrisbabsek/lucena-trainer` | The repository may be private. Clone it, or use `nix run git+ssh://git@github.com/chrisbabsek/lucena-trainer` with an SSH key that has access |
| `path '…' does not exist` for a file you have just added | Nix only sees files that git knows: `git add` it |
| `port 7327 is used by another program` | `nix run . -- --port 7328` takes another one. The browser keeps games separately for each port, so stay with it |
| `Lucena Studio is already running` | It runs in another terminal. With `--open` the start opens that one in the browser |

`nix store gc` removes from the Nix store what is no longer used, including finished downloads.

## Linux

**With Nix:** `nix profile add .` in the project folder installs the command
`lucena-studio`. With `--open` it opens the browser, and the running program if there is one already.

**Without Nix:** the scripts need

- a C compiler, clang and LLVM, for example `sudo apt install build-essential clang llvm`
- [Rust](https://rust-lang.org/tools/install) 1.97 or later from rustup, and `rustup target add wasm32-unknown-unknown`;
  distributions often have an older one
- `wasm-bindgen` in exactly the version of `wasm/Cargo.lock`; `scripts/setup.sh` prints the command
- [Node.js](https://nodejs.org/en/download) 24.2 or later and [pnpm](https://pnpm.io/installation) 11
- optional: `wasm-opt` from binaryen, which makes the program smaller and faster

## What the scripts do

`scripts/setup.sh` stops before it changes anything if a tool is missing or too old. Then it

1. builds the WebAssembly of the page (`wasm/build.sh`),
2. builds `lucena-index`, downloads the files of [data/sources.json](../data/sources.json) to `.data/downloads` and refuses
   any whose hash differs,
3. builds the reference databases,
4. builds the web app (`pnpm install --frozen-lockfile`; install scripts of packages stay off).

The finished files are in `.data/resources`. Run the script again after an update of the source; downloads and databases that
are still right are kept. To remove everything, delete `.data`, `wasm/target`, `web/src/backend/pkg`,
`web/node_modules`, `web/dist` and `web/public/fonts`. Your games are in the browser and stay there.

| | Full | `--minimal` |
| --- | --- | --- |
| Download | about 680 MB, plus packages | a few MB, plus packages |
| Engines | Stockfish, Lc0, Maia 3 | Stockfish |
| Reference databases | those that are [offered](configuration.md#data-in-the-package), at the moment none | none; the explorer shows your games and Lichess Masters |

One difference to Nix: JetBrains Mono, used for small headings, is left out, so your system's monospaced
font takes its place.

## Games of an earlier version

Earlier versions kept the games in a folder on the disk. This version keeps them in the browser and does not look into that
folder. Take them over once, in the project folder:

```sh
node scripts/move-data.mjs                                        # needs Node.js 24.2 or later
nix develop .#tools --command node scripts/move-data.mjs          # the same with Nix
```

It reads the usual data folder and writes `lucena.sqlite` and, if you fetched games of other players, `online.sqlite` to
`lucena-data`. For other places write `node scripts/move-data.mjs OLD_FOLDER NEW_FOLDER`. The old folder is only read, and
nothing is overwritten.

Then start Lucena Studio in the browser you want to use, choose **File → Restore a backup… → Choose file…**, select both
files and choose **Replace everything**. Games, folders, repertoires, training, settings and layouts are there again.

Do not choose the files of the old folder itself. The program with the server kept its last changes in a second file beside the
database, ending in `-wal`, and they would be missing. Keep the old folder until you have seen that everything is there.

Lists of your own engines and the variables for them no longer exist.
