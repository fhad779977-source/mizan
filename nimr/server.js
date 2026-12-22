// خادم محلي واحد: يعرض الواجهة عبر Vite ويمرّر المحادثة إلى Gemini.
// المفتاح يبقى هنا ولا يصل للمتصفح أبدًا.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import express from 'express';
import { createServer as createVite } from 'vite';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-3.8-flash';
const BACKUP_MODEL = 'gemini-3.5-flash-lite'; // مجاني أيضًا، يُستخدم عند الزحمة أو انتهاء الحصة
const MAX_MESSAGES = 20;
const TIMEOUT_MS = 9000; // لكل نموذج
const REST_MS = 5 * 60 * 1000; // إذا تعثّر الأساسي نبدأ بالاحتياطي هذه المدة
const SYSTEM_PROMPT =
  'You are نمر, a witty Saudi personal assistant. Reply in Saudi Najdi dialect, short (1–3 sentences), friendly, a bit playful.';

// الكلمات الإنجليزية في سطر مستقل حتى لا يختل اتجاه النص
const ERRORS = {
  missing_key:
    'مفتاح الذكاء الاصطناعي غير موجود.\nانسخ الملف\n.env.example\nباسم\n.env\nوضع مفتاحك المجاني فيه، ثم جرّب مرة ثانية.',
  bad_key: 'المفتاح غير صحيح أو غير مفعّل.\nتأكد منه داخل الملف\n.env\nثم جرّب مرة ثانية.',
  quota: 'خلصت الحصة المجانية مؤقتًا. انتظر دقيقة ثم جرّب، وإذا استمرت الرسالة فالحصة اليومية انتهت.',
  model: 'النموذج المطلوب غير متاح. راجع اسم النموذج داخل الملف\n.env',
  timeout: 'الرد تأخّر كثيرًا. جرّب مرة ثانية.',
  network: 'ما قدرت أوصل لخدمة الذكاء الاصطناعي. تأكد من اتصالك بالإنترنت.',
  empty: 'ما وصلني رد على هذا الكلام. جرّب تصيغه بطريقة ثانية.',
  bad_request: 'الطلب غير مفهوم. حدّث الصفحة وجرّب مرة ثانية.',
  upstream: 'خدمة الذكاء الاصطناعي فيها مشكلة الآن. جرّب بعد قليل.',
};

// تُقرأ الإعدادات عند كل طلب، فإضافة المفتاح لا تحتاج إعادة تشغيل
function config() {
  let file = {};
  try {
    file = parseEnv(readFileSync(new URL('.env', import.meta.url), 'utf8'));
  } catch {
    // لا يوجد ملف .env بعد
  }
  const get = (name) => (process.env[name] || file[name] || '').trim();
  return {
    key: get('GEMINI_API_KEY'),
    model: get('GEMINI_MODEL') || DEFAULT_MODEL,
    port: Number(get('PORT')) || 5173,
  };
}

function toContents(messages) {
  if (!Array.isArray(messages)) return null;
  const valid = messages.every(
    (m) => m && ['user', 'model'].includes(m.role) && typeof m.text === 'string' && m.text.trim()
  );
  if (!valid || messages.at(-1)?.role !== 'user') return null;
  const recent = messages.slice(-MAX_MESSAGES);
  while (recent[0].role !== 'user') recent.shift(); // المحادثة يجب أن تبدأ بالمستخدم
  return recent.map((m) => ({ role: m.role, parts: [{ text: m.text.slice(0, 4000) }] }));
}

async function askGemini(model, key, contents) {
  let res;
  let data;
  try {
    res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig: { maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: 'low' } },
      }),
    });
    data = await res.json().catch(() => ({}));
  } catch (err) {
    console.error(`[Gemini] ${model}: ${err.name} ${err.cause?.code ?? ''}`);
    return { error: err.name === 'TimeoutError' ? 'timeout' : 'network' };
  }

  if (!res.ok) {
    console.error(`[Gemini] ${model} ${res.status}: ${data.error?.message ?? ''}`);
    const reasons = (data.error?.details ?? []).map((d) => d.reason);
    if (reasons.includes('API_KEY_INVALID') || res.status === 401 || res.status === 403) return { error: 'bad_key' };
    if (res.status === 429) return { error: 'quota' };
    if (res.status === 404) return { error: 'model' };
    return { error: 'upstream' };
  }

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const reply = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
  return reply ? { reply } : { error: 'empty' };
}

let restUntil = 0;

/** يجرّب النموذجين بالترتيب، ويعيد أول رد ناجح */
async function reply(model, key, contents) {
  const order = Date.now() < restUntil ? [BACKUP_MODEL, model] : [model, BACKUP_MODEL];
  let firstError;
  for (const name of new Set(order)) {
    const result = await askGemini(name, key, contents);
    if (result.reply) return result;
    firstError ??= result;
    if (!['quota', 'model', 'upstream', 'timeout'].includes(result.error)) break;
    if (name === model) restUntil = Date.now() + REST_MS;
  }
  return firstError;
}

const fail = (res, status, code) => res.status(status).json({ error: code, message: ERRORS[code] });

const app = express();

app.get('/health', (_req, res) => {
  const hasKey = Boolean(config().key);
  res.json(hasKey ? { ok: true } : { ok: false, error: 'missing_key', message: ERRORS.missing_key });
});

app.post('/chat', express.json({ limit: '200kb' }), async (req, res) => {
  const { key, model } = config();
  if (!key) return fail(res, 503, 'missing_key');
  const contents = toContents(req.body?.messages);
  if (!contents) return fail(res, 400, 'bad_request');

  const result = await reply(model, key, contents);
  if (result.error) return fail(res, 502, result.error);
  res.json({ reply: result.reply });
});

app.use('/chat', (err, _req, res, _next) => fail(res, 400, 'bad_request'));

const { port } = config();
const server = app.listen(port, '127.0.0.1', async (err) => {
  if (err) {
    console.error(err.code === 'EADDRINUSE' ? `المنفذ ${port} مستخدم. غيّر PORT داخل .env` : err);
    process.exit(1);
  }
  const vite = await createVite({ root: ROOT, configFile: false, appType: 'spa', server: { middlewareMode: true, hmr: { server } } });
  app.use(vite.middlewares);
  console.log(`\n  نمر جاهز:\n  http://localhost:${port}\n`);
  if (!config().key) console.log('  تنبيه: لا يوجد مفتاح GEMINI_API_KEY في ملف .env\n');
});
