// Genghis Pet - main process
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, globalShortcut, nativeImage, clipboard, shell, session, net, powerMonitor, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const chat = require('./chat-client');
const voice = require('./voice');

const APP_VERSION = require('../package.json').version;
const PREVIEW_DIR = process.env.GENGHIS_PREVIEW_DIR || null; // headless preview render mode
const SMOKE = process.env.GENGHIS_SMOKE === '1';
const DEBUG = SMOKE || !!process.env.GENGHIS_DEBUG;

let WIN_W = 340;   // window size in DIPs; VRM models get a taller window (see computeWinSize)
let WIN_H = 440;
const BUBBLE_SPACE = 160;
const HEADROOM = 64; // extra canvas px above the stage top for the layered Genghis (crown of her hair + motion) // room above the character for the speech bubble / chat box
const TALK_KEY_DEFAULT = 'Control+Alt+V';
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
  voiceProvider: 'grok',   // 'grok' (xAI text-to-speech, needs an xAI API key) | 'piper' (offline). Grok falls back to Piper automatically.
  grokVoice: 'ara',
  xaiKey: '',             // stored only in this config file; never sent to Settings, never logged
  voiceRate: 1.0,
  listenAfterReply: false, // keep the conversation going: listen again after he finishes talking
  wander: true,
  shape: 'teardrop',
  color: '#c8102e',
  layer: 'top',           // 'top' | 'desktop'
  autostart: false,
  model: 'blob',          // 'blob' | 'robot' | 'vrm:<bundled id>' | 'vrmuser:<file in %APPDATA%/Genghis Pet/models>' | legacy .glb path
  scale: 1.0,
  expanded: false,        // tray "Bigger" toggle: makes the character 1.3x bigger
  followStrength: 0.7,    // 0..1 how strongly she follows the cursor (eyes -> head -> upper body as it gets closer)
  cloak: false,           // optional dark fur cloak with a shoulder chain on the layered Genghis (off = her original look)
  hoverReact: true,       // small surprised "oh" when the cursor touches her
  clickBlink: true,       // single click = deliberate blink (double-click still opens the type box)
  autoHide: false,        // fade out when not hovered; clicks pass through
  theme: 'dark',          // 'dark' | 'light' (floating buttons, bubble, settings)
  micDeviceId: '',        // '' = Windows default mic
  micSensitivity: 1.0,    // 0.5 (needs louder speech) .. 2 (picks up quiet speech)
  talkKey: 'Control+Alt+V',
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

