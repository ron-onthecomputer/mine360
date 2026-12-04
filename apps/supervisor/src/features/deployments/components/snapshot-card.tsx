import { formatHarare, formatQty } from "@mine360/domain";
import type { OperatingProfile } from "@mine360/schemas";
import { LockIcon } from "lucide-react";
import { panelClass } from "@mine360/ui";

const ROWS: [string, (p: OperatingProfile) => string | null][] = [
  ["Tank", (p) => formatQty(p.tank_capacity_l, "L")],
  ["Bucket", (p) => formatQty(p.bucket_size_m3, "m3")],
  ["Typical fill", (p) => formatQty(p.typical_fill_pct, "%")],
  ["Normal cycle", (p) => formatQty(p.normal_cycle_s, "s")],
  ["Material density", (p) => formatQty(p.material_density_t_per_m3, "t/m³", { digits: 2 })],
  ["Travel fuel", (p) => formatQty(p.travel_fuel_l_per_km, "L/km", { digits: 2 })],
  ["Travel speed", (p) => formatQty(p.travel_speed_kmh, "km/h")],
  ["Working fuel", (p) => formatQty(p.working_fuel_l_per_h, "L/h", { digits: 1 })],
  ["Idle fuel", (p) => formatQty(p.idle_fuel_l_per_h, "L/h", { digits: 1 })],
  ["Minimum reserve", (p) => formatQty(p.min_reserve_l, "L")],
];

/**
 * The operating figures frozen when this deployment was released (INV-05). Later changes to the
 * machine's figures do not change this deployment.
 */
export function SnapshotCard({ snapshot }: { snapshot: OperatingProfile }) {
  return (
    <section aria-labelledby="snapshot-heading" className={panelClass("card", "flex flex-col gap-3")}>
      <div className="flex flex-col gap-1">
        <h3 id="snapshot-heading" className="flex items-center gap-2 text-base font-medium">
          <LockIcon aria-hidden="true" className="size-4" />
          Operating figures (frozen at release)
        </h3>
        <p className="text-sm text-muted-foreground">
          Source: {snapshot.figures_source} · checked by {snapshot.checked_by_name} · valid from{" "}
          {formatHarare(snapshot.valid_from, "date")}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {ROWS.map(([label, get]) => (
          <div key={label} className="flex justify-between gap-2 border-b py-1">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular font-semibold">{get(snapshot) ?? "Not set"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
