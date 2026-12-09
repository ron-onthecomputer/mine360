import { formatHarare } from "@mine360/domain";
import type { Attendance } from "@mine360/schemas";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  NeedsConnectionButton,
  SaveStateIndicator,
} from "@mine360/ui";
import {
  MapPinIcon,
  MapPinOffIcon,
  SmartphoneIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { AttendanceEditor } from "./attendance-editor";
import { AttendanceStatusBadge } from "./attendance-status-badge";

/**
 * One crew member: the worker's own clock-in and the supervisor's mark side by side, as two
 * separate facts, with any mismatch the server found (no clock-in, outside the site).
 */
export function AttendanceCard({
  row,
  canMark,
}: {
  row: Attendance;
  canMark: boolean;
}) {
  const [editing, setEditing] = useState(row.status === null);
  const [justSaved, setJustSaved] = useState(false);
  const clockIn = row.clock_in;
  const headingId = `att-${row.employee.id}`;

  return (
    <Card
      aria-labelledby={headingId}
      className={row.mismatch ? "border-warning/60" : undefined}
    >
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-base font-semibold">
          {row.employee.name}
        </h3>
        <AttendanceStatusBadge status={row.status} />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <section
            aria-label="Supervisor mark"
            className="flex flex-col gap-1 rounded-md border p-3 text-sm"
          >
            <h4 className="font-semibold text-muted-foreground">
              Supervisor mark
            </h4>
            {row.status === null ? (
              <p>Not marked yet</p>
            ) : (
              <>
                {row.reason ? <p>Reason: {row.reason}</p> : null}
                {row.marked_by_name && row.marked_at ? (
                  <p className="text-muted-foreground">
                    By {row.marked_by_name} at{" "}
                    <time dateTime={row.marked_at}>
                      {formatHarare(row.marked_at)}
                    </time>
                  </p>
                ) : null}
              </>
            )}
          </section>
          <section
            aria-label="Self clock-in"
            className="flex flex-col gap-1 rounded-md border p-3 text-sm"
          >
            <h4 className="font-semibold text-muted-foreground">
              Self clock-in
            </h4>
            {clockIn ? (
              <>
                <p className="flex items-center gap-1.5">
                  <SmartphoneIcon aria-hidden="true" className="size-4" />
                  <time
                    dateTime={clockIn.occurred_at}
                    className="font-semibold"
                  >
                    {formatHarare(clockIn.occurred_at)}
                  </time>
                  <span>
                    ({clockIn.method === "app" ? "own phone" : "by supervisor"})
                  </span>
                </p>
                <p className="flex items-center gap-1.5">
                  {clockIn.inside_site ? (
                    <MapPinIcon aria-hidden="true" className="size-4" />
                  ) : (
                    <MapPinOffIcon aria-hidden="true" className="size-4" />
                  )}
                  {clockIn.inside_site ? "Inside the site" : "Outside the site"}{" "}
                  · ±{Math.round(clockIn.accuracy_m)} m
                </p>
              </>
            ) : (
              <p>No clock-in</p>
            )}
          </section>
        </div>

        {row.mismatch ? (
          <p
            role="note"
            className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm font-semibold text-warning-soft-foreground"
          >
            <TriangleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            {row.mismatch}
          </p>
        ) : null}

        {canMark ? (
          editing ? (
            <AttendanceEditor
              row={row}
              onSaved={() => {
                setEditing(false);
                setJustSaved(true);
              }}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <NeedsConnectionButton
                variant="outline"
                onClick={() => {
                  setJustSaved(false);
                  setEditing(true);
                }}
              >
                Change mark
              </NeedsConnectionButton>
              {justSaved ? <SaveStateIndicator state="saved" /> : null}
            </div>
          )
        ) : null}
        {canMark && editing && row.status !== null ? (
          <Button
            variant="ghost"
            className="self-start"
            onClick={() => setEditing(false)}
          >
            Cancel
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
