interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** One-link hosting (scripts/build-portal.mjs): the app's path and the shared "portal" session. */
  readonly VITE_BASE_PATH?: string;
  readonly VITE_CLIENT_APP?: string;
  readonly VITE_WS_URL?: string;
  readonly VITE_APP_NAME?: string;
  readonly VITE_USE_MOCKS?: string;
  readonly VITE_TILES_URL?: string;
  /** Mocks only: "true" fails 5 % of mutating requests with a network error. */
  readonly VITE_MOCK_FLAKY?: string;
  /** Mocks only: extra latency per request in milliseconds. */
  readonly VITE_MOCK_DELAY_MS?: string;
  /** Mocks only: number of simulated GPS vehicles on the live map (default 6; 50 = stress mode). */
  readonly VITE_SIM_VEHICLES?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
