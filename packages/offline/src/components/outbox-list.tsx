import { formatHarare } from "@mine360/domain";
import { Button, EmptyState, NeedsConnectionButton, Skeleton } from "@mine360/ui";
import { InboxIcon, RotateCcwIcon, SendIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { OUTBOX_ENDPOINT_LABELS } from "../labels";
import type { OutboxEndpoint, OutboxItem } from "../outbox-db";
import { useOutbox } from "../outbox-context";
import { OutboxStatusBadge } from "./outbox-status";

export interface OutboxListProps {
  /** Show only these kinds (e.g. the Report problem page lists problem reports). Default: all. */
  endpoints?: readonly OutboxEndpoint[];
  /** Heading above the list. */
  title?: string;
  emptyText?: string;
}

function OutboxRow({ item }: { item: OutboxItem }) {
  const { outbox } = useOutbox();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 py-3" data-status={item.status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{OUTBOX_ENDPOINT_LABELS[item.endpoint]}</span>
        <OutboxStatusBadge status={item.status} />
      </div>
      <p className="text-base">{item.summary}</p>
      <p className="text-xs text-muted-foreground">
        Saved {formatHarare(new Date(item.createdAt).toISOString())}
        {item.sentAt ? ` · sent ${formatHarare(new Date(item.sentAt).toISOString())}` : ""}
        {item.attempts > 0 && item.status !== "sent" ? ` · ${item.attempts} ${item.attempts === 1 ? "try" : "tries"}` : ""}
      </p>
      {item.lastError && item.status !== "sent" ? (
        <p className={item.status === "rejected" ? "text-sm font-medium text-destructive" : "text-sm text-muted-foreground"} role={item.status === "rejected" ? "alert" : undefined}>
          {item.status === "rejected" ? "Not accepted: " : "Last try: "}
          {item.lastError}
        </p>
      ) : null}
      {item.status === "pending" && item.attempts > 0 ? (
        <NeedsConnectionButton variant="outline" className="self-start" disabled={busy} onClick={() => act(() => outbox?.retry(item.id) ?? Promise.resolve())}>
          <SendIcon aria-hidden="true" />
          Send now
        </NeedsConnectionButton>
      ) : null}
      {item.status === "rejected" ? (
        <div className="flex flex-wrap gap-2">
          <NeedsConnectionButton variant="outline" disabled={busy} onClick={() => act(() => outbox?.retry(item.id) ?? Promise.resolve())}>
            <RotateCcwIcon aria-hidden="true" />
            Try again
          </NeedsConnectionButton>
          <Button variant="ghost" disabled={busy} onClick={() => act(() => outbox?.remove(item.id) ?? Promise.resolve())}>
            <Trash2Icon aria-hidden="true" />
            Remove from this phone
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** Everything this user saved on the device, newest first, with its send status. */
export function OutboxList({ endpoints, title = "On this phone", emptyText = "Nothing saved on this phone." }: OutboxListProps) {
  const { items, ready } = useOutbox();
  const shown = endpoints ? items.filter((i) => endpoints.includes(i.endpoint)) : items;
  return (
    <section aria-labelledby="outbox-list-title" className="flex flex-col">
      <h2 id="outbox-list-title" className="text-lg font-semibold">
        {title}
      </h2>
      {!ready ? (
        <div className="flex flex-col gap-2 py-3" aria-label="Loading saved items">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : shown.length === 0 ? (
        <EmptyState icon={InboxIcon} title={emptyText} />
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((item) => (
            <OutboxRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}
