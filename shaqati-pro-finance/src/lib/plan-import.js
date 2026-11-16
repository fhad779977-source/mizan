// استيراد المستهدف من ملف الخطة (shaqati-pro-2027-plan-dashboard.xlsx).
// القراءة بالمسميات (عمود A/B) وليس بأرقام الصفوف، عشان تعديل بسيط في الملف ما يكسر الاستيراد.
import { readWorkbook } from './xlsx.js';
import { toHalalas } from './finance.js';

const SHEETS = {
  inputs: 'المدخلات',
  cash: 'التدفق النقدي',
  dash: 'لوحة القيادة 2027',
  rev: 'الإيرادات',
  q1: 'خطة الربع الأول 2027'
};
const MONTH_COLS_CASH = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];
const MONTH_COLS_REV = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];

const clean = x => String(x ?? '').replace(/\s+/g, ' ').trim();
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function lastRowWithLabel(sheet, col, label) {
  let best = null;
  for (const [ref, val] of sheet.cells) {
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    if (m[1] === col && typeof val === 'string' && clean(val) === clean(label) && (best === null || +m[2] > best)) best = +m[2];
  }
  return best;
}

// بنود ورقة «التدفق النقدي» في قسم السيناريو المعتمد (آخر ظهور للمسمى)
export const CASH_METRICS = [
  ['subs_net', 'اشتراكات عقارية قبل الضريبة بعد الخصم (بتاريخ الدفع)'],
  ['subs_discounts', 'للعلم: الخصومات الممنوحة'],
  ['subs_vat', 'ضريبة القيمة المضافة على الاشتراكات'],
  ['extra_net', 'الدخل الإضافي قبل الضريبة (قسم مستقل)'],
  ['extra_vat', 'ضريبة الدخل الإضافي'],
  ['gateway_total', 'إجمالي المدفوع عبر بوابة الدفع'],
  ['gateway_fees', 'رسوم بوابة الدفع'],
  ['bank_inflow', 'نزول البنك بعد التسوية'],
  ['exp:vat_payment', 'سداد ضريبة القيمة المضافة للهيئة'],
  ['exp:salaries', 'رواتب الموظفين'],
  ['exp:raad', 'مخصص رعد'],
  ['exp:accounting', 'المحاسبة'],
  ['exp:platform_a', 'موردو المنصة — أ (بتاريخ السداد)'],
  ['exp:platform_b', 'موردو المنصة — ب (بتاريخ السداد)'],
  ['exp:pending_costs', 'تكاليف بانتظار التأكيد'],
  ['exp:marketing', 'التسويق والحملات'],
  ['exp:developer', 'دفعات المطور'],
  ['cash_balance', 'الرصيد المعتمد (سيناريو التشغيل المختار)'],
  ['vat_reserve', 'حجز: ضريبة محصلة لم تُسدد'],
  ['paid_subs', 'عدد الاشتراكات المدفوعة بتاريخ الدفع'],
  ['extra_ops', 'عمليات الدخل الإضافي']
];

const GROUPS = ['وسطاء', 'مكاتب', 'شركات ومطورون', 'ملاك'];
const Q1_CAT = { 'وسطاء': 'وسيط', 'مكاتب': 'مكتب', 'شركات عقارية': 'شركة' };

