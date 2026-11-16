// يبني seed/seed.sql: الإعدادات، الفريق، المستخدمين التجريبيين، بنود المصاريف، الخطة المستوردة من الإكسل،
// وبيانات تجريبية للربع الأول 2027 مبنية على أرقام الخطة. حتمي (نفس الناتج كل مرة) عدا كلمات السر.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePlan } from '../src/lib/plan-import.js';
import { hashPassword, randomToken } from '../src/lib/auth.js';
import { priceSubscription, endDate, vatOn, roundHalala, addDays } from '../src/lib/finance.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PLAN = process.env.PLAN_XLSX || path.join(root, 'data', 'shaqati-pro-2027-plan-dashboard.xlsx');
const WITH_DEMO = process.env.NO_DEMO ? false : true;
if (!fs.existsSync(PLAN)) { console.error(`ملف الخطة غير موجود: ${PLAN}\nانسخه إلى data/ أو حدّد PLAN_XLSX`); process.exit(1); }

const out = [];
const q = v => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const ins = (table, row) => out.push(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.values(row).map(q).join(',')});`);

// PRNG حتمي
let seed = 20270101;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = arr => arr[Math.floor(rnd() * arr.length)];
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pad = n => String(n).padStart(2, '0');
const iso = (d, h = 10) => `${d}T${pad(h)}:00:00.000Z`;

// ---------- الإعدادات العامة ----------
const settings = { vat_rate: '0.15', renewal_days: '30', opening_vat_payable: '0' };

// ---------- الفريق (خطة الربع الأول: فريق التشغيل) ----------
const STAFF = [
  ['رعد بن سامر', 'المدير التنفيذي'], ['سالم الشهري', 'العلاقات العامة'], ['ماجد الشهري', 'مطور التطبيقات'],
  ['ريو الشهري', 'خدمة العملاء'], ['مدخل البيانات', 'مدخل بيانات وتدقيق معروض (وظيفة مطلوبة)']
];
STAFF.forEach(([name, title], i) => ins('staff', { id: i + 1, name, title, active: 1, sort: i + 1 }));
const staffId = n => STAFF.findIndex(s => s[0] === n) + 1;

// ---------- المستخدمين التجريبيين ----------
const USERS = [
  ['رعد بن سامر', 'raad@shaqati.local', '0500000001', 'ceo', 'رعد بن سامر'],
  ['شريك (تجريبي)', 'partner@shaqati.local', '0500000002', 'partner', null],
  ['المحاسب', 'accountant@shaqati.local', '0500000003', 'accountant', null],
  ['سالم الشهري', 'salem@shaqati.local', '0500000004', 'pr_cs', 'سالم الشهري'],
  ['ريو الشهري', 'reo@shaqati.local', '0500000005', 'pr_cs', 'ريو الشهري'],
  ['مدخل البيانات', 'data@shaqati.local', '0500000006', 'data_entry', 'مدخل البيانات']
];
const pwLines = ['# كلمات سر المستخدمين التجريبيين (بيئة محلية فقط). غيّرها من شاشة المستخدمين قبل أي استخدام حقيقي.'];
for (const [i, [name, email, phone, role, staff]] of USERS.entries()) {
  const pw = process.env.DEMO_PASSWORD || `Shq-${randomToken(6)}-${ri(10, 99)}`;
  const h = await hashPassword(pw);
  ins('users', { id: i + 1, name, email, phone, role, password_hash: h.hash, password_salt: h.salt, password_iter: h.iterations, must_change_pw: 0, active: 1, staff_id: staff ? staffId(staff) : null });
  pwLines.push(`${role.padEnd(11)} ${email.padEnd(26)} ${pw}`);
}

// ---------- بنود المصاريف (نفس بنود «التدفق النقدي» و«المدخلات») ----------
const CATS = [
  ['رواتب الموظفين', 'exp:salaries', 1500000, 1, 1500000, '2027-01', 1, 1],
  ['مخصص رعد', 'exp:raad', 1000000, 1, 1000000, '2027-01', 1, 1],
  ['المحاسبة', 'exp:accounting', 500000, 1, 500000, '2027-01', 0, 1],
  ['موردو المنصة', 'exp:platform', 1000000, 1, 1000000, '2027-02', 0, 1], // تأخير السداد شهر: فاتورة يناير تُدفع في فبراير
  ['التأمينات الاجتماعية وتكاليف الموظفين النظامية', 'exp:pending_costs', 0, 0, 0, null, 0, 1],
  ['الإيجار والمقر', 'exp:pending_costs', 0, 0, 0, null, 0, 1],
  ['الرسوم الحكومية والتراخيص والاشتراكات', 'exp:pending_costs', 0, 0, 0, null, 0, 1],
  ['التأمين الطبي وتكاليف أخرى', 'exp:pending_costs', 0, 0, 0, null, 0, 1],
  ['التسويق والحملات', 'exp:marketing', 0, 0, 0, null, 0, 1],
  ['دفعات المطوّر', 'exp:developer', 0, 0, 0, null, 0, 1],
  ['سداد ضريبة القيمة المضافة', 'exp:vat_payment', 0, 0, 0, null, 0, 0]
];
CATS.forEach(([name, plan_metric, monthly_budget, is_fixed, fixed_amount, fixed_start, is_salary, in_pl], i) =>
  ins('expense_categories', { id: i + 1, name, plan_metric, monthly_budget, is_fixed, fixed_amount, fixed_start, is_salary, in_pl, active: 1, sort: i + 1 }));
const catId = n => CATS.findIndex(c => c[0] === n) + 1;

// ---------- الخطة من ملف الإكسل ----------
const buf = fs.readFileSync(PLAN);
const plan = await parsePlan(buf, { staffNames: STAFF.map(s => s[0]) });
for (const [k, v] of Object.entries(plan.settings)) settings[k] = String(v);
settings.plan_funnel = JSON.stringify(plan.funnel);
settings.plan_year = '2027';
for (const [key, value] of Object.entries(settings)) ins('settings', { key, value });
for (const r of plan.monthly) ins('plan_monthly', r);
for (const t of plan.staffTargets) if (t.staff) ins('staff_targets', { staff_id: staffId(t.staff), category: t.category, year: t.year, month: t.month, target: t.target });
const PKGS = [...plan.packages, { name: 'ملاك — مالك سنوي', category_group: 'ملاك', tier: 'مالك', duration_months: 12, price: null, price_status: 'بانتظار التسعير' }];
PKGS.forEach((p, i) => ins('packages', { id: i + 1, ...p, active: p.price == null ? 0 : 1, sort: i + 1 }));
const pkg = n => { const i = PKGS.findIndex(p => p.name === n); if (i < 0) throw new Error('باقة غير موجودة: ' + n); return { id: i + 1, ...PKGS[i] }; };
ins('plan_imports', { file_name: path.basename(PLAN), sha256: null, summary: JSON.stringify({ seeded: true }), imported_by: 1, imported_at: '2026-12-31T09:00:00.000Z' });

// ---------- بيانات تجريبية: الربع الأول 2027 ----------
if (WITH_DEMO) {
  const FIRST = ['محمد', 'عبدالله', 'فهد', 'سعود', 'خالد', 'عبدالرحمن', 'سلطان', 'نايف', 'تركي', 'بندر', 'ماجد', 'فيصل', 'ناصر', 'يزيد', 'راكان', 'سارة', 'نورة', 'هيا', 'ريم', 'منيرة', 'عبدالعزيز', 'مشعل', 'وليد', 'هشام', 'زياد'];
  const LAST = ['العتيبي', 'القحطاني', 'الدوسري', 'الشمري', 'الحربي', 'المطيري', 'الغامدي', 'الزهراني', 'السبيعي', 'العنزي', 'الشهري', 'البقمي', 'الرشيدي', 'السهلي', 'الخالدي', 'التميمي', 'الشهراني', 'العمري', 'المالكي', 'الجهني'];
  const OFFICE = ['الريان', 'النخبة', 'الأفق', 'المسكن الذهبي', 'دار الإعمار', 'بوابة الشمال', 'الواحة', 'السكن المريح', 'الأركان', 'الديار', 'المرجان', 'القمة', 'الصفوة', 'النرجس', 'الملقا', 'رواسي', 'المحور', 'سدرة', 'الجوهرة', 'المنارة'];
  const COMPANY = ['شركة رافد العقارية', 'شركة بنيان للتطوير', 'شركة أساس المدن', 'شركة إعمار الرياض الحديثة', 'شركة سكن الخليج', 'شركة مدار للتطوير العقاري', 'شركة الأرجان للتطوير', 'شركة وجهة للتطوير', 'شركة ركائز العقارية', 'شركة نماء للتطوير', 'شركة صروح العقارية', 'شركة تلال المستقبل', 'شركة معالم للتطوير', 'شركة أبراج الوسطى'];
  const SVC = ['مؤسسة لمعة للتنظيف', 'مؤسسة بريق', 'مؤسسة صيانة البيت', 'مؤسسة فني بلس', 'مؤسسة نقل الأمان', 'مؤسسة الرياض للنقل', 'معرض أثاث سكن', 'مؤسسة ترتيب', 'مؤسسة نظافة الحي', 'مؤسسة العناية الشاملة', 'مؤسسة صيانة سريعة', 'مؤسسة المكيف الذهبي', 'مؤسسة نقل العفش', 'مؤسسة ديكور الدار', 'مؤسسة النظافة الذكية', 'مؤسسة الصيانة المتكاملة', 'مؤسسة لمسة', 'مؤسسة الإتقان', 'مؤسسة الواحة للنقل', 'مؤسسة بيتك جاهز'];
  const DISTRICTS = ['النرجس', 'الملقا', 'قرطبة', 'الياسمين', 'العقيق', 'حطين', 'الصحافة', 'السويدي', 'العزيزية', 'الشفا'];
  const used = new Set();
  const phone = () => { let p; do { p = '05' + ri(30000000, 99999999); } while (used.has(p)); used.add(p); return p; };
  const fal = () => String(ri(1100000000, 1199999999));

  let sid = 0, subId = 0, histId = 0, extraId = 0, expId = 0, contactId = 0;
  const subsByMonth = {}; // للتحقق والمطابقة
  const STAGES = ['تواصل', 'تحقق', 'مفعّل', 'مدفوع'];
  const counters = {};
  const nameFor = cat => {
    counters[cat] = (counters[cat] || 0) + 1;
    if (cat === 'وسيط') return `${pick(FIRST)} ${pick(LAST)}`;
    if (cat === 'مكتب') return `مكتب ${OFFICE[(counters[cat] - 1) % OFFICE.length]} العقاري${counters[cat] > OFFICE.length ? ' ' + Math.ceil(counters[cat] / OFFICE.length) : ''}`;
    if (cat === 'شركة') return COMPANY[(counters[cat] - 1) % COMPANY.length];
    if (cat === 'مقدم خدمة') return SVC[(counters[cat] - 1) % SVC.length];
    return `${pick(FIRST)} ${pick(LAST)} (مالك)`;
  };
  const staffFor = cat => cat === 'وسيط' ? (rnd() < 0.9 ? 'سالم الشهري' : 'رعد بن سامر') : cat === 'مكتب' ? (rnd() < 0.85 ? 'رعد بن سامر' : 'سالم الشهري') : cat === 'شركة' ? 'رعد بن سامر' : cat === 'مقدم خدمة' ? 'سالم الشهري' : 'ريو الشهري';
  const actor = { 'سالم الشهري': 4, 'رعد بن سامر': 1, 'ريو الشهري': 5 };

  /** ينشئ مشتركًا ويسجّل تاريخ مراحله حتى stage */
  function subscriber(cat, stage, stageDates) {
    const id = ++sid;
    const staff = staffFor(cat);
    const created = stageDates[0];
    const activatedAt = STAGES.indexOf(stage) >= 2 ? iso(stageDates[2], 11) : null;
    ins('subscribers', { id, name: nameFor(cat), category: cat, phone: phone(), fal_license: ['وسيط', 'مكتب', 'شركة'].includes(cat) ? fal() : null, staff_id: staffId(staff), stage,
      district: pick(DISTRICTS), notes: null, activated_at: activatedAt, created_at: iso(created, 9), updated_at: iso(stageDates[STAGES.indexOf(stage)] || created, 12), created_by: actor[staff] || 1 });
    for (let i = 0; i <= STAGES.indexOf(stage); i++) ins('stage_history', { id: ++histId, subscriber_id: id, from_stage: i ? STAGES[i - 1] : null, to_stage: STAGES[i], at: iso(stageDates[i], 9 + i), by_user: actor[staff] || 1 });
    if (rnd() < 0.5) ins('contact_log', { id: ++contactId, subscriber_id: id, at: iso(created, 9), channel: pick(['اتصال', 'واتساب', 'زيارة']), note: pick(['أول تواصل وشرح الباقات', 'طلب بيانات الرخصة', 'متابعة رفع أول شقة', 'اتفقنا على دفعة أولى من الشقق']), by_user: actor[staff] || 1 });
    return id;
  }
  const dayIn = (y, m, a = 1, b = 28) => `${y}-${pad(m)}-${pad(ri(a, b))}`;

  function subscription(subscriberIdv, p, date, discount = 0, method = 'بوابة الدفع', createdBy = 3) {
    const c = priceSubscription(p.price, discount);
    const id = ++subId;
    ins('subscriptions', { id, subscriber_id: subscriberIdv, package_id: p.id, package_name: p.name, category_group: p.category_group, duration_months: p.duration_months,
      list_price: c.list_price, discount_pct: c.discount_pct, discount_amount: c.discount_amount, net_amount: c.net_amount, vat_amount: c.vat_amount, total_amount: c.total_amount,
      payment_date: date, payment_method: method, payment_ref: `PAY-${date.replace(/-/g, '')}-${String(id).padStart(5, '0')}`, start_date: date, end_date: endDate(date, p.duration_months),
      status: 'قائم', reverses_id: null, reversal_reason: null, notes: null, created_by: createdBy, created_at: iso(date, 14) });
    const k = date.slice(0, 7);
    (subsByMonth[k] ??= []).push({ id, ...c, date, method });
    return { id, ...c };
  }

  // (أ) اشتراكات من 2026 تنتهي في أبريل 2027 (لتظهر تنبيهات التجديد)
  for (let i = 0; i < 14; i++) {
    const d = `2026-10-${pad(5 + i)}`;
    const s = subscriber('وسيط', 'مدفوع', ['2026-09-10', '2026-09-20', '2026-10-01', d]);
    subscription(s, pkg('وسطاء — Plus 6 أشهر'), d);
  }

  // (ب) الربع الأول 2027 — الأعداد من الخطة (الإيرادات: الدفعات شهريًا) مع انحراف بسيط في مارس
  const MONTHS = [
    { m: 1, brokers: [[133, 'وسطاء — Pro سنوي', 0]], offices: [[50, 'مكاتب — Pro سنوي', 0]], companies: 3, act: { 'وسيط': 236, 'مكتب': 118, 'شركة': 3 } },
    { m: 2, brokers: [[134, 'وسطاء — Pro سنوي', 0]], offices: [[50, 'مكاتب — Pro سنوي', 0]], companies: 4, act: { 'وسيط': 318, 'مكتب': 160, 'شركة': 4 } },
    { m: 3, brokers: [[118, 'وسطاء — Pro سنوي', 0], [7, 'وسطاء — Plus 6 أشهر', 0]], offices: [[45, 'مكاتب — Pro سنوي', 0], [2, 'مكاتب — Pro سنوي', 10]], companies: 3, act: { 'وسيط': 352, 'مكتب': 170, 'شركة': 3 } }
  ];
  let reversedDemo = null;
  for (const M of MONTHS) {
    const paidCount = { 'وسيط': 0, 'مكتب': 0, 'شركة': 0 };
    const pay = (cat, n, pkgName, disc) => {
      for (let i = 0; i < n; i++) {
        const d = dayIn(2027, M.m, 2, 28);
        const contact = addDays(d, -ri(12, 25)), verify = addDays(d, -ri(5, 10)), act = addDays(d, -ri(1, 4));
        const actDate = act.slice(0, 7) === d.slice(0, 7) ? act : `${d.slice(0, 7)}-01`;
        const s = subscriber(cat, 'مدفوع', [contact, verify, actDate, d]);
        subscription(s, pkg(pkgName), d, disc);
        paidCount[cat]++;
      }
    };
    for (const [n, name, disc] of M.brokers) pay('وسيط', n, name, disc);
    for (const [n, name, disc] of M.offices) pay('مكتب', n, name, disc);
    pay('شركة', M.companies, 'شركات ومطورون — Pro سنوي', 0);
    // مفعّلون لم يدفعوا بعد (لإكمال أهداف التفعيل)
    for (const cat of ['وسيط', 'مكتب', 'شركة']) {
      for (let i = paidCount[cat]; i < M.act[cat]; i++) {
        const a = dayIn(2027, M.m, 1, 28);
        subscriber(cat, 'مفعّل', [addDays(a, -ri(10, 20)), addDays(a, -ri(2, 6)), a]);
      }
    }
    // قيد عكسي تجريبي في فبراير: اشتراك سُجّل على باقة غلط ثم أُلغي وسُجّل صح
    if (M.m === 2) {
      const s = subscriber('مكتب', 'مدفوع', ['2027-02-01', '2027-02-05', '2027-02-08', '2027-02-10']);
      const wrong = subscription(s, pkg('مكاتب — Plus سنوي'), '2027-02-10', 0, 'بوابة الدفع', 3);
      reversedDemo = { s, wrong };
    }
  }
  // تنفيذ القيد العكسي
  {
    const w = reversedDemo.wrong, p = pkg('مكاتب — Plus سنوي');
    out.push(`UPDATE subscriptions SET status = 'ملغى', reversal_reason = 'سُجّل على باقة Plus والصحيح Pro سنوي' WHERE id = ${w.id};`);
    const id = ++subId;
    ins('subscriptions', { id, subscriber_id: reversedDemo.s, package_id: p.id, package_name: p.name, category_group: p.category_group, duration_months: 12,
      list_price: -w.list_price, discount_pct: 0, discount_amount: 0, net_amount: -w.net_amount, vat_amount: -w.vat_amount, total_amount: -w.total_amount,
      payment_date: '2027-02-10', payment_method: 'بوابة الدفع', payment_ref: `PAY-20270210-${String(w.id).padStart(5, '0')}`, start_date: '2027-02-10', end_date: endDate('2027-02-10', 12),
      status: 'قيد عكسي', reverses_id: w.id, reversal_reason: 'سُجّل على باقة Plus والصحيح Pro سنوي', notes: null, created_by: 3, created_at: iso('2027-02-11', 9) });
    subsByMonth['2027-02'].push({ id, net_amount: -w.net_amount, vat_amount: -w.vat_amount, total_amount: -w.total_amount, method: 'بوابة الدفع', reversal: true });
    // ملاحظة: الصف العكسي يلغي الأصل في نفس الشهر، فالعدد الصافي لا يتغير
    subscription(reversedDemo.s, pkg('مكاتب — Pro سنوي'), '2027-02-11', 0, 'بوابة الدفع', 3);
  }

  // (ج) في مرحلتي التحقق والتواصل (المسار)
  const pipeline = { 'وسيط': [260, 900], 'مكتب': [90, 300], 'شركة': [4, 10], 'مالك': [0, 5] };
  for (const [cat, [ver, con]] of Object.entries(pipeline)) {
    for (let i = 0; i < ver; i++) { const d = dayIn(2027, ri(1, 3)); subscriber(cat, 'تحقق', [addDays(d, -ri(3, 10)), d]); }
    for (let i = 0; i < con; i++) { const d = dayIn(2027, ri(1, 3)); subscriber(cat, 'تواصل', [d]); }
  }

  // (د) الدخل الإضافي: شقتي خدمات من خطة الربع الأول (4 / 7 / 9 مقدمي خدمة بسعر 999)
  const SVC_PLAN = { 1: { 'شقتي كلين': 2, 'شقتي صيانة': 1, 'شقتي نقل': 1, 'شقتي تأثيث': 0 }, 2: { 'شقتي كلين': 3, 'شقتي صيانة': 2, 'شقتي نقل': 1, 'شقتي تأثيث': 1 }, 3: { 'شقتي كلين': 4, 'شقتي صيانة': 3, 'شقتي نقل': 1, 'شقتي تأثيث': 1 } };
  const extraByMonth = {};
  for (const [m, bySrc] of Object.entries(SVC_PLAN)) {
    for (const [src, n] of Object.entries(bySrc)) {
      for (let i = 0; i < n; i++) {
        const d = dayIn(2027, +m, 3, 27);
        const s = subscriber('مقدم خدمة', 'مدفوع', [addDays(d, -10), addDays(d, -5), addDays(d, -2), d]);
        const net = 99900, vat = vatOn(net);
        ins('extra_income', { id: ++extraId, source: src, subscriber_id: s, description: `اشتراك ${src} السنوي`, deal_value: null, commission: null, share_pct: null, net_amount: net, vat_amount: vat, total_amount: net + vat, service_months: 12, income_date: d, payment_method: 'بوابة الدفع', payment_ref: `SVC-${d.replace(/-/g, '')}-${extraId}`, status: 'قائم', reverses_id: null, reversal_reason: null, created_by: 3, created_at: iso(d, 15) });
        (extraByMonth[`2027-${pad(+m)}`] ??= []).push({ net, vat, total: net + vat });
      }
    }
  }
  // طلب خاص واحد في مارس (مثال رعد: بيع 800,000 وعمولة 20,000 ← حصة 20٪ = 4,000)
  {
    const net = 400000, vat = vatOn(net);
    ins('extra_income', { id: ++extraId, source: 'الطلبات الخاصة', subscriber_id: null, description: 'حصة صفقة بيع — مكتب الريان العقاري', deal_value: 80000000, commission: 2000000, share_pct: 20, net_amount: net, vat_amount: vat, total_amount: net + vat, service_months: 0, income_date: '2027-03-22', payment_method: 'بوابة الدفع', payment_ref: 'REQ-20270322-1', status: 'قائم', reverses_id: null, reversal_reason: null, created_by: 3, created_at: iso('2027-03-22', 15) });
    extraByMonth['2027-03'].push({ net, vat, total: net + vat });
  }

  // (هـ) المصاريف: الثابتة الشهرية + مصاريف مارس
  const expByMonth = {};
  const expense = (cat, amount, date, opts = {}) => {
    const id = ++expId;
    ins('expenses', { id, category_id: catId(cat), amount, expense_date: date, period: date.slice(0, 7), vendor: opts.vendor ?? null, description: opts.description ?? null, payment_method: 'تحويل بنكي',
      receipt_key: opts.receipt === false ? null : 'receipts/demo/sample-receipt.png', receipt_name: opts.receipt === false ? null : 'إيصال-تجريبي.png', receipt_type: opts.receipt === false ? null : 'image/png',
      is_recurring: opts.recurring ? 1 : 0, status: 'قائم', reverses_id: null, reversal_reason: null, created_by: opts.recurring ? null : 3, created_at: iso(date, 8) });
    expByMonth[date.slice(0, 7)] = (expByMonth[date.slice(0, 7)] || 0) + amount;
  };
  for (const m of [1, 2, 3]) {
    const p = `2027-${pad(m)}`;
    for (const c of CATS.filter(c => c[3] && c[5] <= p)) expense(c[0], c[4], `${p}-01`, { recurring: true, description: `${c[0]} — مصروف ثابت شهري (إضافة تلقائية)`, receipt: !(m === 3 && c[0] === 'المحاسبة') });
  }
  expense('التسويق والحملات', 125000, '2027-03-12', { vendor: 'حملة إعلانية — سناب شات', description: 'حملة تعريفية للوسطاء في الأحياء الخمسة', receipt: false });
  expense('الرسوم الحكومية والتراخيص والاشتراكات', 60000, '2027-03-18', { vendor: 'وزارة التجارة', description: 'تجديد السجل التجاري', receipt: false });

  // (و) البوابة والبنك: المطابقة الشهرية (رسوم البوابة 1.5٪ افتراض تجريبي، والبنك ينزل الصافي)
  let balance = 0;
  for (const m of [1, 2, 3]) {
    const p = `2027-${pad(m)}`;
    const subs = subsByMonth[p], extra = extraByMonth[p] || [];
    const paidCount = subs.reduce((a, s) => a + (s.reversal ? -1 : 1), 0) - subs.filter(s => s.reversal).length; // الأصل الملغى + العكسي = صفر
    const invoicesCount = subs.length - 2 * subs.filter(s => s.reversal).length + extra.length;
    const invoicesNet = subs.reduce((a, s) => a + s.net_amount, 0) + extra.reduce((a, e) => a + e.net, 0);
    const gatewayTotal = subs.reduce((a, s) => a + s.total_amount, 0) + extra.reduce((a, e) => a + e.total, 0);
    const fees = roundHalala(gatewayTotal * 0.015);
    const deposit = gatewayTotal - fees - (m === 3 ? 12075 : 0); // فرق 120.75 في مارس لعرض تنبيه المطابقة
    balance += deposit - expByMonth[p];
    ins('gateway_months', { period: p, invoices_count: invoicesCount, invoices_net: invoicesNet, gateway_total: gatewayTotal, gateway_fees: fees, bank_deposit: deposit, bank_balance: balance,
      unique_listings: [859, 1741, 2410][m - 1], notes: m === 3 ? 'فرق 120.75: تسوية آخر يوم في الشهر نزلت في أبريل' : null, updated_by: 3, updated_at: iso(`2027-${pad(m + 1)}-02`, 10) });
    void paidCount;
  }

  // سجل تدقيق مختصر للبيانات التجريبية
  ins('audit_log', { at: new Date().toISOString(), user_id: null, user_name: 'النظام', action: 'بيانات تجريبية', entity: 'seed', entity_id: null, before_json: null, after_json: JSON.stringify({ subscribers: sid, subscriptions: subId, extra_income: extraId, expenses: expId }), ip: null });
  console.log(`بيانات تجريبية: ${sid} مشترك، ${subId} قيد اشتراك، ${extraId} دخل إضافي، ${expId} مصروف`);
}

const OUT = process.env.SEED_OUT || path.join(root, 'seed');
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'seed.sql'), out.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'demo-passwords.txt'), pwLines.join('\n') + '\n', { mode: 0o600 });
// صورة إيصال تجريبية (PNG بسيط) تُرفع للتخزين المحلي
{
  const W = 240, H = 320, rows = [];
  for (let y = 0; y < H; y++) {
    const r = [0];
    for (let x = 0; x < W; x++) {
      const line = y > 40 && y % 24 < 3 && x > 24 && x < W - 24 && !(y > 260);
      const head = y < 32;
      const c = head ? [14, 30, 48] : line ? [167, 180, 196] : [250, 247, 242];
      r.push(...c);
    }
    rows.push(Buffer.from(r));
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(path.join(process.env.SEED_OUT || path.join(root, 'seed'), 'sample-receipt.png'), png);
}
console.log(`seed/seed.sql جاهز (${out.length} أمر). كلمات السر في seed/demo-passwords.txt`);
