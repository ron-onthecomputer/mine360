import { useMaterialRecords } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, formatQty, STAGE_LABELS } from "@mine360/domain";
import { MATERIAL_STAGES, type MaterialRecord, type MaterialStage } from "@mine360/schemas";
import {
  Button,
  DataTable,
  dataTableColumns,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  NativeSelect,
  NativeSelectOption,
  PageHeader,
} from "@mine360/ui";
import { PlusIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { PeriodPicker } from "../../shared/components/period-picker";
import { periodToParams, usePeriodParam } from "../../shared/hooks/use-period-param";
import { CostPerTonneCard } from "../components/cost-per-tonne-card";
import { FunnelCard } from "../components/funnel-card";
import { MaterialRecordFormView } from "../components/material-record-form";

const col = dataTableColumns<MaterialRecord>();

/** Production: the period funnel, cost per processed tonne and every stage record (INV-16). */
export function ProductionPage() {
  const [period, setPeriod] = usePeriodParam(1);
  const params = useMemo(() => periodToParams(period), [period]);
  const [stage, setStage] = useState<MaterialStage | "">("");
  const records = useMaterialRecords({ ...params, limit: 200, ...(stage ? { stage } : {}) });
  const allInPeriod = useMaterialRecords({ ...params, limit: 200 });
  const [adding, setAdding] = useState(false);
  const stageId = useId();
  const byId = new Map((allInPeriod.data?.items ?? []).map((r) => [r.id, r]));

  const columns = [
    col.accessor("occurred_at", { header: "Measured at", cell: (c) => <time dateTime={c.getValue()}>{formatHarare(c.getValue())}</time> }),
    col.accessor((r) => STAGE_LABELS[r.stage], { id: "stage", header: "Stage" }),
    col.accessor("quantity", { header: "Quantity", cell: (c) => formatQty(c.getValue(), c.row.original.unit) }),
    col.accessor("method", { header: "Method" }),
    col.accessor((r) => [r.from_section, r.to_section].filter(Boolean).join(" → "), {
      id: "route",
      header: "From → to",
      cell: (c) => c.getValue() || <span className="text-muted-foreground">Not given</span>,
    }),
    col.accessor((r) => (r.linked_from_id ? byId.get(r.linked_from_id) : undefined), {
      id: "linked",
      header: "Comes from",
      enableSorting: false,
      enableGlobalFilter: false,
      cell: (c) => {
        const linked = c.getValue() as MaterialRecord | undefined;
        if (!c.row.original.linked_from_id) return <span className="text-muted-foreground">Not linked</span>;
        return linked ? `${STAGE_LABELS[linked.stage]} · ${formatQty(linked.quantity, linked.unit)}` : "Earlier record";
      },
    }),
    col.accessor("confirmed_by_name", { header: "Confirmed by" }),
    col.accessor("reporting_period", { header: "Reporting day" }),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Production funnel"
        description="Each material stage on its own: excavated, delivered, fed, processed and gold recovered."
        actions={<PeriodPicker period={period} onChange={setPeriod} />}
      />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <FunnelCard params={params} />
        </div>
        <RequirePermission perm="report.view">
          <div className="lg:col-span-2">
            <CostPerTonneCard params={params} />
          </div>
        </RequirePermission>
      </div>

      <section aria-labelledby="records-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="records-title" className="text-lg font-medium">
            Material records
          </h2>
          <RequirePermission perm="production.record">
            <Button type="button" onClick={() => setAdding(true)}>
              <PlusIcon aria-hidden="true" />
              Add record
            </Button>
          </RequirePermission>
        </div>
        <DataTable
          caption="Material records"
          columns={columns}
          data={records.data?.items ?? []}
          numericColumns={["quantity"]}
          getRowId={(r) => r.id}
          isLoading={records.isPending}
          error={records.error?.message ?? null}
          onRetry={() => void records.refetch()}
          searchLabel="Search records"
          emptyTitle="No material recorded in this period"
          toolbar={
            <div className="flex flex-col gap-1">
              <Label htmlFor={stageId}>Stage</Label>
              <NativeSelect id={stageId} value={stage} onChange={(e) => setStage(e.target.value as MaterialStage | "")}>
                <NativeSelectOption value="">All stages</NativeSelectOption>
                {MATERIAL_STAGES.map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {STAGE_LABELS[s]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          }
        />
      </section>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add a material record</DialogTitle>
            <DialogDescription>One stage, one measured quantity, and how it was measured.</DialogDescription>
          </DialogHeader>
          {adding ? <MaterialRecordFormView records={allInPeriod.data?.items ?? []} onDone={() => setAdding(false)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
