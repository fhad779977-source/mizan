// الدخل الإضافي: تبويب لكل مصدر، وكل مصدر بحسابه
import { api, state, esc, num, money, arDate, icon, toast, modal, empty, formData, can, statusBadge, confirmReverse, monthLabel } from '../core.js';

const NOTES = {
  'شقتي كلين': 'شقتي خدمات: 999 ر.س سنويًا لكل مقدم خدمة، والإيراد يتوزع على 12 شهر.',
  'شقتي صيانة': 'شقتي خدمات: 999 ر.س سنويًا لكل مقدم خدمة، والإيراد يتوزع على 12 شهر.',
  'شقتي نقل': 'شقتي خدمات: 999 ر.س سنويًا لكل مقدم خدمة، والإيراد يتوزع على 12 شهر.',
  'شقتي تأثيث': 'شقتي خدمات: 999 ر.س سنويًا لكل مقدم خدمة، والإيراد يتوزع على 12 شهر.',
  'شقتي مزايا': 'سعر شقتي مزايا بانتظار الاعتماد في الخطة. الخدمة 12 شهرًا من شهر الدفع.',
  'الطلبات الخاصة': 'حصة المنصة = النسبة × العمولة المحصلة (20٪ في الخطة). مسار مستقل يتحقق عند التحصيل.',
  'شركاء النجاح': 'إعلانات المطورين المميزة. السعر غير معتمد في الخطة، ويتحقق الإيراد عند التحصيل.',
  'ترند الرياض': 'ظهور الأنشطة المحلية. السعر غير معتمد في الخطة، ويتحقق الإيراد عند التحصيل.'
};

export async function render({ root, query, setFab, go, rerender }) {
  const sources = state.meta.extra_sources;
  const src = sources.includes(query.get('source')) ? query.get('source') : sources[0];
  const [d, all] = await Promise.all([
    api(`/api/extra?source=${encodeURIComponent(src)}&period=${state.period}`),
    api(`/api/extra?period=${state.period}`)
  ]);
  const add = () => openForm(src, rerender);
  if (can('extra.write')) setFab({ label: 'إضافة دخل', onClick: add });
  const t = d.totals[src] || { net: 0, vat: 0, count: 0 };
  root.innerHTML = `<div class="tabs" role="tablist">${sources.map(s => `<button role="tab" aria-selected="${s === src}" class="${s === src ? 'on' : ''}" data-src="${esc(s)}">${esc(s)}${all.totals[s] ? ` <span class="num note">(${num(all.totals[s].count)})</span>` : ''}</button>`).join('')}</div>
    <div class="grid kpis">
      <div class="card kpi"><div class="l">${esc(src)} · ${esc(monthLabel(state.period))}</div><div class="v"><span class="num">${num(t.net, 0)}</span> <small>ر.س</small></div><div class="c">مجموع الشهر قبل الضريبة</div></div>
      <div class="card kpi"><div class="l">الضريبة</div><div class="v"><span class="num">${num(t.vat, 0)}</span> <small>ر.س</small></div></div>
      <div class="card kpi"><div class="l">العمليات</div><div class="v num">${num(t.count)}</div></div>
      <div class="card kpi"><div class="l">كل المصادر هالشهر</div><div class="v"><span class="num">${num(Object.values(all.totals).reduce((a, x) => a + x.net, 0), 0)}</span> <small>ر.س</small></div></div>
    </div>
    <p class="note mt">${esc(NOTES[src])}</p>
    <div class="card mt">${d.rows.length ? `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>التاريخ</th><th>الوصف</th><th>المشترك</th>${src === 'الطلبات الخاصة' ? '<th class="n">قيمة البيع</th><th class="n">العمولة</th><th class="n">النسبة</th>' : ''}<th class="n">قبل الضريبة</th><th class="n">الضريبة</th><th class="n">الإجمالي</th><th></th></tr></thead><tbody>
      ${d.rows.map(r => `<tr class="${r.reverses_id || r.status === 'ملغى' ? 'rev' : ''}"><td class="primary" data-l="التاريخ">${arDate(r.income_date)} ${statusBadge(r)}</td><td data-l="الوصف">${esc(r.description || '—')}</td>
        <td data-l="المشترك">${r.subscriber_id ? `<a href="/subscribers/${r.subscriber_id}">${esc(r.subscriber_name)}</a>` : '—'}</td>
        ${src === 'الطلبات الخاصة' ? `<td class="n" data-l="قيمة البيع">${money(r.deal_value)}</td><td class="n" data-l="العمولة">${money(r.commission)}</td><td class="n" data-l="النسبة">${r.share_pct ? `<span class="num">${num(r.share_pct)}</span>٪` : '—'}</td>` : ''}
        <td class="n" data-l="قبل الضريبة">${money(r.net_amount, 2)}</td><td class="n" data-l="الضريبة">${money(r.vat_amount, 2)}</td><td class="n" data-l="الإجمالي">${money(r.total_amount, 2)}</td>
        <td>${!r.reverses_id && r.status === 'قائم' && can('extra.write') ? `<button class="btn d sm" data-rev="${r.id}">${icon('undo')} إلغاء</button>` : esc(r.reversal_reason || '')}</td></tr>`).join('')}
      <tr class="total"><td class="primary">مجموع الشهر</td><td></td><td></td>${src === 'الطلبات الخاصة' ? '<td></td><td></td><td></td>' : ''}<td class="n" data-l="قبل الضريبة">${money(t.net, 2)}</td><td class="n" data-l="الضريبة">${money(t.vat, 2)}</td><td class="n" data-l="الإجمالي">${money(t.net + t.vat, 2)}</td><td></td></tr>
      </tbody></table></div>` : empty(`ما فيه دخل من ${src} في ${monthLabel(state.period)}.`, can('extra.write') ? '<button class="btn p" data-add>إضافة دخل</button>' : '')}</div>`;
  root.querySelectorAll('[data-src]').forEach(b => b.addEventListener('click', () => go(`/extra?source=${encodeURIComponent(b.dataset.src)}`)));
  root.querySelector('[data-add]')?.addEventListener('click', add);
  root.querySelectorAll('[data-rev]').forEach(b => b.addEventListener('click', () => confirmReverse('الدخل', async reason => {
    await api(`/api/extra/${b.dataset.rev}/reverse`, { method: 'POST', body: { reason } }); toast('تم تسجيل القيد العكسي'); rerender();
  })));
}

