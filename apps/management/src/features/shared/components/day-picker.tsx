import { formatHarare, harareToday } from "@mine360/domain";
import { Button, Input, Label } from "@mine360/ui";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useId } from "react";
import { addDays, isIsoDate } from "../lib/dates";

export interface DayPickerProps {
  date: string;
  onChange: (date: string) => void;
  label?: string;
}

/** A day (Africa/Harare) with previous / next buttons. */
export function DayPicker({ date, onChange, label = "Day" }: DayPickerProps) {
  const id = useId();
  const today = harareToday();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="date"
          value={date}
          max={today}
          className="w-44"
          onChange={(e) => {
            if (isIsoDate(e.target.value)) onChange(e.target.value);
          }}
        />
      </div>
      <Button type="button" variant="outline" size="icon" aria-label="Previous day" onClick={() => onChange(addDays(date, -1))}>
        <ChevronLeftIcon aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" size="icon" aria-label="Next day" disabled={date >= today} onClick={() => onChange(addDays(date, 1))}>
        <ChevronRightIcon aria-hidden="true" />
      </Button>
      {date !== today ? (
        <Button type="button" variant="ghost" onClick={() => onChange(today)}>
          Today
        </Button>
      ) : null}
      <span className="pb-2 text-sm text-muted-foreground">{formatHarare(`${date}T10:00:00Z`, "weekday-date")}</span>
    </div>
  );
}
