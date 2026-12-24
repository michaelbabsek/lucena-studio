# nix-darwin module `programs.lucena-trainer` (flake output darwinModules.default).
{ config, lib, pkgs, ... }:
let
  cfg = config.programs.lucena-trainer;
  installer = pkgs.callPackage ./installer.nix { };
in
{
  options.programs.lucena-trainer = {
    enable = lib.mkEnableOption "Lucena Trainer, a local chess database with engine analysis";
    package = lib.mkOption {
      type = lib.types.package;
      description = "Package with the app at `Applications/Lucena Trainer.app`.";
    };
  };

  config = lib.mkIf cfg.enable {
    # nix-darwin runs only activation scripts with known names. A failure must not stop the rest.
    system.activationScripts.postActivation.text = ''
      ${lib.getExe installer} ${lib.escapeShellArg "${cfg.package}/Applications/Lucena Trainer.app"} /Applications \
        || echo "lucena-trainer: the app was not installed, see above" >&2
    '';
  };
}
