import { zodResolver } from "@hookform/resolvers/zod";
import { harareLocalToIso, harareNowLocal } from "@mine360/domain";
import {
  SafetyStopForm,
  type CreateProblemReportRequest,
} from "@mine360/schemas";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  fieldAria,
  FormRow,
  getDevicePosition,
  Textarea,
} from "@mine360/ui";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { v7 as uuidv7 } from "uuid";
import { useOutbox } from "../outbox-context";
import { SavedItemStatus } from "./saved-item-status";

const DEFAULT_TEXT = "Safety stop: I stopped work because it became dangerous.";

/**
 * The employee's Safety stop (SCP-13). A large, always-visible button; one extra tap confirms.
 * It is saved on the phone and sent as a critical problem report by the outbox, so it works with
 * no signal (INV-22). It tells people — it does not switch off a machine remotely.
 */
export function SafetyStopButton() {
  const { outbox, ready } = useOutbox();
  const [open, setOpen] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const form = useForm<SafetyStopForm>({
    resolver: zodResolver(SafetyStopForm),
    defaultValues: { note: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    if (!outbox) return;
    // Location helps people find the operator, but never delays the stop: 4 s at most.
    const position = await getDevicePosition({ timeoutMs: 4_000 }).catch(
      () => null,
    );
    const payload: CreateProblemReportRequest = {
      client_id: uuidv7(),
      kind: "safety_stop",
      description: values.note
        ? `${DEFAULT_TEXT} ${values.note}`
        : DEFAULT_TEXT,
      occurred_at: harareLocalToIso(harareNowLocal()),
      ...(position ? { lat: position.lat, lon: position.lon } : {}),
    };
    const item = await outbox.enqueue(
      "problem-reports",
      payload,
      "SAFETY STOP",
    );
    setSavedId(item.id);
    form.reset({ note: "" });
    setOpen(false);
  });

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="destructive"
        className="h-18 w-full text-xl font-bold uppercase tracking-wide"
        disabled={!ready}
        onClick={() => setOpen(true)}
      >
        Safety stop
      </Button>
      <p className="text-sm text-muted-foreground">
        Stop work first. This tells your supervisor and the Project Manager at
        once, even with no signal.
      </p>
      <SavedItemStatus itemId={savedId} what="Safety stop" />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Send a Safety stop?</DialogTitle>
              <DialogDescription>
                Stop the machine and move to safety. Your supervisor and the
                Project Manager get a critical alert.
              </DialogDescription>
            </DialogHeader>
            <FormRow
              id="safety-stop-note"
              label="What is dangerous? (optional)"
              error={errors.note?.message}
            >
              <Textarea
                rows={2}
                {...fieldAria("safety-stop-note", errors.note?.message)}
                {...form.register("note")}
              />
            </FormRow>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-control-lg"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                className="h-control-lg font-bold"
                disabled={isSubmitting}
              >
                Send Safety stop
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
