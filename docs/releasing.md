# Releasing

## Version

`server/Cargo.toml`, `server/core/Cargo.toml`, `server/maia3/Cargo.toml` and `web/package.json` carry the same version; `nix flake check` compares
them. Update `server/Cargo.lock` with `cargo check`.

The version follows [Semantic Versioning](https://semver.org). What users rely on are their data, the command line
options, the format of the engine list and the scripts:

| Part  | Raise it when |
| ----- | ------------- |
| Major | something of this no longer works as before, for example an option or a data format is dropped |
| Minor | there is something new, also when the database gets a new version that is upgraded by itself |
| Patch | only errors are fixed |

Before 1.0.0, a change that would raise the major version raises the minor version. A published version is never
changed: a mistake gets a new patch version.

## Check

```sh
nix flake check
nix run .#e2e
nix run .#audit
```

## Before you pass it on

- **Licences.** For the Lc0 network `t1-256x10-distilled-swa-2432500` no licence is stated
  ([THIRD_PARTY.md](../THIRD_PARTY.md)). It is downloaded at build time and is not part of the source. Do not offer it
  on a public website or in a public binary cache.
- **Source.** Lucena Studio, Stockfish and Lc0 are under the GPL, `maia3-uci` and the Maia 3
  networks under the AGPL. Whoever gets the program or uses it on your website must be able to get the source of the
  same version. nixpkgs at the revision in `flake.lock` names the exact source of the engines.
- **Attribution.** The "Broadcasts 2026" database is under CC BY-SA 4.0 with attribution to Lichess.

## Publish

1. Raise the version, describe the changes in [CHANGELOG.md](../CHANGELOG.md), run all checks above, commit and push.
2. Tag the commit and publish the release:

```sh
git tag -a v<version> -m "Lucena Studio <version>" && git push origin v<version>
gh release create v<version> --verify-tag --title "Lucena Studio <version>" --notes-file NOTES.md
```

GitHub adds the source of the tag itself.
