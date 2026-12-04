// @mine360/offline — per-user Dexie outbox (INV-22), sync engine, OutboxStatusChip, and the two
// outbox-enabled forms (problem report, delay note). Nothing else may be queued offline (INV-23).
export {
  openOutboxDb,
  outboxDatabaseName,
  OUTBOX_ENDPOINTS,
  type OutboxDexie,
  type OutboxEndpoint,
  type OutboxItem,
  type OutboxPayloads,
  type OutboxStatus,
} from "./outbox-db";
export { Outbox, countItems, KEEP_SENT_MS, type OutboxCounts, type OutboxOptions } from "./outbox";
export { SyncEngine, isRetryableFailure, retryDelay, sendOutboxItem, type SendItem, type SyncBackoff, type SyncEngineOptions } from "./sync-engine";
export { OutboxProvider, type OutboxProviderProps } from "./outbox-provider";
export { useOutbox, type OutboxContextValue } from "./outbox-context";
export { OutboxStatusChip, OutboxStatusBadge, type OutboxStatusChipProps } from "./components/outbox-status";
export { OUTBOX_STATUS_LABELS, OUTBOX_ENDPOINT_LABELS } from "./labels";
export { OutboxList, type OutboxListProps } from "./components/outbox-list";
export { useOutboxSignOutGuard } from "./components/sign-out-guard";
export { ProblemReportForm } from "./reports/problem-report-form";
export { useRememberedMachines } from "./reports/use-remembered-machines";
export type { MachineOption } from "./reports/problem-report-form";
export { SafetyStopButton } from "./reports/safety-stop-button";
export { DelayNoteForm, type DelayNoteDeploymentOption, type DelayNoteFormProps } from "./reports/delay-note-form";
export { compressPhoto, fitWithin, blobToDataUrl, PHOTO_MAX_PX, PHOTO_QUALITY, PHOTO_MAX_BYTES, type CompressedPhoto } from "./photo";
