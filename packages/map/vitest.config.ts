import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // Same origin as the mock API in src/test/setup.ts, so jsdom has no CORS checks.
    environmentOptions: { jsdom: { url: "http://mock.test/" } },
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    // Integration tests sign in, load queries and wait for the simulated feed.
    testTimeout: 20_000,
  },
});
