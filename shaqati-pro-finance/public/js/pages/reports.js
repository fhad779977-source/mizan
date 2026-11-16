// التقارير: بطاقة لكل تقرير، مع عرض وتنزيل Excel
import { api, state, esc, num, money, icon, modal, monthLabel, QUARTERS, arDate, toast } from '../core.js';

export async function render({ root }) {
  const p = state.period, year = p.slice(0, 4), q = Math.floor((Number(p.slice(5, 7)) - 1) / 3) + 1;
  const cards = [
    { title: 'التقرير الشهري', sub: monthLabel(p), view: () => showPeriod(`/api/reports/period?kind=monthly&period=${p}`), xlsx: `/api/reports/period.xlsx?kind=monthly&period=${p}` },
    { title: 'التقرير الربعي', sub: `${QUARTERS[q - 1]} ${year}`, view: () => showPeriod(`/api/reports/period?kind=quarterly&year=${year}&q=${q}`), xlsx: `/api/reports/period.xlsx?kind=quarterly&year=${year}&q=${q}` },
    { title: 'تقدير إقرار الضريبة', sub: `ربعي · ${year}`, view: () => showVat(year), xlsx: `/api/reports/vat.xlsx?year=${year}` },
    { title: 'كشف مشترك', sub: 'اشتراكاته ومدفوعاته', view: () => statementPicker(), xlsx: null },
    { title: 'تصدير المتابعة الشهرية', sub: `نفس أعمدة الورقة A..X · ${year}`, view: () => showTracking(year), xlsx: `/api/reports/tracking.xlsx?year=${year}` }
  ];
  root.innerHTML = `<p class="note">التقارير للفترة المختارة من الأعلى. ملف «المتابعة الشهرية» بنفس أعمدة الورقة عشان المحاسب ينسخه للملف مباشرة.</p>
    <div class="report-cards mt">${cards.map((c, i) => `<div class="card"><div class="card-h"><h3>${esc(c.title)}</h3><small>${esc(c.sub)}</small></div>
      <div class="btns"><button class="btn s" data-view="${i}">${icon('eye')} عرض</button>${c.xlsx ? `<a class="btn p" href="${c.xlsx}" download>${icon('down')} تنزيل Excel</a>` : ''}</div></div>`).join('')}</div>`;
  root.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => cards[b.dataset.view].view().catch(e => toast(e.message, { error: true }))));
}

async function showPeriod(url) {
  const r = await api(url);
  const diff = (a, b) => (a === null ? '—' : `<span class="num ${a - b >= 0 ? 'ok' : 'dg'}">${num(a - b, 0)}</span>`);
  modal(r.title, `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>المؤشر</th><th class="n">المستهدف</th><th class="n">الفعلي</th><th class="n">الفرق</th></tr></thead><tbody>
    ${r.summary.map(s => `<tr><td>${esc(s.label)}</td><td class="n"><span class="num">${num(s.plan, 0)}</span></td><td class="n"><span class="num">${num(s.actual, 0)}</span></td><td class="n">${diff(s.actual, s.plan)}</td></tr>`).join('')}
    </tbody></table></div>
    <h4 class="mt">الاشتراكات حسب الفئة</h4><table class="tbl"><thead><tr><th>الفئة</th><th class="n">مدفوع</th><th class="n">تحصيل ق.ض</th><th class="n">المستهدف</th></tr></thead><tbody>
    ${r.byGroup.map(g => `<tr><td>${esc(g.group)}</td><td class="n"><span class="num">${num(g.count)}</span></td><td class="n">${money(g.net, 0)}</td><td class="n">${money(g.plan_net, 0)}</td></tr>`).join('')}</tbody></table>
    <h4 class="mt">الضريبة</h4><dl class="kv"><dt>محصلة في الفترة</dt><dd>${money(r.vat.collected, 2)}</dd><dt>مسددة للهيئة</dt><dd>${money(r.vat.paid, 2)}</dd><dt>محجوزة آخر الفترة</dt><dd>${money(r.vat.reserve_end, 2)}</dd>
    <dt>الإيراد المعترف به</dt><dd>${money(r.revenue.recognized, 2)}</dd><dt>المؤجل لما بعد السنة</dt><dd>${money(r.deferred_next_year, 2)}</dd></dl>`);
}

async function showVat(year) {
  const r = await api(`/api/reports/vat?year=${year}`);
  modal(`تقدير إقرار ضريبة القيمة المضافة ${year}`, `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الربع</th><th class="n">المبيعات ق.ض</th><th class="n">ضريبة المخرجات</th><th class="n">المستحق</th><th>آخر موعد</th><th class="n">المسدد</th><th class="n">في الخطة</th></tr></thead><tbody>
    ${r.quarters.map(q => `<tr><td>${esc(q.quarter)}</td><td class="n">${money(q.sales, 2)}</td><td class="n">${money(q.output_vat, 2)}</td><td class="n"><b>${money(q.net_due, 2)}</b></td><td>${arDate(q.due_date)}</td><td class="n">${money(q.paid, 2)}</td><td class="n">${money(q.plan_vat, 2)}</td></tr>`).join('')}
    </tbody></table></div><p class="note mt">${esc(r.note)}</p>`);
}

async function showTracking(year) {
  const r = await api(`/api/reports/tracking?year=${year}`);
  const cell = v => (v === null || v === undefined ? '' : typeof v === 'number' ? `<span class="num">${num(v)}</span>` : esc(v));
  const d = modal(`المتابعة الشهرية ${year}`, `<div class="tbl-wrap"><table class="tbl"><thead><tr>${r.headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
    ${r.rows.map(row => `<tr>${row.map(v => `<td>${cell(v)}</td>`).join('')}</tr>`).join('')}<tr class="total">${r.total.map(v => `<td>${cell(v)}</td>`).join('')}</tr></tbody></table></div>`);
  d.classList.add('wide');
}

function statementPicker() {
  const d = modal('كشف مشترك', `<div class="fg"><label class="f" for="st-q">ابحث عن المشترك</label><input class="inp" id="st-q" autocomplete="off"></div><div class="results" id="st-res"></div>`);
  let t;
  d.querySelector('#st-q').addEventListener('input', e => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = e.target.value.trim(); if (q.length < 2) return;
      const r = await api(`/api/subscribers?size=10&q=${encodeURIComponent(q)}`);
      d.querySelector('#st-res').innerHTML = r.rows.map(s => `<button type="button" data-id="${s.id}"><span>${esc(s.name)}</span><span class="note">${esc(s.category)}</span></button>`).join('') || '<p class="note">ما فيه نتائج</p>';
      d.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', async () => {
        const st = await api(`/api/reports/statement?subscriber=${b.dataset.id}`);
        d.close();
        modal(`كشف: ${st.subscriber.name}`, `<table class="tbl"><thead><tr><th>التاريخ</th><th>النوع</th><th>الوصف</th><th class="n">الإجمالي</th></tr></thead><tbody>
          ${st.lines.map(l => `<tr><td>${arDate(l.date)}</td><td>${esc(l.kind)}</td><td>${esc(l.description)}</td><td class="n">${money(l.total, 2)}</td></tr>`).join('') || '<tr><td colspan="4" class="note">ما فيه حركات</td></tr>'}
          <tr class="total"><td colspan="3">الإجمالي</td><td class="n">${money(st.totals.total, 2)}</td></tr></tbody></table>
          <a class="btn p mt" href="/api/reports/statement?subscriber=${st.subscriber.id}&format=xlsx" download>${icon('down')} تنزيل Excel</a>`);
      }));
    }, 250);
  });
}
