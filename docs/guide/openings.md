# Openings

[Contents](README.md)

The **Openings** layout puts a board beside what was played, the opening atlas and your repertoire gaps.

![The Openings layout in dark mode](../images/openings-dark.png)

## What is played here

To learn a position, play the moves on the board and read [Moves played](analysis.md#moves-played). Compare your own
games with a public database to see where you differ. To see which moves people of your strength choose, use
[Moves by level](analysis.md#moves-by-level).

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

## Repertoire gaps

To find the common replies you have no answer to, open **Repertoire gaps**. It builds a tree from your games of one
colour and compares it with a public database.

1. Choose **White** or **Black**, and whose games to analyse. For your own games, pick
   [your name](games.md#your-name-and-me-against-someone).
2. Choose the database to compare with and how deep to look: 6, 8, 10, 12 or 15 moves.

**Coverage** says how often you have a fixed answer when it is your move, in total and per main variation. An answer is
fixed if you have set it, or if you have played it regularly: in at least half of the games from three games on, or in
at least eight games. Positions that come up often count more.

The list is sorted by importance. "1 in 20" means the position arises in about one of 20 games.

| Kind of gap | Meaning |
| --- | --- |
| Hardly met | You have met the opponent's move fewer than three times. |
| No fixed answer | You have met it often, but answered differently. |
| Poor results | You score clearly below what your level suggests, over five games or more. |
| Rare own move | Your usual answer is one that hardly anyone else plays. |
| Left the repertoire | You set an answer and have since played something else. |

Open a gap to see the position, the possible answers with their results, and your games. Then:

- click a move in the table or play it on the board, and choose **Set …**;
- choose **Not important** to remove the gap;
- choose **Open on the board** to look at it with the engines.

**Add to the repertoire** takes over, in one step, the moves you already play regularly. **My repertoire** lists
everything you have fixed, lets you remove entries and saves it with **Save as PGN**.

Games against the program do not count here.

![Repertoire gaps with coverage, the list of gaps and possible answers](../images/repertoire.png)
