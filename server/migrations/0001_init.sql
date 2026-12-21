CREATE TABLE orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  product_name TEXT    NOT NULL CHECK (length(product_name) BETWEEN 1 AND 120),
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  status       TEXT    NOT NULL DEFAULT 'PENDING'
               CHECK (status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED')),
  due_date     TEXT    NOT NULL CHECK (due_date IS date(due_date)),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX idx_orders_status_due ON orders (status, due_date);
CREATE INDEX idx_orders_created    ON orders (created_at);

CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
) STRICT;
