/**
 * Live PREVIEW of planned fuel and expected output for the release form (claude.md §4: forms may
 * compute a preview, labelled "Preview"; the saved figures always come from the server). The
 * formulas mirror the server's estimates engine (technical specification §12) so the preview
 * matches what the deployment will show.
 */

export interface PreviewProfile {
  travel_fuel_l_per_km: number;
  working_fuel_l_per_h: number;
  idle_fuel_l_per_h: number;
  min_reserve_l: number;
  bucket_size_m3?: number | null;
  typical_fill_pct?: number | null;
  normal_cycle_s?: number | null;
  material_density_t_per_m3?: number | null;
}

export interface PreviewInputs {
  one_way_distance_km: number;
  planned_working_h: number;
  planned_idle_h: number;
  fuel_at_release_l: number;
}

export interface ReleasePreview {
  travel_l: number;
  working_l: number;
  idle_l: number;
  total_l: number;
  remaining_after_return_l: number;
  low_fuel_threshold_l: number;
  /** Null when the machine has no bucket figures (e.g. trucks). */
  expected_scoops: number | null;
  expected_t: number | null;
}

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
const finite = (n: number) => (Number.isFinite(n) ? n : 0);

export function releasePreview(profile: PreviewProfile, inputs: PreviewInputs): ReleasePreview {
  const km = finite(inputs.one_way_distance_km);
  const workingH = finite(inputs.planned_working_h);
  const idleH = finite(inputs.planned_idle_h);
  const travel = 2 * km * profile.travel_fuel_l_per_km;
  const working = workingH * profile.working_fuel_l_per_h;
  const idle = idleH * profile.idle_fuel_l_per_h;
  const total = travel + working + idle;

  const { bucket_size_m3: bucket, typical_fill_pct: fill, normal_cycle_s: cycle, material_density_t_per_m3: density } = profile;
  const hasBucket = bucket != null && fill != null && cycle != null && cycle > 0 && density != null;
  const scoops = hasBucket ? Math.round((workingH * 3600) / cycle) : null;
  const tPerScoop = hasBucket ? bucket * (fill / 100) * density : null;

  return {
    travel_l: round(travel),
    working_l: round(working),
    idle_l: round(idle),
    total_l: round(total),
    remaining_after_return_l: round(finite(inputs.fuel_at_release_l) - total),
    low_fuel_threshold_l: round(km * profile.travel_fuel_l_per_km + profile.min_reserve_l),
    expected_scoops: scoops,
    expected_t: scoops !== null && tPerScoop !== null ? round(scoops * tPerScoop) : null,
  };
}

/**
 * ADD-52: a live Preview while planning the day: the tonnes the planned litres should move at the
 * site's baseline t/L. The server's plan totals are the figures shown once saved; this is labelled
 * "Preview" and never stored.
 */
export function planTonnesPreview(fuelLitres: readonly number[], baselineTPerL: number | null | undefined): { fuel_l: number; tonnes: number | null } {
  const fuel = Math.round(fuelLitres.reduce((sum, l) => sum + (Number.isFinite(l) ? l : 0), 0) * 100) / 100;
  if (!baselineTPerL || baselineTPerL <= 0) return { fuel_l: fuel, tonnes: null };
  return { fuel_l: fuel, tonnes: Math.round(fuel * baselineTPerL * 100) / 100 };
}

/**
 * ADD-62: the total of a cash request's items and charges, as a "Preview" while typing. The server
 * checks the same sum. Amounts are summed in cents, so 0.1 + 0.2 is 0.30. Unreadable rows count as 0.
 */
export function cashTotalPreview(amounts: readonly (string | undefined)[]): string {
  const cents = amounts.reduce((sum, text) => {
    const m = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(text ?? "");
    if (!m) return sum;
    return sum + Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  }, 0);
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}
