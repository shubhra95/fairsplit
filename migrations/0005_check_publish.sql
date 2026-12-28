-- Checking and publishing the split (PRD R9–R12).
ALTER TABLE participants ADD COLUMN approved_total INTEGER;  -- share (paise) the person confirmed as right; expires if it changes
ALTER TABLE participants ADD COLUMN approved_at INTEGER;
ALTER TABLE bills ADD COLUMN published_at INTEGER;           -- set when the payer publishes the final split; claims lock
