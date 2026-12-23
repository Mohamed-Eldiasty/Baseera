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

## Database

| Table | Purpose |
|---|---|
| `business_records` | One row per record: collection, id, vehicle, owner, content (JSON), who and when |
| `audit_log` | Every create, update and import, before and after, saved together with the change |
| `counters` | Invoice numbers without gaps or duplicates |
| `rate_limits` | Limits website form submissions and sign-in attempts. Visitor addresses are stored only as a hash |
| `tenants`, `memberships` | Companies, and which Traccar account belongs to which company with which role |

**Known limits.** Vehicle isolation still follows Traccar's permissions: a company's users see the vehicles Traccar links to each of them. If two people edit the same record at once, the last save wins (both are in the audit log). Row level security blocks outside access but does not separate tenants; the server does that.

## Target

Add the entities from the handover as proper tables: tenant, user, role, membership, vehicle, equipment, device, SIM, installation, work order, inspection, subscription, invoice, support ticket. Move records out of `business_records` one type at a time, each with its own migration.

**Tracking adapter.** Screens should use Baseera's own format instead of Traccar's:

`{ vehicleId, source, deviceModel, time, position, signals: { engineRpm: { value, unit, time, spn, quality } } }`

A signal the vehicle does not send stays missing. It is never filled in with zero or an estimate.

**Regulatory integration.** A separate module with its own queue, retries and audit log. It should not be written until the authority provides the official specification.
