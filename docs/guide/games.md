# Games

[Contents](README.md)

## Files

The files sit at the left of every layout. ⌘B (Ctrl+B) shows or hides them, and you can drag their edge to make them
wider. They have three parts:

- **My games** and your folders.
- **Look up**: the public databases **Broadcasts 2026** and **Lichess 2013**, **Lichess masters** (live), and the
  folder **Classics** with a few annotated games that come with the program.
- **Saved filters**, once you have saved one.

Below them are the games of the chosen entry. Click a game to open it on the current board. ⌘-click (Ctrl+click) opens
it on a new one. A game opens at a telling moment where the program can find one, for example the biggest swing or a
marked blunder. Your own games open from your side of the board.

Use the search field for a player, and the list below it for the order. **Table** shows the same games in the
[game table](#the-game-table).

**Lichess masters** is not a list of files. It opens [Moves played](analysis.md#moves-played) with that source, which
asks Lichess about positions ([what is sent](faq.md#what-goes-over-the-network)).

![The files with folders, public databases and the list of games](../images/files.png)

## Folders

Choose the folder button above the files, or **File → New folder…**. A folder can lie below another one.

The **Actions** button on a folder offers **New subfolder**, **Rename**, **Export as PGN** and **Delete**. Deleting a
folder deletes its games. Folders below it stay and move to the top level. The dialog offers **Save as PGN first**.

## Import PGN files

Choose **File → Import PGN files…**, or drop files anywhere on the page. In the dialog you can also choose a
**Folder of files** or **Paste text**.

The program reads:

- PGN files, also packed as ZIP or GZ. Unpack other archives such as 7z or RAR first.
- Text in UTF-8, UTF-16 and the old Windows encoding, so umlauts survive.
- German piece letters (K, D, T, L, S). A single game must not mix German and English letters.

Databases of ChessBase or Scid must be exported as PGN first. Chess variants such as Chess960 are not supported.

Under **Add to**, pick a folder or **New folder…**. **Skip duplicates** is on by default. A duplicate is a game with the
same players, date, result and moves as one that is already stored. Comments do not count.

The import goes on if you close the dialog, but not if you close the page or quit the app. At the end you see how many
games were imported, skipped as duplicates or faulty. **Save error list** writes the faulty ones to a CSV file with the
reason. **View games** shows the folder.

![The import dialog with chosen files and the target folder](../images/import.png)

## Get games from Lichess or Chess.com

Choose **File → Get games from Lichess or Chess.com…**, pick the service, type the user name and choose **Get games**.
Each account gets its own folder.

Later, **Get new games** fetches only what is new, and **Update all** does so for every account. The other buttons of an
account are **Fetch everything again (stored games are skipped)** and **Remove from this list (the games stay)**. You
can cancel a running download; the games fetched so far are stored.

![The dialog for accounts, with a user name and the list of accounts](../images/account.png)

## Your name, and "me against someone"

Choose **File → My name…** and tick the names you play under, or type one. Write them as they appear in the games.
Capitals do not matter. Several names are fine.

Your games then show your result, your colour and your opponent, instead of White and Black. Sorting and filters use
your side as well: **Strongest opponents first**, **My highest Elo first**, **Won**, **Lost**, **With White**.
[Training](training.md), the [player profile](players-and-tournaments.md) and the
[repertoire](openings.md#repertoire-gaps) use the names too.

## The game table

Choose **Table** in the files, or add the **Game table** window. Pick a folder or database at the top left.

![The game table with filters and selected games](../images/game-table.png)

### Sort and filter

Click a column heading to sort by it; click again to turn the order round.

**Filter** opens these fields: player (or opponent) and colour, result, Elo (of both, of either, of the player or of
the opponent; for your own games, of the opponent or yours), date, **ECO code** (B90, or B9 for B90 to B99),
**Tournament**, **Moves**, **Same position as** a board, and **Only games with comments**.

In a player field every word must occur in the name, in any order, so "magnus carlsen" finds "Carlsen, Magnus". Accents
do not matter. Put a name in quotes to get exactly that name, and separate several names with semicolons. A date can be
`2026`, `2026-03` or `15.3.2026`.

To keep a filter, type a **Name for this filter** and choose **Save filter**. It appears in the files under
**Saved filters**.

### Select and act

Click opens a game. Tick the boxes, ⌘-click or Shift-click to select several, or choose **Select all**. Then:

- **Export selection**, or **Export all** when nothing is selected, writes a PGN file.
- **Copy as PGN** puts up to 200 games in the clipboard.
- **Move to a folder…** moves your own games. In a public database it is **Copy to my games…**.
- **Delete games…** removes your own games, after asking.

You can also drag games onto one of your folders in the files. That moves your own games and copies public ones.

With the keyboard: arrows move, Enter opens, ⌘Enter (Ctrl+Enter) opens on a new board, Space selects, Shift with arrows
extends, ⌘A (Ctrl+A) selects all, ⌘C (Ctrl+C) copies, Delete removes, Esc clears the selection.

## Save a game

Press ⌘S (Ctrl+S) or choose **Game → Save game…**. Fill in the names, ratings, result, date, event, round and place,
and pick a folder. For a game that is already stored, **Save** overwrites it and **Save as new game** keeps both.

**Game → Copy game as PGN** and **Copy position as FEN** put the game or position in the clipboard. To enter a position
or paste a game, choose **Game → Paste position or game…**: paste a FEN or PGN, or place the pieces yourself.

## Export everything

**File → Export all my games** writes all your games to `my-games.pgn`. The Classics are not included. For a full
backup, including folders, layouts and training, copy the [data folder](faq.md#where-is-my-data) instead.
