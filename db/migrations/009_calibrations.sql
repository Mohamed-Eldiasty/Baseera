-- Weight calibrations per vehicle live in business_records as the collection 'calibrations'. Each change is a new record,
-- 'drivers', 'shares' and 'trips' are listed too (migrations 010 to 012), so running this file again never fails on their rows (finding 46).
-- so the history stays; the newest one for a vehicle is the one in use. Safe to run more than once; never drops or changes data.
ALTER TABLE business_records DROP CONSTRAINT IF EXISTS business_records_collection_check;
ALTER TABLE business_records ADD CONSTRAINT business_records_collection_check
  CHECK (collection IN ('workOrders','inspections','installs','tickets','invoices','leads','config','loads','calibrations','drivers','shares','trips'));
