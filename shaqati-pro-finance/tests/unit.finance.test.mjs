// اختبارات الحسابات: الضريبة، الاشتراك، تاريخ الانتهاء، الإيراد المعترف به والمؤجل (مطابقة لحسبة الإكسل)، والمطابقة.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toHalalas, vatOn, vatFromInclusive, priceSubscription, endDate, recognitionSchedule, splitByYear, aggregateRecognition, reconcile } from '../src/lib/finance.js';
import { readWorkbook } from '../src/lib/xlsx.js';
import { parsePlan } from '../src/lib/plan-import.js';
import { PLAN_XLSX, haveExcel } from './helpers.mjs';

const close = (a, b, eps = 0.01, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} متوقع ${b} والناتج ${a}`);

describe('المبالغ والضريبة', () => {
  test('تحويل المبالغ إلى هللات', () => {
    assert.equal(toHalalas('399'), 39900);
    assert.equal(toHalalas('1,999.5'), 199950);
    assert.equal(toHalalas('٣٩٩'), 39900);
    assert.equal(toHalalas(''), null);
    for (const bad of ['abc', '1.234', '1e5', "1; DROP TABLE x", '<script>']) assert.throws(() => toHalalas(bad));
  });
  test('الضريبة 15٪', () => {
    assert.equal(vatOn(39900), 5985);
    assert.equal(vatOn(35910), 5387); // 53.865 → 53.87
    assert.equal(vatFromInclusive(45885), 5985);
  });
  test('حسبة الاشتراك مع خصم', () => {
    const c = priceSubscription(39900, 10);
    assert.deepEqual(c, { list_price: 39900, discount_pct: 10, discount_amount: 3990, net_amount: 35910, vat_amount: 5387, total_amount: 41297 });
    assert.throws(() => priceSubscription(39900, 120));
    assert.throws(() => priceSubscription(0, 0));
  });
  test('تاريخ الانتهاء', () => {
    assert.equal(endDate('2027-02-14', 12), '2028-02-13');
    assert.equal(endDate('2027-01-01', 12), '2027-12-31');
    assert.equal(endDate('2027-08-31', 6), '2028-02-28');
    assert.equal(endDate('2027-01-31', 1), '2027-02-27');
  });
});

describe('الإيراد المعترف به والمؤجل', () => {
  test('اشتراك سنوي في فبراير: 11 شهر في 2027 وشهر مؤجل', () => {
    const s = splitByYear(35910, '2027-02-14', 12, 2027);
    close(s.recognized / 100, 329.175, 0.0001);
    close(s.deferred / 100, 29.925, 0.0001);
    assert.equal(recognitionSchedule(39900, '2027-01-10', 12).size, 12);
  });
  test('اشتراك 6 أشهر في نوفمبر: شهرين في 2027 و4 مؤجلة', () => {
    const s = splitByYear(9900, '2027-11-05', 6, 2027);
    close(s.recognized, 3300, 0.0001); close(s.deferred, 6600, 0.0001);
  });
  test('المسار المستقل يتحقق عند التحصيل', () => {
    const s = splitByYear(400000, '2027-03-22', 0, 2027);
    assert.equal(s.recognized, 400000); assert.equal(s.deferred, 0);
  });
});

describe('مطابقة حسبة الإكسل', { skip: !haveExcel && 'ملف الخطة غير موجود في data/' }, async () => {
  const buf = haveExcel ? fs.readFileSync(PLAN_XLSX) : null;
  const plan = haveExcel ? await parsePlan(buf, { staffNames: ['رعد بن سامر', 'سالم الشهري'] }) : null;
  const wb = haveExcel ? await readWorkbook(buf) : null;
  const metric = m => Array.from({ length: 12 }, (_, i) => plan.monthly.find(x => x.metric === m && x.month === i + 1).value);

  test('الإيراد المعترف به شهريًا والسنوي والمؤجل لسنة 2028 = الإكسل', async () => {
    // تحصيل الاشتراكات بتاريخ الدفع (التدفق النقدي) كلها برو سنوي
    const net = metric('subs_net');
    const rows = net.map((v, i) => ({ net_amount: Math.round(v * 100), date: `2027-${String(i + 1).padStart(2, '0')}-15`, months: 12 }));
    const agg = aggregateRecognition(rows, 2027);
    const excelMonthly = metric('revenue_recognized');
    agg.months.forEach((v, i) => close(v / 100, excelMonthly[i], 0.01, `شهر ${i + 1}:`));
    const total = agg.months.reduce((a, b) => a + b, 0) / 100;
    close(total, 544822.92, 0.01, 'إجمالي 2027:');
    // المؤجل من «القوائم المالية»: إيرادات مؤجلة لخدمة 2028
    const fs_ = await wb.sheet('القوائم المالية');
    const r = fs_.findRow('A', 'إيرادات مؤجلة: اشتراكات مدفوعة مقدمًا لخدمة 2028');
    close(agg.deferred / 100, fs_.get('B' + r), 0.01, 'المؤجل:');
    close(agg.deferred / 100, 502577.08, 0.01);
    // نفس الرقم في قائمة الدخل
    const r2 = fs_.findRow('A', 'إيراد الاشتراكات العقارية عن خدمة 2027');
    close(total, fs_.get('B' + r2), 0.01);
  });

  test('الإيراد المعترف به في الربع الأول لكل باقة = خطة الربع الأول (يشمل باقات 6 أشهر)', async () => {
    const q1 = await wb.sheet('خطة الربع الأول 2027');
    const hdr = q1.findRow('A', 'الفئة / الباقة');
    let checked = 0;
    for (let r = hdr + 1; r < hdr + 9; r++) {
      const months = q1.get('B' + r), price = q1.get('C' + r), expected = q1.get('K' + r);
      if (typeof price !== 'number' || typeof expected !== 'number') continue;
      const rows = ['F', 'G', 'H'].map((c, i) => ({ net_amount: q1.get(c + r) * price * 100, date: `2027-0${i + 1}-10`, months }));
      const agg = aggregateRecognition(rows, 2027);
      close((agg.months[0] + agg.months[1] + agg.months[2]) / 100, expected, 0.01, q1.get('A' + r) + ':');
      // التحصيل النقدي = المدفوع × السعر
      assert.equal(q1.get('I' + r) * price, q1.get('J' + r));
      checked++;
    }
    assert.equal(checked, 8);
  });

  test('أوزان الاعتراف في «الدخل الإضافي» = (13 − الشهر) / 12', async () => {
    const sh = await wb.sheet('الدخل الإضافي');
    const cols = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];
    cols.forEach((c, i) => {
      const s = splitByYear(99900, `2027-${String(i + 1).padStart(2, '0')}-01`, 12, 2027);
      close(s.recognized / 99900, sh.get(c + '23'), 1e-9);
    });
  });

  test('الضريبة المحصلة وسدادها الربعي = التدفق النقدي', () => {
    const net = metric('subs_net'), vat = metric('subs_vat'), paid = metric('exp:vat_payment');
    net.forEach((v, i) => close(vatOn(Math.round(v * 100)) / 100, vat[i], 0.01));
    close(paid[3], vat[0] + vat[1] + vat[2], 0.01, 'سداد أبريل = ضريبة الربع الأول');
    close(paid[6], vat[3] + vat[4] + vat[5], 0.01);
  });

  test('أرقام الاستيراد: التحصيل 1,047,400 والاشتراكات 2,600 والرصيد آخر السنة', () => {
    close(metric('subs_net').reduce((a, b) => a + b, 0), 1047400);
    assert.equal(metric('paid_subs').reduce((a, b) => a + b, 0), 2600);
    close(metric('cash_balance')[11], 620057.75);
    close(metric('expenses_pl').reduce((a, b) => a + b, 0), 480000);
  });
});

describe('المطابقة الشهرية (نفس فروقات الورقة)', () => {
  test('مطابق', () => {
    const r = reconcile({ invoices_count: 191, invoices_net: 7023100, gateway_total: 8076565, gateway_fees: 121148, bank_deposit: 7955417, paid_count: 186, extra_ops: 5 });
    assert.equal(r.status, 'مطابق'); assert.equal(r.diff_subs_invoices, 0); assert.equal(r.diff_invoices_gateway, 0); assert.equal(r.diff_gateway_bank, 0);
  });
  test('فرق البنك يظهر', () => {
    const r = reconcile({ invoices_count: 191, invoices_net: 7023100, gateway_total: 8076565, gateway_fees: 121148, bank_deposit: 7943342, paid_count: 186, extra_ops: 5 });
    assert.equal(r.status, 'راجع الفروقات'); assert.equal(r.diff_gateway_bank, -12075);
  });
  test('دفعة بلا فاتورة', () => {
    const r = reconcile({ invoices_count: 190, invoices_net: 7023100, gateway_total: 8076565, gateway_fees: 0, bank_deposit: 8076565, paid_count: 186, extra_ops: 5 });
    assert.equal(r.diff_subs_invoices, -1); assert.equal(r.status, 'راجع الفروقات');
  });
  test('بانتظار البيانات', () => {
    assert.equal(reconcile({ invoices_count: null, paid_count: 3 }).status, 'بانتظار البيانات');
  });
});
