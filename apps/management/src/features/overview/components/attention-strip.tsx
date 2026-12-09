import { RequirePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import type { AttentionItem } from "@mine360/schemas";
import { AttentionRow, EmptyState, EvidenceLink, SectionCard } from "@mine360/ui";
import { ArrowRightIcon, ShieldCheckIcon, SirenIcon } from "lucide-react";
import { Link } from "react-router";
import { managementLink } from "../../shared/lib/links";
import { AckButton } from "../../attention/components/ack-button";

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
      action={
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">{items.length === 0 ? "Nothing open" : `${critical} critical · ${items.length - critical} warnings`}</p>
          <EvidenceLink to="/attention">Open the Attention Centre</EvidenceLink>
        </div>
      }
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
