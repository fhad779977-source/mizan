// أدوات مشتركة للواجهة: الطلبات، التنسيق، الهروب من HTML، الأيقونات، الرسائل، النوافذ.

export const state = { me: null, meta: null, period: null };

// ---------- الهروب من HTML (حماية من النصوص الضارة) ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = v => (v === null || v === undefined ? '' : String(v).replace(/[&<>"'`]/g, c => ESC[c]));

// ---------- التنسيق: أرقام لاتينية + فاصل آلاف + «ر.س» ----------
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const QUARTERS = ['الربع الأول', 'الربع الثاني', 'الربع الثالث', 'الربع الرابع'];
export function num(n, dec) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const d = dec ?? (Math.round(n) === Math.round(n * 100) / 100 ? 0 : 2);
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export const money = (n, dec) => (n === null || n === undefined ? '—' : `<span class="num">${num(n, dec)}</span> ر.س`);
export const moneyTxt = (n, dec) => (n === null || n === undefined ? '—' : `${num(n, dec)} ر.س`);
export const pct = n => (n === null || n === undefined ? '—' : `<span class="num">${num(n, n % 1 ? 1 : 0)}</span>٪`);
export function arDate(s) {
  if (!s) return '—';
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export const monthLabel = p => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
export function arDateTime(s) {
  if (!s) return '—';
  const d = new Date(s);
  const local = new Date(d.getTime() + 3 * 3600000); // توقيت الرياض
  return `${arDate(local.toISOString())} · ${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
}
export function shiftPeriod(p, n) {
  const idx = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

// ---------- الطلبات ----------
export class ApiError extends Error { constructor(status, msg, data) { super(msg); this.status = status; this.data = data; } }
export async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (method !== 'GET' && state.me?.csrf) h['X-CSRF-Token'] = state.me.csrf;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers: h, body: payload, credentials: 'same-origin' });
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('application/json') ? await res.json() : null;
  if (res.status === 401 && !path.includes('/auth/login')) { state.me = null; window.dispatchEvent(new CustomEvent('auth-lost')); }
  if (res.status === 403 && data?.code === 'MUST_CHANGE_PASSWORD') window.dispatchEvent(new CustomEvent('must-change'));
  if (!res.ok) throw new ApiError(res.status, data?.error || 'صار خطأ، حاول مرة ثانية', data);
  return data;
}
export const can = cap => !!state.me?.caps?.includes(cap);

// ---------- الأيقونات (خطية 1.5px بأسلوب Lucide) ----------
const P = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.7.8 2.7 2.5 3 5.2"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  plusc: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  bank: '<path d="M3 9l9-5 9 5M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 20h18"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  doc: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  hist: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><circle cx="12" cy="11" r="2.5"/><path d="M8 17c.8-1.7 2.2-2.5 4-2.5s3.2.8 4 2.5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3M8 18h.01M12 18h.01"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  down: '<path d="M12 4v12M6 11l6 6 6-6M4 20h16"/>',
  up: '<path d="M12 20V8M6 13l6-6 6 6M4 4h16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
  grid: '<rect x="3" y="3" width="7" height="18" rx="1.5"/><rect x="14" y="3" width="7" height="12" rx="1.5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7M8 21v-7h8v7"/>'
};
export const icon = (n, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;
export const LOGO = '<svg viewBox="0 0 40 40" aria-label="شعار شقتي برو" role="img"><rect x="6" y="6" width="28" height="28" transform="rotate(45 20 20)" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".55"/><rect x="11.5" y="11.5" width="17" height="17" transform="rotate(45 20 20)" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".8"/><rect x="15.5" y="15.5" width="9" height="9" transform="rotate(45 20 20)" fill="currentColor"/></svg>';

// ---------- عناصر الواجهة ----------
/** ضبط العرض والارتفاع بعد الرسم (بدل style="" لأن سياسة الأمان تمنعه) */
export function applySizes(root = document) {
  root.querySelectorAll('[data-w]').forEach(el => { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.w))) + '%'; });
  root.querySelectorAll('[data-h]').forEach(el => { el.style.height = Math.max(0, Math.min(100, Number(el.dataset.h))) + '%'; });
  root.querySelectorAll('[data-r]').forEach(el => { el.style.right = Math.max(0, Math.min(100, Number(el.dataset.r))) + '%'; });
}

let toastTimer;
export function toast(msg, { error = false } = {}) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast' + (error ? ' err' : '');
  t.setAttribute('role', error ? 'alert' : 'status');
  t.innerHTML = error ? esc(msg) : `${esc(msg)} <span class="ck">✓</span>`;
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3000);
}

export function modal(title, bodyHtml, { actions = [], onOpen } = {}) {
  const d = document.createElement('dialog');
  d.innerHTML = `<div class="dh"><h3>${esc(title)}</h3><button class="x" data-close aria-label="إغلاق">${icon('x')}</button></div>
    <div class="db">${bodyHtml}</div>${actions.length ? `<div class="df">${actions.map((a, i) => `<button class="btn ${a.cls || 's'}" data-act="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}`;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.querySelector('[data-close]').addEventListener('click', () => d.close());
  actions.forEach((a, i) => d.querySelector(`[data-act="${i}"]`).addEventListener('click', async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try { const r = await a.onClick?.(d); if (r !== false) d.close(); } catch (err) { showFormError(d, err); } finally { btn.disabled = false; }
  }));
  applySizes(d);
  d.showModal();
  onOpen?.(d);
  return d;
}

export function confirmReverse(what, onConfirm) {
  return modal(`إلغاء ${what} بقيد عكسي`, `<p class="note">الحذف ممنوع. الإلغاء يسجّل قيدًا عكسيًا بنفس المبلغ بالسالب، ويبقى الأصل ظاهرًا في السجل.</p>
    <div class="fg"><label class="f" for="rv-reason">سبب الإلغاء</label><textarea class="inp" id="rv-reason" maxlength="300" required></textarea><div class="errm hidden"></div></div>`,
  { actions: [{ label: 'تسجيل القيد العكسي', cls: 'd', onClick: async d => {
    const reason = d.querySelector('#rv-reason').value.trim();
    if (!reason) { const e = d.querySelector('.errm'); e.textContent = 'اكتب سبب الإلغاء'; e.classList.remove('hidden'); return false; }
    await onConfirm(reason);
  } }, { label: 'تراجع', onClick: () => true }] });
}

export function showFormError(root, err) {
  let box = root.querySelector('.form-error');
  if (!box) { box = document.createElement('div'); box.className = 'errm form-error'; (root.querySelector('.db') || root).appendChild(box); }
  box.textContent = err?.message || String(err);
  box.setAttribute('role', 'alert');
}

export const skeleton = (n = 3) => `<div class="stack">${'<div class="sk h"></div>'.repeat(n)}</div>`;

export function empty(text, actionHtml = '') {
  return `<div class="empty"><svg viewBox="0 0 96 96" aria-hidden="true"><rect x="20" y="14" width="56" height="68" rx="6"/><path d="M32 34h32M32 46h32M32 58h20"/><circle cx="68" cy="68" r="12"/><path d="M64 68h8M68 64v8"/></svg><p>${esc(text)}</p>${actionHtml}</div>`;
}

/** قراءة نموذج إلى كائن */
export function formData(form) {
  const o = {};
  for (const el of form.querySelectorAll('[name]')) {
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type !== 'file') o[el.name] = el.value.trim();
  }
  return o;
}

export function statusBadge(r) {
  if (r.reverses_id) return '<span class="bd b-عكسي">قيد عكسي</span>';
  if (r.status === 'ملغى') return '<span class="bd b-ملغى">ملغى</span>';
  return '';
}

export function downloadUrl(url) {
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
}
