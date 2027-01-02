// Keys for the read-only customer API (item 9 of the comparison workbook). Pure rules, no I/O, so they can be tested alone.
// A key is "bsk_" + 32 random bytes. Only its SHA-256 is kept, as the record id; the key itself is shown once, when it is made.
import { createHash, randomBytes } from 'node:crypto';

export const SCOPES = ['vehicles', 'positions', 'trips', 'alerts'];
export const DAYS = [30, 90, 180, 365];
export const MAX_LIVE = 20;          // live keys per company
export const PER_MINUTE = 60;        // requests per key per minute
export const KEY_RE = /^bsk_[A-Za-z0-9_-]{43}$/;
export const PREFIX = 'apikey:';     // record ids in the config collection: apikey:<sha-256 hex>

export const hashKey = key => createHash('sha256').update('baseera-apikey|' + key).digest('hex');
export const newKey = () => 'bsk_' + randomBytes(32).toString('base64url');
export const live = (k, now = Date.now()) => !!k && !k.revokedAt && Date.parse(k.expiresAt) > now;

export class KeyError extends Error { constructor(msg) { super(msg); this.code = 400; } }

// What a company admin asks for: a name, the scopes and how many days the key lasts.
export function cleanRequest(b = {}) {
  const name = String(b.name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
  if (!name) throw new KeyError('اكتب اسمًا للمفتاح');
  const want = Array.isArray(b.scopes) ? [...new Set(b.scopes.map(String))] : [];
  if (!want.length) throw new KeyError('اختر صلاحية واحدة على الأقل');
  const bad = want.filter(s => !SCOPES.includes(s)); if (bad.length) throw new KeyError('صلاحية غير معروفة: ' + bad[0].slice(0, 20));
  const days = Number(b.days); if (!DAYS.includes(days)) throw new KeyError('المدة 30 أو 90 أو 180 أو 365 يومًا');
  return { name, scopes: SCOPES.filter(s => want.includes(s)), days };
}

// The key from the request: only the Authorization header, never the URL, so it is not kept in access logs.
export function keyFrom(req) {
  const h = String(req.headers?.authorization || '');
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return m && KEY_RE.test(m[1]) ? m[1] : null;
}

// What a company sees of its keys: never the hash, never the key.
export const pub = k => ({ id: k.id.slice(PREFIX.length, PREFIX.length + 12), name: k.name, scopes: k.scopes, hint: k.hint, createdAt: k.createdAt, createdBy: k.createdBy,
  expiresAt: k.expiresAt, revokedAt: k.revokedAt ?? null });
