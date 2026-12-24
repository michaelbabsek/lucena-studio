# Evaluates the nix-darwin module against a stand-in for nix-darwin's options.
{ pkgs, module }:
let
  inherit (pkgs) lib;
  script = enable: (lib.evalModules {
    specialArgs = { inherit pkgs; };
    modules = [
      module
      { programs.lucena-trainer = { inherit enable; }; }
      {
        options.system.activationScripts.postActivation.text = lib.mkOption { type = lib.types.lines; default = ""; };
      }
    ];
  }).config.system.activationScripts.postActivation.text;
in
assert script false == "";
assert lib.hasInfix "/bin/lucena-install" (script true) && lib.hasInfix "Lucena Trainer.app' /Applications" (script true);
pkgs.emptyFile
