/**
 * The WebSocket surface the live map uses. A browser WebSocket satisfies it; in mock mode the
 * GPS simulator provides one (VITE_USE_MOCKS=true replaces the WebSocket, claude.md §4).
 */
export interface PositionsSocket {
  readonly readyState: number;
  onopen: ((event: { type: string }) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: { type: string }) => void) | null;
  close: (code?: number, reason?: string) => void;
}

export type PositionsSocketFactory = (url: string) => PositionsSocket;

/** Runtime configuration of the API client. Apps call configureApiClient() once at startup. */
export interface ApiClientConfig {
  /** REST base URL, e.g. http://localhost:8000/api/v1 (VITE_API_URL). */
  baseURL: string;
  /** WebSocket origin, e.g. ws://localhost:8000 (VITE_WS_URL). Empty = same origin as the page. */
  wsURL: string;
  /** Sent as X-Client-App: employee | supervisor | management | admin. */
  clientApp: string;
  /** Request timeout in milliseconds. */
  timeoutMs: number;
  /**
   * Response contract checking. true: a response that does not match its Zod schema throws
   * (development). false: it is logged with console.error and passed through (production).
   */
  strictResponses: boolean;
  /** Opens the positions WebSocket. Default: a browser WebSocket. Mock mode passes the simulator. */
  positionsSocketFactory: PositionsSocketFactory | null;
}

const env = import.meta.env;

let current: ApiClientConfig = {
  baseURL: env.VITE_API_URL || "/api/v1",
  wsURL: env.VITE_WS_URL || "",
  clientApp: "web",
  timeoutMs: 15_000,
  strictResponses: env.DEV === true,
  positionsSocketFactory: null,
};

export function configureApiClient(patch: Partial<ApiClientConfig>): ApiClientConfig {
  current = { ...current, ...patch };
  return current;
}

export function getApiClientConfig(): Readonly<ApiClientConfig> {
  return current;
}
