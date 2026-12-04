import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.spec.ts",
  // Files run concurrently; tests sharing a file user run sequentially.
  fullyParallel: false,
  workers: process.env.CI ? 1 : 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  globalSetup: "./global-setup.ts",
  // Where failure traces (trace.zip) go. The local pipeline points this inside the commit's log folder so the
  // trace outlives the run; by default it is test/e2e/test-results (git-ignored; CI uploads it on failure).
  outputDir: process.env.BRAID_E2E_OUTPUT_DIR || "./test-results",
  use: { trace: "retain-on-failure" },
  reporter: "list",
});
