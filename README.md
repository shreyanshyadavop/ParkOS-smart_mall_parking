# ParkOS — Smart Mall Parking

ParkOS is a multi-site mall parking management platform with role-based portals
for **Admin, Manager, Valet and Customer**, a live bay/slot map, gate
entry/exit with Indian number-plate validation, advance reservations, a valet
workflow, tiered billing with a daily cap, public quick-pay with UPI QR, and
revenue/occupancy insights. The interface supports English and Hindi, light
and dark themes, and an offline queue for gate entries.

## Features

- **Role-based portals** — Admin (all sites, staff, sites, audit log),
  Manager (own site: staff/valets, tariff, insights), Valet (gate + valet
  queue), Customer (own parking, reservations, valet requests, quick pay).
  Every server action checks the caller's role and site scope; the UI only
  mirrors those rules.
- **Live slot map** — per floor/zone bay grid (compact, standard, EV,
  accessible, premium) with free / occupied / reserved / blocked states.
  Customers see occupancy without other vehicles' plates.
- **Gate operations** — plate entry with Indian plate-format validation
  (including BH series) and state detection, optional plate-photo scan assist
  (vision model reads the plate; staff always confirm before check-in),
  automatic bay allocation by vehicle type, QR ticket, overstay flagging.
- **Billing** — grace period, tiered hourly rates, bay-type multipliers,
  daily cap, lost-ticket fee. Exit quotes are server-signed and expire in
  10 minutes, so the amount cannot be tampered with from the client.
- **Reservations** — advance booking with the bay held from 30 minutes before
  arrival, reservation codes, expiry of no-shows, per-customer caps.
- **Valet flow** — request → accepted → parked → retrieval → delivered, with
  a server-enforced state machine.
- **Quick pay** — no-login lookup by plate or ticket code with a masked plate,
  amount due, and a UPI QR (when the mall's UPI merchant ID is configured).
- **Multi-site isolation** — sites, bays, tariffs, staff, sessions,
  reservations, valet queues and audit logs are all scoped per mall.
- **Offline gate queue** — entries made without connectivity are queued on
  the device and synced automatically when the connection returns.
- **Insights** — revenue today / last 7 days, cars today, average stay,
  occupancy forecast estimate, and an admin-only audit log.

## Tech stack

- **Client:** React 19, TypeScript, TanStack Query, Tailwind CSS v4,
  lucide-react icons, `qrcode` for ticket/UPI QR codes.
- **Server:** TypeScript actions with Zod-validated requests/responses,
  Drizzle ORM over SQLite.
- **Auth:** email + password, PBKDF2-HMAC-SHA256 password hashing
  (210,000 iterations, per-user salt), opaque session tokens stored hashed,
  login lockout, forced password change for staff accounts created by
  someone else. See [SECURITY.md](SECURITY.md).

## Architecture

```
client/src/App.tsx     Single-page app: portals, slot map, gate, reservations,
                       valet, staff, insights, tariff, quick pay (EN/HI)
client/src/api.ts      Typed RPC client generated from the server action types
server/src/actions.ts  All server actions: auth, state, gate, billing,
                       reservations, valet, staff, tariff, sites
server/src/schema.ts   Drizzle schema (users, sessions, bays, parking
                       sessions, reservations, valet, payments, audit log)
drizzle/               SQL migrations (fresh install = one initial migration)
```

The client never talks to the database directly; every read/write goes
through a typed server action that authenticates the session token, checks
the role, and scopes data to the caller's site. Database constraints (unique
active plate per site, unique active bay, unique ticket/reservation/payment
codes, single admin) backstop the application checks against race conditions.

## Setup / run

ParkOS was built for the Muse Spaces runtime: `server/src/actions.ts` uses
its `defineAction` / `ctx.db` / `ctx.inference` APIs (the `@hatch/space-sdk`
package, which is provided by that runtime and is not published to npm), and
`client/build.mjs` uses its bundler. Within that runtime:

```bash
bun install
bun run typecheck
bun run build
```

On first run against an empty database, ParkOS creates the default sites and
bay layouts and shows a **first-run setup form** to create the admin account.
There are no default or seeded user accounts and no default password. After
signing in as admin, create manager/valet accounts from **Staff** (they set
their own password at first sign-in), set each site's tariff and UPI merchant
ID under **Tariff**, and add more sites under **Staff → Sites**.

To self-host outside that runtime you would replace the SDK imports with your
own HTTP layer, database connection and (optionally) vision provider; the
action handlers themselves are plain TypeScript over Drizzle. `.env.example`
lists the configuration names such a port would need — the current runtime
needs none of them.

## Honest limitations

- **Payments are recorded, not processed.** ParkOS records UPI/card/cash
  payments and can show a UPI QR for the mall's merchant ID, but it does not
  integrate a payment gateway and cannot verify that a UPI payment actually
  completed — staff confirm receipt before exit, as the UI states.
- **Plate scanning is assistive.** A vision model reads the plate photo and
  pre-fills the form; it is not a certified ANPR system and staff must
  confirm the plate. There is no camera/barrier hardware integration.
- **No email verification or password reset by email.** Customer sign-up is
  email + password only; a forgotten staff password is reset by an admin or
  manager from the Staff screen.
- **Session tokens live in `localStorage`** (7-day expiry, hashed at rest,
  revoked on logout/password reset), so the app relies on React's output
  escaping — there is no `dangerouslySetInnerHTML` anywhere — rather than
  httpOnly cookies, which the hosting runtime does not expose to actions.
- **Occupancy forecast is a heuristic estimate** from recent entry/exit
  rhythm, labelled as an estimate in the UI — not an ML model.
