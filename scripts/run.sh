#!/usr/bin/env bash
# Starts the program built by scripts/setup.sh. Takes the options of the program, see --help.
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

if [ ! -f "$resources/web/index.html" ] && [ -z "${LUCENA_WEB_DIR:-}" ]; then
  echo "Not built yet. Run scripts/setup.sh first, or scripts/setup.sh --minimal for a quick start." >&2
  exit 1
fi
need node "brew install node" "Node.js 24.2 or later, see https://nodejs.org/en/download"
stop_if_missing
exec node "$root/scripts/serve.mjs" "$@"
