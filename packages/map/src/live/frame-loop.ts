export interface FrameLoopOptions {
  /** Upper bound on renders per second (default 10: the map source is pushed at ≤ 10 fps). */
  maxFps?: number;
  /**
   * Whether a frame is worth drawing. Called every animation frame; return false to skip
   * (e.g. nothing moves and nothing changed). Default: always draw.
   */
  shouldRender?: (nowMs: number, sinceLastMs: number) => boolean;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  now?: () => number;
}

/**
 * Runs `render` from requestAnimationFrame, at most `maxFps` times a second. The browser pauses
 * the loop in background tabs. Returns a stop function.
 */
export function startFrameLoop(render: (nowMs: number) => void, options: FrameLoopOptions = {}): () => void {
  const minGap = 1000 / (options.maxFps ?? 10);
  const requestFrame = options.requestFrame ?? ((cb: () => void) => window.requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((h: number) => window.cancelAnimationFrame(h));
  const now = options.now ?? Date.now;
  let last = Number.NEGATIVE_INFINITY;
  let handle = 0;
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    const t = now();
    // 1 ms tolerance so a 60 Hz display reliably hits every 6th frame at 10 fps.
    if (t - last >= minGap - 1 && (options.shouldRender?.(t, t - last) ?? true)) {
      last = t;
      render(t);
    }
    handle = requestFrame(tick);
  };
  handle = requestFrame(tick);

  return () => {
    stopped = true;
    cancelFrame(handle);
  };
}
