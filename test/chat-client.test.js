'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { sendToBot, buildPayload, validateConfig, NtfySubscriber } = require('../src/chat-client');

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise(r => { s.closeAllConnections && s.closeAllConnections(); s.close(r); }) }));
  });
}
const readBody = (req) => new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => r(b)); });
const cfgFor = (url, extra = {}) => ({ webhookUrl: url + '/hook', webhookKey: 'k-123', ntfyServer: 'https://ntfy.sh', ntfyTopic: 'genghis-' + 'a'.repeat(32), ...extra });
const fast = { backoffMs: [10, 20] };

test('payload carries reply_to, voice mode and reply style', () => {
  const p = buildPayload(cfgFor('http://x'), 'hi', { voice: true });
  assert.equal(p.app, 'genghis-pet'); assert.equal(p.mode, 'voice'); assert.equal(p.text, 'hi');
  assert.equal(p.reply_to.url, 'https://ntfy.sh/genghis-' + 'a'.repeat(32));
  assert.match(p.reply_style, /spoken/);
  assert.match(p.message_id, /^[0-9a-f-]{36}$/);
  assert.equal(buildPayload(cfgFor('http://x'), 'hi').mode, 'text');
});

test('config validation: missing url/key, bad scheme', () => {
  assert.match(validateConfig({}), /Not connected/);
  assert.match(validateConfig({ webhookUrl: 'ftp://x', webhookKey: 'k', ntfyTopic: 't' }), /https/);
  assert.equal(validateConfig(cfgFor('https://x')), null);
});

test('send: 200 OK with Bearer header and JSON body', async () => {
  let seen;
  const srv = await server(async (req, res) => { seen = { auth: req.headers.authorization, ct: req.headers['content-type'], body: JSON.parse(await readBody(req)) }; res.writeHead(200); res.end('{}'); });
  const r = await sendToBot(cfgFor(srv.url), 'hello', fast);
  await srv.close();
  assert.equal(r.ok, true); assert.equal(r.attempts, 1);
  assert.equal(seen.auth, 'Bearer k-123'); assert.equal(seen.ct, 'application/json'); assert.equal(seen.body.text, 'hello');
});

test('send: 401 is not retried and explains the key', async () => {
  let n = 0;
  const srv = await server((req, res) => { n++; res.writeHead(401); res.end(); });
  const r = await sendToBot(cfgFor(srv.url), 'x', fast);
  await srv.close();
  assert.equal(r.ok, false); assert.equal(r.status, 401); assert.equal(n, 1); assert.match(r.error, /key is wrong/);
});

test('send: 404 explains the URL', async () => {
  const srv = await server((req, res) => { res.writeHead(404); res.end(); });
  const r = await sendToBot(cfgFor(srv.url), 'x', fast); await srv.close();
  assert.match(r.error, /URL is wrong/);
});

test('send: 503 then 200 -> retried and succeeds, same message_id', async () => {
  const ids = [];
  const srv = await server(async (req, res) => { ids.push(JSON.parse(await readBody(req)).message_id); res.writeHead(ids.length < 2 ? 503 : 200); res.end(); });
  const r = await sendToBot(cfgFor(srv.url), 'x', fast); await srv.close();
  assert.equal(r.ok, true); assert.equal(r.attempts, 2); assert.equal(ids[0], ids[1]);
});

