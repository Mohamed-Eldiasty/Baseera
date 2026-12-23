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
| Local server | Serves site files only: no scripts, data, or project files |

The tests cover one company reading, editing, or taking over another company's records.

## Before the first external customer

1. **Make the GitHub repository private.** It is public today.
2. Retire the shared `DASHBOARD_KEY` live mode, or keep it strictly internal.
3. Create customer accounts with a device limit and without the right to delete vehicles.
4. Stop customers from setting alert WhatsApp numbers freely: messages are sent on Baseera's account.
5. Confirm on the real Traccar server that a customer account sees only its own vehicles, users and notifications.
6. Limit repeated sign-in attempts, and shorten the 30-day session.
7. Set up database backups and test restoring one.
8. Complete the privacy policy with a lawyer: retention period, contact details, hosting location, driver notification.

## Later

- Add browser security headers and fixed checksums for the map, spreadsheet and QR libraries.
- Upload installation photos to private storage.
- Restrict `/api/status` to up/down only.
- Two-step sign-in for administrators.

## Secrets

A pattern search of the current files found no passwords or keys. Older commits were not searched. `.gitignore` now excludes `.env` files and local data. `start-local.bat` is still tracked, so it must never be committed with real values.
