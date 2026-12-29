# Contributing

Start with [docs/development/setup.md](docs/development/setup.md). The rules for code, dependencies, translations and
security are in [AGENTS.md](AGENTS.md); they hold for people and for coding agents.

## From an idea to `main`

1. For something bigger, open an issue first and describe the goal. That avoids work in different directions.
2. Create a branch from the current `main`: `git switch -c explorer-by-colour`.
3. Keep a change to one topic. Add a test, both translations and the documentation that belongs to it.
4. Note what users notice in [CHANGELOG.md](CHANGELOG.md) under "Unreleased".
5. Run the checks. There is no automatic check on GitHub, so what you do not run, nobody runs:

   ```sh
   nix flake check
   nix run .#e2e              # after visible changes
   ```

6. Push the branch and open a pull request. Say what changes for the user, how you checked it, and add a picture for
   visible changes.

## Commits

One sentence in the imperative that says what the commit does for the program, without a prefix, for example "Open
games from a file explorer and show them from the user's side". Details go below an empty line. No generated
attribution lines.

## Never commit

Real games of private people, databases and backups, account names, keys, the file `.env`, or pictures of your own workspace. Tests and pictures use
invented names or well-known players.
