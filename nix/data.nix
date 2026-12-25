# Game collections, opening names and engine networks. `data/sources.json` pins every download by hash and is
# shared with `scripts/data.mjs`, which does the same without Nix.
{ lib, fetchurl, runCommand, writeText, zstd, stockfish, lc0, indexer, maia3 }:
let
  sources = lib.importJSON ../data/sources.json;

  folder = name: files: runCommand name { } ''
    mkdir -p $out
    ${lib.concatMapStrings (file: "cp ${fetchurl file} $out/${baseNameOf file.url}\n") files}
  '';

  # Lichess answers 429 when one address opens more than five connections. Nix would start all downloads at once, so
  # each one waits for the one before it. The hashes and store paths stay those of a plain fetchurl.
  fetchInTurn = files: (lib.foldl'
    ({ previous, done }: file:
      let
        fetched = (fetchurl (file // { curlOptsList = [ "--retry" "10" "--retry-delay" "15" ]; }))
          .overrideAttrs { inherit previous; };
      in
      { previous = fetched; done = done // { ${file.url} = fetched; }; })
    { previous = null; done = { }; }
    files).done;

  games = fetchInTurn (lib.concatMap (r: r.files) sources.references);

  reference = { id, name, files, minElo, maxPly }: runCommand "lucena-reference-${id}" {
    nativeBuildInputs = [ zstd indexer ];
  } ''
    mkdir -p $out
    zstd -dcq ${toString (map (file: games.${file.url}) files)} | lucena-index \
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
  inherit networks engineList games;

  references = lib.listToAttrs (map (r: lib.nameValuePair r.id (reference r)) sources.references);

  openings = folder "lucena-openings" sources.openings;

  engines = engineList {
    "{stockfish}" = lib.getExe' stockfish "stockfish";
    "{lc0}" = lib.getExe' lc0 "lc0";
    "{maia3}" = lib.getExe maia3;
    "{networks}" = "${networks}";
  };
}
