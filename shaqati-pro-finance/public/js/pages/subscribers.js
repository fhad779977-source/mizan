// المشتركين ومسار التفعيل
import { api, state, esc, num, money, arDate, arDateTime, icon, toast, modal, empty, formData, can, statusBadge, showFormError, applySizes } from '../core.js';

const STAGES = ['تواصل', 'تحقق', 'مفعّل', 'مدفوع'];
const badge = s => `<span class="bd b-${esc(s)}">${esc(s)}</span>`;

export async function render(ctx) {
  const { root, query, setFab, go } = ctx;
  if (can('subscribers.write')) setFab({ label: 'مشترك جديد', href: '/subscribers/new' });
  if (query.get('renewals')) return renderRenewals(ctx);
  const view = query.get('view') || 'table';
  const meta = state.meta;
  const f = { q: query.get('q') || '', category: query.get('category') || '', stage: query.get('stage') || '', staff: query.get('staff') || '', district: query.get('district') || '', page: query.get('page') || '1' };
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
  if (view === 'kanban') qs.set('size', '200');
  const data = await api('/api/subscribers?' + qs);

  const opt = (list, cur, all) => `<option value="">${all}</option>` + list.map(v => { const [val, lab] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('');
  root.innerHTML = `
    <div class="card">
      <form class="filters" role="search">
        <input class="inp" name="q" value="${esc(f.q)}" placeholder="بحث بالاسم أو الجوال أو رقم فال" aria-label="بحث">
        <select class="inp" name="category" aria-label="الفئة">${opt(meta.categories, f.category, 'كل الفئات')}</select>
        <select class="inp" name="stage" aria-label="المرحلة">${opt(STAGES, f.stage, 'كل المراحل')}</select>
        <select class="inp" name="staff" aria-label="الموظف المسؤول">${opt(meta.staff.map(s => [s.id, s.name]), f.staff, 'كل الفريق')}</select>
        <select class="inp" name="district" aria-label="الحي">${opt(data.districts, f.district, 'كل الأحياء')}</select>
        <div class="seg" role="group" aria-label="طريقة العرض"><button type="button" data-view="table" class="${view === 'table' ? 'on' : ''}">${icon('list')} جدول</button><button type="button" data-view="kanban" class="${view === 'kanban' ? 'on' : ''}">${icon('grid')} لوحة المراحل</button></div>
      </form>
      <div class="between note"><span><span class="num">${num(data.total)}</span> مشترك</span>
        <span>${STAGES.map(s => `${s}: <span class="num">${num(data.stageCounts[s] || 0)}</span>`).join(' · ')}</span>
        <a href="/subscribers?renewals=1">${icon('clock')} التجديدات القريبة</a></div>
    </div>
    <div class="mt" id="list"></div>`;

  const form = root.querySelector('form');
  const apply = extra => { const o = { ...formData(form), view, ...extra }; const p = new URLSearchParams(Object.entries(o).filter(([k, v]) => v && !(k === 'view' && v === 'table'))); go('/subscribers' + (p.toString() ? '?' + p : '')); };
  form.addEventListener('submit', e => { e.preventDefault(); apply(); });
  form.querySelectorAll('select').forEach(s => s.addEventListener('change', () => apply()));
  let t; form.querySelector('[name=q]').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => apply(), 450); });
  root.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { const o = { ...formData(form), view: b.dataset.view }; const p = new URLSearchParams(Object.entries(o).filter(([k, v]) => v && !(k === 'view' && v === 'table'))); go('/subscribers' + (p.toString() ? '?' + p : '')); }));

  const list = root.querySelector('#list');
  if (!data.rows.length) { list.innerHTML = `<div class="card">${empty('ما فيه مشتركين بهذي الفلاتر.', can('subscribers.write') ? '<a class="btn p" href="/subscribers/new">إضافة مشترك</a>' : '')}</div>`; return; }

  if (view === 'kanban') {
    list.innerHTML = `<p class="note">اسحب البطاقة بين المراحل (على الجوال: اختر المرحلة من القائمة). «مدفوع» تتحدد تلقائيًا عند تسجيل اشتراك. يظهر أحدث ${num(data.rows.length)} مشترك.</p>
      <div class="kanban">${STAGES.map(s => `<div class="kcol" data-stage="${s}"><h4>${badge(s)}<span class="num">${num(data.stageCounts[s] || 0)}</span></h4>
        ${data.rows.filter(r => r.stage === s).map(r => `<div class="kcard" draggable="${s !== 'مدفوع' && can('subscribers.write')}" data-id="${r.id}">
          <a href="/subscribers/${r.id}"><b>${esc(r.name)}</b></a><small>${esc(r.category)} · ${esc(r.staff_name || 'بدون مسؤول')}${r.district ? ' · ' + esc(r.district) : ''}</small>
          ${s !== 'مدفوع' && can('subscribers.write') ? `<select class="inp" aria-label="نقل إلى مرحلة">${STAGES.filter(x => x !== 'مدفوع').map(x => `<option ${x === s ? 'selected' : ''}>${x}</option>`).join('')}</select>` : ''}
        </div>`).join('')}</div>`).join('')}</div>`;
    const move = async (id, stage, card) => {
      try { await api(`/api/subscribers/${id}/stage`, { method: 'POST', body: { stage } }); toast(`تم النقل إلى «${stage}»`); ctx.rerender(); }
      catch (e) { toast(e.message, { error: true }); card?.classList.remove('hidden'); }
    };
    list.querySelectorAll('.kcard[draggable=true]').forEach(c => {
      c.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', c.dataset.id); });
      c.querySelector('select')?.addEventListener('change', e => move(c.dataset.id, e.target.value, c));
    });
    list.querySelectorAll('.kcol').forEach(col => {
      col.addEventListener('dragover', e => { if (col.dataset.stage !== 'مدفوع') { e.preventDefault(); col.classList.add('drop'); } });
      col.addEventListener('dragleave', () => col.classList.remove('drop'));
      col.addEventListener('drop', e => { e.preventDefault(); col.classList.remove('drop'); const id = e.dataTransfer.getData('text/plain'); if (/^\d+$/.test(id)) move(id, col.dataset.stage); });
    });
    return;
  }

  const pages = Math.ceil(data.total / data.size);
  list.innerHTML = `<div class="card"><div class="tbl-wrap"><table class="tbl cards">
    <thead><tr><th>الاسم</th><th>الفئة</th><th>الجوال</th><th>رخصة فال</th><th>المسؤول</th><th>الحي</th><th>المرحلة</th><th>نهاية الاشتراك</th></tr></thead>
    <tbody>${data.rows.map(r => `<tr class="clickable" data-href="/subscribers/${r.id}">
      <td class="primary" data-l="الاسم"><a href="/subscribers/${r.id}">${esc(r.name)}</a></td><td data-l="الفئة">${esc(r.category)}</td>
      <td data-l="الجوال"><span class="num">${esc(r.phone || '—')}</span></td><td data-l="رخصة فال"><span class="num">${esc(r.fal_license || '—')}</span></td>
      <td data-l="المسؤول">${esc(r.staff_name || '—')}</td><td data-l="الحي">${esc(r.district || '—')}</td><td data-l="المرحلة">${badge(r.stage)}</td>
      <td data-l="نهاية الاشتراك">${r.sub_end ? (r.sub_end < state.me.today ? '<span class="bd b-منتهي">منتهي</span> ' : '') + arDate(r.sub_end) : '—'}</td></tr>`).join('')}</tbody></table></div>
    ${pages > 1 ? `<div class="between mt"><span class="note">صفحة <span class="num">${data.page}</span> من <span class="num">${pages}</span></span><div class="btns">
      ${data.page > 1 ? `<button class="btn s sm" data-page="${data.page - 1}">السابق</button>` : ''}${data.page < pages ? `<button class="btn s sm" data-page="${data.page + 1}">التالي</button>` : ''}</div></div>` : ''}</div>`;
  list.querySelectorAll('tr[data-href]').forEach(tr => tr.addEventListener('click', e => { if (!e.target.closest('a')) go(tr.dataset.href); }));
  list.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => apply({ page: b.dataset.page })));
}

