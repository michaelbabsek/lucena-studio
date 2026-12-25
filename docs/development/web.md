# The web app

The interface in [`web/src`](../../web/src) is a React app. The same build runs in a browser and in the window of the
Mac app. This page explains how it is put together. For the whole program see [architecture.md](architecture.md), for
the endpoints it calls [server.md](server.md), for step-by-step changes [recipes.md](recipes.md).

## Folders

| Folder                                        | Content                                                              |
| --------------------------------------------- | -------------------------------------------------------------------- |
| [`lib/`](../../web/src/lib)                   | State, game tree, server and online access, translations. No windows |
| [`panels/`](../../web/src/panels)             | One main file per window kind, with its helpers beside it            |
| [`workspace/`](../../web/src/workspace)       | Docking, menu bar, layouts, session, commands, shortcuts, tour       |
| [`dialogs/`](../../web/src/dialogs)           | Modal dialogs; `host.tsx` shows the one in `state.dialog`            |
| [`home/`](../../web/src/home)                 | The start page                                                       |
| [`ui/`](../../web/src/ui)                     | Small shared components: button, fields, menu, dialog, board         |
| [`locales/`](../../web/src/locales)           | `en/` and `de/`, one JSON file per area                              |
| [`brand/`](../../web/src/brand)               | The wordmark, traced from the club's artwork. Do not restyle it      |

[`main.tsx`](../../web/src/main.tsx) calls `load()` from the session and renders [`app.tsx`](../../web/src/app.tsx).
`App` shows a waiting screen until the saved workspace is there, then the menu bar, the file explorer and the docking
area. The workspace stays mounted behind the start page (it is made `inert`), so engines and windows keep running.

## Data flow

```mermaid
flowchart LR
  user([User]) --> windows["Windows (panels/)"]
  windows -->|boards.*, lib/actions.ts| state["state store (lib/state.ts)"]
  state -->|useBoard, state.use| windows
  windows -->|update| params["PanelParams, kept by Dockview"]
  params --> windows
  windows -->|useRemote, api.*| server["local server /api"]
  windows -->|useEngine, WebSocket| server
  windows -->|lib/online.ts| online["Lichess, Chess.com"]
  state --> session["session (workspace/session.ts)"]
  params --> session
  session -->|setting 'workspace'| server
  server -->|load at start| session
```

## Stores

There is no state library. [`lib/store.ts`](../../web/src/lib/store.ts) is all of it: `createStore` returns `get`,
`set`, `subscribe` and `use`. `use` is built on `useSyncExternalStore`, so **a selector must return a part of the
state**, not a new object or array, or React renders without end. Derive new values after `use`, with `useMemo` if
needed.

| Store     | File                                                                   | Holds                                      |
| --------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| `state`   | [`lib/state.ts`](../../web/src/lib/state.ts)                           | Boards, hints, jobs, dialog, notice        |
| `me`      | [`lib/me.ts`](../../web/src/lib/me.ts)                                 | The user's names                           |
| `view`    | [`workspace/dock.ts`](../../web/src/workspace/dock.ts)                 | Page, detached windows, drag, board badges |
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
- `parseGame` and `toPgn` convert. Commands such as `[%clk ...]` are never shown but are written back.
- Rules come from chessops, drawing from chessground ([`ui/chessboard.tsx`](../../web/src/ui/chessboard.tsx)).

## Boards and the windows that follow them

A board is a number with a `Board`: tree, path, orientation, `dirty`, and for a stored game `stored` and `origin`.
Boards live in `state.boards`, not in any window. `state.active` is the board that keys and commands act on.

A window that follows a board carries the number in `params.board`. The kinds that do are listed in `LINKED` in
[`panels/types.ts`](../../web/src/panels/types.ts). Such a window reads `useBoard(params.board)` and changes the board
through `boards.*`. Several windows on one board stay in step without knowing each other.

Engine, explorer and play windows also tell their board about a best move with `boards.hint`. The board draws the
arrow and the evaluation from these hints. A window takes its hint back when it no longer applies.

The templates use boards 1 to 4. `nextBoard()` in [`dock.ts`](../../web/src/workspace/dock.ts) gives the lowest free
number; a closed board without unsaved moves is free again.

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
([`workspace/files.tsx`](../../web/src/workspace/files.tsx)).

## Session and layouts

The whole workspace is one setting, `workspace`, stored by the server, so every browser shows the same one.
[`session.ts`](../../web/src/workspace/session.ts) does the work:

- `load()` reads it once. While the server does not answer it retries and does not start, because starting empty would
  overwrite the saved workspace later. A new installation gets
  [`first-boards.ts`](../../web/src/workspace/first-boards.ts) and the browser's language.