test('send: connection refused -> retried, then friendly error', async () => {
  const srv = await server(() => {}); const url = srv.url; await srv.close();
  const r = await sendToBot(cfgFor(url), 'x', fast);
  assert.equal(r.ok, false); assert.equal(r.attempts, 3); assert.match(r.error, /Can't reach Grok Bot/);
});

test('send: timeout is NOT retried (routine may already be running)', async () => {
  let n = 0;
  const srv = await server(() => { n++; /* never answer */ });
  const r = await sendToBot(cfgFor(srv.url), 'x', { ...fast, timeoutMs: 300 }); await srv.close();
  assert.equal(r.ok, false); assert.equal(r.kind, 'timeout'); assert.equal(n, 1);
});

test('send: offline short-circuits without a request', async () => {
  let n = 0; const srv = await server((req, res) => { n++; res.end(); });
  const r = await sendToBot(cfgFor(srv.url), 'x', { ...fast, isOnline: () => false }); await srv.close();
  assert.equal(r.kind, 'offline'); assert.equal(n, 0);
});

test('ntfy: receives messages, ignores keepalives, dedupes, reconnects with since=<last id>', async () => {
  const sinces = []; let conn = 0;
  const srv = await server((req, res) => {
    conn++; sinces.push(new URL(req.url, 'http://x').searchParams.get('since'));
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (conn === 1) {
      res.write(JSON.stringify({ id: 'open1', event: 'open' }) + '\n');
      res.write(JSON.stringify({ id: 'm1', event: 'message', message: 'first' }) + '\n');
      res.write(JSON.stringify({ id: 'k1', event: 'keepalive' }) + '\n');
      res.write(JSON.stringify({ id: 'm1', event: 'message', message: 'first' }) + '\n'); // duplicate
      setTimeout(() => res.destroy(), 50); // drop the connection
    } else {
      res.write(JSON.stringify({ id: 'm1', event: 'message', message: 'first' }) + '\n'); // replayed by since
      res.write(JSON.stringify({ id: 'm2', event: 'message', message: 'second' }) + '\n');
    }
  });
  let last = null; const got = []; const statuses = [];
  const sub = new NtfySubscriber({
    getConfig: () => ({ ntfyServer: srv.url, ntfyTopic: 'genghis-t' }), getSince: () => last,
    onMessage: (m) => { last = m.id; got.push(m.text); }, onStatus: (s) => statuses.push(s.connected), minBackoffMs: 30,
  });
  sub.start();
  for (let i = 0; i < 100 && got.length < 2; i++) await new Promise(r => setTimeout(r, 20));
  sub.stop(); await srv.close();
  assert.deepEqual(got, ['first', 'second']);
  assert.equal(sinces[1], 'm1');
  assert.ok(statuses.includes(true) && statuses.includes(false));
});

test('ntfy: idle watchdog reconnects a silent (dead) stream', async () => {
  let conn = 0;
  const srv = await server((req, res) => { conn++; res.writeHead(200); if (conn > 1) res.write(JSON.stringify({ id: 'z', event: 'message', message: 'after reconnect' }) + '\n'); });
  const got = [];
  const sub = new NtfySubscriber({ getConfig: () => ({ ntfyServer: srv.url, ntfyTopic: 't' }), onMessage: (m) => got.push(m.text), idleMs: 150, minBackoffMs: 20 });
  sub.start();
  for (let i = 0; i < 100 && !got.length; i++) await new Promise(r => setTimeout(r, 20));
  sub.stop(); await srv.close();
  assert.deepEqual(got, ['after reconnect']); assert.ok(conn >= 2);
});

test('ntfy: HTTP error backs off and recovers', async () => {
  let conn = 0;
  const srv = await server((req, res) => { conn++; if (conn < 3) { res.writeHead(500); res.end(); return; } res.writeHead(200); res.write(JSON.stringify({ id: 'ok', event: 'message', message: 'back' }) + '\n'); });
  const got = [];
  const sub = new NtfySubscriber({ getConfig: () => ({ ntfyServer: srv.url, ntfyTopic: 't' }), onMessage: (m) => got.push(m.text), minBackoffMs: 20 });
  sub.start();
  for (let i = 0; i < 150 && !got.length; i++) await new Promise(r => setTimeout(r, 20));
  sub.stop(); await srv.close();
  assert.deepEqual(got, ['back']); assert.equal(conn, 3);
});

test('ntfy token: sent on subscribe and passed to the routine in reply_to.headers', async () => {
  let auth = null;
  const srv = await server((req, res) => { auth = req.headers.authorization; res.writeHead(200); res.write(JSON.stringify({ id: 'a', event: 'message', message: 'tok' }) + '\n'); });
  const got = [];
  const sub = new NtfySubscriber({ getConfig: () => ({ ntfyServer: srv.url, ntfyTopic: 't', ntfyToken: 'tk_abc' }), onMessage: (m) => got.push(m.text), minBackoffMs: 20 });
  sub.start(); for (let i = 0; i < 50 && !got.length; i++) await new Promise(r => setTimeout(r, 20)); sub.stop(); await srv.close();
  assert.equal(auth, 'Bearer tk_abc');
  assert.deepEqual(buildPayload(cfgFor('http://x', { ntfyToken: 'tk_abc' }), 'x').reply_to.headers, { Authorization: 'Bearer tk_abc' });
  assert.equal(buildPayload(cfgFor('http://x'), 'x').reply_to.headers, undefined);
});
