import { problemMessage, useMyPay } from "@mine360/api-client";
import { formatHarare, formatMoney } from "@mine360/domain";
import { EmptyState, ErrorState, PageHeader, panelClass, Skeleton } from "@mine360/ui";
import { WalletCardsIcon } from "lucide-react";

const KIND = { overtime: "Overtime", allowance: "Allowance", advance: "Advance taken off", deduction: "Deduction" } as const;
const METHOD = { cash: "cash", bank_transfer: "bank transfer", mobile_money: "mobile money" } as const;

/**
 * My pay (ADD-74): only your own pay, from pay runs an executive approved. How it was worked out,
 * what was added or taken off, what was paid and what is still owed.
 */
export function MyPayPage() {
  const pay = useMyPay();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="My pay" description="Your pay from approved pay runs. Only you can see it here." />
      {pay.isPending ? (
        <Skeleton className="h-40 w-full" aria-label="Loading your pay" />
      ) : pay.error ? (
        <ErrorState title={problemMessage(pay.error).title} message={problemMessage(pay.error).detail} onRetry={() => void pay.refetch()} />
      ) : pay.data.length === 0 ? (
        <EmptyState icon={WalletCardsIcon} title="No approved pay yet" description="Your pay shows here once an executive approves the pay run." />
      ) : (
        <ul className="flex flex-col gap-3">
          {pay.data.map(({ pay_run_id, period_from, period_to, approved_at, line }) => (
            <li key={pay_run_id} className={panelClass("card", "flex flex-col gap-2")}>
              <h2 className="font-semibold">
                {period_from} to {period_to}
              </h2>
              {line.missing ? (
                <p className="font-semibold">{line.missing}: ask your Site manager.</p>
              ) : (
                <>
                  <p className="text-2xl font-semibold tabular-nums">{line.amount_due ? formatMoney(line.amount_due) : "—"}</p>
                  <ul className="flex flex-col gap-0.5 text-sm">
                    {line.breakdown.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                    {line.adjustments.map((a) => (
                      <li key={a.id}>
                        {KIND[a.kind]}: {formatMoney(a.amount)} — {a.note}
                      </li>
                    ))}
                  </ul>
                  <p className="text-sm">
                    Paid {line.paid ? formatMoney(line.paid) : "—"} · still owed <span className="font-semibold">{line.balance ? formatMoney(line.balance) : "—"}</span>
                  </p>
                  {line.payments.map((p) => (
                    <p key={p.id} className="text-sm text-muted-foreground">
                      {p.date}: {formatMoney(p.amount)} by {METHOD[p.method]} (ref {p.reference})
                    </p>
                  ))}
                </>
              )}
              <p className="text-xs text-muted-foreground">Approved {formatHarare(approved_at)}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
