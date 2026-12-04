import { harareToday } from "@mine360/domain";
import { useCallback } from "react";
import { useSearchParams } from "react-router";
import { isIsoDate } from "../lib/dates";

/** The day a page shows, kept in ?date= so it can be shared and survives back/forward. Default: today (Harare). */
export function useDayParam(): [string, (date: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("date");
  const date = isIsoDate(raw) ? raw : harareToday();
  const setDate = useCallback(
    (next: string) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set("date", next);
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );
  return [date, setDate];
}
