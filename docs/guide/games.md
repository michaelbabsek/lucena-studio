# Games

[Contents](README.md)

## Files

A slim bar sits at the left of every layout. Its icons unfold the files, and the same icon folds them away again:

- **My collection** (the database icon) has everything you create: **My games** with your folders, your
  [repertoires](openings.md#your-repertoire) with their colour, and your saved filters. A click on a repertoire opens it;
  the plus sign beside the heading creates one.
- **Look up** (the books) has the [search for players](players-and-tournaments.md#look-up-a-player), the public databases
  **Broadcasts 2026** and **Lichess 2013** (left out for the time being) and **Lichess masters** (live).

⌘B (Ctrl+B) or the icon at the bottom of the bar shows or hides the files, and you can drag their edge to make them wider.
Point at an entry of yours for its **Actions**, such as rename, export and delete.

Below them are the games of the chosen entry. Click a game to open it on the current board. ⌘-click (Ctrl+click) opens
it on a new one. A game opens at a telling moment where the program can find one, for example the biggest swing or a
marked blunder.

Use the search field for a player, and the arrows beside it for the order. The last icon shows the same games in the
[game table](#the-game-table).

**Several at once:** point at a game and tick its box, Shift-click another one for everything between, or tick **Select all**
above the list. Below it you can then move the games to a folder, also a new one, download them as one PGN file, copy or delete
them. Selected games can also be dragged onto a folder. The arrow above the list downloads all games of the chosen entry.
The keys are [those of the table](#select-and-act), but here the arrows open the games as well.

![The bar at the left with the user's games, repertoires and the list of games](../images/files.png)

## Folders

Choose the folder button at the top of **My collection**, or **File → New folder…**. A folder can lie below another one.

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

The import goes on if you close the dialog, but not if you close the page. With several
tabs of Lucena Studio open, leave all of them open until it is done. At the end you see how many
games were imported, skipped as duplicates or faulty. **Save error list** writes the faulty ones to a CSV file with the
reason. **View games** shows the folder.

![The import dialog with chosen files and the target folder](../images/import.png)

## Get games from Lichess or Chess.com

Choose **File → Get games from Lichess or Chess.com…**, pick the service, type the user name and choose **Get games**.
Each account gets its own folder.

Later, **Get new games** fetches only what is new, and **Update all** does so for every account. The other buttons of an
account are **Fetch everything again (stored games stay, missing clock times are added)** and **Remove from this list (the games stay)**. You
can cancel a running download; the games fetched so far are stored.

This is for your own accounts. To see what somebody else plays, [look the player up](players-and-tournaments.md#games-from-lichess-or-chesscom):
those games stay apart from yours.

![The dialog for accounts, with a user name and the list of accounts](../images/account.png)

## The game table

Choose **Table** in the files, or add the **Game table** window. Pick a folder or database at the top left.

![The game table with filters and selected games](../images/game-table.png)

The files show the full names if the bar is wide enough, otherwise the surnames. The first column shows who won: **1–0** on white, **0–1** on black. A draw is **½** on grey. To see the games of one player,
yours as well, filter by the name: with the name picked from the list, every game shows a green **W** (won), a grey **D** (draw) or
a red **L** (lost) from that side, and the opponent instead of both names.

### Sort and filter

Click a column heading to sort by it; click again to turn the order round.

Click **Filter…** and pick a field, or just type: `caruana`, `B90`, `2700`, `2025` or `blitz` offers what fits, and Enter
takes the first entry. Every filter becomes a small chip. Click it to change it, or its cross to remove it.

There are fields for player or opponent, colour, result, Elo, date, time control, ECO code (B90, or B9 for B90 to B99),
tournament, number of moves, games with comments, and the position on the board. Below them are the other headers of your
PGN files, such as round, title, site or team. The values that occur are listed with their number of games.

Text you type finds every game in which it occurs; a value picked from the list is taken exactly. In a player field every
word must occur in the name, in any order, so "magnus carlsen" finds "Carlsen, Magnus". Accents do not matter. A date can
be `2026`, `2026-03` or `15.3.2026`.

The bookmark keeps the filter under a name. It then appears in **My collection** under **Saved filters**.

![A filter on opponents from 2700, with the list of tournaments](../images/filter.png)

### Select and act

Click opens a game. Point at a row and tick its box, ⌘-click or Shift-click to select several, or choose **Select all** at the top. Then:

- **Export selection** writes a PGN file. The arrow at the top right exports the whole list.
- **Copy as PGN** puts up to 200 games in the clipboard.
- **Move to a folder…** moves your own games, also to a new folder. In a public database it is **Copy to my games…**.
- **Edit game details…** appears when one of your own games is selected.
- **Delete games…** removes your own games, after asking.

You can also drag games onto one of your folders in the files. That moves your own games and copies public ones.

With the keyboard: arrows move, Enter opens, ⌘Enter (Ctrl+Enter) opens on a new board, Space selects, Shift with arrows
extends, E edits, ⌘A (Ctrl+A) selects all, ⌘C (Ctrl+C) copies, Delete removes, Esc clears the selection.

## Edit a game

Point at one of your games in the files or the table and click the pencil, or press E. For the game on the board choose
**Game → Edit game details…**, or press E as well. You can change the names, ratings, result, date, event, round, place,
ECO code and time control. **Other headers** has everything else of the PGN, such as titles, teams or the annotator:
change it, remove it, or add your own.

The moves and comments stay as they are, also moves on a board that you have not saved yet. Games of public databases
cannot be changed; copy them to your games first. A game whose names, date or result you changed is no longer recognised
as a duplicate when you import the original file again.

![The window for the details of a game](../images/edit.png)

## Save a game

Press ⌘S (Ctrl+S) or choose **Game → Save game…**. Fill in the names, ratings, result, date, event, round and place,
and pick a folder. For a game that is already stored, **Save** overwrites it and **Save as new game** keeps both.

**Game → Copy game as PGN** and **Copy position as FEN** put the game or position in the clipboard. To enter a position
or paste a game, choose **Game → Paste position or game…**: paste a FEN or PGN, or place the pieces yourself.

## Export everything

**File → Export all my games** writes all your games to `my-games.pgn`. For a full
backup, including folders, repertoires, layouts and training, choose
[**File → Save a backup of everything**](faq.md#how-do-i-back-up-or-move-to-another-computer) instead.
