# Analysis

[Contents](README.md)

## Moves and notation

Move a piece on the board to play a move. A move that differs from the game becomes a variation; the game itself is
kept. You can also type a move: open **Picture, options and move entry** under the board. The same panel switches
**Engine arrows**, **Quality of the move**, **Coordinates** and **Move sounds**, and saves the position as SVG or PNG. Drag with the right mouse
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

Every engine window has the same list at the top with all engines: Stockfish, Lc0 and the networks of Maia. You can
change to another one and back at any time. The window keeps its depth, its threads and the strength of Maia.

- **Stop** and **Start** control the search.
- The numbers beside each line are the evaluation from White's point of view. On white White is better, on black Black, and
  grey is equal.
- Point at a move to preview the position; click it to play the line up to there.
- Open a line to **Show the whole line**, or **Add this line to the notation**.
- **What is the threat?** shows what the other side would play if it were its turn.
- **Engine settings** choose the **Depth limit** (or **unlimited**) and the **Threads**. The number of
  lines is chosen at the top.

The engines run in your browser. Stockfish is downloaded once (about 100 MB) and then uses your processor. Lc0 judges
positions with a neural network on your graphics processor, whose name stands at the bottom of the window. Its depth
rises slowly, but low depths already mean a lot. Lc0 and Maia need a browser with WebGPU, for example a current
Chrome or Edge; without it they do not run, and the window says so. Stockfish always works.

The bar beside the board shows the evaluation of the current position, when an engine has looked at it. The number in it
is in pawns, at the end of the side that is better; #3 means mate in three. Results of the Game Review and a game that is
over appear there too.

