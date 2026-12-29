// The page at Cloudflare. Files are answered before this code runs, except those that are too large for that: they are
// in R2, in parts, and are put together here. scripts/cloudflare.mjs writes files.mjs. Nothing is calculated here.
import { files, fixed } from "./files.mjs";

const say = (status, text, more) => new Response(text, { status, headers: { ...fixed, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...more } });

function known(request, etag) {
  const tags = request.headers.get("if-none-match");
  return !!tags && tags.split(",").some((tag) => ["*", etag].includes(tag.trim().replace(/^W\//, "")));
}

async function large(request, { type, size, etag, parts, forever }, env, context) {
  // Without "no-transform" it could be compressed on the way, and the page would not know how much is still to come.
  const headers = { ...fixed, ETag: etag, "Cache-Control": forever ? "public, max-age=31536000, immutable, no-transform" : "no-cache, no-transform" };
  if (known(request, etag)) return new Response(null, { status: 304, headers });
  Object.assign(headers, { "Content-Type": type, "Content-Length": String(size) });
  if (request.method === "HEAD") return new Response(null, { headers });
  const first = await env.DATA.get(parts[0]);
  if (!first) return say(503, "this file is not uploaded yet");
  const { readable, writable } = new FixedLengthStream(size);
  const send = async () => {
    try {
      for (const [i, key] of parts.entries()) {
        const part = i ? await env.DATA.get(key) : first;
        if (!part) throw new Error(`${key} is missing`);
        await part.body.pipeTo(writable, { preventClose: true, preventAbort: true });
      }
      await writable.close();
    } catch (error) {
      // A closed page ends here as well.
      await writable.abort(error).catch(() => {});
    }
  };
  context.waitUntil(send());
  return new Response(readable, { headers });
}

export default {
  async fetch(request, env, context) {
    if (!["GET", "HEAD"].includes(request.method)) return say(405, "only files are here", { Allow: "GET, HEAD" });
    const url = new URL(request.url);
    const file = Object.hasOwn(files, url.pathname) ? files[url.pathname] : undefined;
    if (file) return large(request, file, env, context);
    // An address inside the app. A missing file is not one: the page in its place would only hide the mistake.
    const [, top] = url.pathname.split("/");
    if (["assets", "data"].includes(top) || /\.[^/]*$/.test(url.pathname)) return say(404, "not found");
    const page = await env.ASSETS.fetch(new Request(new URL("/index.html", url), request));
    const answer = new Response(page.body, page);
    for (const [name, value] of Object.entries(fixed)) answer.headers.set(name, value);
    return answer;
  },
};
