import { AuthImplicitGrantRedirectError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { done, label, reason } from "./remote";

it("puts the reasons of the server into words", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const key = (code: string | undefined, message: string, status?: number) => reason({ code, message }, status).key;
  expect(key("invalid_credentials", "Invalid login credentials", 400)).toBe("cloud.error.credentials");
  expect(key("", "TypeError: Failed to fetch", 0)).toBe("cloud.error.offline");
  expect(reason(new AuthRetryableFetchError("", 503), 503).key).toBe("cloud.error.offline");
  expect(key("PGRST301", "JWT expired", 401)).toBe("cloud.error.session");
  expect(key("PT426", "another version of the program is needed", 426)).toBe("cloud.error.old");
  expect(key("XX000", "something else", 500)).toBe("cloud.error.other");
});

it("names an account without an address after the player", () => {
  expect(label({ email: "anna@example.com", user_metadata: { name: "Anna" } })).toBe("anna@example.com");
  expect(label({ email: "", user_metadata: { preferred_username: "Example" } })).toBe("Example");
  expect(label({})).toBe("");
});

it("finds the reason of a link that did not work", () => {
  const error = new AuthImplicitGrantRedirectError("expired", { error: "access_denied", code: "otp_expired" });
  expect(() => done(error)).toThrow("cloud.error.link");
});
