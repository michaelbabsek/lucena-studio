---
name: run-app
description: Start Lucena Trainer from the source and look at it in a headless browser. Use it to try out a change, to reproduce a problem in the interface, or before saying that a visible change works.
---

# Run the app and look at it

1. **Start** it in the background with `nix run .#dev` (without Nix: `scripts/dev.sh`). It is ready when the output
   shows "Web app with hot reload". Server: port 7337, web app: port 5173. Games and settings are in `.data/dev`.
   Never start a development build with the user's own data folder.
2. **Changes** in `web/src` appear at once. After changes in `server/` stop it and start it again.
3. **Look** at it. The script saves a picture and prints errors of the browser console; open the picture with Read:

   ```sh
   node .claude/skills/run-app/look.mjs --layout Openings --theme dark
   node .claude/skills/run-app/look.mjs --click Classics --click "Fischer – Spassky" --out .data/look/game.png
   ```

   Options: `--url`, `--layout` (name as in the bar at the top), `--click` (button, menu item or list entry; repeat it
   for several steps), `--only` (CSS selector of one element), `--size 1500x900`, `--theme`, `--out`.
4. For longer sequences write a browser test in `web/e2e/` instead; `docs/development/testing.md` shows how.
5. **Check both** colour schemes and both languages (`--click Window --click Deutsch`, and back with `--click Fenster
   --click English`) when texts or colours changed, and a narrow window
   (`--size 1100x700`) when the arrangement changed.
6. **Stop** the server when you are done.

If port 5173 or 7337 is taken, set `LUCENA_DEV_PORT` and `LUCENA_SERVER_PORT`. To test the API directly:
`curl http://127.0.0.1:7337/api/health`; all routes are in `docs/development/server.md`.
