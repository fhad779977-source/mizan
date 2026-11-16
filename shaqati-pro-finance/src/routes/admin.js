// المستخدمين والصلاحيات، الإعدادات، سجل التدقيق، النسخ الاحتياطي
import { json, readJson, bad, notFound, str, oneOf, int } from '../lib/http.js';
import { audit, auditStmt, diff } from '../lib/audit.js';
import { hashPassword, passwordPolicy } from '../lib/auth.js';
import { ROLES } from '../lib/perm.js';
import { toHalalas, toRiyal } from '../lib/finance.js';
import { today } from '../lib/reports.js';

const BACKUP_TABLES = ['settings', 'staff', 'users', 'subscribers', 'stage_history', 'contact_log', 'packages', 'subscriptions', 'extra_income', 'expense_categories', 'expenses', 'gateway_months', 'plan_monthly', 'plan_imports', 'staff_targets', 'audit_log', 'backups'];

export async function runDailyBackup(env, kind = 'يدوي', ctx = null) {
  const data = { app: 'shaqati-pro-finance', created_at: new Date().toISOString(), kind, tables: {} };
  for (const t of BACKUP_TABLES) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${t}`).all();
    // لا نحفظ تجزئات كلمات السر في النسخة
    data.tables[t] = t === 'users' ? results.map(u => ({ ...u, password_hash: undefined, password_salt: undefined })) : results;
  }
  const body = JSON.stringify(data);
  const key = `backups/${new Date().toISOString().slice(0, 10)}/${Date.now()}.json`;
  await env.FILES.put(key, body, { httpMetadata: { contentType: 'application/json' } });
  const row = await env.DB.prepare('INSERT INTO backups (key, bytes, tables, kind, created_at) VALUES (?1,?2,?3,?4,?5) RETURNING *')
    .bind(key, body.length, BACKUP_TABLES.join(','), kind, data.created_at).first();
  await audit(env, ctx || { user: { id: null, name: 'النظام' } }, 'نسخة احتياطية', 'backups', row.id, null, { key, bytes: body.length, kind });
  return row;
}

function userOut(u) {
  const { password_hash, password_salt, password_iter, ...rest } = u;
  return { ...rest, role_label: ROLES[u.role] };
}

export default [
  // ---------- المستخدمين ----------
  {
    method: 'GET', path: '/api/users', cap: 'users',
    async handler(request, ctx) {
      const { results } = await ctx.env.DB.prepare('SELECT u.*, s.name AS staff_name FROM users u LEFT JOIN staff s ON s.id = u.staff_id ORDER BY u.id').all();
      return json({ rows: results.map(userOut), roles: ROLES });
    }
  },
  {
    method: 'POST', path: '/api/users', cap: 'users',
    async handler(request, ctx) {
      const b = await readJson(request);
      const name = str(b.name, { name: 'الاسم', max: 80, required: true });
      const email = str(b.email, { name: 'الإيميل', max: 120, pattern: /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/ })?.toLowerCase() ?? null;
      const phone = str(b.phone, { name: 'الجوال', max: 15, pattern: /^05\d{8}$/ });
      if (!email && !phone) throw bad('أدخل الجوال أو الإيميل');
      const role = oneOf(b.role, Object.keys(ROLES), 'الدور');
      const staffId = int(b.staff_id, { name: 'الموظف', min: 1 });
      const err = passwordPolicy(b.password);
      if (err) throw bad(err);
      const h = await hashPassword(b.password);
      const row = await ctx.env.DB.prepare(`INSERT INTO users (name, email, phone, role, password_hash, password_salt, password_iter, must_change_pw, staff_id) VALUES (?1,?2,?3,?4,?5,?6,?7,1,?8) RETURNING *`)
        .bind(name, email, phone, role, h.hash, h.salt, h.iterations, staffId).first();
      await audit(ctx.env, ctx, 'إضافة', 'users', row.id, null, userOut(row));
      return json(userOut(row), 201);
    }
  },
  {
    method: 'PATCH', path: '/api/users/:id', cap: 'users',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const before = await ctx.env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first();
      if (!before) throw notFound('المستخدم غير موجود');
      const b = await readJson(request);
      const upd = {};
      if ('name' in b) upd.name = str(b.name, { name: 'الاسم', max: 80, required: true });
      if ('role' in b) upd.role = oneOf(b.role, Object.keys(ROLES), 'الدور');
      if ('active' in b) upd.active = b.active ? 1 : 0;
      if ('staff_id' in b) upd.staff_id = int(b.staff_id, { name: 'الموظف', min: 1 });
      if (id === ctx.user.id && (upd.active === 0 || (upd.role && !['ceo', 'partner'].includes(upd.role)))) throw bad('ما تقدر تعطّل حسابك أو تنزّل صلاحيتك بنفسك');
      const stmts = [];
      if ('password' in b) {
        const err = passwordPolicy(b.password); if (err) throw bad(err);
        const h = await hashPassword(b.password);
        Object.assign(upd, { password_hash: h.hash, password_salt: h.salt, password_iter: h.iterations, must_change_pw: 1, failed_attempts: 0, locked_until: null });
      }
      const keys = Object.keys(upd);
      if (!keys.length) throw bad('ما فيه تعديل');
      stmts.push(ctx.env.DB.prepare(`UPDATE users SET ${keys.map((k, i) => `${k} = ?${i + 1}`).join(', ')} WHERE id = ?${keys.length + 1}`).bind(...keys.map(k => upd[k]), id));
      if (upd.active === 0 || upd.password_hash || upd.role) stmts.push(ctx.env.DB.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?1').bind(id));
      const d = diff(userOut(before), userOut({ ...before, ...upd }));
      stmts.push(auditStmt(ctx.env, ctx, upd.password_hash ? 'إعادة تعيين كلمة السر' : 'تعديل', 'users', id, d.before, d.after));
      await ctx.env.DB.batch(stmts);
      return json(userOut({ ...before, ...upd }));
    }
  },

  // ---------- الإعدادات ----------
  {
    method: 'GET', path: '/api/settings', cap: 'settings',
    async handler(request, ctx) {
      const env = ctx.env;
      const [settings, packages, cats, staff, targets] = await Promise.all([
        env.DB.prepare('SELECT * FROM settings ORDER BY key').all(),
        env.DB.prepare('SELECT * FROM packages ORDER BY sort, id').all(),
        env.DB.prepare('SELECT * FROM expense_categories ORDER BY sort, id').all(),
        env.DB.prepare('SELECT * FROM staff ORDER BY sort, id').all(),
        env.DB.prepare('SELECT t.*, s.name AS staff_name FROM staff_targets t JOIN staff s ON s.id = t.staff_id ORDER BY t.year, t.category, t.month').all()
      ]);
      return json({
        settings: Object.fromEntries(settings.results.map(r => [r.key, r.value])),
        packages: packages.results.map(p => ({ ...p, price: p.price == null ? null : toRiyal(p.price) })),
        expense_categories: cats.results.map(c => ({ ...c, monthly_budget: toRiyal(c.monthly_budget), fixed_amount: toRiyal(c.fixed_amount) })),
        staff: staff.results, staff_targets: targets.results
      });
    }
  },
  {
    method: 'PUT', path: '/api/settings/packages/:id', cap: 'settings',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const before = await ctx.env.DB.prepare('SELECT * FROM packages WHERE id = ?1').bind(id).first();
      if (!before) throw notFound();
      const b = await readJson(request);
      let price;
      try { price = toHalalas(b.price); } catch { throw bad('السعر غير صالح'); }
      if (price !== null && price <= 0) throw bad('السعر لازم يكون أكبر من صفر');
      const upd = { price, price_status: str(b.price_status, { name: 'حالة السعر', max: 40 }) || before.price_status, active: b.active ? 1 : 0 };
      await ctx.env.DB.batch([
        ctx.env.DB.prepare('UPDATE packages SET price = ?1, price_status = ?2, active = ?3 WHERE id = ?4').bind(upd.price, upd.price_status, upd.active, id),
        auditStmt(ctx.env, ctx, 'تعديل', 'packages', id, { price: before.price == null ? null : toRiyal(before.price), price_status: before.price_status, active: before.active }, { ...upd, price: upd.price == null ? null : toRiyal(upd.price) })
      ]);
      return json({ ok: true });
    }
  },
  {
    method: 'PUT', path: '/api/settings/categories/:id', cap: 'settings',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const before = await ctx.env.DB.prepare('SELECT * FROM expense_categories WHERE id = ?1').bind(id).first();
      if (!before) throw notFound();
      const b = await readJson(request);
      const h = (v, n) => { try { const x = toHalalas(v); if (x !== null && x < 0) throw 0; return x ?? 0; } catch { throw bad(`${n} غير صالح`); } };
      const upd = { monthly_budget: h(b.monthly_budget, 'الميزانية'), is_fixed: b.is_fixed ? 1 : 0, fixed_amount: h(b.fixed_amount, 'المبلغ الثابت'),
        fixed_start: b.fixed_start ? (/^20\d{2}-(0[1-9]|1[0-2])$/.test(b.fixed_start) ? b.fixed_start : (() => { throw bad('شهر البداية غير صالح'); })()) : null };
      await ctx.env.DB.batch([
        ctx.env.DB.prepare('UPDATE expense_categories SET monthly_budget = ?1, is_fixed = ?2, fixed_amount = ?3, fixed_start = ?4 WHERE id = ?5').bind(upd.monthly_budget, upd.is_fixed, upd.fixed_amount, upd.fixed_start, id),
        auditStmt(ctx.env, ctx, 'تعديل', 'expense_categories', id, { monthly_budget: toRiyal(before.monthly_budget), is_fixed: before.is_fixed, fixed_amount: toRiyal(before.fixed_amount), fixed_start: before.fixed_start },
          { ...upd, monthly_budget: toRiyal(upd.monthly_budget), fixed_amount: toRiyal(upd.fixed_amount) })
      ]);
      return json({ ok: true });
    }
  },
  {
    method: 'PUT', path: '/api/settings/targets', cap: 'settings',
    async handler(request, ctx) {
      const b = await readJson(request);
      const staffId = int(b.staff_id, { name: 'الموظف', min: 1, required: true });
      const category = oneOf(b.category, ['وسيط', 'مكتب', 'شركة', 'مالك', 'مقدم خدمة'], 'الفئة');
      const year = int(b.year, { name: 'السنة', min: 2020, max: 2100, required: true });
      const month = int(b.month, { name: 'الشهر', min: 1, max: 12, required: true });
      const target = int(b.target, { name: 'الهدف', min: 0, max: 100000, required: true });
      const before = await ctx.env.DB.prepare('SELECT * FROM staff_targets WHERE staff_id = ?1 AND category = ?2 AND year = ?3 AND month = ?4').bind(staffId, category, year, month).first();
      await ctx.env.DB.batch([
        ctx.env.DB.prepare(`INSERT INTO staff_targets (staff_id, category, year, month, target) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(staff_id, category, year, month) DO UPDATE SET target = ?5`).bind(staffId, category, year, month, target),
        auditStmt(ctx.env, ctx, before ? 'تعديل' : 'إضافة', 'staff_targets', `${staffId}|${category}|${year}-${month}`, before, { staff_id: staffId, category, year, month, target })
      ]);
      return json({ ok: true });
    }
  },
  {
    method: 'PUT', path: '/api/settings/general', cap: 'settings',
    async handler(request, ctx) {
      const b = await readJson(request);
      const allowed = {
        renewal_days: v => String(int(v, { name: 'أيام تنبيه التجديد', min: 1, max: 120, required: true })),
        raad_classification: v => oneOf(v, ['مصروف رواتب', 'مسحوبات مالك'], 'تصنيف مخصص رعد'),
        opening_cash: v => { try { return String(toHalalas(v) ?? 0); } catch { throw bad('الرصيد الافتتاحي غير صالح'); } },
        opening_vat_payable: v => { try { return String(toHalalas(v) ?? 0); } catch { throw bad('الضريبة الافتتاحية غير صالحة'); } }
      };
      const stmts = [];
      for (const [k, v] of Object.entries(b)) {
        if (!allowed[k]) throw bad(`الإعداد «${k}» غير قابل للتعديل من هنا`);
        const val = allowed[k](v);
        const before = await ctx.env.DB.prepare('SELECT value FROM settings WHERE key = ?1').bind(k).first();
        stmts.push(ctx.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2').bind(k, val));
        stmts.push(auditStmt(ctx.env, ctx, 'تعديل', 'settings', k, { value: before?.value ?? null }, { value: val }));
      }
      if (stmts.length) await ctx.env.DB.batch(stmts);
      return json({ ok: true });
    }
  },

  // ---------- سجل التدقيق ----------
  {
    method: 'GET', path: '/api/audit', cap: 'audit',
    async handler(request, ctx) {
      const q = ctx.url.searchParams, binds = [], where = [];
      if (q.get('entity')) { binds.push(str(q.get('entity'), { name: 'الجدول', max: 40 })); where.push(`entity = ?${binds.length}`); }
      if (q.get('entity_id')) { binds.push(str(q.get('entity_id'), { name: 'المعرف', max: 40 })); where.push(`entity_id = ?${binds.length}`); }
      if (q.get('user')) { binds.push(int(q.get('user'), { name: 'المستخدم', min: 1 })); where.push(`user_id = ?${binds.length}`); }
      if (q.get('action')) { binds.push(str(q.get('action'), { name: 'الإجراء', max: 40 })); where.push(`action = ?${binds.length}`); }
      const page = Math.max(1, Number(q.get('page')) || 1);
      const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const { results } = await ctx.env.DB.prepare(`SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT 100 OFFSET ${(page - 1) * 100}`).bind(...binds).all();
      const total = await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log ${w}`).bind(...binds).first();
      // الرواتب: تفاصيل قيود بنود الرواتب ما تظهر إلا لمن له صلاحية (كل أدوار السجل مالية أصلًا)
      return json({ rows: results.map(r => ({ ...r, before: r.before_json ? JSON.parse(r.before_json) : null, after: r.after_json ? JSON.parse(r.after_json) : null, before_json: undefined, after_json: undefined })), total: total.n, page });
    }
  },

  // ---------- النسخ الاحتياطي ----------
  {
    method: 'GET', path: '/api/backups', cap: 'backup',
    async handler(request, ctx) {
      const { results } = await ctx.env.DB.prepare('SELECT * FROM backups ORDER BY id DESC LIMIT 60').all();
      return json({ rows: results, today: today(ctx.env) });
    }
  },
  {
    method: 'POST', path: '/api/backups', cap: 'backup',
    async handler(request, ctx) { return json(await runDailyBackup(ctx.env, 'يدوي', ctx), 201); }
  },
  {
    method: 'GET', path: '/api/backups/:id', cap: 'backup',
    async handler(request, ctx) {
      const row = await ctx.env.DB.prepare('SELECT * FROM backups WHERE id = ?1').bind(int(ctx.params.id, { name: 'المعرف', min: 1, required: true })).first();
      if (!row) throw notFound();
      const obj = await ctx.env.FILES.get(row.key);
      if (!obj) throw notFound('ملف النسخة غير موجود');
      await audit(ctx.env, ctx, 'تنزيل نسخة احتياطية', 'backups', row.id, null, null);
      return new Response(obj.body, { headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="shaqati-backup-${row.created_at.slice(0, 10)}-${row.id}.json"`, 'Cache-Control': 'no-store' } });
    }
  }
];
