import { formatHarare, harareToday } from "@mine360/domain";
import { EmptyState, ErrorState, Skeleton, StatusBadge, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@mine360/ui";
import { CalendarXIcon } from "lucide-react";
import { Link } from "react-router";
import { DepartureGap } from "../../shared/components/departure-gap";
import { useDayDeployments } from "../../shared/hooks/use-day-deployments";

/** Work happening now (ADD-82): each machine, its operator, scheduled hours, status and the release → departure gap with every departure source. */
export function TodaysDeployments() {
  const today = harareToday();
  const { rows, shift, isPending, error, refetch, sectionName } = useDayDeployments(today, { withEstimates: false });
  if (isPending) return <Skeleton className="h-40 w-full" aria-label="Loading today's deployments" />;
  if (error) return <ErrorState message={error.message} onRetry={refetch} />;
  if (!shift || rows.length === 0) return <EmptyState icon={CalendarXIcon} title="No deployments today" />;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableCaption className="sr-only">Machines at work today: operator, section, scheduled hours, status and release to departure</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Machine</TableHead>
            <TableHead>Operator</TableHead>
            <TableHead>Section</TableHead>
            <TableHead>Scheduled</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Release → departure</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ deployment: d, events }) => (
            <TableRow key={d.id}>
              <TableCell className="font-mono font-semibold">
                <Link to={`/equipment/shift-work?deployment=${d.id}`} className="underline underline-offset-4">
                  {d.primary_equipment.code}
                </Link>
              </TableCell>
              <TableCell>{d.operator.name}</TableCell>
              <TableCell>{sectionName(d.section_id)}</TableCell>
              <TableCell className="tabular whitespace-nowrap">
                {formatHarare(d.planned_start_at, "time")}–{formatHarare(d.planned_finish_at, "time")}
              </TableCell>
              <TableCell>
                <StatusBadge status={d.status} />
              </TableCell>
              <TableCell>{events ? <DepartureGap events={events} /> : <Skeleton className="h-5 w-40" />}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
