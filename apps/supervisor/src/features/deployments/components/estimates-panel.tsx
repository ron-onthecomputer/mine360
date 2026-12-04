import { formatQty } from "@mine360/domain";
import type { DeploymentEstimates, EstimateValue } from "@mine360/schemas";
import { Button, EstimateBadge, panelClass, Popover, PopoverContent, PopoverTrigger, SimulatedBadge } from "@mine360/ui";
import { InfoIcon } from "lucide-react";

/** How a figure was worked out. A tap-to-open popover (tooltips do not work on touch screens). */
function Assumptions({ label, value }: { label: string; value: EstimateValue }) {
  if (value.assumptions.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`How ${label} was worked out`}>
          <InfoIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 text-sm">
        <ul className="list-disc space-y-1 pl-4">
          {value.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** A missing figure is never 0 (INV-10): the server's reason is shown instead. */
function valueText(value: EstimateValue): { text: string; missing: boolean } {
  const qty = value.available ? formatQty(value.value, value.unit) : null;
  return qty ? { text: qty, missing: false } : { text: value.assumptions[0] ?? "Not available", missing: true };
}

const FUEL_ROWS: [keyof DeploymentEstimates["fuel"], string][] = [
  ["travel_l", "Travel fuel"],
  ["working_l", "Working fuel"],
  ["idle_l", "Idle fuel"],
  ["total_l", "Total planned fuel"],
  ["remaining_after_return_l", "Remaining after return"],
  ["low_fuel_threshold_l", "Low-fuel threshold at work"],
];

function OutputTile({ label, value }: { label: string; value: EstimateValue }) {
  const { text, missing } = valueText(value);
  return (
    <section aria-label={label} className={panelClass("well", "flex min-w-0 flex-col gap-2 p-4")}>
      <div className="flex flex-wrap items-center gap-1">
        <EstimateBadge kind={value.kind} />
        {value.simulated ? <SimulatedBadge /> : null}
      </div>
      <div className="flex items-start justify-between gap-1">
        <p className={missing ? "text-sm text-muted-foreground" : "tabular text-2xl font-normal"}>{text}</p>
        <Assumptions label={label} value={value} />
      </div>
    </section>
  );
}

/**
 * Server estimates (claude.md §4: never computed in the page). Expected, camera estimate and
 * measured sit side by side and are never merged (INV-11).
 */
export function EstimatesPanel({ estimates }: { estimates: DeploymentEstimates }) {
  const { output, fuel, scoops } = estimates;
  const tiles: [string, EstimateValue][] = [
    ["Expected output", output.expected_t],
    ["Camera estimate", output.camera_estimate_t],
    ...(output.gps_estimate?.available ? ([["GPS estimate", output.gps_estimate]] as [string, EstimateValue][]) : []),
    ...(output.forecast_t.available ? ([["Forecast", output.forecast_t]] as [string, EstimateValue][]) : []),
    ["Measured output", output.measured_t],
  ];
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="output-heading" className="flex flex-col gap-2">
        <h3 id="output-heading" className="text-base font-medium">
          Output (t)
        </h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {tiles.map(([label, value]) => (
            <OutputTile key={label} label={label} value={value} />
          ))}
        </div>
        {scoops.expected !== null || scoops.accepted !== null ? (
          <p className="text-sm text-muted-foreground">
            Scoops: {scoops.expected ?? "—"} expected · {scoops.accepted ?? "no camera"} accepted by the camera
          </p>
        ) : null}
      </section>
      <section aria-labelledby="fuel-heading" className="flex flex-col gap-2">
        <h3 id="fuel-heading" className="text-base font-medium">
          Fuel (L)
        </h3>
        <dl className={panelClass("list")}>
          {FUEL_ROWS.map(([key, label]) => {
            const value = fuel[key];
            const { text, missing } = valueText(value);
            return (
              <div key={key} className="flex min-h-row items-center justify-between gap-2 px-3 py-1">
                <dt className="flex flex-wrap items-center gap-2 text-sm">
                  {label}
                  <EstimateBadge kind={value.kind} />
                </dt>
                <dd className="flex items-center gap-1">
                  <span className={missing ? "text-sm text-muted-foreground" : "tabular font-semibold"}>{text}</span>
                  <Assumptions label={label} value={value} />
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
    </div>
  );
}
