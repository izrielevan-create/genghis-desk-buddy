import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createBlob, createGlb } from './character.js';
import { createVrm } from './vrm-character.js';
import { createLayered } from './layered-character.js';
import { initDock } from './dock.js';
import { listen, playWav, chime } from './voice-io.js';

const api = window.pet;
const PREVIEW = new URLSearchParams(location.search).has('preview');
const PREVIEW_VRM = new URLSearchParams(location.search).has('vrm');
const canvas = document.getElementById('stage');
const bubble = document.getElementById('bubble');
const bubbleText = document.getElementById('bubbleText');
const chat = document.getElementById('chat');
const chatInput = document.getElementById('chatInput');
const chatStatus = document.getElementById('chatStatus');
const zzz = document.getElementById('zzz');

let config = await api.getConfig();

// ---------- three.js scene ----------
const BUBBLE_SPACE = 160;
const HEADROOM = 64;   // extra canvas px above the old stage top (layered Genghis)
const isVrmId = (m) => /^(vrm(user)?|layered):/.test(String(m || ''));
let W = PREVIEW && !PREVIEW_VRM ? 600 : 340, H = PREVIEW && !PREVIEW_VRM ? 600 : 280;
if (PREVIEW && !PREVIEW_VRM) { canvas.style.width = W + 'px'; canvas.style.height = H + 'px'; }
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: PREVIEW, premultipliedAlpha: true, powerPreference: 'low-power' }); }
catch (e) { api.webglFailed(String(e && e.message || e)); throw e; } // main relaunches with software rendering
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); api.log('webgl context lost'); });
canvas.addEventListener('webglcontextrestored', () => { api.log('webgl context restored'); loadCharacter(); });
renderer.setPixelRatio(PREVIEW ? 1 : Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(W, H, false);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping; // keep the icon red saturated (no pink wash)

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; // not used as scene.environment: it washed the red to pink

const camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 100);
function blobCamera() {
  camera.fov = 30; camera.aspect = W / H;
  if (PREVIEW && !PREVIEW_VRM) { camera.position.set(0, 1.6, 9.2); camera.lookAt(0, 1.45, 0); }
  else { camera.position.set(0, 1.9, 7); camera.lookAt(0, 1.75, 0); }
  camera.updateProjectionMatrix();
}
// VRM: waist-up framing (like AIRI's desktop girl), model nudged left to leave room for the buttons
function vrmCamera() {
  const f = ch.frame; const bottom = f.hipsY - 0.12, top = f.top + 0.05;
  let vh = top - bottom, cy = (top + bottom) / 2;
  if (ch.layered) { vh = vh * H / Math.max(1, H - HEADROOM); cy = bottom + vh / 2; }   // same scale, extra view above the old top
  camera.fov = 22; camera.aspect = W / H;
  const d = (vh / 2) / Math.tan((camera.fov / 2) * Math.PI / 180);
  const shift = ch.layered ? 0 : (W > 0 ? (30 / W) : 0) * vh * camera.aspect; // VRM: ~30 px to the left
  camera.position.set(shift, cy, d); camera.lookAt(shift, cy, 0); camera.updateProjectionMatrix();
}
// layout: stage fills the window below the bubble space (VRM window is sized by main from screen height)
function layout() {
  if (PREVIEW && !PREVIEW_VRM) return;
  const vrm = ch && ch.kind === 'vrm';
  W = vrm ? Math.max(200, window.innerWidth) : 340;
  H = vrm ? Math.max(200, window.innerHeight - BUBBLE_SPACE) : 280;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  document.documentElement.style.setProperty('--stageW', W + 'px');
  document.documentElement.style.setProperty('--stageH', H + 'px');
  renderer.setSize(W, H, false);
  if (vrm) vrmCamera(); else blobCamera();
}
window.addEventListener('resize', () => layout());

const LIGHT = { hemi: 1.5, key: 2.65, rim: 0.8 };
const hemi = new THREE.HemisphereLight(0xffffff, 0xa8a8a8, LIGHT.hemi); scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, LIGHT.key); key.position.set(2, 3, 6); scene.add(key);
const rim = new THREE.DirectionalLight(0xffffff, LIGHT.rim); rim.position.set(-4, 2, -5); scene.add(rim);

let ch;
const LIGHTS = { blob: { hemi: 1.5, key: 2.65, rim: 0.8 }, vrm: { hemi: 1.1, key: 2.1, rim: 0.9 } };
let loadSeq = 0;
async function loadCharacter() {
  const seq = ++loadSeq;
  const m = config.model || 'blob';
  let next = null;
  try {
    if (isVrmId(m)) {
      if (/^layered:/.test(m)) { const rl = await api.readLayered(); if (!rl || !rl.ok) throw new Error('read layered: ' + (rl && rl.error)); next = await createLayered(rl.rig, rl.images); }
      else { const r = await api.readModel(m); if (!r || !r.ok) throw new Error('read model: ' + (r && r.error)); next = await createVrm(r.bytes); }
      if (next && next.setOutfit) next.setOutfit(!!config.cloak);
      api.log('vrm loaded', { name: next.meta && (next.meta.name || next.meta.title), version: next.meta && next.meta.metaVersion });
    }
  } catch (e) { api.log('vrm load failed, using blob', String(e && e.message || e)); next = null; }
  if (seq !== loadSeq) return;
  if (next) {
    if (ch) { scene.remove(ch.root); ch.dispose && ch.dispose(); }
    ch = next; scene.add(ch.root);
    hemi.intensity = LIGHTS.vrm.hemi; key.intensity = LIGHTS.vrm.key; rim.intensity = LIGHTS.vrm.rim; key.position.set(1.2, 2.5, 4);
    layout(); document.body.classList.add('vrm');
    return;
  }
  document.body.classList.remove('vrm');
  hemi.intensity = LIGHTS.blob.hemi; key.intensity = LIGHTS.blob.key; rim.intensity = LIGHTS.blob.rim; key.position.set(2, 3, 6);
  if (ch) { scene.remove(ch.root); ch.dispose && ch.dispose(); }
  try {
    if (m === 'robot') ch = await createGlb('../assets/RobotExpressive.glb');
    else if (m !== 'blob' && /\.glb$/i.test(m)) ch = await createGlb('file:///' + m.replace(/\\/g, '/').replace(/^\/+/, ''));
    else ch = createBlob({ shape: config.shape, color: config.color });
  } catch (e) { api.log('model load failed, using blob', String(e)); ch = createBlob({ shape: config.shape, color: config.color }); }
  const s = Number(config.scale) || 1; ch.root.scale.setScalar(s);
  scene.add(ch.root);
  layout();
}
function applyTheme() { document.body.classList.toggle('light', config.theme === 'light'); }
applyTheme();
await loadCharacter();
let dock = null;

