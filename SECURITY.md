# Security

Lucena Trainer is a single-user program for your own machine.

- The server listens on `127.0.0.1` only and has **no login**. Any program or user on the same machine that can
  reach the port can read and change your games. Do not expose the port through a proxy or tunnel.
- Requests with a foreign `Host` or `Origin` are refused, which blocks other websites and DNS rebinding. A content
  security policy limits the page to the server and three chess services.
- Engines are programs started with your rights. They are defined by the package or by `LUCENA_ENGINES`, never by
  the browser.
- The Mac app shows only the address of its own server; web links open in the default browser. The server it starts
  picks a free port and ends with the app. All programs in the app use the hardened runtime; only Lc0 may load
  libraries without a developer signature, because it brings its own.
- `scripts/setup.sh` and Nix use only downloads whose hash matches `data/sources.json`.
- Imported PGN files are untrusted input. Reports of crashes or excessive resource use they cause are welcome.

## Reporting

Please report vulnerabilities privately to the maintainer, for example through the private vulnerability reporting
of the hosting platform, not in a public issue. `nix run .#audit` checks the dependencies for known advisories.
