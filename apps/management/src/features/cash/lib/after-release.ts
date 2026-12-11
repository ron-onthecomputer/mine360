import type { CashAmendment, CashRequest } from "@mine360/schemas";

/** additions.md §L: the newest change after release that is waiting to be decided or released. */
export function pendingAmendment(request: CashRequest): CashAmendment | undefined {
  const latest = (request.amendments ?? []).at(-1);
  return latest && (latest.status === "requested" || latest.status === "approved") ? latest : undefined;
}
