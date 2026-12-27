# ParkOS — Smart Mall Parking

Mall parking management for multiple sites, with separate portals for
**Admin, Manager, Valet and Customer**, a live bay/slot map, gate entry/exit
with Indian number-plate validation, advance reservations, a valet workflow,
tiered billing with a daily cap, and public quick-pay lookup.

## Features

- **Login-first, role-based portals** — Admin (all sites, staff), Manager
  (own site), Valet (gate + valet queue), Customer (own parking,
  reservations, valet requests). Customers self-register; staff accounts are
  created by admin/manager. No demo accounts, no default password: the first
  run shows a setup form to create the admin. The sign-in screen has
  **Staff / Customer tabs**: the server checks the selected tab against the
  account's role and rejects a mismatch, and one email can hold only one
  account across both portals — so identical credentials can never cross
  from staff into customer (or back). Staff sign-in also requires the
  **employee ID** (`PK-XXXXXX`) issued when the account is created — shown
  to the admin at creation and in the Staff list, and to each staff member
  in their own profile. Customers sign in with email + password only.
- **Live slot map** — 60 bays per site across 2 floors (compact, standard,
  EV, accessible, premium) with free / occupied / reserved states.
- **Gate operations** — Indian plate validation (including BH series),
  duplicate-plate guard, automatic bay allocation by type, ticket code.
- **Billing** — 15-minute grace period, hourly rate per site, daily cap.
  Exit computes the bill server-side and records the payment.
- **Reservations** — reserve a bay in advance, get a reservation code.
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

- **Server:** Node.js (>=18) built-in `http` only — zero dependencies.
- **Storage:** JSON file (`data.json`, override with `DATA_FILE`). Writes are
  atomic (temp file + rename).
- **Auth:** email + password, PBKDF2-HMAC-SHA256 (210,000 iterations,
  per-user salt), opaque bearer session tokens.
- **Frontend:** single-page vanilla JS in `public/index.html`, served by the
  same server.

## Run locally

```bash
node server.js        # http://localhost:3000
npm test              # smoke tests: plate, billing, setup→login→entry→exit
```

First visit: create the admin account, then add manager/valet staff from the
Staff section.

## Deploy on Render

1. Render dashboard → **New → Web Service**.
2. Connect this GitHub repository (`ParkOS-smart_mall_parking`), branch `main`.
3. Runtime: **Node**. Build command: `echo "no build needed"` (or leave the
   `render.yaml` defaults — Render can also use **New → Blueprint**).
4. Start command: `node server.js`. Instance type: **Free**.
5. Deploy. Render sets `PORT` automatically; the server reads it.
6. Open the service URL and create the admin account on first run.

## Limitations

- **Storage is a JSON file.** On Render's free tier the filesystem is
  ephemeral, so data resets on redeploy/restart. For production, move to
  Postgres (Render add-on) — the API layer is isolated in `server.js` for
  that swap.
- **Payments are recorded, not processed.** No payment gateway integration;
  quick-pay only shows the amount due.
- Single-process server; fine for a demo/single mall, not for high-traffic
  multi-mall production without a real database and horizontal scaling.