export async function parsePlan(buf, { staffNames = [] } = {}) {
  const wb = await readWorkbook(buf);
  for (const s of Object.values(SHEETS)) if (!wb.sheetNames.includes(s)) throw new Error(`الورقة «${s}» غير موجودة: تأكد إنه ملف خطة شقتي برو`);
  const inputs = await wb.sheet(SHEETS.inputs);
  const cash = await wb.sheet(SHEETS.cash);
  const dash = await wb.sheet(SHEETS.dash);
  const rev = await wb.sheet(SHEETS.rev);
  const q1 = await wb.sheet(SHEETS.q1);

  // --- الإعدادات من «المدخلات»
  const inputVal = label => { const r = inputs.findRow('A', label); return r ? inputs.get('B' + r) : null; };
  const opex = clean(inputVal('سيناريو التشغيل المعتمد للقرارات') || 'ب');
  const settings = {
    vat_rate: num(inputVal('نسبة ضريبة القيمة المضافة')) || 0.15,
    million_target: toHalalas(num(inputVal('هدف التحصيل من الاشتراكات قبل الضريبة')) || 1000000),
    opex_scenario: opex,
    vat_filing: clean(inputVal('دورية إقرار ضريبة القيمة المضافة') || 'ربع سنوي'),
    raad_classification: clean(inputVal('تصنيف مخصص رعد') || 'مصروف رواتب'),
    opening_cash: toHalalas(num(inputVal('النقد في البنك وبوابة الدفع'))),
    sales_scenario: clean(inputVal('سيناريو المبيعات المعروض في قرارات الربع والقوائم') || 'خطة الاستهداف')
  };
  const prices = {
    'وسطاء': num(inputVal('سعر وسيط برو السنوي قبل الضريبة')),
    'مكاتب': num(inputVal('سعر مكتب برو السنوي قبل الضريبة')),
    'شركات ومطورون': num(inputVal('سعر شركات ومطورون برو السنوي قبل الضريبة'))
  };

  const monthly = [];
  const push = (month, metric, value) => monthly.push({ year: 2027, month, metric, value: Math.round(value * 100) / 100 });

  // --- التدفق النقدي (السيناريو المعتمد)
  const missing = [];
  for (const [metric, label] of CASH_METRICS) {
    const r = lastRowWithLabel(cash, 'A', label);
    if (!r) { missing.push(label); continue; }
    MONTH_COLS_CASH.forEach((c, i) => push(i + 1, metric, num(cash.get(c + r))));
  }
  if (missing.length) throw new Error('بنود ناقصة في «التدفق النقدي»: ' + missing.join('، '));
  // موردو المنصة حسب سيناريو التشغيل المعتمد
  for (let m = 1; m <= 12; m++) {
    const a = monthly.find(x => x.month === m && x.metric === 'exp:platform_a').value;
    const b = monthly.find(x => x.month === m && x.metric === 'exp:platform_b').value;
    push(m, 'exp:platform', opex === 'أ' ? a : b);
  }

  // --- لوحة القيادة: الإيرادات المعترف بها والمصروفات وصافي الربح شهريًا
  const hdr = dash.findRow('A', 'بيانات شهرية تغذي البطاقات والرسوم (معادلات، لا تُعدّل)');
  if (!hdr) throw new Error('جدول البيانات الشهرية غير موجود في «لوحة القيادة 2027»');
  const jan = dash.findRow('A', 'يناير', hdr);
  for (let i = 0; i < 12; i++) {
    const r = jan + i;
    push(i + 1, 'revenue_recognized', num(dash.get('B' + r)));
    push(i + 1, 'expenses_pl', num(dash.get('C' + r)));
    push(i + 1, 'net_profit', num(dash.get('D' + r)));
    push(i + 1, 'collection_net', num(dash.get('E' + r)));
    push(i + 1, 'cash_outflows', num(dash.get('F' + r)));
    push(i + 1, 'revenue_subs', num(dash.get('H' + r)));
    push(i + 1, 'revenue_extra', num(dash.get('I' + r)));
  }

  // --- الإيرادات: الدفعات وصافي التحصيل لكل فئة
  const sectionRows = title => {
    const h = rev.findRow('A', title);
    if (!h) throw new Error(`القسم «${title}» غير موجود في «الإيرادات»`);
    const rows = [];
    for (let r = h + 2; r < h + 20; r++) {
      const b = rev.get('B' + r);
      if (typeof b === 'string' && b.includes('—')) rows.push({ r, label: clean(b) });
    }
    return rows;
  };
  const byGroup = (rows, prefix) => {
    for (const g of GROUPS) {
      const gr = rows.filter(x => x.label.startsWith(g + ' —'));
      MONTH_COLS_REV.forEach((c, i) => push(i + 1, `${prefix}:${g}`, gr.reduce((a, x) => a + num(rev.get(c + x.r)), 0)));
    }
  };
  byGroup(sectionRows('هـ2. المستهدف: الدفعات شهريًا (جدد + تجديد الستة أشهر)'), 'paid');
  byGroup(sectionRows('هـ4. المستهدف: صافي التحصيل قبل الضريبة بعد الخصم'), 'net');

  // --- خطة الربع الأول: أهداف التفعيل والمسؤول ونسب المسار والباقات
  const staffTargets = [];
  const funnel = {};
  for (const [label, cat] of Object.entries(Q1_CAT)) {
    const r = q1.findRow('A', label);
    if (!r) continue;
    const monthsT = ['F', 'G', 'H'].map(c => num(q1.get(c + r)));
    if (!monthsT.some(Boolean)) continue; // الصف الأول (أهداف) فقط
    monthsT.forEach((t, i) => push(i + 1, `activation:${cat}`, t));
    const resp = clean(q1.get('J' + r));
    // أول اسم من الفريق يظهر في خانة «المسؤول» يتحمّل الهدف (قابل للتعديل من الإعدادات)
    let owner = null, pos = Infinity;
    for (const n of staffNames) { const p = resp.indexOf(n); if (p >= 0 && p < pos) { pos = p; owner = n; } }
    monthsT.forEach((t, i) => staffTargets.push({ staff: owner, category: cat, year: 2027, month: i + 1, target: t, responsible_text: resp }));
    // نسب المسار (القسم ب)
    const fr = q1.findRow('A', label, r + 1);
    if (fr) funnel[cat] = { contact_verify: num(q1.get('B' + fr)), verify_active: num(q1.get('C' + fr)), active_paid: num(q1.get('E' + fr)) };
  }

  const packages = [];
  const pkHdr = q1.findRow('A', 'الفئة / الباقة');
  if (pkHdr) {
    for (let r = pkHdr + 1; r < pkHdr + 15; r++) {
      const name = clean(q1.get('A' + r));
      if (!name.includes('—')) break;
      const prefix = name.split('—')[0].trim();
      const group = prefix === 'شركات' ? 'شركات ومطورون' : prefix;
      const tier = name.split('—')[1].trim().replace(/\s*(6 أشهر|سنوي)$/, '') || name;
      const duration = num(q1.get('B' + r)) || 12;
      let price = q1.get('C' + r);
      let status = clean(q1.get('D' + r)) || 'معتمد';
      let finalName = name;
      if (group === 'شركات ومطورون' && typeof price !== 'number') {
        // سعر الشركات من «المدخلات» (1,999) — قرار معتمد في المحادثة
        price = prices['شركات ومطورون']; finalName = 'شركات ومطورون — Pro سنوي'; status = 'معتمد (من المدخلات)';
      }
      packages.push({ name: finalName, category_group: group, tier: finalName.split('—')[1].trim().split(' ')[0], duration_months: duration, price: typeof price === 'number' ? toHalalas(price) : null, price_status: status });
    }
  }

  return { settings, monthly, staffTargets, funnel, packages, prices };
}
