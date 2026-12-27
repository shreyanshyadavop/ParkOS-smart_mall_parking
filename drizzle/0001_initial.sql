CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL,
  site_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE auth_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  success INTEGER NOT NULL,
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE bays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL DEFAULT 1,
  code TEXT NOT NULL,
  floor TEXT NOT NULL,
  zone TEXT NOT NULL,
  type TEXT NOT NULL,
  blocked INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE parking_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL DEFAULT 1,
  ticket_code TEXT NOT NULL UNIQUE,
  plate TEXT NOT NULL,
  vehicle_type TEXT NOT NULL,
  make TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  bay_id INTEGER NOT NULL,
  customer_id INTEGER,
  entry_at INTEGER NOT NULL,
  exit_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  amount INTEGER,
  payment_method TEXT,
  paid_at INTEGER,
  created_by INTEGER
);
--> statement-breakpoint
CREATE TABLE reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL DEFAULT 1,
  code TEXT NOT NULL,
  customer_id INTEGER NOT NULL,
  plate TEXT NOT NULL,
  vehicle_type TEXT NOT NULL,
  bay_id INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE valet_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL DEFAULT 1,
  customer_id INTEGER NOT NULL,
  plate TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested',
  valet_id INTEGER,
  bay_code TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL DEFAULT 1,
  session_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  reference TEXT NOT NULL,
  recorded_by INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL DEFAULT 1,
  actor_id INTEGER,
  actor_name TEXT NOT NULL DEFAULT 'System',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_sessions_active_plate ON parking_sessions (site_id, plate) WHERE status = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX idx_sessions_active_bay ON parking_sessions (bay_id) WHERE status = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX idx_reservations_code ON reservations (code);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_payments_reference ON payments (reference);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_bays_site_code ON bays (site_id, code);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_users_single_admin ON users (role) WHERE role = 'admin';
--> statement-breakpoint
CREATE INDEX idx_login_attempts_email_at ON login_attempts (email, at);
--> statement-breakpoint
CREATE INDEX idx_auth_sessions_user ON auth_sessions (user_id);
--> statement-breakpoint
CREATE INDEX idx_auth_sessions_expires ON auth_sessions (expires_at);
--> statement-breakpoint
CREATE INDEX idx_sessions_site_status ON parking_sessions (site_id, status);
--> statement-breakpoint
CREATE INDEX idx_reservations_site_status ON reservations (site_id, status);
--> statement-breakpoint
CREATE INDEX idx_valet_site_status ON valet_requests (site_id, status);
--> statement-breakpoint
CREATE INDEX idx_audit_site_at ON audit_log (site_id, at);
