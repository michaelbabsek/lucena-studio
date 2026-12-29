import type { Key } from "@/lib/i18n";

/** Something that the user can understand, and mostly do something about. */
export class CloudError extends Error {
  constructor(readonly key: Key) {
    super(key);
  }
}

/** Where supabase-js keeps the session in this browser. */
export const STORAGE = "lucena-account";
