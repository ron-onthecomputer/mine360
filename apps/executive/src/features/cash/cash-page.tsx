import {
  problemMessage,
  useCashRequests,
  useExecutiveSummary,
} from "@mine360/api-client";
import {
  BUDGET_CATEGORY_LABELS,
  formatHarare,
  formatMoney,
  harareLocalToIso,
} from "@mine360/domain";
import { isPositiveMoney, type CashRequest } from "@mine360/schemas";
import {
  Badge,
  CountStat,
  ErrorState,
  PageHeader,
  SectionCard,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@mine360/ui";
import { BanknoteIcon, ReceiptIcon, TriangleAlertIcon } from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { usePeriod } from "../shared/period";
import { SuppliersOwe } from "./suppliers-owe";

/** INV-17: each state of a cash request in words. */
const STATE_LABELS: Record<CashRequest["state"], string> = {
  requested: "Waiting for approval",
  approved: "Approved — not released yet",
  rejected: "Rejected",
  released: "Released — receipts due",
  partially_accounted: "Partly accounted",
  accounted: "Accounted",
  closed: "Closed",
};

const EVENT_LABELS: Record<string, string> = {
  requested: "Requested",
  approved: "Approved",
  rejected: "Rejected",
  released: "Released",
  receipt_submitted: "Receipt handed in",
  receipt_verified: "Receipt verified",
  receipt_rejected: "Receipt rejected",
  balance_returned: "Change returned",
  shortfall_acknowledged: "Shortfall acknowledged",
  closed: "Closed",
};

/** ADD-56: who approved it: the System within the budget, or a person outside it. */
function approval(request: CashRequest): string | null {
  const approved = [...request.events]
    .reverse()
    .find((e) => e.kind === "approved");
  if (!approved) return null;
  return approved.actor_name === "System"
    ? "Within the budget (System)"
    : `Outside the budget (${approved.actor_name})`;
}

/** One request with its whole history, each step its own line (INV-17, INV-21). */
function RequestItem({ request }: { request: CashRequest }) {
  const how = approval(request);
  return (
    <li>
      <details className="group rounded-xl border bg-card p-3">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <span className="flex flex-col">
            <span className="font-medium">{request.purpose}</span>
            <span className="text-xs text-muted-foreground">
              {request.requested_by_name}
              {request.category
                ? ` · ${BUDGET_CATEGORY_LABELS[request.category]}`
                : ""}
              {how ? ` · ${how}` : ""}
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular font-semibold">
              {formatMoney(request.amount)}
            </span>
            <Badge variant="outline">{STATE_LABELS[request.state]}</Badge>
            {isPositiveMoney(request.unexplained) ? (
              <Badge variant="destructive" className="gap-1">
                <TriangleAlertIcon aria-hidden="true" />
                {formatMoney(request.unexplained)} to explain
              </Badge>
            ) : null}
          </span>
        </summary>
        <ol
          aria-label={`History of ${request.purpose}`}
          className="mt-3 flex flex-col gap-1 border-t pt-3 text-sm"
        >
          {request.events.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-2">
              <span>
                <span className="font-medium">
                  {EVENT_LABELS[e.kind] ?? e.kind}
                </span>{" "}
                by {e.actor_name}
                {e.note ? (
                  <span className="text-muted-foreground"> — {e.note}</span>
                ) : null}
              </span>
              <span className="tabular text-muted-foreground">
                {e.amount ? `${formatMoney(e.amount)} · ` : ""}
                {formatHarare(e.occurred_at)}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

/** ADD-56: cash within the budget vs outside it, per category, and the reconciliation (INV-17). */
export function CashPage() {
  const [period, setPeriod] = usePeriod("week");
  const summary = useExecutiveSummary({ from: period.from, to: period.to });
  const requests = useCashRequests({ limit: 200 });
  const start = harareLocalToIso(`${period.from}T00:00`);
  const end = harareLocalToIso(`${period.to}T00:00`);
  // The list shows the requests made in the period: the same rule as the summary's figures.
  const inPeriod = (requests.data?.items ?? []).filter((r) => {
    const at = r.events[0]?.occurred_at ?? "";
    return at >= start && at < end;
  });
  const s = summary.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cash"
        description="Cash approved within the weekly budget (by the System) and outside it (by you), per category, and where every dollar is now."
      />
      <PeriodSwitch period={period} onChange={setPeriod} />
      {summary.isPending ? (
        <Skeleton
          className="h-64 w-full"
          aria-label="Loading the cash summary"
        />
      ) : summary.isError ? (
        <ErrorState
          message={problemMessage(summary.error).detail}
          onRetry={() => void summary.refetch()}
        />
      ) : s ? (
        <>
          <SectionCard
            title="Where the money is"
            icon={BanknoteIcon}
            description="USD. Each state is its own figure."
          >
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <CountStat
                label="Released"
                value={formatMoney(s.cash.released)}
              />
              <CountStat
                label="Receipts verified"
                value={formatMoney(s.cash.verified)}
              />
              <CountStat
                label="Change returned"
                value={formatMoney(s.cash.returned)}
              />
              <CountStat
                label={
                  <>
                    {isPositiveMoney(s.cash.unexplained) ? (
                      <TriangleAlertIcon
                        aria-hidden="true"
                        className="size-3.5"
                      />
                    ) : null}
                    Still to explain
                  </>
                }
                value={formatMoney(s.cash.unexplained)}
                warn={isPositiveMoney(s.cash.unexplained)}
              />
            </dl>
          </SectionCard>
          <SectionCard
            title="Against the budget"
            icon={ReceiptIcon}
            description="Approved budget lines of the weeks that overlap the period, and what was approved within and outside them."
          >
            <div className="overflow-x-auto">
              <Table aria-label="Cash per budget category">
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">
                      Approved budget
                    </TableHead>
                    <TableHead className="text-right">
                      Within the budget (System)
                    </TableHead>
                    <TableHead className="text-right">
                      Outside the budget (you)
                    </TableHead>
                    <TableHead className="text-right">
                      Waiting for you
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {s.cash.categories.map((c) => (
                    <TableRow key={c.category}>
                      <TableHead scope="row">
                        {BUDGET_CATEGORY_LABELS[c.category]}
                      </TableHead>
                      <TableCell className="tabular text-right">
                        {c.budget ? (
                          formatMoney(c.budget)
                        ) : (
                          <span className="text-muted-foreground">
                            No approved line
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {formatMoney(c.within_plan)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {formatMoney(c.outside_plan)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {formatMoney(c.waiting)}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="font-semibold">
                    <TableHead scope="row">All categories</TableHead>
                    <TableCell />
                    <TableCell className="tabular text-right">
                      {formatMoney(s.cash.within_plan)}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      {formatMoney(s.cash.outside_plan)}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      {formatMoney(s.cash.waiting.amount)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </SectionCard>
        </>
      ) : null}
      <section aria-labelledby="cash-requests" className="flex flex-col gap-3">
        <h2 id="cash-requests" className="text-lg font-medium">
          Requests in the period
        </h2>
        {requests.isPending ? (
          <Skeleton className="h-40 w-full" aria-label="Loading the requests" />
        ) : requests.isError ? (
          <ErrorState
            message={problemMessage(requests.error).detail}
            onRetry={() => void requests.refetch()}
          />
        ) : inPeriod.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No cash request was made in this period.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {inPeriod.map((r) => (
              <RequestItem key={r.id} request={r} />
            ))}
          </ul>
        )}
      </section>
      <SuppliersOwe />
    </div>
  );
}
