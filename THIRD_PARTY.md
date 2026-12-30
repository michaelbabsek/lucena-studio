# Third-party material

Lucena Studio is GPL-3.0-or-later. The material below belongs to its authors and keeps its own terms. "Proof" says
where the licence was read.

## Engines and networks

| Component | Used as | Licence | Proof |
| --------- | ------- | ------- | ----- |
| [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2, Stockfish 19 as WebAssembly with its network | npm package `stockfish`, separate files of the page, runs in the browser | GPL-3.0 | `Copying.txt` of the package; © Chess.com, LLC, and the Stockfish authors |
| [Maia-3](https://github.com/CSSLab/maia3) networks [79M](https://huggingface.co/UofTCSSLab/Maia3-79M), [23M](https://huggingface.co/UofTCSSLab/Maia3-23M) and [5M](https://huggingface.co/UofTCSSLab/Maia3-5M), Computational Social Science Lab, University of Toronto | downloaded at build time | AGPL-3.0 | 79M: model card. 23M and 5M: the model card refers to the licence of the repository, which is AGPL-3.0 |
| [web/src/engines/maia3](web/src/engines/maia3), rebuilt after the code of [Maia-3](https://github.com/CSSLab/maia3) in TypeScript and WebGPU | part of the page, runs in the browser | AGPL-3.0 | `LICENSE` of the original at commit `1e13597`, a copy is in the folder |
| [web/src/engines/leela](web/src/engines/leela), network and search rebuilt after the code of [Lc0](https://github.com/LeelaChessZero/lc0) 0.32 | part of the page, runs in the browser | GPL-3.0-or-later | file headers of the source |
| Lc0 network `t1-256x10-distilled-swa-2432500` from [storage.lczero.org](https://storage.lczero.org/files/networks-contrib/) | downloaded at build time | free for any use | Its creator, masterkni6, on 5 August 2026: "I did make that net. Anyone can use it however they want" ([discussion 2430](https://github.com/orgs/LeelaChessZero/discussions/2430)) |

The tests start the [Stockfish](https://stockfishchess.org) 19 of nixpkgs (GPL-3.0-or-later) as a program. It is not
part of the page.

The T1 network is fetched from the Lc0 project's server and is not part of this repository. It may be passed on, also through
a public website. Name masterkni6 and the Leela Chess Zero project there. This holds for this file only: other networks of Lc0
are treated as GPL-3.0 by the project ([discussion 2559](https://github.com/orgs/LeelaChessZero/discussions/2559)).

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

The Lichess mark in `web/src/brand/providers.tsx` is from [Simple Icons](https://github.com/simple-icons/simple-icons) 15.0.0
(CC0-1.0), the G of Google follows its [brand rules](https://developers.google.com/identity/branding-guidelines). Both are trademarks
of their owners and stand only on the buttons to sign in there.

The wordmark in `web/src/brand/logo.tsx` is traced from artwork made by the maintainer of this project, who owns it. It is
not taken from elsewhere, and no terms for reusing it are stated here.

## npm packages

Licences as declared in each package's `package.json`; the full list with versions is `web/pnpm-lock.yaml`.

| Package | Licence |
| ------- | ------- |
| @lichess-org/chessground, chessops | GPL-3.0-or-later |
| @supabase/supabase-js with its parts, iceberg-js, react, react-dom, @base-ui/react, @tanstack/react-virtual, dockview-react, clsx, tailwind-merge | MIT |
| lucide-react | ISC |
| class-variance-authority | Apache-2.0 |
| tslib (through @supabase/supabase-js) | 0BSD |
| Build and test: vite, vitest, tailwindcss, tw-animate-css, jsdom, Testing Library | MIT |
| Build and test: typescript, @playwright/test | Apache-2.0 |

## Rust crates

Licences as declared by each crate; the full list is `wasm/Cargo.lock`, and `cargo deny check` enforces the
allowed set.

| Crate | Licence |
| ----- | ------- |
| shakmaty, pgn-reader | GPL-3.0-or-later |
| axum, tokio, tower, rusqlite, sqlite-wasm-rs, sqlite-wasm-vfs, rsqlite-vfs | MIT |
| serde, serde_json, thiserror, futures-core, wasm-bindgen, wasm-bindgen-futures, js-sys | MIT OR Apache-2.0 |
| web-time | MIT OR Apache-2.0 |
| matchit (through axum) | MIT AND BSD-3-Clause |
| miniz_oxide | MIT OR Zlib OR Apache-2.0 |
| adler2 (through miniz_oxide) | 0BSD OR MIT OR Apache-2.0 |
| foldhash (through rusqlite) | Zlib |
| unicode-ident (build) | (MIT OR Apache-2.0) AND Unicode-3.0 |
| libsqlite3-sys (native tests and `lucena-index`) | MIT |

SQLite itself, compiled in through sqlite-wasm-rs, is in the [public domain](https://sqlite.org/copyright.html).
