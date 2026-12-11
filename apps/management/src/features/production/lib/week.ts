/** The Monday–Sunday week (calendar dates, YYYY-MM-DD) that contains a date. */
export function weekOf(date: string): { from: string; to: string } {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  const fromMonday = (d.getUTCDay() + 6) % 7;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - fromMonday);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) };
}

/** "Mon 7 Dec" for a calendar date. */
export function shortDay(date: string): string {
  // ADD-86: a server date with a time part ("2026-12-10T00:00:00") must not print "Invalid Date".
  const day = date.slice(0, 10);
  const d = new Date(`${day}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(d.getTime())) return "Date not recorded";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
