import { useProductionFunnel } from "@mine360/api-client";
import { formatQty, funnelRows, STAGE_LABELS, type FunnelGapRow } from "@mine360/domain";
import { ErrorState, EstimateBadge, panelClass, Skeleton } from "@mine360/ui";
import { ArrowDownIcon, CircleCheckIcon, MessageSquareWarningIcon } from "lucide-react";

function gapText(gap: FunnelGapRow): string {
  const to = STAGE_LABELS[gap.to].toLowerCase();
  const from = STAGE_LABELS[gap.from].toLowerCase();
  const size = formatQty(gap.difference, gap.unit);
  switch (gap.kind) {
    case "none":
      return `No gap: ${to} matches ${from}`;
    case "less":
      return `${size} less ${to} than ${from}`;
    case "more":
      return `${size} more ${to} than ${from}`;
    case "unknown":
      return `Cannot compare ${from} with ${to}: one of them is not recorded`;
  }
}

/**
 * The period funnel (INV-16): each stage as recorded on its own, with a gap row between two
 * stages in the same unit. A gap is never filled in; it needs someone's explanation.
 */
export function FunnelCard({ params }: { params: { from: string; to: string } }) {
  const funnel = useProductionFunnel(params);

  return (
    <section aria-labelledby="funnel-title" className={panelClass("card", "flex flex-col gap-3")}>
      <h2 id="funnel-title" className="text-lg font-medium">
        Production funnel
      </h2>
      {funnel.isPending ? (
        <Skeleton className="h-64" />
      ) : funnel.error ? (
        <ErrorState message={funnel.error.message} onRetry={() => void funnel.refetch()} />
      ) : (
        <ol aria-label="Material stages in order" className="flex flex-col gap-1">
          {funnelRows(funnel.data).map((row) =>
            row.type === "stage" ? (
              <li key={row.stage} data-stage={row.stage} className={panelClass("well", "flex flex-wrap items-center justify-between gap-2 px-3 py-2")}>
                <span className="font-semibold">{row.label}</span>
                {row.quantity === null ? (
                  <span className="text-sm text-muted-foreground">Not recorded in this period</span>
                ) : (
                  <span className="flex items-center gap-2">
                    <EstimateBadge kind="measured" />
                    <span className="tabular text-base font-medium">{formatQty(row.quantity, row.unit)}</span>
                  </span>
                )}
              </li>
            ) : (
              <li
                key={`${row.from}-${row.to}`}
                data-gap={row.kind}
                className={
                  row.needsExplanation
                    ? "ml-4 flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-1.5 text-sm text-warning-soft-foreground"
                    : "ml-4 flex items-center gap-2 px-3 py-1 text-sm text-muted-foreground"
                }
              >
                {row.needsExplanation ? (
                  <MessageSquareWarningIcon aria-hidden="true" className="size-4 shrink-0" />
                ) : (
                  <>
                    <ArrowDownIcon aria-hidden="true" className="size-4 shrink-0" />
                    <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0" />
                  </>
                )}
                <span className="tabular">{gapText(row)}</span>
                {row.needsExplanation ? (
                  <>
                    {" "}
                    <span className="font-semibold">— needs explanation</span>
                  </>
                ) : null}
              </li>
            ),
          )}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        Each stage comes from its own records (weighbridge, plant log, smelt house scale). Gold recovered is weighed in grams at the smelt
        house; it is not compared with tonnes and no camera figure is used for it.
      </p>
    </section>
  );
}
