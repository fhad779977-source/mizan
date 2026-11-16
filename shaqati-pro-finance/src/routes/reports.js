// التقارير والتصدير إلى Excel
import { json, bad, int, PERIOD_RE, notFound } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { writeWorkbook } from '../lib/xlsx.js';
import { toRiyal, MONTHS_AR, QUARTERS_AR } from '../lib/finance.js';
import { buildYear, planVsActualRows, toQuarters, trackingRows, TRACKING_HEADERS, vatReturns, GROUPS, EXTRA_SOURCES, today } from '../lib/reports.js';

const R = toRiyal;
const sum = (arr, idx) => idx.reduce((a, i) => a + arr[i], 0);

/** تقرير فترة (شهر أو ربع) */
async function periodReport(env, year, idx, title) {
  const Y = await buildYear(env, year);
  const P = k => Y.plan[k] || Array(12).fill(0);
  const psum = k => Math.round(sum(P(k), idx) * 100) / 100;
  const rows = planVsActualRows(Y);
  const last = idx[idx.length - 1];
  const summary = rows.map(r => ({
    label: r.label, count: !!r.count,
    plan: r.sum ? Math.round(sum(r.plan, idx) * 100) / 100 : r.plan[last],
    actual: r.sum ? (idx.some(i => r.actual[i] !== null) ? Math.round(idx.reduce((a, i) => a + (r.actual[i] || 0), 0) * 100) / 100 : null) : r.actual[last]
  }));
  const byGroup = GROUPS.map(g => ({ group: g, count: sum(Y.byGroup[g].count, idx), net: R(sum(Y.byGroup[g].net, idx)), plan_count: psum(`paid:${g}`), plan_net: psum(`net:${g}`) }));
  const bySource = EXTRA_SOURCES.map(s => ({ source: s, count: sum(Y.bySource[s].count, idx), net: R(sum(Y.bySource[s].net, idx)), vat: R(sum(Y.bySource[s].vat, idx)) }));
  const byCategory = Object.values(Y.byCategory).map(c => ({ name: c.name, is_salary: !!c.is_salary, actual: R(sum(c.months, idx)), budget: c.plan_metric && c.plan_metric !== 'exp:pending_costs' ? psum(c.plan_metric) : null }));
  const recognized = Math.round(sum(Y.revenue, idx)) / 100;
  return {
    title, year, months: idx.map(i => MONTHS_AR[i]), summary, byGroup, bySource, byCategory,
    revenue: { recognized, subs: Math.round(sum(Y.revenueSubs, idx)) / 100, extra: Math.round(sum(Y.revenueExtra, idx)) / 100, plan: psum('revenue_recognized') },
    vat: { collected: R(sum(Y.m.subs_vat, idx) + sum(Y.m.extra_vat, idx)), paid: R(sum(Y.m.vat_paid, idx)), reserve_end: R(Y.vatReserve[last]) },
    deferred_next_year: R(Y.deferred),
    recon: idx.map(i => ({ month: MONTHS_AR[i], status: Y.recon[i].status })),
    salaries: R(sum(Y.m.salaries, idx))
  };
}

function reportSheets(rep, { salaries }) {
  const money = v => (v === null || v === undefined ? null : { v, fmt: 'money' });
  const s1 = { name: 'الملخص', widths: [44, 18, 18, 18, 12], rows: [[rep.title, null, null, null, null], ['المؤشر', 'المستهدف', 'الفعلي', 'الفرق', 'النسبة']] , headerRows: 2 };
  for (const r of rep.summary) {
    const d = r.actual === null ? null : Math.round((r.actual - r.plan) * 100) / 100;
    s1.rows.push([r.label, r.count ? r.plan : money(r.plan), r.count ? r.actual : money(r.actual), r.count ? d : money(d), r.actual === null || !r.plan ? null : { v: r.actual / r.plan, fmt: 'pct' }]);
  }
  s1.rows.push([], ['الإيراد المعترف به: اشتراكات', null, money(rep.revenue.subs)], ['الإيراد المعترف به: دخل إضافي', null, money(rep.revenue.extra)],
    ['الإيراد المؤجل لما بعد السنة (من اشتراكات السنة)', null, money(rep.deferred_next_year)],
    ['ضريبة محصلة في الفترة', null, money(rep.vat.collected)], ['ضريبة مسددة للهيئة في الفترة', null, money(rep.vat.paid)], ['ضريبة محجوزة للهيئة آخر الفترة', null, money(rep.vat.reserve_end)]);
  const s2 = { name: 'الاشتراكات حسب الفئة', widths: [22, 14, 16, 14, 16], rows: [['الفئة', 'مدفوع: مستهدف', 'تحصيل ق.ض: مستهدف', 'مدفوع: فعلي', 'تحصيل ق.ض: فعلي']] };
  for (const g of rep.byGroup) s2.rows.push([g.group, g.plan_count, money(g.plan_net), g.count, money(g.net)]);
  const s3 = { name: 'الدخل الإضافي', widths: [22, 12, 16, 16], rows: [['المصدر', 'العمليات', 'قبل الضريبة', 'الضريبة']] };
  for (const s of rep.bySource) s3.rows.push([s.source, s.count, money(s.net), money(s.vat)]);
  const s4 = { name: 'المصاريف', widths: [40, 16, 16], rows: [['البند', 'الميزانية', 'الفعلي']] };
  for (const c of rep.byCategory) if (salaries || !c.is_salary) s4.rows.push([c.name, money(c.budget), money(c.actual)]);
  return [s1, s2, s3, s4];
}

