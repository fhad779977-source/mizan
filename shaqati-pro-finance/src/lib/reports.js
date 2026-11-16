// تجميع الفعلي من قاعدة البيانات ومقارنته بالمستهدف. المرجع الوحيد للأرقام في اللوحات والتقارير والتصدير.
import { aggregateRecognition, reconcile, roundHalala, MONTHS_AR, QUARTERS_AR } from './finance.js';

export const GROUPS = ['وسطاء', 'مكاتب', 'شركات ومطورون', 'ملاك'];
export const EXTRA_SOURCES = ['شقتي كلين', 'شقتي صيانة', 'شقتي نقل', 'شقتي تأثيث', 'شقتي مزايا', 'الطلبات الخاصة', 'شركاء النجاح', 'ترند الرياض'];
export const SVC_SOURCES = ['شقتي كلين', 'شقتي صيانة', 'شقتي نقل', 'شقتي تأثيث'];
export const STAGES = ['تواصل', 'تحقق', 'مفعّل', 'مدفوع'];
const R = h => Math.round(h) / 100;           // هللات → ريال (رقمين عشريين)
const zeros = () => Array(12).fill(0);

export async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(results.map(r => [r.key, r.value]));
  return {
    vat_rate: Number(s.vat_rate ?? 0.15),
    million_target: Number(s.million_target ?? 100000000),
    renewal_days: Number(s.renewal_days ?? 30),
    raad_classification: s.raad_classification ?? 'مصروف رواتب',
    opening_cash: Number(s.opening_cash ?? 0),
    opening_vat_payable: Number(s.opening_vat_payable ?? 0),
    plan_year: Number(s.plan_year ?? 2027),
    funnel: s.plan_funnel ? JSON.parse(s.plan_funnel) : {}
  };
}

/** «اليوم» للنظام. في البيئة المحلية التجريبية يمكن ضبطه بـ DEMO_TODAY */
export function today(env) {
  const d = env?.DEMO_TODAY;
  return /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : new Date().toISOString().slice(0, 10);
}

export async function loadPlan(env, year) {
  const { results } = await env.DB.prepare('SELECT month, metric, value FROM plan_monthly WHERE year = ?1').bind(year).all();
  const plan = {};
  for (const r of results) (plan[r.metric] ??= zeros())[r.month - 1] = r.value;
  return plan;
}

