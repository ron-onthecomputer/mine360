import {
  connectPositions,
  getApiClientConfig,
  POSITIONS_CLOSE_CODES,
  refreshSession,
  ResponseValidationError,
  type PositionsSocket,
} from "@mine360/api-client";
import { PositionsMessage } from "@mine360/schemas";
import { useEffect, useState } from "react";
import { backoffDelay, type BackoffOptions } from "./backoff";
import { LivePositionsStore } from "./positions-store";

/**
 * connecting: first attempt. live: snapshot received, deltas flowing. reconnecting: waiting to
 * retry after a drop. offline: the device has no network (we retry as soon as it comes back).
 * denied: the server refused this user (no retry).
 */
export type LiveConnection = "connecting" | "live" | "reconnecting" | "offline" | "denied";

export interface UseLivePositionsOptions {
  /** Opens the socket. Default: connectPositions() from @mine360/api-client (mock mode swaps it there). */
  connect?: (siteId: string) => PositionsSocket;
  backoff?: BackoffOptions;
  /** Injectable clock (ms since epoch). */
  now?: () => number;
}

export interface UseLivePositionsResult {
  /** Mutated in place by every message; read it in a frame loop, not in render. */
  store: LivePositionsStore;
  connection: LiveConnection;
  /** When the next reconnect attempt is due (ms since epoch), while reconnecting. */
  retryAtMs: number | null;
}

type Issues = ConstructorParameters<typeof ResponseValidationError>[1];

function reportInvalid(raw: unknown, store: LivePositionsStore, issues: Issues) {
  store.invalidMessages += 1;
  const error = new ResponseValidationError("WS positions", issues);
  if (getApiClientConfig().strictResponses) {
    // Dev: surface it like any contract failure, without killing the socket handler (claude.md §4).
    queueMicrotask(() => {
      throw error;
    });
  } else {
    console.error(`[map] ${error.message}`, typeof raw === "string" ? raw.slice(0, 300) : raw);
  }
}

/**
 * Live positions for a site: WebSocket with reconnect + exponential backoff, Zod-validated
 * messages, snapshot then deltas. Messages go into a store held across renders; only connection
 * state changes re-render the caller.
 */
export function useLivePositions(siteId: string | null | undefined, options: UseLivePositionsOptions = {}): UseLivePositionsResult {
  const [store] = useState(() => new LivePositionsStore());
  const [connection, setConnection] = useState<LiveConnection>("connecting");
  const [retryAtMs, setRetryAtMs] = useState<number | null>(null);
  const { connect = connectPositions, backoff, now = Date.now } = options;

  useEffect(() => {
    if (!siteId) return;
    let socket: PositionsSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let disposed = false;

    const clearRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      setRetryAtMs(null);
    };

    const scheduleRetry = () => {
      if (disposed) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setConnection("offline");
        return; // the "online" listener reconnects
      }
      attempt += 1;
      const delay = backoffDelay(attempt, backoff);
      setConnection("reconnecting");
      setRetryAtMs(now() + delay);
      retryTimer = setTimeout(open, delay);
    };

    function open() {
      if (disposed) return;
      clearRetry();
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setConnection("offline");
        return;
      }
      setConnection(attempt === 0 ? "connecting" : "reconnecting");
      let s: PositionsSocket;
      try {
        s = connect(siteId as string);
      } catch (error) {
        console.error("[map] Could not open the positions socket", error);
        scheduleRetry();
        return;
      }
      socket = s;
      s.onmessage = (event) => {
        let data: unknown;
        try {
          data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        } catch {
          data = undefined; // not JSON: fails validation below
        }
        const parsed = PositionsMessage.safeParse(data);
        if (!parsed.success) {
          reportInvalid(event.data, store, parsed.error.issues);
          return;
        }
        const message = parsed.data;
        if (message.type === "snapshot") {
          store.replace(message.items, now());
          attempt = 0;
          setConnection("live");
        } else {
          store.apply(message, now());
        }
      };
      s.onerror = () => {
        // A close event always follows; retry is handled there.
      };
      s.onclose = (event) => {
        if (socket !== s) return;
        socket = null;
        if (disposed) return;
        if (event.code === POSITIONS_CLOSE_CODES.forbidden || event.code === POSITIONS_CLOSE_CODES.notFound) {
          setConnection("denied");
          return;
        }
        if (event.code === POSITIONS_CLOSE_CODES.unauthenticated) {
          // The access token expired: refresh once, then reconnect with the new token.
          refreshSession()
            .catch(() => undefined)
            .finally(scheduleRetry);
          return;
        }
        scheduleRetry();
      };
    }

    const onOnline = () => {
      if (socket || disposed) return;
      attempt = 0;
      open();
    };
    const onOffline = () => {
      if (!socket) {
        clearRetry();
        setConnection("offline");
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    open();

    return () => {
      disposed = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (retryTimer) clearTimeout(retryTimer);
      const s = socket;
      socket = null;
      if (s) {
        s.onclose = null;
        s.onmessage = null;
        s.close(1000, "Map closed");
      }
      store.clear();
    };
    // `now` and `backoff` are read when needed; reconnecting for a new function identity would drop the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId, connect, store]);

  return { store, connection: siteId ? connection : "connecting", retryAtMs };
}
