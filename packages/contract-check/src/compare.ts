import type { EndpointSpec } from "@mine360/api-client/endpoint-list";
import { z } from "zod";

/** The subset of JSON Schema / OpenAPI 3.0–3.1 schema objects the check reads. */
export interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  $ref?: string;
  enum?: unknown[];
  const?: unknown;
  nullable?: boolean;
  $defs?: Record<string, JsonSchema>;
}

interface Parameter {
  name: string;
  in: string;
  required?: boolean;
}

interface Content {
  content?: Record<string, { schema?: JsonSchema }>;
}

interface Operation {
  parameters?: Parameter[];
  requestBody?: Content;
  responses?: Record<string, Content>;
}

export interface OpenApiDoc {
  openapi?: string;
  paths?: Record<string, Record<string, Operation | Parameter[] | unknown>>;
  components?: { schemas?: Record<string, JsonSchema> };
}

export type Severity = "error" | "warning" | "info";

export interface Finding {
  severity: Severity;
  /** "GET /cameras" */
  endpoint: string;
  /** Where in the request or response, e.g. "response.items[].health" or "query". */
  where: string;
  message: string;
}

export interface CompareOptions {
  /** Prefix of the backend's paths, removed before comparing. Default "/api/v1". */
  basePath?: string;
}

const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const MAX_DEPTH = 6;

/** "/api/v1/cameras/{camera_id}" → "/cameras/{}" */
export function normalisePath(path: string, basePath = "/api/v1"): string {
  const trimmed = path.startsWith(basePath) ? path.slice(basePath.length) : path;
  return (trimmed || "/").replace(/\{[^}]+\}/g, "{}").replace(/\/+$/, "") || "/";
}

/** The frontend schema as JSON Schema, as it is sent (input) or parsed (output). */
export function toJson(schema: z.ZodType, io: "input" | "output"): JsonSchema {
  return z.toJSONSchema(schema, { io, unrepresentable: "any", cycles: "ref", reused: "inline" }) as JsonSchema;
}

/** Follows a local $ref ("#/components/schemas/X" or "#/$defs/X") in its own document. */
function resolve(schema: JsonSchema | undefined, root: unknown, seen = new Set<string>()): JsonSchema | undefined {
  if (!schema?.$ref) return schema;
  if (seen.has(schema.$ref)) return {};
  seen.add(schema.$ref);
  const target = schema.$ref
    .replace(/^#\//, "")
    .split("/")
    .reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined), root);
  return resolve(target as JsonSchema | undefined, root, seen);
}

/** allOf with one member (Pydantic's way of adding a description to a $ref) is that member. */
function simplify(schema: JsonSchema | undefined, root: unknown): JsonSchema | undefined {
  let s = resolve(schema, root);
  while (s?.allOf?.length === 1 && !s.properties) s = resolve(s.allOf[0], root);
  return s;
}

/** The JSON kinds a schema allows: string, number, boolean, null, array, object, or "any". */
function kinds(schema: JsonSchema | undefined, root: unknown): Set<string> {
  const s = simplify(schema, root);
  const out = new Set<string>();
  if (!s) return new Set(["any"]);
  const variants = s.anyOf ?? s.oneOf;
  if (variants) {
    for (const v of variants) kinds(v, root).forEach((k) => out.add(k));
    return out;
  }
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  for (const t of types) out.add(t === "integer" ? "number" : t);
  if (s.const !== undefined) out.add(s.const === null ? "null" : typeof s.const);
  for (const v of s.enum ?? []) out.add(v === null ? "null" : typeof v);
  if (s.properties) out.add("object");
  if (s.items) out.add("array");
  if (s.nullable) out.add("null");
  return out.size > 0 ? out : new Set(["any"]);
}

/** The non-null variant that carries structure (object or array), if any. */
function structured(schema: JsonSchema | undefined, root: unknown): JsonSchema | undefined {
  const s = simplify(schema, root);
  if (!s) return undefined;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) {
    const parts = variants.map((v) => simplify(v, root)).filter((v) => v && (v.properties || v.items));
    return parts.length === 1 ? parts[0] : undefined;
  }
  return s.properties || s.items ? s : undefined;
}

