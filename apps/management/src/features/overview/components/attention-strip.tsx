import { problemMessage, useAckNotificationMutation, useIdempotentSubmit } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import type { AttentionItem } from "@mine360/schemas";
import { AttentionRow, EmptyState, NeedsConnectionButton, SectionCard, toast } from "@mine360/ui";
import { ArrowRightIcon, ShieldCheckIcon, SirenIcon } from "lucide-react";
import { Link } from "react-router";
import { managementLink } from "../../shared/lib/links";

function AckButton({ notificationId, title }: { notificationId: string; title: string }) {
  const mutation = useAckNotificationMutation();
  const submit = useIdempotentSubmit();
  const ack = async () => {
    try {
      // INV-09: the same key is reused if the user retries this acknowledgement.
      await submit.run({ notificationId }, (idempotencyKey) => mutation.mutateAsync({ notificationId, idempotencyKey }));
      toast.success(`Acknowledged: ${title}`);
    } catch (error) {
      toast.error(problemMessage(error).detail || "Not saved. Try again.");
    }
  };
  return (
    <NeedsConnectionButton size="sm" variant="outline" onClick={() => void ack()} disabled={mutation.isPending} aria-label={`Acknowledge: ${title}`}>
      {submit.state === "failed" ? "Not saved — Retry" : "Acknowledge"}
    </NeedsConnectionButton>
  );
}

/**
 * "Needs attention" (SCP-01): the most serious problems first, red for critical and amber for
 * warnings, each with an icon and a word as well as colour, and a link to its evidence (SCP-02).
 */
export function AttentionStrip({ items }: { items: readonly AttentionItem[] }) {
  const critical = items.filter((i) => i.severity === "critical").length;
  return (
    <SectionCard
      title="Needs attention"
      icon={SirenIcon}
      action={<p className="text-sm text-muted-foreground">{items.length === 0 ? "Nothing open" : `${critical} critical · ${items.length - critical} warnings`}</p>}
    >
      {items.length === 0 ? (
        <EmptyState icon={ShieldCheckIcon} title="No open problems" description="Critical problems and warnings will appear here first." />
      ) : (
        <ul className="grid gap-2 lg:grid-cols-2">
          {items.map((item) => {
            const to = managementLink(item.link);
            return (
              <AttentionRow
                key={item.id}
                severity={item.severity}
                time={formatHarare(item.occurred_at)}
                title={item.title}
                detail={item.detail}
                actions={
                  <>
                    {to ? (
                      <Link to={to} className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold underline underline-offset-4">
                        Open the evidence
                        <ArrowRightIcon aria-hidden="true" className="size-3.5" />
                      </Link>
                    ) : null}
                    {item.notification_id ? (
                      <RequirePermission perm="overview.view">
                        <AckButton notificationId={item.notification_id} title={item.title} />
                      </RequirePermission>
                    ) : null}
                  </>
                }
              />
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
