-- Tracking links live in business_records as the collection 'shares': the record id is the SHA-256 of the link's key (the key
-- itself is never stored), with the vehicle, the company (tenant_id), when it expires and whether it was revoked.
-- 'drivers' (migration 010) and 'trips' (012) are listed too, so these files can run in any order. Safe to run more than once.
ALTER TABLE business_records DROP CONSTRAINT IF EXISTS business_records_collection_check;
ALTER TABLE business_records ADD CONSTRAINT business_records_collection_check
  CHECK (collection IN ('workOrders','inspections','installs','tickets','invoices','leads','config','loads','calibrations','drivers','shares','trips'));
