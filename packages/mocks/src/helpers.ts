import { addMoney, compareMoney, isZeroMoney, subtractMoney, zeroMoney, type Attendance, type CashRequest, type Deployment, type Page } from "@mine360/schemas";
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

/** Attendance with the day's clock-in attached and any mismatch explained. */
export function attendanceView(db: MockDb, row: AttendanceRow): Attendance {
  const shift = db.shifts.find((s) => s.id === row.shift_id);
  const clockIn = db.clockEvents
    .filter((c) => c.employee_id === row.employee_id && c.kind === "in" && shift && harareDate(new Date(c.occurred_at)) === shift.date)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))[0];
  let mismatch: string | null = null;
  if (row.status === null) mismatch = clockIn && !clockIn.inside_site ? "Clock-in was outside the site boundary" : null;
  else if ((row.status === "present" || row.status === "late") && !clockIn) mismatch = "Marked present but no clock-in recorded";
  else if (row.status === "absent" && clockIn) mismatch = "Marked absent but clocked in";
  else if (clockIn && !clockIn.inside_site) mismatch = "Clock-in was outside the site boundary";
  return {
    employee: { id: row.employee_id, name: personName(db, row.employee_id) },
    shift_id: row.shift_id,
    status: row.status,
    reason: row.reason,
    marked_by_name: row.marked_by_name,
    marked_at: row.marked_at,
    clock_in: clockIn ?? null,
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
  return { ...request, verified, unexplained, state };
}
