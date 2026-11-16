// المشتركين ومسار التفعيل
import { json, readJson, bad, notFound, str, oneOf, int } from '../lib/http.js';
import { audit, auditStmt, diff } from '../lib/audit.js';
import { can } from '../lib/perm.js';
import { STAGES } from '../lib/reports.js';
import { toRiyal } from '../lib/finance.js';

export const CATEGORIES = ['وسيط', 'مكتب', 'شركة', 'مالك', 'مقدم خدمة'];
const CHANNELS = ['اتصال', 'واتساب', 'زيارة', 'اجتماع', 'إيميل', 'أخرى'];
const now = () => new Date().toISOString();

function parseSubscriber(body, partial = false) {
  const out = {};
  const req = !partial;
  if (!partial || 'name' in body) out.name = str(body.name, { name: 'الاسم', max: 120, required: true });
  if (!partial || 'category' in body) out.category = oneOf(body.category, CATEGORIES, 'الفئة');
  if (!partial || 'phone' in body) out.phone = str(body.phone, { name: 'الجوال', max: 15, pattern: /^(05\d{8}|\+9665\d{8})$/ });
  if (!partial || 'fal_license' in body) out.fal_license = str(body.fal_license, { name: 'رقم رخصة فال', max: 20, pattern: /^\d{6,15}$/ });
  if (!partial || 'staff_id' in body) out.staff_id = int(body.staff_id, { name: 'المسؤول من الفريق', min: 1 });
  if (!partial || 'district' in body) out.district = str(body.district, { name: 'الحي', max: 60 });
  if (!partial || 'notes' in body) out.notes = str(body.notes, { name: 'الملاحظات', max: 1000 });
  if (req && body.stage !== undefined) out.stage = oneOf(body.stage, ['تواصل', 'تحقق', 'مفعّل'], 'المرحلة');
  return out;
}

async function checkStaff(env, id) {
  if (id == null) return;
  const s = await env.DB.prepare('SELECT id FROM staff WHERE id = ?1 AND active = 1').bind(id).first();
  if (!s) throw bad('الموظف المسؤول غير موجود');
}

