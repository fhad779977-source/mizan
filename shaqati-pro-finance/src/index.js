// نظام شقتي برو المالي الداخلي — نقطة الدخول (Cloudflare Worker)
import { json, withHeaders, HttpError, forbidden } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import { can } from './lib/perm.js';
import authRoutes from './routes/auth.js';
import subscriberRoutes from './routes/subscribers.js';
import financeRoutes from './routes/finance.js';
import planRoutes from './routes/plan.js';
import reportRoutes from './routes/reports.js';
import adminRoutes from './routes/admin.js';
import { runDailyBackup } from './routes/admin.js';
import { ensureRecurring } from './routes/finance.js';
import { today } from './lib/reports.js';

const routes = [...authRoutes, ...subscriberRoutes, ...financeRoutes, ...planRoutes, ...reportRoutes, ...adminRoutes];
// تحويل '/api/x/:id' إلى تعبير منتظم
for (const r of routes) {
  const keys = [];
  r.re = new RegExp('^' + r.path.replace(/:([a-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  r.keys = keys;
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  let route = null, params = {};
  let pathMatched = false;
  for (const r of routes) {
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    route = r;
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    break;
  }
  if (!route) return json({ error: pathMatched ? 'الطريقة غير مسموحة' : 'غير موجود' }, pathMatched ? 405 : 404);

  const ctx = { env, url, params, ip: request.headers.get('CF-Connecting-IP') || '127.0.0.1', ua: request.headers.get('User-Agent') || '' };

  if (!route.public) {
    const auth = await authenticate(env, request);
    if (!auth) return json({ error: 'انتهت الجلسة، سجّل الدخول من جديد' }, 401);
    ctx.user = auth.user; ctx.session = auth;
    // حماية CSRF: كل طلب يغيّر بيانات لازم يحمل رمز الجلسة، ومن نفس المصدر
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return json({ error: 'مصدر الطلب غير مسموح' }, 403);
      if (request.headers.get('X-CSRF-Token') !== auth.csrf) return json({ error: 'رمز الحماية غير صحيح، حدّث الصفحة' }, 403);
    }
    if (auth.user.must_change_pw && !route.allowWhenMustChange) return json({ error: 'لازم تغيّر كلمة السر أول', code: 'MUST_CHANGE_PASSWORD' }, 403);
    if (route.cap && !can(auth.user.role, route.cap)) throw forbidden();
  }
  return route.handler(request, ctx);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env);
      } catch (e) {
        if (e instanceof HttpError) return json({ error: e.message, details: e.details }, e.status);
        const msg = String(e?.message || e);
        if (msg.includes('الحذف ممنوع') || msg.includes('لا تُعدّل') || msg.includes('لا يُحذف')) return json({ error: msg.replace(/^.*?(الحذف|المبالغ|سجل)/, '$1') }, 409);
        if (msg.includes('UNIQUE constraint failed')) return json({ error: 'السجل موجود مسبقًا' }, 409);
        console.error('API error', e);
        return json({ error: 'صار خطأ غير متوقع. حاول مرة ثانية' }, 500);
      }
    }
    const res = await env.ASSETS.fetch(request);
    return withHeaders(res);
  },

  // نسخة احتياطية يومية + إضافة المصاريف الثابتة للشهر الحالي
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await ensureRecurring(env, today(env).slice(0, 7), null);
      await runDailyBackup(env, 'يومي تلقائي');
    })());
  }
};
