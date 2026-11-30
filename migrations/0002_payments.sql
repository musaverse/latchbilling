-- Payments out of the company, the people and companies paid, and user roles.

-- owner: sees everything, including salaries and consultant fees. staff: does not.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'staff';

CREATE TABLE IF NOT EXISTS payees (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id         TEXT PRIMARY KEY,
  category   TEXT NOT NULL,
  payee_id   TEXT NOT NULL DEFAULT '',
  date       TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_date ON payments (date);
CREATE INDEX IF NOT EXISTS payments_payee ON payments (payee_id);
