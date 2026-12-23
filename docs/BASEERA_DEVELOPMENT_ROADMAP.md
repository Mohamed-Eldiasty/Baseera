# Baseera: Development Roadmap

## ملخص بالعربية

الأولوية: نشر هذه النسخة بأمان، ثم توحيد العمل على platform.html، ثم أول جهاز حقيقي (FMC130)، ثم بناء العملاء والصلاحيات.

## 1. Critical: put this branch into use

- [ ] Create the PostgreSQL database and its tables
- [ ] Set `DATABASE_URL`, `FORWARD_SECRET` and `CRON_SECRET` on Vercel
- [ ] Add the secret to Traccar's event forwarding address
- [ ] Try a preview deployment against a test Traccar server
- [ ] Move old browser records from Settings, on each PC that has them
- [ ] Make the repository private

## 2. High: one platform, one live device

- [x] One platform: `platform.html`
- [x] Separate customer accounts, customer switcher, locked vehicles
- [ ] Bring over the English version and the best screens from the embedded platform, which stays as a demo
- [ ] Several users under one company, sharing tickets and invoices
- [ ] Filter geofences and alert rules by customer
- [ ] Remove sample records from live mode
- [ ] FMC130: SIM, APN, server address, port 5027, then confirm a real position in Traccar. A device in the field cannot reach a Traccar server at `127.0.0.1`, so it needs a public address
- [x] Run the tests automatically on every pull request (phase 2)
- [x] Sign-in attempt limit, 7-day session, browser security headers, private vehicle count on the status page (phase 2)

## 3. High: tenants and roles

- [x] Tenant, membership and role tables; backend checks for Super Admin, Tenant Admin, Fleet Manager, Maintenance Manager, Dispatcher, Viewer (phase 3: `db/migrations/002`, `api/_roles.js`, `/api/tenants`)
- [x] Audit log readable by administrators (`/api/audit`)
- [ ] Screens: companies and members in the Customers screen, audit log screen
- [ ] Tenant admins add their own users (today Baseera staff do it)
- [ ] Move business records to their own tables

## 4. Medium: fleet, maintenance and analytics

- [x] Tracking adapter and engine data model (SPN list, units, quality), connection state, history, stored events (phase 4: `api/_tracking.js`, `/api/vehicles`, `db/migrations/003`)
- [ ] Screens read `/api/vehicles` instead of Traccar's raw attributes
- [ ] Confirm the FMC130 / CAN adapter IO numbers on a real device, then set `TRACKING_ATTRIBUTE_MAP`
- [x] Device lifecycle: purchased, in stock, assigned, installed, active, faulty/replaced, retired (phase 5: `db/migrations/004`, `/api/registry`)
- [x] Vehicle and equipment register, device inventory, SIM register, IMEI import with check-digit test, link to Traccar by IMEI
- [ ] Registry screens (inventory, SIMs, device history) and moving the old onboarding sheet to `/api/registry` import
- [ ] SIM renewal reminders from `sims.renewal_date`
- [ ] Installation photo upload
- [x] Tonnage: load records, target per vehicle per day. **Productivity % = actual tonnage / target tonnage x 100**. Operating hours are reported separately as utilization (phase 6: `/api/analytics`)
- [x] Reliability, utilization, fuel and engine state on the server, with each definition written down (phase 6)
- [ ] Reliability definitions agreed with the owner: a vehicle with planned hours per day uses them; without, 24 calendar hours a day
- [ ] Screens: switch the Reliability tab to `/api/analytics` (today's screen divides all downtime, preventive included, by failures for MTTR), add a loads entry form and productivity view
- [ ] Test FMC650 and VL863 for CAN data before promising it

## 5. Medium: commercial

- [x] Subscriptions per company, monthly billing run from active devices, MRR/ARR, onboarding steps, support SLA (phase 7: `/api/accounts`)
- [ ] One source for packages and prices: the plans list feeds subscriptions; the website's price page still has its own figures
- [ ] Screens for accounts, billing run and SLA
- [ ] Quotations and contracts
- [ ] Billing through a ZATCA-compliant provider (platform invoices are marked as not e-invoices)
- [ ] SLA targets agreed with the owner (defaults are placeholders: urgent 2/24 h, high 4/48 h, normal 8/72 h)

## 6. Regulatory readiness

- [x] Readiness check on our own data: company CR/VAT, plate, sequence number, VIN, one fitted device, linked, reporting (phase 8: `/api/readiness`, docs/REGULATORY_READINESS.md). No integration and no approval claimed
- [ ] Confirm TGA requirements and data hosting rules with the authority
- [ ] Obtain the official integration specification, then build the module

## 7. Screens for phases 3 to 8

- [x] Companies and members with roles, device/SIM/vehicle registry with Excel import and lifecycle steps, live vehicles with engine readings and fault codes (`assets/platform-company.js`)
- [ ] Maintenance and analytics from `/api/analytics` (replaces the browser's own MTTR maths), daily loads form
- [ ] Subscriptions and SLA from `/api/accounts`, audit log, readiness checklist
- [ ] English version of the platform screens (the platform is Arabic only today)

## Decisions needed from the owner

1. Where will PostgreSQL and Traccar be hosted?
2. Which legal entity will own the service?
