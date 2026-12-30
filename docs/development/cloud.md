# Accounts and synchronisation

Optional. Without `supabase` in `/config.json` nothing of it is visible and supabase-js is not loaded. The SQLite
database in the browser stays the working copy; the cloud holds a copy of what the user made.

| Part | Task |
| ---- | ---- |
| [`supabase/migrations/`](../../supabase/migrations) | Tables, access rules and functions of the cloud |
| [`wasm/src/sync.rs`](../../wasm/src/sync.rs), `wasm/src/sync/` | What has changed here, and putting in what arrives; routes `/sync/*` |
| [`web/src/cloud/sync.ts`](../../web/src/cloud/sync.ts) | One round between the two, without knowing either |
| `web/src/cloud/remote.ts` | Supabase: login, `pull`, `push`; loaded on first use |
| `web/src/cloud/cloud.ts` | When a round runs, state for the interface, what the dialog does |
| `web/src/cloud/arrived.ts` | Brings boards, lists and settings in memory up to date |
| `web/src/dialogs/account-cloud.tsx`, `web/src/cloud/button.tsx` | The interface (dialog `cloud`; `account` is Lichess and Chess.com) |

## In the cloud

`item` has one row per folder, game, repertoire, exercise and setting: `id` (UUID), `kind`, `data` (JSON), `body`,
`deleted`, `changed` and `version`. `body` has the headers, moves and notes of a game, see [below](#packed-games); `data`
then only names its folder. `account` has the last version of each user. Row level security shows everybody only their own
rows; without a login there is no access at all. Nobody writes to the tables directly, only through `push`.

- `pull(seen, format)` returns the rows after version `seen` in pages, and all newer folders with every page, so that a game
  never arrives before its folder.
- `push(seen, items, format)` writes only if `seen` is still the last version, otherwise it returns null and the device reads
  first. The row in `account` is locked meanwhile. So versions have no holes, and no device can miss a change.
  A full account stores the items up to the first one that does not fit and returns the version of the last one stored.
- `format` is what the program writes. Another one than that of the cloud is refused with `PT426`, and the interface asks to
  load the page again. The first versions of the program sent none and find no function any more.
- `delete_account()` deletes the user, and with them all rows.
- A deleted row stays as a mark without data, for devices that have not seen it yet.

### Packed games

[`packed.rs`](../../wasm/src/sync/packed.rs) describes the format: headers and notes as text, one byte for each move, one or
two for a clock time, all of it compressed with a dictionary of usual headers and names of openings. A blitz game with clock times takes
about 300 bytes instead of 3000 as PGN, or 1450 as Postgres compresses that. Everything else stays JSON, it needs little.

Games are packed when they leave the device and unpacked when they arrive; the rules for conflicts see only PGN. What
does not come back exactly the same is compressed as text instead.

- **Never change a format or its dictionary**, the accounts are full of them; a test keeps a game of the first version.
  A better one gets a new number, and the program reads both. Raise the format of the functions in the cloud too, or
  programs that cannot read it pass over these games.
- Games from before are still PGN in `data`. The first device of a user with the new program sends them once more
  (`older` in `sync_row`). Postgres reuses the space; `vacuum full public.item;` gives it back at once, but locks the table meanwhile.
- To put this online, `supabase db push` comes first and the page directly after it: pages of the version before cannot
  synchronise from then on until they are loaded again.

### The limit

`account.bytes` counts `data` as text and `body` of all rows, 200 bytes more for each row and 100 for the mark of a deleted one.
`account.max_bytes` is the limit, 25 MB unless changed. What needs no more room than before is always stored, so
deleting works in a full account too. In the SQL editor:

```sql
update public.account set max_bytes = 50000000 where user_id = '<id from Authentication → Users>';  -- one user
alter table public.account alter column max_bytes set default 50000000;                             -- new accounts
update public.account set max_bytes = 50000000;                                                     -- all that exist
```

When a batch does not fit completely, the device sends its deletions first and then tries the rest once more. What is left
waits in `sync_row`. For five minutes only deletions are sent, unless the user chooses **Synchronise now**.

## On the device

`sync_row` gives each row its UUID and notes the content that the cloud has. Triggers count changes, so no other module
has to know about any of this. The tables are created at the first login and are not part of the schema version.
Modules create their tables on first use; `watched` finds those that have no triggers yet.

A round reads all pages, then sends batches. For each row that arrives, three versions are compared: here, there, and
the last common one.

| Case | Result |
| ---- | ------ |
| Changed only there | Taken |
| Changed only here | Stays and is sent |
| Moves or comments changed in both | Both stay: the local one gets a new UUID, a repertoire also a new name |
| Only the rest changed in both (folder, name, headers) | The last change by the clocks of the devices |
| Deleted there, changed here | Stays and is sent again |
| New in both with the same content | One row; notes win over none |

The first round of a device merges: folders by name, games by the fingerprint of the storage. An untouched demo folder
does not come along. If the cloud is older than what the device has seen (a backup), the device merges again.

Settings are listed in `SETTINGS`; ids of folders in them travel as UUIDs. Of `workspace` only layouts, colours and
language travel, and wait in `sync_meta` until `start`.

A new kind of data needs an entry in `KINDS`, a branch for reading and one for taking,
and a higher `FORMAT`: older programs skip kinds they do not know, and the new one reads everything once more.

## When it runs

In one tab at a time (Web Lock `lucena-sync`): after the login, 2.5 seconds after a change to games, within 10 seconds
of any other change, every 5 minutes, and when the page gets the focus or the network returns. Other tabs hear about it
through a `BroadcastChannel`.

`sync_meta` knows the account that the data belongs to. Every route that exchanges data names the account and is refused
for another one; the interface then asks.

## Local Supabase

Needs Docker and the Supabase CLI. The keys are the same for every local installation and no secret.

```bash
supabase start          # http://127.0.0.1:54321, e-mails at http://127.0.0.1:54324
supabase status         # shows the keys
export LUCENA_SUPABASE_URL=http://127.0.0.1:54321 LUCENA_SUPABASE_KEY=<anon key>
```

Or put both lines into `.env` in the project folder, without `export`. Then start the program as usual. `supabase stop` ends it and keeps the data.

## Tests

```bash
cd wasm && cargo test --package lucena sync     # two devices and a cloud in memory, also in random order
cd web && pnpm vitest run src/cloud             # rounds with fakes, reasons in words, boards
docker exec -i supabase_db_lucena-studio psql -U postgres -qAt < supabase/tests/items.test.sql   # access rules
```

`supabase test db` runs the last one as well where Docker may read the project folder.

[`web/e2e/cloud.spec.ts`](../../web/e2e/cloud.spec.ts) goes through the interface with two browser profiles as two devices:
creating an account, changes on both, signing out, another account, a new password by e-mail, deleting the account. It
is skipped unless these are set, and refuses any Supabase that is not on this computer:

```bash
export LUCENA_TEST_SUPABASE_URL=http://127.0.0.1:54321 LUCENA_TEST_SUPABASE_KEY=<publishable key>
nix run .#e2e -- cloud
```

All other browser tests run without accounts, whatever `.env` says.

## A project at Supabase

1. Create a project at supabase.com and choose a region near the users.
2. `supabase link --project-ref <ref>`, then `supabase db push`. Or run the file in `supabase/migrations/` in the SQL
   editor. `config.toml` is for the local one; do not push it.
3. **Authentication → URL configuration:** the address of the page as Site URL and under Redirect URLs.
4. **Authentication → Providers → Email:** confirm e-mail on, at least 8 characters for the password.
5. **Authentication → SMTP:** a mail server of your own. The one of Supabase is only for trying out.
6. Set `LUCENA_SUPABASE_URL` and `LUCENA_SUPABASE_KEY` (the publishable or anon key, **never** the secret or service
   key) for the server of the page. It writes them to `/config.json` and allows the address in the content security
   policy.

Whoever offers this to others is responsible for their personal data: see [legal.md](legal.md), and set a limit for new accounts.

## More ways to sign in

`LUCENA_SUPABASE_PROVIDERS` names all ways that the page offers; without it that is `email` alone. If `email` is not among them,
switch it off in Supabase as well, or accounts can still be made past the page. Each other way has to be set up in Supabase under **Authentication →
Providers** first. The callback address is always `https://<ref>.supabase.co/auth/v1/callback`.

| Name | What it needs |
| ---- | ------------- |
| `google` | An OAuth client of the type "Web application" in the Google Cloud console with the callback address |
| `apple` | A paid Apple developer account, a Services ID and a key. The secret made from it has to be renewed every 6 months |
| `custom:lichess` | No registration. A custom OAuth2 provider, see below |
| `custom:chesscom` | Access that Chess.com grants [on application](https://www.chess.com/club/chess-com-developer-community) |

Lichess calls the id of a user `id`, Supabase reads only `sub`. So
[`lichess-userinfo`](../../supabase/functions/lichess-userinfo/index.ts) stands between them:

1. `supabase functions deploy lichess-userinfo --use-api`
2. A new provider with manual configuration: identifier `custom:lichess`, any client ID and secret, authorization URL
   `https://lichess.org/oauth`, token URL `https://lichess.org/api/token`, user info URL
   `https://<ref>.supabase.co/functions/v1/lichess-userinfo`, no scopes, PKCE on, e-mail optional.

An account from Lichess has no e-mail address; the interface shows the name of the player. Supabase joins accounts only
by a confirmed address, so whoever signs in with Lichess once and with Google once has two.

## Limits

- The link in an e-mail works only in the browser that asked for it (PKCE).
- 25 MB per account, see below. The number of accounts has no limit here; new ones can be switched off in Supabase.
- The data is not encrypted end to end.
