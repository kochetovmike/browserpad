// BrowserPad service worker: makes the site installable and usable offline.
// The deploy workflow replaces 'dev' with the commit, so every deploy is a new version. Nothing to bump by hand.
const VERSION = 'dev';
const CACHE = 'browserpad-' + VERSION;

// Paths are relative to this file, so the app works from a subfolder (GitHub Pages).
// tests/precache.test.js fails if a file is missing here.
const PRECACHE = [
  './',
  'style.css',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon.svg',
  'src/app.js',
  'src/backup.js',
  'src/draw.js',
  'src/editor.js',
  'src/icons.js',
  'src/library.js',
  'src/model.js',
  'src/pdf.js',
  'src/pwa.js',
  'src/store.js',
  'vendor/pdf-lib.min.js',
  'vendor/pdf.min.js',
  'vendor/pdf.worker.min.js'
];

// A new version waits until the user reloads into it (src/pwa.js) or closes the app: modules of two versions never mix.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })))));
});
self.addEventListener('message', (event) => { if (event.data === 'activate') self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Only touch our own caches: other sites on the same github.io origin keep theirs.
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('browserpad-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  const cached = () => caches.open(CACHE).then((c) => c.match(req.mode === 'navigate' ? './' : req, { ignoreSearch: true }));
  // While developing, the network comes first so that edits show up. Deployed, the version's own files do.
  event.respondWith(VERSION === 'dev'
    ? fetch(req).catch(async () => await cached() || Response.error())
    : cached().then((hit) => hit || fetch(req)));
});
