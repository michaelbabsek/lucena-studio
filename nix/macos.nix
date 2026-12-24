# The macOS app and its disk image. `desktop/macos/bundle.py` puts the parts together, also without Nix
# (scripts/make-dmg.sh).
{ lib, stdenv, stdenvNoCC, runCommand, symlinkJoin, python3, rcodesign, resvg, xorriso, stockfish, lc0
, version, server, maia3, web, data, references }:
let
  shell = { selfTest ? false }: stdenv.mkDerivation {
    pname = "lucena-shell";
    inherit version;
    src = lib.fileset.toSource {
      root = ../desktop/macos;
      fileset = lib.fileset.fileFilter (f: f.hasExt "m" || f.hasExt "h" || f.name == "compile.sh") ../desktop/macos;
    };
    buildPhase = "bash compile.sh lucena-shell ${lib.optionalString selfTest "-DLUCENA_SELFTEST tests/SelfTest.m"}";
    installPhase = "install -D lucena-shell $out/bin/lucena-shell";
  };

  app = { selfTest ? false, public ? false }: stdenvNoCC.mkDerivation (final: {
    pname = "lucena-trainer-app";
    inherit version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        (lib.fileset.fileFilter (f: !(f.hasExt "m" || f.hasExt "h")) ../desktop/macos)
        ../data/engines.json
        ../web/public/icon.svg
        ../LICENSE
        ../THIRD_PARTY.md
        ../server/maia3/LICENSE
      ];
    };
    nativeBuildInputs = [ python3 rcodesign resvg stdenv.cc.bintools.bintools ];
    dontConfigure = true;
    dontBuild = true;
    installPhase = ''
      runHook preInstall
      mkdir -p $out/Applications
      python3 desktop/macos/bundle.py build --version ${version} \
        --shell ${final.passthru.shell}/bin/lucena-shell --server ${lib.getExe server} \
        --stockfish ${lib.getExe' stockfish "stockfish"} --stockfish-name "Stockfish ${stockfish.version}" \
        --lc0 ${lib.getExe' lc0 "lc0"} --lc0-name "Lc0 ${lc0.version}" \
        --maia3 ${lib.getExe maia3} \
        --web ${web} --openings ${data.openings} --networks ${data.networks} \
        --references ${symlinkJoin { name = "lucena-references"; paths = references; }} \
        --engines data/engines.json --icon web/public/icon.svg --notice LICENSE --notice THIRD_PARTY.md --maia3-licence server/maia3/LICENSE \
        ${lib.optionalString public "--public"} --out "$out/Applications/Lucena Trainer.app"
      runHook postInstall
    '';
    # Stripping or signing again would break the seal of the bundle.
    dontFixup = true;
    passthru = {
      selfTest = app { selfTest = true; };
      shell = shell { inherit selfTest; };
    };
    meta = {
      description = "Local chess database with explorer and engine analysis";
      license = lib.licenses.gpl3Plus;
      platforms = [ "aarch64-darwin" ];
    };
  });
  # `hdiutil` does not work in the build sandbox, so xorriso writes the file system and udif.py the disk image.
  image = bundle: suffix: runCommand "lucena-trainer-dmg-${version}" {
    nativeBuildInputs = [ python3 xorriso ];
    passthru = { inherit bundle; fileName = "Lucena-Trainer-${version}${suffix}.dmg"; };
  } ''
    mkdir -p $out root
    cp -R "${bundle}/Applications/Lucena Trainer.app" root/
    chmod -R u+w root
    ln -s /Applications root/Applications
    # Rock Ridge keeps long names, links and permissions; macOS mounts this file system like any other. HFS+ from
    # xorriso would add Finder information to every file, which breaks the signature.
    xorriso -as mkisofs -quiet -V "Lucena Trainer" -R -uid 0 -gid 0 -o image.iso root
    python3 ${../desktop/macos/udif.py} image.iso "$out/Lucena-Trainer-${version}${suffix}.dmg"
  '';
in
rec {
  bundle = app { };
  dmg = image bundle "";
  # Without the network whose licence is not stated.
  dmgPublic = image (app { public = true; }) "-public";
}
