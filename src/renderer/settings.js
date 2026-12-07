const $ = (id) => document.getElementById(id);
const SWATCHES = [
  ['Lipstick red', '#c8102e'], ['Icon red', '#ff3e51'], ['Crimson', '#dc143c'], ['Orange', '#ff7a1a'], ['Gold', '#ffc21a'],
  ['Green', '#2fb84f'], ['Teal', '#14a3a3'], ['Blue', '#2f7cf6'], ['Navy', '#1f2f6b'], ['Purple', '#7b3fe4'],
  ['Pink', '#ff6fae'], ['Brown', '#7a4a2a'], ['Black (glossy)', '#18181b'], ['White', '#f2f2f4'], ['Gray', '#8a8d93'],
];
const DEFAULT_COLOR = '#c8102e';
function markSwatch(hex) {
  hex = (hex || '').toLowerCase(); let name = 'Custom';
  document.querySelectorAll('.swatch').forEach(b => { const on = b.dataset.hex === hex; b.classList.toggle('sel', on); if (on) name = b.dataset.name; });
  $('colorName').textContent = `· ${name} (${hex})${hex === DEFAULT_COLOR ? ' · default' : ''}`;
}
async function applyColor(hex) {
  $('color').value = hex; $('colorHex').value = hex; markSwatch(hex);
  cfg = await window.pet.saveConfig({ color: hex }); // applies live to the pet + saves
}
for (const [name, hex] of SWATCHES) {
  const b = document.createElement('button'); b.className = 'swatch'; b.title = name + (hex === DEFAULT_COLOR ? ' (default)' : '');
  b.dataset.hex = hex; b.dataset.name = name; b.style.background = hex; b.setAttribute('aria-label', name);
  b.onclick = () => applyColor(hex); document.getElementById('swatches').appendChild(b);
}
const status = (msg, ok) => { const s = $('status'); s.textContent = msg; s.className = ok == null ? '' : (ok ? 'ok' : 'bad'); };
let cfg;
async function load() {
  cfg = await window.pet.getConfig();
  $('ver').textContent = `Version ${cfg.version} • settings folder: ${cfg.userData}`;
  for (const k of ['webhookUrl', 'webhookKey', 'ntfyTopic', 'ntfyServer', 'ntfyToken', 'sleepAfterMin', 'scale']) $(k).value = cfg[k] ?? '';
  $('shape').value = cfg.shape || 'teardrop'; $('color').value = cfg.color || DEFAULT_COLOR; $('colorHex').value = $('color').value; markSwatch($('color').value);
  $('voice').checked = !!cfg.voice; $('wander').checked = !!cfg.wander; $('autostart').checked = !!cfg.autostart; $('listenAfterReply').checked = !!cfg.listenAfterReply;
  $('voiceEngine').value = cfg.voiceEngine === 'windows' ? 'windows' : 'natural'; $('voiceRate').value = String(cfg.voiceRate || 1); if (!$('voiceRate').value) $('voiceRate').value = '1';
  $('winVoiceRow').style.display = $('voiceEngine').value === 'windows' ? 'block' : 'none';
  const va = cfg.voiceAvail || {}; $('voiceInfo').textContent = `Speech-to-text: ${va.whisper ? 'built-in' : (va.windowsSpeech ? 'Windows' : 'missing')} • Voice: ${va.piper ? 'natural' : 'Windows'}`; $('layer').value = cfg.layer === 'desktop' ? 'desktop' : 'top';
  if (cfg.model === 'blob' || cfg.model === 'robot') $('model').value = cfg.model; else { $('model').value = 'custom'; $('customGlb').value = cfg.model; }
  $('customGlb').style.display = $('model').value === 'custom' ? 'block' : 'none';
  fillVoices();
}
function fillVoices() {
  const sel = $('voiceName'); const vs = speechSynthesis.getVoices();
  sel.length = 1; for (const v of vs) { const o = document.createElement('option'); o.value = v.name; o.textContent = `${v.name} (${v.lang})`; sel.appendChild(o); }
  sel.value = cfg && cfg.voiceName || '';
}
speechSynthesis.onvoiceschanged = fillVoices;
function collect() {
  const model = $('model').value === 'custom' ? ($('customGlb').value.trim() || 'blob') : $('model').value;
  let key = $('webhookKey').value.trim().replace(/^Authorization:\s*/i, '').replace(/^Bearer\s+/i, '');
  return {
    webhookUrl: $('webhookUrl').value.trim(), webhookKey: key,
    ntfyTopic: $('ntfyTopic').value.trim(), ntfyToken: $('ntfyToken').value.trim().replace(/^Bearer\s+/i, ''), ntfyServer: ($('ntfyServer').value.trim() || 'https://ntfy.sh').replace(/\/+$/, ''),
    voice: $('voice').checked, voiceName: $('voiceName').value, voiceEngine: $('voiceEngine').value, voiceRate: Number($('voiceRate').value) || 1, listenAfterReply: $('listenAfterReply').checked, autostart: $('autostart').checked, wander: $('wander').checked, layer: $('layer').value,
    shape: $('shape').value, color: /^#[0-9a-f]{6}$/i.test($('colorHex').value) ? $('colorHex').value.toLowerCase() : DEFAULT_COLOR,
    sleepAfterMin: Math.max(1, Number($('sleepAfterMin').value) || 10), model, scale: Math.min(1.4, Math.max(0.5, Number($('scale').value) || 1)),
  };
}
async function save() {
  const c = collect();
  if (c.ntfyTopic.length < 20) { status('Reply topic is too short. Click New to make a long random one.', false); return false; }
  cfg = await window.pet.saveConfig(c); status('Saved.', true); return true;
}
$('model').onchange = () => { $('customGlb').style.display = $('model').value === 'custom' ? 'block' : 'none'; };
$('showKey').onclick = () => { const k = $('webhookKey'); k.type = k.type === 'password' ? 'text' : 'password'; $('showKey').textContent = k.type === 'password' ? 'Show' : 'Hide'; };
$('newTopic').onclick = async () => { $('ntfyTopic').value = await window.pet.newTopic(); status('New topic made. Save, then re-send the setup prompt to Genghis so the routine knows (it also rides along in every message).', null); };
$('copyPrompt').onclick = async () => {
  const c = collect();
  let p = await window.pet.routinePrompt();
  await window.pet.copy(p.replaceAll('{{NTFY_URL}}', `${c.ntfyServer}/${c.ntfyTopic}`));
  status('Setup prompt copied. Paste it into Genghis\'s chat in the Grok Bot app.', true);
};
$('save').onclick = save;
$('color').oninput = () => { $('colorHex').value = $('color').value; markSwatch($('color').value); };
$('color').onchange = () => applyColor($('color').value.toLowerCase());
$('colorHex').onchange = () => { const v = $('colorHex').value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) applyColor(v.toLowerCase()); };
$('shape').onchange = async () => { cfg = await window.pet.saveConfig({ shape: $('shape').value }); };
$('test').onclick = async () => {
  if (!(await save())) return;
  status('Sending test… (the reply can take up to a couple of minutes and will pop up over Genghis)', null);
  const r = await window.pet.testMessage();
  status(r.ok ? `Delivered to Grok Bot (HTTP ${r.status}). Watch Genghis for the reply.` : (r.error || 'Failed.'), r.ok);
};
load();

