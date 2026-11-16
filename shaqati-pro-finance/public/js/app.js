// الهيكل العام والتنقل والدخول
import { state, api, esc, icon, LOGO, can, monthLabel, shiftPeriod, toast, modal, applySizes, skeleton, formData } from './core.js';

const NAV = [
  { href: '/', label: 'الرئيسية', icon: 'home', cap: 'dashboard' },
  { href: '/subscribers', label: 'المشتركين', icon: 'users', cap: 'subscribers.read' },
  { href: '/subscriptions', label: 'الاشتراكات', icon: 'card', cap: 'subscriptions.read' },
  { href: '/extra', label: 'الدخل الإضافي', icon: 'plusc', cap: 'extra.read' },
  { href: '/expenses', label: 'المصاريف', icon: 'receipt', cap: 'expenses.read' },
  { href: '/bank', label: 'البوابة والبنك', icon: 'bank', cap: 'gateway.read' },
  { href: '/plan', label: 'الخطة مقابل الفعلي', icon: 'chart', cap: 'plan.read' },
  { href: '/reports', label: 'التقارير', icon: 'doc', cap: 'reports' },
  { href: '/audit', label: 'سجل التدقيق', icon: 'hist', cap: 'audit' },
  { href: '/users', label: 'المستخدمين', icon: 'shield', cap: 'users' },
  { href: '/settings', label: 'الإعدادات', icon: 'gear', cap: 'settings' }
];

const ROUTES = [
  { re: /^\/$/, mod: 'home', cap: 'dashboard', period: true, title: 'الرئيسية' },
  { re: /^\/subscribers$/, mod: 'subscribers', cap: 'subscribers.read', title: 'المشتركين' },
  { re: /^\/subscribers\/new$/, mod: 'subscribers', fn: 'renderNew', cap: 'subscribers.write', title: 'مشترك جديد', back: '/subscribers' },
  { re: /^\/subscribers\/(\d+)$/, mod: 'subscribers', fn: 'renderDetail', cap: 'subscribers.read', title: 'المشترك', back: '/subscribers' },
  { re: /^\/subscriptions$/, mod: 'subscriptions', cap: 'subscriptions.read', period: true, title: 'الاشتراكات' },
  { re: /^\/subscriptions\/new$/, mod: 'subscriptions', fn: 'renderNew', cap: 'subscriptions.write', title: 'تسجيل اشتراك', nav: '/subscriptions' },
  { re: /^\/extra$/, mod: 'extra', cap: 'extra.read', period: true, title: 'الدخل الإضافي' },
  { re: /^\/expenses$/, mod: 'expenses', cap: 'expenses.read', period: true, title: 'المصاريف' },
  { re: /^\/bank$/, mod: 'bank', cap: 'gateway.read', period: true, title: 'البوابة والبنك' },
  { re: /^\/plan$/, mod: 'plan', cap: 'plan.read', title: 'الخطة مقابل الفعلي' },
  { re: /^\/reports$/, mod: 'reports', cap: 'reports', period: true, title: 'التقارير' },
  { re: /^\/audit$/, mod: 'audit', cap: 'audit', title: 'سجل التدقيق' },
  { re: /^\/users$/, mod: 'users', cap: 'users', title: 'المستخدمين' },
  { re: /^\/settings$/, mod: 'settings', cap: 'settings', title: 'الإعدادات' }
];

const root = document.getElementById('root');

export function go(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  render();
}
window.__go = go;

document.addEventListener('click', e => {
  const a = e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download') || e.metaKey || e.ctrlKey) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.preventDefault();
  go(url.pathname + url.search);
});
window.addEventListener('popstate', () => render());
window.addEventListener('auth-lost', () => { if (location.pathname !== '/login') renderLogin('انتهت الجلسة، سجّل الدخول من جديد'); });
window.addEventListener('must-change', () => renderChangePassword(true));

function initials(name) { return esc((name || '؟').trim()[0]); }

