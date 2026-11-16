// سجل التدقيق: كل إضافة أو تعديل أو إلغاء ينسجل بمين ومتى وقبل وبعد.
// الجدول محمي بقوادح تمنع الحذف والتعديل.

export function auditStmt(env, ctx, action, entity, entityId, before, after) {
  return env.DB.prepare(`INSERT INTO audit_log (at, user_id, user_name, action, entity, entity_id, before_json, after_json, ip)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`).bind(
    new Date().toISOString(),
    ctx?.user?.id ?? null,
    ctx?.user?.name ?? 'النظام',
    action,
    entity,
    entityId === null || entityId === undefined ? null : String(entityId),
    before ? JSON.stringify(redact(before)) : null,
    after ? JSON.stringify(redact(after)) : null,
    ctx?.ip ?? null
  );
}

export async function audit(env, ctx, action, entity, entityId, before, after) {
  await auditStmt(env, ctx, action, entity, entityId, before, after).run();
}

function redact(obj) {
  const o = { ...obj };
  for (const k of ['password_hash', 'password_salt', 'password_iter', 'token_hash', 'csrf']) if (k in o) o[k] = '••••';
  return o;
}

/** الفرق بين نسختين: فقط الحقول اللي تغيرت */
export function diff(before, after) {
  const b = {}, a = {};
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])) { b[k] = before?.[k] ?? null; a[k] = after?.[k] ?? null; }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}
