// Supabase asks here who has signed in with Lichess. Lichess calls the id of a user `id`, Supabase needs it as `sub`.
// Nothing is stored; the token goes to Lichess only. See docs/development/cloud.md.
const refuse = (status: number, error: string) => Response.json({ error }, { status });

Deno.serve(async (request: Request) => {
  if (request.method !== "GET") return refuse(405, "method not allowed");
  const authorization = request.headers.get("authorization") ?? "";
  if (!/^Bearer \S+$/i.test(authorization)) return refuse(401, "no token");
  const answer = await fetch("https://lichess.org/api/account", { headers: { authorization, accept: "application/json" } }).catch(() => null);
  if (!answer) return refuse(502, "Lichess cannot be reached");
  if (!answer.ok) return refuse(answer.status === 401 ? 401 : 502, "Lichess has refused the token");
  const { id, username } = (await answer.json()) as { id?: unknown; username?: unknown };
  // Without an id, different people would share one account.
  if (typeof id !== "string" || !id || typeof username !== "string") return refuse(502, "Lichess has not named the user");
  return Response.json({ sub: id, preferred_username: username, name: username });
});
