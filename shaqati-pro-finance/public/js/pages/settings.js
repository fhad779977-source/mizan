// الإعدادات: الباقات والأسعار، بنود المصاريف وميزانياتها، أهداف الفريق، عام، النسخ الاحتياطي
import { api, state, esc, num, money, toast, modal, formData, arDateTime, icon, MONTHS } from '../core.js';

export async function render({ root, query, go, rerender }) {
  const tab = query.get('tab') || 'packages';
  const d = await api('/api/settings');
  const TABS = { packages: 'الباقات والأسعار', categories: 'بنود المصاريف', targets: 'أهداف الفريق', general: 'عام', backups: 'النسخ الاحتياطي' };
  let body = '';
  if (tab === 'packages') {
    body = `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>الباقة</th><th>الفئة</th><th class="n">المدة</th><th class="n">السعر ق.ض</th><th>حالة السعر</th><th>متاحة</th><th></th></tr></thead><tbody>
      ${d.packages.map(p => `<tr><td class="primary" data-l="الباقة">${esc(p.name)}</td><td data-l="الفئة">${esc(p.category_group)}</td><td class="n" data-l="المدة"><span class="num">${p.duration_months}</span> شهر</td>
        <td class="n" data-l="السعر">${p.price == null ? 'بانتظار التسعير' : money(p.price)}</td><td data-l="حالة السعر">${esc(p.price_status)}</td><td data-l="متاحة">${p.active ? 'نعم' : 'لا'}</td>
        <td><button class="btn s sm" data-pk="${p.id}">تعديل</button></td></tr>`).join('')}</tbody></table></div>
      <p class="note mt">الأسعار من جدول الباقات في «خطة الربع الأول 2027»، وسعر الشركات (1,999) من «المدخلات». تعديل السعر ما يغيّر الاشتراكات المسجلة.</p>`;
  } else if (tab === 'categories') {
    body = `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>البند</th><th class="n">الميزانية الشهرية</th><th>ثابت شهري</th><th class="n">المبلغ الثابت</th><th>يبدأ من</th><th></th></tr></thead><tbody>
      ${d.expense_categories.map(c => `<tr><td class="primary" data-l="البند">${esc(c.name)}${c.is_salary ? ' <span class="bd b-grey">رواتب</span>' : ''}</td><td class="n" data-l="الميزانية">${money(c.monthly_budget)}</td>
        <td data-l="ثابت">${c.is_fixed ? '<span class="bd b-fixed">متكرر</span>' : '—'}</td><td class="n" data-l="المبلغ الثابت">${c.is_fixed ? money(c.fixed_amount) : '—'}</td><td data-l="يبدأ من">${esc(c.fixed_start || '—')}</td>
        <td><button class="btn s sm" data-cat="${c.id}">تعديل</button></td></tr>`).join('')}</tbody></table></div>
      <p class="note mt">ميزانية البنود المرتبطة بالخطة (الرواتب، مخصص رعد، المحاسبة، المنصة، التسويق، المطوّر) تُقرأ من الخطة المستوردة شهريًا. البنود «بانتظار التأكيد» تستخدم الميزانية هنا.</p>`;
  } else if (tab === 'targets') {
    const keys = [...new Set(d.staff_targets.map(t => `${t.staff_id}|${t.category}|${t.year}`))];
    body = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الموظف</th><th>الفئة</th><th>السنة</th>${MONTHS.slice(0, 3).map(m => `<th class="n">${m}</th>`).join('')}</tr></thead><tbody>
      ${keys.map(k => { const [sid, cat, y] = k.split('|'); const rows = d.staff_targets.filter(t => `${t.staff_id}|${t.category}|${t.year}` === k);
        return `<tr><td>${esc(rows[0].staff_name)}</td><td>${esc(cat)}</td><td><span class="num">${y}</span></td>${[1, 2, 3].map(m => { const t = rows.find(r => r.month === m); return `<td class="n"><input class="inp" data-t="${sid}|${esc(cat)}|${y}|${m}" value="${t ? t.target : 0}" inputmode="numeric" dir="ltr" aria-label="هدف ${MONTHS[m - 1]}"></td>`; }).join('')}</tr>`; }).join('')}
      </tbody></table></div><p class="note mt">الأهداف من «خطة الربع الأول 2027» (حسابات مفعّلة). المسؤول: أول اسم في خانة «المسؤول» بالخطة. التعديل يُحفظ عند الخروج من الخانة.</p>
      <form class="row mt" id="t-add"><select class="inp" name="staff_id">${d.staff.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
        <select class="inp" name="category">${state.meta.categories.map(c => `<option>${c}</option>`).join('')}</select>
        <select class="inp" name="month">${MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select><input class="inp" name="target" inputmode="numeric" placeholder="الهدف" dir="ltr"><button class="btn s">إضافة هدف</button></form>`;
  } else if (tab === 'general') {
    const s = d.settings;
    body = `<form id="gen" novalidate><div class="grid g2">
      <div class="fg"><label class="f" for="g-ren">أيام تنبيه التجديد قبل الانتهاء</label><input class="inp" id="g-ren" name="renewal_days" value="${esc(s.renewal_days || 30)}" inputmode="numeric" dir="ltr"></div>
      <div class="fg"><label class="f" for="g-raad">تصنيف مخصص رعد</label><select class="inp" id="g-raad" name="raad_classification">${['مصروف رواتب', 'مسحوبات مالك'].map(x => `<option ${s.raad_classification === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="fg"><label class="f" for="g-open">ضريبة مستحقة للهيئة في 1 يناير 2027</label><input class="inp" id="g-open" name="opening_vat_payable" value="${num(Number(s.opening_vat_payable || 0) / 100, 2).replace(/,/g, '')}" inputmode="decimal" dir="ltr"></div>
    </div><dl class="kv"><dt>نسبة الضريبة</dt><dd><span class="num">${num(Number(s.vat_rate) * 100)}</span>٪ (من الخطة)</dd><dt>هدف التحصيل</dt><dd>${money(Number(s.million_target) / 100)}</dd><dt>سيناريو التشغيل</dt><dd>${esc(s.opex_scenario)}</dd><dt>دورية الإقرار</dt><dd>${esc(s.vat_filing)}</dd></dl>
    <button class="btn p mt">حفظ</button></form>`;
  } else {
    const b = await api('/api/backups');
    body = `<div class="between"><p class="note">نسخة احتياطية تلقائية كل يوم الساعة 2 الفجر (بتوقيت الرياض)، تُحفظ في التخزين المحلي. كلمات السر ما تنحفظ في النسخة.</p><button class="btn p" data-bk>${icon('save')} نسخة الآن</button></div>
      <table class="tbl cards mt"><thead><tr><th>التاريخ</th><th>النوع</th><th class="n">الحجم</th><th></th></tr></thead><tbody>
      ${b.rows.map(r => `<tr><td class="primary" data-l="التاريخ">${arDateTime(r.created_at)}</td><td data-l="النوع">${esc(r.kind)}</td><td class="n" data-l="الحجم"><span class="num">${num(r.bytes / 1024, 0)}</span> ك.ب</td><td><a class="btn s sm" href="/api/backups/${r.id}" download>${icon('down')} تنزيل</a></td></tr>`).join('') || '<tr><td class="note">ما فيه نسخ بعد</td></tr>'}</tbody></table>`;
  }
  root.innerHTML = `<div class="tabs" role="tablist">${Object.entries(TABS).map(([k, v]) => `<button class="${k === tab ? 'on' : ''}" data-tab="${k}">${v}</button>`).join('')}</div><div class="card">${body}</div>`;
  root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go(`/settings?tab=${b.dataset.tab}`)));

  root.querySelectorAll('[data-pk]').forEach(b => b.addEventListener('click', () => {
    const p = d.packages.find(x => String(x.id) === b.dataset.pk);
    modal(`تعديل: ${p.name}`, `<form novalidate><div class="fg"><label class="f" for="p-price">السعر قبل الضريبة</label><input class="inp" id="p-price" name="price" value="${p.price ?? ''}" inputmode="decimal" dir="ltr"></div>
      <div class="fg"><label class="f" for="p-st">حالة السعر</label><input class="inp" id="p-st" name="price_status" value="${esc(p.price_status)}" maxlength="40"></div>
      <label class="row"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> متاحة للتسجيل</label></form>`, { actions: [{ label: 'حفظ', cls: 'p', onClick: async dlg => {
      await api(`/api/settings/packages/${p.id}`, { method: 'PUT', body: formData(dlg.querySelector('form')) }); toast('تم حفظ الباقة'); state.meta = null; rerender();
    } }, { label: 'إلغاء' }] });
  }));
  root.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => {
    const c = d.expense_categories.find(x => String(x.id) === b.dataset.cat);
    modal(`تعديل: ${c.name}`, `<form novalidate><div class="fg"><label class="f" for="c-b">الميزانية الشهرية</label><input class="inp" id="c-b" name="monthly_budget" value="${c.monthly_budget}" inputmode="decimal" dir="ltr"></div>
      <label class="row"><input type="checkbox" name="is_fixed" ${c.is_fixed ? 'checked' : ''}> مصروف ثابت شهري (يضاف تلقائيًا)</label>
      <div class="row2 mt"><div class="fg"><label class="f" for="c-f">المبلغ الثابت</label><input class="inp" id="c-f" name="fixed_amount" value="${c.fixed_amount}" inputmode="decimal" dir="ltr"></div>
      <div class="fg"><label class="f" for="c-s">يبدأ من (YYYY-MM)</label><input class="inp" id="c-s" name="fixed_start" value="${esc(c.fixed_start || '')}" dir="ltr"></div></div></form>`, { actions: [{ label: 'حفظ', cls: 'p', onClick: async dlg => {
      await api(`/api/settings/categories/${c.id}`, { method: 'PUT', body: formData(dlg.querySelector('form')) }); toast('تم حفظ البند'); state.meta = null; rerender();
    } }, { label: 'إلغاء' }] });
  }));
  root.querySelectorAll('[data-t]').forEach(inp => inp.addEventListener('change', async () => {
    const [staff_id, category, year, month] = inp.dataset.t.split('|');
    try { await api('/api/settings/targets', { method: 'PUT', body: { staff_id, category, year, month, target: inp.value } }); toast('تم حفظ الهدف'); } catch (e) { toast(e.message, { error: true }); }
  }));
  root.querySelector('#t-add')?.addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('/api/settings/targets', { method: 'PUT', body: { ...formData(e.target), year: 2027 } }); toast('تمت إضافة الهدف'); rerender(); } catch (ex) { toast(ex.message, { error: true }); }
  });
  root.querySelector('#gen')?.addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('/api/settings/general', { method: 'PUT', body: formData(e.target) }); toast('تم حفظ الإعدادات'); state.meta = null; rerender(); } catch (ex) { toast(ex.message, { error: true }); }
  });
  root.querySelector('[data-bk]')?.addEventListener('click', async () => {
    try { await api('/api/backups', { method: 'POST', body: {} }); toast('تم أخذ نسخة احتياطية'); rerender(); } catch (e) { toast(e.message, { error: true }); }
  });
}
