// Fleet registry rules: vehicles and equipment, tracking devices, SIM cards and the device lifecycle.
// Pure functions, no storage: api/registry.js applies them inside one store transaction.
import { Bad } from './_auth.js';

// Device lifecycle. "replaced" is only reached through a replacement, so the new device is always recorded.
export const STATUSES = ['purchased', 'in_stock', 'assigned', 'installed', 'active', 'faulty', 'replaced', 'retired'];
export const NEXT = {
  purchased: ['in_stock', 'retired'],
  in_stock: ['assigned', 'faulty', 'retired'],
  assigned: ['installed', 'in_stock', 'faulty'],
  installed: ['active', 'faulty', 'in_stock'],
  active: ['faulty', 'in_stock'],
  faulty: ['in_stock', 'retired'],
  replaced: ['in_stock', 'retired'],
  retired: [],
};
export const STATUS_AR = { purchased: 'تم الشراء', in_stock: 'في المخزون', assigned: 'مخصص لعميل', installed: 'مركّب',
  active: 'يعمل', faulty: 'معطل', replaced: 'مستبدل', retired: 'خارج الخدمة' };
// Statuses in which a device sits in a vehicle and can be swapped out.
export const ON_ASSET = ['installed', 'active', 'faulty'];

const str = (v, n) => { const s = String(v ?? '').trim().slice(0, n); return s || null; };
const digits = (v, n) => { const s = String(v ?? '').replace(/[\s-]/g, ''); return s ? (/^\d+$/.test(s) ? s.slice(0, n) : NaN) : null; };
const date = v => { if (v == null || v === '') return null; const s = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(new Date(s))) throw new Bad('invalid date'); return s; };
export const id = (v, what = 'id') => { const x = Number(v); if (!Number.isInteger(x) || x <= 0) throw new Bad('invalid ' + what); return x; };
const optId = v => (v == null || v === '' ? null : id(v));

