// كل ما يخص الصوت: مستوى المايك، تحويل الكلام لنص، ونطق الرد.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

/** مستوى الصوت 0..1 بين حدّين بالديسيبل */
function loudness(analyser, samples, floor, ceiling) {
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const s of samples) sum += s * s;
  const db = 20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-6);
  return Math.min(Math.max((db - floor) / (ceiling - floor), 0), 1);
}

export class Mic {
  level = 0;

  async open() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.context = new AudioContext();
    await this.context.resume();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.context.createMediaStreamSource(this.stream).connect(this.analyser);
  }

  close() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.context?.close();
    this.stream = this.context = this.analyser = null;
    this.level = 0;
  }

  read() {
    if (!this.analyser) return 0;
    this.level = loudness(this.analyser, this.samples, -52, -14);
    return this.level;
  }
}

/** يغلّف Web Speech API ويعيد تشغيله تلقائيًا ما دام مطلوبًا */
export class Listener {
  static supported = Boolean(Recognition);
  wanted = false;
  running = false;
  skip = 0; // نتائج سابقة نتجاهلها
  failures = 0;

  constructor({ onText, onEnd, onError }) {
    if (!Recognition) return;
    this.onEnd = onEnd;
    const rec = (this.rec = new Recognition());
    rec.lang = 'ar-SA';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      if (!this.wanted) return;
      this.failures = 0;
      this.count = event.results.length;
      const fresh = [...event.results].slice(this.skip);
      const text = fresh.map((r) => r[0].transcript.trim()).join(' ').trim();
      if (text) onText(text, fresh.every((r) => r.isFinal));
    };
    rec.onerror = ({ error }) => {
      if (error === 'aborted' || error === 'no-speech') return;
      this.failures++;
      const fatal = ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(error);
      if (fatal || this.failures >= 3) {
        this.wanted = false;
        onError(error);
      }
    };
    rec.onend = () => {
      this.running = false;
      this.skip = this.count = 0;
      if (!this.wanted) return;
      this.onEnd();
      this.schedule(250 + this.failures * 1000);
    };
  }

  start(delay = 0) {
    this.wanted = true;
    this.schedule(delay);
  }

  schedule(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.wanted || this.running) return;
      this.skip = this.count = 0;
      this.running = true;
      try {
        this.rec.start();
      } catch {
        this.running = false;
        this.schedule(400);
      }
    }, delay);
  }

  /** تجاهل كل ما سُمع حتى الآن */
  forget() {
    this.skip = this.count || 0;
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.timer);
    if (this.running) this.rec.abort();
  }
}

const VOICE_RATE = 24000;

const synth = window.speechSynthesis;
synth?.getVoices(); // كروم يحمّل الأصوات متأخرًا، فنبدأ التحميل مبكرًا

async function voiceFor(text) {
  if (!synth) return null;
  const pick = () => {
    const voices = synth.getVoices();
    const norm = (v) => v.lang.replace('_', '-').toLowerCase();
    const [exact, language] = /\p{Script=Arabic}/u.test(text) ? ['ar-sa', 'ar'] : ['en-us', 'en'];
    return voices.find((v) => norm(v) === exact) || voices.find((v) => norm(v).startsWith(language));
  };
  if (!synth.getVoices().length) {
    await new Promise((resolve) => {
      synth.addEventListener('voiceschanged', resolve, { once: true });
      setTimeout(resolve, 1000);
    });
  }
  return pick() || null;
}

// جمل قصيرة: كروم يقطع النطق الطويل، والرموز التعبيرية تُقرأ بأسمائها
const speakable = (text) =>
  text.replace(/^\s*\|.*$/gm, ' ') // الجداول تُعرض ولا تُقرأ
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f*_#`[\]|]/gu, ' ').replace(/\s+/g, ' ').trim();

