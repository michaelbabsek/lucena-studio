# Game collections, opening names and engine networks. `data/sources.json` pins every download by hash and is
# shared with `scripts/data.mjs`, which does the same without Nix.
{ lib, fetchurl, runCommand, writeText, zstd, stockfish, lc0, indexer, maia3 }:
let
  sources = lib.importJSON ../data/sources.json;

  folder = name: files: runCommand name { } ''
    mkdir -p $out
    ${lib.concatMapStrings (file: "cp ${fetchurl file} $out/${baseNameOf file.url}\n") files}
  '';

  reference = { id, name, files, minElo, maxPly }: runCommand "lucena-reference-${id}" {
    nativeBuildInputs = [ zstd indexer ];
  } ''
    mkdir -p $out
    zstd -dcq ${toString (map fetchurl files)} | lucena-index \
      --name "${name}" --min-elo ${toString minElo} --max-ply ${toString maxPly} --out $out/${id}.sqlite
  '';

  names = {
    "{stockfishName}" = "Stockfish ${stockfish.version}";
    "{lc0Name}" = "Lc0 ${lc0.version}";
  };
  # The engine list for programs and networks in the given places.
  engineList = places:
    let all = names // places; in
    writeText "lucena-engines.json" (lib.replaceStrings (lib.attrNames all) (lib.attrValues all) (lib.readFile ../data/engines.json));

  networks = folder "lucena-networks" sources.networks;
in
{
  inherit networks engineList;

  references = lib.listToAttrs (map (r: lib.nameValuePair r.id (reference r)) sources.references);

  openings = folder "lucena-openings" sources.openings;

  engines = engineList {
    "{stockfish}" = lib.getExe' stockfish "stockfish";
    "{lc0}" = lib.getExe' lc0 "lc0";
    "{maia3}" = lib.getExe maia3;
    "{networks}" = "${networks}";
  };
}
