// الرئيسية (لوحة القيادة)
import { api, state, esc, money, num, pct, icon, MONTHS, can } from '../core.js';

const cls = (p, better = 'higher') => (p === null || p === undefined ? '' : (better === 'higher' ? (p >= 100 ? 'ok' : p >= 90 ? 'wr' : 'dg') : (p <= 100 ? 'ok' : p <= 105 ? 'wr' : 'dg')));

export async function render({ root, setFab }) {
  const d = await api(`/api/dashboard?period=${state.period}`);
  if (can('subscriptions.write')) setFab({ label: 'تسجيل اشتراك', href: '/subscriptions/new' });
  else if (can('subscribers.write')) setFab({ label: 'مشترك جديد', href: '/subscribers/new' });

  const k = d.kpis;
  const kpi = (label, o, sub, better = 'higher') => {
    const c = cls(o.pct, better);
    return `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v">${o.actual === null ? '—' : `<span class="num">${num(o.actual, 0)}</span> <small>ر.س</small>`}</div>
      <div class="c">${sub} · ${o.pct === null ? '—' : `<b class="${c}">${pct(o.pct)}</b>`}</div>
      ${better !== 'none' ? `<div class="prog ${c === 'dg' && better === 'lower' ? 'danger' : ''}"><i data-w="${o.pct ?? 0}"></i></div>` : ''}</div>`;
  };

  const kpis = d.amounts ? `<div class="grid kpis">
      ${kpi('التحصيل هالشهر (قبل الضريبة)', k.collection, `مستهدف <span class="num">${num(k.collection.plan, 0)}</span> ر.س`)}
      ${kpi('المصروفات مقابل الميزانية', k.expenses, `ميزانية <span class="num">${num(k.expenses.plan, 0)}</span> ر.س`, 'lower')}
      ${kpi('الصافي هالشهر', k.net, `مستهدف <span class="num">${num(k.net.plan, 0)}</span> ر.س`)}
      <div class="card kpi"><div class="l">الرصيد في البنك آخر الشهر</div><div class="v">${k.bank.actual === null ? '—' : `<span class="num">${num(k.bank.actual, 0)}</span> <small>ر.س</small>`}</div>
        <div class="c">منها ضريبة محجوزة للهيئة: <b class="num">${num(k.bank.vat_reserve, 0)}</b> ر.س</div>
        <div class="c">مستهدف <span class="num">${num(k.bank.plan, 0)}</span> ر.س · ${k.bank.pct === null ? 'بانتظار كشف البنك' : `<b class="${cls(k.bank.pct)}">${pct(k.bank.pct)}</b>`}</div></div>
    </div>
    <div class="card million mt">
      <div class="t"><div class="note">التقدم نحو هدف المليون (اشتراكات عقارية قبل الضريبة)</div><div class="v"><span class="num">${num(d.million.actual, 0)}</span> <small class="note">من <span class="num">${num(d.million.target, 0)}</span> ر.س</small></div></div>
      <div class="bar"><div class="prog big"><i data-w="${d.million.pct}"></i><span class="mark" data-r="${d.million.expected_pct}"></span></div></div>
      <div class="pct">${pct(d.million.pct)}</div>
      <div class="note">المفروض حتى ${MONTHS[Number(d.period.slice(5, 7)) - 1]}: ${pct(d.million.expected_pct)}</div>
    </div>` : '';

  const maxV = d.amounts ? Math.max(...d.chart.plan, ...d.chart.actual.filter(v => v !== null), 1) : 1;
  const chart = d.amounts ? `<div class="card">
      <div class="card-h"><h3>التحصيل: المستهدف مقابل الفعلي لكل شهر</h3><small>قبل الضريبة</small></div>
      <div class="chart" role="img" aria-label="رسم المستهدف مقابل الفعلي">${d.chart.plan.map((p, i) => `<div class="m" title="${esc(MONTHS[i])}: مستهدف ${num(p, 0)} · فعلي ${d.chart.actual[i] === null ? '—' : num(d.chart.actual[i], 0)}"><b class="t" data-h="${(p / maxV) * 100}"></b><b class="a" data-h="${((d.chart.actual[i] || 0) / maxV) * 100}"></b></div>`).join('')}</div>
      <div class="xl">${MONTHS.map(m => `<span>${m.slice(0, 3)}</span>`).join('')}</div>
      <div class="legend"><span><i class="chart-t"></i>المستهدف</span><span><i class="chart-a"></i>الفعلي</span></div>
    </div>` : '';

  const att = `<div class="card att"><div class="card-h"><h3>تحتاج انتباهك</h3><small>${d.attention.length} بنود</small></div>
    ${d.attention.length ? d.attention.map(a => `<a class="it" href="${esc(a.link)}"><span class="dot ${a.kind}">${icon(a.kind === 'danger' ? 'alert' : a.type === 'receipts' ? 'receipt' : 'clock')}</span>
      <span><b>${esc(a.title)}</b><small>${esc(a.detail)}</small></span><span class="go">عرض ←</span></a>`).join('') : '<p class="note">ما فيه شيء يحتاج انتباه الآن.</p>'}</div>`;

  const team = `<div class="card team"><div class="card-h"><h3>الفريق</h3><small>أهداف التفعيل · ${d.team.length ? 'الربع الحالي' : ''}</small></div>
    ${d.team.length ? d.team.map(t => `<div class="r"><div class="h"><b>${esc(t.name)} · ${esc(catPlural(t.category))}</b><small><span class="num">${num(t.actual)}</span> من <span class="num">${num(t.target)}</span> · <b class="${cls(t.expected ? (t.actual / t.expected) * 100 : t.pct)}">${pct(t.pct)}</b></small></div>
      <div class="prog"><i data-w="${t.pct}"></i></div></div>`).join('') + `<p class="note">المفروض حتى الآن: ${pct(d.team[0]?.expected_pct)} من هدف الربع</p>` : '<p class="note">ما فيه أهداف تفعيل لهذا الربع في الخطة.</p>'}</div>`;

  const f = d.funnel;
  const funnel = `<div class="card"><div class="card-h"><h3>مسار المشتركين</h3><small>عدد اللي وصلوا كل مرحلة</small></div>
    <div class="funnel">${f.map((s, i) => `${i ? `<div class="fa">←<b>${pct(s.conversion)}</b></div>` : ''}<div class="fs st-${s.stage}"><div class="l">${s.stage}</div><div class="n num">${num(s.reached)}</div></div>`).join('')}</div>
    ${d.plan_funnel?.['وسيط'] ? `<p class="note mt">نسب الخطة (وسطاء): تواصل ← تحقق ${pct(d.plan_funnel['وسيط'].contact_verify * 100)} · تحقق ← مفعّل ${pct(d.plan_funnel['وسيط'].verify_active * 100)} · مفعّل ← مدفوع ${pct(d.plan_funnel['وسيط'].active_paid * 100)}</p>` : ''}</div>`;

  root.innerHTML = `<div class="stack">${kpis}
    ${d.amounts ? `<div class="grid g-main">${chart}${att}</div>` : att}
    <div class="grid g-main-r">${team}${funnel}</div></div>`;
}

const catPlural = c => ({ 'وسيط': 'وسطاء', 'مكتب': 'مكاتب', 'شركة': 'شركات عقارية', 'مالك': 'ملاك', 'مقدم خدمة': 'مقدمو خدمات' }[c] || c);
