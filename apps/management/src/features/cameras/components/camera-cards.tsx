import { formatHarare } from "@mine360/domain";
import type { Camera, CameraHealth } from "@mine360/schemas";
import { Alert, AlertDescription, AlertTitle, Badge, cn, SimulatedBadge } from "@mine360/ui";
import { VideoOffIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { hasCameraProblem, HEALTH, PURPOSE } from "../lib/labels";

export function CameraHealthBadge({ health }: { health: CameraHealth }) {
  const { label, icon: Icon, variant } = HEALTH[health];
  return (
    <Badge variant={variant} data-health={health}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

const lastFrame = (camera: Camera) => (camera.last_frame_at ? formatHarare(camera.last_frame_at) : null);

/**
 * INV-14: whenever a camera is offline or stale, operator-delay alerts that depend on it are
 * suspended. Delays near these cameras are a camera problem, never an operator accusation.
 */
export function CameraProblemBanner({ cameras }: { cameras: readonly Camera[] }) {
  const affected = cameras.filter(hasCameraProblem);
  if (affected.length === 0) return null;
  return (
    <Alert variant="warning" aria-label="Camera problem">
      <VideoOffIcon aria-hidden="true" />
      <AlertTitle>Camera problem — operator-delay alerts are suspended</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        <p>
          While a camera is offline or stale, Mine360 does not raise late-departure or slow-work alerts that depend on it. Any gap in its
          counts is a camera problem, not an operator delay.
        </p>
        <ul className="list-disc pl-5">
          {affected.map((c) => (
            <li key={c.id}>
              <span className="font-semibold">{c.name}</span> — {HEALTH[c.health].label.toLowerCase()}
              {lastFrame(c) ? `, last frame ${lastFrame(c)}` : ", no frame received"}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

export interface CameraCardProps {
  camera: Camera;
  /** Highlight and scroll to this card (e.g. opened from a notification). */
  selected?: boolean;
}

export function CameraCard({ camera, selected = false }: CameraCardProps) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const frame = lastFrame(camera);
  return (
    <section
      ref={ref}
      aria-label={camera.name}
      aria-current={selected || undefined}
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-card p-4 text-card-foreground",
        hasCameraProblem(camera) && "border-warning/60",
        selected && "ring-3 ring-ring",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-medium">{camera.name}</h3>
        <CameraHealthBadge health={camera.health} />
      </div>
      <dl className="grid grid-cols-label gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Watches</dt>
        <dd>{PURPOSE[camera.purpose]}</dd>
        <dt className="text-muted-foreground">Machine</dt>
        <dd>
          {camera.assigned_equipment_code ? (
            <span className="font-mono font-semibold">{camera.assigned_equipment_code}</span>
          ) : (
            <span className="text-muted-foreground">Not assigned — sees every machine at the gate</span>
          )}
        </dd>
        <dt className="text-muted-foreground">Last frame</dt>
        <dd className="tabular">{frame ?? <span className="text-muted-foreground">No frame received</span>}</dd>
      </dl>
      {camera.simulated ? <SimulatedBadge className="self-start" /> : null}
    </section>
  );
}
