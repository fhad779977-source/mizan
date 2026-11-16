// سجل التدقيق: مين ومتى ووش تغيّر (قبل وبعد بلونين)
import { api, esc, num, arDateTime, empty } from '../core.js';

const ENT = { subscribers: 'المشتركين', subscriptions: 'الاشتراكات', extra_income: 'الدخل الإضافي', expenses: 'المصاريف', gateway_months: 'البوابة والبنك', users: 'المستخدمين', packages: 'الباقات', expense_categories: 'بنود المصاريف', settings: 'الإعدادات', staff_targets: 'أهداف الفريق', plan_monthly: 'الخطة', backups: 'النسخ الاحتياطي', contact_log: 'سجل التواصل', reports: 'التقارير', seed: 'بيانات تجريبية' };

export async function render({ root, query, go }) {
  const entity = query.get('entity') || '', page = Number(query.get('page')) || 1;
  const d = await api(`/api/audit?page=${page}${entity ? '&entity=' + encodeURIComponent(entity) : ''}`);
  const val = v => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  root.innerHTML = `<div class="card"><div class="filters"><select class="inp" id="au-ent" aria-label="القسم"><option value="">كل الأقسام</option>${Object.entries(ENT).map(([k, v]) => `<option value="${k}" ${k === entity ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <span class="note"><span class="num">${num(d.total)}</span> قيد · السجل لا يُعدّل ولا يُحذف</span></div>
    <div class="audit">${d.rows.length ? d.rows.map(r => {
      const keys = [...new Set([...Object.keys(r.before || {}), ...Object.keys(r.after || {})])].slice(0, 30);
      return `<div class="ent"><div class="meta"><b>${esc(r.user_name || 'النظام')}</b><span>${esc(r.action)}</span><span>·</span><span>${esc(ENT[r.entity] || r.entity)}${r.entity_id ? ' #' + esc(r.entity_id) : ''}</span><span class="right">${arDateTime(r.at)}</span></div>
        ${keys.length ? `<div class="chg">${keys.map(k => `<span class="k">${esc(k)}</span><span class="${r.before ? 'b' : 'k'}">${r.before ? esc(val(r.before[k])) : '—'}</span><span class="a">${r.after ? esc(val(r.after[k])) : '—'}</span>`).join('')}</div>` : ''}</div>`;
    }).join('') : empty('ما فيه قيود.')}</div>
    <div class="btns mt">${page > 1 ? `<button class="btn s sm" data-p="${page - 1}">الأحدث</button>` : ''}${page * 100 < d.total ? `<button class="btn s sm" data-p="${page + 1}">الأقدم</button>` : ''}</div></div>`;
  root.querySelector('#au-ent').addEventListener('change', e => go(`/audit${e.target.value ? '?entity=' + e.target.value : ''}`));
  root.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => go(`/audit?page=${b.dataset.p}${entity ? '&entity=' + entity : ''}`)));
}
