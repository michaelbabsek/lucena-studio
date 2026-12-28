# Workspace

[Contents](README.md)

The workspace has a bar at the top, a slim bar on the left that unfolds [your files](games.md#files), and the windows in the
rest of the space. The program starts
where you left it.

## Windows

To add a window, choose **Add window** at the top right. It lists **Board**, **Notation**, **Moves played**,
**Game table**, **Game Review**, **Training**, **Repertoire**, **Moves by level**, **Players**,
**Tournaments**, **Opening atlas** and **Play**, and below them the engines.

To arrange the windows:

- Drag a window by its tab. While you drag, a label says whether it will dock left, right, above or below another
  window, or become a tab next to it. Esc cancels.
- Open the **More actions** menu (three dots) at the right of a window for **Maximise**, **Let it float**,
  **Dock at the edge** and **Close window**.
- Click the cross on a tab, or middle-click the tab, to close it.

## Boards and the windows that follow them

Every layout takes as many boards as you like: choose **Add window → Board**. The new board is empty and joins the
current one as a tab; drag its tab to put it beside the others. Games open on the board you selected last, by clicking
the board or its tab.

Notation, engines, **Moves played**, **Moves by level**, **Game Review**, **Opening atlas** and **Play** each belong to
one board.

- Boards that are tabs in the same place share these windows. Whichever board is in front, the windows show it.
- Boards side by side keep their own windows. Numbers then appear on the tabs, and each window gets a list at its top
  right to choose its board. The boards on screen are always counted from 1.
- When you close a board, its windows go to one that is left. If there is none, they pause, engines included, and **Show
  the board again** brings it back with its moves. A new board takes the windows over.

A new board belongs to its layout; the supplied layouts keep theirs. An opened game never replaces unsaved moves: those stay
on their board and the game opens on another one.

## Layouts

A layout is an arrangement of windows. Four are supplied:

- **Analyse**: everything for a game at once. The board with **Pitfalls** below it; beside it notation, moves played,
  Stockfish and Lc0. Game Review, repertoire and game table are tabs behind them.
- **Openings**: work on a repertoire. The board with the pitfalls of the repertoire below it; beside it the repertoire,
  what masters play, and Maia. Notation, opening atlas and moves by level are tabs behind them.
- **Training**: positions from your repertoire or your mistakes.
- **Play**: a board, the game against the computer and its notation, with the Game Review as a tab for afterwards.

**Moves played** shows your own games as soon as you have some, until you choose another database.
A layout you open for the first time shows the board you were looking at.

Click a layout in the bar, or press ⌥1 to ⌥9 (Alt+1 to Alt+9). A layout stays as you leave it. The **+** button next
to the layouts holds the rest:

- **Save as new layout** keeps the current arrangement under its own name.
- **Save layout** makes the current arrangement the one that **Back to the saved layout** returns to.
- **Rename layout** (or double-click the name) and **Delete layout**.
- **Restore the original arrangement** undoes your changes to a supplied layout. Boards with unsaved
  moves stay.
- **Bring back “…”** restores a supplied layout you deleted.

## Windows of their own

To put a window on a second screen, choose **Open in its own window** at its right, or drag its tab to
**Drop here: its own window** at the top right. **Back into the main window** returns it. The keyboard shortcuts work
there too.

In a browser, two things can happen:

- The browser blocks the new window. Allow pop-ups for the page and try again.
- After a reload, detached windows are missing. Choose **Reopen detached windows** in the bar.

## Search and commands

Press ⌘K (Ctrl+K) or click the magnifying glass. Type a player, an opening, a window or a command. You can also paste a
FEN or a game. German opening names such as "Spanisch" find the English ones.

Press P or choose **Players** beside it to [look up a player](players-and-tournaments.md#look-up-a-player) by name.

Arrow keys choose, Enter opens. For games and positions, ⌘Enter (Ctrl+Enter) opens them on a new board. An empty
field offers what you used recently, the layouts and the windows.

![The command palette with its search field and results](../images/palette.png)

## Keyboard shortcuts

Press `?`, or choose **Window → Keyboard shortcuts**, to see them inside the program.

| What | Mac | Windows and Linux keyboards |
| --- | --- | --- |
| Search and commands | ⌘K | Ctrl+K |
| Look up a player | P | P |
| Keyboard shortcuts | ? | ? |
| Save game | ⌘S | Ctrl+S |
| Edit the details of the game | E | E |
| Previous or next move | ← → | ← → |
| Start of the game, end of the line | ↑ ↓, or Home, End | ↑ ↓, or Home, End |
| Turn the board | F | F |
| Switch layout | ⌥1 to ⌥9 | Alt+1 to Alt+9 |
| Show or hide the files | ⌘B | Ctrl+B |
| Next or previous window | F6, ⇧F6 | F6, Shift+F6 |
| Next or previous tab | ⌥PageDown, ⌥PageUp | Alt+PgDn, Alt+PgUp |

Keys for moving through a game act on the active board, the one you used last. They do nothing while you type in a
field. Turning the mouse wheel over a board steps through the game as well.

Lists have their own keys:

- **Files**: arrows, PageUp, PageDown, Home and End move and open; ⌘Enter (Ctrl+Enter) opens on a new board.
- **Game table**: see [Games](games.md#the-game-table).
- **Opening atlas**: see [Openings](openings.md#the-opening-atlas).

![The overview of keyboard shortcuts](../images/shortcuts.png)

## Colours and language

Choose **Window → Appearance**:

- **Light** and **Dark**: plain greys, with a slate board;
- **Lucena**: the burgundy and cream of the club, on a dark background;
- **Same as the system**: Light or Dark, whichever your computer uses at the moment.

Choose **Window → Language** for English or German. On the first start the program follows your browser.

Small coloured marks tell engines and databases apart, for example on tabs and on the arrows the engines draw on the
board.

![The program in German](../images/german.png)
