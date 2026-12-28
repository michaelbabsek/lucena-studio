# Questions and problems

[Contents](README.md)

## Where is my data?

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Lucena Studio` |
| Linux | `~/.local/share/lucena-studio` (or `$XDG_DATA_HOME/lucena-studio`) |

Your games, folders, layouts, repertoire, training progress and settings are in the file `lucena.sqlite` there. Games you
fetched from accounts of other players are beside it in `online.sqlite`. To use another folder, start the program with `--data DIR`, or set `LUCENA_DATA_DIR`.

The public databases are not part of it; they come with the program.

## How do I back up or move to another computer?

1. Quit the program.
2. Copy the whole data folder.

On the new computer, install Lucena Studio ([docs/install.md](../install.md)), quit it, and put your copy in the place
of its data folder. A database written by a newer version does not open in an older one, so keep the program up to date.

To take only the games to another chess program, use [Export all my games](games.md#export-everything).

## Does it work offline?

Yes. Games, databases, engines, training and playing need no network once the program is installed.

## What goes over the network?

The program's server makes no requests and listens on your own computer only. The page contacts other services only
when you ask for it:

- **Masters live** in **Moves played**: each position you look at with that source is sent to `explorer.lichess.org`.
  Opening one of its games fetches it from there.
- **Get games from Lichess or Chess.com**: your browser asks the service directly and sends the user name and from when
  on games are wanted. As with every website, the service sees your IP address.
- **Get games** for [another player](players-and-tournaments.md#games-from-lichess-or-chesscom): the same, with the user
  name you typed.

## Common problems

**A player has fewer games than I expect.** Check the filters: with a time control chosen, games that state none are left
out. Other spellings of the name are not included until you
[connect them](players-and-tournaments.md#pin-players-and-connect-their-names).

**"The server does not answer."** Is Lucena Studio still running? The page continues by itself once it is back. Changes
made meanwhile stay in the window and are saved then. The terminal in which it was started shows what happened.

**The program does not start: it cannot listen on the address.** Another program uses the port. Start with `--port N`.

**An engine window says no engines are installed, or Maia is missing.** Without Nix, engines and networks may not
have been set up. See [What the scripts do](../install.md#what-the-scripts-do).

**"Too many engines are running."** Stop or close another engine window, then choose **Restart engine**.

**A file is not imported.** Unpack 7z or RAR archives first, and export ChessBase or Scid databases as PGN. For faulty
games, use **Save error list**. See [Import PGN files](games.md#import-pgn-files).

**Some games of an import are missing.** They may be duplicates of games in another folder. See
[duplicates](games.md#import-pgn-files).

**Training finds nothing in my games.** Under **Names and more games**, choose the name exactly as the games spell it.

**Lichess or Chess.com does not answer.** Check the user name and your connection. If the service limits requests,
wait a minute. You can also download your games as PGN there and import the file.

**A detached window does not appear.** See [Windows of their own](workspace.md#windows-of-their-own).

**An export does not show up.** Look in the downloads folder of your browser.