export async function buildYear(env, year) {
  const settings = await getSettings(env);
  const y0 = `${year}-01-01`, y1 = `${year}-12-31`;
  const [subs, extra, exps, gw, acts, plan] = await Promise.all([
    env.DB.prepare(`SELECT category_group, net_amount, vat_amount, total_amount, payment_date, duration_months, reverses_id, payment_method
      FROM subscriptions WHERE payment_date <= ?2 AND end_date >= ?1`).bind(y0, y1).all(),
    env.DB.prepare(`SELECT source, net_amount, vat_amount, total_amount, income_date, service_months, reverses_id, payment_method
      FROM extra_income WHERE income_date <= ?2 AND (service_months > 0 OR income_date >= ?1)`).bind(y0, y1).all(),
    env.DB.prepare(`SELECT e.amount, e.period, e.receipt_key, e.reverses_id, c.id AS category_id, c.name, c.plan_metric, c.is_salary, c.in_pl
      FROM expenses e JOIN expense_categories c ON c.id = e.category_id WHERE e.period LIKE ?1`).bind(`${year}-%`).all(),
    env.DB.prepare('SELECT * FROM gateway_months WHERE period LIKE ?1').bind(`${year}-%`).all(),
    env.DB.prepare(`SELECT s.staff_id, s.category, MIN(h.at) AS first_at FROM stage_history h JOIN subscribers s ON s.id = h.subscriber_id
      WHERE h.to_stage = 'مفعّل' GROUP BY h.subscriber_id`).all(),
    loadPlan(env, year)
  ]);

  const m = {
    subs_count: zeros(), subs_net: zeros(), subs_vat: zeros(), subs_total: zeros(), subs_gateway_total: zeros(),
    extra_count: zeros(), extra_net: zeros(), extra_vat: zeros(), extra_total: zeros(), extra_gateway_total: zeros(),
    expenses_cash: zeros(), expenses_pl: zeros(), vat_paid: zeros(), salaries: zeros(), missing_receipts: zeros()
  };
  const byGroup = Object.fromEntries(GROUPS.map(g => [g, { count: zeros(), net: zeros() }]));
  const bySource = Object.fromEntries(EXTRA_SOURCES.map(s => [s, { count: zeros(), net: zeros(), vat: zeros() }]));
  const byCategory = {};
  const inYear = d => d >= y0 && d <= y1;
  const mi = d => Number(d.slice(5, 7)) - 1;

  for (const s of subs.results) {
    if (!inYear(s.payment_date)) continue;
    const i = mi(s.payment_date), sign = s.reverses_id ? -1 : 1;
    m.subs_count[i] += sign; m.subs_net[i] += s.net_amount; m.subs_vat[i] += s.vat_amount; m.subs_total[i] += s.total_amount;
    if (s.payment_method === 'بوابة الدفع') m.subs_gateway_total[i] += s.total_amount;
    if (byGroup[s.category_group]) { byGroup[s.category_group].count[i] += sign; byGroup[s.category_group].net[i] += s.net_amount; }
  }
  for (const e of extra.results) {
    if (!inYear(e.income_date)) continue;
    const i = mi(e.income_date), sign = e.reverses_id ? -1 : 1;
    m.extra_count[i] += sign; m.extra_net[i] += e.net_amount; m.extra_vat[i] += e.vat_amount; m.extra_total[i] += e.total_amount;
    if (e.payment_method === 'بوابة الدفع') m.extra_gateway_total[i] += e.total_amount;
    bySource[e.source].count[i] += sign; bySource[e.source].net[i] += e.net_amount; bySource[e.source].vat[i] += e.vat_amount;
  }
  const subsRec = aggregateRecognition(subs.results.map(s => ({ net_amount: s.net_amount, date: s.payment_date, months: s.duration_months })), year);
  const extraRec = aggregateRecognition(extra.results.map(e => ({ net_amount: e.net_amount, date: e.income_date, months: e.service_months })), year);

  const gwByMonth = Array(12).fill(null);
  for (const g of gw.results) gwByMonth[Number(g.period.slice(5, 7)) - 1] = g;

  for (const e of exps.results) {
    const i = Number(e.period.slice(5, 7)) - 1;
    (byCategory[e.category_id] ??= { name: e.name, plan_metric: e.plan_metric, is_salary: e.is_salary, months: zeros() }).months[i] += e.amount;
    m.expenses_cash[i] += e.amount;
    if (e.is_salary) m.salaries[i] += e.amount;
    if (e.plan_metric === 'exp:vat_payment') m.vat_paid[i] += e.amount;
    const raadOut = e.plan_metric === 'exp:raad' && settings.raad_classification !== 'مصروف رواتب';
    if (e.in_pl && !raadOut) m.expenses_pl[i] += e.amount;
    if (!e.receipt_key && !e.reverses_id && e.amount > 0) m.missing_receipts[i] += 1;
  }
  // رسوم البوابة مصروف في قائمة الدخل (مثل لوحة القيادة في الإكسل)
  gwByMonth.forEach((g, i) => { if (g?.gateway_fees) m.expenses_pl[i] += g.gateway_fees; });

  const activations = {};
  for (const a of acts.results) {
    if (!a.first_at || a.first_at.slice(0, 4) !== String(year)) continue;
    const key = `${a.staff_id ?? 0}|${a.category}`;
    (activations[key] ??= zeros())[mi(a.first_at)] += 1;
  }

  // الضريبة المحجوزة للهيئة (تراكمي)
  const vatReserve = zeros();
  let acc = settings.opening_vat_payable;
  for (let i = 0; i < 12; i++) { acc += m.subs_vat[i] + m.extra_vat[i] - m.vat_paid[i]; vatReserve[i] = acc; }

  const revenue = subsRec.months.map((v, i) => v + extraRec.months[i]);
  const recon = gwByMonth.map((g, i) => reconcile({
    invoices_count: g?.invoices_count, invoices_net: g?.invoices_net, gateway_total: g?.gateway_total,
    gateway_fees: g?.gateway_fees, bank_deposit: g?.bank_deposit, paid_count: m.subs_count[i], extra_ops: m.extra_count[i]
  }, settings.vat_rate));

  return { year, settings, plan, m, byGroup, bySource, byCategory, gwByMonth, recon, activations, vatReserve,
    revenue, revenueSubs: subsRec.months, revenueExtra: extraRec.months, deferred: subsRec.deferred + extraRec.deferred, deferredSubs: subsRec.deferred };
}

