#!/usr/bin/env node
// The rules service: judges each company's alert rules round the clock, with nobody's screen open (gap 17, Jan 2027).
// It runs beside the receiver on the tracking server, reads the receiver's own API on the same machine, and sends each alert
// once to the platform's /api/events-hook, which keeps it in the company's alert log and sends it to the alert's WhatsApp numbers.
// The rules themselves are in api/_rules.js (tested in tests/rules.test.mjs); this file only reads, remembers and posts.
// Node 18 or newer, no packages. Install, limits and removal: docs/rules-service.md.
//
// Settings (environment; on the server they come from /etc/trackstations-rules.env, readable by root only):
//   RECEIVER_URL      the receiver's API on this machine, default http://127.0.0.1:8082
//   RECEIVER_USER, RECEIVER_PASS   a receiver account that can read every device (read-only account: docs/rules-service.md)
//   SITE              the platform, e.g. https://example.vercel.app
//   FORWARD_SECRET    the same secret the receiver uses to forward its events to the platform
//   STATE_DIR         where it remembers what it has sent, default /var/lib/trackstations-rules
//   POLL_SECONDS      how often it reads the newest records, default 20
//   RULES_REFRESH_MIN how often it reads the companies' rules from the platform, default 10
//   CHECKS_PER_POLL   vehicles whose own two days of records are read per pass to learn which signal follows the key, default 1
//                     (the heaviest read on the receiver; a vehicle with engineSource set on it is never read this way)
//   DRY_RUN=1         write the alerts to the log and send nothing (the platform is not told the service runs)
//
// Vehicles added later: each time it reads the rules it compares the platform's vehicles (in companies with rules) with the
// ones its receiver account can read, and sends the missing ones to the platform (POST /api/events-hook?link=1), which links
// them to that read-only account. What could not be linked shows as a warning on the alerts screen. Nothing to do on the server.
//   ONCE=1            one pass and stop (tests)
//   VERBOSE=1         one line per pass: vehicles, alerts, how long it took
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { judge, quiet, engineCheck, recordOf } from '../api/_rules.js';

const env = process.env;
const C = {
  receiver: (env.RECEIVER_URL || 'http://127.0.0.1:8082').replace(/\/$/, ''),
  auth: 'Basic ' + Buffer.from(`${env.RECEIVER_USER || ''}:${env.RECEIVER_PASS || ''}`).toString('base64'),
  site: (env.SITE || '').replace(/\/$/, ''), secret: env.FORWARD_SECRET || '',
  dir: env.STATE_DIR || '/var/lib/trackstations-rules',
  poll: Math.max(5, Number(env.POLL_SECONDS) || 20) * 1000,
  refresh: Math.max(1, Number(env.RULES_REFRESH_MIN) || 10) * 60000,
  checks: Math.max(0, Math.min(20, Number(env.CHECKS_PER_POLL ?? 1))),
  dry: env.DRY_RUN === '1', once: env.ONCE === '1', verbose: env.VERBOSE === '1',
};
const CHECK_EVERY_MS = 24 * 3600000, CHECK_DAYS = 2, OUTBOX_KEEP_MS = 3600000;
const log = (...a) => console.log(new Date().toISOString(), ...a);

if (!C.site || !C.secret) { console.error('SITE and FORWARD_SECRET are needed'); process.exit(2); }

// ---- what it remembers: per device the last record judged and the open episodes, the engine check, and unsent alerts
const FILE = join(C.dir, 'state.json');
let S = { v: 1, devices: {}, checks: {}, outbox: [] }, prime = false;
try { S = { ...S, ...JSON.parse(readFileSync(FILE, 'utf8')) }; }
catch (e) { if (e.code !== 'ENOENT') log('state not read, starting as new:', e.message); prime = true; }
function save() {
  mkdirSync(C.dir, { recursive: true });
  const tmp = FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(S)); renameSync(tmp, FILE); // never half a file after a stop
}

