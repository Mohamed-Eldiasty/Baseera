# Baseera: Architecture

**Principle:** Traccar is the tracking engine. Baseera is the business platform.

## ملخص بالعربية

Traccar مسؤول عن المواقع والأجهزة وتسجيل الدخول. قاعدة PostgreSQL مسؤولة عن أوامر العمل والفواتير والتذاكر. كل طلب يُفحص على الخادم قبل عرض أي بيانات.

## As built on this branch

```
GPS device -> Traccar -> /api/traccar (allowed paths only) -> platform.html
                 |
                 +----> /api/events-hook (secret) -> WhatsApp / Telegram / webhook

platform.html -> /api/store -> asks Traccar who the user is and which vehicles they have
                            -> PostgreSQL

Website forms -> /api/lead -> PostgreSQL + webhook / WhatsApp / Telegram
```

- **Sign-in:** the Traccar session is kept in an HttpOnly cookie that page scripts cannot read.
- **Storage:** `api/_store.js`. PostgreSQL in production, a JSON file on a local PC, with the same rules.
- **Saving:** the platform sends only changed records. If the connection fails, the change waits in the browser and is retried.

## Who sees what

| Data | Customer | Administrator |
|---|---|---|
| Work orders, inspections, installations | Only for vehicles Traccar gives them (cost included) | All |
| Tickets | Their own | All |
| Invoices | Billed to their account id, read only | All, issue, mark paid |
| Settings, plans | Read | Edit |
| Website requests | None | All |

View-only accounts can open tickets but cannot change other records.

## Customers

Each customer has a separate account. Baseera staff (administrators) manage everything and choose, from the top bar, whether to see all customers, one customer, or vehicles not assigned to anyone. The choice filters vehicles, map, maintenance, invoices and tickets. Geofences and alert rules are not filtered yet.

| Action | Customer | Administrator |
|---|---|---|
| Add, edit, delete, or link vehicles | No | Yes |
| Create or edit accounts | No | Yes |
| Send commands to devices | No | Through Traccar (no Baseera screen) |
| Own geofences, alert rules, maintenance plans | Yes (not view-only) | Yes |

`/api/traccar` enforces this on every change, and the account itself is locked in Traccar (`deviceReadonly`, no sub-users).

## Companies and roles (phase 3)

Sign-in stays with Traccar. A **company** (tenant) groups several Traccar accounts, each with one role. Traccar administrators are Baseera staff (Platform Super Admin). An account that is not in a company keeps the rules above ("single account").

| Role | Work orders, inspections, installs | Tickets | Company invoices | Traccar: areas, alerts | Traccar: maintenance plans |
|---|---|---|---|---|---|
| Tenant Admin | Edit | Company's | Read | Edit | Edit |
| Fleet Manager | Edit | Company's | No | Edit | Edit |
| Maintenance Manager | Edit | Company's | No | No | Edit |
| Dispatcher | Read | Company's | No | Edit | No |
| Viewer | Read | Company's (can open) | No | No | No |
| Single account (no company) | Edit | Own | Own | Edit | Edit |

- A view-only Traccar account is always a Viewer, whatever its company role.
- Vehicles are still what Traccar links to each account. Records of a company carry `tenant_id`, so they stay with the company when a user leaves.
- A suspended company's users cannot read or change business data or Traccar settings through Baseera.
- Only administrators create companies and add users (`/api/tenants`). Every change is in the audit log (`/api/audit`).
- No screens yet: the next step adds them to the Customers screen.

## Tracking adapter (phase 4)

`api/_tracking.js` turns what Traccar reports into one vehicle shape. Screens and reports should read this shape and never Traccar's raw `attributes`, so a second source (another server or a device vendor) only needs its own `from<Source>` function.

```
{ id, source: 'traccar', name, imei, deviceModel, category, customer,
  connection: 'online' | 'stale' | 'offline' | 'never', lastUpdate,
  position: { time, valid, latitude, longitude, speedKmh, course, ignition, motion, satellites, gpsDistanceKm,
              signals: { engineRpm: { value, unit, spn, time, source, quality } , ... },
              faults: [ { standard: 'obd2', code } | { standard: 'j1939', spn, fmi, count } ] } }
```

