// الخطة مقابل الفعلي: استيراد الخطة من Excel + جدول بنفس شكل لوحة القيادة في الإكسل
import { api, esc, num, icon, toast, can, MONTHS, QUARTERS, arDateTime, modal, pct } from '../core.js';

export async function render({ root, query, go, rerender }) {
  const view = query.get('view') === 'monthly' ? 'monthly' : 'quarterly';
  const d = await api('/api/plan/compare?year=2027');
  const cellCls = (r, plan, actual) => {
    if (actual === null || actual === undefined || r.better === 'info') return '';
    if (r.better === 'lower') return actual <= plan ? 'cell-ok' : 'cell-bad';
    return actual >= plan ? 'cell-ok' : 'cell-bad';
  };
  const fmt = (r, v) => (v === null || v === undefined ? '<span class="note">—</span>' : `<span class="num">${num(v, r.count ? 0 : 0)}</span>`);
  const cols = view === 'quarterly' ? QUARTERS.map((q, i) => ({ label: q, plan: r => r.planQ[i], actual: r => r.actualQ[i] })) : MONTHS.map((m, i) => ({ label: m, plan: r => r.plan[i], actual: r => r.actual[i] }));
  const imp = d.last_import;
  root.innerHTML = `<div class="card"><div class="between">
      <div><b>الخطة المعتمدة 2027</b><div class="note">${imp ? `آخر استيراد: ${esc(imp.file_name || '')} · ${arDateTime(imp.imported_at)}` : 'ما انستوردت الخطة بعد'}</div></div>
      <div class="btns"><div class="seg"><button data-v="quarterly" class="${view === 'quarterly' ? 'on' : ''}">ربعي</button><button data-v="monthly" class="${view === 'monthly' ? 'on' : ''}">شهري</button></div>
      ${can('plan.import') ? `<label class="btn p">${icon('up')} استيراد الخطة من Excel<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="sr-only" id="plan-file"></label>` : ''}</div></div></div>
    <div class="card mt"><div class="card-h"><h3>المستهدف مقابل الفعلي (${view === 'quarterly' ? 'ربعي' : 'شهري'})</h3><small>المبالغ بالريال. الأخضر: الفعلي أفضل من المستهدف، والأحمر: أقل</small></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th rowspan="2">المؤشر</th>${cols.map(c => `<th colspan="2">${esc(c.label)}</th>`).join('')}<th colspan="2">السنة</th></tr>
        <tr>${cols.map(() => '<th class="n">مستهدف</th><th class="n">فعلي</th>').join('')}<th class="n">مستهدف</th><th class="n">فعلي</th></tr></thead><tbody>
        ${d.rows.map(r => `<tr><td><b>${esc(r.label)}</b></td>${cols.map(c => `<td class="n">${fmt(r, c.plan(r))}</td><td class="n ${cellCls(r, c.plan(r), c.actual(r))}">${fmt(r, c.actual(r))}</td>`).join('')}
          <td class="n">${fmt(r, r.planYear)}</td><td class="n ${r.sum ? cellCls(r, r.planYTD, r.actualYear) : ''}">${fmt(r, r.actualYear)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="note mt">مقارنة السنة تحسب المستهدف للأشهر اللي فيها فعلي فقط (مثل عمود «مخطط للأشهر المدخلة»). الإيراد المؤجل من اشتراكات 2027 لسنة 2028 حتى الآن: <b class="num">${num(d.deferred, 2)}</b> ر.س.</p></div>
    <div class="card mt team"><div class="card-h"><h3>تقدم الفريق مقابل أهداف التفعيل (خطة الربع الأول)</h3></div>
      ${d.team.length ? `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>الموظف</th><th>الفئة</th>${MONTHS.slice(0, 3).map(m => `<th class="n">${m}: هدف / فعلي</th>`).join('')}<th class="n">الإجمالي</th><th>الإنجاز</th></tr></thead><tbody>
        ${d.team.map(t => `<tr><td class="primary" data-l="الموظف">${esc(t.name)}</td><td data-l="الفئة">${esc(t.category)}</td>
          ${[0, 1, 2].map(i => `<td class="n" data-l="${MONTHS[i]}"><span class="num">${num(t.monthly_target[i])} / ${num(t.actual_monthly[i])}</span></td>`).join('')}
          <td class="n" data-l="الإجمالي"><span class="num">${num(t.actual)} / ${num(t.target)}</span></td>
          <td data-l="الإنجاز"><div class="prog"><i data-w="${t.pct}"></i></div>${pct(t.pct)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="note">ما فيه أهداف تفعيل مستوردة.</p>'}</div>`;

  root.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => go(`/plan?view=${b.dataset.v}`)));
  root.querySelector('#plan-file')?.addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const r = await api('/api/plan/import', { method: 'POST', raw: file, headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'X-File-Name': encodeURIComponent(file.name) } });
      const s = r.summary;
      modal('تم استيراد الخطة', `<dl class="kv"><dt>تحصيل الاشتراكات قبل الضريبة</dt><dd><span class="num">${num(s.collection_subs, 2)}</span> ر.س</dd>
        <dt>الإيرادات المعترف بها</dt><dd><span class="num">${num(s.revenue_recognized, 2)}</span> ر.س</dd><dt>المصروفات</dt><dd><span class="num">${num(s.expenses, 2)}</span> ر.س</dd>
        <dt>صافي الربح</dt><dd><span class="num">${num(s.net_profit, 2)}</span> ر.س</dd><dt>الاشتراكات المدفوعة</dt><dd><span class="num">${num(s.paid_subs)}</span></dd>
        <dt>الرصيد آخر السنة</dt><dd><span class="num">${num(s.cash_end, 2)}</span> ر.س</dd></dl><p class="note">الملف الأصلي ما تعدّل. الاستيراد انسجل في سجل التدقيق.</p>`, { actions: [{ label: 'تمام', cls: 'p', onClick: () => rerender() }] });
      toast('تم استيراد الخطة');
    } catch (ex) { toast(ex.message, { error: true }); }
    e.target.value = '';
  });
}
