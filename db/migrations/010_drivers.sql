-- Drivers per company live in business_records as the collection 'drivers': a name and the key the vehicle reads
-- (iButton / RFID, Traccar's driverUniqueId), never an ID number or a birth date. tenant_id says whose driver it is.
-- Safe to run more than once; never drops or changes data.
-- 'shares' (migration 011, tracking links) and 'trips' (012) are listed too, so these files can run in any order.
ALTER TABLE business_records DROP CONSTRAINT IF EXISTS business_records_collection_check;
ALTER TABLE business_records ADD CONSTRAINT business_records_collection_check
  CHECK (collection IN ('workOrders','inspections','installs','tickets','invoices','leads','config','loads','calibrations','drivers','shares','trips'));
