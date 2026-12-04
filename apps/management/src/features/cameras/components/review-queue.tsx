import { zodResolver } from "@hookform/resolvers/zod";
import { applyServerErrors, useCvObservations, useIdempotentSubmit, useReviewCvObservationMutation } from "@mine360/api-client";
import { RequirePermission } from "@mine360/auth";
import { formatHarare } from "@mine360/domain";
import { CameraReviewForm, type Camera, type CameraReviewFormValues, type CvObservation, type Equipment } from "@mine360/schemas";
import {
  EmptyState,
  ErrorState,
  fieldAria,
  FormRow,
  NativeSelect,
  NativeSelectOption,
  NeedsConnectionButton,
  panelClass,
  SaveStateIndicator,
  SimulatedBadge,
  Skeleton,
  toast,
} from "@mine360/ui";
import { CheckIcon, ListChecksIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { formatConfidence, OBSERVATION_KIND } from "../lib/labels";

interface ReviewItemProps {
  observation: CvObservation;
  cameraName: string;
  machines: readonly Equipment[];
}

/**
 * One observation waiting for a person: accept it, reject it, or attribute it to a machine first.
 * An approval needs the server (INV-23): offline the buttons say "Needs connection", nothing is
 * optimistic, and "Retry" resends with the same Idempotency-Key (INV-09).
 */
function ReviewItem({ observation, cameraName, machines }: ReviewItemProps) {
  const matched = machines.find((m) => m.code === observation.equipment_code);
  const form = useForm<CameraReviewForm, unknown, CameraReviewFormValues>({
    resolver: zodResolver(CameraReviewForm),
    defaultValues: {
      decision: "accepted",
      equipment_id: matched?.id ?? "",
      needs_machine: !observation.equipment_code && observation.kind !== "unknown_motion",
    },
  });
  const { errors } = form.formState;
  const mutation = useReviewCvObservationMutation();
  const submit = useIdempotentSubmit();
  const lastDecision = useRef<CameraReviewFormValues["decision"]>("accepted");
  const [message, setMessage] = useState<string | null>(null);
  const selectId = `review-${observation.id}-machine`;
  const title = `${OBSERVATION_KIND[observation.kind]} at ${formatHarare(observation.observed_at)}`;

  const send = form.handleSubmit(async (v) => {
    setMessage(null);
    const body = { decision: v.decision, ...(v.equipment_id && v.equipment_id !== matched?.id ? { equipment_id: v.equipment_id } : {}) };
    const variables = { observationId: observation.id, body };
    try {
      await submit.run(variables, (idempotencyKey) => mutation.mutateAsync({ ...variables, idempotencyKey }));
      toast.success(v.decision === "accepted" ? `${title} accepted` : `${title} rejected`);
    } catch (error) {
      setMessage(applyServerErrors(error, form.setError, { fields: ["equipment_id"] }).message);
    }
  });

  const decide = (decision: CameraReviewFormValues["decision"]) => {
    lastDecision.current = decision;
    form.setValue("decision", decision);
    void send();
  };
  const busy = submit.state === "saving";

  return (
    <li>
      <form
        aria-label={`Review: ${title}`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          decide("accepted");
        }}
        className={panelClass("card", "flex flex-col gap-3")}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base font-medium">{title}</h3>
          <span className="text-sm text-muted-foreground">{cameraName}</span>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Confidence</dt>
            <dd className="tabular font-semibold">{formatConfidence(observation.confidence)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Cycle duration</dt>
            <dd className="tabular font-semibold">
              {observation.cycle_duration_s != null ? `${observation.cycle_duration_s} s` : <span className="font-normal text-muted-foreground">Not a cycle</span>}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Camera matched</dt>
            <dd className="font-mono font-semibold">
              {observation.equipment_code ?? <span className="font-sans font-normal text-muted-foreground">No machine</span>}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Arrival</dt>
            <dd>{observation.late ? "Arrived late from the camera" : "On time"}</dd>
          </div>
        </dl>
        <RequirePermission
          perm="camera.review"
          fallback={<p className="text-sm text-muted-foreground">Waiting for the Project Manager to review.</p>}
        >
          <div className="flex flex-wrap items-end gap-3">
            <FormRow id={selectId} label="Machine" error={errors.equipment_id?.message} hint="Attribute the observation to the machine you can see.">
              <NativeSelect {...fieldAria(selectId, errors.equipment_id?.message, true)} {...form.register("equipment_id")}>
                <NativeSelectOption value="">{observation.equipment_code ? `Keep ${observation.equipment_code}` : "Choose a machine"}</NativeSelectOption>
                {machines.map((m) => (
                  <NativeSelectOption key={m.id} value={m.id}>
                    {m.code}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </FormRow>
            <NeedsConnectionButton type="button" disabled={busy} onClick={() => decide("accepted")}>
              <CheckIcon aria-hidden="true" />
              Accept
            </NeedsConnectionButton>
            <NeedsConnectionButton type="button" variant="outline" disabled={busy} onClick={() => decide("rejected")}>
              <XIcon aria-hidden="true" />
              Reject
            </NeedsConnectionButton>
          </div>
          {message ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {message}
            </p>
          ) : null}
          <SaveStateIndicator
            state={submit.state === "saved" ? "idle" : submit.state}
            onRetry={() => decide(lastDecision.current)}
          />
        </RequirePermission>
      </form>
    </li>
  );
}

export interface ReviewQueueProps {
  cameras: readonly Camera[];
  machines: readonly Equipment[];
  /** Scroll to the queue (opened from a notification). */
  focus?: boolean;
}

/** Observations the model was unsure of. Nothing here counts until a person accepts it. */
export function ReviewQueue({ cameras, machines, focus = false }: ReviewQueueProps) {
  const queue = useCvObservations({ status: "needs_review", limit: 200 });
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView?.({ block: "start" });
  }, [focus]);
  const name = new Map(cameras.map((c) => [c.id, c.name]));
  const items = queue.data?.items ?? [];

  return (
    <section ref={ref} id="review" aria-labelledby="review-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="review-title" className="text-lg font-medium">
          Review queue {queue.data ? <span className="text-muted-foreground">({items.length})</span> : null}
        </h2>
        {items.some((o) => o.simulated) ? <SimulatedBadge /> : null}
      </div>
      {queue.isPending ? (
        <Skeleton className="h-32" />
      ) : queue.error ? (
        <ErrorState message={queue.error.message} onRetry={() => void queue.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={ListChecksIcon} title="Nothing to review" description="Every camera observation has been accepted or rejected." />
      ) : (
        <ul aria-label="Observations needing review" className="flex flex-col gap-3">
          {items.map((o) => (
            <ReviewItem key={o.id} observation={o} cameraName={name.get(o.camera_id) ?? o.camera_id} machines={machines} />
          ))}
        </ul>
      )}
    </section>
  );
}
