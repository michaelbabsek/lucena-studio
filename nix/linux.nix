# The program with an entry for the application menu. It opens the app in the default browser; the terminal window
# shows the messages of the server and ends it when it closes.
{ symlinkJoin, makeDesktopItem, runCommand, program }:
symlinkJoin {
  inherit (program) name meta;
  paths = [
    program
    (makeDesktopItem {
      name = "lucena-trainer";
      desktopName = "Lucena Trainer";
      comment = "Chess database and analysis";
      exec = "lucena-trainer --open";
      icon = "lucena-trainer";
      terminal = true;
      categories = [ "Game" "BoardGame" ];
    })
    (runCommand "lucena-icon" { } "install -D -m 644 ${../web/public/icon.svg} $out/share/icons/hicolor/scalable/apps/lucena-trainer.svg")
  ];
}
