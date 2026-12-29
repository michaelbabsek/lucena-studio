// The database of this device, see wasm/src/sync.rs.
import { ApiError } from "@/lib/api";
import { backend } from "@/lib/backend";
import type { Item, Local, Outcome } from "./sync";

export interface Status {
  /** The account that the data on this device belongs to. */
  user: string | null;
  email: string | null;
  seen: number;
  pending: number;
}

async function ask(path: string, value?: unknown): Promise<Response> {
  const response = await backend(`/sync/${path}`, value === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => null);
  throw new ApiError(body && typeof body === "object" && "error" in body ? String(body.error) : response.statusText);
}

export const status = async () => (await (await ask("state")).json()) as Status;
/** `merge` adds the data of another account to this one. */
export const link = (user: string, email: string, merge = false) => ask("link", { user, email, merge });
/** The data stays, but belongs to nobody any more. */
export const unlink = () => ask("unlink", {});
export const clear = () => ask("clear", {});

export const local = (user: string): Local => ({
  seen: async () => (await status()).seen,
  changes: async (gone) => (await (await ask("changes", { user, gone })).json()) as Item[],
  pushed: async (ids, last, refused) => void (await ask("pushed", { user, ids, last, refused })),
  apply: async (page) => (await (await ask("apply", { user, ...page })).json()) as Outcome,
  reset: async () => void (await ask("reset", {})),
});