async function renderRenewals({ root, setTitle }) {
  setTitle('التجديدات القريبة');
  const d = await api('/api/subscriptions/renewals');
  root.innerHTML = `<div class="card"><div class="card-h"><h3>اشتراكات تنتهي خلال ${d.days} يوم</h3><small>من ${arDate(d.today)}</small></div>
    ${d.rows.length ? `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>المشترك</th><th>الفئة</th><th>الجوال</th><th>الباقة</th><th>المسؤول</th><th>تاريخ الانتهاء</th></tr></thead><tbody>
    ${d.rows.map(r => `<tr><td class="primary" data-l="المشترك"><a href="/subscribers/${r.subscriber_id}">${esc(r.subscriber_name)}</a></td><td data-l="الفئة">${esc(r.category)}</td><td data-l="الجوال"><span class="num">${esc(r.phone || '—')}</span></td>
      <td data-l="الباقة">${esc(r.package_name)}</td><td data-l="المسؤول">${esc(r.staff_name || '—')}</td><td data-l="تاريخ الانتهاء"><span class="bd b-warn">${arDate(r.end_date)}</span></td></tr>`).join('')}
    </tbody></table></div>` : empty('ما فيه اشتراكات تنتهي قريب.')}</div><p class="mt"><a href="/subscribers">← كل المشتركين</a></p>`;
}

