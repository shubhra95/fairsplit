-- Block 1 schema. Money in whole paise.
CREATE TABLE bills (
  id TEXT PRIMARY KEY,
  creator_token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',        -- draft | reading | review | confirmed | failed
  rev INTEGER NOT NULL DEFAULT 1,
  restaurant TEXT,
  bill_date TEXT,
  subtotal_printed INTEGER,
  total_printed INTEGER,
  reconciliation TEXT,                          -- ok | missing | extra | unverified, set at confirm
  gap_paise INTEGER,
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  expires_at INTEGER NOT NULL
);

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  mime TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (bill_id, position)
);

CREATE TABLE items (
  id TEXT NOT NULL,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  printed_name TEXT NOT NULL,
  readable_name TEXT,
  qty REAL NOT NULL DEFAULT 1,
  unit_price INTEGER,
  amount INTEGER,
  kind TEXT NOT NULL DEFAULT 'unclear',
  confidence TEXT NOT NULL DEFAULT 'high',
  is_void INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'ai',
  edited INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bill_id, id)
);

CREATE TABLE charges (
  id TEXT NOT NULL,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER,
  confidence TEXT NOT NULL DEFAULT 'high',
  source TEXT NOT NULL DEFAULT 'ai',
  edited INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bill_id, id)
);

CREATE TABLE extractions (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  photo_count INTEGER NOT NULL,
  status TEXT NOT NULL,          -- ok | not_a_bill | invalid_output | rate_limited | timeout | error
  latency_ms INTEGER,
  tokens_in INTEGER,
  tokens_out INTEGER,
  error TEXT,
  raw_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,           -- e.g. scan:dev:<hash>:<yyyy-mm-dd>
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id TEXT,
  name TEXT NOT NULL,
  data TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_photos_bill ON photos(bill_id);
CREATE INDEX idx_items_bill ON items(bill_id, position);
CREATE INDEX idx_charges_bill ON charges(bill_id, position);
CREATE INDEX idx_bills_expires ON bills(expires_at);
CREATE INDEX idx_extractions_bill ON extractions(bill_id);
