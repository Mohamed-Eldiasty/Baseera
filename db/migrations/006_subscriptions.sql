-- Subscriptions of companies (phase 7). Safe to run more than once; never drops or changes data.
-- Invoices stay in business_records (collection 'invoices'), numbered by the existing invoice counter.
CREATE TABLE IF NOT EXISTS subscriptions (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id      bigint      NOT NULL REFERENCES tenants(id),
  plan_id        text,
  cycle          text        NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('monthly','quarterly','yearly')),
  status         text        NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','past_due','suspended','cancelled')),
  unit_price     numeric(12,2) CHECK (unit_price IS NULL OR unit_price >= 0),   -- per vehicle per month, before VAT; empty = the plan's price
  vehicle_limit  integer     CHECK (vehicle_limit IS NULL OR vehicle_limit > 0),
  start_date     date        NOT NULL,
  end_date       date,
  trial_ends_at  date,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS subscriptions_tenant ON subscriptions (tenant_id);
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
