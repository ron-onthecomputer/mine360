import type { CashRequest, DeliveryStatus } from "@mine360/schemas";

/** Quantities per item index: ordered, delivered, accepted (ADD-65). */
/** additions.md §L: quantities closed by an executive's approval, per item. */
export function closedQuantities(request: CashRequest): Map<number, number> {
  const closed = new Map<number, number>();
  for (const c of request.closures ?? []) if (c.status === "approved") for (const l of c.lines) closed.set(l.line_index, (closed.get(l.line_index) ?? 0) + l.quantity);
  return closed;
}

export function lineTotals(request: CashRequest) {
  const lines = request.lines ?? [];
  return lines.map((line, index) => {
    const delivered = (request.deliveries ?? []).flatMap((d) => d.lines).filter((l) => l.line_index === index).reduce((s, l) => s + l.quantity, 0);
    const accepted = (request.deliveries ?? []).flatMap((d) => d.received?.lines ?? []).filter((l) => l.line_index === index).reduce((s, l) => s + l.accepted, 0);
    return { index, ordered: line.quantity ?? null, delivered, accepted };
  });
}

/**
 * ADD-65: where the goods are. Only items with a quantity are tracked; approval or payment never
 * marks them received, and a partial delivery never completes the request.
 */
export function deliveryStatus(request: CashRequest): DeliveryStatus {
  const tracked = lineTotals(request).filter((l) => l.ordered !== null);
  if (tracked.length === 0) return "not_applicable";
  const deliveries = request.deliveries ?? [];
  if (deliveries.some((d) => d.received === null)) return "awaiting_receipt";
  if (tracked.every((l) => l.accepted >= (l.ordered ?? 0))) return "received";
  // additions.md §L: everything received or closed by an executive's approval.
  const closed = closedQuantities(request);
  if (tracked.every((l) => l.accepted + (closed.get(l.index) ?? 0) >= (l.ordered ?? 0) - 1e-9)) return "closed_short";
  return deliveries.length === 0 ? "awaiting_delivery" : "partly_received";
}
