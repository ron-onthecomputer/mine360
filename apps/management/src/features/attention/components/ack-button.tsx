import { problemMessage, useAckNotificationMutation, useIdempotentSubmit } from "@mine360/api-client";
import { NeedsConnectionButton, toast } from "@mine360/ui";

/**
 * Acknowledges an alert through the server. Offline it says "Needs connection" (INV-23); a failed
 * attempt shows "Not saved — Retry", which reuses the same Idempotency-Key (INV-09).
 */
export function AckButton({ notificationId, title }: { notificationId: string; title: string }) {
  const mutation = useAckNotificationMutation();
  const submit = useIdempotentSubmit();
  const ack = async () => {
    try {
      await submit.run({ notificationId }, (idempotencyKey) => mutation.mutateAsync({ notificationId, idempotencyKey }));
      toast.success(`Acknowledged: ${title}`);
    } catch (error) {
      toast.error(problemMessage(error).detail || "Not saved. Try again.");
    }
  };
  return (
    <NeedsConnectionButton size="sm" variant="outline" onClick={() => void ack()} disabled={mutation.isPending} aria-label={`Acknowledge: ${title}`}>
      {submit.state === "failed" ? "Not saved — Retry" : "Acknowledge"}
    </NeedsConnectionButton>
  );
}
