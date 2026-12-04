import { useDeployments } from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import { OutboxList, ProblemReportForm, useRememberedMachines } from "@mine360/offline";
import { PageHeader } from "@mine360/ui";
import { useMemo } from "react";

// Route module (lazy-loaded): Report problem. Saved on the phone first, sent by the outbox (INV-22).
export function Component() {
  const me = useMe();
  const deployments = useDeployments({ limit: 200 });
  // The machines I operate or work with; the server also falls back to my own machine (ADD-03).
  const mine = useMemo(() => {
    if (!deployments.data) return undefined;
    const all = deployments.data.items.flatMap((d) => [d.primary_equipment, ...d.support_equipment]);
    return [...new Map(all.map((m) => [m.id, { id: m.id, code: m.code }])).values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [deployments.data]);
  const machines = useRememberedMachines(me?.id, mine);
  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Report a problem" description="Works without signal: the report is saved on this phone and sends by itself." />
      <ProblemReportForm machines={machines} />
      <OutboxList endpoints={["problem-reports"]} title="Your reports on this phone" emptyText="No reports saved on this phone yet." />
    </div>
  );
}