async function receiver(path) {
  const r = await fetch(C.receiver + path, { headers: { Authorization: C.auth, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`receiver ${path.split('?')[0]}: ${r.status}`);
  return r.json();
}
async function platform(method, path, body) {
  const r = await fetch(C.site + path, { method, headers: { 'x-forward-secret': C.secret, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}

// ---- the companies' rules and which company each device is in, read every RULES_REFRESH_MIN; the last good copy is kept
let RULES = null, rulesAt = 0;
async function refreshRules() {
  if (RULES && Date.now() - rulesAt < C.refresh) return;
  try {
    const r = await platform('GET', '/api/events-hook?rules=1' + (C.dry ? '&dry=1' : ''));
    if (!r.ok || !r.j?.companies) throw new Error('rules: ' + r.status);
    RULES = r.j; rulesAt = Date.now();
  } catch (e) { log('rules not read, keeping the last copy:', e.message); rulesAt = Date.now() - C.refresh + 60000; } // try again in a minute
}

const engineOf = d => {
  const a = d?.attributes || {}, v = Number(a.engineOnV);
  return { source: ['in1', 'ignition', 'none'].includes(a.engineSource) ? a.engineSource : null, onV: isFinite(v) && v > 5 && v < 40 ? v : null };
};

// Which signal follows the key on a vehicle, from its own last two days, a few vehicles per pass, again each day
async function engineChecks(devices) {
  const now = Date.now(), due = devices.filter(d => !engineOf(d).source && !(now - (S.checks[d.id]?.at || 0) < CHECK_EVERY_MS))
    .sort((a, b) => (S.checks[a.id]?.at || 0) - (S.checks[b.id]?.at || 0)).slice(0, C.checks);
  for (const d of due) {
    try {
      const from = new Date(now - CHECK_DAYS * 86400000).toISOString(), to = new Date(now).toISOString();
      const list = await receiver(`/api/positions?deviceId=${d.id}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const c = engineCheck((Array.isArray(list) ? list : []).map(recordOf).filter(Boolean));
      S.checks[d.id] = { at: now, src: c.src, sys: c.sys };
    } catch (e) { log('engine check not read for device', d.id, e.message); S.checks[d.id] = { at: now - CHECK_EVERY_MS + 3600000, src: null, sys: null }; }
  }
}

// The platform's vehicles that this service's receiver account cannot read yet: the platform links them (and warns if it can't)
let readerFor = null, lastMissing = null;
async function checkReader(devices) {
  if (readerFor === RULES.at) return;
  readerFor = RULES.at;
  const visible = new Set((Array.isArray(devices) ? devices : []).map(d => Number(d.id)));
  const missing = Object.keys(RULES.devices).map(Number).filter(id => !visible.has(id));
  if (!missing.length && lastMissing === 0) return; // nothing new to tell
  try {
    const r = await platform('POST', '/api/events-hook?link=1', { missing });
    if (!r.ok) throw new Error(String(r.status));
    lastMissing = r.j.missing?.length ?? missing.length;
    if (missing.length) log('vehicles this service could not read:', missing.length, 'linked now:', r.j.linked ?? 0, r.j.error ? '(' + r.j.error + ')' : '');
  } catch (e) { log('vehicles not reported to the platform:', e.message); readerFor = null; }
}

async function send(a, device, pos) {
  const body = { source: 'rules', id: a.id, event: { type: a.type, deviceId: device.id, eventTime: new Date(a.time).toISOString(), attributes: a.attributes },
    device: { id: device.id, name: device.name, uniqueId: device.uniqueId, attributes: device.attributes || {} }, position: pos || null };
  if (C.dry) { log('DRY RUN alert', a.type, 'device', device.id, device.name, JSON.stringify(a.attributes)); return true; }
  try {
    const r = await platform('POST', '/api/events-hook', body);
    if (r.ok) { log('alert', a.type, 'device', device.id, r.j.duplicate ? '(kept already)' : `sent to ${r.j.sent ?? 0}`); return true; }
    if (r.status >= 400 && r.status < 500) { log('alert refused', a.type, device.id, r.status, r.j.error || ''); return true; } // not sent again
    throw new Error(String(r.status));
  } catch (e) { log('alert not delivered, kept to try again:', a.type, device.id, e.message); S.outbox.push({ body, at: Date.now() }); return false; }
}

async function pass() {
  await refreshRules();
  if (!RULES) return;
  // alerts that could not be delivered earlier go first; the platform keeps each one once by its id
  const waiting = S.outbox.filter(x => Date.now() - x.at < OUTBOX_KEEP_MS); S.outbox = [];
  for (const x of waiting) {
    const r = await platform('POST', '/api/events-hook', x.body).catch(() => null);
    if (!r || r.status >= 500) S.outbox.push(x);
  }
  const [devices, positions] = await Promise.all([receiver('/api/devices'), receiver('/api/positions')]);
  await checkReader(devices);
  const posOf = new Map((Array.isArray(positions) ? positions : []).map(p => [p.deviceId, p]));
  const mine = (Array.isArray(devices) ? devices : []).filter(d => RULES.devices[d.id] != null && RULES.companies[RULES.devices[d.id]] && !d.disabled);
  await engineChecks(mine);
  const now = Date.now(), all = [];
  let sent = 0;
  for (const d of mine) {
    const rules = RULES.companies[RULES.devices[d.id]], s = (S.devices[d.id] ??= {});
    if (s.company !== RULES.devices[d.id]) { for (const k of Object.keys(s)) delete s[k]; s.company = RULES.devices[d.id]; } // moved to another company
    all.push({ device: d, s, rules });
    const p = posOf.get(d.id);
    for (const a of judge(s, d, p, rules, { now, check: S.checks[d.id] || null, engine: engineOf(d), prime })) { await send(a, d, p); sent++; }
  }
  const q = quiet(all, { now, prime });
  if (q.held) log('most devices are quiet at once: no silent-device alerts until it passes');
  for (const a of q.alerts) { const d = all.find(x => x.device.id === a.deviceId).device; await send(a, d, posOf.get(d.id)); sent++; }
  // forget devices no longer in a company with rules
  for (const id of Object.keys(S.devices)) if (!mine.some(d => String(d.id) === id)) { delete S.devices[id]; delete S.checks[id]; }
  if (prime) log('first pass after a start with nothing remembered: what is already true is taken as sent, not sent');
  prime = false;
  save();
  return { devices: mine.length, sent };
}

let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { stopping = true; log('stopping'); });
log('rules service started', C.dry ? '(dry run: nothing is sent)' : '', 'every', C.poll / 1000, 's');
do {
  const t0 = Date.now();
  try { const r = await pass(); if (C.once || C.verbose) log('pass', JSON.stringify({ ...r, ms: Date.now() - t0 })); }
  catch (e) { log('pass failed:', e.message); }
  if (C.once) break;
  while (!stopping && Date.now() - t0 < C.poll) await new Promise(r => setTimeout(r, 500));
} while (!stopping);
if (existsSync(C.dir)) save();
