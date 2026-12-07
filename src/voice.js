// Genghis Pet voice engine (main process).
//  STT: bundled whisper.cpp (offline, no key)  -> fallback: Windows built-in System.Speech (PowerShell)
//  TTS: bundled Piper neural voice (offline)    -> fallback: renderer speechSynthesis (Windows voices)
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

function voiceRoot() {
  if (process.env.GENGHIS_VOICE_DIR) return process.env.GENGHIS_VOICE_DIR;
  // packaged: resources/voice (extraResource, outside the asar). dev: <repo>/voice
  const packaged = process.resourcesPath && path.join(process.resourcesPath, 'voice');
  if (packaged && fs.existsSync(path.join(packaged, 'models'))) return packaged;
  return path.join(__dirname, '..', 'voice');
}

function paths() {
  const root = voiceRoot();
  const models = path.join(root, 'models');
  const exe = process.platform === 'win32' ? '.exe' : '';
  // Linux binaries are only used by the test suite on the box (GENGHIS_VOICE_BIN_DIR); they are not shipped.
  const binDir = process.env.GENGHIS_VOICE_BIN_DIR || path.join(root, 'win');
  return {
    root,
    whisper: path.join(binDir, 'whisper', 'whisper-cli' + exe),
    whisperModel: path.join(models, 'ggml-base.en-q5_1.bin'),
    piper: path.join(binDir, 'piper', 'piper' + exe),
    piperModel: path.join(models, 'en_US-ryan-medium.onnx'),
  };
}

function available() {
  const p = paths();
  return {
    whisper: fs.existsSync(p.whisper) && fs.existsSync(p.whisperModel),
    piper: fs.existsSync(p.piper) && fs.existsSync(p.piperModel),
    windowsSpeech: process.platform === 'win32',
    paths: p,
  };
}

function run(cmd, args, { input = null, timeoutMs = 30000, cwd } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd: cwd || path.dirname(cmd), windowsHide: true, env: Object.assign({}, process.env, process.platform === 'linux' ? { LD_LIBRARY_PATH: path.dirname(cmd) } : {}) });
    } catch (e) { return resolve({ code: -1, out: '', err: String(e) }); }
    const t = setTimeout(() => { if (!done) { try { child.kill(); } catch {} resolve({ code: -2, out, err: err + '\n[timeout]' }); done = true; } }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    child.on('error', e => { if (!done) { done = true; clearTimeout(t); resolve({ code: -1, out, err: String(e) }); } });
    child.on('close', code => { if (!done) { done = true; clearTimeout(t); resolve({ code, out, err }); } });
    if (input != null) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  });
}

function tmpFile(ext) { return path.join(os.tmpdir(), `genghis-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`); }

/** Strip whisper's non-speech tags like [BLANK_AUDIO], (music), *coughs*. */
function cleanTranscript(s) {
  return String(s || '')
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/^["“”']+|["“”']+$/g, '').trim()   // whisper sometimes wraps the whole line in quotes
    .replace(/^(you|thank you\.?|thanks for watching!?)$/i, ''); // whisper's classic silence hallucinations
}

// Names whisper would otherwise mishear; also nudges punctuation/casing.
const VOCAB = 'Genghis, Izriel, Grok Bot, Hollowtide, chief, desktop pet, Royal Road.';
async function transcribeWhisper(wavPath) {
  const p = paths();
  const threads = Math.max(2, Math.min(8, (os.cpus() || []).length - 1));
  const r = await run(p.whisper, ['-m', p.whisperModel, '-f', wavPath, '-nt', '-np', '-l', 'en', '-t', String(threads), '--prompt', VOCAB], { timeoutMs: 45000 });
  if (r.code !== 0) throw new Error(`whisper exit ${r.code}: ${r.err.split('\n').filter(Boolean).slice(-3).join(' | ')}`);
  return cleanTranscript(r.out);
}

const PS_STT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$rec.SetInputToWaveFile($env:GENGHIS_WAV)
$out = @()
while ($true) { $r = $rec.Recognize(); if ($r -eq $null) { break }; $out += $r.Text }
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output ($out -join ' ')
`;
async function transcribeWindows(wavPath) {
  if (process.platform !== 'win32') throw new Error('Windows speech not available on this OS');
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = await new Promise((resolve) => {
    const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true, env: Object.assign({}, process.env, { GENGHIS_WAV: wavPath }) });
    let out = '', err = '';
    const t = setTimeout(() => { try { child.kill(); } catch {} }, 30000);
    child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(t); resolve({ code: -1, out, err: String(e) }); });
    child.on('close', code => { clearTimeout(t); resolve({ code, out, err }); });
    child.stdin.end(PS_STT);
  });
  if (r.code !== 0) throw new Error('Windows speech failed: ' + r.err.slice(-300));
  return cleanTranscript(r.out);
}

/** wav: Buffer (16 kHz mono 16-bit PCM WAV). Returns { text, engine, ms } */
async function transcribe(wav) {
  const f = tmpFile('wav'); fs.writeFileSync(f, wav);
  const t0 = Date.now();
  const errors = [];
  try {
    if (available().whisper) {
      try { return { text: await transcribeWhisper(f), engine: 'whisper', ms: Date.now() - t0 }; }
      catch (e) { errors.push(String(e.message || e)); }
    } else errors.push('whisper not bundled');
    if (process.platform === 'win32') {
      try { return { text: await transcribeWindows(f), engine: 'windows', ms: Date.now() - t0, warning: errors.join('; ') }; }
      catch (e) { errors.push(String(e.message || e)); }
    }
    const err = new Error('Speech-to-text failed: ' + errors.join('; ')); err.errors = errors; throw err;
  } finally { fs.rm(f, { force: true }, () => {}); }
}

/** Prepare reply text for speaking. */
function speakable(text, max = 700) {
  let s = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/[*_`#>~|]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ').trim();
  if (s.length > max) { const cut = s.slice(0, max); const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? ')); s = end > 200 ? cut.slice(0, end + 1) : cut; }
  return s;
}

/** Returns { wav: Buffer, engine, ms } using Piper. Throws if Piper is unavailable/failed (renderer then uses Windows voices). */
async function synthesize(text, { lengthScale = 1.0 } = {}) {
  const p = paths();
  if (!available().piper) throw new Error('piper not bundled');
  const out = tmpFile('wav'); const t0 = Date.now();
  try {
    const r = await run(p.piper, ['--model', p.piperModel, '--output_file', out, '--length_scale', String(lengthScale), '--sentence_silence', '0.15'], { input: speakable(text) + '\n', timeoutMs: 30000 });
    if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`piper exit ${r.code}: ${r.err.split('\n').filter(Boolean).slice(-2).join(' | ')}`);
    return { wav: fs.readFileSync(out), engine: 'piper', ms: Date.now() - t0 };
  } finally { fs.rm(out, { force: true }, () => {}); }
}

module.exports = { paths, available, transcribe, synthesize, speakable, cleanTranscript, voiceRoot };
