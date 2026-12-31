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

// What a Teltonika IO number means depends on the device model: io85 is engine RPM on an FMC130 with a CAN adapter
// and engine load on an FMC650; io89 is fuel level on one and axle 1 weight on the other; io104 is BLE humidity 2 on
// one and engine hours on the other. Each model's numbers below are from Teltonika's own "Data Sending Parameters ID"
// page for that model (wiki.teltonika-gps.com, read Dec 28, 2026). Order of use for an engine signal:
// TRACKING_ATTRIBUTE_MAP first, then the name Traccar gives (rpm, hours, fuelLevel ...), then the model's raw io.
// A device with no model, or a model not listed here, is read by Traccar names only and its io numbers stay raw.
// A reading the device did not send is left out, never shown as 0. Values are as the device sent them, scaled by the
// multiplier Teltonika publishes; check them against a real device before a customer relies on them.
//
// Review findings 106 to 108 (checked against Traccar's TeltonikaProtocolDecoder and Teltonika's pages, Dec 28, 2026):
// - When the device's model is exactly a Teltonika name Traccar knows, Traccar names some io numbers itself, with the
//   FMB meaning. On an FMC650 that gives wrong values (io30 to io37 are CAN adapter elements there, not fault count,
//   engine load, coolant and rpm; io110, io113 and io115 are other things; Dallas temperatures are 2 bytes, not 4).
//   `untrusted` lists those Traccar names: for that model they are never read.
// - On an FMC130 Traccar names io110 fuelConsumption and io115 engineTemp; `traccar` on a signal reads that name.
//   Traccar also names the GPS estimate (io12, io13) fuelUsed and fuelConsumption, so a value read under those names may
//   be an estimate: `maybeEstimate` marks it, and the screen says «تقديري».
// - Temperature and humidity sensors send error codes in place of a reading (`errors`): those never show as a value.
//   `signed` is the element's size in bytes when Teltonika lists it as signed, for a raw io that Traccar left unsigned.
const DALLAS_ERRORS = { 850: 'not_ready', 2000: 'read_error', 3000: 'not_connected', 4000: 'id_failed', 5000: 'not_ready' };
// BLE temperature: from firmware 03.28.00; before it 4000, 3000 and 2000, which are also real 40, 30 and 20 °C readings.
const BLE_TEMP_ERRORS = { 32767: 'not_found', 32766: 'parse_failed', 32765: 'abnormal' }, BLE_TEMP_MAYBE = [4000, 3000, 2000];
const BLE_HUM_ERRORS = { 65535: 'not_found', 65534: 'parse_failed', 65533: 'abnormal' };
const range = (from, to, make) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => make(i + 1, from + i)));
export const MODEL_IO = {
  FMC130: {
    // CAN adapter elements (LVCAN200 / ALLCAN300): only sent when such an adapter is wired.
    signals: {
      wheelSpeed: { io: 81 }, fuelUsed: { io: 83, scale: 0.1, traccar: 'fuelUsed', maybeEstimate: true }, fuelVolume: { io: 84, scale: 0.1 }, engineRpm: { io: 85 },
      vehicleDistance: { io: 87, scale: 1 / 1000 }, fuelLevel: { io: 89 }, engineHours: { io: 102, scale: 1 / 60 },
      fuelRate: { io: 110, scale: 0.1, traccar: 'fuelConsumption', maybeEstimate: true }, engineLoad: { io: 114 },
      coolantTemp: { io: 115, scale: 0.1, traccar: 'engineTemp' },
    },
    readings: {
      analogInput2: { io: 6, unit: 'mV', traccar: 'adc2', traccarScale: 1000 },
      ...range(1, 4, (n, io) => ['dallasTemp' + n, { io: 71 + n, scale: 0.1, unit: '°C', traccar: 'temp' + n, signed: 4, errors: DALLAS_ERRORS }]),
      ...range(1, 4, (n, io) => ['bleTemp' + n, { io: 24 + n, scale: 0.01, unit: '°C', traccar: 'bleTemp' + n, sensorScale: true, signed: 2, errors: BLE_TEMP_ERRORS, maybeErrors: BLE_TEMP_MAYBE }]),
      ...Object.fromEntries([86, 104, 106, 108].map((io, i) => ['bleHumidity' + (i + 1), { io, scale: 0.1, unit: '%RH', sensorScale: true, errors: BLE_HUM_ERRORS, max: 1000 }])),
      ...range(118, 122, (n, io) => ['axleLoad' + (io - 117), { io, unit: 'kg' }]),
      driverId: { io: 78, text: true, traccar: 'driverUniqueId' },
    },
  },
  FMC650: {
    untrusted: ['faultCount', 'engineLoad', 'coolantTemp', 'rpm', 'fuelUsed', 'fuelConsumption', 'engineTemp', 'batteryLevel', 'temp1', 'temp2', 'temp3', 'temp4'],
    signals: {
      engineLoad: { io: 85 }, fuelUsed: { io: 86 }, fuelLevel: { io: 87 }, engineRpm: { io: 88 }, engineHours: { io: 104 },
      // Teltonika lists io127 as 1 byte, signed, «offset by -40»: which of the two applies is not yet checked on a device
      coolantTemp: { io: 127, unconfirmed: true }, fuelRate: { io: 135 },
    },
    readings: {
      analogInput1: { io: 9, unit: 'mV' },
      ...range(89, 103, (n, io) => ['axleLoad' + (io - 88), { io, unit: 'kg' }]),
      grossWeight: { io: 139, unit: 'kg' },
      pto: { io: 83, state: true, notAvailable: [2] }, // 0 off, 1 set, 2 not available
      ptoDrive: { io: 137, unit: null, states: { 0: 'off', 1: 'engaged', 2: 'error', 3: 'not_available' } },
      // 2 bytes, signed; Traccar's temp1..4 read 4 bytes here, so only the raw io is used (untrusted above)
      ...range(1, 4, (n) => ['dallasTemp' + n, { io: 71 + n, scale: 0.1, unit: '°C', signed: 2, errors: DALLAS_ERRORS }]),
      driverId: { io: 78, text: true, traccar: 'driverUniqueId' },
      // Teltonika lists these in kPa with no multiplier; the unit is not yet checked on a real device, so they stay raw.
      ...range(10192, 10215, (n, io) => ['tyrePressure' + (io - 10191), { io, unit: null, unconfirmed: true }]),
    },
  },
};

