import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { DISPLAY_TIMEZONE } from "./format";

/** "YYYY-MM-DDTHH:mm" wall-clock time in Africa/Harare, the value of an <input type="datetime-local">. */
export type HarareLocal = string;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function isHarareLocal(value: string): boolean {
  return LOCAL_RE.test(value);
}

/** ISO instant → "2026-11-26T07:00" in Harare. */
export function isoToHarareLocal(iso: string): HarareLocal {
  return format(new TZDate(iso, DISPLAY_TIMEZONE), "yyyy-MM-dd'T'HH:mm");
}

/** "2026-11-26T07:00" in Harare → "2026-11-26T05:00:00.000Z" (the API sends UTC). */
export function harareLocalToIso(local: HarareLocal): string {
  const m = LOCAL_RE.exec(local);
  if (!m) throw new RangeError(`Not a local date-time: "${local}"`);
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const at = new TZDate(y, mo - 1, d, h, mi, DISPLAY_TIMEZONE);
  return new Date(at.getTime()).toISOString();
}

/** Now in Harare, rounded down to the minute ("…T14:37"). */
export function harareNowLocal(now: Date = new Date()): HarareLocal {
  return isoToHarareLocal(now.toISOString());
}

/**
 * Hours between two Harare wall-clock times, to two decimals: the planned working time of a
 * release is planned finish − planned start. Null when either time is missing or the finish is
 * not after the start.
 */
export function hoursBetween(start: HarareLocal, finish: HarareLocal): number | null {
  if (!isHarareLocal(start) || !isHarareLocal(finish)) return null;
  const ms = Date.parse(harareLocalToIso(finish)) - Date.parse(harareLocalToIso(start));
  return ms > 0 ? Math.round(ms / 36_000) / 100 : null;
}
