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