// ---------- behavior state ----------
const S = { mode: 'idle', t0: 0, data: {} };
let now = 0;
let lastActive = 0;
let speaking = false, typing = false;
let walkDir = 1, walkUntil = 0;
let nextWander = 6 + Math.random() * 8;
let nextDance = 120 + Math.random() * 180;
let nextGlance = 1, nextBlink = 2;
let nextZ = 0;
let mouseNear = false, mouseLook = { x: 0, y: 0 };
let pendingSince = 0;
let bubbleHideAt = 0;
let connected = false;

function setMode(mode, data = {}) {
  S.mode = mode; S.t0 = now; S.data = data;
  ch.play && ch.play(mode === 'happy' || mode === 'done' ? (mode === 'done' ? 'done' : 'happy') : mode);
  if (mode !== 'sleep') zzz.innerHTML = '';
}
function elapsed() { return now - S.t0; }
function wake() { lastActive = now; if (S.mode === 'sleep') setMode('happy', { small: true }); }

const QUIPS = [
  'At ease, chief.', 'Reporting for duty.', 'Standing by, Izriel.', 'Hydrate. That\'s an order.',
  'Ooh-rah.', 'Still here. Still loyal.', 'Poke me again, I dare you.', 'Write one page today, chief.',
  'Coffee status? Asking for morale.', 'The night shift fears you.', 'Hollowtide won\'t write itself.',
  'Double-click me if you need something.', 'Holding the line.', 'All quiet on the desktop front.',
];

// ---------- bubble ----------
let typeTimer = null;
function showBubble(text, { error = false, thinking = false, hold = null, type = true } = {}) {
  clearInterval(typeTimer);
  bubble.classList.remove('hidden');
  bubble.classList.toggle('error', !!error);
  bubble.classList.toggle('thinking', !!thinking);
  if (!type || thinking) { bubbleText.textContent = text; typing = false; }
  else {
    typing = true; bubbleText.textContent = ''; let i = 0;
    typeTimer = setInterval(() => {
      i += 2; bubbleText.textContent = text.slice(0, i); bubble.scrollTop = bubble.scrollHeight;
      if (i >= text.length) { clearInterval(typeTimer); typing = false; }
    }, 40);
  }
  bubbleHideAt = hold === Infinity ? Infinity : now + (hold ?? Math.max(6, text.length * 0.07 + 4));
}
function hideBubble() { clearInterval(typeTimer); typing = false; bubble.classList.add('hidden'); bubbleHideAt = 0; }
bubble.addEventListener('click', () => { if (mic) { mic.stop(); return; } if (speaking) stopSpeaking(); hideBubble(); if (S.mode === 'error') setMode('idle'); });

