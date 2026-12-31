// Tracking adapter: turns what a tracking server reports into one normalized vehicle shape.
// Today the only source is Traccar. A second source (another server or a device vendor) gets its own
// `from<Source>` function that returns the same shape, so screens and reports never read raw attributes.
//
// Rule: a signal is only filled when the device actually reported it. Nothing is estimated or made up.
// A missing value stays missing (no key in `signals`), so a screen shows "not reported", never a zero.

// Engine signals by J1939 SPN. `key` is the Traccar attribute name, `scale` turns its unit into `unit`.
// Signals without a Traccar key are only filled through TRACKING_ATTRIBUTE_MAP (see README.txt).
export const SIGNALS = {
  engineRpm:        { spn: 190, unit: 'rpm', key: 'rpm', min: 0, max: 8000 },
  engineHours:      { spn: 247, unit: 'h', key: 'hours', scale: 1 / 3600000, min: 0, max: 1e6 },
  engineLoad:       { spn: 92, unit: '%', key: 'engineLoad', min: 0, max: 125 },
  engineTorque:     { spn: 513, unit: '%', min: -125, max: 125 },
  coolantTemp:      { spn: 110, unit: '°C', key: 'coolantTemp', min: -40, max: 210 },
  oilPressure:      { spn: 100, unit: 'kPa', min: 0, max: 1000 },
  fuelRate:         { spn: 183, unit: 'L/h', min: 0, max: 3213 },
  // Traccar 6.11 and later send the level as fuelLevel (%) and fuel as litres in the tank (review finding 8)
  fuelLevel:        { spn: 96, unit: '%', key: 'fuelLevel', min: 0, max: 100 },
  fuelVolume:       { spn: null, unit: 'L', key: 'fuel', min: 0, max: 5000 },
  fuelUsed:         { spn: 250, unit: 'L', key: 'fuelUsed', min: 0, max: 2.1e8 },
  vehicleDistance:  { spn: 245, unit: 'km', key: 'odometer', scale: 1 / 1000, min: 0, max: 2.1e7 },
  wheelSpeed:       { spn: 84, unit: 'km/h', key: 'obdSpeed', min: 0, max: 250 },
  // SPN 168 is the vehicle supply, which reaches the tracker as Traccar `power` (external power).
  // The tracker's own backup battery (Traccar `battery`) is a different reading: see ioFrom.
  batteryVoltage:   { spn: 168, unit: 'V', key: 'power', min: 0, max: 60 },
};

// Optional extra mapping, e.g. {"io89":"fuelLevel","io4135":"oilPressure"} for a device's raw IO numbers.
// Each value may also be {"signal":"fuelLevel","scale":0.1}. Unknown signal names are ignored.
export function attributeMap(raw = process.env.TRACKING_ATTRIBUTE_MAP) {
  if (!raw) return {};
  let m; try { m = JSON.parse(raw); } catch { console.error('TRACKING_ATTRIBUTE_MAP is not valid JSON'); return {}; }
  const out = {};
  for (const [attr, v] of Object.entries(m || {})) {
    const signal = typeof v === 'string' ? v : v?.signal, scale = typeof v === 'object' && Number(v.scale) || 1;
    if (SIGNALS[signal] && /^[A-Za-z0-9_]{1,40}$/.test(attr)) out[signal] = { attr, scale };
  }
  return out;
}

// Minutes without a message before a vehicle counts as "stale" (still online for Traccar, but quiet).
export const staleMinutes = () => Math.min(1440, Math.max(1, Number(process.env.TRACKING_STALE_MINUTES) || 15));

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : undefined);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// Engine signals from one Traccar position. Values outside the physical range are kept but marked,
// so a bad sensor shows up as a fault instead of a believable number.
export function signalsFrom(attributes = {}, time = null, extra = attributeMap()) {
  const out = {};
  for (const [name, s] of Object.entries(SIGNALS)) {
    const m = extra[name], attr = m ? m.attr : s.key;
    if (!attr) continue;
    const raw = num(attributes[attr]);
    if (raw === undefined) continue;
    const value = round(raw * (m ? m.scale : s.scale || 1));
    out[name] = { value, unit: s.unit, spn: s.spn, time, source: attr, quality: value < s.min || value > s.max ? 'out_of_range' : 'ok' };
  }
  return out;
}

