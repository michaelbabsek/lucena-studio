# Storage in the browser (prototype)

Shows that Lucena Studio can do without its server: `lucena-core`, the storage of the server, runs here as WebAssembly
in a worker. The databases are files in the private folder of the page (OPFS). The app in `web/` does not use this yet.

```bash
nix develop .#browser -c browser/build.sh   # builds browser/pkg
nix develop -c node browser/prototype/serve.mjs
```

Then open <http://127.0.0.1:7490>. `serve.mjs` only hands out files; every answer is found in the browser. The
packages of the web app have to be installed (`pnpm install` in `web/`).

`prototype/measure.mjs` asks the browser and a running server the same 108 questions and compares the answers. The
server gets games added, so start it with a data folder of its own.

## Results of 29 December 2026

Two reference databases (217,000 games, 270 MB) and 5,000 imported games. All answers are the same in every browser.

|                               | Chromium | WebKit (Safari) | Firefox |
| ----------------------------- | -------- | --------------- | ------- |
| Start with stored databases   | 0.3 s    | 0.4 s           | 0.4 s   |
| Import of 5,000 games         | 1.9 s    | 1.3 s           | 5.3 s   |
| Moves played, median          | 11 ms    | 7 ms            | 11 ms   |
| Moves played, slowest         | 0.4 s    | 0.3 s           | 1.9 s   |

Open: only one page at a time can have the databases open. A second tab has to ask the first one.
