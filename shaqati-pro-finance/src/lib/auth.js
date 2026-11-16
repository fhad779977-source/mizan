// الدخول: كلمات سر مشفّرة بـ PBKDF2-SHA256 (100,000 دورة، ملح عشوائي)، وجلسات آمنة.
import { HttpError } from './http.js';

export const PBKDF2_ITER = 100000; // الحد الأعلى المدعوم في Cloudflare Workers
const SESSION_IDLE_MIN = 120;      // انتهاء الجلسة بعد ساعتين بدون نشاط
const SESSION_MAX_HOURS = 12;      // أقصى عمر للجلسة
const MAX_FAILED = 5;              // محاولات خاطئة قبل القفل
const LOCK_MIN = 15;
export const COOKIE = 'sp_session';

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
export const randomToken = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));

export async function sha256(text) {
  return b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export async function hashPassword(password, saltB64 = randomToken(16), iterations = PBKDF2_ITER) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64u(saltB64), iterations }, key, 256);
  return { hash: b64u(bits), salt: saltB64, iterations };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function verifyPassword(password, user) {
  const { hash } = await hashPassword(password, user.password_salt, user.password_iter);
  return timingSafeEqual(hash, user.password_hash);
}

export function passwordPolicy(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'كلمة السر لازم تكون 10 أحرف على الأقل';
  if (pw.length > 128) return 'كلمة السر طويلة جدًا';
  if (!/[0-9]/.test(pw) || !/[^0-9]/.test(pw)) return 'كلمة السر لازم تجمع أرقام وحروف';
  return null;
}

const nowIso = () => new Date().toISOString();
const plusMin = (m) => new Date(Date.now() + m * 60000).toISOString();

export async function login(env, identifier, password, meta) {
  const id = String(identifier || '').trim().toLowerCase();
  const user = await env.DB.prepare('SELECT * FROM users WHERE (lower(email) = ?1 OR phone = ?1) LIMIT 1').bind(id).first();
  const generic = new HttpError(401, 'بيانات الدخول غير صحيحة');
  if (!user || !user.active) {
    // نفس الوقت تقريبًا حتى لو المستخدم غير موجود
    await hashPassword(String(password || 'x'), 'AAAAAAAAAAAAAAAAAAAAAA');
    throw generic;
  }
  if (user.locked_until && user.locked_until > nowIso()) {
    throw new HttpError(429, 'الحساب مقفل مؤقتًا بسبب محاولات خاطئة. حاول بعد 15 دقيقة');
  }
  const ok = await verifyPassword(String(password || ''), user);
  if (!ok) {
    const failed = user.failed_attempts + 1;
    await env.DB.prepare('UPDATE users SET failed_attempts = ?1, locked_until = ?2 WHERE id = ?3')
      .bind(failed >= MAX_FAILED ? 0 : failed, failed >= MAX_FAILED ? plusMin(LOCK_MIN) : null, user.id).run();
    throw generic;
  }
  await env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?1').bind(user.id).run();
  const token = randomToken(32), csrf = randomToken(24);
  const now = nowIso();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, csrf, created_at, last_seen, expires_at, ip, user_agent) VALUES (?1,?2,?3,?4,?4,?5,?6,?7)')
    .bind(await sha256(token), user.id, csrf, now, new Date(Date.now() + SESSION_MAX_HOURS * 3600000).toISOString(), meta.ip, (meta.ua || '').slice(0, 200)).run();
  return { token, csrf, user };
}

export function sessionCookie(token, { clear = false } = {}) {
  return `${COOKIE}=${clear ? '' : token}; Path=/; HttpOnly; Secure; SameSite=Strict; ${clear ? 'Max-Age=0' : `Max-Age=${SESSION_MAX_HOURS * 3600}`}`;
}

export function readCookie(request, name = COOKIE) {
  const c = request.headers.get('Cookie') || '';
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/** يرجّع { user, session } أو null */
export async function authenticate(env, request) {
  const token = readCookie(request);
  if (!token || token.length > 100) return null;
  const th = await sha256(token);
  const row = await env.DB.prepare(`SELECT s.*, u.id AS uid, u.name, u.email, u.phone, u.role, u.active, u.must_change_pw, u.staff_id
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1`).bind(th).first();
  if (!row || row.revoked || !row.active) return null;
  const now = nowIso();
  const idleLimit = new Date(Date.now() - SESSION_IDLE_MIN * 60000).toISOString();
  if (row.expires_at < now || row.last_seen < idleLimit) {
    await env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?1').bind(th).run();
    return null;
  }
  // تحديث آخر نشاط مرة كل دقيقة كحد أقصى
  if (Date.parse(now) - Date.parse(row.last_seen) > 60000) {
    await env.DB.prepare('UPDATE sessions SET last_seen = ?1 WHERE token_hash = ?2').bind(now, th).run();
  }
  return {
    tokenHash: th,
    csrf: row.csrf,
    user: { id: row.uid, name: row.name, email: row.email, phone: row.phone, role: row.role, must_change_pw: !!row.must_change_pw, staff_id: row.staff_id }
  };
}

export async function logout(env, tokenHash) {
  await env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?1').bind(tokenHash).run();
}
