/* Makes the speech, away from the page so typing never stutters.
 * Voice: Kokoro-82M "Heart" (af_heart), Apache 2.0, the same voice as The Bonobo Code.
 * The voice files are downloaded here; the text being read is never sent out. */
const LIB = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let loading = null;

function load() {
  return loading || (loading = (async () => {
    const { KokoroTTS } = await import(LIB);
    const tts = await KokoroTTS.from_pretrained(MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p) => {
        if (p.status === 'progress' && /\.onnx$/.test(p.file || '') && p.total) postMessage({ type: 'progress', part: p.loaded / p.total });
      }
    });
    // A first word gets the slow one-time setup out of the way.
    await tts.generate('Ready.', { voice: 'af_heart' });
    postMessage({ type: 'ready' });
    return tts;
  })().catch((e) => { loading = null; throw e; }));
}

// Trim the long silence the voice leaves around each piece, and pack as WAV.
function wav(audio, rate, tail) {
  let a = 0, b = audio.length;
  while (a < b && Math.abs(audio[a]) < 0.01) a++;
  while (b > a && Math.abs(audio[b - 1]) < 0.01) b--;
  a = Math.max(0, a - Math.round(rate * 0.05));
  const keep = Math.min(audio.length, b + Math.round(rate * 0.06));
  const n = keep - a + Math.round(rate * tail);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = a; i < keep; i++) v.setInt16(44 + (i - a) * 2, Math.max(-1, Math.min(1, audio[i])) * 32767, true);
  return { buffer: v.buffer, seconds: n / rate };
}

onmessage = async (e) => {
  const { type, id, text, tail } = e.data;
  try {
    const tts = await load();
    if (type !== 'make') return;
    const t0 = performance.now();
    const out = await tts.generate(text, { voice: 'af_heart', speed: 0.93 }); // the book's pace
    const w = wav(out.audio, out.sampling_rate, tail);
    postMessage({ type: 'made', id, buffer: w.buffer, seconds: w.seconds, took: (performance.now() - t0) / 1000 }, [w.buffer]);
  } catch (err) {
    postMessage({ type: 'error', id, during: type, message: String(err && err.message || err) });
  }
};
