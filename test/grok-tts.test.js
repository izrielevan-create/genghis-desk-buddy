const test = require('node:test'); const assert = require('node:assert'); const http = require('node:http');
const { synthesizeGrok, GROK_VOICES } = require('../src/grok-tts');
function serve(handler) { return new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r({ s, url: `http://127.0.0.1:${s.address().port}/v1/tts` })); }); }
test('sends the documented request and returns audio bytes', async () => {
  let seen; const { s, url } = await serve((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { seen = { h: req.headers, b: JSON.parse(b), m: req.method }; res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.end(Buffer.alloc(500, 1)); }); });
  const wav = await synthesizeGrok({ key: 'test-key-123', voice: 'Ara', text: 'Hello there', speed: 1.1, url });
  s.close(); assert.equal(wav.length, 500); assert.equal(seen.m, 'POST'); assert.equal(seen.h.authorization, 'Bearer test-key-123');
  assert.equal(seen.b.voice_id, 'ara'); assert.equal(seen.b.language, 'en'); assert.equal(seen.b.text, 'Hello there'); assert.equal(seen.b.output_format.codec, 'wav'); assert.equal(seen.b.speed, 1.1);
});
test('unknown voice falls back to ara, speed is clamped', async () => {
  let b2; const { s, url } = await serve((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { b2 = JSON.parse(b); res.end(Buffer.alloc(300)); }); });
  await synthesizeGrok({ key: 'k-abcdef', voice: 'nope', text: 'x', speed: 9, url }); s.close(); assert.equal(b2.voice_id, 'ara'); assert.equal(b2.speed, 1.5);
});
test('HTTP errors throw without leaking the key', async () => {
  const { s, url } = await serve((req, res) => { res.writeHead(401); res.end('bad key test-key-123'); });
  await assert.rejects(() => synthesizeGrok({ key: 'test-key-123', text: 'x', url }), (e) => { assert.match(e.message, /HTTP 401/); assert.ok(!e.message.includes('test-key-123')); return true; }); s.close();
});
test('no key throws; voices include ara/eve/rex', async () => {
  await assert.rejects(() => synthesizeGrok({ key: '', text: 'x' }), /no xAI key/); for (const v of ['ara', 'eve', 'rex']) assert.ok(GROK_VOICES.includes(v));
});
