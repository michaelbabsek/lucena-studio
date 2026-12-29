# Openings

[Contents](README.md)

The **Openings** layout has what you need: the board, your **Repertoire**, **Moves played** by masters, Maia, and the
pitfalls of your repertoire. **Opening atlas**, **Moves by level** and **Notation** are tabs behind them.

![An opening in the Openings layout, in dark mode](../images/openings-dark.png)

## What is played here

To learn a position, play the moves on the board and read [Moves played](analysis.md#moves-played). Compare your own
games with a public database to see where you differ. To see which moves people of your strength choose, use
[Moves by level](analysis.md#moves-by-level).

To see what one player chooses,
[look the player up](players-and-tournaments.md#the-moves-of-a-player).

To jump straight to an opening, search its name with ⌘K (Ctrl+K).

## The opening atlas

The **Opening atlas** shows a whole opening tree as one picture. Each column is a half-move. The height of a block is
the share of games that went that way. It starts from the position on its board.

- Click a block to zoom in. Double-click to play the moves on the board.
- **One move back** zooms out. The line of moves at the top does too.
- **Show as list** gives the same tree as rows with all numbers.

Choose the games at the top: **My games** or a public database. Then choose what the colours show:

- **Results**: how White scores compared with the average of the selection. Gold is good for White, blue for Black.
- **Against masters**: how much more or less often a move is chosen than in Broadcasts 2026. Green is more often,
  violet less. With **My games** or a named player, this shows where your choices differ from strong players.

**View and filters** sets how the atlas and the board are linked (**Atlas follows board**, **Both follow each other**,
**Independent**), the number of half-moves, a minimum rating, a minimum number of games per move, a player and a colour.

Keys, once the picture has the focus: arrows move, Enter zooms in, Esc or Backspace zooms out, Space plays the moves on
the board.

## Your repertoire

A repertoire is a PGN: a tree of the lines you want to play with one colour. You can have several. The **Repertoire**
window shows the selected one. The **Openings** layout has it; in **Analyse** it is a tab next to the notation. The
[training](training.md#your-repertoire) asks for its moves.

![The Repertoire window beside the board, with a new line to add](../images/book.png)

### Set one up

Choose the plus sign beside **Repertoires** in [My collection](games.md#files) or at the top of the window, then where the
moves come from:

- **PGN file**: one or more files, or a ZIP. All games or chapters of a file become one tree.
- **Folder in My games**: games you have already imported. Take this way for files with German piece letters.
- **Start empty**.

Give it a name and say which colour you play. Games that do not begin in the starting position are left out.

A file without such moves becomes an empty repertoire, and the form says so in yellow before you create it.

**Several at once:** choose several PGN files or a ZIP, and each file becomes a repertoire of its own. The list shows the
name and the colour, which Lucena guesses; correct both where needed, and untick what you do not want. One with the same
name and colour as a repertoire you have is not ticked. Under **Several files** you can put them all into one repertoire instead.

**Export:** the arrow beside **Repertoires** in My collection or **File → Export all repertoires** saves all of them as
`repertoires.zip`, with one PGN file each. Choose this file in the same place to get them back, with names and colours. A
single one is saved with **Save as PGN** among its actions.

### Work on it at the analysis board

- Click a move in the repertoire to jump there. The board, the engines and **Moves played** follow.
- The board shows the whole repertoire, so the arrow keys play through it. When you select another repertoire, the board
  changes to it and stays in the position as far as both know it. A game on the board stays, and so do moves of your own
  that you have not added; the repertoire then opens on another board.
- Or play moves on the board. The window says whether the position is in your repertoire, also when you got there by
  another order of moves, and how it goes on.
- If the position is new, **Add line to the repertoire** adds all moves that lead to it. This also works for a position
  in a game you have opened.
- After you wrote a comment in the notation, **Take over comments** puts it into the repertoire.
- **Remove from here** deletes the move and everything after it. **Undo** brings back the last change.

Every change is saved at once. The three dots at the top offer the name, the colour, **Save as PGN** and **Delete**.

### Find trickier moves

The [Pitfalls](analysis.md#pitfalls) window can go through a whole repertoire. Choose **Repertoire** at the top, pick one,
set the strength of your opponents and **Max. cost** of a move, then **Search**. Each find is one row:

| Shown | Meaning |
| --- | --- |
| 4.d3 → **4.b4** | The move of your repertoire, and the alternative |
| Cost 0.1 | Pawns the alternative gives away against your move |
| Gain +1.8% | Winning chance it brings on average, against your move |
| Reached 24% | Share of games that get to this position |

Open a row to see both moves side by side and what opponents answer. The board goes along with every move you click.
**To repertoire** adds the alternative and its line. Your old move stays; remove it in the **Repertoire** window if you
want to.

![Finds in a repertoire, with cost, gain and how often the position comes up](../images/pitfalls-repertoire.png)
