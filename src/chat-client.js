// Genghis Pet chat client: webhook (send) + ntfy JSON stream (receive).
// Pure Node, no Electron imports, so it can be unit-tested on the box.
'use strict';
const crypto = require('crypto');

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const trimSlash = (s) => String(s || '').trim().replace(/\/+$/, '');

function classifyNetError(e) {
  const code = (e && (e.cause && e.cause.code || e.code)) || '';
  const msg = String(e && e.message || e);
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return { kind: 'timeout', retry: false };
  if (/ENOTFOUND|EAI_AGAIN/.test(code + msg)) return { kind: 'dns', retry: true };
  if (/ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|UND_ERR_SOCKET|UND_ERR_CONNECT/.test(code + msg)) return { kind: 'connect', retry: true };
  return { kind: 'network', retry: true };
}

function validateConfig(cfg) {
  const url = String(cfg.webhookUrl || '').trim();
  const key = String(cfg.webhookKey || '').trim();
  if (!url || !key) return 'Not connected yet. Right-click Genghis → Settings and paste the webhook URL and key.';
  if (!/^https?:\/\//i.test(url)) return 'The webhook URL should start with https://';
  if (!cfg.ntfyTopic) return 'No reply channel yet. Open Settings once to create one.';
  return null;
}

function buildPayload(cfg, text, opts = {}) {
  const server = trimSlash(cfg.ntfyServer || 'https://ntfy.sh');
  const topic = cfg.ntfyTopic;
  return {
    app: 'genghis-pet',
    type: 'chat',
    mode: opts.voice ? 'voice' : 'text',
    text,
    from: cfg.fromName || 'Izriel (desktop pet)',
    sent_at: new Date().toISOString(),
    message_id: opts.messageId || crypto.randomUUID(),
    reply_style: opts.voice
      ? 'He spoke this out loud and will HEAR your answer. Reply in natural spoken sentences: 1-3 short sentences, no markdown, lists, links, emoji or code.'
      : 'Short plain text, 1-3 sentences, no markdown.',
    reply_to: Object.assign({ method: 'POST', url: `${server}/${topic}`, topic, server, format: 'plain text body, max ~600 characters' },
      cfg.ntfyToken ? { headers: { Authorization: `Bearer ${String(cfg.ntfyToken).trim()}` } } : {}),
  };
}

/**
 * Send one message to the Grok Bot routine webhook.
 * Retries only when the request surely did not reach the routine (DNS/connect errors, 502/503/504),
 * never after a timeout (the routine may already be running, and a retry could make it answer twice).
 */
async function sendToBot(cfg, text, opts = {}) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const bad = validateConfig(cfg);
  if (bad) return { ok: false, kind: 'config', error: bad };
  if (opts.isOnline && !opts.isOnline()) return { ok: false, kind: 'offline', error: "You're offline. Check your internet, then try again." };
  const body = buildPayload(cfg, text, opts);
  const retries = opts.retries ?? 2;
  const timeoutMs = opts.timeoutMs ?? 20000;
  const backoff = opts.backoffMs ?? [1000, 3000];
  let last = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(String(cfg.webhookUrl).trim(), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${String(cfg.webhookKey).trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return { ok: true, status: res.status, attempts: attempt + 1, messageId: body.message_id };
      let hint = '';
      if (res.status === 401 || res.status === 403) hint = ' The webhook key is wrong. Copy it again from the routine.';
      else if (res.status === 404) hint = ' The webhook URL is wrong, or the routine was deleted.';
      else if (res.status === 429) hint = ' Too many messages. Wait a minute.';
      else if (res.status >= 500) hint = ' Grok Bot had a hiccup. Try again in a moment.';
      last = { ok: false, kind: 'http', status: res.status, error: `Grok Bot said HTTP ${res.status}.${hint}`, attempts: attempt + 1 };
      if (!RETRYABLE_STATUS.has(res.status)) return last;
    } catch (e) {
      const c = classifyNetError(e);
      if (c.kind === 'timeout') return { ok: false, kind: 'timeout', error: 'Grok Bot took too long to accept the message. It may still answer; if not, try again.', attempts: attempt + 1 };
      last = { ok: false, kind: c.kind, error: c.kind === 'dns' ? "Can't reach Grok Bot (no internet or DNS)." : "Can't reach Grok Bot right now.", detail: String(e && e.message || e), attempts: attempt + 1 };
      if (!c.retry) return last;
    }
    if (attempt < retries) await sleep(backoff[Math.min(attempt, backoff.length - 1)]);
  }
  return last;
}

