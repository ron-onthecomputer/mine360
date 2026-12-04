import { useDeploymentEstimates, type ProblemError } from "@mine360/api-client";
import { formatDuration, formatHarare, formatQty } from "@mine360/domain";
import type { Deployment, EstimateValue } from "@mine360/schemas";
import { Alert, AlertDescription, Button, EstimateBadge, Skeleton, StatusBadge, VEHICLE_KIND_LABELS, VehicleIcon, VehicleStateLabel } from "@mine360/ui";
import { ArrowRightIcon, SatelliteDishIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { lastSeenText } from "../layers/features";
import type { VehicleSample } from "../live/positions-store";

export interface VehiclePanelProps {
  vehicle: VehicleSample;
  nowMs: number;
  /** The machine's active deployment today (primary or support), if any. */
  deployment: Deployment | null;
  /** Where the deployment link goes, e.g. (id) => `/deployments/${id}`. Omit to show no link. */
  deploymentHref?: (deploymentId: string) => string;
  /** State of the 15-minute track request. */
  trackError: ProblemError | null;
  onClose: () => void;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-label items-baseline gap-2 py-1.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

/** One server estimate with its kind badge and unit (INV-11); never shown as 0 when missing. */
function EstimateFigure({ value, missing }: { value: EstimateValue; missing: string }) {
  const text = value.available ? formatQty(value.value, value.unit, { digits: 0 }) : null;
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        {text ? <span className="font-semibold tabular-nums">{text}</span> : <span className="text-muted-foreground">{missing}</span>}
        <EstimateBadge kind={value.kind} />
      </span>
      {text && value.assumptions.length > 0 && (
        <span className="text-xs text-muted-foreground">{value.assumptions.join(" · ")}</span>
      )}
    </span>
  );
}

function FuelFigures({ deployment }: { deployment: Deployment }) {
  const estimates = useDeploymentEstimates(deployment.id);
  if (estimates.isPending) return <Skeleton className="h-10 w-full" aria-label="Loading the fuel estimate" />;
  if (estimates.error) {
    return (
      <span className="text-muted-foreground">
        {estimates.error.status === 403 ? "Not available to your role" : "Could not load the estimate"}
      </span>
    );
  }
  const fuel = estimates.data.fuel;
  return (
    <span className="flex flex-col gap-2">
      <EstimateFigure value={fuel.remaining_after_return_l} missing="Not available — no fuel figures" />
      <span className="text-xs text-muted-foreground">Low-fuel threshold</span>
      <EstimateFigure value={fuel.low_fuel_threshold_l} missing="Not available" />
    </span>
  );
}

/** Details of the clicked machine: code, operator, state + duration, speed, fuel estimate, deployment link. */
export function VehiclePanel({ vehicle: v, nowMs, deployment, deploymentHref, trackError, onClose }: VehiclePanelProps) {
  const inState = formatDuration(Math.max(0, (nowMs - v.stateSinceMs) / 1000));
  return (
    <section aria-labelledby="vehicle-panel-title" className="flex flex-col gap-3 rounded-2xl bg-card p-5 shadow-card ring-1 ring-border">
      <header className="flex items-start gap-3">
        <VehicleIcon kind={v.kind} state={v.state} title={VEHICLE_KIND_LABELS[v.kind]} className="size-12" />
        <div className="min-w-0 flex-1">
          <h2 id="vehicle-panel-title" className="font-mono text-xl font-semibold">
            {v.code}
          </h2>
          <p className="text-sm text-muted-foreground">{VEHICLE_KIND_LABELS[v.kind]}</p>
        </div>
        <Button type="button" variant="ghost" size="icon-round" aria-label={`Close ${v.code} details`} onClick={onClose}>
          <XIcon aria-hidden="true" />
        </Button>
      </header>

      {v.stale && (
        // INV-14: a silent tracker is a device problem; say so, and accuse no one.
        <Alert variant="info">
          <SatelliteDishIcon aria-hidden="true" />
          <AlertDescription>
            No GPS signal — {lastSeenText(v, nowMs)}. Shown at its last known position; this is a tracker or coverage problem,
            not a record of what the operator did.
          </AlertDescription>
        </Alert>
      )}

      <dl className="divide-y divide-border">
        <Row label="State">
          <span className="flex flex-wrap items-center gap-x-2">
            <VehicleStateLabel state={v.state} />
            <span className="tabular-nums text-muted-foreground">{v.stale ? lastSeenText(v, nowMs) : `for ${inState}`}</span>
          </span>
        </Row>
        <Row label="Operator">{v.operatorName ?? <span className="text-muted-foreground">Not reported</span>}</Row>
        <Row label="Speed (km/h)">
          {v.stale ? <span className="text-muted-foreground">Unknown — no signal</span> : <span className="tabular-nums">{formatQty(v.speedKmh, "km/h", { digits: 0 })}</span>}
        </Row>
        <Row label="Last GPS fix">
          <span className="tabular-nums">{formatHarare(new Date(v.lastSeenMs).toISOString(), "smart", new Date(nowMs))}</span>
        </Row>
        <Row label="Fuel left at return (L)">
          {deployment ? <FuelFigures deployment={deployment} /> : <span className="text-muted-foreground">Not available — no active deployment</span>}
        </Row>
        <Row label="Deployment">
          {deployment ? (
            <span className="flex flex-col items-start gap-2">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{deployment.primary_equipment.code}</span>
                <StatusBadge status={deployment.status} />
              </span>
              {deploymentHref && (
                <Button asChild variant="outline" className="h-control">
                  <Link to={deploymentHref(deployment.id)}>
                    Open deployment
                    <ArrowRightIcon aria-hidden="true" />
                  </Link>
                </Button>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">No active deployment today</span>
          )}
        </Row>
      </dl>

      <p className="text-xs text-muted-foreground">
        {trackError
          ? trackError.status === 403
            ? "Trail history is not available to your role; the trail shows positions received since you opened the map."
            : "Trail history could not be loaded; the trail shows positions received since you opened the map."
          : "The blue line on the map is this machine's trail for the last 15 minutes (GPS)."}
      </p>
    </section>
  );
}
