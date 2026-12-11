import { formatMoney } from "@mine360/domain";
import type { DowntimeEstimate, FuelRequest } from "@mine360/schemas";
import { BanknoteIcon, ClockIcon, UsersIcon } from "lucide-react";
import { panelClass } from "../lib/surfaces";
import { Badge } from "./ui/badge";

/**
 * additions.md §L (CQ-84): fuel beyond the plan in USD at the oldest litres' prices, and who must
 * approve: one executive up to the limit, two different executives above it or with no complete price.
 * Issuing depot fuel is not a new supplier payment: it is approved on the fuel request.
 */
export function FuelMoneyCheckNote({ request }: { request: FuelRequest }) {
  const check = request.money_check;
  if (!check) return null;
  return (
    <div className={panelClass("well", "flex flex-col gap-1 p-3 text-sm")} data-testid="fuel-money-check">
      <p className="flex flex-wrap items-center gap-2">
        <BanknoteIcon aria-hidden="true" className="size-4" />
        <span className="font-semibold">{check.value ? `Worth ${formatMoney(check.value)}` : "Price not recorded for all of it"}</span>
        {check.usd_per_l ? <span>(USD {Number(check.usd_per_l).toFixed(2)}/L)</span> : null}
        <Badge variant={check.required === 2 ? "warning" : "outline"}>
          <UsersIcon aria-hidden="true" />
          {check.required === 2 ? "Two different executives" : "One executive"} · limit {formatMoney(check.limit_usd)}
        </Badge>
      </p>
      <ul className="text-muted-foreground">
        {check.basis.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
      {check.approvals.length > 0 ? (
        <p>
          Approved by {check.approvals.map((a) => a.by_name).join(", ")} ({check.approvals.length} of {check.required})
        </p>
      ) : null}
    </div>
  );
}

/**
 * additions.md §L (CQ-86): what a resolved stoppage cost, as two estimates kept apart: the chargeable
 * idle hire cost (per the hire agreement) and the tonnes lost (never shown in dollars).
 */
export function DowntimeNote({ downtime }: { downtime: DowntimeEstimate | null | undefined }) {
  if (!downtime) return null;
  return (
    <div className="flex flex-col gap-0.5 text-sm" data-testid="downtime">
      <p className="flex items-center gap-1">
        <ClockIcon aria-hidden="true" className="size-4" />
        <span className="font-semibold">{downtime.hours} h down</span>
        <span className="text-muted-foreground">(estimates)</span>
      </p>
      <p>
        Hire cost while down: <span className="font-semibold">{downtime.hire_cost ? formatMoney(downtime.hire_cost) : "none"}</span> — {downtime.hire_basis.join("; ")}
      </p>
      <p>
        Tonnes lost: <span className="font-semibold">{downtime.tonnes_lost !== null ? `${downtime.tonnes_lost} t` : "not estimated"}</span> — {downtime.tonnes_basis.join("; ")}
      </p>
    </div>
  );
}
