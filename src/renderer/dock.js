// Floating round buttons beside the character (layout pattern borrowed from Project AIRI, MIT):
// a 3-button stack (expand, chat, mic) and an expandable 3x3 grid of quick actions.
const I = {
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<path d="M3 3l18 18"/><path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  person: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/><path d="M17 3l2 2-2 2"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  center: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  pin: '<path d="M12 17v5"/><path d="M5 17h14l-2-4V5h1V3H6v2h1v8z"/>',
  pinOff: '<path d="M3 3l18 18"/><path d="M12 17v5M5 17h12M7 5v6l-2 6M17 13V5h1V3H8"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  ear: '<path d="M6 8.5a6 6 0 1 1 12 0c0 3-2 4.5-3 5.5s-1.5 2-1.5 3.5A3.5 3.5 0 0 1 10 21"/><path d="M10 9.5a2 2 0 1 1 4 0"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${I[k]}</svg>`;

export function initDock({ api, getConfig, isListening, onChat, onMic, onReloadModel }) {
  const dockEl = document.getElementById('dock');
  const gridEl = document.getElementById('grid');
  let open = false;
  const btn = (id, icon, tip, fn) => { const b = document.createElement('button'); b.className = 'rb'; b.id = id; b.dataset.tip = tip; b.innerHTML = svg(icon); b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); }); return b; };

  const expandB = btn('dExpand', 'up', 'Expand', () => setOpen(!open));
  const chatB = btn('dChat', 'chat', 'Open chat', () => { setOpen(false); onChat(); });
  const micB = btn('dMic', 'micOff', 'Start listening', () => { onMic(); setTimeout(refresh, 50); });
  dockEl.append(expandB, chatB, micB);

  const items = [
    ['gSettings', 'gear', 'Open settings', () => api.openSettings()],
    ['gModel', 'person', 'Switch model', () => api.petAction('model-menu')],
    ['gRefresh', 'refresh', 'Reload model', () => onReloadModel()],
    ['gCenter', 'center', 'Move to center', () => api.petAction('center')],
    ['gTheme', 'moon', 'Light / dark', async () => { await api.petAction('theme'); }],
    ['gPin', 'pin', 'Unpin (desktop only)', async () => { await api.petAction('pin'); }],
    ['gHide', 'eye', 'Auto-hide: off', async () => { await api.petAction('autohide'); }],
    ['gHear', 'ear', 'Hearing settings', () => api.openSettings('hearing')],
    ['gClose', 'close', 'Hide (tray brings her back)', () => api.petAction('hide')],
  ];
  for (const [id, ic, tip, fn] of items) gridEl.append(btn(id, ic, tip, fn));

  function setOpen(v) { open = !!v; gridEl.classList.toggle('show', open); expandB.innerHTML = svg(open ? 'down' : 'up'); expandB.dataset.tip = open ? 'Collapse' : 'Expand'; }
  function refresh() {
    const c = getConfig() || {};
    const listening = isListening();
    micB.innerHTML = svg(listening ? 'mic' : 'micOff'); micB.classList.toggle('on', listening);
    micB.dataset.tip = listening ? 'Stop listening' : `Start listening (${c.talkKeyLabel || 'Ctrl+Alt+V'})`;
    const g = (id) => document.getElementById(id);
    g('gTheme').innerHTML = svg(c.theme === 'light' ? 'sun' : 'moon'); g('gTheme').dataset.tip = c.theme === 'light' ? 'Switch to dark' : 'Switch to light';
    const pinned = c.layer !== 'desktop'; g('gPin').innerHTML = svg(pinned ? 'pin' : 'pinOff'); g('gPin').classList.toggle('on', pinned); g('gPin').dataset.tip = pinned ? 'Pinned on top (click: desktop only)' : 'Desktop only (click: pin on top)';
    g('gHide').innerHTML = svg(c.autoHide ? 'eyeOff' : 'eye'); g('gHide').classList.toggle('on', !!c.autoHide); g('gHide').dataset.tip = c.autoHide ? 'Auto-hide: on' : 'Auto-hide: off';
  }
  setOpen(false); refresh();
  return { refresh, setOpen, open: () => open };
}
