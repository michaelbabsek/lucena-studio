// Starts the program of the npm package `stockfish`, a plain script and not a module. Its threads start here as well.
// The address after "#" is that of the program. This file is served as it is, so it has no imports.
"use strict";
{
  const script = decodeURIComponent(self.location.hash.slice(1));
  if (new URL(script).origin !== self.location.origin) throw new Error("not a program of this page");
  // The WebAssembly comes as a message, ready to use: several engines share it. The program believes it has loaded it itself.
  const compiled = new Promise((resolve) => {
    self.addEventListener("message", (e) => {
      if (!(e.data?.compiled instanceof WebAssembly.Module)) return;
      e.stopImmediatePropagation();
      resolve(e.data.compiled);
    });
  });
  self.fetch = async () => new Response(" ");
  WebAssembly.instantiateStreaming = async (_, imports) => {
    const module = await compiled;
    return { module, instance: await WebAssembly.instantiate(module, imports) };
  };
  // The program keeps to itself what went wrong at its start; thrown like this, the worker outside hears of it.
  self.addEventListener("unhandledrejection", ({ reason }) => {
    setTimeout(() => {
      throw reason;
    });
  });
  importScripts(script);
}
