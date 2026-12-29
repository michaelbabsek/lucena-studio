# Questions and problems

[Contents](README.md)

## Where is my data?

In your browser, on your computer: games, folders, repertoires, training progress, settings and layouts. There is no folder
that you could open.

- **Each browser has its own.** What you store in Chrome is not in Firefox. The same goes for each profile of a browser.
- **Each address has its own**, also each port. Always open the address that the program prints at the start,
  normally `http://127.0.0.1:7327`. Under `localhost` you find an empty program.
- **Clearing the site data of the browser deletes your games.** So does a cleaning program that does the same. Make
  [backups](#how-do-i-back-up-or-move-to-another-computer).

Private windows are not supported. With an [account](account.md), if your installation offers them, a copy is in the cloud as well.

## How do I back up or move to another computer?

1. Choose **File → Save a backup of everything**. The browser puts `lucena-<date>.sqlite` into your
   downloads, and `online-<date>.sqlite` if you have fetched games of other players.
2. Keep it somewhere safe, best not only on this computer.

To bring it back, in another browser or on another computer as well, choose **File → Restore a backup…**, then the file or both, then
**Replace everything**.

**It replaces everything** that is in this browser: games, folders, repertoires, training, settings and layouts. All open tabs of
Lucena Studio load again. To keep what is there, save a backup of it before.

A backup of a newer version does not open in an older one, so keep the program up to date.

To take only the games to another chess program, use [Export all my games](games.md#export-everything).

## Where are the games of my earlier version?

Earlier versions kept them in a folder on your disk. They are still there, and you take them over once: see
[Games of an earlier version](../install.md#games-of-an-earlier-version).

## Does it work offline?

Yes. Games, databases, engines, training and playing need no internet once the program is installed. The program itself has to
run, because the browser gets the page from it.

## What goes over the network?

Your games stay in your browser. The page contacts other services only when you ask for it:

- **Masters live** in **Moves played**: each position you look at with that source is sent to `explorer.lichess.org`.
  Opening one of its games fetches it from there.
- **Get games from Lichess or Chess.com**: your browser asks the service directly and sends the user name and from when
  on games are wanted. As with every website, the service sees your IP address.
- **Get games** for [another player](players-and-tournaments.md#games-from-lichess-or-chesscom): the same, with the user
  name you typed.
- **An [account](account.md)**, if your installation offers them and you sign in: your games, repertoires, training and settings go
  to the server that the account window names.

## Common problems

**A player has fewer games than I expect.** Check the filters: with a time control chosen, games that state none are left
out. Other spellings of the name are not included until you
[connect them](players-and-tournaments.md#pin-players-and-connect-their-names).

**"Loading Broadcasts 2026: 40 %" at the top.** At the first start the browser gets the public databases. You can work
meanwhile; they appear by themselves. If you close the page, the download starts again the next time.

**All my games are gone.** Look at the address: is it the one with the right port, in the browser you used before? Then see
[Where is my data?](#where-is-my-data)

**"Your games cannot be opened."** Lucena Studio needs a current browser and does not work in a private window. The page keeps
trying and continues by itself.

**"Not saved" at the top.** The storage does not answer at the moment. Your changes stay in the window and are saved as soon as
that works again, so leave the page open.

**"The tab that did this was closed, please try again."** Several tabs share one storage, and one of them does the work for
all. If you close that one, the others go on, but a change that was just being made may have to be repeated.

**The page cannot be reached.** Is Lucena Studio still running? The terminal in which it was started shows what happened.

**"Port 7327 is used by another program."** Quit that program. Or start with `--port N`; under another port your games are not
there, so [take them along](#how-do-i-back-up-or-move-to-another-computer).

**Lc0 or Maia "needs WebGPU".** They calculate on the graphics processor, and your browser gives no access to it. Try a current
version of Chrome or Edge, and turn on graphics acceleration in its settings. Without it, Stockfish works, but not what needs
Maia: moves by level, pitfalls and the estimated Elo.

**Lc0 and Maia are not in the list of engines.** The program was set up with `--minimal`. See
[What the scripts do](../install.md#what-the-scripts-do).

**"Too many searches are running."** Stop a running review or search in another window, then try again.

**A file is not imported.** Unpack 7z or RAR archives first, and export ChessBase or Scid databases as PGN. For faulty
games, use **Save error list**. See [Import PGN files](games.md#import-pgn-files).

**Some games of an import are missing.** They may be duplicates of games in another folder. See
[duplicates](games.md#import-pgn-files).

**Training finds nothing in my games.** Under **Names and more games**, choose the name exactly as the games spell it.

**Lichess or Chess.com does not answer.** Check the user name and your connection. If the service limits requests,
wait a minute. You can also download your games as PGN there and import the file.

**A detached window does not appear.** See [Windows of their own](workspace.md#windows-of-their-own).

**An export does not show up.** Look in the downloads folder of your browser.
