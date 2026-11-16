// حسابات مالية نقية (بدون قاعدة بيانات) — تُختبر مباشرة في tests/unit.*.
// كل المبالغ بالهللة (عدد صحيح). 1 ريال = 100 هللة.

export const VAT_RATE = 0.15;

/** يحوّل نص أو رقم بالريال إلى هللات. يرفض أي شيء غير رقم صالح. */
export function toHalalas(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().replace(/[,\s]/g, '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error('مبلغ غير صالح');
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const h = Number(i) * 100 + Number((f + '00').slice(0, 2));
  if (!Number.isSafeInteger(h)) throw new Error('مبلغ غير صالح');
  return neg ? -h : h;
}

export const toRiyal = h => (h ?? 0) / 100;

/** تقريب مالي إلى أقرب هللة (نصف للأعلى بعيدًا عن الصفر) */
export function roundHalala(x) {
  return (Math.sign(x) * Math.round(Math.abs(x) + 1e-9)) || 0; // بدون -0
}

/** الضريبة على مبلغ قبل الضريبة */
export function vatOn(netHalalas, rate = VAT_RATE) {
  return roundHalala(netHalalas * rate);
}

/** فصل الضريبة من مبلغ شامل (نفس معادلة ورقة الإيرادات: ROUND(G-G/(1+VAT),2)) */
export function vatFromInclusive(totalHalalas, rate = VAT_RATE) {
  return roundHalala(totalHalalas - totalHalalas / (1 + rate));
}

/** حسبة الاشتراك: الخصم والضريبة والإجمالي */
export function priceSubscription(listPrice, discountPct = 0, rate = VAT_RATE) {
  if (!Number.isInteger(listPrice) || listPrice <= 0) throw new Error('سعر الباقة غير صالح');
  const pct = Number(discountPct) || 0;
  if (pct < 0 || pct > 100) throw new Error('الخصم لازم يكون بين 0 و100٪');
  const discount = roundHalala(listPrice * pct / 100);
  const net = listPrice - discount;
  const vat = vatOn(net, rate);
  return { list_price: listPrice, discount_pct: pct, discount_amount: discount, net_amount: net, vat_amount: vat, total_amount: net + vat };
}

// ---------- التواريخ ----------
export function parseYMD(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) throw new Error('تاريخ غير صالح');
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) throw new Error('تاريخ غير صالح');
  return { y, m, d };
}
export const ymd = dt => dt.toISOString().slice(0, 10);

/** تاريخ الانتهاء = تاريخ الدفع + المدة بالأشهر − يوم واحد */
export function endDate(paymentDate, months) {
  const { y, m, d } = parseYMD(paymentDate);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, lastDay)));
  end.setUTCDate(end.getUTCDate() - 1);
  return ymd(end);
}

export function addDays(dateStr, n) {
  const { y, m, d } = parseYMD(dateStr);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(dt);
}

export const monthIndex = (y, m) => y * 12 + (m - 1);
export const periodOf = dateStr => dateStr.slice(0, 7);

/**
 * جدول الاعتراف بالإيراد — نفس منطق الإكسل: الخدمة تبدأ في شهر الدفع وتستمر مدة الاشتراك،
 * وكل شهر يأخذ net / المدة. (ورقة المحرك: إيراد 2027 = net × (13 − شهر الدفع) / 12 للسنوي)
 * يرجّع خريطة 'YYYY-MM' => هللات (كسور غير مقرّبة؛ التقريب عند العرض حتى يطابق مجموع الإكسل).
 */
export function recognitionSchedule(netHalalas, paymentDate, months) {
  const { y, m } = parseYMD(paymentDate);
  const out = new Map();
  if (!months || months <= 0) {          // يتحقق عند التحصيل (المسارات المستقلة)
    out.set(`${y}-${String(m).padStart(2, '0')}`, netHalalas);
    return out;
  }
  const per = netHalalas / months;
  for (let i = 0; i < months; i++) {
    const idx = monthIndex(y, m) + i;
    const yy = Math.floor(idx / 12), mm = (idx % 12) + 1;
    out.set(`${yy}-${String(mm).padStart(2, '0')}`, per);
  }
  return out;
}

/** المعترف به داخل سنة معيّنة، والمؤجل لما بعدها */
export function splitByYear(netHalalas, paymentDate, months, year) {
  let inYear = 0, after = 0, before = 0;
  for (const [p, v] of recognitionSchedule(netHalalas, paymentDate, months)) {
    const yy = Number(p.slice(0, 4));
    if (yy === year) inYear += v; else if (yy > year) after += v; else before += v;
  }
  return { recognized: inYear, deferred: after, prior: before };
}

/** تجميع اعتراف قائمة قيود لكل شهر من السنة (12 خانة) + المؤجل */
export function aggregateRecognition(rows, year) {
  const months = Array(12).fill(0);
  let deferred = 0;
  for (const r of rows) {
    for (const [p, v] of recognitionSchedule(r.net_amount, r.date, r.months)) {
      const yy = Number(p.slice(0, 4)), mm = Number(p.slice(5, 7));
      if (yy === year) months[mm - 1] += v;
      else if (yy > year && Number(r.date.slice(0, 4)) <= year) deferred += v;
    }
  }
  return { months, deferred };
}

// ---------- المطابقة الشهرية (نفس فروقات ورقة «المتابعة الشهرية») ----------
/**
 * T: الفواتير الصادرة − الاشتراكات المدفوعة − عمليات الدخل الإضافي (يجب = 0)
 * U: الفواتير قبل الضريبة × (1+الضريبة) − إجمالي البوابة (|U| < 1 ريال)
 * V: نزل البنك − صافي البوابة (|V| < 1 ريال)
 */
export function reconcile({ invoices_count, invoices_net, gateway_total, gateway_fees, bank_deposit, paid_count, extra_ops }, rate = VAT_RATE) {
  const has = v => v !== null && v !== undefined;
  const net = has(gateway_total) ? gateway_total - (gateway_fees || 0) : null;
  const T = has(invoices_count) ? invoices_count - (paid_count || 0) - (extra_ops || 0) : null;
  const U = has(invoices_net) && has(gateway_total) ? roundHalala(invoices_net * (1 + rate) - gateway_total) : null;
  const V = has(gateway_total) && has(bank_deposit) ? bank_deposit - net : null;
  let status;
  if (![invoices_count, invoices_net, gateway_total, bank_deposit].every(has)) status = 'بانتظار البيانات';
  else status = (T === 0 && Math.abs(U) < 100 && Math.abs(V) < 100) ? 'مطابق' : 'راجع الفروقات';
  return { gateway_net: net, diff_subs_invoices: T, diff_invoices_gateway: U, diff_gateway_bank: V, status };
}

export const QUARTER_OF = m => Math.floor((m - 1) / 3) + 1;
export const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const QUARTERS_AR = ['الربع الأول', 'الربع الثاني', 'الربع الثالث', 'الربع الرابع'];

/** تاريخ عربي: 15 يناير 2027 */
export function arDate(s) {
  if (!s) return '';
  const { y, m, d } = parseYMD(s.slice(0, 10));
  return `${d} ${MONTHS_AR[m - 1]} ${y}`;
}