const xlsxResponse = (bytes, name) => new Response(bytes, { headers: {
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'Content-Disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
} });

function parseScope(url, env) {
  const kind = url.searchParams.get('kind') || 'monthly';
  if (kind === 'monthly') {
    const p = url.searchParams.get('period') || today(env).slice(0, 7);
    if (!PERIOD_RE.test(p)) throw bad('الشهر غير صالح');
    const m = Number(p.slice(5, 7)) - 1;
    return { year: Number(p.slice(0, 4)), idx: [m], title: `التقرير الشهري — ${MONTHS_AR[m]} ${p.slice(0, 4)}`, file: `تقرير-${MONTHS_AR[m]}-${p.slice(0, 4)}.xlsx` };
  }
  if (kind === 'quarterly') {
    const year = int(url.searchParams.get('year') || today(env).slice(0, 4), { name: 'السنة', min: 2020, max: 2100 });
    const q = int(url.searchParams.get('q') || 1, { name: 'الربع', min: 1, max: 4 });
    return { year, idx: [0, 1, 2].map(i => (q - 1) * 3 + i), title: `التقرير الربعي — ${QUARTERS_AR[q - 1]} ${year}`, file: `تقرير-${QUARTERS_AR[q - 1]}-${year}.xlsx` };
  }
  throw bad('نوع التقرير غير صالح');
}