// Fault codes as the device sent them. Traccar gives OBD codes in `dtcs` (text, comma or space separated).
// J1939 DM1 (SPN + FMI) is only read when a device reports it in `dm1` as a list; nothing is decoded by guess.
export function faultsFrom(attributes = {}) {
  const out = [];
  if (typeof attributes.dtcs === 'string')
    attributes.dtcs.split(/[\s,;]+/).filter(c => /^[PCBU][0-9A-F]{4}$/i.test(c)).forEach(code => out.push({ standard: 'obd2', code: code.toUpperCase() }));
  if (Array.isArray(attributes.dm1))
    attributes.dm1.forEach(f => { const spn = num(f?.spn), fmi = num(f?.fmi);
      if (Number.isInteger(spn) && Number.isInteger(fmi)) out.push({ standard: 'j1939', spn, fmi, count: num(f.oc) ?? null }); });
  return out;
}

// online | stale | offline | never — from Traccar's status and the last message time.
export function connectionOf(device, now = Date.now()) {
  if (!device.lastUpdate) return 'never';
  const quiet = now - new Date(device.lastUpdate).getTime();
  if (device.status !== 'online') return 'offline';
  return quiet > staleMinutes() * 60000 ? 'stale' : 'online';
}

// Everything the device sent, as it sent it (numbers, text and true/false only), so a screen can show a reading
// this layer does not know yet, such as a Teltonika IO number. Capped so one odd device cannot swell a reply.
export function rawAttributes(attributes = {}) {
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(attributes || {})) {
    if (n >= 200 || !/^[A-Za-z0-9_]{1,40}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v) || typeof v === 'boolean') { out[k] = v; n++; }
    else if (typeof v === 'string') { out[k] = v.slice(0, 200); n++; }
  }
  return out;
}

// Readings the sensor screen shows beside the engine signals. Each is null when the device did not send it.
// External power is the vehicle supply into the tracker (Traccar `power`), the internal battery is the tracker's
// own backup cell (Traccar `battery`): two different things, kept apart (review finding 31).
// Analog input 1 (Teltonika IO 9) arrives in millivolts. It is a voltage only: turning it into a weight needs a
// calibration per vehicle, so no weight is ever worked out here.
const bool = v => (typeof v === 'boolean' ? v : v === 1 || v === 0 ? !!v : null);
// Analog input 1 in millivolts. Traccar sends it as io9 (mV) when the device has no model set, and as adc1 (volts) once a
// Teltonika model such as FMC130 is set on the device (review finding 41). Either way it is the same input.
export function analogInput1Mv(a = {}) {
  const mv = num(a.io9);
  if (mv !== undefined) return { raw: mv, source: 'io9' };
  const v = num(a.adc1);
  return v === undefined ? undefined : { raw: Math.round(v * 1000), source: 'adc1' };
}
export function ioFrom(a = {}) {
  const ain = analogInput1Mv(a), ain1 = ain?.raw;
  const io = {
    externalPowerV: num(a.power) ?? null,
    internalBatteryV: num(a.battery) ?? null,
    analogInput1: ain1 === undefined ? null : { raw: ain1, volts: round(ain1 / 1000, 3), source: ain.source },
    inputs: {}, outputs: {},
  };
  for (let i = 1; i <= 4; i++) {
    const di = bool(a['in' + i]), dout = bool(a['out' + i]);
    if (di !== null) io.inputs['in' + i] = di;
    if (dout !== null) io.outputs['out' + i] = dout;
  }
  return io;
}

