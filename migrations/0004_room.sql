-- Bill room (PRD block 2): who joined, what they claimed, and how many people are expected.
ALTER TABLE bills ADD COLUMN head_count INTEGER;

CREATE TABLE participants (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,          -- lowercased, spaces and dots removed: names are unique per bill (C10)
  token_hash TEXT NOT NULL,        -- SHA-256 of the participant's device token
  is_owner INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (bill_id, name_key)
);
CREATE INDEX idx_participants_bill ON participants (bill_id);

CREATE TABLE claims (
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  units REAL,                      -- NULL = shared equally with others who ticked it
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (participant_id, item_id)
);
CREATE INDEX idx_claims_bill ON claims (bill_id);