| Signal | SPN | Unit | Traccar attribute |
|---|---|---|---|
| engineRpm | 190 | rpm | `rpm` |
| engineHours | 247 | h | `hours` (ms) |
| engineLoad | 92 | % | `engineLoad` |
| engineTorque | 513 | % | mapping only |
| coolantTemp | 110 | °C | `coolantTemp` |
| oilPressure | 100 | kPa | mapping only |
| fuelRate | 183 | L/h | mapping only |
| fuelLevel | 96 | % | `fuelLevel` |
| fuelVolume | — | L | `fuel` (litres in the tank since Traccar 6.11) |
| fuelUsed | 250 | L | `fuelUsed` |
| vehicleDistance | 245 | km | `odometer` (m) |
| wheelSpeed | 84 | km/h | `obdSpeed` |
| batteryVoltage | 168 | V | `power` |

Rules:
- A signal appears only when the device sent it. A missing signal has no key; it is never filled with zero or an estimate.
- A value outside the physical range is kept with `quality: 'out_of_range'`, so a faulty sensor or a wrong unit shows up instead of passing as real. Since Traccar 6.11, `fuel` is litres in the tank and `fuelLevel` is the percentage (review finding 8); each is read into its own signal, and one the device did not send stays empty.
- Raw device IO numbers (`io89`, ...) are read only through `TRACKING_ATTRIBUTE_MAP`, after the IO number is confirmed from the device configuration. Nothing is decoded by guess.
- Fault codes: OBD codes from `dtcs`. J1939 DM1 (SPN + FMI) only when a device reports a `dm1` list; Traccar does not decode DM1 for FMC130 today.
- Position 0,0 or `valid: false` means no GPS fix: latitude and longitude are null.
- `connection`: `stale` means Traccar still says online but no message for `TRACKING_STALE_MINUTES` (default 15).

