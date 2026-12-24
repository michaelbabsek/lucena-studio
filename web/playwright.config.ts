import { defineConfig, devices } from "@playwright/test";

// Every worker starts the real program with an empty data folder, see e2e/app.ts.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], viewport: { width: 1500, height: 940 }, trace: "retain-on-failure" },
});
