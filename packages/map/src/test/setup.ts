// jsdom setup (jest-dom, Radix polyfills, cleanup) plus the Riverbed mock API with the GPS simulator.
import "@mine360/ui/test-setup";
import { configureApiClient, setAccessToken } from "@mine360/api-client";
import { setupMockServer } from "@mine360/mocks/node";
import { afterAll, afterEach, beforeAll } from "vitest";

export const MOCK_API_URL = "http://mock.test/api/v1";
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
afterEach(() => {
  mockApi.reset();
  setAccessToken(null);
});
afterAll(() => server.close());
