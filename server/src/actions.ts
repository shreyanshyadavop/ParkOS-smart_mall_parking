import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import * as schema from "./schema";

type Db = ReturnType<Ctx["db"]>;
type Role = "admin" | "manager" | "valet" | "customer";
type BayType = "compact" | "standard" | "ev" | "accessible" | "premium";

const roleEnum = z.enum(["admin", "manager", "valet", "customer"]);
const bayTypeEnum = z.enum(["compact", "standard", "ev", "accessible", "premium"]);
const vehicleEnum = z.enum(["compact", "standard", "suv", "ev", "accessible", "premium"]);
const tokenField = z.string().min(10).max(200);
const emailField = z.string().trim().toLowerCase().email().max(120);
const passwordField = z.string().min(8).max(72);
const plateField = z.string().trim().min(4).max(16);

const tariffSchema = z.object({
  graceMinutes: z.number().int().min(0).max(120),
  firstHours: z.number().int().min(1).max(12),
  firstRate: z.number().int().min(0).max(10000),
  nextRate: z.number().int().min(0).max(10000),
  dailyCap: z.number().int().min(0).max(100000),
  lostTicketFee: z.number().int().min(0).max(100000).default(500),
});
type Tariff = z.infer<typeof tariffSchema>;
const DEFAULT_TARIFF: Tariff = { graceMinutes: 15, firstHours: 2, firstRate: 40, nextRate: 30, dailyCap: 300, lostTicketFee: 500 };
const TYPE_MULTIPLIER: Record<BayType, number> = {
  compact: 0.8, standard: 1, ev: 1.1, accessible: 0.5, premium: 1.6,
};
const PREFERRED: Record<string, BayType[]> = {
  compact: ["compact", "standard", "premium"],
  standard: ["standard", "premium"],
  suv: ["premium", "standard"],
  ev: ["ev", "standard", "premium"],
  accessible: ["accessible", "standard", "premium"],
  premium: ["premium", "standard"],
};

// Pure-TypeScript SHA-256 (action code cannot import host crypto modules).
const SHA_K = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];
function sha(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array((((bytes.length + 9 + 63) >> 6) << 6));
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296));
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] ?? 0, b = w[i - 2] ?? 0;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0);
    }
    let [a, b, c, d, e, f, g, hh] = h as [number,number,number,number,number,number,number,number];
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + (SHA_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = h.map((v, i) => (v + [a, b, c, d, e, f, g, hh][i]!) >>> 0);
  }
  return h.map((v) => v.toString(16).padStart(8, "0")).join("");
}
function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Passwords are hashed with PBKDF2-HMAC-SHA256 (WebCrypto) and stored as
// "pbkdf2$<iterations>$<hex>". Hashes created before this upgrade (iterated
// SHA-256, plain hex) still verify and are transparently re-hashed on the
// next successful sign-in.
const PBKDF2_ITERATIONS = 210000;
function legacyHash(pw: string, salt: string) {
  let digest = sha(`${salt}:${pw}`);
  for (let i = 0; i < 4000; i++) digest = sha(`${digest}:${salt}`);
  return digest;
}
async function pbkdf2Hex(pw: string, salt: string, iterations: number): Promise<string | null> {
  try {
    if (!crypto.subtle?.deriveBits) return null;
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations },
      key, 256);
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}
async function hashPassword(pw: string, salt: string): Promise<string> {
  const derived = await pbkdf2Hex(pw, salt, PBKDF2_ITERATIONS);
  return derived ? `pbkdf2$${PBKDF2_ITERATIONS}$${derived}` : legacyHash(pw, salt);
}
function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function verifyPassword(pw: string, salt: string, expected: string): Promise<boolean> {
  if (expected.startsWith("pbkdf2$")) {
    const [, iterRaw, hex] = expected.split("$");
    const iterations = Number(iterRaw);
    if (!hex || !Number.isInteger(iterations) || iterations < 1 || iterations > 2000000) return false;
    const derived = await pbkdf2Hex(pw, salt, iterations);
    return derived !== null && constantTimeEqual(derived, hex);
  }
  return constantTimeEqual(legacyHash(pw, salt), expected);
}
// Verified against when the email does not exist, so sign-in timing does not
// reveal whether an account exists. This is not a real credential.
const DUMMY_SALT = "00000000000000000000000000000000";
const DUMMY_HASH = `pbkdf2$${PBKDF2_ITERATIONS}$${"0".repeat(64)}`;
const COMMON_PASSWORD_PARTS = [
  "password", "parkos", "admin", "qwerty", "letmein", "welcome", "123456",
];
function assertPasswordAllowed(pw: string, email: string) {
  const lower = pw.toLowerCase();
  const localPart = email.split("@")[0] ?? "";
  if (COMMON_PASSWORD_PARTS.some((part) => lower.includes(part)) ||
      (localPart.length >= 4 && lower.includes(localPart))) {
    throw new Error("Choose a less predictable password — avoid common words and your email name.");
  }
}
const normalizePlate = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, "");

