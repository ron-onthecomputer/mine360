import { formatQty } from "@mine360/domain";
import type { FuelRequest } from "@mine360/schemas";
import { cn, noteClass } from "@mine360/ui";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";

/**
 * ADD-58: the request against the machine's fuel plan for the day. Within it the System approved
 * it (the plan's money is in the approved budget); beyond it the Boss decides. Icon and words.
 */
export function FuelPlanCheckNote({ request }: { request: FuelRequest }) {
  const check = request.plan_check;
  if (!check) return null;
  const code = request.equipment.code;
  if (check.within) {
    return (
      <p className={cn(noteClass("success"), "flex items-start gap-2 text-sm")}>
        <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-semibold">Within the day's fuel plan</span> · approved by the System. {code}: {formatQty(check.planned_l, "L")} planned,{" "}
          {formatQty(check.committed_l, "L")} already issued or approved before this.
        </span>
      </p>
    );
  }
  return (
    <p className={cn(noteClass("warning"), "flex items-start gap-2 text-sm")}>
      <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        {check.planned_l === null ? (
          <>
            <span className="font-semibold">No fuel planned for {code} today.</span> The Boss decides.
          </>
        ) : (
          <>
            <span className="font-semibold">Beyond the day's fuel plan by {formatQty(check.over_l, "L")}.</span> {code}: {formatQty(check.planned_l, "L")} planned,{" "}
            {formatQty(check.committed_l, "L")} already issued or approved. The Boss decides.
          </>
        )}
      </span>
    </p>
  );
}
