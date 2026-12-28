# Changelog

Versions follow [Semantic Versioning](https://semver.org); [docs/releasing.md](docs/releasing.md#version) says what
that means here.

## Unreleased

- New arrangements. "Analyse" shows everything for a game at once: board, notation, moves played, Stockfish, Lc0 and
  pitfalls. "Openings" is back for work on a repertoire: with moves played by masters, Maia and the pitfalls of the
  repertoire. "Training" is only that, and "Play" has the Game Review as a tab. Layouts you have changed stay as they are;
  "Restore the original arrangement" gives the new one and keeps boards with unsaved moves
- "Moves played" starts with your own games if you have some
- The repertoire training asks for one, several or all repertoires: tick the ones you want to practise
- Two engines can play each other while you watch: "Engine against engine" in the dialog for a new game
- Lc0 can be the opponent as well, besides Maia and Stockfish
- A game against the computer is set up in a dialog: opponent, colour, clock (also a time of your own) and where it starts, also from a pasted FEN.
  The crossed swords at every board open it with the position shown there, so that you can continue from here
- "Game report" is now called "Game Review". Instead of a depth you choose how long the engine thinks about each position,
  from 0.5 to 30 seconds, for Stockfish and Lc0 alike. Games reviewed by depth before have to be analysed once more
- No help during a game against the computer: engine windows on its board pause until it is over, and the bar beside the
  board stays empty. "Hint" still shows a move if you ask for one, but not how the game stands
- Stockfish as an opponent plays at full strength and decides itself how long it thinks, with a clock by the time it has
  left. The choice of a search depth is gone; Maia is the opponent for every strength
- Evaluations show at a glance who is better: black on white for White, white on black for Black, grey for equal
- A slim bar at the left unfolds the files. The database icon has everything you create in one place: games, folders,
  repertoires and saved filters. The icon below it has players and public databases to look up. Repertoires can be created,
  renamed, exported and deleted there, too
- "Light" and "Dark" are now plain greys with a slate board. The burgundy look that was called "Dark" is now "Lucena";
  who used it keeps it. The burgundy light look is gone
- Look up a player: press P, type a name and Enter. The player's games open as a table, and beside them the player's moves,
  which follow your board. All databases are searched together. Every player gets windows of their own, to put side by
  side. They replace "Player profile" with its openings, statistics and "Prepare"
- Game lists show at a glance who won: a win of White on white, a win of Black on black, draws on grey. Among the games of a
  player you filter by or look up it is W, D and L in green, grey and red, and the player's table has the record as a bar
- The program no longer asks who you are. "My name…" is gone, and your games are listed like all others; filter by a name to
  see them from that side. Only the training from your mistakes asks whose they are
- The list of games at the left shows the full names as in the PGN where they fit, otherwise the surnames
- Edit your own games: the pencil in a list, or E, opens a window with names, ratings, result, date, event, place, ECO code,
  time control and all other headers of the PGN. Headers can be added and removed; moves and comments stay as they are
- Filters are chips in one line. Type "B90", "2700", "blitz" or a name and press Enter, or pick any header of the PGN with
  the values that occur: round, title, site, team and all others
- Get the games of other players from Lichess or Chess.com. They are kept apart and never count as your own. Several names
  of a player can be connected, and players you often need can be pinned
- Stockfish, Lc0 and Maia 3 run in the browser: Stockfish 19 as WebAssembly on several threads, Lc0 and Maia 3 on the
  graphics processor through WebGPU, whatever its maker. The engine window names the graphics processor. Where a browser
  cannot do it, the engine of the server takes over. Game Review, pitfalls and training still use the server
- Maia 1 with its nine networks from 1100 to 1900 is gone, because Maia 3 covers 600 to 2600. Windows and running games
  that used it go on with Maia 3 at the same strength. In an engine list of your own, delete the entries with `rating`:
  the field no longer exists
- Lucena Studio is a web application only. The Mac app with its disk image, the nix-darwin module, the entry in the
  application menu on Linux and the option `--desktop` are gone. Your data stay where they are, because the program in
  the browser uses the same data folder. Only the old app in Applications can be deleted
- The program is now called Lucena Studio. Your games, settings and layouts move along at the first start: the data
  folder gets the new name. The command is `lucena-studio`
- The kept layouts "Openings" and "Three boards" change their name with the language, and tie-breaks use its decimal
  sign
- `nix run` works on a machine that has none of the data yet: Lichess refuses more than five downloads at a time, so
  they now run one after the other
- A guide with pictures, documentation for developers, `nix run .#dev` with hot reload, and a prepared environment for
  Claude Code
- A new installation shows the famous game on its board again instead of an empty one
- Repertoires: import a PGN, or start empty, and work on it at the analysis board. The new window "Repertoire" jumps to
  its positions, says whether the position on the board is known, and adds the moves that lead to a new one
- A board that shows a repertoire always belongs to the selected one and follows every change of it
- New window "Pitfalls": finds lines in which players of a chosen strength go wrong most often. Maia says what they
  play, Stockfish what it costs them. Your own moves may surprise, but cost no more than you allow, and what they cost
  counts only as far as opponents find the right answer; the replies are common ones. You choose how many lines it lists and checks, and whether the opponent plays blitz or has time to
  think: then obvious blunders hardly count. How much rarer they are was measured in tournament games. In quiet positions lines without a
  pitfall fill up the list, below a heading of their own. The first lines come within about a second from a quick look
  over all moves, marked ≈ until they are checked more deeply. The engines
  wait a few minutes for the next search, so that a change of position or settings shows lines almost at once.
  A line unfolds to all its numbers with their names, and opens after its first move
- "Pitfalls" also looks through a whole repertoire: where does another move cost next to nothing, but bring more? One
  click adds it
- The Game Review finds pitfalls, too: where another move would have set the opponent of that game more problems
- Maia 3 computes on the graphics processor (Metal, Vulkan) where there is one, and several positions at once. Without
  one it uses the processor as before
- Lc0 computes on the graphics processor of the Mac (Metal). A Game Review with it is ready several times sooner
- "Repertoire gaps" is gone, together with its fixed answers, which are deleted from the database at the first start.
  Your repertoires stay
- The layout "Openings" is gone: "Analyse" has the same windows, and "Opening atlas" is under "Add window". It stays as
  your own layout if you saved it or have unsaved moves on its board
- Training asks for the next move in random positions of the selected repertoire. The exercises from your own mistakes
  are still there, as a choice at the top right
- The program opens with the analysis board: files at the left, board and notation, below them moves played, Maia and
  Stockfish. The start page is gone, with its position of the day and the replayed games. "Analyse" is
  arranged anew once, unless you saved your own arrangement
- The Game Review works with every engine: Stockfish, Lc0, or Maia, which estimates the Elo of both players from their
  moves
- The bar beside the board is wider and shows the evaluation as a number. It also works after a game against an engine,
  in a position that is mate or a draw, and with the results of the Game Review
- Every engine window has the same list of all engines at the top. A Stockfish window that was changed to Maia can go
  back to Stockfish
- Clock times stand beside the names at the board: the time left at the move shown, or the running clocks of a game
  against an engine. Games from Lichess are now fetched with their times ("Fetch everything again" adds them to stored
  games), tournament games have them, and games against an engine save them
- "Only games with comments" no longer finds games that have nothing but clock times
- Arrow up goes to the start of the game, arrow down to its end. After a click on the board the arrow keys belong to it
  and no longer to the file list
- The layout "Three boards" is gone: every layout takes any number of boards with "Add window". It stays as your own
  layout if you saved it or have unsaved moves on its third board
- Boards are numbered from 1 as they are on screen. Closed boards and those of other layouts no longer push the numbers up
- No engine goes on calculating for a closed board. Without a board its windows pause and offer to show it again, and they
  follow the next board you add, which stands beside the notation instead of covering it. The filter "Same position as
  board" lists only open boards
- A board added to a layout is empty and no longer shares its game with a board of another layout
- The development shell uses its own data folder and never the games of the installed program

## 0.2.0 – 2026-12-24

- Maia 3: the playing strength is a slider from 600 to 2600 instead of nine steps from 1100 to 1900, in the engine
  window, for the opponent in "Play" and in "Moves by playing strength" (now 600 to 2600 in steps of 200)
- Three networks to choose from: 79M (most accurate, the default), 23M and 5M (fastest). The nine networks of Maia 1
  remain as a fourth choice
- Existing windows with Maia 1100 to 1900 switch to Maia 3 with the same strength once; layouts stay as they are
- Without Nix, Maia no longer needs Lc0

The download grows by about 400 MB because of the networks.

## 0.1.0 – 2026-12-24

The first release.

- File explorer beside dockable windows: one click opens a game on the current board, unsaved moves are never replaced
- Own games read as "me against someone", with sorting and filters by the opponent's or the own rating
- Import of PGN files, also ZIP, GZ and with German piece letters, and from Lichess and Chess.com; export of single
  games, selections and everything
- Two reference databases (Broadcasts 2026, Lichess 2013), Lichess Masters on request, opening explorer and atlas
- Analysis with Stockfish and Maia (1100 to 1900), also with Lc0 when built from source
- Game report, training on your own mistakes, repertoire gaps, player profiles, tournaments, play and endgames
- English and German, light and dark
- Mac app with disk image; builds with Nix or with the scripts

Databases of earlier development builds are upgraded at the first start. Those builds cannot open them afterwards.
