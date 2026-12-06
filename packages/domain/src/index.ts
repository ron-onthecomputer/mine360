// @mine360/domain — pure display helpers (units, money, Harare times, durations).
// No business calculations here: estimates come from the server (claude.md §4).
export {
  DISPLAY_TIMEZONE,
  formatDuration,
  formatHarare,
  formatMissing,
  formatMoney,
  formatQty,
  harareToday,
  timeGap,
  type HararePattern,
  type QtyUnit,
  type TimeGap,
} from "./format";
export { deploymentTimes, nextDeploymentAction, sourceText, type DeploymentTimes, type NextAction, type PauseSpan } from "./deployment";
export { currentShift, SHIFT_KIND_LABELS, shiftOnDate, shiftLabel } from "./shifts";
export { harareLocalToIso, harareNowLocal, hoursBetween, isHarareLocal, isoToHarareLocal, type HarareLocal } from "./local-time";
export { releasePreview, type PreviewInputs, type PreviewProfile, type ReleasePreview } from "./preview";
export { funnelRows, STAGE_LABELS, type FunnelGapRow, type FunnelRow, type FunnelStageRow } from "./production";
export {
  FUEL_REQUEST_STATE_LABELS,
  MACHINE_STATE_LABELS,
  PERMISSION_LABELS,
  ROLE_LABELS,
  PROBLEM_KIND_LABELS,
  SHIFT_REQUEST_KIND_LABELS,
  SHIFT_REQUEST_STATE_LABELS,
} from "./labels";
