# Mine360

Daily operations and accountability platform for **Riverbed**, an alluvial gold mine in Zimbabwe.
It records who did what, when, with which machine, how much fuel and cash went where, and how much
material moved through each stage. Every figure shows where it came from: camera, GPS, a named
person or the system.

- **Frontend:** four React apps (one per type of user) in a pnpm + Turborepo monorepo.
- **Backend:** FastAPI + PostgreSQL in `backend/`.
- **Live:** one link for everyone. After sign-in, each person is sent to their own portal.

---

## 1. Who uses it and what they can do

| Portal | Users | Main jobs |
|---|---|---|
| **Management** | Project Manager, Bosses | Command dashboard, live map, equipment, cameras, production, cash, fuel, people, reports, settings |
| **Supervisor** | Section supervisors | Attendance, crew assignment, releasing machines, monitoring the shift, requests, problems, closing the shift |
| **Employee** | Drivers, operators, workers | Clock in/out, today's assignment, checklists, Safety stop, requests, problem reports |
| **Admin** | Platform team | System health, devices, tenants and users, audit log, feature flags |

Other roles: **Fuel Controller** (`storekeeper`) records fuel issues; **Cashier** handles cash.

### Functional requirements

**Management (Project Manager and Bosses)**
- FR-M1 Overview shows the most serious problems first (critical, then warnings), each linking to
  its evidence. Every card opens to a detail view.
- FR-M2 Production: expected, camera estimate and measured output shown side by side, never merged.
- FR-M3 Output forecast for a chosen number of hours (1–12), shown only when the server marks it
  available, always labelled as an estimate.
- FR-M4 Equipment status: working, idle, travelling, delayed, broken down, off, stale.
- FR-M5 Live map of machines, with geofences (camp, work areas, wash plant, fuel bay).
- FR-M6 Cameras: health, slow-cycle filter, and a review queue for camera observations.
- FR-M7 Fuel: tank balances, issues, counts, approve/reject supervisor fuel requests, and a
  reconciliation with issued / field-recorded / estimated / sensor as separate columns.
- FR-M8 Cash: request → approve → release → receipts/invoices → verify → return balance. The
  unexplained balance is always visible. Nobody approves their own request.
- FR-M9 Costs, gold sales, profit and loss, and daily/weekly/monthly reports with CSV export.
- FR-M10 People: attendance and performance. Settings: operating rules and role permissions.
- FR-M11 Project control: plan shift targets, review corrections and shift handovers.
- FR-M12 Account management: create, edit, suspend and delete user accounts.

**Supervisor**
- FR-S1 Shift board with quick actions: mark attendance, release equipment, shift request, report
  problem, record output, close shift.
- FR-S2 Mark attendance, then assign every present worker a machine or job and confirm the list.
- FR-S3 Release a machine: excavator, operator, loaders/trucks, work area, planned start and
  finish, distance from camp, fuel at release, expected output. Planned working hours are worked
  out from start and finish; idle time is a 0–4 h slider (3 h by default). A live fuel/output
  preview is shown, labelled "Preview".
- FR-S4 Follow each deployment: depart, start work, pause (reason + "engine still running?"),
  finish (measured output, or "not measured" with a reason), return. Release and camera departure
  times are both shown with their sources.
- FR-S5 Pre-start inspections, shift tasks, checklists, delay notes, problem reports.
- FR-S6 Request fuel (never issue it) and confirm fuel received; request cash and upload receipts.
- FR-S7 Close the shift with a checklist of what is still open, and a handover note.
- FR-S8 Supervisors see only their own sections; anything else is refused politely.

**Employee**
- FR-E1 Today: shift status, clock in/out with location, current assignment, tasks, alerts.
- FR-E2 Confirm the assignment; start- and end-of-shift checklists (including PPE and handover).
- FR-E3 A large **Safety stop** button that sends a critical problem report to the supervisor and PM.
- FR-E4 Problem reports work **offline**: saved on the phone, shown as "Waiting to send (n)",
  marked "Sent ✓" only after the server confirms.
- FR-E5 Requests for food, PPE, tools or assistance; My work and History.

**Admin**
- FR-A1 Platform health (API speed, errors, database, backups), devices, tenants and users, audit
  log, feature flags. No client business data.

### Rules the whole system keeps

- Released, departed, work started, finished and returned are **separate times**, each showing its
  source (Camera / GPS / Manual by name / System).
- Estimates and measurements are never mixed: a missing measurement shows as
  "Not measured — reason", never 0. Units are always shown (t, m³, L, km, h).
- Records are **never edited in place**: a change is a correction request with who asked, who
  decided and why. Nobody approves their own request.
- Every save sends an `Idempotency-Key`, so a retry never creates a duplicate.
- Deployment, attendance and approval actions need a connection ("Needs connection" when offline).
- Anything simulated is labelled. The camera feed and GPS in this MVP are **simulated**.
- The server is the authority for every permission and rule; the apps hide what a user cannot do.

