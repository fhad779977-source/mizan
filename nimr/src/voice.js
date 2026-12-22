// كل ما يخص الصوت: مستوى المايك، تحويل الكلام لنص، ونطق الرد.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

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
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const s of this.samples) sum += s * s;
    const db = 20 * Math.log10(Math.sqrt(sum / this.samples.length) + 1e-6);
    this.level = Math.min(Math.max((db + 52) / 38, 0), 1); // من ‎-52 إلى ‎-14 ديسيبل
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

const synth = window.speechSynthesis;
synth?.getVoices(); // كروم يحمّل الأصوات متأخرًا، فنبدأ التحميل مبكرًا

async function arabicVoice() {
  if (!synth) return null;
  const pick = () => {
    const voices = synth.getVoices();
    const norm = (v) => v.lang.replace('_', '-').toLowerCase();
    return voices.find((v) => norm(v) === 'ar-sa') || voices.find((v) => norm(v).startsWith('ar'));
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
function toSentences(text) {
  const clean = text.replace(/[\p{Extended_Pictographic}\u200d\ufe0f*_#`]/gu, ' ').replace(/\s+/g, ' ').trim();
  return (clean.match(/[^.!؟?…]+[.!؟?…]*/g) ?? []).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** ينطق النص، ويولّد غلافًا صوتيًا لأن صوت المتصفح لا يمكن تحليله مباشرة */
export class Speaker {
  talking = false;
  accent = 0;
  time = 0;

  /** @returns 'done' | 'cancelled' | 'no-voice' | 'failed' */
  async speak(text) {
    this.cancel();
    const turn = (this.turn = Symbol());
    const voice = await arabicVoice();
    if (this.turn !== turn) return 'cancelled';
    if (!voice) return 'no-voice';
    for (const sentence of toSentences(text)) {
      const result = await this.say(sentence, voice);
      if (this.turn !== turn) return 'cancelled';
      if (result === 'failed') return 'failed';
    }
    return 'done';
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
    synth?.cancel();
  }

  /** غلاف يشبه المقاطع الصوتية: نبضات سريعة + دفعة عند بداية كل كلمة */
  read(dt) {
    this.time += dt;
    this.accent *= Math.exp(-dt * 7);
    if (!this.talking) return 0;
    const t = this.time;
    const syllable = Math.abs(Math.sin(t * 13 + Math.sin(t * 3.1) * 1.8));
    const phrase = 0.6 + 0.4 * Math.sin(t * 2.3 + Math.sin(t * 0.9) * 2);
    return Math.min(0.18 + syllable * phrase * 0.5 + this.accent * 0.32, 1);
  }
}
