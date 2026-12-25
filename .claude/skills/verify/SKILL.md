---
name: verify
description: Run the checks of Lucena Trainer that fit the current change. Use it before every commit, before opening a pull request, and whenever the user asks whether everything still works.
---

# Verify a change

Look at `git status --short` and `git diff --stat HEAD`, then run what applies. Independent checks can run in parallel.
New files must be staged (`git add`), otherwise Nix does not see them.

| Changed | Run |
| ------- | --- |
| `server/` | in `server/`: `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` |
| `web/` | in `web/`: `pnpm typecheck`, `pnpm test` |
| anything visible | the skill `run-app`, then `nix run .#e2e` |
| `server/core/src/store.rs`, a table | the skill `change-schema` |
| `desktop/`, `nix/macos.nix` | `nix run .#mac-checks`; the self test of the app needs a virtual machine, see `docs/releasing.md` |
| `*.lock`, `pnpm-lock.yaml`, `Cargo.toml`, `package.json` | `nix run .#audit`, and `pnpmDeps.hash` as in `docs/development/recipes.md` |
| a window, a text or a layout shown in the documentation | the skill `update-docs` |
| **always, at the end** | `nix flake check` |

Then review the diff once yourself: no `unwrap` outside tests, bound values in SQL, texts in both languages, no new
host in the content security policy without an entry in the README, no personal data in tests or pictures.

Report which checks ran and their result. Name checks that did not run and why. Never switch a check off, skip a hook
or loosen a rule to get a green result.
