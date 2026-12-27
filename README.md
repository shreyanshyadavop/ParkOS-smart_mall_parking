<div align="center">

# ParkOS — Smart Mall Parking

**Role-based mall parking: live slot map, gate entry/exit, reservations, valet and tiered billing.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Render-46E3B7?style=for-the-badge)](https://parkos-smart-mall-parking.onrender.com)
[![Node](https://img.shields.io/badge/Node-%3E%3D18-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Postgres](https://img.shields.io/badge/Postgres-Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com)
[![Tests](https://img.shields.io/badge/tests-13%20passing-brightgreen?style=for-the-badge)](#run-locally)

**Live:** https://parkos-smart-mall-parking.onrender.com
<br><sub>Free tier — the first request after idle takes a few seconds to wake the service.</sub>

</div>

Mall parking management for multiple sites, with separate portals for
**Admin, Manager, Valet and Customer**, a live bay/slot map, gate entry/exit
with Indian number-plate validation, advance reservations, a valet workflow,
tiered billing with a daily cap, and public quick-pay lookup.

## At a glance

| Area | What it does |
|---|---|
| Portals | Admin / Manager / Valet / Customer, login-first, Staff–Customer tab partition |
| Slot map | 60 bays per site, 2 floors, compact / standard / EV / accessible / premium |
| Gate | Indian plate validation (incl. BH series), duplicate guard, auto bay allocation |
| Billing | 15-min grace, hourly rate, per-24h daily cap, payment recorded (no gateway) |
| Reservations | Advance hold, max 3 per account, 2-hour expiry, cancel frees the bay |
| Valet | Requested → accepted → parked → retrieval → delivered |
| Storage | Postgres JSONB row via `DATABASE_URL`, JSON file fallback, `/api/health` reports mode |

## Architecture

```mermaid
flowchart LR
    U[Admin / Manager / Valet / Customer] -->|Browser| F[public/index.html<br/>vanilla JS SPA]
    F -->|JSON API| S[server.js<br/>Node http, PBKDF2 auth]
    S -->|DATABASE_URL set| DB[(Postgres / Supabase<br/>parkos_state JSONB row)]
    S -->|no DATABASE_URL| J[(data.json fallback)]
    Q[Public quick-pay] -->|plate lookup| S
```

## Features

- **Login-first, role-based portals** — Admin (all sites, staff), Manager
  (own site), Valet (gate + valet queue), Customer (own parking,
  reservations, valet requests). Customers self-register; staff accounts are
  created by admin/manager. No demo accounts, no default password: the first
  run shows a setup form to create the admin. The sign-in screen has
  **Staff / Customer tabs**: the server checks the selected tab against the
  account's role and rejects a mismatch, and one email can hold only one
  account across both portals — so identical credentials can never cross
  from staff into customer (or back). All sign-in failures return one
  generic error (no hint whether the email, portal, password or employee
  ID was wrong), and repeated failures are rate-limited. Manager/valet
  sign-in also requires the **employee ID** (`PK-XXXXXX`) issued when the
  account is created — shown to the admin at creation and in the admin's
  Staff list, and to each staff member in their own sidebar profile;
  managers never see other people's employee IDs. The admin may leave the
  ID blank and sign in with email + password (so an admin who never noted
  the ID is not locked out); the ID is then shown in a banner to note
  down, and always in the sidebar. Customers sign in with email +
  password only. Sign-out revokes the session on the server and returns
  to the Staff sign-in tab.
- **Live slot map** — 60 bays per site across 2 floors (compact, standard,
  EV, accessible, premium) with free / occupied / reserved states. The
  dashboard polls for fresh state every 15 seconds (typing is preserved).
- **Gate operations** — Indian plate validation (including BH series),
  duplicate-plate guard, automatic bay allocation by type, ticket code.
- **Billing** — 15-minute grace period, hourly rate per site, daily cap
  applied per 24 hours (a 25-hour stay is one capped day + 1 hour). Exit
  asks for confirmation, computes the bill server-side and records the
  payment. Manager/valet accounts are pinned to their own site for gate
  entry, exit, staff creation and valet advancement; admin works across
  sites.
- **Reservations** — reserve a bay in advance, get a reservation code.
  Max 3 held reservations per account; a hold expires after 2 hours and
  can be cancelled, freeing the bay.
- **Valet flow** — requested → accepted → parked → retrieval → delivered,
  advanced by staff.
- **Customer history** — customers see their own past parking sessions,
  payments and reservations, plus total visits / total spent / last-visit
  stats. Visits link to the account three ways, and every row is labelled
  with which: the account itself (reservation/valet), the customer email
  staff entered at the gate, or a plate saved on the account (at
  registration, via "Link vehicle", or from their own reservation/valet
  request). A plate match associates records for that plate — it is not
  proof of ownership, and the history screen says so.
- **Quick pay** — no-login amount lookup by plate (plate shown masked).
- **Multi-site** — Saket (Delhi) and Andheri (Mumbai) seeded with their own
  bays and tariffs; data is scoped per site for staff roles.

## Tech stack

- **Server:** Node.js (>=18) built-in `http`; one dependency (`pg`) for
  Postgres storage.
- **Storage:** Postgres when `DATABASE_URL` is set (e.g. Supabase) — the
  whole state lives in one JSONB row (`parkos_state`) and survives
  restarts/redeploys. Without it, a local JSON file (`data.json`, override
  with `DATA_FILE`, atomic temp-file + rename writes) — fine locally,
  ephemeral on Render's free tier. `/api/health` reports which is active.
- **Auth:** email + password, PBKDF2-HMAC-SHA256 (210,000 iterations,
  per-user salt), opaque bearer tokens stored SHA-256-hashed. See
  `SECURITY.md` for the full, code-accurate security model.
- **Frontend:** single-page vanilla JS in `public/index.html`, served by the
  same server.

## Run locally

```bash
node server.js        # http://localhost:3000
npm test              # tests: plate, per-day billing, auth, site-scope authz, reservation cap/expiry, logout, rate limit
```

First visit: create the admin account, then add manager/valet staff from the
Staff section.

## Deploy on Render

1. Render dashboard → **New → Web Service**.
2. Connect this GitHub repository (`ParkOS-smart_mall_parking`), branch `main`.
3. Runtime: **Node**. Build command: `npm install --omit=dev` (or leave the
   `render.yaml` defaults — Render can also use **New → Blueprint**).
4. Start command: `node server.js`. Instance type: **Free**.
5. For persistent data, create a free Postgres database (e.g. at
   supabase.com), copy its connection string, and add it in Render →
   your service → **Environment** as `DATABASE_URL`. The same database can
   be shared with other apps; ParkOS only uses its `parkos_state` table.
   Never commit the connection string to Git.
6. Deploy. Render sets `PORT` automatically; the server reads it.
7. Open the service URL and create the admin account on first run.

## Limitations

- **Storage is one JSONB row in Postgres** (when `DATABASE_URL` is set),
  not normalized tables. That is durable and simple at this scale, but a
  high-traffic multi-mall deployment would want proper tables, indexes and
  transactions per entity. Without `DATABASE_URL` it falls back to a JSON
  file that resets on Render redeploy/restart.
- **Payments are recorded, not processed.** No payment gateway integration;
  quick-pay only shows the amount due.
- Single-process server; fine for a demo/single mall, not for high-traffic
  multi-mall production without a real database and horizontal scaling.

## Project structure

```
server.js            Node http server: API, auth, billing, storage (Postgres/JSON)
public/index.html    Single-page frontend (vanilla JS)
tests/               Node test suite (smoke + legacy-admin)
render.yaml          Render Blueprint (build, start, DATABASE_URL placeholder)
SECURITY.md          Code-accurate security model and known limits
```

## API overview

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Liveness + `setupNeeded` + active `storage` (`postgres`/`json`) |
| `POST /api/setup` | First-run admin creation (only when no users exist) |
| `POST /api/register` / `POST /api/login` / `POST /api/logout` | Customer registration, portal-checked login, server-side session revoke |
| `GET /api/quickpay?plate=...` | No-login amount lookup, plate masked |
| `GET /api/state` | Role-scoped dashboard state |
| `POST /api/staff` | Admin/manager creates staff (employee ID issued) |
| `POST /api/entry` / `POST /api/exit` | Gate entry (plate validation, bay allocation) / exit billing |
| `POST /api/vehicles` | Customer links a plate to their account |
| `POST /api/reserve` / `POST /api/reserve/cancel` | Reservation hold / cancel |
| `POST /api/valet` | Valet request and staff advancement |

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | For persistence | Postgres connection string (e.g. Supabase transaction pooler URI). Replace `[YOUR-PASSWORD]` **including the brackets** with the database password; URL-encode special characters (`@ # / ?`) in the password or the URL will be invalid. Never commit it. |
| `PORT` | No | Set by Render; defaults to 3000 locally. |
| `DATA_FILE` | No | JSON fallback path when `DATABASE_URL` is unset. |

## Troubleshooting

- **`Cannot find module 'pg'`** — the build command did not install
  dependencies. Use `npm install --omit=dev`.
- **`storage init failed: Invalid URL`** — `DATABASE_URL` is malformed:
  leftover `[YOUR-PASSWORD]` brackets, or unencoded special characters in
  the password. Fix the value in Render → Environment and redeploy.
- **Data reset after redeploy** — `DATABASE_URL` is not set, so the JSON
  fallback was used. Check `GET /api/health` → `"storage":"postgres"`.
- **Admin locked out (employee ID unknown)** — sign in on the Staff tab
  with email + password and the ID field blank; the ID is then shown in a
  banner and in the sidebar.
