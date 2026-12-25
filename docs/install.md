# Installation in detail

The three ways in short are in the [README](../README.md#get-it).

## The Mac app

**First start.** The app carries an ad hoc signature: macOS can check that nothing was changed, but not who made it.
For a downloaded app it therefore shows a warning, and "Open Anyway" appears under System Settings → Privacy &
Security for about an hour after the attempt. From a terminal the same is:

```sh
xattr -dr com.apple.quarantine "/Applications/Lucena Trainer.app"
```

Do this only with an image from a source you trust. An app you built yourself on the same Mac starts without a
warning.

**What is inside.** The app starts its own server on a free port of 127.0.0.1 and shows it in a window. The server
ends with the app, also after a crash. Games and settings are in `~/Library/Application Support/Lucena Trainer`, as
with the other two ways. If a program already runs with this folder, for example one from a terminal, the app shows
that one, and starts its own server when it ends.

**When something goes wrong.** Help → Show Log File opens the messages of the server
(`~/Library/Logs/Lucena Trainer.log`, only the current run).

**Update.** Quit the app and replace it in Applications. Your data stay.

**Uninstall.** Delete the app, and if you no longer want your games, the data folder. The rest is
`~/Library/Logs/Lucena Trainer.log` and `~/Library/Preferences/org.lucena-trainer.app.plist`.

## When `nix run` fails

| Message | Reason and remedy |
| ------- | ----------------- |
| `experimental Nix feature 'nix-command' is disabled` | Flakes are off. Add `experimental-features = nix-command flakes` to `~/.config/nix/nix.conf` |
| `error: 429` for a file of `database.lichess.org` | Lichess allows five connections per address at a time. Since the version after 0.2.0 the files are fetched one after the other. Update the source (`git pull`), wait a minute and start again; finished downloads are kept |
| `hash mismatch in fixed-output derivation` for a Lichess file | Lichess has regenerated that month. Update the source, or take over the new hash as in [recipes.md](development/recipes.md) |
| `HTTP error 404` for `github:chrisbabsek/lucena-trainer` | The repository is private. Clone it, or use `nix run git+ssh://git@github.com/chrisbabsek/lucena-trainer` with an SSH key that has access |
| `path '…' does not exist` for a file you have just added | Nix only sees files that git knows: `git add` it |
| `cannot listen on 127.0.0.1:7327` | Another program uses the port, perhaps Lucena Trainer itself. `nix run . -- --port 0` takes a free one |
| `database version … is newer than this program` | A newer version has used your data folder. Update the source |

In the Nix store the program takes about 0.9 GB and the development shell with all tools and data about 5 GB; building
needs some more for a while. `nix store gc` removes what is no longer used, including finished downloads.

## nix-darwin

```nix
{
  inputs.lucena-trainer.url = "git+ssh://git@github.com/chrisbabsek/lucena-trainer";

  outputs = { nix-darwin, lucena-trainer, ... }: {
    darwinConfigurations.my-mac = nix-darwin.lib.darwinSystem {
      modules = [
        lucena-trainer.darwinModules.default
        { programs.lucena-trainer.enable = true; }
      ];
    };
  };
}
```

The module installs a real copy at `/Applications/Lucena Trainer.app`, not a link into the Nix store: macOS keeps
permissions per path and Spotlight does not index the store. The copy is replaced only when its signature or its code
differ from the package. Turning the module off leaves the app in place. Without the module, copy
`result/Applications/Lucena Trainer.app` from `nix build .#app` yourself.

## Linux

There is no native window on Linux; the program opens in your browser.

**With Nix:** `nix profile add .` in the project folder installs the command `lucena-trainer` and an entry in the
application menu. The entry opens a terminal window with the messages of the server; closing it ends the program.
Opening the entry again shows the running program.

**Without Nix:** the scripts need

- a C compiler, for example `sudo apt install build-essential`
- [Rust](https://rust-lang.org/tools/install) 1.97 or later; distributions often have an older one
- [Node.js](https://nodejs.org/en/download) 24 or later and [pnpm](https://pnpm.io/installation) 11
- optional: Stockfish, for example `sudo apt install stockfish`, and [Lc0](https://lczero.org/play/download/) as
  `lc0` in the `PATH`

## What the scripts do

`scripts/setup.sh` stops before it changes anything if a tool is missing or too old. Then it

1. builds the server (`cargo build --locked`),
2. downloads the files of [data/sources.json](../data/sources.json) to `.data/downloads` and refuses any whose hash
   differs,
3. builds the reference databases,
4. builds the web app (`pnpm install --frozen-lockfile`; install scripts of packages stay off).

The finished files are in `.data/resources`, the programs in `server/target`. Run the script again after an update of
the source or when you have installed an engine; what is done already is skipped. To remove everything, delete `.data`,
`server/target`, `web/node_modules`, `web/dist` and `web/public/fonts`.

| | Full | `--minimal` |
| --- | --- | --- |
| Download | about 680 MB, plus packages | a few MB, plus packages |
| Analysis | Maia 3, and Stockfish, Maia 1, Lc0 (as far as installed) | Stockfish, if installed |
| Reference databases | both | none; the explorer shows your games and Lichess Masters |

One difference to the other ways: JetBrains Mono, used for small headings, is left out, so your system's monospaced
font takes its place.
