// الاشتراكات، الدخل الإضافي، المصاريف، البوابة والبنك
import { json, readJson, bad, notFound, forbidden, str, oneOf, int, HttpError, PERIOD_RE, DATE_RE } from '../lib/http.js';
import { auditStmt, audit } from '../lib/audit.js';
import { can } from '../lib/perm.js';
import { parseYMD, priceSubscription, endDate, toHalalas, toRiyal, vatOn, splitByYear, periodOf, reconcile, addDays, roundHalala } from '../lib/finance.js';
import { STAGES, EXTRA_SOURCES, SVC_SOURCES, getSettings, today, buildYear } from '../lib/reports.js';

const METHODS = ['بوابة الدفع', 'تحويل بنكي', 'نقدًا'];
const GROUP_OF = { 'وسيط': 'وسطاء', 'مكتب': 'مكاتب', 'شركة': 'شركات ومطورون', 'مالك': 'ملاك' };
const now = () => new Date().toISOString();
const date = (v, name) => { const s = str(v, { name, max: 10, required: true }); if (!DATE_RE.test(s)) throw bad(`${name} غير صالح`); try { parseYMD(s); } catch { throw bad(`${name} غير صالح`); } return s; };
const money = (v, name, { required = true, allowZero = false } = {}) => {
  let h;
  try { h = toHalalas(v); } catch { throw bad(`${name} غير صالح`); }
  if (h === null) { if (required) throw bad(`${name} مطلوب`); return null; }
  if (h < 0 || (!allowZero && h === 0)) throw bad(`${name} لازم يكون أكبر من صفر`);
  if (h > 10_000_000_00) throw bad(`${name} أكبر من المسموح`);
  return h;
};

function subOut(r) {
  return { ...r, list_price: toRiyal(r.list_price), discount_amount: toRiyal(r.discount_amount), net_amount: toRiyal(r.net_amount), vat_amount: toRiyal(r.vat_amount), total_amount: toRiyal(r.total_amount) };
}

/** حسبة الاشتراك الكاملة (تُستخدم في الحفظ والمعاينة) */
export function subscriptionCalc(pkg, discountPct, paymentDate, vatRate) {
  const p = priceSubscription(pkg.price, discountPct, vatRate);
  const end = endDate(paymentDate, pkg.duration_months);
  const year = Number(paymentDate.slice(0, 4));
  const split = splitByYear(p.net_amount, paymentDate, pkg.duration_months, year);
  return { ...p, start_date: paymentDate, end_date: end, renewal_alert_date: addDays(end, -30),
    monthly_revenue: roundHalala(p.net_amount / pkg.duration_months), recognized_in_year: roundHalala(split.recognized), deferred_next: p.net_amount - roundHalala(split.recognized), year,
    months_in_year: Math.min(pkg.duration_months, 13 - Number(paymentDate.slice(5, 7))) };
}

// ---------- المصاريف الثابتة الشهرية: تنضاف تلقائيًا ----------
export async function ensureRecurring(env, period, ctx) {
  if (!PERIOD_RE.test(period)) return 0;
  const { results: cats } = await env.DB.prepare(`SELECT * FROM expense_categories WHERE active = 1 AND is_fixed = 1 AND fixed_amount > 0 AND (fixed_start IS NULL OR fixed_start <= ?1)`).bind(period).all();
  let added = 0;
  for (const c of cats) {
    const row = await env.DB.prepare(`INSERT OR IGNORE INTO expenses (category_id, amount, expense_date, period, vendor, description, payment_method, is_recurring, created_by, created_at)
      VALUES (?1, ?2, ?3, ?4, NULL, ?5, 'تحويل بنكي', 1, ?6, ?7) RETURNING *`)
      .bind(c.id, c.fixed_amount, `${period}-01`, period, `${c.name} — مصروف ثابت شهري (إضافة تلقائية)`, ctx?.user?.id ?? null, now()).first();
    if (row) { added++; await audit(env, ctx || { user: { id: null, name: 'النظام' } }, 'إضافة تلقائية', 'expenses', row.id, null, row); }
  }
  return added;
}

