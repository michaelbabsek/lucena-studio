# Changelog

Versions follow [Semantic Versioning](https://semver.org); [docs/releasing.md](docs/releasing.md#version) says what
that means here.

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
