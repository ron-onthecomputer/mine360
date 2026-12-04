import { problemMessage, useShiftCloseCheck } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { ErrorState, panelClass, Skeleton } from "@mine360/ui";
import { CircleAlertIcon, CircleCheckIcon, DoorClosedIcon, TriangleAlertIcon } from "lucide-react";
import { Link } from "react-router";

/** "Before the shift ends" (SCP-11): what still blocks closing, from the server's close-check. */
export function BeforeShiftEnd({ shiftId, sectionId }: { shiftId: string; sectionId: string }) {
  const check = useShiftCloseCheck(shiftId, { section_id: sectionId }, { refetchInterval: 60_000 });
  return (
    <section aria-label="Before the shift ends" className={panelClass("card", "flex flex-col gap-2")}>
      <h3 className="text-base font-medium">Before the shift ends</h3>
      {check.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : check.error ? (
        <ErrorState title={problemMessage(check.error).title} message={problemMessage(check.error).detail} onRetry={() => void check.refetch()} />
      ) : check.data.closed_at ? (
        <p className="flex items-center gap-2 font-semibold">
          <CircleCheckIcon aria-hidden="true" className="size-5" />
          Shift closed by {check.data.closed_by_name} at {formatHarare(check.data.closed_at, "time")}
        </p>
      ) : (
        <>
          {check.data.blockers.length === 0 && check.data.warnings.length === 0 ? (
            <p className="flex items-center gap-2">
              <CircleCheckIcon aria-hidden="true" className="size-5" />
              Everything is done. You can close the shift.
            </p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {check.data.blockers.map((b) => (
                <li key={b.message} className="flex items-start gap-2">
                  <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                  <span>
                    <span className="font-semibold">To do: </span>
                    {b.link ? (
                      <Link to={b.link} className="underline underline-offset-4">
                        {b.message}
                      </Link>
                    ) : (
                      b.message
                    )}
                  </span>
                </li>
              ))}
              {check.data.warnings.map((w) => (
                <li key={w.message} className="flex items-start gap-2">
                  <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <span className="font-semibold">Check: </span>
                    {w.link ? (
                      <Link to={w.link} className="underline underline-offset-4">
                        {w.message}
                      </Link>
                    ) : (
                      w.message
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/shift/close" className="inline-flex min-h-11 items-center gap-2 self-start font-semibold underline underline-offset-4">
            <DoorClosedIcon aria-hidden="true" className="size-5" />
            Go to Close the shift
          </Link>
        </>
      )}
    </section>
  );
}