/** الشهور اللي فيها فعلي (لمقارنة عادلة مع المستهدف) */
export function monthsWithActuals(Y) {
  return Y.m.subs_count.map((_, i) => Y.m.subs_count[i] !== 0 || Y.m.extra_count[i] !== 0 || Y.m.expenses_cash[i] !== 0 || !!Y.gwByMonth[i]);
}

/** صفوف الخطة مقابل الفعلي (شهري) — المبالغ بالريال */
export function planVsActualRows(Y) {
  const P = k => Y.plan[k] || zeros();
  const has = monthsWithActuals(Y);
  const A = arr => arr.map((v, i) => (has[i] ? R(v) : null));
  const net = Y.revenue.map((v, i) => v - Y.m.expenses_pl[i]);
  return [
    { key: 'revenue', label: 'الإيرادات المعترف بها', plan: P('revenue_recognized'), actual: A(Y.revenue), sum: true, better: 'higher' },
    { key: 'expenses', label: 'المصروفات', plan: P('expenses_pl'), actual: A(Y.m.expenses_pl), sum: true, better: 'lower' },
    { key: 'net', label: 'صافي الربح أو الخسارة', plan: P('net_profit'), actual: A(net), sum: true, better: 'higher' },
    { key: 'collection', label: 'التحصيل قبل الضريبة (اشتراكات عقارية)', plan: P('subs_net'), actual: A(Y.m.subs_net), sum: true, better: 'higher' },
    { key: 'collection_extra', label: 'تحصيل الدخل الإضافي قبل الضريبة', plan: P('extra_net'), actual: A(Y.m.extra_net), sum: true, better: 'higher' },
    { key: 'paid_subs', label: 'الاشتراكات المدفوعة (عدد)', plan: P('paid_subs'), actual: Y.m.subs_count.map((v, i) => (has[i] ? v : null)), sum: true, better: 'higher', count: true },
    { key: 'cash', label: 'الرصيد النقدي آخر الفترة', plan: P('cash_balance'), actual: Y.gwByMonth.map(g => (g?.bank_balance != null ? R(g.bank_balance) : null)), sum: false, better: 'higher' },
    { key: 'vat_reserve', label: 'ضريبة محصلة تُحجز للهيئة', plan: P('vat_reserve'), actual: A(Y.vatReserve), sum: false, better: 'info' }
  ];
}

/** تحويل صفوف شهرية إلى ربعية + السنة */
export function toQuarters(rows) {
  return rows.map(r => {
    const agg = (arr, q) => {
      const part = arr.slice(q * 3, q * 3 + 3);
      if (r.sum) { const vals = part.filter(v => v !== null && v !== undefined); return vals.length ? vals.reduce((a, b) => a + b, 0) : null; }
      for (let i = 2; i >= 0; i--) if (part[i] !== null && part[i] !== undefined) return part[i];
      return null;
    };
    const year = arr => { if (r.sum) { const v = arr.filter(x => x !== null && x !== undefined); return v.length ? v.reduce((a, b) => a + b, 0) : null; } for (let i = 11; i >= 0; i--) if (arr[i] !== null && arr[i] !== undefined) return arr[i]; return null; };
    const planQ = [0, 1, 2, 3].map(q => (r.sum ? r.plan.slice(q * 3, q * 3 + 3).reduce((a, b) => a + b, 0) : r.plan[q * 3 + 2]));
    const actQ = [0, 1, 2, 3].map(q => agg(r.actual, q));
    // للسنة: المستهدف المقارن = مستهدف الأشهر اللي فيها فعلي فقط (مثل عمود X في المتابعة الشهرية)
    return { ...r, planQ, actualQ: actQ, planYear: r.sum ? r.plan.reduce((a, b) => a + b, 0) : r.plan[11], actualYear: year(r.actual),
      planYTD: r.sum ? r.plan.reduce((a, b, i) => a + (r.actual[i] !== null && r.actual[i] !== undefined ? b : 0), 0) : null };
  });
}

/** أعمدة ورقة «المتابعة الشهرية» A..X بالضبط */
export const TRACKING_HEADERS = ['رقم', 'الشهر', 'مدفوع فعلي: وسطاء', 'مدفوع فعلي: مكاتب', 'مدفوع فعلي: شركات', 'تحصيل فعلي ق.ض: وسطاء', 'تحصيل فعلي ق.ض: مكاتب', 'تحصيل فعلي ق.ض: شركات', 'فواتير صادرة (عدد)', 'فواتير قبل الضريبة', 'البوابة: إجمالي المدفوع', 'البوابة: الرسوم', 'البوابة: الصافي', 'نزل البنك من البوابة', 'رصيد البنك آخر الشهر', 'شقق فريدة منشورة', 'مخطط: مدفوع', 'مخطط: تحصيل ق.ض', 'فرق التحصيل عن المخطط', 'فرق: اشتراكات مقابل فواتير', 'فرق: فواتير شامل الضريبة مقابل البوابة', 'فرق: صافي البوابة مقابل البنك', 'الحالة', 'مخطط للأشهر المدخلة'];

