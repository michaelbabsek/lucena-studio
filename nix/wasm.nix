# The program of the page as WebAssembly: the folder that wasm/build.sh writes to web/src/backend/pkg.
{ lib, stdenvNoCC, rustPlatform, cargo, rustc, wasm-bindgen-cli, binaryen, llvmPackages, lld, version }:
stdenvNoCC.mkDerivation {
  pname = "lucena-wasm";
  inherit version;
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../wasm/Cargo.toml
      ../wasm/Cargo.lock
      ../wasm/build.sh
      ../wasm/core
      ../wasm/src
      ../wasm/demo
      ../scripts/common.sh
    ];
  };
  cargoDeps = rustPlatform.importCargoLock { lockFile = ../wasm/Cargo.lock; };
  cargoRoot = "wasm";
  nativeBuildInputs = [ rustPlatform.cargoSetupHook cargo rustc wasm-bindgen-cli binaryen ];
  env = import ./wasm-env.nix { inherit lib llvmPackages lld; };
  buildPhase = "runHook preBuild; bash wasm/build.sh --out $out; runHook postBuild";
  dontInstall = true;
  dontFixup = true;
}
