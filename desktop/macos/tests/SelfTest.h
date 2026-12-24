#import "../Browser.h"
#import "../Server.h"

/// Only in the test build (`nix build .#app.selfTest`): drives the real windows, answers the dialogs and writes
/// `result.txt` and pictures of the pages to the folder in LUCENA_SELFTEST. Quits at the end.
void RunSelfTest(Browser *browser, Server *server);
