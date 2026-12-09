// Mic capture (push-to-talk with auto-stop on silence) + audio playback with a level meter.
// Produces 16 kHz mono 16-bit WAV for whisper.cpp.

export function encodeWav(samples, rate = 16000) {
  const buf = new ArrayBuffer(44 + samples.length * 2); const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}

export function downsample(chunks, inRate, outRate = 16000) {
  const len = chunks.reduce((a, c) => a + c.length, 0); const all = new Float32Array(len); let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  if (inRate === outRate) return all;
  const ratio = inRate / outRate; const n = Math.floor(len / ratio); const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { // box-filter average: cheap anti-aliasing
    const a = Math.floor(i * ratio), b = Math.min(len, Math.floor((i + 1) * ratio)); let s = 0;
    for (let j = a; j < b; j++) s += all[j]; out[i] = s / Math.max(1, b - a);
  }
  return out;
}

/**
 * Start listening. Returns a controller: { stop(), cancel(), done: Promise<{wav, seconds, heardSpeech}|null>, level() }.
 * Auto-stops after `silenceMs` of quiet once speech was heard, or `maxMs` total; gives up after `noSpeechMs` with no speech.
 */
export async function listen({ silenceMs = 1300, maxMs = 30000, noSpeechMs = 7000, onLevel, deviceId = '', sensitivity = 1 } = {}) {
  const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (deviceId) audio.deviceId = { exact: deviceId };
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio }); }
  catch (e) { if (!deviceId) throw e; delete audio.deviceId; stream = await navigator.mediaDevices.getUserMedia({ audio }); } // picked mic unplugged: use default
  const sens = Math.min(2, Math.max(0.5, Number(sensitivity) || 1));
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const sink = ctx.createGain(); sink.gain.value = 0;
  const chunks = []; let level = 0, noise = 0.004, heard = false, lastLoud = 0; const t0 = performance.now();
  let resolveDone; const done = new Promise(r => { resolveDone = r; });
  let finished = false;
  const finish = (keep) => {
    if (finished) return; finished = true;
    try { proc.disconnect(); src.disconnect(); } catch {}
    stream.getTracks().forEach(t => t.stop());
    const rate = ctx.sampleRate; ctx.close().catch(() => {});
    if (!keep || !chunks.length) return resolveDone(null);
    const pcm = downsample(chunks, rate, 16000);
    resolveDone({ wav: encodeWav(pcm, 16000), seconds: pcm.length / 16000, heardSpeech: heard });
  };
  proc.onaudioprocess = (e) => {
    const d = e.inputBuffer.getChannelData(0); chunks.push(new Float32Array(d));
    let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; const rms = Math.sqrt(s / d.length);
    level = level * 0.6 + rms * 0.4; onLevel && onLevel(Math.min(1, level * 12));
    const t = performance.now() - t0;
    // 0.35-0.8 s calibrates room noise (skips the start chime); capped so a talker who starts right away isn't treated as noise
    if (!heard && t > 350 && t < 800) noise = Math.min(0.02, Math.max(noise, rms * 0.9));
    const thr = Math.max(0.012, noise * 2.6) / sens;
    if (rms > thr) { if (t > 400) heard = true; lastLoud = t; }
    if (heard && t - lastLoud > silenceMs) finish(true);
    else if (!heard && t > noSpeechMs) finish(true); // still send: quiet talkers; whisper returns '' if nothing
    else if (t > maxMs) finish(true);
  };
  src.connect(proc); proc.connect(sink); sink.connect(ctx.destination);
  return { stop: () => finish(true), cancel: () => finish(false), done, level: () => level, heard: () => heard };
}

/** Play WAV bytes; returns { stop(), ended: Promise, level() } where level() is 0..1 loudness for lip-sync. */
export async function playWav(bytes) {
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const ab = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const buf = await ctx.decodeAudioData(ab);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const an = ctx.createAnalyser(); an.fftSize = 512; const arr = new Uint8Array(an.fftSize); const fq = new Uint8Array(an.frequencyBinCount);
  src.connect(an); an.connect(ctx.destination);
  let endedResolve; const ended = new Promise(r => { endedResolve = r; });
  src.onended = () => { ctx.close().catch(() => {}); endedResolve(); };
  src.start();
  return {
    duration: buf.duration,
    stop: () => { try { src.stop(); } catch {} },
    ended,
    // 0 = dark/round vowel (oh), 1 = bright vowel (ee): from the spectral centroid of the live audio
    tone: () => { try { an.getByteFrequencyData(fq); let n = 0, d = 0; for (let i = 2; i < fq.length; i++) { n += i * fq[i]; d += fq[i]; } return d < 40 ? 0.5 : toneFromHz((n / d) * (ctx.sampleRate / an.fftSize)); } catch { return 0.5; } },
    level: () => { try { an.getByteTimeDomainData(arr); let s = 0; for (let i = 0; i < arr.length; i++) { const x = (arr[i] - 128) / 128; s += x * x; } return Math.min(1, Math.sqrt(s / arr.length) * 5); } catch { return 0; } },
  };
}

/** Short two-note chime: up = "mic is open, talk now", down = "got it". */
export function chime(up = true) {
  try {
    const ctx = new AudioContext(); const g = ctx.createGain(); g.connect(ctx.destination);
    const notes = up ? [660, 990] : [880, 587]; const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    notes.forEach((f, i) => { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; o.connect(g); o.start(t + i * 0.11); o.stop(t + 0.11 + i * 0.11 + 0.1); });
    setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch {}
}

export const toneFromHz = (hz) => Math.min(1, Math.max(0, (hz - 450) / 1500));
