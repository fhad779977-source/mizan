// البوابة والبنك (المطابقة الشهرية) — بديل ورقة «المتابعة الشهرية»
import { api, state, esc, num, money, icon, toast, can, monthLabel, MONTHS, arDateTime } from '../core.js';

export async function render({ root, query, rerender }) {
  if (query.get('period') && /^\d{4}-\d{2}$/.test(query.get('period'))) state.period = query.get('period');
  const year = state.period.slice(0, 4);
  const d = await api(`/api/gateway?year=${year}`);
  const m = d.months.find(x => x.period === state.period);
  const w = can('gateway.write');
  const val = v => (v === null || v === undefined ? '' : String(v));
  const field = (name, label, value, opts = {}) => `<div class="fg"><label class="f" for="g-${name}">${label}</label>
    <div class="inp-wrap"><input class="inp ${opts.lock ? 'lock' : ''}" id="g-${name}" name="${name}" inputmode="decimal" dir="ltr" value="${esc(val(value))}" ${opts.lock || !w ? 'readonly' : ''}>
    <span class="suffix">${opts.lock ? icon('calc', 'ic calc-ic') : opts.unit ?? 'ر.س'}</span></div>${opts.hint ? `<div class="note">${opts.hint}</div>` : ''}</div>`;

  const card = (title, ok, wait, left, right, diffTxt) => `<div class="rc ${wait ? 'wait' : ok ? 'good' : 'bad'}">
    <div class="h">${title}<span class="stt ${wait ? '' : ok ? 'ok' : 'dg'}">${wait ? 'بانتظار البيانات' : ok ? `${icon('check')}مطابق` : `${icon('x')}فيه فرق`}</span></div>
    <div class="vs"><div>${left[0]}<b>${left[1]}</b></div><div>${right[0]}<b>${right[1]}</b></div></div>
    ${wait ? '' : `<div class="diff ${ok ? 'ok' : 'dg'}">${diffTxt}</div>`}</div>`;

  const c = m.computed;
  const t = m.diff_subs_invoices, u = m.diff_invoices_gateway, v = m.diff_gateway_bank;
  const invoicesTotal = m.invoices_net == null ? null : Math.round(m.invoices_net * (1 + d.vat_rate) * 100) / 100;
  root.innerHTML = `<div class="grid g-main">
    <form class="card" novalidate id="gw-form">
      <div class="card-h"><h3>بيانات ${esc(monthLabel(state.period))} من الكشوفات</h3><small>${m.updated_at ? 'آخر تعديل: ' + arDateTime(m.updated_at) : 'ما انسجلت بعد'}</small></div>
      <div class="grid g2">
        ${field('gateway_total', 'إجمالي المدفوع عبر البوابة', m.gateway_total)}
        ${field('gateway_fees', 'رسوم البوابة', m.gateway_fees)}
        ${field('gateway_net', 'صافي البوابة', m.gateway_net, { lock: true })}
        ${field('bank_deposit', 'نزل البنك من البوابة', m.bank_deposit)}
        ${field('bank_balance', 'رصيد البنك آخر الشهر', m.bank_balance)}
        ${field('unique_listings', 'شقق فريدة منشورة', m.unique_listings, { unit: 'شقة' })}
        ${field('invoices_count', 'فواتير صادرة (عدد)', m.invoices_count, { unit: 'فاتورة', hint: `المسجل في النظام: <span class="num">${num(c.paid_count + c.extra_ops)}</span> دفعة` })}
        ${field('invoices_net', 'فواتير قبل الضريبة', m.invoices_net, { hint: `المسجل في النظام: ${money(c.payments_net, 2)}` })}
      </div>
      <div class="fg"><label class="f" for="g-notes">ملاحظات وتبرير الفروقات</label><textarea class="inp" id="g-notes" name="notes" maxlength="500" ${w ? '' : 'readonly'}>${esc(m.notes || '')}</textarea></div>
      <div class="errm form-error hidden" role="alert"></div>
      ${w ? `<div class="btns"><button class="btn p" type="submit">${icon('save')} حفظ المطابقة</button><button class="btn s" type="button" data-fill>تعبئة الفواتير من المسجل</button></div>` : ''}
    </form>
    <div class="stack">
      ${card('الاشتراكات مقابل الفواتير', t === 0, t === null, ['دفعات (اشتراكات + دخل إضافي)', `<span class="num">${num(c.paid_count + c.extra_ops)}</span>`], ['فواتير صادرة', `<span class="num">${num(m.invoices_count)}</span>`], `الفرق: <span class="num">${num(t)}</span>`)}
      ${card('الفواتير مقابل البوابة', u !== null && Math.abs(u) < 1, u === null, ['الفواتير شامل الضريبة', money(invoicesTotal, 2)], ['إجمالي البوابة', money(m.gateway_total, 2)], `الفرق: <span class="num">${num(u, 2)}</span> ر.س`)}
      ${card('صافي البوابة مقابل البنك', v !== null && Math.abs(v) < 1, v === null, ['صافي البوابة', money(m.gateway_net, 2)], ['نزل البنك', money(m.bank_deposit, 2)], `الفرق: <span class="num">${num(v, 2)}</span> ر.س${v !== null && Math.abs(v) >= 1 ? ' · برّره بتاريخ التسوية أو مسترد' : ''}`)}
      <p class="note">فرق صافي البوابة مقابل البنك طبيعي في آخر أيام الشهر بسبب أيام التسوية؛ يُبرَّر بتاريخ النزول. فرق الاشتراكات مقابل الفواتير لازم يكون صفر: كل دفعة لها فاتورة.</p>
    </div></div>
  <div class="card mt"><div class="card-h"><h3>سجل المطابقة ${esc(year)}</h3>${can('reports') ? `<a class="btn s sm" href="/api/reports/tracking.xlsx?year=${year}" download>${icon('down')} تصدير بنفس أعمدة «المتابعة الشهرية»</a>` : ''}</div>
    <div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>الشهر</th><th class="n">إجمالي البوابة</th><th class="n">الرسوم</th><th class="n">الصافي</th><th class="n">نزل البنك</th><th class="n">رصيد آخر الشهر</th><th class="n">اشتراكات/فواتير</th><th class="n">فواتير/بوابة</th><th class="n">بوابة/بنك</th><th>الحالة</th></tr></thead><tbody>
    ${d.months.filter(x => x.updated_at || x.computed.paid_count).map(x => `<tr class="clickable" data-p="${x.period}"><td class="primary" data-l="الشهر">${MONTHS[Number(x.period.slice(5, 7)) - 1]}</td>
      <td class="n" data-l="إجمالي البوابة"><span class="num">${num(x.gateway_total, 2)}</span></td><td class="n" data-l="الرسوم"><span class="num">${num(x.gateway_fees, 2)}</span></td><td class="n" data-l="الصافي"><span class="num">${num(x.gateway_net, 2)}</span></td>
      <td class="n" data-l="نزل البنك"><span class="num">${num(x.bank_deposit, 2)}</span></td><td class="n" data-l="رصيد آخر الشهر"><span class="num">${num(x.bank_balance, 2)}</span></td>
      <td class="n ${x.diff_subs_invoices ? 'cell-bad' : ''}" data-l="اشتراكات/فواتير"><span class="num">${num(x.diff_subs_invoices)}</span></td>
      <td class="n ${x.diff_invoices_gateway !== null && Math.abs(x.diff_invoices_gateway) >= 1 ? 'cell-bad' : ''}" data-l="فواتير/بوابة"><span class="num">${num(x.diff_invoices_gateway, 2)}</span></td>
      <td class="n ${x.diff_gateway_bank !== null && Math.abs(x.diff_gateway_bank) >= 1 ? 'cell-bad' : ''}" data-l="بوابة/بنك"><span class="num">${num(x.diff_gateway_bank, 2)}</span></td>
      <td data-l="الحالة"><span class="bd ${x.status === 'مطابق' ? 'b-ok' : x.status === 'راجع الفروقات' ? 'b-bad' : 'b-grey'}">${esc(x.status)}</span></td></tr>`).join('')}
    </tbody></table></div></div>`;

  root.querySelectorAll('tr[data-p]').forEach(tr => tr.addEventListener('click', () => { state.period = tr.dataset.p; rerender(); }));
  const form = root.querySelector('#gw-form');
  const recalcNet = () => {
    const tot = Number(form.querySelector('#g-gateway_total').value.replace(/,/g, '')), fee = Number(form.querySelector('#g-gateway_fees').value.replace(/,/g, '')) || 0;
    form.querySelector('#g-gateway_net').value = Number.isFinite(tot) && form.querySelector('#g-gateway_total').value ? (Math.round((tot - fee) * 100) / 100).toFixed(2) : '';
  };
  form.querySelector('#g-gateway_total').addEventListener('input', recalcNet);
  form.querySelector('#g-gateway_fees').addEventListener('input', recalcNet);
  form.querySelector('[data-fill]')?.addEventListener('click', () => {
    form.querySelector('#g-invoices_count').value = c.paid_count + c.extra_ops;
    form.querySelector('#g-invoices_net').value = c.payments_net.toFixed(2);
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const body = {};
    for (const k of ['invoices_count', 'invoices_net', 'gateway_total', 'gateway_fees', 'bank_deposit', 'bank_balance', 'unique_listings']) {
      const v = form.querySelector(`#g-${k}`).value.replace(/,/g, '').trim();
      body[k] = v === '' ? null : v;
    }
    body.notes = form.querySelector('#g-notes').value;
    try {
      const r = await api(`/api/gateway/${state.period}`, { method: 'PUT', body });
      toast(r.status === 'مطابق' ? 'تم حفظ المطابقة: مطابق' : `تم الحفظ: ${r.status}`);
      rerender();
    } catch (ex) { const el = form.querySelector('.form-error'); el.textContent = ex.message; el.classList.remove('hidden'); }
  });
}
