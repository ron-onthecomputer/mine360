// pnpm contract:check <backend-url | openapi.json URL | path/to/openapi.json> [--base /api/v1] [--all] [--json]
//
// Fetches the backend's OpenAPI document and lists differences against the frontend's endpoint
// list and Zod schemas (packages/api-client/src/endpoint-list.ts, packages/schemas).
// Exit code: 0 = no errors, 1 = errors found, 2 = could not read the document.
import { API_ENDPOINTS } from "@mine360/api-client/endpoint-list";
import { readFile } from "node:fs/promises";
import { compareContract, type Finding, type OpenApiDoc, type Severity } from "./compare";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const target = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--base");

if (!target) {
  console.error("Usage: pnpm contract:check <backend-url | openapi.json URL | file> [--base /api/v1] [--all] [--json]");
  process.exit(2);
}

async function load(source: string): Promise<OpenApiDoc> {
  if (!/^https?:\/\//.test(source)) return JSON.parse(await readFile(source, "utf8")) as OpenApiDoc;
  const url = /\.json(\?|$)/.test(source) ? source : `${source.replace(/\/+$/, "")}/openapi.json`;
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${url} answered ${response.status} ${response.statusText}`);
  return (await response.json()) as OpenApiDoc;
}

let doc: OpenApiDoc;
try {
  doc = await load(target);
} catch (error) {
  console.error(`Could not read the OpenAPI document: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const findings = compareContract(API_ENDPOINTS, doc, { basePath: option("--base") ?? "/api/v1" });

if (flag("--json")) {
  console.log(JSON.stringify(findings, null, 2));
} else {
  const shown: Severity[] = flag("--all") ? ["error", "warning", "info"] : ["error", "warning"];
  const icon: Record<Severity, string> = { error: "✗", warning: "!", info: "·" };
  const byEndpoint = new Map<string, Finding[]>();
  for (const f of findings.filter((f) => shown.includes(f.severity))) byEndpoint.set(f.endpoint, [...(byEndpoint.get(f.endpoint) ?? []), f]);
  console.log(`Contract check: ${API_ENDPOINTS.length} frontend endpoints against ${target} (OpenAPI ${doc.openapi ?? "?"})\n`);
  for (const [endpoint, list] of byEndpoint) {
    console.log(endpoint);
    for (const f of list) console.log(`  ${icon[f.severity]} ${f.where}: ${f.message}`);
  }
  const count = (s: Severity) => findings.filter((f) => f.severity === s).length;
  console.log(`\n${count("error")} errors, ${count("warning")} warnings, ${count("info")} notes${flag("--all") ? "" : " (notes hidden; --all shows them)"}`);
  console.log("Errors break the frontend (a missing endpoint, or data its Zod schemas would reject). Agree each fix in docs/api-contract.md.");
}
process.exit(findings.some((f) => f.severity === "error") ? 1 : 0);
