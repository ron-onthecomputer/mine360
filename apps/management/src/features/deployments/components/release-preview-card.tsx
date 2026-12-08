import { formatHarare, formatQty, releasePreview, type PreviewInputs } from "@mine360/domain";
import type { OperatingProfile } from "@mine360/schemas";
import { Badge, cn, EstimateBadge, noteClass, panelClass } from "@mine360/ui";
import { CalculatorIcon, TriangleAlertIcon } from "lucide-react";

/**
 * Live PREVIEW for the release form (claude.md §4). It is not saved: the deployment's estimates
 * come from the server after release, from the frozen figures.
 */
export function ReleasePreviewCard({ profile, inputs }: { profile: OperatingProfile | null; inputs: PreviewInputs }) {
  if (!profile) {
    return (
      <aside aria-label="Preview" className={panelClass("dashed", "text-sm text-muted-foreground")}>
        Choose an excavator to see a preview of planned fuel and expected output.
      </aside>
    );
  }
  const p = releasePreview(profile, inputs);
  const rows: [string, number | null, string][] = [
    ["Travel fuel", p.travel_l, "L"],
    ["Working fuel", p.working_l, "L"],
    ["Idle fuel", p.idle_l, "L"],
    ["Total planned fuel", p.total_l, "L"],
    ["Remaining after return", p.remaining_after_return_l, "L"],
    ["Low-fuel threshold at work", p.low_fuel_threshold_l, "L"],
    ["Expected scoops", p.expected_scoops, "scoops"],
    ["Expected output", p.expected_t, "t"],
  ];
  const short = p.remaining_after_return_l < p.low_fuel_threshold_l;
  return (
    <aside aria-labelledby="preview-heading" className={panelClass("dashed", "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="preview-heading" className="flex items-center gap-2 text-base font-medium">
          <CalculatorIcon aria-hidden="true" className="size-4" />
          Preview
        </h2>
        <Badge variant="outline">Not saved</Badge>
        <EstimateBadge kind="expected" />
      </div>
      <dl className="grid grid-cols-fill-auto gap-x-3 gap-y-1 text-sm">
        {rows.map(([label, value, unit]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="tabular text-right font-semibold">
              {value === null ? "No bucket figures" : unit === "scoops" ? String(value) : formatQty(value, unit)}
            </dd>
          </div>
        ))}
      </dl>
      {short ? (
        <p role="note" className={cn(noteClass("warning"), "flex items-start gap-2 text-sm font-semibold")}>
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Fuel left after return is below the low-fuel threshold. Add fuel before release or shorten the plan.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Using the machine's current figures ({profile.figures_source}, valid from {formatHarare(profile.valid_from, "date")}). The
        deployment's own estimates come from the server after release.
      </p>
    </aside>
  );
}
