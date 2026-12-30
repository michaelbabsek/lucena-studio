# The web app

The interface in [`web/src`](../../web/src) is a React app. This page explains how it is put together. For the
whole program see [architecture.md](architecture.md), for the storage and its routes [backend.md](backend.md), for
step-by-step changes [recipes.md](recipes.md).

## Folders

| Folder                                        | Content                                                              |
| --------------------------------------------- | -------------------------------------------------------------------- |
| [`lib/`](../../web/src/lib)                   | State, game tree, way to the storage, online access, translations. No windows |
| [`panels/`](../../web/src/panels)             | One main file per window kind, with its helpers beside it            |
| [`workspace/`](../../web/src/workspace)       | Docking, menu bar, layouts, session, commands, shortcuts, tour       |
| [`backend/`](../../web/src/backend)           | The worker with the storage, and the way between several tabs        |
| [`engines/`](../../web/src/engines)           | Stockfish, Lc0 and Maia 3, each in a worker                          |
| [`cloud/`](../../web/src/cloud)               | The optional account and its synchronisation                         |
| [`dialogs/`](../../web/src/dialogs)           | Modal dialogs; `host.tsx` shows the one in `state.dialog`            |
| [`ui/`](../../web/src/ui)                     | Small shared components: button, fields, menu, dialog, board         |
| [`locales/`](../../web/src/locales)           | `en/` and `de/`, one JSON file per area                              |
| [`brand/`](../../web/src/brand)               | The wordmark, traced from the club's artwork. Do not restyle it      |

[`main.tsx`](../../web/src/main.tsx) calls `load()` from the session and renders [`app.tsx`](../../web/src/app.tsx).
`App` shows a waiting screen until the saved workspace is there, then the menu bar, the file explorer and the docking
area. There is no separate start page.

## Data flow

```mermaid
flowchart LR
  user([User]) --> windows["Windows (panels/)"]
  windows -->|boards.*, lib/actions.ts| state["state store (lib/state.ts)"]
  state -->|useBoard, state.use| windows
  windows -->|update| params["PanelParams, kept by Dockview"]
  params --> windows
  windows -->|useRemote, api.*| storage["storage (backend/worker.ts)"]
  windows -->|useEngine| engines[engines/, in workers]
  storage --> engines
  windows -->|lib/online.ts| online["Lichess, Chess.com"]
  state --> session["session (workspace/session.ts)"]
  params --> session
  session -->|setting 'workspace'| storage
  storage -->|load at start| session
```

## Stores

There is no state library. [`lib/store.ts`](../../web/src/lib/store.ts) is all of it: `createStore` returns `get`,
`set`, `subscribe` and `use`. `use` is built on `useSyncExternalStore`, so **a selector must return a part of the
state**, not a new object or array, or React renders without end. Derive new values after `use`, with `useMemo` if
needed.

| Store     | File                                                                   | Holds                                      |
| --------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| `state`   | [`lib/state.ts`](../../web/src/lib/state.ts)                           | Boards, hints, jobs, dialog, notice        |
| `people`  | [`lib/people.ts`](../../web/src/lib/people.ts)                         | Players looked up, pinned and connected    |
| `view`    | [`workspace/dock.ts`](../../web/src/workspace/dock.ts)                 | Detached windows, drag, board badges       |
| `session` | [`workspace/session.ts`](../../web/src/workspace/session.ts)           | Layouts, theme, recent entries, file list  |
| `overlay` | [`workspace/shortcuts.ts`](../../web/src/workspace/shortcuts.ts)       | Command palette or shortcut overview       |
| `tour`    | [`workspace/tour-state.ts`](../../web/src/workspace/tour-state.ts)     | Step of the tour                           |

`state` also holds `selection` (which database and filter the game lists show) and `revision`. `revision` counts up
through `refresh()` whenever stored games change. Code that shows stored games puts it into the key of its request, so
that it loads again. Call `refresh()` after anything that writes games or folders.

## The game tree

[`lib/game.ts`](../../web/src/lib/game.ts) holds a game as a `Tree` of `MoveNode`s with variations. A `Path` is a list
of child indexes from the start: `[]` is the start position, and only zeros is the main line.

- All functions are pure. `play`, `remove`, `promote` and `updateNode` return new trees and copy only the nodes on the
  way, so that React can compare by identity.
