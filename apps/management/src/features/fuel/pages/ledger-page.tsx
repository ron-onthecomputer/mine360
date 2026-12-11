import { useEquipmentList, useFuelMovements, useFuelTanks } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, formatQty } from "@mine360/domain";
import type { FuelMovement } from "@mine360/schemas";
import {
  Badge,
  Button,
  DataTable,
  dataTableColumns,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ErrorState,
  Label,
  NativeSelect,
  NativeSelectOption,
  Skeleton,
} from "@mine360/ui";
import { ArrowDownToLineIcon, ArrowUpFromLineIcon, ClipboardCheckIcon, ScaleIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { CountForm } from "../components/count-form";
import { DeliveryPrices, StockValue } from "../components/fuel-prices";
import { MovementForm } from "../components/movement-form";
import { TankCard } from "../components/tank-cards";

const KIND: Record<FuelMovement["kind"], { label: string; icon: LucideIcon; variant: "info" | "secondary" | "warning" }> = {
  delivery: { label: "Delivery", icon: ArrowDownToLineIcon, variant: "info" },
  issue: { label: "Issue", icon: ArrowUpFromLineIcon, variant: "secondary" },
  count_adjustment: { label: "Count adjustment", icon: ScaleIcon, variant: "warning" },
};

/** Litres as they move the book balance: in (+) for deliveries, out (−) for issues. */
function signedLitres(m: FuelMovement): string {
  const signed = m.kind === "issue" ? -m.litres : m.litres;
  const text = formatQty(Math.abs(signed), "L") ?? "";
  return signed > 0 ? `+${text}` : signed < 0 ? `−${text}` : text;
}

const col = dataTableColumns<FuelMovement>();

type DialogKind = "delivery" | "issue" | "count" | null;

const DIALOG_TITLE: Record<Exclude<DialogKind, null>, { title: string; description: string }> = {
  delivery: { title: "Record a delivery", description: "Fuel received into a tank, with the delivery note." },
  issue: { title: "Record an issue", description: "Fuel issued from a tank to one machine. The machine is required." },
  count: { title: "Record a dip count", description: "The litres physically counted in a tank. The book balance is set to the count." },
};

/** Tanks (book balance + last count) and the diesel ledger. Only real movements are ledger lines. */
export function LedgerPage() {
  const tanks = useFuelTanks({ limit: 200 });
  const machines = useEquipmentList({ limit: 200 });
  const [tankId, setTankId] = useState("");
  const movements = useFuelMovements({ limit: 200, ...(tankId ? { tank_id: tankId } : {}) });
  const [dialog, setDialog] = useState<DialogKind>(null);
  const filterId = useId();
  const tankItems = tanks.data?.items ?? [];
  const tankName = new Map(tankItems.map((t) => [t.id, t.name]));

  const columns = [
    col.accessor("occurred_at", { header: "When", cell: (c) => <time dateTime={c.getValue()}>{formatHarare(c.getValue())}</time> }),
    col.accessor((m) => tankName.get(m.tank_id) ?? m.tank_id, { id: "tank", header: "Tank" }),
    col.accessor("kind", {
      header: "Entry",
      cell: (c) => {
        const { label, icon: Icon, variant } = KIND[c.getValue()];
        return (
          <Badge variant={variant}>
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </Badge>
        );
      },
    }),
    col.accessor((m) => (m.kind === "issue" ? -m.litres : m.litres), { id: "litres", header: "Litres (L)", cell: (c) => signedLitres(c.row.original) }),
    col.accessor((m) => m.equipment_code ?? "", {
      id: "machine",
      header: "Machine",
      cell: (c) =>
        c.getValue() ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold">{c.getValue()}</span>
            {/* ADD-58: recorded, and flagged for the Boss. */}
            {c.row.original.beyond_plan ? (
              <Badge variant="warning">
                <TriangleAlertIcon aria-hidden="true" />
                Beyond the day's plan
              </Badge>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    }),
    col.accessor((m) => m.evidence ?? "", {
      id: "evidence",
      header: "Evidence",
      cell: (c) => c.getValue() || <span className="text-muted-foreground">None given</span>,
    }),
    col.accessor("recorded_by_name", { header: "Recorded by" }),
    // ADD-26: what the issue buys, an estimate (never a ledger figure, INV-18).
    col.accessor((m) => m.issue_estimate?.next_refill_at ?? "", {
      id: "estimate",
      header: "Next refill · output (estimate)",
      cell: (c) => {
        const e = c.row.original.issue_estimate;
        if (!e) return <span className="text-muted-foreground">—</span>;
        if (!e.available) return <span className="text-sm text-muted-foreground">{e.assumptions.at(-1)}</span>;
        return (
          <span className="flex flex-col text-sm" title={e.assumptions.join(" · ")}>
            <span className="tabular font-medium">
              {e.next_refill_at ? `~${formatHarare(e.next_refill_at, "time")}` : "—"} · {formatQty(e.working_h, "h") ?? "—"} working
            </span>
            <span className="text-muted-foreground">{e.expected_output_t != null ? `~${formatQty(e.expected_output_t, "t")} expected` : "No output figures"}</span>
          </span>
        );
      },
    }),
  ];

  const ready = tankItems.length > 0;
  const close = () => setDialog(null);

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="tanks-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="tanks-title" className="text-lg font-medium">
            Tanks
          </h2>
          <div className="flex flex-wrap gap-2">
            <RequirePermission perm="fuel.issue">
              <Button type="button" disabled={!ready} onClick={() => setDialog("issue")}>
                <ArrowUpFromLineIcon aria-hidden="true" />
                Record issue
              </Button>
              <Button type="button" variant="outline" disabled={!ready} onClick={() => setDialog("delivery")}>
                <ArrowDownToLineIcon aria-hidden="true" />
                Record delivery
              </Button>
            </RequirePermission>
            <RequirePermission perm="fuel.count">
              <Button type="button" variant="outline" disabled={!ready} onClick={() => setDialog("count")}>
                <ClipboardCheckIcon aria-hidden="true" />
                Record count
              </Button>
            </RequirePermission>
          </div>
        </div>
        {tanks.isPending ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Skeleton className="h-48" />
            <Skeleton className="h-48" />
          </div>
        ) : tanks.error ? (
          <ErrorState message={tanks.error.message} onRetry={() => void tanks.refetch()} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {tankItems.map((t) => (
              <TankCard key={t.id} tank={t} />
            ))}
          </div>
        )}
      </section>

      {/* additions.md §L (CQ-84): what the fuel cost, oldest delivery first. */}
      <section aria-labelledby="prices-title" className="flex flex-col gap-3">
        <h2 id="prices-title" className="text-lg font-medium">
          Diesel prices and stock value
        </h2>
        <p className="text-sm text-muted-foreground">
          Fuel leaves each tank oldest delivery first, at that delivery's price. The Fuel Controller records each delivery's quotation or invoice; the cashier checks it against the document.
        </p>
        <StockValue />
        <DeliveryPrices deliveries={(movements.data?.items ?? []).filter((m) => m.kind === "delivery")} />
      </section>

      <section aria-labelledby="ledger-title" className="flex flex-col gap-3">
        <h2 id="ledger-title" className="text-lg font-medium">
          Movements ledger
        </h2>
        <p className="text-sm text-muted-foreground">
          Deliveries, issues and count adjustments as recorded at the store. Estimated burn is never a ledger line; compare it on the
          Reconciliation tab.
        </p>
        <DataTable
          caption="Fuel movements ledger"
          columns={columns}
          data={movements.data?.items ?? []}
          numericColumns={["litres"]}
          getRowId={(m) => m.id}
          isLoading={movements.isPending}
          error={movements.error?.message ?? null}
          onRetry={() => void movements.refetch()}
          searchLabel="Search the ledger"
          emptyTitle="No movements recorded"
          toolbar={
            <div className="flex flex-col gap-1">
              <Label htmlFor={filterId}>Tank</Label>
              <NativeSelect id={filterId} value={tankId} onChange={(e) => setTankId(e.target.value)}>
                <NativeSelectOption value="">All tanks</NativeSelectOption>
                {tankItems.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          }
        />
      </section>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-lg">
          {dialog ? (
            <>
              <DialogHeader>
                <DialogTitle>{DIALOG_TITLE[dialog].title}</DialogTitle>
                <DialogDescription>{DIALOG_TITLE[dialog].description}</DialogDescription>
              </DialogHeader>
              {dialog === "count" ? (
                <CountForm tanks={tankItems} onDone={close} />
              ) : (
                <MovementForm key={dialog} kind={dialog} tanks={tankItems} machines={machines.data?.items ?? []} onDone={close} />
              )}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
