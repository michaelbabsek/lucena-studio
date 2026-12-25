# Recipes

Step by step, for the changes that come up most. Commands run in `nix develop` (see [setup.md](setup.md)). Which checks
to run afterwards is in [testing.md](testing.md). Nix only sees files that git knows: `git add` new files before you
call `nix build`, `nix run` or `nix flake check`.

- [Add a window](#add-a-window)
- [Add an API route](#add-an-api-route)
- [Add a text and its translation](#add-a-text-and-its-translation)
- [Change the database schema](#change-the-database-schema)
- [Add a data source](#add-a-data-source)
- [Update the broadcast months](#update-the-broadcast-months)
- [Add an engine](#add-an-engine)
- [Update a dependency](#update-a-dependency)
- [Update hashes](#update-hashes)
- [Change a supplied layout](#change-a-supplied-layout)

## Add a window

Background: [web.md](web.md#windows-and-docking). Good models are
[`levels.tsx`](../../web/src/panels/levels.tsx) (follows a board, asks the server) and
[`events.tsx`](../../web/src/panels/events.tsx) (database, several views). The example below is a window that lists the
tags of the game on a board.

1. Add the name to `PanelKind` in [`panels/types.ts`](../../web/src/panels/types.ts), and to `LINKED` there if the
   window follows a board.

2. Write `panels/<name>.tsx`, a component taking `PanelProps`, built from
   [`panels/shared.tsx`](../../web/src/panels/shared.tsx). State that should survive a restart goes into
   `params.options` through `update`. This is `panels/tags.tsx`:

   ```tsx
   import { header } from "@/lib/game";
   import { useI18n } from "@/lib/i18n";
   import { boards, useBoard } from "@/lib/state";
   import { BoardSelect, Message, Panel, Toolbar } from "./shared";
   import type { PanelProps } from "./types";

   /** The PGN tags of the game on the linked board. */
   export default function TagsPanel({ params, update }: PanelProps) {
     const { t } = useI18n();
     const id = params.board ?? 1;
     const { tree } = useBoard(id);
     const names = Object.keys(tree.headers).filter((name) => header(tree, name));
     return (
       <Panel>
         <Toolbar>
           <BoardSelect
             value={id}
             onChange={(board) => {
               boards.create(board);
               update({ board });
             }}
           />
         </Toolbar>
         {names.length ? (
           <dl className="min-h-0 flex-1 overflow-auto p-2.5">
             {names.map((name) => (
               <div key={name} className="flex gap-2">
                 <dt className="heading w-28 shrink-0">{name}</dt>
                 <dd>{header(tree, name)}</dd>
               </div>
             ))}
           </dl>
         ) : (
           <Message>{t("tags.empty")}</Message>
         )}
       </Panel>
     );
   }
   ```

3. Register it in [`panels/registry.ts`](../../web/src/panels/registry.ts): in `panels`, and in `addable` for the
   "Add window" menu and the command palette.

4. Add `workspace.kind.<name>` to both `workspace.json` files. Texts of the window go into `locales/en/<name>.json`
   and `locales/de/<name>.json`.

5. Import the English file in [`lib/i18n.ts`](../../web/src/lib/i18n.ts) and spread it into `en`. Without this the
   program shows the text, but `pnpm typecheck` rejects the key.

6. If it needs the server: [a module with `routes()`](#add-an-api-route), merged in `api.rs`.

7. Optionally place it in a layout ([Change a supplied layout](#change-a-supplied-layout)).

8. In `web/`: `pnpm typecheck && pnpm test`. Then open it with `nix run .#dev`.

What the checks do **not** notice, so look yourself:

| Forgotten                      | What happens                                                |
| ------------------------------ | ----------------------------------------------------------- |
| `workspace.kind.<name>`        | The key itself appears as the title and in the menu         |
| Entry in `addable`             | The window cannot be added from the menu                    |
| Entry in `LINKED`              | A window opened from the menu is not given the active board |

Keep in mind: no portal popups, open games only through `lib/actions.ts`, and never colour alone for a status
([web.md](web.md#how-the-interface-works)).

## Add an API route

Each feature has a module in [`server/src/`](../../server/src). Models:
[`atlas.rs`](../../server/src/atlas.rs) (one `GET`), [`report.rs`](../../server/src/report.rs) (`POST` and a
WebSocket). How errors and blocking work are handled is in [server.md](server.md#blocking-work).

1. Write the module, here `server/src/count.rs`:

   ```rust
   //! How many games a database holds.

   use axum::{
       Json, Router,
       extract::{Query, State},
       response::IntoResponse,
       routing::get,
   };
   use serde::Deserialize;

   use crate::api::{App, Reply, blocking};

   pub fn routes() -> Router<App> {
       Router::new().route("/count", get(count))
   }

   #[derive(Deserialize)]
   #[serde(deny_unknown_fields)]
   struct CountQuery {
       source: String,
   }

   async fn count(State(app): State<App>, Query(q): Query<CountQuery>) -> Reply<impl IntoResponse> {
       let store = app.store(&q.source)?;
       let games = blocking(move || {
           store.read(|c| Ok(c.query_row("SELECT count(*) FROM game", [], |r| r.get::<_, i64>(0))?))
       })
       .await?;
       Ok(Json(games))
   }
   ```

2. Add `mod count;` to [`main.rs`](../../server/src/main.rs) and `.merge(crate::count::routes())` to `App::router` in
   [`api.rs`](../../server/src/api.rs). The path becomes `/api/count`.

3. Test it in the `tests` module of `api.rs`, which has a `client()` that runs the real router:

   ```rust
   #[tokio::test]
   async fn counts_games() {
       let c = client();
       assert!(c.get("/api/count?source=mine").await.as_i64().unwrap() > 0);
   }
   ```

4. Call it from the web app: in [`lib/api.ts`](../../web/src/lib/api.ts), or in a file beside the window that uses it
   (like [`training-api.ts`](../../web/src/panels/training-api.ts)). Load with `useRemote` and put `revision` into the
   key if the answer depends on stored games.

5. Add the route to the [API reference](server.md#api-reference), then `cargo fmt --all`, `cargo clippy` and
   `cargo test --workspace`.

Rules: SQL with bound values only, no `unwrap` outside tests, internals of an error go to the log and not into the
reply. Writes go through `Store::write`. Engine commands never come from the browser. The server stays on 127.0.0.1
behind the Host and Origin check.

## Add a text and its translation

1. Add `"area.name": "Text"` to `web/src/locales/en/<area>.json` and the same key to
   `web/src/locales/de/<area>.json`. Placeholders are `{name}` and must be the same in both. German uses "du".
2. A new file also has to be imported in [`lib/i18n.ts`](../../web/src/lib/i18n.ts).
3. Use it with `t("area.name", { name })` from `useI18n()`, or `text(...)` outside components.
4. `pnpm typecheck && pnpm test`. [`i18n.test.ts`](../../web/src/lib/i18n.test.ts) compares keys and placeholders.

Every visible text goes through this. Reuse the existing word for the same thing: "My games", folder, database, save,
"Moves played". Some keys are built at run time (``t(`workspace.kind.${kind}` as Key)``); the type check cannot see
whether they exist. The menus of the Mac app have their own strings in `desktop/macos/*.lproj`, checked by
`check_bundle.py`.

A new language is a new folder beside `en/` with all files; its `common.language` is the name in the menu.

## Change the database schema

Background: [data.md](data.md#migrations). The schema of the user database is in
[`server/core/src/store.rs`](../../server/core/src/store.rs), versioned with `PRAGMA user_version`. **Never drop user
data.** The program refuses databases newer than itself, so a new version also locks out older programs.

First decide whether you need a new version at all. Additional tables of one feature can use
`CREATE TABLE IF NOT EXISTS ... STRICT` in its module, as `TABLES` in
[`training.rs`](../../server/src/training.rs) does.

For a change of the shared schema, here from version 2 to 3:

1. Raise `VERSION` in `store.rs`.
2. Add a step at the end of `migrate`, which `Store::open` runs inside one transaction. Do not edit `SCHEMA` or an
   earlier step: new databases run all steps too, so that old and new ones end up identical.

   ```rust
   if version < 3 {
       conn.execute_batch("ALTER TABLE collection ADD COLUMN note TEXT NOT NULL DEFAULT '';")?;
   }
   ```

3. Update the existing tests. Three places know the current version:

   | Test | Change |
   | ---- | ------ |
   | `a_database_of_version_1_is_upgraded_to_the_same_as_a_new_one` (`store.rs`) | expected version |
   | `..._and_newer_databases_are_refused` (`store.rs`) | the "newer" `user_version` |
   | `the_demo_folder_of_older_databases_is_recognised` (`server/src/api.rs`) | also undo your step, see below |

   The last one turns a new database back into version 1. Without, for this example,
   `ALTER TABLE collection DROP COLUMN note;` in its `back` statement it fails with "duplicate column name".

4. Test the upgrade from the previous version with rows in every affected table. Build the old database from `SCHEMA`
   and the statements of the earlier steps, set `user_version`, call `Store::open` and check that the data are still
   there. The version 1 test also shows how to compare the whole schema with that of a new database; extend it.
5. `cargo test --workspace` (both crates have a test that depends on the version).
6. The reference databases share the schema and are opened only with the exact version. Nix rebuilds them when
   `server/core` changes, and `scripts/data.mjs` does too. Check with `nix build --no-link .#default`.
7. Note the new version in [`CHANGELOG.md`](../../CHANGELOG.md) under "Unreleased" and in [data.md](data.md).

Try it only with `.data/dev` or a temporary folder, never with your own data folder.

## Add a data source

A data source is a read-only reference database built from PGN downloads. Models: `broadcasts` and `lichess` in
[`data/sources.json`](../../data/sources.json).

1. Add an entry with `id`, `name`, `minElo`, `maxPly` and its `files` (`url`, `hash`) to `references`. The files are
   zstd-compressed PGN. Hashes are SRI, see [Update hashes](#update-hashes). `scripts/data.mjs` builds every entry
   without further changes.
2. Expose it in [`flake.nix`](../../flake.nix): `inherit (data.references) ...` in the packages.
3. Add its `.sqlite` file there to `references` of the `default` package and of `macos`, and to `LUCENA_REFERENCES` of
   the `default` development shell.
4. If the session hook should require it for the full shell, add it to the `path-info` line of
   [`.claude/hooks/dev-shell.sh`](../../.claude/hooks/dev-shell.sh).
5. In the web app, give the `id` two letters in [`ui/chip.tsx`](../../web/src/ui/chip.tsx) and a colour:
   `--data-<id>` and `--data-<id>-ink` in `styles.css` (computed, not tuned by eye), or an entry in `COLOURS` of
   `chip.tsx` that reuses one. [`explorer-table.tsx`](../../web/src/panels/explorer-table.tsx) has its own `COLOURS`.
6. Source, licence and the changes made to the data go into [`THIRD_PARTY.md`](../../THIRD_PARTY.md). Add the size to
   [Data in the package](../configuration.md#data-in-the-package).
7. `nix build --no-link .#default`.

The `id` becomes the file name and is how the server and the web app refer to the database. The web app uses
`broadcasts` as its standard reference in several windows, so do not rename it.

## Update the broadcast months

1. Add the month to the `files` of `broadcasts` in [`data/sources.json`](../../data/sources.json).
2. Take the SHA-256 from <https://database.lichess.org/broadcast/sha256sums.txt> and convert it:

   ```sh
   nix hash convert --hash-algo sha256 --to sri <hex>
   ```

3. Update the months and sizes in [Data in the package](../configuration.md#data-in-the-package), and the months in
   `THIRD_PARTY.md` and [data.md](data.md).
4. When the year changes, update the database `name`, the README, [configuration.md](../configuration.md) and
   `THIRD_PARTY.md`. The `id` stays.
5. `nix build --no-link .#broadcasts`.

Lichess sometimes regenerates old months; the same list has the new hash. Take it over only if the list names it.

## Add an engine

1. Add an entry to [`data/engines.json`](../../data/engines.json). The fields are described in
   [configuration](../configuration.md#your-own-engines) and [data.md](data.md#dataenginesjson). To try an engine
   without changing the project, point `LUCENA_ENGINES` at your own file.
2. `{stockfish}`, `{lc0}`, `{maia3}` and `{networks}` are filled in by [`nix/data.nix`](../../nix/data.nix),
   [`scripts/data.mjs`](../../scripts/data.mjs) and [`desktop/macos/bundle.py`](../../desktop/macos/bundle.py). A new
   program needs its place in all three. `data.mjs` leaves out every entry whose `command` is not a placeholder it
   knows.
3. A new program also has to be handed to `bundle.py` by [`nix/macos.nix`](../../nix/macos.nix) and
   [`scripts/make-dmg.sh`](../../scripts/make-dmg.sh), and listed in `PROGRAMS` of
   [`check_bundle.py`](../../desktop/macos/check_bundle.py), which accepts no unknown program in the app.
4. Network files go to `networks` in [`data/sources.json`](../../data/sources.json), with their hashes.
5. Record the licence of engine and network in [`THIRD_PARTY.md`](../../THIRD_PARTY.md). Without a clear licence, stop
   and ask.
6. A new `family` also needs a `--data-<family>` and `--data-<family>-ink` colour in `styles.css`, verified as
   described in [web.md](web.md#colours-and-accessibility), and two letters in
   [`ui/chip.tsx`](../../web/src/ui/chip.tsx), without which no chip appears.
7. `nix build --no-link .#default`, and on a Mac `nix run .#mac-checks`.
8. Leave the development shell and enter it again (in Claude Code: start a new session). It has set `LUCENA_ENGINES`,
   `LUCENA_OPENINGS` and `LUCENA_REFERENCES` to the old files, and `nix run .` respects these variables.

Game report and training use the search engine of the family `stockfish`.

## Update a dependency

Rules: versions are exact (`=x.y.z` in Cargo, no ranges in npm), lockfiles are committed, and **a release must be at
least 7 days old**. No install scripts, no git or tarball dependencies. Before adding a new one, check the exact name in
the registry and look it up on <https://osv.dev>.

### npm

1. See the release dates: `pnpm view <name> time --json`.
2. In `web/`: `pnpm add <name>@<version>` (`-D` for build and test tools).
   [`pnpm-workspace.yaml`](../../web/pnpm-workspace.yaml) refuses releases younger than 7 days, also transitive ones,
   and saves without a range.
3. Update [`pnpmDeps.hash`](#update-hashes).
4. `pnpm typecheck && pnpm test`, then `nix run .#audit` and `nix flake check`.
5. A new package or licence goes into [`THIRD_PARTY.md`](../../THIRD_PARTY.md).

`@playwright/test` must match `playwright-driver` of the pinned nixpkgs; do not update it on its own.

### Cargo

1. Check the release date on <https://crates.io>. Nothing enforces the 7 days here.
2. Change the version (`=x.y.z`) in `server/Cargo.toml` (`[dependencies]` or `[workspace.dependencies]`) or in the
   crate's own file.
3. In `server/`: `cargo update -p <name> --precise <x.y.z>`. Read the diff of `Cargo.lock` and check the age of every
   transitive crate that changed, too.
4. `cargo test --workspace`, then `nix run .#audit`. [`deny.toml`](../../server/deny.toml) lists the allowed licences.
5. A new crate or licence goes into `THIRD_PARTY.md`. Nix reads `Cargo.lock` directly; there is no hash to update.

### nixpkgs

The revision is pinned in the input URL of `flake.nix` and must be at least 7 days old; check it by hand. It brings the
compilers, the engines and the Playwright browsers. After changing it, update `@playwright/test` to match, the engine
versions in `THIRD_PARTY.md`, and run all checks including `nix run .#e2e`.

## Update hashes

- **`pnpmDeps.hash`** (after any change to `web/pnpm-lock.yaml`): set `hash = "";` in
  [`nix/web.nix`](../../nix/web.nix), run `nix build --no-link .#web`, and copy the hash reported as `got:`. Emptying
  it matters: with the old hash Nix may reuse the old packages from its store.
- **Downloads in `data/sources.json`:** `nix hash convert --hash-algo sha256 --to sri <hex>` converts a published
  SHA-256. A mismatch for a file that is not a Lichess month is a warning: find out why before you change the hash.
- **Broadcast months:** see [Update the broadcast months](#update-the-broadcast-months).
- **Playwright:** `@playwright/test` must match `playwright-driver` of the pinned nixpkgs.

## Change a supplied layout

The layouts of a new installation are built in [`workspace/templates.ts`](../../web/src/workspace/templates.ts). Each
entry adds windows with `add(params, { to, side, w, h, quiet })`; `w` and `h` are shares of the workspace, `quiet` adds
a tab without bringing it forward. A new template also needs a `TemplateId` and a `workspace.<name>` text.

1. Change the template.
2. See it in the program with a fresh data folder, which starts with the supplied layouts:
   `LUCENA_DEV_DATA_DIR=$(mktemp -d) nix run .#dev`. In a used folder the layout menu has "Restore the original
   arrangement" for supplied layouts that you saved or changed.
3. Raise `VERSION` in [`workspace/session.ts`](../../web/src/workspace/session.ts).
4. Decide what existing users get. `VERSION` alone does nothing: a layout that was ever on screen is restored from its
   `working` state. To rebuild the layouts a user never saved, add a condition in `load()` like the one for version 2:

   ```ts
   if (version < 4 && l.template && !l.saved) return { id: l.id, name: l.name, template: l.template };
   ```

   Here 4 stands for the new `VERSION`. Layouts the user has saved do not match the condition and stay as they are.

5. The browser test "sets the strength of Maia ..." in
   [`workspace.spec.ts`](../../web/e2e/workspace.spec.ts) writes `"version":3` into its expectation of the saved
   workspace; change it with `VERSION`.
6. `pnpm typecheck && pnpm test`, `nix run .#e2e`, and new pictures for the documentation
   ([testing.md](testing.md#pictures-of-the-documentation)).