const STATE_CODES: Record<string, string> = {
  AN: "Andaman & Nicobar", AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam",
  BR: "Bihar", CG: "Chhattisgarh", CH: "Chandigarh", DD: "Daman & Diu", DL: "Delhi",
  DN: "Dadra & Nagar Haveli", GA: "Goa", GJ: "Gujarat", HP: "Himachal Pradesh",
  HR: "Haryana", JH: "Jharkhand", JK: "Jammu & Kashmir", KA: "Karnataka", KL: "Kerala",
  LA: "Ladakh", LD: "Lakshadweep", MH: "Maharashtra", ML: "Meghalaya", MN: "Manipur",
  MP: "Madhya Pradesh", MZ: "Mizoram", NL: "Nagaland", OD: "Odisha", OR: "Odisha",
  PB: "Punjab", PY: "Puducherry", RJ: "Rajasthan", SK: "Sikkim", TN: "Tamil Nadu",
  TR: "Tripura", TS: "Telangana", UK: "Uttarakhand", UP: "Uttar Pradesh", WB: "West Bengal",
};
function parseIndianPlate(plate: string): { valid: boolean; state: string } {
  if (/^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/.test(plate)) return { valid: true, state: "Bharat (BH) series" };
  const m = plate.match(/^([A-Z]{2})[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$/);
  if (!m || !m[1]) return { valid: false, state: "" };
  const state = STATE_CODES[m[1]];
  return state ? { valid: true, state } : { valid: false, state: "" };
}
function assertPlate(plate: string) {
  const parsed = parseIndianPlate(plate);
  if (!parsed.valid) {
    throw new Error(`"${plate}" is not a valid Indian plate format (e.g. DL8CAF1234, UP16CT9021). Check and re-enter.`);
  }
  return parsed;
}
// 40 bits of entropy: ticket/reservation codes are lookup keys for quick pay.
const code = (prefix: string) =>
  `${prefix}-${randomHex(5).toUpperCase()}`;

async function getSetting(db: Db, key: string): Promise<string | null> {
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return row?.value ?? null;
}
async function setSetting(db: Db, key: string, value: string) {
  await db.insert(schema.settings).values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}
async function getTariff(db: Db, siteId = 1): Promise<Tariff> {
  const raw = (await getSetting(db, `tariff:${siteId}`)) ?? (await getSetting(db, "tariff"));
  if (!raw) return DEFAULT_TARIFF;
  let decoded: unknown;
  try { decoded = JSON.parse(raw); } catch { return DEFAULT_TARIFF; }
  const parsed = tariffSchema.safeParse(decoded);
  return parsed.success ? parsed.data : DEFAULT_TARIFF;
}

function computeFee(entryAt: number, exitAt: number, bayType: BayType, tariff: Tariff) {
  const minutes = Math.max(0, Math.round((exitAt - entryAt) / 60000));
  if (minutes <= tariff.graceMinutes) return { minutes, hours: 0, amount: 0 };
  const hours = Math.ceil(minutes / 60);
  let base = 0;
  let remaining = hours;
  while (remaining > 0) {
    const block = Math.min(24, remaining);
    const first = Math.min(block, tariff.firstHours);
    const rest = block - first;
    base += Math.min(tariff.dailyCap, first * tariff.firstRate + rest * tariff.nextRate);
    remaining -= block;
  }
  return { minutes, hours, amount: Math.round(base * TYPE_MULTIPLIER[bayType]) };
}

const DEFAULT_SITES = [
  { name: "ParkOS Mall — Saket", city: "New Delhi" },
  { name: "ParkOS Mall — Andheri", city: "Mumbai" },
];

const DEFAULT_LAYOUT: { floor: string; zones: { zone: string; counts: Partial<Record<BayType, number>> }[] }[] = [
  { floor: "Ground", zones: [
    { zone: "A", counts: { premium: 6, accessible: 4, ev: 6, standard: 14 } },
    { zone: "B", counts: { compact: 12, standard: 16 } },
  ]},
  { floor: "Basement 1", zones: [
    { zone: "A", counts: { standard: 20, compact: 10, ev: 4 } },
    { zone: "B", counts: { standard: 18, premium: 4, accessible: 2 } },
  ]},
  { floor: "Basement 2", zones: [
    { zone: "A", counts: { standard: 22, compact: 12 } },
    { zone: "B", counts: { standard: 20, ev: 4 } },
  ]},
];

// First run creates the default sites and bay layouts only. No user accounts
// are created here: the first admin account is set up through setupAdmin.
async function initialiseSites(db: Db) {
  // Atomic claim so two concurrent first requests cannot both seed sites/bays.
  const claim = await db.insert(schema.settings)
    .values({ key: "seeded", value: "initialising" })
    .onConflictDoNothing().returning();
  if (claim.length === 0) return;
  const now = Date.now();
  const siteIds: number[] = [];
  for (const site of DEFAULT_SITES) {
    const [row] = await db.insert(schema.sites).values({ ...site, createdAt: now }).returning();
    if (row) siteIds.push(row.id);
  }
  await setSetting(db, "quote_secret", randomHex(24));
  for (let idx = 0; idx < siteIds.length; idx++) {
    const siteId = siteIds[idx] ?? 1;
    await setSetting(db, `tariff:${siteId}`, JSON.stringify(DEFAULT_TARIFF));
    const layout = idx === 0 ? DEFAULT_LAYOUT : DEFAULT_LAYOUT.slice(0, 2);
    const bayRows: { siteId: number; code: string; floor: string; zone: string; type: BayType }[] = [];
    for (const f of layout) {
      const floorCode = f.floor === "Ground" ? "G" : f.floor.replace("Basement ", "B");
      for (const z of f.zones) {
        let n = 0;
        for (const [type, count] of Object.entries(z.counts) as [BayType, number][]) {
          for (let i = 0; i < count; i++) {
            n += 1;
            bayRows.push({ siteId, code: `${floorCode}-${z.zone}${String(n).padStart(2, "0")}`, floor: f.floor, zone: z.zone, type });
          }
        }
      }
    }
    for (let i = 0; i < bayRows.length; i += 40) {
      await db.insert(schema.bays).values(bayRows.slice(i, i + 40));
    }
    await db.insert(schema.auditLog).values({
      siteId, actorName: "System", action: "site.created",
      detail: "Site created", at: now,
    });
  }
  await setSetting(db, "seeded", "1");
}

async function audit(db: Db, siteId: number, actor: { id: number; name: string } | null,
  action: string, detail: string) {
  await db.insert(schema.auditLog).values({
    siteId, actorId: actor?.id ?? null, actorName: actor?.name ?? "Quick pay",
    action, detail, at: Date.now(),
  });
}

async function effectiveSite(db: Db, user: typeof schema.users.$inferSelect, requested?: number) {
  const sites = await db.select().from(schema.sites).orderBy(asc(schema.sites.id));
  if (user.role === "admin") {
    if (requested !== undefined) {
      const site = sites.find((x) => x.id === requested);
      if (!site) throw new Error("Site not found.");
      return site;
    }
    const first = sites[0];
    if (!first) throw new Error("No site is configured yet.");
    return first;
  }
  // Non-admin accounts are pinned to their assigned site; never fall back to
  // another site, which would silently grant cross-site access.
  const own = sites.find((x) => x.id === user.siteId);
  if (!own) throw new Error("This account is not assigned to a site. Contact the admin.");
  return own;
}
async function requireSite(db: Db, siteId: number) {
  const [site] = await db.select().from(schema.sites).where(eq(schema.sites.id, siteId));
  if (!site) throw new Error("Site not found.");
  return site;
}
async function firstSiteId(db: Db): Promise<number> {
  const [site] = await db.select().from(schema.sites).orderBy(asc(schema.sites.id)).limit(1);
  if (!site) throw new Error("No site is configured yet.");
  return site.id;
}

async function requireUser(db: Db, token: string, opts?: { allowPasswordChange?: boolean }) {
  const [session] = await db.select().from(schema.authSessions)
    .where(eq(schema.authSessions.tokenHash, sha(token)));
  if (!session || session.expiresAt < Date.now()) throw new Error("Session expired. Sign in again.");
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, session.userId));
  if (!user || user.active !== 1) throw new Error("Account is not active.");
  if (user.mustChangePassword === 1 && !opts?.allowPasswordChange) {
    throw new Error("Set a new password before continuing.");
  }
  return user;
}
function requireRole(user: { role: Role }, roles: Role[]) {
  if (!roles.includes(user.role)) throw new Error("You do not have access to this action.");
}
async function issueToken(db: Db, userId: number) {
  const token = randomHex(32);
  await db.insert(schema.authSessions).values({
    tokenHash: sha(token), userId, expiresAt: Date.now() + 7 * 86400000, createdAt: Date.now(),
  });
  return token;
}
const publicUser = (u: typeof schema.users.$inferSelect, siteName = "") =>
  ({ id: u.id, name: u.name, email: u.email, role: u.role, siteId: u.siteId, siteName });
async function withSiteName(db: Db, u: typeof schema.users.$inferSelect) {
  if (!u.siteId) return publicUser(u, "All sites");
  const [site] = await db.select().from(schema.sites).where(eq(schema.sites.id, u.siteId));
  return publicUser(u, site?.name ?? "");
}

async function expireReservations(db: Db) {
  const now = Date.now();
  const booked = await db.select().from(schema.reservations)
    .where(eq(schema.reservations.status, "booked"));
  for (const r of booked) {
    if (now > r.arriveAt + 30 * 60000) {
      await db.update(schema.reservations).set({ status: "expired" })
        .where(eq(schema.reservations.id, r.id));
    }
  }
}

async function allocateBay(db: Db, vehicleType: string, siteId: number, forReservationAt?: number) {
  const now = Date.now();
  const [allBays, active, booked] = await Promise.all([
    db.select().from(schema.bays).where(eq(schema.bays.siteId, siteId)).orderBy(asc(schema.bays.id)),
    db.select().from(schema.parkingSessions).where(and(eq(schema.parkingSessions.status, "active"), eq(schema.parkingSessions.siteId, siteId))),
    db.select().from(schema.reservations).where(and(eq(schema.reservations.status, "booked"), eq(schema.reservations.siteId, siteId))),
  ]);
  const occupied = new Set(active.map((s) => s.bayId));
  const held = new Set<number>();
  for (const r of booked) {
    if (forReservationAt) {
      // A bay conflicts if another hold window overlaps this arrival window.
      if (Math.abs(r.arriveAt - forReservationAt) < 90 * 60000) held.add(r.bayId);
    } else if (r.arriveAt - 60 * 60000 <= now && now <= r.arriveAt + 30 * 60000) {
      held.add(r.bayId);
    }
  }
  for (const type of PREFERRED[vehicleType] ?? ["standard"]) {
    const bay = allBays.find((b) => b.type === type && b.blocked === 0 && !occupied.has(b.id) && !held.has(b.id));
    if (bay) return bay;
  }
  return null;
}

