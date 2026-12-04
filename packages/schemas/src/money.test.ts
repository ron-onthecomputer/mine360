import { describe, expect, it } from "vitest";
import {
  addMoney,
  compareMoney,
  isPositiveMoney,
  isZeroMoney,
  money,
  subtractMoney,
  zeroMoney,
} from "./common";

describe("money helpers", () => {
  it("builds validated Money values", () => {
    expect(money("200.00", "USD")).toEqual({ amount: "200.00", currency: "USD" });
    expect(money(20.5, "ZWG")).toEqual({ amount: "20.5", currency: "ZWG" });
    expect(() => money("1e3", "USD")).toThrow();
    expect(() => money("twelve", "USD")).toThrow();
  });

  it("adds and subtracts exactly, without floating point drift", () => {
    expect(addMoney(money("0.10", "USD"), money("0.20", "USD"))).toEqual(money("0.30", "USD"));
    // The guide's cash example: released 200, verified 180, returned 20 → unexplained 0.
    const unexplained = subtractMoney(subtractMoney(money("200.00", "USD"), money("180.00", "USD")), money("20", "USD"));
    expect(unexplained).toEqual(money("0.00", "USD"));
    expect(isZeroMoney(unexplained)).toBe(true);
    expect(subtractMoney(money("5", "USD"), money("12.5", "USD"))).toEqual(money("-7.50", "USD"));
  });

  it("compares amounts with different scales", () => {
    expect(compareMoney(money("20", "USD"), money("20.00", "USD"))).toBe(0);
    expect(compareMoney(money("20.01", "USD"), money("20", "USD"))).toBe(1);
    expect(compareMoney(money("-1", "USD"), money("0", "USD"))).toBe(-1);
  });

  it("flags positive balances (unexplained cash highlight, INV-17)", () => {
    expect(isPositiveMoney(money("0.01", "USD"))).toBe(true);
    expect(isPositiveMoney(zeroMoney("USD"))).toBe(false);
    expect(isPositiveMoney(money("-3", "USD"))).toBe(false);
  });

  it("refuses to combine different currencies", () => {
    expect(() => addMoney(money("1", "USD"), money("1", "ZWG"))).toThrow(/USD and ZWG/);
    expect(() => compareMoney(money("1", "USD"), money("1", "ZWG"))).toThrow();
  });
});
