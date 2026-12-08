import { harareToday } from "@mine360/domain";
import { Button, Input, Label } from "@mine360/ui";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useId } from "react";
import { isIsoDate, PERIOD_VIEW_LABELS, PERIOD_VIEWS, shiftPeriod, type ExecutivePeriod, type PeriodView } from "./period";

export interface PeriodSwitchProps {
  period: ExecutivePeriod;
  onChange: (view: PeriodView, date: string) => void;
  /** Only the day (Machines): no week or month buttons. */
  dayOnly?: boolean;
  /** The plan and forecast also look ahead; every other page stops at today. */
  allowFuture?: boolean;
}

/** Day / week / month, the one before and after, or any date (ADD-54). Nothing after today unless `allowFuture`. */
export function PeriodSwitch({ period, onChange, dayOnly = false, allowFuture = false }: PeriodSwitchProps) {
  const dateId = useId();
  const today = harareToday();
  const previous = shiftPeriod(period, -1);
  const next = shiftPeriod(period, 1);
  const noun = PERIOD_VIEW_LABELS[period.view].toLowerCase();
  return (
    <div className="flex flex-wrap items-end gap-2">
      {dayOnly ? null : (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Period">
          {PERIOD_VIEWS.map((view) => (
            <Button key={view} type="button" variant={view === period.view ? "secondary" : "outline"} aria-pressed={view === period.view} onClick={() => onChange(view, period.from > today && !allowFuture ? today : period.from)}>
              {PERIOD_VIEW_LABELS[view]}
            </Button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="icon" onClick={() => onChange(period.view, previous.from)}>
          <ChevronLeftIcon aria-hidden="true" />
          <span className="sr-only">{`Previous ${noun}`}</span>
        </Button>
        <p className="min-w-40 px-2 text-center font-medium" aria-live="polite">
          {period.label}
        </p>
        <Button type="button" variant="outline" size="icon" disabled={!allowFuture && next.from > today} onClick={() => onChange(period.view, next.from)}>
          <ChevronRightIcon aria-hidden="true" />
          <span className="sr-only">{`Next ${noun}`}</span>
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={dateId}>{dayOnly ? "Day" : "Any day in the period"}</Label>
        <Input
          id={dateId}
          type="date"
          value={period.view === "day" ? period.from : ""}
          max={allowFuture ? undefined : today}
          className="w-40"
          onChange={(e) => {
            if (isIsoDate(e.target.value) && (allowFuture || e.target.value <= today)) onChange(period.view, e.target.value);
          }}
        />
      </div>
    </div>
  );
}