export default [
  {
    method: 'GET', path: '/api/reports/period', cap: 'reports',
    async handler(request, ctx) {
      const s = parseScope(ctx.url, ctx.env);
      return json(await periodReport(ctx.env, s.year, s.idx, s.title));
    }
  },
  {
    method: 'GET', path: '/api/reports/period.xlsx', cap: 'reports',
    async handler(request, ctx) {
      const s = parseScope(ctx.url, ctx.env);
      const rep = await periodReport(ctx.env, s.year, s.idx, s.title);
      await audit(ctx.env, ctx, 'تصدير', 'reports', s.title, null, null);
      return xlsxResponse(writeWorkbook(reportSheets(rep, { salaries: true })), s.file);
    }
  },
  {
    method: 'GET', path: '/api/reports/vat', cap: 'reports',
    async handler(request, ctx) {
      const year = int(ctx.url.searchParams.get('year') || 2027, { name: 'السنة', min: 2020, max: 2100 });
      const Y = await buildYear(ctx.env, year);
      return json({ year, quarters: vatReturns(Y), note: 'تقدير داخلي: ضريبة المخرجات على الاشتراكات والدخل الإضافي بتاريخ الدفع. ضريبة المدخلات غير محتسبة (مثل افتراضات الخطة). الإقرار الرسمي يعدّه المحاسب.' });
    }
  },
  {
    method: 'GET', path: '/api/reports/vat.xlsx', cap: 'reports',
    async handler(request, ctx) {
      const year = int(ctx.url.searchParams.get('year') || 2027, { name: 'السنة', min: 2020, max: 2100 });
      const Y = await buildYear(ctx.env, year);
      const m = v => ({ v, fmt: 'money' });
      const rows = [['الربع', 'المبيعات الخاضعة قبل الضريبة', 'ضريبة المخرجات', 'ضريبة المدخلات', 'صافي المستحق', 'آخر موعد للسداد', 'المسدد', 'المتبقي', 'الضريبة في الخطة']];
      for (const q of vatReturns(Y)) rows.push([q.quarter, m(q.sales), m(q.output_vat), m(q.input_vat), m(q.net_due), q.due_date, m(q.paid), m(q.remaining), m(q.plan_vat)]);
      rows.push([], ['تقدير داخلي وليس إقرارًا رسميًا. ضريبة المدخلات غير محتسبة.']);
      await audit(ctx.env, ctx, 'تصدير', 'reports', `تقدير الضريبة ${year}`, null, null);
      return xlsxResponse(writeWorkbook([{ name: 'تقدير إقرار الضريبة', rows, widths: [16, 22, 16, 14, 16, 16, 14, 14, 16] }]), `تقدير-إقرار-الضريبة-${year}.xlsx`);
    }
  },
  {
    // بنفس أعمدة ورقة «المتابعة الشهرية» (A..X) عشان المحاسب ينسخها للملف مباشرة
    method: 'GET', path: '/api/reports/tracking.xlsx', cap: 'reports',
    async handler(request, ctx) {
      const year = int(ctx.url.searchParams.get('year') || 2027, { name: 'السنة', min: 2020, max: 2100 });
      const Y = await buildYear(ctx.env, year);
      const { rows, total } = trackingRows(Y);
      const moneyCols = new Set([5, 6, 7, 9, 10, 11, 12, 13, 14, 17, 18, 20, 21, 23]);
      const fmt = r => r.map((v, c) => (typeof v === 'number' && moneyCols.has(c) ? { v, fmt: 'money' } : v));
      await audit(ctx.env, ctx, 'تصدير', 'reports', `المتابعة الشهرية ${year}`, null, null);
      return xlsxResponse(writeWorkbook([{ name: 'المتابعة الشهرية', widths: [6, 10, ...Array(22).fill(14)], rows: [TRACKING_HEADERS, ...rows.map(fmt), fmt(total)] }]), `المتابعة-الشهرية-${year}.xlsx`);
    }
  },
  {
    method: 'GET', path: '/api/reports/tracking', cap: 'reports',
    async handler(request, ctx) {
      const year = int(ctx.url.searchParams.get('year') || 2027, { name: 'السنة', min: 2020, max: 2100 });
      const Y = await buildYear(ctx.env, year);
      return json({ headers: TRACKING_HEADERS, ...trackingRows(Y) });
    }
  },
  {
    method: 'GET', path: '/api/reports/statement', cap: 'reports',
    async handler(request, ctx) {
      const id = int(ctx.url.searchParams.get('subscriber'), { name: 'المشترك', min: 1, required: true });
      const s = await ctx.env.DB.prepare('SELECT s.*, st.name AS staff_name FROM subscribers s LEFT JOIN staff st ON st.id = s.staff_id WHERE s.id = ?1').bind(id).first();
      if (!s) throw notFound('المشترك غير موجود');
      const subs = await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE subscriber_id = ?1 ORDER BY payment_date, id').bind(id).all();
      const extra = await ctx.env.DB.prepare('SELECT * FROM extra_income WHERE subscriber_id = ?1 ORDER BY income_date, id').bind(id).all();
      const lines = [
        ...subs.results.map(r => ({ date: r.payment_date, kind: 'اشتراك', description: r.package_name + (r.reverses_id ? ' (قيد عكسي)' : ''), net: R(r.net_amount), vat: R(r.vat_amount), total: R(r.total_amount), end_date: r.end_date, status: r.status })),
        ...extra.results.map(r => ({ date: r.income_date, kind: r.source, description: r.description || r.source, net: R(r.net_amount), vat: R(r.vat_amount), total: R(r.total_amount), end_date: null, status: r.status }))
      ].sort((a, b) => a.date.localeCompare(b.date));
      const totals = lines.reduce((a, l) => ({ net: a.net + l.net, vat: a.vat + l.vat, total: a.total + l.total }), { net: 0, vat: 0, total: 0 });
      for (const k in totals) totals[k] = Math.round(totals[k] * 100) / 100;
      if (ctx.url.searchParams.get('format') === 'xlsx') {
        const m = v => ({ v, fmt: 'money' });
        const rows = [['كشف مشترك: ' + s.name], ['التاريخ', 'النوع', 'الوصف', 'قبل الضريبة', 'الضريبة', 'الإجمالي', 'تاريخ الانتهاء', 'الحالة'],
          ...lines.map(l => [l.date, l.kind, l.description, m(l.net), m(l.vat), m(l.total), l.end_date, l.status]), ['الإجمالي', null, null, m(totals.net), m(totals.vat), m(totals.total)]];
        await audit(ctx.env, ctx, 'تصدير', 'reports', `كشف مشترك ${id}`, null, null);
        return xlsxResponse(writeWorkbook([{ name: 'كشف مشترك', rows, headerRows: 2, widths: [12, 14, 34, 14, 12, 14, 14, 10] }]), `كشف-${s.name}.xlsx`);
      }
      return json({ subscriber: s, lines, totals });
    }
  }
];