- `play` follows a known move and adds a variation for a new one. It returns `null` for an illegal move.
- Castling is written as a king move (`e1g1`); chessops itself uses "king takes rook".
- `parseGame` and `toPgn` convert. Commands such as `[%clk ...]` are kept and written back. [`clock.ts`](../../web/src/lib/clock.ts) reads
  the times that `panels/clock.tsx` shows beside the board; games against an engine write them into their moves.
- Rules come from chessops, drawing from chessground ([`ui/chessboard.tsx`](../../web/src/ui/chessboard.tsx)).

## Boards and the windows that follow them

A board is a number with a `Board`: tree, path, orientation, `dirty`, and for a stored game `stored` and `origin`.
Boards live in `state.boards`, not in any window. `state.active` is the board that keys and commands act on.

A window that follows a board carries the number in `params.board`. The kinds that do are listed in `LINKED` in
[`panels/types.ts`](../../web/src/panels/types.ts). Such a window reads `useBoard(params.board)` and changes the board
through `boards.*`. Several windows on one board stay in step without knowing each other.

Engine, explorer and play windows also tell their board about a best move with `boards.hint`. The board draws the
arrow and the evaluation from these hints. A window takes its hint back when it no longer applies.
A hint with `quiet` only fills the bar where no engine window has an evaluation (Game Review, finished games).
With `boards.mark` the Game Review says how good the move before a position was; the board shows it at the corner of the
square. In return the review follows the hints of engine windows with its own engine: a result with a greater `depth`
replaces its own (`improves` in `panels/report-score.ts`) and is stored.

The supplied layouts use boards 1 and 4. `nextBoard()` in [`dock.ts`](../../web/src/workspace/dock.ts) gives a number after
those of the layout that no other layout uses; a closed board without unsaved moves is free again. A board added from the
menu starts empty.

These numbers have gaps, so **never show them to the user**. `useBoardNumber(board)` (outside React `boardNumber`) gives
the one to show: the place among the boards of the layout, from 1.

## Windows and docking

