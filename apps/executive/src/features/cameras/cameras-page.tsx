import { problemMessage, useCameras } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { Camera } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, PageHeader, SimulatedBadge, Skeleton, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@mine360/ui";
import { CameraOffIcon, CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";

const HEALTH: Record<Camera["health"], { label: string; icon: LucideIcon; variant: "success" | "warning" | "destructive" | "outline" }> = {
  ok: { label: "Working", icon: CircleCheckIcon, variant: "success" },
  stale: { label: "Stale: no recent frame", icon: TriangleAlertIcon, variant: "warning" },
  offline: { label: "Offline", icon: CircleAlertIcon, variant: "destructive" },
  uncalibrated: { label: "Not calibrated", icon: CircleDashedIcon, variant: "outline" },
};

const PURPOSE: Record<Camera["purpose"], string> = { base_exit: "Base camp exit", scoop_count: "Scoop counting" };

/**
 * Cameras (ADD-80, ADD-85), read only: each camera's health and when it last sent a frame. A camera
 * that is not set up is never shown as healthy; with no cameras, the page says nothing is
 * monitored. Simulated cameras carry their badge (INV-25).
 */
export function CamerasPage() {
  const cameras = useCameras({ limit: 100 }, { refetchInterval: 60_000 });
  const items = cameras.data?.items ?? [];
  const problems = items.filter((c) => c.health !== "ok").length;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Cameras" description="Each camera, what it watches, its health and its last frame. Camera counts are estimates; cameras never count gold." />
      {cameras.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading the cameras" />
      ) : cameras.error ? (
        <ErrorState title={problemMessage(cameras.error).title} message={problemMessage(cameras.error).detail} onRetry={() => void cameras.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={CameraOffIcon} title="No cameras are set up" description="Nothing at Riverbed is monitored by camera yet. Departures and output come from manual and GPS records." />
      ) : (
        <>
          {problems > 0 ? (
            // INV-14: a camera problem is a camera problem, not an operator delay.
            <p className="flex items-center gap-2 border-l-4 border-l-warning bg-warning-soft px-4 py-3 text-sm font-semibold text-warning-soft-foreground">
              <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
              {problems} {problems === 1 ? "camera has" : "cameras have"} a problem: counts from {problems === 1 ? "it" : "them"} are incomplete, and no operator delay is inferred.
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <Table>
              <TableCaption>Cameras at Riverbed</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Camera</TableHead>
                  <TableHead>Watches</TableHead>
                  <TableHead>Machine</TableHead>
                  <TableHead>Health</TableHead>
                  <TableHead>Last frame</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((c) => {
                  const h = HEALTH[c.health];
                  return (
                    <TableRow key={c.id}>
                      <TableHead scope="row" className="text-foreground">
                        <span className="flex flex-wrap items-center gap-2">
                          {c.name}
                          {c.simulated ? <SimulatedBadge /> : null}
                        </span>
                      </TableHead>
                      <TableCell>{PURPOSE[c.purpose]}</TableCell>
                      <TableCell className="font-mono">{c.assigned_equipment_code ?? "—"}</TableCell>
                      <TableCell>
                        <Badge variant={h.variant} data-health={c.health}>
                          <h.icon aria-hidden="true" />
                          <span>{h.label}</span>
                        </Badge>
                      </TableCell>
                      <TableCell>{c.last_frame_at ? formatHarare(c.last_frame_at) : "Never"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
