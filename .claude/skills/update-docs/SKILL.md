---
name: update-docs
description: Keep README, guide, developer documentation and pictures of Lucena Studio in line with the program. Use it after a change that users or developers notice, and to take the pictures in docs/images again.
---

# Update the documentation

| Change | Page |
| ------ | ---- |
| a window, a menu, a behaviour | the page in `docs/guide/`, and the feature list of `README.md` if it is new |
| an option, an environment variable, where data lives | `docs/configuration.md` |
| installation, requirements, sizes | `README.md` and `docs/install.md` |
| routes, modules, background work of `wasm/` | `docs/development/backend.md` |
| tables, downloads | `docs/development/data.md` |
| state, docking, engines, translations, colours | `docs/development/web.md` |
| account, synchronisation | `docs/guide/account.md`, `docs/development/cloud.md` |
| a rule everybody has to follow | `AGENTS.md` (short) |
| anything users notice | `CHANGELOG.md`, "Unreleased" |

- Say each thing once and link to it. Check every number, name and command against the code or by running it.
- Plain, short sentences in British English, names of buttons and windows exactly as in `web/src/locales/en/`.
- **Pictures** come from `web/screenshots/guide.shot.ts` and never from the user's screen or data:

  ```sh
  nix run .#screenshots                       # all
  nix run .#screenshots -- --grep "atlas"     # some
  ```

  Open every new picture with Read before you keep it: no empty windows, no error messages, no real names of private
  people. Discard pictures that changed without a reason (`git diff --stat docs/images`), they only make the
  repository bigger.
- Check that relative links and pictures exist, then run the skill `verify`.
