---
name: update-data
description: Update the pinned downloads of Lucena Studio - Lichess broadcast months, reference databases, engine networks, engines. Use it for a new month of games, a hash mismatch ("specified … got …"), a 429 or 404 of a download, or a new data source or engine.
---

# Update pinned data

Read the matching section of `docs/development/recipes.md` ("Update the broadcast months", "Add a data source", "Add an
engine") and `docs/development/data.md`.

- `data/engines.json` is served as it is; `network` names a file of `data/sources.json`.
- `data/sources.json` and `data/engines.json` serve Nix **and** `scripts/`. Never put a URL or hash anywhere else.
- **New month:** take the SHA-256 from <https://database.lichess.org/broadcast/sha256sums.txt> and convert it with
  `nix hash convert --hash-algo sha256 --to sri <hex>`. When the year changes, change the database name, the README and
  `THIRD_PARTY.md` too.
- **Hash mismatch of a Lichess file:** Lichess regenerates old months now and then. Compare with the list above. Only if
  it names the new hash, take it over. For any other file a mismatch is a warning: find out why before changing it.
- **429 from Lichess:** more than five connections from one address. `nix/data.nix` therefore fetches one file after the
  other; keep it that way. Wait a minute and start again.
- **Licence:** source, licence and changes go into `THIRD_PARTY.md`. Without a clear licence ask the user first.

Afterwards build it with Nix (`nix build --no-link .#default`) and check the script way with `node scripts/data.mjs`
after `scripts/setup.sh`. Then run the skill `verify`.
