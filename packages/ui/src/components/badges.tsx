import type {
  DeploymentStatus,
  EstimateKind,
  TimeSource,
} from "@mine360/schemas";
import {
  BanIcon,
  CalculatorIcon,
  CpuIcon,
  FlagIcon,
  MilestoneIcon,
  PauseIcon,
  PenLineIcon,
  PickaxeIcon,
  SatelliteIcon,
  Tally5Icon,
  ScaleIcon,
  SendIcon,
  SparklesIcon,
  TrendingUpIcon,
  TruckIcon,
  VideoIcon,
  WarehouseIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import { STATUS_CHIP_CLASS } from "./stat/chips";
import { Badge } from "./ui/badge";

type BadgeProps = Omit<ComponentProps<typeof Badge>, "variant" | "children">;

/* ------------------------------------------------------------------------------------------ */
/* SourceBadge (INV-02)                                                                       */
/* ------------------------------------------------------------------------------------------ */

const SOURCE: Record<
  TimeSource,
  {
    label: string;
    icon: LucideIcon;
    variant: ComponentProps<typeof Badge>["variant"];
  }
> = {
  camera: { label: "Camera", icon: VideoIcon, variant: "source-camera" },
  gps: { label: "GPS", icon: SatelliteIcon, variant: "source-gps" },
  manual: { label: "Manual", icon: PenLineIcon, variant: "source-manual" },
  system: { label: "System", icon: CpuIcon, variant: "source-system" },
};

export interface SourceBadgeProps extends BadgeProps {
  source: TimeSource;
  /** Who entered a manual time: shown as "Manual · by {name}". */
  reportedByName?: string | null;
}

/**
 * Where a time came from. A manual time is a dashed outline with the reporter's name, so it can
 * never look like a camera confirmation. Show one badge per source; never merge them.
 */
export function SourceBadge({
  source,
  reportedByName,
  className,
  ...props
}: SourceBadgeProps) {
  const { label, icon: Icon, variant } = SOURCE[source];
  const text =
    source === "manual" && reportedByName
      ? `${label} · by ${reportedByName}`
      : label;
  return (
    <Badge
      variant={variant}
      data-source={source}
      className={className}
      {...props}
    >
      <Icon aria-hidden="true" />
      <span>{text}</span>
    </Badge>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* EstimateBadge (INV-11)                                                                     */
/* ------------------------------------------------------------------------------------------ */

const ESTIMATE: Record<
  EstimateKind,
  {
    label: string;
    icon: LucideIcon;
    variant: ComponentProps<typeof Badge>["variant"];
  }
> = {
  expected: {
    label: "Expected",
    icon: CalculatorIcon,
    variant: "estimate-expected",
  },
  camera_estimate: {
    label: "Camera est.",
    icon: VideoIcon,
    variant: "estimate-camera",
  },
  gps_estimate: {
    label: "GPS est.",
    icon: SatelliteIcon,
    variant: "estimate-gps",
  },
  // ADD-46: stockpile tonnes from the gate guard's trip counts × the tippers' designed load.
  count_estimate: {
    label: "Trip count est.",
    icon: Tally5Icon,
    variant: "estimate-gps",
  },
  forecast: {
    label: "Forecast · Estimate",
    icon: TrendingUpIcon,
    variant: "estimate-forecast",
  },
  measured: {
    label: "Measured",
    icon: ScaleIcon,
    variant: "estimate-measured",
  },
};

export interface EstimateBadgeProps extends BadgeProps {
  kind: EstimateKind;
}

/** The kind of a figure. Expected, estimates and measured always sit side by side, never merged. */
export function EstimateBadge({
  kind,
  className,
  ...props
}: EstimateBadgeProps) {
  const { label, icon: Icon, variant } = ESTIMATE[kind];
  return (
    <Badge variant={variant} data-kind={kind} className={className} {...props}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* StatusBadge (deployment states)                                                            */
/* ------------------------------------------------------------------------------------------ */

const STATUS: Record<
  DeploymentStatus,
  {
    label: string;
    icon: LucideIcon;
    variant: ComponentProps<typeof Badge>["variant"];
  }
> = {
  released: { label: "Released", icon: SendIcon, variant: "info" },
  departed: { label: "Departed", icon: TruckIcon, variant: "info" },
  working: { label: "Working", icon: PickaxeIcon, variant: "success" },
  paused: { label: "Paused", icon: PauseIcon, variant: "warning" },
  finished: { label: "Finished", icon: FlagIcon, variant: "secondary" },
  returned: { label: "Returned", icon: WarehouseIcon, variant: "outline" },
  cancelled: { label: "Cancelled", icon: BanIcon, variant: "destructive" },
};

export interface StatusBadgeProps extends BadgeProps {
  status: DeploymentStatus;
}

/** A deployment state: icon + word, never colour alone. */
export function StatusBadge({ status, className, ...props }: StatusBadgeProps) {
  const { label, icon: Icon, variant } = STATUS[status];
  return (
    <Badge
      variant={variant}
      data-status={status}
      className={cn(STATUS_CHIP_CLASS, className)}
      {...props}
    >
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* SimulatedBadge and RoadmapBadge (INV-25)                                                   */
/* ------------------------------------------------------------------------------------------ */

/** Marks anything fed by the simulated camera feed. */
export function SimulatedBadge({ className, ...props }: BadgeProps) {
  return (
    <Badge variant="simulated" className={className} {...props}>
      <SparklesIcon aria-hidden="true" />
      <span>Simulated – pilot pending</span>
    </Badge>
  );
}

export interface RoadmapBadgeProps extends BadgeProps {
  /** What is on the roadmap, e.g. "SMS alerts". Shown before the word "Roadmap". */
  feature?: string;
}

/** Marks a feature that is planned but not built (e.g. SMS, WhatsApp, push). */
export function RoadmapBadge({
  feature,
  className,
  ...props
}: RoadmapBadgeProps) {
  return (
    <Badge variant="roadmap" className={className} {...props}>
      <MilestoneIcon aria-hidden="true" />
      <span>{feature ? `${feature} · Roadmap` : "Roadmap"}</span>
    </Badge>
  );
}
