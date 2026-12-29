# Working with Claude Code

The repository is prepared for [Claude Code](https://code.claude.com/docs). Run `claude` in the project folder and
accept the question whether you trust it; only then do the shared settings apply.

## What happens at the start

1. Claude reads `CLAUDE.md`, which consists of [AGENTS.md](../../AGENTS.md): structure, rules, ways of the interface.
2. A hook ([.claude/hooks/dev-shell.sh](../../.claude/hooks/dev-shell.sh)) loads the Nix development shell. Every
   command of Claude then has Rust, Node.js, pnpm, the tools for WebAssembly, Stockfish and the test browser, without
   `nix develop`. The very
   first start waits for the download of these tools, for ten minutes at most; `nix develop .#tools --command true`
   beforehand avoids that. If you ran `nix run .` before, networks and databases are there as well.
3. Usual commands for building and testing need no confirmation ([.claude/settings.json](../../.claude/settings.json)).
   Commits, pushes and releases still ask. Tests and builds run code of the project, so read what others changed
   before you let Claude build it.

Claude looks at the program in a headless browser that starts empty, so it does not touch your games.

## Skills

Claude picks them by itself when a task fits; you can also type them.

| Skill | For |
| ----- | --- |
| `/run-app` | start the app from the source, look at it in a headless browser, find errors |
| `/verify` | the checks that fit the change, before every commit |
| `/add-window` | a new window from the idea to the documentation |
| `/change-schema` | database changes with a safe upgrade |
| `/update-data` | new months of games, hashes, engines, data sources |
| `/update-docs` | documentation and pictures |
| `/release` | a new version; runs only when you type it |

They are short and refer to [recipes.md](recipes.md), so people and Claude follow the same steps. If a recipe turns out
to be wrong, correct the recipe.

## Good ways to ask

- "Show me how the opening explorer gets its numbers, from the click to the SQL."
- "Add a window that lists my longest winning streaks. Plan it first."
- "The Game Review is slow for games with 200 moves. Measure where the time goes, then suggest something."
- "Take the pictures again and update the guide for what we changed today."

For bigger changes ask for a plan first, let Claude work on a branch, and have a look at the picture it takes of the
result.

## Your own settings

Personal additions belong into `.claude/settings.local.json` and `~/.claude/CLAUDE.md`. If you start Claude inside
`nix develop`, the hook does nothing and Claude uses that shell.
