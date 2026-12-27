# Security model

This describes the code in this repository as it actually is: a single
Node.js (`http`) server in `server.js` (one dependency, `pg`), a vanilla-JS
single-page frontend in `public/index.html`, and storage in Postgres when
`DATABASE_URL` is set (one JSONB row, `parkos_state`), otherwise a local
JSON file (`data.json`). There is no ORM, no React, and no separate API
service. The database connection string is read from the environment only
and must never be committed.

## Authentication

- **Passwords:** PBKDF2-HMAC-SHA256, 210,000 iterations, per-user random
  16-byte salt, constant-time comparison (`crypto.timingSafeEqual`).
  Passwords must be 8–128 characters. There is no common-password list and
  no password-reset flow.
- **One email = one account** across the Staff and Customer portals,
  enforced at registration and staff creation. Sign-in requires choosing a
  portal, and the account's role must match it, so staff credentials cannot
  be used on the customer portal or vice versa.
- **Staff sign-in** additionally requires the employee ID (`PK-XXXXXX`,
  ~31 bits from a 32-symbol alphabet) issued when the account is created.
  It is a shared knowledge factor, not a second device factor. Legacy staff
  accounts created before employee IDs existed are issued one at their next
  successful sign-in. One deliberate exception: the **admin** may leave the
  ID blank and sign in with email + password alone, because there is nobody
  above the admin to recover a forgotten ID — a wrong non-blank ID still
  fails, and manager/valet accounts have no such exception. The admin's ID
  is shown in a banner after such a sign-in and always in the sidebar.
- **Generic sign-in errors:** unknown email, wrong password, wrong portal
  and wrong employee ID all return the same `401` with the same message, so
  the response does not reveal whether an account exists or which portal it
  belongs to. A dummy PBKDF2 run keeps timing similar for unknown emails.
  (Registration and staff creation do say when an email is already
  registered — that is an account-existence signal inherent to sign-up.)
- **Sign-in rate limit:** 10 failed attempts per client IP + email within
  10 minutes returns `429` until the window slides. A successful sign-in
  clears the counter. The counters are in memory: they reset on restart and
  are per-process, which matches the single-process deployment. The client
  IP is taken from the first `X-Forwarded-For` entry when present (Render
  sets it), so a deployment without a trusted proxy in front could be
  spoofed around this limit.
- **Sessions:** 256-bit random bearer tokens, stored only as SHA-256 hashes
  in the storage row/file, 7-day expiry, expired sessions pruned at sign-in.
  `POST /api/logout` revokes the presented session server-side. There is no
  password-change or deactivation endpoint, so those revocation paths do not
  exist. The frontend keeps the token in `localStorage`, so any XSS would be
  able to read it — see the rendering note below.

## Authorization

- Every `/api/*` route except health, setup (first run only), register,
  login and quick-pay requires a valid session.
- **Site scope:** admin works across sites; manager and valet accounts are
  pinned to their own site for gate entry, exit/billing, staff creation,
  valet advancement and reservation cancellation. Customers may reserve a
  bay or request valet at any real site (choosing a mall is the product),
  but cannot use staff actions anywhere.
- **Valet advancement** (requested → … → delivered) is staff-only and
  site-scoped; the customer who requested it cannot advance it.
- **Staff creation:** admin and manager only. A manager can create valet
  and customer accounts at their own site only; only an admin can create
  manager accounts.
- **Staff list:** admin sees all accounts including employee IDs. A manager
  sees only staff at their own site and only their own employee ID — other
  people's employee IDs are never sent to them, since the ID is a sign-in
  factor.
- **Customer data:** customers see their own sessions, payments,
  reservations and valet requests. History also links records matched by
  the email staff entered at the gate or by a plate saved on the account;
  a plate match is an association, not proof of ownership, and the UI
  labels it as such. Anyone who can register can claim any plate this way —
  that is a deliberate convenience trade-off, not verified ownership.

## Abuse caps and input handling

- **Request bodies** are capped at 16 KB (`413` beyond that) and must be
  valid JSON (`400` otherwise). Name/email/password lengths are bounded;
  plates are validated against Indian formats (including BH series); site
  and bay-type values must be from the known lists.
- **Reservations:** max 3 held per account, one held reservation per plate
  per site, holds expire after 2 hours and free the bay, and the owner (or
  site-scoped staff) can cancel a hold. Expiry is applied lazily on API
  requests, not by a background timer.
- **Valet:** one open request per plate per site; plate format validated.
- **Quick pay** is intentionally public: anyone who knows a plate can see
  the masked plate, site, bay, minutes parked and amount due. That is the
  trade-off that makes no-login lookup possible. It is rate-limited to 30
  lookups per minute per IP.
- **Ticket and reservation codes** are 40 bits of randomness (10 hex
  characters). They are gate references, not credentials; nothing is
  authorized by presenting one.
- **Rendering:** the frontend escapes user data (`esc()`) before inserting
  it into HTML templates. There is no `eval`. API responses carry
  `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: no-referrer`; the page is served with
  `X-Frame-Options: DENY`. There is no Content-Security-Policy yet (the
  page uses inline script/style).
- **Billing integrity:** amounts are computed server-side from entry/exit
  timestamps; the daily cap applies per 24 hours of billable time. The
  server is single-threaded and each exit is handled to completion before
  the next request, so the same session cannot be billed twice. Payments
  are recorded, not processed — there is no payment gateway.

## Known limitations

- **Storage is a single JSONB row** (Postgres, when `DATABASE_URL` is set)
  or a JSON file with atomic replace-on-write (fallback). It holds password
  hashes, session-token hashes and all operational data together; anyone
  with database/file access has the hashes. The JSON fallback resets on
  Render redeploy/restart. There is no backup policy, field-level
  encryption, or multi-process safety (run one instance).
- **No email verification, password reset, account deactivation, or audit
  log** (an unused `audit` array exists in the data file; nothing writes to
  it).
- **No CSRF tokens** — authentication is a bearer token in a header, not a
  cookie, so classic CSRF does not apply; the exposure is token theft via
  XSS, mitigated only by output escaping.
- **Rate limits are in-memory and per-process** (see above).
- Plate "scanning", payments and notifications are not implemented; entry
  is manual plate typing by staff.
