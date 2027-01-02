-- Targets per vehicle and load records, used by analytics. Safe to run more than once; never drops or changes data.
--   target_tonnage_per_day  for productivity: actual tonnage / (target per day x days) x 100
--   planned_hours_per_day   the hours a vehicle is meant to work each day; when empty, availability and utilization use 24 hours
ALTER TABLE assets ADD COLUMN IF NOT EXISTS target_tonnage_per_day numeric CHECK (target_tonnage_per_day IS NULL OR target_tonnage_per_day >= 0);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS planned_hours_per_day  numeric CHECK (planned_hours_per_day IS NULL OR (planned_hours_per_day > 0 AND planned_hours_per_day <= 24));

-- Load records (tonnage per trip or per day) live in business_records as the collection 'loads'.
-- 'calibrations', 'drivers', 'shares' and 'trips' are listed too (migrations 009 to 012), so running this file again never fails on their rows.
ALTER TABLE business_records DROP CONSTRAINT IF EXISTS business_records_collection_check;
ALTER TABLE business_records ADD CONSTRAINT business_records_collection_check
  CHECK (collection IN ('workOrders','inspections','installs','tickets','invoices','leads','config','loads','calibrations','drivers','shares','trips'));
