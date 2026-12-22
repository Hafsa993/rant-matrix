import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/build.ts",
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  use: { channel: "msedge" },
});
