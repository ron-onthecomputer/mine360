import { problemMessage, useEquipmentList, useHireAgreements } from "@mine360/api-client";
import { formatMoney } from "@mine360/domain";
import { Button, EmptyState, ErrorState, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { TruckIcon } from "lucide-react";
import { useSearchParams } from "react-router";
import { HireSection } from "../components/hire-section";

const PER: Partial<Record<string, string>> = { hourly: "an hour", daily: "a day", weekly: "a week" };

/**
 * Expenses › Rented machines (ADD-78, additions.md §L): every hire agreement with what it has cost,
 * what is owed to the owner, and its overtime terms; one opens to its agreement, time and money.
 */
export function RentedMachinesPage() {
  const hires = useHireAgreements({ limit: 100 });
  const equipment = useEquipmentList({ limit: 200 });
  const [params, setParams] = useSearchParams();
  const items = hires.data?.items ?? [];
  const selectedId = params.get("machine") ?? items.find((h) => h.agreement.status === "active")?.agreement.equipment.id ?? null;
  const machine = (equipment.data?.items ?? []).find((e) => e.id === selectedId) ?? null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Rented machines" />
      {hires.isPending || equipment.isPending ? (
        <Skeleton className="h-40 w-full" aria-label="Loading hire agreements" />
      ) : hires.error ? (
        <ErrorState title={problemMessage(hires.error).title} message={problemMessage(hires.error).detail} onRetry={() => void hires.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={TruckIcon} title="No rented machines" description="Record a hire agreement from Setup › Equipment, on the machine." />
      ) : (
        <ul aria-label="Hire agreements" className="grid gap-3 md:grid-cols-2">
          {items.map(({ agreement, totals }) => (
            <li key={agreement.id} className={panelClass("card", "flex flex-col gap-1 text-sm")}>
              <p className="text-base font-semibold">
                {agreement.equipment.code} · {agreement.supplier}
              </p>
              <p>
                {formatMoney(agreement.rate)} {PER[agreement.rate_basis] ?? `(${agreement.rate_basis_note ?? "other basis"})`} · {agreement.status === "active" ? "on hire" : "ended"}
              </p>
              <p>
                Cost so far {totals.cost_incurred ? formatMoney(totals.cost_incurred) : "not calculated"} · owed {formatMoney(totals.balance)}
                {totals.overtime_h !== null ? ` · ${totals.overtime_h} h overtime` : " · no overtime terms"}
                {totals.unverified_entries > 0 ? ` · ${totals.unverified_entries} day(s) to verify` : ""}
              </p>
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setParams({ machine: agreement.equipment.id }, { replace: true })}>
                Open {agreement.equipment.code}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {machine ? <HireSection equipment={machine} /> : null}
    </div>
  );
}
