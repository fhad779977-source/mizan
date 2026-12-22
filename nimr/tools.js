// أدوات نمر: معلومات حية من مصادر مجانية بلا مفاتيح، وذاكرة محفوظة في هذا الجهاز.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MEMORY_FILE = process.env.NIMR_MEMORY || fileURLToPath(new URL('memory.json', import.meta.url));
const MAX_FACTS = 100;
const TIMEOUT_MS = 4000;

const string = (description) => ({ type: 'STRING', description });
const declare = (name, description, properties = {}, required = Object.keys(properties)) => ({
  name,
  description,
  ...(Object.keys(properties).length && { parameters: { type: 'OBJECT', properties, required } }),
});

export const DECLARATIONS = [
  declare('get_weather', 'Current weather and 3-day forecast for a city.', { city: string('City name, e.g. الرياض') }),
  declare('get_prayer_times', 'Prayer times for a city (Umm al-Qura).', {
    city: string('City name'),
    date: string('YYYY-MM-DD, defaults to today'),
  }, ['city']),
  declare('get_exchange_rate', 'Currency exchange rate.', {
    from: string('ISO code, e.g. USD'),
    to: string('ISO code, e.g. SAR'),
  }),
  declare('get_news', 'Latest news headlines, optionally about a topic.', { topic: string('Topic to search for') }, []),
  declare('remember', 'Permanently save one short fact about the user: name, city, preference or appointment (with its full date). Call it when the user shares one or asks you to remember.', {
    fact: string('The fact, one short Arabic sentence'),
  }),
  declare('forget', 'Permanently delete saved facts the user asks you to forget.', {
    numbers: { type: 'ARRAY', items: { type: 'INTEGER' }, description: 'Numbers of the facts, as listed in your memory' },
  }),
];

/* ---------- الذاكرة ---------- */

export function readFacts() {
  let raw;
  try {
    raw = readFileSync(MEMORY_FILE, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return []; // لا توجد ذاكرة بعد
    throw err;
  }
  return JSON.parse(raw);
}

function writeFacts(facts) {
  // نكتب في ملف مؤقت ثم نبدّله، حتى لا تتلف الذاكرة لو انقطع الحفظ
  writeFileSync(`${MEMORY_FILE}.tmp`, JSON.stringify(facts, null, 2));
  renameSync(`${MEMORY_FILE}.tmp`, MEMORY_FILE);
}

/* ---------- المصادر ---------- */

async function getText(url, retry = true) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`source returned ${res.status}`);
    return await res.text();
  } catch (err) {
    if (!retry) throw err;
    await new Promise((resolve) => setTimeout(resolve, 700));
    return getText(url, false);
  }
}
const getJson = async (url) => JSON.parse(await getText(url));

// مدن المملكة جاهزة: أسرع، والمصدر لا يعرف بعضها بأسمائها الشائعة
const CITIES = Object.entries({
  الرياض: [24.71, 46.68], 'مكة المكرمة': [21.42, 39.83], 'المدينة المنورة': [24.47, 39.61], جدة: [21.54, 39.17],
  الدمام: [26.42, 50.1], الخبر: [26.28, 50.21], الظهران: [26.29, 50.11], الأحساء: [25.38, 49.59], الهفوف: [25.38, 49.59],
  الجبيل: [27.0, 49.66], القطيف: [26.56, 50.0], 'حفر الباطن': [28.43, 45.97], الطائف: [21.27, 40.42], أبها: [18.22, 42.51],
  'خميس مشيط': [18.3, 42.73], جازان: [16.89, 42.55], نجران: [17.49, 44.13], الباحة: [20.01, 41.47], بيشة: [20.0, 42.6],
  تبوك: [28.38, 36.57], ينبع: [24.09, 38.06], حائل: [27.52, 41.69], بريدة: [26.33, 43.97], عنيزة: [26.09, 43.99],
  الرس: [25.87, 43.5], سكاكا: [29.97, 40.21], عرعر: [30.98, 41.02], الخرج: [24.15, 47.31], المجمعة: [25.9, 45.35],
  الزلفي: [26.3, 44.8], شقراء: [25.24, 45.25], الدوادمي: [24.51, 44.39], 'وادي الدواسر': [20.49, 44.8],
}).map(([name, [latitude, longitude]]) => ({ name, country: 'السعودية', latitude, longitude, timezone: 'Asia/Riyadh' }));

const plainName = (name) => name.trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^ال/, '');

async function findCity(name) {
  const wanted = plainName(String(name));
  const known = CITIES.find((city) => {
    const own = plainName(city.name);
    return own === wanted || (['مكه المكرمه', 'مدينه المنوره'].includes(own) && own.split(' ')[0] === wanted);
  });
  if (known) return known;
  const query = new URLSearchParams({ name, count: 1, language: 'ar' });
  const { results } = await getJson(`https://geocoding-api.open-meteo.com/v1/search?${query}`);
  if (!results?.length) throw new Error(`city not found: ${name}`);
  return results[0];
}

