import { setupServer } from "msw/node";

export const TEST_API_URL = "http://api.test/api/v1";
export const url = (path: string) => `${TEST_API_URL}${path}`;

/** Shared MSW server for api-client tests; each test registers its own handlers. */
export const server = setupServer();
