import { afterAll, afterEach, beforeAll } from "vitest";
import { configureApiClient } from "../config";
import { setAccessToken } from "../session";
import { server, TEST_API_URL } from "./server";

configureApiClient({ baseURL: TEST_API_URL, clientApp: "test-app", strictResponses: true });

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  setAccessToken(null);
});
afterAll(() => server.close());
