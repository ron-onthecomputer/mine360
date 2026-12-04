import { configureApiClient, type PositionsSocket } from "@mine360/api-client";
import type { LivePosition } from "@mine360/schemas";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLivePositions, type UseLivePositionsOptions } from "./use-live-positions";

const T0 = Date.parse("2026-11-26T10:00:00.000Z");

class FakeSocket implements PositionsSocket {
  readyState = 1;
  onopen: PositionsSocket["onopen"] = null;
  onmessage: PositionsSocket["onmessage"] = null;
  onclose: PositionsSocket["onclose"] = null;
  onerror: PositionsSocket["onerror"] = null;
  closedWith: number | null = null;
  constructor(readonly siteId: string) {}
  close(code = 1000) {
    this.closedWith = code;
    this.readyState = 3;
  }
  send(message: unknown) {
    act(() => this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) }));
  }
  drop(code = 1006) {
    this.readyState = 3;
    act(() => this.onclose?.({ code, reason: "" }));
  }
}

function position(at: number, overrides: Partial<LivePosition> = {}): LivePosition {
  return {
    type: "position",
    equipment_id: "eq_tt01",
    code: "TT 01",
    category: "tipper",
    lat: -17.1,
    lon: 31.05 + (at - T0) / 1e8,
    heading_deg: 90,
    speed_kmh: 25,
    state: "travelling",
    operator_name: null,
    state_since: new Date(T0 - 60_000).toISOString(),
    ts: new Date(at).toISOString(),
    ...overrides,
  };
}

function setup(options: Partial<UseLivePositionsOptions> = {}) {
  const sockets: FakeSocket[] = [];
  const connect = vi.fn((siteId: string) => {
    const s = new FakeSocket(siteId);
    sockets.push(s);
    return s;
  });
  let renders = 0;
  const hook = renderHook(() => {
    renders += 1;
    return useLivePositions("site_riverbed", { connect, backoff: { random: () => 0.5 }, now: () => T0, ...options });
  });
  return { hook, sockets, connect, renders: () => renders };
}

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
}

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("useLivePositions", () => {
  it("loads the snapshot, then applies deltas without re-rendering per message", () => {
    const { hook, sockets, renders } = setup();
    expect(hook.result.current.connection).toBe("connecting");
    sockets[0]?.send({ type: "snapshot", items: [position(T0), position(T0, { equipment_id: "eq_fl01", code: "FL 01" })] });
    expect(hook.result.current.connection).toBe("live");
    expect(hook.result.current.store.size).toBe(2);

    const before = renders();
    const version = hook.result.current.store.version;
    for (let i = 1; i <= 25; i += 1) sockets[0]?.send(position(T0 + i * 5000));
    expect(renders()).toBe(before);
    expect(hook.result.current.store.version).toBe(version + 25);
    expect(hook.result.current.store.history("eq_tt01")).toHaveLength(26);
  });

  it("validates every message with Zod and ignores frames that break the contract", () => {
    configureApiClient({ strictResponses: false });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { hook, sockets } = setup();
      sockets[0]?.send({ type: "snapshot", items: [position(T0)] });
      sockets[0]?.send({ ...position(T0 + 5000), lat: "north" });
      sockets[0]?.send("not json");
      sockets[0]?.send({ type: "hello" });
      const store = hook.result.current.store;
      expect(store.invalidMessages).toBe(3);
      expect(store.history("eq_tt01")).toHaveLength(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("WS positions"), expect.anything());
    } finally {
      error.mockRestore();
      configureApiClient({ strictResponses: true });
    }
  });

  it("reconnects with exponential backoff and resets it after a snapshot", () => {
    vi.useFakeTimers();
    const { hook, sockets, connect } = setup();
    sockets[0]?.drop();
    expect(hook.result.current.connection).toBe("reconnecting");
    expect(hook.result.current.retryAtMs).toBe(T0 + 1000);
    act(() => vi.advanceTimersByTime(999));
    expect(connect).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1));
    expect(connect).toHaveBeenCalledTimes(2);

    sockets[1]?.drop();
    act(() => vi.advanceTimersByTime(1999));
    expect(connect).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(1));
    expect(connect).toHaveBeenCalledTimes(3);

    sockets[2]?.send({ type: "snapshot", items: [position(T0)] });
    expect(hook.result.current.connection).toBe("live");
    sockets[2]?.drop();
    act(() => vi.advanceTimersByTime(1000));
    expect(connect).toHaveBeenCalledTimes(4);
  });

  it("stops when the server refuses the user (4403)", () => {
    vi.useFakeTimers();
    const { hook, sockets, connect } = setup();
    sockets[0]?.drop(4403);
    expect(hook.result.current.connection).toBe("denied");
    act(() => vi.advanceTimersByTime(60_000));
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("refreshes the session after 4401 and reconnects", async () => {
    const { sockets, connect } = setup({ backoff: { initialMs: 10, random: () => 0.5 } });
    sockets[0]?.drop(4401);
    await waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
  });

  it("waits while offline and reconnects as soon as the network is back", () => {
    vi.useFakeTimers();
    const { hook, sockets, connect } = setup();
    setOnline(false);
    sockets[0]?.drop();
    expect(hook.result.current.connection).toBe("offline");
    act(() => vi.advanceTimersByTime(60_000));
    expect(connect).toHaveBeenCalledTimes(1);
    setOnline(true);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("closes the socket and clears the store on unmount", () => {
    const { hook, sockets } = setup();
    sockets[0]?.send({ type: "snapshot", items: [position(T0)] });
    const store = hook.result.current.store;
    hook.unmount();
    expect(sockets[0]?.closedWith).toBe(1000);
    expect(store.size).toBe(0);
  });
});
