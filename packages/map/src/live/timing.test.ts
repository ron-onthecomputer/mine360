import { describe, expect, it } from "vitest";
import { backoffDelay } from "./backoff";
import { startFrameLoop } from "./frame-loop";

/** A fake 60 Hz display. */
function fakeDisplay() {
  let now = 0;
  let queued: (() => void) | null = null;
  return {
    now: () => now,
    requestFrame: (cb: () => void) => {
      queued = cb;
      return 1;
    },
    cancelFrame: () => {
      queued = null;
    },
    run(ms: number) {
      const end = now + ms;
      while (now < end && queued) {
        now += 1000 / 60;
        const cb = queued;
        queued = null;
        cb();
      }
    },
  };
}

describe("startFrameLoop", () => {
  it("pushes at most 10 frames per second on a 60 Hz display", () => {
    const display = fakeDisplay();
    const renders: number[] = [];
    const stop = startFrameLoop((t) => renders.push(t), { ...display, maxFps: 10 });
    display.run(3000);
    stop();
    expect(renders.length).toBeGreaterThanOrEqual(29);
    expect(renders.length).toBeLessThanOrEqual(31); // the fake display may run one frame past 3 s
    for (let i = 1; i < renders.length; i += 1) expect((renders[i] ?? 0) - (renders[i - 1] ?? 0)).toBeGreaterThanOrEqual(99);
  });

  it("skips frames when there is nothing to draw, and stops cleanly", () => {
    const display = fakeDisplay();
    let renders = 0;
    let dirty = true;
    const stop = startFrameLoop(
      () => {
        renders += 1;
        dirty = false;
      },
      { ...display, shouldRender: () => dirty },
    );
    display.run(2000);
    expect(renders).toBe(1);
    stop();
    dirty = true;
    display.run(1000);
    expect(renders).toBe(1);
  });
});

describe("backoffDelay", () => {
  it("doubles per attempt up to the cap, with bounded jitter", () => {
    const mid = () => 0.5; // no jitter
    expect([1, 2, 3, 4, 5, 6, 7].map((a) => backoffDelay(a, { random: mid }))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(backoffDelay(3, { random: () => 0 })).toBe(3200);
    expect(backoffDelay(3, { random: () => 0.999999 })).toBeLessThanOrEqual(4800);
  });
});
