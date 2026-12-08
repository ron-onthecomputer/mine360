import { describe, expect, it } from "vitest";
import { funnelRows, type FunnelGapRow } from "./production";

const funnel = (q: { exc: number | null; del: number | null; fed: number | null; proc: number | null; gold: number | null }) => ({
  stages: [
    { stage: "excavated" as const, quantity: q.exc, unit: "t" as const },
    { stage: "stockpiled" as const, quantity: q.del, unit: "t" as const },
    { stage: "plant_fed" as const, quantity: q.fed, unit: "t" as const },
    { stage: "processed" as const, quantity: q.proc, unit: "t" as const },
    { stage: "gold_recovered" as const, quantity: q.gold, unit: "g" as const },
  ],
});

const gaps = (rows: ReturnType<typeof funnelRows>) => rows.filter((r): r is FunnelGapRow => r.type === "gap");

describe("funnelRows", () => {
  it("keeps every stage separate and flags the fed → processed gap of the example shift (INV-16)", () => {
    const rows = funnelRows(funnel({ exc: 520, del: 520, fed: 520, proc: 500, gold: 36 }));
    expect(rows.filter((r) => r.type === "stage").map((r) => r.type === "stage" && r.quantity)).toEqual([520, 520, 520, 500, 36]);
    expect(gaps(rows).map((g) => [g.from, g.to, g.kind, g.difference, g.needsExplanation])).toEqual([
      ["excavated", "stockpiled", "none", 0, false],
      ["stockpiled", "plant_fed", "none", 0, false],
      ["plant_fed", "processed", "less", 20, true],
    ]);
  });

  it("never compares grams of gold with tonnes", () => {
    const rows = funnelRows(funnel({ exc: 1, del: 1, fed: 1, proc: 1, gold: 1 }));
    expect(gaps(rows).some((g) => g.to === "gold_recovered")).toBe(false);
  });

  it("does not invent a missing stage: the gap is unknown and still needs explanation", () => {
    const rows = funnelRows(funnel({ exc: 520, del: null, fed: 520, proc: 530, gold: null }));
    expect(rows.find((r) => r.type === "stage" && r.stage === "stockpiled")).toMatchObject({ quantity: null });
    expect(gaps(rows).map((g) => [g.kind, g.difference])).toEqual([
      ["unknown", null],
      ["unknown", null],
      ["more", 10],
    ]);
  });
});
