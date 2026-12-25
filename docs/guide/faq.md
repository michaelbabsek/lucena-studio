# Questions and problems

[Contents](README.md)

## Where is my data?

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Lucena Trainer` |
| Linux | `~/.local/share/lucena-trainer` (or `$XDG_DATA_HOME/lucena-trainer`) |

Your games, folders, layouts, repertoire, training progress and settings are in the file `lucena.sqlite` there. The Mac
app and the program in the browser use the same folder. To use another one, start the program with `--data DIR`, or set
`LUCENA_DATA_DIR`.

The public databases are not part of it; they come with the program.

## How do I back up or move to another computer?

1. Quit the program.
2. Copy the whole data folder.

On the new computer, install Lucena Trainer ([docs/install.md](../install.md)), quit it, and put your copy in the place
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

## Common problems

**macOS will not open the app.** This is expected the first time. See [The Mac app](../install.md#the-mac-app).

**"The server does not answer."** Is Lucena Trainer still running? The page continues by itself once it is back. Changes
made meanwhile stay in the window and are saved then. In the Mac app, **Help → Show Log File** shows what happened.

**The program does not start: it cannot listen on the address.** Another program uses the port. Start with `--port N`.

**An engine window says no engines are installed, or Maia is missing.** Without Nix or the app, engines and networks
may not have been set up. See [What the scripts do](../install.md#what-the-scripts-do).

**"Too many engines are running."** Stop or close another engine window, then choose **Restart engine**.

**A file is not imported.** Unpack 7z or RAR archives first, and export ChessBase or Scid databases as PGN. For faulty
games, use **Save error list**. See [Import PGN files](games.md#import-pgn-files).

**Some games of an import are missing.** They may be duplicates of games in another folder. See
[duplicates](games.md#import-pgn-files).

**My games still show White and Black, or training finds nothing.** Set
[your name](games.md#your-name-and-me-against-someone) exactly as the games spell it.

**Lichess or Chess.com does not answer.** Check the user name and your connection. If the service limits requests,
wait a minute. You can also download your games as PGN there and import the file.

**A detached window does not appear.** See [Windows of their own](workspace.md#windows-of-their-own).

**An export does not show up.** In a browser, look in your downloads folder. The Mac app asks where to save it.
