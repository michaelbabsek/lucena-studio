// Starts the program of the npm package `stockfish`, a plain script and not a module. Its threads start here as well.
// The address after "#" has two parts: the WebAssembly file, where the program looks for it, and the program itself.
// This file is served as it is, so it has no imports.
"use strict";
{
  const NAME = "stockfish";
  const [wasm, script] = self.location.hash.slice(1).split(",").map(decodeURIComponent);
  if (new URL(script).origin !== self.location.origin) throw new Error("not a program of this page");
  const load = self.fetch.bind(self);
  // The file has about 100 MB, too much for the usual cache of some browsers. An older version makes room for it.
  self.fetch = async (url, options) => {
    if (url !== wasm || !self.caches) return load(url, options);
    const cache = await caches.open(NAME).catch(() => null);
    const known = await cache?.match(url);
    if (known) return known;
    const response = await load(url, options);
    // For a file that is gone the server answers with the page itself.
    if (cache && response.ok && response.headers.get("content-type") === "application/wasm") {
      const old = (await cache.keys()).filter((request) => request.url !== wasm);
      await Promise.all(old.map((request) => cache.delete(request)));
      // Without room for it, it is loaded again next time.
      cache.put(url, response.clone()).catch(() => {});
    }
    return response;
  };
  // The program keeps to itself that its file could not be loaded; thrown like this, the worker outside hears of it.
  self.addEventListener("unhandledrejection", ({ reason }) => {
    setTimeout(() => {
      throw reason;
    });
  });
  importScripts(script);
}
