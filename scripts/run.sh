#!/usr/bin/env bash
# Starts the program built by scripts/setup.sh. Takes the options of the program, see --help.
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

program="$root/server/target/release/lucena"
if [ ! -x "$program" ] || [ ! -f "$resources/web/index.html" ]; then
  echo "Not built yet. Run scripts/setup.sh first, or scripts/setup.sh --minimal for a quick start." >&2
  exit 1
fi
LUCENA_RESOURCES=${LUCENA_RESOURCES:-$resources} exec "$program" "$@"