async function quoteSecret(db: Db): Promise<string> {
  const existing = await getSetting(db, "quote_secret");
  if (existing) return existing;
  const secret = randomHex(24);
  await setSetting(db, "quote_secret", secret);
  return secret;
}
// Keyed double-hash MAC over the quote fields (secret never leaves the server).
function quoteSignature(secret: string, ticketCode: string, amount: number, expiresAt: number) {
  return sha(`${secret}|${sha(`${secret}|${ticketCode}|${amount}|${expiresAt}`)}`);
}
async function quoteFor(db: Db, ticketCode: string, amount: number) {
  const secret = await quoteSecret(db);
  const expiresAt = Date.now() + 10 * 60000;
  return { amount, expiresAt, signature: quoteSignature(secret, ticketCode, amount, expiresAt) };
}
async function verifyQuote(db: Db, ticketCode: string, amount: number, expiresAt: number, signature: string) {
  const secret = await quoteSecret(db);
  if (expiresAt < Date.now()) throw new Error("Quote expired. Refresh the amount and try again.");
  if (!constantTimeEqual(quoteSignature(secret, ticketCode, amount, expiresAt), signature)) {
    throw new Error("Quote could not be verified. Refresh the amount and try again.");
  }
}

const userSchema = z.object({ id: z.number(), name: z.string(), email: z.string(), role: roleEnum, siteId: z.number().nullable(), siteName: z.string() });
const sessionSchema = z.object({
  id: z.number(), ticketCode: z.string(), plate: z.string(), vehicleType: z.string(),
  make: z.string(), model: z.string(), color: z.string(), bayCode: z.string(),
  floor: z.string(), bayType: bayTypeEnum, entryAt: z.number(), exitAt: z.number().nullable(),
  status: z.string(), amount: z.number().nullable(), paymentMethod: z.string().nullable(),
  customerId: z.number().nullable(), siteId: z.number(), overstay: z.boolean(), hoursParked: z.number(),
});
const OVERSTAY_HOURS = 12;

