import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // Same origin as the mock API in src/test/setup.ts, so jsdom has no CORS checks.
    environmentOptions: { jsdom: { url: "http://mock.test/" } },
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    testTimeout: 20_000,
  },
});
