import { describe, expect, it } from "vitest";
import { byMostStale, formatErrorRate, isBackupOverdue, secondsSince } from "./health";

const now = new Date("2026-11-27T10:00:00Z");

describe("health rules", () => {
  it("marks a backup overdue after 26 h, or when there is none", () => {
    expect(isBackupOverdue("2026-11-26T09:00:00Z", now)).toBe(false); // 25 h
    expect(isBackupOverdue("2026-11-26T08:00:00Z", now)).toBe(false); // exactly 26 h
    expect(isBackupOverdue("2026-11-26T07:59:00Z", now)).toBe(true);
    expect(isBackupOverdue(null, now)).toBe(true);
  });

  it("formats the error rate as a percentage", () => {
    expect(formatErrorRate(0.004)).toBe("0.4 %");
    expect(formatErrorRate(0.12)).toBe("12 %");
  });

  it("sorts devices never seen first, then the oldest last seen", () => {
    const devices = [
      { name: "B", last_seen_at: "2026-11-27T09:59:00Z" },
      { name: "A", last_seen_at: null },
      { name: "C", last_seen_at: "2026-11-26T17:42:00Z" },
    ];
    expect(byMostStale(devices).map((d) => d.name)).toEqual(["A", "C", "B"]);
    expect(secondsSince("2026-11-27T09:59:00Z", now)).toBe(60);
    expect(secondsSince(null, now)).toBeNull();
  });
});
