import type { Attendance, ClockKind } from "@mine360/schemas";

/** The next clock action for a row: out while clocked in, else in (ADD-40). */
export function nextClockKind(row: Attendance): ClockKind {
  return row.clock_in && !row.clock_out ? "out" : "in";
}

/** Not marked first, then anyone with a mismatch, then by name. */
export function attendanceOrder(a: Attendance, b: Attendance): number {
  const rank = (r: Attendance) => (r.status === null ? 0 : r.mismatch ? 1 : 2);
  return rank(a) - rank(b) || a.employee.name.localeCompare(b.employee.name);
}
