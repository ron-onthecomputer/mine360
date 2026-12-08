import { TZDate } from "@date-fns/tz";
import type { Money } from "@mine360/schemas";
import { differenceInMinutes, format, isSameDay } from "date-fns";

/** Display timezone for every time in the product (claude.md §1). Data stays ISO 8601 UTC. */
export const DISPLAY_TIMEZONE = "Africa/Harare";

/** Units the product shows. Each is always printed with the value (INV-11, MASTER §3). */
export type QtyUnit = "t" | "m3" | "m³" | "g" | "L" | "km" | "h" | "min" | "s" | "km/h" | "%" | "L/h" | "L/km";

const UNIT_LABEL: Record<string, string> = { m3: "m³" };

/** Fraction digits per unit unless the caller overrides them. */
const DEFAULT_DIGITS: Record<string, number> = { t: 1, m3: 1, "m³": 1, g: 1, L: 0, km: 1, h: 1, min: 0, s: 0, "km/h": 0, "%": 0 };

const numberFormat = (digits: number) =>
  new Intl.NumberFormat("en-ZW", { minimumFractionDigits: 0, maximumFractionDigits: digits });

/**
 * "520 t", "1.6 m³", "101 L", "4 km". A null/undefined value is NOT formatted as 0: callers must
 * show "Not measured — <reason>" instead (INV-10), so this returns null for them.
 */
export function formatQty(value: number | null | undefined, unit: QtyUnit | string, options: { digits?: number } = {}): string | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const digits = options.digits ?? DEFAULT_DIGITS[unit] ?? 2;
  const label = UNIT_LABEL[unit] ?? unit;
  return `${numberFormat(digits).format(value)}${label === "%" ? "" : "\u00a0"}${label}`;
}

/** "Not measured — Weighbridge down" (INV-10). */
export function formatMissing(reason: string | null | undefined): string {
  return reason?.trim() ? `Not measured — ${reason.trim()}` : "Not measured — no reason given";
}

/**
 * "$200.00" or "ZWG 1,250.00". Uses the decimal string as-is (no float rounding), only adding
 * thousands separators.
 */
export function formatMoney(money: Money): string {
  const negative = money.amount.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? money.amount.slice(1) : money.amount).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = fraction.padEnd(2, "0");
  const body = `${grouped}.${cents}`;
  const sign = negative ? "−" : "";
  return money.currency === "USD" ? `${sign}$${body}` : `${sign}${money.currency}\u00a0${body}`;
}

export type HararePattern = "time" | "date" | "datetime" | "smart" | "weekday-date";

const PATTERNS: Record<Exclude<HararePattern, "smart">, string> = {
  time: "HH:mm",
  date: "d MMM yyyy",
  datetime: "d MMM yyyy, HH:mm",
  "weekday-date": "EEE d MMM yyyy",
};

/**
 * Formats an ISO instant in Africa/Harare. "smart" (default) gives "HH:mm" for today and
 * "d MMM, HH:mm" for other days (MASTER §3).
 */
export function formatHarare(iso: string, pattern: HararePattern = "smart", now: Date = new Date()): string {
  const at = new TZDate(iso, DISPLAY_TIMEZONE);
  if (Number.isNaN(at.getTime())) return "Invalid time";
  if (pattern !== "smart") return format(at, PATTERNS[pattern]);
  const today = new TZDate(now, DISPLAY_TIMEZONE);
  return isSameDay(at, today) ? format(at, "HH:mm") : format(at, "d MMM, HH:mm");
}

/** Today's date in Harare as YYYY-MM-DD (e.g. for GET /overview?date=). */
export function harareToday(now: Date = new Date()): string {
  return format(new TZDate(now, DISPLAY_TIMEZONE), "yyyy-MM-dd");
}

/**
 * "4 h 53 min", "18 min", "45 s". Takes seconds. Negative durations keep a minus sign.
 */
export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return "—";
  const sign = totalSeconds < 0 ? "−" : "";
  let rest = Math.round(Math.abs(totalSeconds));
  if (rest < 60) return `${sign}${rest} s`;
  const days = Math.floor(rest / 86_400);
  rest -= days * 86_400;
  const hours = Math.floor(rest / 3600);
  rest -= hours * 3600;
  const minutes = Math.floor(rest / 60);
  const parts = [days ? `${days} d` : "", hours ? `${hours} h` : "", minutes || (!days && !hours) ? `${minutes} min` : ""];
  return sign + parts.filter(Boolean).join(" ");
}

export interface TimeGap {
  /** Whole minutes from `from` to `to` (negative when `to` is earlier). */
  minutes: number;
  /** "18 min", "1 h 50 min". */
  label: string;
  /** True when `to` is before `from`, i.e. an impossible order (INV-07). */
  negative: boolean;
}

/**
 * The gap between two separate times, e.g. release → departure (INV-01: the two times stay
 * separate; this only measures the distance between them). Null if either time is missing.
 */
export function timeGap(fromIso: string | null | undefined, toIso: string | null | undefined): TimeGap | null {
  if (!fromIso || !toIso) return null;
  const from = new Date(fromIso);
  const to = new Date(toIso);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  const minutes = differenceInMinutes(to, from);
  return { minutes, label: formatDuration(minutes * 60), negative: minutes < 0 };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A plan's dates (inclusive, YYYY-MM-DD): "7–13 Dec", "28 Nov–4 Dec", "28 Dec 2026–3 Jan 2027". */
export function formatDateRange(startsOn: string, endsOn: string): string {
  const [y1, m1, d1] = startsOn.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = endsOn.split("-").map(Number) as [number, number, number];
  const month = (m: number) => MONTHS[m - 1] ?? "";
  if (y1 !== y2) return `${d1} ${month(m1)} ${y1}–${d2} ${month(m2)} ${y2}`;
  if (m1 !== m2) return `${d1} ${month(m1)}–${d2} ${month(m2)}`;
  return `${d1}–${d2} ${month(m2)}`;
}