// The listed model a device's model text names ("FMC130", "Teltonika FMC650 "), or null.
export function modelOf(model) {
  if (typeof model !== 'string') return null;
  const m = model.toUpperCase().match(/\b(FM[A-Z]\d{3})\b/);
  return m && MODEL_IO[m[1]] ? m[1] : null;
}

// The model's own readings (axle weights, humidity, PTO ...), each only when the device sent it.
// A raw io as Traccar left it (unsigned) -> the signed value, for an element Teltonika lists as signed.
const signedOf = (n, bytes) => { const top = 2 ** (8 * bytes); return bytes && n >= top / 2 && n < top ? n - top : n; };

export function modelReadingsFrom(a = {}, model = null) {
  const key = modelOf(model);
  if (!key) return null;
  const readings = {}, untrusted = MODEL_IO[key].untrusted || [];
  for (const [name, r] of Object.entries(MODEL_IO[key].readings)) {
    let raw, source;
    if (r.traccar && !untrusted.includes(r.traccar) && a[r.traccar] !== undefined && a[r.traccar] !== null && a[r.traccar] !== '') { raw = a[r.traccar]; source = r.traccar; }
    else if (a['io' + r.io] !== undefined && a['io' + r.io] !== null && a['io' + r.io] !== '') { raw = a['io' + r.io]; source = 'io' + r.io; }
    else continue;
    if (r.text) { readings[name] = { value: String(raw).slice(0, 40), source }; continue; }
    let n = num(raw);
    if (n === undefined) continue;
    if (r.state) { readings[name] = r.notAvailable?.includes(n) ? { value: n, state: null, notAvailable: true, source } : { value: n, state: n !== 0, source }; continue; }
    if (r.states) { readings[name] = { value: n, stateName: r.states[n] ?? null, source }; continue; }
    if (source !== r.traccar && r.signed) n = signedOf(n, r.signed);
    // The element's own number, as Teltonika lists its error codes: Traccar's name is already scaled by the same multiplier
    const code = source === r.traccar && !r.traccarScale ? Math.round(n / (r.scale || 1)) : n;
    if (r.errors && r.errors[code]) { readings[name] = { value: null, error: r.errors[code], code, unit: r.unit, source }; continue; }
    if (r.max != null && code > r.max) { readings[name] = { value: null, error: 'out_of_range', code, unit: r.unit, source }; continue; }
    const scale = source === r.traccar ? (r.traccarScale || 1) : (r.scale || 1); // Traccar has already scaled its own names
    readings[name] = { value: round(n * scale, 3), unit: r.unit, source, ...(r.sensorScale ? { scaleBySensor: true } : {}), ...(r.unconfirmed ? { unconfirmed: true } : {}),
      ...(r.maybeErrors?.includes(code) ? { maybeError: true } : {}) };
  }
  return { model: key, readings };
}

