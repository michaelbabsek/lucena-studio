# Working on Lucena Trainer

## Layout

| Path                  | Content                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| `server/core/`        | `lucena-core`: chess helpers, PGN, SQLite storage, and the `lucena-index` builder    |
| `server/src/`         | axum server: `api.rs` (router, errors), `engine.rs` (UCI), one module per feature    |
| `web/src/panels/`     | One file per window kind; `types.ts` is the contract, `registry.ts` the list         |
| `web/src/workspace/`  | Docking, menu bar, layouts, session                                                  |
| `web/src/lib/`        | State, game tree, server and online access, translations                             |
| `web/src/locales/`    | `en/` and `de/`, one JSON file per area                                              |
| `web/e2e/`            | Playwright tests against the real program                                            |
| `nix/`                | Data downloads and reference databases, fonts, web build                             |

## Rules for changes

- **Dependencies** are pinned exactly (`=x.y.z` in Cargo, no ranges in npm), with lockfiles committed. A release must
  be at least 7 days old (`web/pnpm-workspace.yaml` enforces this for npm; check crates and the nixpkgs revision by
  hand). No install scripts, no git or tarball dependencies. Run `nix run .#audit` afterwards and record new sources
  and licences in `THIRD_PARTY.md`; `server/deny.toml` lists the allowed crate licences.
- **Before a commit:** in `server/` `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo test --workspace`; in `web/` `pnpm typecheck` and `pnpm test`; then `nix flake check`, and `nix run .#e2e`
  for visible changes.
- **Translations stay complete.** Every visible text goes through `t("area.key")`; `en` and `de` have the same keys
  and placeholders (`lib/i18n.test.ts` checks it). German addresses the user with "du".
- **Colours are not tuned by eye.** The `--data-*` colours in `styles.css` were computed to stay apart in light and
  dark mode, also with colour vision deficiency. Recompute and verify if one has to change. Status is never shown by
  colour alone.
- **Brand:** the wordmark in `brand/logo.tsx` is traced from the club's artwork. Do not redraw or restyle it.
- **The server listens on 127.0.0.1 only.** It has no login. Keep the Host/Origin check and the content security
  policy; a new external host needs a reason, a user action that triggers it, and an entry in the README.
- **Engine commands** come from the engine definition file, never from the browser.
- **SQL** uses bound values only. No `unwrap` outside tests; `unsafe` is forbidden.
- **Windows** use no portal popups (menu, dialog, tooltip), because a window may live in its own browser window:
  use native `<select>`, `title` or expand inside the window.

## Database migrations

The schema of the user database is in `server/core/src/store.rs`, versioned with `PRAGMA user_version`. To change
it, raise the version and add a step in `Store::open` that upgrades an existing database; a new database must end up
identical. Never drop user data, and test the upgrade from the previous version. The program refuses databases newer
than itself. Additional tables of a feature can use `CREATE TABLE IF NOT EXISTS ... STRICT` in its module. The
reference databases share the schema and are rebuilt by Nix when `server/core` changes.

## Add a window

1. Add the name to `PanelKind` in `panels/types.ts`, and to `LINKED` if the window follows a board.
2. Write `panels/<name>.tsx` (a component taking `PanelProps`, built from `panels/shared.tsx`). State that should
   survive a restart goes into `params.options` through `update`.
3. Register it in `panels/registry.ts` (`panels`, and `addable` for the "Add window" menu).
4. Add `workspace.kind.<name>` to both `workspace.json` files. Texts of the window go into `locales/en/<name>.json`
   and `locales/de/<name>.json`; import the English file in `lib/i18n.ts`.
5. If it needs the server: a module in `server/src/` with `routes()`, merged in `api.rs`.
6. Optionally place it in a layout in `workspace/templates.ts`.

## Add a data source

Add the download with its hash in `nix/data.nix`, build a database with `reference { id, name, files, minElo,
maxPly }`, expose it in `flake.nix` and add it to `references` there. Source, licence and changes made to the data go
into `THIRD_PARTY.md`.

## Add an engine

Add an entry to `engines` in `nix/data.nix` (fields as in the README). Network files are fetched with a hash. Record
the licence of engine and network in `THIRD_PARTY.md`. A new `family` also needs a `--data-*` colour, verified as
described above.

## Update hashes

- **`pnpmDeps.hash`** (after any change to `web/pnpm-lock.yaml`): set `hash = "";` in `nix/web.nix`, run
  `nix build --no-link .#web`, and copy the hash reported as `got:`.
- **Broadcast months:** add the month to `broadcastMonths` in `nix/data.nix`. Take the SHA-256 from
  <https://database.lichess.org/broadcast/sha256sums.txt> and convert it with
  `nix hash convert --hash-algo sha256 --to sri <hex>`. Lichess sometimes regenerates old months; the same list has
  the new hash. When the year changes, update the database name, the README and `THIRD_PARTY.md`.
- **Playwright:** `@playwright/test` must match `playwright-driver` of the pinned nixpkgs.
