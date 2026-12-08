import { WORKSPACES, type WorkspaceId } from "@mine360/auth";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  CHOICE_TILE_CLASS,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  panelClass,
  RadioGroup,
  RadioGroupItem,
} from "@mine360/ui";
import { CircleCheckIcon, CircleXIcon, DatabaseBackupIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { appEnv } from "../../../app/env";

/** Same values as packages/mocks/src/browser.ts (MOCK_RESET_PARAM / MOCK_RESET_MESSAGE). */
const RESET_PARAM = "mock-reset";
const RESET_MESSAGE = "mine360:mock-reset";
/** How long one app may take to load in its frame and reset (ms). */
export const RESET_TIMEOUT_MS = 20_000;
const RESULT_KEY = "mine360-demo-reset-result";

type Scenario = "riverbed" | "fresh-day";
type Status = "pending" | "done" | "failed";
interface MockControls {
  reset: (scenario?: Scenario) => void;
}

const SCENARIOS: { value: Scenario; label: string; description: string }[] = [
  { value: "riverbed", label: "Example day", description: "The client's example shift already recorded: EX 01 released 07:00, camera departure 07:18, 520 t measured." },
  { value: "fresh-day", label: "Fresh day", description: "Same site, people and machines, nothing recorded today: play the shift live from planning to return." },
];

// ADD-37: the retired Supervisor app has no mock data of its own.
const OTHER_APPS: WorkspaceId[] = ["employee", "management"];

/** Opens one app with ?mock-reset in a hidden frame and waits for its confirmation. */
function resetApp(id: WorkspaceId, scenario: Scenario): Promise<boolean> {
  return new Promise((resolve) => {
    const { origin } = new URL(WORKSPACES[id].url);
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = `Resetting ${WORKSPACES[id].name} demo data`;
    const finish = (ok: boolean) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      frame.remove();
      resolve(ok);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string } | null;
      if (event.origin === origin && data?.type === RESET_MESSAGE) finish(true);
    };
    const timer = setTimeout(() => finish(false), RESET_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    frame.src = `${WORKSPACES[id].url}/login?${RESET_PARAM}=${scenario}`;
    document.body.append(frame);
  });
}

function readLastResult(): Record<string, Status> | null {
  try {
    const raw = sessionStorage.getItem(RESULT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Status>) : null;
  } catch {
    return null;
  }
}

function StatusList({ statuses }: { statuses: Partial<Record<WorkspaceId, Status>> }) {
  return (
    <ul aria-label="Reset progress" className="flex flex-col gap-1 text-sm">
      {(Object.keys(statuses) as WorkspaceId[]).map((id) => (
        <li key={id} className="flex items-center gap-2">
          {statuses[id] === "pending" ? (
            <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin" />
          ) : statuses[id] === "done" ? (
            <CircleCheckIcon aria-hidden="true" className="size-4" />
          ) : (
            <CircleXIcon aria-hidden="true" className="size-4" />
          )}
          <span className="font-semibold">{WORKSPACES[id].name}</span>{" "}
          <span>
            {statuses[id] === "pending" ? "resetting…" : statuses[id] === "done" ? "reset" : "not reached — open it and reload with ?mock-reset"}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Mock mode only: restores the seed in all three apps on this browser. Each app keeps its mock
 * database in its own origin, so the other apps are reset in hidden frames, then this one.
 */
export function DemoResetCard() {
  const controls = (window as Window & { __mine360Mocks?: MockControls }).__mine360Mocks;
  const [scenario, setScenario] = useState<Scenario>("riverbed");
  const [confirming, setConfirming] = useState(false);
  const [statuses, setStatuses] = useState<Partial<Record<WorkspaceId, Status>> | null>(null);
  // The result of a reset that reloaded this page, shown once.
  const [last, setLast] = useState<Record<string, Status> | null>(readLastResult);
  useEffect(() => {
    try {
      sessionStorage.removeItem(RESULT_KEY);
    } catch {
      // Storage blocked: nothing to clear.
    }
  }, []);

  if (!appEnv.useMocks || !controls) return null;
  const running = statuses !== null && Object.values(statuses).includes("pending");

  const run = async () => {
    setConfirming(false);
    setLast(null);
    const initial = Object.fromEntries(OTHER_APPS.map((id) => [id, "pending" as Status]));
    setStatuses(initial);
    const results = await Promise.all(
      OTHER_APPS.map(async (id) => {
        const ok = await resetApp(id, scenario);
        setStatuses((s) => ({ ...s, [id]: ok ? "done" : "failed" }));
        return [id, ok ? "done" : "failed"] as const;
      }),
    );
    try {
      sessionStorage.setItem(RESULT_KEY, JSON.stringify({ ...Object.fromEntries(results), admin: "done" }));
    } catch {
      // Storage blocked: the result is simply not shown after the reload.
    }
    controls.reset(scenario); // resets this app and reloads the page
  };

  return (
    <section aria-labelledby="demo-reset-title" className={panelClass("dashed", "flex max-w-3xl flex-col gap-3")}>
      <div className="flex flex-wrap items-center gap-2">
        <DatabaseBackupIcon aria-hidden="true" className="size-5" />
        <h2 id="demo-reset-title" className="text-lg font-medium">
          Demo data
        </h2>
        <Badge variant="simulated">Mock mode only</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Restores the Riverbed demo data in all three apps on this browser. Everything entered during the demo is lost; signed-in users stay
        signed in.
      </p>
      <RadioGroup value={scenario} onValueChange={(v) => setScenario(v as Scenario)} aria-label="Start from" className="grid gap-2 sm:grid-cols-2">
        {SCENARIOS.map((s) => (
          <Label key={s.value} htmlFor={`scenario-${s.value}`} className={cn(CHOICE_TILE_CLASS, "items-start p-3 font-normal")}>
            <RadioGroupItem id={`scenario-${s.value}`} value={s.value} className="mt-0.5" />
            <span className="flex flex-col gap-1">
              <span className="font-semibold">{s.label}</span>
              <span className="text-xs text-muted-foreground">{s.description}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      <div>
        <Button type="button" variant="destructive" disabled={running} onClick={() => setConfirming(true)}>
          <DatabaseBackupIcon aria-hidden="true" />
          {running ? "Resetting…" : "Reset demo data"}
        </Button>
      </div>
      {statuses ? (
        <div role="status" aria-live="polite">
          <StatusList statuses={statuses} />
        </div>
      ) : null}
      {last ? (
        <Alert variant={Object.values(last).every((s) => s === "done") ? "success" : "warning"}>
          <CircleCheckIcon aria-hidden="true" />
          <AlertTitle>Demo data reset</AlertTitle>
          <AlertDescription>
            <StatusList statuses={last as Partial<Record<WorkspaceId, Status>>} />
          </AlertDescription>
        </Alert>
      ) : null}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset the demo data?</DialogTitle>
            <DialogDescription>
              All three apps on this browser go back to “{SCENARIOS.find((s) => s.value === scenario)?.label}”. Everything entered during
              the demo is lost.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Keep the data
              </Button>
            </DialogClose>
            <Button type="button" variant="destructive" onClick={() => void run()}>
              Reset all three apps
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
