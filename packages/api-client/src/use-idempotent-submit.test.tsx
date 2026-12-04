import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { stableStringify, useIdempotentSubmit } from "./use-idempotent-submit";

const payload = { deployment_id: "dep_001", occurred_at: "2026-11-26T05:18:00Z" };

describe("useIdempotentSubmit", () => {
  it("reuses the same key on every retry of a failed submission (INV-09)", async () => {
    const { result } = renderHook(() => useIdempotentSubmit());
    const send = vi
      .fn<(key: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce("saved");

    await act(() => expect(result.current.run(payload, send)).rejects.toThrow("offline"));
    expect(result.current.state).toBe("failed");
    await act(() => expect(result.current.run(payload, send)).rejects.toThrow("timeout"));
    await act(() => expect(result.current.run({ ...payload }, send)).resolves.toBe("saved"));

    const keys = send.mock.calls.map(([key]) => key);
    expect(new Set(keys).size).toBe(1);
    expect(result.current.state).toBe("saved");
  });

  it("starts a new key after a success", async () => {
    const { result } = renderHook(() => useIdempotentSubmit());
    const send = vi.fn<(key: string) => Promise<void>>().mockResolvedValue(undefined);

    await act(() => result.current.run(payload, send));
    expect(result.current.getPendingKey()).toBeNull();
    await act(() => result.current.run(payload, send));

    expect(send.mock.calls[0]?.[0]).not.toBe(send.mock.calls[1]?.[0]);
  });

  it("treats an edited payload as a new submission with a new key", async () => {
    const { result } = renderHook(() => useIdempotentSubmit());
    const send = vi.fn<(key: string) => Promise<void>>().mockRejectedValue(new Error("409"));

    await act(() => expect(result.current.run(payload, send)).rejects.toThrow());
    await act(() => expect(result.current.run({ ...payload, occurred_at: "2026-11-26T05:20:00Z" }, send)).rejects.toThrow());

    expect(send.mock.calls[0]?.[0]).not.toBe(send.mock.calls[1]?.[0]);
  });

  it("keeps the key stable across re-renders and exposes it while pending", async () => {
    const { result, rerender } = renderHook(() => useIdempotentSubmit());
    const send = vi.fn<(key: string) => Promise<void>>().mockRejectedValue(new Error("offline"));

    await act(() => expect(result.current.run(payload, send)).rejects.toThrow());
    const pendingKey = result.current.getPendingKey();
    rerender();

    expect(pendingKey).toBe(send.mock.calls[0]?.[0]);
    expect(result.current.getPendingKey()).toBe(pendingKey);
    act(() => result.current.reset());
    expect(result.current.getPendingKey()).toBeNull();
    expect(result.current.state).toBe("idle");
  });
});

describe("stableStringify", () => {
  it("ignores key order and undefined fields", () => {
    expect(stableStringify({ b: 1, a: { d: [1, 2], c: undefined } })).toBe(stableStringify({ a: { d: [1, 2] }, b: 1 }));
    expect(stableStringify({ a: [1, 2] })).not.toBe(stableStringify({ a: [2, 1] }));
  });
});
