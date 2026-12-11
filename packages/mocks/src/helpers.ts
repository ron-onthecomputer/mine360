import { deliveryStatus } from "./deliveries";
import { addMoney, compareMoney, isZeroMoney, subtractMoney, zeroMoney, type Attendance, type CashRequest, type ClockEvent, type Deployment, type Page } from "@mine360/schemas";
import { isSiteWide } from "./auth";
import { harareDate, harareTime } from "./clock";
import { problem } from "./problems";
import { distanceKm, PLACES, SITE_RADIUS_KM } from "./seed";
import type { AttendanceRow, AuthedUser, MockDb } from "./types";

/* ------------------------------------------- scope ---------------------------------------- */

export function canSeeSection(user: AuthedUser, sectionId: string): boolean {
  return isSiteWide(user.person) || user.person.section_ids.includes(sectionId);
}

/** 403 SECTION_FORBIDDEN when a section-scoped user acts outside their sections (INV-20). */
export function assertSection(db: MockDb, user: AuthedUser, sectionId: string): void {
  if (canSeeSection(user, sectionId)) return;
  const own = db.sections.filter((s) => user.person.section_ids.includes(s.id)).map((s) => s.name);
  const target = db.sections.find((s) => s.id === sectionId)?.name ?? sectionId;
  throw problem(
    "SECTION_FORBIDDEN",
    `${target} is not one of your sections${own.length > 0 ? ` (${own.join(", ")})` : ""}.`,
  );
}

/** Employees see their own deployments; section-scoped roles their sections; others all. */
export function canSeeDeployment(user: AuthedUser, deployment: Deployment): boolean {
  if (user.person.role === "employee") return deployment.operator.id === user.person.id;
  return canSeeSection(user, deployment.section_id);
}

/* ---------------------------------------- pagination -------------------------------------- */

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** Cursor pagination (`?cursor=&limit=`, max 200). The cursor is an opaque offset. */
export function paginate<T>(items: readonly T[], url: URL): Page<T> {
  const rawLimit = url.searchParams.get("limit");
  const rawCursor = url.searchParams.get("cursor");
  const limit = rawLimit === null ? DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1) {
    throw problem("VALIDATION_ERROR", "limit must be a whole number from 1 to 200.", [{ field: "limit", message: "1 to 200" }]);
  }
  const applied = Math.min(limit, MAX_LIMIT);
  let offset = 0;
  if (rawCursor) {
    const decoded = Number(atob(rawCursor).replace(/^o:/, ""));
    if (!Number.isInteger(decoded) || decoded < 0) {
      throw problem("VALIDATION_ERROR", "The cursor is not valid.", [{ field: "cursor", message: "Unknown cursor" }]);
    }
    offset = decoded;
  }
  const end = offset + applied;
  return {
    items: items.slice(offset, end),
    next_cursor: end < items.length ? btoa(`o:${end}`) : null,
    limit_applied: applied,
  };
}

/** Half-open [from, to) filter on an ISO timestamp field. Invalid values → 422. */
export function periodFilter(url: URL): (iso: string) => boolean {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  for (const [name, value] of [["from", from], ["to", to]] as const) {
    if (value !== null && Number.isNaN(Date.parse(value))) {
      throw problem("VALIDATION_ERROR", `${name} must be an ISO 8601 date-time.`, [{ field: name, message: "Invalid date-time" }]);
    }
  }
  return (iso) =>
    (from === null || Date.parse(iso) >= Date.parse(from)) && (to === null || Date.parse(iso) < Date.parse(to));
}

/** The requested period, defaulting to the mock's "today" in Harare. */
export function periodOrToday(url: URL, db: MockDb): { from: string; to: string } {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  periodFilter(url);
  const dayStart = harareTime(db.today, "00:00");
  return {
    from: from ? new Date(from).toISOString() : dayStart,
    to: to ? new Date(to).toISOString() : new Date(Date.parse(dayStart) + 86_400_000).toISOString(),
  };
}

export function byNewest<T>(field: keyof T) {
  return (a: T, b: T) => String(b[field]).localeCompare(String(a[field]));
}

/* --------------------------------------- views -------------------------------------------- */

export function personName(db: MockDb, id: string): string {
  return db.people.find((p) => p.id === id)?.name ?? "Unknown";
}

export function insideSite(lat: number, lon: number): boolean {
  return distanceKm(PLACES.baseCamp, { lat, lon }) <= SITE_RADIUS_KM;
}

/** ADD-40: a feature flag for this tenant (a tenant row wins over the global one); missing = off. */
export function flagEnabled(db: MockDb, key: string, tenantId: string): boolean {
  const rows = db.featureFlags.filter((f) => f.key === key && (f.tenant_id === null || f.tenant_id === tenantId));
  return (rows.find((f) => f.tenant_id === tenantId) ?? rows[0])?.enabled ?? false;
}

/** The worker's clock events on a shift's date, oldest first. */
export function clockEventsOnDate(db: MockDb, employeeId: string, date: string): ClockEvent[] {
  return db.clockEvents
    .filter((c) => c.employee_id === employeeId && harareDate(new Date(c.occurred_at)) === date)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
}

/**
 * Attendance with the day's first clock-in and last clock-out attached and any mismatch explained.
 * A manager's clock-in has no location (inside_site null), so it is never "outside" (ADD-40).
 */
export function attendanceView(db: MockDb, row: AttendanceRow): Attendance {
  const shift = db.shifts.find((s) => s.id === row.shift_id);
  const events = shift ? clockEventsOnDate(db, row.employee_id, shift.date) : [];
  const clockIn = events.find((c) => c.kind === "in");
  const last = events.at(-1);
  const clockOut = last?.kind === "out" ? last : null;
  const outside = clockIn?.inside_site === false;
  let mismatch: string | null = null;
  if (row.status === null) mismatch = outside ? "Clock-in was outside the site boundary" : null;
  else if ((row.status === "present" || row.status === "late") && !clockIn) mismatch = "Marked present but no clock-in recorded";
  else if (row.status === "absent" && clockIn) mismatch = "Marked absent but clocked in";
  else if (outside) mismatch = "Clock-in was outside the site boundary";
  return {
    employee: { id: row.employee_id, name: personName(db, row.employee_id) },
    shift_id: row.shift_id,
    status: row.status,
    reason: row.reason,
    marked_by_name: row.marked_by_name,
    marked_at: row.marked_at,
    clock_in: clockIn ?? null,
    clock_out: clockOut,
    job: db.people.find((p) => p.id === row.employee_id)?.job ?? null,
    mismatch,
  };
}

/**
 * Recomputes a cash request's balances and state (INV-17):
 * unexplained = released − verified − returned.
 */
export function recomputeCash(request: CashRequest): CashRequest {
  const currency = request.amount.currency;
  const verified = request.receipts
    .filter((r) => r.status === "verified")
    .reduce((sum, r) => addMoney(sum, r.amount), zeroMoney(currency));
  const unexplained = subtractMoney(subtractMoney(request.released, verified), request.returned);
  let state = request.state;
  if (["released", "partially_accounted", "accounted"].includes(state)) {
    const accountedFor = addMoney(verified, request.returned);
    if (isZeroMoney(accountedFor)) state = "released";
    else if (compareMoney(unexplained, zeroMoney(currency)) <= 0) state = "accounted";
    else state = "partially_accounted";
  }
  const next = { ...request, verified, unexplained, state, fulfilment: request.fulfilment ?? "cash_release", deliveries: request.deliveries ?? [] };
  return { ...next, delivery_status: deliveryStatus(next) };
}
