import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // Same origin as the mock API (src/test/setup.ts), so jsdom's CORS checks don't apply.
    environmentOptions: { jsdom: { url: "http://mock.test/" } },
    setupFiles: ["./src/test/setup.ts"],
  },
});
