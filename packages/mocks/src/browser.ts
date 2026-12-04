import type { MockStorage, PersistedState } from "./context";
import type { MockFault } from "./context";
import { isMockScenario, type MockScenario } from "./scenarios";
import { createMockApi, type MockApi, type MockStats } from "./server";

declare global {
  interface Window {
    /** Restores the Riverbed seed and reloads the page (mock mode only). */
    __mine360ResetMocks?: (scenario?: MockScenario) => void;
    /** Mock-mode controls for E2E tests and demos. Never present when VITE_USE_MOCKS=false. */
    __mine360Mocks?: {
      reset: (scenario?: MockScenario) => void;
      failNext: (fault: MockFault) => void;
      stats: () => MockStats;
    };
  }
}

export interface StartMocksOptions {
  /** REST base URL to intercept. Default: VITE_API_URL, else "/api/v1". */
  baseUrl?: string;
  /** Latency per request in ms. Default: VITE_MOCK_DELAY_MS, else 0. */
  delayMs?: number;
  /** Fail 5 % of mutating requests with a network error. Default: VITE_MOCK_FLAKY === "true". */
  flaky?: boolean;
  /** Keep the mock database in localStorage between page loads. Default true. */
  persist?: boolean;
  /** Hide MSW's per-request console logging. Default true. */
  quiet?: boolean;
  /** Simulated GPS vehicles on the live map. Default: VITE_SIM_VEHICLES, else the 6 Riverbed machines. */
  simVehicles?: number;
}

const STORAGE_KEY = "mine360-mocks-state";

/** URL parameter that restores a scenario when the app loads (mock mode only). */
export const MOCK_RESET_PARAM = "mock-reset";
/** postMessage type sent to the parent frame after a ?mock-reset load. */
export const MOCK_RESET_MESSAGE = "mine360:mock-reset";
export interface MockResetMessage {
  type: typeof MOCK_RESET_MESSAGE;
  scenario: MockScenario;
  origin: string;
}

function localStorageAdapter(): MockStorage | undefined {
  try {
    const store = window.localStorage;
    return {
      load: () => {
        try {
          const raw = store.getItem(STORAGE_KEY);
          return raw ? (JSON.parse(raw) as PersistedState) : null;
        } catch {
          return null;
        }
      },
      save: (state) => {
        try {
          store.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (error) {
          console.warn("[mocks] Could not save the mock database", error);
        }
      },
      clear: () => {
        try {
          store.removeItem(STORAGE_KEY);
        } catch {
          // Storage blocked: nothing saved, nothing to clear.
        }
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * Starts MSW in the browser with the Riverbed mock API. Each app calls this from main.tsx when
 * VITE_USE_MOCKS=true, before rendering. Needs /mockServiceWorker.js (served by the msw/vite plugin).
 */
export async function startMocks(options: StartMocksOptions = {}): Promise<MockApi> {
  const env = import.meta.env;
  const api = createMockApi({
    baseUrl: options.baseUrl ?? (env.VITE_API_URL || "/api/v1"),
    delayMs: options.delayMs ?? (Number(env.VITE_MOCK_DELAY_MS ?? 0) || 0),
    flaky: options.flaky ?? env.VITE_MOCK_FLAKY === "true",
    storage: options.persist === false ? undefined : localStorageAdapter(),
    // VITE_SIM_VEHICLES=50 is the live-map stress mode.
    gps: { vehicles: options.simVehicles ?? (Number(env.VITE_SIM_VEHICLES ?? 0) || undefined) },
  });

  const { setupWorker } = await import("msw/browser");
  const worker = setupWorker(...api.handlers);
  await worker.start({
    // Map tiles, fonts and the app's own assets go to the network as usual.
    onUnhandledFrame: "bypass",
    quiet: options.quiet ?? true,
    serviceWorker: { url: `${env.BASE_URL ?? "/"}mockServiceWorker.js` },
  });

  // ?mock-reset=<scenario>: restore the seed on load. The Admin app's "Reset demo data" opens each
  // app this way in a hidden frame (each app keeps its mock database in its own origin), and the
  // frame reports back to its parent window.
  const params = new URLSearchParams(window.location.search);
  const requested = params.get(MOCK_RESET_PARAM);
  if (requested !== null) {
    const scenario = isMockScenario(requested) ? requested : "riverbed";
    api.reset(scenario);
    api.runtime.persist();
    params.delete(MOCK_RESET_PARAM);
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    if (window.parent !== window) {
      const message: MockResetMessage = { type: MOCK_RESET_MESSAGE, scenario, origin: window.location.origin };
      window.parent.postMessage(message, "*");
    }
  }

  const reset = (scenario?: MockScenario) => {
    api.reset(isMockScenario(scenario) ? scenario : "riverbed");
    api.runtime.persist();
    window.location.reload();
  };
  window.__mine360ResetMocks = reset;
  window.__mine360Mocks = { reset, failNext: api.failNext, stats: api.stats };
  console.info(
    "[mocks] Mine360 mock API is running (simulated data). Demo users: boss, pm, supervisor, employee, " +
      'storekeeper, cashier, admin — password "demo". Reset with window.__mine360ResetMocks().',
  );
  return api;
}
