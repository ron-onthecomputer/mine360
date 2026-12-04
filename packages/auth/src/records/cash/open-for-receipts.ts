import type { CashRequest } from "@mine360/schemas";

/** States in which the person holding the cash still has to account for it. */
export const OPEN_FOR_RECEIPTS: readonly CashRequest["state"][] = ["released", "partially_accounted"];
