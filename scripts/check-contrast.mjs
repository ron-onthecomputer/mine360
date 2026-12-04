// Contrast gate for the Mine360 theme (design-system/MASTER.md v2 §2): `pnpm contrast`.
//
// Reads the colour tokens of both themes from packages/ui/src/styles/globals.css, resolves
// Tailwind palette variables (var(--color-zinc-100)) from tailwindcss/theme.css, and checks every
// pair below against its WCAG minimum: 4.5:1 for text, 3:1 for non-text (input borders, focus
// ring). Prints a table and exits 1 if any pair fails.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const uiDir = path.join(root, "packages/ui");
const globals = readFileSync(path.join(uiDir, "src/styles/globals.css"), "utf8");
const require = createRequire(path.join(uiDir, "package.json"));
const tailwindTheme = readFileSync(path.join(path.dirname(require.resolve("tailwindcss/package.json")), "theme.css"), "utf8");

const TEXT = 4.5;
const NON_TEXT = 3;

/** [background, foreground, minimum ratio, what it is]. Keep in step with MASTER.md §2. */
const PAIRS = [
  ["background", "foreground", TEXT, "page text"],
  ["background", "muted-foreground", TEXT, "secondary text on the canvas"],
  ["card", "card-foreground", TEXT, "card text"],
  ["card", "muted-foreground", TEXT, "labels on cards"],
  ["muted", "foreground", TEXT, "text in wells and table headers"],
  ["muted", "muted-foreground", TEXT, "secondary text in wells"],
  ["popover", "popover-foreground", TEXT, "menus"],
  ["primary", "primary-foreground", TEXT, "primary button, active pill"],
  ["secondary", "secondary-foreground", TEXT, "secondary button"],
  ["accent", "accent-foreground", TEXT, "hover state"],
  ["card", "accent-blue", TEXT, "links and selected text on cards"],
  ["background", "accent-blue", TEXT, "links on the canvas"],
  ["muted", "accent-blue", TEXT, "active segmented tab text"],
  ["accent-blue-soft", "accent-blue-soft-foreground", TEXT, "active nav item, selected chip"],
  ["accent-lime", "accent-lime-foreground", TEXT, "text on lime fills"],
  ["accent-sage", "accent-sage-foreground", TEXT, "area chips"],
  ["brand", "brand-foreground", TEXT, "notification count"],
  ["destructive", "destructive-foreground", TEXT, "destructive button"],
  ["success", "success-foreground", TEXT, "solid success"],
  ["success-soft", "success-soft-foreground", TEXT, "soft success"],
  ["warning", "warning-foreground", TEXT, "solid warning"],
  ["warning-soft", "warning-soft-foreground", TEXT, "soft warning"],
  ["info", "info-foreground", TEXT, "solid info"],
  ["info-soft", "info-soft-foreground", TEXT, "soft info"],
  ["danger-soft", "danger-soft-foreground", TEXT, "soft danger"],
  ["card", "destructive", TEXT, "error text on cards"],
  ["background", "destructive", TEXT, "error text on the canvas"],
  ["sidebar", "sidebar-foreground", TEXT, "sidebar"],
  ["sidebar-accent", "sidebar-accent-foreground", TEXT, "active sidebar item"],
  ["sidebar-primary", "sidebar-primary-foreground", TEXT, "sidebar primary"],
  ...["source-camera", "source-gps", "source-system", "estimate-expected", "estimate-camera", "estimate-gps", "estimate-measured"].flatMap((token) => [
    [token, "on-solid", TEXT, `solid ${token} badge`],
    ["card", token, TEXT, `${token} as text on cards`],
  ]),
  ["card", "source-manual", TEXT, "manual source (outline, dashed) on cards"],
  ["card", "estimate-forecast", TEXT, "forecast (outline) on cards"],
  ["card", "simulated", TEXT, "Simulated badge on cards"],
  ["background", "simulated", TEXT, "Simulated badge on the canvas"],
  ["card", "input", NON_TEXT, "control border on cards"],
  ["muted", "input", NON_TEXT, "control border on filled inputs"],
  ["background", "input", NON_TEXT, "control border on the canvas"],
  ["card", "ring", NON_TEXT, "focus ring on cards"],
  ["background", "ring", NON_TEXT, "focus ring on the canvas"],
];