function shell(route) {
  const me = state.me.user;
  const navItems = NAV.filter(n => can(n.cap));
  const active = route?.nav || route?.back || location.pathname;
  const isOn = href => (href === '/' ? location.pathname === '/' : active.startsWith(href));
  const finance = can('subscriptions.write');
  const mid = finance ? { href: '/subscriptions/new', label: 'دفعة جديدة' } : { href: '/subscribers/new', label: 'مشترك جديد' };
  const second = can('expenses.read') ? { href: '/expenses', label: 'المصاريف', icon: 'receipt' } : { href: '/subscribers?renewals=1', label: 'التجديدات', icon: 'clock' };
  const first = can('dashboard') ? { href: '/', label: 'الرئيسية', icon: 'home' } : { href: '/subscribers', label: 'المشتركين', icon: 'users' };
  const second2 = can('dashboard') ? { href: '/subscribers', label: 'المشتركين', icon: 'users' } : { href: '/subscribers?view=kanban', label: 'المسار', icon: 'grid' };
  const picker = route?.period ? `<div class="month-pick" aria-label="اختيار الشهر"><button data-pm="1" aria-label="الشهر السابق">›</button><span>${esc(monthLabel(state.period))}</span><button data-pm="-1" aria-label="الشهر التالي">‹</button></div>` : '';
  const back = route?.back ? `<a class="btn s sm" href="${route.back}">رجوع</a>` : '';
  root.innerHTML = `
  <div class="app">
    <aside class="side" aria-label="القائمة الرئيسية">
      <a class="logo" href="/">${LOGO}<div><b>شقتي برو</b><small>النظام المالي الداخلي</small></div></a>
      <nav class="nav">${navItems.map(n => `<a href="${n.href}" class="${isOn(n.href) ? 'on' : ''}">${icon(n.icon)}${esc(n.label)}</a>`).join('')}</nav>
    </aside>
    <main class="main">
      <div class="mtop"><h1 class="page-title" id="ptitle-m">${esc(route?.title || '')}</h1><div class="tb-left">${picker}<button class="me" data-menu aria-label="الحساب"><span class="av">${initials(me.name)}</span></button></div></div>
      <div class="topbar desk-top"><div class="row"><h1 class="page-title" id="ptitle">${esc(route?.title || '')}</h1>${back}</div>
        <div class="tb-left">${picker}<button class="me" data-menu><span class="av">${initials(me.name)}</span><span class="who">${esc(me.name)}<small>${esc(me.role_label)}</small></span></button></div></div>
      <div id="content"></div>
    </main>
    <nav class="bnav" aria-label="التنقل السفلي">
      <a href="${first.href}" class="${location.pathname === first.href ? 'on' : ''}">${icon(first.icon)}${esc(first.label)}</a>
      <a href="${second2.href}" class="${location.pathname.startsWith('/subscribers') && !location.search.includes('renewals') && first.href !== '/subscribers' ? 'on' : ''}">${icon(second2.icon)}${esc(second2.label)}</a>
      <a href="${mid.href}" class="mid ${location.pathname === mid.href ? 'on' : ''}"><span class="c">${icon('plus')}</span>${esc(mid.label)}</a>
      <a href="${second.href}" class="${location.pathname === second.href ? 'on' : ''}">${icon(second.icon)}${esc(second.label)}</a>
      <a href="#" data-more>${icon('more')}المزيد</a>
    </nav>
  </div>`;
  root.querySelectorAll('[data-pm]').forEach(b => b.addEventListener('click', () => {
    state.period = shiftPeriod(state.period, -Number(b.dataset.pm));
    try { localStorage.setItem('sp_period', state.period); } catch { /* */ }
    render();
  }));
  root.querySelectorAll('[data-menu]').forEach(b => b.addEventListener('click', accountMenu));
  root.querySelector('[data-more]').addEventListener('click', e => { e.preventDefault(); moreSheet(navItems); });
  return root.querySelector('#content');
}

function moreSheet(items) {
  const d = modal('المزيد', `<div class="sheet">${items.map(n => `<a href="${n.href}">${icon(n.icon)}${esc(n.label)}</a>`).join('')}
    <a href="#" data-pw>${icon('key')}تغيير كلمة السر</a><a href="#" data-out>${icon('logout')}تسجيل الخروج</a></div>`);
  d.querySelectorAll('.sheet a[href^="/"]').forEach(a => a.addEventListener('click', () => d.close()));
  d.querySelector('[data-pw]').addEventListener('click', e => { e.preventDefault(); d.close(); renderChangePassword(false); });
  d.querySelector('[data-out]').addEventListener('click', e => { e.preventDefault(); d.close(); logout(); });
}

function accountMenu() {
  const me = state.me.user;
  const d = modal(me.name, `<p class="note">${esc(me.role_label)} · ${esc(me.email || me.phone || '')}</p><div class="sheet">
    <a href="#" data-pw>${icon('key')}تغيير كلمة السر</a><a href="#" data-out>${icon('logout')}تسجيل الخروج</a></div>`);
  d.querySelector('[data-pw]').addEventListener('click', e => { e.preventDefault(); d.close(); renderChangePassword(false); });
  d.querySelector('[data-out]').addEventListener('click', e => { e.preventDefault(); d.close(); logout(); });
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* */ }
  state.me = null; state.meta = null;
  go('/login', { replace: true });
}

export function setFab(fab) {
  document.querySelector('.fab')?.remove();
  if (!fab) return;
  const b = document.createElement(fab.href ? 'a' : 'button');
  b.className = 'fab';
  b.setAttribute('aria-label', fab.label);
  b.title = fab.label;
  b.innerHTML = icon('plus');
  if (fab.href) b.href = fab.href; else b.addEventListener('click', fab.onClick);
  document.body.appendChild(b);
}

export function setTitle(t) {
  for (const id of ['ptitle', 'ptitle-m']) { const el = document.getElementById(id); if (el) el.textContent = t; }
  document.title = `${t} — شقتي برو`;
}

