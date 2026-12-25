# Workspace

[Contents](README.md)

The workspace has a bar at the top, the files on the left and the windows in the rest of the space. The program starts
where you left it.

## Windows

To add a window, choose **Add window** at the top right. It lists **Board**, **Notation**, **Moves played**,
**Game table**, **Game report**, **My mistakes**, **Repertoire gaps**, **Moves by level**, **Player profile**,
**Tournaments**, **Opening atlas** and **Play**, and below them the engines.

To arrange the windows:

- Drag a window by its tab. While you drag, a label says whether it will dock left, right, above or below another
  window, or become a tab next to it. Esc cancels.
- Open the **More actions** menu (three dots) at the right of a window for **Maximise**, **Let it float**,
  **Dock at the edge** and **Close window**.
- Click the cross on a tab, or middle-click the tab, to close it.

## Boards and the windows that follow them

Notation, engines, **Moves played**, **Moves by level**, **Game report**, **Opening atlas** and **Play** each belong to
one board.

- Boards that are tabs in the same place share these windows. Whichever board is in front, the windows show it.
- Boards side by side keep their own windows. Numbers then appear on the tabs, and each window gets a list at its top
  right to choose its board.

A board number always means the same board, in every layout. An opened game never replaces unsaved moves: those stay
on their board and the game opens on another one.

![Three boards side by side, each with its own engine and moves played](../images/three-boards.png)

## Layouts

A layout is an arrangement of windows. Five are supplied:

- **Analyse**: board, notation and game report, Stockfish, Maia and moves by level, moves played and game table.
- **Openings**: board, moves played, opening atlas, repertoire gaps, notation and Stockfish.
- **Three boards**: three boards, each with Stockfish, notation and moves played.
- **Training**: your mistakes, a player profile and repertoire gaps.
- **Play**: a board, the game against the computer and its notation.

Click a layout in the bar, or press ⌥1 to ⌥9 (Alt+1 to Alt+9). A layout stays as you leave it. The **+** button next
to the layouts holds the rest:

- **Save as new layout** keeps the current arrangement under its own name.
- **Save layout** makes the current arrangement the one that **Back to the saved layout** returns to.
- **Rename layout** (or double-click the name) and **Delete layout**.
- **Restore the original arrangement** undoes your changes to a supplied layout.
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

Arrow keys choose, Enter opens. For games and positions, ⌘Enter (Ctrl+Enter) opens them on a new board. An empty
field offers what you used recently, the layouts and the windows.

![The command palette with its search field and results](../images/palette.png)

## Keyboard shortcuts

Press `?`, or choose **Window → Keyboard shortcuts**, to see them inside the program.

| What | Mac | Windows and Linux keyboards |
| --- | --- | --- |
| Search and commands | ⌘K | Ctrl+K |
| Keyboard shortcuts | ? | ? |
| Save game | ⌘S | Ctrl+S |
| Previous or next move | ← → | ← → |
| Start of the game, end of the line | Home, End | Home, End |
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

The Mac app also has the usual menu keys, among them ⌘+ and ⌘− to zoom the page, ⌘0 for the actual size and ⌘R to
reload.

![The overview of keyboard shortcuts](../images/shortcuts.png)

## Colours and language

Choose **Window → Appearance**: **Light**, **Dark** or **Same as the system**.

Choose **Window → Language** for English or German. On the first start the program follows your browser.

Small coloured marks tell engines and databases apart, for example on tabs and on the arrows the engines draw on the
board.

![The program in German](../images/german.png)
