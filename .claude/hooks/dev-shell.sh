#!/usr/bin/env bash
# SessionStart hook: puts the Nix development shell into every Bash command of Claude, so that `claude` can be started
# without `nix develop`. Its output becomes context for Claude. It never blocks a session: without Nix it only says so.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -n "${CLAUDE_ENV_FILE:-}" ] || exit 0
if [ -n "${LUCENA_TEST_STOCKFISH:-}" ]; then
  echo "Claude was started inside the Nix development shell; its tools are used as they are."
  exit 0
fi

for dir in /nix/var/nix/profiles/default/bin /run/current-system/sw/bin "$HOME/.nix-profile/bin"; do
  if ! command -v nix >/dev/null 2>&1 && [ -x "$dir/nix" ]; then PATH="$PATH:$dir"; fi
done
if ! command -v nix >/dev/null 2>&1; then
  echo "Nix was not found. Tools have to be installed as in docs/install.md, or install Nix: docs/development/setup.md."
  exit 0
fi
nix=(nix --extra-experimental-features "nix-command flakes" --no-warn-dirty)

# The full shell only if its data is there already. Building it takes minutes and must not hold up the first session.
shell=default
"${nix[@]}" path-info .#broadcasts .#lichess .#engines .#openings .#fonts >/dev/null 2>&1 || shell=tools

# Only variables that the shell adds or changes, without those that belong to this one process. The environment before
# comes through the pipe, because it can hold secrets of the user that should not end up in a file.
# shellcheck disable=SC2016 # JavaScript
print_changes='
const before = new Set(require("node:fs").readFileSync(0, "utf8").split("\0"));
const own = /^(PWD|OLDPWD|SHLVL|_|HOME|USER|SHELL|TERM|TE?MP(DIR)?|NIX_BUILD_TOP|IN_NIX_SHELL|NIX_LOG_FD|NIX_BUILD_CORES)$/;
const recipe = /^(name|out|outputs|builder|system|stdenv|shellHook|phases|buildPhase|preferLocalBuild|strictDeps|do[A-Z].*|.*[iI]nputs|.*Flags|patches|__.*)$/;
for (const [name, value] of Object.entries(process.env)) {
  if (!value || own.test(name) || recipe.test(name) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || before.has(`${name}=${value}`)) continue;
  console.log(`export ${name}=\x27${value.replaceAll("\x27", "\x27\\\x27\x27")}\x27`);
}'

if changes=$(env -0 | "${nix[@]}" develop ".#$shell" --command node -e "$print_changes" 2>/dev/null) && [ -n "$changes" ]; then
  printf '%s\n' "$changes" >>"$CLAUDE_ENV_FILE"
  echo "The Nix development shell (.#$shell) is active in every Bash command: cargo, clippy, node, pnpm, stockfish, lc0."
  echo "LUCENA_DATA_DIR is ${LUCENA_DEV_DATA_DIR:-.data/dev in the project folder}, not the folder with the user's own games."
  if [ "$shell" = tools ]; then
    echo "Engine networks or reference databases are missing or older than the source, so LUCENA_ENGINES and LUCENA_REFERENCES are not set."
    echo "'nix build --no-link .#default' brings them up to date and downloads only what is missing (at most 680 MB); a new session then has them."
  fi
else
  echo "The Nix development shell could not be loaded. Run 'nix develop .#tools --command true' to see why."
fi
exit 0
