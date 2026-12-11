import { CASH_ACTIONS } from "@mine360/schemas";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { API_ENDPOINTS } from "./endpoint-list";

const SRC = join(import.meta.dirname, ".");

/** Every "METHOD /path" endpoint name used in call()/parseResponse() in the client sources. */
function namesInSources(): string[] {
  const files = [...readdirSync(join(SRC, "endpoints")).map((f) => join(SRC, "endpoints", f)), join(SRC, "http.ts")];
  const names = new Set<string>();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/["`]((?:GET|POST|PUT|PATCH|DELETE) \/[^"`]*)["`]/g)) {
      const name = m[1] ?? "";
      // Template names are built from the action lists.
      if (name.includes("${action}")) {
        const actions = name.startsWith("POST /cash-requests") ? CASH_ACTIONS : ["verify", "reject"];
        for (const a of actions) names.add(name.replace("${action}", a));
      } else if (name.includes("${decision}")) {
        // additions.md §L: approve or reject a change after release or a closure.
        for (const d of ["approve", "reject"]) names.add(name.replace("${decision}", d));
      } else names.add(name);
    }
  }
  return [...names].sort();
}

describe("API_ENDPOINTS", () => {
  it("lists every endpoint the client calls, once", () => {
    const listed = API_ENDPOINTS.map((e) => `${e.method} ${e.path}`);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(namesInSources());
  });
});
