import { formatHarare, formatMoney } from "@mine360/domain";
import { isPositiveMoney, type CashRequest } from "@mine360/schemas";
import { Badge, Card, CardContent, CardHeader, CardTitle, cn, panelClass, toneClass } from "@mine360/ui";
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, HourglassIcon } from "lucide-react";
import { OPEN_FOR_RECEIPTS } from "./open-for-receipts";
import { ReceiptUploadFormCard } from "./receipt-upload-form";

const STATE_LABELS: Record<CashRequest["state"], string> = {
  requested: "Requested",
  approved: "Approved",
  rejected: "Rejected",
  released: "Released",
  partially_accounted: "Partly accounted",
  accounted: "Accounted",
  closed: "Closed",
};

const RECEIPT_LABELS = { submitted: "Waiting for checking", verified: "Verified", rejected: "Rejected" } as const;
const RECEIPT_VARIANT = { submitted: "warning", verified: "success", rejected: "destructive" } as const;
const RECEIPT_ICON = { submitted: HourglassIcon, verified: CircleCheckIcon, rejected: CircleXIcon } as const;

/** A receipt's state: icon + word as well as colour. */
function ReceiptStatusBadge({ status, verifiedBy }: { status: keyof typeof RECEIPT_LABELS; verifiedBy?: string | null }) {
  const Icon = RECEIPT_ICON[status];
  return (
    <Badge variant={RECEIPT_VARIANT[status]}>
      <Icon aria-hidden="true" />
      {RECEIPT_LABELS[status]}
      {verifiedBy ? ` · ${verifiedBy}` : ""}
    </Badge>
  );
}

/**
 * One of my cash requests (INV-17): released, verified and returned are separate figures and the
 * unexplained balance is always shown, highlighted while above zero.
 */
export function CashRequestCard({ request }: { request: CashRequest }) {
  const open = OPEN_FOR_RECEIPTS.includes(request.state);
  const unexplained = isPositiveMoney(request.unexplained);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-start justify-between gap-2">
          <span className="text-base">{request.purpose}</span>
          <Badge variant="outline" data-state={request.state}>
            {STATE_LABELS[request.state]}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Requested</dt>
          <dd className="text-right font-medium tabular-nums">{formatMoney(request.amount)}</dd>
          <dt className="text-muted-foreground">Released to you</dt>
          <dd className="text-right font-medium tabular-nums">{formatMoney(request.released)}</dd>
          <dt className="text-muted-foreground">Receipts verified</dt>
          <dd className="text-right font-medium tabular-nums">{formatMoney(request.verified)}</dd>
          <dt className="text-muted-foreground">Change returned</dt>
          <dd className="text-right font-medium tabular-nums">{formatMoney(request.returned)}</dd>
          <dt className={cn("font-semibold", unexplained && "text-destructive")}>Still to explain</dt>
          <dd
            className={cn(
              "flex items-center justify-end gap-1 text-right font-semibold tabular-nums",
              unexplained && cn(toneClass("danger"), "px-1"),
            )}
          >
            {unexplained ? <CircleAlertIcon aria-hidden="true" className="size-4" /> : null}
            {formatMoney(request.unexplained)}
          </dd>
        </dl>

        {request.receipts.length > 0 ? (
          <ul aria-label="Receipts" className="flex flex-col gap-2">
            {request.receipts.map((r) => (
              <li key={r.id} className={panelClass("well", "flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm")}>
                <span className="flex items-center gap-2">
                  <span className="font-medium tabular-nums">{formatMoney(r.amount)}</span>
                  {r.kind === "invoice" ? <Badge variant="outline">Invoice</Badge> : null}
                </span>
                <ReceiptStatusBadge status={r.status} verifiedBy={r.verified_by_name} />
              </li>
            ))}
          </ul>
        ) : null}

        <p className="text-xs text-muted-foreground">
          {request.events.length > 0 ? `Last change ${formatHarare(request.events[request.events.length - 1]?.occurred_at ?? "")}` : ""}
        </p>

        {open ? <ReceiptUploadFormCard request={request} /> : null}
      </CardContent>
    </Card>
  );
}
