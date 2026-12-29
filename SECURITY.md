# Security

Lucena Studio is a page that works in your browser, and a small program that hands out its files on your own machine.

- **Your data** is in the private storage that the browser keeps for the address of the page. Other websites cannot read it.
  Whoever can use your browser profile can, and so could another program that serves a page at the same address and
  port. There is no password, and the data is not encrypted.
- **The local file host** listens on `127.0.0.1` only, answers only `GET` and `HEAD`, and hands out only the page, its data
  and `/config.json`. It never sees your games. Requests with a foreign `Host` or `Origin` are refused, which blocks other
  websites and DNS rebinding.
- **A content security policy** limits the page to its own host, `explorer.lichess.org`, `lichess.org`, `api.chess.com` and,
  if configured, the address of Supabase.
- **Engines** run in workers of the page, without access to your system. They get only positions and moves that were checked
  before.
- **Accounts** are off unless `LUCENA_SUPABASE_URL` and `LUCENA_SUPABASE_KEY` are set. Everybody who opens the page can read the
  key, so it has to be the public one; the file host refuses to start with a secret or service key. Access rules in the database
  show each user only their own rows. Whoever runs that database can read the data
  ([docs/development/cloud.md](docs/development/cloud.md)).
- `scripts/setup.sh` and Nix use only downloads whose hash matches `data/sources.json`.
- Imported PGN files and backups are untrusted input. Reports of crashes or excessive resource use they cause are welcome.

## Reporting

Please report vulnerabilities privately to the maintainer, for example through the private vulnerability reporting
of the hosting platform, not in a public issue. `nix run .#audit` checks the dependencies for known advisories.
