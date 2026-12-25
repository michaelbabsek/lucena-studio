# Analysis

[Contents](README.md)

## Moves and notation

Move a piece on the board to play a move. A move that differs from the game becomes a variation; the game itself is
kept. You can also type a move: open **Picture, options and move entry** under the board. The same panel switches
**Engine arrows**, **Coordinates** and **Move sounds**, and saves the position as SVG or PNG. Drag with the right mouse
button to draw your own arrows.

In the **Notation** window, click any move to go there. At the bottom you can add:

| Mark | Meaning | Mark | Meaning |
| --- | --- | --- | --- |
| !! | Brilliant move | ?! | Dubious move |
| ! | Good move | ? | Mistake |
| !? | Interesting move | ?? | Blunder |

The **Position** list adds a judgement of the position: = equal, ∞ unclear, ⩲ and ⩱ slightly better, ± and ∓ clearly
better, +− and −+ winning. **Comment** writes a note on the current move. **Move variation up** promotes a side line.
**Delete from this move on** removes the rest of the line, with **Undo** right after.

Changes are kept only when you [save the game](games.md#save-a-game). The window says **not saved** until then.

![Notation with variations, comments and move marks](../images/notation.png)

## Engines: Stockfish and Lc0

Stockfish and Lc0 calculate. Add them with **Add window**, under **Engines**. They follow their board.

- **Stop** and **Start** control the search.
- The numbers beside each line are the evaluation from White's point of view.
- Point at a move to preview the position; click it to play the line up to there.
- Open a line to **Show the whole line**, or **Add this line to the notation**.
- **What is the threat?** shows what the other side would play if it were its turn.
- **Engine settings** choose the engine, the **Depth limit** (or **unlimited**) and the **Threads**. The number of
  lines is chosen at the top.

Lc0 judges positions with a neural network on your processor. Its depth rises slowly, but low depths already mean a
lot. All engine windows share your processor, so a window may get fewer threads than you asked for.

The bar beside the board shows the evaluation of the current position, when an engine has looked at it.

![Stockfish showing several lines with evaluations](../images/engine.png)

## Maia: what people play

Maia does not calculate. It has learned from millions of games which moves players of a given rating choose, and it
says how likely each move is. It does not say whether a move is good.

Set the playing strength with the slider. It means a blitz rating on Lichess:

- **Maia 3** covers 600 to 2600 and comes with three network sizes. The largest (79M) is the most accurate, the
  smallest (5M) the fastest.
- **Maia 1** covers 1100 to 1900 in steps of 100. It needs Lc0.

If a Stockfish window looks at the same board, Maia marks Stockfish's best move and says how many players find it.

![Maia with the most likely moves at a chosen strength](../images/maia.png)

## Moves by level

This window answers "who plays what here?". It shows the popular moves and how their share changes with strength.

Choose **Your level** at the top. Switch between **Chart** and **Table**. Stockfish checks the popular moves, so
you also see:

- the best move, and how often weak and strong players find it;
- **Typical mistakes**: the most frequent clearly worse move at each level;
- **How human is this game?**: how likely each move of the game was at your level. Low bars are surprising moves.
  With enough moves, it also says which level each side played most like. One game is only a hint, not a rating.

![Moves by level as a chart over playing strength](../images/levels.png)

## Moves played

**Moves played** lists what was played in the position on the board, with the number of games, their share, the results
and the average rating. Click a move to play it. Choose the source at the top:

- **My games**;
- **Broadcasts 2026**: tournament games with both players rated 2000 or higher, indexed for the first 20 moves;
- **Lichess 2013**: rated games on Lichess from January 2013, indexed for the first 15 moves;
- **Masters live**: asks Lichess about every position you look at
  ([what is sent](faq.md#what-goes-over-the-network)).

**Example games** at the bottom opens games with the position. A number such as "3×" beside a move says how often it
occurs in your own games.

**Compare** puts two sources side by side, for example your games and Broadcasts 2026. Highlighted differences are
large and hardly due to chance. **Filter** narrows a source by folder, player, colour, rating or year; Masters live
cannot be filtered.

![Moves played with shares and results for each move](../images/explorer.png)

## Game report

To find out where a game was decided, open **Game report** and choose **Analyse game**. Stockfish evaluates every
position of the main line. Choose the **Depth** first: 12, 14, 18 or 22. Results are remembered, so a second look is
immediate.

You get the evaluation curve (click it to jump), a summary for both players and the **Turning points**. Open a turning
point to see how the move gets punished and what was better, and to add that line to the notation.

A move is judged by the expected score it gives away. Expected score is the chance of winning, with a draw counting
half:

| Mark | Name in the report | Expected score lost |
| --- | --- | --- |
| | Best moves | the engine's first choice |
| | Good | under 5 percentage points |
| ?! | Inaccuracies | 5 or more |
| ? | Mistakes | 10 or more |
| ?? | Blunders | 15 or more |

**Accuracy** follows the method of Lichess; 100 is perfect. **Loss per move** is the average expected score given away.
Both are also split into opening, middlegame and endgame. Once the analysis is complete, **Add symbols** writes ?!, ?
and ?? into the notation; marks you set yourself stay.

**On your own from here** names the first move that no game in Broadcasts 2026 has, and what was usually played
instead.

![The game report with evaluation curve, summary and turning points](../images/report.png)

To practise these mistakes later, see [Training](training.md#my-mistakes).