export const Actions = {
  bootstrap: defineAction({
    description: "Returns the list of malls for the customer sign-up form.",
    request: z.object({}),
    response: z.object({
      sites: z.array(z.object({ id: z.number(), name: z.string(), city: z.string() })),
      needsSetup: z.boolean(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      const sites = await db.select().from(schema.sites).orderBy(asc(schema.sites.id));
      const users = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
      return {
        sites: sites.map((x) => ({ id: x.id, name: x.name, city: x.city })),
        needsSetup: users.length === 0,
      };
    },
  }),

  setupAdmin: defineAction({
    description: "Creates the first admin account on a fresh installation and signs them in.",
    request: z.object({
      name: z.string().trim().min(2).max(80), email: emailField, password: passwordField,
    }),
    response: z.object({ token: z.string(), user: userSchema, mustChangePassword: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      const existing = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
      if (existing.length > 0) throw new Error("This installation is already set up. Sign in instead.");
      assertPasswordAllowed(args.password, args.email);
      const salt = randomHex(16);
      let user: typeof schema.users.$inferSelect | undefined;
      try {
        [user] = await db.insert(schema.users).values({
          name: args.name, email: args.email, salt,
          passHash: await hashPassword(args.password, salt), role: "admin",
          siteId: null, active: 1, createdAt: Date.now(),
        }).returning();
      } catch {
        throw new Error("This installation is already set up. Sign in instead.");
      }
      if (!user) throw new Error("Could not create the admin account.");
      ctx.invalidateQueries();
      return { token: await issueToken(db, user.id), user: await withSiteName(db, user), mustChangePassword: false };
    },
  }),

  login: defineAction({
    description: "Signs a user in with email and password.",
    request: z.object({ email: emailField, password: z.string().min(1).max(72) }),
    response: z.object({ token: z.string(), user: userSchema, mustChangePassword: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      const since = Date.now() - 10 * 60000;
      const attempts = await db.select().from(schema.loginAttempts)
        .where(and(eq(schema.loginAttempts.email, args.email), gt(schema.loginAttempts.at, since)))
        .orderBy(desc(schema.loginAttempts.at));
      // Only consecutive failures since the last success count toward lockout.
      let consecutiveFails = 0;
      for (const a of attempts) {
        if (a.success === 1) break;
        consecutiveFails += 1;
      }
      if (consecutiveFails >= 8) {
        throw new Error("Too many failed attempts for this email. Wait 10 minutes and try again.");
      }
      // Opportunistic cleanup so attempt/session tables cannot grow forever.
      await db.delete(schema.loginAttempts).where(lt(schema.loginAttempts.at, Date.now() - 86400000));
      await db.delete(schema.authSessions).where(lt(schema.authSessions.expiresAt, Date.now()));
      const [user] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      // Always run a full password verification (against a dummy hash when the
      // email is unknown) and return one generic error, so neither the message
      // nor the timing reveals whether an account exists.
      const verified = user
        ? await verifyPassword(args.password, user.salt, user.passHash)
        : await verifyPassword(args.password, DUMMY_SALT, DUMMY_HASH);
      const ok = !!user && user.active === 1 && verified;
      await db.insert(schema.loginAttempts).values({ email: args.email, success: ok ? 1 : 0, at: Date.now() });
      if (!ok || !user) {
        throw new Error("Email or password is incorrect. Check the email spelling, capital letters and symbols — tap the eye icon to see what you typed.");
      }
      // A successful sign-in clears the failure history for this email.
      await db.delete(schema.loginAttempts).where(eq(schema.loginAttempts.email, args.email));
      // Transparently upgrade legacy password hashes to PBKDF2.
      if (!user.passHash.startsWith("pbkdf2$")) {
        const salt = randomHex(16);
        await db.update(schema.users)
          .set({ salt, passHash: await hashPassword(args.password, salt) })
          .where(eq(schema.users.id, user.id));
      }
      await audit(db, user.siteId ?? await firstSiteId(db), user, "auth.login", `${user.role} signed in`);
      return {
        token: await issueToken(db, user.id), user: await withSiteName(db, user),
        mustChangePassword: user.mustChangePassword === 1,
      };
    },
  }),

  signupCustomer: defineAction({
    description: "Creates a customer account with email and password and signs them in.",
    request: z.object({ name: z.string().trim().min(2).max(80), email: emailField, password: passwordField, siteId: z.number().int().positive().optional() }),
    response: z.object({ token: z.string(), user: userSchema, mustChangePassword: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      if (existing) throw new Error("An account with this email already exists. Sign in instead.");
      assertPasswordAllowed(args.password, args.email);
      const siteId = args.siteId !== undefined
        ? (await requireSite(db, args.siteId)).id : await firstSiteId(db);
      const salt = randomHex(16);
      const [user] = await db.insert(schema.users).values({
        name: args.name, email: args.email, salt,
        passHash: await hashPassword(args.password, salt), role: "customer",
        siteId, active: 1, createdAt: Date.now(),
      }).returning();
      if (!user) throw new Error("Could not create the account.");
      ctx.invalidateQueries();
      return { token: await issueToken(db, user.id), user: await withSiteName(db, user), mustChangePassword: false };
    },
  }),

  changePassword: defineAction({
    description: "Changes the signed-in user's password; required before continuing when the account is flagged.",
    request: z.object({
      token: tokenField,
      currentPassword: z.string().min(1).max(72),
      newPassword: passwordField,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token, { allowPasswordChange: true });
      // Throttle current-password guesses separately from sign-in attempts.
      const throttleKey = `pwchange:${user.email}`;
      const recent = await db.select().from(schema.loginAttempts)
        .where(and(eq(schema.loginAttempts.email, throttleKey),
          gt(schema.loginAttempts.at, Date.now() - 10 * 60000)))
        .orderBy(desc(schema.loginAttempts.at));
      let fails = 0;
      for (const a of recent) { if (a.success === 1) break; fails += 1; }
      if (fails >= 8) throw new Error("Too many attempts. Wait 10 minutes and try again.");
      if (!(await verifyPassword(args.currentPassword, user.salt, user.passHash))) {
        await db.insert(schema.loginAttempts)
          .values({ email: throttleKey, success: 0, at: Date.now() });
        throw new Error("Current password does not match our records.");
      }
      if (args.newPassword === args.currentPassword) {
        throw new Error("Choose a new password that is different from the current one.");
      }
      assertPasswordAllowed(args.newPassword, user.email);
      await db.delete(schema.loginAttempts).where(eq(schema.loginAttempts.email, throttleKey));
      const salt = randomHex(16);
      await db.update(schema.users).set({
        salt, passHash: await hashPassword(args.newPassword, salt), mustChangePassword: 0,
      }).where(eq(schema.users.id, user.id));
      await audit(db, user.siteId ?? await firstSiteId(db), user,
        "auth.password_changed", `${user.role} changed their password`);
      // Revoke every other session so the old password cannot keep anyone signed in.
      const sessions = await db.select().from(schema.authSessions)
        .where(eq(schema.authSessions.userId, user.id));
      for (const s of sessions) {
        if (s.tokenHash !== sha(args.token)) {
          await db.delete(schema.authSessions).where(eq(schema.authSessions.id, s.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  logout: defineAction({
    description: "Ends the current session.",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.authSessions).where(eq(schema.authSessions.tokenHash, sha(args.token)));
      return { ok: true };
    },
  }),

  getState: defineAction({
    description: "Returns role-scoped live state: slot map, sessions, reservations, valet queue, staff and insights.",
    request: z.object({ token: tokenField, siteId: z.number().int().positive().optional() }),
    response: z.object({
      user: userSchema, mallName: z.string(), tariff: tariffSchema, upiVpa: z.string(),
      sites: z.array(z.object({ id: z.number(), name: z.string(), city: z.string() })),
      currentSite: z.object({ id: z.number(), name: z.string(), city: z.string() }),
      audit: z.array(z.object({
        id: z.number(), actorName: z.string(), action: z.string(), detail: z.string(), at: z.number(),
      })),
      bays: z.array(z.object({
        id: z.number(), code: z.string(), floor: z.string(), zone: z.string(), type: bayTypeEnum,
        status: z.enum(["free", "occupied", "reserved", "blocked"]),
        plate: z.string().nullable(), ticketCode: z.string().nullable(), entryAt: z.number().nullable(),
      })),
      sessions: z.array(sessionSchema),
      history: z.array(sessionSchema),
      reservations: z.array(z.object({
        id: z.number(), code: z.string(), plate: z.string(), vehicleType: z.string(),
        bayCode: z.string(), floor: z.string(), arriveAt: z.number(), status: z.string(),
        customerName: z.string(),
      })),
      valet: z.array(z.object({
        id: z.number(), plate: z.string(), note: z.string(), status: z.string(),
        bayCode: z.string(), customerName: z.string(), valetName: z.string().nullable(),
        createdAt: z.number(), mine: z.boolean(),
      })),
      staff: z.array(z.object({
        id: z.number(), name: z.string(), email: z.string(), role: roleEnum, active: z.boolean(),
        siteId: z.number().nullable(),
      })),
      insights: z.object({
        revenueToday: z.number(), revenueWeek: z.number(), carsToday: z.number(),
        avgStayMinutes: z.number(),
        revenueByDay: z.array(z.object({ label: z.string(), amount: z.number(), cars: z.number() })),
        forecast: z.array(z.object({ label: z.string(), occupancyPct: z.number() })),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      const user = await requireUser(db, args.token);
      await expireReservations(db);
      const now = Date.now();
      const site = await effectiveSite(db, user, args.siteId);
      const allSites = await db.select().from(schema.sites).orderBy(asc(schema.sites.id));
      const [allBays, allSessions, allReservations, allValet, allUsers, tariff, auditRows] = await Promise.all([
        db.select().from(schema.bays).where(eq(schema.bays.siteId, site.id)).orderBy(asc(schema.bays.id)),
        db.select().from(schema.parkingSessions).where(eq(schema.parkingSessions.siteId, site.id)).orderBy(desc(schema.parkingSessions.entryAt)),
        db.select().from(schema.reservations).where(eq(schema.reservations.siteId, site.id)).orderBy(asc(schema.reservations.arriveAt)),
        db.select().from(schema.valetRequests).where(eq(schema.valetRequests.siteId, site.id)).orderBy(desc(schema.valetRequests.createdAt)),
        db.select().from(schema.users).orderBy(asc(schema.users.id)),
        getTariff(db, site.id),
        db.select().from(schema.auditLog).where(eq(schema.auditLog.siteId, site.id))
          .orderBy(desc(schema.auditLog.at)).limit(60),
      ]);
      const bayById = new Map(allBays.map((b) => [b.id, b]));
      const userById = new Map(allUsers.map((u) => [u.id, u]));
      const staffRole = user.role !== "customer";
      const active = allSessions.filter((s) => s.status === "active");
      const activeByBay = new Map(active.map((s) => [s.bayId, s]));
      const heldBays = new Set(allReservations
        .filter((r) => r.status === "booked" && r.arriveAt - 30 * 60000 <= now && now <= r.arriveAt + 30 * 60000)
        .map((r) => r.bayId));
      const toSession = (s: typeof schema.parkingSessions.$inferSelect) => {
        const bay = bayById.get(s.bayId);
        return {
          id: s.id, ticketCode: s.ticketCode, plate: s.plate, vehicleType: s.vehicleType,
          make: s.make, model: s.model, color: s.color, bayCode: bay?.code ?? "—",
          floor: bay?.floor ?? "—", bayType: bay?.type ?? ("standard" as BayType),
          entryAt: s.entryAt, exitAt: s.exitAt, status: s.status, amount: s.amount,
          paymentMethod: s.paymentMethod, customerId: s.customerId, siteId: s.siteId,
          hoursParked: Math.round(((s.exitAt ?? now) - s.entryAt) / 360000) / 10,
          overstay: s.status === "active" && now - s.entryAt > OVERSTAY_HOURS * 3600000,
        };
      };
      const visibleSessions = staffRole ? active : active.filter((s) => s.customerId === user.id);
      const completed = allSessions.filter((s) => s.status === "completed");
      const visibleHistory = (user.role === "admin" || user.role === "manager" ? completed
        : user.role === "customer" ? completed.filter((s) => s.customerId === user.id) : []).slice(0, 40);
      const visibleReservations = allReservations.filter((r) =>
        (staffRole || r.customerId === user.id) && r.status !== "expired" && r.arriveAt > now - 86400000);
      const visibleValet = allValet.filter((v) =>
        (staffRole || v.customerId === user.id) && v.status !== "delivered" && v.status !== "cancelled"
        || (user.role === "customer" && v.customerId === user.id && now - v.updatedAt < 86400000));
      const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
      const paidToday = completed.filter((s) => (s.paidAt ?? 0) >= dayStart.getTime());
      const revenueByDay = Array.from({ length: 7 }, (_, i) => {
        const start = dayStart.getTime() - (6 - i) * 86400000;
        const rows = completed.filter((s) => (s.paidAt ?? 0) >= start && (s.paidAt ?? 0) < start + 86400000);
        return {
          label: new Date(start).toLocaleDateString("en-IN", { weekday: "short" }),
          amount: rows.reduce((sum, s) => sum + (s.amount ?? 0), 0), cars: rows.length,
        };
      });
      const stays = completed.filter((s) => s.exitAt).map((s) => ((s.exitAt ?? s.entryAt) - s.entryAt) / 60000);
      const currentPct = allBays.length ? Math.round((active.length / allBays.length) * 100) : 0;
      // Heuristic forecast: today's occupancy carried forward with the last 7 days'
      // entry rhythm by hour. Labelled as an estimate in the UI.
      const forecast = Array.from({ length: 6 }, (_, i) => {
        const at = new Date(now + (i + 1) * 3600000);
        const hour = at.getHours();
        const historical = allSessions.filter((s) => new Date(s.entryAt).getHours() === hour).length;
        const exits = completed.filter((s) => s.exitAt && new Date(s.exitAt).getHours() === hour).length;
        const delta = Math.max(-18, Math.min(22, (historical - exits) * 2));
        return {
          label: at.toLocaleTimeString("en-IN", { hour: "numeric" }),
          occupancyPct: Math.max(2, Math.min(98, currentPct + delta + i * 2)),
        };
      });
      return {
        user: await withSiteName(db, user),
        mallName: site.name,
        tariff,
        upiVpa: user.role === "admin" || user.role === "manager"
          ? ((await getSetting(db, `upi_vpa:${site.id}`)) ?? "") : "",
        sites: (user.role === "admin" ? allSites : allSites.filter((x) => x.id === site.id))
          .map((x) => ({ id: x.id, name: x.name, city: x.city })),
        currentSite: { id: site.id, name: site.name, city: site.city },
        audit: user.role === "admin"
          ? auditRows.filter((a) => a.action !== "site.seeded")
            .map((a) => ({ id: a.id, actorName: a.actorName, action: a.action, detail: a.detail, at: a.at }))
          : [],
        bays: allBays.map((b) => {
          const session = activeByBay.get(b.id);
          const status = b.blocked === 1 ? "blocked" as const
            : session ? "occupied" as const
            : heldBays.has(b.id) ? "reserved" as const : "free" as const;
          const showPlate = !!session && (staffRole || session.customerId === user.id);
          return {
            id: b.id, code: b.code, floor: b.floor, zone: b.zone, type: b.type, status,
            plate: showPlate ? session.plate : null,
            ticketCode: showPlate ? session.ticketCode : null,
            entryAt: showPlate ? session.entryAt : null,
          };
        }),
        sessions: visibleSessions.map(toSession),
        history: visibleHistory.map(toSession),
        reservations: visibleReservations.map((r) => ({
          id: r.id, code: r.code, plate: r.plate, vehicleType: r.vehicleType,
          bayCode: bayById.get(r.bayId)?.code ?? "—", floor: bayById.get(r.bayId)?.floor ?? "—",
          arriveAt: r.arriveAt, status: r.status,
          customerName: userById.get(r.customerId)?.name ?? "Customer",
        })),
        valet: visibleValet.slice(0, 40).map((v) => ({
          id: v.id, plate: v.plate, note: v.note, status: v.status, bayCode: v.bayCode,
          customerName: userById.get(v.customerId)?.name ?? "Customer",
          valetName: v.valetId ? (userById.get(v.valetId)?.name ?? null) : null,
          createdAt: v.createdAt, mine: v.customerId === user.id,
        })),
        staff: user.role === "admin" || user.role === "manager"
          ? allUsers.filter((u) => u.role !== "customer" &&
              (user.role === "admin" || u.siteId === site.id)).map((u) => ({
              id: u.id, name: u.name, email: u.email, role: u.role, active: u.active === 1,
              siteId: u.siteId,
            }))
          : [],
        insights: user.role === "admin" || user.role === "manager" ? {
          revenueToday: paidToday.reduce((sum, s) => sum + (s.amount ?? 0), 0),
          revenueWeek: revenueByDay.reduce((sum, d) => sum + d.amount, 0),
          carsToday: allSessions.filter((s) => s.entryAt >= dayStart.getTime()).length,
          avgStayMinutes: stays.length ? Math.round(stays.reduce((a, b) => a + b, 0) / stays.length) : 0,
          revenueByDay, forecast,
        } : {
          revenueToday: 0, revenueWeek: 0, carsToday: 0, avgStayMinutes: 0,
          revenueByDay: [], forecast: [],
        },
      };
    },
  }),

  scanPlate: defineAction({
    description: "Reads a plate photo with vision assist and returns editable plate and vehicle fields.",
    request: z.object({
      token: tokenField,
      image: z.object({ dataBase64: z.string().min(100).max(8_000_000), mimeType: z.string() }),
    }),
    response: z.object({
      plate: z.string(), make: z.string(), model: z.string(), color: z.string(), confidence: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager", "valet"]);
      if (args.image.mimeType !== "image/jpeg" && args.image.mimeType !== "image/png") {
        throw new Error("Use a JPEG or PNG photo of the plate.");
      }
      // Verify the file signature matches the claimed type (JPEG starts
      // FF D8 FF, PNG starts 89 50 4E 47) instead of trusting the label.
      const magicOk = args.image.mimeType === "image/jpeg"
        ? args.image.dataBase64.startsWith("/9j/")
        : args.image.dataBase64.startsWith("iVBORw0KGgo");
      if (!magicOk) throw new Error("Use a JPEG or PNG photo of the plate.");
      const result = await ctx.inference.complete(
        "Read the vehicle number plate in this photo. Return the plate characters exactly as shown, " +
        "plus the vehicle make, model and colour if visible, and your confidence as high, medium or low. " +
        "Use empty strings for anything not visible.",
        {
          schema: z.object({
            plate: z.string(), make: z.string(), model: z.string(),
            color: z.string(), confidence: z.string(),
          }),
          images: [{ dataBase64: args.image.dataBase64, mimeType: args.image.mimeType, filename: "plate" }],
        },
      );
      return { ...result, plate: normalizePlate(result.plate) };
    },
  }),

  gateEntry: defineAction({
    description: "Checks a vehicle in at the gate, auto-allocates a matching bay and issues a ticket.",
    request: z.object({
      token: tokenField, plate: plateField, vehicleType: vehicleEnum,
      make: z.string().trim().max(40).default(""), model: z.string().trim().max(40).default(""),
      color: z.string().trim().max(30).default(""),
      reservationCode: z.string().trim().max(20).default(""),
      siteId: z.number().int().positive().optional(),
    }),
    response: z.object({ ticket: sessionSchema, plateState: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager", "valet"]);
      await expireReservations(db);
      const site = await effectiveSite(db, user, args.siteId);
      const plate = normalizePlate(args.plate);
      const parsed = assertPlate(plate);
      const [already] = await db.select().from(schema.parkingSessions)
        .where(and(eq(schema.parkingSessions.plate, plate), eq(schema.parkingSessions.status, "active"),
          eq(schema.parkingSessions.siteId, site.id)));
      if (already) throw new Error(`Plate ${plate} is already parked inside.`);
      let bay: typeof schema.bays.$inferSelect | null = null;
      let customerId: number | null = null;
      let reservation: typeof schema.reservations.$inferSelect | undefined;
      if (args.reservationCode) {
        [reservation] = await db.select().from(schema.reservations)
          .where(and(eq(schema.reservations.code, args.reservationCode.toUpperCase()),
            eq(schema.reservations.siteId, site.id)));
        if (!reservation || reservation.status !== "booked") throw new Error("Reservation not found or no longer active.");
        if (reservation.plate !== plate) {
          throw new Error("This reservation is for a different plate. Check the plate and code.");
        }
        const [heldBay] = await db.select().from(schema.bays).where(eq(schema.bays.id, reservation.bayId));
        bay = heldBay ?? null;
        customerId = reservation.customerId;
      } else {
        const [byPlate] = await db.select().from(schema.reservations)
          .where(and(eq(schema.reservations.plate, plate), eq(schema.reservations.status, "booked"),
            eq(schema.reservations.siteId, site.id)));
        if (byPlate && byPlate.arriveAt - 30 * 60000 <= Date.now()) {
          reservation = byPlate;
          const [heldBay] = await db.select().from(schema.bays).where(eq(schema.bays.id, byPlate.bayId));
          bay = heldBay ?? null;
          customerId = byPlate.customerId;
        }
      }
      if (!bay) bay = await allocateBay(db, args.vehicleType, site.id);
      if (!bay) throw new Error("No matching bay is free right now.");
      if (bay.blocked === 1) throw new Error(`Bay ${bay.code} is blocked for maintenance.`);
      const [bayTaken] = await db.select().from(schema.parkingSessions)
        .where(and(eq(schema.parkingSessions.bayId, bay.id),
          eq(schema.parkingSessions.status, "active")));
      if (bayTaken) throw new Error(`Bay ${bay.code} is already occupied. Try check-in again.`);
      let created: typeof schema.parkingSessions.$inferSelect | undefined;
      try {
        [created] = await db.insert(schema.parkingSessions).values({
          siteId: site.id,
          ticketCode: code("PK"), plate, vehicleType: args.vehicleType, make: args.make,
          model: args.model, color: args.color, bayId: bay.id, customerId,
          entryAt: Date.now(), status: "active", createdBy: user.id,
        }).returning();
      } catch {
        // Unique active-plate / active-bay indexes caught a concurrent entry.
        throw new Error("That plate or bay was just taken by another check-in. Refresh and retry.");
      }
      if (!created) throw new Error("Could not issue the ticket.");
      if (reservation) {
        await db.update(schema.reservations).set({ status: "checked_in" })
          .where(eq(schema.reservations.id, reservation.id));
      }
      await audit(db, site.id, user, "gate.entry",
        `${plate} (${parsed.state}) checked in to ${bay.code}, ticket ${created.ticketCode}`);
      ctx.invalidateQueries();
      return { plateState: parsed.state, ticket: {
        id: created.id, ticketCode: created.ticketCode, plate: created.plate,
        vehicleType: created.vehicleType, make: created.make, model: created.model,
        color: created.color, bayCode: bay.code, floor: bay.floor, bayType: bay.type,
        entryAt: created.entryAt, exitAt: null, status: created.status, amount: null,
        paymentMethod: null, customerId: created.customerId, siteId: site.id,
        overstay: false, hoursParked: 0,
      } };
    },
  }),

  exitQuote: defineAction({
    description: "Returns a signed exit quote for an active ticket or plate (staff).",
    request: z.object({ token: tokenField, query: z.string().trim().min(3).max(20), lostTicket: z.boolean().default(false) }),
    response: z.object({
      ticket: sessionSchema, minutes: z.number(), hours: z.number(),
      amount: z.number(), expiresAt: z.number(), signature: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager", "valet"]);
      const site = await effectiveSite(db, user);
      return quoteResponse(db, args.query, args.lostTicket, user.role === "admin" ? undefined : site.id);
    },
  }),

  quickPayLookup: defineAction({
    description: "Public quick-pay lookup by plate or ticket code, returning a signed amount due.",
    request: z.object({ query: z.string().trim().min(3).max(20), lostTicket: z.boolean().default(false) }),
    response: z.object({
      ticketCode: z.string(), plateMasked: z.string(), bayCode: z.string(), floor: z.string(),
      entryAt: z.number(), minutes: z.number(), hours: z.number(),
      amount: z.number(), expiresAt: z.number(), signature: z.string(), upiVpa: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      // Rate-limit probing of any single plate/ticket (30 lookups / 10 min).
      const throttleKey = `quickpay:${args.query.trim().toUpperCase()}`;
      const recent = await db.select().from(schema.loginAttempts)
        .where(and(eq(schema.loginAttempts.email, throttleKey),
          gt(schema.loginAttempts.at, Date.now() - 10 * 60000)));
      if (recent.length >= 30) {
        throw new Error("Too many lookups for this plate. Wait a few minutes and try again.");
      }
      await db.insert(schema.loginAttempts)
        .values({ email: throttleKey, success: 1, at: Date.now() });
      const q = await quoteResponse(db, args.query, args.lostTicket);
      const plate = q.ticket.plate;
      return {
        ticketCode: q.ticket.ticketCode,
        plateMasked: plate.length > 4 ? `${plate.slice(0, 2)}••${plate.slice(-4)}` : plate,
        bayCode: q.ticket.bayCode, floor: q.ticket.floor, entryAt: q.ticket.entryAt,
        minutes: q.minutes, hours: q.hours, amount: q.amount,
        expiresAt: q.expiresAt, signature: q.signature,
        upiVpa: (await getSetting(db, `upi_vpa:${q.ticket.siteId}`)) ?? "",
      };
    },
  }),

  recordPaymentAndExit: defineAction({
    description: "Records a payment against a signed quote and completes the exit. Works for staff and public quick pay.",
    request: z.object({
      token: tokenField.optional(), ticketCode: z.string().trim().min(3).max(20),
      amount: z.number().int().min(0).max(100000), expiresAt: z.number(), signature: z.string().max(100),
      method: z.enum(["UPI", "Card", "Cash"]),
    }),
    response: z.object({ ok: z.literal(true), reference: z.string(), amount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      let recordedBy: number | null = null;
      let actorUser: typeof schema.users.$inferSelect | null = null;
      if (args.token) {
        actorUser = await requireUser(db, args.token);
        recordedBy = actorUser.id;
      }
      await verifyQuote(db, args.ticketCode.toUpperCase(), args.amount, args.expiresAt, args.signature);
      const [session] = await db.select().from(schema.parkingSessions)
        .where(and(
          eq(schema.parkingSessions.ticketCode, args.ticketCode.toUpperCase()),
          eq(schema.parkingSessions.status, "active"),
        ));
      if (!session) throw new Error("This ticket is not active. It may already be paid.");
      if (actorUser) {
        // Signed-in users: staff act only at their own site (admin anywhere);
        // customers can only complete their own linked session. The public
        // quick-pay path (no token) is plate/ticket based by design.
        if (actorUser.role === "customer" && session.customerId !== actorUser.id) {
          throw new Error("This ticket is not linked to your account. Use quick pay without signing in, or ask the gate staff.");
        }
        if ((actorUser.role === "manager" || actorUser.role === "valet") &&
            session.siteId !== actorUser.siteId) {
          throw new Error("This ticket belongs to another site.");
        }
      }
      const now = Date.now();
      const reference = code("PAY");
      const [payment] = await db.insert(schema.payments).values({
        siteId: session.siteId,
        sessionId: session.id, amount: args.amount, method: args.method,
        reference, recordedBy, createdAt: now,
      }).returning();
      // Conditional completion: if a concurrent payment already closed this
      // session, roll back our payment row instead of double-charging.
      const completed = await db.update(schema.parkingSessions).set({
        status: "completed", exitAt: now, amount: args.amount,
        paymentMethod: args.method, paidAt: now,
      }).where(and(eq(schema.parkingSessions.id, session.id),
        eq(schema.parkingSessions.status, "active"))).returning();
      if (completed.length === 0) {
        if (payment) await db.delete(schema.payments).where(eq(schema.payments.id, payment.id));
        throw new Error("This ticket is not active. It may already be paid.");
      }
      const [actor] = recordedBy
        ? await db.select().from(schema.users).where(eq(schema.users.id, recordedBy))
        : [];
      await audit(db, session.siteId, actor ?? null, "gate.exit",
        `${session.plate} exited, paid Rs ${args.amount} by ${args.method} (${reference})`);
      ctx.invalidateQueries();
      return { ok: true as const, reference, amount: args.amount };
    },
  }),

  estimateFee: defineAction({
    description: "Estimates the parking fee for a planned stay length and bay type.",
    request: z.object({ hours: z.number().min(0.5).max(72), bayType: bayTypeEnum, siteId: z.number().int().positive().optional() }),
    response: z.object({ amount: z.number(), tariff: tariffSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await initialiseSites(db);
      if (args.siteId !== undefined) await requireSite(db, args.siteId);
      const tariff = await getTariff(db, args.siteId ?? await firstSiteId(db));
      const fee = computeFee(0, args.hours * 3600000, args.bayType, tariff);
      return { amount: fee.amount, tariff };
    },
  }),

  reserve: defineAction({
    description: "Books an advance reservation; the bay is held from 30 minutes before arrival.",
    request: z.object({
      token: tokenField, plate: plateField, vehicleType: vehicleEnum, arriveAt: z.number(),
      siteId: z.number().int().positive().optional(),
    }),
    response: z.object({ code: z.string(), bayCode: z.string(), floor: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["customer", "admin", "manager"]);
      const now = Date.now();
      if (args.arriveAt < now - 5 * 60000 || args.arriveAt > now + 7 * 86400000) {
        throw new Error("Choose an arrival time within the next 7 days.");
      }
      const site = await effectiveSite(db, user, args.siteId);
      const plate = normalizePlate(args.plate);
      assertPlate(plate);
      const myBooked = await db.select().from(schema.reservations)
        .where(and(eq(schema.reservations.customerId, user.id),
          eq(schema.reservations.status, "booked")));
      if (myBooked.length >= 3) {
        throw new Error("You already have 3 active reservations. Cancel one before booking another.");
      }
      if (myBooked.some((r) => r.plate === plate)) {
        throw new Error("This plate already has an active reservation.");
      }
      const bay = await allocateBay(db, args.vehicleType, site.id, args.arriveAt);
      if (!bay) throw new Error("No matching bay is available for that time.");
      const reservationCode = code("RSV");
      await db.insert(schema.reservations).values({
        siteId: site.id,
        code: reservationCode, customerId: user.id, plate, vehicleType: args.vehicleType,
        bayId: bay.id, arriveAt: args.arriveAt, status: "booked", createdAt: now,
      });
      await audit(db, site.id, user, "reservation.created",
        `${plate} reserved ${bay.code} (${reservationCode})`);
      ctx.invalidateQueries();
      return { code: reservationCode, bayCode: bay.code, floor: bay.floor };
    },
  }),

  cancelReservation: defineAction({
    description: "Cancels a booked reservation.",
    request: z.object({ token: tokenField, id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      const [row] = await db.select().from(schema.reservations)
        .where(eq(schema.reservations.id, args.id));
      if (!row || row.status !== "booked") throw new Error("Reservation is not active.");
      if (user.role === "customer" && row.customerId !== user.id) throw new Error("Not your reservation.");
      if (user.role === "valet") throw new Error("You do not have access to this action.");
      if (user.role === "manager" && row.siteId !== user.siteId) {
        throw new Error("This reservation belongs to another site.");
      }
      await db.update(schema.reservations).set({ status: "cancelled" })
        .where(eq(schema.reservations.id, args.id));
      await audit(db, row.siteId, user, "reservation.cancelled", `${row.plate} (${row.code})`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  valetRequest: defineAction({
    description: "Customer requests valet parking or retrieval for their vehicle.",
    request: z.object({
      token: tokenField, plate: plateField, note: z.string().trim().max(200).default(""),
      kind: z.enum(["park", "retrieve"]).default("park"),
    }),
    response: z.object({ id: z.number(), status: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["customer"]);
      const plate = normalizePlate(args.plate);
      assertPlate(plate);
      const now = Date.now();
      if (args.kind === "park") {
        const open = await db.select().from(schema.valetRequests)
          .where(and(eq(schema.valetRequests.customerId, user.id),
            eq(schema.valetRequests.plate, plate)));
        if (open.some((r) => ["requested", "accepted", "parked"].includes(r.status))) {
          throw new Error("A valet request for this plate is already open.");
        }
      }
      if (args.kind === "retrieve") {
        const [existing] = await db.select().from(schema.valetRequests)
          .where(and(
            eq(schema.valetRequests.customerId, user.id),
            eq(schema.valetRequests.plate, plate),
            eq(schema.valetRequests.status, "parked"),
          ));
        if (existing) {
          await db.update(schema.valetRequests)
            .set({ status: "retrieval_requested", updatedAt: now })
            .where(eq(schema.valetRequests.id, existing.id));
          ctx.invalidateQueries();
          return { id: existing.id, status: "retrieval_requested" };
        }
      }
      if (args.kind === "retrieve") {
        const [parkedInside] = await db.select().from(schema.parkingSessions)
          .where(and(eq(schema.parkingSessions.plate, plate),
            eq(schema.parkingSessions.status, "active"),
            eq(schema.parkingSessions.siteId, user.siteId ?? -1)));
        if (!parkedInside) {
          throw new Error("This plate is not parked inside right now, so there is nothing to retrieve.");
        }
      }
      const [row] = await db.insert(schema.valetRequests).values({
        siteId: user.siteId ?? await firstSiteId(db),
        customerId: user.id, plate, note: args.note,
        status: args.kind === "retrieve" ? "retrieval_requested" : "requested",
        createdAt: now, updatedAt: now,
      }).returning();
      if (!row) throw new Error("Could not send the valet request.");
      ctx.invalidateQueries();
      return { id: row.id, status: row.status };
    },
  }),

  valetUpdate: defineAction({
    description: "Valet or staff advances a valet request through its lifecycle.",
    request: z.object({
      token: tokenField, id: z.number().int().positive(),
      status: z.enum(["accepted", "parked", "delivered", "cancelled"]),
      bayCode: z.string().trim().max(20).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager", "valet"]);
      const [row] = await db.select().from(schema.valetRequests)
        .where(eq(schema.valetRequests.id, args.id));
      if (!row) throw new Error("Valet request not found.");
      if (user.role !== "admin" && row.siteId !== user.siteId) {
        throw new Error("This valet request belongs to another site.");
      }
      const transitions: Record<string, string[]> = {
        requested: ["accepted", "parked", "cancelled"],
        accepted: ["parked", "cancelled"],
        parked: ["cancelled"],
        retrieval_requested: ["delivered", "cancelled"],
        delivered: [], cancelled: [],
      };
      if (!(transitions[row.status] ?? []).includes(args.status)) {
        throw new Error(`A valet request that is "${row.status}" cannot move to "${args.status}".`);
      }
      if (args.bayCode) {
        const [bay] = await db.select().from(schema.bays)
          .where(and(eq(schema.bays.siteId, row.siteId),
            eq(schema.bays.code, args.bayCode.toUpperCase())));
        if (!bay) throw new Error(`Bay ${args.bayCode.toUpperCase()} does not exist at this site.`);
      }
      await db.update(schema.valetRequests).set({
        status: args.status, valetId: user.id,
        bayCode: args.bayCode ? args.bayCode.toUpperCase() : row.bayCode, updatedAt: Date.now(),
      }).where(eq(schema.valetRequests.id, args.id));
      await audit(db, row.siteId, user, "valet.update", `${row.plate} -> ${args.status}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createStaff: defineAction({
    description: "Admin or manager creates a staff account (manager or valet).",
    request: z.object({
      token: tokenField, name: z.string().trim().min(2).max(80), email: emailField,
      password: passwordField, role: z.enum(["manager", "valet"]),
      siteId: z.number().int().positive().optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager"]);
      if (user.role === "manager" && args.role !== "valet") {
        throw new Error("Managers can create valet accounts only.");
      }
      const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      if (existing) throw new Error("An account with this email already exists.");
      assertPasswordAllowed(args.password, args.email);
      const siteId = user.role === "admin"
        ? (args.siteId !== undefined ? (await requireSite(db, args.siteId)).id : await firstSiteId(db))
        : user.siteId;
      const salt = randomHex(16);
      const [row] = await db.insert(schema.users).values({
        name: args.name, email: args.email, salt,
        passHash: await hashPassword(args.password, salt), role: args.role,
        siteId, active: 1,
        // The creator knows this password, so the staff member must replace
        // it at first sign-in.
        mustChangePassword: 1, createdAt: Date.now(),
      }).returning();
      if (!row) throw new Error("Could not create the account.");
      await audit(db, row.siteId ?? await firstSiteId(db), user, "staff.created", `${args.role} ${args.email}`);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateStaff: defineAction({
    description: "Edits a staff account's name, active state or password.",
    request: z.object({
      token: tokenField, id: z.number().int().positive(),
      name: z.string().trim().min(2).max(80), active: z.boolean(),
      password: z.string().max(72).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager"]);
      const [target] = await db.select().from(schema.users).where(eq(schema.users.id, args.id));
      if (!target || target.role === "customer") throw new Error("Staff account not found.");
      if (user.role === "manager" && (target.role !== "valet" || target.siteId !== user.siteId)) {
        throw new Error("Managers can edit valet accounts at their own site only.");
      }
      if (target.id === user.id && !args.active) throw new Error("You cannot deactivate your own account.");
      const patch: Partial<typeof schema.users.$inferInsert> = {
        name: args.name, active: args.active ? 1 : 0,
      };
      if (args.password) {
        if (args.password.length < 8) throw new Error("Password must be at least 8 characters.");
        assertPasswordAllowed(args.password, target.email);
        patch.salt = randomHex(16);
        patch.passHash = await hashPassword(args.password, patch.salt);
        if (target.id !== user.id) patch.mustChangePassword = 1;
      }
      await db.update(schema.users).set(patch).where(eq(schema.users.id, args.id));
      // A password reset or deactivation must kill existing sessions, or the
      // old password/session would keep working (and revive on reactivation).
      if (args.password || !args.active) {
        await db.delete(schema.authSessions).where(eq(schema.authSessions.userId, args.id));
      }
      await audit(db, target.siteId ?? await firstSiteId(db), user, "staff.updated",
        `${target.role} ${target.email}${args.password ? " (password reset)" : ""}${args.active ? "" : " (deactivated)"}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteStaff: defineAction({
    description: "Deletes a staff account.",
    request: z.object({ token: tokenField, id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager"]);
      const [target] = await db.select().from(schema.users).where(eq(schema.users.id, args.id));
      if (!target || target.role === "customer") throw new Error("Staff account not found.");
      if (user.role === "manager" && (target.role !== "valet" || target.siteId !== user.siteId)) {
        throw new Error("Managers can delete valet accounts at their own site only.");
      }
      if (target.id === user.id) throw new Error("You cannot delete your own account.");
      await audit(db, target.siteId ?? await firstSiteId(db), user, "staff.deleted",
        `${target.role} ${target.email}`);
      await db.batch([
        db.delete(schema.authSessions).where(eq(schema.authSessions.userId, args.id)),
        db.delete(schema.users).where(eq(schema.users.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveTariff: defineAction({
    description: "Admin or manager updates the tiered tariff and daily cap.",
    request: z.object({ token: tokenField, tariff: tariffSchema, siteId: z.number().int().positive().optional() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager"]);
      const site = await effectiveSite(db, user, args.siteId);
      await setSetting(db, `tariff:${site.id}`, JSON.stringify(args.tariff));
      await audit(db, site.id, user, "tariff.updated",
        `First ${args.tariff.firstHours}h Rs ${args.tariff.firstRate}/h, then Rs ${args.tariff.nextRate}/h, cap Rs ${args.tariff.dailyCap}, lost ticket Rs ${args.tariff.lostTicketFee}`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleBayBlocked: defineAction({
    description: "Blocks or unblocks a bay for maintenance.",
    request: z.object({ token: tokenField, bayId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true), blocked: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager"]);
      const [bay] = await db.select().from(schema.bays).where(eq(schema.bays.id, args.bayId));
      if (!bay) throw new Error("Bay not found.");
      if (user.role !== "admin" && bay.siteId !== user.siteId) {
        throw new Error("This bay belongs to another site.");
      }
      const blocked = bay.blocked !== 1;
      if (blocked) {
        const [occupied] = await db.select().from(schema.parkingSessions)
          .where(and(eq(schema.parkingSessions.bayId, bay.id),
            eq(schema.parkingSessions.status, "active")));
        if (occupied) throw new Error("This bay has a vehicle parked in it. Exit the vehicle first.");
      }
      await db.update(schema.bays).set({ blocked: blocked ? 1 : 0 })
        .where(eq(schema.bays.id, args.bayId));
      await audit(db, bay.siteId, user, blocked ? "bay.blocked" : "bay.unblocked", bay.code);
      ctx.invalidateQueries();
      return { ok: true as const, blocked };
    },
  }),
  saveUpiVpa: defineAction({
    description: "Admin or manager sets the mall's UPI merchant ID used for quick-pay QR codes.",
    request: z.object({
      token: tokenField,
      upiVpa: z.string().trim().max(80).regex(/^([a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,})?$/,
        "Enter a valid UPI ID, e.g. mallname@okhdfcbank."),
      siteId: z.number().int().positive().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin", "manager"]);
      const site = await effectiveSite(db, user, args.siteId);
      await setSetting(db, `upi_vpa:${site.id}`, args.upiVpa);
      await audit(db, site.id, user, "payments.upi_updated",
        args.upiVpa ? "UPI merchant ID updated" : "UPI merchant ID removed");
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createSite: defineAction({
    description: "Admin adds a new mall site with a generated bay layout; all records stay scoped to it.",
    request: z.object({
      token: tokenField, name: z.string().trim().min(3).max(80),
      city: z.string().trim().min(2).max(60),
      floors: z.number().int().min(1).max(6).default(2),
      baysPerFloor: z.number().int().min(10).max(200).default(60),
    }),
    response: z.object({ id: z.number(), name: z.string(), bays: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await requireUser(db, args.token);
      requireRole(user, ["admin"]);
      const [site] = await db.insert(schema.sites).values({
        name: args.name, city: args.city, createdAt: Date.now(),
      }).returning();
      if (!site) throw new Error("Could not create the site.");
      const rows: { siteId: number; code: string; floor: string; zone: string; type: BayType }[] = [];
      for (let f = 0; f < args.floors; f++) {
        const floor = f === 0 ? "Ground" : `Basement ${f}`;
        const floorCode = f === 0 ? "G" : `B${f}`;
        for (let i = 1; i <= args.baysPerFloor; i++) {
          const type: BayType = i % 15 === 0 ? "ev" : i % 17 === 0 ? "accessible"
            : i % 11 === 0 ? "premium" : i % 4 === 0 ? "compact" : "standard";
          rows.push({
            siteId: site.id, code: `${floorCode}-${i <= args.baysPerFloor / 2 ? "A" : "B"}${String(i).padStart(2, "0")}`,
            floor, zone: i <= args.baysPerFloor / 2 ? "A" : "B", type,
          });
        }
      }
      for (let i = 0; i < rows.length; i += 40) {
        await db.insert(schema.bays).values(rows.slice(i, i + 40));
      }
      await setSetting(db, `tariff:${site.id}`, JSON.stringify(DEFAULT_TARIFF));
      await audit(db, site.id, user, "site.created", `${args.name}, ${args.city}, ${rows.length} bays`);
      ctx.invalidateQueries();
      return { id: site.id, name: site.name, bays: rows.length };
    },
  }),
} satisfies ActionsModule;

async function quoteResponse(db: Db, query: string, lostTicket = false, siteId?: number) {
  const q = query.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const active = await db.select().from(schema.parkingSessions)
    .where(siteId !== undefined
      ? and(eq(schema.parkingSessions.status, "active"), eq(schema.parkingSessions.siteId, siteId))
      : eq(schema.parkingSessions.status, "active"));
  const matches = active.filter((s) => s.ticketCode === q || s.plate === normalizePlate(q));
  if (matches.length === 0) throw new Error("No active parking found for that plate or ticket code.");
  if (matches.length > 1) {
    throw new Error("This plate is parked at more than one mall. Enter the ticket code instead.");
  }
  const session = matches[0];
  if (!session) throw new Error("No active parking found for that plate or ticket code.");
  const [bay] = await db.select().from(schema.bays).where(eq(schema.bays.id, session.bayId));
  const tariff = await getTariff(db, session.siteId);
  const fee = computeFee(session.entryAt, Date.now(), bay?.type ?? "standard", tariff);
  const amount = lostTicket ? Math.max(fee.amount, tariff.lostTicketFee) : fee.amount;
  const quote = await quoteFor(db, session.ticketCode, amount);
  return {
    ticket: {
      id: session.id, ticketCode: session.ticketCode, plate: session.plate,
      vehicleType: session.vehicleType, make: session.make, model: session.model,
      color: session.color, bayCode: bay?.code ?? "—", floor: bay?.floor ?? "—",
      bayType: bay?.type ?? ("standard" as BayType), entryAt: session.entryAt,
      exitAt: null, status: session.status, amount: null, paymentMethod: null,
      customerId: session.customerId, siteId: session.siteId,
      hoursParked: Math.round((Date.now() - session.entryAt) / 360000) / 10,
      overstay: Date.now() - session.entryAt > OVERSTAY_HOURS * 3600000,
    },
    minutes: fee.minutes, hours: fee.hours,
    amount: quote.amount, expiresAt: quote.expiresAt, signature: quote.signature,
  };
}