function enumValues(schema: JsonSchema | undefined, root: unknown): unknown[] | null {
  const s = simplify(schema, root);
  if (!s) return null;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) {
    const lists = variants.map((v) => enumValues(v, root));
    const nonNull = variants.map((v, i) => ({ v: simplify(v, root), list: lists[i] })).filter((x) => !(x.v?.type === "null"));
    if (nonNull.some((x) => x.list === null)) return null;
    return nonNull.flatMap((x) => x.list ?? []);
  }
  if (s.enum) return s.enum.filter((v) => v !== null);
  if (s.const !== undefined && s.const !== null) return [s.const];
  return null;
}

const list = (values: Iterable<unknown>) => [...values].map((v) => JSON.stringify(v)).join(", ");

interface Side {
  schema: JsonSchema | undefined;
  root: unknown;
}

/**
 * Compares one value. "response": the backend sends, the frontend parses — the frontend must
 * accept everything the backend can send. "request": the frontend sends, the backend validates.
 */
function compareValue(
  front: Side,
  back: Side,
  direction: "request" | "response",
  where: string,
  endpoint: string,
  findings: Finding[],
  depth = 0,
) {
  if (depth > MAX_DEPTH) return;
  const add = (severity: Severity, message: string) => findings.push({ severity, endpoint, where, message });
  const fk = kinds(front.schema, front.root);
  const bk = kinds(back.schema, back.root);

  if (!fk.has("any") && !bk.has("any")) {
    const [sender, receiver] = direction === "response" ? [bk, fk] : [fk, bk];
    const unexpected = [...sender].filter((k) => !receiver.has(k));
    if (unexpected.length > 0) {
      add(
        "error",
        direction === "response"
          ? `the backend can send ${list(unexpected)}, the frontend accepts ${list(receiver)}`
          : `the frontend sends ${list(unexpected)}, the backend accepts ${list(receiver)}`,
      );
      return;
    }
  }

  const fe = enumValues(front.schema, front.root);
  const be = enumValues(back.schema, back.root);
  if (fe && be) {
    const [sent, accepted] = direction === "response" ? [be, fe] : [fe, be];
    const missing = sent.filter((v) => !accepted.includes(v));
    if (missing.length > 0) {
      add("error", `${direction === "response" ? "backend" : "frontend"} value(s) ${list(missing)} not accepted by the ${direction === "response" ? "frontend" : "backend"}`);
    }
  }

  const fs = structured(front.schema, front.root);
  const bs = structured(back.schema, back.root);
  if (!fs || !bs) return;
  if (fs.items && bs.items) {
    compareValue({ schema: fs.items, root: front.root }, { schema: bs.items, root: back.root }, direction, `${where}[]`, endpoint, findings, depth + 1);
    return;
  }
  if (!fs.properties || !bs.properties) return;

  const fRequired = new Set(fs.required ?? []);
  const bRequired = new Set(bs.required ?? []);
  for (const [name, fProp] of Object.entries(fs.properties)) {
    const path = `${where}.${name}`;
    const bProp = bs.properties[name];
    if (!bProp) {
      if (direction === "response") {
        findings.push({
          severity: fRequired.has(name) ? "error" : "warning",
          endpoint,
          where: path,
          message: fRequired.has(name) ? "required by the frontend, not sent by the backend" : "optional in the frontend, never sent by the backend",
        });
      } else {
        findings.push({ severity: "warning", endpoint, where: path, message: "sent by the frontend, unknown to the backend" });
      }
      continue;
    }
    if (direction === "response" && fRequired.has(name) && !bRequired.has(name)) {
      findings.push({ severity: "error", endpoint, where: path, message: "required by the frontend, optional in the backend" });
    }
    if (direction === "request" && bRequired.has(name) && !fRequired.has(name)) {
      findings.push({ severity: "error", endpoint, where: path, message: "required by the backend, optional in the frontend" });
    }
    compareValue({ schema: fProp, root: front.root }, { schema: bProp, root: back.root }, direction, path, endpoint, findings, depth + 1);
  }
  for (const name of Object.keys(bs.properties)) {
    if (name in fs.properties) continue;
    if (direction === "request" && bRequired.has(name)) {
      findings.push({ severity: "error", endpoint, where: `${where}.${name}`, message: "required by the backend, never sent by the frontend" });
    } else if (direction === "response") {
      findings.push({ severity: "info", endpoint, where: `${where}.${name}`, message: "sent by the backend, not read by the frontend" });
    }
  }
}