`/api/vehicles` (signed-in users, scoped by Traccar's own permissions):
- `GET` all vehicles + counts by connection state. If positions fail, vehicles still load with `partial: true`.
- `GET ?id=` one vehicle; `?id=&from=&to=` its positions (7 days, 20,000 points at most).
- `GET ?events=1&from=&to=[&id=][&type=]` stored events (31 days, 2,000 at most).
- Traccar slow: 504; unreachable or error: 502; session gone: 401. Wait time `TRACKING_TIMEOUT_SECONDS` (default 15).

`/api/events-hook` now stores every forwarded event (normalized, with the engine signals at that moment) before deciding on alerts. A storage failure never stops an alert.

## Fleet registry (phase 5)

`/api/registry` keeps Baseera's own record of vehicles and equipment, tracking devices and SIM cards, separate from Traccar. Traccar stays the source of positions; the registry is the source of who owns a device, where it is installed and what happened to it.

Device lifecycle (`api/_registry.js`):

```
purchased → in_stock → assigned (to a company) → installed (in a vehicle) → active (linked to Traccar)
                ↑            ↓                        ↓                         ↓
                └──────── in_stock (removed) ←── faulty ── replaced (only through a replacement) → retired
```

- Allowed steps are fixed in `NEXT`; anything else is refused with the reason in Arabic.
- `installed` needs a vehicle of the same company. `active` needs the Traccar link, so "active" always means the device sends data.
- A replacement records both devices, moves the vehicle (and the SIM, unless told not to) to the new device, and frees the old one.
- Every step is a row in `device_history` (who, when, from, to, company, vehicle, note). Every create and edit of a vehicle, device or SIM is also in `audit_log`.
- Import from a sheet: IMEIs are checked (15 digits and the check digit). Wrong ones are listed with their row and never added; known IMEIs are skipped.
- Link: matches registry devices to Traccar devices by IMEI. It only reads Traccar.

Who does what: Baseera staff (Traccar administrators) manage devices, SIMs and the lifecycle. A company's `tenant_admin` and `fleet_manager` add and edit their own vehicles. Company users see their company's vehicles and devices; SIM details stay with Baseera staff.

## Analytics (phase 6)

`GET /api/analytics?from=&to=[&deviceId=]` returns, for each vehicle the user can see, and for the fleet:

| Figure | Definition | Source |
|---|---|---|
| Basis hours | days x planned hours per day (vehicle's `planned_hours_per_day`), or x 24 when not set | registry |
| Availability | (basis hours - downtime of all work orders, capped at the basis) / basis hours | work orders |
| Failures | work orders of type BD (breakdown) or CM (corrective) opened in the period | work orders |
| MTBF | uptime / failures (empty when there are no failures) | work orders |
| MTTR | downtime of BD and CM work orders / failures. Preventive work does not count | work orders |
| Utilization | engine hours / basis hours | Traccar summary report |
| Fuel | litres from the fuel level falling, per 100 km and per engine hour. Refuels during the period make it wrong; empty when Traccar reports 0 | Traccar summary report |
| Productivity | actual tonnage / (target tonnage per day x days) x 100 | load records + vehicle's `target_tonnage_per_day` |
| Engine | engine hours, coolant temperature (over `ENGINE_COOLANT_MAX`, default 105 °C, is flagged), fault codes, signals out of range | latest position |

- Fleet figures are ratios of sums (e.g. total uptime / total basis hours), so each vehicle weighs by its hours and target.
- A figure without data is `null` with a `reason` (no target, engine hours not reported, period too long for the summary report). Zero means a real zero.
- Engine hours reported as 0 while the vehicle moved are treated as not reported (the device sends no ignition or hours).
- Load records (`loads`) are entered from weighbridge tickets or by hand, never from GPS. Dispatchers may record loads; maintenance records stay with fleet and maintenance roles.
- Limits: 366 days; utilization and fuel only for periods up to 92 days. Traccar is asked in batches of 100 vehicles.

## Commercial (phase 7)

> `/api/analytics`, `/api/accounts` and `/api/readiness` are served by one function, `api/views.js`, through rewrites in `vercel.json`, because Vercel's Hobby plan deploys at most 12 functions (every `api/*.js` not starting with `_`). A test fails if a 13th is added. A new endpoint goes into `views.js` as another view.

`/api/accounts` covers company subscriptions, the monthly billing run, onboarding progress and support SLA. Staff (Traccar administrators) see every company and run billing; a company admin (`tenant_admin`) sees only their own company, read only.

**Subscriptions** (table `subscriptions`): one live subscription per company (others are cancelled history). Fields: plan (from the existing plans list), cycle (monthly, quarterly, yearly), status (trial, active, past_due, suspended, cancelled), unit price per vehicle per month before VAT (empty = the plan's price), vehicle limit, start and end dates, trial end. Statuses are set by staff; nothing changes them by itself. A trial whose end date passed is flagged (`trialEnded`) and is never billed until staff switch it to active.

**Billing run** (`billPreview`, then `billIssue` for a month):

- Billed: subscriptions in status active or past_due, in the first month of each cycle (billed in advance), between start and end date, after the trial.
- Quantity = devices of the company in status **active** in the registry, x months in the cycle. Amount = quantity x unit price; VAT 15%.
- One subscription invoice per company per month: running it again reports "already invoiced". Suspended companies are skipped.
- Over the vehicle limit is flagged on the invoice (`overLimit`) and on the account, never blocked.
- Invoices use the same numbering and collection as invoices issued by hand, carry the company (`tenantId`), and are marked `einvoice: false`. **They are not ZATCA (FATOORA) e-invoices**: no QR, no cryptographic stamp, no clearance. Use a ZATCA-compliant provider before relying on them as tax invoices.
- MRR = unit price x active devices for active and past_due subscriptions; ARR = MRR x 12.

**Onboarding** steps per company: company details (CR and VAT numbers), a company admin, a trial or active subscription, at least one vehicle, at least one device installed or active, at least one device reported to Traccar in the last 24 hours (unknown when Traccar cannot be read).

**Support SLA**: the server now stamps tickets with `createdAt`, `respondedAt` (the first time staff move it out of "open") and `closedAt` (cleared if reopened). Targets per priority, in calendar hours, default urgent 2 h response / 24 h resolution, high 4 / 48, normal 8 / 72; staff change them with `saveSla`. A ticket closed by the customer before any staff response has no response result. Compliance % counts finished results only; open tickets past their target count as breached.

## Platform screens for the company APIs

`assets/platform-company.js` (loaded after `platform-views.js`) adds three menu items. Each calls the server directly with `B.srv(name)` (`/api/<name>`); `B.api` stays the Traccar proxy.

| Menu item | Endpoint | Who sees it |
|---|---|---|
| المركبات وقراءات المحرك | `GET /api/vehicles` | everyone, filtered by the customer picker for staff |
| سجل الأجهزة والمركبات | `GET/POST /api/registry` | anyone with a company role; import, link and lifecycle steps for staff, vehicles for company admins and fleet managers |
| الشركات والمستخدمين | `GET/POST /api/tenants` | staff (edit) and company admins (read their members) |

The signed-in user's role comes from `GET /api/tenants` at start (`B.state.role`); without a database the registry and companies items are hidden. The registry's admin `GET` now also returns `next`, the allowed lifecycle steps, so the screen offers only those.

Engine readings are shown as the device sent them: a missing reading stays empty and is never estimated, and an out-of-range value is marked red. In Demo Mode these screens use an in-browser copy built from the demo fleet and show a gold note saying the numbers are simulated and changes stay in the browser.

## Platform screens for the operations APIs

`assets/platform-ops.js` (loaded after `platform-company.js`) adds four menu items. Every figure comes from the server; in Demo Mode the same screens use a copy built in the browser by the same rules as the server, with the gold note.

| Menu item | Endpoint | Who sees it |
|---|---|---|
| التحليلات والحمولات | `GET /api/analytics?from&to` and loads in `/api/store` | everyone; recording a load for staff, company admins, fleet, maintenance managers and dispatchers |
| حسابات الشركات ومستوى الخدمة | `GET/POST /api/accounts` | staff; company admins who may see invoices (read only) |
| الجاهزية التنظيمية | `GET /api/readiness` | staff, company admins and fleet managers |
| سجل التغييرات | `GET /api/audit` | staff |

- Loads are not part of the start-up download. The loads tab reads the period's pages with `GET /api/store?c=loads&before=…` (newest first, up to 40 pages, and says so if the period holds more) and saves each load with `{op:'put'}`. Without a database it says that one is needed.
- A missing figure shows «ناقص بيانات» with how many records lack it: availability and MTBF when a work order has no downtime hours, MTTR when a failure has none, productivity when there are no loads or a load has no tonnage. Fleet figures say how many vehicles they cover.
- With a server, the maintenance screen's reliability tab shows the same server figures for the last 30 days.

## Unified platform (in progress)

There are two platform interfaces today: the older one in `platform.html` (Traccar sign-in, companies and roles, the business screens) and the modern one in `app.html` (the official design from now on), which the site's platform tab (`/#platform/fleet`, `/#platform/live`) loads in a frame. The work merges them into one interface on the modern design, in several PRs. `platform.html` stays until every screen has moved and been tested.

- `app.html` was kept as base64 inside `index.html` until PR 2 of this work. It is now its own page, byte for byte the same, so the home page no longer downloads it and CI checks its scripts.
- Live data in `app.html` comes from `/api/fleet` with the `x-dashboard-key` header. `DASHBOARD_KEY` is one shared key for staff, not a per-company login; customers sign in with their Baseera accounts.
- `positionFrom` in `api/_tracking.js` keeps every raw attribute (`raw`) and the sensor readings (`io`: external power, the tracker's internal battery, analog input 1 from io9 in mV and volts, digital inputs and outputs). No weight is worked out without a calibration.
- `scripts/check-syntax.mjs` (CI job `syntax`) fails on any JavaScript that does not parse, in files or inline in a page.
- The modern interface keeps what is entered in the browser (work orders, geofences, maintenance plans and history, inspections, trips, rentals, billing, integrations). The simulation keeps its own copies under `dtp-demo-*` keys, so nothing it generates shows in live mode or goes into the live backup. Bills and rental contracts are generated only in the simulation. On first load, records an older version left under the live keys are removed only when they are certain to be the simulation's: the four sample work orders, the sample geofences, the six generated customers with their invoices, and plans, history, inspections, trips and rentals of simulation units (`u1`, `u2`…; live units are `L` plus the Traccar id). API keys and webhooks made in the simulation by an older version cannot be told apart and stay.
- Without a GPS fix, a vehicle shows at the last position its device sent (never 0,0), moved each time a newer record arrives, marked as last known. That position sets where a geofence check starts, but no entry or exit is raised until a fix returns.

### Weight calibration (per vehicle)

- A sensor reading is never a weight by itself. Teltonika's analog input 1 (io9) is millivolts.
- A person saves a calibration for one vehicle in the `calibrations` collection (migration 009): the empty reading, the
  reading with a known load (from a weighbridge ticket), that load in kg, and optionally the empty vehicle's weight (tare)
  and a payload or gross limit. A calibration that cannot give a weight (the two readings the same, a load of zero) is refused.
- Each change is a new record, so the history stays; the newest one by date is the one in use. Only fleet writers can save one,
  and a company reads only its own vehicles' calibrations, like work orders and loads.
- `GET /api/vehicles` adds `weight` to each vehicle (`api/_calibration.js`): `calibration_required` with no usable calibration,
  `no_reading` when the device sent no value, `out_of_range` when the reading is far outside the calibrated span, else
  `ok` with net and gross kg and the overload flag. `unavailable` when the store cannot be read.
- A signed-in account sees the weight in the modern platform's sensor screen. With the staff key (`/api/fleet`) there is
  no calibration, so it shows "Calibration Required". There is no screen to enter a calibration yet.

### Sign-in for the modern platform

- The modern platform (`app.html`) signs in with the same Baseera account as the platform (`/api/traccar?p=/session`,
  the `bsr_sid` cookie). Live mode then reads `/api/vehicles`, which checks the company on the server, so a company sees
  only its own vehicles, events and calibrations.
- The staff access key (`DASHBOARD_KEY`, every device, `/api/fleet`) is used only when someone chooses it under
  Settings, and never as a fallback: a dropped request keeps the account's last readings, and a session that ended
  clears the vehicles and asks to sign in again. Signing in removes the key from the tab. The key is temporary and for
  Baseera staff only.
- Each answer carries the account id. A tab remembers whose data it shows (`dtp-owner`), and when the answer is another
  account's (a second tab signed in as someone else) or nobody's, it reloads under that account, so nothing of the first
  account stays in memory. Every sign-in, sign-out and source switch starts a new generation, and a reply that left
  before it is thrown away.
- Work kept in the browser (work orders, geofences, plans, inspections…) is kept per account (`dtp-wo@u2`). The staff
  key reads the keys without a suffix, which hold what was saved before accounts existed, so none of it is lost.
- A signed-in account reads a vehicle's route from `/api/vehicles?id=&from=&to=`, which checks its company.
- The password is sent once and never kept in the browser.

## Database

| Table | Purpose |
|---|---|
| `business_records` | One row per record: collection, id, vehicle, owner, content (JSON), who and when |
| `audit_log` | Every create, update and import, before and after, saved together with the change |
| `counters` | Invoice numbers without gaps or duplicates |
| `rate_limits` | Limits website form submissions and sign-in attempts. Visitor addresses are stored only as a hash |
| `tenants`, `memberships` | Companies, and which Traccar account belongs to which company with which role |
| `assets`, `devices`, `sims`, `device_history` | Fleet registry (assets also hold the tonnage target, planned hours per day, registration sequence number and plate type): vehicles and equipment, tracking devices (unique IMEI, one SIM each, one Traccar link each), SIM cards (unique ICCID), lifecycle steps |
| `subscriptions` | Company subscriptions: plan, cycle, status, price per vehicle, vehicle limit, dates |
| `tracking_events` | Events forwarded by Traccar, normalized, one row per event (repeats dropped), kept `EVENT_KEEP_DAYS` days (default 180), stamped with the device's company |
| `former_members` | Users taken out of a company, so they stay view only instead of falling back to single-account rules |

Fleet records (`business_records` for work orders, inspections, installs and loads) carry `tenant_id`, the company that owned the vehicle when the record was made. See the security review for what happens when a device moves between companies.

**Known limits.** Vehicle isolation still follows Traccar's permissions: a company's users see the vehicles Traccar links to each of them. If two people edit the same record at once, the last save wins (both are in the audit log). Row level security blocks outside access but does not separate tenants; the server does that.

## Target

Add the entities from the handover as proper tables: tenant, user, role, membership, vehicle, equipment, device, SIM, installation, work order, inspection, subscription, invoice, support ticket. Move records out of `business_records` one type at a time, each with its own migration.

**Tracking adapter.** Built in phase 4 (above). Next: move the screens from Traccar's raw format to `/api/vehicles`.

**Regulatory integration.** A separate module with its own queue, retries and audit log. It should not be written until the authority provides the official specification. Phase 8 added only a readiness check of our own data (`/api/readiness`); see docs/REGULATORY_READINESS.md.

## Answer sizes (review finding 2)

Vercel refuses any function answer over 4.5 MB. So:

- `GET /api/store` sends the last 31 days (`?days=` up to 366) plus everything still open (open work orders and tickets, unpaid invoices), newest first, within a 3 MB budget. Lists that were cut short are named in `more`. Loads are not sent here.
- `GET /api/store?c=<list>&before=<ISO>` sends the next page of one list, older than `before`, within the same budget. Loads come only this way. The screens show "تحميل الأقدم" when `more` is set.
- `GET /api/vehicles?id=&from=&to=` sends a compact route (`[time, lat, lon, km/h, course, ignition]`, about 65 bytes a point), thinned evenly to 20,000 points with the first and last fix kept. `&detail=1` gives full positions with engine readings, at most 3,000. Route playback uses the compact route.
- A backup exported from the browser holds only the records loaded on screen; staff take full backups from PostgreSQL.
