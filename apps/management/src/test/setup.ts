// jsdom setup (jest-dom, Radix polyfills, cleanup) plus the Riverbed mock API over MSW.
// IndexedDB for the offline outbox (INV-22).
import "fake-indexeddb/auto";
import "@mine360/ui/test-setup";
import { configureApiClient } from "@mine360/api-client";
import { resetSessionForTests } from "@mine360/auth";
import { setupMockServer } from "@mine360/mocks/node";
import { configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

// Whole-app tests sign in and lazy-load routes; give async queries room when the machine is busy.
configure({ asyncUtilTimeout: 10_000 });

const MOCK_API_URL = "http://mock.test/api/v1";
export const { server, api: mockApi } = setupMockServer({
  baseUrl: MOCK_API_URL,
  gps: {},
  socket: { tickMs: 50, connectDelayMs: 0 },
});

configureApiClient({
  baseURL: MOCK_API_URL,
  clientApp: "test",
  strictResponses: true,
  positionsSocketFactory: (url) => mockApi.openPositionsSocket(url),
});

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(async () => {
  server.resetHandlers(); // drop per-test server.use() overrides
  // Each test starts with empty outboxes (the per-user IndexedDB databases).
  for (const { name } of await indexedDB.databases()) if (name) indexedDB.deleteDatabase(name);
  mockApi.reset();
  resetSessionForTests();
  document.cookie = "mine360_mock_refresh_test=; Max-Age=0; Path=/"; // per-app cookie (X-Client-App: test)
});
afterAll(() => server.close());
