// الاشتراكات: القائمة الشهرية + تسجيل اشتراك (أهم شاشة: خطوة وحدة وملخص يتحدث مباشرة)
import { api, state, esc, num, money, arDate, icon, toast, empty, can, statusBadge, confirmReverse, monthLabel } from '../core.js';

const GROUP_OF = { 'وسيط': 'وسطاء', 'مكتب': 'مكاتب', 'شركة': 'شركات ومطورون', 'مالك': 'ملاك' };

export async function render({ root, setFab, rerender }) {
  if (can('subscriptions.write')) setFab({ label: 'تسجيل اشتراك', href: '/subscriptions/new' });
  const d = await api(`/api/subscriptions?period=${state.period}`);
  const valid = d.rows;
  const net = valid.reduce((a, r) => a + r.net_amount, 0), vat = valid.reduce((a, r) => a + r.vat_amount, 0);
  const count = valid.reduce((a, r) => a + (r.reverses_id ? -1 : 1), 0) - valid.filter(r => r.status === 'ملغى').length * 0;
  root.innerHTML = `<div class="grid kpis">
      <div class="card kpi"><div class="l">اشتراكات ${esc(monthLabel(state.period))}</div><div class="v num">${num(count)}</div><div class="c">بعد القيود العكسية</div></div>
      <div class="card kpi"><div class="l">التحصيل قبل الضريبة</div><div class="v"><span class="num">${num(net, 0)}</span> <small>ر.س</small></div></div>
      <div class="card kpi"><div class="l">الضريبة المحصلة 15٪</div><div class="v"><span class="num">${num(vat, 0)}</span> <small>ر.س</small></div></div>
      <div class="card kpi"><div class="l">الإجمالي شامل الضريبة</div><div class="v"><span class="num">${num(net + vat, 0)}</span> <small>ر.س</small></div></div>
    </div>
    <div class="card mt">${valid.length ? `<div class="tbl-wrap"><table class="tbl cards"><thead><tr><th>المشترك</th><th>الباقة</th><th>تاريخ الدفع</th><th>الانتهاء</th><th class="n">الخصم</th><th class="n">قبل الضريبة</th><th class="n">الضريبة</th><th class="n">الإجمالي</th><th>الدفع</th><th></th></tr></thead><tbody>
      ${valid.map(r => `<tr class="${r.reverses_id || r.status === 'ملغى' ? 'rev' : ''}">
        <td class="primary" data-l="المشترك"><a href="/subscribers/${r.subscriber_id}">${esc(r.subscriber_name)}</a> ${statusBadge(r)}</td>
        <td data-l="الباقة">${esc(r.package_name)}</td><td data-l="تاريخ الدفع">${arDate(r.payment_date)}</td><td data-l="الانتهاء">${arDate(r.end_date)}</td>
        <td class="n" data-l="الخصم">${r.discount_pct ? `<span class="num">${num(r.discount_pct)}</span>٪` : '—'}</td>
        <td class="n" data-l="قبل الضريبة">${money(r.net_amount, 2)}</td><td class="n" data-l="الضريبة">${money(r.vat_amount, 2)}</td><td class="n" data-l="الإجمالي">${money(r.total_amount, 2)}</td>
        <td data-l="الدفع">${esc(r.payment_method)}${r.payment_ref ? `<br><small class="note num">${esc(r.payment_ref)}</small>` : ''}</td>
        <td data-l="">${!r.reverses_id && r.status === 'قائم' && can('subscriptions.write') ? `<button class="btn d sm" data-rev="${r.id}">${icon('undo')} إلغاء</button>` : esc(r.reversal_reason || '')}</td></tr>`).join('')}
      </tbody></table></div>` : empty(`ما فيه اشتراكات مسجلة في ${monthLabel(state.period)}.`, can('subscriptions.write') ? '<a class="btn p" href="/subscriptions/new">تسجيل اشتراك</a>' : '')}</div>`;
  root.querySelectorAll('[data-rev]').forEach(b => b.addEventListener('click', () => confirmReverse('الاشتراك', async reason => {
    await api(`/api/subscriptions/${b.dataset.rev}/reverse`, { method: 'POST', body: { reason } });
    toast('تم تسجيل القيد العكسي'); rerender();
  })));
}

