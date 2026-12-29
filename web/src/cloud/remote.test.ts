import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { reason } from "./remote";

it("puts the reasons of the server into words", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const key = (code: string | undefined, message: string, status?: number) => reason({ code, message }, status).key;
  expect(key("invalid_credentials", "Invalid login credentials", 400)).toBe("cloud.error.credentials");
  expect(key("", "TypeError: Failed to fetch", 0)).toBe("cloud.error.offline");
  expect(reason(new AuthRetryableFetchError("", 503), 503).key).toBe("cloud.error.offline");
  expect(key("PGRST301", "JWT expired", 401)).toBe("cloud.error.session");
  expect(key("XX000", "something else", 500)).toBe("cloud.error.other");
});
