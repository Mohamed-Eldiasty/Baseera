-- Companies (tenants) and the roles of their users. Safe to run more than once; never drops or changes data.
-- Sign-in stays with Traccar: a membership links a Traccar user id to one company with one role.
-- Traccar administrators are Baseera staff (Platform Super Admin) and need no membership.
CREATE TABLE IF NOT EXISTS tenants (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text        NOT NULL,
  cr_no       text,
  vat_no      text,
  status      text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tenants_name ON tenants (lower(name));

CREATE TABLE IF NOT EXISTS memberships (
  user_id     bigint      PRIMARY KEY,                 -- Traccar user; one company per user
  tenant_id   bigint      NOT NULL REFERENCES tenants(id),
  role        text        NOT NULL CHECK (role IN ('tenant_admin','fleet_manager','maintenance_manager','dispatcher','viewer')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memberships_tenant ON memberships (tenant_id);

-- Records created by a company user also carry the company, so they stay with it if that user leaves.
ALTER TABLE business_records ADD COLUMN IF NOT EXISTS tenant_id bigint REFERENCES tenants(id);
CREATE INDEX IF NOT EXISTS business_records_tenant ON business_records (collection, tenant_id);

-- Tenant and membership changes are written to audit_log too.
ALTER TABLE tenants     ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
