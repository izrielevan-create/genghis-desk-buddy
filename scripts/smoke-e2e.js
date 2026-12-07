// End-to-end smoke test on the box (Linux + xvfb):
//   fake mic (WAV of a spoken question) -> renderer capture + VAD -> whisper STT -> webhook POST
//   -> mock "routine" publishes a reply to a mock ntfy stream -> pet receives -> Piper TTS -> playback.
// Usage: node scripts/smoke-e2e.js   (needs xvfb-run, ffmpeg, GENGHIS_VOICE_BIN_DIR with Linux whisper/piper builds)
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const BIN = process.env.GENGHIS_VOICE_BIN_DIR || '/workspace/voice-deps/linbin';
const QUESTION = 'Genghis, what is on my schedule for tomorrow?';
const REPLY = 'Tomorrow you have a writing block at nine and a call at two, chief.';
const SHOT = process.env.SMOKE_SHOT || path.join(root, 'previews', 'qa', 'smoke-pet.png');

function makeQuestionWav() {
  const out = path.join(os.tmpdir(), 'genghis-smoke-question.wav');
  const raw = path.join(os.tmpdir(), 'genghis-smoke-q-raw.wav');
  const env = { ...process.env, LD_LIBRARY_PATH: path.join(BIN, 'piper') };
  execFileSync(path.join(BIN, 'piper', 'piper'), ['--model', path.join(root, 'voice', 'models', 'en_US-ryan-medium.onnx'), '--output_file', raw], { input: QUESTION + '\n', env, stdio: ['pipe', 'ignore', 'ignore'] });
  // 1 s silence, the question, 4 s silence (Chromium loops the fake-mic file)
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-t', '1', '-i', 'anullsrc=r=48000:cl=mono', '-i', raw, '-f', 'lavfi', '-t', '4', '-i', 'anullsrc=r=48000:cl=mono',
    '-filter_complex', '[1:a]aresample=48000,aformat=channel_layouts=mono[q];[0:a][q][2:a]concat=n=3:v=0:a=1', '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', out]);
  return out;
}

(async () => {
  const wav = makeQuestionWav();
  const topic = 'genghis-' + 'b'.repeat(32);
  const streams = new Set(); const hooks = [];
  const srv = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/hook') {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        if (req.headers.authorization !== 'Bearer smoke-key') { res.writeHead(401); return res.end(); }
        const body = JSON.parse(b); hooks.push({ body, at: Date.now() });
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
        setTimeout(() => { // the "routine": answer through ntfy
          const ev = JSON.stringify({ id: 'r' + hooks.length, time: Math.floor(Date.now() / 1000), event: 'message', topic, message: REPLY, title: 'Genghis' }) + '\n';
          for (const s of streams) s.write(ev);
        }, 400);
      });
      return;
    }
    if (req.method === 'GET' && req.url.startsWith(`/${topic}/json`)) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(JSON.stringify({ id: 'open', event: 'open', topic }) + '\n');
      streams.add(res); req.on('close', () => streams.delete(res));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'genghis-smoke-'));
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ webhookUrl: base + '/hook', webhookKey: 'smoke-key', ntfyServer: base, ntfyTopic: topic, voice: true, voiceEngine: 'natural', wander: false }));

  const electron = require(path.join(root, 'node_modules', 'electron'));
  const args = ['-a', '-s', '-screen 0 1280x800x24', electron, '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required', root];
  const env = { ...process.env, GENGHIS_SMOKE: '1', GENGHIS_USERDATA: userData, GENGHIS_VOICE_BIN_DIR: BIN, GENGHIS_SMOKE_TALK: '1', GENGHIS_SMOKE_TALK_AT: '3000', GENGHIS_SMOKE_MS: '22000', GENGHIS_PET_SHOT: SHOT, GENGHIS_PET_SHOT_AT: process.env.SMOKE_SHOT_AT || '13000', GENGHIS_SAVE_MIC: path.join(os.tmpdir(), 'genghis-smoke-mic.wav') };
  const t0 = Date.now();
  const child = spawn('xvfb-run', args, { env });
  let out = '';
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const code = await new Promise(r => child.on('close', r));
  srv.close();
  const logTxt = fs.existsSync(path.join(userData, 'genghis.log')) ? fs.readFileSync(path.join(userData, 'genghis.log'), 'utf8') : '';
  const lines = (out + '\n' + logTxt).split('\n');
  const find = (re) => lines.find(l => re.test(l));
  const results = {
    exitCode: code,
    petReady: !!find(/pet ready/),
    trayCreated: /"tray":true/.test(out),
    ntfyConnected: /"ntfy":true/.test(out),
    sttLine: find(/\bstt\b.*engine|stt failed|mic failed/) || null,
    heardText: hooks[0] ? hooks[0].body.text : null,
    webhookMode: hooks[0] ? hooks[0].body.mode : null,
    replyReceived: !!find(/SMOKE reply received/),
    ttsLine: find(/\btts\b.*engine/) || find(/tts failed|natural voice failed/) || null,
    noRendererErrors: !find(/\[renderer error\]/),
    screenshot: fs.existsSync(SHOT) ? SHOT : null,
    seconds: ((Date.now() - t0) / 1000).toFixed(1),
  };
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
  results.transcriptMatches = norm(results.heardText).includes('schedule for tomorrow');
  console.log(JSON.stringify(results, null, 2));
  const pass = results.petReady && results.ntfyConnected && results.transcriptMatches && results.webhookMode === 'voice' && results.replyReceived && /piper/.test(results.ttsLine || '') && results.noRendererErrors;
  if (!pass) { console.log('---- output tail ----\n' + lines.filter(Boolean).slice(-40).join('\n')); }
  console.log(pass ? 'E2E PASS' : 'E2E FAIL');
  process.exit(pass ? 0 : 1);
})();
