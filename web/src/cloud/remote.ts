// Supabase: the account and the table with the data. Only loaded if somebody signs in.
import { type AuthChangeEvent, type Session, createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import type { Key } from "@/lib/i18n";
import { CloudError, STORAGE } from "./error";
import type { Page, Remote } from "./sync";

export interface Config {
  url: string;
  key: string;
  /** Ways to sign in, as Supabase names them; only by e-mail if it is missing. */
  providers?: ("email" | Provider)[];
}
export type Provider = "google" | "apple" | "custom:lichess" | "custom:chesscom";
export interface User {
  id: string;
  /** The address, or the name for an account without one, for example from Lichess. */
  email: string;
}

export interface Usage {
  bytes: number;
  max: number;
}

/** How this program writes the items, see wasm/src/sync/packed.rs. The cloud refuses programs with another one. */
const FORMAT = 2;

const REASONS: Record<string, Key> = {
  invalid_credentials: "cloud.error.credentials",
  email_not_confirmed: "cloud.error.unconfirmed",
  user_already_exists: "cloud.error.exists",
  email_exists: "cloud.error.exists",
  weak_password: "cloud.error.weak",
  same_password: "cloud.error.same",
  email_address_invalid: "cloud.error.email",
  validation_failed: "cloud.error.email",
  signup_disabled: "cloud.error.closed",
  over_request_rate_limit: "cloud.error.often",
  over_email_send_rate_limit: "cloud.error.often",
  otp_expired: "cloud.error.link",
  flow_state_expired: "cloud.error.link",
  flow_state_not_found: "cloud.error.link",
  bad_code_verifier: "cloud.error.link",
};

/** `status` is that of the answer; 0 without one. */
export function reason(error: { code?: string; message: string }, status?: number): CloudError {
  const known = REASONS[error.code ?? ""];
  if (known) return new CloudError(known);
  if (isAuthRetryableFetchError(error) || status === 0 || (status ?? 0) >= 502 || /fetch|network/i.test(error.message)) return new CloudError("cloud.error.offline");
  if (error.code === "PT426") return new CloudError("cloud.error.old");
  if (status === 401 || error.code === "PGRST301") return new CloudError("cloud.error.session");
  console.error("Supabase:", error);
  return new CloudError("cloud.error.other");
}

/** What the interface calls an account. */
export function label({ email, user_metadata: about }: { email?: string; user_metadata?: Record<string, unknown> }): string {
  const name = email || about?.preferred_username || about?.name;
  return typeof name === "string" ? name : "";
}

/** What came back in the address has its code in the details. */
interface Refusal {
  code?: string;
  details?: { code?: string } | null;
  message: string;
  status?: number;
}
export function done(error: Refusal | null) {
  if (error) throw reason(Object.assign(error, { code: error.code ?? error.details?.code }), error.status);
}

export function connect({ url, key }: Config, listen: (event: AuthChangeEvent, user: User | null) => void) {
  const client = createClient(url, key, { auth: { flowType: "pkce", storageKey: STORAGE } });
  const user = (session: Session | null): User | null => session && { id: session.user.id, email: label(session.user) };
  client.auth.onAuthStateChange((event, session) => listen(event, user(session)));
  const back = () => ({ redirectTo: location.origin });
  const call = async <T>(name: string, values?: object): Promise<T> => {
    const { data, error, status } = await client.rpc(name, values);
    if (error) throw reason(error, status);
    return data as T;
  };
  const remote: Remote = { pull: (seen) => call<Page>("pull", { seen, format: FORMAT }), push: (seen, items) => call<number | null>("push", { seen, items, format: FORMAT }) };
  return {
    remote,
    /** How full the account is, in bytes; nothing before the first synchronisation. */
    async usage(): Promise<Usage | null> {
      const { data, error, status } = await client.from("account").select("bytes, max: max_bytes").maybeSingle<Usage>();
      if (error) throw reason(error, status);
      return data;
    },
    /** Also takes the code out of the address after a click in an e-mail. */
    ready: async () => done((await client.auth.initialize()).error),
    signIn: async (email: string, password: string) => done((await client.auth.signInWithPassword({ email, password })).error),
    /** Leaves the page; the provider leads back to it with a code. */
    signInWith: async (provider: Provider) => done((await client.auth.signInWithOAuth({ provider, options: back() })).error),
    /** Returns whether the address has to be confirmed first. */
    async signUp(email: string, password: string): Promise<boolean> {
      const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
      done(error);
      return !data.session;
    },
    /** Only on this device. */
    signOut: async () => void (await client.auth.signOut({ scope: "local" })),
    forgotten: async (email: string) => done((await client.auth.resetPasswordForEmail(email, back())).error),
    setPassword: async (password: string) => done((await client.auth.updateUser({ password })).error),
    remove: () => call<null>("delete_account"),
  };
}
export type Connected = ReturnType<typeof connect>;
