# Working on Lucena Studio

**Lucena Studio is a web application only.** There is no desktop app, no installer and no disk image, and none is to be
added. Everything has to work in the browser on every system. Engines belong in the browser, in `web/src/engines/`
(WebAssembly and WebGPU in workers), not in new programs on the server.

## Layout

| Path                  | Content                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| `server/core/`        | `lucena-core`: chess helpers, PGN, SQLite storage, and the `lucena-index` builder    |
| `server/maia3/`       | `maia3-uci`: runs the Maia 3 networks, a separate program under AGPL-3.0             |
| `server/src/`         | axum server: `api.rs` (router, errors), `engine.rs` (UCI), one module per feature    |
| `web/src/panels/`     | One file per window kind; `types.ts` is the contract, `registry.ts` the list         |
| `web/src/workspace/`  | Docking, menu bar, layouts, session, the bar at the left and its file explorer        |
| `web/src/engines/`    | Engines that run in the browser, each in a worker                                    |
| `web/src/lib/`        | State, game tree, server and online access, translations                             |
| `web/src/locales/`    | `en/` and `de/`, one JSON file per area                                              |
| `web/e2e/`            | Playwright tests against the real program                                            |
| `web/screenshots/`    | Takes the pictures of the documentation (`docs/images/`)                             |
| `data/`               | Pinned downloads and the engine list, read by Nix and by `scripts/data.mjs`          |
| `scripts/`            | Build, start and develop without Nix                                                 |
| `docs/`               | Guide (`guide/`), developer documentation (`development/`), index in `README.md`     |
| `.claude/`            | Skills, permissions and the hook that loads the development shell                    |
| `nix/`                | Data and reference databases, fonts, web build, Lc0 with Metal                       |

## Work on it

- `nix run .#dev` starts server and web app from the source (<http://127.0.0.1:5173>), `nix develop` is a shell with
  all tools. In Claude Code a hook has loaded that shell already; call `cargo` and `pnpm` directly.
- **Never use the user's own data folder for a development build.** The shell sets `LUCENA_DATA_DIR` to `.data/dev`.
- Nix only sees files that git knows: `git add` new files before `nix build` or `nix run`.
- Read the page for your area first: [architecture](docs/development/architecture.md),
  [server and API](docs/development/server.md), [database and downloads](docs/development/data.md),
  [web app](docs/development/web.md), [testing](docs/development/testing.md).
- Follow the [recipes](docs/development/recipes.md) to add a window, a route, a text, a data source or an engine, to
  change the schema, and to update hashes and dependencies.
- Commit, push, publish or open pull requests only when the user asks for it. Work on a branch, not on `main`
  ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Rules for changes

- **Dependencies** are pinned exactly (`=x.y.z` in Cargo, no ranges in npm), with lockfiles committed. A release must
  be at least 7 days old (`web/pnpm-workspace.yaml` enforces this for npm; check crates and the nixpkgs revision by
  hand). No install scripts, no git or tarball dependencies. Run `nix run .#audit` afterwards and record new sources
  and licences in `THIRD_PARTY.md`; `server/deny.toml` lists the allowed crate licences.
- **Before a commit:** in `server/` `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo test --workspace`; in `web/` `pnpm typecheck` and `pnpm test`; then `nix flake check`, and `nix run .#e2e`
  for visible changes.
- **Both ways stay equal.** What Nix builds, `scripts/` builds as well. Downloads and engines belong in `data/`, not
  in Nix or script code. The scripts name missing tools and never install anything.
- **Translations stay complete.** Every visible text goes through `t("area.key")`; `en` and `de` have the same keys
  and placeholders (`lib/i18n.test.ts` checks it). German addresses the user with "du".
- **Colours are not tuned by eye.** The `--data-*` colours in `styles.css` were computed to stay apart in light and
  dark mode, also with colour vision deficiency. Recompute and verify if one has to change. Status is never shown by
  colour alone.
- **Brand:** the wordmark in `brand/logo.tsx` is traced from the club's artwork. Do not redraw or restyle it.
- **The server listens on 127.0.0.1 only.** It has no login. Keep the Host/Origin check and the content security
  policy; a new external host needs a reason, a user action that triggers it, and an entry in the README.
- **Documentation belongs to the change:** guide, developer pages, `CHANGELOG.md` under "Unreleased", and pictures with
  `nix run .#screenshots`. Tests and pictures use invented names or well-known players, never real private data.
- **Engine commands** come from the engine definition file, never from the browser.
- **SQL** uses bound values only. No `unwrap` outside tests; `unsafe` is forbidden.
- **Windows** use no portal popups (menu, dialog, tooltip), because a window may live in its own browser window:
  use native `<select>`, `title` or expand inside the window.
- **Versions** follow Semantic Versioning (`docs/releasing.md`). Every release has an entry in `CHANGELOG.md` and a tag
  `v<version>`; a published version is never changed.

## How the interface works

Keep to these rules, so that every window behaves the same:

- **One way to open something:** `openGame`, `openPgn`, `openPosition` and `newGame` in `lib/actions.ts` put it on the
  current board. They never replace unsaved moves and never touch a game against an engine. Do not call `boards.load`
  for this. A player is opened with `openPlayer` in `panels/player-open.ts` only.
- **Boards as tabs of one place share the windows around them;** whichever board is in front, those windows follow it
  (`boardInFront` in `workspace/dock.ts`). Boards side by side keep their own windows, and only then numbers appear.
- **The program does not know who the user is.** Every list shows White and Black with the winner highlighted. Only a
  player somebody asks for, by a filter or by looking them up, is a point of view (W, D, L; `Filter.player`, `who`)
- **One word for one thing:** "Repertoire" (a PGN tree, `book` in the code), "My games", folder (the user's), database (public ones), save, "Moves played".
- **Supplied layouts** are in `workspace/templates.ts`. When they change, follow the recipe: raising `VERSION`
  in `workspace/session.ts` alone does nothing. Layouts the user has saved stay as they are.

## Database

The schema of the user database is in `server/core/src/store.rs`, versioned with `PRAGMA user_version`. Never drop user
data. A change needs a new version, an upgrade step, a test of the upgrade from the previous version, and a new database
must end up identical. The program refuses databases newer than itself. The recipe is in
[recipes.md](docs/development/recipes.md).
