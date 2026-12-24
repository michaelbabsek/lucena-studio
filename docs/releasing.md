# Releasing the Mac app

## Version

`server/Cargo.toml`, `server/core/Cargo.toml`, `server/maia3/Cargo.toml` and `web/package.json` carry the same version; `nix flake check` compares
them, and the app takes it from there. Update `server/Cargo.lock` with `cargo check`.

The version follows [Semantic Versioning](https://semver.org). What users rely on are their data, the command line
options, the format of the engine list and the scripts:

| Part  | Raise it when |
| ----- | ------------- |
| Major | something of this no longer works as before, for example an option or a data format is dropped |
| Minor | there is something new, also when the database gets a new version that is upgraded by itself |
| Patch | only errors are fixed |

Before 1.0.0, a change that would raise the major version raises the minor version. A published version is never
changed: a mistake gets a new patch version.

## Build and check

```sh
nix flake check
nix run .#mac-checks                 # Apple's codesign and hdiutil; they do not work in the build sandbox
nix build .#dmg-public               # result/Lucena-Trainer-<version>-public.dmg
```

`desktop/macos/bundle.py` puts the app together. It copies every library that does not belong to macOS into the
bundle and points the programs to the copies. `desktop/macos/check_bundle.py` checks the result: no paths outside the
bundle, versions, icon, translations, signature.

Without Nix, `scripts/make-dmg.sh --public` does the same with the engines on your `PATH`. A bottle from Homebrew may
need a newer macOS than the app itself; the script then raises the minimum version of the app accordingly.

## Test the window

The self test drives the real windows: loading, analysis, dialogs, drag and drop, export, detached windows, links,
restart and quit. Run it in a virtual machine or on a Mac you do not need at that moment, because it opens windows and
uses the clipboard and the normal data folder.

```sh
nix build .#app.selfTest
open --env LUCENA_SELFTEST=/tmp/lucena-result "result/Applications/Lucena Trainer.app"
cat /tmp/lucena-result/result.txt    # and pictures of the windows
```

## Before you pass it on

- **Licences.** For the Lc0 network `t1-256x10-distilled-swa-2432500` no licence is stated
  ([THIRD_PARTY.md](../THIRD_PARTY.md)). `.#dmg` contains it and is meant for your own Macs; `.#dmg-public` leaves it
  and the engine entry "Lc0" out. Maia keeps working.
- **Source.** Lucena Trainer, Stockfish, Lc0 and the Maia 1 networks are under the GPL, `maia3-uci` and the Maia 3
  networks under the AGPL. Publish the image next to the
  source of the same version. nixpkgs at the revision in `flake.lock` names the exact source of the engines.
- **Attribution.** `LICENSE` and `THIRD_PARTY.md` are inside the app. The "Broadcasts 2026" database is under
  CC BY-SA 4.0 with attribution to Lichess.
- **Tell people about the first start**: System Settings → Privacy & Security → Open Anyway, as in the README.

## Publish

1. Raise the version, describe the changes in [CHANGELOG.md](../CHANGELOG.md), run all checks above, commit and push.
2. Tag the commit and attach the image without the unlicensed network, together with its checksum:

```sh
git tag -a v<version> -m "Lucena Trainer <version>" && git push origin v<version>
nix build .#dmg-public
cp result/*.dmg . && shasum -a 256 *.dmg > SHA256SUMS
gh release create v<version> --verify-tag --title "Lucena Trainer <version>" --notes-file NOTES.md *.dmg SHA256SUMS
```

GitHub adds the source of the tag itself.

## Notarize (optional)

A notarized app opens without that detour. It needs a paid membership in the Apple Developer Program and Xcode or its
command line tools. **This path is prepared but has not been run yet.**

Once: create a "Developer ID Application" certificate and store the login for Apple's service in the keychain. The
command asks for an app-specific password from <https://account.apple.com>:

```sh
xcrun notarytool store-credentials lucena --apple-id YOU@EXAMPLE.COM --team-id TEAMID
```

Then, for each release:

```sh
nix build .#dmg-public.bundle
scripts/notarize.sh "result/Applications/Lucena Trainer.app" "Developer ID Application: NAME (TEAMID)" lucena
```

The script signs a copy, packs it with `hdiutil`, sends it to Apple and attaches the answer to the image.
