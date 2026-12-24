// Regulatory readiness (phase 8): which facts a vehicle and its company already have, before any regulator integration exists.
// This checks our own data only. It is not a regulator's validation, and nothing here talks to a regulator.
// Each check is 'ok', 'missing', 'invalid' or 'unknown' (could not be checked, e.g. Traccar unreachable).
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;            // 17 characters, no I, O or Q (ISO 3779)
const SAUDI_VAT = /^3\d{13}3$/;                  // 15 digits, starts and ends with 3
const CR = /^\d{10}$/;                           // commercial registration or unified number: 10 digits
// A Saudi plate: up to 4 digits and up to 3 letters, Arabic or Latin, in any order, spaces allowed.
const PLATE = /^(?=.*\d)(?=.*[A-Za-z\u0621-\u064A])[0-9\u0660-\u0669A-Za-z\u0621-\u064A\s-]{2,12}$/;

const verdict = (v, re) => v == null || v === '' ? 'missing' : re.test(String(v).trim()) ? 'ok' : 'invalid';

export function companyChecks(tenant) {
  return { crNo: verdict(tenant.crNo, CR), vatNo: verdict(tenant.vatNo, SAUDI_VAT) };
}

// asset: registry asset; devices: registry devices on it; lastUpdates: {traccarId: ISO time} or null when Traccar was not read.
export function vehicleChecks(asset, devices, lastUpdates, now = Date.now()) {
  const fitted = devices.filter(d => ['installed', 'active'].includes(d.status));
  const live = fitted.find(d => d.status === 'active' && d.traccarId);
  const seen = live && lastUpdates ? lastUpdates[live.traccarId] : null;
  const checks = {
    plate: verdict(asset.plate, PLATE),
    sequenceNo: verdict(asset.sequenceNo, /^\d{1,12}$/),
    vin: verdict(asset.vin, VIN),
    device: fitted.length === 1 ? 'ok' : fitted.length ? 'invalid' : 'missing',     // exactly one tracking device fitted
    linked: live ? 'ok' : 'missing',                                               // active and linked to Traccar
    reporting: !live ? 'missing' : lastUpdates == null ? 'unknown' : seen && now - Date.parse(seen) < 24 * 3600000 ? 'ok' : 'missing',
  };
  const values = Object.values(checks);
  return { checks, ready: values.every(v => v === 'ok'), missing: Object.keys(checks).filter(k => checks[k] !== 'ok') };
}
