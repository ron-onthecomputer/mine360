/**
 * Presentational pieces for the role scope v2 screens (docs/role-scope.md). No data fetching:
 * apps pass server values in. Status always carries an icon and a word, never colour alone (§5).
 */
import {
  FUEL_REQUEST_STATE_LABELS,
  formatHarare,
  formatMoney,
  formatQty,
  SHIFT_REQUEST_KIND_LABELS,
  MACHINE_STATE_LABELS,
  PROBLEM_KIND_LABELS,
  SHIFT_REQUEST_STATE_LABELS,
} from "@mine360/domain";
import type {
  DashboardMachineState,
  EstimateValue,
  FuelRequestState,
  ProblemKind,
  ShiftRequest,
  ShiftRequestState,
} from "@mine360/schemas";
import {
  BanIcon,
  CheckCheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  ClockIcon,
  FuelIcon,
  HourglassIcon,
  InfoIcon,
  MessageSquareWarningIcon,
  PickaxeIcon,
  PowerOffIcon,
  SignalLowIcon,
  TimerOffIcon,
  TriangleAlertIcon,
  TruckIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { FieldLabel, FieldLegend, FieldSet } from "./ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { EstimateBadge, SimulatedBadge } from "./badges";
import { STATUS_CHIP_CLASS } from "./stat/chips";
import { Figure } from "./stat/stat-card";
import { cn } from "../lib/utils";
import { noteClass } from "../lib/surfaces";
import { StoredFileLink } from "./stored-file-link";

type Variant = ComponentProps<typeof Badge>["variant"];
interface Look {
  icon: LucideIcon | null;
  variant: Variant;
}

function LabelledBadge({
  look,
  label,
  className,
  ...rest
}: { look: Look; label: string; className?: string } & Record<
  `data-${string}`,
  string
>) {
  const Icon = look.icon;
  return (
    <Badge
      variant={look.variant}
      className={cn(STATUS_CHIP_CLASS, className)}
      {...rest}
    >
      {Icon ? <Icon aria-hidden="true" /> : null}
      <span>{label}</span>
    </Badge>
  );
}

/* ---------------------------------------- severity ---------------------------------------- */

const SEVERITY: Record<
  "critical" | "warning" | "info",
  Look & { label: string }
> = {
  critical: {
    label: "Critical",
    icon: CircleAlertIcon,
    variant: "destructive",
  },
  warning: { label: "Warning", icon: TriangleAlertIcon, variant: "warning" },
  info: { label: "Info", icon: InfoIcon, variant: "info" },
};

export function SeverityBadge({
  severity,
  className,
}: {
  severity: "critical" | "warning" | "info";
  className?: string;
}) {
  const look = SEVERITY[severity];
  return (
    <LabelledBadge
      look={look}
      label={look.label}
      className={className}
      data-severity={severity}
    />
  );
}

/* ------------------------------------- machine states ------------------------------------- */

const MACHINE: Record<DashboardMachineState, Look> = {
  working: { icon: PickaxeIcon, variant: "success" },
  idle: { icon: HourglassIcon, variant: "secondary" },
  travelling: { icon: TruckIcon, variant: "info" },
  delayed: { icon: TimerOffIcon, variant: "warning" },
  broken: { icon: WrenchIcon, variant: "destructive" },
  off: { icon: PowerOffIcon, variant: "outline" },
  stale: { icon: SignalLowIcon, variant: "warning" },
};

export function MachineStateBadge({
  state,
  className,
}: {
  state: DashboardMachineState;
  className?: string;
}) {
  return (
    <LabelledBadge
      look={MACHINE[state]}
      label={MACHINE_STATE_LABELS[state]}
      className={className}
      data-state={state}
    />
  );
}

/* ------------------------------------- request states ------------------------------------- */

const SHIFT_REQUEST: Record<ShiftRequestState, Look> = {
  open: { icon: ClockIcon, variant: "warning" },
  escalated: { icon: ClockIcon, variant: "info" },
  approved: { icon: CircleCheckIcon, variant: "success" },
  rejected: { icon: BanIcon, variant: "destructive" },
  fulfilled: { icon: CheckCheckIcon, variant: "outline" },
};

export function ShiftRequestStateBadge({
  state,
  className,
}: {
  state: ShiftRequestState;
  className?: string;
}) {
  return (
    <LabelledBadge
      look={SHIFT_REQUEST[state]}
      label={SHIFT_REQUEST_STATE_LABELS[state]}
      className={className}
      data-state={state}
    />
  );
}

const FUEL_REQUEST: Record<FuelRequestState, Look> = {
  requested: { icon: ClockIcon, variant: "warning" },
  approved: { icon: CircleCheckIcon, variant: "info" },
  rejected: { icon: BanIcon, variant: "destructive" },
  received: { icon: FuelIcon, variant: "success" },
};

export function FuelRequestStateBadge({
  state,
  className,
}: {
  state: FuelRequestState;
  className?: string;
}) {
  return (
    <LabelledBadge
      look={FUEL_REQUEST[state]}
      label={FUEL_REQUEST_STATE_LABELS[state]}
      className={className}
      data-state={state}
    />
  );
}

const PROBLEM: Record<ProblemKind, Look> = {
  problem: { icon: MessageSquareWarningIcon, variant: "secondary" },
  breakdown: { icon: WrenchIcon, variant: "warning" },
  unsafe_condition: { icon: TriangleAlertIcon, variant: "warning" },
  safety_stop: { icon: null, variant: "destructive" },
};

export function ProblemKindBadge({
  kind,
  className,
}: {
  kind: ProblemKind;
  className?: string;
}) {
  return (
    <LabelledBadge
      look={PROBLEM[kind]}
      label={PROBLEM_KIND_LABELS[kind]}
      className={className}
      data-kind={kind}
    />
  );
}

/* ------------------------------------- estimate figure ------------------------------------ */

/** How a figure was worked out: a tap-to-open popover (tooltips do not work on touch screens). */
export function AssumptionsButton({
  label,
  assumptions,
}: {
  label: string;
  assumptions: readonly string[];
}) {
  if (assumptions.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`How ${label} was worked out`}
        >
          <InfoIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 text-sm">
        <ul className="list-disc space-y-1 pl-4">
          {assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export interface EstimateFigureProps {
  /** Accessible name of the tile, e.g. "Camera estimate". */
  label: string;
  value: EstimateValue;
  /** Text when a measured value is missing (INV-10), e.g. "Not measured yet". */
  missingPrefix?: string;
  size?: "md" | "lg";
  className?: string;
}

/**
 * One server figure with its kind, unit and how it was worked out. Expected, estimates and
 * measured are each shown with this tile side by side, never merged (INV-11). A missing figure is
 * never 0 and never the estimate (INV-10): the server's reason is shown.
 */
export function EstimateFigure({
  label,
  value,
  missingPrefix,
  size = "md",
  className,
}: EstimateFigureProps) {
  const qty = value.available ? formatQty(value.value, value.unit) : null;
  const reason = value.assumptions[0] ?? "Not available";
  const missingText =
    value.kind === "measured" && !reason.startsWith("Not measured")
      ? `Not measured — ${reason}`
      : reason;
  return (
    <section
      aria-label={label}
      className={cn(
        "flex flex-col gap-3 bg-muted p-4 ring-1 ring-border ring-inset",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <EstimateBadge kind={value.kind} />
        {value.simulated ? <SimulatedBadge /> : null}
      </div>
      <div className="flex items-start justify-between gap-1">
        {qty ? (
          <Figure value={qty} size={size === "lg" ? "lg" : "default"} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {missingPrefix ? `${missingPrefix} — ${reason}` : missingText}
          </p>
        )}
        <AssumptionsButton label={label} assumptions={value.assumptions} />
      </div>
    </section>
  );
}

/* ---------------------------------------- yes / no ---------------------------------------- */

export interface YesNoFieldProps {
  id: string;
  legend: string;
  value: "yes" | "no" | undefined;
  onChange: (value: "yes" | "no") => void;
  error?: string;
  yesLabel?: string;
  noLabel?: string;
  disabled?: boolean;
}

/** A required yes/no question with large (≥ 44 px) touch targets and the error under it. */
export function YesNoField({
  id,
  legend,
  value,
  onChange,
  error,
  yesLabel = "Yes",
  noLabel = "No",
  disabled,
}: YesNoFieldProps) {
  return (
    <FieldSet data-invalid={error ? true : undefined}>
      <FieldLegend className="text-sm font-semibold">{legend}</FieldLegend>
      <RadioGroup
        value={value ?? ""}
        onValueChange={(v) => onChange(v === "yes" ? "yes" : "no")}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="grid grid-cols-2 gap-2"
        disabled={disabled}
      >
        {(["yes", "no"] as const).map((option) => (
          <FieldLabel
            key={option}
            htmlFor={`${id}-${option}`}
            className="flex min-h-control w-full cursor-pointer items-center gap-3 border border-input bg-card px-3 has-data-checked:border-accent-blue has-data-checked:bg-accent-blue-soft has-data-checked:font-semibold has-data-checked:text-accent-blue-soft-foreground"
          >
            <RadioGroupItem id={`${id}-${option}`} value={option} />
            {option === "yes" ? yesLabel : noLabel}
          </FieldLabel>
        ))}
      </RadioGroup>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </FieldSet>
  );
}

/* ------------------------------------------ misc ------------------------------------------ */

/** A small "n" count chip for nav entries and section headers. */
export function CountChip({ count, label }: { count: number; label: string }) {
  return (
    <span
      aria-label={`${count} ${label}`}
      className="inline-flex min-w-6 items-center justify-center bg-muted px-2 text-xs font-bold tabular-nums"
    >
      <CircleDotIcon aria-hidden="true" className="mr-1 size-3" />
      {count}
    </span>
  );
}

/* ------------------------------------ shift request card ---------------------------------- */

export interface ShiftRequestCardProps {
  request: ShiftRequest;
  sectionName?: string;
  /** Decision controls (rendered by the app, which knows the user's permissions). */
  children?: ReactNode;
}

/** One food / PPE / tools / equipment / assistance request (SCP-09) with its decision history. */
export function ShiftRequestCard({
  request,
  sectionName,
  children,
}: ShiftRequestCardProps) {
  const kind = SHIFT_REQUEST_KIND_LABELS[request.kind];
  return (
    <li
      className="flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-card ring-1 ring-border"
      aria-label={`${kind} request${request.for_employee ? ` for ${request.for_employee.name}` : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-medium">{kind}</span>
        {request.for_employee ? (
          <span className="text-sm">for {request.for_employee.name}</span>
        ) : (
          <span className="text-sm">for the crew</span>
        )}
        <ShiftRequestStateBadge state={request.state} />
      </div>
      <p>{request.note}</p>
      {request.estimated_value ? (
        <p className="text-sm">
          <span className="font-semibold">Estimated value: </span>
          <span className="tabular-nums">
            {formatMoney(request.estimated_value)}
          </span>
        </p>
      ) : null}
      {request.original ? (
        <div className={cn(noteClass("info"), "flex flex-col gap-1 text-sm")}>
          <p className="font-semibold">
            Adjusted by {request.adjusted_by_name}
            {request.adjusted_at
              ? ` at ${formatHarare(request.adjusted_at)}`
              : ""}
            {request.adjustment_reason ? `: ${request.adjustment_reason}` : ""}
          </p>
          <p>
            First asked: {SHIFT_REQUEST_KIND_LABELS[request.original.kind]},{" "}
            {request.original.note}
            {request.original.estimated_value
              ? ` (${formatMoney(request.original.estimated_value)})`
              : ""}
          </p>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {sectionName ? `${sectionName} · ` : ""}
        Requested by {request.mine ? "you" : request.requested_by_name} ·{" "}
        {formatHarare(request.requested_at)}
      </p>
      {request.photo_url ? (
        <StoredFileLink
          url={request.photo_url}
          label={`Open photo for ${kind} request`}
        />
      ) : null}
      {request.escalated_by_name && request.escalated_at ? (
        <p className="text-sm text-muted-foreground">
          Sent to the Project Manager by {request.escalated_by_name} ·{" "}
          {formatHarare(request.escalated_at)}
        </p>
      ) : null}
      {request.decided_by_name ? (
        <p className="text-sm">
          {SHIFT_REQUEST_STATE_LABELS[request.state]} by{" "}
          {request.decided_by_name}
          {request.rejected_stage === "supervisor"
            ? " (section supervisor)"
            : request.rejected_stage === "management"
              ? " (management)"
              : ""}
          {request.decided_at ? ` at ${formatHarare(request.decided_at)}` : ""}
          {request.decision_note ? ` — "${request.decision_note}"` : ""}
        </p>
      ) : null}
      {request.cash_request_id ? (
        <p className="text-sm">
          A cash request was approved with it. The cashier releases the money.
        </p>
      ) : null}
      {children}
    </li>
  );
}
