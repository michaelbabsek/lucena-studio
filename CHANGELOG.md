# Changelog

Versions follow [Semantic Versioning](https://semver.org); [docs/releasing.md](docs/releasing.md#version) says what
that means here.

## Unreleased

- `nix run` works on a machine that has none of the data yet: Lichess refuses more than five downloads at a time, so
  they now run one after the other
- A guide with pictures, documentation for developers, `nix run .#dev` with hot reload, and a prepared environment for
  Claude Code
- A new installation shows the famous game and the endgame on its boards again instead of empty boards
- The development shell uses its own data folder and never the games of the installed program

## 0.2.0 – 2026-12-24

- Maia 3: the playing strength is a slider from 600 to 2600 instead of nine steps from 1100 to 1900, in the engine
  window, for the opponent in "Play" and in "Moves by playing strength" (now 600 to 2600 in steps of 200)
- Three networks to choose from: 79M (most accurate, the default), 23M and 5M (fastest). The nine networks of Maia 1
  remain as a fourth choice
- Existing windows with Maia 1100 to 1900 switch to Maia 3 with the same strength once; layouts stay as they are
- Without Nix, Maia no longer needs Lc0

The download grows by about 400 MB because of the networks.

## 0.1.0 – 2026-12-24

The first release.

- File explorer beside dockable windows: one click opens a game on the current board, unsaved moves are never replaced
- Own games read as "me against someone", with sorting and filters by the opponent's or the own rating
- Import of PGN files, also ZIP, GZ and with German piece letters, and from Lichess and Chess.com; export of single
  games, selections and everything
- Two reference databases (Broadcasts 2026, Lichess 2013), Lichess Masters on request, opening explorer and atlas
- Analysis with Stockfish and Maia (1100 to 1900), also with Lc0 when built from source
- Game report, training on your own mistakes, repertoire gaps, player profiles, tournaments, play and endgames
- English and German, light and dark
- Mac app with disk image; builds with Nix or with the scripts

Databases of earlier development builds are upgraded at the first start. Those builds cannot open them afterwards.
