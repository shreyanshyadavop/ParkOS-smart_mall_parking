# Security model

- **Passwords:** PBKDF2-HMAC-SHA256, 210,000 iterations, per-user random
  salt, constant-time comparison. Legacy iterated-SHA-256 hashes still verify
  and are transparently upgraded on sign-in. Common passwords and passwords
  containing the account's email name are rejected.
- **Sign-in:** one generic error for unknown email / wrong password /
  deactivated account, with a dummy verification run for unknown emails so
  timing does not reveal account existence. 8 consecutive failures lock the
  email for 10 minutes.
- **Sessions:** 256-bit random tokens, stored SHA-256-hashed, 7-day expiry.
  Logout, password change, admin password reset and deactivation all revoke
  sessions. Staff accounts are created with a temporary password and must set
  their own at first sign-in; nothing else is accessible until they do.
- **Authorization:** every action authenticates, then checks role and site
  scope server-side (managers/valets/customers are pinned to their site;
  customers only see their own sessions, reservations and valet requests;
  audit log and staff lists are admin/manager only; the audit log itself is
  admin-only). Cross-site exit quotes and payments are rejected.
- **Billing integrity:** exit quotes are MAC-signed server-side with a
  10-minute expiry; completing an exit is conditional on the session still
  being active, so concurrent payments cannot double-charge. Ticket and
  reservation codes carry 40 bits of entropy.
- **Public surface:** bootstrap (site names), fee estimator and quick-pay
  lookup are intentionally public. Quick pay masks the plate and is
  rate-limited per plate/ticket; it reveals bay, entry time and amount due
  to anyone who knows the plate, which is the trade-off that makes
  no-login payment possible.
- **Injection/XSS:** all database access goes through Drizzle's
  parameterized queries; all inputs are Zod-validated with length/range
  limits; the client renders user data through React text nodes only (no
  `dangerouslySetInnerHTML`, no `eval`).
- **Abuse caps:** max 3 active reservations per customer, one open valet
  request per plate, plate-photo uploads are size-capped and checked against
  JPEG/PNG file signatures, attempt/session tables are pruned.

Known limitations are listed in the README (recorded-not-processed payments,
assistive plate scanning, no email verification, localStorage session
tokens).