const modules = {};
async function render() {
  setFab(null);
  if (location.pathname === '/login') return renderLogin();
  if (!state.me) {
    try { state.me = await api('/api/me'); } catch { return renderLogin(); }
  }
  if (state.me.user.must_change_pw) return renderChangePassword(true);
  if (!state.meta) state.meta = await api('/api/meta');
  if (!state.period) {
    let p = null; try { p = localStorage.getItem('sp_period'); } catch { /* */ }
    state.period = /^\d{4}-\d{2}$/.test(p || '') ? p : state.me.today.slice(0, 7);
  }
  const path = location.pathname;
  let route = ROUTES.find(r => r.re.test(path));
  if (route && !can(route.cap)) route = null;
  if (!route) {
    // أول شاشة مسموحة للمستخدم
    const first = NAV.find(n => can(n.cap));
    if (path === '/' && first && first.href !== '/') return go(first.href, { replace: true });
    const content = shell(null);
    setTitle('غير متاح');
    content.innerHTML = `<div class="card"><p>الصفحة غير موجودة أو ما عندك صلاحية لها.</p><a class="btn s" href="${first?.href || '/'}">رجوع</a></div>`;
    return;
  }
  const content = shell(route);
  setTitle(route.title);
  content.innerHTML = skeleton(3);
  const m = route.re.exec(path);
  try {
    modules[route.mod] ??= await import(`./pages/${route.mod}.js`);
    await modules[route.mod][route.fn || 'render']({ root: content, params: m.slice(1), query: new URLSearchParams(location.search), setFab, setTitle, go, rerender: render });
    applySizes(content);
  } catch (e) {
    if (e?.status === 401) return;
    content.innerHTML = `<div class="card"><p class="dg">${esc(e.message || 'صار خطأ')}</p><button class="btn s" data-retry>إعادة المحاولة</button></div>`;
    content.querySelector('[data-retry]').addEventListener('click', render);
  }
}
export { render };

function renderLogin(msg = '') {
  if (location.pathname !== '/login') history.replaceState({}, '', '/login');
  setFab(null);
  document.title = 'تسجيل الدخول — شقتي برو';
  root.innerHTML = `<div class="login"><form class="box" novalidate>
    <div class="lg">${LOGO}<b>شقتي برو</b><small>النظام المالي الداخلي</small></div>
    ${msg ? `<p class="errm" role="alert">${esc(msg)}</p>` : ''}
    <div class="fg"><label class="f" for="lg-id">الجوال أو الإيميل</label><input class="inp" id="lg-id" name="identifier" autocomplete="username" required dir="ltr"></div>
    <div class="fg"><label class="f" for="lg-pw">كلمة السر</label><input class="inp" id="lg-pw" name="password" type="password" autocomplete="current-password" required dir="ltr"></div>
    <div class="errm hidden" id="lg-err" role="alert"></div>
    <button class="btn p block" type="submit">دخول</button>
  </form></div>`;
  const form = root.querySelector('form');
  form.querySelector('#lg-id').focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = formData(form), err = form.querySelector('#lg-err');
    if (!f.identifier || !f.password) { err.textContent = 'أدخل الجوال أو الإيميل وكلمة السر'; err.classList.remove('hidden'); return; }
    const btn = form.querySelector('button'); btn.disabled = true;
    try {
      state.me = await api('/api/auth/login', { method: 'POST', body: { identifier: f.identifier, password: f.password } });
      state.meta = null;
      go('/', { replace: true });
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
  });
}

function renderChangePassword(forced) {
  const html = `<form class="box" novalidate>
    <div class="lg">${LOGO}<b>تغيير كلمة السر</b><small>${forced ? 'لازم تغيّر كلمة السر قبل ما تكمل' : '10 أحرف على الأقل، أرقام وحروف'}</small></div>
    <div class="fg"><label class="f" for="pw-cur">كلمة السر الحالية</label><input class="inp" id="pw-cur" name="current" type="password" autocomplete="current-password" dir="ltr"></div>
    <div class="fg"><label class="f" for="pw-new">كلمة السر الجديدة</label><input class="inp" id="pw-new" name="next" type="password" autocomplete="new-password" dir="ltr"></div>
    <div class="fg"><label class="f" for="pw-new2">تأكيد كلمة السر</label><input class="inp" id="pw-new2" name="next2" type="password" autocomplete="new-password" dir="ltr"></div>
    <div class="errm hidden" role="alert"></div>
    <div class="btns"><button class="btn p" type="submit">حفظ</button>${forced ? '' : '<button class="btn s" type="button" data-cancel>رجوع</button>'}</div></form>`;
  if (forced) { root.innerHTML = `<div class="login">${html}</div>`; }
  const d = forced ? null : modal('تغيير كلمة السر', html.replace('<form class="box"', '<form'));
  const form = (d || root).querySelector('form');
  form.querySelector('[data-cancel]')?.addEventListener('click', () => d.close());
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = formData(form), err = form.querySelector('.errm');
    if (f.next !== f.next2) { err.textContent = 'كلمتا السر غير متطابقتين'; err.classList.remove('hidden'); return; }
    try {
      await api('/api/auth/password', { method: 'POST', body: { current: f.current, next: f.next } });
      toast('تم تغيير كلمة السر');
      if (d) d.close();
      state.me = null; go('/', { replace: true });
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
  });
}

render();