// Engine signals from one Traccar position. Values outside the physical range are kept but marked,
// so a bad sensor shows up as a fault instead of a believable number.
export function signalsFrom(attributes = {}, time = null, extra = attributeMap(), model = null) {
  const def = MODEL_IO[modelOf(model)], out = {}, byModel = def?.signals || {}, untrusted = def?.untrusted || [];
  for (const [name, s] of Object.entries(SIGNALS)) {
    const m = extra[name], io = byModel[name];
    let attr, scale, estimate = false;
    if (m) { attr = m.attr; scale = m.scale; }
    else if (io?.traccar && num(attributes[io.traccar]) !== undefined) { attr = io.traccar; scale = 1; estimate = !!io.maybeEstimate; }
    else if (s.key && !untrusted.includes(s.key) && num(attributes[s.key]) !== undefined) { attr = s.key; scale = s.scale || 1; }
    else if (io) { attr = 'io' + io.io; scale = io.scale || 1; }
    if (!attr) continue;
    const raw = num(attributes[attr]);
    if (raw === undefined) continue;
    const value = round(raw * scale);
    out[name] = { value, unit: s.unit, spn: s.spn, time, source: attr, quality: value < s.min || value > s.max ? 'out_of_range' : 'ok',
      ...(estimate ? { maybeEstimate: true } : {}), ...(attr === 'io' + io?.io && io?.unconfirmed ? { unconfirmed: true } : {}) };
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

export function positionFrom(p, extra = attributeMap(), model = null) {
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
    signals: signalsFrom(a, time, extra, model),
    faults: faultsFrom(a),
    io: ioFrom(a),
    modelIo: modelReadingsFrom(a, model),
    raw: rawAttributes(a),
  };
}

// Review findings 117 and 120: what in a position can name the driver. Traccar's driverUniqueId and driverName, the raw
// Teltonika elements a driver card arrives in (io78 iButton, io195 and io196, io207 RFID) and Traccar's rfid. Only the roles
// that see drivers (SEES in api/_view-drivers.js) get them; api/traccar.js and api/vehicles.js take them out for any other.
export const DRIVER_ATTRIBUTES = ['driverUniqueId', 'driverName', 'io78', 'io195', 'io196', 'io207', 'rfid'];
// A position (positionFrom's shape) with the driver's card number taken out of its raw attributes and model readings.
export function withoutDriver(pos) {
  if (!pos) return pos;
  const raw = { ...(pos.raw || {}) };
  for (const k of DRIVER_ATTRIBUTES) delete raw[k];
  let modelIo = pos.modelIo;
  if (modelIo?.readings && 'driverId' in modelIo.readings) { const { driverId, ...rest } = modelIo.readings; modelIo = { ...modelIo, readings: rest }; }
  return { ...pos, raw, modelIo };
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
    position: positionFrom(position, extra, device.model),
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
  const ev = b?.event || {}, pos = positionFrom(b?.position, extra, b?.device?.model);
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
