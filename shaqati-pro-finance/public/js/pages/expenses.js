// المصاريف: حسب الشهر، مجمّعة حسب البند مقابل الميزانية، مع رفع الإيصال من الكاميرا
import { api, state, esc, num, money, arDate, icon, toast, modal, empty, formData, can, statusBadge, confirmReverse, monthLabel, applySizes } from '../core.js';

export async function render({ root, query, setFab, rerender }) {
  const d = await api(`/api/expenses?period=${state.period}`);
  const missingOnly = query.get('missing') === '1';
  const add = () => openForm(d.groups, rerender);
  if (can('expenses.write')) setFab({ label: 'إضافة مصروف', onClick: add });
  const groups = d.groups.filter(g => g.items.length || g.budget > 0).map(g => ({ ...g, items: missingOnly ? g.items.filter(i => !i.has_receipt && !i.reverses_id) : g.items })).filter(g => !missingOnly || g.items.length);
  const pctOf = (a, b) => (b ? Math.round((a / b) * 100) : a ? 100 : 0);
  root.innerHTML = `<div class="grid kpis">
      <div class="card kpi"><div class="l">مصاريف ${esc(monthLabel(state.period))}</div><div class="v"><span class="num">${num(d.total, 0)}</span> <small>ر.س</small></div>
        <div class="c">الميزانية <span class="num">${num(d.budget, 0)}</span> ر.س · <b class="${d.total > d.budget ? 'dg' : 'ok'}">${num(pctOf(d.total, d.budget))}٪</b></div><div class="prog ${d.total > d.budget ? 'danger' : ''}"><i data-w="${pctOf(d.total, d.budget)}"></i></div></div>
      <div class="card kpi"><div class="l">بدون إيصال</div><div class="v num">${num(d.groups.reduce((a, g) => a + g.items.filter(i => !i.has_receipt && !i.reverses_id && i.amount > 0).length, 0))}</div><div class="c"><a href="/expenses?missing=${missingOnly ? '0' : '1'}">${missingOnly ? 'عرض الكل' : 'عرض بدون إيصال فقط'}</a></div></div>
    </div>
    <p class="note mt">المصاريف الثابتة الشهرية (الرواتب، مخصص رعد، المحاسبة، موردو المنصة) تنضاف تلقائيًا أول كل شهر وتظهر بعلامة «متكرر». الحذف ممنوع، والغلط يُلغى بقيد عكسي.</p>
    <div class="stack mt">${groups.length ? groups.map(g => `<div class="card">
      <div class="card-h"><h3>${esc(g.name)} ${g.is_salary ? '<span class="bd b-grey">رواتب: المدير والمحاسب فقط</span>' : ''}</h3>
        <small>${money(g.spent, 2)} من ميزانية ${money(g.budget, 0)} ${g.over ? '<span class="bd b-bad">فوق الميزانية</span>' : ''}</small></div>
      <div class="prog ${g.over ? 'danger' : ''}"><i data-w="${pctOf(g.spent, g.budget)}"></i></div>
      ${g.items.length ? `<div class="tbl-wrap mt"><table class="tbl cards"><thead><tr><th>التاريخ</th><th>الوصف</th><th>المورد</th><th class="n">المبلغ</th><th>الإيصال</th><th></th></tr></thead><tbody>
        ${g.items.map(i => `<tr class="${i.reverses_id || i.status === 'ملغى' ? 'rev' : ''}"><td class="primary" data-l="التاريخ">${arDate(i.expense_date)} ${i.is_recurring ? '<span class="bd b-fixed">متكرر</span>' : ''} ${statusBadge(i)}</td>
          <td data-l="الوصف">${esc(i.description || '—')}</td><td data-l="المورد">${esc(i.vendor || '—')}</td><td class="n" data-l="المبلغ">${money(i.amount, 2)}</td>
          <td data-l="الإيصال">${i.reverses_id ? '—' : i.has_receipt ? `<a href="/api/expenses/${i.id}/receipt" target="_blank" rel="noopener">${icon('eye')} عرض</a>` : `<span class="bd b-warn">بدون إيصال</span>`}
            ${!i.reverses_id && i.status === 'قائم' && can('expenses.write') ? ` <label class="btn s sm">${icon('cam')} ${i.has_receipt ? 'استبدال' : 'رفع'}<input type="file" accept="image/*,application/pdf" capture="environment" class="sr-only" data-up="${i.id}"></label>` : ''}</td>
          <td>${!i.reverses_id && i.status === 'قائم' && can('expenses.write') ? `<button class="btn d sm" data-rev="${i.id}">${icon('undo')} إلغاء</button>` : esc(i.reversal_reason || '')}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="note">ما فيه مصاريف على هذا البند هالشهر.</p>'}</div>`).join('')
    : `<div class="card">${empty(`ما فيه مصاريف في ${monthLabel(state.period)}.`, can('expenses.write') ? '<button class="btn p" data-add>إضافة مصروف</button>' : '')}</div>`}</div>`;
  applySizes(root);
  root.querySelector('[data-add]')?.addEventListener('click', add);
  root.querySelectorAll('[data-up]').forEach(inp => inp.addEventListener('change', async () => {
    const file = inp.files[0]; if (!file) return;
    try { await uploadReceipt(inp.dataset.up, file); toast('تم رفع الإيصال'); rerender(); } catch (e) { toast(e.message, { error: true }); }
  }));
  root.querySelectorAll('[data-rev]').forEach(b => b.addEventListener('click', () => confirmReverse('المصروف', async reason => {
    await api(`/api/expenses/${b.dataset.rev}/reverse`, { method: 'POST', body: { reason } }); toast('تم تسجيل القيد العكسي'); rerender();
  })));
}

async function uploadReceipt(id, file) {
  if (file.size > 8 * 1024 * 1024) throw new Error('حجم الإيصال أكبر من 8 ميجا');
  return api(`/api/expenses/${id}/receipt`, { method: 'POST', raw: file, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) } });
}

function openForm(groups, done) {
  const today = state.me.today;
  const d = modal('إضافة مصروف', `<form novalidate>
    <div class="fg"><label class="f" for="e-cat">البند</label><select class="inp" id="e-cat" name="category_id">${state.meta.expense_categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    <div class="row2"><div class="fg"><label class="f" for="e-amt">المبلغ</label><div class="inp-wrap"><input class="inp" id="e-amt" name="amount" inputmode="decimal" dir="ltr"><span class="suffix">ر.س</span></div></div>
      <div class="fg"><label class="f" for="e-date">التاريخ</label><input class="inp" id="e-date" name="expense_date" type="date" dir="ltr" value="${esc(today)}"></div></div>
    <div class="fg"><label class="f" for="e-vendor">المورد</label><input class="inp" id="e-vendor" name="vendor" maxlength="120"></div>
    <div class="fg"><label class="f" for="e-desc">الوصف</label><input class="inp" id="e-desc" name="description" maxlength="300"></div>
    <div class="fg"><label class="f" for="e-file">صورة الإيصال <small>(تقدر تصوّرها بالكاميرا مباشرة)</small></label><input class="inp" id="e-file" type="file" accept="image/*,application/pdf" capture="environment"></div>
  </form>`, { actions: [{ label: 'حفظ المصروف', cls: 'p', onClick: async dlg => {
    const form = dlg.querySelector('form');
    const row = await api('/api/expenses', { method: 'POST', body: formData(form) });
    const file = form.querySelector('#e-file').files[0];
    if (file) { try { await uploadReceipt(row.id, file); } catch (e) { toast('انحفظ المصروف، لكن رفع الإيصال فشل: ' + e.message, { error: true }); done(); return; } }
    toast('تم تسجيل المصروف'); done();
  } }, { label: 'إلغاء' }] });
  void groups; void d;
}
