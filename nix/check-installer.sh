#!/usr/bin/env bash
# Runs the installer of the nix-darwin module in a temporary folder: check-installer.sh INSTALLER SRC.app
set -euo pipefail
installer=$1
src=$2
name=${src##*/}
dir=$(mktemp -d)
trap 'rm -rf "${dir:?}"' EXIT
# Not indexed by Spotlight and LaunchServices.
target="$dir/apps.noindex"
mkdir "$target"
inode() { /usr/bin/stat -f %i "$target/$name"; }

"$installer" "$src" "$target"
/usr/bin/codesign --verify --deep --strict "$target/$name"
first=$(inode)
"$installer" "$src" "$target"
[ "$(inode)" = "$first" ] || { echo "installer: an intact copy was replaced" >&2; exit 1; }
echo changed >>"$target/$name/Contents/Resources/engines.json"
"$installer" "$src" "$target"
[ "$(inode)" != "$first" ] || { echo "installer: a changed copy was kept" >&2; exit 1; }
/usr/bin/codesign --verify --deep --strict "$target/$name"
[ "$(find "$target" -mindepth 1 -maxdepth 1 | wc -l)" -eq 1 ] || { echo "installer: left files behind" >&2; exit 1; }
echo "ok: installer"
