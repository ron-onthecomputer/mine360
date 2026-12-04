import { create } from "zustand";
import type { HealthSample } from "./health";

/** Keep one hour of 30 s readings. */
const MAX_SAMPLES = 120;

interface HealthHistoryState {
  samples: HealthSample[];
  record: (sample: HealthSample) => void;
  clear: () => void;
}

/**
 * Health readings for this session's sparklines. In memory only: nothing is stored on the device,
 * and a reload starts a new history.
 */
export const useHealthHistory = create<HealthHistoryState>((set) => ({
  samples: [],
  record: (sample) =>
    set((state) => {
      if (state.samples.some((s) => s.at === sample.at)) return state;
      return { samples: [...state.samples, sample].slice(-MAX_SAMPLES) };
    }),
  clear: () => set({ samples: [] }),
}));
