import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const sites = sqliteTable("sites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  city: text("city").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passHash: text("pass_hash").notNull(),
  salt: text("salt").notNull(),
  role: text("role", { enum: ["admin", "manager", "valet", "customer"] }).notNull(),
  siteId: integer("site_id"),
  active: integer("active").notNull().default(1),
  mustChangePassword: integer("must_change_password").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const authSessions = sqliteTable("auth_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenHash: text("token_hash").notNull().unique(),
  userId: integer("user_id").notNull(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const loginAttempts = sqliteTable("login_attempts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  success: integer("success").notNull(),
  at: integer("at").notNull(),
});

export const bays = sqliteTable("bays", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  siteId: integer("site_id").notNull().default(1),
  code: text("code").notNull(),
  floor: text("floor").notNull(),
  zone: text("zone").notNull(),
  type: text("type", { enum: ["compact", "standard", "ev", "accessible", "premium"] }).notNull(),
  blocked: integer("blocked").notNull().default(0),
}, (t) => [uniqueIndex("idx_bays_site_code").on(t.siteId, t.code)]);

export const parkingSessions = sqliteTable("parking_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  siteId: integer("site_id").notNull().default(1),
  ticketCode: text("ticket_code").notNull().unique(),
  plate: text("plate").notNull(),
  vehicleType: text("vehicle_type").notNull(),
  make: text("make").notNull().default(""),
  model: text("model").notNull().default(""),
  color: text("color").notNull().default(""),
  bayId: integer("bay_id").notNull(),
  customerId: integer("customer_id"),
  entryAt: integer("entry_at").notNull(),
  exitAt: integer("exit_at"),
  status: text("status", { enum: ["active", "completed"] }).notNull().default("active"),
  amount: integer("amount"),
  paymentMethod: text("payment_method"),
  paidAt: integer("paid_at"),
  createdBy: integer("created_by"),
}, (t) => [
  // One active session per plate per site, and per bay — enforced by the
  // database so concurrent gate entries cannot double-book.
  uniqueIndex("idx_sessions_active_plate").on(t.siteId, t.plate)
    .where(sql`${t.status} = 'active'`),
  uniqueIndex("idx_sessions_active_bay").on(t.bayId)
    .where(sql`${t.status} = 'active'`),
  index("idx_sessions_site_status").on(t.siteId, t.status),
]);

export const reservations = sqliteTable("reservations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  siteId: integer("site_id").notNull().default(1),
  code: text("code").notNull().unique(),
  customerId: integer("customer_id").notNull(),
  plate: text("plate").notNull(),
  vehicleType: text("vehicle_type").notNull(),
  bayId: integer("bay_id").notNull(),
  arriveAt: integer("arrive_at").notNull(),
  status: text("status", { enum: ["booked", "checked_in", "cancelled", "expired"] })
    .notNull()
    .default("booked"),
  createdAt: integer("created_at").notNull(),
});

export const valetRequests = sqliteTable("valet_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  siteId: integer("site_id").notNull().default(1),
  customerId: integer("customer_id").notNull(),
  plate: text("plate").notNull(),
  note: text("note").notNull().default(""),
  status: text("status", {
    enum: ["requested", "accepted", "parked", "retrieval_requested", "delivered", "cancelled"],
  })
    .notNull()
    .default("requested"),
  valetId: integer("valet_id"),
  bayCode: text("bay_code").notNull().default(""),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const payments = sqliteTable("payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  siteId: integer("site_id").notNull().default(1),
  sessionId: integer("session_id").notNull(),
  amount: integer("amount").notNull(),
  method: text("method").notNull(),
  reference: text("reference").notNull().unique(),
  recordedBy: integer("recorded_by"),
  createdAt: integer("created_at").notNull(),
});

export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  siteId: integer("site_id").notNull().default(1),
  actorId: integer("actor_id"),
  actorName: text("actor_name").notNull().default("System"),
  action: text("action").notNull(),
  detail: text("detail").notNull().default(""),
  at: integer("at").notNull(),
});
