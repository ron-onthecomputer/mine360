import type { AttendanceStatus } from "@mine360/schemas";
import { Badge } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, CircleXIcon, Clock3Icon, PlaneIcon, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";

const STATUS: Record<AttendanceStatus | "unmarked", { label: string; icon: LucideIcon; variant: ComponentProps<typeof Badge>["variant"] }> = {
  present: { label: "Present", icon: CircleCheckIcon, variant: "success" },
  late: { label: "Late", icon: Clock3Icon, variant: "warning" },
  absent: { label: "Absent", icon: CircleXIcon, variant: "destructive" },
  leave: { label: "Leave", icon: PlaneIcon, variant: "info" },
  unmarked: { label: "Not marked", icon: CircleDashedIcon, variant: "outline" },
};

/** The supervisor's mark: icon + word, never colour alone. */
export function AttendanceStatusBadge({ status }: { status: AttendanceStatus | null }) {
  const s = STATUS[status ?? "unmarked"];
  return (
    <Badge variant={s.variant}>
      <s.icon aria-hidden="true" />
      {s.label}
    </Badge>
  );
}