function operationsOf(doc: OpenApiDoc, basePath: string): Map<string, { path: string; op: Operation; shared: Parameter[] }> {
  const ops = new Map<string, { path: string; op: Operation; shared: Parameter[] }>();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    const shared = (Array.isArray(item.parameters) ? item.parameters : []) as Parameter[];
    for (const method of METHODS) {
      const op = item[method] as Operation | undefined;
      if (op) ops.set(`${method.toUpperCase()} ${normalisePath(path, basePath)}`, { path, op, shared });
    }
  }
  return ops;
}

function successContent(op: Operation): Record<string, { schema?: JsonSchema }> | undefined {
  const codes = Object.keys(op.responses ?? {}).filter((c) => /^2\d\d$/.test(c)).sort();
  for (const code of codes) {
    const content = op.responses?.[code]?.content;
    if (content && Object.keys(content).length > 0) return content;
  }
  return undefined;
}

/** Compares every frontend endpoint with the backend's OpenAPI document. */
export function compareContract(endpoints: readonly EndpointSpec[], doc: OpenApiDoc, options: CompareOptions = {}): Finding[] {
  const basePath = options.basePath ?? "/api/v1";
  const findings: Finding[] = [];
  const ops = operationsOf(doc, basePath);
  const used = new Set<string>();

  for (const spec of endpoints) {
    const endpoint = `${spec.method} ${spec.path}`;
    const key = `${spec.method} ${normalisePath(spec.path, "")}`;
    const found = ops.get(key);
    if (!found) {
      findings.push({ severity: "error", endpoint, where: "path", message: "not in the backend's OpenAPI" });
      continue;
    }
    used.add(key);
    const { op, shared } = found;

    if (spec.query) {
      const front = toJson(spec.query, "input");
      const frontNames = Object.keys(front.properties ?? {});
      const params = [...shared, ...(op.parameters ?? [])].filter((p) => p.in === "query");
      const backNames = new Set(params.map((p) => p.name));
      for (const name of frontNames.filter((n) => !backNames.has(n))) {
        findings.push({ severity: "warning", endpoint, where: `query.${name}`, message: "sent by the frontend, unknown to the backend (ignored)" });
      }
      for (const p of params.filter((p) => p.required && !(front.required ?? []).includes(p.name))) {
        findings.push({ severity: "error", endpoint, where: `query.${p.name}`, message: "required by the backend, optional or missing in the frontend" });
      }
    }

    if (spec.request) {
      const content = op.requestBody?.content ?? {};
      const type = spec.multipart ? "multipart/form-data" : "application/json";
      const body = content[type];
      if (!body) {
        findings.push({ severity: "error", endpoint, where: "request", message: `the backend takes no ${type} body (it takes: ${Object.keys(content).join(", ") || "none"})` });
      } else if (spec.multipart) {
        const front = toJson(spec.request, "input");
        const back = simplify(body.schema, doc);
        const backNames = new Set(Object.keys(back?.properties ?? {}));
        for (const name of Object.keys(front.properties ?? {}).filter((n) => !backNames.has(n))) {
          findings.push({ severity: "warning", endpoint, where: `request.${name}`, message: "multipart field not in the backend's form" });
        }
      } else {
        const front = toJson(spec.request, "input");
        compareValue({ schema: front, root: front }, { schema: body.schema, root: doc }, "request", "request", endpoint, findings);
      }
    }

    const content = successContent(op);
    if (spec.responseType) {
      if (!content?.[spec.responseType]) {
        findings.push({ severity: "warning", endpoint, where: "response", message: `the backend does not declare a ${spec.responseType} response` });
      }
    } else if (spec.response) {
      const json = content?.["application/json"];
      if (!json?.schema) {
        findings.push({ severity: "error", endpoint, where: "response", message: "the backend declares no JSON response body" });
      } else {
        const front = toJson(spec.response, "output");
        compareValue({ schema: front, root: front }, { schema: json.schema, root: doc }, "response", "response", endpoint, findings);
      }
    }
  }

  for (const [key, { path }] of ops) {
    if (!used.has(key)) findings.push({ severity: "info", endpoint: `${key.split(" ")[0]} ${path}`, where: "path", message: "in the backend, not called by the frontend" });
  }
  return findings;
}
