// المستخدمين والصلاحيات
import { api, state, esc, toast, modal, formData, arDateTime } from '../core.js';

const ROLE_HELP = {
  ceo: 'كل الشاشات', partner: 'كل الشاشات', accountant: 'المالية كلها ما عدا المستخدمين والإعدادات',
  pr_cs: 'الرئيسية بدون المبالغ، والمشتركين ومسار التفعيل', data_entry: 'المشتركين فقط'
};

export async function render({ root, setFab, rerender }) {
  const d = await api('/api/users');
  const form = (u = {}) => `<form novalidate>
    <div class="fg"><label class="f" for="u-name">الاسم</label><input class="inp" id="u-name" name="name" value="${esc(u.name || '')}" maxlength="80"></div>
    ${u.id ? '' : `<div class="row2"><div class="fg"><label class="f" for="u-email">الإيميل</label><input class="inp" id="u-email" name="email" dir="ltr"></div><div class="fg"><label class="f" for="u-phone">الجوال</label><input class="inp" id="u-phone" name="phone" dir="ltr"></div></div>`}
    <div class="fg"><label class="f" for="u-role">الدور</label><select class="inp" id="u-role" name="role">${Object.entries(d.roles).map(([k, v]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${esc(v)} — ${esc(ROLE_HELP[k])}</option>`).join('')}</select></div>
    <div class="fg"><label class="f" for="u-staff">مرتبط بموظف من الفريق</label><select class="inp" id="u-staff" name="staff_id"><option value="">—</option>${state.meta.staff.map(s => `<option value="${s.id}" ${u.staff_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="f" for="u-pw">${u.id ? 'كلمة سر جديدة <small>(اتركها فاضية إذا ما تبي تغيّرها)</small>' : 'كلمة سر مؤقتة <small>(10 أحرف على الأقل، يغيّرها المستخدم أول دخول)</small>'}</label><input class="inp" id="u-pw" name="password" type="password" autocomplete="new-password" dir="ltr"></div>
    ${u.id ? `<label class="row"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> الحساب مفعّل</label>` : ''}</form>`;
  const add = () => modal('مستخدم جديد', form(), { actions: [{ label: 'إضافة', cls: 'p', onClick: async dlg => {
    const b = formData(dlg.querySelector('form'));
    await api('/api/users', { method: 'POST', body: { ...b, staff_id: b.staff_id || null } }); toast('تمت إضافة المستخدم'); rerender();
  } }, { label: 'إلغاء' }] });
  setFab({ label: 'مستخدم جديد', onClick: add });
  root.innerHTML = `<div class="card"><div class="card-h"><h3>المستخدمين</h3><button class="btn p sm" data-add>مستخدم جديد</button></div>
    <div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>الاسم</th><th>الدخول</th><th>الدور</th><th>الصلاحيات</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${d.rows.map(u => `<tr><td class="primary" data-l="الاسم">${esc(u.name)}${u.staff_name ? `<br><small class="note">${esc(u.staff_name)}</small>` : ''}</td><td data-l="الدخول"><span class="num">${esc(u.email || u.phone || '')}</span></td>
      <td data-l="الدور">${esc(u.role_label)}</td><td data-l="الصلاحيات"><small class="note">${esc(ROLE_HELP[u.role])}</small></td>
      <td data-l="الحالة">${u.active ? '<span class="bd b-ok">مفعّل</span>' : '<span class="bd b-bad">معطّل</span>'}${u.locked_until ? ' <span class="bd b-warn">مقفل مؤقتًا</span>' : ''}${u.must_change_pw ? ' <span class="bd b-grey">يغيّر كلمة السر</span>' : ''}</td>
      <td><button class="btn s sm" data-edit="${u.id}">تعديل</button></td></tr>`).join('')}</tbody></table></div>
    <p class="note mt">الرواتب ومخصص رعد ما يشوفها إلا المدير التنفيذي والشريك والمحاسب. الحذف ممنوع: عطّل الحساب بدل حذفه.</p></div>`;
  root.querySelector('[data-add]').addEventListener('click', add);
  root.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const u = d.rows.find(x => String(x.id) === b.dataset.edit);
    modal(`تعديل: ${u.name}`, form(u), { actions: [{ label: 'حفظ', cls: 'p', onClick: async dlg => {
      const f = formData(dlg.querySelector('form'));
      const body = { name: f.name, role: f.role, staff_id: f.staff_id || null, active: f.active };
      if (f.password) body.password = f.password;
      await api(`/api/users/${u.id}`, { method: 'PATCH', body }); toast('تم حفظ التعديل'); rerender();
    } }, { label: 'إلغاء' }] });
  }));
  void arDateTime;
}
