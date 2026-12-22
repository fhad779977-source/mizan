import { Orb } from './orb.js';
import { Mic, Listener, Speaker } from './voice.js';

const $ = (id) => document.getElementById(id);
const MAX_MESSAGES = 20;
const SUBMIT_AFTER_FINAL = 350; // مهلة بعد الجملة المكتملة، ربما يكمل المستخدم كلامه
const SUBMIT_AFTER_PAUSE = 1300; // إذا سكت ولم يثبّت كروم النص
const GIVE_UP_AFTER = 12000; // صمت كامل: نرجع لانتظار كلمة «نمر»

const STATUS = { idle: '', listening: 'أسمعك…', thinking: 'أفكّر…', speaking: 'أتكلّم…' };
const MIC_ERRORS = {
  'not-allowed': 'المايك ممنوع. اسمح به من أيقونة القفل بجانب عنوان الصفحة ثم جرّب مرة ثانية.',
  'service-not-allowed': 'المتصفح منع خدمة التعرّف على الكلام. افتح الصفحة في متصفح\nGoogle Chrome',
  'audio-capture': 'ما لقيت مايك شغّال. تأكد من توصيله ومن إعدادات الصوت في جهازك.',
  'language-not-supported': 'متصفحك لا يدعم التعرّف على الكلام العربي. استخدم متصفح\nGoogle Chrome',
  network: 'خدمة التعرّف على الكلام ما ترد. تأكد من اتصالك بالإنترنت.',
};
const NO_VOICE =
  'ما لقيت صوتًا عربيًا في جهازك، فبيرد نمر كتابةً فقط.\nعلى ماك: الإعدادات، ثم تسهيلات الاستخدام، ثم المحتوى المنطوق، وحمّل صوتًا عربيًا.';

let state = 'idle';
let micOn = false;
let viaWakeWord = false;
let heard = '';
let submitTimer;
let silenceTimer;
let request;
let voiceWarned = false;
const history = [];

const orb = createOrb();
const mic = new Mic();
const speaker = new Speaker();
const listener = new Listener({ onText, onEnd: onListenerEnd, onError: onListenerError });

function createOrb() {
  try {
    return new Orb($('scene'), $('stage'));
  } catch (err) {
    console.error(err);
    showAlert('متصفحك ما قدر يشغّل الرسوميات ثلاثية الأبعاد. فعّل تسريع العتاد من إعدادات المتصفح.');
    return null;
  }
}

/* ---------- الواجهة ---------- */

function setState(next) {
  state = next;
  document.body.dataset.state = next;
  $('status').textContent = STATUS[next];
  $('hint').textContent =
    next !== 'idle' ? '' : micOn ? 'قل «نمر» أو اضغط المسافة' : 'اضغط المسافة أو الكرة وابدأ الكلام';
}

function setMicUi() {
  $('mic').setAttribute('aria-pressed', micOn);
  $('mic-label').textContent = micOn ? 'المايك شغّال' : 'المايك مقفل';
}

function showAlert(message) {
  $('alert-text').textContent = message;
  $('alert').hidden = false;
}

function hideAlert() {
  $('alert').hidden = true;
}

function addMessage(who, text) {
  $('empty')?.remove();
  const item = document.createElement('div');
  item.className = `msg ${who}`;
  const name = document.createElement('b');
  name.textContent = who === 'me' ? 'أنت' : 'نمر';
  const body = document.createElement('p');
  body.textContent = text;
  item.append(name, body);
  $('log').append(item);
  scrollLog();
  return body;
}

function scrollLog() {
  $('log').scrollTop = $('log').scrollHeight;
}

/** يفصل الجداول عن الكلام، ويزيل رموز التنسيق */
function toBlocks(text) {
  const blocks = [];
  for (const line of text.split('\n')) {
    const isRow = line.trim().startsWith('|');
    const type = isRow ? 'table' : 'text';
    if (blocks.at(-1)?.type !== type) blocks.push({ type, lines: [] });
    blocks.at(-1).lines.push(isRow ? line.trim() : line.replace(/\*\*|__|`|^#+\s*/g, ''));
  }
  return blocks
    .map(({ type, lines }) => ({ type, lines, text: lines.join('\n').trim() }))
    .filter((block) => block.text);
}

function tableText(table, separator) {
  const quote = (text) => (separator === ',' ? `"${text.replaceAll('"', '""')}"` : text);
  return [...table.rows].map((row) => [...row.cells].map((cell) => quote(cell.textContent)).join(separator)).join('\r\n');
}

function actionButton(label, run) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', async () => {
    button.textContent = await Promise.resolve().then(run).catch(() => 'ما ضبط، جرّب مرة ثانية');
    setTimeout(() => (button.textContent = label), 1800);
  });
  return button;
}