/**
 * Subscribe to an ntfy topic's JSON stream and call onMessage for each new message.
 * Reconnects with backoff, resumes with ?since=<last id> so nothing sent while offline is lost,
 * dedupes by id, and treats >idleMs without any bytes (ntfy keepalives come every ~45s) as dead.
 */
class NtfySubscriber {
  constructor(opts) {
    this.getConfig = opts.getConfig;        // () => { ntfyServer, ntfyTopic }
    this.getSince = opts.getSince || (() => null);
    this.onMessage = opts.onMessage || (() => {});
    this.onStatus = opts.onStatus || (() => {});
    this.fetch = opts.fetch || globalThis.fetch;
    this.idleMs = opts.idleMs ?? 100000;
    this.minBackoff = opts.minBackoffMs ?? 2000;
    this.maxBackoff = opts.maxBackoffMs ?? 30000;
    this.seen = new Set();
    this.stopped = true;
    this.connected = false;
    this.connects = 0;
  }
  start() { if (!this.stopped) return; this.stopped = false; this.backoff = this.minBackoff; this._loop(); }
  stop() { this.stopped = true; this._abort(); }
  /** Drop the current connection and reconnect right away (e.g. after resume from sleep). */
  kick() { this.backoff = this.minBackoff; this._skipWait && this._skipWait(); this._abort(); }
  _abort() { try { this.ac && this.ac.abort(); } catch {} }
  _setStatus(connected, error) { this.connected = connected; this.onStatus({ connected, error: error || null }); }
  async _loop() {
    while (!this.stopped) {
      const cfg = this.getConfig();
      const server = trimSlash(cfg.ntfyServer || 'https://ntfy.sh');
      const since = this.getSince();
      const url = `${server}/${encodeURIComponent(cfg.ntfyTopic)}/json${since ? `?since=${encodeURIComponent(since)}` : ''}`;
      const ac = new AbortController(); this.ac = ac;
      let idleTimer = null;
      const bump = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => ac.abort(new Error('idle')), this.idleMs); };
      try {
        bump();
        const headers = { 'Accept': 'application/x-ndjson' };
        if (cfg.ntfyToken) headers.Authorization = `Bearer ${String(cfg.ntfyToken).trim()}`;
        const res = await this.fetch(url, { signal: ac.signal, headers });
        if (res.status === 401 || res.status === 403) throw new Error('ntfy HTTP ' + res.status + ' (ntfy token wrong or topic reserved by someone else)');
        if (!res.ok || !res.body) throw new Error('ntfy HTTP ' + res.status);
        this.connects++; this.backoff = this.minBackoff; this._setStatus(true);
        const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
        while (!this.stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          bump();
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line) continue;
            let ev; try { ev = JSON.parse(line); } catch { continue; }
            if (ev.event !== 'message' || !ev.id || this.seen.has(ev.id)) continue;
            this.seen.add(ev.id); if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value);
            const text = String(ev.message || '').trim();
            this.onMessage({ id: ev.id, time: ev.time, text, title: ev.title || '' });
          }
        }
        throw new Error('stream ended');
      } catch (e) {
        clearTimeout(idleTimer);
        if (this.stopped) break;
        this._setStatus(false, String(e && e.message || e));
      }
      clearTimeout(idleTimer);
      if (this.stopped) break;
      await new Promise(r => { const t = setTimeout(r, this.backoff); this._skipWait = () => { clearTimeout(t); r(); }; });
      this._skipWait = null;
      this.backoff = Math.min(this.backoff * 2, this.maxBackoff);
    }
    this._setStatus(false);
  }
}

module.exports = { sendToBot, buildPayload, validateConfig, classifyNetError, NtfySubscriber };
