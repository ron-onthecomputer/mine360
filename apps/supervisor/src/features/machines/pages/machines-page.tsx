import { problemMessage, useEquipmentList, useOperatingProfiles } from "@mine360/api-client";
import { EquipmentDrawer, RegisterEquipmentDialog, RequirePermission, useMe } from "@mine360/auth";
import { formatQty } from "@mine360/domain";
import type { Equipment } from "@mine360/schemas";
import { Button, EmptyState, ErrorState, PageHeader, panelClass, Skeleton, VEHICLE_KIND_LABELS, vehicleKind, VehicleIcon } from "@mine360/ui";
import { ChevronRightIcon, PlusIcon, TruckIcon } from "lucide-react";
import { useState } from "react";
import { useTodayShift } from "../../shared/use-today-shift";

/** One machine with its current figures in a line ("Working 20 L/h · idle 5 L/h · travel 2 L/km"). */
function MachineRow({ machine, sectionName, onOpen }: { machine: Equipment; sectionName: string; onOpen: () => void }) {
  const profiles = useOperatingProfiles(machine.id, { limit: 1 });
  const current = profiles.data?.items[0];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${machine.code}: operating figures`}
        className={panelClass("card", "flex min-h-16 w-full items-center gap-3 p-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring")}
      >
        <VehicleIcon kind={vehicleKind(machine.category)} state="off" className="size-10 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-mono text-lg font-semibold">{machine.code}</span>
          <span className="text-sm text-muted-foreground">
            {VEHICLE_KIND_LABELS[vehicleKind(machine.category)]} · {sectionName} · tank {formatQty(machine.tank_capacity_l, "L")}
          </span>
          <span className="text-sm">
            {profiles.isPending
              ? "Loading figures…"
              : current
                ? `Working ${formatQty(current.working_fuel_l_per_h, "L/h")} · idle ${formatQty(current.idle_fuel_l_per_h, "L/h")} · travel ${formatQty(current.travel_fuel_l_per_km, "L/km")}`
                : "No operating figures yet: add them before release"}
          </span>
        </span>
        <ChevronRightIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      </button>
    </li>
  );
}

/**
 * ADD-21/23: the supervisor's machines. Register a machine, and record each machine's operating
 * figures (tank, bucket, fuel rates). A tank size that differs from the register goes to the
 * Project Manager (INV-04); released deployments keep their figures (INV-05).
 */
export function MachinesPage() {
  const me = useMe();
  const { sectionName } = useTodayShift();
  const list = useEquipmentList({ limit: 200 });
  const mine = (list.data?.items ?? []).filter((m) => m.section_id && (me?.section_ids ?? []).includes(m.section_id));
  const [openId, setOpenId] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);
  const selected = mine.find((m) => m.id === openId) ?? list.data?.items.find((m) => m.id === openId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Machines"
        description="Your sections' machines and their operating figures. New figures apply to releases after they are saved."
        actions={
          <RequirePermission perm="equipment.add">
            <Button type="button" onClick={() => setRegistering(true)}>
              <PlusIcon aria-hidden="true" />
              Register a machine
            </Button>
          </RequirePermission>
        }
      />
      {list.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : list.isError ? (
        <ErrorState message={problemMessage(list.error).detail} onRetry={() => void list.refetch()} />
      ) : mine.length === 0 ? (
        <EmptyState icon={TruckIcon} title="No machines in your sections" description="Register a machine to release it and record its figures." />
      ) : (
        <ul aria-label="Machines" className="flex flex-col gap-2">
          {mine.map((m) => (
            <MachineRow key={m.id} machine={m} sectionName={m.section_id ? sectionName(m.section_id) : ""} onOpen={() => setOpenId(m.id)} />
          ))}
        </ul>
      )}
      {registering ? <RegisterEquipmentDialog onClose={() => setRegistering(false)} onCreated={(m) => setOpenId(m.id)} /> : null}
      <EquipmentDrawer equipment={selected} onClose={() => setOpenId(null)} />
    </div>
  );
}
