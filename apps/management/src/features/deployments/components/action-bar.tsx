import { RequirePermission } from "@mine360/auth";
import type { Deployment, DeploymentEvent } from "@mine360/schemas";
import { NeedsConnectionButton } from "@mine360/ui";
import { BanIcon, FlagIcon, RepeatIcon, FuelIcon, PauseIcon, PickaxeIcon, PlayIcon, TruckIcon, WarehouseIcon, type LucideIcon } from "lucide-react";
import { useState, type ComponentType } from "react";
import { availableActions, type LifecycleAction } from "../lib/lifecycle";
import {
  CancelDialog,
  ChangeOperatorDialog,
  DepartDialog,
  FinishDialog,
  FuelAddedDialog,
  PauseDialog,
  ResumeDialog,
  ReturnDialog,
  StartDialog,
  type ActionDialogBaseProps,
} from "./action-dialogs";

const ACTION: Record<LifecycleAction, { label: string; icon: LucideIcon; dialog: ComponentType<ActionDialogBaseProps>; variant: "default" | "outline" | "destructive" }> = {
  depart: { label: "Depart", icon: TruckIcon, dialog: DepartDialog, variant: "default" },
  start: { label: "Start work", icon: PickaxeIcon, dialog: StartDialog, variant: "default" },
  pause: { label: "Pause", icon: PauseIcon, dialog: PauseDialog, variant: "outline" },
  resume: { label: "Resume", icon: PlayIcon, dialog: ResumeDialog, variant: "default" },
  fuel: { label: "Fuel added", icon: FuelIcon, dialog: FuelAddedDialog, variant: "outline" },
  finish: { label: "Finish", icon: FlagIcon, dialog: FinishDialog, variant: "default" },
  return: { label: "Return", icon: WarehouseIcon, dialog: ReturnDialog, variant: "default" },
  cancel: { label: "Cancel release", icon: BanIcon, dialog: CancelDialog, variant: "destructive" },
};

/** ADD-76: the operator can change while the machine is out (not once it has finished). */
const OPERATOR_CHANGE_STATUSES: readonly Deployment["status"][] = ["released", "departed", "working", "paused"];

/**
 * Only the valid next actions for the current status. Each opens a dialog form; all need the
 * server (INV-23), so they say "Needs connection" offline.
 */
export function ActionBar({ deployment, events }: { deployment: Deployment; events: DeploymentEvent[] }) {
  const [open, setOpen] = useState<LifecycleAction | "operator" | null>(null);
  const actions = availableActions(deployment.status);
  if (actions.length === 0) return null;
  const Dialog = open === "operator" ? ChangeOperatorDialog : open ? ACTION[open].dialog : null;

  return (
    <RequirePermission perm="deployment.actions" sectionId={deployment.section_id}>
      <section aria-label="Next actions" className="flex flex-wrap gap-2">
        {actions.map((action) => {
          const { label, icon: Icon, variant } = ACTION[action];
          return (
            <NeedsConnectionButton
              key={action}
              size="lg"
              variant={variant}
              className={action === "cancel" ? "sm:ml-auto" : undefined}
              onClick={() => setOpen(action)}
            >
              <Icon aria-hidden="true" />
              {label}
            </NeedsConnectionButton>
          );
        })}
        {OPERATOR_CHANGE_STATUSES.includes(deployment.status) ? (
          <NeedsConnectionButton size="lg" variant="outline" onClick={() => setOpen("operator")}>
            <RepeatIcon aria-hidden="true" />
            Change operator
          </NeedsConnectionButton>
        ) : null}
      </section>
      {Dialog ? <Dialog deployment={deployment} events={events} onClose={() => setOpen(null)} /> : null}
    </RequirePermission>
  );
}
