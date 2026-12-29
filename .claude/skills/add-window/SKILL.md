---
name: add-window
description: Add a new window (panel) to the workspace of Lucena Studio, or extend one, including the route in `wasm/`, translations, layout, tests and documentation. Use it when a feature needs its own place in the interface.
---

# Add a window

1. **Clarify first:** Does an existing window cover this with an option or a tab? Does the new one follow a board
   (`LINKED`) or work on the database? Which state should survive a restart?
2. Read `docs/development/recipes.md`, section "Add a window", and `docs/development/web.md`. As a model take a window
   of similar size: `web/src/panels/levels.tsx` (follows a board, asks the storage) or `web/src/panels/events.tsx`
   (database, several views).
3. Follow the recipe. Put logic into a file without React (`<name>-logic.ts`) with a test beside it, as the other
   windows do. If it needs data, write the route with a Rust test first.
4. Easy to miss:
   - no portal popups (menu, dialog, tooltip): the window may live in a browser window of its own
   - every text through `t("…")`, in `en` and `de`, German with "du"
   - open games and positions only through `lib/actions.ts`
   - colours only from the variables in `styles.css`, and never colour alone for a status
   - empty, loading and error states, and keyboard use
   - a changed supplied layout needs the recipe "Change a supplied layout"; raising `VERSION` alone does nothing
5. Look at it with the skill `run-app`: light and dark, German, narrow, and detached into its own window.
6. Describe it in `docs/guide/` with a picture (skill `update-docs`), add it to `CHANGELOG.md` under "Unreleased", then
   run the skill `verify`.
