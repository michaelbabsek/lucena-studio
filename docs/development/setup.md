# Set up for development

From nothing to the first change. You need a Mac with Apple Silicon or Linux, a current browser, and access to the repository on GitHub.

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
git clone git@github.com:michaelbabsek/lucena-trainer.git
cd lucena-trainer
nix run . -- --open
```

The first start downloads about 680 MB of games and engine networks, compiles the program and builds two databases.
Later starts take a moment. If it fails, see
[When `nix run` fails](../install.md#when-nix-run-fails).

## 3. Change something

```sh
nix run .#dev
```

Open <http://127.0.0.1:5173>, change a text in `web/src/locales/en/workspace.json`, and see it appear. After a change in
`wasm/` the WebAssembly is built again and the page reloads; compiler errors are in the terminal, and the page keeps the
last version that could be built.

For single commands there is a shell with all tools:

```sh
nix develop
cd wasm && cargo test --workspace
cd ../web && pnpm typecheck && pnpm test
```

| Shell | Content |
| ----- | ------- |
| `nix develop` | tools, networks, opening names, fonts and both reference databases, as in the finished program |
| `nix develop .#tools` | only the tools, ready-made from the binary cache; enough to build and to run most tests |

## 4. Check and commit

```sh
git add -A                 # Nix only sees files that git knows
nix flake check
nix run .#e2e              # after visible changes
```

[Testing](testing.md) says what each check does, [CONTRIBUTING.md](../../CONTRIBUTING.md) how changes get to `main`.

## Your games are safe

A development build may upgrade the database, and older programs then refuse it. Games and settings are in the browser,
separately for each port, so the development build on port 5173 has its own and never touches those on port 7327.

- To start afresh, delete the site data of `127.0.0.1:5173` in the browser, or take another port:
  `LUCENA_DEV_PORT=5180 nix run .#dev`.
- To try something with real games, choose **File → Save a backup of everything** where they are, and **Restore a backup…**
  in the development build.
- `nix run .` in the project folder is the finished program on port 7327. For a test give it another port:
  `nix run . -- --port 0`.

## Variables

| Variable | Used by | Default |
| -------- | ------- | ------- |
| `LUCENA_DEV_PORT` | `nix run .#dev`, `scripts/dev.sh`, `pnpm dev` | 5173 |
| `LUCENA_SITE_DATA` | the same, and the program | `.data/resources`; the full shell sets the data built by Nix |
| `LUCENA_BIN` | `nix run .#e2e`, `nix run .#screenshots` | the program built by Nix |
| `LUCENA_FONTS` | `scripts/dev.sh` | fonts built by Nix, in the full shell |
| `LUCENA_TEST_STOCKFISH` | Rust tests with a real engine | set in both shells; without it these tests are skipped |

For the WebAssembly both shells also set the C compiler and linker ([`nix/wasm-env.nix`](../../nix/wasm-env.nix)); without Nix
[`scripts/common.sh`](../../scripts/common.sh) looks for them.

Those of the program itself are in [configuration.md](../configuration.md#environment-variables).

## Editor

Start the editor from the shell (`nix develop --command code .`), then rust-analyzer and TypeScript find their tools.
With [direnv](https://direnv.net) a file `.envrc` with the line `use flake` loads the shell when you enter the folder;
it is a matter of taste and therefore not part of the repository.
