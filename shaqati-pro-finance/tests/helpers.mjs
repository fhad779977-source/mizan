// مساعدات الاختبارات: تشغيل خادم محلي معزول بقاعدة بيانات خاصة بالاختبار.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const PLAN_XLSX = process.env.PLAN_XLSX || path.join(ROOT, 'data', 'shaqati-pro-2027-plan-dashboard.xlsx');
export const haveExcel = fs.existsSync(PLAN_XLSX);
export const TEST_PASSWORD = 'Test-Password-2027';
const PORT = Number(process.env.TEST_PORT || 8799);
export const BASE = `http://127.0.0.1:${PORT}`;
const PERSIST = path.join(ROOT, '.wrangler', 'test-state');
const SEED_OUT = path.join(ROOT, '.wrangler', 'test-seed');

export async function startServer() {
  fs.rmSync(PERSIST, { recursive: true, force: true });
  const env = { ...process.env, PERSIST_TO: PERSIST, SEED_OUT, DEMO_PASSWORD: TEST_PASSWORD };
  delete env.NODE_TEST_CONTEXT; // بدونها العمليات الفرعية (wrangler) تعلق تحت node --test
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'shaqati_finance', '--local', '--persist-to', PERSIST], { cwd: ROOT, env, stdio: 'ignore' });
  execFileSync('node', ['scripts/build-seed.mjs'], { cwd: ROOT, env, stdio: 'ignore' });
  execFileSync('node', ['scripts/apply-seed.mjs'], { cwd: ROOT, env, stdio: 'ignore' });
  const proc = spawn('npx', ['wrangler', 'dev', '--local', '--persist-to', PERSIST, '--port', String(PORT), '--test-scheduled', '--show-interactive-dev-session=false'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = '';
  proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(BASE + '/api/me'); if (r.status === 401) return { stop: () => { try { process.kill(-proc.pid); } catch { /* */ } }, log: () => log }; } catch { /* لم يبدأ بعد */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  try { process.kill(-proc.pid); } catch { /* */ }
  throw new Error('الخادم ما اشتغل:\n' + log.slice(-2000));
}

/** عميل HTTP بجلسة (كوكي + رمز CSRF) */
export class Client {
  constructor() { this.cookie = null; this.csrf = null; }
  async login(identifier, password = TEST_PASSWORD) {
    const r = await this.req('POST', '/api/auth/login', { identifier, password });
    if (r.status === 200) { this.csrf = r.body.csrf; }
    return r;
  }
  async req(method, url, body, { raw, headers = {}, noCsrf = false } = {}) {
    const h = { ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (method !== 'GET' && this.csrf && !noCsrf) h['X-CSRF-Token'] = this.csrf;
    let payload;
    if (raw !== undefined) payload = raw;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers: h, body: payload, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) { const m = /sp_session=([^;]*)/.exec(sc); if (m) this.cookie = m[1] ? `sp_session=${m[1]}` : null; }
    const ct = res.headers.get('content-type') || '';
    const out = { status: res.status, headers: res.headers };
    if (ct.includes('json')) out.body = await res.json(); else out.buf = new Uint8Array(await res.arrayBuffer());
    return out;
  }
  get(u) { return this.req('GET', u); }
  post(u, b, o) { return this.req('POST', u, b, o); }
  put(u, b) { return this.req('PUT', u, b); }
  patch(u, b) { return this.req('PATCH', u, b); }
}

export const USERS = {
  ceo: 'raad@shaqati.local', partner: 'partner@shaqati.local', accountant: 'accountant@shaqati.local',
  pr_cs: 'salem@shaqati.local', data_entry: 'data@shaqati.local'
};

export async function as(role) { const c = new Client(); const r = await c.login(USERS[role]); if (r.status !== 200) throw new Error('فشل الدخول ' + role + ' ' + JSON.stringify(r.body)); return c; }
