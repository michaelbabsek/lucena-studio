{
  description = "Lucena Studio: chess database, explorer and engine analysis in the browser";

  # Pinned to a nixpkgs-unstable revision that was at least a week old when it was chosen.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/23bf3288d87fd6d46b0f2ef6e7050b770839f5d6";

  outputs = { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      forSystems = f: lib.genAttrs [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ]
        (system: f nixpkgs.legacyPackages.${system} self.packages.${system});
      cargoToml = lib.importTOML ./wasm/Cargo.toml;
      inherit (cargoToml.package) version;
      wasmEnv = pkgs: import ./nix/wasm-env.nix { inherit lib; inherit (pkgs) llvmPackages lld; };
    in
    {
      packages = forSystems (pkgs: own:
        let
          data = pkgs.callPackage ./nix/data.nix { inherit (own) indexer; };
          # The local file host with the built page and its data.
          app = { name, siteData }: pkgs.writeShellApplication {
            inherit name;
            text = ''
              export LUCENA_WEB_DIR=''${LUCENA_WEB_DIR:-${own.web}}
              export LUCENA_SITE_DATA=''${LUCENA_SITE_DATA:-${siteData}}
              exec ${lib.getExe pkgs.nodejs_24} ${host}/serve.mjs "$@"
            '';
            meta = {
              description = "Chess database with explorer and engine analysis, runs in the browser";
              license = lib.licenses.gpl3Plus;
              mainProgram = name;
            };
          };
          host = lib.fileset.toSource { root = ./scripts; fileset = lib.fileset.unions [ ./scripts/serve.mjs ./scripts/site.mjs ./scripts/legal.mjs ]; };
        in
        {
          # The program of the page: storage, explorer and searches.
          wasm = pkgs.callPackage ./nix/wasm.nix { inherit version; };

          # Builds the reference databases. Contains only the storage crate, so that other changes
          # do not rebuild 200,000 games.
          indexer = pkgs.rustPlatform.buildRustPackage {
            pname = "lucena-index";
            inherit version;
            src = lib.fileset.toSource {
              root = ./wasm;
              fileset = lib.fileset.unions [ ./wasm/Cargo.toml ./wasm/Cargo.lock ./wasm/core ];
            };
            cargoLock.lockFile = ./wasm/Cargo.lock;
            postPatch = "mkdir src && touch src/lib.rs";
            # nixpkgs' setup hook switches to a system SQLite; use the source pinned in Cargo.lock instead.
            postConfigure = "export LIBSQLITE3_SYS_USE_PKG_CONFIG=0";
            cargoBuildFlags = [ "--package" "lucena-core" ];
            doCheck = false; # tested with the rest, see `checks`
            meta.mainProgram = "lucena-index";
          };

          fonts = pkgs.callPackage ./nix/fonts.nix { };

          web = pkgs.callPackage ./nix/web.nix { inherit (own) fonts wasm; inherit version; };

          inherit (data.references) broadcasts lichess;
          inherit (data) engines openings;

          # The folder /data/ of the page.
          site-data = data.siteData data.offered;

          default = app { name = "lucena-studio"; siteData = own.site-data; };

          # Without the large reference databases, used by the browser tests.
          slim = app { name = "lucena-studio-slim"; siteData = data.siteData [ ]; };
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
              # The development shell sets this for the source; the finished program brings its own.
              if [ -z "''${LUCENA_BIN:-}" ]; then unset LUCENA_SITE_DATA; fi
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
              if [ -z "''${LUCENA_BIN:-}" ]; then unset LUCENA_SITE_DATA; fi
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
        # The page at Cloudflare, see docs/development/hosting.md. It uploads only with --deploy.
        cloudflare = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-cloudflare";
            runtimeInputs = [ pkgs.nodejs_24 pkgs.wrangler ];
            text = ''
              export LUCENA_WEB_DIR=${own.web} LUCENA_SITE_DATA=${own.site-data}
              exec node ${./scripts}/cloudflare.mjs "$@"
            '';
          });
          meta.description = "Puts the page online at Cloudflare";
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
          meta.description = "The app from the source, with hot reload";
        };
        audit = {
          type = "app";
          program = lib.getExe (pkgs.writeShellApplication {
            name = "lucena-audit";
            runtimeInputs = [ pkgs.cargo-deny pkgs.cargo pkgs.pnpm_11 pkgs.nodejs_24 ];
            text = ''
              (cd wasm && cargo deny --workspace check)
              (cd web && pnpm audit)
            '';
          });
          meta.description = "Checks all dependencies for known vulnerabilities (needs network)";
        };
      });

      checks = forSystems (pkgs: own: {
        inherit (own) wasm web;
        # The same code as a native program: faster to test, and with a real Stockfish.
        tests = pkgs.rustPlatform.buildRustPackage {
          pname = "lucena-tests";
          inherit version;
          src = lib.fileset.toSource {
            root = ./wasm;
            fileset = lib.fileset.unions [ ./wasm/Cargo.toml ./wasm/Cargo.lock ./wasm/rustfmt.toml ./wasm/core ./wasm/src ./wasm/demo ];
          };
          cargoLock.lockFile = ./wasm/Cargo.lock;
          postConfigure = "export LIBSQLITE3_SYS_USE_PKG_CONFIG=0";
          dontBuild = true;
          cargoTestFlags = [ "--workspace" ];
          nativeCheckInputs = [ pkgs.stockfish ];
          preCheck = "export LUCENA_TEST_STOCKFISH=${lib.getExe' pkgs.stockfish "stockfish"}";
          installPhase = "touch $out";
          dontFixup = true;
        };
        lint = self.checks.${pkgs.stdenv.hostPlatform.system}.tests.overrideAttrs (old: {
          pname = "lucena-lint";
          nativeBuildInputs = old.nativeBuildInputs ++ [ pkgs.clippy pkgs.rustfmt ];
          env = (old.env or { }) // wasmEnv pkgs;
          dontBuild = false;
          # Natively with the tests, and for the browser, where other parts of the code are used.
          buildPhase = ''
            cargo fmt --all --check
            cargo clippy --offline --workspace --all-targets -- -D warnings
            cargo clippy --offline --package lucena --lib --target wasm32-unknown-unknown -- -D warnings
          '';
          doCheck = false;
        });
        scripts = pkgs.runCommand "lucena-scripts" {
          nativeBuildInputs = [ pkgs.shellcheck pkgs.nodejs_24 ];
          __darwinAllowLocalNetworking = true; # the tests start the host on 127.0.0.1
        } ''
          cd ${lib.fileset.toSource { root = ./.; fileset = lib.fileset.unions [ ./.claude/hooks ./scripts ./data ./wasm/build.sh ]; }}
          shellcheck -x scripts/*.sh wasm/*.sh .claude/hooks/*.sh
          for file in scripts/*.mjs; do node --check "$file"; done
          node --test scripts/*.test.mjs
          touch $out
        '';
        versions = assert lib.assertMsg
          (lib.all (v: v == version) [
            (lib.importJSON ./web/package.json).version
            (lib.importTOML ./wasm/core/Cargo.toml).package.version
          ])
          "wasm, core and web have different versions"; pkgs.emptyFile;
      });

      devShells = forSystems (pkgs: own:
        let
          tools = wasmEnv pkgs // {
            packages = with pkgs; [
              cargo rustc clippy rustfmt rust-analyzer cargo-deny wasm-bindgen-cli binaryen
              nodejs_24 pnpm_11 shellcheck stockfish zstd
            ];
            PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
            LUCENA_TEST_STOCKFISH = lib.getExe' pkgs.stockfish "stockfish";
            # Apple's own git and python3 look for themselves in DEVELOPER_DIR and fail with the SDK of Nix. The compiler
            # does not need it.
            shellHook = "unset DEVELOPER_DIR";
          };
        in
        {
          # The same engines, networks and databases as in the finished program.
          default = pkgs.mkShell (tools // {
            LUCENA_FONTS = own.fonts;
            LUCENA_SITE_DATA = own.site-data;
          });
          # Only what comes ready-made from the binary cache. Enough to build and test, without the 680 MB of data.
          tools = pkgs.mkShell tools;
        });
    };
}
