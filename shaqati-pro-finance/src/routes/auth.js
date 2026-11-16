import { json, readJson, bad, HttpError } from '../lib/http.js';
import { login, logout, sessionCookie, hashPassword, verifyPassword, passwordPolicy } from '../lib/auth.js';
import { capsFor, ROLES } from '../lib/perm.js';
import { audit } from '../lib/audit.js';
import { today } from '../lib/reports.js';

const me = (ctx, csrf) => ({
  user: { ...ctx.user, role_label: ROLES[ctx.user.role] },
  csrf, caps: capsFor(ctx.user.role), today: today(ctx.env)
});

export default [
  {
    method: 'POST', path: '/api/auth/login', public: true,
    async handler(request, ctx) {
      const body = await readJson(request, 4096);
      if (typeof body.identifier !== 'string' || typeof body.password !== 'string') throw bad('أدخل الجوال أو الإيميل وكلمة السر');
      let res;
      try {
        res = await login(ctx.env, body.identifier, body.password, { ip: ctx.ip, ua: ctx.ua });
      } catch (e) {
        await audit(ctx.env, { ip: ctx.ip, user: { id: null, name: String(body.identifier).slice(0, 60) } }, 'دخول فاشل', 'users', null, null, null);
        throw e;
      }
      ctx.user = { id: res.user.id, name: res.user.name, email: res.user.email, phone: res.user.phone, role: res.user.role, must_change_pw: !!res.user.must_change_pw, staff_id: res.user.staff_id };
      await audit(ctx.env, ctx, 'دخول', 'users', res.user.id, null, null);
      return json(me(ctx, res.csrf), 200, { 'Set-Cookie': sessionCookie(res.token) });
    }
  },
  {
    method: 'POST', path: '/api/auth/logout', allowWhenMustChange: true,
    async handler(request, ctx) {
      await logout(ctx.env, ctx.session.tokenHash);
      await audit(ctx.env, ctx, 'خروج', 'users', ctx.user.id, null, null);
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', { clear: true }) });
    }
  },
  {
    method: 'GET', path: '/api/me', allowWhenMustChange: true,
    async handler(request, ctx) { return json(me(ctx, ctx.session.csrf)); }
  },
  {
    method: 'POST', path: '/api/auth/password', allowWhenMustChange: true,
    async handler(request, ctx) {
      const body = await readJson(request, 4096);
      const user = await ctx.env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(ctx.user.id).first();
      if (!(await verifyPassword(String(body.current || ''), user))) throw new HttpError(400, 'كلمة السر الحالية غير صحيحة');
      const err = passwordPolicy(body.next);
      if (err) throw bad(err);
      if (body.next === body.current) throw bad('اختر كلمة سر جديدة مختلفة');
      const h = await hashPassword(body.next);
      await ctx.env.DB.batch([
        ctx.env.DB.prepare('UPDATE users SET password_hash = ?1, password_salt = ?2, password_iter = ?3, must_change_pw = 0 WHERE id = ?4').bind(h.hash, h.salt, h.iterations, user.id),
        // إنهاء كل الجلسات الأخرى
        ctx.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?1 AND token_hash <> ?2').bind(user.id, ctx.session.tokenHash)
      ]);
      await audit(ctx.env, ctx, 'تغيير كلمة السر', 'users', user.id, null, null);
      return json({ ok: true });
    }
  }
];
