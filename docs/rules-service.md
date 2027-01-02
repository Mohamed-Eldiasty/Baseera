# Alert rules round the clock (gap 17)

Until now a company's alert rules (idle, speed, silent device, low fuel) lived in each person's browser and were only judged
while someone had the platform open. This draft keeps them on the server per company and judges them round the clock.

## What is judged

| Rule | Alert | Episode ends | Needs |
|---|---|---|---|
| Speed | faster than the company's limit for the vehicle's class (light, trucks and buses, heavy equipment) on a valid fix | under the limit less 5 km/h | speed and a GPS fix |
| Idle | engine running and standing for the company's minutes | moves, key off, or state unknown | the key signal and the supply voltage |
| Silent device | no record for the company's minutes | the next record | a device that has reported at least once |
| Low voltage | supply under the company's line for 12 V or 24 V for 10 minutes | 0.3 V above the line | supply voltage; off until the company sets a line |
| Low fuel | fuel level under the company's percent | 5 points above it | a fuel level the device really sends |
| Temperature | sensor 1 (temp1) over the company's limit for 5 minutes | 1 °C under it | a temperature sensor; off until the company sets a limit |
| Geofence | the receiver's own enter and exit events | | areas drawn in the platform |

Each alert goes out once per episode. Its id is the device, the rule and the moment the episode began, and the platform keeps a
given id once (`tracking_events` unique `(source, source_event_id)`), so a repeated post is never sent twice.

Idle follows `tracking-platform/sensors/idle-vs-stop.md` (Dec 31, 2026): the key signal is the one set on the device
(`engineSource`) or, if none, the one the vehicle's own last two days show to follow the key (the same test as the app's
`engCheck`). Key on and at or over the line = idle; the line is `engineOnV` on the device, otherwise 27 V on a 24 V vehicle.
A 12 V vehicle has no measured line yet and gets no idle alert until one is set. A missing reading is never guessed: no state,
no alert. This was checked only on the four 24 V test trucks.

## Where it runs and why

A small service beside the receiver on the tracking server (`scripts/rules-worker.mjs`, logic in `api/_rules.js`), not on Vercel:

- All 12 functions of the Vercel free plan are used, and its scheduled calls run once a day at most.
- A call every minute from outside would keep the database awake all day; the service keeps its working state on its own disk
  and reaches the platform only to read the rules (every 10 minutes) and to post an alert.
- The receiver's API answers on the same machine only, so reading every vehicle's newest record is a local call.

Every 20 seconds it reads `/api/devices` and `/api/positions` (newest record of each device) from the receiver, judges each
device of a company that saved rules, and posts alerts to `/api/events-hook` with the forward secret. The platform keeps the alert
in the company of the device at that moment and sends it to the alert's WhatsApp numbers (`alertWhatsapp`,
`alertWhatsapp_<type>`; the speed and silent-device rules also use the overspeed and offline numbers).

Limitation: it sees the newest record every 20 seconds, so a speed peak between two reads that the device reported and
overtook within those seconds is missed. The receiver's own overspeed event still sees every record; see "Double alerts".

## Company rules on the server

- `GET /api/alertrules` for any member of a company; `POST {rules}` for its account admin and fleet manager only.
  Kept as `config` `alertRules:<company>` with the company on the record; each company reads and changes only its own.
- The alerts screen loads them for a company account, saves changes back, and shows that they run round the clock.
  Platform staff and the simulation keep rules in the browser as before.
- Suspended companies are not judged. Devices with no company, or whose company saved no rules, get no service alerts.

## Double alerts

While the service is running (it asked for the rules within 30 minutes), the receiver's own `deviceOffline` and
`deviceOverspeed` events for a company with server rules are kept in the log but not sent, so one happening is one message.
If the service stops, they are sent again by themselves within 30 minutes. A trial run (`DRY_RUN=1`) does not count as running.
Geofence events keep the company's switch and each area's enter and exit boxes.

If `ALERT_TYPES` is set on Vercel, the new rule types are still sent (they are added to the list in the code).

## After a restart, late records

- What it has sent is remembered in `state.json` (written whole or not at all). A restart sends nothing again.
- On a first start with nothing remembered, whatever is already true is taken as sent.
- A record older than 10 minutes when read (a device sending a stored batch after a dead zone) is never judged.
- If most devices go quiet at once (at least 10 devices, more than half), that is our receiver or network, not the vehicles:
  no silent-device alerts until it passes.
- An alert the platform could not take is kept and posted again for up to an hour.

## What it uses (SIMULATED, made-up vehicles)

`node scripts/rules-bench.mjs 800 1600` on the development machine (4 cores), 24 passes 5 seconds apart, every vehicle idle
with the engine running, half of them speeding, a tenth silent, idle set to 1 minute so each vehicle posts an alert:

| Vehicles | CPU per pass | CPU share at one pass per 20 s | Peak memory | State file | Slowest pass |
|---|---|---|---|---|---|
| 800 | 0.042 s | 0.2% of one core | 93 MB | 94 KB | 0.5 s |
| 1,600 | 0.073 s | 0.4% of one core | 112 MB | 188 KB | 0.8 s |

