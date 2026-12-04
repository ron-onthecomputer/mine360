/**
 * A WebSocket stand-in for WS /ws/sites/{site_id}/positions?token= in mock mode. It speaks the
 * same JSON frames as the real server (first a snapshot, then one position per tracker report),
 * so the client parses and validates exactly what it would receive from the backend.
 */
import { permissionsFor, verifyToken } from "../auth";
import type { MockRuntime } from "../context";
import type { GpsSimulator } from "./simulator";

/** Close codes used by the mock (the real server is expected to use the same, see CONTRACT_QUESTIONS.md). */
export const WS_CLOSE = {
  normal: 1000,
  unauthenticated: 4401,
  forbidden: 4403,
  notFound: 4404,
} as const;

/** The minimal WebSocket surface the client uses. */
export interface SimulatedSocket {
  readonly url: string;
  readyState: number;
  onopen: ((event: { type: string }) => void) | null;
  /** `data` is always a JSON string, as from a real WebSocket text frame. */
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: { type: string }) => void) | null;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

export interface SimulatedSocketOptions {
  /** How often the simulator checks for due reports (ms). Default 250. */
  tickMs?: number;
  /** Delay before the connection opens (ms). Default 30. */
  connectDelayMs?: number;
}

export function createSimulatedSocket(
  url: string,
  runtime: MockRuntime,
  simulator: GpsSimulator,
  options: SimulatedSocketOptions = {},
): SimulatedSocket {
  const tickMs = options.tickMs ?? 250;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastSentMs = 0;

  const socket: SimulatedSocket = {
    url,
    readyState: 0,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: () => {
      // The positions stream is server → client only; client frames are ignored, as on the server.
    },
    close: (code = WS_CLOSE.normal, reason = "") => finish(code, reason),
  };

  function emit(data: unknown) {
    if (socket.readyState !== 1) return;
    socket.onmessage?.({ data: JSON.stringify(data) });
  }

  function finish(code: number, reason: string) {
    if (socket.readyState === 3) return;
    if (timer) clearInterval(timer);
    timer = null;
    socket.readyState = 3;
    socket.onclose?.({ code, reason });
  }

  setTimeout(() => {
    if (socket.readyState !== 0) return;
    const parsed = new URL(url, "http://mock.invalid");
    const match = /\/ws\/sites\/([^/]+)\/positions$/.exec(parsed.pathname);
    const token = parsed.searchParams.get("token") ?? "";
    const now = runtime.clock();
    const personId = token ? verifyToken(token, "access", now) : null;
    const person = personId ? runtime.db().people.find((p) => p.id === personId && p.login) : undefined;
    if (!person) return finish(WS_CLOSE.unauthenticated, "Session ended");
    if (!permissionsFor(runtime.db(), person.role).includes("map.view")) return finish(WS_CLOSE.forbidden, "No map access");
    if (!match || decodeURIComponent(match[1] ?? "") !== runtime.db().siteId) return finish(WS_CLOSE.notFound, "Unknown site");

    socket.readyState = 1;
    socket.onopen?.({ type: "open" });
    lastSentMs = now.getTime();
    emit({ type: "snapshot", items: simulator.snapshot(lastSentMs) });
    timer = setInterval(() => {
      const nowMs = runtime.clock().getTime();
      if (nowMs <= lastSentMs) return;
      for (const fix of simulator.fixesBetween(lastSentMs, nowMs)) emit(fix);
      lastSentMs = nowMs;
    }, tickMs);
  }, options.connectDelayMs ?? 30);

  return socket;
}
