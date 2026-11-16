// اختبارات قارئ وكاتب Excel، والاستيراد، وأعمدة «المتابعة الشهرية»
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { writeWorkbook, readWorkbook, colToNum, numToCol } from '../src/lib/xlsx.js';
import { TRACKING_HEADERS } from '../src/lib/reports.js';
import { parsePlan } from '../src/lib/plan-import.js';
import { PLAN_XLSX, haveExcel } from './helpers.mjs';

test('تحويل الأعمدة', () => {
  assert.equal(colToNum('A'), 1); assert.equal(colToNum('X'), 24); assert.equal(colToNum('AA'), 27);
  assert.equal(numToCol(24), 'X'); assert.equal(numToCol(28), 'AB');
});

test('كتابة ثم قراءة ملف Excel (عربي + أرقام + نصوص خطرة)', async () => {
  const bytes = writeWorkbook([{ name: 'ورقة', rows: [['العنوان', 'رقم'], ['شقتي <برو> & "test"', 1234.56], ['=CMD()', { v: 0.25, fmt: 'pct' }]] }]);
  const wb = await readWorkbook(bytes);
  const sh = await wb.sheet('ورقة');
  assert.equal(sh.get('A2'), 'شقتي <برو> & "test"'); assert.equal(sh.get('B2'), 1234.56);
  assert.equal(sh.get('A3'), '=CMD()', 'النص اللي يبدأ بـ = ينحفظ نصًا وليس معادلة');
  assert.equal(sh.get('B3'), 0.25);
});

test('أعمدة التصدير = أعمدة ورقة «المتابعة الشهرية» A..X', { skip: !haveExcel && 'ملف الخطة غير موجود' }, async () => {
  const wb = await readWorkbook(fs.readFileSync(PLAN_XLSX));
  const sh = await wb.sheet('المتابعة الشهرية');
  const orig = 'ABCDEFGHIJKLMNOPQRSTUVWX'.split('').map(c => sh.get(c + '5'));
  assert.deepEqual(TRACKING_HEADERS, orig);
});

test('الاستيراد يقرأ كل الأوراق المطلوبة ويرفض ملف غريب', { skip: !haveExcel && 'ملف الخطة غير موجود' }, async () => {
  const p = await parsePlan(fs.readFileSync(PLAN_XLSX), { staffNames: ['رعد بن سامر', 'سالم الشهري'] });
  assert.equal(p.packages.length, 9);
  assert.deepEqual(p.packages.map(x => x.price / 100), [99, 199, 199, 299, 199, 299, 299, 399, 1999]);
  assert.equal(p.staffTargets.filter(t => t.staff === 'سالم الشهري').reduce((a, t) => a + t.target, 0), 1000);
  assert.equal(p.settings.vat_rate, 0.15); assert.equal(p.settings.opex_scenario, 'ب');
  const other = writeWorkbook([{ name: 'Sheet1', rows: [['x']] }]);
  await assert.rejects(parsePlan(other), /غير موجودة/);
  await assert.rejects(parsePlan(new Uint8Array([1, 2, 3, 4])), /xlsx/);
});