async function reverseEntry(ctx, table, id, reason, cap) {
  const env = ctx.env;
  const orig = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?1`).bind(id).first();
  if (!orig) throw notFound();
  if (orig.reverses_id) throw bad('هذا قيد عكسي أصلًا');
  if (orig.status !== 'قائم') throw bad('القيد ملغى مسبقًا');
  if (table === 'expenses' && orig.category_id) {
    const c = await env.DB.prepare('SELECT is_salary FROM expense_categories WHERE id = ?1').bind(orig.category_id).first();
    if (c?.is_salary && !can(ctx.user.role, 'salaries.read')) throw forbidden();
  }
  const neg = { ...orig };
  delete neg.id;
  for (const k of ['amount', 'net_amount', 'vat_amount', 'total_amount', 'list_price', 'discount_amount', 'deal_value', 'commission']) if (k in neg && neg[k] != null) neg[k] = -neg[k];
  Object.assign(neg, { status: 'قيد عكسي', reverses_id: orig.id, reversal_reason: reason, created_by: ctx.user.id, created_at: now() });
  if ('receipt_key' in neg) { neg.receipt_key = null; neg.receipt_name = null; neg.receipt_type = null; }
  if ('is_recurring' in neg) neg.is_recurring = 0;
  const cols = Object.keys(neg);
  const row = await env.DB.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((_, i) => '?' + (i + 1)).join(',')}) RETURNING *`).bind(...cols.map(k => neg[k])).first();
  await env.DB.batch([
    env.DB.prepare(`UPDATE ${table} SET status = 'ملغى', reversal_reason = ?1 WHERE id = ?2`).bind(reason, orig.id),
    auditStmt(env, ctx, 'قيد عكسي', table, orig.id, { status: orig.status }, { status: 'ملغى', reversal_id: row.id, reason }),
    auditStmt(env, ctx, 'إضافة', table, row.id, null, row)
  ]);
  return row;
}

const reasonOf = async request => str((await readJson(request)).reason, { name: 'سبب الإلغاء', max: 300, required: true });

