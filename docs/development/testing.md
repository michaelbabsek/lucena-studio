# Testing

All checks of the project, when to run which, and how to write a test. The rules for commits are in
[AGENTS.md](../../AGENTS.md#rules-for-changes). Commands assume `nix develop` (see [setup.md](setup.md)).

**Nix only sees files that git knows.** `git add` a new file before `nix build`, `nix run` or `nix flake check`, or
Nix builds without it and fails, or silently checks less than you think.

## Overview

The durations are orders of magnitude from one Apple Silicon Mac with the Nix store already filled. A first run builds
and downloads much more, and a busy machine can take several times as long.

| Check                     | Where         | Command                                                 | Takes about     |
| ------------------------- | ------------- | ------------------------------------------------------- | --------------- |
| Rust tests                | `server/`     | `cargo test --workspace`                                | 10 to 20 s      |
| Clippy                    | `server/`     | `cargo clippy --workspace --all-targets -- -D warnings` | half a minute   |
| Formatting                | `server/`     | `cargo fmt --all`                                       | seconds         |
| Type check                | `web/`        | `pnpm typecheck`                                        | 10 s            |
| Unit tests                | `web/`        | `pnpm test`                                             | 10 s            |
| All build checks          | project       | `nix flake check`                                       | 2 minutes       |
| Browser tests             | project       | `nix run .#e2e`                                         | 30 s, built     |
| Mac app and installer     | project, Mac  | `nix run .#mac-checks`                                  | 1.5 minutes     |
| Advisories and licences   | project       | `nix run .#audit`                                       | seconds, online |

After a change, `nix flake check` and `nix run .#e2e` first build the program again, which takes a few minutes; without
a change they take seconds. On a busy machine the unit tests inside a Nix build can fail with "Timeout waiting for
worker to respond". Run it again when the machine is quieter.

## What to run after which change

| Changed                                   | Run                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `server/`                                 | fmt, clippy, `cargo test --workspace`                                               |
| `web/`                                    | `pnpm typecheck`, `pnpm test`                                                       |
| Anything visible                          | also `nix run .#e2e`                                                                |
| `server/core/src/store.rs`, a table       | Rust tests including the [upgrade](recipes.md#change-the-database-schema)           |
| `desktop/`, `nix/macos.nix`               | `nix run .#mac-checks` and the [self test of the app](#self-test-of-the-mac-app)    |
| Lockfiles, `Cargo.toml`, `package.json`   | `nix run .#audit`, [`pnpmDeps.hash`](recipes.md#update-hashes)                      |
| Scripts, `nix/`, `data/`                  | `nix flake check`                                                                   |
| What the documentation shows              | [the pictures](#pictures-of-the-documentation)                                      |
| Before every commit                       | `nix flake check` at the end                                                        |

## Rust tests

The tests sit in `mod tests` at the end of the module they test.
[`server/tests/desktop.rs`](../../server/tests/desktop.rs) starts the real program as a child process. Run one by name:

```sh
cargo test -p lucena-core transpositions     # crates: lucena, lucena-core, maia3-uci
```

Some tests need something from outside and **pass without doing anything** if it is missing:

- `LUCENA_TEST_STOCKFISH`, the path of Stockfish. `nix develop` sets it.
- `LUCENA_TEST_MAIA3`, the folder with the Maia 3 networks, compares results with the published code. Only the Nix
  build of `maia3` sets it.

A test in [`server/core/src/chess.rs`](../../server/core/src/chess.rs):

```rust
#[test]
fn transpositions_share_a_key() {
    let play = |line: &str| {
        let mut pos = Chess::default();
        for san in line.split(' ') {
            let m = san.parse::<shakmaty::san::San>().unwrap().to_move(&pos).unwrap();
            pos.play_unchecked(m);
        }
        key(&pos)
    };
    assert_eq!(play("d4 Nf6 c4 e6"), play("c4 e6 d4 Nf6"));
    assert_ne!(play("d4 Nf6 c4 e6"), play("d4 Nf6 c4 g6"));
}
```

Useful helpers: `temp_dir` for a database of your own (in `server/core` behind the `test-util` feature) and `client()`
in the tests of [`api.rs`](../../server/src/api.rs), which sends requests through the real router.

## Unit tests of the web app

Vitest with jsdom. The files are `*.test.ts` or `*.test.tsx` beside the code
([`vite.config.ts`](../../web/vite.config.ts)). Most logic of a window lives in a file without React, so that it can be
tested directly.

```sh
pnpm test state              # files whose path contains "state"
pnpm test -t "removes a hint"
```

From [`lib/state.test.ts`](../../web/src/lib/state.test.ts):

```ts
import { expect, it } from "vitest";
import { boards, state } from "./state";

it("removes a hint without touching the others", () => {
  const hint = { fen: "f", uci: "e2e4", family: "lc0", cp: 1, mate: null };
  boards.hint(1, "a", hint);
  boards.hint(1, "b", hint);
  boards.hint(1, "a", null);
  expect(Object.keys(state.get().hints[1]!)).toEqual(["b"]);
});
```

Stores are global and keep their content between the tests of one file. For a component, see
[`panels/engine.test.tsx`](../../web/src/panels/engine.test.tsx), which replaces `WebSocket` and `fetch`.

[`lib/i18n.test.ts`](../../web/src/lib/i18n.test.ts) checks that all languages are complete.

## Type check

`pnpm typecheck` covers `src`, the browser tests, the picture scripts and the configuration files
([`tsconfig.json`](../../web/tsconfig.json)).

## `nix flake check`

It builds these checks of [`flake.nix`](../../flake.nix), for the system you are on:

| Check             | What it does                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `server`          | Builds the server and runs `cargo test --workspace` with Stockfish                              |
| `maia3`           | Builds `maia3-uci` and tests it against the real networks                                       |
| `web`             | Type check, production build and unit tests                                                     |
| `lint`            | `cargo fmt --check` and clippy with warnings as errors                                          |
| `scripts`         | shellcheck for the shell scripts, a syntax check of `data.mjs` and of the Python in `desktop/`  |
| `versions`        | Server, core, maia3 and web have the same version                                               |
| `bundle`          | macOS: `check_bundle.py` on the app and on the public app                                       |
| `self-test-builds`| macOS: the native shell compiles with the self test                                             |
| `module`          | macOS: the nix-darwin module evaluates and calls the installer only when enabled                |

It does **not** run the browser tests, Apple's `codesign` and `hdiutil`, or the audit.

## Browser tests

[`web/e2e/`](../../web/e2e) drives the real program with Playwright and Chromium, outside the build sandbox. Every test
starts its own program on a free port with an empty data folder ([`app.ts`](../../web/e2e/app.ts)), so your games are
not touched. The program is `.#slim`, without reference databases. A test fails on any error in the browser console.

```sh
nix run .#e2e
nix run .#e2e -- --grep "own browser window"          # one test, by part of its name
nix run .#e2e -- --output "$PWD/test-results"         # keep traces of failures
```

Arguments after `--` go to `playwright test`. The tests run in a temporary folder that is removed afterwards, so
without `--output` the traces are gone.

`LUCENA_BIN` names another program to test; its environment variables are passed on. `nix run .#e2e` still builds
`.#slim` first, even then. For a quick round while you write a test, build with cargo and Vite and call Playwright
yourself. In the `nix develop` shell, from the project folder:

```sh
(cd web && pnpm install --frozen-lockfile && pnpm build) && (cd server && cargo build)
cd web
LUCENA_BIN=$PWD/../server/target/debug/lucena LUCENA_WEB_DIR=$PWD/dist LUCENA_REFERENCES= pnpm e2e
LUCENA_BIN=$PWD/../server/target/debug/lucena LUCENA_WEB_DIR=$PWD/dist LUCENA_REFERENCES= pnpm e2e --grep "own page"
```

The full shell provides engines and opening names, the empty `LUCENA_REFERENCES` leaves out the databases, as `.#slim`
does. Traces of failures stay in `web/test-results/`.

In a test, `app` is a page on a fresh program, with the tour of the first start already closed; `url` is its address.
Find things by role and name, as a user does. From
[`workspace.spec.ts`](../../web/e2e/workspace.spec.ts):

```ts
test("moves a window into its own browser window and back", async ({ app, context }) => {
  await openLayout(app, "Play");
  const opened = context.waitForEvent("page");
  await app.getByRole("button", { name: "Open in its own window" }).first().click();
  const popout = await opened;
  await expect(popout.locator("cg-board")).toBeVisible();
  await expect(popout.locator("html")).toHaveAttribute("lang", "en");
  await popout.close();
  await expect(app.locator("cg-board").first()).toBeVisible();
});
```

`test`, `expect` and `openLayout` come from `./app`. Use invented names or well-known players, never real private data.

`@playwright/test` must match `playwright-driver` of the pinned nixpkgs.

## Pictures of the documentation

```sh
nix run .#screenshots                  # all pictures
nix run .#screenshots -- --grep NAME   # some of them
```

It runs [`web/screenshots/`](../../web/screenshots) with
[`playwright.screenshots.config.ts`](../../web/playwright.screenshots.config.ts) against the full program with its
reference databases, one at a time, compresses the pictures and copies them to `docs/images/`. Run it in the project
folder. [`helpers.ts`](../../web/screenshots/helpers.ts) sets up a known state with invented games and lets a picture
fail if the page asks anything outside this machine. It is not a test of behaviour, but it breaks when the interface
changes. Look at the pictures before you commit them.

## Mac app and installer

```sh
nix run .#mac-checks
```

Builds the app, the public app and both disk images, checks signature, contents and images with Apple's tools
([`check_bundle.py`](../../desktop/macos/check_bundle.py)), and runs the installer of the nix-darwin module in a
temporary folder ([`check-installer.sh`](../../nix/check-installer.sh)).

## Self test of the Mac app

It drives the real windows. **Run it in a virtual machine** or on a Mac you do not need at that moment: it opens
windows, uses the clipboard and the normal data folder. The commands are in
[releasing.md](../releasing.md#test-the-window). The test is
[`SelfTest.m`](../../desktop/macos/tests/SelfTest.m).

## Audit

```sh
nix run .#audit
```

`cargo deny check` (advisories, licences, sources, see [`deny.toml`](../../server/deny.toml)) and `pnpm audit`. It needs
the network. A new finding can appear without any change to the project.
