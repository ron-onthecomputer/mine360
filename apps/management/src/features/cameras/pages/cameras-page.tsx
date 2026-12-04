import { useCameras, useEquipmentList } from "@mine360/api-client";
import { ErrorState, PageHeader, panelClass, RoadmapBadge, SimulatedBadge, Skeleton } from "@mine360/ui";
import { CrosshairIcon } from "lucide-react";
import { useSearchParams } from "react-router";
import { CameraCard, CameraProblemBanner } from "../components/camera-cards";
import { ObservationsTable } from "../components/observations-table";
import { ReviewQueue } from "../components/review-queue";

/** Not built in the MVP (INV-25): labelled Roadmap, with no working controls. */
function CalibrationPanel() {
  return (
    <section aria-labelledby="calibration-title" className={panelClass("dashed", "flex flex-col gap-2")}>
      <div className="flex flex-wrap items-center gap-2">
        <CrosshairIcon aria-hidden="true" className="size-5" />
        <h2 id="calibration-title" className="text-lg font-medium">
          Calibration
        </h2>
        <RoadmapBadge feature="Camera calibration" />
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        Drawing the gate line and the dig-face zone for each camera, and checking camera scoop counts against weighbridge tickets, comes
        with the camera pilot. Until then the camera feed is simulated and its figures are shown only as camera estimates.
      </p>
    </section>
  );
}

/** Cameras: health, the INV-14 banner, the review queue, all observations and calibration (Roadmap). */
export function CamerasPage() {
  const [params] = useSearchParams();
  const cameras = useCameras({ limit: 200 });
  const machines = useEquipmentList({ limit: 200 });
  const items = cameras.data?.items ?? [];
  const selected = params.get("camera");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cameras"
        description="Camera health and the observations that need a person's decision."
        badges={items.some((c) => c.simulated) ? <SimulatedBadge /> : null}
      />
      <CameraProblemBanner cameras={items} />
      <section aria-labelledby="cameras-title" className="flex flex-col gap-3">
        <h2 id="cameras-title" className="text-lg font-medium">
          Camera health
        </h2>
        {cameras.isPending ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-40" />
            ))}
          </div>
        ) : cameras.error ? (
          <ErrorState message={cameras.error.message} onRetry={() => void cameras.refetch()} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {items.map((c) => (
              <CameraCard key={c.id} camera={c} selected={c.id === selected} />
            ))}
          </div>
        )}
      </section>
      <ReviewQueue cameras={items} machines={machines.data?.items ?? []} focus={params.get("focus") === "review"} />
      <ObservationsTable cameras={items} initialSlow={params.get("focus") === "slow"} />
      <CalibrationPanel />
    </div>
  );
}