Docking is [Dockview](https://dockview.dev). Every Dockview panel uses one component, `PanelHost` in
[`workspace/workspace.tsx`](../../web/src/workspace/workspace.tsx). It looks up `params.kind` in
[`panels/registry.ts`](../../web/src/panels/registry.ts), wraps the window in an error boundary (one broken window does
not take the others down) and passes `PanelProps`: `id`, `params` and `update`.

`PanelParams` is everything a window remembers. It is saved with the layout, so it must stay plain JSON. State that
should survive a restart goes into `params.options` through `update`; the rest is ordinary `useState`. Read
`options` defensively: they come from a saved file and may be missing or old.

[`workspace/dock.ts`](../../web/src/workspace/dock.ts) is the way to the docking area from anywhere. `openPanel` opens
a window or brings the matching one forward (engines and boards always open anew). If the docking area does not exist
yet, the work waits.

`library` is a panel kind that is not offered as a window: it is the file explorer at the left of every layout
([`workspace/files.tsx`](../../web/src/workspace/files.tsx)). The bar beside it
([`rail.tsx`](../../web/src/workspace/rail.tsx)) is always there and unfolds one of two views: what the user has made, or
the databases to look things up in. [`files-view.ts`](../../web/src/workspace/files-view.ts) decides which view lists the
games in `state.selection`, follows them when they are chosen elsewhere, and remembers the last ones of each view.

## Session and layouts

The whole workspace is one setting, `workspace`, in the storage of the browser.
[`session.ts`](../../web/src/workspace/session.ts) does the work:

- `load()` reads it once. While the storage does not answer it retries and does not start, because starting empty would
  overwrite the saved workspace later. A new installation gets
  [`first-boards.ts`](../../web/src/workspace/first-boards.ts) and the browser's language.
- `touch()` saves 600 ms after the last change. On failure it sets `online: false` and retries. Closing the page puts
  a pending save into `localStorage`, because the worker ends together with the page, and the next start takes it from there.
- After a backup was restored nothing of the old page is saved any more (`replaced` in `lib/backend.ts`).
- Boards are stored as PGN with path and flags. A board that shows a repertoire (`Board.book`) stores only
  its own moves and gets the rest from the repertoire; `matchBoards` in `lib/books.ts` keeps both in step. Hints and engine results are not stored.

A layout has two states: `saved`, what "Back to the saved layout" returns to, and `working`, what is on screen. A
layout from a template has no `saved` state until the user saves it. `edited` compares the *outline* of the two
([`outline.ts`](../../web/src/workspace/outline.ts)): arrangement, board, engine, source and analysis settings count;
which tab is in front and a window's `options` do not.

The supplied layouts are built in code by [`templates.ts`](../../web/src/workspace/templates.ts). `VERSION` in
`session.ts` is stored with the workspace, and `load()` uses it to bring old workspaces up to date. **Raising
`VERSION` alone changes nothing for existing users**: each step is a condition in `load()`, and a layout with a
`working` state is restored from that state, not rebuilt from the template. See
[Change a supplied layout](recipes.md#change-a-supplied-layout).

## How the interface works

These rules keep every window behaving the same. [AGENTS.md](../../AGENTS.md) states them as rules; here are the
reasons and the places.

### One way to open something

Use `openGame`, `openPgn`, `openPosition` or `newGame` from [`lib/actions.ts`](../../web/src/lib/actions.ts). Do not
call `boards.load` to open something.

Why: these functions decide which board is meant. They never replace unsaved moves (the new game then gets another
board and a notice says so), never touch a game against an engine, switch to a layout with a board if the current one
shows none, and close a maximised table. `boards.load` does none of this. Only
[`panels/play-session.ts`](../../web/src/panels/play-session.ts), for the game on its own board, and `showBoard` in
[`panels/player-board.ts`](../../web/src/panels/player-board.ts), for a board that was free, call it.

A game against an engine is set up in one dialog ([`dialogs/play.tsx`](../../web/src/dialogs/play.tsx)). The button
[`PlayOn`](../../web/src/panels/play-on.tsx) belongs to every board and opens it with that position. `startGame` in
[`panels/play-open.ts`](../../web/src/panels/play-open.ts) then finds a board without a running or unsaved game.

A player is opened with `openPlayer(who, {side})` from
[`panels/player-open.ts`](../../web/src/panels/player-open.ts), and only there. It opens two windows, the table of the
games (kind `games`) and the moves (kind `players`), both with the person in `params.options.who`, in two places beside
the board. The windows of the same person come forward again; everybody else gets windows of their own. It also remembers
who was looked up. For a bare name from a list or a game use
`PlayerLink`, `PlayerButton` or `lookUp` ([`player-lookup.ts`](../../web/src/panels/player-lookup.ts)), which find out who
is meant and open the search if that is not clear.

### Tabs share the surrounding windows

Boards that are tabs of one place share the windows around them: whichever board is in front, those windows follow it.
Boards side by side keep their own windows, and only then numbers appear.

Why: a user who switches tabs expects the notation and the engine to show that game. A user who puts boards side by
side wants to compare them. The code is `boardInFront`, `boardClosed` and `countBoards` in
[`dock.ts`](../../web/src/workspace/dock.ts). `countBoards` sets `view.numbered`, which shows the badge in
[`tab.tsx`](../../web/src/workspace/tab.tsx) and `BoardSelect` in
[`panels/shared.tsx`](../../web/src/panels/shared.tsx). Games against an engine never move to another board.

A window whose board has no window left does no work: `PanelHost` shows a message in its place, which ends its engine. The
next board that comes to the front takes such windows over (`adopt`). A game against an engine is the exception: its window
stays, and "Add window → Board" brings its board back.

### The program does not know the user

No list, filter or board asks who the user is. Games show White and Black with the winner highlighted. There is a point
of view only where somebody asks for a player: `Filter.player` or a `who`. Then every row has its `side`, and
[`panels/games-view.tsx`](../../web/src/panels/games-view.tsx) shows W, D or L. Only the training from mistakes needs a
name; it asks for it itself (`saveNames` in [`training-api.ts`](../../web/src/panels/training-api.ts)).

### A player is a list of names

[`lib/people.ts`](../../web/src/lib/people.ts) defines `Who`: one or more `{source, name, collection?}`, seen as one
person. Only the user connects names (`connect`, `disconnect`), because the same name can be two people. Windows keep a
`Who` as text in `params.options.who` (`encode`, `decode`). `ONLINE` is the database for fetched accounts of others;
nothing in it counts as the user's own.

| File in `panels/` | Content |
| ----------------- | ------- |
| `players.tsx`, `player-start.tsx`, `players-search.tsx` | The window of kind `players`: the moves of a person, or without one the search |
| `player-explorer.tsx` | The moves, with `player-explorer-data.ts` and `player-explorer-logic.ts` beside it |
| `player-menu.tsx` | The name above the table, which unfolds pin, databases, other names and online games |
| `player-logic.ts` | Whom a window is about, and options saved by older versions |
| `player-filter-store.ts` | The filter, one for both windows of a person: change it only with `savePlayerFilter` |
| `player-online.tsx` | Form for the accounts of others; the download itself is in `dialogs/import-accounts.ts` |
| `player-api.ts` | Types and hooks for `/people` |
| `player-board.ts` | Puts lines and games on boards without costing the user anything there |

The window with the moves of a player has no `params.board`: it follows the active board (`useFollowed`), and never a game against an
engine.

### One word for one thing

"My games", "folder" (the user's), "database" (public ones), "save", "Moves played". Why: two words for one thing make
users look for two things. Check the existing keys in `locales/en/` before you name something.

### Supplied layouts

They are in [`templates.ts`](../../web/src/workspace/templates.ts). Raising `VERSION` alone does nothing;
follow [the recipe](recipes.md#change-a-supplied-layout). Layouts the user has saved stay as they are.

## Storage, engines and online services

[`lib/api.ts`](../../web/src/lib/api.ts) has the types and the calls for the general routes. A feature with its own
module in `wasm/src` keeps its calls beside its window, for example
[`panels/training-api.ts`](../../web/src/panels/training-api.ts) or
[`panels/player-api.ts`](../../web/src/panels/player-api.ts). All of them go through `backend()` and `connect()` in
[`lib/backend.ts`](../../web/src/lib/backend.ts), never through `fetch`. Errors are JSON with an `error` text and become
`ApiError`. How the questions get to the storage, also from several tabs, is in
[backend.md](backend.md#the-way-from-a-window-to-the-database).

`useRemote(key, load)` in [`lib/data.ts`](../../web/src/lib/data.ts) loads whenever `key` changes, aborts the older
request and keeps the old data visible meanwhile. The key has to name everything the request depends on. `null` loads
nothing. `useSources` and `useCollections` follow `revision`; `useEngines` asks once.

`references` in `lib/backend.ts` tells which reference databases are still being downloaded. The bar shows it, and the lists
load again when one has arrived.

### Engines

Every engine window has an engine of its own: `useEngine` in [`lib/engine.ts`](../../web/src/lib/engine.ts) opens it with
[`engines/session.ts`](../../web/src/engines/session.ts), which also describes the messages. It runs in a worker:

| Folder              | Engine                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `engines/stockfish` | the npm package `stockfish` (99 MB with its network) with threads                               |
| `engines/maia3`     | Maia 3 on WebGPU                                                                                |
| `engines/leela`     | the T1 network on WebGPU and Lc0's classic search. Other kinds of networks are refused          |

- [`engines/uci.ts`](../../web/src/engines/uci.ts) gives the same engines to the Rust code, which speaks UCI.
- Threads need `SharedArrayBuffer`, hence the headers COOP and COEP in [`scripts/site.mjs`](../../scripts/site.mjs).
- Lc0 and Maia need WebGPU (`findAdapter` in [`gpu.ts`](../../web/src/engines/gpu.ts)). Without it, or without threads for
  Stockfish, the window says what is missing. There is nothing that takes over.
- Networks come from `/data/networks/`. Stockfish and Maia stay in the Cache API of the browser.
- The browser tests use a graphics processor that Chromium imitates. For a real one start Playwright with
  `channel: "chromium"`, which reaches the one of a Mac.

### Other services

[`lib/online.ts`](../../web/src/lib/online.ts) is the code for the Lichess Masters explorer and the account import from
Lichess and Chess.com. The requests run in the browser and only after a user action, without credentials or referrer.
Lichess allows one request at a time and a minute's pause after a 429, hence the queue.
[`cloud/remote.ts`](../../web/src/cloud/remote.ts) is the only code that talks to Supabase, if one is configured
([cloud.md](cloud.md)).

A new host also needs an entry in the content security policy (`headers` in
[`scripts/site.mjs`](../../scripts/site.mjs)), a reason and a line in the README. Vite
([`vite.config.ts`](../../web/vite.config.ts)) takes `/config.json`, `/data/` and the headers from the same file.

## Translations

[`lib/i18n.ts`](../../web/src/lib/i18n.ts) merges the JSON files. Components use `const { t } = useI18n()`, other code
`text()`. Keys are `area.name`, placeholders are `{name}`; numbers are formatted for the language. `useI18n` also has
`num`, `compact`, `percent` and `date`.

`languages` is filled by a glob over `locales/*/*.json`, but the type `Key` comes from the English files imported by
name. A new file therefore has to be imported there.
[`lib/i18n.test.ts`](../../web/src/lib/i18n.test.ts) checks that every language has the same keys and placeholders as
English. German addresses the user with "du". See [Add a text](recipes.md#add-a-text-and-its-translation).

## Colours and accessibility

Colours are CSS variables in [`styles.css`](../../web/src/styles.css), with `light-dark()` for the two schemes.
`data-theme` on the root element overrides the system setting: `light`, `dark` or `lucena`. Lucena is a dark scheme that
replaces the greys with the club's colours, in one block. Write no colour into a component: White, draw and Black are
`--win`, `--draw` and `--loss`, writing on them is `--ink` or `--paper`, and the board has the `--square-*` colours.

The `--data-*` colours mark engines and databases. They were computed to stay apart in both schemes, also with colour
vision deficiency. **Do not tune them by eye**: if one has to change, compute and verify it again. The repository has
no script for this, so bring your own method and say which one you used.

The `--move-*` colours stand for the quality of a move (`QualityMark` in [`ui/quality.tsx`](../../web/src/ui/quality.tsx)).
They come from a random search in OKLCH, within a range of hues for each, for the largest smallest distance in OKLab
between any two. In the light scheme that is 0.10 with normal vision and 0.04 or more with protanopia, deuteranopia and
tritanopia (Machado 2009, full severity), in the dark ones 0.19 and 0.14. Each has a contrast of at least 4.5 on a card.
On white, readable yellow and orange are necessarily close to each other: there the symbol makes the difference.
On the board the symbol lies on a small round card, because no colour is readable on both kinds of squares and the pieces.

Keep to what the code already does:

- Status is never shown by colour alone: `Chip` carries two letters ([`ui/chip.tsx`](../../web/src/ui/chip.tsx)),
  `PointsMark` a letter and a hidden word, `SideMark` a label.
- Controls have names (`aria-label`, `title`); tests find them by these names.
- Notices are a `role="status"` region. Dockview announces moved windows (`messages` in `workspace.tsx`).
- Keys are in one table, [`workspace/shortcuts.ts`](../../web/src/workspace/shortcuts.ts); F6 walks through the windows.
- `prefers-reduced-motion` switches animations off.

## Detached windows

A window can move into its own browser window. Dockview opens [`popout.html`](../../web/public/popout.html), which is
empty, copies the styles and moves the DOM of the window there. The code keeps running in the main window. This has
consequences:

- **No portal popups in windows** (menu, dialog, tooltip). A portal renders into the `body` of the main window, so the
  popup would appear in the wrong window. Use a native `<select>`, a `title`, or expand inside the window. `Menu` and
  `Dialog` from [`ui/`](../../web/src/ui) belong to the frame: menu bar, tab menu, dialogs and the file explorer,
  which never detach. The tab menu is replaced by a single button in a detached window.
- `window` and `document` are those of the main window. Use `element.ownerDocument` and its `defaultView` for events,
  animation frames, media queries and new elements (see [`games-transfer.ts`](../../web/src/panels/games-transfer.ts)).
- An element of a detached window is not `instanceof HTMLElement` of the main window.
- The new document needs language, colour scheme, title and key handler; `watchPopouts` in `workspace.tsx` sets them.
- Do not use the `font` shorthand with `var()` in global rules: browsers drop it when the rules are copied.
- After a reload the browser opens detached windows only after a click. `view.blocked` keeps them until then.

## Performance

- **Long lists are virtual** (`@tanstack/react-virtual`): the games table, the file explorer, tournaments and
  standings. Reference databases are large, so a new list over games should be virtual too.
  [`useWidth`](../../web/src/lib/width.ts) gives the width, which the virtualiser does not report on change.
- [`games-rows.ts`](../../web/src/panels/games-rows.ts) loads only the pages on screen, drops far ones and aborts
  requests while the scroll bar is dragged.
- [`games-scope.ts`](../../web/src/panels/games-scope.ts) holds the only difference between the table of the shared
  selection and that of a player. Everything else, selections and exports included, names a game by database and number.
- `useEngine` waits 150 ms when positions change in quick succession, and shows earlier results of a position at once.
- The storage has one thread for all windows and tabs, so a slow query holds up everything ([backend.md](backend.md#one-thread)).
- Select small parts of a store, so that a move does not render every window.
