import { formatHarare } from "@mine360/domain";
import type { CrewTask } from "@mine360/schemas";
import { Badge } from "@mine360/ui";
import { CircleCheckIcon, CircleDashedIcon, ClockIcon, PlayIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";

const TIMING: Record<CrewTask["timing"], { label: string; icon: LucideIcon; variant: "outline" | "info" | "warning" | "success" }> = {
  untimed: { label: "Not done yet", icon: CircleDashedIcon, variant: "outline" },
  scheduled: { label: "Scheduled", icon: ClockIcon, variant: "outline" },
  in_progress: { label: "Now", icon: PlayIcon, variant: "info" },
  overdue: { label: "Past its finish, not ticked", icon: TriangleAlertIcon, variant: "warning" },
  done: { label: "Done", icon: CircleCheckIcon, variant: "success" },
};

/** ADD-75: the server's view of a task's time (icon and word, never colour alone). */
export function TaskTimingBadge({ task }: { task: CrewTask }) {
  const { label, icon: Icon, variant } = TIMING[task.timing];
  return (
    <Badge variant={variant} data-timing={task.timing}>
      <Icon aria-hidden="true" />
      <span>{task.timing === "done" && task.done_by_name && task.done_at ? `Done by ${task.done_by_name} at ${formatHarare(task.done_at, "time")}` : label}</span>
    </Badge>
  );
}
