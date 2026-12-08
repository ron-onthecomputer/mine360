import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  // One-link hosting builds each app under its own path (scripts/build-portal.mjs).
  const base = loadEnv(mode, process.cwd(), "VITE_").VITE_BASE_PATH || "/";

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // ADD-37: kept so phones that installed the Supervisor app update to the "moved" page.
        registerType: "autoUpdate",
        // Deferred: the service-worker registration must not block the first paint.
        injectRegister: "script-defer",
        // Icons are generated from public/icon.svg by @vite-pwa/assets-generator (pwa-assets.config.ts).
        pwaAssets: { config: true, overrideManifestIcons: true },
        manifest: {
          name: "Mine360 Supervisor",
          short_name: "Supervisor",
          description: "Retired: points to Mine360 Management (ADD-37).",
          lang: "en",
          start_url: base,
          scope: base,
          display: "standalone",
          orientation: "portrait",
          theme_color: "#0F172A",
          background_color: "#FFFFFF",
        },
        workbox: {
          // Offline app shell: precache the built app and serve index.html for client routes.
          globPatterns: ["**/*.{js,css,html,svg,png,ico,woff,woff2}"],
          // MapLibre (~300 KB gzipped) is not downloaded at install: the map needs a connection
          // for tiles anyway. It is cached the first time the Map page is opened.
          globIgnores: ["**/maplibre-gl-*.js", "**/live-map-canvas-*.{js,css}"],
          runtimeCaching: [
            {
              urlPattern: ({ url }) => /\/assets\/(maplibre-gl|live-map-canvas)-[^/]+\.(js|css)$/.test(url.pathname),
              handler: "CacheFirst",
              options: { cacheName: "mine360-map-code", expiration: { maxEntries: 8 } },
            },
          ],
          navigateFallback: "index.html",
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
        },
        // The service worker is off in `vite dev` so it cannot clash with the MSW worker (same scope).
        // Use `pnpm build && pnpm preview` to test install and offline behaviour.
        devOptions: { enabled: false },
      }),
    ],
    resolve: {
      dedupe: ["react", "react-dom"],
    },
    server: { port: 5172, strictPort: true },
    preview: { port: 5172, strictPort: true },
    build: {
      // Raw (minified) size per chunk; MapLibre's lazy map chunk is ~1.1 MB minified; the entry is ~580 kB. The real budget is gzipped initial JS,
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
