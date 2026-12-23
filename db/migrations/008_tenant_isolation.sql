-- Keeps each company's fleet records, events and history with that company when a tracking device
-- moves to another company. Safe to run more than once; never drops data.

-- Events carry the company that had the device when the event happened.
ALTER TABLE tracking_events ADD COLUMN IF NOT EXISTS tenant_id bigint REFERENCES tenants(id);
CREATE INDEX IF NOT EXISTS tracking_events_tenant ON tracking_events (tenant_id, event_time DESC);

-- Former members of a company: they keep their Traccar sign-in but only view, and see no company records.
CREATE TABLE IF NOT EXISTS former_members (
  user_id     bigint      PRIMARY KEY,                 -- Traccar user
  tenant_id   bigint      REFERENCES tenants(id),      -- the company they left
  removed_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE former_members ENABLE ROW LEVEL SECURITY;

-- Records and events saved before this migration have no company. Give them the company that has the
-- device in the registry now. This is right only while no device has moved between companies yet
-- (true before the first customer); after that, the platform stamps the company when a record is saved.
UPDATE business_records b SET tenant_id = d.tenant_id
  FROM devices d
 WHERE b.tenant_id IS NULL AND b.collection IN ('workOrders','inspections','installs','loads')
   AND d.traccar_id = b.device_id AND d.tenant_id IS NOT NULL;
UPDATE tracking_events e SET tenant_id = d.tenant_id
  FROM devices d
 WHERE e.tenant_id IS NULL AND d.traccar_id = e.device_id AND d.tenant_id IS NOT NULL;