// Luhn check digit, used by IMEI (15 digits) and by most ICCIDs.
export function luhn(s) {
  let sum = 0;
  for (let i = 0; i < s.length; i++) { let d = +s[s.length - 1 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
// null when fine, otherwise the reason in Arabic
// Review finding 9: Excel keeps only 15 digits of a number, so a longer one in a number column comes back rounded
// (8996601234567890123 becomes 8996601234567890000). B.sheetCell in the browser marks such a cell with a leading ~.
export const ROUNDED = 'الرقم اتقرّب في Excel لأنه أطول من 15 رقم: خلّي العمود نص (Text) وأدخل الأرقام تاني';
export function imeiProblem(v) {
  if (/^~/.test(String(v ?? ''))) return ROUNDED;
  const s = String(v ?? '').replace(/[\s-]/g, '');
  if (!/^\d{15}$/.test(s)) return 'IMEI لازم يكون 15 رقم';
  if (!luhn(s)) return 'رقم التحقق في IMEI غير صحيح (غالبًا خطأ في الكتابة)';
  return null;
}
// No check-digit test: 243 of the 268 ICCIDs in the company's own device list are 19 digits that do not pass Luhn,
// so the printed number often has no check digit and a Luhn test would refuse real cards.
export function iccidProblem(v) {
  if (/^~/.test(String(v ?? ''))) return ROUNDED;
  if (/e\+?\d+$/i.test(String(v ?? '').trim())) return ROUNDED; // 8.99660E+18 from a CSV saved by Excel
  const s = String(v ?? '').replace(/[\s-]/g, '').replace(/F$/i, '');
  return /^89\d{16,20}$/.test(s) ? null : 'ICCID لازم يبدأ بـ 89 ويكون من 18 إلى 22 رقم';
}

// Review finding 9: a CSV that Excel saved after rounding holds the rounded digits (8996601234567890000). Nothing proves it
// wrong, so it is a warning: 268 of 268 real ICCIDs in the company's list end in fewer than three zeros.
export const LOOKS_ROUNDED = 'رقم الشريحة بينتهي بـ 4 أصفار أو أكتر، وغالبًا اتقرّب في Excel قبل ما الملف يتحفظ. راجعه على الشريحة نفسها';
export const looksRounded = v => /0{4,}$/.test(String(v ?? '').replace(/[\s-]/g, '').replace(/F$/i, ''));

// The 17 Arabic letters on Saudi plates, with the spellings people type for three of them.
export const PLATE_LETTERS = ['ا', 'أ', 'ب', 'ح', 'د', 'ر', 'س', 'ص', 'ط', 'ع', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'هـ', 'و', 'ى', 'ي'];
export function cleanAsset(v = {}) {
  const kind = v.kind == null ? 'vehicle' : v.kind;
  if (!['vehicle', 'equipment'].includes(kind)) throw new Bad('invalid kind');
  const name = str(v.name, 120); if (!name) throw new Bad('اسم المركبة مطلوب');
  const year = v.year == null || v.year === '' ? null : Number(v.year);
  if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) throw new Bad('invalid year');
  const status = v.status == null ? 'active' : v.status;
  if (!['active', 'inactive'].includes(status)) throw new Bad('invalid status');
  const positive = (x, max, what) => { if (x == null || x === '') return null; const n = Number(x); if (!Number.isFinite(n) || n < 0 || n > max) throw new Bad('invalid ' + what); return n; };
  const targetTonnagePerDay = positive(v.targetTonnagePerDay, 1e5, 'tonnage target'), plannedHoursPerDay = positive(v.plannedHoursPerDay, 24, 'planned hours');
  if (plannedHoursPerDay === 0) throw new Bad('invalid planned hours');
  // Registration facts a regulator may ask for. Kept as written on the registration card; their exact format is confirmed only with the official specification.
  const sequenceNo = str(v.sequenceNo, 12); if (sequenceNo && !/^\d{1,12}$/.test(sequenceNo)) throw new Bad('الرقم التسلسلي أرقام فقط');
  // Plate letters for Wasl: one letter each, from the letters Saudi plates use (أ and ا, ى and ي, ه and هـ are all accepted as typed).
  const letter = (x, where) => { const l = str(x, 2); if (l && !PLATE_LETTERS.includes(l)) throw new Bad('حرف اللوحة (' + where + ') يكون حرفًا واحدًا من حروف اللوحات السعودية'); return l; };
  const plateLetterRight = letter(v.plateLetterRight, 'اليمين'), plateLetterMiddle = letter(v.plateLetterMiddle, 'الوسط'), plateLetterLeft = letter(v.plateLetterLeft, 'اليسار');
  return { sequenceNo, plateType: str(v.plateType, 40), plateLetterRight, plateLetterMiddle, plateLetterLeft, targetTonnagePerDay, plannedHoursPerDay, kind, name, plate: str(v.plate, 20), vin: str(v.vin, 17)?.toUpperCase() ?? null, make: str(v.make, 60), model: str(v.model, 60),
    year, category: str(v.category, 30), status, notes: str(v.notes, 1000) };
}
// Inventory facts only. Status, company, vehicle and SIM change through the lifecycle operations.
export function cleanDevice(v = {}, isNew = true) {
  const out = { model: str(v.model, 60), serial: str(v.serial, 60), firmware: str(v.firmware, 60),
    purchasedAt: date(v.purchasedAt), warrantyUntil: date(v.warrantyUntil), notes: str(v.notes, 1000) };
  if (isNew) { const p = imeiProblem(v.imei); if (p) throw new Bad(p); out.imei = String(v.imei).replace(/[\s-]/g, ''); }
  return out;
}
export function cleanSim(v = {}, isNew = true) {
  const status = v.status == null ? 'in_stock' : v.status;
  if (!['in_stock', 'active', 'suspended', 'cancelled'].includes(status)) throw new Bad('invalid SIM status');
  const msisdn = digits(v.msisdn, 15); if (Number.isNaN(msisdn)) throw new Bad('رقم الشريحة أرقام فقط');
  const out = { msisdn, operator: str(v.operator, 40), apn: str(v.apn, 100), holder: str(v.holder, 160), status, renewalDate: date(v.renewalDate), notes: str(v.notes, 1000) };
  if (isNew) { const p = iccidProblem(v.iccid); if (p) throw new Bad(p); out.iccid = String(v.iccid).replace(/[\s-]/g, '').replace(/F$/i, ''); }
  return out;
}
export const clean = { optId, str, text: str, date };

// What a status change does to the device. Throws Bad when the step is not allowed.
// ctx: { tenantId, asset } — the company for "assigned", the vehicle (loaded) for "installed".
export function transition(device, to, ctx = {}) {
  if (!STATUSES.includes(to)) throw new Bad('invalid status');
  if (to === 'replaced') throw new Bad('الاستبدال يتم من عملية الاستبدال، عشان يتسجل الجهاز البديل');
  if (!NEXT[device.status].includes(to))
    throw new Bad(`لا يمكن نقل الجهاز من "${STATUS_AR[device.status]}" إلى "${STATUS_AR[to]}"`, 409);
  const patch = { status: to };
  let action = 'status';
  if (to === 'assigned') {
    if (!ctx.tenantId) throw new Bad('اختر الشركة');
    patch.tenantId = ctx.tenantId; patch.assetId = null;
  }
  if (to === 'installed') {
    const a = ctx.asset; if (!a) throw new Bad('اختر المركبة');
    if (a.status !== 'active') throw new Bad('المركبة غير مفعّلة');
    if (a.tenantId !== device.tenantId) throw new Bad('المركبة تابعة لشركة غير الشركة المخصص لها الجهاز');
    patch.assetId = a.id; action = 'install';
  }
  if (to === 'active' && !device.traccarId) throw new Bad('اربط الجهاز بخادم التتبع أولًا، عشان "يعمل" تعني إنه بيرسل بيانات');
  if (to === 'in_stock' || to === 'retired') { patch.tenantId = null; patch.assetId = null; if (device.assetId) action = 'remove'; }
  if (to === 'retired') patch.simId = null; // the line is freed; the SIM record keeps its own status
  return { patch, action };
}
