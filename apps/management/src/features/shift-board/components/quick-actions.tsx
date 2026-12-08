import { filterByPermission, useMe } from "@mine360/auth";
import type { Permission } from "@mine360/schemas";
import { ClipboardCheckIcon, ClipboardListIcon, ContactRoundIcon, DoorClosedIcon, MessageSquareWarningIcon, ScaleIcon, SendIcon, type LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { ACTION_TILE_CLASS, cn } from "@mine360/ui";

interface QuickAction {
  to: string;
  label: string;
  icon: LucideIcon;
  permission?: Permission | readonly Permission[];
}

/** SCP-08: the supervisor's six quick actions, in the client's order. Hidden without permission (INV-20). */
const ACTIONS: QuickAction[] = [
  { to: "/shift/attendance", label: "Mark attendance", icon: ClipboardCheckIcon, permission: "attendance.mark" },
  // #24: give every present worker a machine or a job.
  { to: "/shift/crew", label: "Crew list and tasks", icon: ContactRoundIcon, permission: "attendance.mark" },
  { to: "/deployments/release", label: "Release equipment", icon: SendIcon, permission: "deployment.release" },
  { to: "/shift/requests", label: "Submit a shift request", icon: ClipboardListIcon, permission: "request.create" },
  { to: "/shift/problem-reports", label: "Report an equipment problem", icon: MessageSquareWarningIcon, permission: "field_report.create" },
  { to: "/deployments", label: "Record actual output", icon: ScaleIcon, permission: "deployment.actions" },
  { to: "/shift/close", label: "Close the shift", icon: DoorClosedIcon, permission: "shift.close" },
];

export function QuickActions() {
  const actions = filterByPermission(useMe(), ACTIONS);
  if (actions.length === 0) return null;
  return (
    <nav aria-label="Quick actions">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {actions.map((a) => (
          <li key={a.to}>
            <Link
              to={a.to}
              className={cn(ACTION_TILE_CLASS, "flex-col items-start justify-center gap-1 px-3 py-3")}
            >
              <a.icon aria-hidden="true" className="size-6" />
              <span className="leading-tight">{a.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