// أنواع الإيصالات المسموحة (يُتحقق من محتوى الملف نفسه، مو من الاسم)
function sniff(u8) {
  const s = (o, arr) => arr.every((b, i) => u8[o + i] === b);
  if (s(0, [0xFF, 0xD8, 0xFF])) return 'image/jpeg';
  if (s(0, [0x89, 0x50, 0x4E, 0x47])) return 'image/png';
  if (s(0, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf';
  if (s(0, [0x52, 0x49, 0x46, 0x46]) && s(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  if (s(4, [0x66, 0x74, 0x79, 0x70])) return 'image/heic';
  return null;
}

export default [
  {
    method: 'GET', path: '/api/meta',
    async handler(request, ctx) {
      const env = ctx.env, role = ctx.user.role;
      const [staff, packages, cats, settings] = await Promise.all([
        env.DB.prepare('SELECT id, name, title FROM staff WHERE active = 1 ORDER BY sort, id').all(),
        env.DB.prepare('SELECT * FROM packages ORDER BY sort, id').all(),
        can(role, 'expenses.read') ? env.DB.prepare('SELECT * FROM expense_categories WHERE active = 1 ORDER BY sort, id').all() : { results: [] },
        getSettings(env)
      ]);
      return json({
        staff: staff.results,
        packages: packages.results.map(p => ({ ...p, price: p.price == null ? null : toRiyal(p.price) })),
        expense_categories: cats.results.filter(c => !c.is_salary || can(role, 'salaries.read')).map(c => ({ ...c, monthly_budget: toRiyal(c.monthly_budget), fixed_amount: toRiyal(c.fixed_amount) })),
        stages: STAGES, categories: ['وسيط', 'مكتب', 'شركة', 'مالك', 'مقدم خدمة'], methods: METHODS,
        extra_sources: EXTRA_SOURCES, svc_sources: SVC_SOURCES, vat_rate: settings.vat_rate, renewal_days: settings.renewal_days, today: today(env)
      });
    }
  },

  // ================= الاشتراكات =================
  {
    method: 'GET', path: '/api/subscriptions', cap: 'subscriptions.read',
    async handler(request, ctx) {
      const q = ctx.url.searchParams, binds = [], where = [];
      if (q.get('period')) { const p = q.get('period'); if (!PERIOD_RE.test(p)) throw bad('الشهر غير صالح'); binds.push(p + '%'); where.push(`x.payment_date LIKE ?${binds.length}`); }
      if (q.get('subscriber')) { binds.push(int(q.get('subscriber'), { name: 'المشترك', min: 1 })); where.push(`x.subscriber_id = ?${binds.length}`); }
      const { results } = await ctx.env.DB.prepare(`SELECT x.*, s.name AS subscriber_name, s.category FROM subscriptions x JOIN subscribers s ON s.id = x.subscriber_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY x.payment_date DESC, x.id DESC LIMIT 1000`).bind(...binds).all();
      return json({ rows: results.map(subOut) });
    }
  },
  {
    method: 'POST', path: '/api/subscriptions/preview', cap: 'subscriptions.write',
    async handler(request, ctx) {
      const b = await readJson(request);
      const pkg = await ctx.env.DB.prepare('SELECT * FROM packages WHERE id = ?1').bind(int(b.package_id, { name: 'الباقة', min: 1, required: true })).first();
      if (!pkg || pkg.price == null) throw bad('الباقة غير متاحة أو بلا سعر');
      const s = await getSettings(ctx.env);
      const c = subscriptionCalc(pkg, Number(b.discount_pct) || 0, date(b.payment_date, 'تاريخ الدفع'), s.vat_rate);
      return json(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'number' && !['discount_pct', 'year', 'months_in_year'].includes(k) ? toRiyal(v) : v])));
    }
  },
  {
    method: 'POST', path: '/api/subscriptions', cap: 'subscriptions.write',
    async handler(request, ctx) {
      const env = ctx.env, b = await readJson(request);
      const subscriberId = int(b.subscriber_id, { name: 'المشترك', min: 1, required: true });
      const pkgId = int(b.package_id, { name: 'الباقة', min: 1, required: true });
      const paymentDate = date(b.payment_date, 'تاريخ الدفع');
      const method = oneOf(b.payment_method, METHODS, 'طريقة الدفع');
      const ref = str(b.payment_ref, { name: 'رقم العملية', max: 60, pattern: /^[A-Za-z0-9\-_/.]+$/ });
      if (method === 'بوابة الدفع' && !ref) throw bad('رقم العملية مطلوب لدفعات البوابة');
      const discount = Number(b.discount_pct ?? 0);
      if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw bad('الخصم لازم يكون بين 0 و100٪');
      const notes = str(b.notes, { name: 'الملاحظة', max: 500 });
      const [sub, pkg, settings] = await Promise.all([
        env.DB.prepare('SELECT * FROM subscribers WHERE id = ?1').bind(subscriberId).first(),
        env.DB.prepare('SELECT * FROM packages WHERE id = ?1').bind(pkgId).first(),
        getSettings(env)
      ]);
      if (!sub) throw bad('المشترك غير موجود');
      if (!pkg || !pkg.active) throw bad('الباقة غير متاحة');
      if (pkg.price == null) throw bad('الباقة بلا سعر معتمد');
      if (GROUP_OF[sub.category] !== pkg.category_group) throw bad(`الباقة لفئة «${pkg.category_group}» والمشترك «${sub.category}». اختر باقة من فئته`);
      if (ref) {
        const dup = await env.DB.prepare(`SELECT id FROM subscriptions WHERE payment_ref = ?1 AND reverses_id IS NULL AND status = 'قائم'`).bind(ref).first();
        if (dup) throw bad('رقم العملية مسجّل لاشتراك آخر');
      }
      const c = subscriptionCalc(pkg, discount, paymentDate, settings.vat_rate);
      const t = now();
      const row = await env.DB.prepare(`INSERT INTO subscriptions (subscriber_id, package_id, package_name, category_group, duration_months, list_price, discount_pct, discount_amount, net_amount, vat_amount, total_amount,
          payment_date, payment_method, payment_ref, start_date, end_date, notes, created_by, created_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19) RETURNING *`)
        .bind(sub.id, pkg.id, pkg.name, pkg.category_group, pkg.duration_months, c.list_price, c.discount_pct, c.discount_amount, c.net_amount, c.vat_amount, c.total_amount,
          paymentDate, method, ref, c.start_date, c.end_date, notes, ctx.user.id, t).first();
      const stmts = [auditStmt(env, ctx, 'إضافة', 'subscriptions', row.id, null, row)];
      if (sub.stage !== 'مدفوع') {
        let prev = sub.stage;
        for (const st of STAGES.slice(STAGES.indexOf(sub.stage) + 1)) {
          stmts.push(env.DB.prepare('INSERT INTO stage_history (subscriber_id, from_stage, to_stage, at, by_user) VALUES (?1,?2,?3,?4,?5)').bind(sub.id, prev, st, `${paymentDate}T12:00:00.000Z` < t ? `${paymentDate}T12:00:00.000Z` : t, ctx.user.id));
          prev = st;
        }
        stmts.push(env.DB.prepare(`UPDATE subscribers SET stage = 'مدفوع', updated_at = ?1, activated_at = COALESCE(activated_at, ?1) WHERE id = ?2`).bind(t, sub.id));
        stmts.push(auditStmt(env, ctx, 'تغيير المرحلة', 'subscribers', sub.id, { stage: sub.stage }, { stage: 'مدفوع' }));
      } else {
        stmts.push(env.DB.prepare('UPDATE subscribers SET updated_at = ?1 WHERE id = ?2').bind(t, sub.id));
      }
      await env.DB.batch(stmts);
      return json({ ...subOut(row), calc: { monthly_revenue: toRiyal(c.monthly_revenue), recognized_in_year: toRiyal(c.recognized_in_year), deferred_next: toRiyal(c.deferred_next), renewal_alert_date: c.renewal_alert_date } }, 201);
    }
  },
  {
    method: 'PATCH', path: '/api/subscriptions/:id', cap: 'subscriptions.write',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const b = await readJson(request);
      const before = await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?1').bind(id).first();
      if (!before) throw notFound();
      for (const k of Object.keys(b)) if (!['notes', 'payment_ref'].includes(k)) throw bad('المبالغ والتواريخ لا تُعدّل. ألغِ بقيد عكسي وسجّل من جديد');
      const upd = { notes: 'notes' in b ? str(b.notes, { name: 'الملاحظة', max: 500 }) : before.notes, payment_ref: 'payment_ref' in b ? str(b.payment_ref, { name: 'رقم العملية', max: 60, pattern: /^[A-Za-z0-9\-_/.]+$/ }) : before.payment_ref };
      await ctx.env.DB.batch([
        ctx.env.DB.prepare('UPDATE subscriptions SET notes = ?1, payment_ref = ?2 WHERE id = ?3').bind(upd.notes, upd.payment_ref, id),
        auditStmt(ctx.env, ctx, 'تعديل', 'subscriptions', id, { notes: before.notes, payment_ref: before.payment_ref }, upd)
      ]);
      return json(subOut({ ...before, ...upd }));
    }
  },
  {
    method: 'POST', path: '/api/subscriptions/:id/reverse', cap: 'subscriptions.write',
    async handler(request, ctx) {
      const row = await reverseEntry(ctx, 'subscriptions', int(ctx.params.id, { name: 'المعرف', min: 1, required: true }), await reasonOf(request));
      return json(subOut(row), 201);
    }
  },
  {
    method: 'GET', path: '/api/subscriptions/renewals', cap: 'subscribers.read',
    async handler(request, ctx) {
      const s = await getSettings(ctx.env), t = today(ctx.env);
      const days = Math.min(365, Math.max(1, Number(ctx.url.searchParams.get('days')) || s.renewal_days));
      const { results } = await ctx.env.DB.prepare(`SELECT x.id, x.subscriber_id, s.name AS subscriber_name, s.phone, s.category, st.name AS staff_name, x.package_name, x.end_date
        FROM subscriptions x JOIN subscribers s ON s.id = x.subscriber_id LEFT JOIN staff st ON st.id = s.staff_id
        WHERE x.status = 'قائم' AND x.reverses_id IS NULL AND x.end_date BETWEEN ?1 AND ?2
          AND NOT EXISTS (SELECT 1 FROM subscriptions y WHERE y.subscriber_id = x.subscriber_id AND y.status = 'قائم' AND y.reverses_id IS NULL AND y.end_date > x.end_date)
        ORDER BY x.end_date`).bind(t, addDays(t, days)).all();
      return json({ today: t, days, rows: results });
    }
  },

  // ================= الدخل الإضافي =================
  {
    method: 'GET', path: '/api/extra', cap: 'extra.read',
    async handler(request, ctx) {
      const q = ctx.url.searchParams, binds = [], where = [];
      if (q.get('source')) { binds.push(oneOf(q.get('source'), EXTRA_SOURCES, 'المصدر')); where.push(`e.source = ?${binds.length}`); }
      if (q.get('period')) { if (!PERIOD_RE.test(q.get('period'))) throw bad('الشهر غير صالح'); binds.push(q.get('period') + '%'); where.push(`e.income_date LIKE ?${binds.length}`); }
      const { results } = await ctx.env.DB.prepare(`SELECT e.*, s.name AS subscriber_name FROM extra_income e LEFT JOIN subscribers s ON s.id = e.subscriber_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.income_date DESC, e.id DESC LIMIT 1000`).bind(...binds).all();
      const totals = {};
      for (const r of results) { const t = (totals[r.source] ??= { net: 0, vat: 0, count: 0 }); t.net += r.net_amount; t.vat += r.vat_amount; t.count += r.reverses_id ? -1 : 1; }
      for (const k in totals) { totals[k].net = toRiyal(totals[k].net); totals[k].vat = toRiyal(totals[k].vat); }
      return json({ rows: results.map(r => ({ ...r, net_amount: toRiyal(r.net_amount), vat_amount: toRiyal(r.vat_amount), total_amount: toRiyal(r.total_amount), deal_value: r.deal_value == null ? null : toRiyal(r.deal_value), commission: r.commission == null ? null : toRiyal(r.commission) })), totals });
    }
  },
  {
    method: 'POST', path: '/api/extra', cap: 'extra.write',
    async handler(request, ctx) {
      const env = ctx.env, b = await readJson(request);
      const source = oneOf(b.source, EXTRA_SOURCES, 'المصدر');
      const incomeDate = date(b.income_date, 'التاريخ');
      const method = oneOf(b.payment_method, METHODS, 'طريقة الدفع');
      const ref = str(b.payment_ref, { name: 'رقم العملية', max: 60, pattern: /^[A-Za-z0-9\-_/.]+$/ });
      const subscriberId = int(b.subscriber_id, { name: 'المشترك', min: 1 });
      const description = str(b.description, { name: 'الوصف', max: 300 });
      const settings = await getSettings(env);
      if (subscriberId) { const s = await env.DB.prepare('SELECT id FROM subscribers WHERE id = ?1').bind(subscriberId).first(); if (!s) throw bad('المشترك غير موجود'); }
      let net, deal = null, commission = null, share = null, months = 0;
      if (source === 'الطلبات الخاصة') {
        deal = money(b.deal_value, 'قيمة البيع', { required: false });
        commission = money(b.commission, 'العمولة المحصلة');
        share = Number(b.share_pct ?? 20);
        if (!Number.isFinite(share) || share <= 0 || share > 100) throw bad('نسبة الحصة غير صالحة');
        net = roundHalala(commission * share / 100);
      } else {
        net = money(b.net_amount, 'المبلغ قبل الضريبة');
      }
      // شقتي خدمات وشقتي مزايا: الخدمة 12 شهرًا من شهر الدفع. المسارات المستقلة: تتحقق عند التحصيل (ورقة الدخل الإضافي)
      if (SVC_SOURCES.includes(source) || source === 'شقتي مزايا') months = 12;
      const vat = vatOn(net, settings.vat_rate);
      const row = await env.DB.prepare(`INSERT INTO extra_income (source, subscriber_id, description, deal_value, commission, share_pct, net_amount, vat_amount, total_amount, service_months, income_date, payment_method, payment_ref, created_by, created_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15) RETURNING *`)
        .bind(source, subscriberId, description, deal, commission, share, net, vat, net + vat, months, incomeDate, method, ref, ctx.user.id, now()).first();
      await audit(env, ctx, 'إضافة', 'extra_income', row.id, null, row);
      return json({ ...row, net_amount: toRiyal(net), vat_amount: toRiyal(vat), total_amount: toRiyal(net + vat) }, 201);
    }
  },
  {
    method: 'POST', path: '/api/extra/:id/reverse', cap: 'extra.write',
    async handler(request, ctx) {
      const row = await reverseEntry(ctx, 'extra_income', int(ctx.params.id, { name: 'المعرف', min: 1, required: true }), await reasonOf(request));
      return json({ ...row, net_amount: toRiyal(row.net_amount) }, 201);
    }
  },

  // ================= المصاريف =================
  {
    method: 'GET', path: '/api/expenses', cap: 'expenses.read',
    async handler(request, ctx) {
      const env = ctx.env, role = ctx.user.role;
      const period = ctx.url.searchParams.get('period') || today(env).slice(0, 7);
      if (!PERIOD_RE.test(period)) throw bad('الشهر غير صالح');
      if (period <= today(env).slice(0, 7)) await ensureRecurring(env, period, ctx);
      const salaryOk = can(role, 'salaries.read');
      const [rows, cats, Y] = await Promise.all([
        env.DB.prepare(`SELECT e.*, c.name AS category_name, c.is_salary, u.name AS created_by_name FROM expenses e JOIN expense_categories c ON c.id = e.category_id
          LEFT JOIN users u ON u.id = e.created_by WHERE e.period = ?1 ${salaryOk ? '' : 'AND c.is_salary = 0'} ORDER BY c.sort, e.expense_date, e.id`).bind(period).all(),
        env.DB.prepare(`SELECT * FROM expense_categories WHERE active = 1 ${salaryOk ? '' : 'AND is_salary = 0'} ORDER BY sort, id`).all(),
        buildYear(env, Number(period.slice(0, 4)))
      ]);
      const mi = Number(period.slice(5, 7)) - 1;
      const groups = cats.results.map(c => {
        const items = rows.results.filter(r => r.category_id === c.id);
        const planBudget = c.plan_metric && c.plan_metric !== 'exp:pending_costs' ? (Y.plan[c.plan_metric]?.[mi] ?? null) : null;
        const budget = planBudget !== null ? planBudget : toRiyal(c.monthly_budget);
        const spent = toRiyal(items.reduce((a, r) => a + r.amount, 0));
        return { id: c.id, name: c.name, is_fixed: !!c.is_fixed, is_salary: !!c.is_salary, budget, spent, over: spent > budget,
          items: items.map(r => ({ ...r, amount: toRiyal(r.amount), has_receipt: !!r.receipt_key, receipt_key: undefined })) };
      });
      return json({ period, groups, total: groups.reduce((a, g) => a + g.spent, 0), budget: groups.reduce((a, g) => a + g.budget, 0) });
    }
  },
  {
    method: 'POST', path: '/api/expenses', cap: 'expenses.write',
    async handler(request, ctx) {
      const env = ctx.env, b = await readJson(request);
      const catId = int(b.category_id, { name: 'البند', min: 1, required: true });
      const cat = await env.DB.prepare('SELECT * FROM expense_categories WHERE id = ?1 AND active = 1').bind(catId).first();
      if (!cat) throw bad('البند غير موجود');
      if (cat.is_salary && !can(ctx.user.role, 'salaries.read')) throw forbidden();
      const amount = money(b.amount, 'المبلغ');
      const expenseDate = date(b.expense_date, 'التاريخ');
      const row = await env.DB.prepare(`INSERT INTO expenses (category_id, amount, expense_date, period, vendor, description, payment_method, is_recurring, created_by, created_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,0,?8,?9) RETURNING *`)
        .bind(catId, amount, expenseDate, periodOf(expenseDate), str(b.vendor, { name: 'المورد', max: 120 }), str(b.description, { name: 'الوصف', max: 300 }),
          b.payment_method ? oneOf(b.payment_method, METHODS, 'طريقة الدفع') : 'تحويل بنكي', ctx.user.id, now()).first();
      await audit(env, ctx, 'إضافة', 'expenses', row.id, null, row);
      return json({ ...row, amount: toRiyal(row.amount) }, 201);
    }
  },
  {
    method: 'POST', path: '/api/expenses/recurring', cap: 'expenses.write',
    async handler(request, ctx) {
      const b = await readJson(request);
      if (!PERIOD_RE.test(b.period || '')) throw bad('الشهر غير صالح');
      return json({ added: await ensureRecurring(ctx.env, b.period, ctx) });
    }
  },
  {
    method: 'POST', path: '/api/expenses/:id/receipt', cap: 'expenses.write',
    async handler(request, ctx) {
      const env = ctx.env, id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const exp = await env.DB.prepare('SELECT e.*, c.is_salary FROM expenses e JOIN expense_categories c ON c.id = e.category_id WHERE e.id = ?1').bind(id).first();
      if (!exp) throw notFound('المصروف غير موجود');
      if (exp.is_salary && !can(ctx.user.role, 'salaries.read')) throw forbidden();
      if (exp.reverses_id) throw bad('القيد العكسي ما يحتاج إيصال');
      const len = Number(request.headers.get('Content-Length') || 0);
      if (len > 8 * 1024 * 1024) throw new HttpError(413, 'حجم الإيصال أكبر من 8 ميجا');
      const buf = new Uint8Array(await request.arrayBuffer());
      if (!buf.length) throw bad('الملف فارغ');
      if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'حجم الإيصال أكبر من 8 ميجا');
      const type = sniff(buf);
      if (!type) throw bad('نوع الملف غير مدعوم. ارفع صورة (JPG/PNG/WEBP/HEIC) أو PDF');
      let name = 'receipt';
      try { name = decodeURIComponent(request.headers.get('X-File-Name') || 'receipt'); } catch { /* اسم غير صالح */ }
      name = name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 80) || 'receipt';
      const key = `receipts/${exp.period}/${id}-${crypto.randomUUID()}`;
      await env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
      await env.DB.batch([
        env.DB.prepare('UPDATE expenses SET receipt_key = ?1, receipt_name = ?2, receipt_type = ?3 WHERE id = ?4').bind(key, name, type, id),
        auditStmt(env, ctx, 'إرفاق إيصال', 'expenses', id, { receipt: exp.receipt_name }, { receipt: name, type, bytes: buf.length })
      ]);
      return json({ ok: true, receipt_name: name, type });
    }
  },
  {
    method: 'GET', path: '/api/expenses/:id/receipt', cap: 'expenses.read',
    async handler(request, ctx) {
      const env = ctx.env, id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const exp = await env.DB.prepare('SELECT e.receipt_key, e.receipt_name, e.receipt_type, c.is_salary FROM expenses e JOIN expense_categories c ON c.id = e.category_id WHERE e.id = ?1').bind(id).first();
      if (!exp || !exp.receipt_key) throw notFound('ما فيه إيصال');
      if (exp.is_salary && !can(ctx.user.role, 'salaries.read')) throw forbidden();
      const obj = await env.FILES.get(exp.receipt_key);
      if (!obj) throw notFound('ملف الإيصال غير موجود');
      return new Response(obj.body, { headers: {
        'Content-Type': exp.receipt_type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(exp.receipt_name)}`,
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'Cache-Control': 'private, no-store'
      } });
    }
  },
  {
    method: 'POST', path: '/api/expenses/:id/reverse', cap: 'expenses.write',
    async handler(request, ctx) {
      const row = await reverseEntry(ctx, 'expenses', int(ctx.params.id, { name: 'المعرف', min: 1, required: true }), await reasonOf(request));
      return json({ ...row, amount: toRiyal(row.amount) }, 201);
    }
  },

  // ================= البوابة والبنك =================
  {
    method: 'GET', path: '/api/gateway', cap: 'gateway.read',
    async handler(request, ctx) {
      const year = int(ctx.url.searchParams.get('year') || today(ctx.env).slice(0, 4), { name: 'السنة', min: 2020, max: 2100 });
      const Y = await buildYear(ctx.env, year);
      const months = Y.gwByMonth.map((g, i) => {
        const r = Y.recon[i];
        const R = h => (h == null ? null : toRiyal(h));
        return {
          period: `${year}-${String(i + 1).padStart(2, '0')}`,
          invoices_count: g?.invoices_count ?? null, invoices_net: R(g?.invoices_net), gateway_total: R(g?.gateway_total), gateway_fees: R(g?.gateway_fees),
          gateway_net: R(r.gateway_net), bank_deposit: R(g?.bank_deposit), bank_balance: R(g?.bank_balance), unique_listings: g?.unique_listings ?? null, notes: g?.notes ?? null,
          updated_at: g?.updated_at ?? null,
          computed: { paid_count: Y.m.subs_count[i], extra_ops: Y.m.extra_count[i], payments_net: toRiyal(Y.m.subs_net[i] + Y.m.extra_net[i]), payments_total: toRiyal(Y.m.subs_total[i] + Y.m.extra_total[i]), gateway_payments_total: toRiyal(Y.m.subs_gateway_total[i] + Y.m.extra_gateway_total[i]) },
          diff_subs_invoices: r.diff_subs_invoices, diff_invoices_gateway: R(r.diff_invoices_gateway), diff_gateway_bank: R(r.diff_gateway_bank), status: r.status
        };
      });
      return json({ year, months, vat_rate: Y.settings.vat_rate });
    }
  },
  {
    method: 'PUT', path: '/api/gateway/:period', cap: 'gateway.write',
    async handler(request, ctx) {
      const env = ctx.env, period = ctx.params.period;
      if (!PERIOD_RE.test(period)) throw bad('الشهر غير صالح');
      const b = await readJson(request);
      const m = (k, n) => money(b[k], n, { required: false, allowZero: true });
      const data = {
        invoices_count: int(b.invoices_count, { name: 'عدد الفواتير', min: 0, max: 1_000_000 }),
        invoices_net: m('invoices_net', 'الفواتير قبل الضريبة'), gateway_total: m('gateway_total', 'إجمالي البوابة'),
        gateway_fees: m('gateway_fees', 'رسوم البوابة'), bank_deposit: m('bank_deposit', 'ما نزل البنك'),
        bank_balance: (() => { try { const h = toHalalas(b.bank_balance); return h; } catch { throw bad('رصيد البنك غير صالح'); } })(),
        unique_listings: int(b.unique_listings, { name: 'الشقق الفريدة', min: 0, max: 10_000_000 }),
        notes: str(b.notes, { name: 'الملاحظات', max: 500 })
      };
      if (data.gateway_fees != null && data.gateway_total != null && data.gateway_fees > data.gateway_total) throw bad('الرسوم أكبر من إجمالي البوابة. راجع الأرقام');
      const before = await env.DB.prepare('SELECT * FROM gateway_months WHERE period = ?1').bind(period).first();
      const t = now();
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO gateway_months (period, invoices_count, invoices_net, gateway_total, gateway_fees, bank_deposit, bank_balance, unique_listings, notes, updated_by, updated_at)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
          ON CONFLICT(period) DO UPDATE SET invoices_count=?2, invoices_net=?3, gateway_total=?4, gateway_fees=?5, bank_deposit=?6, bank_balance=?7, unique_listings=?8, notes=?9, updated_by=?10, updated_at=?11`)
          .bind(period, data.invoices_count, data.invoices_net, data.gateway_total, data.gateway_fees, data.bank_deposit, data.bank_balance, data.unique_listings, data.notes, ctx.user.id, t),
        auditStmt(env, ctx, before ? 'تعديل' : 'إضافة', 'gateway_months', period, before, { period, ...data })
      ]);
      const Y = await buildYear(env, Number(period.slice(0, 4)));
      const r = Y.recon[Number(period.slice(5, 7)) - 1];
      return json({ ok: true, status: r.status, diff_subs_invoices: r.diff_subs_invoices, diff_invoices_gateway: r.diff_invoices_gateway == null ? null : toRiyal(r.diff_invoices_gateway), diff_gateway_bank: r.diff_gateway_bank == null ? null : toRiyal(r.diff_gateway_bank) });
    }
  }
];

export { reconcile };
