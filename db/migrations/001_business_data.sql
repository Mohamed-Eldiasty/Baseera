-- Baseera business data. Safe to run more than once: it creates what is missing and never drops or changes data.
CREATE TABLE IF NOT EXISTS business_records (
  collection       text        NOT NULL CHECK (collection IN ('workOrders','inspections','installs','tickets','invoices','leads','config')),
  id               text        NOT NULL,
  device_id        bigint,                 -- Traccar device the record belongs to (work orders, inspections, installs)
  owner_user_id    bigint,                 -- Traccar user the record belongs to (tickets: author, invoices: billed customer)
  data             jsonb       NOT NULL,
  created_by       bigint,
  updated_by       bigint,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS business_records_device ON business_records (collection, device_id);
CREATE INDEX IF NOT EXISTS business_records_owner  ON business_records (collection, owner_user_id);

CREATE TABLE IF NOT EXISTS counters (name text PRIMARY KEY, value bigint NOT NULL);

-- Who changed what. Written in the same transaction as the change itself.
CREATE TABLE IF NOT EXISTS audit_log (
  seq            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  actor_user_id  bigint,                   -- NULL = public website form
  action         text        NOT NULL,     -- create | update | import
  collection     text        NOT NULL,
  record_id      text        NOT NULL,
  before         jsonb,
  after          jsonb
);
CREATE INDEX IF NOT EXISTS audit_log_record ON audit_log (collection, record_id);

CREATE TABLE IF NOT EXISTS rate_limits (key text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL);

-- Hosted Postgres (Supabase, for example) can expose tables through a public API.
-- With row level security on and no policy, only the server connection that owns the tables can read them.
ALTER TABLE business_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE counters         ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log        ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limits      ENABLE ROW LEVEL SECURITY;
