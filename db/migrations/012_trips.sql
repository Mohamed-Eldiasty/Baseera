-- Trip plans per company live in business_records as the collection 'trips' (comparison item 13): a vehicle, a reference and
-- its stops (place, radius, planned time). What happened is read from the tracking server and never stored. Every earlier collection is
-- listed too, so this file can run after 009, 010 or 011 in any order. Safe to run more than once.
ALTER TABLE business_records DROP CONSTRAINT IF EXISTS business_records_collection_check;
ALTER TABLE business_records ADD CONSTRAINT business_records_collection_check
  CHECK (collection IN ('workOrders','inspections','installs','tickets','invoices','leads','config','loads','calibrations','drivers','shares','trips'));
