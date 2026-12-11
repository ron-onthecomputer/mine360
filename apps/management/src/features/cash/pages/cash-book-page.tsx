import { zodResolver } from "@hookform/resolvers/zod";
import { problemMessage, useActionSubmit, useCashBook, useCreateCashBookEntryMutation } from "@mine360/api-client";
import { usePermission } from "@mine360/auth";
import { formatHarare, formatMoney, harareLocalToIso, harareNowLocal } from "@mine360/domain";
import { CashBookEntryForm, type CashBook, type CashBookBalance, type CashBookKind } from "@mine360/schemas";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  PageHeader,
  panelClass,
  SaveStateIndicator,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@mine360/ui";
import { ArrowDownLeftIcon, ArrowUpRightIcon, WalletIcon } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router";
import { PeriodPicker } from "../../shared/components/period-picker";
import { usePeriodParam } from "../../shared/hooks/use-period-param";
import { addDays } from "../../shared/lib/dates";

const KIND: Record<CashBookKind, string> = {
  opening: "Opening balance",
  transfer_in: "Transfer in",
  transfer_out: "Transfer out",
  cash_released: "Cash released",
  balance_returned: "Change returned",
  salary_paid: "Pay from site cash",
  refund_received: "Supplier refund",
};

function EntryForm({ book, onDone }: { book: CashBook; onDone: () => void }) {
  const usd = book.balances.find((b) => b.currency === "USD");
  const form = useForm<CashBookEntryForm>({
    resolver: zodResolver(CashBookEntryForm),
    defaultValues: { kind: usd?.opening ? "transfer_in" : "opening", amount: "", currency: "USD", occurred_at: harareNowLocal(), reference: "", note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const kind = useWatch({ control: form.control, name: "kind" });
  const mutation = useCreateCashBookEntryMutation();
  const action = useActionSubmit({ setError: form.setError, fields: [], mapField: (f) => (f.startsWith("amount") ? "amount" : f) });
  const onSubmit = form.handleSubmit(async (v) => {
    const body = {
      kind: v.kind, amount: { amount: v.amount, currency: v.currency }, occurred_at: harareLocalToIso(v.occurred_at),
      ...(v.reference ? { reference: v.reference } : {}), ...(v.note ? { note: v.note } : {}),
    };
    if (await action.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }))) {
      toast.success(v.kind === "opening" ? "Opening balance recorded" : "Transfer recorded");
      onDone();
    }
  });
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Record in the cash book" className={panelClass("well", "flex flex-col gap-3 p-4")}>
      <p className="text-sm">The opening balance is counted once per currency. After it, record only money that came from or went back to head office; releases, returns and pay are recorded where they happen.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormRow id="cb-kind" label="What" error={errors.kind?.message}>
          <NativeSelect className="w-full" {...fieldAria("cb-kind", errors.kind?.message, true)} {...form.register("kind")}>
            <NativeSelectOption value="opening">Opening balance (the count in the safe)</NativeSelectOption>
            <NativeSelectOption value="transfer_in">Transfer in from head office</NativeSelectOption>
            <NativeSelectOption value="transfer_out">Transfer back to head office</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        <FormRow id="cb-amount" label="Amount" error={errors.amount?.message}>
          <Input inputMode="decimal" autoComplete="off" {...fieldAria("cb-amount", errors.amount?.message, true)} {...form.register("amount")} />
        </FormRow>
        <FormRow id="cb-currency" label="Currency" error={errors.currency?.message}>
          <NativeSelect className="w-full" {...fieldAria("cb-currency", errors.currency?.message)} {...form.register("currency")}>
            <NativeSelectOption value="USD">USD</NativeSelectOption>
            <NativeSelectOption value="ZWG">ZWG</NativeSelectOption>
          </NativeSelect>
        </FormRow>
        <FormRow id="cb-at" label="When" error={errors.occurred_at?.message}>
          <Input type="datetime-local" {...fieldAria("cb-at", errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
        </FormRow>
        <FormRow id="cb-ref" label={kind === "opening" ? "Reference (optional)" : "Bank or voucher reference"} error={errors.reference?.message}>
          <Input autoComplete="off" {...fieldAria("cb-ref", errors.reference?.message, kind !== "opening")} {...form.register("reference")} />
        </FormRow>
        <FormRow id="cb-note" label="Note (optional)" error={errors.note?.message}>
          <Input autoComplete="off" {...fieldAria("cb-note", errors.note?.message)} {...form.register("note")} />
        </FormRow>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          Record it
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={action.state === "saved" ? "idle" : action.state} error={action.failure} onRetry={() => void onSubmit()} />
      </div>
    </form>
  );
}

function BalanceCard({ balance }: { balance: CashBookBalance }) {
  return (
    <div className={panelClass("card", "flex flex-col gap-1")} data-currency={balance.currency}>
      <p className="text-sm text-muted-foreground">Site cash ({balance.currency}) now</p>
      {balance.balance ? (
        <p className="text-2xl font-semibold tabular-nums">{formatMoney(balance.balance)}</p>
      ) : (
        <p className="text-lg font-semibold">Not configured — record the opening balance</p>
      )}
      <p className="text-sm">
        In the period: <span className="font-semibold">+{formatMoney(balance.period_in)}</span> in · <span className="font-semibold">−{formatMoney(balance.period_out)}</span> out
      </p>
      {balance.opening && balance.opened_at ? (
        <p className="text-xs text-muted-foreground">
          Opened with {formatMoney(balance.opening)} on {formatHarare(balance.opened_at)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Expenses › Cash book (additions.md §L, CQ-83): the cash the site holds. Every line comes from its own
 * record (releases, returned change, cashier pay, supplier refunds), plus the opening balance and
 * head-office transfers the cashier records here. Head-office pay never touches site cash.
 */
export function CashBookPage() {
  const [period, setPeriod] = usePeriodParam(30);
  const canRecord = usePermission("cash.release");
  const [recording, setRecording] = useState(false);
  const book = useCashBook({ from: period.from, to: addDays(period.to, 1) });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cash book"
        actions={<PeriodPicker period={period} onChange={setPeriod} />}
      />
      {book.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Loading the cash book" />
      ) : book.error ? (
        <ErrorState title={problemMessage(book.error).title} message={problemMessage(book.error).detail} onRetry={() => void book.refetch()} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {book.data.balances.map((b) => (
              <BalanceCard key={b.currency} balance={b} />
            ))}
          </div>
          {canRecord ? (
            recording ? (
              <EntryForm book={book.data} onDone={() => setRecording(false)} />
            ) : (
              <Button type="button" className="self-start" onClick={() => setRecording(true)}>
                {book.data.balances.some((b) => b.opening) ? "Record a transfer" : "Record the opening balance"}
              </Button>
            )
          ) : null}
          {book.data.lines.length === 0 ? (
            <EmptyState icon={WalletIcon} title="No cash movements in this period" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableCaption className="sr-only">Cash book lines</TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>What</TableHead>
                    <TableHead className="text-right">In</TableHead>
                    <TableHead className="text-right">Out</TableHead>
                    <TableHead className="text-right">Balance after</TableHead>
                    <TableHead>By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {book.data.lines.map((l) => (
                    <TableRow key={l.id} data-kind={l.kind}>
                      <TableCell className="whitespace-nowrap">{formatHarare(l.occurred_at)}</TableCell>
                      <TableCell className="text-sm whitespace-normal">
                        <Badge variant="outline" className="mr-2">
                          {l.direction === "in" ? <ArrowDownLeftIcon aria-hidden="true" /> : <ArrowUpRightIcon aria-hidden="true" />}
                          {KIND[l.kind]}
                        </Badge>
                        {l.link ? <Link to={l.link}>{l.description}</Link> : l.description}
                        {l.reference ? <span className="text-muted-foreground"> · ref {l.reference}</span> : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{l.direction === "in" ? formatMoney(l.amount) : ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.direction === "out" ? formatMoney(l.amount) : ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.balance_after ? formatMoney(l.balance_after) : "Not configured"}</TableCell>
                      <TableCell>{l.recorded_by_name}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
