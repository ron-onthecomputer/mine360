// jsdom setup (jest-dom, Radix polyfills, cleanup) plus the Riverbed mock API over MSW.
import "@mine360/ui/test-setup";
import { configureApiClient } from "@mine360/api-client";
import { createMockApi } from "@mine360/mocks";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import { resetSessionForTests } from "../session";

export const MOCK_API_URL = "http://mock.test/api/v1";
export const mockApi = createMockApi({ baseUrl: MOCK_API_URL });
export const server = setupServer(...mockApi.handlers);

configureApiClient({ baseURL: MOCK_API_URL, clientApp: "test", strictResponses: true });

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  mockApi.reset();
  resetSessionForTests();
  document.cookie = "mine360_mock_refresh_test=; Max-Age=0; Path=/"; // per-app cookie (X-Client-App: test)
});
afterAll(() => server.close());
