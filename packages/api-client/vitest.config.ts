import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // Same origin as the test API (src/test/server.ts) so jsdom's CORS checks don't apply.
    environmentOptions: { jsdom: { url: "http://api.test/" } },
    setupFiles: ["./src/test/setup.ts"],
  },
});
