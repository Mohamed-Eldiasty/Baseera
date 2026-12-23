-- Vehicle registration facts used by the regulatory readiness check (phase 8). Safe to run more than once; never drops or changes data.
ALTER TABLE assets ADD COLUMN IF NOT EXISTS sequence_no text CHECK (sequence_no IS NULL OR sequence_no ~ '^[0-9]{1,12}$');
ALTER TABLE assets ADD COLUMN IF NOT EXISTS plate_type  text;
