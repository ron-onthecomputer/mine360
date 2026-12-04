import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useDecideShiftRequestMutation,
  useIdempotentSubmit,
  useInspections,
  useProblemReports,
  useSections,
  useShiftRequests,
} from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare, harareLocalToIso, harareToday } from "@mine360/domain";
import { PRESTART_ITEMS, ShiftRequestDecisionForm, type ShiftRequest } from "@mine360/schemas";
import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  StoredFileLink,
  fieldAria,
  FormRow,
  NeedsConnectionButton,
  panelClass,
  ProblemKindBadge,
  SaveStateIndicator,
  ShiftRequestCard,
  Skeleton,
  Textarea,
  toast,
  toneClass,
} from "@mine360/ui";
import { CircleCheckIcon, ClipboardListIcon, ListChecksIcon, MessageSquareWarningIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ResolveProblem } from "../../shared/components/resolve-problem";

type Decision = ShiftRequestDecisionForm["decision"];
const DECISION_LABEL: Record<Decision, string> = { approved: "Approve", fulfilled: "Mark delivered", rejected: "Reject" };

function DecisionForm({ request, decision, onDone }: { request: ShiftRequest; decision: Decision; onDone: () => void }) {
  const form = useForm<ShiftRequestDecisionForm>({ resolver: zodResolver(ShiftRequestDecisionForm), defaultValues: { decision, note: "" } });
  const mutation = useDecideShiftRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;
  const id = `request-note-${request.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { decision: v.decision, note: v.note || undefined };
    try {
      await submit.run({ id: request.id, body }, (idempotencyKey) => mutation.mutateAsync({ shiftRequestId: request.id, body, idempotencyKey }));
      toast.success(`Request ${decision === "rejected" ? "rejected" : decision === "fulfilled" ? "marked delivered" : "approved"}`);
      onDone();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["note"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className={panelClass("well", "flex flex-col gap-3")}>
      <FormRow id={id} label={decision === "rejected" ? "Why is it rejected?" : "Note (optional)"} error={errors.note?.message}>
        <Textarea rows={2} {...fieldAria(id, errors.note?.message)} {...form.register("note")} />
      </FormRow>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" variant={decision === "rejected" ? "destructive" : "default"} disabled={isSubmitting}>
          {submit.state === "failed" ? "Retry" : DECISION_LABEL[decision]}
        </NeedsConnectionButton>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

function DecisionControls({ request }: { request: ShiftRequest }) {
  const [decision, setDecision] = useState<Decision | null>(null);
  if (request.state === "rejected" || request.state === "fulfilled") return null;
  // As INV-21: nobody decides their own request (the server refuses it too).
  if (request.mine) return <p className="text-sm text-muted-foreground">You made this request: another manager decides it.</p>;
  if (request.state === "open") return <p className="text-sm text-muted-foreground">With the section supervisor.</p>;
  if (decision) return <DecisionForm request={request} decision={decision} onDone={() => setDecision(null)} />;
  const options: Decision[] = request.state === "escalated" ? ["approved", "rejected"] : ["fulfilled"];
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((d) => (
        <NeedsConnectionButton key={d} variant={d === "rejected" ? "outline" : "default"} onClick={() => setDecision(d)} aria-label={`${DECISION_LABEL[d]}: ${request.note}`}>
          {DECISION_LABEL[d]}
        </NeedsConnectionButton>
      ))}
    </div>
  );
}

function useSectionName() {
  const sections = useSections();
  return (id: string | null | undefined) => (id ? (sections.data?.items.find((s) => s.id === id)?.name ?? id) : "Site");
}

/** Food, PPE, tools, equipment and assistance requests from the field (SCP-09). */
export function ShiftRequestsPanel() {
  const requests = useShiftRequests({ limit: 100 });
  const sectionName = useSectionName();
  if (requests.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading requests" />;
  if (requests.error) {
    return <ErrorState title={problemMessage(requests.error).title} message={problemMessage(requests.error).detail} onRetry={() => void requests.refetch()} />;
  }
  const open = requests.data.items.filter((r) => r.state === "open" || r.state === "escalated" || r.state === "approved");
  const done = requests.data.items.filter((r) => r.state === "rejected" || r.state === "fulfilled");
  if (requests.data.items.length === 0) return <EmptyState icon={ClipboardListIcon} title="No requests from the field" />;
  return (
    <div className="flex flex-col gap-3">
      <ul className="grid gap-3 lg:grid-cols-2" aria-label="Open requests">
        {open.map((r) => (
          <ShiftRequestCard key={r.id} request={r} sectionName={sectionName(r.section_id)}>
            <RequirePermission perm="request.decide">
              <DecisionControls request={r} />
            </RequirePermission>
          </ShiftRequestCard>
        ))}
      </ul>
      {done.length > 0 ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">Decided requests ({done.length})</summary>
          <ul className="grid gap-3 lg:grid-cols-2">
            {done.map((r) => (
              <ShiftRequestCard key={r.id} request={r} sectionName={sectionName(r.section_id)} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** Problem reports, breakdowns, unsafe conditions and Safety stops (SCP-13). */
export function ProblemReportsPanel() {
  const reports = useProblemReports({ limit: 100 }, { refetchInterval: 30_000 });
  const sectionName = useSectionName();
  if (reports.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading problem reports" />;
  if (reports.error) {
    return <ErrorState title={problemMessage(reports.error).title} message={problemMessage(reports.error).detail} onRetry={() => void reports.refetch()} />;
  }
  if (reports.data.items.length === 0) return <EmptyState icon={MessageSquareWarningIcon} title="No problems reported" />;
  return (
    <ul className={panelClass("list", "flex flex-col")} aria-label="Problem reports">
      {reports.data.items.map((p) => (
        <li key={p.id} className={cn("flex flex-col gap-1 p-4", p.kind === "safety_stop" && toneClass("danger"))}>
          <div className="flex flex-wrap items-center gap-2">
            <ProblemKindBadge kind={p.kind} />
            {p.equipment_code ? <span className="font-semibold">{p.equipment_code}</span> : null}
            <Badge variant={p.status === "open" ? "warning" : "outline"}>
              {p.status === "open" ? <WrenchIcon aria-hidden="true" /> : <CircleCheckIcon aria-hidden="true" />}
              {p.status === "open" ? "Open" : "Resolved"}
            </Badge>
          </div>
          <p>{p.description}</p>
          <p className="text-sm text-muted-foreground">
            {sectionName(p.section_id)} · {p.reported_by_name} · happened {formatHarare(p.occurred_at)} · received {formatHarare(p.received_at)}
            {p.lat != null && p.lon != null ? ` · location ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}` : ""}
          </p>
          {p.photo_url ? <StoredFileLink url={p.photo_url} label="Open photo" /> : null}
          <ResolveProblem report={p} />
        </li>
      ))}
    </ul>
  );
}

const ITEM_LABEL = Object.fromEntries(PRESTART_ITEMS.map((i) => [i.key, i.label])) as Record<string, string>;

/** Today's pre-start inspections, defects first. */
export function InspectionsPanel() {
  const today = harareToday();
  const inspections = useInspections({ from: harareLocalToIso(`${today}T00:00`), limit: 100 });
  const sectionName = useSectionName();
  if (inspections.isPending) return <Skeleton className="h-32 w-full" aria-label="Loading inspections" />;
  if (inspections.error) {
    return <ErrorState title={problemMessage(inspections.error).title} message={problemMessage(inspections.error).detail} onRetry={() => void inspections.refetch()} />;
  }
  const items = [...inspections.data.items].sort((a, b) => (a.result === b.result ? 0 : a.result === "defects" ? -1 : 1));
  if (items.length === 0) return <EmptyState icon={ListChecksIcon} title="No inspections today" />;
  return (
    <ul className="grid gap-3 lg:grid-cols-2" aria-label="Pre-start inspections today">
      {items.map((i) => (
        <li key={i.id} className={panelClass("card", "flex flex-col gap-1")}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{i.equipment.code}</span>
            <Badge variant={i.result === "pass" ? "success" : "destructive"}>
              {i.result === "pass" ? <CircleCheckIcon aria-hidden="true" /> : <WrenchIcon aria-hidden="true" />}
              {i.result === "pass" ? "Passed" : "Defects found"}
            </Badge>
          </div>
          {i.defects_note ? <p>{i.defects_note}</p> : null}
          {i.result === "defects" ? (
            <ul className="list-disc pl-5 text-sm">
              {i.items.filter((x) => !x.ok).map((x) => (
                <li key={x.key}>
                  {ITEM_LABEL[x.key] ?? x.key}
                  {x.note ? `: ${x.note}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {sectionName(i.section_id)} · {i.inspected_by_name} · {formatHarare(i.inspected_at)}
          </p>
        </li>
      ))}
    </ul>
  );
}
