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
| Rust tests                | `wasm/`       | `cargo test --workspace`                                | 10 to 20 s      |
| Clippy                    | `wasm/`       | `cargo clippy --workspace --all-targets -- -D warnings` | half a minute   |
| Formatting                | `wasm/`       | `cargo fmt --all`                                       | seconds         |
| Build of the WebAssembly  | project       | `wasm/build.sh`                                         | a few minutes   |
| Type check                | `web/`        | `pnpm typecheck`                                        | 10 s            |
| Unit tests                | `web/`        | `pnpm test`                                             | 10 s            |
| Scripts                   | project       | `node --test scripts/*.test.mjs`                        | seconds         |
| All build checks          | project       | `nix flake check`                                       | 2 minutes       |
| Browser tests             | project       | `nix run .#e2e`                                         | 30 s, built     |
| Advisories and licences   | project       | `nix run .#audit`                                       | seconds, online |

After a change, `nix flake check` and `nix run .#e2e` first build the program again, which takes a few minutes; without
a change they take seconds. On a busy machine the unit tests inside a Nix build can fail with "Timeout waiting for
worker to respond". Run it again when the machine is quieter.

## What to run after which change

| Changed                                   | Run                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `wasm/`                                   | fmt, clippy, `cargo test --workspace`, then `wasm/build.sh`                         |
| `web/`                                    | `pnpm typecheck`, `pnpm test`                                                       |
| Anything visible                          | also `nix run .#e2e`                                                                |
| `wasm/core/src/store.rs`, a table         | Rust tests including the [upgrade](recipes.md#change-the-database-schema)           |
| Lockfiles, `Cargo.toml`, `package.json`   | `nix run .#audit`, [`pnpmDeps.hash`](recipes.md#update-hashes)                      |
| Scripts, `nix/`, `data/`                  | `node --test scripts/*.test.mjs`, `nix flake check`                                 |
| `supabase/`, `web/src/cloud/`, `wasm/src/sync/` | [the tests of the synchronisation](cloud.md#tests)                            |
| What the documentation shows              | [the pictures](#pictures-of-the-documentation)                                      |
| Before every commit                       | `nix flake check` at the end                                                        |

## Rust tests

The same code runs natively here, not as WebAssembly: that is faster, and the engine is a real Stockfish. What only exists
in the browser ([`browser.rs`](../../wasm/src/browser.rs), the worker) is covered by the browser tests. The tests sit in
`mod tests` at the end of the module they test, those of the synchronisation in
[`sync/tests.rs`](../../wasm/src/sync/tests.rs). Run one by name:

```sh
cargo test -p lucena-core transpositions     # crates: lucena, lucena-core
```

After a change to code with `cfg(target_arch = "wasm32")` also check it for the browser, as `nix flake check` does:
`cargo clippy -p lucena --lib --target wasm32-unknown-unknown -- -D warnings`.

Some tests need Stockfish and **pass without doing anything** if `LUCENA_TEST_STOCKFISH`, its path, is not set.
`nix develop` sets it.

A test in [`wasm/core/src/chess.rs`](../../wasm/core/src/chess.rs):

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

Useful helpers: `temp_dir` for a database of your own (in `wasm/core` behind the `test-util` feature) and `client()`
in the tests of [`api.rs`](../../wasm/src/api.rs), which sends requests through the real router.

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
[`panels/engine.test.tsx`](../../web/src/panels/engine.test.tsx), which replaces the engine and the storage.

[`lib/i18n.test.ts`](../../web/src/lib/i18n.test.ts) checks that all languages are complete.

## Type check

`pnpm typecheck` covers `src`, the browser tests, the picture scripts and the configuration files
([`tsconfig.json`](../../web/tsconfig.json)).

## `nix flake check`

It builds these checks of [`flake.nix`](../../flake.nix), for the system you are on:

| Check             | What it does                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `wasm`            | Builds the WebAssembly of the page                                                              |
| `tests`           | `cargo test --workspace` with Stockfish                                                         |
| `web`             | Type check, production build and unit tests                                                     |
| `lint`            | `cargo fmt --check` and clippy with warnings as errors, natively and for the browser            |
| `scripts`         | shellcheck, a syntax check of the `.mjs` files and the tests of the file host                   |
| `versions`        | `lucena`, `lucena-core` and `web` have the same version                                         |

It does **not** run the browser tests or the audit.

## Browser tests

[`web/e2e/`](../../web/e2e) drives the real program with Playwright and Chromium, outside the build sandbox. Every test
starts the file host on a free port ([`app.ts`](../../web/e2e/app.ts)) with a fresh browser profile, so your games are not
touched. The program is `.#slim`, without reference databases. A test fails on any error in the browser console.

Lc0 and Maia run on a graphics processor that Chromium imitates (`swiftshader`), which is slow. For their real speed and for
other graphics processors look at them in a browser of your own.

```sh
nix run .#e2e
nix run .#e2e -- --grep "own browser window"          # one test, by part of its name
nix run .#e2e -- --output "$PWD/test-results"         # keep traces of failures
```

Arguments after `--` go to `playwright test`. The tests run in a temporary folder that is removed afterwards, so
without `--output` the traces are gone.

`LUCENA_BIN` names another program to test; its environment variables are passed on. `nix run .#e2e` still builds
`.#slim` first, even then. For a quick round while you write a test, build the page yourself and let the slim program
serve it. In the `nix develop` shell, from the project folder:

```sh
slim=$(nix build --no-link --print-out-paths .#slim)/bin/lucena-studio-slim      # once
wasm/build.sh --dev                                                              # after changes in wasm/
cd web && pnpm install --frozen-lockfile && pnpm build
env -u LUCENA_SITE_DATA LUCENA_BIN="$slim" LUCENA_WEB_DIR="$PWD/dist" pnpm e2e
env -u LUCENA_SITE_DATA LUCENA_BIN="$slim" LUCENA_WEB_DIR="$PWD/dist" pnpm e2e --grep "own page"
```

`LUCENA_SITE_DATA` has to go, because the shell sets it to the data with the reference databases, and every test would
download them. Traces of failures stay in `web/test-results/`.

In a test, `app` is a page on a fresh program, with the tour of the first start already closed; `url` is its address. `api` asks the storage of a page directly.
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

`test`, `expect`, `api` and `openLayout` come from `./app`. Use invented names or well-known players, never real private data.

`@playwright/test` must match `playwright-driver` of the pinned nixpkgs.

### Other browsers

The tests run in Chromium only. Storage, several tabs and backup have also been tried in the Firefox and WebKit of
Playwright, Lc0 and Maia have not. After a change to `web/src/backend/` try these three by hand in Firefox and Safari too.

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

## Audit

```sh
nix run .#audit
```

`cargo deny check` (advisories, licences, sources, see [`deny.toml`](../../wasm/deny.toml)) and `pnpm audit`. It needs
the network. A new finding can appear without any change to the project.
