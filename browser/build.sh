#!/usr/bin/env bash
# Builds the storage for the browser into browser/pkg. Run it in `nix develop .#browser`.
set -euo pipefail
cd "$(dirname "$0")"
cargo build --release --locked --target wasm32-unknown-unknown --target-dir target
wasm-bindgen --target web --out-dir pkg target/wasm32-unknown-unknown/release/lucena_browser.wasm
# Only what every current browser knows. More than this would not start in some of them.
wasm-opt -O3 --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
  --enable-reference-types --enable-multivalue -o pkg/lucena_browser_bg.wasm pkg/lucena_browser_bg.wasm
ls -l pkg/lucena_browser_bg.wasm
