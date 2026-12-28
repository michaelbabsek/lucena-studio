// Serves the prototype as a plain file host would: only files, nothing is calculated here.
// Usage: node browser/prototype/serve.mjs [port]
import { createReadStream, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { basename, extname, join, normalize, sep } from "node:path";

const browser = realpathSync(join(import.meta.dirname, ".."));
const modules = join(browser, "../web/node_modules");
const references = new Map((process.env.LUCENA_REFERENCES ?? "").split(":").filter(Boolean).map((path) => [basename(path), path]));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };

function find(path) {
  if (path.startsWith("/references/")) return references.get(path.slice(12));
  const [root, rest] = path.startsWith("/node_modules/") ? [modules, path.slice(14)] : [browser, path];
  const file = normalize(join(root, rest.endsWith("/") ? `${rest}index.html` : rest));
  return file.startsWith(root + sep) ? file : undefined;
}

const port = Number(process.argv[2] ?? 7490);
createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === "/") return response.writeHead(302, { location: "/prototype/" }).end();
  const file = find(path);
  const size = file && statSync(file, { throwIfNoEntry: false });
  if (!size?.isFile()) return response.writeHead(404).end();
  response.writeHead(200, {
    "content-type": types[extname(file)] ?? "application/octet-stream",
    "content-length": size.size,
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-embedder-policy": "require-corp",
  });
  createReadStream(file).pipe(response);
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
