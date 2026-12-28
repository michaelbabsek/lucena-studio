# Third-party material

Lucena Studio is GPL-3.0-or-later. The material below belongs to its authors and keeps its own terms. "Proof" says
where the licence was read.

## Engines and networks

| Component | Used as | Licence | Proof |
| --------- | ------- | ------- | ----- |
| [Stockfish](https://stockfishchess.org) 19 | separate program (nixpkgs) | GPL-3.0-or-later (nixpkgs metadata says GPL-3.0-only) | `Copying.txt` and file headers of the source |
| [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2, Stockfish 19 as WebAssembly with its network | npm package `stockfish`, served as separate files and run in the browser | GPL-3.0 | `Copying.txt` of the package; © Chess.com, LLC, and the Stockfish authors |
| [Lc0](https://lczero.org) 0.32.1 | separate program (nixpkgs), on macOS built with Metal and [a small change](nix/lc0-metal.patch) | GPL-3.0-or-later | `COPYING` and file headers of the source, nixpkgs metadata |
| [Maia-3](https://github.com/CSSLab/maia3) networks [79M](https://huggingface.co/UofTCSSLab/Maia3-79M), [23M](https://huggingface.co/UofTCSSLab/Maia3-23M) and [5M](https://huggingface.co/UofTCSSLab/Maia3-5M), Computational Social Science Lab, University of Toronto | downloaded at build time | AGPL-3.0 | 79M: model card. 23M and 5M: the model card refers to the licence of the repository, which is AGPL-3.0 |
| `maia3-uci` in [server/maia3](server/maia3), rebuilt after the code of [Maia-3](https://github.com/CSSLab/maia3) | separate program, part of this repository | AGPL-3.0 | `LICENSE` of the original at commit `1e13597` |
| [web/src/engines/maia3](web/src/engines/maia3), a port of `maia3-uci` to TypeScript and WebGPU | part of the page, runs in the browser | AGPL-3.0 | as above; `LICENSE` in the folder |
| [web/src/engines/leela](web/src/engines/leela), network and search rebuilt after the code of [Lc0](https://github.com/LeelaChessZero/lc0) 0.32 | part of the page, runs in the browser | GPL-3.0-or-later | file headers of the source |
| Lc0 network `t1-256x10-distilled-swa-2432500` from [storage.lczero.org](https://storage.lczero.org/files/networks-contrib/) | downloaded at build time | **not stated** | No licence found for this file; see [discussion 2430](https://github.com/orgs/LeelaChessZero/discussions/2430) |

`maia3-uci` contains [wgpu](https://github.com/gfx-rs/wgpu) 31.0.1 (MIT or Apache-2.0) and the libraries it needs, to
compute on the graphics processor. All libraries are pinned in `server/Cargo.lock`; `server/deny.toml` lists their
licences. On Linux the program looks for the system's Vulkan library, which the Nix package brings along.

The T1 network is fetched from the Lc0 project's server and is not part of this repository. Do not redistribute it,
for example through a public website or a public binary cache, without clarifying its terms. The server hands it to the
page under `/api/networks/lc0`, so a public website must leave it out until then.

Whoever offers the page to others has to offer them the matching source as well: GPL-3.0 asks for it for everything the
browser receives, AGPL-3.0 for the Maia part also when it is only used over the network.

## Game and opening data

| Data | Licence | Proof |
| ---- | ------- | ----- |
| [Lichess broadcasts](https://database.lichess.org), April to November 2026 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | database.lichess.org |
| [Lichess rated games](https://database.lichess.org), January 2013 | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | database.lichess.org |
| [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) | CC0 | `README.md` of the repository at the pinned revision |

The reference database "Broadcasts 2026" is adapted from the Lichess broadcasts: games are filtered (both players
rated 2000 or higher, finished, standard start, at least 10 half-moves), most PGN tags are dropped and positions are
indexed up to half-move 40. If you pass this database on, it stays under CC BY-SA 4.0 with attribution to Lichess.

## Pieces and fonts

| Asset | Licence | Proof |
| ----- | ------- | ----- |
| "cburnett" pieces by Colin M.L. Burnett, shipped with chessground | GPL-2.0-or-later | [`COPYING.md` of lichess-org/lila](https://github.com/lichess-org/lila/blob/master/COPYING.md) |
| [Inter](https://github.com/rsms/inter), from nixpkgs or, without Nix, from [rsms.me](https://rsms.me/inter/) | SIL OFL 1.1 | nixpkgs metadata |
| [Inter Tight](https://github.com/rsms/inter-tight) | SIL OFL 1.1 | `OFL.txt` in google/fonts at the pinned revision |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | SIL OFL 1.1 | nixpkgs metadata |

The wordmark in `web/src/brand/logo.tsx` is traced from the club's own artwork. It is not an open-source asset
taken from elsewhere, and no terms for reusing it are stated here.

## npm packages

Licences as declared in each package's `package.json`; the full list with versions is `web/pnpm-lock.yaml`.

| Package | Licence |
| ------- | ------- |
| @lichess-org/chessground, chessops | GPL-3.0-or-later |
| react, react-dom, @base-ui/react, @tanstack/react-virtual, dockview-react, clsx, tailwind-merge | MIT |
| lucide-react | ISC |
| class-variance-authority | Apache-2.0 |
| Build and test: vite, vitest, tailwindcss, tw-animate-css, jsdom, Testing Library | MIT |
| Build and test: typescript, @playwright/test | Apache-2.0 |

## Rust crates

Licences as declared by each crate; the full list is `server/Cargo.lock`, and `cargo deny check` enforces the
allowed set.

| Crate | Licence |
| ----- | ------- |
| shakmaty, pgn-reader | GPL-3.0-or-later |
| axum, tokio, tower-http, tracing, tracing-subscriber, rusqlite, libsqlite3-sys | MIT |
| serde, serde_json, thiserror, futures-core | MIT OR Apache-2.0 |
| matchit (through axum) | MIT AND BSD-3-Clause |
| foldhash (through rusqlite) | Zlib |
| sqlite-wasm-rs, sqlite-wasm-vfs, rsqlite-vfs (only `browser/`, see `browser/Cargo.lock`) | MIT |
| wasm-bindgen, wasm-bindgen-futures, js-sys (only `browser/`) | MIT OR Apache-2.0 |
| unicode-ident (build) | (MIT OR Apache-2.0) AND Unicode-3.0 |

SQLite itself, compiled in through libsqlite3-sys, is in the [public domain](https://sqlite.org/copyright.html).
