import { formatDateRange, harareToday } from "@mine360/domain";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";

/** ADD-54: the Boss looks at a day, a week (Monday to Sunday) or a calendar month. */
export type PeriodView = "day" | "week" | "month";
export const PERIOD_VIEWS: readonly PeriodView[] = ["day", "week", "month"];
export const PERIOD_VIEW_LABELS: Record<PeriodView, string> = { day: "Day", week: "Week", month: "Month" };

export interface ExecutivePeriod {
  view: PeriodView;
  /** First Harare day, included. */
  from: string;
  /** The day after the last, excluded: the API's half-open [from, to). */
  to: string;
  /** "Thu 26 Nov", "23–29 Nov 2026", "November 2026". */
  label: string;
}

/** Adds whole days to a YYYY-MM-DD calendar date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const isIsoDate = (value: string | null | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The day, week or month that contains `date`. Display only: the server sums the figures. */
export function periodOf(view: PeriodView, date: string): ExecutivePeriod {
  const d = new Date(`${date}T00:00:00Z`);
  if (view === "day") return { view, from: date, to: addDays(date, 1), label: DAY.format(d) };
  if (view === "week") {
    const from = addDays(date, -((d.getUTCDay() + 6) % 7));
    return { view, from, to: addDays(from, 7), label: formatDateRange(from, addDays(from, 6)) };
  }
  const from = `${date.slice(0, 7)}-01`;
  const next = new Date(`${from}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { view, from, to: next.toISOString().slice(0, 10), label: MONTH.format(d) };
}

/** The period before or after this one. */
export function shiftPeriod(period: ExecutivePeriod, step: -1 | 1): ExecutivePeriod {
  return periodOf(period.view, step < 0 ? addDays(period.from, -1) : period.to);
}

/** The period in ?view=&date= (shareable, survives back/forward); default today. Only the plan looks ahead. */
export function usePeriod(defaultView: PeriodView = "day", allowFuture = false): [ExecutivePeriod, (view: PeriodView, date: string) => void] {
  const [params, setParams] = useSearchParams();
  const today = harareToday();
  const rawView = params.get("view");
  const view = PERIOD_VIEWS.includes(rawView as PeriodView) ? (rawView as PeriodView) : defaultView;
  const rawDate = params.get("date");
  const date = isIsoDate(rawDate) && (allowFuture || rawDate <= today) ? rawDate : today;
  const period = useMemo(() => periodOf(view, date), [view, date]);
  const set = useCallback(
    (nextView: PeriodView, nextDate: string) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set("view", nextView);
          p.set("date", nextDate);
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );
  return [period, set];
}
