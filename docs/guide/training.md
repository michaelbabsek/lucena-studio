# Training

[Contents](README.md)

## My mistakes

**My mistakes** turns the moves that cost you most into exercises. Each one comes back after growing gaps until you
know it.

![An exercise from your own game, with the move you played](../images/training.png)

### Make the exercises

1. Open the **Training** layout. Under **Which names are you?** tick your names.
2. Choose how many of your newest games to search: 20, 50, 200 or 1000.
3. Choose **Create exercises**.

Stockfish goes through the games. The first exercise appears as soon as it is found, and **Stop** keeps what is done.
No games yet? **Try it with the classics** uses the supplied famous games instead.

A move becomes an exercise when it loses enough expected score (see [Game report](analysis.md#game-report)) while the
game was still open. Under **Overview** you choose the limit: 10, 15, 20 or 30 %. The default is 15 %. The same mistake
in several games is one exercise.

### Solve them

You see the position and the move you played. Play something better on the board.

- A move that is nearly as good as the best one (within 5 percentage points) counts as solved.
- A move that is clearly better than in the game, but not enough, lets you try again without counting as a mistake.
- **Hint** circles the piece; **Show the move** shows the move. **Show solution** gives up.

After solving you see the evaluations and how the game would go on. **Open game here** shows the whole game.
**Do not ask again** removes the exercise.

### When an exercise returns

The gaps are 1, 3, 7, 16, 35 and 90 days.

| How you solved it | What happens |
| --- | --- |
| At the first try, without help | The gap grows by one step. |
| After a hint or a wrong try | The same gap again. |
| You saw the move or the solution | It comes back later the same day and starts again. |

Practising before the due day does not lengthen the gap.

Due reviews come first, then up to 10 new exercises a day, the costliest first. **More new exercises** gives you more.

**Overview** shows what is due today, how many are learned (reached the 16-day gap), your days in a row, a calendar of
the last six months, and your mistakes by phase and by kind, such as **Piece left hanging** or **Missed a mate**. Click
a group to solve only that group. **Names and more games** searches further games.

## Play against the computer

Choose the **Play** layout.

1. Choose the opponent. **Maia** moves like people with a given Lichess rating, mistakes included. **Stockfish** sees
   tactics, but only 1, 2, 4, 6, 9 or 13 plies deep.
2. Choose **Your colour** and a **Clock**: none, or 3+2, 5+3, 10+5, 15+10 or 30+0.
3. Under **Start from**, choose the starting position or the position on the board.
4. Choose **Start game** and move on the board.

During the game you can **Take back**, ask for a **Hint** (Stockfish's suggestion) or **Resign**. You may look at other
positions; the game waits until you return. Draws by repetition and by the 50-move rule count without a claim.

At the end choose **Game report**, **Save** or **Rematch, colours switched**. Saved games go to their own folder,
**Training games**. They give exercises in **My mistakes** and appear in **Moves played**, but do not count in your
profile or repertoire.

![A game against Maia with clocks and the list of moves](../images/play.png)

## Endgames

In the **Play** window, choose **Endgames**. There are 22 classic positions in five groups: pawn endings, rook endings,
queen endings, bishops and knights, and basic mates. Each one says **Win** or **Hold the draw**, and you play it out
against Stockfish.

- If a move spoils the goal, the program says so and shows the refutation. Choose **Back to this position** or
  **Play on anyway**.
- A winning exercise is solved by mate, or once the opponent has only the king left against your queen or rook.
- A draw is held after 15 moves of yours.

Tiles show **Solved**, **Solved with help** or **Tried**; **Unsolved only** hides the rest.

To practise a position of your own, choose **Add a position**, paste a FEN or take it from the board, and pick your
side. Stockfish judges whether the goal is to win or to draw.

The start page also shows a **Position of the day**.
