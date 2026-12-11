// additions.md §L (CONTRACT-PROPOSAL CQ-83): the site cash book. Backend: app/modules/cashbook.
import { z } from "zod";
import { Currency, Id, IsoDate, IsoDateTime, Money } from "./common";

/**
 * Lines come from their own records, so nothing is counted twice: the opening balance and transfers
 * (cash book entries), cash released to people and balances handed back (cash requests, not direct
 * purchases), salaries the cashier paid from site cash (pay runs) and supplier refunds handed to the
 * cashier (supplier obligations). Head-office pay never touches site cash.
 */
export const CASH_BOOK_KINDS = ["opening", "transfer_in", "transfer_out", "cash_released", "balance_returned", "salary_paid", "refund_received"] as const;
export const CashBookKind = z.enum(CASH_BOOK_KINDS);
export type CashBookKind = z.infer<typeof CashBookKind>;

export const CashBookLine = z.object({
  id: Id,
  kind: CashBookKind,
  direction: z.enum(["in", "out"]),
  amount: Money,
  occurred_at: IsoDateTime,
  description: z.string(),
  reference: z.string().nullable(),
  recorded_by_name: z.string(),
  /** Where the line comes from (a cash request or a pay run), when there is one. */
  link: z.string().nullable(),
  /** The running balance after this line; null before the opening balance. */
  balance_after: Money.nullable(),
});
export type CashBookLine = z.infer<typeof CashBookLine>;

export const CashBookBalance = z.object({
  currency: Currency,
  opened_at: IsoDateTime.nullable(),
  opening: Money.nullable(),
  /** Null until an opening balance is recorded: "Not configured", never 0. */
  balance: Money.nullable(),
  period_in: Money,
  period_out: Money,
});
export type CashBookBalance = z.infer<typeof CashBookBalance>;

/** GET /cash-book?from=&to= (cash.view or executive.view; half-open dates, Africa/Harare). */
export const CashBook = z.object({
  date_from: IsoDate,
  date_to: IsoDate,
  balances: z.array(CashBookBalance),
  lines: z.array(CashBookLine),
});
export type CashBook = z.infer<typeof CashBook>;

export const CashBookParams = z.object({ from: IsoDate, to: IsoDate });
export type CashBookParams = z.infer<typeof CashBookParams>;

/** POST /cash-book/entries (cash.release, the cashier) → CashBookLine. One opening per currency; transfers need a reference. */
export const CreateCashBookEntryRequest = z.object({
  kind: z.enum(["opening", "transfer_in", "transfer_out"]),
  amount: Money,
  occurred_at: IsoDateTime,
  reference: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional(),
});
export type CreateCashBookEntryRequest = z.infer<typeof CreateCashBookEntryRequest>;
