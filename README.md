# Mine360 frontend

Frontend monorepo for **Mine360**, the daily operations and accountability platform for the
Riverbed alluvial gold mine. It holds four React apps and the shared packages they use. The
FastAPI + PostgreSQL backend is built separately. Until it is ready, the apps run against
MSW mocks that follow [`docs/api-contract.md`](docs/api-contract.md).

**Demo and handover:** [DEMO.md](DEMO.md) is the 10-minute demo script; [SWITCHOVER.md](SWITCHOVER.md)
covers the real backend (environment, CORS, cookies, WebSocket, `pnpm contract:check`) and static hosting.

## Setup

Requirements: **Node.js ≥ 22** and **pnpm 12** (the version is pinned in `package.json` →
`packageManager`).

```bash
corepack enable pnpm          # once per machine (needs an admin shell on Windows;
                              # or: corepack enable --install-directory "%APPDATA%\npm" pnpm)
pnpm i                        # install all workspaces
pnpm dev                      # start all four apps
```

Optional per-app settings: copy `apps/<app>/.env.example` to `apps/<app>/.env.local`. Every value
has a default, so the apps also run without it.

## Apps and ports

| App | Port | Users | Density | PWA |
|---|---|---|---|---|
| `apps/employee` | http://localhost:5171 | Operators and workers (mobile) | touch (44 px targets) | yes |
| `apps/supervisor` | http://localhost:5172 | Section supervisors (mobile/tablet) | touch | yes |
| `apps/management` | http://localhost:5173 | Owners and the Project Manager (desktop) | compact | no |
| `apps/admin` | http://localhost:5174 | Platform team (desktop) | compact | no |

Ports are strict: if a port is already taken, that app stops with an error instead of moving to
another port.

## Scripts (run from the repo root)

| Command | What it does |
|---|---|
| `pnpm dev` | Starts all four Vite dev servers (Turborepo). One app only: `pnpm --filter @mine360/employee dev` |
| `pnpm build` | Type-checks and builds every app into `apps/<app>/dist` |
| `pnpm typecheck` | `tsc` in every package (strict, `noUncheckedIndexedAccess`) |
| `pnpm lint` | ESLint (typescript-eslint, react-hooks, react-refresh) in every package |
| `pnpm test` | Vitest + Testing Library in every package and app |
| `pnpm e2e:install` | Downloads Chromium for Playwright (once) |
| `pnpm e2e` | Playwright tests in `e2e/` (starts the dev servers itself, or reuses running ones) |
| `pnpm size` | Gzipped initial-JS report per app; fails if the employee app is over 250 KB (build first) |
| `pnpm contract:check <backend-url>` | Compares the frontend with the backend's `/openapi.json` (see SWITCHOVER.md) |
| `pnpm --filter @mine360/e2e pwa:check <urls>` | Checks that real-mode builds are installable PWAs |

Filter any task to one workspace with `pnpm --filter @mine360/<name> <script>`.

## Repository layout

```
apps/        employee · supervisor · management · admin   (thin: routes, pages, wiring)
packages/
  config/      shared tsconfig (base, react, node) + ESLint flat config
  ui/          shadcn/ui components, theme (globals.css), ThemeProvider/ThemeToggle
  schemas/     Zod schemas for the API contract and forms
  api-client/  axios instance, endpoints, TanStack Query hooks
  mocks/       MSW handlers, Riverbed seed data, GPS simulator     (later task)
  auth/        session, token refresh, useMe, RequirePermission    (Task 3)
  domain/      display helpers (units, durations), form previews   (Task 3)
  map/         LiveMap, vehicle and geofence layers                (Task 6)
  offline/     Dexie outbox and sync engine                        (Task 7)
design-system/MASTER.md   design tokens and UI rules (read before building any page)
docs/api-contract.md      the contract shared with the backend developer
e2e/                      Playwright tests
CONTRACT_QUESTIONS.md     proposed contract changes, pending agreement
```

Packages are consumed as TypeScript source (`@mine360/<name>`), so there is no package build step.

## Theme and UI

- All colours, fonts and control sizes live in `packages/ui/src/styles/globals.css`. Each app's
  `src/styles.css` only imports it. Rules and verified contrast ratios are in
  [`design-system/MASTER.md`](design-system/MASTER.md).
- `<html data-density="touch">` (field apps) makes every control at least 44 px.
  `data-density="compact"` gives the dense desktop layout. Components read `h-control`, `h-row`
  and related tokens, so pages never hard-code heights.
- Light is the default (best in direct sunlight). The theme toggle offers Light, Dark or System
  and remembers the choice per device.
- To add a shadcn component, run this inside `packages/ui`, then export it from
  `packages/ui/src/index.ts`:

  ```bash
  pnpm dlx shadcn@latest add <component>
  ```

## How mocks work

- `VITE_USE_MOCKS=true` (the default) means the apps use **Mock Service Worker** in the browser:
  every request to `VITE_API_URL` is answered by the handlers in `packages/mocks`, using the
  Riverbed seed data. The live-position WebSocket is replaced by a GPS route simulator.
  Responses still go through the real `api-client` and Zod parsing, so switching to the real
  backend means setting `VITE_USE_MOCKS=false` and pointing `VITE_API_URL` / `VITE_WS_URL` at it.
- The MSW handlers, seed data and simulator are built in a later task. Until then, the home page
  shows which mode is active.
- Demo users and the password `demo` exist **only** in the mocks.
- Tests use the same handlers through `msw/node`.

## PWA (employee, supervisor)

`vite-plugin-pwa` makes both field apps installable and caches the app shell for offline use.
Icons (PNG, maskable, apple-touch, favicon) are generated from `public/icon.svg` by
`@vite-pwa/assets-generator`. The service worker is **disabled in `pnpm dev`**, because it would
clash with the MSW worker on the same scope, and it is left out of mock builds for the same reason.
To test installing and going offline, build with mocks off:

```bash
cd apps/employee && VITE_USE_MOCKS=false pnpm build && pnpm preview   # http://localhost:5171
```

## Working rules

Project instructions for contributors and AI agents are in [`claude.md`](claude.md): the client
rules (INV-xx), coding standards and the order of precedence. If the API contract is missing
something, propose it in `CONTRACT_QUESTIONS.md`. Never change `docs/api-contract.md` silently.
