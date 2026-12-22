// فحص المحادثة الفورية: يرسل جملة لكل نموذج، ويعرض هل يرد بصوت، وبأي سرعة.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const key = parseEnv(readFileSync(new URL('.env', import.meta.url), 'utf8')).GEMINI_API_KEY;
const URL_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=';
const MODELS = ['gemini-3.8-live', 'gemini-4-live', 'gemini-3.1-flash-live-preview', 'gemini-2.5-flash-native-audio-latest'];

function toWav(data) {
  const h = Buffer.alloc(44);
  h.write('RIFF');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24);
  h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function tryModel(model) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL_BASE + encodeURIComponent(key));
    const audio = [];
    let text = '';
    let asked = 0;
    let first = 0;
    const done = (status) => {
      clearTimeout(timer);
      ws.close();
      resolve({ status, first: first && first - asked, text, audio: Buffer.concat(audio) });
    };
    const timer = setTimeout(() => done(asked ? 'NO REPLY' : 'NO SETUP'), 20000);
    ws.onopen = () =>
      ws.send(JSON.stringify({
        setup: {
          model: `models/${model}`,
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } } },
          systemInstruction: { parts: [{ text: 'You are نمر, a witty Saudi assistant from Riyadh. Speak in a strong everyday Najdi dialect and accent, one short sentence.' }] },
          outputAudioTranscription: {},
        },
      }));
    ws.onmessage = async ({ data }) => {
      const msg = JSON.parse(typeof data === 'string' ? data : await data.text());
      if (msg.setupComplete) {
        asked = Date.now();
        ws.send(JSON.stringify({ realtimeInput: { text: 'هلا نمر، وش أخبارك اليوم؟' } }));
      }
      const content = msg.serverContent;
      for (const part of content?.modelTurn?.parts ?? []) {
        if (!part.inlineData) continue;
        first ||= Date.now();
        audio.push(Buffer.from(part.inlineData.data, 'base64'));
      }
      text += content?.outputTranscription?.text ?? '';
      if (content?.turnComplete) done(audio.length ? 'OK' : 'NO AUDIO');
    };
    ws.onerror = () => {}; // السبب يصل مع onclose
    ws.onclose = ({ code, reason }) => done(`CLOSED ${code} ${reason}`.replaceAll(key, '***').slice(0, 200));
  });
}

if (!key) {
  console.log('NO KEY');
  process.exit(1);
}
for (const model of MODELS) {
  const { status, first, text, audio } = await tryModel(model);
  console.log(`${model} | ${status} | ${first ? `${first}ms` : '-'} | ${text.trim()}`);
  if (!audio.length) continue;
  const file = join(tmpdir(), `nimr-${model}.wav`);
  writeFileSync(file, toWav(audio));
  try {
    execFileSync('afplay', [file]);
  } catch {
    console.log(`  ${file}`);
  }
}
console.log('DONE');
