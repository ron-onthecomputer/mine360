import { z } from "zod";

/**
 * Shared primitives for the Mine360 API contract (docs/api-contract.md).
 *
 * Optional response fields ("field?" in the contract) are `.nullish()`: the backend may send
 * `null` or omit the key. Optional request fields are `.optional()`.
 */

/** Opaque server identifier. */
export const Id = z.string().min(1);
export type Id = z.infer<typeof Id>;

/** ISO 8601 date-time. The contract sends UTC; an explicit offset is also accepted. */
export const IsoDateTime = z.iso.datetime({ offset: true });
export type IsoDateTime = z.infer<typeof IsoDateTime>;

/** ISO 8601 calendar date (YYYY-MM-DD), e.g. a shift date. */
export const IsoDate = z.iso.date();
export type IsoDate = z.infer<typeof IsoDate>;

export const Latitude = z.number().min(-90).max(90);
export const Longitude = z.number().min(-180).max(180);

/* ------------------------------------------------------------------------------------------ */
/* Lists                                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** Every list endpoint returns `{ items, next_cursor, limit_applied }` (INV-26 uses limit_applied). */
export function Paginated<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    next_cursor: z.string().nullable(),
    limit_applied: z.number().int().nonnegative(),
  });
}
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
  limit_applied: number;
}

/** Cursor pagination query parameters (max limit 200). */
export const PageParams = z.object({
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});
export type PageParams = z.infer<typeof PageParams>;

/** Half-open `[from, to)` period filter. */
export const PeriodParams = z.object({
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type PeriodParams = z.infer<typeof PeriodParams>;

/* ------------------------------------------------------------------------------------------ */
/* Errors (RFC 9457 Problem Details)                                                           */
/* ------------------------------------------------------------------------------------------ */

/** Error codes defined by the contract. The server may add more; `code` stays a string. */
export const ERROR_CODES = [
  "BOOKING_CONFLICT",
  "SEQUENCE_VIOLATION",
  "TANK_MISMATCH",
  "SECTION_FORBIDDEN",
  "MEASUREMENT_REQUIRED_OR_REASON",
  "IDEMPOTENCY_KEY_REUSED",
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  // CONTRACT-PROPOSAL (CQ-68): ADD-43 release to a work area with no ore grading for the day.
  "ORE_GRADE_REQUIRED",
  // CONTRACT-PROPOSAL (CQ-71): ADD-58 fuel beyond the day's plan without the Boss's approval, or no plan.
  "FUEL_BEYOND_PLAN",
  // CONTRACT-PROPOSAL (CQ-72): ADD-60 the same executive cannot give both approvals (409).
  "APPROVAL_ALREADY_GIVEN",
  // CONTRACT-PROPOSAL (CQ-72): ADD-62a a ZWG request with no rate in the last 7 days (422).
  "EXCHANGE_RATE_MISSING",
  // CONTRACT-PROPOSAL (CQ-81): additions.md §L a new request that would split an open purchase (409).
  "SPLIT_PURCHASE",
] as const;
export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const FieldError = z.object({
  field: z.string(),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldError>;

export const ProblemDetails = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string(),
  errors: z.array(FieldError).nullish(),
});
export type ProblemDetails = z.infer<typeof ProblemDetails>;

/* ------------------------------------------------------------------------------------------ */
/* Money                                                                                      */
/* ------------------------------------------------------------------------------------------ */

export const CURRENCIES = ["USD", "ZWG"] as const;
export const Currency = z.enum(CURRENCIES);
export type Currency = z.infer<typeof Currency>;

/** Decimal amount as a string, never a float: "200", "200.00", "-20.5". */
export const DecimalString = z.string().regex(/^-?\d+(\.\d+)?$/, "Must be a decimal number, e.g. 200.00");

export const Money = z.object({
  amount: DecimalString,
  currency: Currency,
});
export type Money = z.infer<typeof Money>;

interface ScaledDecimal {
  units: bigint;
  scale: number;
}

function toScaled(amount: string): ScaledDecimal {
  const parsed = DecimalString.safeParse(amount);
  if (!parsed.success) throw new TypeError(`Invalid decimal amount: "${amount}"`);
  const negative = amount.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? amount.slice(1) : amount).split(".");
  const units = BigInt(whole + fraction) * (negative ? -1n : 1n);
  return { units, scale: fraction.length };
}

function rescale(value: ScaledDecimal, scale: number): bigint {
  return value.units * 10n ** BigInt(scale - value.scale);
}

function fromScaled(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, "0");
  const whole = scale === 0 ? digits : digits.slice(0, -scale);
  const fraction = scale === 0 ? "" : digits.slice(-scale);
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(`Cannot combine ${a.currency} and ${b.currency} amounts`);
  }
}

/** Builds a Money value, validating the decimal string. */
export function money(amount: string | number, currency: Currency): Money {
  const value = typeof amount === "number" ? amount.toString() : amount;
  return Money.parse({ amount: value, currency });
}

/** -1, 0 or 1. Exact decimal comparison (no floating point). */
export function compareMoney(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  const x = toScaled(a.amount);
  const y = toScaled(b.amount);
  const scale = Math.max(x.scale, y.scale);
  const diff = rescale(x, scale) - rescale(y, scale);
  return diff === 0n ? 0 : diff > 0n ? 1 : -1;
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  const x = toScaled(a.amount);
  const y = toScaled(b.amount);
  const scale = Math.max(x.scale, y.scale, 2);
  return { amount: fromScaled(rescale(x, scale) + rescale(y, scale), scale), currency: a.currency };
}

export function subtractMoney(a: Money, b: Money): Money {
  return addMoney(a, { ...b, amount: b.amount.startsWith("-") ? b.amount.slice(1) : `-${b.amount}` });
}

export function isZeroMoney(value: Money): boolean {
  return toScaled(value.amount).units === 0n;
}

/** True when the amount is greater than zero, e.g. an unexplained cash balance (INV-17). */
export function isPositiveMoney(value: Money): boolean {
  return toScaled(value.amount).units > 0n;
}

export function zeroMoney(currency: Currency): Money {
  return { amount: "0.00", currency };
}
