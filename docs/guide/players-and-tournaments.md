# Players and tournaments

[Contents](README.md)

## Look up a player

Press **P**, or choose **Players** at the top right. Type a name and press Enter. All your databases are searched at
once: your own games, the public databases and the [online accounts](#games-from-lichess-or-chesscom) you have fetched.
Two windows open beside the board: the player's games, and the player's moves.

You can also get there from anywhere else:

- type the name into the search (⌘K, Ctrl+K);
- click a name beside the board or in a tournament.

Before you type, the search offers your pinned players and those you looked up last.

![The games of a player at the top right, the moves below the board](../images/player.png)

## The games of a player

The window is a [game table](games.md#the-game-table) for one player, across all databases. A game that two databases have
is there once. Everything is seen from the player's side: a green **W** is a win, a grey **D** a draw, a red **L** a loss.

The bar at the top is the record. Click its wins, draws or losses to see only these; another click shows all of them again.

**Filter…** beside it takes every detail of the games: opponent, colour, Elo, date, time control, opening, tournament, or
round, title and the other headers. See [Sort and filter](games.md#sort-and-filter).

## The moves of a player

The window follows the board you are working on, like [Moves played](analysis.md#moves-played), but counts only the games
of this player. For each move it shows the number of games, the results and when it was last played. The label at the top
says whether the player or an opponent is to move. The filter is the same as in the table: change one, and the other
follows.

- Click a move to play it on the board. With the arrow keys up and down you choose a move, Enter plays it.
- The two circles choose the colour of the player.
- Below the moves are the newest games with this position. The icon beside the heading shows all of them in the table.
- A move that is in your selected [repertoire](openings.md#your-repertoire) has a mark.

The lock keeps the position while you move on the board. Click it again to follow the board.

## Several players side by side

Each player you look up gets windows and filters of their own, as tabs beside those of the last one. Drag a tab to the
edge of another window to see both at once. Looking somebody up again brings the open windows to the front.

## Games from Lichess or Chess.com

If somebody is in none of your databases, choose **Get someone’s games from Lichess or Chess.com…** in the search for
players, or **Add online games** in the menu of a player you have open. Type the user name, choose the service and the period
(3 months, 12 months or everything), and then **Get games**. Nothing is fetched before you press the button; see
[what is sent](faq.md#what-goes-over-the-network). You can go on working meanwhile.

These games are kept apart from yours: they are not in **My games** and never count as your own.
**Add online games** also lists the accounts already fetched. **Update** gets the new games, **Remove** deletes the
games of the account from your computer.

## Pin players and connect their names

Click the name at the top left of the table. **Pin** keeps the player at the top of the search.

Databases and websites often write a player differently. Choose **Other name…** and pick the other spelling: the games
then count together. The program never connects names by itself. The cross on a name separates it again. Online accounts
you add to a player are connected in the same way.

## What to keep in mind

- A public database knows only its own games: Broadcasts 2026 has only games in which both players are rated at least
  2000. Two people with the same name in one database count as one.

## Tournaments

Add the **Tournaments** window. Tournaments are recognised from the event names of the stored games. Choose the games:
a public database or **My games**. Search by tournament or player, filter by average rating and type, click the time
line for a month or year, and sort by the column headings.

Open a tournament for its views:

- **Crosstable** for round robins, **Matches** for knockouts and matches;
- **Table**, the standings;
- **Rounds** and their games;
- **Openings** played.

**Games list** shows all games in the game table. **Export PGN** and **Export round as PGN** save them. Click a player
to [look them up](#look-up-a-player).

A database may hold only part of a tournament; Broadcasts 2026 has only games in which both players are rated
at least 2000. A note above the table says what is missing. Places are given only when the games prove them.

![A tournament with its crosstable](../images/tournaments.png)
