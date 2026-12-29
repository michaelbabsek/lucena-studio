#!/usr/bin/env bash
# Runs the app from the source, with hot reload. `nix run .#dev` calls it with all data; without Nix it uses what
# scripts/setup.sh has prepared. Ctrl-C ends it.
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

if [ "$#" -gt 0 ]; then
  cat <<'TEXT'
usage: scripts/dev.sh

  LUCENA_DEV_PORT   port (default 5173). The browser keeps games and settings separately for each port, so the
                    program on port 7327 and its games are not touched.
  LUCENA_SITE_DATA  folder with engines.json, networks, openings and references
TEXT
  case "$1" in -h | --help) exit 0 ;; *) exit 2 ;; esac
fi

need node "brew install node" "Node.js 24.2 or later, see https://nodejs.org/en/download"
need pnpm "brew install pnpm" "pnpm 11, see https://pnpm.io/installation"
need_wasm_tools
stop_if_missing

port=${LUCENA_DEV_PORT:-5173}
export LUCENA_DEV_PORT="$port"
export LUCENA_SITE_DATA="${LUCENA_SITE_DATA:-$resources}"
if [ ! -f "$LUCENA_SITE_DATA/engines.json" ]; then
  echo "There is no data in $LUCENA_SITE_DATA, so engines, opening names and reference databases are missing." >&2
  echo "Run scripts/setup.sh first, or scripts/setup.sh --minimal for a quick start." >&2
fi

(cd "$root/web" && pnpm install --frozen-lockfile)
if [ -n "${LUCENA_FONTS:-}" ]; then
  mkdir -p "$root/web/public/fonts"
  cp -f "$LUCENA_FONTS"/* "$root/web/public/fonts/"
  chmod u+w "$root/web/public/fonts"/*
fi

mark=$(mktemp)
"$root/wasm/build.sh" --dev

watch=
vite=
stop() {
  trap - EXIT INT TERM HUP
  for program in $vite $watch; do kill "$program" 2>/dev/null || true; done
  wait
  rm -f "$mark"
}
trap stop EXIT
trap 'stop; exit 0' INT TERM HUP

# Builds the WebAssembly again when something in wasm/ is newer than the last attempt.
while sleep 1; do
  changed=$(find "$root/wasm" -name target -prune -o -type f -newer "$mark" -print -quit)
  if [ -n "$changed" ]; then
    touch "$mark"
    echo "Changed: ${changed#"$root/"}"
    "$root/wasm/build.sh" --dev || echo "The page keeps the last version that could be built." >&2
  fi
done &
watch=$!

echo
echo "Web app with hot reload: http://127.0.0.1:$port"
echo
cd "$root/web"
# In the background, so that the trap runs at once and ends both.
node node_modules/vite/bin/vite.js &
vite=$!
wait "$vite"
