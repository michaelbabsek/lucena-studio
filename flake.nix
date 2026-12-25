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
          data = pkgs.callPackage ./nix/data.nix { inherit (own) indexer maia3; };
          macos = pkgs.callPackage ./nix/macos.nix {
            inherit (own) server maia3 web;
            inherit data version;
            references = [ own.broadcasts own.lichess ];
          };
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
              fileset = lib.fileset.unions [ ./server/Cargo.toml ./server/Cargo.lock ./server/rustfmt.toml ./server/deny.toml ./server/core ./server/maia3 ./server/src ./server/tests ./server/demo ];
            };
            cargoLock.lockFile = ./server/Cargo.lock;
            # nixpkgs' setup hook switches to a system SQLite; use the source pinned in Cargo.lock instead.
            postConfigure = "export LIBSQLITE3_SYS_USE_PKG_CONFIG=0";
            cargoTestFlags = [ "--workspace" ];
            nativeCheckInputs = [ pkgs.stockfish ];
            __darwinAllowLocalNetworking = true; # the tests start the program on 127.0.0.1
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
              fileset = lib.fileset.unions [ ./server/Cargo.toml ./server/Cargo.lock ./server/core ./server/maia3/Cargo.toml ];
            };
            cargoLock.lockFile = ./server/Cargo.lock;
            postPatch = "mkdir src maia3/src && echo 'fn main() {}' | tee src/main.rs > maia3/src/main.rs";
            postConfigure = "export LIBSQLITE3_SYS_USE_PKG_CONFIG=0";
            cargoBuildFlags = [ "--package" "lucena-core" ];
            doCheck = false; # tested with the server
            meta.mainProgram = "lucena-index";
          };

          # A program of its own, because its licence is not that of the server.
          maia3 = pkgs.rustPlatform.buildRustPackage {
            pname = "maia3-uci";
            inherit version;
            src = lib.fileset.toSource {
              root = ./server;
              fileset = lib.fileset.unions [ ./server/Cargo.toml ./server/Cargo.lock ./server/core/Cargo.toml ./server/maia3 ];
            };
            cargoLock.lockFile = ./server/Cargo.lock;
            postPatch = "mkdir -p src core/src/bin && echo 'fn main() {}' | tee src/main.rs core/src/bin/lucena-index.rs > core/src/lib.rs";
            cargoBuildFlags = [ "--package" "maia3-uci" ];
            cargoTestFlags = [ "--package" "maia3-uci" ];
            # Compares the results of the real networks with those of the published code.
            preCheck = "export LUCENA_TEST_MAIA3=${data.networks}";
            meta = {
              description = "Runs the Maia-3 networks as a UCI engine";
              license = lib.licenses.agpl3Only;
              mainProgram = "maia3-uci";
            };
          };

          fonts = pkgs.callPackage ./nix/fonts.nix { };

          web = pkgs.callPackage ./nix/web.nix { inherit (own) fonts; inherit version; };

          inherit (data.references) broadcasts lichess;
          inherit (data) engines openings;

          default =
            let
              program = app {
                name = "lucena-trainer";
                references = [ "${own.broadcasts}/broadcasts.sqlite" "${own.lichess}/lichess.sqlite" ];
              };
            in
            if pkgs.stdenv.hostPlatform.isDarwin then program
            else pkgs.callPackage ./nix/linux.nix { inherit program; };

          # Same program without the large reference databases, used by the browser tests.
          slim = app { name = "lucena-trainer-slim"; references = [ ]; };
        } // lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
          app = macos.bundle;
          inherit (macos) dmg;
          dmg-public = macos.dmgPublic;
        });

      darwinModules.default = { lib, pkgs, ... }: {
        imports = [ ./nix/module.nix ];
        programs.lucena-trainer.package = lib.mkDefault self.packages.${pkgs.stdenv.hostPlatform.system}.app;
      };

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
              # The development shell sets these for the source; the finished program brings its own.
              if [ -z "''${LUCENA_BIN:-}" ]; then unset LUCENA_ENGINES LUCENA_OPENINGS LUCENA_REFERENCES; fi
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
        # The pictures of the documentation, taken from the real program with its reference databases.
        screenshots = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-screenshots";
            runtimeInputs = [ pkgs.nodejs_24 pkgs.pngquant ];
            text = ''
              if [ ! -f data/sources.json ]; then echo "Run this in the project folder." >&2; exit 1; fi
              export PLAYWRIGHT_BROWSERS_PATH=${pkgs.playwright-driver.browsers}
              export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=true
              if [ -z "''${LUCENA_BIN:-}" ]; then unset LUCENA_ENGINES LUCENA_OPENINGS LUCENA_REFERENCES; fi
              export LUCENA_BIN=''${LUCENA_BIN:-${lib.getExe own.default}}
              target=$PWD/docs/images
              dir=$(mktemp -d)
              trap 'rm -rf "''${dir:?}"' EXIT
              cp -R ${own.web.e2e}/. "$dir"
              chmod -R u+w "$dir"
              export LUCENA_SCREENSHOTS=$dir/images
              mkdir -p "$LUCENA_SCREENSHOTS" "$target"
              (cd "$dir" && node node_modules/@playwright/test/cli.js test --config playwright.screenshots.config.ts "$@")
              for image in "$LUCENA_SCREENSHOTS"/*.png; do
                pngquant --force --skip-if-larger --speed 1 --quality 80-98 --output "$image" "$image" || [ $? -ge 98 ]
                cp "$image" "$target/"
              done
              echo "Pictures are in docs/images."
            '';
          });
          meta.description = "Takes the pictures of the documentation again";
        };
        dev = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-dev";
            text = ''
              if [ ! -f scripts/dev.sh ]; then echo "Run this in the project folder." >&2; exit 1; fi
              exec nix --extra-experimental-features "nix-command flakes" develop .#default --command scripts/dev.sh "$@"
            '';
          });
          meta.description = "Server and web app from the source, with hot reload";
        };
        audit = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-audit";
            runtimeInputs = [ pkgs.cargo-deny pkgs.cargo pkgs.pnpm_11 pkgs.nodejs_24 ];
            text = ''
              (cd server && cargo deny --workspace check)
              (cd web && pnpm audit)
            '';
          });
          meta.description = "Checks all dependencies for known vulnerabilities (needs network)";
        };
      } // lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
        # Apple's codesign and hdiutil do not work in the build sandbox.
        mac-checks = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-mac-checks";
            text = ''
              export PATH=${lib.makeBinPath [ pkgs.python3 pkgs.cctools ]}:$PATH
              python3 ${./desktop/macos}/check_bundle.py --version ${version} --apple \
                "${own.app}/Applications/Lucena Trainer.app" --dmg "${own.dmg}/${own.dmg.fileName}"
              python3 ${./desktop/macos}/check_bundle.py --version ${version} --apple \
                "${own.dmg-public.bundle}/Applications/Lucena Trainer.app" --dmg "${own.dmg-public}/${own.dmg-public.fileName}"
              bash ${./nix/check-installer.sh} ${lib.getExe (pkgs.callPackage ./nix/installer.nix { })} \
                "${own.app}/Applications/Lucena Trainer.app"
            '';
          });
          meta.description = "Checks signature, disk image and installer with Apple's tools";
        };
      });

      checks = forSystems (pkgs: own: {
        inherit (own) server maia3 web;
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
        scripts = pkgs.runCommand "lucena-scripts" { nativeBuildInputs = [ pkgs.shellcheck pkgs.nodejs_24 pkgs.python3 ]; } ''
          cd ${lib.fileset.toSource { root = ./.; fileset = lib.fileset.unions [ ./.claude/hooks ./scripts ./desktop ./nix ./data ]; }}
          shellcheck -x scripts/*.sh desktop/macos/*.sh nix/*.sh .claude/hooks/*.sh
          node --check scripts/data.mjs
          python3 -c 'import ast, pathlib; [ast.parse(p.read_text()) for p in pathlib.Path("desktop").rglob("*.py")]'
          touch $out
        '';
        versions = assert lib.assertMsg
          (lib.all (v: v == version) [
            (lib.importJSON ./web/package.json).version
            (lib.importTOML ./server/core/Cargo.toml).package.version
            (lib.importTOML ./server/maia3/Cargo.toml).package.version
          ])
          "server, core, maia3 and web have different versions"; pkgs.emptyFile;
      } // lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
        bundle = pkgs.runCommand "lucena-bundle-check" { nativeBuildInputs = [ pkgs.python3 pkgs.cctools pkgs.rcodesign ]; } ''
          python3 ${./desktop/macos}/check_bundle.py --version ${version} "${own.app}/Applications/Lucena Trainer.app"
          python3 ${./desktop/macos}/check_bundle.py --version ${version} "${own.dmg-public.bundle}/Applications/Lucena Trainer.app"
          touch $out
        '';
        self-test-builds = own.app.selfTest.shell;
        module = import ./nix/check-module.nix { inherit pkgs; module = self.darwinModules.default; };
      });

      devShells = forSystems (pkgs: own:
        let
          data = pkgs.callPackage ./nix/data.nix { inherit (own) indexer maia3; };
          tools = {
            packages = with pkgs; [ cargo rustc clippy rustfmt rust-analyzer cargo-deny nodejs_24 pnpm_11 stockfish lc0 zstd ];
            PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
            LUCENA_TEST_STOCKFISH = lib.getExe' pkgs.stockfish "stockfish";
            # Apple's own git and python3 look for themselves in DEVELOPER_DIR and fail with the SDK of Nix. The compiler
            # does not need it.
            # Development must not touch the user's own games: a newer schema would lock out the installed program.
            shellHook = ''
              unset DEVELOPER_DIR
              LUCENA_DATA_DIR=''${LUCENA_DEV_DATA_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)/.data/dev}
              export LUCENA_DATA_DIR
            '';
          };
        in
        {
          # The same engines, networks and databases as in the finished program.
          default = pkgs.mkShell (tools // {
            LUCENA_FONTS = own.fonts;
            LUCENA_ENGINES = data.engines;
            LUCENA_OPENINGS = data.openings;
            LUCENA_REFERENCES = "${own.broadcasts}/broadcasts.sqlite:${own.lichess}/lichess.sqlite";
          });
          # Only what comes ready-made from the binary cache. Enough to build and test, without the 680 MB of data.
          tools = pkgs.mkShell tools;
        });
    };
}
