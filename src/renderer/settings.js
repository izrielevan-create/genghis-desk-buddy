const $ = (id) => document.getElementById(id);
const P = window.pet;
const SWATCHES = [
  ['Lipstick red', '#c8102e'], ['Icon red', '#ff3e51'], ['Crimson', '#dc143c'], ['Orange', '#ff7a1a'], ['Gold', '#ffc21a'],
  ['Green', '#2fb84f'], ['Teal', '#14a3a3'], ['Blue', '#2f7cf6'], ['Navy', '#1f2f6b'], ['Purple', '#7b3fe4'],
  ['Pink', '#ff6fae'], ['Brown', '#7a4a2a'], ['Black (glossy)', '#18181b'], ['White', '#f2f2f4'], ['Gray', '#8a8d93'],
];
const DEFAULT_COLOR = '#c8102e';
const W = (p) => `<svg class="wm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const CARDS = [
  ['models', 'Models', 'Pick the character: Genghis, bundled VRM avatars, or your own .vrm. Size.', W('<circle cx="12" cy="7" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>'), 'character avatar vrm size shape color model'],
  ['voice', 'Voice', 'How replies sound: natural offline voice or Windows voices, speed.', W('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>'), 'tts speech speak piper speed lip sync'],
  ['hearing', 'Hearing', 'Microphone, push-to-talk shortcut, sensitivity.', W('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'), 'mic microphone listen push to talk hotkey whisper sensitivity'],
  ['connection', 'Connection', 'Your Grok Bot routine webhook and private reply topic.', W('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'), 'webhook key ntfy topic token grok routine connect'],
  ['behavior', 'Behavior', 'Cursor follow, hover and click reactions, auto-hide, naps.', W('<path d="M4 4l7 17 2.5-7.5L21 11z"/>'), 'cursor follow look hover click blink auto hide wander sleep'],
  ['system', 'System', 'Start with Windows, always on top, theme.', W('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'), 'startup windows pin top desktop theme dark light'],
];
let cfg;
const status = (msg, ok) => { const s = $('status'); s.textContent = msg; s.className = ok == null ? '' : (ok ? 'ok' : 'bad'); };
const quick = (k, v) => P.saveConfig({ [k]: v }).then(c => { cfg = c; status('Saved.', true); return c; });

// ---------- navigation ----------
for (const [id, title, desc, wm, kw] of CARDS) {
  const b = document.createElement('button'); b.className = 'card'; b.dataset.id = id; b.dataset.kw = (title + ' ' + desc + ' ' + kw).toLowerCase();
  b.innerHTML = `<div class="t">${title}</div><div class="d">${desc}</div>${wm}`;
  b.onclick = () => show(id); $('cards').appendChild(b);
}
function show(id) {
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
  const page = id ? $('p-' + id) : $('home');
  if (!page) return show(null);
  page.classList.remove('hidden');
  $('back').classList.toggle('hidden', !id);
  $('pageTitle').textContent = id ? page.dataset.title : 'Settings';
  if (id === 'hearing') fillMics();
  window.scrollTo(0, 0);
}
$('back').onclick = () => show(null);
$('search').oninput = () => { const q = $('search').value.trim().toLowerCase(); document.querySelectorAll('.card').forEach(c => c.classList.toggle('hidden', !!q && !q.split(/\s+/).every(w => c.dataset.kw.includes(w)))); };
$('search').onkeydown = (e) => { if (e.key === 'Enter') { const c = [...document.querySelectorAll('.card')].find(c => !c.classList.contains('hidden')); if (c) show(c.dataset.id); } };
P.on('section', (s) => show(s));

// ---------- models ----------
async function fillModels() {
  const list = await P.listModels(); const sel = $('model'); sel.innerHTML = '';
  for (const m of list) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.name; o.dataset.info = m.kind === 'vrm' ? (m.bundled ? `${m.license} · ${m.credit}` : 'Your VRM file (from the models folder)') : ''; sel.appendChild(o); }
  sel.value = cfg.model || 'blob'; if (!sel.value) sel.value = 'blob';
  modelInfo();
}
function modelInfo() { const o = $('model').selectedOptions[0]; $('modelInfo').textContent = o ? o.dataset.info : ''; $('blobLook').style.display = $('model').value === 'blob' ? '' : 'none'; }
$('model').onchange = async () => { modelInfo(); await quick('model', $('model').value); };
$('loadVrm').onclick = async () => { const id = await P.loadVrmFile(); if (id) { cfg = await P.getConfig(); await fillModels(); status('Loaded. She should appear in a moment.', true); } };
$('openModels').onclick = () => P.openModelsFolder();
$('scale').oninput = () => { $('scaleVal').textContent = Number($('scale').value).toFixed(2) + '×'; };
$('scale').onchange = () => quick('scale', Number($('scale').value));
function markSwatch(hex) {
  hex = (hex || '').toLowerCase(); let name = 'Custom';
  document.querySelectorAll('.swatch').forEach(b => { const on = b.dataset.hex === hex; b.classList.toggle('sel', on); if (on) name = b.dataset.name; });
  $('colorName').textContent = `· ${name} (${hex})`;
}
async function applyColor(hex) { $('color').value = hex; $('colorHex').value = hex; markSwatch(hex); cfg = await P.saveConfig({ color: hex }); }
for (const [name, hex] of SWATCHES) { const b = document.createElement('button'); b.className = 'swatch'; b.title = name; b.dataset.hex = hex; b.dataset.name = name; b.style.background = hex; b.onclick = () => applyColor(hex); $('swatches').appendChild(b); }
$('color').oninput = () => { $('colorHex').value = $('color').value; markSwatch($('color').value); };
$('color').onchange = () => applyColor($('color').value.toLowerCase());
$('colorHex').onchange = () => { const v = $('colorHex').value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) applyColor(v.toLowerCase()); };
$('shape').onchange = () => quick('shape', $('shape').value);

// ---------- voice ----------
function fillVoices() {
  const sel = $('voiceName'); const vs = speechSynthesis.getVoices();
  sel.length = 1; for (const v of vs) { const o = document.createElement('option'); o.value = v.name; o.textContent = `${v.name} (${v.lang})`; sel.appendChild(o); }
  sel.value = (cfg && cfg.voiceName) || '';
}
speechSynthesis.onvoiceschanged = fillVoices;
$('voiceProvider').onchange = () => { $('grokRow').style.display = $('voiceProvider').value === 'grok' ? 'block' : 'none'; quick('voiceProvider', $('voiceProvider').value); };
$('grokVoice').onchange = () => quick('grokVoice', $('grokVoice').value);
$('xaiKey').onchange = async () => { const v = $('xaiKey').value.trim().replace(/^Bearer\s+/i, ''); if (!v) return; cfg = await P.saveConfig({ xaiKey: v }); $('xaiKey').value = ''; xaiState(); status('xAI key saved on this PC.', true); };
$('clearXai').onclick = async () => { cfg = await P.clearSecret('xaiKey'); xaiState(); status('xAI key cleared. The offline voice will speak.', true); };
function xaiState() { $('xaiKey').value = ''; $('xaiKey').placeholder = cfg.hasXaiKey ? '•••••••• saved (paste a new key to replace)' : 'xai-… (paste your xAI API key)'; }
$('voiceEngine').onchange = () => { $('winVoiceRow').style.display = $('voiceEngine').value === 'windows' ? 'block' : 'none'; quick('voiceEngine', $('voiceEngine').value); };
$('voiceRate').onchange = () => quick('voiceRate', Number($('voiceRate').value) || 1);
$('voiceName').onchange = () => quick('voiceName', $('voiceName').value);
$('voice').onchange = () => quick('voice', $('voice').checked);
$('testVoice').onclick = async () => {
  status('Making the voice…', null);
  const text = 'Genghis here. Voice check, loud and clear, chief.';
  if ($('voiceEngine').value === 'windows' && !($('voiceProvider').value === 'grok' && cfg.hasXaiKey)) { const u = new SpeechSynthesisUtterance(text); const v = speechSynthesis.getVoices().find(v => v.name === $('voiceName').value); if (v) u.voice = v; speechSynthesis.speak(u); status('Playing (Windows voice).', true); return; }
  const t0 = performance.now(); const r = await P.synthesize(text);
  if (!r.ok) { status('Natural voice failed: ' + r.error + ' (switch to Windows voices)', false); return; }
  const ctx = new AudioContext(); const buf = await ctx.decodeAudioData(r.wav.buffer.slice(r.wav.byteOffset, r.wav.byteOffset + r.wav.byteLength));
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
  status(`Playing (${r.engine === 'grok' ? 'Grok voice ' + $('grokVoice').value : 'offline voice'}, made in ${Math.round(performance.now() - t0)} ms).` + ($('voiceProvider').value === 'grok' && r.engine !== 'grok' ? ' Grok voice not used: add a key or check the connection.' : ''), true);
};

// ---------- hearing ----------
async function fillMics() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const sel = $('micDevice'); sel.length = 1;
    devs.forEach((d, i) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || `Microphone ${i + 1}`; sel.appendChild(o); });
    sel.value = cfg.micDeviceId || ''; if (sel.value !== (cfg.micDeviceId || '')) sel.value = '';
  } catch {}
}
$('micDevice').onchange = () => quick('micDeviceId', $('micDevice').value);
$('micSensitivity').oninput = () => { $('sensVal').textContent = Number($('micSensitivity').value).toFixed(1) + '×'; };
$('micSensitivity').onchange = () => quick('micSensitivity', Number($('micSensitivity').value));
$('talkKey').onchange = () => quick('talkKey', $('talkKey').value);
$('listenAfterReply').onchange = () => quick('listenAfterReply', $('listenAfterReply').checked);
$('testMic').onclick = async () => {
  try {
    const audio = cfg.micDeviceId ? { deviceId: { exact: cfg.micDeviceId } } : true;
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    const ctx = new AudioContext(); const src = ctx.createMediaStreamSource(stream); const an = ctx.createAnalyser(); src.connect(an);
    const arr = new Uint8Array(an.fftSize); let peak = 0; const t0 = performance.now();
    status('Say something for 3 seconds…', null);
    await new Promise(res => { const tick = () => { an.getByteTimeDomainData(arr); for (const x of arr) peak = Math.max(peak, Math.abs(x - 128)); if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(); }; tick(); });
    stream.getTracks().forEach(t => t.stop()); ctx.close(); fillMics();
    status(peak > 12 ? `Mic works (level ${peak}).` : `Mic is on but very quiet (level ${peak}). Try a higher sensitivity or another mic.`, peak > 12);
  } catch (e) { status('Mic blocked or missing: ' + (e.name || '') + '. Windows Settings → Privacy & security → Microphone → allow desktop apps.', false); }
};

// ---------- connection (secrets are never sent to this window; fields stay masked) ----------
function secretState() {
  $('webhookKey').value = ''; $('ntfyToken').value = '';
  $('webhookKey').placeholder = cfg.hasKey ? '•••••••• saved (paste a new key to replace)' : 'paste the key only, not the word Bearer';
  $('ntfyToken').placeholder = cfg.hasNtfyToken ? '•••••••• saved' : 'tk_… (only if replies stop arriving)';
}
$('clearKey').onclick = async () => { cfg = await P.clearSecret('webhookKey'); secretState(); status('Webhook key cleared.', true); };
$('clearTok').onclick = async () => { cfg = await P.clearSecret('ntfyToken'); secretState(); status('ntfy token cleared.', true); };
$('newTopic').onclick = async () => { $('ntfyTopic').value = await P.newTopic(); status('New topic made. Save, then re-send the setup prompt to Genghis.', null); };
$('copyPrompt').onclick = async () => {
  const server = ($('ntfyServer').value.trim() || 'https://ntfy.sh').replace(/\/+$/, '');
  const p = await P.routinePrompt();
  await P.copy(p.replaceAll('{{NTFY_URL}}', `${server}/${$('ntfyTopic').value.trim()}`));
  status('Setup prompt copied. Paste it into Genghis\'s chat in the Grok Bot app.', true);
};
function collectConnection() {
  const c = {
    webhookUrl: $('webhookUrl').value.trim(), ntfyTopic: $('ntfyTopic').value.trim(),
    ntfyServer: ($('ntfyServer').value.trim() || 'https://ntfy.sh').replace(/\/+$/, ''),
  };
  const key = $('webhookKey').value.trim().replace(/^Authorization:\s*/i, '').replace(/^Bearer\s+/i, '');
  if (key) c.webhookKey = key; // empty = keep the saved key
  const tok = $('ntfyToken').value.trim().replace(/^Bearer\s+/i, '');
  if (tok) c.ntfyToken = tok;
  return c;
}
async function save() {
  const c = collectConnection();
  if (c.ntfyTopic.length < 20) { show('connection'); status('Reply topic is too short. Click New to make a long random one.', false); return false; }
  c.sleepAfterMin = Math.max(1, Number($('sleepAfterMin').value) || 10);
  cfg = await P.saveConfig(c); secretState(); status('Saved.', true); return true;
}
$('save').onclick = save;
$('test').onclick = async () => {
  if (!(await save())) return;
  status('Sending test… (the reply can take a minute or two and pops up over the pet)', null);
  const r = await P.testMessage();
  status(r.ok ? `Delivered to Grok Bot (HTTP ${r.status}). Watch the pet for the reply.` : (r.error || 'Failed.'), r.ok);
};

// ---------- behavior / system ----------
$('followStrength').oninput = () => { $('followVal').textContent = Math.round(Number($('followStrength').value) * 100) + '%'; };
$('followStrength').onchange = () => quick('followStrength', Number($('followStrength').value));
for (const k of ['cloak', 'hoverReact', 'clickBlink', 'autoHide', 'wander', 'autostart']) $(k).onchange = () => quick(k, $(k).checked);
$('sleepAfterMin').onchange = () => quick('sleepAfterMin', Math.max(1, Number($('sleepAfterMin').value) || 10));
$('layer').onchange = () => quick('layer', $('layer').value);
$('theme').onchange = async () => { await quick('theme', $('theme').value); document.body.classList.toggle('light', cfg.theme === 'light'); };

async function load() {
  cfg = await P.getConfig();
  document.body.classList.toggle('light', cfg.theme === 'light');
  $('ver').textContent = `Genghis Pet ${cfg.version}`;
  $('folder').textContent = `Settings folder: ${cfg.userData}`;
  for (const k of ['webhookUrl', 'ntfyTopic', 'ntfyServer', 'sleepAfterMin']) $(k).value = cfg[k] ?? '';
  secretState();
  $('scale').value = cfg.scale || 1; $('scale').oninput();
  $('shape').value = cfg.shape || 'teardrop'; $('color').value = cfg.color || DEFAULT_COLOR; $('colorHex').value = $('color').value; markSwatch($('color').value);
  $('voice').checked = !!cfg.voice; $('listenAfterReply').checked = !!cfg.listenAfterReply;
  $('voiceProvider').value = cfg.voiceProvider === 'piper' ? 'piper' : 'grok'; $('grokVoice').value = cfg.grokVoice || 'ara'; if (!$('grokVoice').value) $('grokVoice').value = 'ara';
  $('grokRow').style.display = $('voiceProvider').value === 'grok' ? 'block' : 'none'; xaiState();
  $('voiceEngine').value = cfg.voiceEngine === 'windows' ? 'windows' : 'natural'; $('voiceRate').value = String(cfg.voiceRate || 1); if (!$('voiceRate').value) $('voiceRate').value = '1';
  $('winVoiceRow').style.display = $('voiceEngine').value === 'windows' ? 'block' : 'none';
  const va = cfg.voiceAvail || {}; $('voiceInfo').textContent = `Speech-to-text: ${va.whisper ? 'built-in' : (va.windowsSpeech ? 'Windows' : 'missing')} · Voice: ${va.piper ? 'natural' : 'Windows'}`;
  $('micSensitivity').value = cfg.micSensitivity || 1; $('micSensitivity').oninput();
  $('talkKey').value = cfg.talkKey || 'Control+Alt+V'; if (!$('talkKey').value) $('talkKey').value = 'Control+Alt+V';
  $('followStrength').value = cfg.followStrength == null ? 0.7 : cfg.followStrength; $('followStrength').oninput();
  $('cloak').checked = !!cfg.cloak; $('hoverReact').checked = cfg.hoverReact !== false; $('clickBlink').checked = cfg.clickBlink !== false; $('autoHide').checked = !!cfg.autoHide;
  $('wander').checked = !!cfg.wander; $('autostart').checked = !!cfg.autostart;
  $('layer').value = cfg.layer === 'desktop' ? 'desktop' : 'top'; $('theme').value = cfg.theme === 'light' ? 'light' : 'dark';
  fillVoices(); await fillModels();
  const s = await P.settingsSection(); show(s || null);
}
load();
