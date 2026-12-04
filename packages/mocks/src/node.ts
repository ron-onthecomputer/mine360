// Node-only entry for tests: an MSW server running the Riverbed mock API.
import { setupServer, type SetupServer } from "msw/node";
import { createMockApi, type MockApi, type MockApiOptions } from "./server";

export interface MockServer {
  server: SetupServer;
  api: MockApi;
}

/** Creates (but does not start) an MSW node server for the mock API. Call server.listen() in tests. */
export function setupMockServer(options: MockApiOptions = {}): MockServer {
  const api = createMockApi(options);
  return { server: setupServer(...api.handlers), api };
}
