---
name: release
description: Publish a new version of Lucena Studio with changelog and tag, following docs/releasing.md.
disable-model-invocation: true
---

# Release a version

Follow `docs/releasing.md` step by step. The user starts this skill, but still confirms each step that others see.

1. Choose the version by the table in `docs/releasing.md` and explain the choice in one sentence. Compare with the last
   tag: `git log --oneline "$(git describe --tags --abbrev=0)"..HEAD`.
2. Set it in `server/Cargo.toml`, `server/core/Cargo.toml`, `server/maia3/Cargo.toml` and `web/package.json`, then run
   `cargo check` in `server/` for the lockfile.
3. Turn "Unreleased" in `CHANGELOG.md` into the version with today's date, written for users.
4. Run the skill `verify` completely, including `nix run .#e2e` and `nix run .#audit`.
5. Show the user the diff, the notes and the exact commands for commit, tag, push and `gh release create`. Run them only
   after a clear yes. A published version is never changed; a mistake gets a new patch version.