---

## 2. Run it locally

Requirements: **Node.js 22+**, **pnpm** (`corepack enable`), and for the real backend
**Python 3.12 with [uv](https://docs.astral.sh/uv/)** and **PostgreSQL 16+**. No Docker.

### Option A: frontend only (mock API, quickest)

```bash
pnpm install
pnpm dev
```

The apps run against a built-in mock API with demo data:

| App | URL |
|---|---|
| Employee | http://localhost:5171 |
| Supervisor | http://localhost:5172 |
| Management | http://localhost:5173 |
| Admin | http://localhost:5174 |
| Executive | http://localhost:5175 |

### Option B: with the real backend

1. Create the database once (as the `postgres` user):
   ```sql
   CREATE ROLE mine360 LOGIN PASSWORD 'mine360' CREATEDB;
   CREATE DATABASE mine360 OWNER mine360;
   ```
2. Start the API:
   ```bash
   cd backend
   cp .env.example .env
   uv sync
   uv run alembic upgrade head
   uv run python -m app.seed --reset      # demo data
   uv run uvicorn app.main:app --reload --port 8000 --ws-ping-interval 25
   ```
   Check http://localhost:8000/api/v1/healthz. API docs: http://localhost:8000/docs.
3. In each `apps/<app>/`, copy `.env.example` to `.env.local` and set `VITE_USE_MOCKS=false`.
4. From the repo root: `pnpm dev`.

### Demo accounts

Password **`demo`** for all: `pm`, `boss`, `supervisor`, `employee`, `storekeeper`, `cashier`,
`admin`. The demo seed refuses to run when `ENV=production`.

---

## 3. Checks

```bash
# Frontend (repo root)
pnpm typecheck && pnpm lint && pnpm test
pnpm e2e:install && pnpm e2e            # Playwright, needs VITE_USE_MOCKS=true

# Backend (backend/)
uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest

# Frontend ↔ backend contract (with the API running)
pnpm contract:check http://localhost:8000
```

GitHub Actions (`.github/workflows/ci.yml`) runs the frontend and backend checks on every push.

---

## 4. Hosting (free tiers)

| Part | Service | Config in repo |
|---|---|---|
| Database | Neon (PostgreSQL) | — |
| API | Render web service | `render.yaml` |
| Apps | Vercel, one project at the repo root | `vercel.json`, `scripts/build-portal.mjs` |

**Database (Neon).** Create a project and copy its connection string. The API accepts it as
Neon gives it. To load demo data, run from your machine with `backend/.env` pointing at Neon and
`ENV=development`: `uv run alembic upgrade head` then `uv run python -m app.seed --reset`.

**API (Render).** New → Blueprint → this repo (reads `render.yaml`). Then:
- `DATABASE_URL`: the Neon connection string.
- `CORS_ORIGINS`: the Vercel address exactly, e.g. `https://mine360-alpha.vercel.app`
  (no trailing slash).
- Secret files `jwt_private.pem` and `jwt_public.pem`, created with
  `uv run python -m app.admin generate-jwt-keys --out keys`. Never commit them.

**Apps (Vercel).** New Project → this repo → Framework preset **Other**, root directory the repo
root. Environment variables:
- `VITE_API_URL` = `https://<your-api>.onrender.com/api/v1`
- `VITE_WS_URL` = `wss://<your-api>.onrender.com`

The build puts the four apps under `/employee/`, `/supervisor/`, `/management/` and `/admin/`,
sharing one sign-in. The root opens the sign-in page, and each person is redirected to their portal.

The free Render API sleeps when idle; the first request after a pause takes about a minute.
Uploaded files are kept in `/tmp` on Render and are lost on restart.

---

## 5. Repository layout

```
apps/            employee · supervisor · management · admin (routes and pages only)
packages/
  schemas/       Zod schemas: the API contract and form rules
  api-client/    Axios instance, endpoints, TanStack Query hooks
  mocks/         MSW mock API, demo seed, GPS simulator
  auth/          sign-in, session, permissions, shared record screens
  offline/       offline outbox (problem reports, delay notes)
  ui/            design system: theme, shadcn components, badges, layout shells
  map/           live map (MapLibre)
  domain/        display helpers and form previews
  config/        shared TypeScript and ESLint config
  contract-check/ compares the frontend with the backend's OpenAPI
backend/         FastAPI app, Alembic migrations, tests, demo seed
e2e/             Playwright tests
infra/           optional self-hosting on a Linux server (systemd, Caddy, backups)
scripts/         portal build, bundle size and contrast checks
```

Stack: React 19, TypeScript (strict), Vite, React Router 7, TanStack Query, React Hook Form + Zod,
Tailwind CSS 4 + shadcn/ui, MapLibre, Dexie, Vitest, Playwright · FastAPI, SQLAlchemy 2 (async),
Alembic, PostgreSQL, pytest.
