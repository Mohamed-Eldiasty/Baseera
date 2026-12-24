# Baseera: Security Review

## ملخص بالعربية

أُغلقت الثغرات الأخطر في هذا الفرع. لا تفتح المنصة لعملاء خارجيين قبل إنهاء البنود "قبل أول عميل". المستودع عام، والأفضل تحويله إلى خاص.

## Fixed and tested on this branch

| Area | Change |
|---|---|
| Traccar proxy | Plain path segments only: `..`, encoded dots, backslashes, `?` and `//` are refused |
| Alerts and monthly report | Closed unless their secret is set; constant-time comparison |
| Business data | Every request is checked against the Traccar session. Records are limited by vehicle or owner in the database query |
| Input | Each field is on an allowed list with a type and length. Batches save completely or not at all |
| Invoices | Administrator only. Amounts are calculated on the server and cannot change after issue. Ownership uses the account id, because customers can rename themselves |
| Website forms | 20 submissions per visitor per hour when the database is set |
| Customers | Only administrators can change vehicles, links and accounts, or send commands |
| Local server | Serves site files only: no scripts, data, or project files |

The tests cover one company reading, editing, or taking over another company's records.

### A tracking device that moves between companies (review finding 1)

`tests/isolation.test.mjs` repeats the move: company A's device goes back to stock, then to company B's truck.

| Area | Now |
|---|---|
| Work orders, inspections, installs, loads | Each record is stamped with the company that owned the vehicle when it was made (migration `008`, which also stamps older records from the registry). A company reads its own records, plus unstamped ones for its vehicles, never another company's. It keeps its records after the device leaves, and can still close them; it cannot add new ones for a vehicle it no longer tracks |
| Overwriting | A company cannot save over a record that belongs to another company (404), or attach a new one to a vehicle the registry gives to another company (403) |
| Traccar history | When a device leaves a company, the registry renames its Traccar device to `IMEI-archived-<time>` (it keeps the old company's positions and stops receiving data) and creates a fresh Traccar device for the IMEI. The registry shows the new Traccar id. If Traccar refuses, the move is refused and nothing changes |
| Forwarded events | Stamped with the device's company; each company sees only its own |
| Device history | Company users see only the steps made while the device was theirs, without staff notes. SIM details stay staff only |
| Removed members | A user taken out of a company reads nothing through Baseera (store, vehicles, analytics, registry, Traccar reads) and writes nothing, until added to a company again (`former_members`). Sign-in still works so the screen can say why. Staff should also unlink their devices in Traccar (review finding 5) |
| Suspended companies | Every read and write is refused except sign-in, including Traccar positions and reports through the proxy (review finding 4) |
| Suspended company | Also refused through `/api/traccar` reads (devices, positions, reports, events). If the database cannot be reached, reads continue and the error is logged |
| `/permissions/bulk` | Checked like `/permissions`: no `userId` or `managedUserId` |

Staff step that stays manual: in Traccar, link the new company's users to the **new** Traccar device id shown in the registry, never to the archived one, and leave the old company linked to the archived device if it should keep its trip history. Traccar's own permissions decide which routes a user can read.

If Traccar renames and creates the device but the registry save then fails, Traccar is left with the archived device plus a new one that the registry does not know. The error is logged; `link` in the registry finds the new device by IMEI.

## Before the first external customer

1. **Make the GitHub repository private.** It is public today.
2. Retire the shared `DASHBOARD_KEY` live mode, or keep it strictly internal.
3. In the Customers screen, lock every older account marked "يقدر يعدّل المركبات".
4. Keep Traccar's own web page closed to customers. There, even a locked account can still detach itself from a vehicle.
5. ~~Limit repeated sign-in attempts, and shorten the 30-day session.~~ Done in phase 2: 20 attempts per visitor per 15 minutes (needs the database), 7-day session (`SESSION_DAYS`).
6. Set up database backups and test restoring one.
7. Complete the privacy policy with a lawyer: retention period, contact details, hosting location, driver notification.

## Later

- ~~Add browser security headers~~ (phase 2: `nosniff`, same-site framing only, referrer policy, no camera/microphone/location). Still open: a content security policy, and fixed checksums for the map, spreadsheet and QR libraries.
- Upload installation photos to private storage.
- ~~Restrict `/api/status` to up/down only.~~ Done in phase 2.
- Two-step sign-in for administrators.

## Secrets

A pattern search of the current files found no passwords or keys. Older commits were not searched. `.gitignore` now excludes `.env` files and local data. `start-local.bat` is still tracked, so it must never be committed with real values.
