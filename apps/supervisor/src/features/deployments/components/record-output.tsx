import { useDeploymentEstimates } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import type { Deployment, DeploymentEvent } from "@mine360/schemas";
import { cn, NeedsConnectionButton, noteClass } from "@mine360/ui";
import { ScaleIcon } from "lucide-react";
import { useState } from "react";
import { MeasurementDialog } from "./action-dialogs";

/** The output status given at the finish ("not_yet_available" may be filled in later, once). */
function pendingAtFinish(events: DeploymentEvent[]): boolean {
  const finished = events.find((e) => e.kind === "finished");
  const measurement = finished?.payload.measurement as { status?: unknown } | undefined;
  return measurement?.status === "not_yet_available";
}

/** "Record actual output" after the finish (ADD-08). The server refuses a second figure. */
export function RecordOutput({ deployment, events }: { deployment: Deployment; events: DeploymentEvent[] }) {
  const [open, setOpen] = useState(false);
  const estimates = useDeploymentEstimates(deployment.id);
  const measured = estimates.data?.output.measured_t.available ?? false;
  if (!["finished", "returned"].includes(deployment.status) || !pendingAtFinish(events) || measured) return null;
  return (
    <RequirePermission perm="deployment.actions" sectionId={deployment.section_id}>
      <section aria-label="Output still to record" className={cn(noteClass("warning"), "flex flex-wrap items-center justify-between gap-3")}>
        <p>The output was not measured yet when this machine finished.</p>
        <NeedsConnectionButton size="lg" onClick={() => setOpen(true)}>
          <ScaleIcon aria-hidden="true" />
          Record actual output
        </NeedsConnectionButton>
      </section>
      {open ? <MeasurementDialog deployment={deployment} events={events} onClose={() => setOpen(false)} /> : null}
    </RequirePermission>
  );
}
