// الخطة مقابل الفعلي + لوحة القيادة الرئيسية + استيراد الخطة من Excel
import { json, bad, int, PERIOD_RE, HttpError } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { can } from '../lib/perm.js';
import { parsePlan } from '../lib/plan-import.js';
import { toRiyal, addDays, QUARTERS_AR, MONTHS_AR, arDate } from '../lib/finance.js';
import { buildYear, planVsActualRows, toQuarters, today, STAGES, getSettings } from '../lib/reports.js';
import { sha256 } from '../lib/auth.js';

export async function applyPlan(env, parsed, meta) {
  const stmts = [];
  const year = 2027;
  stmts.push(env.DB.prepare('DELETE FROM plan_monthly WHERE year = ?1').bind(year));
  for (const r of parsed.monthly) stmts.push(env.DB.prepare('INSERT INTO plan_monthly (year, month, metric, value) VALUES (?1,?2,?3,?4)').bind(r.year, r.month, r.metric, r.value));
  const set = (k, v) => stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2').bind(k, String(v)));
  for (const [k, v] of Object.entries(parsed.settings)) set(k, v);
  set('plan_funnel', JSON.stringify(parsed.funnel));
  set('plan_year', year);
  // أهداف التفعيل لكل موظف
  const { results: staff } = await env.DB.prepare('SELECT id, name FROM staff').all();
  for (const t of parsed.staffTargets) {
    const st = staff.find(s => s.name === t.staff);
    if (!st) continue;
    stmts.push(env.DB.prepare(`INSERT INTO staff_targets (staff_id, category, year, month, target) VALUES (?1,?2,?3,?4,?5)
      ON CONFLICT(staff_id, category, year, month) DO UPDATE SET target = ?5`).bind(st.id, t.category, t.year, t.month, t.target));
  }
  // الباقات: تُضاف الناقصة فقط (التعديل من الإعدادات)
  parsed.packages.forEach((p, i) => stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO packages (name, category_group, tier, duration_months, price, price_status, active, sort)
    VALUES (?1,?2,?3,?4,?5,?6,1,?7)`).bind(p.name, p.category_group, p.tier, p.duration_months, p.price, p.price_status, i + 1)));
  stmts.push(env.DB.prepare('INSERT INTO plan_imports (file_name, sha256, summary, imported_by, imported_at) VALUES (?1,?2,?3,?4,?5)')
    .bind(meta.fileName, meta.sha, JSON.stringify(summarize(parsed)), meta.userId, new Date().toISOString()));
  await env.DB.batch(stmts);
}

export function summarize(parsed) {
  const sum = m => Math.round(parsed.monthly.filter(x => x.metric === m).reduce((a, x) => a + x.value, 0) * 100) / 100;
  const last = m => parsed.monthly.filter(x => x.metric === m).sort((a, b) => a.month - b.month).at(-1)?.value ?? 0;
  return {
    collection_subs: sum('subs_net'), revenue_recognized: sum('revenue_recognized'), expenses: sum('expenses_pl'),
    net_profit: sum('net_profit'), paid_subs: sum('paid_subs'), cash_end: last('cash_balance'), vat_collected: sum('subs_vat') + sum('extra_vat'),
    packages: parsed.packages.length, staff_targets: parsed.staffTargets.length
  };
}

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export default [
  {
    method: 'POST', path: '/api/plan/import', cap: 'plan.import',
    async handler(request, ctx) {
      const len = Number(request.headers.get('Content-Length') || 0);
      if (len > 10 * 1024 * 1024) throw new HttpError(413, 'الملف أكبر من 10 ميجا');
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.length < 100 || buf[0] !== 0x50 || buf[1] !== 0x4B) throw bad('الملف لازم يكون Excel بصيغة xlsx');
      const { results: staff } = await ctx.env.DB.prepare('SELECT name FROM staff').all();
      let parsed;
      try { parsed = await parsePlan(buf, { staffNames: staff.map(s => s.name) }); }
      catch (e) { throw bad('ما قدرنا نقرأ الملف: ' + (e.message || e)); }
      const shaBuf = await crypto.subtle.digest('SHA-256', buf);
      const sha = [...new Uint8Array(shaBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
      let fileName = 'plan.xlsx';
      try { fileName = decodeURIComponent(request.headers.get('X-File-Name') || fileName).slice(0, 120); } catch { /* */ }
      const summary = summarize(parsed);
      const before = await ctx.env.DB.prepare('SELECT summary FROM plan_imports ORDER BY id DESC LIMIT 1').first();
      await applyPlan(ctx.env, parsed, { fileName, sha, userId: ctx.user.id });
      await audit(ctx.env, ctx, 'استيراد الخطة', 'plan_monthly', 2027, before ? JSON.parse(before.summary) : null, { file: fileName, sha256: sha, ...summary });
      return json({ ok: true, summary });
    }
  },
  {
    method: 'GET', path: '/api/plan/compare', cap: 'plan.read',
    async handler(request, ctx) {
      const year = int(ctx.url.searchParams.get('year') || 2027, { name: 'السنة', min: 2020, max: 2100 });
      const Y = await buildYear(ctx.env, year);
      const rows = toQuarters(planVsActualRows(Y));
      const imp = await ctx.env.DB.prepare('SELECT file_name, imported_at, summary FROM plan_imports ORDER BY id DESC LIMIT 1').first();
      return json({ year, rows, months: MONTHS_AR, quarters: QUARTERS_AR, last_import: imp ? { ...imp, summary: JSON.parse(imp.summary) } : null,
        team: await teamProgress(ctx.env, Y, null), deferred: toRiyal(Y.deferred) });
    }
  },
  {
    method: 'GET', path: '/api/dashboard', cap: 'dashboard',
    async handler(request, ctx) {
      const env = ctx.env, t = today(env);
      const period = ctx.url.searchParams.get('period') || t.slice(0, 7);
      if (!PERIOD_RE.test(period)) throw bad('الشهر غير صالح');
      const year = Number(period.slice(0, 4)), mi = Number(period.slice(5, 7)) - 1;
      const Y = await buildYear(env, year);
      const amounts = can(ctx.user.role, 'dashboard.amounts');
      const P = k => Y.plan[k] || Array(12).fill(0);
      const out = { period, year, amounts, today: t };

      // مسار المشتركين: عدد اللي وصلوا كل مرحلة (تراكمي) ونسبة التحويل
      const { results: st } = await env.DB.prepare('SELECT stage, COUNT(*) AS n FROM subscribers GROUP BY stage').all();
      const cur = Object.fromEntries(st.map(r => [r.stage, r.n]));
      const reached = STAGES.map((s, i) => STAGES.slice(i).reduce((a, x) => a + (cur[x] || 0), 0));
      out.funnel = STAGES.map((s, i) => ({ stage: s, current: cur[s] || 0, reached: reached[i], conversion: i ? pct(reached[i], reached[i - 1]) : null }));
      out.plan_funnel = Y.settings.funnel;
      out.team = await teamProgress(env, Y, period);

      // التجديدات خلال 30 يوم
      const ren = await env.DB.prepare(`SELECT x.end_date, s.name FROM subscriptions x JOIN subscribers s ON s.id = x.subscriber_id
        WHERE x.status = 'قائم' AND x.reverses_id IS NULL AND x.end_date BETWEEN ?1 AND ?2
        AND NOT EXISTS (SELECT 1 FROM subscriptions y WHERE y.subscriber_id = x.subscriber_id AND y.status = 'قائم' AND y.reverses_id IS NULL AND y.end_date > x.end_date)
        ORDER BY x.end_date`).bind(t, addDays(t, Y.settings.renewal_days)).all();
      const attention = [];
      if (ren.results.length) attention.push({ kind: 'warning', type: 'renewals', title: `${ren.results.length} اشتراك ينتهي خلال ${Y.settings.renewal_days} يوم`, detail: `أقربها: ${ren.results[0].name} · ${arDate(ren.results[0].end_date)}`, link: '/subscribers?renewals=1' });

      if (amounts) {
        const coll = Y.m.subs_net[mi] + Y.m.extra_net[mi];
        const exp = Y.m.expenses_cash[mi] - Y.m.vat_paid[mi];
        const planColl = P('collection_net')[mi];
        const planExp = P('cash_outflows')[mi] - P('exp:vat_payment')[mi];
        const g = Y.gwByMonth[mi];
        const ytd = Y.m.subs_net.slice(0, mi + 1).reduce((a, b) => a + b, 0);
        const ytdPlan = P('subs_net').slice(0, mi + 1).reduce((a, b) => a + b, 0);
        out.kpis = {
          collection: { actual: toRiyal(coll), plan: planColl, pct: pct(toRiyal(coll), planColl) },
          expenses: { actual: toRiyal(exp), plan: planExp, pct: pct(toRiyal(exp), planExp) },
          net: { actual: toRiyal(coll - exp), plan: planColl - planExp, pct: pct(toRiyal(coll - exp), planColl - planExp) },
          bank: { actual: g?.bank_balance != null ? toRiyal(g.bank_balance) : null, plan: P('cash_balance')[mi], pct: g?.bank_balance != null ? pct(toRiyal(g.bank_balance), P('cash_balance')[mi]) : null, vat_reserve: toRiyal(Y.vatReserve[mi]) }
        };
        out.million = { actual: toRiyal(ytd), target: toRiyal(Y.settings.million_target), pct: pct(ytd, Y.settings.million_target), expected_pct: pct(ytdPlan * 100, Y.settings.million_target) };
        out.chart = { months: MONTHS_AR, plan: P('collection_net'), actual: Y.m.subs_net.map((v, i) => (i <= mi ? toRiyal(v + Y.m.extra_net[i]) : null)) };
        // فروقات المطابقة
        Y.recon.forEach((r, i) => {
          if (r.status !== 'راجع الفروقات' || i > mi) return;
          const parts = [];
          if (r.diff_subs_invoices) parts.push(`الاشتراكات مقابل الفواتير: ${r.diff_subs_invoices}`);
          if (r.diff_invoices_gateway && Math.abs(r.diff_invoices_gateway) >= 100) parts.push(`الفواتير مقابل البوابة: ${toRiyal(r.diff_invoices_gateway)} ر.س`);
          if (r.diff_gateway_bank && Math.abs(r.diff_gateway_bank) >= 100) parts.push(`البوابة مقابل البنك: ${toRiyal(r.diff_gateway_bank)} ر.س`);
          attention.unshift({ kind: 'danger', type: 'recon', title: `فرق في مطابقة ${MONTHS_AR[i]} ${year}`, detail: parts.join(' · '), link: `/bank?period=${year}-${String(i + 1).padStart(2, '0')}` });
        });
        const missing = Y.m.missing_receipts.slice(0, mi + 1).reduce((a, b) => a + b, 0);
        if (missing) attention.push({ kind: 'warning', type: 'receipts', title: `${missing} ${missing === 1 ? 'مصروف' : missing <= 10 ? 'مصاريف' : 'مصروفًا'} بدون إيصال`, detail: `حتى ${MONTHS_AR[mi]} ${year}`, link: '/expenses?missing=1' });
        // بنود فوق الميزانية في الشهر
        for (const c of Object.values(Y.byCategory)) {
          if (!c.plan_metric || c.plan_metric === 'exp:pending_costs' || c.plan_metric === 'exp:vat_payment') continue;
          const budget = P(c.plan_metric)[mi], spent = toRiyal(c.months[mi]);
          if (spent > budget + 0.001) attention.push({ kind: 'danger', type: 'budget', title: 'مصروف فوق الميزانية', detail: `${c.name} · ${(Math.round((spent - budget) * 100) / 100).toLocaleString('en-US')} ر.س فوق الميزانية`, link: `/expenses?period=${period}` });
        }
      }
      out.attention = attention;
      return json(out);
    }
  }
];

/** تقدم كل موظف مقابل أهداف التفعيل (خطة الربع الأول) */
export async function teamProgress(env, Y, period) {
  const { results } = await env.DB.prepare(`SELECT t.staff_id, s.name, t.category, t.month, t.target FROM staff_targets t JOIN staff s ON s.id = t.staff_id WHERE t.year = ?1 ORDER BY s.sort, t.category, t.month`).bind(Y.year).all();
  const byKey = {};
  for (const r of results) {
    const k = `${r.staff_id}|${r.category}`;
    const e = (byKey[k] ??= { staff_id: r.staff_id, name: r.name, category: r.category, monthly_target: Array(12).fill(0) });
    e.monthly_target[r.month - 1] = r.target;
  }
  const upTo = period ? Number(period.slice(5, 7)) - 1 : 11;
  const qStart = Math.floor(upTo / 3) * 3;
  return Object.values(byKey).map(e => {
    const actual = Y.activations[`${e.staff_id}|${e.category}`] || Array(12).fill(0);
    // نطاق الهدف: الربع اللي فيه الشهر المختار (أو كل الأشهر اللي لها هدف)
    const months = period ? [qStart, qStart + 1, qStart + 2] : e.monthly_target.map((t, i) => (t ? i : -1)).filter(i => i >= 0);
    const target = months.reduce((a, i) => a + e.monthly_target[i], 0);
    const done = months.filter(i => i <= upTo).reduce((a, i) => a + actual[i], 0);
    const expected = months.filter(i => i <= upTo).reduce((a, i) => a + e.monthly_target[i], 0);
    return { ...e, actual_monthly: actual, target, actual: done, expected, pct: pct(done, target), expected_pct: pct(expected, target) };
  }).filter(e => e.target > 0);
}