export default [
  {
    method: 'GET', path: '/api/subscribers', cap: 'subscribers.read',
    async handler(request, ctx) {
      const q = ctx.url.searchParams;
      const where = [], binds = [];
      const add = (sql, v) => { binds.push(v); where.push(sql.replace('?', '?' + binds.length)); };
      const search = (q.get('q') || '').trim().slice(0, 60);
      if (search) {
        // instr بدل LIKE: بدون محارف خاصة، وبدون حد طول النمط في D1 (50 بايت)
        binds.push(search.toLowerCase());
        const n = binds.length;
        where.push(`(instr(lower(s.name), ?${n}) > 0 OR instr(coalesce(s.phone, ''), ?${n}) > 0 OR instr(coalesce(s.fal_license, ''), ?${n}) > 0)`);
      }
      if (q.get('category')) add('s.category = ?', oneOf(q.get('category'), CATEGORIES, 'الفئة'));
      if (q.get('stage')) add('s.stage = ?', oneOf(q.get('stage'), STAGES, 'المرحلة'));
      if (q.get('staff')) add('s.staff_id = ?', int(q.get('staff'), { name: 'الموظف', min: 1 }));
      if (q.get('district')) add('s.district = ?', str(q.get('district'), { name: 'الحي', max: 60 }));
      const page = Math.max(1, Number(q.get('page')) || 1), size = Math.min(200, Math.max(10, Number(q.get('size')) || 50));
      const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const [rows, total, counts] = await Promise.all([
        ctx.env.DB.prepare(`SELECT s.id, s.name, s.category, s.phone, s.fal_license, s.stage, s.district, s.staff_id, st.name AS staff_name, s.updated_at,
            (SELECT MAX(end_date) FROM subscriptions x WHERE x.subscriber_id = s.id AND x.status = 'قائم') AS sub_end
          FROM subscribers s LEFT JOIN staff st ON st.id = s.staff_id ${w}
          ORDER BY s.updated_at DESC, s.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`).bind(...binds).all(),
        ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM subscribers s ${w}`).bind(...binds).first(),
        ctx.env.DB.prepare(`SELECT stage, COUNT(*) AS n FROM subscribers s ${w} GROUP BY stage`).bind(...binds).all()
      ]);
      const districts = await ctx.env.DB.prepare(`SELECT DISTINCT district FROM subscribers WHERE district IS NOT NULL ORDER BY district`).all();
      return json({ rows: rows.results, total: total.n, page, size, stageCounts: Object.fromEntries(counts.results.map(r => [r.stage, r.n])), districts: districts.results.map(r => r.district) });
    }
  },
  {
    method: 'POST', path: '/api/subscribers', cap: 'subscribers.write',
    async handler(request, ctx) {
      const data = parseSubscriber(await readJson(request));
      await checkStaff(ctx.env, data.staff_id);
      if (data.phone) {
        const dup = await ctx.env.DB.prepare('SELECT id, name FROM subscribers WHERE phone = ?1').bind(data.phone).first();
        if (dup) throw bad(`الجوال مسجل مسبقًا للمشترك «${dup.name}»`);
      }
      const t = now(), stage = data.stage || 'تواصل';
      const row = await ctx.env.DB.prepare(`INSERT INTO subscribers (name, category, phone, fal_license, staff_id, stage, district, notes, activated_at, created_at, updated_at, created_by)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10,?11) RETURNING *`)
        .bind(data.name, data.category, data.phone, data.fal_license, data.staff_id, stage, data.district, data.notes, stage === 'مفعّل' ? t : null, t, ctx.user.id).first();
      const stmts = [ctx.env.DB.prepare('INSERT INTO stage_history (subscriber_id, from_stage, to_stage, at, by_user) VALUES (?1, NULL, ?2, ?3, ?4)').bind(row.id, 'تواصل', t, ctx.user.id)];
      if (stage !== 'تواصل') {
        for (const st of STAGES.slice(1, STAGES.indexOf(stage) + 1)) stmts.push(ctx.env.DB.prepare('INSERT INTO stage_history (subscriber_id, from_stage, to_stage, at, by_user) VALUES (?1, ?2, ?3, ?4, ?5)').bind(row.id, STAGES[STAGES.indexOf(st) - 1], st, t, ctx.user.id));
      }
      stmts.push(auditStmt(ctx.env, ctx, 'إضافة', 'subscribers', row.id, null, row));
      await ctx.env.DB.batch(stmts);
      return json(row, 201);
    }
  },
  {
    method: 'GET', path: '/api/subscribers/:id', cap: 'subscribers.read',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const s = await ctx.env.DB.prepare('SELECT s.*, st.name AS staff_name FROM subscribers s LEFT JOIN staff st ON st.id = s.staff_id WHERE s.id = ?1').bind(id).first();
      if (!s) throw notFound('المشترك غير موجود');
      const finance = can(ctx.user.role, 'subscriptions.read');
      const [subs, extra, contacts, history] = await Promise.all([
        ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE subscriber_id = ?1 ORDER BY payment_date DESC, id DESC').bind(id).all(),
        finance ? ctx.env.DB.prepare('SELECT * FROM extra_income WHERE subscriber_id = ?1 ORDER BY income_date DESC').bind(id).all() : { results: [] },
        ctx.env.DB.prepare('SELECT c.*, u.name AS by_name FROM contact_log c LEFT JOIN users u ON u.id = c.by_user WHERE subscriber_id = ?1 ORDER BY at DESC').bind(id).all(),
        ctx.env.DB.prepare('SELECT h.*, u.name AS by_name FROM stage_history h LEFT JOIN users u ON u.id = h.by_user WHERE subscriber_id = ?1 ORDER BY at, id').bind(id).all()
      ]);
      const money = r => finance ? { ...r, list_price: toRiyal(r.list_price), discount_amount: toRiyal(r.discount_amount), net_amount: toRiyal(r.net_amount), vat_amount: toRiyal(r.vat_amount), total_amount: toRiyal(r.total_amount) }
        // العلاقات العامة وخدمة العملاء: التواريخ والحالة بدون مبالغ
        : { id: r.id, package_name: r.package_name, payment_date: r.payment_date, start_date: r.start_date, end_date: r.end_date, status: r.status, reverses_id: r.reverses_id };
      return json({
        subscriber: s,
        subscriptions: subs.results.map(money),
        extra_income: extra.results.map(r => ({ ...r, net_amount: toRiyal(r.net_amount), vat_amount: toRiyal(r.vat_amount), total_amount: toRiyal(r.total_amount) })),
        contacts: contacts.results, history: history.results
      });
    }
  },
  {
    method: 'PATCH', path: '/api/subscribers/:id', cap: 'subscribers.write',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const before = await ctx.env.DB.prepare('SELECT * FROM subscribers WHERE id = ?1').bind(id).first();
      if (!before) throw notFound('المشترك غير موجود');
      const data = parseSubscriber(await readJson(request), true);
      await checkStaff(ctx.env, data.staff_id);
      if (data.phone && data.phone !== before.phone) {
        const dup = await ctx.env.DB.prepare('SELECT id FROM subscribers WHERE phone = ?1 AND id <> ?2').bind(data.phone, id).first();
        if (dup) throw bad('الجوال مسجل لمشترك آخر');
      }
      const keys = Object.keys(data);
      if (!keys.length) throw bad('ما فيه تعديل');
      const after = { ...before, ...data, updated_at: now() };
      const d = diff(before, after);
      if (!d.changed) return json(before);
      const sets = [...keys, 'updated_at'].map((k, i) => `${k} = ?${i + 1}`).join(', ');
      await ctx.env.DB.batch([
        ctx.env.DB.prepare(`UPDATE subscribers SET ${sets} WHERE id = ?${keys.length + 2}`).bind(...keys.map(k => data[k]), after.updated_at, id),
        auditStmt(ctx.env, ctx, 'تعديل', 'subscribers', id, d.before, d.after)
      ]);
      return json(after);
    }
  },
  {
    method: 'POST', path: '/api/subscribers/:id/stage', cap: 'subscribers.write',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const body = await readJson(request);
      const stage = oneOf(body.stage, STAGES, 'المرحلة');
      if (stage === 'مدفوع') throw bad('مرحلة «مدفوع» تتحدد تلقائيًا عند تسجيل اشتراك');
      const s = await ctx.env.DB.prepare('SELECT * FROM subscribers WHERE id = ?1').bind(id).first();
      if (!s) throw notFound('المشترك غير موجود');
      if (s.stage === stage) return json(s);
      if (s.stage === 'مدفوع') {
        const active = await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE subscriber_id = ?1 AND status = 'قائم'`).bind(id).first();
        if (active.n > 0) throw bad('المشترك عنده اشتراك قائم. ألغِ الاشتراك بقيد عكسي أول');
      }
      const t = now();
      const stmts = [ctx.env.DB.prepare('UPDATE subscribers SET stage = ?1, updated_at = ?2, activated_at = COALESCE(activated_at, CASE WHEN ?1 = \'مفعّل\' THEN ?2 END) WHERE id = ?3').bind(stage, t, id)];
      // التقدّم عبر مراحل متخطاة يُسجَّل لكل مرحلة (حتى تنحسب التفعيلات صح)
      const from = STAGES.indexOf(s.stage), to = STAGES.indexOf(stage);
      const path = to > from ? STAGES.slice(from + 1, to + 1) : [stage];
      let prev = s.stage;
      for (const st of path) { stmts.push(ctx.env.DB.prepare('INSERT INTO stage_history (subscriber_id, from_stage, to_stage, at, by_user) VALUES (?1,?2,?3,?4,?5)').bind(id, prev, st, t, ctx.user.id)); prev = st; }
      stmts.push(auditStmt(ctx.env, ctx, 'تغيير المرحلة', 'subscribers', id, { stage: s.stage }, { stage }));
      await ctx.env.DB.batch(stmts);
      return json({ ...s, stage, updated_at: t });
    }
  },
  {
    method: 'POST', path: '/api/subscribers/:id/contacts', cap: 'subscribers.write',
    async handler(request, ctx) {
      const id = int(ctx.params.id, { name: 'المعرف', min: 1, required: true });
      const body = await readJson(request);
      const channel = oneOf(body.channel, CHANNELS, 'طريقة التواصل');
      const note = str(body.note, { name: 'الملاحظة', max: 1000, required: true });
      const s = await ctx.env.DB.prepare('SELECT id FROM subscribers WHERE id = ?1').bind(id).first();
      if (!s) throw notFound('المشترك غير موجود');
      const row = await ctx.env.DB.prepare('INSERT INTO contact_log (subscriber_id, at, channel, note, by_user) VALUES (?1,?2,?3,?4,?5) RETURNING *').bind(id, now(), channel, note, ctx.user.id).first();
      await ctx.env.DB.batch([
        ctx.env.DB.prepare('UPDATE subscribers SET updated_at = ?1 WHERE id = ?2').bind(row.at, id),
        auditStmt(ctx.env, ctx, 'إضافة', 'contact_log', row.id, null, row)
      ]);
      return json(row, 201);
    }
  }
];
