-- Tax printed against each line, on bills whose line amounts include their tax (PRD rule T20).
ALTER TABLE items ADD COLUMN line_tax INTEGER;
ALTER TABLE items ADD COLUMN line_tax_rate REAL;
