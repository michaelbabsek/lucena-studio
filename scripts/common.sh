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
