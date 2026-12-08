import { useEquipmentList } from "@mine360/api-client";
import { useMe } from "@mine360/auth";
import { ProblemReportForm, useRememberedMachines } from "@mine360/offline";
import { PageHeader, panelClass } from "@mine360/ui";
import { ProblemReportsList } from "../components/problem-reports-list";

/**
 * Problem reports (SCP-08 "Report an equipment problem"). New reports are saved on the device
 * first and sent by the outbox, so they work with no signal (INV-22). The list shows every report,
 * including employees' Safety stops (SCP-13), and resolving one is recorded with who and why.
 */
export function ProblemReportsPage() {
  const me = useMe();
  const equipment = useEquipmentList({ limit: 200 });
  const machines = useRememberedMachines(me?.id, equipment.data?.items);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Problem reports" description="Breakdowns, unsafe conditions, Safety stops and other problems. Reporting works without signal." />
      <section aria-labelledby="report-problem-title" className={panelClass("card", "flex flex-col gap-3")}>
        <h2 id="report-problem-title" className="text-lg font-medium">
          Report a problem
        </h2>
        <ProblemReportForm machines={machines} />
      </section>
      <section aria-labelledby="reported-title" className="flex flex-col gap-3">
        <h2 id="reported-title" className="text-lg font-medium">
          Reported problems
        </h2>
        <ProblemReportsList />
      </section>
    </div>
  );
}
