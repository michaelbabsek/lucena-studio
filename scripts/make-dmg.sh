#!/usr/bin/env bash
# Builds the macOS app and its disk image without Nix, from the results of a full scripts/setup.sh.
# --public leaves out the Lc0 network, whose licence is not stated (docs/releasing.md).
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

public=()
case "${1:-}" in
  "") ;;
  --public) public=(--public) ;;
  *) echo "usage: scripts/make-dmg.sh [--public]" >&2; exit 2 ;;
esac
if [ "$(uname)" != Darwin ]; then
  echo "The disk image can only be built on macOS." >&2
  exit 1
fi
need clang "xcode-select --install" ""
need install_name_tool "xcode-select --install" ""
need python3 "xcode-select --install" ""
need stockfish "brew install stockfish" ""
need lc0 "brew install lc0" ""
stop_if_missing
for part in web openings networks references; do
  if [ ! -d "$resources/$part" ]; then
    echo "$part is missing. Run scripts/setup.sh first, without --minimal." >&2
    exit 1
  fi
done

version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$root/server/Cargo.toml" | head -n 1)
out="$root/build.noindex"
rm -rf "${out:?}/dmg"
mkdir -p "$out/dmg"
name() { printf 'uci\nquit\n' | "$1" 2>/dev/null | sed -n 's/^id name //p' | tr -d '\r'; }

bash "$root/desktop/macos/compile.sh" "$out/lucena-shell"
python3 "$root/desktop/macos/bundle.py" build --version "$version" \
  --shell "$out/lucena-shell" --server "$root/server/target/release/lucena" \
  --stockfish "$(command -v stockfish)" --stockfish-name "$(name stockfish)" \
  --lc0 "$(command -v lc0)" --lc0-name "$(name lc0)" \
  --maia3 "$root/server/target/release/maia3-uci" --maia3-licence "$root/server/maia3/LICENSE" \
  --web "$resources/web" --openings "$resources/openings" --networks "$resources/networks" \
  --references "$resources/references" --engines "$root/data/engines.json" \
  --icon "$root/web/public/icon.svg" --notice "$root/LICENSE" --notice "$root/THIRD_PARTY.md" \
  ${public[@]+"${public[@]}"} --out "$out/dmg/Lucena Trainer.app"
ln -s /Applications "$out/dmg/Applications"
image="$out/Lucena-Trainer-$version.dmg"
/usr/bin/hdiutil create -quiet -ov -volname "Lucena Trainer" -srcfolder "$out/dmg" -format UDZO "$image"
python3 "$root/desktop/macos/check_bundle.py" --version "$version" --apple "$out/dmg/Lucena Trainer.app" --dmg "$image"
echo "$image"
