import { problemMessage, useCleanProductionList, useExecutiveSummary } from "@mine360/api-client";
import { formatQty, STAGE_LABELS } from "@mine360/domain";
import type { EstimateValue, StageTotal } from "@mine360/schemas";
import { ErrorState, FigureRow, PageHeader, SectionCard, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@mine360/ui";
import { keepPreviousData } from "@tanstack/react-query";
import { ClipboardCheckIcon, FactoryIcon, GemIcon } from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { addDays, usePeriod } from "../shared/period";

/** A measured figure from the period's stage records, beside the plan and the estimate (INV-11). */
function measured(stage: StageTotal | undefined, what: string): EstimateValue {
  const value = stage?.quantity ?? null;
  return { kind: "measured", value, unit: stage?.unit ?? "t", available: value !== null, assumptions: value === null ? [`Not measured — no ${what} records in the period`] : [`Sum of the period's ${what} records`] };
}

/**
 * Production (ADD-83, ADD-85): the plan, the trip-count estimate and the measured figures side by
 * side (never added together, INV-11), every stage on its own (INV-16), and "records complete" kept
 * apart from "target achieved".
 */
export function ProductionPage() {
  const [period, setPeriod] = usePeriod("day");
  const summary = useExecutiveSummary({ from: period.from, to: period.to }, { placeholderData: keepPreviousData });
  const s = summary.data;
  const stockpiled = s?.output.stages.find((x) => x.stage === "stockpiled");
  const recorded = s ? s.output.stages.filter((x) => x.quantity !== null).length : 0;
  const plan = s?.output.expected_t.value ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Production" description="Each stage on its own, in tonnes or grams: the plan, the estimates and what was measured. Stages are never added together." />
      <PeriodSwitch period={period} onChange={setPeriod} />
      {summary.isPending ? (
        <Skeleton className="h-96 w-full" aria-label="Loading production" />
      ) : !s ? (
        <ErrorState message={problemMessage(summary.error).detail} onRetry={() => void summary.refetch()} />
      ) : (
        <>
          <SectionCard title="Records and target" icon={ClipboardCheckIcon} description="Two different questions: were the records made, and was the target reached?">
            <dl className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-medium text-muted-foreground">Records complete</dt>
                <dd className="text-lg">
                  {recorded} of {s.output.stages.length} stages recorded
                  {recorded < s.output.stages.length ? <span className="block text-sm text-muted-foreground">A stage nobody recorded says "Not recorded"; it is not zero.</span> : null}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-medium text-muted-foreground">Target achieved (stockpile, measured against the plan)</dt>
                <dd className="text-lg">
                  {plan === null
                    ? "No plan in the period"
                    : stockpiled?.quantity == null
                      ? `Not known: nothing measured against ${formatQty(plan, "t")}`
                      : `${formatQty(stockpiled.quantity, "t")} of ${formatQty(plan, "t")} planned: ${stockpiled.quantity >= plan ? "target reached" : "below target"}`}
                </dd>
              </div>
            </dl>
          </SectionCard>

          <SectionCard title="Output" icon={FactoryIcon} description="The plan, the gate guard's trip estimate and what was measured, side by side (never added together).">
            <FigureRow
              label="Tonnes"
              items={[
                { label: "Expected tonnes (plan)", value: s.output.expected_t },
                { label: "Stockpile from trip counts", value: s.output.stockpile_t },
                { label: "Stockpiled (measured)", value: measured(stockpiled, "stockpiled") },
              ]}
            />
            <FigureRow
              label="Gold"
              items={[
                { label: "Expected gold (plan)", value: s.output.expected_gold_g },
                { label: "Gold recovered (measured)", value: measured(s.output.stages.find((x) => x.stage === "gold_recovered"), "gold") },
              ]}
            />
          </SectionCard>

          <SectionCard title="Each stage by section" icon={FactoryIcon} description="Every stage on its own; a stage nobody recorded says so. The camera never counts gold.">
            <div className="overflow-x-auto">
              <Table aria-label="Each stage by section">
                <TableHeader>
                  <TableRow>
                    <TableHead>Section</TableHead>
                    {s.output.stages.map((st) => (
                      <TableHead key={st.stage} className="text-right">
                        {STAGE_LABELS[st.stage]} ({st.unit})
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...s.output.by_section, { section: "Whole site", stages: s.output.stages }].map((sec) => (
                    <TableRow key={sec.section} className={sec.section === "Whole site" ? "font-semibold" : undefined}>
                      <TableHead scope="row">{sec.section}</TableHead>
                      {sec.stages.map((st) => (
                        <TableCell key={st.stage} className="tabular text-right">
                          {st.quantity === null ? <span className="text-muted-foreground">Not recorded</span> : st.quantity}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </SectionCard>
        </>
      )}
      <CleanProduction from={period.from} to={addDays(period.to, -1)} />
    </div>
  );
}

const CLEAN_STATUS = { planned: "Planned", in_progress: "In progress", finished: "Finished, not handed over", handed_over: "Handed over" } as const;

/** ADD-70: gold recovery and cleaning, read only. Concentrate is never gold; expected gold is an estimate. */
function CleanProduction({ from, to }: { from: string; to: string }) {
  const list = useCleanProductionList({ from, to, limit: 50 });
  const items = list.data?.items ?? [];
  return (
    <SectionCard title="Gold recovery and cleaning" icon={GemIcon} as="h2" description="Weighed by one person, verified by another, then handed over. No purity or sale value here.">
      {list.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : list.error ? (
        <ErrorState message={problemMessage(list.error).detail} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No recovery recorded in the period.</p>
      ) : (
        <ul className="flex flex-col divide-y text-sm">
          {items.map((c) => {
            const last = (kind: string) => c.weighings.filter((w) => w.kind === kind).at(-1);
            const gold = last("gold_recovered");
            const cleaned = last("cleaned_gold");
            return (
              <li key={c.id} className="flex flex-col gap-0.5 py-2">
                <span className="font-semibold">
                  {c.planned_date} · {CLEAN_STATUS[c.status]}
                </span>
                <span>
                  Expected {c.expected_gold_g.value === null ? "not known" : `${formatQty(c.expected_gold_g.value, "g")} (estimate)`} · recovered{" "}
                  {gold ? `${formatQty(gold.quantity, "g")} (measured${gold.verified_by_name ? `, verified by ${gold.verified_by_name}` : ", not verified"})` : "not weighed"} · cleaned{" "}
                  {cleaned ? `${formatQty(cleaned.quantity, "g")} (measured)` : "not weighed"}
                </span>
                {c.differences.length > 0 ? <span className="font-semibold">{c.differences.map((d) => d.message).join("; ")}{c.explanation ? ` — explained: ${c.explanation}` : " — not explained yet"}</span> : null}
                {c.handover ? (
                  <span className="text-muted-foreground">
                    Handed over by {c.handover.released_by_name} to {c.handover.received_by.name} → {c.handover.destination}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
