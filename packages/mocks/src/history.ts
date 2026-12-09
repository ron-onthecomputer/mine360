// The demo's closed days before the seed day, so the Executive trends show a real week (Phase 6).
// Mirrored exactly by backend/app/seed/history.py: change both together.

/** Days before the seed day that have history (1 = yesterday). */
export const HISTORY_DAYS = [6, 5, 4, 3, 2, 1] as const;

/** Each closed day's fuel plan per machine (litres); every issue below stays within it (ADD-58). */
export function historyPlanLitres(daysAgo: number): Record<string, number> {
  return { "EX 01": 110, "EX 02": daysAgo === 2 ? 180 : 135, "FL 01": 50, "TT 01": 30, "TT 02": 30, "TT 03": 30, "WP 01": 60, "GEN 01": 20 };
}

/** Each closed day's fuel issued from the store per machine (litres); EX 01 and EX 02 match the
 *  reconciliation history (98 + d, and EX 02's flagged 180 L day). */
export function historyIssuedLitres(daysAgo: number): Record<string, number> {
  return {
    "EX 01": 98 + daysAgo, "EX 02": daysAgo === 2 ? 180 : 125 + (daysAgo % 3) * 4, "FL 01": 45,
    "TT 01": 30, "TT 02": 28, "TT 03": 30, "WP 01": 55, "GEN 01": 18,
  };
}

/** Output records of the closed days before yesterday: [excavated, stockpiled, fed, processed (t), gold (g)].
 *  Yesterday and today keep their own records in the seed. */
export const HISTORY_OUTPUT: Record<number, readonly [number, number, number, number, number]> = {
  6: [450, 440, 440, 425, 27],
  5: [500, 490, 480, 468, 30],
  4: [470, 465, 465, 450, 29],
  3: [530, 520, 510, 495, 33],
  2: [490, 480, 480, 462, 29],
};
