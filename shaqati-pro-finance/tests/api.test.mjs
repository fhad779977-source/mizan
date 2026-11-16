// اختبارات الأقسام عبر الـ API على خادم محلي معزول (قاعدة بيانات اختبار منفصلة).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startServer, Client, as, BASE, ROOT, PLAN_XLSX, haveExcel, TEST_PASSWORD } from './helpers.mjs';
import { readWorkbook } from '../src/lib/xlsx.js';

let server; const C = {};
const PERSIST = path.join(ROOT, '.wrangler', 'test-state');
// قراءة/كتابة مباشرة على ملف SQLite الخاص بالاختبار (للتحقق من قوادح قاعدة البيانات)
let _db;
const dbFile = () => { const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject'); return path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.sqlite'))); };
const db = () => (_db ??= new (createRequire(import.meta.url)('node:sqlite').DatabaseSync)(dbFile()));
const one = q => db().prepare(q).get();
const sql = q => db().exec(q);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

before(async () => {
  server = await startServer();
  for (const r of ['ceo', 'partner', 'accountant', 'pr_cs', 'data_entry']) C[r] = await as(r);
}, { timeout: 300000 });
after(() => { try { _db?.close(); } catch { /* */ } server?.stop(); });

describe('الدخول والجلسات', () => {
  test('بيانات خاطئة تعطي رسالة عامة', async () => {
    const r = await new Client().login('raad@shaqati.local', 'wrong-password-1');
    assert.equal(r.status, 401); assert.equal(r.body.error, 'بيانات الدخول غير صحيحة');
    const r2 = await new Client().login('nobody@x.com', 'wrong-password-1');
    assert.equal(r2.status, 401); assert.equal(r2.body.error, r.body.error);
  });
  test('الكوكي HttpOnly وSecure وSameSite=Strict وكلمة السر مشفرة', async () => {
    const res = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'accountant@shaqati.local', password: TEST_PASSWORD }) });
    const sc = res.headers.get('set-cookie');
    assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/);
    const rows = one('SELECT password_hash, password_iter FROM users WHERE id = 3');
    assert.notEqual(rows.password_hash, TEST_PASSWORD); assert.equal(rows.password_iter, 100000); assert.ok(rows.password_hash.length >= 40);
  });
  test('بدون جلسة: 401', async () => { assert.equal((await new Client().get('/api/dashboard')).status, 401); });
  test('بدون رمز CSRF أو من مصدر غريب: 403', async () => {
    const c = await as('ceo');
    assert.equal((await c.post('/api/subscribers', { name: 'x', category: 'وسيط' }, { noCsrf: true })).status, 403);
    const r = await c.req('POST', '/api/subscribers', { name: 'x', category: 'وسيط' }, { headers: { Origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
  });
  test('قفل الحساب بعد 5 محاولات خاطئة', async () => {
    const u = await C.ceo.post('/api/users', { name: 'اختبار القفل', email: 'lock@test.local', role: 'data_entry', password: 'Lock-Test-2027' });
    assert.equal(u.status, 201);
    for (let i = 0; i < 5; i++) await new Client().login('lock@test.local', 'bad-password-' + i);
    const r = await new Client().login('lock@test.local', 'Lock-Test-2027');
    assert.equal(r.status, 429);
  });
  test('مستخدم جديد لازم يغيّر كلمة السر أول دخول', async () => {
    await C.ceo.post('/api/users', { name: 'مستخدم جديد', email: 'new@test.local', role: 'pr_cs', password: 'First-Pass-2027' });
    const c = new Client(); await c.login('new@test.local', 'First-Pass-2027');
    const r = await c.get('/api/dashboard');
    assert.equal(r.status, 403); assert.equal(r.body.code, 'MUST_CHANGE_PASSWORD');
    assert.equal((await c.post('/api/auth/password', { current: 'First-Pass-2027', next: 'short' })).status, 400);
    assert.equal((await c.post('/api/auth/password', { current: 'First-Pass-2027', next: 'Second-Pass-2027' })).status, 200);
    assert.equal((await c.get('/api/dashboard')).status, 200);
  });
  test('الخروج ينهي الجلسة', async () => {
    const c = await as('partner');
    const old = c.cookie;
    await c.post('/api/auth/logout', {});
    c.cookie = old; // نفس الرمز القديم ما يشتغل بعد الخروج
    assert.equal((await c.get('/api/me')).status, 401);
  });
});

describe('الصلاحيات', () => {
  const matrix = [
    // [المسار, ceo, accountant, pr_cs, data_entry]
    ['/api/dashboard', 200, 200, 200, 403],
    ['/api/subscribers', 200, 200, 200, 200],
    ['/api/subscriptions?period=2027-03', 200, 200, 403, 403],
    ['/api/extra?period=2027-03', 200, 200, 403, 403],
    ['/api/expenses?period=2027-03', 200, 200, 403, 403],
    ['/api/gateway?year=2027', 200, 200, 403, 403],
    ['/api/plan/compare?year=2027', 200, 200, 403, 403],
    ['/api/reports/vat?year=2027', 200, 200, 403, 403],
    ['/api/audit', 200, 200, 403, 403],
    ['/api/users', 200, 403, 403, 403],
    ['/api/settings', 200, 403, 403, 403],
    ['/api/backups', 200, 403, 403, 403]
  ];
  for (const [url, ...codes] of matrix) {
    test(url, async () => {
      const roles = ['ceo', 'accountant', 'pr_cs', 'data_entry'];
      for (let i = 0; i < 4; i++) assert.equal((await C[roles[i]].get(url)).status, codes[i], `${roles[i]} ${url}`);
    });
  }
  test('العلاقات العامة: الرئيسية بدون مبالغ', async () => {
    const r = await C.pr_cs.get('/api/dashboard?period=2027-03');
    assert.equal(r.body.amounts, false); assert.equal(r.body.kpis, undefined); assert.equal(r.body.million, undefined); assert.ok(r.body.funnel);
  });
  test('العلاقات العامة: صفحة المشترك بدون مبالغ', async () => {
    const r = await C.pr_cs.get('/api/subscribers/30');
    assert.equal(r.status, 200);
    assert.ok(r.body.subscriptions.length > 0);
    assert.equal(r.body.subscriptions[0].net_amount, undefined); assert.equal(r.body.subscriptions[0].total_amount, undefined);
  });
  test('الرواتب: تظهر للمدير والمحاسب فقط', async () => {
    const acc = await C.accountant.get('/api/meta');
    assert.ok(acc.body.expense_categories.some(c => c.is_salary));
    for (const r of ['pr_cs', 'data_entry']) {
      const m = await C[r].get('/api/meta');
      assert.equal(m.body.expense_categories.length, 0);
      assert.equal((await C[r].get('/api/expenses?period=2027-03')).status, 403);
      assert.equal((await C[r].get('/api/expenses/1/receipt')).status, 403);
    }
  });
  test('مدخل البيانات ما يقدر يسجّل اشتراك أو مصروف', async () => {
    assert.equal((await C.data_entry.post('/api/subscriptions', { subscriber_id: 1, package_id: 1 })).status, 403);
    assert.equal((await C.data_entry.post('/api/expenses', { category_id: 1, amount: 1 })).status, 403);
    assert.equal((await C.pr_cs.post('/api/users', {})).status, 403);
  });
});

describe('المشتركين', () => {
  let id;
  test('إضافة مشترك والتحقق من المدخلات', async () => {
    assert.equal((await C.data_entry.post('/api/subscribers', { name: 'وسيط', category: 'وسيط', phone: '12345' })).status, 400);
    assert.equal((await C.data_entry.post('/api/subscribers', { name: 'وسيط', category: 'فئة غلط' })).status, 400);
    const r = await C.data_entry.post('/api/subscribers', { name: 'وسيط الاختبار', category: 'وسيط', phone: '0551112223', fal_license: '1100099999', staff_id: 2, district: 'النرجس' });
    assert.equal(r.status, 201); id = r.body.id; assert.equal(r.body.stage, 'تواصل');
    assert.equal((await C.data_entry.post('/api/subscribers', { name: 'مكرر', category: 'وسيط', phone: '0551112223' })).status, 400);
  });
  test('نقل المرحلة يُسجَّل، و«مدفوع» تلقائي فقط', async () => {
    assert.equal((await C.pr_cs.post(`/api/subscribers/${id}/stage`, { stage: 'مفعّل' })).status, 200);
    assert.equal((await C.pr_cs.post(`/api/subscribers/${id}/stage`, { stage: 'مدفوع' })).status, 400);
    const d = await C.pr_cs.get(`/api/subscribers/${id}`);
    assert.deepEqual(d.body.history.map(h => h.to_stage), ['تواصل', 'تحقق', 'مفعّل']);
  });
  test('التعديل يُسجَّل في سجل التدقيق قبل وبعد', async () => {
    assert.equal((await C.pr_cs.patch(`/api/subscribers/${id}`, { district: 'الملقا' })).status, 200);
    const a = await C.ceo.get(`/api/audit?entity=subscribers&entity_id=${id}`);
    const upd = a.body.rows.find(r => r.action === 'تعديل');
    assert.equal(upd.before.district, 'النرجس'); assert.equal(upd.after.district, 'الملقا'); assert.equal(upd.user_name, 'سالم الشهري');
  });
  test('سجل التواصل', async () => {
    assert.equal((await C.pr_cs.post(`/api/subscribers/${id}/contacts`, { channel: 'واتساب', note: 'أرسلنا رابط التسجيل' })).status, 201);
  });
  test('الفلاتر', async () => {
    const r = await C.ceo.get('/api/subscribers?category=' + encodeURIComponent('شركة') + '&stage=' + encodeURIComponent('مدفوع'));
    assert.ok(r.body.rows.every(x => x.category === 'شركة' && x.stage === 'مدفوع'));
    assert.equal(r.body.total, 10);
  });
  globalThis.__subId = () => id;
});

describe('الاشتراكات', () => {
  let subId, pkgs;
  before(async () => { pkgs = (await C.ceo.get('/api/meta')).body.packages; });
  const pkg = n => pkgs.find(p => p.name === n);
  test('الحسبة التلقائية: الضريبة والإيراد الشهري والمؤجل وتاريخ الانتهاء', async () => {
    const r = await C.accountant.post('/api/subscriptions', { subscriber_id: globalThis.__subId(), package_id: pkg('وسطاء — Pro سنوي').id, discount_pct: 10, payment_date: '2027-02-14', payment_method: 'بوابة الدفع', payment_ref: 'TEST-0001' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    subId = r.body.id;
    assert.equal(r.body.net_amount, 269.1); assert.equal(r.body.vat_amount, 40.37); assert.equal(r.body.total_amount, 309.47);
    assert.equal(r.body.end_date, '2028-02-13');
    assert.equal(r.body.calc.monthly_revenue, 22.43); assert.equal(r.body.calc.recognized_in_year, 246.68); assert.equal(r.body.calc.deferred_next, 22.42);
    assert.equal(r.body.calc.renewal_alert_date, '2028-01-14');
    const s = await C.ceo.get(`/api/subscribers/${globalThis.__subId()}`);
    assert.equal(s.body.subscriber.stage, 'مدفوع');
  });
  test('الباقة لازم تكون من فئة المشترك، ورقم العملية مطلوب للبوابة', async () => {
    assert.equal((await C.ceo.post('/api/subscriptions', { subscriber_id: globalThis.__subId(), package_id: pkg('مكاتب — Pro سنوي').id, payment_date: '2027-03-01', payment_method: 'بوابة الدفع', payment_ref: 'X1' })).status, 400);
    const r = await C.ceo.post('/api/subscriptions', { subscriber_id: globalThis.__subId(), package_id: pkg('وسطاء — Pro سنوي').id, payment_date: '2027-03-01', payment_method: 'بوابة الدفع' });
    assert.equal(r.status, 400); assert.match(r.body.error, /رقم العملية/);
    assert.equal((await C.ceo.post('/api/subscriptions', { subscriber_id: globalThis.__subId(), package_id: pkg('وسطاء — Pro سنوي').id, payment_date: '2027-02-30', payment_method: 'نقدًا' })).status, 400);
  });
  test('المبالغ ما تتعدل؛ الإلغاء بقيد عكسي', async () => {
    assert.equal((await C.ceo.patch(`/api/subscriptions/${subId}`, { net_amount: 1 })).status, 400);
    assert.equal((await C.ceo.patch(`/api/subscriptions/${subId}`, { notes: 'ملاحظة' })).status, 200);
    assert.equal((await C.ceo.post(`/api/subscriptions/${subId}/reverse`, {})).status, 400);
    const r = await C.ceo.post(`/api/subscriptions/${subId}/reverse`, { reason: 'خطأ في الخصم' });
    assert.equal(r.status, 201); assert.equal(r.body.net_amount, -269.1); assert.equal(r.body.reverses_id, subId);
    assert.equal((await C.ceo.post(`/api/subscriptions/${subId}/reverse`, { reason: 'مرة ثانية' })).status, 400);
    const list = await C.ceo.get(`/api/subscriptions?subscriber=${globalThis.__subId()}`);
    assert.equal(list.body.rows.find(x => x.id === subId).status, 'ملغى');
  });
  test('الحذف ممنوع (ما فيه مسار حذف، وقاعدة البيانات ترفض)', async () => {
    assert.equal((await C.ceo.req('DELETE', `/api/subscriptions/${subId}`)).status, 405);
    assert.throws(() => sql(`DELETE FROM subscriptions WHERE id = ${subId}`), /الحذف ممنوع/);
    assert.throws(() => sql(`UPDATE subscriptions SET net_amount = 1 WHERE id = ${subId}`));
    assert.throws(() => sql('DELETE FROM audit_log WHERE id = 1'));
    assert.throws(() => sql("UPDATE audit_log SET action = 'x' WHERE id = 1"));
  });
  test('تنبيه التجديد قبل 30 يوم', async () => {
    const r = await C.pr_cs.get('/api/subscriptions/renewals');
    assert.equal(r.status, 200); assert.equal(r.body.today, '2027-03-31'); assert.equal(r.body.rows.length, 14);
    assert.ok(r.body.rows.every(x => x.end_date >= '2027-03-31' && x.end_date <= '2027-04-30'));
  });
});

describe('الدخل الإضافي', () => {
  test('الطلبات الخاصة: 20٪ من العمولة', async () => {
    const r = await C.accountant.post('/api/extra', { source: 'الطلبات الخاصة', deal_value: '800000', commission: '20000', share_pct: 20, income_date: '2027-03-25', payment_method: 'تحويل بنكي' });
    assert.equal(r.status, 201); assert.equal(r.body.net_amount, 4000); assert.equal(r.body.vat_amount, 600);
    assert.equal(r.body.service_months, 0);
  });
  test('شقتي خدمات: 999 على 12 شهر، ومصدر غير معروف مرفوض', async () => {
    const r = await C.accountant.post('/api/extra', { source: 'شقتي نقل', net_amount: '999', income_date: '2027-03-20', payment_method: 'بوابة الدفع', payment_ref: 'SVC-T1' });
    assert.equal(r.status, 201); assert.equal(r.body.service_months, 12); assert.equal(r.body.total_amount, 1148.85);
    assert.equal((await C.accountant.post('/api/extra', { source: 'مصدر وهمي', net_amount: '1', income_date: '2027-03-20', payment_method: 'نقدًا' })).status, 400);
    const rev = await C.accountant.post(`/api/extra/${r.body.id}/reverse`, { reason: 'اختبار' });
    assert.equal(rev.status, 201); assert.equal(rev.body.net_amount, -999);
  });
  test('كل مصدر بحسابه', async () => {
    const r = await C.ceo.get('/api/extra?period=2027-03');
    assert.ok(r.body.totals['شقتي كلين'].count >= 4);
    assert.equal(r.body.totals['الطلبات الخاصة'].net, 8000);
  });
});

describe('المصاريف', () => {
  let expId;
  test('المصاريف الثابتة تنضاف تلقائيًا مرة وحدة لكل شهر', async () => {
    const r = await C.accountant.post('/api/expenses/recurring', { period: '2027-04' });
    assert.equal(r.body.added, 4);
    assert.equal((await C.accountant.post('/api/expenses/recurring', { period: '2027-04' })).body.added, 0);
    const list = await C.accountant.get('/api/expenses?period=2027-04');
    const sal = list.body.groups.find(g => g.name === 'رواتب الموظفين');
    assert.equal(sal.spent, 15000); assert.equal(sal.budget, 15000); assert.ok(sal.items[0].is_recurring);
  });
  test('إضافة مصروف وميزانيته من الخطة', async () => {
    const r = await C.accountant.post('/api/expenses', { category_id: 9, amount: '2500', expense_date: '2027-04-05', vendor: 'وكالة', description: 'حملة' });
    assert.equal(r.status, 201); expId = r.body.id;
    assert.equal((await C.accountant.post('/api/expenses', { category_id: 9, amount: '-5', expense_date: '2027-04-05' })).status, 400);
  });
  test('رفع الإيصال: صورة مقبولة، وملف مزيّف مرفوض', async () => {
    const ok = await C.accountant.post(`/api/expenses/${expId}/receipt`, undefined, { raw: PNG, headers: { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('إيصال.png') } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const fake = await C.accountant.post(`/api/expenses/${expId}/receipt`, undefined, { raw: Buffer.from('<html><script>alert(1)</script></html>'), headers: { 'Content-Type': 'image/png' } });
    assert.equal(fake.status, 400);
    const big = await C.accountant.post(`/api/expenses/${expId}/receipt`, undefined, { raw: Buffer.alloc(9 * 1024 * 1024, 1), headers: { 'Content-Type': 'image/png' } });
    assert.equal(big.status, 413);
    const g = await C.accountant.get(`/api/expenses/${expId}/receipt`);
    assert.equal(g.status, 200); assert.equal(g.headers.get('content-type'), 'image/png'); assert.match(g.headers.get('content-security-policy'), /sandbox/);
  });
  test('إلغاء المصروف بقيد عكسي', async () => {
    const r = await C.accountant.post(`/api/expenses/${expId}/reverse`, { reason: 'مكرر' });
    assert.equal(r.status, 201); assert.equal(r.body.amount, -2500);
  });
});

describe('البوابة والبنك', () => {
  test('مارس: فرق البنك 120.75 يظهر', async () => {
    const r = await C.accountant.get('/api/gateway?year=2027');
    const mar = r.body.months[2], jan = r.body.months[0];
    assert.equal(jan.status, 'مطابق');
    assert.equal(mar.diff_gateway_bank, -120.75); assert.equal(mar.status, 'راجع الفروقات');
  });
  test('حفظ شهر جديد وحساب الفروقات تلقائيًا', async () => {
    const bad = await C.accountant.put('/api/gateway/2027-05', { invoices_count: 1, invoices_net: '100', gateway_total: '115', gateway_fees: '200', bank_deposit: '115' });
    assert.equal(bad.status, 400);
    const r = await C.accountant.put('/api/gateway/2027-05', { invoices_count: 0, invoices_net: '0', gateway_total: '0', gateway_fees: '0', bank_deposit: '0', bank_balance: '1000' });
    assert.equal(r.status, 200); assert.equal(r.body.status, 'مطابق');
    const r2 = await C.accountant.put('/api/gateway/2027-05', { invoices_count: 2, invoices_net: '100', gateway_total: '100', gateway_fees: '0', bank_deposit: '90', bank_balance: '1000' });
    assert.equal(r2.body.status, 'راجع الفروقات'); assert.equal(r2.body.diff_subs_invoices, 2); assert.equal(r2.body.diff_invoices_gateway, 15); assert.equal(r2.body.diff_gateway_bank, -10);
    assert.equal((await C.accountant.put('/api/gateway/2027-13', {})).status, 400);
  });
});

describe('الخطة مقابل الفعلي', { skip: !haveExcel && 'ملف الخطة غير موجود' }, () => {
  test('استيراد الخطة من Excel', async () => {
    const buf = fs.readFileSync(PLAN_XLSX);
    const before = fs.statSync(PLAN_XLSX).mtimeMs;
    const r = await C.accountant.post('/api/plan/import', undefined, { raw: buf, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(path.basename(PLAN_XLSX)) } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.summary.collection_subs, 1047400); assert.equal(r.body.summary.paid_subs, 2600);
    assert.equal(Math.round(r.body.summary.revenue_recognized * 100), 54482292); assert.equal(r.body.summary.cash_end, 620057.75);
    assert.equal(fs.statSync(PLAN_XLSX).mtimeMs, before, 'ملف الإكسل ما يتعدل');
    assert.equal((await C.accountant.post('/api/plan/import', undefined, { raw: Buffer.from('not an excel'), headers: { 'Content-Type': 'application/octet-stream' } })).status, 400);
  });
  test('المقارنة الشهرية والربعية', async () => {
    const r = await C.ceo.get('/api/plan/compare?year=2027');
    const rev = r.body.rows.find(x => x.key === 'revenue');
    assert.equal(Math.round(rev.planYear * 100), 54482292);
    assert.equal(Math.round(rev.planQ[0] * 100), 3324000);
    const coll = r.body.rows.find(x => x.key === 'collection');
    assert.equal(coll.planQ[0], 199440);
    assert.ok(coll.actualQ[0] > 0);
    assert.equal(r.body.rows.find(x => x.key === 'paid_subs').planYear, 2600);
    const team = r.body.team;
    assert.deepEqual(team.map(t => `${t.name}|${t.category}|${t.target}`).sort(), ['رعد بن سامر|شركة|10', 'رعد بن سامر|مكتب|500', 'سالم الشهري|وسيط|1000'].sort());
  });
  test('لوحة القيادة: هدف المليون والضريبة المحجوزة', async () => {
    const r = await C.ceo.get('/api/dashboard?period=2027-03');
    assert.equal(r.body.million.target, 1000000);
    assert.ok(r.body.million.actual > 190000);
    assert.ok(r.body.kpis.bank.vat_reserve > 0);
    assert.ok(r.body.attention.some(a => a.type === 'recon'));
    assert.ok(r.body.attention.some(a => a.type === 'renewals'));
  });
});

describe('التقارير والتصدير', () => {
  test('تصدير «المتابعة الشهرية» بنفس أعمدة الورقة', { skip: !haveExcel && 'ملف الخطة غير موجود' }, async () => {
    const r = await C.accountant.get('/api/reports/tracking.xlsx?year=2027');
    assert.equal(r.status, 200);
    const exp = await readWorkbook(r.buf);
    const sh = await exp.sheet('المتابعة الشهرية');
    const orig = await (await readWorkbook(fs.readFileSync(PLAN_XLSX))).sheet('المتابعة الشهرية');
    const cols = 'ABCDEFGHIJKLMNOPQRSTUVWX'.split('');
    for (const c of cols) assert.equal(sh.get(c + '1'), orig.get(c + '5'), `العمود ${c}`);
    assert.equal(sh.get('B2'), 'يناير'); assert.equal(sh.get('C2'), 133); assert.equal(sh.get('Q2'), 186); assert.equal(sh.get('R2'), 65714);
    assert.equal(sh.get('W2'), 'مطابق'); assert.equal(sh.get('W4'), 'راجع الفروقات'); assert.equal(sh.get('V4'), -120.75);
    assert.equal(sh.get('B14'), 'الإجمالي');
  });
  test('التقرير الشهري والربعي وتقدير الضريبة', async () => {
    const m = await C.accountant.get('/api/reports/period?kind=monthly&period=2027-01');
    assert.equal(m.status, 200);
    const coll = m.body.summary.find(s => s.label.startsWith('التحصيل قبل الضريبة'));
    assert.equal(coll.plan, 65714); assert.equal(coll.actual, 65714);
    const q = await C.accountant.get('/api/reports/period?kind=quarterly&year=2027&q=1');
    assert.equal(q.body.months.length, 3);
    const v = await C.accountant.get('/api/reports/vat?year=2027');
    assert.equal(v.body.quarters[0].due_date, '2027-04-30');
    assert.ok(v.body.quarters[0].output_vat > 29000);
    for (const u of ['/api/reports/period.xlsx?kind=quarterly&year=2027&q=1', '/api/reports/vat.xlsx?year=2027', '/api/reports/statement?subscriber=30&format=xlsx']) {
      const x = await C.accountant.get(u);
      assert.equal(x.status, 200, u); assert.equal(x.buf[0], 0x50); assert.equal(x.buf[1], 0x4B);
      await readWorkbook(x.buf);
    }
  });
});

describe('سجل التدقيق والنسخ الاحتياطي', () => {
  test('كل إضافة تنسجل بمين ومتى وبعد', async () => {
    const r = await C.ceo.get('/api/audit?entity=subscriptions');
    const add = r.body.rows.find(x => x.action === 'إضافة' && x.after?.payment_ref === 'TEST-0001' && !x.after?.reverses_id);
    assert.ok(add); assert.equal(add.user_name, 'المحاسب'); assert.ok(add.at);
    const rev = r.body.rows.find(x => x.action === 'قيد عكسي');
    assert.equal(rev.before.status, 'قائم'); assert.equal(rev.after.status, 'ملغى');
  });
  test('نسخة احتياطية بدون كلمات السر', async () => {
    const r = await C.ceo.post('/api/backups', {});
    assert.equal(r.status, 201);
    const d = await C.ceo.get(`/api/backups/${r.body.id}`);
    const j = d.body;
    assert.ok(j.tables.subscriptions.length > 500);
    assert.ok(j.tables.users.every(u => !u.password_hash && !u.password_salt));
  });
  test('النسخة اليومية التلقائية (المهمة المجدولة)', async () => {
    const before = (await C.ceo.get('/api/backups')).body.rows.length;
    await fetch(BASE + '/__scheduled?cron=0+23+*+*+*');
    await new Promise(r => setTimeout(r, 1500));
    const after = (await C.ceo.get('/api/backups')).body.rows;
    assert.equal(after.length, before + 1); assert.equal(after[0].kind, 'يومي تلقائي');
  });
});

describe('الأمان: حقن SQL والنصوص الضارة', () => {
  const payloads = ["' OR '1'='1", "1; DROP TABLE subscriptions; --", "\" OR 1=1 --", "%' UNION SELECT password_hash, 1,1,1,1,1,1,1,1,1 FROM users --", "') OR ('a'='a"];
  test('حقن SQL في البحث والفلاتر والدخول ومعرّفات المسار', async () => {
    const before = one('SELECT COUNT(*) AS n FROM subscriptions').n;
    for (const p of payloads) {
      const r = await C.ceo.get('/api/subscribers?q=' + encodeURIComponent(p));
      assert.equal(r.status, 200); assert.equal(r.body.total, 0, p);
      assert.equal((await C.ceo.get('/api/subscribers?category=' + encodeURIComponent(p))).status, 400);
      assert.equal((await C.ceo.get('/api/subscribers?staff=' + encodeURIComponent(p))).status, 400);
      assert.equal((await new Client().login(p, p)).status, 401);
      assert.ok([400, 404].includes((await C.ceo.get('/api/subscribers/' + encodeURIComponent(p))).status));
      assert.equal((await C.ceo.get('/api/subscriptions?period=' + encodeURIComponent(p))).status, 400);
      const au = await C.ceo.get('/api/audit?entity=' + encodeURIComponent(p));
      assert.ok(au.status === 400 || au.body.total === 0, p);
      assert.equal((await C.ceo.put('/api/gateway/' + encodeURIComponent(p), {})).status, 400);
    }
    const after = one('SELECT COUNT(*) AS n FROM subscriptions').n;
    assert.equal(after, before);
    // الحقن يُحفظ كنص عادي بدون تنفيذ
    const r = await C.ceo.post('/api/subscribers', { name: payloads[1], category: 'مالك' });
    assert.equal(r.status, 201); assert.equal(r.body.name, payloads[1]);
  });
  test('مفاتيح غير مسموحة في التعديل ترفض', async () => {
    const r = await C.ceo.patch('/api/users/1', { 'role = \'ceo\' --': 1 });
    assert.equal(r.status, 400);
    assert.equal((await C.ceo.put('/api/settings/general', { 'vat_rate': '0' })).status, 400);
  });
  test('النصوص الضارة تنحفظ كنص ولا تنفّذ في الواجهة', async () => {
    const xss = '<img src=x onerror="window.__xss=1">"><script>window.__xss=2</script>';
    const r = await C.pr_cs.post('/api/subscribers', { name: xss, category: 'وسيط', notes: '<svg onload=alert(1)>', district: '<b>حي</b>' });
    assert.equal(r.status, 201);
    const require = createRequire(import.meta.url);
    let chromium; try { ({ chromium } = require('playwright')); } catch { return; }
    const b = await chromium.launch();
    const p = await b.newPage();
    let dialog = false; p.on('dialog', d => { dialog = true; d.dismiss(); });
    await p.goto(BASE + '/login');
    await p.fill('#lg-id', 'raad@shaqati.local'); await p.fill('#lg-pw', TEST_PASSWORD); await p.click('button[type=submit]');
    await p.waitForTimeout(1200);
    for (const u of [`/subscribers/${r.body.id}`, '/subscribers?q=' + encodeURIComponent('<img'), '/audit?entity=subscribers']) {
      await p.goto(BASE + u); await p.waitForTimeout(1200);
      assert.equal(await p.evaluate(() => window.__xss), undefined, u);
      assert.equal(await p.locator('#content img[src=x]').count(), 0);
    }
    assert.equal(await p.locator('#content').innerText().then(t => t.includes('<img src=x')), true);
    assert.equal(dialog, false);
    const csp = (await fetch(BASE + '/')).headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/); assert.doesNotMatch(csp, /unsafe-inline'[^;]*script|script-src[^;]*unsafe/);
    await b.close();
  });
  test('رؤوس الأمان', async () => {
    const r = await fetch(BASE + '/api/me');
    assert.equal(r.headers.get('x-frame-options'), 'DENY'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });
});
