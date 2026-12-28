# Set up for development

From nothing to the first change. You need a Mac with Apple Silicon or Linux, and access to the repository on GitHub.

## 1. Nix

If `nix --version` prints nothing, install [Nix](https://nixos.org/download/). The project uses flakes. If a command
answers `experimental Nix feature 'nix-command' is disabled`, switch them on once:

```sh
mkdir -p ~/.config/nix
echo "experimental-features = nix-command flakes" >> ~/.config/nix/nix.conf
```

Everything else, from the compiler to the test browser, comes from the flake. Without Nix, install the tools named in
the [README](../../README.md#2-without-nix) and use the scripts; both ways are kept equal.

## 2. Clone and start

```sh
git clone git@github.com:chrisbabsek/lucena-trainer.git
cd lucena-trainer
nix run . -- --open
```

The first start downloads about 680 MB of games and engine networks, compiles the program and builds two databases.
Later starts take a moment. Program, tools and data need about 6 GB in the Nix store. If it fails, see
[When `nix run` fails](../install.md#when-nix-run-fails).

## 3. Change something

```sh
nix run .#dev
```

This starts the server from `server/` and the web app from `web/`. Open <http://127.0.0.1:5173>, change a text in
`web/src/locales/en/workspace.json`, and see it appear. After changes to the server, stop with Ctrl-C and start again.

For single commands there is a shell with all tools:

```sh
nix develop
cd server && cargo test --workspace
cd ../web && pnpm typecheck && pnpm test
```

| Shell | Content |
| ----- | ------- |
| `nix develop` | tools, engines, networks, opening names and both reference databases, as in the finished program |
| `nix develop .#tools` | only the tools, ready-made from the binary cache; enough to build and to run most tests |

## 4. Check and commit

```sh
git add -A                 # Nix only sees files that git knows
nix flake check
nix run .#e2e              # after visible changes
```

[Testing](testing.md) says what each check does, [CONTRIBUTING.md](../../CONTRIBUTING.md) how changes get to `main`.

## Your games are safe

A development build may upgrade the database, and older programs then refuse it. Therefore the development shell and
`nix run .#dev` use `.data/dev` in the project folder. Delete that folder to start afresh. Inside `nix develop` this
also holds for `nix run .`. To try something with real games, copy your data folder and point `LUCENA_DEV_DATA_DIR`
to the copy. A `LUCENA_DATA_DIR` of your own is ignored here on purpose.

## Variables

| Variable | Used by | Default |
| -------- | ------- | ------- |
| `LUCENA_DEV_PORT` | `nix run .#dev`, `pnpm dev` | 5173 |
| `LUCENA_SERVER_PORT` | `nix run .#dev` | 7337, so that an installed program can keep running on 7327 |
| `LUCENA_BACKEND` | `pnpm dev` | `http://127.0.0.1:7327`; `nix run .#dev` sets its own server |
| `LUCENA_DEV_DATA_DIR` | development shell, `nix run .#dev` | `.data/dev`; the shell sets `LUCENA_DATA_DIR` to it |
| `LUCENA_BIN` | `nix run .#e2e`, `nix run .#screenshots` | the program built by Nix |
| `LUCENA_FONTS` | `scripts/dev.sh` | fonts built by Nix |
| `LUCENA_TEST_STOCKFISH`, `LUCENA_TEST_MAIA3` | Rust tests with real engines | without them these tests are skipped |

Those of the program itself are in [configuration.md](../configuration.md#environment-variables).

## Editor

Start the editor from the shell (`nix develop --command code .`), then rust-analyzer and TypeScript find their tools.
With [direnv](https://direnv.net) a file `.envrc` with the line `use flake` loads the shell when you enter the folder;
it is a matter of taste and therefore not part of the repository.
