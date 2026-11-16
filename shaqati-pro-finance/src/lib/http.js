// أدوات HTTP: ردود JSON، أخطاء، رؤوس الأمان، قراءة الطلبات بحدود.

export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
export const bad = (msg, details) => new HttpError(400, msg, details);
export const forbidden = (msg = 'ما عندك صلاحية لهذا الإجراء') => new HttpError(403, msg);
export const notFound = (msg = 'غير موجود') => new HttpError(404, msg);

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(), microphone=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
};

export function withHeaders(res, extra = {}) {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers }
  });
}

export async function readJson(request, limit = 256 * 1024) {
  const ct = request.headers.get('Content-Type') || '';
  if (!ct.includes('application/json')) throw bad('نوع الطلب لازم يكون JSON');
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'الطلب كبير');
  try {
    const obj = JSON.parse(text);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error();
    return obj;
  } catch { throw bad('صيغة الطلب غير صحيحة'); }
}

// ---------- التحقق من المدخلات ----------
export function str(v, { name, max = 200, required = false, pattern } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (required) throw bad(`${name} مطلوب`);
    return null;
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} غير صالح`);
  const s = String(v).trim().normalize('NFC');
  if (s.length > max) throw bad(`${name} أطول من المسموح (${max} حرف)`);
  // منع محارف التحكم (عدا السطر الجديد في الملاحظات)
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s)) throw bad(`${name} فيه محارف غير مسموحة`);
  if (pattern && !pattern.test(s)) throw bad(`${name} غير صالح`);
  return s;
}
export function oneOf(v, list, name) {
  if (!list.includes(v)) throw bad(`${name} غير صالح`);
  return v;
}
export function int(v, { name, min = -Infinity, max = Infinity, required = false } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${name} مطلوب`); return null; }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} غير صالح`);
  return n;
}
export const PERIOD_RE = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const DATE_RE = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
