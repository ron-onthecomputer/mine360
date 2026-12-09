#!/usr/bin/env node
// Initial-JS report for built apps: the JavaScript a first page load downloads (the entry
// script, its static imports and modulepreloads), gzipped. Lazy route chunks are listed apart.
//
//   node scripts/bundle-size.mjs employee:250 supervisor management admin executive
//
// "<app>:<kB>" sets a gzipped budget; the script exits 1 when an app is over it (claude.md §4:
// employee < 250 KB). Build the apps first (pnpm build).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const gz = (file) => gzipSync(readFileSync(file), { level: 9 }).length;

/** Static imports of a built ES module (`import "./x.js"` / `import {a} from "./x.js"`), not import(). */
function staticImports(code) {
  const found = new Set();
  for (const m of code.matchAll(/(?:^|[;\n}])\s*import\s*(?:[\w${},\s*]+from\s*)?["']([^"']+\.js)["']/g)) found.add(m[1]);
  return [...found];
}

function report(app, budgetKb) {
  const dist = join(root, "apps", app, "dist");
  const html = join(dist, "index.html");
  if (!existsSync(html)) throw new Error(`${app}: ${html} not found — run pnpm --filter @mine360/${app} build`);
  const page = readFileSync(html, "utf8");
  const entries = [
    ...[...page.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"/g)].map((m) => m[1]),
    ...[...page.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g)].map((m) => m[1]),
  ];
  const initial = new Set();
  const visit = (href) => {
    const file = join(dist, href.replace(/^\//, ""));
    if (initial.has(file) || !existsSync(file)) return;
    initial.add(file);
    for (const dep of staticImports(readFileSync(file, "utf8"))) visit(join(dirname(href), dep).replace(/\\/g, "/"));
  };
  entries.forEach(visit);

  const assets = join(dist, "assets");
  const allJs = readdirSync(assets).filter((f) => f.endsWith(".js")).map((f) => join(assets, f));
  const lazy = allJs.filter((f) => !initial.has(f)).map((f) => ({ file: f, size: gz(f) })).sort((a, b) => b.size - a.size);
  const initialSize = [...initial].reduce((sum, f) => sum + gz(f), 0);
  const css = readdirSync(assets).filter((f) => f.endsWith(".css")).reduce((sum, f) => sum + gz(join(assets, f)), 0);

  const over = budgetKb !== undefined && initialSize > budgetKb * 1024;
  console.log(`\n${app}`);
  console.log(`  initial JS (gzip): ${kb(initialSize)} in ${initial.size} files${budgetKb !== undefined ? ` — budget ${budgetKb} KB ${over ? "✗ OVER" : "✓"}` : ""}`);
  console.log(`  CSS (gzip):        ${kb(css)}`);
  console.log(`  lazy chunks:       ${lazy.length}, largest:`);
  for (const { file, size } of lazy.slice(0, 5)) console.log(`    ${kb(size).padStart(9)}  ${file.slice(assets.length + 1)}`);
  return !over;
}

const args = process.argv.slice(2);
const ok = (args.length ? args : ["employee:250", "supervisor", "management", "admin", "executive"])
  .map((arg) => {
    const [app, budget] = arg.split(":");
    return report(app, budget ? Number(budget) : undefined);
  })
  .every(Boolean);
process.exit(ok ? 0 : 1);
