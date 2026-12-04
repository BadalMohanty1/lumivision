PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 name TEXT NOT NULL, phone TEXT, password_hash TEXT NOT NULL,
 password_salt TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','admin')),
 account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','closed')),
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS appointments (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 service TEXT NOT NULL, preferred_date TEXT, preferred_time TEXT,
 patient_name TEXT, patient_phone TEXT, patient_email TEXT, patient_age INTEGER, patient_gender TEXT,
 notes TEXT,
 status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','confirmed','completed','cancelled')),
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS appointments_user_idx ON appointments(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 items_json TEXT NOT NULL, total_amount INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'enquiry' CHECK(status IN ('enquiry','confirmed','fulfilled','cancelled')),
 notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS wishlist (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 product_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
 PRIMARY KEY(user_id, product_id)
);

CREATE TABLE IF NOT EXISTS appointment_slot_blocks (
 id TEXT PRIMARY KEY, slot_date TEXT NOT NULL, slot_time TEXT NOT NULL,
 reason TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(slot_date,slot_time)
);
CREATE TABLE IF NOT EXISTS appointment_reminder_log (
 id TEXT PRIMARY KEY, appointment_id TEXT NOT NULL, reminder_type TEXT NOT NULL,
 status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, provider_message_id TEXT,
 last_error TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sent_at TEXT,
 UNIQUE(appointment_id,reminder_type)
);
