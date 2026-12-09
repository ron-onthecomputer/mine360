// One link for everyone: builds the four apps into dist-portal/<app>/ so a single site serves
//   /employee/  /supervisor/  /management/  /executive/  /admin/
// The apps share one session ("portal" client), so after signing in each person is sent to their
// own app. The site root redirects to the sign-in page (vercel.json at the repo root).
//
// Needs VITE_API_URL and VITE_WS_URL in the environment (set them in the Vercel project).
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist-portal");
const APPS = ["employee", "supervisor", "management", "executive", "admin"];

for (const name of ["VITE_API_URL", "VITE_WS_URL"]) {
  if (!process.env[name]) {
    console.error(`${name} is not set. Add it to the Vercel project's Environment Variables.`);
    process.exit(1);
  }
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const shared = {
  VITE_USE_MOCKS: "false",
  VITE_CLIENT_APP: "portal",
  ...Object.fromEntries(APPS.map((app) => [`VITE_${app.toUpperCase()}_APP_URL`, `/${app}/`])),
};

for (const app of APPS) {
  console.log(`\n▶ Building ${app} at /${app}/`);
  const result = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", join(out, app), "--emptyOutDir"], {
    cwd: join(root, "apps", app),
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...shared, VITE_BASE_PATH: `/${app}/` },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// The site's icons at the root too: browsers and Vercel's dashboard look for /favicon.ico there.
for (const icon of ["favicon.ico", "favicon.svg", "apple-touch-icon-180x180.png"]) {
  copyFileSync(join(out, "employee", icon), join(out, icon));
}

// The site root goes to the sign-in page (also set as a redirect in vercel.json).
writeFileSync(
  join(out, "index.html"),
  '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/employee/"><title>Mine360</title>' +
    '<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml">' +
    '<link rel="apple-touch-icon" href="/apple-touch-icon-180x180.png"><a href="/employee/">Mine360</a>\n',
);
console.log("\n✔ dist-portal is ready: /employee/ /supervisor/ /management/ /executive/ /admin/");
