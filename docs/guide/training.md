# Training

[Contents](README.md)

The **Training** window asks positions. The list at its top right chooses where they come from: **Repertoire** or
**Mistakes in my games**. It starts with your repertoire.

## Your repertoire

Do you remember what you wanted to play? The window shows a random position from the repertoires you ticked, and you play
the next move on the board. Every move that your repertoire has in this position counts as right, whichever order of
moves led there.

1. Open the **Training** layout and tick the repertoires you want to practise: one, several or **All**. At first it is
   the one selected in the **Repertoire** window. With several, the name of the repertoire stands above the question.
2. Play the move. A move that is not in your repertoire is taken back, and you can try again. **Show the move** gives
   it away.
3. You then see the other moves of your repertoire, your comment and the moves that lead here. **Next** (or Enter)
   brings another position. **Open on the board** goes to the position, for example to change the repertoire there.

The crossed swords beside the question [play the position on](#play-against-the-computer) against the computer, with the
moves that led to it and your colour. If you have found the move already, it is the engine's turn. To return, choose the
**Training** layout again.

Above the question you see how many you got right at the first try since you opened the window.

If the repertoire is empty, the window says so and asks nothing.

## Mistakes in my games

**Mistakes in my games** turns the moves that cost you most into exercises. Each one comes back after growing gaps
until you know it.

![An exercise from your own game, with the move you played](../images/training.png)

### Make the exercises

1. Open the **Training** layout and choose **Mistakes in my games** at the top right of the window.
   Under **Whose mistakes?** tick the name you play under. Only this training uses it.
2. Choose how many of your newest games to search: 20, 50, 200 or 1000.
3. Choose **Create exercises**.

Stockfish goes through the games. The first exercise appears as soon as it is found, and **Stop** keeps what is done.
No games yet? Import some first; there are no exercises without them.

A move becomes an exercise when it loses enough expected score (see [Game Review](analysis.md#game-review)) while the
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

Click the crossed swords below any board, **Continue from here against the computer**. The position on the board is then
chosen already. Or choose **New game** in the **Play** layout.

1. Under **Start from**, keep **Custom position** or choose the starting position. The field below shows the
   FEN of the position; paste another one to change it.
2. Choose the opponent from the list. **Maia** moves like people with a given Lichess rating, mistakes included. **Stockfish**
   plays at full strength and decides itself how long it thinks: with a clock it divides its time, without one it takes a
   few seconds for a move. **Lc0** does the same with a neural network and has a style of its own.
3. Choose **Your colour** and a **Clock**: none, or 3+2, 5+3, 10+5, 15+10 or 30+0. **Custom** takes any time from
   half a minute to 180 minutes, with up to 180 seconds added per move.
   The clocks run beside the board and in the **Play** window.
4. Choose **Start game** and move on the board.

The game is played in the **Play** layout, so your analysis stays as it is. Opponent, colour and clock are remembered.

**Engine against engine** lets two engines play each other while you watch: choose one for White and one for Black. You
can look at earlier moves meanwhile, and engine windows may judge the game. **Stop** ends it and leaves the moves on the
board. The game waits while its window is not on the screen.

During the game you can **Take back**, ask for a **Hint** (Stockfish's suggestion) or **Resign**. You may look at other
positions; the game waits until you return. Draws by repetition and by the 50-move rule count without a claim.

At the end choose **Game Review**, **Save** or **Rematch**, which opens the window for a new game with
opponent, colour, time and starting position as they were. Saved games go to their own folder,
**Training games**, with the clock times of every move. They give exercises in **Mistakes in my games** and appear in **Moves played**, but do not
count in your profile or repertoire.

During the game nothing helps you: the bar beside the board stays empty, and the windows of engines, **Moves by level**,
**Pitfalls** and **Game Review** on this board pause. A **Hint** shows only a move. When the game is over, Stockfish evaluates every position you go to, and
**Game Review** [estimates the Elo](analysis.md#estimated-elo) of both sides if you choose Maia there.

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
