import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, problemMessage, useIdempotentSubmit, useSafetyRules, useUpdateSafetyRulesMutation } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import { SafetyRulesForm, type SafetyRules } from "@mine360/schemas";
import { ErrorState, fieldAria, FormRow, NeedsConnectionButton, panelClass, SaveStateIndicator, Skeleton, Textarea, toast } from "@mine360/ui";
import { useState } from "react";
import { useForm } from "react-hook-form";

function Editor({ rules }: { rules: SafetyRules }) {
  const form = useForm<SafetyRulesForm>({ resolver: zodResolver(SafetyRulesForm), defaultValues: { text: rules.rules.join("\n") } });
  const { errors, isSubmitting } = form.formState;
  const mutation = useUpdateSafetyRulesMutation();
  const submit = useIdempotentSubmit();
  const [message, setMessage] = useState<string | null>(null);
  const onSubmit = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { rules: v.text.split("\n").map((l) => l.trim()).filter(Boolean), version: rules.version };
    try {
      await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      toast.success("Safety rules saved. Employees confirm the new version.");
      submit.reset();
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["text"] }).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Safety rules" className={panelClass("card", "flex max-w-3xl flex-col gap-3")}>
      <FormRow id="safety-rules" label="One rule per line" error={errors.text?.message}>
        <Textarea rows={8} {...fieldAria("safety-rules", errors.text?.message)} {...form.register("text")} />
      </FormRow>
      <p className="text-sm text-muted-foreground">
        Version {rules.version}
        {rules.updated_at ? ` · changed by ${rules.updated_by_name || "Not recorded"} on ${formatHarare(rules.updated_at, "datetime")}` : ""}. Saving makes a new version
        that every employee confirms on their Today screen.
      </p>
      {message ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <NeedsConnectionButton type="submit" disabled={isSubmitting}>
          {submit.state === "failed" ? "Not saved — Retry" : "Save safety rules"}
        </NeedsConnectionButton>
        <SaveStateIndicator state={submit.state === "saved" ? "idle" : submit.state} />
      </div>
    </form>
  );
}

/** Site safety rules shown to employees (ADD-12). */
export function SafetyRulesSection() {
  const rules = useSafetyRules();
  if (rules.isPending) return <Skeleton className="h-48 w-full" aria-label="Loading safety rules" />;
  if (rules.error) return <ErrorState title={problemMessage(rules.error).title} message={problemMessage(rules.error).detail} onRetry={() => void rules.refetch()} />;
  return <Editor key={rules.data.version} rules={rules.data} />;
}
