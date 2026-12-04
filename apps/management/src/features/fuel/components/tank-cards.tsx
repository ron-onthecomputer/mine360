import { formatHarare, formatQty } from "@mine360/domain";
import type { FuelTank } from "@mine360/schemas";
import { Figure, MeterBar, panelClass } from "@mine360/ui";
import { ClipboardCheckIcon, FuelIcon } from "lucide-react";

/**
 * A tank: the book balance (from the ledger) and the last physical count are two separate
 * figures, never merged into one "fuel in tank".
 */
export function TankCard({ tank }: { tank: FuelTank }) {
  return (
    <section aria-label={tank.name} className={panelClass("card", "flex flex-col gap-4")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <FuelIcon aria-hidden="true" className="size-4 text-muted-foreground" />
          {tank.name}
        </h3>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">Book balance (ledger)</p>
        <Figure value={formatQty(tank.book_balance_l, "L")} />
        <MeterBar label={`${tank.name} book balance`} value={tank.book_balance_l} max={tank.capacity_l} unit="L" tone="neutral" />
      </div>
      <div className="flex items-start gap-2 border-t pt-3 text-sm">
        <ClipboardCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {tank.last_count ? (
          <p>
            <span className="font-semibold">Last count (dip): </span>
            <span className="tabular">{formatQty(tank.last_count.litres, "L")}</span>
            <span className="text-muted-foreground"> · {formatHarare(tank.last_count.counted_at)}</span>
          </p>
        ) : (
          <p className="text-muted-foreground">Never counted — record a dip count to check the book balance.</p>
        )}
      </div>
    </section>
  );
}
