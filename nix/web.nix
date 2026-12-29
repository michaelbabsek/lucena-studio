# Frontend bundle. `passthru.e2e` holds the browser tests with their dependencies.
{ lib, stdenvNoCC, nodejs_24, pnpm_11, fetchPnpmDeps, pnpmConfigHook, fonts, wasm, version }:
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
      (lib.fileset.maybeMissing ../web/src/backend/pkg)
    ]);
  };
  pnpmDeps = fetchPnpmDeps {
    inherit (final) pname version src;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-oSlV8mfRN4wIARwZTmg6vTMIYHCo8qwY7lZSOjyAD6g=";
  };
  nativeBuildInputs = [ nodejs_24 pnpm pnpmConfigHook ];
  # vite.config.ts shares its answers with the local host.
  postPatch = ''
    install -D ${../scripts/site.mjs} ../scripts/site.mjs
    install -D ${../scripts/legal.mjs} ../scripts/legal.mjs
    install -D ${../scripts/site.d.mts} ../scripts/site.d.mts
  '';
  preBuild = ''
    mkdir -p public src/backend
    cp -r ${fonts} public/fonts
    cp -r ${wasm} src/backend/pkg
  '';
  buildPhase = "runHook preBuild; pnpm run typecheck; pnpm run build; runHook postBuild";
  doCheck = true;
  # The tests check the sample games as well.
  preCheck = "install -D ${../wasm/demo/classics.pgn} ../wasm/demo/classics.pgn";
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
