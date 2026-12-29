# shellcheck shell=bash
# Shared by the scripts for a machine without Nix. They install nothing outside this folder.
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export root
export resources="$root/.data/resources"
missing=()

# need COMMAND "how to get it on macOS" "how to get it on Linux"
need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    lacks "$1" "$2" "$3"
  fi
}

lacks() {
  if [ "$(uname)" = Darwin ]; then missing+=("$1: $2"); else missing+=("$1: $3"); fi
}

# older HAVE WANT: compares versions like 1.97.0
older() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | head -n 1)" = "$1" ]
}

stop_if_missing() {
  if [ "${#missing[@]}" -gt 0 ]; then
    {
      echo "Please install first:"
      printf '  %s\n' "${missing[@]}"
    } >&2
    exit 1
  fi
}

# Rust for the page: the target, and a compiler and linker for the C code of SQLite. The Nix shell sets the variables;
# elsewhere they are looked for here.
need_wasm_tools() {
  local rustup="rustup, see https://rust-lang.org/tools/install" libraries clang="" candidate host version
  need cargo "$rustup" "$rustup"
  need rustc "$rustup" "$rustup"
  if command -v rustc >/dev/null 2>&1; then
    libraries=$(rustc --print target-libdir --target wasm32-unknown-unknown 2>/dev/null || true)
    if [ ! -d "$libraries" ]; then
      lacks "Rust for WebAssembly" "rustup target add wasm32-unknown-unknown (Rust from Homebrew cannot do it)" \
        "rustup target add wasm32-unknown-unknown"
    fi
    if [ -z "${CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER:-}" ]; then
      host=$(rustc -vV | sed -n 's/^host: //p')
      # Rust from rustup brings a linker of its own.
      if [ ! -x "$(rustc --print sysroot)/lib/rustlib/$host/bin/rust-lld" ]; then
        need wasm-ld "brew install lld" "for example: sudo apt install lld"
        export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER=wasm-ld
      fi
    fi
  fi

  if [ -z "${CC_wasm32_unknown_unknown:-}" ]; then
    # Apple's own clang does not know WebAssembly.
    for candidate in clang /opt/homebrew/opt/llvm/bin/clang /usr/local/opt/llvm/bin/clang; do
      if "$candidate" --print-targets 2>/dev/null | grep -q wasm32; then clang=$(command -v "$candidate"); break; fi
    done
    if [ -n "$clang" ]; then
      export CC_wasm32_unknown_unknown="$clang"
      candidate=$("$clang" -print-prog-name=llvm-ar)
      if [ -x "$candidate" ]; then export AR_wasm32_unknown_unknown="$candidate"; fi
    else
      lacks "clang for WebAssembly" "brew install llvm" "for example: sudo apt install clang llvm"
    fi
  fi

  version=$(grep -A1 '^name = "wasm-bindgen"$' "$root/wasm/Cargo.lock" | sed -n 's/^version = "\(.*\)"/\1/p')
  if [ "$(wasm-bindgen --version 2>/dev/null)" != "wasm-bindgen $version" ]; then
    candidate="cargo install wasm-bindgen-cli --version $version --locked"
    lacks "wasm-bindgen $version" "$candidate" "$candidate"
  fi
}
