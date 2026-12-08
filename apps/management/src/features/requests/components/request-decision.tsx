import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useDecideShiftRequestMutation, useIdempotentSubmit } from "@mine360/api-client";
import { hasPermission, useMe } from "@mine360/auth";
import { ShiftRequestDecisionForm, type ShiftRequest } from "@mine360/schemas";
import { Button, fieldAria, FormRow, NeedsConnectionButton, panelClass, SaveStateIndicator, Textarea, toast } from "@mine360/ui";
import { EscalateForm } from "./escalate-form";
import { useState } from "react";
import { useForm } from "react-hook-form";

type Decision = ShiftRequestDecisionForm["decision"];
const LABEL: Record<Decision, string> = { approved: "Approve", fulfilled: "Mark delivered", rejected: "Reject" };

function DecisionForm({ request, decision, onDone }: { request: ShiftRequest; decision: Decision; onDone: () => void }) {
  const form = useForm<ShiftRequestDecisionForm>({ resolver: zodResolver(ShiftRequestDecisionForm), defaultValues: { decision, note: "" } });
  const mutation = useDecideShiftRequestMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const { errors, isSubmitting } = form.formState;
  const id = `decision-note-${request.id}`;
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { decision: v.decision, note: v.note || undefined };
    try {
      // INV-09: one key per decision, reused on Retry. INV-23: needs the server.
      await submit.run({ id: request.id, body }, (idempotencyKey) => mutation.mutateAsync({ shiftRequestId: request.id, body, idempotencyKey }));
      toast.success(`${LABEL[decision]}: saved`);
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
        <NeedsConnectionButton type="submit" size="lg" variant={decision === "rejected" ? "destructive" : "default"} disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : LABEL[decision]}
        </NeedsConnectionButton>
        <Button type="button" size="lg" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/**
 * Decide a crew request (SCP-09). ADD-37: the Site manager (request.decide) approves or rejects it
 * directly and marks what was approved as delivered. A role a site still gives request.escalate only
 * (Settings) rejects or escalates, as ADD-11. As INV-21, nobody decides their own request.
 */
export function RequestDecision({ request }: { request: ShiftRequest }) {
  const me = useMe();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [escalating, setEscalating] = useState(false);
  const decides = hasPermission(me, "request.decide");
  const escalates = !decides && hasPermission(me, "request.escalate");
  if (!decides && !escalates) return null;
  if (request.state === "rejected" || request.state === "fulfilled") return null;
  if (request.mine) return <p className="text-sm text-muted-foreground">You made this request: another manager decides it.</p>;
  if (escalates && request.state === "escalated") return <p className="text-sm text-muted-foreground">Sent to management for a decision.</p>;
  if (escalating) return <EscalateForm request={request} onDone={() => setEscalating(false)} />;
  if (decision) return <DecisionForm request={request} decision={decision} onDone={() => setDecision(null)} />;
  const options: Decision[] = request.state === "approved" ? ["fulfilled"] : decides ? ["approved", "rejected"] : ["rejected"];
  return (
    <div className="flex flex-wrap gap-2">
      {escalates && request.state === "open" ? (
        <NeedsConnectionButton size="lg" onClick={() => setEscalating(true)}>
          Escalate to management
        </NeedsConnectionButton>
      ) : null}
      {options.map((d) => (
        <NeedsConnectionButton
          key={d}
          size="lg"
          variant={d === "rejected" ? "outline" : "default"}
          onClick={() => setDecision(d)}
          aria-label={`${LABEL[d]}: ${request.note}`}
        >
          {LABEL[d]}
        </NeedsConnectionButton>
      ))}
    </div>
  );
}
