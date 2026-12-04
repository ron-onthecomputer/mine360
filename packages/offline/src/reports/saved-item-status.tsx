import { useOutbox } from "../outbox-context";
import { OutboxStatusBadge } from "../components/outbox-status";
import { panelClass } from "@mine360/ui";

/**
 * Live status of the item just saved: "Saved on this phone" then "Sent ✓" once the server
 * answered 2xx (INV-22), or the rejection message.
 */
export function SavedItemStatus({ itemId, what }: { itemId: string | null; what: string }) {
  const { items } = useOutbox();
  const item = itemId ? items.find((i) => i.id === itemId) : undefined;
  return (
    <div role="status" aria-live="polite" className="min-h-6">
      {item ? (
        <div className={panelClass("well", "flex flex-col gap-1 px-3 py-2 text-sm")}>
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{what} saved on this phone.</span>
            <OutboxStatusBadge status={item.status} />
          </span>
          {item.status === "pending" || item.status === "sending" ? (
            <span className="text-muted-foreground">It sends by itself when there is a connection. You can close the app.</span>
          ) : null}
          {item.status === "rejected" && item.lastError ? <span className="font-medium text-destructive">{item.lastError}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
