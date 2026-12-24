#!/usr/bin/env bash
# Signs a finished app with a Developer ID, has Apple check it and packs it into a disk image. Needs a membership
# in the Apple Developer Program; docs/releasing.md has the preparation.
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$0")/common.sh"

if [ "$#" -ne 3 ]; then
  echo 'usage: scripts/notarize.sh "Lucena Trainer.app" "Developer ID Application: NAME (TEAM)" KEYCHAIN_PROFILE' >&2
  exit 2
fi
source_app=$1
identity=$2
profile=$3
out="$root/build.noindex"
app="$out/release/Lucena Trainer.app"
rm -rf "${out:?}/release"
mkdir -p "$out/release"
/usr/bin/ditto "$source_app" "$app"
chmod -R u+w "$app"
python3 "$root/desktop/macos/bundle.py" sign "$app" "$identity"
/usr/bin/codesign --verify --deep --strict "$app"

ln -s /Applications "$out/release/Applications"
version=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$app/Contents/Info.plist")
image="$out/Lucena-Trainer-$version-notarized.dmg"
/usr/bin/hdiutil create -quiet -ov -volname "Lucena Trainer" -srcfolder "$out/release" -format UDZO "$image"
/usr/bin/codesign --sign "$identity" --timestamp "$image"
xcrun notarytool submit "$image" --keychain-profile "$profile" --wait
xcrun stapler staple "$image"
/usr/sbin/spctl --assess --type open --context context:primary-signature --verbose "$image"
echo "$image"