$('layer').onchange = async () => { cfg = await window.pet.saveConfig({ layer: $('layer').value }); };

const quick = (k, v) => window.pet.saveConfig({ [k]: v }).then(c => { cfg = c; status('Saved.', true); });
$('voiceEngine').onchange = () => { $('winVoiceRow').style.display = $('voiceEngine').value === 'windows' ? 'block' : 'none'; quick('voiceEngine', $('voiceEngine').value); };
$('voiceRate').onchange = () => quick('voiceRate', Number($('voiceRate').value) || 1);
$('voiceName').onchange = () => quick('voiceName', $('voiceName').value);
$('voice').onchange = () => quick('voice', $('voice').checked);
$('listenAfterReply').onchange = () => quick('listenAfterReply', $('listenAfterReply').checked);
$('autostart').onchange = () => quick('autostart', $('autostart').checked);
$('wander').onchange = () => quick('wander', $('wander').checked);
$('testVoice').onclick = async () => {
  status('Making his voice…', null);
  const text = 'Genghis here. Voice check, loud and clear, chief.';
  if ($('voiceEngine').value === 'windows') { const u = new SpeechSynthesisUtterance(text); const v = speechSynthesis.getVoices().find(v => v.name === $('voiceName').value); if (v) u.voice = v; speechSynthesis.speak(u); status('Playing (Windows voice).', true); return; }
  const t0 = performance.now(); const r = await window.pet.synthesize(text);
  if (!r.ok) { status('Natural voice failed: ' + r.error + ' (switch Voice to Windows voices)', false); return; }
  const ctx = new AudioContext(); const buf = await ctx.decodeAudioData(r.wav.buffer.slice(r.wav.byteOffset, r.wav.byteOffset + r.wav.byteLength));
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
  status(`Playing (natural voice, made in ${Math.round(performance.now() - t0)} ms).`, true);
};
$('testMic').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext(); const src = ctx.createMediaStreamSource(stream); const an = ctx.createAnalyser(); src.connect(an);
    const arr = new Uint8Array(an.fftSize); let peak = 0; const t0 = performance.now();
    status('Say something for 3 seconds…', null);
    await new Promise(res => { const tick = () => { an.getByteTimeDomainData(arr); for (const x of arr) peak = Math.max(peak, Math.abs(x - 128)); if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(); }; tick(); });
    stream.getTracks().forEach(t => t.stop()); ctx.close();
    status(peak > 12 ? `Mic works (level ${peak}).` : `Mic is on but very quiet (level ${peak}). Check the default mic in Windows Sound settings.`, peak > 12);
  } catch (e) { status('Mic blocked or missing: ' + (e.name || '') + ' ' + (e.message || '') + '. Windows Settings → Privacy & security → Microphone → allow desktop apps.', false); }
};
$('showTok').onclick = () => { const k = $('ntfyToken'); k.type = k.type === 'password' ? 'text' : 'password'; $('showTok').textContent = k.type === 'password' ? 'Show' : 'Hide'; };
