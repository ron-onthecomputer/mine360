import { normaliseError, problemMessage, useCreateClockEventMutation, useIdempotentSubmit } from "@mine360/api-client";
import { formatHarare } from "@mine360/domain";
import type { ClockEvent, ClockKind, CreateClockEventRequest } from "@mine360/schemas";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  getDevicePosition,
  NeedsConnectionButton,
  PositionError,
  type DevicePosition,
} from "@mine360/ui";
import { CircleCheckIcon, LoaderCircleIcon, LogInIcon, LogOutIcon, MapPinIcon, MapPinOffIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";

export interface ClockCardProps {
  /** My clock events today, oldest first. */
  events: readonly ClockEvent[];
  loading: boolean;
}

type Phase =
  | { kind: "idle" }
  | { kind: "locating" }
  | { kind: "saving"; position: DevicePosition }
  | { kind: "failed"; position: DevicePosition; message: string }
  | { kind: "error"; message: string };

/** Above this, the fix is rough: still sent, but the user is told. */
const ROUGH_ACCURACY_M = 100;

function siteText(e: ClockEvent) {
  return e.inside_site ? "inside the site" : "outside the site boundary";
}

/**
 * Self clock-in, shown only while the `employee_self_clock` flag is on (ADD-40; otherwise the
 * Site manager clocks workers in and Today shows <WaitingForManagerCard>).
 * Clock in / Clock out with the phone's location (online only, INV-23). The position is taken
 * once per press; a retry after "Not saved" resends the same position with the same
 * Idempotency-Key (INV-09), so a lost answer never records two clock-ins.
 */
export function ClockCard({ events, loading }: ClockCardProps) {
  const mutation = useCreateClockEventMutation();
  const submit = useIdempotentSubmit();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [result, setResult] = useState<ClockEvent | null>(null);
  const pendingBody = useRef<CreateClockEventRequest | null>(null);

  const last = events.at(-1) ?? null;
  const nextKind: ClockKind = last?.kind === "in" ? "out" : "in";
  const label = nextKind === "in" ? "Clock in" : "Clock out";
  const busy = phase.kind === "locating" || phase.kind === "saving";

  async function send(body: CreateClockEventRequest, position: DevicePosition) {
    setPhase({ kind: "saving", position });
    try {
      const event = await submit.run(body, (idempotencyKey) => mutation.mutateAsync({ body, idempotencyKey }));
      pendingBody.current = null;
      setResult(event);
      setPhase({ kind: "idle" });
    } catch (error) {
      const problem = normaliseError(error);
      const message = problemMessage(problem);
      if (problem.isRetryable) {
        setPhase({ kind: "failed", position, message: message.detail || message.title });
      } else {
        // The server refused it (e.g. already clocked in): this submission is over.
        pendingBody.current = null;
        submit.reset();
        setPhase({ kind: "error", message: message.detail || message.title });
      }
    }
  }

  async function press() {
    setResult(null);
    setPhase({ kind: "locating" });
    let position: DevicePosition;
    try {
      position = await getDevicePosition();
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof PositionError ? error.message : "The location could not be read." });
      return;
    }
    const body: CreateClockEventRequest = { kind: nextKind, lat: position.lat, lon: position.lon, accuracy_m: position.accuracyM };
    pendingBody.current = body;
    await send(body, position);
  }

  function retry() {
    if (phase.kind !== "failed" || !pendingBody.current) return;
    void send(pendingBody.current, phase.position);
  }

  const Icon = nextKind === "in" ? LogInIcon : LogOutIcon;
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div aria-live="polite" className="text-base">
          {loading ? (
            <span className="text-muted-foreground">Checking your clock-ins…</span>
          ) : last ? (
            <span>
              Last: <strong>{last.kind === "in" ? "clocked in" : "clocked out"}</strong> at{" "}
              <span className="tabular-nums">{formatHarare(last.occurred_at, "time")}</span> ({siteText(last)})
            </span>
          ) : (
            <span>You have not clocked in today.</span>
          )}
        </div>

        {phase.kind === "failed" ? (
          <div className="flex flex-col gap-3" role="alert">
            <p className="flex items-center gap-2 font-semibold text-destructive">
              <TriangleAlertIcon aria-hidden="true" className="size-5" />
              Not saved — {phase.message}
            </p>
            <NeedsConnectionButton className="h-control-lg w-full text-base" onClick={retry}>
              <RotateCcwIcon aria-hidden="true" />
              Retry {label.toLowerCase()}
            </NeedsConnectionButton>
            <Button
              variant="ghost"
              className="h-control"
              onClick={() => {
                pendingBody.current = null;
                submit.reset();
                setPhase({ kind: "idle" });
              }}
            >
              Cancel
            </Button>
          </div>
        ) : (
          <NeedsConnectionButton className="h-20 w-full text-xl" disabled={busy || loading} onClick={() => void press()}>
            {busy ? <LoaderCircleIcon aria-hidden="true" className="size-6 animate-spin" /> : <Icon aria-hidden="true" className="size-6" />}
            {phase.kind === "locating" ? "Finding your location…" : phase.kind === "saving" ? "Saving…" : label}
          </NeedsConnectionButton>
        )}

        {phase.kind === "saving" || phase.kind === "failed" ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <MapPinIcon aria-hidden="true" className="size-4" />
            Location found (accuracy ±{phase.position.accuracyM} m)
            {phase.position.accuracyM > ROUGH_ACCURACY_M ? " — rough; it is still sent" : ""}
          </p>
        ) : null}

        {phase.kind === "error" ? (
          <Alert variant="destructive" role="alert">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>{phase.message}</AlertDescription>
          </Alert>
        ) : null}

        {result ? (
          result.inside_site ? (
            <Alert variant="success">
              <CircleCheckIcon aria-hidden="true" />
              <AlertTitle>
                {result.kind === "in" ? "Clocked in" : "Clocked out"} at {formatHarare(result.occurred_at, "time")}
              </AlertTitle>
              <AlertDescription>Inside the site · location accuracy ±{Math.round(result.accuracy_m ?? 0)} m.</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="warning">
              <MapPinOffIcon aria-hidden="true" />
              <AlertTitle>
                {result.kind === "in" ? "Clocked in" : "Clocked out"} at {formatHarare(result.occurred_at, "time")} — outside the site boundary
              </AlertTitle>
              <AlertDescription>
                It was saved. Your manager will see that you were outside the site (accuracy ±{Math.round(result.accuracy_m ?? 0)} m).
              </AlertDescription>
            </Alert>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}
