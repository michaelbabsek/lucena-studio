# Frontend bundle. `passthru.e2e` holds the browser tests with their dependencies.
{ lib, stdenvNoCC, nodejs_24, pnpm_11, fetchPnpmDeps, pnpmConfigHook, fonts, version }:
let
  pnpm = pnpm_11;
in
stdenvNoCC.mkDerivation (final: {
  pname = "lucena-web";
  inherit version;
  src = lib.fileset.toSource {
    root = ../web;
    fileset = lib.fileset.difference ../web (lib.fileset.unions [
      (lib.fileset.maybeMissing ../web/node_modules)
      (lib.fileset.maybeMissing ../web/dist)
      (lib.fileset.maybeMissing ../web/public/fonts)
      (lib.fileset.maybeMissing ../web/test-results)
    ]);
  };
  pnpmDeps = fetchPnpmDeps {
    inherit (final) pname version src;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-LZ8QXr3Af8WZ2uLeJp11j6ExlaVSa5zZyWGuNTWnL7I=";
  };
  nativeBuildInputs = [ nodejs_24 pnpm pnpmConfigHook ];
  preBuild = "mkdir -p public && cp -r ${fonts} public/fonts";
  buildPhase = "runHook preBuild; pnpm run typecheck; pnpm run build; runHook postBuild";
  doCheck = true;
  # The tests check the sample games of the server as well.
  preCheck = "install -D ${../server/demo/classics.pgn} ../server/demo/classics.pgn";
  checkPhase = "runHook preCheck; pnpm run test; runHook postCheck";
  installPhase = "runHook preInstall; cp -r dist $out; runHook postInstall";

  passthru.e2e = final.finalPackage.overrideAttrs {
    pname = "lucena-web-e2e";
    buildPhase = "true";
    doCheck = false;
    installPhase = "mkdir -p $out/src && cp -r src/locales $out/src/ && cp -r e2e screenshots playwright.config.ts playwright.screenshots.config.ts package.json node_modules $out/";
    dontFixup = true;
  };
})
