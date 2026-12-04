import { harareToday } from "@mine360/domain";
import { Button, Input, Label } from "@mine360/ui";
import { useId } from "react";
import type { Period } from "../hooks/use-period-param";
import { addDays, isIsoDate } from "../lib/dates";

const PRESETS = [
  { label: "Today", from: 0, to: 0 },
  { label: "Yesterday", from: -1, to: -1 },
  { label: "Last 7 days", from: -6, to: 0 },
  { label: "Last 30 days", from: -29, to: 0 },
] as const;

export interface PeriodPickerProps {
  period: Period;
  onChange: (period: Period) => void;
}

/** First and last Harare day (both included) with quick presets. */
export function PeriodPicker({ period, onChange }: PeriodPickerProps) {
  const fromId = useId();
  const toId = useId();
  const today = harareToday();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Quick periods">
        {PRESETS.map((p) => {
          const next = { from: addDays(today, p.from), to: addDays(today, p.to) };
          const active = next.from === period.from && next.to === period.to;
          return (
            <Button key={p.label} type="button" variant={active ? "secondary" : "outline"} aria-pressed={active} onClick={() => onChange(next)}>
              {p.label}
            </Button>
          );
        })}
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={fromId}>First day</Label>
        <Input
          id={fromId}
          type="date"
          value={period.from}
          max={period.to}
          className="w-40"
          onChange={(e) => {
            if (isIsoDate(e.target.value) && e.target.value <= period.to) onChange({ ...period, from: e.target.value });
          }}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={toId}>Last day (included)</Label>
        <Input
          id={toId}
          type="date"
          value={period.to}
          min={period.from}
          max={today}
          className="w-40"
          onChange={(e) => {
            if (isIsoDate(e.target.value) && e.target.value >= period.from && e.target.value <= today) onChange({ ...period, to: e.target.value });
          }}
        />
      </div>
    </div>
  );
}
