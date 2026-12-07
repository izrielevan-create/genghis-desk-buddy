'use strict';
// Voice engine tests. Uses the Linux builds of the same whisper.cpp / Piper releases on the box
// (GENGHIS_VOICE_BIN_DIR); the Windows .exe builds are checked under Wine by scripts/wine-check.sh.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const v = require('../src/voice');

test('speakable(): strips markdown, links, emoji; caps length at a sentence', () => {
  assert.equal(v.speakable('**Done**, chief! See https://x.com/a 🎉'), 'Done, chief! See the link');
  const long = ('This is a sentence. ').repeat(80); const s = v.speakable(long);
  assert.ok(s.length <= 700 && s.endsWith('.'));
});

test('cleanTranscript(): drops whisper non-speech tags and silence hallucinations', () => {
  assert.equal(v.cleanTranscript(' [BLANK_AUDIO] '), '');
  assert.equal(v.cleanTranscript('(music) Hello there [laughs]'), 'Hello there');
  assert.equal(v.cleanTranscript(' you'), '');
  assert.equal(v.cleanTranscript(' "Genghis, what is on my schedule?"'), 'Genghis, what is on my schedule?');
});

test('bundled model files are present', () => {
  const p = v.paths();
  for (const f of [p.whisperModel, p.piperModel, p.piperModel + '.json']) assert.ok(fs.existsSync(f), f);
  assert.ok(fs.existsSync(path.join(p.root, 'win', 'whisper', 'whisper-cli.exe')));
  assert.ok(fs.existsSync(path.join(p.root, 'win', 'piper', 'piper.exe')));
});

const haveLinuxBins = process.env.GENGHIS_VOICE_BIN_DIR && fs.existsSync(path.join(process.env.GENGHIS_VOICE_BIN_DIR, 'whisper', 'whisper-cli'));
test('round trip: Piper speaks a line, whisper hears it back (latency measured)', { skip: !haveLinuxBins && 'set GENGHIS_VOICE_BIN_DIR to Linux whisper/piper builds' }, async () => {
  const line = 'Copy that chief, the desktop pet can hear you now.';
  const tts = await v.synthesize(line);
  assert.ok(tts.wav.length > 20000);
  const tmp = '/tmp/genghis-test-tts.wav', tmp16 = '/tmp/genghis-test-tts16.wav';
  fs.writeFileSync(tmp, tts.wav);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', tmp, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', tmp16]);
  const stt = await v.transcribe(fs.readFileSync(tmp16));
  const norm = (s) => s.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(stt.engine, 'whisper');
  assert.match(norm(stt.text), /copy that chief.*desktop pet can hear you now/);
  console.log(`LATENCY tts=${tts.ms}ms stt=${stt.ms}ms`);
});

test('transcribe() reports a clear error when the engine is missing', async () => {
  const old = process.env.GENGHIS_VOICE_BIN_DIR; process.env.GENGHIS_VOICE_BIN_DIR = '/nonexistent';
  try { await assert.rejects(v.transcribe(Buffer.alloc(100)), /Speech-to-text failed/); }
  finally { if (old === undefined) delete process.env.GENGHIS_VOICE_BIN_DIR; else process.env.GENGHIS_VOICE_BIN_DIR = old; }
});
