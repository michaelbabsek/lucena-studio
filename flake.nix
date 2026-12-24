{
  description = "Lucena Trainer: local chess database, explorer and engine analysis";

  # Pinned to a nixpkgs-unstable revision that was at least a week old when it was chosen.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/23bf3288d87fd6d46b0f2ef6e7050b770839f5d6";

  outputs = { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      forSystems = f: lib.genAttrs [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ]
        (system: f nixpkgs.legacyPackages.${system} self.packages.${system});
      cargoToml = lib.importTOML ./server/Cargo.toml;
      inherit (cargoToml.package) version;
    in
    {
      packages = forSystems (pkgs: own:
        let
          data = pkgs.callPackage ./nix/data.nix { inherit (own) indexer; };
          app = { name, references }: pkgs.writeShellApplication {
            inherit name;
            text = ''
              export LUCENA_WEB_DIR=''${LUCENA_WEB_DIR:-${own.web}}
              export LUCENA_ENGINES=''${LUCENA_ENGINES:-${data.engines}}
              export LUCENA_OPENINGS=''${LUCENA_OPENINGS:-${data.openings}}
              export LUCENA_REFERENCES=''${LUCENA_REFERENCES-${lib.concatStringsSep ":" references}}
              exec ${lib.getExe own.server} "$@"
            '';
            meta = {
              description = "Local chess database with explorer and engine analysis";
              license = lib.licenses.gpl3Plus;
              mainProgram = name;
            };
          };
        in
        {
          server = pkgs.rustPlatform.buildRustPackage {
            pname = "lucena";
            inherit version;
            src = lib.fileset.toSource {
              root = ./server;
              fileset = lib.fileset.unions [ ./server/Cargo.toml ./server/Cargo.lock ./server/rustfmt.toml ./server/deny.toml ./server/core ./server/src ./server/demo ];
            };
            cargoLock.lockFile = ./server/Cargo.lock;
            # nixpkgs' setup hook switches to a system SQLite; use the source pinned in Cargo.lock instead.
            postConfigure = "export LIBSQLITE3_SYS_USE_PKG_CONFIG=0";
            cargoTestFlags = [ "--workspace" ];
            nativeCheckInputs = [ pkgs.stockfish ];
            preCheck = "export LUCENA_TEST_STOCKFISH=${lib.getExe' pkgs.stockfish "stockfish"}";
            meta.mainProgram = "lucena";
          };

          # Builds the reference databases. Contains only the storage crate, so that changes to the server
          # do not rebuild 200,000 games.
          indexer = pkgs.rustPlatform.buildRustPackage {
            pname = "lucena-index";
            inherit version;
            src = lib.fileset.toSource {
              root = ./server;
              fileset = lib.fileset.unions [ ./server/Cargo.toml ./server/Cargo.lock ./server/core ];
            };
            cargoLock.lockFile = ./server/Cargo.lock;
            postPatch = "mkdir src && echo 'fn main() {}' > src/main.rs";
            postConfigure = "export LIBSQLITE3_SYS_USE_PKG_CONFIG=0";
            cargoBuildFlags = [ "--package" "lucena-core" ];
            doCheck = false; # tested with the server
            meta.mainProgram = "lucena-index";
          };

          fonts = pkgs.callPackage ./nix/fonts.nix { };

          web = pkgs.callPackage ./nix/web.nix { inherit (own) fonts; inherit version; };

          inherit (data.references) broadcasts lichess;

          default = app {
            name = "lucena-trainer";
            references = [ "${own.broadcasts}/broadcasts.sqlite" "${own.lichess}/lichess.sqlite" ];
          };

          # Same program without the large reference databases, used by the browser tests.
          slim = app { name = "lucena-trainer-slim"; references = [ ]; };
        });

      apps = forSystems (pkgs: own: {
        # Browser tests need a real browser and an open port, so they run outside the build sandbox.
        e2e = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-e2e";
            runtimeInputs = [ pkgs.nodejs_24 ];
            text = ''
              export PLAYWRIGHT_BROWSERS_PATH=${pkgs.playwright-driver.browsers}
              export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=true
              export LUCENA_BIN=''${LUCENA_BIN:-${lib.getExe own.slim}}
              dir=$(mktemp -d)
              trap 'rm -rf "''${dir:?}"' EXIT
              cp -R ${own.web.e2e}/. "$dir"
              chmod -R u+w "$dir"
              cd "$dir"
              node node_modules/@playwright/test/cli.js test "$@"
            '';
          });
          meta.description = "Browser tests against the real program";
        };
        audit = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-audit";
            runtimeInputs = [ pkgs.cargo-deny pkgs.cargo pkgs.pnpm_11 pkgs.nodejs_24 ];
            text = ''
              (cd server && cargo deny check)
              (cd web && pnpm audit)
            '';
          });
          meta.description = "Checks all dependencies for known vulnerabilities (needs network)";
        };
      });

      checks = forSystems (pkgs: own: {
        inherit (own) server web;
        lint = own.server.overrideAttrs (old: {
          pname = "lucena-lint";
          nativeBuildInputs = old.nativeBuildInputs ++ [ pkgs.clippy pkgs.rustfmt pkgs.cargo-deny ];
          buildPhase = ''
            cargo fmt --all --check
            cargo clippy --offline --workspace --all-targets -- -D warnings
          '';
          doCheck = false;
          installPhase = "touch $out";
          dontFixup = true;
        });
      });

      devShells = forSystems (pkgs: own: {
        default = let data = pkgs.callPackage ./nix/data.nix { inherit (own) indexer; }; in pkgs.mkShell {
          packages = with pkgs; [ cargo rustc clippy rustfmt rust-analyzer cargo-deny nodejs_24 pnpm_11 stockfish lc0 zstd ];
          PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
          PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
          LUCENA_FONTS = own.fonts;
          LUCENA_ENGINES = data.engines;
          LUCENA_OPENINGS = data.openings;
        };
      });
    };
}