const WEATHER = [
  [0, 'clear'], [3, 'partly cloudy'], [48, 'fog or haze'], [57, 'drizzle'], [67, 'rain'],
  [77, 'snow'], [82, 'rain showers'], [86, 'snow showers'], [99, 'thunderstorm'],
];
const describe = (code) => WEATHER.find(([max]) => code <= max)?.[1] ?? 'unknown';

const HANDLERS = {
  async get_weather({ city }) {
    const place = await findCity(city);
    const query = new URLSearchParams({
      latitude: place.latitude,
      longitude: place.longitude,
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code',
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
      forecast_days: 3,
      timezone: 'auto',
    });
    const { current, daily } = await getJson(`https://api.open-meteo.com/v1/forecast?${query}`);
    return {
      city: place.name,
      country: place.country,
      now: {
        temperature_c: current.temperature_2m,
        feels_like_c: current.apparent_temperature,
        humidity_percent: current.relative_humidity_2m,
        wind_kmh: current.wind_speed_10m,
        sky: describe(current.weather_code),
      },
      days: daily.time.map((date, i) => ({
        date,
        max_c: daily.temperature_2m_max[i],
        min_c: daily.temperature_2m_min[i],
        rain_chance_percent: daily.precipitation_probability_max[i],
        sky: describe(daily.weather_code[i]),
      })),
    };
  },

  async get_prayer_times({ city, date }) {
    const place = await findCity(city);
    // «اليوم» حسب توقيت المدينة نفسها
    const day = date || new Intl.DateTimeFormat('en-CA', { timeZone: place.timezone }).format(new Date());
    const query = new URLSearchParams({ latitude: place.latitude, longitude: place.longitude, method: 4 });
    const { data } = await getJson(`https://api.aladhan.com/v1/timings/${day.split('-').reverse().join('-')}?${query}`);
    const { Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha } = data.timings;
    return { city: place.name, date: day, times_24h: { Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha } };
  },

  async get_exchange_rate({ from, to }) {
    const [base, target] = [from, to].map((code) => String(code).trim().toUpperCase());
    if (!/^[A-Z]{3}$/.test(base)) throw new Error('unknown currency');
    const data = await getJson(`https://open.er-api.com/v6/latest/${base}`);
    const rate = data.rates?.[target];
    if (!rate) throw new Error('unknown currency');
    return { from: base, to: target, rate, updated: data.time_last_update_utc };
  },

  async get_news({ topic }) {
    const locale = 'hl=ar&gl=SA&ceid=SA:ar';
    const path = topic ? `/search?q=${encodeURIComponent(`${topic} when:7d`)}&` : '?';
    const xml = await getText(`https://news.google.com/rss${path}${locale}`);
    const decode = (text) =>
      text.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
    const field = (item, tag) => decode(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(item)?.[1] ?? '');
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    return { headlines: items.slice(0, 6).map((item) => ({ title: field(item, 'title'), published: field(item, 'pubDate') })) };
  },

  remember({ fact }) {
    const text = String(fact ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) throw new Error('empty fact');
    const facts = readFacts();
    if (facts.includes(text)) return { saved: true };
    if (facts.length >= MAX_FACTS) throw new Error('memory is full, ask the user what to forget');
    writeFacts([...facts, text]);
    return { saved: true };
  },

  forget({ numbers }) {
    const facts = readFacts();
    const removed = facts.filter((_, i) => numbers?.includes(i + 1));
    if (!removed.length) throw new Error('no such fact');
    writeFacts(facts.filter((fact) => !removed.includes(fact)));
    return { forgotten: removed };
  },
};

/** ينفّذ أداة ويعيد نتيجتها، والخطأ يرجع لنمر كنص ليخبر به المستخدم */
export async function runTool(name, args) {
  try {
    if (!Object.hasOwn(HANDLERS, name)) throw new Error('unknown tool');
    const result = await HANDLERS[name](args ?? {});
    console.log(`[أداة] ${name}`);
    return result;
  } catch (err) {
    console.error(`[أداة] ${name}: ${err.message}`);
    return { error: err.message };
  }
}

/** التاريخ الحالي وما يعرفه نمر عن المستخدم، يُضاف لتعليماته */
export function context() {
  const now = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short' }).format(new Date());
  let facts = [];
  try {
    facts = readFacts();
  } catch (err) {
    console.error(`[ذاكرة] تعذّرت القراءة: ${err.message}`);
  }
  const memory = facts.length ? facts.map((fact, i) => `${i + 1}. ${fact}`).join('\n') : 'Nothing yet.';
  return `Now: ${now}.\nYour saved memory about the user:\n${memory}`;
}
