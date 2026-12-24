# Working on Lucena Trainer

## Layout

| Path                  | Content                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| `server/core/`        | `lucena-core`: chess helpers, PGN, SQLite storage, and the `lucena-index` builder    |
| `server/maia3/`       | `maia3-uci`: runs the Maia 3 networks, a separate program under AGPL-3.0             |
| `server/src/`         | axum server: `api.rs` (router, errors), `engine.rs` (UCI), one module per feature    |
| `web/src/panels/`     | One file per window kind; `types.ts` is the contract, `registry.ts` the list         |
| `web/src/workspace/`  | Docking, menu bar, layouts, session, and the file explorer beside the windows        |
| `web/src/lib/`        | State, game tree, server and online access, translations                             |
| `web/src/locales/`    | `en/` and `de/`, one JSON file per area                                              |
| `web/e2e/`            | Playwright tests against the real program                                            |
| `data/`               | Pinned downloads and the engine list, read by Nix and by `scripts/data.mjs`          |
| `desktop/macos/`      | Native shell (Objective-C), bundle and disk image tools, self test                   |
| `scripts/`            | Build and start without Nix                                                          |
| `nix/`                | Data and reference databases, fonts, web build, Mac app, nix-darwin module           |

## Rules for changes

- **Dependencies** are pinned exactly (`=x.y.z` in Cargo, no ranges in npm), with lockfiles committed. A release must
  be at least 7 days old (`web/pnpm-workspace.yaml` enforces this for npm; check crates and the nixpkgs revision by
  hand). No install scripts, no git or tarball dependencies. Run `nix run .#audit` afterwards and record new sources
  and licences in `THIRD_PARTY.md`; `server/deny.toml` lists the allowed crate licences.
- **Before a commit:** in `server/` `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo test --workspace`; in `web/` `pnpm typecheck` and `pnpm test`; then `nix flake check`, and `nix run .#e2e`
  for visible changes. After changes to `desktop/` or `nix/macos.nix` also `nix run .#mac-checks` and the self test of
  the app, in a virtual machine (`docs/releasing.md`).
- **Both ways stay equal.** What Nix builds, `scripts/` builds as well. Downloads and engines belong in `data/`, not
  in Nix or script code. The scripts name missing tools and never install anything.
- **Translations stay complete.** Every visible text goes through `t("area.key")`; `en` and `de` have the same keys
  and placeholders (`lib/i18n.test.ts` checks it, `check_bundle.py` does for the menus of the Mac app). German
  addresses the user with "du".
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
- **Versions** follow Semantic Versioning (`docs/releasing.md`). Every release has an entry in `CHANGELOG.md`, a tag
  `v<version>` and the disk image; a published version is never changed.

## How the interface works

Keep to these rules, so that every window behaves the same:

- **One way to open something:** `openGame`, `openPgn`, `openPosition` and `newGame` in `lib/actions.ts` put it on the
  current board. They never replace unsaved moves and never touch a game against an engine. Do not call `boards.load`
  for this.
- **Boards as tabs of one place share the windows around them;** whichever board is in front, those windows follow it
  (`boardInFront` in `workspace/dock.ts`). Boards side by side keep their own windows, and only then numbers appear.
- **The user's names** come from `lib/me.ts` only. The user's own games are shown as "me against someone"
  (`panels/games-view.tsx`), and `Filter.me` tells the server whose side is meant.
- **One word for one thing:** "My games", folder (the user's), database (public ones), save, "Moves played".
- **Supplied layouts** are in `workspace/templates.ts`. Raise `VERSION` in `workspace/session.ts` when they change;
  layouts the user has saved stay as they are.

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

Add an entry with `id`, `name`, `minElo`, `maxPly` and its files with hashes to `references` in `data/sources.json`.
Expose it in `flake.nix` and add it there to `references` of the default package and of `macos`. Source, licence and
changes made to the data go into `THIRD_PARTY.md`.

## Add an engine

Add an entry to `data/engines.json` (fields as in the README). `{stockfish}`, `{lc0}`, `{maia3}` and `{networks}` are filled in
by `nix/data.nix`, `scripts/data.mjs` and `desktop/macos/bundle.py`; a new program needs its place in all three.
Network files go to `networks` in `data/sources.json`. Record
the licence of engine and network in `THIRD_PARTY.md`. A new `family` also needs a `--data-*` colour, verified as
described above.

## Update hashes

- **`pnpmDeps.hash`** (after any change to `web/pnpm-lock.yaml`): set `hash = "";` in `nix/web.nix`, run
  `nix build --no-link .#web`, and copy the hash reported as `got:`.
- **Broadcast months:** add the month to the files of `broadcasts` in `data/sources.json`. Take the SHA-256 from
  <https://database.lichess.org/broadcast/sha256sums.txt> and convert it with
  `nix hash convert --hash-algo sha256 --to sri <hex>`. Lichess sometimes regenerates old months; the same list has
  the new hash. When the year changes, update the database name, the README and `THIRD_PARTY.md`.
- **Playwright:** `@playwright/test` must match `playwright-driver` of the pinned nixpkgs.
