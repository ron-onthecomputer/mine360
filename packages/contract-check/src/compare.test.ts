import type { EndpointSpec } from "@mine360/api-client/endpoint-list";
import { API_ENDPOINTS } from "@mine360/api-client/endpoint-list";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { compareContract, normalisePath, type Finding, type OpenApiDoc } from "./compare";

const Camera = z.object({
  id: z.string(),
  name: z.string(),
  health: z.enum(["ok", "stale", "offline"]),
  last_frame_at: z.string().nullish(),
});
const Page = z.object({ items: z.array(Camera), next_cursor: z.string().nullable(), limit_applied: z.number() });
const Review = z.object({ decision: z.enum(["accepted", "rejected"]), equipment_id: z.string().optional() });

const ENDPOINTS: EndpointSpec[] = [
  { method: "GET", path: "/cameras", response: Page, query: z.object({ cursor: z.string().optional(), limit: z.number().optional() }) },
  { method: "POST", path: "/cv/observations/{id}/review", request: Review, response: Camera },
  { method: "GET", path: "/fuel/tanks", response: Page },
];

/** A FastAPI-style OpenAPI 3.1 document (prefix /api/v1, anyOf-null, component refs). */
function backend(overrides: { camera?: object; review?: object; extraPath?: boolean } = {}): OpenApiDoc {
  const camera = overrides.camera ?? {
    type: "object",
    required: ["id", "name", "health"],
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      health: { $ref: "#/components/schemas/CameraHealth" },
      last_frame_at: { anyOf: [{ type: "string", format: "date-time" }, { type: "null" }] },
    },
  };
  const json = (ref: string) => ({ content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } } });
  return {
    openapi: "3.1.0",
    paths: {
      "/api/v1/cameras": {
        get: {
          parameters: [
            { name: "cursor", in: "query", required: false },
            { name: "limit", in: "query", required: false },
          ],
          responses: { "200": json("CameraPage") },
        },
      },
      "/api/v1/cv/observations/{observation_id}/review": {
        post: { requestBody: json("ReviewIn"), responses: { "200": json("Camera") } },
      },
      ...(overrides.extraPath ? { "/api/v1/admin/reindex": { post: { responses: { "204": {} } } } } : {}),
    },
    components: {
      schemas: {
        CameraHealth: { type: "string", enum: ["ok", "stale", "offline"] },
        Camera: camera,
        CameraPage: {
          type: "object",
          required: ["items", "next_cursor", "limit_applied"],
          properties: {
            items: { type: "array", items: { $ref: "#/components/schemas/Camera" } },
            next_cursor: { anyOf: [{ type: "string" }, { type: "null" }] },
            limit_applied: { type: "integer" },
          },
        },
        ReviewIn: overrides.review ?? {
          type: "object",
          required: ["decision"],
          properties: { decision: { type: "string", enum: ["accepted", "rejected"] }, equipment_id: { type: "string" } },
        },
      },
    },
  };
}

const errors = (f: Finding[]) => f.filter((x) => x.severity === "error").map((x) => `${x.endpoint} ${x.where}: ${x.message}`);

describe("compareContract", () => {
  it("normalises the API prefix and path parameter names", () => {
    expect(normalisePath("/api/v1/cv/observations/{observation_id}/review")).toBe("/cv/observations/{}/review");
    expect(normalisePath("/cv/observations/{id}/review", "")).toBe("/cv/observations/{}/review");
  });

  it("finds no errors when the backend matches, and reports only the missing endpoint", () => {
    expect(errors(compareContract(ENDPOINTS, backend()))).toEqual(["GET /fuel/tanks path: not in the backend's OpenAPI"]);
  });

  it("reports fields the frontend requires but the backend may omit, and values it would reject", () => {
    const camera = {
      type: "object",
      required: ["id", "health"],
      properties: { id: { type: "string" }, name: { type: "string" }, health: { type: "string", enum: ["ok", "stale", "offline", "uncalibrated"] }, last_frame_at: { type: "string" } },
    };
    const found = errors(compareContract(ENDPOINTS.slice(0, 2), backend({ camera })));
    expect(found).toContain("GET /cameras response.items[].name: required by the frontend, optional in the backend");
    expect(found).toContain('GET /cameras response.items[].health: backend value(s) "uncalibrated" not accepted by the frontend');
  });

  it("reports request fields the backend requires that the frontend never sends", () => {
    const review = {
      type: "object",
      required: ["decision", "reviewer_note"],
      properties: { decision: { type: "string", enum: ["accepted"] }, reviewer_note: { type: "string" } },
    };
    const found = compareContract(ENDPOINTS.slice(1, 2), backend({ review }));
    expect(errors(found)).toEqual([
      'POST /cv/observations/{id}/review request.decision: frontend value(s) "rejected" not accepted by the backend',
      "POST /cv/observations/{id}/review request.reviewer_note: required by the backend, never sent by the frontend",
    ]);
    expect(found).toContainEqual(expect.objectContaining({ severity: "warning", where: "request.equipment_id" }));
  });

  it("lists backend endpoints the frontend does not call as information", () => {
    const found = compareContract(ENDPOINTS.slice(0, 2), backend({ extraPath: true }));
    expect(found).toContainEqual({ severity: "info", endpoint: "POST /api/v1/admin/reindex", where: "path", message: "in the backend, not called by the frontend" });
  });

  it("converts every real frontend schema without throwing", () => {
    expect(() => compareContract(API_ENDPOINTS, { openapi: "3.1.0", paths: {} })).not.toThrow();
    expect(errors(compareContract(API_ENDPOINTS, { openapi: "3.1.0", paths: {} }))).toHaveLength(API_ENDPOINTS.length);
  });
});
