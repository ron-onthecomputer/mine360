import { problemMessage, useActionSubmit, useApprovePayRunMutation, usePayRuns } from "@mine360/api-client";
import { RequirePermission, useMe } from "@mine360/auth";
import { formatHarare, formatMoney } from "@mine360/domain";
import type { PayRun } from "@mine360/schemas";
import { Badge, EmptyState, ErrorState, NeedsConnectionButton, PageHeader, panelClass, SaveStateIndicator, Skeleton, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow, toast } from "@mine360/ui";
import { WalletCardsIcon } from "lucide-react";

const STATUS: Record<PayRun["status"], { label: string; variant: "warning" | "info" | "success" }> = {
  prepared: { label: "Waiting for approval", variant: "warning" },
  approved: { label: "Approved", variant: "info" },
  paid: { label: "Paid", variant: "success" },
};

function Approve({ run }: { run: PayRun }) {
  const me = useMe();
  const mutation = useApprovePayRunMutation();
  const action = useActionSubmit({ setError: () => undefined, fields: [] });
  const approve = () =>
    void action.run({ approve: run.id, version: run.version }, (idempotencyKey) => mutation.mutateAsync({ payRunId: run.id, idempotencyKey })).then((r) => {
      if (r) toast.success(`Pay run ${run.period_from} to ${run.period_to} approved`);
    });
  if (me?.name === run.prepared_by_name) return <p className="text-sm text-muted-foreground">You prepared this pay run: another executive approves it.</p>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <NeedsConnectionButton onClick={approve}>Approve version {run.version}</NeedsConnectionButton>
      <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={approve} />
    </span>
  );
}

function Run({ run }: { run: PayRun }) {
  const status = STATUS[run.status];
  return (
    <li className={panelClass("card", "flex flex-col gap-3")} data-run={run.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {run.period_from} to {run.period_to} · version {run.version}
        </h2>
        <Badge variant={status.variant}>{status.label}</Badge>
      </div>
      <p className="text-sm">
        Prepared by {run.prepared_by_name}, {formatHarare(run.prepared_at)}
        {run.approved_by_name && run.approved_at ? ` · approved by ${run.approved_by_name}, ${formatHarare(run.approved_at)}` : ""}
      </p>
      {run.totals.map((t) => (
        <p key={t.currency} className="text-sm">
          <span className="font-semibold">Due {formatMoney(t.due)}</span> · paid {formatMoney(t.paid)} · outstanding {formatMoney(t.outstanding)}
        </p>
      ))}
      {run.employees_without_terms > 0 ? <p className="text-sm font-semibold">{run.employees_without_terms} employee(s) have no pay terms: no amount is shown for them.</p> : null}
      <div className="overflow-x-auto">
        <Table>
          <TableCaption className="sr-only">Pay per employee</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead>Worked out from</TableHead>
              <TableHead className="text-right">Due</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.lines.map((l) => (
              <TableRow key={l.employee.id}>
                <TableCell className="font-semibold">{l.employee.name}</TableCell>
                <TableCell className="text-sm whitespace-normal">
                  {l.missing ?? [...l.breakdown, ...l.adjustments.map((a) => `${a.kind} ${formatMoney(a.amount)}: ${a.note}`)].join("; ")}
                </TableCell>
                <TableCell className="text-right tabular-nums">{l.amount_due ? formatMoney(l.amount_due) : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{l.balance ? formatMoney(l.balance) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {run.status === "prepared" ? (
        <RequirePermission perm="pay.approve">
          <Approve run={run} />
        </RequirePermission>
      ) : null}
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">Activity history</summary>
        <ol className="mt-2 flex flex-col gap-1">
          {run.history.map((h, i) => (
            <li key={`${h.at}-${i}`}>
              {formatHarare(h.at)} · {h.actor_name} · {h.kind.replaceAll("_", " ")}
              {h.note ? ` — ${h.note}` : ""}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

/**
 * Money & Resources › Pay (ADD-74): the pay runs the Site manager prepared. An executive who did not
 * prepare one approves it; a change after approval comes back here for approval again.
 */
export function PayPage() {
  const runs = usePayRuns({ limit: 20 });
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Pay" description="Pay runs from pay terms and approved attendance, prepared by the Site manager. Approve each one; pay is recorded in Management." />
      {runs.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading pay runs" />
      ) : runs.error ? (
        <ErrorState title={problemMessage(runs.error).title} message={problemMessage(runs.error).detail} onRetry={() => void runs.refetch()} />
      ) : runs.data.items.length === 0 ? (
        <EmptyState icon={WalletCardsIcon} title="No pay run yet" />
      ) : (
        <ul className="flex flex-col gap-4">
          {runs.data.items.map((r) => (
            <Run key={r.id} run={r} />
          ))}
        </ul>
      )}
    </div>
  );
}
