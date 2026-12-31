# Baseera customer API (read only)

A company's own systems (ERP, dispatch, reporting) can read its vehicles from Baseera. The API changes nothing.

## Keys

- The company admin makes a key in **Settings → Customer systems link**: a name, the scopes, and 30, 90, 180 or 365 days.
- The key starts with `bsk_` and is shown **once**. Baseera keeps only its SHA-256, so a lost key cannot be shown again: revoke it and make another.
- A revoked, expired or unknown key gets `401` at once. A suspended company gets `403`.
- A key also stops (`401`) when the company admin who made it leaves the company. Only the company admin sees the list of keys.
- When Baseera's tracking server cannot be reached the API answers `502`, and when the API is not set up on Baseera's side it answers `503`; neither is a problem with your key.
- At most 20 live keys per company, and 60 requests a minute per key (`429` beyond that).
- Send the key only in the header, never in the URL:

```
Authorization: Bearer bsk_...
```

## Routes

All are `GET`. Times are ISO 8601 in UTC. Speeds are km/h.

| Route | Scope | What it returns |
|---|---|---|
| `/api/v1/vehicles` | `vehicles` | `{ vehicles: [{ id, name, plate, category, readable, status, lastUpdate }] }`. `status` is `online`, `offline` or `unknown`. `readable: false` means the server's read-only Traccar user is not linked to that vehicle, so it has no position or trips through the API until it is linked (its `status` is then `unknown`). |
| `/api/v1/positions` | `positions` | `{ missing: [deviceId], positions: [{ deviceId, time, valid, latitude, longitude, speedKmh, course, ignition }] }`, the last position of each vehicle. No GPS fix gives `valid: false` and null coordinates. `missing` lists the company's vehicles with no position: the read-only user is not linked to them, or they have sent none yet. |
| `/api/v1/trips?deviceId=&from=&to=` | `trips` | One vehicle's trips, at most 7 days: `{ trips: [{ start, end, distanceKm, durationMin, maxSpeedKmh, averageSpeedKmh, startLat, startLon, endLat, endLon }] }`. A vehicle the read-only user is not linked to answers `409` with `error: "vehicle_not_readable"`, never an empty list, so an empty `trips` always means no trips. |
| `/api/v1/alerts?from=&to=[&deviceId=][&type=]` | `alerts` | Stored events of the company's vehicles, at most 31 days and 2,000 events: `{ alerts: [{ time, deviceId, type, alarm, latitude, longitude, speedKmh }], truncated }`. |

A key only ever sees the vehicles the device registry gives its company. A vehicle of another company answers `404`.

## Server setting

Positions and trips are read on the server with a Traccar account kept in Vercel's environment, never in the browser:
`TRACCAR_API_USER` and `TRACCAR_API_PASS`, for a **read-only** Traccar user linked to the customers' vehicles.
The administrator account is never used for the API. Until both are set, every `/api/v1/` route answers `503`, no key can be
made, and the Customer systems link screen says the setting is missing. A vehicle the read-only user is not linked to shows
`readable: false` in `/vehicles`, is listed in `missing` by `/positions`, and answers `409` from `/trips`.
Moving a device from one company to another starts a new Traccar record for it, and that record must be linked to the
read-only user again (see the launch steps).

Keys are stored as `config` records (`apikey:<sha-256>`), so no database migration is needed.
