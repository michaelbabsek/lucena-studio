# Changelog

Versions follow [Semantic Versioning](https://semver.org); [docs/releasing.md](docs/releasing.md#version) says what
that means here.

## Unreleased

**What you have to do:** games, settings and layouts are in the browser now, no longer in a folder on the disk. Take them over
once: `node scripts/move-data.mjs` makes files of the old folder, and "File → Restore a backup…" puts them into the browser.
Do not use the files of the old folder itself, the last changes may be missing in them. The steps are in
[docs/install.md](docs/install.md#games-of-an-earlier-version). The old folder stays as it is.

- Everything runs in the browser: storage, searches and engines. There is no server program any more, only a small one that
  hands out the files of the page. Each browser and each port has games of its own, and clearing the site data of the
  browser deletes them
- "Save a backup of everything" and "Restore a backup…" in the menu "File": your games, repertoires, training, settings and
  layouts in one file, games of other players in a second, to keep or to take to another browser or computer. Restoring replaces everything that is there
- Several tabs can be open at the same time. They share the same games
- "Broadcasts 2026" and "Lichess 2013" are left out for the time being, and browsers that have them delete them at the next
  start. "Moves played", the tournaments and the atlas show your own games; Lichess Masters is still there
- Several repertoires can be imported at once, from PGN files or a ZIP, and all of them exported as one ZIP. The exported PGN
  of a repertoire names its colour
- An installation that is open to others can have a legal notice, a privacy policy, terms of use and a page with licences and the
  source of its version. They appear once `LUCENA_LEGAL_*` is set, and publishing then asks for a pushed commit
- The Game Review shows best, good, inaccurate and bad moves with coloured symbols, also in the curve, in the notation and on
  the board. If an engine window calculates longer at a position, the review and the board take over the deeper result
- Getting the games of a Chess.com account no longer stops at a month whose PGN Chess.com cannot deliver, and waits when Chess.com
  limits the requests
- "Rematch" opens the window for a new game with everything as it was, instead of starting at once with switched colours
- A PGN file without moves from the starting position can be imported as an empty repertoire, with a warning instead of an error
- Several games can be selected in the files at the left as well, to move them to a folder, download, copy or delete them, and
  an arrow above the list downloads all that are listed. Games can be moved to a folder that is created on the spot
- Games in an account take about a tenth of the room, so about 40,000 with clock times fit into 25 MB. They are
  packed again the next time a device synchronises; pages that are still open have to be loaded again for that
- An account has room for 25 MB, and the account window shows how much is used. In a full account, what no longer fits stays
  on the device. Whoever runs a Supabase project has to apply the new migration before the new page goes online
- Lucena no longer comes with the folder "Classics". A new installation starts with an empty board, and an existing folder
  is deleted at the next start, unless you have changed something in it
- Public databases, where an installation offers them, are loaded into the browser at the first start, in the background; the bar at the top shows how far it
  is
- An account, if you set up a Supabase project for it: the same games, repertoires, training and settings on all your devices.
  Without it nothing changes, and nothing is sent anywhere. Besides e-mail, signing in can go through Google, Apple, Lichess
  or Chess.com, if you set that up
- Lc0 and Maia need a browser with WebGPU, for example a current Chrome or Edge. Without it they do not run, and neither do
  "Moves by level" and "Pitfalls"; Stockfish always works. Private windows are not supported
- The page can be put online at Cloudflare with `nix run .#cloudflare`, for example for friends
- The option `--data` is gone, and so are engine lists of your own and the variables `LUCENA_DATA_DIR`, `LUCENA_ENGINES`,
  `LUCENA_REFERENCES`, `LUCENA_OPENINGS` and `LUCENA_RESOURCES`. The files for the page are in one folder, `LUCENA_SITE_DATA`
- Building without Nix needs Rust from rustup with the target for WebAssembly, clang and `wasm-bindgen`, but no Stockfish
  and Lc0 any more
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
  graphics processor through WebGPU, whatever its maker. The engine window names the graphics processor. Game Review,
  pitfalls and training use the same engines
- Maia 1 with its nine networks from 1100 to 1900 is gone, because Maia 3 covers 600 to 2600. Windows and running games
  that used it go on with Maia 3 at the same strength
- Lucena Studio is a web application only. The Mac app with its disk image, the nix-darwin module, the entry in the
  application menu on Linux and the option `--desktop` are gone. You can delete the old app in Applications;
  its games are in the same folder as those of the other earlier versions
- The program is now called Lucena Studio, and the command is `lucena-studio`. `scripts/move-data.mjs` finds the folder of
  Lucena Trainer as well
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
- Maia 3 looks at several positions at once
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
- A development build runs on a port of its own, so it never touches the games of the installed program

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
