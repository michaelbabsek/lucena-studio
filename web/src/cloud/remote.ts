// Supabase: the account and the table with the data. Only loaded if somebody signs in.
import { type AuthChangeEvent, type Session, createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import type { Key } from "@/lib/i18n";
import { CloudError, STORAGE } from "./error";
import type { Page, Remote } from "./sync";

export interface Config {
  url: string;
  key: string;
}
export interface User {
  id: string;
  email: string;
}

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
  if (status === 401 || error.code === "PGRST301") return new CloudError("cloud.error.session");
  console.error("Supabase:", error);
  return new CloudError("cloud.error.other");
}

function done(error: ({ code?: string; message: string; status?: number }) | null) {
  if (error) throw reason(error, error.status);
}

export function connect({ url, key }: Config, listen: (event: AuthChangeEvent, user: User | null) => void) {
  const client = createClient(url, key, { auth: { flowType: "pkce", storageKey: STORAGE } });
  const user = (session: Session | null): User | null => session && { id: session.user.id, email: session.user.email ?? "" };
  client.auth.onAuthStateChange((event, session) => listen(event, user(session)));
  const back = () => ({ redirectTo: location.origin });
  const call = async <T>(name: string, values?: object): Promise<T> => {
    const { data, error, status } = await client.rpc(name, values);
    if (error) throw reason(error, status);
    return data as T;
  };
  const remote: Remote = { pull: (seen) => call<Page>("pull", { seen }), push: (seen, items) => call<number | null>("push", { seen, items }) };
  return {
    remote,
    /** Also takes the code out of the address after a click in an e-mail. */
    ready: async () => done((await client.auth.initialize()).error),
    signIn: async (email: string, password: string) => done((await client.auth.signInWithPassword({ email, password })).error),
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
