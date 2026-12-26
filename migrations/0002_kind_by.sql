-- Who set an item's food/alcohol tag: 'ai' or 'user'. User tags are never overridden by the arithmetic.
ALTER TABLE items ADD COLUMN kind_by TEXT NOT NULL DEFAULT 'ai';
