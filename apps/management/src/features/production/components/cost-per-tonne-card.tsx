import { useCostPerTonne } from "@mine360/api-client";
import { formatMoney, formatQty } from "@mine360/domain";
import { ErrorState, EstimateBadge, panelClass, Skeleton } from "@mine360/ui";
import { ListChecksIcon } from "lucide-react";

/**
 * Cost per processed tonne for the period, from the server: measured processed tonnes of the same
 * period, with the cost categories it includes listed. No figure when nothing was processed.
 */
export function CostPerTonneCard({ params }: { params: { from: string; to: string } }) {
  const report = useCostPerTonne(params);

  return (
    <section aria-labelledby="cpt-title" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 id="cpt-title" className="text-lg font-medium">
        Cost per processed tonne
      </h2>
      {report.isPending ? (
        <Skeleton className="h-48" />
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={() => void report.refetch()} />
      ) : (
        <>
          {report.data.cost_per_tonne ? (
            <p className="tabular text-3xl font-normal">
              {formatMoney(report.data.cost_per_tonne)}
              <span className="text-base font-medium text-muted-foreground"> per t</span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">No processed tonnes were measured in this period, so there is no cost per tonne.</p>
          )}
          <dl className="grid grid-cols-label items-center gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Costs counted</dt>
            <dd className="tabular font-semibold">{formatMoney(report.data.total_cost)}</dd>
            <dt className="text-muted-foreground">Processed</dt>
            <dd className="flex items-center gap-2">
              {report.data.processed_t === null ? (
                <span className="text-muted-foreground">Not measured in this period</span>
              ) : (
                <>
                  <span className="tabular font-semibold">{formatQty(report.data.processed_t, "t")}</span>
                  <EstimateBadge kind="measured" />
                </>
              )}
            </dd>
          </dl>
          <div className="flex flex-col gap-1 border-t pt-3">
            <h3 className="flex items-center gap-2 text-base font-medium">
              <ListChecksIcon aria-hidden="true" className="size-4" />
              Included costs
            </h3>
            {report.data.included_costs.length > 0 ? (
              <ul aria-label="Included costs" className="list-disc pl-5 text-sm">
                {report.data.included_costs.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No costs were recorded in this period.</p>
            )}
            <p className="text-xs text-muted-foreground">Costs not listed here are not included.</p>
          </div>
        </>
      )}
    </section>
  );
}
