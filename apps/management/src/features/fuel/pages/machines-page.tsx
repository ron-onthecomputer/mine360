import { problemMessage, useFuelMachines } from "@mine360/api-client";
import { formatHarare, formatQty } from "@mine360/domain";
import type { FuelMachineRow } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, EstimateBadge, panelClass, Skeleton } from "@mine360/ui";
import { FuelIcon } from "lucide-react";
import { Link } from "react-router";
import { RequirePermission } from "@mine360/auth";

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
      <dd className="tabular text-base font-medium">{value}</dd>
    </div>
  );
}

function MachineFuel({ row }: { row: FuelMachineRow }) {
  return (
    <li className={panelClass("card", "flex flex-col gap-3")} aria-label={`${row.equipment_code} fuel`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-lg font-semibold">{row.equipment_code}</span>
        <span className="flex gap-2">
          <Badge variant="outline" className="capitalize">
            {row.fuel_type}
          </Badge>
          <Badge variant="outline">Tank {formatQty(row.tank_capacity_l, "L")}</Badge>
        </span>
      </div>
      {/* INV-18: issued, received and field-recorded are separate facts; the estimate is apart. */}
      <dl className="grid grid-cols-3 gap-3">
        <Figure label="Issued from the store" value={formatQty(row.issued_l, "L") ?? "0 L"} />
        <Figure label="Received (you confirmed)" value={formatQty(row.received_l, "L") ?? "0 L"} />
        <Figure label="Added in the field" value={formatQty(row.field_recorded_l, "L") ?? "0 L"} />
      </dl>
      {row.issues_today.length > 0 ? (
        <ul aria-label="Issued today" className="flex flex-col gap-1 text-sm">
          {row.issues_today.map((i) => (
            <li key={i.occurred_at}>
              {formatQty(i.litres, "L")} at {formatHarare(i.occurred_at, "time")} by {i.recorded_by_name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No fuel issued today.</p>
      )}
      <div className={panelClass("well", "flex flex-col gap-1 px-3 py-2 text-sm")}>
        <p className="flex flex-wrap items-center gap-2">
          <EstimateBadge kind="expected" />
          <span>
            Remaining: <span className="tabular font-semibold">{row.remaining_l?.value != null ? formatQty(row.remaining_l.value, "L") : "not estimable"}</span>
          </span>
          <span>
            · Next refill: <span className="tabular font-semibold">{row.next_refill_at ? `~${formatHarare(row.next_refill_at, "time")}` : "not estimable"}</span>
          </span>
        </p>
        {row.refill_assumptions.length > 0 ? <p className="text-muted-foreground">{row.refill_assumptions.join(" · ")}</p> : null}
      </div>
    </li>
  );
}

/** ADD-27: each machine's fuel today: issued, received and field-recorded, with the estimate apart (INV-18). */
export function FuelMachinesPage() {
  const rows = useFuelMachines(undefined, { refetchInterval: 60_000 });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Today's fuel for each machine. Estimates come from the operating figures: check the gauge.</p>
        <RequirePermission perm="fuel.request">
          <Link to="/fuel/requests" className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">
            Request fuel
          </Link>
        </RequirePermission>
      </div>
      {rows.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : rows.isError ? (
        <ErrorState message={problemMessage(rows.error).detail} onRetry={() => void rows.refetch()} />
      ) : rows.data.length === 0 ? (
        <EmptyState icon={FuelIcon} title="No machines with fuel today" />
      ) : (
        <ul aria-label="Machines" className="grid gap-4 lg:grid-cols-2">
          {rows.data.map((r) => (
            <MachineFuel key={r.equipment_id} row={r} />
          ))}
        </ul>
      )}
    </div>
  );
}
