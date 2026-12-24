# Game collections, opening names and engine networks. Every download is pinned by hash.
{ lib, fetchurl, runCommand, writeText, zstd, stockfish, lc0, server }:
let
  # Tournament broadcasts relayed by Lichess, CC BY-SA 4.0. Lichess sometimes regenerates old months:
  # when a hash stops matching, take the new one from https://database.lichess.org/broadcast/sha256sums.txt
  broadcastMonths = {
    "2026-04" = "sha256-l7A286NjmuO+WcFQix4Yx2rBsuj62kWH0bXFqTxDjV0=";
    "2026-05" = "sha256-0hKYf3lypwJogJ/2xyas/4vwmHFhqs12R7Fg+FZPalM=";
    "2026-06" = "sha256-ZZBdYRwNeNkKtXzZ7dOCH0EZtGwitUif1+Jlp0xnZ7M=";
    "2026-07" = "sha256-cU0OuZ+Z/KjXkRQgOLbFm1ympRszOb04kakvS9/8vww=";
    "2026-08" = "sha256-4ifDXDIH663nVIScGCWYLicXroLAEwE9iWd44nvndyQ=";
    "2026-09" = "sha256-J6OdA1dnowkBuJYC8z8qeyfUq1AlhCBxFl+gefj/8d8=";
    "2026-10" = "sha256-2cDHjH7YzSAHI8mXKwGhzTX9hWjdS2Mk+8w+58BzdMk=";
    "2026-11" = "sha256-toA9u2iTRK2kX9BWKk+SGgs0RZaRh3Sh3dwJUDl3gS0=";
  };
  broadcasts = lib.mapAttrsToList (month: hash: fetchurl {
    url = "https://database.lichess.org/broadcast/lichess_db_broadcast_${month}.pgn.zst";
    inherit hash;
  }) broadcastMonths;

  # The first published month of rated Lichess games, CC0. Small and unchanged since 2022.
  lichessMonth = fetchurl {
    url = "https://database.lichess.org/standard/lichess_db_standard_rated_2013-01.pgn.zst";
    hash = "sha256-qkCzZx+jzxBy6xgoks2QsOHgA6SllDSS9kt35/P9FjU=";
  };

  # Opening names by the Lichess project, CC0.
  openingsRev = "48a8c0e733facfdc9a3723fe882e51ec28014074";
  openingFile = letter: hash: fetchurl {
    url = "https://raw.githubusercontent.com/lichess-org/chess-openings/${openingsRev}/${letter}.tsv";
    inherit hash;
  };

  # Maia-1 by the Computational Social Science Lab, University of Toronto, GPL-3.0.
  maiaRev = "749204cf5979ce7f8b0412e804a4ee7c83c49ff8";
  maiaHashes = {
    "1100" = "sha256-4c8c0Mlrik+monX0uf1U7R/+v5/kRkG5/O3tMQ6WGcQ=";
    "1200" = "sha256-6tS6lT8jOucymZ68HitnU3gUhSfrz60vCsvF5MIk2Y4=";
    "1300" = "sha256-Nhlfh79HYYNLqgv4dHKxhQmnJhqdfW8ahEMmE2mnM/I=";
    "1400" = "sha256-1TU+pnZjVtrS0okgxmkvN6XzCWN2fxoxBdM7TQrwEeg=";
    "1500" = "sha256-NatvIEIdWeHfOxfFpQFpR69MZ2E2jvhARKmpx2GamgA=";
    "1600" = "sha256-0snllIWBrPS5/AsecgxdwP5kzoDPxKI50/ikLhF2yHY=";
    "1700" = "sha256-0nfqzXktNAowq7Rk3GUSclTmXKxXq8oX+sxGmIm5ZHg=";
    "1800" = "sha256-ADGtfEJWsf0J++vShBjWRNaLJs0qRd9JZ8z1x+ycSWU=";
    "1900" = "sha256-4vVl9C182fEiVX5txOuE5buu3O2h1ATcSF02EcfJehI=";
  };
  maia = lib.mapAttrs (rating: hash: fetchurl {
    url = "https://raw.githubusercontent.com/CSSLab/maia-chess/${maiaRev}/maia_weights/maia-${rating}.pb.gz";
    inherit hash;
  }) maiaHashes;

  # Small network recommended by the Lc0 project for machines without a large GPU.
  lc0Network = fetchurl {
    url = "https://storage.lczero.org/files/networks-contrib/t1-256x10-distilled-swa-2432500.pb.gz";
    hash = "sha256-vCemyuitNvK5qApq2dq7DW/aJbHn9IGnm8NZ4U9WNAY=";
  };

  reference = { id, name, files, minElo ? 0, maxPly }: runCommand "lucena-reference-${id}" {
    nativeBuildInputs = [ zstd server ];
  } ''
    mkdir -p $out
    zstd -dcq ${toString files} | lucena build-reference \
      --name "${name}" --min-elo ${toString minElo} --max-ply ${toString maxPly} --out $out/${id}.sqlite
  '';
in
{
  references = {
    broadcasts = reference { id = "broadcasts"; name = "Broadcasts 2026"; files = broadcasts; minElo = 2000; maxPly = 40; };
    lichess = reference { id = "lichess"; name = "Lichess 2013"; files = [ lichessMonth ]; maxPly = 30; };
  };

  openings = runCommand "lucena-openings" { } ''
    mkdir -p $out
    cp ${openingFile "a" "sha256-MoLkyRVSiaKSJPmoX7oN7LRu+jXC+l45Zi0qxI+w95M="} $out/a.tsv
    cp ${openingFile "b" "sha256-J0SjiQh5vZ3OeQkxR/5bbDqdnUKjOIr2mOZ7aCm+HEg="} $out/b.tsv
    cp ${openingFile "c" "sha256-RHu9SxXWgGexUPrxK/ZqoUsYWCz4DXNqqnwAgRMYBu8="} $out/c.tsv
    cp ${openingFile "d" "sha256-HPQFeors6U8nuz8nitQQ7ihEgxpkI2Tuzqr6CR28zto="} $out/d.tsv
    cp ${openingFile "e" "sha256-SMb2ZFsDGlk3yDhoOd66sOLkiDclFoe6GvtjaWd/hUY="} $out/e.tsv
  '';

  engines = writeText "lucena-engines.json" (builtins.toJSON (
    [
      {
        id = "stockfish";
        name = "Stockfish ${stockfish.version}";
        family = "stockfish";
        kind = "search";
        command = lib.getExe' stockfish "stockfish";
      }
    ]
    ++ lib.mapAttrsToList (rating: weights: {
      id = "maia-${rating}";
      name = "Maia ${rating}";
      family = "maia";
      kind = "policy";
      rating = lib.toInt rating;
      command = lib.getExe' lc0 "lc0";
      args = [ "--weights=${weights}" "--verbose-move-stats=true" "--threads=1" ];
    }) maia
    ++ [
      {
        id = "lc0";
        name = "Lc0 ${lc0.version}";
        family = "lc0";
        kind = "search";
        command = lib.getExe' lc0 "lc0";
        args = [ "--weights=${lc0Network}" ];
      }
    ]
  ));
}
