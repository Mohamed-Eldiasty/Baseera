# Baseera customer API (read only)

A company's own systems (ERP, dispatch, reporting) can read its vehicles from Baseera. The API changes nothing.

## Keys

- The company admin makes a key in **Settings → Customer systems link**: a name, the scopes, and 30, 90, 180 or 365 days.
- The key starts with `bsk_` and is shown **once**. Baseera keeps only its SHA-256, so a lost key cannot be shown again: revoke it and make another.
- A revoked, expired or unknown key gets `401` at once. A suspended company gets `403`.
- At most 20 live keys per company, and 60 requests a minute per key (`429` beyond that).
- Send the key only in the header, never in the URL:

```
Authorization: Bearer bsk_...
```

## Routes

All are `GET`. Times are ISO 8601 in UTC. Speeds are km/h.

| Route | Scope | What it returns |
|---|---|---|
| `/api/v1/vehicles` | `vehicles` | `{ vehicles: [{ id, name, plate, category, status, lastUpdate }] }`. `status` is `online`, `offline` or `unknown`. |
| `/api/v1/positions` | `positions` | `{ positions: [{ deviceId, time, valid, latitude, longitude, speedKmh, course, ignition }] }`, the last position of each vehicle. No GPS fix gives `valid: false` and null coordinates. |
| `/api/v1/trips?deviceId=&from=&to=` | `trips` | One vehicle's trips, at most 7 days: `{ trips: [{ start, end, distanceKm, durationMin, maxSpeedKmh, averageSpeedKmh, startLat, startLon, endLat, endLon }] }`. |
| `/api/v1/alerts?from=&to=[&deviceId=][&type=]` | `alerts` | Stored events of the company's vehicles, at most 31 days and 2,000 events: `{ alerts: [{ time, deviceId, type, alarm, latitude, longitude, speedKmh }], truncated }`. |

A key only ever sees the vehicles the device registry gives its company. A vehicle of another company answers `404`.

## Server setting

Positions and trips are read on the server with a Traccar account kept in Vercel's environment, never in the browser:
`TRACCAR_API_USER` and `TRACCAR_API_PASS`. A **read-only** Traccar user linked to the customers' vehicles is enough, and is the
documented setting. A vehicle that user is not linked to is listed with `status: unknown` and has no position or trips.
When the two are not set, the Traccar administrator account (`TRACCAR_ADMIN_USER` / `TRACCAR_ADMIN_PASS`) is used.

Keys are stored as `config` records (`apikey:<sha-256>`), so no database migration is needed.