// Traccar reports speed in knots.
const kmh = knots => (num(knots) === undefined ? null : round(knots * 1.852, 1));

export function positionFrom(p, extra = attributeMap()) {
  if (!p) return null;
  const a = p.attributes || {}, time = p.fixTime || p.deviceTime || null;
  const valid = p.valid !== false && num(p.latitude) !== undefined && num(p.longitude) !== undefined && !(p.latitude === 0 && p.longitude === 0);
  return {
    time,
    // When the device sent this record. A reading such as io9 is as old as this, even when the GPS fix is older.
    sentAt: p.deviceTime || p.fixTime || null,
    valid,
    latitude: valid ? p.latitude : null,
    longitude: valid ? p.longitude : null,
    speedKmh: kmh(p.speed),
    course: num(p.course) ?? null,
    address: p.address || null,
    ignition: typeof a.ignition === 'boolean' ? a.ignition : null,
    motion: typeof a.motion === 'boolean' ? a.motion : null,
    satellites: num(a.sat) ?? null,
    gpsDistanceKm: num(a.totalDistance) !== undefined ? round(a.totalDistance / 1000, 1) : null,
    signals: signalsFrom(a, time, extra),
    faults: faultsFrom(a),
    io: ioFrom(a),
    raw: rawAttributes(a),
  };
}

// SIM facts the company keeps on the device in Traccar: the phone field and the attributes the device install
// screens write (simOperator, simIccid, simRenewal). Text only, as entered; nothing is looked up or guessed.
export function simFrom(device) {
  const a = device?.attributes || {};
  const s = v => (typeof v === 'string' || typeof v === 'number') && String(v).trim() ? String(v).trim().slice(0, 40) : null;
  return { phone: s(device?.phone), operator: s(a.simOperator), iccid: s(a.simIccid), renewal: s(a.simRenewal) };
}

// One vehicle: device facts + its latest position. Same shape for every source.
// Which signal tells this vehicle's key, as a person set it on the device in Baseera (device edit): engineSource is
// 'in1' (digital input 1 wired to the key), 'ignition' (the device's own ignition reading follows the key) or 'none'
// (neither does; the engine state is not known). engineOnV is the external voltage at or above which the engine is
// taken as running (the alternator charges). Nothing here is guessed: unset stays null, and the page then checks the
// vehicle's own records before it shows idle or stopped.
const ENGINE_SOURCES = ['in1', 'ignition', 'none'];
export function engineFrom(device) {
  const a = device?.attributes || {};
  const src = typeof a.engineSource === 'string' && ENGINE_SOURCES.includes(a.engineSource) ? a.engineSource : null;
  const v = num(a.engineOnV);
  return { source: src, onV: v !== undefined && v > 5 && v < 40 ? round(v, 2) : null };
}
export function vehicleFrom(device, position, now = Date.now(), extra = attributeMap()) {
  return {
    id: device.id,
    source: 'traccar',
    name: device.name,
    imei: device.uniqueId,
    deviceModel: device.model || null,
    category: device.category || null,
    customer: device.attributes?.customer || null,
    sim: simFrom(device),
    engine: engineFrom(device),
    connection: connectionOf(device, now),
    lastUpdate: device.lastUpdate || null,
    position: positionFrom(position, extra),
  };
}

export function summaryOf(vehicles) {
  const s = { total: vehicles.length, online: 0, stale: 0, offline: 0, never: 0, withEngineData: 0, withFaults: 0, outOfRange: 0 };
  for (const v of vehicles) {
    s[v.connection]++;
    const sig = Object.values(v.position?.signals || {});
    if (sig.length) s.withEngineData++;
    if (v.position?.faults.length) s.withFaults++;
    if (sig.some(x => x.quality === 'out_of_range')) s.outOfRange++;
  }
  return s;
}