function buildTable(lines) {
  const table = document.createElement('table');
  const hasHeader = /^[|\s:-]+$/.test(lines[1] ?? '') && lines[1].includes('-');
  lines.forEach((line, i) => {
    if (hasHeader && i === 1) return; // سطر الفاصل
    const row = table.insertRow();
    for (const text of line.replace(/^\||\|$/g, '').split('|')) {
      const cell = document.createElement(hasHeader && i === 0 ? 'th' : 'td');
      cell.textContent = text.replace(/\*\*|`/g, '').trim();
      row.append(cell);
    }
  });
  const scroller = document.createElement('div');
  scroller.className = 'table';
  scroller.append(table);
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    actionButton('نسخ', async () => {
      await navigator.clipboard.writeText(tableText(table, '\t'));
      return 'تم النسخ';
    }),
    actionButton('تنزيل لإكسل', () => {
      const link = document.createElement('a');
      // العلامة في البداية تجعل إكسل يقرأ العربي صحيحًا
      link.href = URL.createObjectURL(new Blob(['\ufeff' + tableText(table, ',')], { type: 'text/csv' }));
      link.download = 'nimr-table.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return 'تم التنزيل';
    })
  );
  const wrapper = document.createElement('div');
  wrapper.append(scroller, actions);
  return wrapper;
}

async function typeReply(text) {
  const first = addMessage('nimr', '');
  const item = first.parentElement;
  first.remove();
  item.classList.add('typing');
  for (const block of toBlocks(text)) {
    if (block.type === 'table') {
      item.append(buildTable(block.lines));
      scrollLog();
      continue;
    }
    const body = document.createElement('p');
    item.append(body);
    await typeText(body, block.text);
  }
  item.classList.remove('typing');
}

function typeText(body, text) {
  const started = performance.now();
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      const count = Math.floor((performance.now() - started) / 45);
      body.textContent = text.slice(0, count);
      scrollLog();
      if (count < text.length) return;
      clearInterval(timer);
      resolve();
    }, 45);
  });
}

/* ---------- الاستماع ---------- */

async function openMic() {
  if (!Listener.supported) {
    showAlert(MIC_ERRORS['language-not-supported']);
    return false;
  }
  try {
    await mic.open();
  } catch (err) {
    mic.close();
    showAlert(MIC_ERRORS[err.name === 'NotFoundError' || err.name === 'NotReadableError' ? 'audio-capture' : 'not-allowed']);
    return false;
  }
  micOn = true;
  setMicUi();
  return true;
}

function closeMic() {
  micOn = false;
  mic.close();
  listener.stop();
  setMicUi();
  if (state === 'listening' || state === 'idle') goIdle();
}

function resetHeard() {
  clearTimeout(submitTimer);
  clearTimeout(silenceTimer);
  heard = '';
  $('partial').textContent = '';
}

function goIdle() {
  resetHeard();
  viaWakeWord = false;
  setState('idle');
  if (!micOn) return;
  listener.forget();
  listener.start(); // يبقى منتظرًا كلمة «نمر»
}

function goListen({ delay = 0, wake = false } = {}) {
  resetHeard();
  viaWakeWord = wake;
  setState('listening');
  if (!wake) listener.forget();
  listener.start(delay);
  silenceTimer = setTimeout(goIdle, GIVE_UP_AFTER);
}

const plain = (text) => text.replace(/[\u064B-\u0652\u0640]/g, '');
const WAKE = /(?:^|\s)(?:يا\s*)?(?:ال)?نمر(?=$|[\s،,.؟?!])[\s،,.؟?!]*/;

function onText(text, isFinal) {
  if (state === 'idle') {
    if (!WAKE.test(plain(text))) return;
    goListen({ wake: true });
  }
  if (state !== 'listening') return;

  if (viaWakeWord) {
    // «يا نمر وش الأخبار» في نفس واحد: نأخذ ما بعد الاسم
    const clean = plain(text);
    const match = clean.match(WAKE);
    text = match ? clean.slice(match.index + match[0].length).trim() : clean;
  }
  if (!text) return;
  heard = text;
  $('partial').textContent = text;
  clearTimeout(silenceTimer);
  clearTimeout(submitTimer);
  submitTimer = setTimeout(submit, isFinal ? SUBMIT_AFTER_FINAL : SUBMIT_AFTER_PAUSE);
}

function onListenerEnd() {
  if (state === 'listening' && heard) submit();
}

function onListenerError(code) {
  closeMic();
  showAlert(MIC_ERRORS[code] ?? MIC_ERRORS.network);
}

/* ---------- المحادثة ---------- */

async function askServer(messages, signal) {
  let res;
  try {
    res = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error('الخادم المحلي متوقف. شغّله من جديد ثم جرّب مرة ثانية.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.reply) throw new Error(data.message ?? 'صار خطأ غير متوقع. جرّب مرة ثانية.');
  return data.reply;
}

async function submit() {
  const text = heard;
  resetHeard();
  listener.stop(); // حتى لا يسمع نمر نفسه
  addMessage('me', text);
  setState('thinking');

  const current = (request = new AbortController());
  const messages = [...history, { role: 'user', text }].slice(-MAX_MESSAGES);
  let reply;
  try {
    reply = await askServer(messages, current.signal);
  } catch (err) {
    if (request !== current) return; // قاطعه المستخدم
    showAlert(err.message);
    goIdle();
    return;
  }
  if (request !== current) return;

  let typing;
  const result = await speaker.speak(reply, () => {
    hideAlert();
    history.push({ role: 'user', text }, { role: 'model', text: reply });
    history.splice(0, Math.max(history.length - MAX_MESSAGES, 0));
    setState('speaking');
    typing = typeReply(reply);
  });
  if (request !== current) return;
  if (result === 'no-voice' || result === 'failed') {
    if (!voiceWarned) showAlert(result === 'no-voice' ? NO_VOICE : 'تعذّر تشغيل الصوت هذه المرة. الرد مكتوب في المحادثة.');
    voiceWarned = true;
    await typing;
    if (request !== current) return;
  }
  if (micOn) goListen({ delay: 350 }); // مهلة حتى يتلاشى الصدى
  else goIdle();
}

/** المسافة أو الكرة: ابدأ، أو قاطع نمر، أو أوقف الاستماع */
async function activate() {
  if (state === 'listening') return goIdle();
  request?.abort();
  request = null;
  speaker.cancel();
  if (!micOn && !(await openMic())) return goIdle();
  goListen();
}

/* ---------- الأحداث ---------- */

addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.repeat || event.target.closest?.('button')) return;
  event.preventDefault();
  activate();
});
// بعد الضغط بالفأرة نزيل التركيز، لتبقى المسافة للكلام دائمًا
addEventListener('click', (event) => {
  if (event.detail > 0) event.target.closest?.('button')?.blur();
});
$('orb').addEventListener('click', activate);
$('alert-close').addEventListener('click', hideAlert);
$('mic').addEventListener('click', async () => {
  if (micOn) closeMic();
  else if ((await openMic()) && state === 'idle') goIdle();
});

function setOnline() {
  $('online').textContent = navigator.onLine ? 'ONLINE' : 'OFFLINE';
  $('online').classList.toggle('off', !navigator.onLine);
}
addEventListener('online', setOnline);
addEventListener('offline', setOnline);

const timeFormat = new Intl.DateTimeFormat('ar-SA', { hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
function tickClock() {
  const now = new Date();
  $('time').textContent = timeFormat.format(now);
  $('date').textContent = dateFormat.format(now);
}

/* ---------- حلقة الرسم ---------- */

const bars = Array.from({ length: 12 }, () => $('meter').appendChild(document.createElement('i')));
let last = performance.now();

function frame(now) {
  const dt = (now - last) / 1000;
  last = now;
  const micLevel = mic.read();
  const voiceLevel = speaker.read(dt);
  const level = { listening: micLevel, idle: micLevel * 0.35, speaking: voiceLevel, thinking: 0.12 }[state];
  bars.forEach((bar, i) => {
    const on = micLevel * bars.length > i;
    bar.style.transform = `scaleY(${on ? 0.35 + (i / bars.length) * 0.65 : 0.14})`;
    bar.style.opacity = on ? 1 : 0.35;
  });
  orb?.update(dt, level, state === 'thinking');
  requestAnimationFrame(frame);
}

setState('idle');
setMicUi();
setOnline();
tickClock();
setInterval(tickClock, 1000);
requestAnimationFrame(frame);

fetch('/health')
  .then((res) => res.json())
  .then((health) => health.ok || showAlert(health.message))
  .catch(() => {});
