import { bookingConflict, ex01 } from "@mine360/schemas/testing";
import { HttpResponse, http } from "msw/http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configureApiClient } from "./config";
import { getEquipment } from "./endpoints/equipment";
import { CLIENT_ERROR_CODES, normaliseError, ProblemError, problemMessage, ResponseValidationError } from "./errors";
import { api } from "./http";
import { server, url } from "./test/server";

describe("normaliseError", () => {
  it("turns a Problem Details response into a typed ProblemError", async () => {
    server.use(http.post(url("/deployments"), () => HttpResponse.json(bookingConflict, { status: 409 })));

    const error = await api.post("/deployments", {}).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProblemError);
    expect(error).toMatchObject({
      status: 409,
      code: "BOOKING_CONFLICT",
      title: "Equipment already booked",
      detail: "TT 01 is in deployment D-2026-1126-004 until 14:05",
      fieldErrors: [{ field: "support_equipment_ids[1]", message: "Already booked" }],
    });
    expect((error as ProblemError).isRetryable).toBe(false);
  });

  it("maps a non-Problem error body to a status-based code", async () => {
    server.use(http.get(url("/things"), () => new HttpResponse("boom", { status: 503, statusText: "Service Unavailable" })));
    await expect(api.get("/things")).rejects.toMatchObject({ status: 503, code: "SERVER_ERROR", isRetryable: true });

    server.use(http.get(url("/things"), () => new HttpResponse(null, { status: 403 })));
    await expect(api.get("/things")).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("reports an unreachable server as a retryable network error (INV-23)", async () => {
    server.use(http.get(url("/things"), () => HttpResponse.error()));
    const error = await api.get("/things").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 0, code: "NETWORK_ERROR", isNetworkError: true, isRetryable: true });
  });

  it("reports a timeout", async () => {
    server.use(
      http.get(url("/slow"), async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({});
      }),
    );
    await expect(api.get("/slow", { timeout: 20 })).rejects.toMatchObject({ status: 0, code: "TIMEOUT" });
  });

  it("wraps unexpected errors", () => {
    expect(normaliseError(new Error("kaput"))).toMatchObject({ status: 0, code: "UNKNOWN_ERROR", detail: "kaput" });
    const existing = new ProblemError({ status: 409, code: "X", title: "t" });
    expect(normaliseError(existing)).toBe(existing);
  });
});

describe("response contract checking", () => {
  afterEach(() => {
    configureApiClient({ strictResponses: true });
  });

  it("returns parsed data when the response matches", async () => {
    server.use(http.get(url("/equipment/eq_ex01"), () => HttpResponse.json(ex01)));
    await expect(getEquipment("eq_ex01")).resolves.toEqual(ex01);
  });

  it("throws in strict (development) mode, naming the endpoint", async () => {
    server.use(http.get(url("/equipment/eq_ex01"), () => HttpResponse.json({ ...ex01, tank_capacity_l: "300" })));
    const error = await getEquipment("eq_ex01").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ResponseValidationError);
    expect((error as ResponseValidationError).message).toContain("GET /equipment/{id}");
    expect((error as ResponseValidationError).message).toContain("tank_capacity_l");
  });

  it("logs and passes the data through in production mode", async () => {
    configureApiClient({ strictResponses: false });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const drifted = { ...ex01, tank_capacity_l: "300" };
    server.use(http.get(url("/equipment/eq_ex01"), () => HttpResponse.json(drifted)));

    await expect(getEquipment("eq_ex01")).resolves.toEqual(drifted);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("GET /equipment/{id}"), expect.any(Array));
    log.mockRestore();
  });
});

describe("problemMessage", () => {
  const problem = (code: string, status: number, detail = "") => new ProblemError({ status, code, title: "Refused", detail });

  it("explains permission answers in plain words (INV-20)", () => {
    expect(problemMessage(problem("SECTION_FORBIDDEN", 403, "South pit is not one of your sections."))).toEqual({
      title: "Outside your sections",
      detail: "South pit is not one of your sections. Ask that section's supervisor or the Project Manager.",
      retryable: false,
    });
    expect(problemMessage(problem("FORBIDDEN", 403))).toMatchObject({ title: "Your role cannot do this", retryable: false });
  });

  it("marks network failures and timeouts as safe to retry", () => {
    expect(problemMessage(problem(CLIENT_ERROR_CODES.network, 0))).toMatchObject({ title: "No connection", retryable: true });
    expect(problemMessage(problem(CLIENT_ERROR_CODES.timeout, 0)).retryable).toBe(true);
    expect(problemMessage(problem("BOOKING_CONFLICT", 409, "EX 01 is booked"))).toEqual({
      title: "Refused",
      detail: "EX 01 is booked",
      retryable: false,
    });
  });
});