- `touch()` saves 600 ms after the last change. On failure it sets `online: false` and retries. Closing the page sends
  a pending save with `keepalive` if it is small enough.
- Boards are stored as PGN with path and flags. Hints and engine results are not stored.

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
[`panels/play-session.ts`](../../web/src/panels/play-session.ts) calls it, for the game on its own board.

### Tabs share the surrounding windows

Boards that are tabs of one place share the windows around them: whichever board is in front, those windows follow it.
Boards side by side keep their own windows, and only then numbers appear.

Why: a user who switches tabs expects the notation and the engine to show that game. A user who puts boards side by
side wants to compare them. The code is `boardInFront`, `boardClosed` and `countBoards` in
[`dock.ts`](../../web/src/workspace/dock.ts). `countBoards` sets `view.numbered`, which shows the badge in
[`tab.tsx`](../../web/src/workspace/tab.tsx) and `BoardSelect` in
[`panels/shared.tsx`](../../web/src/panels/shared.tsx). Games against an engine never move to another board.

### The user's names come from one place

Ask [`lib/me.ts`](../../web/src/lib/me.ts): `useMe`, `mySide`, `asPlayer`. No window keeps its own copy.

Why: the answer is used by lists, filters, orientation of the board and training, and it has to change everywhere at
once; `saveMe` also calls `refresh()`. The user's own games are shown as "me against someone"
([`panels/games-view.tsx`](../../web/src/panels/games-view.tsx)). `Filter.me` (in
[`lib/api.ts`](../../web/src/lib/api.ts)) tells the server whose side "win", "own" and "opponent" mean, without leaving
any game out.

### One word for one thing

"My games", "folder" (the user's), "database" (public ones), "save", "Moves played". Why: two words for one thing make
users look for two things. Check the existing keys in `locales/en/` before you name something.

### Supplied layouts

They are in [`templates.ts`](../../web/src/workspace/templates.ts). Raising `VERSION` alone does nothing;
follow [the recipe](recipes.md#change-a-supplied-layout). Layouts the user has saved stay as they are.

## Server and online services

[`lib/api.ts`](../../web/src/lib/api.ts) has the types and the calls for the general endpoints. A feature with its own
server module keeps its calls beside its window, for example
[`panels/training-api.ts`](../../web/src/panels/training-api.ts) or `players-data.ts`. Errors of the server are JSON
with an `error` text and become `ApiError`.

`useRemote(key, load)` in [`lib/data.ts`](../../web/src/lib/data.ts) loads whenever `key` changes, aborts the older
request and keeps the old data visible meanwhile. The key has to name everything the request depends on. `null` loads
nothing. `useSources` and `useCollections` follow `revision`; `useEngines` asks once.

Engines run over a WebSocket per window: `useEngine` in [`lib/engine.ts`](../../web/src/lib/engine.ts).

[`lib/online.ts`](../../web/src/lib/online.ts) is the only code for other services: the Lichess Masters explorer and
the account import from Lichess and Chess.com. The requests run in the browser and only after a user action, without
credentials or referrer. Lichess allows one request at a time and a minute's pause after a 429, hence the queue. A new
host also needs an entry in the content security policy (`CSP` in
[`server/src/api.rs`](../../server/src/api.rs)), a reason and a line in the README.

In development, Vite ([`vite.config.ts`](../../web/vite.config.ts)) passes `/api` on to the server and presents the
server's own origin, because the server accepts no other.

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
`data-theme` on the root element overrides the system setting.

The `--data-*` colours mark engines and databases. They were computed to stay apart in both schemes, also with colour
vision deficiency. **Do not tune them by eye**: if one has to change, compute and verify it again. The repository has
no script for this, so bring your own method and say which one you used.

Keep to what the code already does:

- Status is never shown by colour alone: `Chip` carries two letters ([`ui/chip.tsx`](../../web/src/ui/chip.tsx)),
  `PointsMark` a figure and a hidden word, `SideMark` a label.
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

- **Long lists are virtual** (`@tanstack/react-virtual`): the games table, the file explorer, tournaments, standings
  and repertoire answers. Reference databases are large, so a new list over games should be virtual too.
  [`useWidth`](../../web/src/lib/width.ts) gives the width, which the virtualiser does not report on change.
- [`games-rows.ts`](../../web/src/panels/games-rows.ts) loads only the pages on screen, drops far ones and aborts
  requests while the scroll bar is dragged.
- `useEngine` waits 150 ms when positions change in quick succession, and shows earlier results of a position at once.
- Select small parts of a store, so that a move does not render every window.
