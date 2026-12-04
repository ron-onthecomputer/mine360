import { useCashRequests } from "@mine360/api-client";
import { EmptyState, ErrorState, PageHeader, Skeleton } from "@mine360/ui";
import { ReceiptIcon } from "lucide-react";
import { CashRequestCard, OPEN_FOR_RECEIPTS } from "@mine360/auth";

/** My cash requests; the ones released to me take receipt photos (online only). */
export function ReceiptsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Receipts" description="Hand in receipts for cash released to you. The cashier checks each one." />
      <ReceiptsSection />
    </div>
  );
}

/** The cash requests and receipts list, also shown on the Requests page. */
export function ReceiptsSection() {
  const requests = useCashRequests({ limit: 100 });
  const items = requests.data?.items ?? [];
  const open = items.filter((r) => OPEN_FOR_RECEIPTS.includes(r.state));
  const others = items.filter((r) => !OPEN_FOR_RECEIPTS.includes(r.state));
  return (
    <div className="flex flex-col gap-6">
      {requests.isPending ? (
        <Skeleton className="h-64 w-full" aria-label="Loading your cash requests" />
      ) : requests.error ? (
        <ErrorState message={requests.error.message} onRetry={() => void requests.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={ReceiptIcon} title="You have no cash requests" />
      ) : (
        <>
          <section aria-labelledby="receipts-open" className="flex flex-col gap-3">
            <h2 id="receipts-open" className="text-lg font-medium">
              Needs receipts
            </h2>
            {open.length === 0 ? <p className="text-muted-foreground">Nothing waiting for a receipt.</p> : null}
            {open.map((r) => (
              <CashRequestCard key={r.id} request={r} />
            ))}
          </section>
          {others.length > 0 ? (
            <section aria-labelledby="receipts-other" className="flex flex-col gap-3">
              <h2 id="receipts-other" className="text-lg font-medium">
                Other requests
              </h2>
              {others.map((r) => (
                <CashRequestCard key={r.id} request={r} />
              ))}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
