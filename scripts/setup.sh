#!/usr/bin/env bash
# Builds Lucena Studio without Nix. Everything stays in this folder; missing tools are named, not installed.
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

usage() {
  cat <<'TEXT'
usage: scripts/setup.sh [--minimal]

Builds the program and downloads engine networks and game collections (about 680 MB, checked against
data/sources.json). Start it with scripts/run.sh afterwards. Run it again after an update of the source; finished
steps are skipped.

  --minimal   only the program and the opening names: no engine networks, no reference databases
TEXT
}

minimal=()
case "${1:-}" in
  "") ;;
  --minimal) minimal=(--minimal) ;;
  -h | --help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

rust=$(sed -n 's/^rust-version = "\(.*\)"/\1/p' "$root/wasm/Cargo.toml")
rustup="rustup, see https://rust-lang.org/tools/install"
need cc "xcode-select --install" "the C compiler of your distribution, for example: sudo apt install build-essential"
need_wasm_tools
need node "brew install node" "Node.js 24.2 or later, see https://nodejs.org/en/download"
need pnpm "brew install pnpm" "pnpm 11, see https://pnpm.io/installation"
if command -v rustc >/dev/null 2>&1; then
  have=$(rustc --version | cut -d' ' -f2)
  if older "$have" "$rust"; then lacks "rustc $rust or later (found $have)" "rustup update" "$rustup"; fi
fi
if command -v node >/dev/null 2>&1; then
  have=$(node --version)
  if older "${have#v}" 24.2.0; then lacks "node 24.2 or later (found $have)" "brew upgrade node" "https://nodejs.org/en/download"; fi
fi
if command -v pnpm >/dev/null 2>&1; then
  have=$(cd / && pnpm --version)
  if older "$have" 11.0.0; then lacks "pnpm 11 or later (found $have)" "brew upgrade pnpm" "https://pnpm.io/installation"; fi
fi
stop_if_missing

echo "== WebAssembly"
"$root/wasm/build.sh"

echo "== Data"
if [ "${#minimal[@]}" -eq 0 ]; then
  (cd "$root/wasm" && cargo build --release --locked --package lucena-core --bin lucena-index --target-dir target)
fi
node "$root/scripts/data.mjs" ${minimal[@]+"${minimal[@]}"}

echo "== Web app"
(cd "$root/web" && pnpm install --frozen-lockfile && pnpm run build)
rm -rf "${resources:?}/web"
cp -R "$root/web/dist" "$resources/web"

echo
echo "Ready. Start it with: scripts/run.sh --open"
