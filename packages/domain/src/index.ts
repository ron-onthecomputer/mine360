// @mine360/domain — pure display helpers (units, money, Harare times, durations).
// No business calculations here: estimates come from the server (claude.md §4).
export {
  DISPLAY_TIMEZONE,
  formatDateRange,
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
export { cashTotalPreview, planTonnesPreview, releasePreview, type PreviewInputs, type PreviewProfile, type ReleasePreview } from "./preview";
export { funnelRows, STAGE_LABELS, type FunnelGapRow, type FunnelRow, type FunnelStageRow } from "./production";
export {
  BUDGET_CATEGORY_LABELS,
  BUDGET_LINE_STATE_LABELS,
  CASH_CHARGE_LABELS,
  EQUIPMENT_CATEGORY_LABELS,
  EXCAVATOR_TASK_LABELS,
  FUEL_REQUEST_STATE_LABELS,
  ORE_GRADE_LABEL_TEXT,
  MACHINE_STATE_LABELS,
  PERMISSION_LABELS,
  ROLE_LABELS,
  PROBLEM_KIND_LABELS,
  SHIFT_REQUEST_KIND_LABELS,
  SHIFT_REQUEST_STATE_LABELS,
} from "./labels";
