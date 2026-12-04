import type { Badge } from "@mine360/ui";
import type { Camera, CameraHealth, CvObservation, CvObservationStatus } from "@mine360/schemas";
import {
  CircleCheckIcon,
  CircleHelpIcon,
  CircleXIcon,
  ClockAlertIcon,
  CrosshairIcon,
  VideoIcon,
  VideoOffIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps } from "react";

type Variant = ComponentProps<typeof Badge>["variant"];

/** Camera health: an icon and a word as well as a colour (MASTER §1). */
export const HEALTH: Record<CameraHealth, { label: string; icon: LucideIcon; variant: Variant }> = {
  ok: { label: "OK", icon: VideoIcon, variant: "success" },
  stale: { label: "Stale", icon: ClockAlertIcon, variant: "warning" },
  offline: { label: "Offline", icon: VideoOffIcon, variant: "destructive" },
  uncalibrated: { label: "Uncalibrated", icon: CrosshairIcon, variant: "info" },
};

export const PURPOSE: Record<Camera["purpose"], string> = {
  base_exit: "Base gate: departures and returns",
  scoop_count: "Scoop cycles at the dig face",
};

export const OBSERVATION_KIND: Record<CvObservation["kind"], string> = {
  departure: "Departure",
  return: "Return",
  scoop_cycle: "Scoop cycle",
  unknown_motion: "Unknown motion",
};

export const OBSERVATION_STATUS: Record<CvObservationStatus, { label: string; icon: LucideIcon; variant: Variant }> = {
  accepted: { label: "Accepted", icon: CircleCheckIcon, variant: "success" },
  needs_review: { label: "Needs review", icon: CircleHelpIcon, variant: "warning" },
  rejected: { label: "Rejected", icon: CircleXIcon, variant: "destructive" },
};

/** INV-14: an offline or stale camera suspends operator-delay alerts that depend on it. */
export const hasCameraProblem = (camera: Pick<Camera, "health">) => camera.health === "offline" || camera.health === "stale";

/** "94 %" — a model confidence, not a measurement. */
export const formatConfidence = (confidence: number) => `${Math.round(confidence * 100)} %`;
