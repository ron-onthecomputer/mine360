import { zodResolver } from "@hookform/resolvers/zod";
import {
  applyServerErrors,
  problemMessage,
  useCorrections,
  useCreateCorrectionMutation,
  useDecideCorrectionMutation,
  useIdempotentSubmit,
} from "@mine360/api-client";
import { formatHarare, harareLocalToIso, isoToHarareLocal } from "@mine360/domain";
import {
  CorrectionDecisionForm,
  CorrectionRequestForm,
  type Correction,
  type CorrectionDecision,
  type CorrectionValue,
  type CorrectionValueKind,
} from "@mine360/schemas";
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  HIGHLIGHT_CLASS,
  Input,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  Skeleton,
  Textarea,
  toast,
} from "@mine360/ui";
import { ArrowRightIcon, CheckIcon, Clock3Icon, FilePenIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { usePermission } from "../session";
import { CORRECTION_FIELD_LABELS, formatCorrectionValue, TARGET_WORDS } from "./correction-format";

const DECISION_BADGE: Record<CorrectionDecision, { label: string; variant: "warning" | "success" | "outline"; icon: typeof CheckIcon }> = {
  pending: { label: "Waiting for a decision", variant: "warning", icon: Clock3Icon },
  accepted: { label: "Accepted", variant: "success", icon: CheckIcon },
  rejected: { label: "Rejected", variant: "outline", icon: XIcon },
};

export function CorrectionDecisionBadge({ decision }: { decision: CorrectionDecision }) {
  const d = DECISION_BADGE[decision];
  return (
    <Badge variant={d.variant}>
      <d.icon aria-hidden="true" />
      {d.label}
    </Badge>
  );
}

type Filter = "pending" | "decided" | "all";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "pending", label: "Waiting" },
  { id: "decided", label: "Decided" },
  { id: "all", label: "All" },
];

export interface CorrectionsPanelProps {
  /** A correction to scroll to and highlight (from a notification link). */
  highlightId?: string | null;
}

/**
 * Correction requests and their history (INV-21, ADD-09): who asked, what changes, why, and who
 * decided with their note. Records are never edited in place; the requester never decides.
 */
export function CorrectionsPanel({ highlightId }: CorrectionsPanelProps) {
  const [filter, setFilter] = useState<Filter>(highlightId ? "all" : "pending");
  const corrections = useCorrections({ limit: 200 });
  const all = corrections.data?.items ?? [];
  const waiting = all.filter((c) => c.decision === "pending").length;
  const items = all.filter((c) => (filter === "all" ? true : filter === "pending" ? c.decision === "pending" : c.decision !== "pending"));
  const [deciding, setDeciding] = useState<{ correction: Correction; decision: "accepted" | "rejected" } | null>(null);

  useEffect(() => {
    if (!highlightId || !corrections.isSuccess) return;
    document.getElementById(`correction-${highlightId}`)?.scrollIntoView?.({ block: "center" });
  }, [highlightId, corrections.isSuccess]);

  return (
    <section aria-label="Corrections" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {waiting === 0 ? "Nothing is waiting for a decision." : `${waiting} waiting for a decision.`} The original record never changes; an
          accepted correction is shown beside it.
        </p>
        <div role="group" aria-label="Show corrections" className="inline-flex rounded-xl border bg-muted p-1">
          {FILTERS.map((f) => (
            <Button
              key={f.id}
              type="button"
              size="sm"
              variant={filter === f.id ? "default" : "ghost"}
              aria-pressed={filter === f.id}
              className="min-h-10 rounded-lg"
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              {f.id === "pending" && waiting > 0 ? <span className="tabular">({waiting})</span> : null}
            </Button>
          ))}
        </div>
      </div>
      {corrections.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : corrections.isError ? (
        <ErrorState message={problemMessage(corrections.error).detail} onRetry={() => void corrections.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={FilePenIcon}
          title={filter === "pending" ? "No corrections waiting" : "No corrections yet"}
          description="Corrections are requested from the record itself, for example a time on a deployment timeline."
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((c) => (
            <CorrectionCard key={c.id} correction={c} highlighted={c.id === highlightId} onDecide={(decision) => setDeciding({ correction: c, decision })} />
          ))}
        </ul>
      )}
      {deciding ? <DecisionDialog correction={deciding.correction} decision={deciding.decision} onClose={() => setDeciding(null)} /> : null}
    </section>
  );
}