// ---------- الحسبة في المتصفح (نفس معادلات الخادم؛ الخادم هو المرجع عند الحفظ) ----------
const rh = x => Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
function calc(price, months, discountPct, date, vatRate) {
  const list = Math.round(price * 100);
  const disc = rh(list * discountPct / 100), netH = list - disc, vatH = rh(netH * vatRate);
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, lastDay)));
  end.setUTCDate(end.getUTCDate() - 1);
  const alert = new Date(end); alert.setUTCDate(alert.getUTCDate() - 30);
  const inYear = Math.min(months, 13 - m);
  const rec = rh(netH * inYear / months);
  return { list: list / 100, disc: disc / 100, net: netH / 100, vat: vatH / 100, total: (netH + vatH) / 100, monthly: rh(netH / months) / 100,
    inYear, rec: rec / 100, deferred: (netH - rec) / 100, year: y, end: end.toISOString().slice(0, 10), alert: alert.toISOString().slice(0, 10) };
}

export async function renderNew({ root, query, go }) {
  const meta = state.meta;
  let sub = null, pkg = null;
  const preId = query.get('subscriber');
  if (preId) { try { sub = (await api(`/api/subscribers/${preId}`)).subscriber; } catch { /* */ } }
  const todayStr = state.me.today;

  root.innerHTML = `<div class="grid g-form">
    <form class="card" novalidate id="sub-form">
      <div class="fg"><label class="f" for="s-search">المشترك</label><div id="sub-box"></div></div>
      <div class="fg"><label class="f">الباقة <small id="pk-cat"></small></label><div class="pk" id="pk-list"></div>
        <p class="note">الأسعار من جدول الباقات في خطة 2027، قبل الضريبة.</p><div class="errm hidden" id="pk-err"></div></div>
      <div class="row2">
        <div class="fg"><label class="f" for="s-disc">الخصم ٪</label><div class="inp-wrap"><input class="inp" id="s-disc" name="discount_pct" inputmode="decimal" dir="ltr" value="0"><span class="suffix" id="disc-amt"></span></div></div>
        <div class="fg"><label class="f" for="s-date">تاريخ الدفع</label><input class="inp" id="s-date" name="payment_date" type="date" value="${esc(todayStr)}" dir="ltr"></div>
      </div>
      <div class="fg"><label class="f">طريقة الدفع</label><div class="seg" id="s-method">${meta.methods.map((m, i) => `<button type="button" class="${i === 0 ? 'on' : ''}" data-m="${esc(m)}">${esc(m)}</button>`).join('')}</div></div>
      <div class="row2">
        <div class="fg"><label class="f" for="s-ref">رقم العملية في البوابة</label><input class="inp" id="s-ref" name="payment_ref" dir="ltr" maxlength="60" placeholder="مثال: PAY-2027-000123"><div class="errm hidden" id="ref-err"></div></div>
        <div class="fg"><label class="f" for="s-notes">ملاحظة <small>(اختياري)</small></label><input class="inp" id="s-notes" name="notes" maxlength="500"></div>
      </div>
      <div class="errm form-error hidden" role="alert"></div>
      <div class="btns"><button class="btn p" type="submit" data-save>حفظ الاشتراك</button><button class="btn s" type="submit" data-again>حفظ وإضافة آخر</button></div>
    </form>
    <div class="card sum" id="sum"></div>
  </div>
  <div class="stickybar"><div class="t"><small>الإجمالي شامل الضريبة</small><b id="sticky-total">—</b></div><button class="btn p" data-sticky>حفظ الاشتراك</button></div>`;

  const form = root.querySelector('#sub-form');
  let method = meta.methods[0];
  const box = root.querySelector('#sub-box');

  function renderSubBox() {
    if (sub) {
      box.innerHTML = `<div class="sel-sub"><span class="av">${esc(sub.name[0])}</span><div class="right-fill"><b>${esc(sub.name)}</b><small>${esc(sub.category)}${sub.phone ? ' · <span class="num">' + esc(sub.phone) + '</span>' : ''}${sub.fal_license ? ' · رخصة فال <span class="num">' + esc(sub.fal_license) + '</span>' : ''}</small></div>
        <span class="bd b-${esc(sub.stage)}">${esc(sub.stage)}</span><button type="button" class="btn s sm" data-change>تغيير</button></div>`;
      box.querySelector('[data-change]').addEventListener('click', () => { sub = null; pkg = null; renderSubBox(); renderPackages(); update(); });
    } else {
      box.innerHTML = `<div class="inp-wrap"><input class="inp" id="s-search" placeholder="ابحث بالاسم أو الجوال أو رقم فال" autocomplete="off"><span class="suffix">${icon('search')}</span></div><div class="results hidden" role="listbox"></div>`;
      const inp = box.querySelector('#s-search'), res = box.querySelector('.results');
      let t;
      inp.addEventListener('input', () => {
        clearTimeout(t);
        const q = inp.value.trim();
        if (q.length < 2) { res.classList.add('hidden'); return; }
        t = setTimeout(async () => {
          const d = await api(`/api/subscribers?size=10&q=${encodeURIComponent(q)}`);
          const rows = d.rows.filter(r => GROUP_OF[r.category]);
          res.innerHTML = rows.length ? rows.map(r => `<button type="button" role="option" data-id="${r.id}"><span><b>${esc(r.name)}</b><br><small class="note">${esc(r.category)} · <span class="num">${esc(r.phone || '')}</span></small></span><span class="bd b-${esc(r.stage)}">${esc(r.stage)}</span></button>`).join('')
            : `<p class="note">ما لقينا مشترك. <a href="/subscribers/new">إضافة مشترك جديد</a></p>`;
          res.classList.remove('hidden');
          res.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => { sub = rows.find(r => String(r.id) === b.dataset.id); pkg = null; renderSubBox(); renderPackages(); update(); }));
        }, 250);
      });
      inp.focus();
    }
  }

  function renderPackages() {
    const list = root.querySelector('#pk-list');
    const group = sub ? GROUP_OF[sub.category] : null;
    root.querySelector('#pk-cat').textContent = group ? `· ${group}` : '';
    const pk = meta.packages.filter(p => !group || p.category_group === group);
    if (!sub) { list.innerHTML = '<p class="note">اختر المشترك أول عشان تظهر باقات فئته.</p>'; return; }
    if (!pk.length) { list.innerHTML = '<p class="note">ما فيه باقات لهذي الفئة.</p>'; return; }
    list.innerHTML = pk.map(p => `<button type="button" class="pc ${pkg?.id === p.id ? 'on' : ''}" data-pk="${p.id}" ${!p.active || p.price == null ? 'disabled' : ''}>
      <div class="c">${esc(p.category_group)} · ${p.duration_months === 12 ? 'سنوي' : p.duration_months + ' أشهر'}</div><div class="nm">${esc(p.tier)}</div>
      <div class="p">${p.price == null ? 'بانتظار التسعير' : `<span class="num">${num(p.price)}</span> <small>ر.س</small>`}</div>
      ${p.price_status && !p.price_status.startsWith('معتمد') ? `<div class="tag">${esc(p.price_status)}</div>` : ''}</button>`).join('');
    list.querySelectorAll('[data-pk]:not([disabled])').forEach(b => b.addEventListener('click', () => { pkg = meta.packages.find(p => String(p.id) === b.dataset.pk); renderPackages(); update(); }));
  }

  function update() {
    const sum = root.querySelector('#sum');
    const disc = Number(form.querySelector('#s-disc').value.replace(/[٠-٩]/g, x => '٠١٢٣٤٥٦٧٨٩'.indexOf(x))) || 0;
    const date = form.querySelector('#s-date').value;
    const refInp = form.querySelector('#s-ref');
    refInp.closest('.fg').classList.toggle('hidden', method !== 'بوابة الدفع');
    if (!pkg || !/^\d{4}-\d{2}-\d{2}$/.test(date) || disc < 0 || disc > 100) {
      sum.innerHTML = `<div class="card-h"><h3>الملخص</h3><small>يتحدث مباشرة</small></div><p class="note">${!pkg ? 'اختر الباقة عشان يظهر الحساب.' : 'راجع الخصم والتاريخ.'}</p>`;
      root.querySelector('#sticky-total').textContent = '—'; root.querySelector('#disc-amt').textContent = '';
      return;
    }
    const c = calc(pkg.price, pkg.duration_months, disc, date, meta.vat_rate);
    root.querySelector('#disc-amt').innerHTML = c.disc ? `= <span class="num">${num(c.disc, 2)}</span> ر.س` : '';
    const cl = icon('calc', 'ic calc-ic');
    sum.innerHTML = `<div class="card-h"><h3>الملخص</h3><small>يتحدث مباشرة</small></div>
      <div class="ln"><span>${esc(pkg.name)} · ${pkg.duration_months} شهر</span><b class="num">${num(c.list, 2)}</b></div>
      ${c.disc ? `<div class="ln"><span>الخصم <span class="num">${num(disc)}</span>٪</span><b class="dg num">−${num(c.disc, 2)}</b></div>` : ''}
      <div class="ln"><span>${cl}قبل الضريبة</span><b class="num">${num(c.net, 2)}</b></div>
      <div class="ln"><span>${cl}الضريبة <span class="num">${num(meta.vat_rate * 100)}</span>٪</span><b class="num">${num(c.vat, 2)}</b></div>
      <div class="tot"><span><b>الإجمالي</b></span><b><span class="num">${num(c.total, 2)}</span> <small>ر.س</small></b></div>
      <div class="ln"><span>${cl}الإيراد الشهري</span><b class="num">${num(c.monthly, 2)}</b></div>
      <div class="ln"><span>${cl}معترف به في ${c.year} · <span class="num">${c.inYear}</span> شهر</span><b class="num">${num(c.rec, 2)}</b></div>
      <div class="ln"><span>${cl}مؤجل لسنة ${c.year + 1}${c.inYear < pkg.duration_months ? ` · <span class="num">${pkg.duration_months - c.inYear}</span> شهر` : ''}</span><b class="num">${num(c.deferred, 2)}</b></div>
      <div class="ln"><span>${cl}تاريخ الانتهاء</span><b>${arDate(c.end)}</b></div>
      <div class="alert">تنبيه التجديد يطلع في ${arDate(c.alert)} (قبل الانتهاء بـ30 يوم)</div>`;
    root.querySelector('#sticky-total').innerHTML = `<span class="num">${num(c.total, 2)}</span> <span class="note">ر.س</span>`;
  }

  root.querySelectorAll('#s-method button').forEach(b => b.addEventListener('click', () => {
    method = b.dataset.m; root.querySelectorAll('#s-method button').forEach(x => x.classList.toggle('on', x === b)); update();
  }));
  form.querySelector('#s-disc').addEventListener('input', update);
  form.querySelector('#s-date').addEventListener('input', update);

  async function save(again) {
    const errBox = form.querySelector('.form-error'), refErr = form.querySelector('#ref-err'), pkErr = root.querySelector('#pk-err');
    [errBox, refErr, pkErr].forEach(e => e.classList.add('hidden'));
    form.querySelector('#s-ref').classList.remove('err');
    if (!sub) { errBox.textContent = 'اختر المشترك'; errBox.classList.remove('hidden'); return; }
    if (!pkg) { pkErr.textContent = 'اختر الباقة'; pkErr.classList.remove('hidden'); return; }
    const ref = form.querySelector('#s-ref').value.trim();
    if (method === 'بوابة الدفع' && !ref) { refErr.textContent = 'رقم العملية مطلوب لدفعات البوابة'; refErr.classList.remove('hidden'); form.querySelector('#s-ref').classList.add('err'); form.querySelector('#s-ref').focus(); return; }
    const btns = root.querySelectorAll('[data-save],[data-again],[data-sticky]'); btns.forEach(b => (b.disabled = true));
    try {
      await api('/api/subscriptions', { method: 'POST', body: { subscriber_id: sub.id, package_id: pkg.id, discount_pct: form.querySelector('#s-disc').value || 0,
        payment_date: form.querySelector('#s-date').value, payment_method: method, payment_ref: method === 'بوابة الدفع' ? ref : (ref || null), notes: form.querySelector('#s-notes').value } });
      toast('تم تسجيل الاشتراك');
      if (again) { sub = null; pkg = null; form.querySelector('#s-ref').value = ''; form.querySelector('#s-notes').value = ''; form.querySelector('#s-disc').value = '0'; renderSubBox(); renderPackages(); update(); }
      else go(`/subscribers/${sub.id}`);
    } catch (e) { errBox.textContent = e.message; errBox.classList.remove('hidden'); }
    finally { btns.forEach(b => (b.disabled = false)); }
  }
  form.addEventListener('submit', e => { e.preventDefault(); save(e.submitter?.hasAttribute('data-again')); });
  root.querySelector('[data-sticky]').addEventListener('click', () => save(false));
  renderSubBox(); renderPackages(); update();
}