function toSentences(text) {
  return (speakable(text).match(/[^.!؟?…]+[.!؟?…]*/g) ?? []).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/**
 * ينطق النص بالصوت الطبيعي من الخادم، وإذا لم يتوفر فبصوت الجهاز.
 * الطبيعي نحلّل مستواه فعليًا، أما صوت الجهاز فنولّد له غلافًا لأن المتصفح لا يتيح تحليله.
 */
export class Speaker {
  sources = new Set(); // مقاطع الصوت الطبيعي المجدولة
  talking = false;
  accent = 0;
  time = 0;

  /**
   * @param onStart يُستدعى عندما يجهز الصوت
   * @returns 'done' | 'cancelled' | 'no-voice' | 'failed'
   */
  async speak(text, onStart) {
    this.cancel();
    const turn = (this.turn = Symbol());
    const stream = await this.open(speakable(text));
    if (this.turn !== turn) return 'cancelled';
    onStart();
    if (stream) {
      await this.play(stream);
      return this.turn === turn ? 'done' : 'cancelled';
    }
    const voice = await voiceFor(text);
    if (this.turn !== turn) return 'cancelled';
    if (!voice) return 'no-voice';
    for (const sentence of toSentences(text)) {
      const result = await this.say(sentence, voice);
      if (this.turn !== turn) return 'cancelled';
      if (result === 'failed') return 'failed';
    }
    return 'done';
  }

  /** يفتح بث الصوت الطبيعي وينتظر أول مقطع، أو يعيد null لننطق بصوت الجهاز */
  async open(text) {
    if (!text) return null;
    const loading = (this.loading = new AbortController());
    try {
      const res = await fetch('/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: loading.signal,
      });
      if (res.status !== 200) return null;
      if (!this.context) {
        this.context = new AudioContext();
        this.analyser = this.context.createAnalyser();
        this.analyser.fftSize = 1024;
        this.samples = new Float32Array(this.analyser.fftSize);
        this.analyser.connect(this.context.destination);
      }
      await this.context.resume();
      const reader = res.body.getReader();
      const { value } = await reader.read();
      return value ? { first: value, reader } : null;
    } catch {
      return null;
    }
  }

  /** يشغّل المقاطع متصلة فور وصولها */
  async play({ first, reader }) {
    const turn = this.turn;
    let next = this.context.currentTime + 0.12; // هامش بسيط يمنع التقطيع
    let odd = new Uint8Array(0);
    let bytes = first;
    while (bytes && this.turn === turn) {
      // العينة بايتان، وقد ينقسم المقطع في منتصفها
      const joined = new Uint8Array(odd.length + bytes.length);
      joined.set(odd);
      joined.set(bytes, odd.length);
      const count = joined.length >> 1;
      odd = joined.slice(count * 2);
      if (count) {
        const view = new DataView(joined.buffer);
        const buffer = this.context.createBuffer(1, count, VOICE_RATE);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.connect(this.analyser);
        source.onended = () => this.sources.delete(source);
        next = Math.max(next, this.context.currentTime + 0.05);
        source.start(next);
        next += buffer.duration;
        this.sources.add(source);
      }
      bytes = (await reader.read().catch(() => ({}))).value;
    }
    while (this.turn === turn && this.context.currentTime < next && this.context.state === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  say(sentence, voice) {
    return new Promise((resolve) => {
      const utterance = (this.current = new SpeechSynthesisUtterance(sentence)); // المرجع يمنع حذفه قبل onend
      const finish = (result) => {
        clearTimeout(guard);
        if (this.current === utterance) this.talking = false;
        resolve(result);
      };
      // أحيانًا لا يصل حدث النهاية، فلا نعلق للأبد
      const guard = setTimeout(() => {
        synth.cancel();
        finish('failed');
      }, 6000 + sentence.length * 200);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 1.05;
      utterance.onstart = () => {
        this.talking = true;
        this.accent = 1;
      };
      utterance.onboundary = () => (this.accent = 1);
      utterance.onend = () => finish('done');
      utterance.onerror = () => finish('failed');
      synth.speak(utterance);
    });
  }

  cancel() {
    this.turn = null;
    this.talking = false;
    this.loading?.abort();
    this.sources.forEach((source) => source.stop());
    this.sources.clear();
    synth?.cancel();
  }

  /** المستوى الفعلي للصوت الطبيعي، أو غلاف يشبه المقاطع: نبضات سريعة + دفعة عند بداية كل كلمة */
  read(dt) {
    if (this.sources.size) return loudness(this.analyser, this.samples, -45, -10);
    this.time += dt;
    this.accent *= Math.exp(-dt * 7);
    if (!this.talking) return 0;
    const t = this.time;
    const syllable = Math.abs(Math.sin(t * 13 + Math.sin(t * 3.1) * 1.8));
    const phrase = 0.6 + 0.4 * Math.sin(t * 2.3 + Math.sin(t * 0.9) * 2);
    return Math.min(0.18 + syllable * phrase * 0.5 + this.accent * 0.32, 1);
  }
}
