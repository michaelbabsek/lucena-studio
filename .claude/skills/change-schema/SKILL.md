---
name: change-schema
description: Change the SQLite schema of Lucena Trainer safely, with a migration that keeps the user's games. Use it for every change to a table, column or index in server/core/src/store.rs or in the tables of a server module.
---

# Change the database schema

The database holds games that exist nowhere else. A mistake here is the only one users cannot undo.

1. Read `docs/development/data.md` and the section "Change the database schema" in `docs/development/recipes.md`.
2. **Is it necessary?** An additional table of one feature can use `CREATE TABLE IF NOT EXISTS … STRICT` in its module
   and needs no new version.
3. Otherwise raise the version in `server/core/src/store.rs` and add a step at the end of `migrate`. Leave `SCHEMA` and
   earlier steps alone: new databases run all steps too, which keeps them identical to upgraded ones.
4. Never drop or rewrite user data. If a step cannot keep something, stop and ask the user.
5. Test the upgrade from the previous version with rows in every affected table, and compare the schema of an upgraded
   with that of a new database. The existing migration test shows how.
6. A higher version locks out older programs. Try it only with `.data/dev` or a temporary folder, never with the
   user's data folder (`~/Library/Application Support/Lucena Trainer`, on Linux `~/.local/share/lucena-trainer`).
7. A change in `server/core` rebuilds the reference databases in Nix; run `nix build --no-link .#default` to see that it
   works.
8. Note the new version in `CHANGELOG.md` ("Unreleased") and in `docs/development/data.md`, then run the skill `verify`.