// ---------- character models (bundled + user VRMs) ----------
const isVrm = (m) => /^(vrm(user)?|layered):/.test(String(m || ''));
const layeredDir = () => path.join(__dirname, 'assets', 'layered');
const hasLayered = () => fs.existsSync(path.join(layeredDir(), 'rig-layers.json'));
function userModelsDir() { return path.join(app.getPath('userData'), 'models'); }
function bundledVrms() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', 'vrm', 'models.json'), 'utf8')); } catch (e) { log('models.json unreadable', String(e)); return []; } }
function listModels() {
  const out = [{ id: 'blob', name: 'Genghis (3D Grok Bot shape)', kind: 'blob' }, { id: 'robot', name: 'Robot (RobotExpressive, CC0)', kind: 'glb' }];
  if (hasLayered()) out.push({ id: 'layered:genghis', name: 'Genghis (2D layered)', kind: 'layered', bundled: true, license: 'Original art by the owner', credit: '' });
  for (const m of bundledVrms()) out.push({ id: 'vrm:' + m.id, name: m.name, kind: 'vrm', bundled: true, license: m.license, credit: m.credit });
  try { fs.mkdirSync(userModelsDir(), { recursive: true }); for (const f of fs.readdirSync(userModelsDir()).filter(f => /\.vrm$/i.test(f)).sort()) out.push({ id: 'vrmuser:' + f, name: f.replace(/\.vrm$/i, '') + ' (your file)', kind: 'vrm', bundled: false }); }
  catch (e) { log('user models dir', String(e)); }
  if (config && !out.some(m => m.id === config.model) && /\.glb$/i.test(String(config.model))) out.push({ id: config.model, name: path.basename(config.model), kind: 'glb' });
  return out;
}
function modelPath(id) {
  id = String(id || '');
  if (id.startsWith('vrm:')) { const m = bundledVrms().find(x => x.id === id.slice(4)); return m ? path.join(__dirname, 'assets', 'vrm', path.basename(m.file)) : null; }
  if (id.startsWith('vrmuser:')) { const f = path.basename(id.slice(8)); return /\.vrm$/i.test(f) ? path.join(userModelsDir(), f) : null; }
  return null;
}
function setModel(id) { config.model = id; saveConfig(); applyWinSize(); send('config', publicConfig()); buildTray(); }
async function loadVrmFile() {
  const r = await dialog.showOpenDialog(settingsWin || undefined, { title: 'Load a VRM avatar', properties: ['openFile'], filters: [{ name: 'VRM avatar', extensions: ['vrm'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const src = r.filePaths[0];
  if (fs.statSync(src).size > 300 * 1048576) { dialog.showErrorBox('Genghis Pet', 'That file is over 300 MB. Pick a smaller VRM.'); return null; }
  fs.mkdirSync(userModelsDir(), { recursive: true });
  let name = path.basename(src).replace(/[^\w .()-]/g, '_'); if (!/\.vrm$/i.test(name)) name += '.vrm';
  const dest = path.join(userModelsDir(), name);
  if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
  log('vrm loaded into models folder', { bytes: fs.statSync(dest).size });
  setModel('vrmuser:' + name);
  return 'vrmuser:' + name;
}

// ---------- window size: VRM = upper body at about a third of the screen height ----------
function computeWinSize() {
  if (!isVrm(config && config.model)) return { w: 340, h: 440 };
  const wa = screen.getPrimaryDisplay().workArea;
  const eff = Math.min(2.2, Math.max(0.4, (Number(config.scale) || 1) * (config.expanded ? 1.3 : 1)));
  const canvasH = Math.round(Math.min(wa.height * 0.85, Math.max(220, wa.height * 0.34 * eff)));
  const layered = /^layered:/.test(String(config.model || ''));
  let w = Math.max(300, Math.round(canvasH * (layered ? 1.27 : 0.62)) + 64); // + room for the floating buttons on the right
  let h = canvasH + BUBBLE_SPACE;
  if (layered) { const r = (canvasH + HEADROOM) / canvasH; w = Math.round(w * r); h = Math.round(canvasH * r) + BUBBLE_SPACE; }   // headroom above her hair, same character size
  return { w, h };
}
function applyWinSize() {
  const { w, h } = computeWinSize();
  if (w === WIN_W && h === WIN_H) return;
  const oldW = WIN_W, oldH = WIN_H; WIN_W = w; WIN_H = h;
  if (!petWin || petWin.isDestroyed()) return;
  const b = petWin.getBounds();
  const c = clampPos(b.x + oldW - w, b.y + oldH - h); // keep the bottom-right corner where it was
  petWin.setResizable(true); placePet(c.x, c.y); petWin.setResizable(false);
  state.x = c.x; state.y = c.y; saveState();
  log('window size', { w, h });
}

// ---------- global cursor feed (look-at works anywhere on screen, not just over the window) ----------
let cursorTimer = null, lastCursor = '';
function startCursorFeed() {
  clearInterval(cursorTimer);
  cursorTimer = setInterval(() => {
    if (!petWin || petWin.isDestroyed() || !petWin.isVisible()) return;
    const p = screen.getCursorScreenPoint(); const b = petWin.getBounds();
    const key = p.x + ',' + p.y + ',' + b.x + ',' + b.y;
    if (key === lastCursor) return; lastCursor = key;
    send('cursor', { x: p.x - b.x, y: p.y - b.y });
  }, 33);
}

// ---------- windows ----------
function createPetWindow() {
  ({ w: WIN_W, h: WIN_H } = computeWinSize());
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
  petWin.loadFile(path.join(__dirname, 'renderer', 'pet.html'), PREVIEW_DIR ? { query: { preview: '1', ...(process.env.GENGHIS_PREVIEW_MODEL ? { vrm: '1' } : {}) } } : undefined);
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

let settingsSection = null;
function openSettings(section) {
  settingsSection = typeof section === 'string' ? section : null;
  if (settingsWin) { settingsWin.show(); settingsWin.focus(); if (settingsSection) settingsWin.webContents.send('section', settingsSection); return; }
  settingsWin = new BrowserWindow({
    width: 640, height: 780, title: 'Genghis Pet - Settings', autoHideMenuBar: true, icon: appIcon(), backgroundColor: config.theme === 'light' ? '#f4f5f7' : '#121417',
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
let talkKeyRegistered = null;
function registerTalkKey() {
  if (talkKeyRegistered) { try { globalShortcut.unregister(talkKeyRegistered); } catch {} talkKeyRegistered = null; }
  const k = String(config.talkKey || TALK_KEY_DEFAULT);
  let ok = false; try { ok = globalShortcut.register(k, () => { bringUp(); send('talk'); }); } catch (e) { log('bad talk key', k, String(e)); }
  if (!ok && k !== TALK_KEY_DEFAULT) { try { ok = globalShortcut.register(TALK_KEY_DEFAULT, () => { bringUp(); send('talk'); }); if (ok) talkKeyRegistered = TALK_KEY_DEFAULT; } catch {} }
  else if (ok) talkKeyRegistered = k;
  return ok;
}
function prettyKey(k) { return String(k || TALK_KEY_DEFAULT).replace(/Control/g, 'Ctrl').replace(/CommandOrControl/g, 'Ctrl'); }
function centerPet() { const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea; const x = wa.x + Math.round((wa.width - WIN_W) / 2), y = wa.y + Math.round((wa.height - WIN_H) / 2); placePet(x, y); state.x = x; state.y = y; saveState(); togglePet(true); }
function modelMenu() { return Menu.buildFromTemplate([
  ...listModels().map(m => ({ label: m.name, type: 'radio', checked: config.model === m.id || (!config.model && m.id === 'blob'), click: () => setModel(m.id) })),
  { type: 'separator' },
  { label: 'Load VRM file…', click: () => loadVrmFile().catch(e => log('load vrm failed', String(e))) },
  { label: 'Open models folder', click: () => { fs.mkdirSync(userModelsDir(), { recursive: true }); shell.openPath(userModelsDir()); } },
]); }
function publicConfig() { const { webhookKey, ntfyToken, xaiKey, ...rest } = config; return { ...rest, hasKey: !!webhookKey, hasXaiKey: !!xaiKey, version: APP_VERSION, talkKeyLabel: prettyKey(config.talkKey), chatKey: 'Ctrl+Alt+Space' }; }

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
    { label: `Talk to Genghis (${prettyKey(config.talkKey)})`, click: () => { bringUp(); send('talk'); } },
    { label: 'Type a message… (Ctrl+Alt+Space)', click: () => { bringUp(); send('open-chat'); } },
    { type: 'separator' },
    { label: 'Speak replies out loud', type: 'checkbox', checked: !!config.voice, click: toggle('voice') },
    { label: 'Keep listening after he answers', type: 'checkbox', checked: !!config.listenAfterReply, click: toggle('listenAfterReply') },
    { label: 'Wander', type: 'checkbox', checked: !!config.wander, click: toggle('wander') },
    { label: 'Stay on top of windows', type: 'radio', checked: config.layer !== 'desktop', click: () => setLayer('top') },
    { label: 'Desktop only (behind windows)', type: 'radio', checked: config.layer === 'desktop', click: () => setLayer('desktop') },
    { label: 'Start with Windows', type: 'checkbox', checked: !!config.autostart, click: toggle('autostart'), visible: process.platform === 'win32' || DEBUG },
    { type: 'separator' },
    { label: 'Character', submenu: [
      ...listModels().map(m => ({ label: m.name, type: 'radio', checked: config.model === m.id || (!config.model && m.id === 'blob'), click: () => setModel(m.id) })),
      { type: 'separator' },
      { label: 'Load VRM file…', click: () => loadVrmFile().catch(e => log('load vrm failed', String(e))) },
      { label: 'Open models folder', click: () => { fs.mkdirSync(userModelsDir(), { recursive: true }); shell.openPath(userModelsDir()); } },
    ] },
    ...(/^layered:/.test(String(config.model || '')) ? [{ label: 'Outfit: cloak', type: 'checkbox', checked: !!config.cloak, click: (m) => { config.cloak = m.checked; saveConfig(); send('config', publicConfig()); buildTray(); } }] : []),
    { label: 'Bigger (expanded)', type: 'checkbox', checked: !!config.expanded, click: (m) => { config.expanded = m.checked; saveConfig(); applyWinSize(); send('config', publicConfig()); buildTray(); } },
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
  // secrets never leave the main process: Settings only learns whether they are set
  return full ? { ...publicConfig(), hasNtfyToken: !!config.ntfyToken, hasXaiKey: !!config.xaiKey, userData: app.getPath('userData'), voiceAvail: voiceStatus() } : publicConfig();
});
ipcMain.handle('save-config', (_e, patch) => {
  patch = Object.assign({}, patch);
  for (const k of Object.keys(patch)) if (!(k in DEFAULT_CONFIG)) delete patch[k];
  for (const k of ['webhookKey', 'ntfyToken', 'xaiKey']) if (k in patch && !String(patch[k] || '').trim()) delete patch[k]; // empty = keep saved secret (use clear-secret to remove)
  const topicChanged = patch.ntfyTopic && patch.ntfyTopic !== config.ntfyTopic;
  const serverChanged = patch.ntfyServer && patch.ntfyServer !== config.ntfyServer;
  config = Object.assign({}, config, patch);
  if (topicChanged) state.lastNtfyId = null;
  saveConfig(); saveState();
  if (topicChanged || serverChanged) startNtfy();
  if ('layer' in patch) applyLayer();
  if ('model' in patch || 'scale' in patch || 'expanded' in patch) applyWinSize();
  if ('talkKey' in patch && !PREVIEW_DIR) registerTalkKey();
  if ('autostart' in patch) applyAutostart();
  send('config', publicConfig());
  buildTray();
  return { ...publicConfig(), hasNtfyToken: !!config.ntfyToken, hasXaiKey: !!config.xaiKey, userData: app.getPath('userData'), voiceAvail: voiceStatus() };
});
ipcMain.handle('read-layered', () => {
  try {
    const dir = layeredDir(); const rig = JSON.parse(fs.readFileSync(path.join(dir, 'rig-layers.json'), 'utf8')); const images = {};
    for (const L of rig.layers) images[L.file] = fs.readFileSync(path.join(dir, path.basename(L.file)));
    for (const m of Object.values(rig.eyeMasks || {})) images[m.file] = fs.readFileSync(path.join(dir, path.basename(m.file)));
    return { ok: true, rig, images };
  } catch (e) { log('read-layered failed', String(e && e.message || e)); return { ok: false, error: String(e && e.message || e) }; }
});
ipcMain.handle('clear-secret', (_e, which) => {
  if (which === 'webhookKey' || which === 'ntfyToken' || which === 'xaiKey') { config[which] = ''; saveConfig(); send('config', publicConfig()); }
  return { ...publicConfig(), hasNtfyToken: !!config.ntfyToken, hasXaiKey: !!config.xaiKey, userData: app.getPath('userData'), voiceAvail: voiceStatus() };
});
ipcMain.handle('new-topic', () => newTopic());
ipcMain.handle('list-models', () => listModels());
ipcMain.handle('load-vrm-file', () => loadVrmFile());
ipcMain.handle('open-models-folder', () => { fs.mkdirSync(userModelsDir(), { recursive: true }); return shell.openPath(userModelsDir()); });
ipcMain.handle('read-model', (_e, id) => {
  const p = modelPath(id);
  if (!p) return { ok: false, error: 'unknown model' };
  try { const st = fs.statSync(p); if (st.size > 300 * 1048576) return { ok: false, error: 'file too large' }; return { ok: true, bytes: fs.readFileSync(p) }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
});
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
const { synthesizeGrok, GROK_VOICES } = require('./grok-tts');
const grokUrl = () => (SMOKE && process.env.GENGHIS_TTS_URL) || undefined; // test hook only under GENGHIS_SMOKE=1
ipcMain.handle('synthesize', async (_e, text) => {
  text = String(text || '');
  if (config.voiceProvider !== 'piper' && config.xaiKey) {
    const t0 = Date.now();
    try { const wav = await synthesizeGrok({ key: config.xaiKey, voice: config.grokVoice, text, speed: config.voiceRate, url: grokUrl() }); log('tts', { engine: 'grok', voice: config.grokVoice, chars: text.length, ms: Date.now() - t0 }); return { ok: true, wav, ms: Date.now() - t0, engine: 'grok' }; }
    catch (e) { log('grok tts failed, falling back to Piper:', String(e && e.name === 'AbortError' ? 'timeout' : (e && e.message || e)).replace(/Bearer\s+\S+/g, 'Bearer ***')); }
  }
  try { const r = await voice.synthesize(text, { lengthScale: 1 / (Number(config.voiceRate) || 1) }); log('tts', { engine: r.engine, ms: r.ms }); return { ok: true, wav: r.wav, ms: r.ms, engine: 'piper' }; }
  catch (e) { return { ok: false, error: String(e && e.message || e) }; }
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
ipcMain.on('open-settings', (_e, section) => openSettings(section));
ipcMain.handle('settings-section', () => { const s = settingsSection; settingsSection = null; return s; });
ipcMain.handle('pet-action', (_e, what) => {
  switch (String(what)) {
    case 'center': centerPet(); return true;
    case 'pin': setLayer(config.layer === 'desktop' ? 'top' : 'desktop'); return config.layer;
    case 'autohide': config.autoHide = !config.autoHide; saveConfig(); send('config', publicConfig()); buildTray(); return config.autoHide;
    case 'theme': config.theme = config.theme === 'light' ? 'dark' : 'light'; saveConfig(); send('config', publicConfig()); return config.theme;
    case 'model-menu': if (petWin) modelMenu().popup({ window: petWin }); return true;
    case 'reload': if (petWin) petWin.webContents.reload(); return true;
    case 'hide': togglePet(false); return true;
    default: return false;
  }
});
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
ipcMain.handle('preview-capture', async (_e, name) => {
  if (!PREVIEW_DIR || !petWin) return false;
  const img = await petWin.webContents.capturePage();
  const out = path.join(PREVIEW_DIR, name + '.png'); fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, img.toPNG()); console.log('preview captured', name); return true;
});
ipcMain.handle('preview-wav', () => { try { return PREVIEW_DIR && process.env.GENGHIS_PREVIEW_WAV ? fs.readFileSync(process.env.GENGHIS_PREVIEW_WAV) : null; } catch { return null; } });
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
    if (PREVIEW_DIR && process.env.GENGHIS_PREVIEW_MODEL) { config.model = process.env.GENGHIS_PREVIEW_MODEL; if (process.env.GENGHIS_PREVIEW_EXPANDED) config.expanded = true; if (process.env.GENGHIS_PREVIEW_SCALE) config.scale = Number(process.env.GENGHIS_PREVIEW_SCALE) || 1; }
    createPetWindow();
    startCursorFeed();
    if (PREVIEW_DIR) return;
    buildTray();
    const ok1 = globalShortcut.register(CHAT_KEY, () => { bringUp(); send('open-chat'); });
    const ok2 = registerTalkKey();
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
