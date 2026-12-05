import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { msw } from "msw/vite";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  // The MSW worker script (/mockServiceWorker.js) is served in dev and emitted in builds only
  // when the mock API is on (VITE_USE_MOCKS is anything but "false", as in src/app/env.ts).
  const useMocks = loadEnv(mode, process.cwd(), "VITE_").VITE_USE_MOCKS !== "false";

  // One-link hosting builds each app under its own path (scripts/build-portal.mjs).
  const base = loadEnv(mode, process.cwd(), "VITE_").VITE_BASE_PATH || "/";

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      ...(useMocks ? [msw({ mode: "worker-only" })] : []),
    ],
    resolve: {
      dedupe: ["react", "react-dom"],
    },
    server: { port: 5173, strictPort: true },
    preview: { port: 5173, strictPort: true },
    build: {
      // Raw (minified) size per chunk; MapLibre's lazy map chunk is ~1.1 MB minified; the entry is ~760 kB. The real budget is gzipped initial JS,
      // checked by `pnpm size` (employee < 250 KB, claude.md §4). This limit only flags regressions.
      chunkSizeWarningLimit: 1200,
    },
    test: {
      environment: "jsdom",
      // Same origin as the mock API in src/test/setup.ts, so jsdom has no CORS checks.
      environmentOptions: { jsdom: { url: "http://mock.test/" } },
      setupFiles: ["./src/test/setup.ts"],
      css: false,
      testTimeout: 20_000,
    },
  };
});
