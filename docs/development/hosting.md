# Putting the page online

The page is only files, so any host will do that sends the headers of [`site.mjs`](../../scripts/site.mjs). For Cloudflare
everything is ready. There is no server program; games stay in the browser and, with an account, at Supabase
([cloud.md](cloud.md)).

| Part | Where |
| ---- | ----- |
| Files up to 24 MiB, `config.json`, headers | Static assets of a Worker |
| Larger ones (Stockfish, networks, databases), about 800 MB | R2, bucket `lucena-data`, in parts of at most 100 MiB |
| [`cloudflare-worker.mjs`](../../scripts/cloudflare-worker.mjs) | Puts the parts together, and gives the page for addresses inside the app |

[`cloudflare.mjs`](../../scripts/cloudflare.mjs) puts this together in `.data/cloudflare`. The parts are named after their
content, so a new version uploads only what has changed. `config.json` takes the settings of Supabase from the environment or `.env`.

## Publish

Once: an account at Cloudflare with R2 switched on, then

```sh
nix run .#cloudflare -- --login
```

Every time, in the project folder:

```sh
nix run .#cloudflare -- --local      # try it out on http://127.0.0.1:8787, nothing is uploaded
nix run .#cloudflare -- --deploy     # publish it; prints the address
```

Without Nix: `node scripts/cloudflare.mjs` with the same options, after `scripts/setup.sh`. It needs
[wrangler](https://developers.cloudflare.com/workers/wrangler/).

Afterwards enter the address in Supabase under **Authentication → URL Configuration**, as Site URL and under Redirect URLs.

## Good to know

- The limits of the free plans are those of [Workers](https://developers.cloudflare.com/workers/platform/limits/) and
  [R2](https://developers.cloudflare.com/r2/pricing/).
- Everybody who knows the address can open the page. Search engines are asked to leave it out (`X-Robots-Tag`). Who may have an account
  is decided in Supabase.
- Another address is another storage in the browser: games from `127.0.0.1` come along through the account or a backup.
- Parts of older versions stay in the bucket. Delete the bucket and `.data/cloudflare/uploaded.json` to start afresh.
- What the licences ask for is in [releasing.md](../releasing.md#before-you-pass-it-on).
