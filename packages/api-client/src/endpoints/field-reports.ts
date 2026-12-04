import { FieldReportReceipt, type CreateDelayNoteRequest, type CreateProblemReportRequest } from "@mine360/schemas";
import { call, requestConfig, type RequestOptions } from "../http";

/** Offline-capable (INV-22): the outbox sends this and marks "Sent ✓" only on a 2xx. */
export function createProblemReport(body: CreateProblemReportRequest, options?: RequestOptions) {
  return call("POST /problem-reports", FieldReportReceipt, {
    ...requestConfig(options),
    method: "post",
    url: "/problem-reports",
    data: body,
  });
}

/** Offline-capable (INV-22). */
export function createDelayNote(body: CreateDelayNoteRequest, options?: RequestOptions) {
  return call("POST /delay-notes", FieldReportReceipt, { ...requestConfig(options), method: "post", url: "/delay-notes", data: body });
}
