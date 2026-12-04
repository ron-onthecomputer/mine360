import type { DeploymentEvent } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { deploymentTimes, sourceText } from "./deployment";

const ev = (id: string, kind: DeploymentEvent["kind"], at: string, source: DeploymentEvent["source"] = "manual", payload = {}): DeploymentEvent => ({
  id, kind, occurred_at: `2026-11-26T${at}:00Z`, recorded_at: `2026-11-26T${at}:00Z`, source,
  reported_by_name: source === "manual" ? "Farai Ncube" : null, camera_observation_id: null, payload,
});

describe("deploymentTimes (INV-01, INV-02)", () => {
  const times = deploymentTimes([
    ev("r", "returned", "12:05", "camera"),
    ev("d2", "departed", "05:20"),
    ev("rel", "released", "05:00"),
    ev("d1", "departed", "05:18", "camera"),
    ev("s", "work_started", "06:15"),
    ev("p", "paused", "08:30", "manual", { pause_id: "p1", reason: "Hose check", engine_running: false }),
    ev("u", "resumed", "08:45", "manual", { pause_id: "p1" }),
    ev("p2", "paused", "09:30", "manual", { pause_id: "p2", reason: "Rain", engine_running: true }),
    ev("f", "finished", "11:15"),
  ]);

  it("keeps every time separate and every departure source", () => {
    expect(times.released?.id).toBe("rel");
    expect(times.departures.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(times.workStarted?.id).toBe("s");
    expect(times.finished?.id).toBe("f");
    expect(times.returned.map((r) => r.id)).toEqual(["r"]);
  });

  it("pairs pauses with their resume and leaves an open pause open", () => {
    expect(times.pauses).toHaveLength(2);
    expect(times.pauses[0]).toMatchObject({ reason: "Hose check", engineRunning: false, resumed: { id: "u" } });
    expect(times.pauses[1]).toMatchObject({ reason: "Rain", resumed: null });
  });

  it("names sources like SourceBadge", () => {
    expect(sourceText({ source: "manual", reported_by_name: "Farai Ncube" })).toBe("Manual · by Farai Ncube");
    expect(sourceText({ source: "camera", reported_by_name: null })).toBe("Camera");
  });
});
