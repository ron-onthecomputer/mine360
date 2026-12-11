import { useOperatingProfiles } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { Equipment } from "@mine360/schemas";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ErrorState,
  panelClass,
  Skeleton,
  VEHICLE_KIND_LABELS,
  vehicleKind,
  VehicleIcon,
} from "@mine360/ui";
import { CircleCheckIcon, HistoryIcon, PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { RequirePermission } from "../components";
import { useMe } from "../session";
import { NewProfileForm } from "./operating-figures";
import { ProfileFigures } from "./profile-figures";

export interface EquipmentDrawerProps {
  equipment: Equipment | null;
  onClose: () => void;
  /** More of the machine's record below its operating figures (e.g. its hire, ADD-78). */
  children?: ReactNode;
}

/**
 * A machine and the history of its operating figures, newest first, in a centred dialog. Versions are never edited in
 * place: a change is a new version (INV-05 keeps released deployments on the version they used).
 */
export function EquipmentDrawer({ equipment, onClose, children }: EquipmentDrawerProps) {
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const profiles = useOperatingProfiles(equipment?.id ?? "", { limit: 100 }, { enabled: equipment !== null });
  const versions = [...(profiles.data?.items ?? [])].sort((a, b) => b.valid_from.localeCompare(a.valid_from));
  const current = versions[0] ?? null;

  return (
    <Dialog
      open={equipment !== null}
      onOpenChange={(open) => {
        if (!open) {
          setAdding(false);
          onClose();
        }
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        {equipment ? (
          <>
            <DialogHeader className="border-b px-6 py-5">
              <DialogTitle className="flex items-center gap-3">
                <VehicleIcon kind={vehicleKind(equipment.category)} state="off" className="size-10" />
                <span className="font-mono text-2xl">{equipment.code}</span>
              </DialogTitle>
              <DialogDescription>
                {VEHICLE_KIND_LABELS[vehicleKind(equipment.category)]} · {equipment.make_model ?? "Make not recorded"} · tank{" "}
                {equipment.tank_capacity_l} L (register) · register version {equipment.version}
              </DialogDescription>
            </DialogHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-medium">Operating figures</h3>
                {!adding ? (
                  <RequirePermission perm="equipment.operating_profile.edit">
                    <Button type="button" onClick={() => setAdding(true)}>
                      <PlusIcon aria-hidden="true" />
                      New version
                    </Button>
                  </RequirePermission>
                ) : null}
              </div>
              {adding ? (
                <div className={panelClass("well", "p-4")}>
                  <NewProfileForm equipment={equipment} current={current} checkerName={me?.name ?? "you"} onDone={() => setAdding(false)} />
                </div>
              ) : null}
              {profiles.isPending ? (
                <Skeleton className="h-48 w-full" aria-label="Loading the operating figures" />
              ) : profiles.error ? (
                <ErrorState
                  message={profiles.error.status === 403 ? "Your role cannot see operating figures." : profiles.error.message}
                  onRetry={() => void profiles.refetch()}
                />
              ) : versions.length === 0 ? (
                <p className="text-muted-foreground">No operating figures recorded yet.</p>
              ) : (
                <ol aria-label="Versions, newest first" className="flex flex-col gap-3">
                  {versions.map((p, i) => (
                    <li key={p.id} className={panelClass("well", "flex flex-col gap-2")} aria-label={`Version from ${formatHarare(p.valid_from, "datetime")}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">Valid from {formatHarare(p.valid_from, "datetime")}</span>
                        {i === 0 ? (
                          <Badge variant="success">
                            <CircleCheckIcon aria-hidden="true" />
                            Current
                          </Badge>
                        ) : (
                          <Badge variant="outline">
                            <HistoryIcon aria-hidden="true" />
                            Earlier version
                          </Badge>
                        )}
                      </div>
                      <ProfileFigures profile={p} />
                    </li>
                  ))}
                </ol>
              )}
              {children}
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
