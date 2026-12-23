// Makes the site an installable, offline-capable app (PWA):
// 1. registers sw.js, looks for a new version whenever the app comes back to the foreground, and offers to load it;
// 2. adds the "Install as app" note at the top right of the start page. Where the browser supports it (Chrome, Edge,
//    Samsung Internet...), its button opens the browser's own dialog; elsewhere it explains the menu command.
import { icon } from './icons.js';

// save: called before the page reloads into a new version.
export function startPwa(save) {
  if ('serviceWorker' in navigator) register(save);
  installNote();
}

async function register(save) {
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg, save);
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw.addEventListener('statechange', () => { if (sw.state === 'installed' && navigator.serviceWorker.controller) offer(reg, save); });
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  } catch (e) {
    // Unsupported context (e.g. some private modes): the site still works online.
    console.warn('Service worker registration failed:', e);
  }
}
function offer(reg, save) {
  if (document.querySelector('.toast')) return;
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.innerHTML = '<span>A new version is ready.</span><button type="button" class="mini">Reload</button>';
  t.querySelector('button').onclick = async () => {
    await save();
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    if (reg.waiting) reg.waiting.postMessage('activate'); else location.reload();
  };
  document.body.append(t);
}

function installNote() {
  const standalone = ['standalone', 'window-controls-overlay'].some((m) => matchMedia('(display-mode: ' + m + ')').matches) || navigator.standalone === true;
  if (standalone) return;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|CriOS\/|FxiOS\/|EdgiOS\//.test(ua);
  const hint = ios ? 'In Safari, tap Share → Add to Home Screen.'
    : /Android/.test(ua) ? 'Open the browser menu ⋮ and choose Install app (or Add to Home screen).'
    : safari ? 'In Safari, choose File → Add to Dock.'
    : /Firefox\//.test(ua) ? 'Firefox on desktop can’t install web apps: open this page in Chrome, Edge or Safari.'
    : 'Click the install icon at the right end of the address bar, or open the browser menu and choose Install.';
  const note = document.createElement('div');
  note.className = 'install-note';
  note.innerHTML = '<details class="install-details"><summary>' + icon('install') + 'Install as app</summary><div class="install-pop">'
    + '<p>BrowserPad can be installed as an app (PWA): it gets its own window and icon, and works offline.</p>'
    + '<button type="button" class="install-btn" hidden>Install now</button>'
    + '<p class="install-hint">' + hint + '</p><ul>'
    + '<li><b>Chrome, Edge</b> (Windows, macOS, Linux): install icon in the address bar, or menu → Install.</li>'
    + '<li><b>Android</b>: Chrome menu ⋮ → Install app.</li>'
    + '<li><b>iPhone, iPad</b>: Safari Share → Add to Home Screen. The installed app has its own storage: move notes with a backup.</li>'
    + '<li><b>Safari on Mac</b>: File → Add to Dock.</li></ul></div></details>';
  document.querySelector('.content').prepend(note);

  const details = note.querySelector('details'), btn = note.querySelector('.install-btn');
  let deferred = null;
  // Chromium browsers fire this when the site is installable; keep it to open their dialog on click.
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; btn.hidden = false; });
  btn.addEventListener('click', () => {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.finally(() => { deferred = null; btn.hidden = true; });
  });
  window.addEventListener('appinstalled', () => note.remove());
  document.addEventListener('click', (e) => { if (details.open && !note.contains(e.target)) details.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && details.open) { details.open = false; details.querySelector('summary').focus(); } });
}
