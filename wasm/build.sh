#!/usr/bin/env bash
# Builds the program of the page (package `lucena`) as WebAssembly into web/src/backend/pkg. Installs nothing.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=scripts/common.sh
source ../scripts/common.sh

usage() {
  cat <<'TEXT'
usage: wasm/build.sh [--dev] [--out DIR]

  --dev      builds faster, for a bigger and slower program
  --out DIR  another folder than web/src/backend/pkg
TEXT
}

out="$root/web/src/backend/pkg"
profile=release
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dev) profile=dev ;;
    --out) out=${2:?"--out needs a folder"}; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

need_wasm_tools
stop_if_missing

target=${CARGO_TARGET_DIR:-$PWD/target}
cargo build --lib --locked --package lucena --profile "$profile" --target wasm32-unknown-unknown --target-dir "$target"
folder=$profile
if [ "$profile" = dev ]; then folder=debug; fi

# Not in the folder itself: each file is replaced at once and never read half finished.
mkdir -p "$out"
work=$(mktemp -d "$target/pkg.XXXXXX")
trap 'rm -rf "${work:?}"' EXIT
wasm-bindgen --target web --out-dir "$work" "$target/wasm32-unknown-unknown/$folder/lucena.wasm"
if [ "$profile" = dev ]; then
  :
elif command -v wasm-opt >/dev/null 2>&1; then
  # Only what every current browser knows. More than this would not start in some of them.
  wasm-opt -O3 --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int --enable-sign-ext \
    --enable-mutable-globals --enable-reference-types --enable-multivalue -o "$work/small.wasm" "$work/lucena_bg.wasm"
  mv "$work/small.wasm" "$work/lucena_bg.wasm"
else
  echo "wasm-opt (binaryen) is not installed, so the program stays a little bigger and slower."
fi
# lucena.js last: the development server waits for it.
rm -rf "${out:?}/snippets"
if [ -d "$work/snippets" ]; then mv "$work/snippets" "$out/snippets"; fi
for file in lucena_bg.wasm lucena_bg.wasm.d.ts lucena.d.ts lucena.js; do mv -f "$work/$file" "$out/$file"; done
ls -l "$out/lucena_bg.wasm"
