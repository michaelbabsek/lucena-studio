#!/usr/bin/env bash
# Runs server and web app from the source, with hot reload for the web app. `nix run .#dev` calls it with all data;
# without Nix it uses what scripts/setup.sh has prepared. Ctrl-C ends both.
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

if [ "$#" -gt 0 ]; then
  cat <<'TEXT'
usage: scripts/dev.sh

  LUCENA_DEV_PORT     port of the web app (default 5173)
  LUCENA_SERVER_PORT  port of the server (default 7337, so that an installed program can keep running)
  LUCENA_DEV_DATA_DIR folder for games and settings (default .data/dev, never your own games)
TEXT
  case "$1" in -h | --help) exit 0 ;; *) exit 2 ;; esac
fi

need cargo "brew install rust" "rustup, see https://rust-lang.org/tools/install"
need node "brew install node" "Node.js 24 or later, see https://nodejs.org/en/download"
need pnpm "brew install pnpm" "pnpm 11, see https://pnpm.io/installation"
need curl "part of macOS" "for example: sudo apt install curl"
stop_if_missing

web_port=${LUCENA_DEV_PORT:-5173}
server_port=${LUCENA_SERVER_PORT:-7337}
export LUCENA_DEV_PORT="$web_port"
export LUCENA_BACKEND="http://127.0.0.1:$server_port"
# Not LUCENA_DATA_DIR of the user: that is where their own games are.
export LUCENA_DATA_DIR="${LUCENA_DEV_DATA_DIR:-$root/.data/dev}"
if [ -z "${LUCENA_ENGINES:-}" ] && [ -d "$resources" ]; then
  export LUCENA_RESOURCES="${LUCENA_RESOURCES:-$resources}"
fi

if curl -s -o /dev/null "$LUCENA_BACKEND/api/health"; then
  echo "Port $server_port is in use, perhaps by an earlier run. End that program, or set LUCENA_SERVER_PORT." >&2
  exit 1
fi

(cd "$root/web" && pnpm install --frozen-lockfile)
if [ -n "${LUCENA_FONTS:-}" ]; then
  mkdir -p "$root/web/public/fonts"
  cp -f "$LUCENA_FONTS"/* "$root/web/public/fonts/"
  chmod u+w "$root/web/public/fonts"/*
fi
(cd "$root/server" && cargo build)

server=
vite=
stop() {
  trap - EXIT INT TERM HUP
  for program in $vite $server; do kill "$program" 2>/dev/null || true; done
  wait
}
trap stop EXIT
trap 'stop; exit 0' INT TERM HUP
"$root/server/target/debug/lucena" --port "$server_port" &
server=$!
until curl -sf -o /dev/null "$LUCENA_BACKEND/api/health"; do
  if ! kill -0 "$server" 2>/dev/null; then
    echo "The server did not start, see above." >&2
    exit 1
  fi
  sleep 0.2
done

echo
echo "Web app with hot reload: http://127.0.0.1:$web_port"
echo "Games and settings of this run: $LUCENA_DATA_DIR"
echo "After changes to the server, stop with Ctrl-C and start again."
echo
cd "$root/web"
# In the background, so that the trap runs at once and ends both.
node node_modules/vite/bin/vite.js &
vite=$!
wait "$vite"