function openForm(src, done) {
  const special = src === 'الطلبات الخاصة';
  const svc = state.meta.svc_sources.includes(src);
  const today = state.me.today;
  const d = modal(`إضافة دخل: ${src}`, `<form novalidate>
    ${special ? `<div class="row2"><div class="fg"><label class="f" for="x-deal">قيمة البيع <small>(اختياري)</small></label><input class="inp" id="x-deal" name="deal_value" inputmode="decimal" dir="ltr"></div>
      <div class="fg"><label class="f" for="x-comm">العمولة المحصلة</label><input class="inp" id="x-comm" name="commission" inputmode="decimal" dir="ltr"></div></div>
      <div class="fg"><label class="f" for="x-share">نسبة حصة المنصة ٪</label><input class="inp" id="x-share" name="share_pct" inputmode="decimal" dir="ltr" value="20"></div>`
    : `<div class="fg"><label class="f" for="x-net">المبلغ قبل الضريبة</label><div class="inp-wrap"><input class="inp" id="x-net" name="net_amount" inputmode="decimal" dir="ltr" value="${svc ? '999' : ''}"><span class="suffix">ر.س</span></div></div>`}
    <div class="row2"><div class="fg"><label class="f" for="x-date">التاريخ</label><input class="inp" id="x-date" name="income_date" type="date" dir="ltr" value="${esc(today)}"></div>
      <div class="fg"><label class="f" for="x-method">طريقة الدفع</label><select class="inp" id="x-method" name="payment_method">${state.meta.methods.map(m => `<option>${esc(m)}</option>`).join('')}</select></div></div>
    <div class="fg"><label class="f" for="x-sub">رقم المشترك <small>(اختياري، مثل مقدم الخدمة)</small></label><input class="inp" id="x-sub" name="subscriber_id" inputmode="numeric" dir="ltr"></div>
    <div class="fg"><label class="f" for="x-ref">رقم العملية</label><input class="inp" id="x-ref" name="payment_ref" dir="ltr" maxlength="60"></div>
    <div class="fg"><label class="f" for="x-desc">الوصف</label><input class="inp" id="x-desc" name="description" maxlength="300"></div>
    <div class="sum"><div class="ln"><span>${icon('calc', 'ic calc-ic')}الضريبة ${num(state.meta.vat_rate * 100)}٪</span><b class="num" id="x-vat">—</b></div><div class="ln"><span>${icon('calc', 'ic calc-ic')}الإجمالي</span><b class="num" id="x-total">—</b></div></div>
  </form>`, { actions: [{ label: 'حفظ', cls: 'p', onClick: async dlg => {
    const b = formData(dlg.querySelector('form'));
    await api('/api/extra', { method: 'POST', body: { ...b, source: src, subscriber_id: b.subscriber_id || null } });
    toast('تم تسجيل الدخل'); done();
  } }, { label: 'إلغاء' }] });
  const recalc = () => {
    const f = formData(d.querySelector('form'));
    const net = special ? (Number(f.commission) || 0) * (Number(f.share_pct) || 0) / 100 : Number(f.net_amount) || 0;
    const vat = Math.round(net * state.meta.vat_rate * 100) / 100;
    d.querySelector('#x-vat').textContent = num(vat, 2); d.querySelector('#x-total').textContent = num(net + vat, 2);
  };
  d.querySelectorAll('input').forEach(i => i.addEventListener('input', recalc)); recalc();
}