Most of the memory is Node itself (73 MB with 200 vehicles). Not measured: the cost on the receiver of answering
`/api/positions` for every device every 20 seconds, and of the engine check (two days of one vehicle's records, one vehicle per
pass, each vehicle once a day; none for a vehicle with `engineSource` set). Put these figures beside the receiver's own
(`tracking-platform/receiver/load-test.md`) before installing.

## Limits on the server, so it cannot slow or stop the receiver

The systemd unit (`rules-service.sh install`) runs it as its own user `trackstations-rules` with:
`MemoryHigh=192M`, `MemoryMax=256M`, Node heap 160 MB, `CPUQuota=25%`, `Nice=10`, idle disk priority, at most 32 tasks;
the whole disk read-only except its state folder, no access to `/root` or the receiver's settings, data and logs.
If it fails, systemd restarts it after 30 seconds; the receiver does not depend on it in any way.

It reads the receiver with its own account `rules-reader@localhost`: read only, no commands, linked to the devices it must see.
The service never has the receiver's administrator account, and it only sends GET requests to the receiver.

### A vehicle added later, from the platform

Vehicles are added from the platform, so nothing on the server has to run again:

- Every rules refresh (10 minutes), the service compares the platform's vehicles in companies that saved rules with the
  vehicles its receiver account can see, and posts the ids it cannot see to `POST /api/events-hook?link=1` (same secret).
- The platform links each of them to `rules-reader@localhost` with the administrator account it already has for the receiver
  (`TRACCAR_ADMIN_USER`), only for ids it lists itself in such a company, at most 500 a time, and only when that account is
  read only and not an administrator. A new vehicle gets rule alerts within about 10 minutes.
- What could not be linked (no administrator account set, the read-only account missing, a receiver error) is saved, and the
  alerts screen shows it: to the company, how many of its vehicles the service cannot read; to platform staff, the count
  across companies. It also goes to the service's log. The warning clears at the next refresh once they are linked.
- The check runs in a trial run too, so linking happens before `on`.

The install script makes the account, as root, with the receiver's administrator account from the server's secrets file.

## Install, trial, switch off, remove (each needs his yes)

The service comes as a package built from one commit, like the receiver's update package: `trackstations-rules-<commit>.tar.gz`
with its `.sha256`, holding `rules-service.sh`, the two files from that commit, `VERSION` and `SHA256SUMS`. Nothing is downloaded
on the server, so install and updates keep working once the repository is closed. The package, the script and the builder
(`build-rules-package.sh <repository> <commit>`) are in the project files under `tracking-platform/receiver/` (not in the
repository while it is public). Order:

1. This draft merged and live on the platform (the new `/api/alertrules` and the new `/api/events-hook`). The package is then
   built from the live commit.
2. Upload the package to `/root`, check it (`sha256sum -c trackstations-rules-<commit>.tar.gz.sha256`), unpack it, and run
   `bash trackstations-rules-<commit>/rules-service.sh install`. It checks every file against `SHA256SUMS` first and refuses a
   package with a changed file. It installs Node.js from Ubuntu if missing, the files, the user, the read-only receiver account
   and the unit. Nothing starts. The platform's address is the one the receiver already forwards its events to; where that is not
   set, `SITE_URL=https://... bash ... install`.
3. `bash /opt/trackstations-rules/rules-service.sh dry`: runs and writes alerts to its log only
   (`journalctl -u trackstations-rules -f`). The platform is not told it runs, so the receiver's own alerts stay as they are.
4. `... on`: alerts are posted.
5. `... off`: stops it; the receiver is not touched and its own offline and overspeed alerts return within 30 minutes.
   `status` shows the version, the mode and the last log lines.
6. `... remove`: stops it and deletes the unit, the files, its state, its user and the read-only receiver account. Node.js stays
   (remove it with apt if nothing else uses it). The platform then works exactly as before the service.

Installing again is safe: from a newer package it is an update (the files are swapped in whole and a running service restarts in
the same mode); after an install that stopped half way, or with the env file gone, the read-only account is kept and given a new
password.

### Tried on a test machine (Jan 2, 2027)

A clean Ubuntu 24.04 machine with systemd, the receiver 6.18.1-2 installed from its package with `install-receiver.sh`, and this
draft's platform (`local-server.mjs`) on the same machine; made-up Teltonika records. Node.js 18.19 came from Ubuntu. What ran:
a package with one changed file refused; install refused with no platform address; install, `dry` (an overspeed written to the
log only), a vehicle added through the platform's own device and registry calls linked to the read-only account by the service
by itself (with `RULES_REFRESH_MIN=1` for the trial, so within a minute), `on` (the alert posted and kept by the platform, which
then showed the service as running), `off` (receiver still running), install again with the env file deleted and with its
password line deleted (account kept, new password, the service signed in), `remove` (account, user, files gone, receiver
running), install again after `remove`, and an install over a running service. Not tried: the real server, the real platform,
WhatsApp, the cost on the receiver with many vehicles.

On the platform side, a company's rules stay saved; with no service running they are used by the open screen only, as before.

## Tests

- `tests/rules.test.mjs`: every rule, once per episode, no alert without a reading, late batches, first start, quiet network.
- `tests/rules-service.test.mjs` (JSON file and PostgreSQL): rules per company and role, the secret, one company's alert not
  seen by the other, a repeated post not sent twice, no alert for a company without rules, the receiver's own alerts muted only
  while the service runs, geofence switches, and the service end to end against a made-up receiver.
