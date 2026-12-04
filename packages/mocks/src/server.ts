import type { HttpHandler } from "msw/http";
import { systemClock, type Clock } from "./clock";
import { createRuntime, type MockFault, type MockRuntime, type MockStorage } from "./context";
import type { MockScenario } from "./scenarios";
import { createGpsSimulator, type GpsSimulator, type GpsSimulatorOptions } from "./gps/simulator";
import { createSimulatedSocket, type SimulatedSocket, type SimulatedSocketOptions } from "./gps/socket";
import { allHandlers } from "./handlers";
import { createRouter, type MockBehaviour } from "./route";

export interface MockApiOptions extends Partial<MockBehaviour> {
  /** The mock's notion of "now" (tests pass a fixed clock). */
  clock?: Clock;
  /** Keeps the database between page loads (browser only). */
  storage?: MockStorage;
  /**
   * GPS route simulator for the live map (off unless given). When on, the positions WebSocket is
   * served by openPositionsSocket() and GET /equipment/{id}/track follows the same routes.
   */
  gps?: GpsSimulatorOptions | false;
  /** Timing of simulated sockets (tests shorten it). */
  socket?: SimulatedSocketOptions;
}

export interface MockStats {
  scenario: MockScenario;
  shifts: number;
  deployments: number;
  materialRecords: number;
  fuelMovements: number;
  problemReports: number;
  delayNotes: number;
}

export interface MockApi {
  handlers: HttpHandler[];
  runtime: MockRuntime;
  /** Restores the Riverbed seed, or another scenario (e.g. "fresh-day"). */
  reset: (scenario?: MockScenario) => void;
  /** Makes the next matching request fail once (E2E: "failed save, then retry"). */
  failNext: (fault: MockFault) => void;
  /** Record counts, so a test can check that something was saved exactly once. */
  stats: () => MockStats;
  /** The GPS simulator, or null when `gps` is off. */
  gps: GpsSimulator | null;
  /**
   * Opens a simulated positions WebSocket for a URL built by the API client
   * ({VITE_WS_URL}/ws/sites/{site_id}/positions?token=). Throws when the simulator is off.
   */
  openPositionsSocket: (url: string) => SimulatedSocket;
}

/** Builds the MSW handlers for the whole API against one in-memory database. */
export function createMockApi(options: MockApiOptions = {}): MockApi {
  const runtime = createRuntime(options.clock ?? systemClock, options.storage);
  if (options.gps) runtime.gps = createGpsSimulator(runtime.db, runtime.clock, options.gps);
  const router = createRouter(runtime, {
    baseUrl: options.baseUrl ?? "/api/v1",
    delayMs: options.delayMs ?? 0,
    flaky: options.flaky ?? false,
    flakyRate: options.flakyRate ?? 0.05,
    random: options.random ?? Math.random,
  });
  return {
    handlers: allHandlers(router),
    runtime,
    reset: runtime.reset,
    failNext: (fault) => {
      runtime.faults.push(fault);
    },
    stats: () => {
      const db = runtime.db();
      return {
        scenario: db.scenario ?? "riverbed",
        shifts: db.shifts.length,
        deployments: db.deployments.length,
        materialRecords: db.materialRecords.length,
        fuelMovements: db.fuelMovements.length,
        problemReports: db.problemReports.length,
        delayNotes: db.delayNotes.length,
      };
    },
    gps: runtime.gps,
    openPositionsSocket: (url) => {
      if (!runtime.gps) throw new Error("The GPS simulator is off (createMockApi({ gps: {} }) turns it on).");
      return createSimulatedSocket(url, runtime, runtime.gps, options.socket);
    },
  };
}
