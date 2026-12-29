# Game collections, opening names and engine networks, and the folder /data/ of the page. `data/sources.json` pins every download by hash and is
# shared with `scripts/data.mjs`, which does the same without Nix.
{ lib, fetchurl, runCommand, zstd, nodejs_24, indexer }:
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

  reference = { id, name, files, minElo, maxPly, ... }: runCommand "lucena-reference-${id}" {
    nativeBuildInputs = [ zstd indexer ];
  } ''
    mkdir -p $out
    zstd -dcq ${toString (map (file: games.${file.url}) files)} | lucena-index \
      --name "${name}" --min-elo ${toString minElo} --max-ply ${toString maxPly} --out $out/${id}.sqlite
  '';

  references = lib.listToAttrs (map (r: lib.nameValuePair r.id (reference r)) sources.references);

  # Those that the page gets. The others stay pinned and can be built.
  offered = map (r: references.${r.id}) (lib.filter (r: r.offered) sources.references);

  networks = folder "lucena-networks" sources.networks;
  openings = folder "lucena-openings" sources.openings;

  # The list and the networks that it names.
  engines = runCommand "lucena-engines" { } ''
    mkdir -p $out/networks
    cp ${../data/engines.json} $out/engines.json
    ${lib.concatMapStrings (engine: lib.optionalString (engine ? network) "ln -s ${networks}/${engine.network} $out/networks/\n")
      (lib.importJSON ../data/engines.json)}
    for network in $out/networks/*; do test -f "$network"; done
  '';

  scripts = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [ ../scripts/references.mjs ../data/sources.json ];
  };

  # Everything below /data/, with these reference databases.
  siteData = databases: runCommand "lucena-site-data" { nativeBuildInputs = [ nodejs_24 ]; } ''
    mkdir -p $out/references
    ln -s ${engines}/engines.json ${engines}/networks $out/
    ln -s ${openings} $out/openings
    ${lib.concatMapStrings (database: "ln -s ${database}/*.sqlite $out/references/\n") databases}
    node ${scripts}/scripts/references.mjs $out/references
  '';
in
{
  inherit networks games references offered openings engines siteData;
}
