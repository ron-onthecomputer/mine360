// IndexedDB for jsdom, jsdom polyfills, and the Riverbed mock API over MSW.
import "fake-indexeddb/auto";
import "@mine360/ui/test-setup";
import { configureApiClient, login, setAccessToken } from "@mine360/api-client";
import { setupMockServer } from "@mine360/mocks/node";
import { afterAll, afterEach, beforeAll } from "vitest";

export const MOCK_API_URL = "http://mock.test/api/v1";
export const { server, api: mockApi } = setupMockServer({ baseUrl: MOCK_API_URL });

configureApiClient({ baseURL: MOCK_API_URL, clientApp: "test", strictResponses: true });

/** Signs a demo user in (password "demo") and returns their Me. */
export async function signIn(alias: string) {
  const { access_token, me } = await login({ phone_or_email: alias, password: "demo" });
  setAccessToken(access_token);
  return me;
}

export function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  mockApi.reset();
  setAccessToken(null);
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});
afterAll(() => server.close());
