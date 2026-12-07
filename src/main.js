// Genghis Pet - main process
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, globalShortcut, nativeImage, clipboard, shell, session, net, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const chat = require('./chat-client');
const voice = require('./voice');

const APP_VERSION = require('../package.json').version;
const PREVIEW_DIR = process.env.GENGHIS_PREVIEW_DIR || null; // headless preview render mode
const SMOKE = process.env.GENGHIS_SMOKE === '1';
const DEBUG = SMOKE || !!process.env.GENGHIS_DEBUG;

const WIN_W = 340;
const WIN_H = 440;
const TALK_KEY = 'Control+Alt+V';
const CHAT_KEY = 'Control+Alt+Space';

let petWin = null, settingsWin = null, tray = null;
let config = null, state = null;
let ntfy = null;
let pending = null; // { id, at } last message waiting for a reply

// ---------- logging (userData/genghis.log, rotated at 1 MB) ----------
let logFile = null;
function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}`;
  if (DEBUG) console.log(line);
  try {
    if (!logFile) return;
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1e6) fs.renameSync(logFile, logFile + '.1');
    fs.appendFileSync(logFile, line.replace(/(Bearer\s+)\S+/gi, '$1***') + '\n');
  } catch {}
}

// ---------- storage ----------
function userFile(name) { return path.join(app.getPath('userData'), name); }
function readJson(name, fallback) {
  try { return Object.assign({}, fallback, JSON.parse(fs.readFileSync(userFile(name), 'utf8'))); }
  catch { return Object.assign({}, fallback); }
}
function writeJson(name, obj) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const f = userFile(name), tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2)); fs.renameSync(tmp, f); // atomic: no half-written config after a crash
  } catch (e) { log('write failed', name, String(e)); }
}
function newTopic() { return 'genghis-' + crypto.randomBytes(16).toString('hex'); }

const DEFAULT_CONFIG = {
  webhookUrl: '',
  webhookKey: '',
  ntfyServer: 'https://ntfy.sh',
  ntfyTopic: '',
  ntfyToken: '',          // optional ntfy.sh access token: limits count per account instead of per (shared) IP
  voice: true,            // speak replies
  voiceEngine: 'natural', // 'natural' (bundled Piper neural voice) | 'windows' (built-in Windows voices)
  voiceName: '',
  voiceRate: 1.0,
  listenAfterReply: false, // keep the conversation going: listen again after he finishes talking
  wander: true,
  shape: 'teardrop',
  color: '#c8102e',
  layer: 'top',           // 'top' | 'desktop'
  autostart: false,
  model: 'blob',
  scale: 1.0,
  sleepAfterMin: 10,
};
const DEFAULT_STATE = { x: null, y: null, displayId: null, lastNtfyId: null, hidden: false, history: [], gpuFallback: false };

function loadAll() {
  config = readJson('config.json', DEFAULT_CONFIG);
  if (!config.ntfyTopic) { config.ntfyTopic = newTopic(); writeJson('config.json', config); }
  state = readJson('state.json', DEFAULT_STATE);
}
function saveConfig() { writeJson('config.json', config); }
let saveStateTimer = null;
function saveState(now) { clearTimeout(saveStateTimer); if (now) writeJson('state.json', state); else saveStateTimer = setTimeout(() => writeJson('state.json', state), 400); }

// GPU fallback: if WebGL failed last run, render with SwiftShader (software) instead of a blank window.
function earlyGpuSwitches() {
  if (process.env.GENGHIS_DISABLE_GPU === '1' || process.argv.includes('--disable-gpu')) app.disableHardwareAcceleration();
  try {
    const p = path.join(app.getPath('userData'), 'state.json');
    const s = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (s.gpuFallback) { app.commandLine.appendSwitch('use-angle', 'swiftshader'); app.commandLine.appendSwitch('enable-unsafe-swiftshader'); }
  } catch {}
}
earlyGpuSwitches();

// ---------- geometry helpers (all in DIPs, so Windows display scaling just works) ----------
function displayFor(x, y) { return screen.getDisplayNearestPoint({ x: Math.round(x + WIN_W / 2), y: Math.round(y + WIN_H / 2) }); }
function workAreaFor(x, y) { return displayFor(x, y).workArea; }
function defaultPos() {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - WIN_W - 60, y: wa.y + wa.height - WIN_H };
}
function clampPos(x, y) {
  const wa = workAreaFor(x, y);
  const nx = Math.min(Math.max(x, wa.x - 60), wa.x + wa.width - WIN_W + 60);
  const ny = Math.min(Math.max(y, wa.y - 100), wa.y + wa.height - WIN_H);
  return { x: Math.round(nx), y: Math.round(ny), wa };
}
function onSomeScreen(x, y) {
  return screen.getAllDisplays().some(d => { const b = d.workArea; return x + WIN_W / 2 >= b.x && x + WIN_W / 2 <= b.x + b.width && y + WIN_H / 2 >= b.y && y + WIN_H / 2 <= b.y + b.height + WIN_H / 2; });
}
// setBounds (not setPosition) keeps the size fixed: on Windows a frameless window crossing monitors
// with different scaling can otherwise grow/shrink.
function placePet(x, y) { if (petWin && !petWin.isDestroyed()) petWin.setBounds({ x: Math.round(x), y: Math.round(y), width: WIN_W, height: WIN_H }); }

// ---------- windows ----------
function createPetWindow() {
  let pos = (state.x == null || !onSomeScreen(state.x, state.y)) ? defaultPos() : clampPos(state.x, state.y);
  petWin = new BrowserWindow({
    width: WIN_W, height: WIN_H, x: pos.x, y: pos.y, useContentSize: true,
    transparent: true, frame: false, resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: config.layer !== 'desktop', hasShadow: false, focusable: true, thickFrame: false,
    show: false, backgroundColor: '#00000000', title: 'Genghis Pet',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
      preserveDrawingBuffer: !!PREVIEW_DIR, spellcheck: false,
    },
  });
  petWin.setIgnoreMouseEvents(true, { forward: true });
  applyLayer();
  petWin.on('blur', () => setTimeout(sinkToBottom, 150));
  petWin.on('show', () => setTimeout(sinkToBottom, 50));
  petWin.loadFile(path.join(__dirname, 'renderer', 'pet.html'), PREVIEW_DIR ? { query: { preview: '1' } } : undefined);
  let shown = false;
  const show = () => { if (shown) return; shown = true; if (!state.hidden || PREVIEW_DIR) petWin.showInactive(); };
  petWin.once('ready-to-show', show);
  setTimeout(() => petWin && show(), 4000); // safety: never stay invisible if ready-to-show is missed
  petWin.on('closed', () => { petWin = null; });
  petWin.webContents.on('render-process-gone', (_e, d) => { log('renderer gone', d.reason); if (!app.isQuitting && d.reason !== 'clean-exit') setTimeout(() => { if (petWin) petWin.destroy(); createPetWindow(); }, 1000); });
  petWin.webContents.on('console-message', (e) => { if (PREVIEW_DIR || DEBUG) console.log('[renderer]', e.level, e.message, e.sourceId ? (e.sourceId.split('/').pop() + ':' + e.lineNumber) : ''); if (e.level === 'error' || e.level === 3) log('[renderer error]', e.message); });
  petWin.webContents.on('preload-error', (_e, p, err) => log('preload error', p, String(err)));
  petWin.webContents.on('did-fail-load', (_e, code, desc, url) => log('pet load failed', code, desc, url));
  petWin.webContents.on('did-finish-load', () => log('pet page loaded'));
  petWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  petWin.webContents.on('will-navigate', (e) => e.preventDefault());
}

// ---------- layer: on top of windows vs desktop only ----------
let win32 = null, sinkTimer = null;
function winApi() {
  if (win32 !== null) return win32;
  win32 = false;
  if (process.platform !== 'win32') return win32;
  try {
    const koffi = require('./vendor/koffi/index.js');
    const user32 = koffi.load('user32.dll');
    win32 = { SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)') };
    log('koffi loaded', koffi.version);
  } catch (e) { log('koffi/user32 unavailable, desktop mode will just be not-on-top:', String(e)); }
  return win32;
}
function hwndOf(win) { const b = win.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0); }
function sinkToBottom() {
  if (!petWin || petWin.isDestroyed() || config.layer !== 'desktop' || petWin.isFocused() || !petWin.isVisible()) return;
  const api = winApi(); if (!api) return;
  try { api.SetWindowPos(hwndOf(petWin), 1 /* HWND_BOTTOM */, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 | 0x0200); } catch (e) { log('SetWindowPos failed', String(e)); }
}
function applyLayer() {
  if (!petWin || petWin.isDestroyed()) return;
  clearInterval(sinkTimer); sinkTimer = null;
  if (config.layer === 'desktop') { petWin.setAlwaysOnTop(false); sinkToBottom(); sinkTimer = setInterval(sinkToBottom, 2000); }
  else petWin.setAlwaysOnTop(true, 'screen-saver');
  log('layer', config.layer, 'alwaysOnTop', petWin.isAlwaysOnTop());
}
function setLayer(layer) { config.layer = layer === 'desktop' ? 'desktop' : 'top'; saveConfig(); applyLayer(); send('config', publicConfig()); buildTray(); }
function bringUp() { // briefly raise him (talk / chat / reply in desktop mode)
  if (!petWin) return;
  if (!petWin.isVisible()) togglePet(true);
  if (config.layer === 'desktop') petWin.moveTop();
}

// ---------- autostart ----------
function applyAutostart() {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  if (SMOKE || PREVIEW_DIR) return;
  try { app.setLoginItemSettings({ openAtLogin: !!config.autostart, path: process.execPath, args: [] }); } catch (e) { log('autostart failed', String(e)); }
}

function openSettings() {
  if (settingsWin) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 560, height: 780, title: 'Genghis Pet - Settings', autoHideMenuBar: true, icon: appIcon(),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  if (DEBUG) settingsWin.webContents.on('console-message', (e) => console.log('[settings]', e.level, e.message));
}

function togglePet(show) {
  if (!petWin) return;
  const vis = show == null ? !petWin.isVisible() : show;
  if (vis) petWin.showInactive(); else petWin.hide();
  state.hidden = !vis; saveState();
  buildTray();
}
function resetPosition() { const p = defaultPos(); placePet(p.x, p.y); state.x = p.x; state.y = p.y; saveState(); togglePet(true); }
function quit() { app.isQuitting = true; saveState(true); app.quit(); }

function send(ch, ...args) { if (petWin && !petWin.isDestroyed()) petWin.webContents.send(ch, ...args); }
function publicConfig() { const { webhookKey, ntfyToken, ...rest } = config; return { ...rest, hasKey: !!webhookKey, version: APP_VERSION, talkKey: 'Ctrl+Alt+V', chatKey: 'Ctrl+Alt+Space' }; }

// ---------- tray + right-click menu ----------
function appIcon() {
  const p = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const img = nativeImage.createFromPath(p);
  return img.isEmpty() ? undefined : img;
}
function trayIcon() {
  if (process.platform === 'win32') { const ico = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.ico')); if (!ico.isEmpty()) return ico; }
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  return img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 });
}
function menuTemplate({ forPet = false } = {}) {
  const visible = petWin && petWin.isVisible();
  const toggle = (key) => (m) => { config[key] = m.checked; saveConfig(); send('config', publicConfig()); if (key === 'autostart') applyAutostart(); buildTray(); };
  return [
    ...(forPet ? [] : [{ label: `Genghis Pet ${APP_VERSION}`, enabled: false }, { type: 'separator' }]),
    { label: 'Talk to Genghis (Ctrl+Alt+V)', click: () => { bringUp(); send('talk'); } },
    { label: 'Type a message… (Ctrl+Alt+Space)', click: () => { bringUp(); send('open-chat'); } },
    { type: 'separator' },
    { label: 'Speak replies out loud', type: 'checkbox', checked: !!config.voice, click: toggle('voice') },
    { label: 'Keep listening after he answers', type: 'checkbox', checked: !!config.listenAfterReply, click: toggle('listenAfterReply') },
    { label: 'Wander', type: 'checkbox', checked: !!config.wander, click: toggle('wander') },
    { label: 'Stay on top of windows', type: 'radio', checked: config.layer !== 'desktop', click: () => setLayer('top') },
    { label: 'Desktop only (behind windows)', type: 'radio', checked: config.layer === 'desktop', click: () => setLayer('desktop') },
    { label: 'Start with Windows', type: 'checkbox', checked: !!config.autostart, click: toggle('autostart'), visible: process.platform === 'win32' || DEBUG },
    { type: 'separator' },
    { label: 'Test bubble + voice (no bot)', click: () => { bringUp(); send('reply', { text: 'Reporting for duty, chief. This is a local test. No bot needed.', local: true }); } },
    { label: 'Dance!', click: () => send('do', 'dance') },
    { label: 'Reset position', click: resetPosition },
    ...(forPet ? [] : [{ label: visible ? 'Hide Genghis' : 'Show Genghis', click: () => togglePet() }]),
    ...(forPet ? [{ label: 'Hide (tray icon brings him back)', click: () => togglePet(false) }] : []),
    { type: 'separator' },
    { label: 'Settings…', click: openSettings },
    { label: 'Open settings folder', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: 'Quit Genghis', click: quit },
  ];
}
function buildTray() {
  if (PREVIEW_DIR) return;
  if (!tray) {
    tray = new Tray(trayIcon());
    tray.setToolTip('Genghis Pet - right-click for menu');
    tray.on('click', () => togglePet());
    tray.on('double-click', () => togglePet(true));
  }
  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate()));
}

// ---------- chat: webhook out, ntfy back ----------
async function sendToBot(text, opts = {}) {
  const r = await chat.sendToBot(config, text, { ...opts, isOnline: () => net.isOnline() });
  log('send', { ok: r.ok, kind: r.kind, status: r.status, attempts: r.attempts, voice: !!opts.voice, chars: text.length });
  if (r.ok) { pushHistory('me', text); pending = { id: r.messageId, at: Date.now() }; if (ntfy && !ntfy.connected) ntfy.kick(); }
  return r;
}
function pushHistory(who, text) {
  state.history = (state.history || []).concat([{ who, text, at: new Date().toISOString() }]).slice(-30);
  saveState();
}
function startNtfy() {
  stopNtfy();
  ntfy = new chat.NtfySubscriber({
    getConfig: () => config,
    getSince: () => state.lastNtfyId,
    onStatus: (s) => { send('ntfy-status', s); if (!s.connected && s.error) log('ntfy', s.error); },
    onMessage: (m) => {
      state.lastNtfyId = m.id; saveState();
      if (!m.text) return;
      const latencyMs = pending ? Date.now() - pending.at : null; pending = null;
      pushHistory('genghis', m.text);
      log('reply', { chars: m.text.length, latencyMs });
      if (SMOKE) console.log('SMOKE reply received:', JSON.stringify(m.text), 'latencyMs', latencyMs);
      bringUp();
      send('reply', { text: m.text, title: m.title, latencyMs });
    },
  });
  // first run on a topic: don't replay old history; afterwards resume from the last seen id
  if (!state.lastNtfyId) state.lastNtfyId = String(Math.floor(Date.now() / 1000) - 5);
  ntfy.start();
}
function stopNtfy() { if (ntfy) { ntfy.stop(); ntfy = null; } }

function routinePrompt() { try { return fs.readFileSync(path.join(__dirname, 'routine-prompt.txt'), 'utf8'); } catch { return ''; } }

// ---------- IPC ----------
ipcMain.handle('get-config', (e) => {
  // only the Settings window gets the key back (to show it); the pet never needs it
  const full = settingsWin && e.sender === settingsWin.webContents;
  return full ? { ...config, version: APP_VERSION, userData: app.getPath('userData'), voiceAvail: voiceStatus() } : publicConfig();
});
ipcMain.handle('save-config', (_e, patch) => {
  patch = Object.assign({}, patch);
  for (const k of Object.keys(patch)) if (!(k in DEFAULT_CONFIG)) delete patch[k];
  const topicChanged = patch.ntfyTopic && patch.ntfyTopic !== config.ntfyTopic;
  const serverChanged = patch.ntfyServer && patch.ntfyServer !== config.ntfyServer;
  config = Object.assign({}, config, patch);
  if (topicChanged) state.lastNtfyId = null;
  saveConfig(); saveState();
  if (topicChanged || serverChanged) startNtfy();
  if ('layer' in patch) applyLayer();
  if ('autostart' in patch) applyAutostart();
  send('config', publicConfig());
  buildTray();
  return { ...config, version: APP_VERSION };
});
ipcMain.handle('new-topic', () => newTopic());
ipcMain.handle('routine-prompt', () => routinePrompt());
ipcMain.handle('copy-text', (_e, t) => { clipboard.writeText(String(t)); return true; });
ipcMain.handle('send-message', (_e, text, opts) => sendToBot(String(text || '').slice(0, 4000), { voice: !!(opts && opts.voice) }));
ipcMain.handle('test-message', async () => sendToBot('Desktop pet connection test. Reply with one short greeting.'));
ipcMain.handle('history', () => state.history || []);
ipcMain.handle('status', () => ({ online: net.isOnline(), ntfy: !!(ntfy && ntfy.connected), pending: !!pending }));

function voiceStatus() { const a = voice.available(); return { whisper: a.whisper, piper: a.piper, windowsSpeech: a.windowsSpeech }; }
ipcMain.handle('voice-status', () => voiceStatus());
ipcMain.handle('transcribe', async (_e, wav) => {
  if (SMOKE && process.env.GENGHIS_SAVE_MIC) fs.writeFileSync(process.env.GENGHIS_SAVE_MIC, Buffer.from(wav));
  try { const r = await voice.transcribe(Buffer.from(wav)); log('stt', { engine: r.engine, ms: r.ms, chars: r.text.length, warning: r.warning }); return { ok: true, ...r }; }
  catch (e) { log('stt failed', String(e.message || e)); return { ok: false, error: String(e.message || e) }; }
});
ipcMain.handle('synthesize', async (_e, text) => {
  try { const r = await voice.synthesize(String(text || ''), { lengthScale: 1 / (Number(config.voiceRate) || 1) }); log('tts', { engine: r.engine, ms: r.ms }); return { ok: true, wav: r.wav, ms: r.ms }; }
  catch (e) { log('tts failed', String(e.message || e)); return { ok: false, error: String(e.message || e) }; }
});

ipcMain.on('set-interactive', (_e, on) => {
  if (!petWin) return;
  if (on) petWin.setIgnoreMouseEvents(false); else petWin.setIgnoreMouseEvents(true, { forward: true });
});
ipcMain.on('focus-pet', () => { if (petWin) { petWin.setIgnoreMouseEvents(false); if (config.layer === 'desktop') petWin.moveTop(); petWin.focus(); } });
ipcMain.handle('move-by', (_e, dx, dy) => {
  if (!petWin) return null;
  const [x, y] = petWin.getPosition();
  const c = clampPos(x + dx, y + dy);
  placePet(c.x, c.y);
  return { x: c.x, y: c.y };
});
ipcMain.handle('wander-step', (_e, dx) => {
  if (!petWin) return { hitEdge: true };
  const [x, y] = petWin.getPosition();
  const wa = workAreaFor(x, y);
  const minX = wa.x - 40, maxX = wa.x + wa.width - WIN_W + 40;
  let nx = x + dx, hitEdge = false;
  if (nx <= minX) { nx = minX; hitEdge = true; }
  if (nx >= maxX) { nx = maxX; hitEdge = true; }
  const ny = wa.y + wa.height - WIN_H; // glued to the bottom of the work area (above the taskbar)
  placePet(nx, ny);
  state.x = Math.round(nx); state.y = Math.round(ny); saveState();
  return { hitEdge, side: nx <= minX ? 'left' : (nx >= maxX ? 'right' : null) };
});
ipcMain.on('drag-end', () => { if (!petWin) return; const [x, y] = petWin.getPosition(); state.x = x; state.y = y; saveState(); });
ipcMain.on('open-settings', openSettings);
ipcMain.on('context-menu', () => { if (petWin) Menu.buildFromTemplate(menuTemplate({ forPet: true })).popup({ window: petWin }); });
ipcMain.on('log', (_e, ...a) => log('[pet]', ...a));
ipcMain.on('webgl-failed', (_e, msg) => {
  log('webgl failed', msg);
  if (!state.gpuFallback) { state.gpuFallback = true; saveState(true); app.relaunch(); app.exit(0); }
});

// preview mode: renderer sends PNG data urls
ipcMain.on('preview-shot', (_e, name, dataUrl) => {
  if (!PREVIEW_DIR) return;
  const out = path.join(PREVIEW_DIR, name + '.png'); fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log('preview saved', name);
});
ipcMain.on('preview-done', () => { if (PREVIEW_DIR) setTimeout(() => app.quit(), 200); });

// ---------- smoke-test hooks (only when GENGHIS_SMOKE=1) ----------
function runSmoke() {
  const shot = async (wc, file) => { const img = await wc.capturePage(); fs.writeFileSync(file, img.toPNG()); console.log('SMOKE shot', file); };
  setTimeout(async () => { try { console.log('SMOKE diag', await petWin.webContents.executeJavaScript("JSON.stringify({pet: typeof window.pet, ready: !!window.__petReady})")); } catch (e) { console.log('diag failed', String(e)); } }, 2500);
  if (process.env.GENGHIS_SMOKE_SETTINGS) openSettings();
  if (process.env.GENGHIS_SETTINGS_SHOT) setTimeout(async () => {
    try {
      if (process.env.GENGHIS_SETTINGS_JS) console.log('settings js:', await settingsWin.webContents.executeJavaScript(process.env.GENGHIS_SETTINGS_JS));
      await new Promise(r => setTimeout(r, 500));
      await shot(settingsWin.webContents, process.env.GENGHIS_SETTINGS_SHOT);
    } catch (e) { console.log('settings shot failed', e); }
  }, 2500);
  if (process.env.GENGHIS_SMOKE_SEND) setTimeout(async () => console.log('SMOKE send result:', JSON.stringify(await sendToBot(process.env.GENGHIS_SMOKE_SEND))), 2500);
  if (process.env.GENGHIS_SMOKE_TALK) setTimeout(() => { console.log('SMOKE talk start'); send('talk'); }, Number(process.env.GENGHIS_SMOKE_TALK_AT || 3000));
  if (process.env.GENGHIS_PET_SHOT) setTimeout(() => shot(petWin.webContents, process.env.GENGHIS_PET_SHOT).catch(e => console.log('pet shot failed', e)), Number(process.env.GENGHIS_PET_SHOT_AT || 6000));
  setTimeout(() => { console.log('SMOKE status', JSON.stringify({ ntfy: !!(ntfy && ntfy.connected), voice: voiceStatus(), tray: !!tray, visible: !!(petWin && petWin.isVisible()), bounds: petWin && petWin.getBounds() })); console.log('SMOKE OK'); quit(); }, Number(process.env.GENGHIS_SMOKE_MS || 8000));
}

// ---------- app lifecycle ----------
if (process.platform === 'win32') app.setAppUserModelId('com.izriel.genghispet');
if (!PREVIEW_DIR && !SMOKE && !app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => togglePet(true));
  app.whenReady().then(() => {
    if (PREVIEW_DIR || SMOKE) app.setPath('userData', process.env.GENGHIS_USERDATA || path.join(require('os').tmpdir(), 'genghis-pet-test'));
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    logFile = userFile('genghis.log');
    log('start', APP_VERSION, process.platform, process.arch, 'electron', process.versions.electron, 'packaged', app.isPackaged);
    // microphone for push-to-talk; nothing else (no camera, no geolocation, no notifications)
    const allow = (perm, details) => perm === 'media' && (!details || !details.mediaTypes || details.mediaTypes.every(t => t === 'audio'));
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, details) => cb(allow(perm, details)));
    session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media' || perm === 'speaker-selection');
    loadAll();
    createPetWindow();
    if (PREVIEW_DIR) return;
    buildTray();
    const ok1 = globalShortcut.register(CHAT_KEY, () => { bringUp(); send('open-chat'); });
    const ok2 = globalShortcut.register(TALK_KEY, () => { bringUp(); send('talk'); });
    if (!ok1 || !ok2) log('hotkey registration failed', { chat: ok1, talk: ok2 });
    startNtfy();
    applyAutostart();
    screen.on('display-metrics-changed', () => { if (!petWin) return; const [x, y] = petWin.getPosition(); const c = clampPos(x, y); placePet(c.x, c.y); });
    screen.on('display-removed', () => { if (!petWin) return; const [x, y] = petWin.getPosition(); if (!onSomeScreen(x, y)) resetPosition(); });
    powerMonitor.on('resume', () => { log('resume'); ntfy && ntfy.kick(); });
    if (SMOKE) runSmoke();
  });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); stopNtfy(); });
  app.on('window-all-closed', () => { /* keep running in the tray */ });
}
