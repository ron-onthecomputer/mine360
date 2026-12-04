// @mine360/mocks — MSW handlers implementing docs/api-contract.md against an in-memory Riverbed
// seed (CLAUDE.md §8). Apps import this lazily (dynamic import) only when VITE_USE_MOCKS=true.
export { startMocks, type StartMocksOptions } from "./browser";
export { createMockApi, type MockApi, type MockApiOptions, type MockStats } from "./server";
export type { MockFault } from "./context";
export { MOCK_SCENARIOS, type MockScenario } from "./scenarios";
export { DEMO_PASSWORD, ROLE_PERMISSIONS } from "./auth";
export { SEED_IDS, shiftIdFor } from "./seed";
export { computeEstimates } from "./estimates";
export type { MockDb } from "./types";
export { createGpsSimulator, DEFAULT_SIM_INTERVAL_MS, type GpsSimulator, type GpsSimulatorOptions, type SimVehicle } from "./gps/simulator";
export { createSimulatedSocket, WS_CLOSE, type SimulatedSocket, type SimulatedSocketOptions } from "./gps/socket";