/* ---------------------------------------------------------------------------------------- */

/** Declarations of a CSS block, e.g. the `:root { --on-solid … }` and `.dark { … }` blocks. */
function block(css, opener) {
  const start = css.indexOf(opener);
  if (start < 0) throw new Error(`Block not found: ${opener}`);
  const body = css.slice(start, css.indexOf("\n}", start));
  const vars = new Map();
  for (const match of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars.set(match[1], match[2].trim());
  return vars;
}

const palette = new Map();
for (const match of tailwindTheme.matchAll(/--(color-[\w-]+):\s*([^;]+);/g)) palette.set(match[1], match[2].trim());

const light = block(globals, ":root {\n  --on-solid");
const dark = new Map([...light, ...block(globals, ".dark {")]);

function resolve(vars, value, depth = 0) {
  if (depth > 8) throw new Error(`Variable loop at ${value}`);
  const ref = /^var\(--([\w-]+)\)$/.exec(value);
  if (!ref) return value;
  const name = ref[1];
  const next = vars.get(name) ?? palette.get(name);
  if (next === undefined) throw new Error(`Unknown variable --${name}`);
  return resolve(vars, next, depth + 1);
}

/** sRGB channels (0–1) of a CSS colour: oklch(), #hex, or a named white/black. */
function toRgb(value) {
  const v = value.replace(/\/\*.*?\*\//g, "").trim();
  if (v === "#fff" || v === "white") return [1, 1, 1];
  if (v === "#000" || v === "black") return [0, 0, 0];
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255);
  const ok = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+|none)/.exec(v);
  if (!ok) throw new Error(`Unsupported colour: ${value}`);
  const L = Number(ok[1]) / (ok[2] ? 100 : 1);
  const C = Number(ok[3]);
  const h = ok[4] === "none" ? 0 : (Number(ok[4]) * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map((c) => Math.min(1, Math.max(0, c)));
  return linear.map((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
}

function luminance([r, g, b]) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

const hex = (rgb) => `#${rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;

let failures = 0;
const rows = [];
for (const [theme, vars] of [["light", light], ["dark", dark]]) {
  for (const [bg, fg, min, what] of PAIRS) {
    const bgRgb = toRgb(resolve(vars, `var(--${bg})`));
    const fgRgb = toRgb(resolve(vars, `var(--${fg})`));
    const [hi, lo] = [luminance(bgRgb), luminance(fgRgb)].sort((x, y) => y - x);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const ok = ratio >= min;
    if (!ok) failures += 1;
    rows.push({ theme, pair: `${bg} / ${fg}`, colours: `${hex(bgRgb)} / ${hex(fgRgb)}`, ratio: `${ratio.toFixed(2)}:1`, min: `${min}:1`, result: ok ? "ok" : "FAIL", what });
  }
}

if (process.argv.includes("--markdown")) {
  // `node scripts/check-contrast.mjs --markdown`: the MASTER.md §2.1 table.
  console.log("| Pair | Use | Light | Ratio | Dark | Ratio | Min |\n|---|---|---|---|---|---|---|");
  const half = rows.length / 2;
  for (let i = 0; i < half; i += 1) {
    const l = rows[i];
    const d = rows[i + half];
    console.log(`| \`${l.pair.replace(" / ", "` / `")}\` | ${l.what} | ${l.colours} | ${l.ratio} | ${d.colours} | ${d.ratio} | ${l.min} |`);
  }
} else {
  console.table(rows);
}
if (failures > 0) {
  console.error(`\n${failures} pair(s) below their minimum contrast.`);
  process.exit(1);
}
console.log(`\nAll ${rows.length} pairs pass (${PAIRS.length} per theme).`);