function CorrectionCard({
  correction: c,
  highlighted,
  onDecide,
}: {
  correction: Correction;
  highlighted: boolean;
  onDecide: (decision: "accepted" | "rejected") => void;
}) {
  const canDecide = usePermission("correction.decide");
  const title = c.target_label ?? TARGET_WORDS[c.target_type] ?? c.target_type;
  const field = CORRECTION_FIELD_LABELS[c.field] ?? c.field;
  return (
    <li
      id={`correction-${c.id}`}
      aria-label={`${title}: ${field}`}
      className={cn(panelClass("card", "flex flex-col gap-3 p-4"), highlighted && HIGHLIGHT_CLASS)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col">
          <p className="font-semibold">{title}</p>
          <p className="text-sm text-muted-foreground">{field}</p>
        </div>
        <CorrectionDecisionBadge decision={c.decision} />
      </div>
      <p className="flex flex-wrap items-center gap-2 text-base">
        <span className="text-muted-foreground line-through decoration-2" aria-label={`Recorded: ${formatCorrectionValue(c.old_value)}`}>
          {formatCorrectionValue(c.old_value)}
        </span>
        <ArrowRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        <span className="tabular font-semibold" aria-label={`Correct value: ${formatCorrectionValue(c.new_value)}`}>
          {formatCorrectionValue(c.new_value)}
        </span>
      </p>
      <div className={panelClass("well", "flex flex-col gap-1 px-3 py-2 text-sm")}>
        <p>“{c.reason}”</p>
        <p className="text-muted-foreground">
          Asked by {c.requested_by_name} · {formatHarare(c.requested_at)}
        </p>
      </div>
      {c.decision !== "pending" ? (
        <p className="text-sm">
          <span className="font-semibold">
            {c.decision === "accepted" ? "Accepted" : "Rejected"} by {c.decided_by_name ?? "an approver"}
          </span>
          {c.decision_note ? `: ${c.decision_note}` : null}
        </p>
      ) : c.requested_by_me ? (
        <p className="text-sm text-muted-foreground">You asked for this, so another approver decides it.</p>
      ) : canDecide ? (
        <div className="flex flex-wrap gap-2">
          <NeedsConnectionButton onClick={() => onDecide("accepted")}>
            <CheckIcon aria-hidden="true" />
            Accept
          </NeedsConnectionButton>
          <NeedsConnectionButton variant="outline" onClick={() => onDecide("rejected")}>
            <XIcon aria-hidden="true" />
            Reject
          </NeedsConnectionButton>
        </div>
      ) : null}
    </li>
  );
}

function DecisionDialog({ correction, decision, onClose }: { correction: Correction; decision: "accepted" | "rejected"; onClose: () => void }) {
  const form = useForm<CorrectionDecisionForm>({ resolver: zodResolver(CorrectionDecisionForm), defaultValues: { decision, note: "" } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useDecideCorrectionMutation();
  const submit = useIdempotentSubmit();
  const accepting = decision === "accepted";
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await submit.run({ id: correction.id, v }, (idempotencyKey) =>
        mutation.mutateAsync({ correctionId: correction.id, body: { decision: v.decision, note: v.note }, idempotencyKey }),
      );
      toast.success(accepting ? "Correction accepted" : "Correction rejected");
      onClose();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["note"] });
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{accepting ? "Accept this correction" : "Reject this correction"}</DialogTitle>
            <DialogDescription>
              {correction.target_label ?? TARGET_WORDS[correction.target_type]}: {formatCorrectionValue(correction.old_value)} →{" "}
              {formatCorrectionValue(correction.new_value)}. {correction.requested_by_name} sees your note.
            </DialogDescription>
          </DialogHeader>
          <FormRow id="cor-note" label={accepting ? "What did you check?" : "Why is it rejected?"} error={errors.note?.message}>
            <Textarea rows={3} {...fieldAria("cor-note", errors.note?.message)} {...form.register("note")} />
          </FormRow>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <NeedsConnectionButton type="submit" variant={accepting ? "default" : "destructive"} disabled={isSubmitting}>
              {accepting ? "Accept" : "Reject"}
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One field that may be corrected, with its value now. */
export interface CorrectableField {
  field: string;
  label: string;
  kind: CorrectionValueKind;
  current: CorrectionValue;
}

export interface RequestCorrectionDialogProps {
  targetType: string;
  targetId: string;
  /** e.g. "EX 01 · Work started". */
  title: string;
  fields: CorrectableField[];
  onClose: () => void;
}

function toInput(kind: CorrectionValueKind, value: CorrectionValue): string {
  if (value === null) return "";
  if (kind === "time" && typeof value === "string") return isoToHarareLocal(value);
  return String(value);
}

/**
 * Ask for a correction of a record (INV-21): the record stays as it is until someone else accepts
 * the request, and both values stay visible afterwards.
 */
export function RequestCorrectionDialog({ targetType, targetId, title, fields, onClose }: RequestCorrectionDialogProps) {
  const first = fields[0];
  const form = useForm<CorrectionRequestForm>({
    resolver: zodResolver(CorrectionRequestForm),
    defaultValues: { kind: first?.kind ?? "text", field: first?.field ?? "", value: first ? toInput(first.kind, first.current) : "", reason: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const chosen = useWatch({ control: form.control, name: "field" });
  const current = fields.find((f) => f.field === chosen) ?? first;
  const mutation = useCreateCorrectionMutation();
  const submit = useIdempotentSubmit();

  const pick = (name: string) => {
    const f = fields.find((x) => x.field === name);
    if (!f) return;
    form.setValue("field", f.field);
    form.setValue("kind", f.kind);
    form.setValue("value", toInput(f.kind, f.current));
  };

  const onSubmit = form.handleSubmit(async (v) => {
    const newValue = v.kind === "time" ? harareLocalToIso(v.value) : v.kind === "number" ? Number(v.value) : v.value.trim();
    const body = { target_type: targetType, target_id: targetId, field: v.field, new_value: newValue, reason: v.reason.trim() };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Correction requested. Another approver decides it.");
      onClose();
    } catch (error) {
      applyServerErrors(error, form.setError, { fields: ["field", "reason"] });
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Request a correction</DialogTitle>
            <DialogDescription>
              {title}. The record keeps its original value; someone else accepts or rejects your correction.
            </DialogDescription>
          </DialogHeader>
          {fields.length > 1 ? (
            <FormRow id="cor-field" label="What is wrong?" error={errors.field?.message}>
              <NativeSelect value={chosen} onChange={(e) => pick(e.target.value)} {...fieldAria("cor-field", errors.field?.message)}>
                {fields.map((f) => (
                  <NativeSelectOption key={f.field} value={f.field}>
                    {f.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
          ) : null}
          {current ? (
            <p className="text-sm">
              <span className="text-muted-foreground">Recorded now: </span>
              <span className="tabular font-semibold">{formatCorrectionValue(current.current)}</span>
            </p>
          ) : null}
          <FormRow id="cor-value" label={`Correct ${current?.label.toLowerCase() ?? "value"}`} error={errors.value?.message}>
            <Input
              type={current?.kind === "time" ? "datetime-local" : current?.kind === "number" ? "number" : "text"}
              inputMode={current?.kind === "number" ? "decimal" : undefined}
              step={current?.kind === "number" ? "any" : undefined}
              {...fieldAria("cor-value", errors.value?.message)}
              {...form.register("value")}
            />
          </FormRow>
          <FormRow id="cor-reason" label="Why is the record wrong?" error={errors.reason?.message}>
            <Textarea rows={3} {...fieldAria("cor-reason", errors.reason?.message)} {...form.register("reason")} />
          </FormRow>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <NeedsConnectionButton type="submit" disabled={isSubmitting}>
              Request correction
            </NeedsConnectionButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
