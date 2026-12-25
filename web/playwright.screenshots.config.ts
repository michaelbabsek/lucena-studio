import { defineConfig, devices } from "@playwright/test";

// Takes the pictures of the documentation, see docs/development/testing.md. Run it with `nix run .#screenshots`.
export default defineConfig({
  testDir: "screenshots",
  testMatch: "**/*.shot.ts",
  // One after another: the engines should have the machine to themselves and reach the same depth.
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 60_000 },
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    locale: "en-GB",
    timezoneId: "UTC",
  },
});
