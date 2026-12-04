import { useEquipmentList } from "@mine360/api-client";
import type { Equipment } from "@mine360/schemas";
import { Button, DataTable, dataTableColumns, VEHICLE_KIND_LABELS, vehicleKind, VehicleIcon } from "@mine360/ui";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { EquipmentDrawer, RegisterEquipmentDialog, RequirePermission } from "@mine360/auth";

const col = dataTableColumns<Equipment>();

/** The machine register; a row opens the machine and its operating figures (?machine=). */
export function RegisterPage() {
  const list = useEquipmentList({ limit: 200 });
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("machine");
  const [registering, setRegistering] = useState(false);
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
      <EquipmentDrawer equipment={selected} onClose={() => open(null)} />
    </>
  );
}