// One event forwarded by Traccar ({event, device, position, geofence, maintenance}) in the stored shape.
// Returns null when the payload has no device or no type, so junk is never stored.
export function eventFrom(b, extra = attributeMap()) {
  const ev = b?.event || {}, pos = positionFrom(b?.position, extra);
  const deviceId = Number(ev.deviceId ?? b?.device?.id);
  if (!Number.isInteger(deviceId) || deviceId <= 0 || typeof ev.type !== 'string' || !/^[A-Za-z]{1,40}$/.test(ev.type)) return null;
  const t = new Date(ev.eventTime || pos?.time || Date.now());
  const a = ev.attributes || {};
  const data = {
    alarm: typeof a.alarm === 'string' ? a.alarm.slice(0, 40) : undefined,
    speedLimitKmh: num(a.speedLimit) !== undefined ? round(a.speedLimit * 1.852, 1) : undefined,
    geofence: b.geofence?.name ? String(b.geofence.name).slice(0, 120) : undefined,
    maintenance: b.maintenance?.name ? String(b.maintenance.name).slice(0, 120) : undefined,
    ignition: pos?.ignition ?? undefined,
    signals: pos && Object.keys(pos.signals).length ? pos.signals : undefined,
    faults: pos?.faults.length ? pos.faults : undefined,
  };
  return {
    source: 'traccar',
    sourceId: ev.id != null && /^\d{1,19}$/.test(String(ev.id)) ? String(ev.id) : null,
    deviceId,
    type: ev.type,
    time: (isNaN(t) ? new Date() : t).toISOString(),
    latitude: pos?.latitude ?? null,
    longitude: pos?.longitude ?? null,
    speedKmh: pos?.speedKmh ?? null,
    data: JSON.parse(JSON.stringify(data)), // drops the empty keys
  };
}

// A route small enough to send: valid fixes only, as [time, lat, lon, km/h, course, ignition], thinned evenly to `max`
// with the first and last fix kept. About 65 bytes a point, against about 600 to 1,100 for a full position.
// A point also carries [in1, external volts] when the device sent either (in1 as 1 or 0), so a replay can tell idling
// from a key that is only turned (Dec 31); a device that sends neither keeps the six fields.
export const TRACK_FIELDS = ['time', 'latitude', 'longitude', 'speedKmh', 'course', 'ignition', 'in1', 'power'];
const bit = v => (v === true ? 1 : v === false ? 0 : null);
const engTail = p => { const i = bit(p.io?.inputs?.in1), v = p.io?.externalPowerV ?? null; return i === null && v === null ? [] : [i, v]; };
export function compactTrack(positions, max) {
  const list = positions.filter(p => p?.valid);
  const step = Math.max(1, Math.ceil(list.length / max));
  const kept = list.filter((p, i) => i % step === 0 || i === list.length - 1);
  return { fields: TRACK_FIELDS, total: list.length, count: kept.length, thinned: step > 1, every: step,
    points: kept.map(p => [p.time, p.latitude, p.longitude, p.speedKmh, p.course, p.ignition, ...engTail(p)]) };
}

// Every record in a window, GPS fix or not, as [time the device sent it, km/h, valid (1/0), ignition (1/0), in1 (1/0),
// external volts], for the engine state over a day and for checking which signal follows a vehicle's key. Null where
// the record had no such reading. Thinned like a route when there are more than `max`.
export const ENGINE_FIELDS = ['time', 'speedKmh', 'valid', 'ignition', 'in1', 'power'];
export function engineSeries(positions, max) {
  const list = positions.filter(Boolean);
  const step = Math.max(1, Math.ceil(list.length / max));
  const kept = list.filter((p, i) => i % step === 0 || i === list.length - 1);
  return { fields: ENGINE_FIELDS, total: list.length, count: kept.length, thinned: step > 1, every: step,
    points: kept.map(p => [p.sentAt || p.time, p.speedKmh, p.valid ? 1 : 0, bit(p.ignition), bit(p.io?.inputs?.in1), p.io?.externalPowerV ?? null]) };
}
