import { useEquipmentList } from "@mine360/api-client";
import type { Equipment } from "@mine360/schemas";
import { Button, DataTable, dataTableColumns, VEHICLE_KIND_LABELS, vehicleKind, VehicleIcon } from "@mine360/ui";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { EquipmentDrawer, RegisterEquipmentDialog, RequirePermission, usePermission } from "@mine360/auth";
import { CarryCapacityDialog } from "../components/carry-capacity-dialog";
import { HireSection } from "../components/hire-section";

const col = dataTableColumns<Equipment>();

/** The machine register; a row opens the machine and its operating figures (?machine=). */
export function RegisterPage() {
  const list = useEquipmentList({ limit: 200 });
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("machine");
  const [registering, setRegistering] = useState(false);
  const [loadFor, setLoadFor] = useState<Equipment | null>(null);
  const canEditRegister = usePermission("equipment.register.edit");
  const items = list.data?.items ?? [];
  const selected = items.find((e) => e.id === selectedId) ?? null;
  const open = (id: string | null) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (id) p.set("machine", id);
        else p.delete("machine");
        return p;
      },
      { replace: true },
    );

  const columns = [
    col.accessor("code", {
      header: "Machine",
      cell: (c) => (
        <span className="flex items-center gap-2 font-mono font-semibold">
          <VehicleIcon kind={vehicleKind(c.row.original.category)} state="off" className="size-7" />
          {c.getValue()}
        </span>
      ),
    }),
    col.accessor((e) => VEHICLE_KIND_LABELS[vehicleKind(e.category)], { id: "type", header: "Type" }),
    col.accessor((e) => e.make_model ?? "", { id: "make_model", header: "Make and model" }),
    col.accessor("tank_capacity_l", { header: "Tank (L)" }),
    // ADD-50: a tipper's designed load: what one trip counted at the gate stands for.
    col.accessor((e) => e.designed_capacity_t ?? "", {
      id: "load",
      header: "Load per trip (t)",
      cell: (c) => {
        const machine = c.row.original;
        if (machine.category !== "tipper") return <span className="text-muted-foreground">—</span>;
        return (
          <span className="inline-flex flex-wrap items-center gap-2">
            {machine.designed_capacity_t ? <span className="tabular-nums">{machine.designed_capacity_t}</span> : <span className="font-semibold">Not set</span>}
            {canEditRegister ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setLoadFor(machine)}>
                <span aria-hidden="true">Set load</span>
                <span className="sr-only">{`Set load for ${machine.code}`}</span>
              </Button>
            ) : null}
          </span>
        );
      },
    }),
    col.accessor("status", { header: "Status", cell: (c) => <span className="capitalize">{c.getValue()}</span> }),
    col.display({
      id: "actions",
      header: "Details",
      cell: (c) => (
        <Button type="button" variant="outline" size="sm" onClick={() => open(c.row.original.id)} aria-label={`Open ${c.row.original.code}`}>
          Open
        </Button>
      ),
    }),
  ];

  return (
    <>
      <RequirePermission perm="equipment.add">
        <Button type="button" className="self-start" onClick={() => setRegistering(true)}>
          <PlusIcon aria-hidden="true" />
          Register a machine
        </Button>
      </RequirePermission>
      {registering ? <RegisterEquipmentDialog onClose={() => setRegistering(false)} onCreated={(m) => open(m.id)} /> : null}
      {loadFor ? <CarryCapacityDialog machine={loadFor} onClose={() => setLoadFor(null)} /> : null}
      <DataTable
        caption="Machine register"
        columns={columns}
        data={items}
        numericColumns={["tank_capacity_l"]}
        getRowId={(e) => e.id}
        isLoading={list.isPending}
        error={list.error?.message ?? null}
        onRetry={() => void list.refetch()}
        searchLabel="Search machines"
        emptyTitle="No machines in the register"
      />
      <EquipmentDrawer equipment={selected} onClose={() => open(null)}>
        {selected ? <HireSection equipment={selected} /> : null}
      </EquipmentDrawer>
    </>
  );
}