function subscriberForm(s = {}) {
  const meta = state.meta;
  return `<div class="grid g2">
    <div class="fg"><label class="f" for="sf-name">الاسم</label><input class="inp" id="sf-name" name="name" maxlength="120" required value="${esc(s.name || '')}"></div>
    <div class="fg"><label class="f" for="sf-cat">الفئة</label><select class="inp" id="sf-cat" name="category">${meta.categories.map(c => `<option ${s.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
    <div class="fg"><label class="f" for="sf-phone">الجوال <small>05xxxxxxxx</small></label><input class="inp" id="sf-phone" name="phone" inputmode="tel" dir="ltr" maxlength="13" value="${esc(s.phone || '')}"></div>
    <div class="fg"><label class="f" for="sf-fal">رقم رخصة فال</label><input class="inp" id="sf-fal" name="fal_license" inputmode="numeric" dir="ltr" maxlength="15" value="${esc(s.fal_license || '')}"></div>
    <div class="fg"><label class="f" for="sf-staff">مين جابه من الفريق</label><select class="inp" id="sf-staff" name="staff_id"><option value="">—</option>${meta.staff.map(x => `<option value="${x.id}" ${s.staff_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="f" for="sf-district">الحي</label><input class="inp" id="sf-district" name="district" maxlength="60" value="${esc(s.district || '')}"></div>
    ${s.id ? '' : `<div class="fg"><label class="f" for="sf-stage">المرحلة</label><select class="inp" id="sf-stage" name="stage">${STAGES.slice(0, 3).map(x => `<option>${x}</option>`).join('')}</select></div>`}
    <div class="fg"><label class="f" for="sf-notes">ملاحظات</label><textarea class="inp" id="sf-notes" name="notes" maxlength="1000">${esc(s.notes || '')}</textarea></div>
  </div>`;
}

export async function renderNew({ root, go }) {
  root.innerHTML = `<form class="card" novalidate>${subscriberForm()}<div class="errm form-error hidden" role="alert"></div>
    <div class="btns"><button class="btn p" type="submit">حفظ المشترك</button><a class="btn s" href="/subscribers">إلغاء</a></div></form>`;
  const form = root.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const b = formData(form);
    try {
      const r = await api('/api/subscribers', { method: 'POST', body: { ...b, staff_id: b.staff_id || null } });
      toast('تم حفظ المشترك'); go(`/subscribers/${r.id}`);
    } catch (ex) { const el = form.querySelector('.form-error'); el.textContent = ex.message; el.classList.remove('hidden'); }
  });
}

export async function renderDetail({ root, params, setTitle, setFab, rerender }) {
  const d = await api(`/api/subscribers/${params[0]}`);
  const s = d.subscriber;
  setTitle(s.name);
  const finance = can('subscriptions.read');
  if (can('subscriptions.write') && s.category !== 'مقدم خدمة') setFab({ label: 'تسجيل اشتراك', href: `/subscriptions/new?subscriber=${s.id}` });
  root.innerHTML = `<div class="grid g-main">
    <div class="stack">
      <div class="card"><div class="card-h"><h3>بيانات المشترك</h3><div class="btns">${badge(s.stage)}${can('subscribers.write') ? `<button class="btn s sm" data-edit>تعديل</button>` : ''}</div></div>
        <dl class="kv"><dt>الفئة</dt><dd>${esc(s.category)}</dd><dt>الجوال</dt><dd><span class="num">${esc(s.phone || '—')}</span></dd><dt>رخصة فال</dt><dd><span class="num">${esc(s.fal_license || '—')}</span></dd>
          <dt>المسؤول</dt><dd>${esc(s.staff_name || '—')}</dd><dt>الحي</dt><dd>${esc(s.district || '—')}</dd><dt>تاريخ الإضافة</dt><dd>${arDate(s.created_at)}</dd>${s.activated_at ? `<dt>تاريخ التفعيل</dt><dd>${arDate(s.activated_at)}</dd>` : ''}
          ${s.notes ? `<dt>ملاحظات</dt><dd>${esc(s.notes)}</dd>` : ''}</dl>
        ${can('subscribers.write') && s.stage !== 'مدفوع' ? `<div class="row mt"><label class="f" for="mv-stage">نقل المرحلة</label><select class="inp" id="mv-stage">${STAGES.filter(x => x !== 'مدفوع').map(x => `<option ${x === s.stage ? 'selected' : ''}>${x}</option>`).join('')}</select></div>` : ''}
        ${can('subscriptions.write') && s.category !== 'مقدم خدمة' ? `<a class="btn p mt" href="/subscriptions/new?subscriber=${s.id}">تسجيل اشتراك</a>` : ''}
        ${can('reports') ? ` <a class="btn s mt" href="/api/reports/statement?subscriber=${s.id}&format=xlsx" download>${icon('down')} كشف المشترك</a>` : ''}
      </div>
      <div class="card"><div class="card-h"><h3>الاشتراكات</h3></div>
        ${d.subscriptions.length ? `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>الباقة</th><th>تاريخ الدفع</th><th>الانتهاء</th>${finance ? '<th class="n">قبل الضريبة</th><th class="n">الإجمالي</th>' : ''}<th>الحالة</th></tr></thead><tbody>
          ${d.subscriptions.map(r => `<tr class="${r.reverses_id || r.status === 'ملغى' ? 'rev' : ''}"><td class="primary" data-l="الباقة">${esc(r.package_name)}</td><td data-l="تاريخ الدفع">${arDate(r.payment_date)}</td><td data-l="الانتهاء">${arDate(r.end_date)}</td>
            ${finance ? `<td class="n" data-l="قبل الضريبة">${money(r.net_amount, 2)}</td><td class="n" data-l="الإجمالي">${money(r.total_amount, 2)}</td>` : ''}
            <td data-l="الحالة">${statusBadge(r) || (r.end_date < state.me.today ? '<span class="bd b-منتهي">منتهي</span>' : '<span class="bd b-ok">قائم</span>')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">ما فيه اشتراكات.</p>'}
      </div>
      ${finance && d.extra_income.length ? `<div class="card"><div class="card-h"><h3>المدفوعات الأخرى</h3></div><table class="tbl cards"><thead><tr><th>المصدر</th><th>التاريخ</th><th class="n">الإجمالي</th></tr></thead><tbody>
        ${d.extra_income.map(r => `<tr><td class="primary" data-l="المصدر">${esc(r.source)} ${statusBadge(r)}</td><td data-l="التاريخ">${arDate(r.income_date)}</td><td class="n" data-l="الإجمالي">${money(r.total_amount, 2)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>
    <div class="stack">
      <div class="card"><div class="card-h"><h3>سجل التواصل</h3>${can('subscribers.write') ? '<button class="btn s sm" data-contact>إضافة</button>' : ''}</div>
        ${d.contacts.length ? d.contacts.map(c => `<div class="att"><div class="it"><span class="dot warning">${icon('clock')}</span><span><b>${esc(c.channel)} · ${esc(c.by_name || '')}</b><small>${arDateTime(c.at)}</small><br>${esc(c.note)}</span></div></div>`).join('') : '<p class="note">ما فيه تواصل مسجل.</p>'}
      </div>
      <div class="card"><div class="card-h"><h3>المراحل</h3></div>
        ${d.history.map(h => `<div class="between note"><span>${badge(h.to_stage)}</span><span>${arDateTime(h.at)}${h.by_name ? ' · ' + esc(h.by_name) : ''}</span></div>`).join('')}
      </div>
    </div></div>`;
  applySizes(root);
  root.querySelector('#mv-stage')?.addEventListener('change', async e => {
    try { await api(`/api/subscribers/${s.id}/stage`, { method: 'POST', body: { stage: e.target.value } }); toast(`تم النقل إلى «${e.target.value}»`); rerender(); }
    catch (ex) { toast(ex.message, { error: true }); }
  });
  root.querySelector('[data-edit]')?.addEventListener('click', () => modal('تعديل المشترك', `<form novalidate>${subscriberForm(s)}</form>`, { actions: [{ label: 'حفظ', cls: 'p', onClick: async dlg => {
    const b = formData(dlg.querySelector('form'));
    await api(`/api/subscribers/${s.id}`, { method: 'PATCH', body: { ...b, staff_id: b.staff_id || null } });
    toast('تم حفظ التعديل'); rerender();
  } }, { label: 'إلغاء' }] }));
  root.querySelector('[data-contact]')?.addEventListener('click', () => modal('تسجيل تواصل', `<form novalidate>
    <div class="fg"><label class="f" for="ct-ch">طريقة التواصل</label><select class="inp" id="ct-ch" name="channel">${['اتصال', 'واتساب', 'زيارة', 'اجتماع', 'إيميل', 'أخرى'].map(x => `<option>${x}</option>`).join('')}</select></div>
    <div class="fg"><label class="f" for="ct-note">الملاحظة</label><textarea class="inp" id="ct-note" name="note" maxlength="1000"></textarea></div></form>`,
  { actions: [{ label: 'حفظ', cls: 'p', onClick: async dlg => { await api(`/api/subscribers/${s.id}/contacts`, { method: 'POST', body: formData(dlg.querySelector('form')) }); toast('تم تسجيل التواصل'); rerender(); } }, { label: 'إلغاء' }] }));
}
export { showFormError };
