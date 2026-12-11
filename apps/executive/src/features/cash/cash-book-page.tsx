import { problemMessage, useCashBook } from "@mine360/api-client";
import { formatHarare, formatMoney, harareToday } from "@mine360/domain";
import { ErrorState, PageHeader, SectionCard, Skeleton, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@mine360/ui";
import { WalletIcon } from "lucide-react";
import { PeriodSwitch } from "../shared/period-switch";
import { usePeriod } from "../shared/period";

/**
 * Expenses › Cash book (additions.md §L, CQ-83), read only: the cash the site holds, from the cashier's
 * opening count, with every release, return, transfer, cashier pay and refund. "Not configured" until
 * the opening balance is recorded, never 0.
 */
export function CashBookPage() {
  const [period, setPeriod] = usePeriod("month");
  const book = useCashBook({ from: period.from, to: period.to });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Cash book" description="The cash the site holds. The cashier records the opening count and head-office transfers; everything else comes from its own record." />
      <PeriodSwitch period={period} onChange={setPeriod} />
      {book.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading the cash book" />
      ) : book.isError ? (
        <ErrorState message={problemMessage(book.error).detail} onRetry={() => void book.refetch()} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {book.data.balances.map((b) => (
              <SectionCard key={b.currency} title={`Site cash (${b.currency})`} icon={WalletIcon} description={b.opened_at ? `Opened ${formatHarare(b.opened_at)}` : "No opening balance yet"}>
                <p className="text-2xl font-semibold tabular-nums">{b.balance ? formatMoney(b.balance) : "Not configured"}</p>
                <p className="text-sm">
                  In the period: +{formatMoney(b.period_in)} · −{formatMoney(b.period_out)}
                </p>
              </SectionCard>
            ))}
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableCaption className="sr-only">Cash book lines to {harareToday()}</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead className="text-right">In</TableHead>
                  <TableHead className="text-right">Out</TableHead>
                  <TableHead className="text-right">Balance after</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {book.data.lines.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="whitespace-nowrap">{formatHarare(l.occurred_at)}</TableCell>
                    <TableCell className="whitespace-normal">
                      {l.description}
                      {l.reference ? ` · ref ${l.reference}` : ""} · {l.recorded_by_name}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{l.direction === "in" ? formatMoney(l.amount) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.direction === "out" ? formatMoney(l.amount) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.balance_after ? formatMoney(l.balance_after) : "Not configured"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
