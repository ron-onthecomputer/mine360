// Builds e2e/screens/compare.html: every captured screen, "before" next to "after" (or any two
// labels), with filters for app, theme and viewport. `pnpm --filter @mine360/e2e compare -- [before] [after]`.
// The page is a local file next to the screenshots (e2e/screens/ is git-ignored).
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const screens = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "screens");
const [left = "before", right = "after"] = process.argv.slice(2).filter((a) => a !== "--");
for (const label of [left, right]) {
  if (!existsSync(path.join(screens, label))) {
    console.error(`No screens for "${label}". Capture them first: pnpm --filter @mine360/e2e capture -- ${label}`);
    process.exit(2);
  }
}

const rows = [];
for (const app of readdirSync(path.join(screens, right)).sort()) {
  const dir = path.join(screens, right, app);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".png")).sort()) {
    const m = /^(.*)-(light|dark)-(desktop|phone)\.png$/.exec(file);
    if (!m) continue;
    const [, screen, theme, viewport] = m;
    const hasLeft = existsSync(path.join(screens, left, app, file));
    rows.push({ app, screen, theme, viewport, file, hasLeft });
  }
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const apps = [...new Set(rows.map((r) => r.app))];
const options = (name, values) =>
  `<label>${name} <select data-filter="${name.toLowerCase()}"><option value="">All</option>${values.map((v) => `<option>${esc(v)}</option>`).join("")}</select></label>`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mine360 redesign: ${esc(left)} vs ${esc(right)}</title>
<style>
  :root { color-scheme: light dark; --bg: #f4f4f5; --card: #fff; --fg: #09090b; --muted: #52525c; --line: #e4e4e7; }
  @media (prefers-color-scheme: dark) { :root { --bg: #09090b; --card: #18181b; --fg: #f4f4f5; --muted: #9f9fa9; --line: #27272a; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, sans-serif; background: var(--bg); color: var(--fg); }
  header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; padding: 12px 16px; background: var(--card); border-bottom: 1px solid var(--line); }
  h1 { margin: 0; font-size: 18px; font-weight: 600; }
  select { font: inherit; padding: 4px 8px; }
  main { display: grid; gap: 16px; padding: 16px; }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 12px 16px; }
  h2 { margin: 0 0 8px; font-size: 14px; font-weight: 600; }
  h2 span { color: var(--muted); font-weight: 400; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; align-items: start; }
  figure { margin: 0; }
  figcaption { color: var(--muted); font-size: 12px; margin-bottom: 4px; text-transform: uppercase; letter-spacing: .04em; }
  img { width: 100%; height: auto; border: 1px solid var(--line); display: block; }
  .missing { color: var(--muted); padding: 24px; border: 1px dashed var(--line); text-align: center; }
  @media (max-width: 700px) { .pair { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<header>
  <h1>Mine360 redesign: ${esc(left)} vs ${esc(right)} <span style="color:var(--muted);font-weight:400">(${rows.length} screens)</span></h1>
  ${options("App", apps)}
  ${options("Theme", ["light", "dark"])}
  ${options("Viewport", ["desktop", "phone"])}
</header>
<main>
${rows
  .map(
    (r) => `<section data-app="${r.app}" data-theme="${r.theme}" data-viewport="${r.viewport}">
  <h2>${esc(r.app)} · ${esc(r.screen)} <span>${r.theme} · ${r.viewport}</span></h2>
  <div class="pair">
    <figure><figcaption>${esc(left)}</figcaption>${r.hasLeft ? `<img loading="lazy" src="${left}/${r.app}/${r.file}" alt="${esc(`${r.app} ${r.screen}, ${left}`)}">` : `<div class="missing">Not captured</div>`}</figure>
    <figure><figcaption>${esc(right)}</figcaption><img loading="lazy" src="${right}/${r.app}/${r.file}" alt="${esc(`${r.app} ${r.screen}, ${right}`)}"></figure>
  </div>
</section>`,
  )
  .join("\n")}
</main>
<script>
  const selects = [...document.querySelectorAll("[data-filter]")];
  const apply = () => {
    const f = Object.fromEntries(selects.map((s) => [s.dataset.filter, s.value]));
    for (const s of document.querySelectorAll("main section")) {
      s.hidden = (f.app && s.dataset.app !== f.app) || (f.theme && s.dataset.theme !== f.theme) || (f.viewport && s.dataset.viewport !== f.viewport);
    }
  };
  selects.forEach((s) => s.addEventListener("change", apply));
</script>
</body>
</html>
`;
writeFileSync(path.join(screens, "compare.html"), html);
console.log(`Wrote e2e/screens/compare.html: ${rows.length} screens, ${left} vs ${right}`);