export function trackingRows(Y) {
  const P = k => Y.plan[k] || zeros();
  const rows = [];
  for (let i = 0; i < 12; i++) {
    const g = Y.gwByMonth[i], rc = Y.recon[i];
    const anyActual = ['وسطاء', 'مكاتب', 'شركات ومطورون'].some(k => Y.byGroup[k].count[i] !== 0);
    const C = anyActual ? Y.byGroup['وسطاء'].count[i] : null, D = anyActual ? Y.byGroup['مكاتب'].count[i] : null, E = anyActual ? Y.byGroup['شركات ومطورون'].count[i] : null;
    const F = anyActual ? R(Y.byGroup['وسطاء'].net[i]) : null, G = anyActual ? R(Y.byGroup['مكاتب'].net[i]) : null, H = anyActual ? R(Y.byGroup['شركات ومطورون'].net[i]) : null;
    const planR = P('subs_net')[i];
    rows.push([
      i + 1, MONTHS_AR[i], C, D, E, F, G, H,
      g?.invoices_count ?? null, g?.invoices_net != null ? R(g.invoices_net) : null,
      g?.gateway_total != null ? R(g.gateway_total) : null, g?.gateway_fees != null ? R(g.gateway_fees) : null,
      rc.gateway_net != null ? R(rc.gateway_net) : null, g?.bank_deposit != null ? R(g.bank_deposit) : null,
      g?.bank_balance != null ? R(g.bank_balance) : null, g?.unique_listings ?? null,
      P('paid_subs')[i], planR,
      anyActual ? Math.round((F + G + H - planR) * 100) / 100 : null,
      rc.diff_subs_invoices, rc.diff_invoices_gateway != null ? R(rc.diff_invoices_gateway) : null,
      rc.diff_gateway_bank != null ? R(rc.diff_gateway_bank) : null,
      rc.status, anyActual ? planR : 0
    ]);
  }
  const total = ['', 'الإجمالي'];
  for (let c = 2; c < 24; c++) {
    // نفس صف «الإجمالي» في الورقة: يجمع C..N وQ وR وS وX فقط
    if ([14, 15, 19, 20, 21, 22].includes(c)) { total.push(null); continue; }
    total.push(Math.round(rows.reduce((a, r) => a + (typeof r[c] === 'number' ? r[c] : 0), 0) * 100) / 100);
  }
  return { rows, total };
}

/** تقدير إقرار ضريبة القيمة المضافة الربعي */
export function vatReturns(Y) {
  return [0, 1, 2, 3].map(q => {
    const idx = [q * 3, q * 3 + 1, q * 3 + 2];
    const sales = idx.reduce((a, i) => a + Y.m.subs_net[i] + Y.m.extra_net[i], 0);
    const output = idx.reduce((a, i) => a + Y.m.subs_vat[i] + Y.m.extra_vat[i], 0);
    const dueMonth = q * 3 + 4; // الشهر التالي لنهاية الربع
    const dueYear = dueMonth > 12 ? Y.year + 1 : Y.year;
    const dm = ((dueMonth - 1) % 12) + 1;
    const lastDay = new Date(Date.UTC(dueYear, dm, 0)).getUTCDate();
    const paid = dueMonth <= 12 ? Y.m.vat_paid[dueMonth - 1] : 0;
    const planVat = (Y.plan['subs_vat'] || zeros()).slice(q * 3, q * 3 + 3).reduce((a, b) => a + b, 0) + (Y.plan['extra_vat'] || zeros()).slice(q * 3, q * 3 + 3).reduce((a, b) => a + b, 0);
    return {
      quarter: QUARTERS_AR[q], sales: R(sales), output_vat: R(output), input_vat: 0, net_due: R(output),
      due_date: `${dueYear}-${String(dm).padStart(2, '0')}-${lastDay}`, paid: R(paid), remaining: R(output - paid), plan_vat: Math.round(planVat * 100) / 100
    };
  });
}

export { R as halalasToRiyal, roundHalala };
