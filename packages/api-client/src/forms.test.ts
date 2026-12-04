import { bookingConflict } from "@mine360/schemas/testing";
import { act, renderHook } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { ProblemError } from "./errors";
import { applyServerErrors, toFieldPath } from "./forms";

const problem = (init: Partial<ConstructorParameters<typeof ProblemError>[0]>) =>
  new ProblemError({ status: 422, code: "VALIDATION_ERROR", title: "Invalid", ...init });

describe("toFieldPath", () => {
  it("converts server paths to React Hook Form paths", () => {
    expect(toFieldPath("support_equipment_ids[1]")).toBe("support_equipment_ids.1");
    expect(toFieldPath("measurement.quantity")).toBe("measurement.quantity");
    expect(toFieldPath("rows[0].items[2].litres")).toBe("rows.0.items.2.litres");
  });
});

describe("applyServerErrors", () => {
  it("sets each server field error on its field and focuses the first (INV-06)", () => {
    const setError = vi.fn();
    const error = new ProblemError({ ...bookingConflict, fieldErrors: bookingConflict.errors ?? [] });

    const result = applyServerErrors(error, setError);

    expect(setError).toHaveBeenCalledWith(
      "support_equipment_ids.1",
      { type: "server", message: "Already booked" },
      { shouldFocus: true },
    );
    expect(result.appliedFields).toEqual(["support_equipment_ids.1"]);
    expect(result.message).toBeNull();
  });

  it("focuses only the first of several fields", () => {
    const setError = vi.fn();
    applyServerErrors(
      problem({
        code: "SEQUENCE_VIOLATION",
        fieldErrors: [
          { field: "occurred_at", message: "Work cannot start before departure (07:18)" },
          { field: "note", message: "Too long" },
        ],
      }),
      setError,
    );
    expect(setError.mock.calls.map((call) => [call[0], call[2]])).toEqual([
      ["occurred_at", { shouldFocus: true }],
      ["note", { shouldFocus: false }],
    ]);
  });

  it("uses codeFields when the server sends a code without field errors", () => {
    const setError = vi.fn();
    const result = applyServerErrors(
      problem({ status: 409, code: "TANK_MISMATCH", detail: "Register says 300 L; Project Manager must resolve." }),
      setError,
      { codeFields: { TANK_MISMATCH: "tank_capacity_l" } },
    );
    expect(setError).toHaveBeenCalledWith(
      "tank_capacity_l",
      { type: "server", message: "Register says 300 L; Project Manager must resolve." },
      { shouldFocus: true },
    );
    expect(result.message).toBeNull();
  });

  it("puts errors for unknown fields into the summary message instead", () => {
    const setError = vi.fn();
    const result = applyServerErrors(
      problem({
        fieldErrors: [
          { field: "reason", message: "Reason is required" },
          { field: "server_only", message: "Shift is closed" },
        ],
      }),
      setError,
      { fields: ["reason"] },
    );
    expect(result.appliedFields).toEqual(["reason"]);
    expect(result.message).toBe("Shift is closed");
    expect(setError).toHaveBeenCalledWith("root.server", { type: "VALIDATION_ERROR", message: "Shift is closed" });
  });

  it("returns a message for errors that belong to no field (403, network)", () => {
    const setError = vi.fn();
    const forbidden = applyServerErrors(
      problem({ status: 403, code: "SECTION_FORBIDDEN", title: "Forbidden", detail: "You do not supervise this section" }),
      setError,
    );
    expect(forbidden.message).toBe("You do not supervise this section");
    expect(setError).toHaveBeenCalledWith("root.server", {
      type: "SECTION_FORBIDDEN",
      message: "You do not supervise this section",
    });

    const offline = applyServerErrors(new ProblemError({ status: 0, code: "NETWORK_ERROR", title: "No connection to the server" }), vi.fn());
    expect(offline.message).toBe("No connection to the server");
  });

  it("works with a real React Hook Form instance", () => {
    const { result } = renderHook(() =>
      useForm<{ fuel_at_release_l: number; support_equipment_ids: string[] }>({
        defaultValues: { fuel_at_release_l: 240, support_equipment_ids: ["eq_fl01", "eq_tt01"] },
      }),
    );
    act(() => {
      applyServerErrors(new ProblemError({ ...bookingConflict, fieldErrors: bookingConflict.errors ?? [] }), result.current.setError);
    });
    expect(result.current.getFieldState("support_equipment_ids.1").error?.message).toBe("Already booked");
  });
});
