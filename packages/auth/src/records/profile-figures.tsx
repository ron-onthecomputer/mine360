import { formatHarare, formatQty } from "@mine360/domain";
import type { OperatingProfile } from "@mine360/schemas";

const ROWS: { key: keyof OperatingProfile; label: string; unit: string }[] = [
  { key: "tank_capacity_l", label: "Tank", unit: "L" },
  { key: "bucket_size_m3", label: "Bucket", unit: "m3" },
  { key: "typical_fill_pct", label: "Typical fill", unit: "%" },
  { key: "travel_fuel_l_per_km", label: "Travel fuel", unit: "L/km" },
  { key: "travel_speed_kmh", label: "Travel speed", unit: "km/h" },
  { key: "working_fuel_l_per_h", label: "Working fuel", unit: "L/h" },
  { key: "idle_fuel_l_per_h", label: "Idle fuel", unit: "L/h" },
  { key: "normal_cycle_s", label: "Normal cycle", unit: "s" },
  { key: "min_reserve_l", label: "Minimum reserve", unit: "L" },
  { key: "material_density_t_per_m3", label: "Material density", unit: "t/m³" },
];

/** One version of a machine's operating figures, every figure with its unit. */
export function ProfileFigures({ profile }: { profile: OperatingProfile }) {
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {ROWS.map(({ key, label, unit }) => {
          const value = profile[key];
          const text = typeof value === "number" ? formatQty(value, unit, { digits: 2 }) : null;
          return (
            <div key={key} className="flex justify-between gap-2 border-b border-border/60 py-0.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums">{text ?? <span className="text-muted-foreground">Not set</span>}</dd>
            </div>
          );
        })}
      </dl>
      <p className="text-xs text-muted-foreground">
        Source: {profile.figures_source} · checked by {profile.checked_by_name} · saved {formatHarare(profile.created_at, "datetime")}
      </p>
    </div>
  );
}
