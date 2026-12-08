import { describe, expect, it } from "vitest";
import { formatDateRange, formatDuration, formatHarare, formatMissing, formatMoney, formatQty, harareToday, timeGap } from "./format";

const NBSP = " ";

describe("formatQty", () => {
  it("always prints the unit (INV-11)", () => {
    expect(formatQty(520, "t")).toBe(`520${NBSP}t`);
    expect(formatQty(1.6, "m3")).toBe(`1.6${NBSP}m³`);
    expect(formatQty(101, "L")).toBe(`101${NBSP}L`);
    expect(formatQty(4, "km")).toBe(`4${NBSP}km`);
    expect(formatQty(1234.56, "t")).toBe(`1,234.6${NBSP}t`);
    expect(formatQty(80, "%")).toBe("80%");
  });

  it("never turns a missing value into 0 (INV-10)", () => {
    expect(formatQty(null, "t")).toBeNull();
    expect(formatQty(undefined, "t")).toBeNull();
    expect(formatQty(0, "t")).toBe(`0${NBSP}t`);
    expect(formatMissing("Weighbridge down")).toBe("Not measured — Weighbridge down");
    expect(formatMissing("  ")).toBe("Not measured — no reason given");
  });
});

describe("formatMoney", () => {
  it("formats the decimal string without float rounding", () => {
    expect(formatMoney({ amount: "200", currency: "USD" })).toBe("$200.00");
    expect(formatMoney({ amount: "1250.5", currency: "ZWG" })).toBe(`ZWG${NBSP}1,250.50`);
    expect(formatMoney({ amount: "-20.00", currency: "USD" })).toBe("−$20.00");
    expect(formatMoney({ amount: "0.10", currency: "USD" })).toBe("$0.10");
  });
});

describe("formatHarare", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  it("shows Harare wall-clock time (UTC+2)", () => {
    expect(formatHarare("2026-11-26T05:18:00Z", "time")).toBe("07:18");
    expect(formatHarare("2026-11-26T05:18:00Z", "date")).toBe("26 Nov 2026");
    expect(formatHarare("2026-11-26T22:30:00Z", "datetime")).toBe("27 Nov 2026, 00:30");
  });
  it("adds the date only when the time is not today", () => {
    expect(formatHarare("2026-11-26T05:18:00Z", "smart", now)).toBe("07:18");
    expect(formatHarare("2026-11-25T05:18:00Z", "smart", now)).toBe("25 Nov, 07:18");
  });
  it("gives Harare's date for an instant near midnight UTC", () => {
    expect(harareToday(new Date("2026-11-26T23:30:00Z"))).toBe("2026-11-27");
  });
});

describe("formatDuration and timeGap", () => {
  it("formats seconds", () => {
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(18 * 60)).toBe("18 min");
    expect(formatDuration(5 * 3600)).toBe("5 h");
    expect(formatDuration(4 * 3600 + 53 * 60)).toBe("4 h 53 min");
    expect(formatDuration(-90)).toBe("−1 min");
  });

  it("measures the gap between two separate times (release 07:00 → camera departure 07:18)", () => {
    expect(timeGap("2026-11-26T05:00:00Z", "2026-11-26T05:18:00Z")).toEqual({ minutes: 18, label: "18 min", negative: false });
    expect(timeGap("2026-11-26T11:15:00Z", "2026-11-26T11:05:00Z")?.negative).toBe(true);
    expect(timeGap(null, "2026-11-26T05:18:00Z")).toBeNull();
  });
});

describe("formatDateRange (ADD-38)", () => {
  it("names the month once when it does not change", () => {
    expect(formatDateRange("2026-12-07", "2026-12-13")).toBe("7–13 Dec");
    expect(formatDateRange("2026-11-30", "2026-12-06")).toBe("30 Nov–6 Dec");
    expect(formatDateRange("2026-12-28", "2027-01-03")).toBe("28 Dec 2026–3 Jan 2027");
  });
});
