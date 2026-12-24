-- Fleet registry: vehicles and equipment, tracking devices, SIM cards, and each device's lifecycle history.
-- Safe to run more than once; never drops or changes data.
-- A device's tenant is the company it is assigned to; NULL means it is still in the platform's own stock.

CREATE TABLE IF NOT EXISTS assets (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    bigint      REFERENCES tenants(id),
  kind         text        NOT NULL CHECK (kind IN ('vehicle','equipment')),
  name         text        NOT NULL,
  plate        text,
  vin          text,
  make         text,
  model        text,
  year         int,
  category     text,
  status       text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assets_tenant ON assets (tenant_id);

CREATE TABLE IF NOT EXISTS sims (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  iccid        text        NOT NULL UNIQUE,
  msisdn       text,
  operator     text,
  apn          text,
  holder       text,                                   -- whose name the line is in (may be another company)
  status       text        NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','active','suspended','cancelled')),
  renewal_date date,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS devices (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  imei           text        NOT NULL UNIQUE,
  model          text,
  serial         text,
  firmware       text,
  status         text        NOT NULL DEFAULT 'in_stock'
                 CHECK (status IN ('purchased','in_stock','assigned','installed','active','faulty','replaced','retired')),
  tenant_id      bigint      REFERENCES tenants(id),
  asset_id       bigint      REFERENCES assets(id),
  sim_id         bigint      UNIQUE REFERENCES sims(id),  -- one SIM in one device
  traccar_id     bigint      UNIQUE,                       -- the matching Traccar device, linked by IMEI
  purchased_at   date,
  warranty_until date,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS devices_tenant ON devices (tenant_id);
CREATE INDEX IF NOT EXISTS devices_asset ON devices (asset_id);

-- Every lifecycle step: status change, installation, removal, replacement, SIM change.
CREATE TABLE IF NOT EXISTS device_history (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id    bigint      NOT NULL REFERENCES devices(id),
  at           timestamptz NOT NULL DEFAULT now(),
  actor_user_id bigint,
  action       text        NOT NULL,
  from_status  text,
  to_status    text,
  tenant_id    bigint,
  asset_id     bigint,
  note         text
);
CREATE INDEX IF NOT EXISTS device_history_device ON device_history (device_id, at DESC);

ALTER TABLE assets         ENABLE ROW LEVEL SECURITY;
ALTER TABLE sims           ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices        ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_history ENABLE ROW LEVEL SECURITY;
