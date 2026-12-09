// xAI text-to-speech client. Docs: https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
// POST https://api.x.ai/v1/tts  { text, voice_id, language, output_format, speed }  ->  raw audio bytes.
// The key only ever lives in the main process; it is never logged and error text never contains it.
const GROK_VOICES = ['ara', 'eve', 'rex', 'sal', 'leo', 'celeste', 'ursa', 'sirius', 'atlas', 'aurora', 'lumen', 'liora'];
const TTS_URL = 'https://api.x.ai/v1/tts';

async function synthesizeGrok({ key, voice = 'ara', text, speed = 1, url = TTS_URL, timeoutMs = 25000 }) {
  key = String(key || '').trim(); if (!key) throw new Error('no xAI key');
  const voiceId = GROK_VOICES.includes(String(voice).toLowerCase()) ? String(voice).toLowerCase() : 'ara';
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: String(text).slice(0, 4000), voice_id: voiceId, language: 'en', output_format: { codec: 'wav', sample_rate: 24000 }, speed: Math.min(1.5, Math.max(0.7, Number(speed) || 1)) }),
    });
    if (!res.ok) throw new Error('xAI TTS HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) throw new Error('xAI TTS returned no audio');
    return buf;
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('xAI TTS timeout');
    const msg = String(e && e.message || e); throw new Error(msg.split(key).join('***'));
  } finally { clearTimeout(to); }
}
module.exports = { synthesizeGrok, GROK_VOICES, TTS_URL };
