import { zodResolver } from "@hookform/resolvers/zod";
import { harareLocalToIso, harareNowLocal } from "@mine360/domain";
import { DelayNoteForm as DelayNoteFormSchema, type CreateDelayNoteRequest } from "@mine360/schemas";
import { Button, fieldAria, FormRow, Input, NativeSelect, NativeSelectOption, Textarea } from "@mine360/ui";
import { SaveIcon } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { v7 as uuidv7 } from "uuid";
import { useOutbox } from "../outbox-context";
import { SavedItemStatus } from "./saved-item-status";

export interface DelayNoteDeploymentOption {
  id: string;
  /** e.g. "EX 01 · Tinashe Dube · Working". */
  label: string;
}

export interface DelayNoteFormProps {
  deployments: readonly DelayNoteDeploymentOption[];
  /** Pre-selects a deployment (e.g. from a deployment page). */
  defaultDeploymentId?: string;
}

/** A note about a delay on a deployment (INV-22): saved on the phone, sent by the outbox. */
export function DelayNoteForm({ deployments, defaultDeploymentId }: DelayNoteFormProps) {
  const { outbox, ready } = useOutbox();
  const ids = useId();
  const [savedId, setSavedId] = useState<string | null>(null);
  const form = useForm<DelayNoteFormSchema>({
    resolver: zodResolver(DelayNoteFormSchema),
    defaultValues: { deployment_id: defaultDeploymentId ?? "", reason: "", occurred_at: harareNowLocal(), not_after: harareNowLocal() },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    if (!outbox) return;
    const payload: CreateDelayNoteRequest = {
      client_id: uuidv7(),
      deployment_id: values.deployment_id,
      reason: values.reason.trim(),
      occurred_at: harareLocalToIso(values.occurred_at),
    };
    const machine = deployments.find((d) => d.id === values.deployment_id)?.label.split(" · ")[0] ?? "Deployment";
    const item = await outbox.enqueue("delay-notes", payload, `${machine}: ${payload.reason.slice(0, 80)}`);
    setSavedId(item.id);
    form.reset({ deployment_id: values.deployment_id, reason: "", occurred_at: harareNowLocal(), not_after: harareNowLocal() });
  });

  const id = (name: string) => `${ids}-${name}`;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <FormRow id={id("deployment_id")} label="Deployment" error={errors.deployment_id?.message}>
        <NativeSelect className="h-control-lg w-full" {...fieldAria(id("deployment_id"), errors.deployment_id?.message)} {...form.register("deployment_id")}>
          <NativeSelectOption value="">Choose a deployment</NativeSelectOption>
          {deployments.map((d) => (
            <NativeSelectOption key={d.id} value={d.id}>
              {d.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormRow>
      <FormRow id={id("reason")} label="What caused the delay?" error={errors.reason?.message}>
        <Textarea rows={3} {...fieldAria(id("reason"), errors.reason?.message)} {...form.register("reason")} />
      </FormRow>
      <FormRow id={id("occurred_at")} label="When did it start?" error={errors.occurred_at?.message} hint="Africa/Harare time">
        <Input type="datetime-local" className="h-control-lg" {...fieldAria(id("occurred_at"), errors.occurred_at?.message, true)} {...form.register("occurred_at")} />
      </FormRow>
      <Button type="submit" className="h-control-lg w-full text-base" disabled={!ready || isSubmitting}>
        <SaveIcon aria-hidden="true" />
        Save and send note
      </Button>
      <SavedItemStatus itemId={savedId} what="Delay note" />
    </form>
  );
}
