-- Events forwarded by the tracking server (Traccar "event.forward.url"), kept in a normalized form
-- so alerts, reports and later analytics read one table instead of each source's raw format.
-- Safe to run more than once; never drops or changes data.
CREATE TABLE IF NOT EXISTS tracking_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source           text        NOT NULL DEFAULT 'traccar',
  source_event_id  text,                                  -- the event id at the source, used to drop repeats
  device_id        bigint      NOT NULL,                  -- Traccar device id
  type             text        NOT NULL,
  event_time       timestamptz NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now(),
  latitude         double precision,
  longitude        double precision,
  speed_kmh        real,
  data             jsonb       NOT NULL                   -- alarm, geofence, maintenance, engine signals at that moment
);
CREATE UNIQUE INDEX IF NOT EXISTS tracking_events_source_id ON tracking_events (source, source_event_id) WHERE source_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tracking_events_device_time ON tracking_events (device_id, event_time DESC);
CREATE INDEX IF NOT EXISTS tracking_events_time ON tracking_events (event_time);
ALTER TABLE tracking_events ENABLE ROW LEVEL SECURITY;
