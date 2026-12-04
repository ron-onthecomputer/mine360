import { harareLocalToIso, harareToday } from "@mine360/domain";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { addDays, isIsoDate } from "../lib/dates";

export interface Period {
  /** First Harare day, included. */
  from: string;
  /** Last Harare day, included. */
  to: string;
}

/** A Harare-day period as the half-open UTC `[from, to)` the API expects. */
export function periodToParams(period: Period): { from: string; to: string } {
  return { from: harareLocalToIso(`${period.from}T00:00`), to: harareLocalToIso(`${addDays(period.to, 1)}T00:00`) };
}

/**
 * A period of whole Harare days kept in ?from=&to= (shareable, survives back/forward).
 * Default: the last `defaultDays` days ending today.
 */
export function usePeriodParam(defaultDays = 1): [Period, (next: Period) => void] {
  const [params, setParams] = useSearchParams();
  const today = harareToday();
  const rawFrom = params.get("from");
  const rawTo = params.get("to");
  const to = isIsoDate(rawTo) && rawTo <= today ? rawTo : today;
  const from = isIsoDate(rawFrom) && rawFrom <= to ? rawFrom : addDays(to, -(defaultDays - 1));
  const period = useMemo(() => ({ from, to }), [from, to]);
  const setPeriod = useCallback(
    (next: Period) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set("from", next.from);
          p.set("to", next.to);
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );
  return [period, setPeriod];
}
