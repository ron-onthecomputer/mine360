/**
 * Time helpers for the mock server. Zimbabwe (Africa/Harare) is UTC+02:00 all year with no
 * daylight saving, so a fixed offset is exact. The API always sends ISO 8601 UTC.
 */

const HARARE_OFFSET_MS = 2 * 60 * 60 * 1000;

export type Clock = () => Date;

export const systemClock: Clock = () => new Date();

/** The calendar date (YYYY-MM-DD) in Harare at the given instant. */
export function harareDate(at: Date): string {
  return new Date(at.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10);
}

/** ISO UTC string for a Harare wall-clock time on a date, e.g. ("2026-11-26", "07:00"). */
export function harareTime(date: string, hhmm: string, seconds = 0): string {
  const ss = String(seconds).padStart(2, "0");
  return new Date(`${date}T${hhmm}:${ss}+02:00`).toISOString();
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

export function addSeconds(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

/** Harare-day bounds [start, end) of a date, as UTC ISO strings. */
export function harareDayBounds(date: string): { from: string; to: string } {
  return { from: harareTime(date, "00:00"), to: harareTime(addDays(date, 1), "00:00") };
}

export function isBefore(a: string, b: string): boolean {
  return Date.parse(a) < Date.parse(b);
}

export function hoursBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 3_600_000;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A budget plan's dates (inclusive): "7–13 Dec", "28 Nov–4 Dec" (as packages/domain formatDateRange). */
export function periodLabel(startsOn: string, endsOn: string): string {
  const [y1, m1, d1] = startsOn.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = endsOn.split("-").map(Number) as [number, number, number];
  const month = (m: number) => MONTHS[m - 1] ?? "";
  if (y1 !== y2) return `${d1} ${month(m1)} ${y1}–${d2} ${month(m2)} ${y2}`;
  if (m1 !== m2) return `${d1} ${month(m1)}–${d2} ${month(m2)}`;
  return `${d1}–${d2} ${month(m2)}`;
}