// ---------- voice out: bundled natural voice (Piper) -> fallback Windows voices ----------
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  if (config.voiceName) { const v = vs.find(v => v.name === config.voiceName); if (v) return v; }
  return vs.find(v => /Natural/i.test(v.name) && /^en/i.test(v.lang)) || vs.find(v => /David|Guy|Mark|Andrew|Christopher/i.test(v.name) && /en/i.test(v.lang)) || vs.find(v => /^en(-|_)US/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
}
let player = null, speakSeq = 0, speechLevel = 0;
function stopSpeaking() { speakSeq++; try { player && player.stop(); } catch {} player = null; try { speechSynthesis.cancel(); } catch {} speaking = false; }
function speakWindows(clean) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      const v = pickVoice(); if (v) u.voice = v;
      u.rate = 1.05 * (Number(config.voiceRate) || 1); u.pitch = 0.95;
      u.onend = u.onerror = () => resolve();
      speechSynthesis.speak(u);
      setTimeout(() => { if (!speechSynthesis.speaking && !speechSynthesis.pending) resolve(); }, 2500);
    } catch { resolve(); }
  });
}
/** Speak text; resolves when finished. */
async function speak(text) {
  if (!config.voice) return;
  const seq = ++speakSeq;
  const clean = String(text).replace(/https?:\/\/\S+/g, 'the link').replace(/[*_`#>]/g, '').slice(0, 700);
  speaking = true;
  try {
    if (config.voiceEngine !== 'windows' || (config.voiceProvider !== 'piper' && config.hasXaiKey)) {
      const r = await api.synthesize(clean);
      if (seq !== speakSeq) return;
      if (r && r.ok) { player = await playWav(r.wav); await player.ended; return; }
      api.log('natural voice failed, using Windows voice:', r && r.error);
    }
    if (seq === speakSeq) await speakWindows(clean);
  } catch (e) { api.log('speak failed', String(e)); }
  finally { if (seq === speakSeq) { speaking = false; player = null; } }
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};

// ---------- voice in: push-to-talk (Ctrl+Alt+V, mic button, or right-click → Talk) ----------
let mic = null, micLevel = 0, lastTurnWasVoice = false;
async function toggleTalk() {
  if (mic) { mic.stop(); return; }           // second press = done talking
  if (S.mode === 'thinking' && pendingSince) { showBubble('Still working on your last one, chief…', { thinking: true, hold: Infinity }); return; }
  stopSpeaking();                           // barge in: interrupt him
  wake(); closeChat();
  if (!configured()) { setMode('error'); showBubble('Not connected yet. Right-click me → Settings, paste the webhook URL and key.', { error: true, hold: 10, type: false }); return; }
  try {
    mic = await listen({ onLevel: (l) => { micLevel = l; }, deviceId: config.micDeviceId || '', sensitivity: Number(config.micSensitivity) || 1 });
    dock && dock.refresh();
  } catch (e) {
    mic = null; setMode('error');
    const denied = /denied|NotAllowed|Permission/i.test(String(e && (e.name + e.message)));
    const none = /NotFound|DevicesNotFound/i.test(String(e && (e.name + e.message)));
    showBubble(none ? 'No microphone found. Plug one in (or pick it as the default in Windows Sound settings).'
      : denied ? 'Windows blocked the mic. Settings → Privacy & security → Microphone → turn on "Let desktop apps access your microphone".'
      : 'Mic error: ' + (e && e.message || e), { error: true, hold: 14, type: false });
    api.log('mic failed', String(e && (e.name + ': ' + e.message)));
    return;
  }
  chime(true);
  setMode('listening'); bubble.classList.add('listening');
  showBubble('🎙 Listening… talk now.\nJust pause when you\'re done (or press Ctrl+Alt+V).', { hold: Infinity, type: false });
  const t0 = performance.now();
  const rec = await mic.done; mic = null; micLevel = 0; bubble.classList.remove('listening'); dock && dock.refresh();
  if (!rec) { hideBubble(); setMode('idle'); return; }
  chime(false);
  setMode('thinking'); showBubble('Got it', { thinking: true, hold: Infinity });
  const stt = await api.transcribe(rec.wav);
  const sttMs = Math.round(performance.now() - t0 - rec.seconds * 1000);
  if (!stt.ok) { setMode('error'); showBubble("I couldn't turn that into text. " + (stt.error || '').slice(0, 160), { error: true, hold: 10, type: false }); return; }
  const text = (stt.text || '').trim();
  api.log('heard', { chars: text.length, seconds: rec.seconds.toFixed(1), engine: stt.engine, sttMs: stt.ms });
  if (!text) { setMode('idle'); showBubble("Didn't catch that. Try again a little closer to the mic.", { hold: 5, type: false }); return; }
  lastTurnWasVoice = true;
  await ask(text, { voice: true, echo: true });
}

// ---------- chat ----------
function configured() { return !!(config.webhookUrl && config.hasKey); }
let thinkingNote = 0;
async function ask(text, { voice = false, echo = false } = {}) {
  setMode('thinking'); pendingSince = now; thinkingNote = 0;
  showBubble(echo ? `“${text.length > 120 ? text.slice(0, 117) + '…' : text}”\nThinking` : 'Thinking', { thinking: true, hold: Infinity });
  const r = await api.sendMessage(text, { voice });
  if (!r.ok) {
    pendingSince = 0; setMode('error');
    showBubble(r.error || 'Something went wrong.', { error: true, hold: 12, type: false });
    if (voice && config.voice) speak(r.kind === 'offline' ? "We're offline, chief." : "Couldn't reach Grok Bot, chief.");
    return;
  }
  if (!connected) showBubble((echo ? `“${text.slice(0, 80)}”\n` : '') + 'Sent. Reply channel is reconnecting', { thinking: true, hold: Infinity });
}
// ---------- chat ----------
function openChat() {
  wake();
  hideBubble();
  chat.classList.remove('hidden');
  api.focusPet();
  setTimeout(() => chatInput.focus(), 30);
  chatStatus.textContent = configured() ? (connected ? 'Connected • Enter to send • 🎤 or Ctrl+Alt+V to talk' : 'Reconnecting to reply channel…') : 'Not set up yet: right-click me → Settings…';
}
function closeChat() { chat.classList.add('hidden'); chatInput.blur(); }
chatInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') { closeChat(); return; }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const text = chatInput.value.trim(); if (!text) return;
    chatInput.value = ''; closeChat();
    lastTurnWasVoice = false;
    await ask(text, { voice: false });
  }
});

api.on('open-chat', openChat);
api.on('talk', toggleTalk);
document.getElementById('micBtn').addEventListener('click', (e) => { e.preventDefault(); toggleTalk(); });
api.on('config', async (c) => {
  const vrmNow = isVrmId(c.model);
  const modelChanged = c.model !== config.model || (!vrmNow && (c.scale !== config.scale || c.shape !== config.shape || c.color !== config.color));
  config = c; applyTheme(); dock && dock.refresh();
  if (ch && ch.setOutfit) ch.setOutfit(!!c.cloak);
  if (modelChanged) await loadCharacter();
});
api.on('ntfy-status', (s) => { connected = !!s.connected; if (!chat.classList.contains('hidden')) chatStatus.textContent = connected ? 'Connected • Enter to send • 🎤 or Ctrl+Alt+V to talk' : 'Reconnecting to reply channel…'; });
api.on('do', (what) => { wake(); if (what === 'dance') setMode('dance'); });
api.on('reply', async ({ text, local }) => {
  wake(); pendingSince = 0; closeChat(); if (mic) mic.cancel();
  setMode('talking');
  showBubble(text, {});
  const again = lastTurnWasVoice && config.listenAfterReply && !local;
  await speak(text);
  if (again && !mic && S.mode !== 'thinking') setTimeout(() => { if (!mic) toggleTalk(); }, 400);
});

// ---------- pointer: hit testing, click, drag ----------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let interactive = false;
function setInteractive(on) { if (on !== interactive) { interactive = on; api.setInteractive(on); } }
// pixel-accurate hit test: read the alpha of the rendered pixel under the cursor (VRM)
const px = new Uint8Array(4);
function alphaAt(clientX, clientY, renderNow) {
  const r = canvas.getBoundingClientRect();
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return 0;
  if (renderNow) renderer.render(scene, camera);
  const gl = renderer.getContext(); const dpr = renderer.getPixelRatio();
  const x = Math.floor((clientX - r.left) * dpr), y = Math.floor((r.bottom - clientY) * dpr);
  try { gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } catch { return 0; }
  return px[3];
}
function overCharacter(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return false;
  if (ch.kind === 'vrm') return alphaAt(clientX, clientY, true) > 24;
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster.intersectObjects(ch.hitMeshes, false).length > 0;
}
function overUi(x, y) {
  const el = document.elementFromPoint(x, y); if (!el) return false;
  if (el.closest && el.closest('#dock, #grid')) return true;
  return !!(bubble.contains(el) || chat.contains(el)) && (!bubble.classList.contains('hidden') || !chat.classList.contains('hidden'));
}

let drag = null;
window.addEventListener('mousemove', (e) => {
  if (drag) {
    const dx = e.screenX - drag.lx, dy = e.screenY - drag.ly;
    if (!drag.moved && Math.abs(e.screenX - drag.sx) + Math.abs(e.screenY - drag.sy) > 5) { drag.moved = true; setMode('drag'); }
    if (drag.moved && (dx || dy)) { drag.lx = e.screenX; drag.ly = e.screenY; api.moveBy(dx, dy); }
    return;
  }
  cursor = { x: e.clientX, y: e.clientY, at: now };
  const hit = ch.kind === 'vrm' ? hoverHit : overCharacter(e.clientX, e.clientY);
  setInteractive(hit || overUi(e.clientX, e.clientY) || !chat.classList.contains('hidden'));
});
document.addEventListener('mouseleave', () => { if (!drag) setInteractive(!chat.classList.contains('hidden')); });
// global cursor (main polls screen.getCursorScreenPoint), window-relative CSS px: drives look-at anywhere on screen
let cursor = null, hoverHit = false, overWindow = false;
api.on('cursor', (c) => {
  cursor = { x: c.x, y: c.y, at: now };
  overWindow = c.x >= 0 && c.y >= 0 && c.x <= window.innerWidth && c.y <= window.innerHeight;
  // blob: old behaviour (eyes follow when near), now from the global cursor
  const r = canvas.getBoundingClientRect();
  const dx = c.x - (r.left + r.width / 2), dy = c.y - (r.top + r.height * 0.55);
  mouseNear = Math.hypot(dx, dy) < 260; mouseLook.x = dx / 170; mouseLook.y = -dy / 170;
  if (S.mode === 'sleep' && Math.hypot(dx, dy) < 90) wake();
});
// mouse wheel over her = resize (saved); main resizes the window, bottom-right stays put
let wheelTimer = null, pendingScale = null;
window.addEventListener('wheel', (e) => {
  if (!overCharacter(e.clientX, e.clientY) && !overUi(e.clientX, e.clientY)) return;
  e.preventDefault();
  const cur = pendingScale ?? (Number(config.scale) || 1);
  pendingScale = Math.round(Math.min(1.8, Math.max(0.5, cur * (e.deltaY < 0 ? 1.06 : 1 / 1.06))) * 100) / 100;
  if (ch.kind !== 'vrm') ch.root.scale.setScalar(pendingScale);
  clearTimeout(wheelTimer); wheelTimer = setTimeout(() => { const s = pendingScale; pendingScale = null; api.saveConfig({ scale: s }); }, 180);
}, { passive: false });
canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !overCharacter(e.clientX, e.clientY)) return;
  drag = { sx: e.screenX, sy: e.screenY, lx: e.screenX, ly: e.screenY, moved: false };
});
window.addEventListener('mouseup', () => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.moved) { api.dragEnd(); setMode('happy', { small: true }); lastActive = now; return; }
  // click reaction
  wake();
  if (mic) { mic.stop(); return; }            // click while listening = done talking
  if (speaking) { stopSpeaking(); return; }   // click while talking = hush
  // single click waits a beat so a double-click (open the type box) can cancel it
  clearTimeout(clickTimer);
  clickTimer = setTimeout(singleClick, 260);
});
let clickTimer = null;
function singleClick() {
  clickTimer = null;
  if (ch.kind === 'vrm') { if (config.clickBlink !== false) ch.blink(0.22); return; } // deliberate blink
  if (S.mode === 'thinking') return; // don't interrupt; just wiggle eyes
  setMode('happy');
  if (bubble.classList.contains('hidden') || bubbleHideAt !== Infinity) {
    const q = QUIPS[Math.floor(Math.random() * QUIPS.length)];
    showBubble(q, { hold: 3.5 });
    if (config.voice) speak(q);
  }
}
canvas.addEventListener('dblclick', (e) => { clearTimeout(clickTimer); clickTimer = null; if (overCharacter(e.clientX, e.clientY)) openChat(); });
window.addEventListener('contextmenu', (e) => { e.preventDefault(); if (overCharacter(e.clientX, e.clientY)) api.contextMenu(); });

// ---------- animation ----------
const rand = (a, b) => a + Math.random() * (b - a);
function hopCurve(p, height) { return Math.sin(Math.min(1, Math.max(0, p)) * Math.PI) * height; }
const ease = (x) => 1 - Math.pow(1 - x, 3);

function computePose(dt) {
  const t = now, e = elapsed();
  const pose = { sx: 1, sy: 1, hop: 0, tilt: 0, face: 0, glow: 0, ring: 0, ringSpeed: 1.6, sad: false };
  const breath = Math.sin(t * 2.1) * 0.028;
  let eyes = 'open';
  let lookX = null, lookY = null;

  switch (S.mode) {
    case 'idle': {
      pose.sy = 1 + breath; pose.sx = 1 - breath * 0.55; pose.tilt = Math.sin(t * 0.7) * 0.035;
      break;
    }
    case 'walk': {
      const period = 0.52; const p = (e % period) / period;
      if (p < 0.14) { const k = p / 0.14; pose.sy = 1 - 0.16 * Math.sin(k * Math.PI / 2); pose.sx = 1 + 0.09 * Math.sin(k * Math.PI / 2); }
      else if (p < 0.84) { const k = (p - 0.14) / 0.7; pose.hop = hopCurve(k, 0.3); pose.sy = 1.08 - 0.08 * Math.abs(k - 0.5) * 2; pose.sx = 0.96; }
      else { const k = (p - 0.84) / 0.16; pose.sy = 1 - 0.18 * Math.sin(k * Math.PI); pose.sx = 1 + 0.1 * Math.sin(k * Math.PI); }
      S.data.airborne = p >= 0.14 && p < 0.84;
      pose.face = walkDir * 0.45; pose.tilt = -walkDir * 0.08;
      lookX = walkDir * 0.7; lookY = 0.05;
      break;
    }
    case 'thinking': {
      pose.sy = 1 + breath * 0.6; pose.sx = 1 - breath * 0.3;
      pose.tilt = Math.sin(t * 2.6) * 0.07; pose.face = Math.sin(t * 1.3) * 0.08;
      pose.glow = 0.55 + Math.sin(t * 4) * 0.25; pose.ring = 0.9; pose.ringSpeed = 2.2;
      if (!S.data.dartAt || t > S.data.dartAt) { S.data.dartX = (S.data.dartX || 0.6) > 0 ? rand(-0.85, -0.35) : rand(0.35, 0.85); S.data.dartAt = t + rand(0.3, 0.75); }
      lookX = S.data.dartX; lookY = 0.85;
      if (pendingSince && now - pendingSince > 45 && thinkingNote < 1) { thinkingNote = 1; showBubble('Still thinking (Grok Bot is working on it)', { thinking: true, hold: Infinity }); }
      if (pendingSince && now - pendingSince > 180) {
        pendingSince = 0; setMode('error');
        showBubble('No answer after 3 minutes, chief. If it lands later it will still pop up here. If this keeps happening, check the routine in Grok Bot (or add an ntfy token in Settings).', { error: true, hold: 14, type: false });
      }
      break;
    }
    case 'listening': {
      const l = micLevel;
      pose.sy = 1.03 + breath * 0.5 + l * 0.05; pose.sx = 0.985 - l * 0.02; pose.tilt = -0.05 + Math.sin(t * 1.6) * 0.02;
      pose.glow = 0.25 + l * 0.6; pose.ring = 0.35 + l * 0.5; pose.ringSpeed = 0.9;
      lookX = 0; lookY = 0.05;
      break;
    }
    case 'talking': {
      const active = typing || speaking;
      if (player) speechLevel = speechLevel * 0.5 + player.level() * 0.5; else speechLevel = 0;
      const sq = player ? speechLevel * 0.11 : (active ? Math.abs(Math.sin(t * 9)) * 0.07 : breath);
      pose.sy = 1 + sq; pose.sx = 1 - sq * 0.5; pose.tilt = Math.sin(t * 1.4) * 0.03;
      lookX = 0; lookY = 0.1;
      if (!active && e > 0.6) setMode('done');
      break;
    }
    case 'happy': {
      const small = !!S.data.small; const dur = small ? 0.7 : 0.95; const hgt = small ? 0.25 : 0.62;
      eyes = 'happy';
      if (e < 0.12) { const k = e / 0.12; pose.sy = 1 - 0.24 * k; pose.sx = 1 + 0.15 * k; }
      else if (e < dur - 0.2) { const k = (e - 0.12) / (dur - 0.32); pose.hop = hopCurve(k, hgt); pose.sy = 1.12 - 0.12 * k; pose.sx = 0.93 + 0.07 * k; pose.tilt = Math.sin(k * Math.PI * 2) * 0.08; }
      else if (e < dur) { const k = (e - (dur - 0.2)) / 0.2; pose.sy = 1 - 0.2 * Math.sin(k * Math.PI); pose.sx = 1 + 0.12 * Math.sin(k * Math.PI); }
      else if (e > dur + 0.5) setMode('idle');
      lookX = 0; lookY = 0.15;
      break;
    }
    case 'done': {
      eyes = 'happy';
      if (!S.data.burst && e > 0.12) { S.data.burst = true; ch.burst(16); }
      if (e < 0.12) { const k = e / 0.12; pose.sy = 1 - 0.18 * k; pose.sx = 1 + 0.1 * k; }
      else if (e < 0.62) { const k = (e - 0.12) / 0.5; pose.hop = hopCurve(k, 0.42); pose.sy = 1.1 - 0.1 * k; }
      else if (e < 0.8) { const k = (e - 0.62) / 0.18; pose.sy = 1 - 0.16 * Math.sin(k * Math.PI); pose.sx = 1 + 0.1 * Math.sin(k * Math.PI); }
      else if (e > 1.4) setMode('idle');
      break;
    }
    case 'sleep': {
      eyes = 'line';
      const b = Math.sin(t * 1.4) * 0.045; pose.sy = 0.95 + b; pose.sx = 1.03 - b * 0.5; pose.tilt = 0.12;
      if (t > nextZ) { nextZ = t + 1.3; const z = document.createElement('span'); z.textContent = Math.random() < 0.5 ? 'z' : 'Z'; z.style.left = rand(0, 18) + 'px'; z.style.bottom = rand(0, 10) + 'px'; zzz.appendChild(z); setTimeout(() => z.remove(), 2700); }
      break;
    }
    case 'error': {
      eyes = 'sad'; pose.sad = true;
      pose.sy = 0.94 + breath * 0.5; pose.sx = 1.03; pose.tilt = -0.06 + Math.sin(t * 0.8) * 0.02;
      lookX = -0.1; lookY = -0.55;
      if (e > 6 && bubble.classList.contains('hidden')) setMode('idle');
      if (e > 14) setMode('idle');
      break;
    }
    case 'dance': {
      eyes = 'happy';
      pose.hop = Math.abs(Math.sin(t * 7.5)) * 0.24;
      pose.sy = 1 + Math.sin(t * 15) * 0.06; pose.sx = 1 - Math.sin(t * 15) * 0.04;
      pose.tilt = Math.sin(t * 7.5) * 0.26; pose.face = Math.sin(t * 3.75) * 0.5;
      if (e > 4.5) setMode('done');
      break;
    }
    case 'drag': {
      pose.sy = 1.12 + Math.sin(t * 9) * 0.03; pose.sx = 0.92; pose.tilt = Math.sin(t * 5) * 0.12;
      lookY = -0.4; lookX = Math.sin(t * 3) * 0.3;
      break;
    }
  }

  // eyes: glance, mouse follow, blink
  if (lookX == null) {
    if (mouseNear && S.mode !== 'sleep') { lookX = mouseLook.x; lookY = mouseLook.y; }
    else {
      if (t > nextGlance) { S.glance = { x: rand(-0.7, 0.7), y: rand(-0.35, 0.45) }; if (Math.random() < 0.35) S.glance = { x: 0, y: 0 }; nextGlance = t + rand(1.3, 4); }
      lookX = (S.glance || { x: 0 }).x; lookY = (S.glance || { y: 0 }).y;
    }
  }
  ch.lookAt(lookX, lookY);
  if (t > nextBlink && (eyes === 'open' || eyes === 'sad')) { ch.blink(); if (Math.random() < 0.2) setTimeout(() => ch.blink(), 220); nextBlink = t + rand(2.2, 6); }
  ch.setEyes(eyes);
  return pose;
}

function think(dt) {
  // auto-hide bubble
  if (bubbleHideAt && bubbleHideAt !== Infinity && now > bubbleHideAt && !typing && !speaking && S.mode !== 'thinking') hideBubble();
  const busy = !chat.classList.contains('hidden') || !bubble.classList.contains('hidden') || drag || mic || speaking;
  if (busy || mouseNear) lastActive = Math.max(lastActive, busy ? now : lastActive);

  if (S.mode === 'idle') {
    const sleepAfter = (Number(config.sleepAfterMin) || 10) * 60;
    if (now - lastActive > sleepAfter && !busy) { setMode('sleep'); return; }
    if (!busy && config.wander && ch.kind !== 'vrm' && now > nextWander) {
      nextWander = now + rand(7, 18);
      if (Math.random() < 0.75) { walkDir = Math.random() < 0.5 ? -1 : 1; walkUntil = now + rand(1.8, 5); setMode('walk'); return; }
    }
    if (!busy && now > nextDance) { nextDance = now + rand(150, 360); if (Math.random() < 0.4) setMode('dance'); }
  }
  if (S.mode === 'walk') {
    if (busy || !config.wander || now > walkUntil) {
      if (S.data.airborne) return; // land first
      setMode('idle'); return;
    }
    if (S.data.airborne) {
      const dx = walkDir * 95 * dt;
      S.data.acc = (S.data.acc || 0) + dx;
      if (Math.abs(S.data.acc) >= 1) {
        const step = Math.trunc(S.data.acc); S.data.acc -= step;
        api.wanderStep(step).then(r => { if (r && r.hitEdge) walkDir = r.side === 'left' ? 1 : -1; });
      }
    }
  }
}

dock = initDock({
  api, getConfig: () => config,
  isListening: () => !!mic,
  onChat: () => openChat(),
  onMic: () => toggleTalk(),
  onReloadModel: () => loadCharacter(),
});

// ---------- main loop ----------
const clock = new THREE.Timer();
function frame() {
  clock.update(); const dt = Math.min(0.05, clock.getDelta());
  now += dt;
  think(dt);
  const pose = computePose(dt);
  if (ch.kind === 'vrm') vrmDrive(dt);
  ch.update(dt, pose);
  renderer.render(scene, camera);
  if (ch.kind === 'vrm') sampleHover();
  document.body.classList.toggle('hovering', overWindow || !!(dock && dock.open()));
  document.body.classList.toggle('faded', !!config.autoHide && !overWindow && !(dock && dock.open()) && !speaking && !mic && chat.classList.contains('hidden') && bubble.classList.contains('hidden'));
  requestAnimationFrame(frame);
}
// ---------- VRM: distance-weighted gaze, lip-sync ----------
const smooth01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const headV = new THREE.Vector3();
let previewSpeech = null;
function vrmDrive(dt) {
  const strength = Math.min(1, Math.max(0, config.followStrength == null ? 0.7 : Number(config.followStrength)));
  let gz = { yaw: 0, pitch: 0, headW: 0, bodyW: 0 };
  if (cursor && S.mode !== 'sleep' && strength > 0) {
    headV.copy(ch.headWorld()).project(camera);
    const r = canvas.getBoundingClientRect();
    const hx = r.left + (headV.x + 1) / 2 * r.width, hy = r.top + (1 - headV.y) / 2 * r.height;
    const dx = cursor.x - hx, dy = cursor.y - hy, d = Math.hypot(dx, dy);
    const deg = 180 / Math.PI;
    const near = smooth01(1800, 300, d);                 // 0 far .. 1 close
    const eyeScale = (0.35 + 0.65 * near) * (0.4 + 0.6 * strength);
    gz.yaw = Math.atan2(dx, 420) * deg * eyeScale;       // cursor to the screen right -> she looks to the screen right
    gz.pitch = Math.atan2(-dy, 420) * deg * eyeScale;
    gz.headW = smooth01(1100, 320, d) * strength;        // closer: head turns too
    gz.bodyW = smooth01(380, 110, d) * strength;         // very close: neck + upper body lean
  } else if (S.glance) { gz.yaw = S.glance.x * 12; gz.pitch = S.glance.y * 8; }
  ch.setGaze(gz);
  // lip-sync from the Piper audio level; Windows voices (no analyser) get a soft fake flap
  let lvl = null;
  if (previewSpeech != null) lvl = previewSpeech;
  else if (player) { speechLevel = speechLevel * 0.45 + player.level() * 0.55; lvl = speechLevel; }
  else if (speaking) lvl = 0.25 + 0.25 * Math.abs(Math.sin(now * 9));
  let tone = null;
  if (player && player.tone) tone = player.tone(); else if (speaking) tone = 0.5 + 0.45 * Math.sin(now * 5.3);
  ch.setSpeech(lvl, tone);
}
function sampleHover() {
  let hit = false;
  if (cursor && overWindow) hit = alphaAt(cursor.x, cursor.y, false) > 24; // same frame as render: buffer still valid
  if (hit !== hoverHit) { hoverHit = hit; if (!drag) setInteractive(hit || (cursor && overUi(cursor.x, cursor.y)) || !chat.classList.contains('hidden')); }
  ch.setHover(hit && config.hoverReact !== false && !drag);
}

if (PREVIEW && PREVIEW_VRM && ch.layered) {
  runPreviewLayered();
} else if (PREVIEW && PREVIEW_VRM) {
  requestAnimationFrame(frame);
  runPreviewVrm();
} else if (PREVIEW) {
  runPreview();
} else {
  lastActive = 0;
  requestAnimationFrame(frame);
  api.log('pet ready', ch.kind); window.__petReady = true;
  setTimeout(() => { setMode('happy'); showBubble(configured() ? 'Genghis online. Ctrl+Alt+V to talk, double-click to type.' : 'Genghis online. Right-click me → Settings to connect.', { hold: 6 }); }, 900);
}

// ---------- preview renders (for screenshots + QA) ----------
async function runPreview() {
  const { ICON } = await import('./shapes-data.js');
  const { SHAPES } = await import('./shapes.js');
  const persp = camera;
  const setSize = (w, h) => { renderer.setSize(w, h, false); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; };
  const ortho = (() => { const { cx, ybot, S, size } = ICON.px; const c = new THREE.OrthographicCamera((0 - cx) / S, (size - cx) / S, ybot / S, (ybot - size) / S, 0.1, 50); c.position.set(0, 0, 10); c.lookAt(0, 0, 0); c.position.set(0, 0, 10); return c; })();
  const neutral = { sx: 1, sy: 1, hop: 0, tilt: 0, face: 0 };
  const simulate = (mode, secs, setup) => {
    now = 100; S.mode = mode; S.t0 = now; S.data = {}; setup && setup();
    const dt = 1 / 60; let pose;
    for (let i = 0; i < secs * 60; i++) { now += dt; pose = computePose(dt); if (S.mode !== mode) S.mode = mode; ch.update(dt, pose); }
  };
  const grab = (name, cam) => { renderer.render(scene, cam); api.previewShot(name, canvas.toDataURL('image/png')); };
  mouseNear = false; nextBlink = 1e9; nextGlance = 1e9;

  // QA: orthographic front renders matched to the icon's pixel grid
  setSize(ICON.px.size, ICON.px.size);
  ch.lookAt(0, 0); ch.setEyes('open'); for (let i = 0; i < 60; i++) ch.update(1 / 60, neutral);
  ch.setFlat(true); grab('qa/ortho-flat', ortho);
  ch.setFlat(false); grab('qa/ortho-lit', ortho);

  // 3/4 perspective previews (transparent background)
  setSize(600, 600);
  persp.aspect = 1; persp.position.set(0.7, 1.5, 5.6); persp.lookAt(0, 1.32, 0); persp.updateProjectionMatrix();
  S.glance = { x: 0.25, y: 0.05 };
  simulate('idle', 1.2); grab('idle', persp);
  simulate('thinking', 1.6, () => { S.data.dartX = -0.7; S.data.dartAt = 1e9; }); grab('thinking', persp);
  simulate('idle', 2.5); ch.clearSparks && ch.clearSparks(); ch.burst(10);
  simulate('happy', 0.36); grab('happy-click', persp);

  // every shape
  setSize(360, 360);
  for (const name of SHAPES) {
    config.shape = name; await loadCharacter();
    S.glance = { x: 0.15, y: 0 }; simulate('idle', 0.8); grab('qa/shape-' + name, persp);
  }
  // color swatches on the default teardrop
  const SW = [['Lipstick red', '#c8102e'], ['Icon red', '#ff3e51'], ['Orange', '#ff7a1a'], ['Gold', '#ffc21a'], ['Teal', '#14a3a3'], ['Blue', '#2f7cf6'], ['Purple', '#7b3fe4'], ['Black (glossy)', '#18181b'], ['White', '#f2f2f4']];
  config.shape = 'teardrop';
  for (let i = 0; i < SW.length; i++) {
    config.color = SW[i][1]; await loadCharacter();
    S.glance = { x: 0.15, y: 0 }; simulate('idle', 0.8); grab('qa/swatch-' + i, persp);
  }
  api.previewDone();
}

// ---------- VRM preview captures (headless screenshots of the real pet window) ----------
async function runPreviewVrm() {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const shot = async (name) => { await wait(60); await api.previewCapture(name); renderer.render(scene, camera); api.previewShot(name + '.canvas', canvas.toDataURL('image/png')); };
  await wait(1500);
  const r = canvas.getBoundingClientRect();
  headV.copy(ch.headWorld()).project(camera);
  const hx = r.left + (headV.x + 1) / 2 * r.width, hy = r.top + (1 - headV.y) / 2 * r.height;
  const setCur = (x, y) => { cursor = { x, y, at: now }; overWindow = x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight; };
  setCur(hx, hy + 2000); await wait(1200); await shot('vrm-idle');
  setCur(hx + 1400, hy - 300); await wait(1500); await shot('vrm-look-far-right');
  setCur(hx - 160, hy + 40); await wait(1500); await shot('vrm-look-close-left');
  setCur(hx, hy + r.height * 0.12); await wait(1200); await shot('vrm-hover-oh');
  setCur(-500, hy + 2000);
  showBubble('Tomorrow you have a writing block at nine and a call at two, chief.', { type: false, hold: 30 });
  setMode('talking'); speaking = true; previewSpeech = 0.75; await wait(700); await shot('vrm-talking');
  previewSpeech = null; speaking = false; hideBubble(); setMode('idle');
  setCur(window.innerWidth - 30, window.innerHeight - 40); dock.setOpen(true); await wait(900); await shot('vrm-grid');
  dock.setOpen(false);
  api.previewDone();
}

// ---------- layered-character preview: deterministic frames for screenshots, GIFs and the talk test ----------
async function runPreviewLayered() {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const FPS = 24, dt = 1 / FPS;
  const toTone = (hz) => Math.min(1, Math.max(0, (hz - 450) / 1500));
  const stepN = (n, fn) => { for (let i = 0; i < n; i++) { now += dt; fn && fn(i); ch.update(dt, null); } renderer.render(scene, camera); };
  const grab = (name) => { renderer.render(scene, camera); api.previewShot(name, canvas.toDataURL('image/png')); };
  const seq = async (dir, frames, fn) => { for (let i = 0; i < frames; i++) { now += dt; fn && fn(i); ch.update(dt, null); renderer.render(scene, camera); api.previewShot(dir + '/f' + String(i).padStart(3, '0'), canvas.toDataURL('image/png')); if (i % 12 === 0) await wait(5); } };
  await wait(800);
  ch.setGaze({ yaw: 0, pitch: 0, headW: 0, bodyW: 0 }); ch.setSpeech(null);
  stepN(48); grab('layered-idle');
  // every mouth sprite, close up on a still pose
  const st = ch.state;
  for (const [nm, lv, tn] of [['closed', null, 0.5], ['slight', 0.12, 0.5], ['aa', 0.6, 0.5], ['oh', 0.6, 0.1], ['ee', 0.6, 0.9]]) { ch.setSpeech(lv, tn); stepN(14); grab('layered-mouth-' + nm); }
  ch.setSpeech(null); stepN(10);
  ch.setHover(true); stepN(14); grab('layered-hover'); ch.setHover(false); stepN(14);
  ch.setGaze({ yaw: 30, pitch: -6, headW: 0.8, bodyW: 0.5 }); stepN(30); grab('layered-look-right');
  ch.setGaze({ yaw: -30, pitch: 4, headW: 0.8, bodyW: 0.5 }); stepN(30); grab('layered-look-left');
  ch.setGaze({ yaw: 0, pitch: 0, headW: 0, bodyW: 0 }); stepN(30);
  // eyes looking in 8 directions (iris tracking) + rest-face close-up source
  ch.state.nextBlink = 99; ch.state.nextIdle = 1e9;
  const dirs = [['right', 1, 0], ['down-right', 0.7, -0.7], ['down', 0, -1], ['down-left', -0.7, -0.7], ['left', -1, 0], ['up-left', -0.7, 0.7], ['up', 0, 1], ['up-right', 0.7, 0.7]];
  for (const [nm, dx, dy] of dirs) { ch.setGaze({ yaw: dx * 32, pitch: dy * 24, headW: 0.25, bodyW: 0 }); stepN(40); grab('eyes-' + nm); }
  ch.setGaze({ yaw: 0, pitch: 0, headW: 0, bodyW: 0 }); stepN(40); grab('eyes-center');
  // yawn: rise, hold, lower; rendered as a 6 s seamless loop (periodic idle + the yawn fired at 0.75 s, warmed up so springs are periodic)
  ch.setLoop(6); ch.state.nextBlink = 99; ch.state.nextIdle = 1e9;
  const yawnCycle = (i) => { if (i === 18) ch.yawn(); };
  stepN(144 * 2, (i) => yawnCycle(i % 144));
  await seq('yawn', 144, yawnCycle);
  ch.setLoop(0); ch.setSpeech(null); stepN(24);
  // sway/idle clip: loop mode snaps every idle frequency to a whole number of cycles per 6 s, so the last frame flows straight into the first
  const LOOP_T = 6; ch.setLoop(LOOP_T); ch.state.nextBlink = 99; ch.state.nextIdle = 1e9;
  stepN(Math.round(LOOP_T * 3 * FPS));                       // warm-up so hair springs reach the periodic steady state
  await seq('idle', LOOP_T * FPS, (i) => {
    if (i === 10) ch.glanceAway();
    if (i === 84) { ch.state.nextBlink = 0.001; ch.state.doubleBlink = false; }
    if (i === 90) ch.state.nextBlink = 99;
  });
  ch.setLoop(0);
  // outfit: cloak on (preview PNG + the same two loop clips)
  ch.setOutfit(true); ch.state.nextBlink = 99; stepN(40); grab('layered-cloak-rest');
  ch.setLoop(LOOP_T); ch.state.nextIdle = 1e9;
  stepN(LOOP_T * 3 * FPS);
  await seq('cloakidle', LOOP_T * FPS, (i) => { if (i === 10) ch.glanceAway(); if (i === 84) { ch.state.nextBlink = 0.001; ch.state.doubleBlink = false; } if (i === 90) ch.state.nextBlink = 99; });
  const yc = (i) => { if (i === 18) ch.yawn(); };
  stepN(144 * 2, (i) => yc(i % 144));
  await seq('cloakyawn', 144, yc);
  ch.setLoop(0); ch.setOutfit(false); ch.setSpeech(null); stepN(40);
  // talk test from a real audio file (Piper test line), same level->mouth path as the app
  const wavBytes = await api.previewWav();
  if (wavBytes) {
    const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 44100, 44100);
    const ab = (wavBytes.buffer ? wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength) : wavBytes);
    const buf = await ac.decodeAudioData(ab); const pcm = buf.getChannelData(0); const sr = buf.sampleRate; const n = Math.ceil(buf.duration * FPS) + 8;
    api.log('preview wav', { seconds: buf.duration, sr });
    ch.setMode && 0; ch.play('talking'); stepN(6);
    await seq('talk', n, (i) => {
      const a = Math.floor(i * sr / FPS), N = 1024; if (a >= pcm.length - N) { ch.setSpeech(null); return; }
      let sum = 0; for (let k = 0; k < N; k++) sum += pcm[a + k] * pcm[a + k]; const rms = Math.sqrt(sum / N); const lvl = Math.min(1, rms * 5 * 1.6);
      // spectral centroid from a coarse DFT (64 bins)
      let num = 0, den = 0; for (let b = 2; b < 96; b++) { let re = 0, im = 0; const w = 2 * Math.PI * b / N; for (let k = 0; k < N; k += 4) { re += pcm[a + k] * Math.cos(w * k); im -= pcm[a + k] * Math.sin(w * k); } const mag = Math.hypot(re, im); num += b * mag; den += mag; }
      const hz = den > 1e-6 ? (num / den) * (sr / N) : 0; ch.setSpeech(lvl > 0.03 ? lvl : 0, den > 1e-6 ? toTone(hz) : 0.5);
    });
    ch.setSpeech(null); ch.play('idle'); stepN(12);
  }
  // full window with the dock + grid
  document.body.classList.add('hovering'); dock.setOpen(true); await wait(500); renderer.render(scene, camera);
  await api.previewCapture('layered-grid'); api.previewShot('layered-grid.canvas', canvas.toDataURL('image/png')); dock.setOpen(false);
  api.previewDone();
}