If a game has clock times, they stand beside the names, as on Lichess: the time each side had left after the move you
are looking at. The clock of the side to move is highlighted. Games from Lichess, Chess.com and the tournaments have
times. For Lichess games you fetched with an older version, choose **Fetch everything again** once for the
[account](games.md#get-games-from-lichess-or-chesscom).

![Stockfish showing several lines with evaluations](../images/engine.png)

## Maia: what people play

Maia does not search for the best move. It has learned from millions of games which moves players of a given rating choose, and it
says how likely each move is. It does not say whether a move is good.

Set the playing strength with the slider, from 600 to 2600. It means a blitz rating on Lichess. Maia 3 comes with three
network sizes: the largest (79M) is the most accurate, the smallest (5M) the fastest.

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

## Pitfalls

This window looks for lines in which players of a certain strength often go wrong. Maia predicts what they play,
Stockfish checks how good it is. Go to a position, open **Pitfalls** and choose at the top:

- **Position** to search from the board, for the side to move, or **Repertoire** to go through a whole repertoire;
- the network of Maia, and **Top 3** to **Top 20**: how many lines are shown and checked at a high depth;
- the strength of the **Opponent**, and the time control. **Classical** expects an opponent with time to think: bad moves
  are rarer, and hanging a piece in one move hardly comes up. **Blitz** expects what people play in blitz games on
  Lichess, obvious blunders included. The rating means one in tournaments or one on Lichess accordingly;
- **Max. cost**: how much all your moves of a line together may be worse than Stockfish's best moves. At 0.0 only the
  best moves are allowed; 0.5 pawns also lets in many gambits and sidelines. In a repertoire: how much worse than the
  move of your repertoire.

**Search** begins in the position on the board. A quick look over all moves gives the first lines within seconds.
Their gain has a ≈ in front: it is provisional and gets checked more deeply. The search goes on, deeper and wider, until you choose **Stop**, for 30 minutes at most. It always belongs to
the position on the board: go to another one while it runs and it starts again there, and so it does with other settings.
After **Stop** the lines stay with their position and are there again when you return to it. The best line is at the
top. Narrow windows show icons instead of the headings:

| Column | Meaning |
| --- | --- |
| Gain | What the line brings you on average, in percentage points of winning chance: what such opponents give away by mistakes, less what your own moves cost. A move that is only worse against one reply that hardly anybody finds costs next to nothing here. How often they follow it is taken into account. Below zero it costs more than it brings. |
| Mistake | The most frequent mistake at the end of the line (?!, ? or ??), and how many choose it |
| Cost | What your moves of the line give away against best play, in pawns. Point at it to see what is left of that on average |
| Reached | How likely the opponent plays all the moves up to there |
| Eval | Stockfish's evaluation at the end of the line, before the mistake, from White's point of view: minus is good for Black |

Point at a number to see more about it. The arrow at the right of a line unfolds all its numbers with their names. There
the gain is taken apart: what opponents give away (**Given away**) and what your moves cost on average (**Average cost**).

![The lines found, with their gain and the typical mistake](../images/pitfalls.png)

**Click a line to go into it.** The board shows its first move. From there walk through it with the arrow
keys or the buttons; the board goes along. The table shows what opponents answer at each point, how often, what it
gives away (✓ is the best move), and your best move after a mistake. Click an answer to see it on the board. The
marks ?!, ? and ?? mean the same as in the [Game Review](#game-review). The arrows at the top left lead to the previous
and the next line, Escape back to the list and to the position you searched.

![One line with the answers of the opponents](../images/pitfalls-line.png)

To keep a line, add it from the board with the [Repertoire window](openings.md#work-on-it-at-the-analysis-board).

Your own moves may be unusual, they are meant to surprise. The opponent's have to be likely: a line only follows moves
that Maia gives at least 10%, and rarer mistakes do not count. With **Classical** the share shown for a mistake can be
lower than that, because people with time to think avoid some of them. Small inaccuracies are no gain either: a
move has to give away more than 5 points, and only from 10 on it counts fully. They only make up for what your own
moves cost. A line that costs you more than it brings
stands further down.

If there are fewer such lines than you asked for, others within your **Max. cost** fill up the list, below the heading
**Opponents hardly go wrong here**. In a repertoire and in the Game Review these are moves that are no worse than yours.

Two things to keep in mind: Maia knows how people of a rating play on average, not your next opponent. And the
first lines come from a quick look, so wait until the ≈ is gone and let the search run on before you trust the order.

## Moves played

**Moves played** lists what was played in the position on the board, with the number of games, their share, the results
and the average rating. Click a move to play it. Choose the source at the top:

> "Broadcasts 2026" and "Lichess 2013" are left out for the time being. Where this guide names them, use Lichess Masters or your own
> games.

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

## Game Review

To find out where a game was decided, open **Game Review** and choose **Analyse game**. Stockfish evaluates every
position of the main line. Choose the **thinking time per position** first, from 0.5 to 30 seconds; a quick look needs one
second. Several positions are calculated at once, so a game of 40 moves with one second each takes about a quarter of a
minute. Results are remembered, so a second look with the same time or less is immediate.

The list at the top changes the engine. **Lc0** gives the same review, but needs more time per position, 5 seconds to begin with: some minutes for a game. **Maia** answers
another question: [how strong did the two play?](#estimated-elo)

You get the evaluation curve (click it to jump), a summary for both players and the **Turning points**. Open a turning
point to see how the move gets punished and what was better, and to add that line to the notation.

A move is judged by the expected score it gives away. Expected score is the chance of winning, with a draw counting
half:

| Mark | Name in the review | Expected score lost |
| --- | --- | --- |
| ✓✓ | Best moves | the engine's first choice |
| ✓ | Good | under 5 percentage points |
| ?! | Inaccuracies | 5 or more |
| ? | Mistakes | 10 or more |
| ?? | Blunders | 15 or more |

Every mark has its own colour, from green over yellow and orange to red. In the curve blunders are filled dots and
mistakes are rings. ?!, ? and ?? have the same colours in the notation.
On the board the mark stands at the corner of the square the last move went to. To hide it, switch off **Quality of the
move** in **Picture, options and move entry** under the board.

If an engine window with the same engine looks at a position longer than the review did, the review takes over the deeper
result: mark, curve, accuracy and turning points change with it, and stay that way the next time. Symbols you have already
added to the notation do not change.

**Accuracy** follows the method of Lichess; 100 is perfect. **Loss per move** is the average expected score given away.
Both are also split into opening, middlegame and endgame. Once the analysis is complete, **Add symbols** writes ?!, ?
and ?? into the notation; marks you set yourself stay.

**On your own from here** names the first move that no game in Broadcasts 2026 has, and what was usually played
instead.

![The Game Review with evaluation curve, summary and turning points](../images/report.png)

### Pitfalls of the game

Below the finished review, **Find pitfalls** goes through all moves of one side: where would another move have set the
opponent more problems? The side at the bottom of the board is chosen first, and the strength is the opponent's rating
in the game. You can change both, and **Max. cost** as well: how much worse than the move played it may be.

Each find is one row, like those [in a repertoire](openings.md#find-trickier-moves): 3.d3 → **3.Nxe5**, what it costs and
how much winning chance it gains, both against the move you played. A negative cost means that it is also the better
move. Open a row to see what opponents of that strength answer. The board goes along, and the moves you click become a
variation in the notation.

![Finds in a game: the move played, the alternative, cost and gain](../images/report-pitfalls.png)

### Estimated Elo

Choose one of the networks of Maia in the Game Review, then **Analyse game**. Maia knows how often players of every
strength choose each move. The **Estimated Elo** is the strength that best explains all moves of a player in this game
together; **Probably between** says how sure that is. Nothing but the moves of this game is used.

Below you see for each move the strength at which it is played most often; click one to go to its position. The estimate
is not the average of these numbers: a move on which weak and strong players differ counts more than one that everybody
plays, and forced moves do not count at all.

- The number is a blitz rating on Lichess. Maia covers 600 to 2600.
- The estimate starts at 1500 and moves away from there with every telling move. Short games therefore stay closer to it.
- In a test with 67 rated Lichess games it was 168 points off on average, and the real rating was inside the range for
  about three of five players.

![Estimated Elo of both players, with the strength for each move](../images/elo.png)

To practise these mistakes later, see [Training](training.md#mistakes-in-my-games).
