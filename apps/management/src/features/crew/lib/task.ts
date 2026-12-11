import { formatHarare } from "@mine360/domain";
import type { CrewTask } from "@mine360/schemas";

/** "12:00–12:30 · North pit (block B) · EX 01", or nothing for an untimed task without a place. */
export function taskWhereWhen(task: CrewTask): string {
  return [task.starts_at && task.ends_at ? `${formatHarare(task.starts_at, "time")}–${formatHarare(task.ends_at, "time")}` : null, task.location, task.equipment?.code]
    .filter(Boolean)
    .join(" · ");
}
