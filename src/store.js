// Everything the app remembers, all on this device.
// IndexedDB "browserpad" holds the documents, split so that saving a stroke writes one page only:
//   docs:  { id, title, kind: note|pdf, created, modified, order: [page keys], thumb (data URL), view }
//   pages: page records (see model.js) plus `doc`
//   files: { id, doc, type, name, w, h, data: ArrayBuffer }   original PDFs and inserted images
// localStorage "browserpad.prefs" holds preferences. Names are prefixed because every site
// under kochetovmike.github.io shares one origin, and so one storage.

let opening = null;
function db() {
  opening = opening || new Promise((resolve, reject) => {
    const r = indexedDB.open('browserpad', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('docs', { keyPath: 'id' });
      r.result.createObjectStore('pages', { keyPath: ['doc', 'key'] }).createIndex('doc', 'doc');
      r.result.createObjectStore('files', { keyPath: 'id' }).createIndex('doc', 'doc');
    };
    r.onsuccess = () => {
      // Lets a future version upgrade the database while this tab is still open.
      r.result.onversionchange = () => { r.result.close(); opening = null; };
      resolve(r.result);
    };
    r.onerror = () => { opening = null; reject(r.error); };
  });
  return opening;
}
const result = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
// Runs fn(store, store...) in one transaction and waits until it is written.
async function write(names, fn) {
  const tx = (await db()).transaction(names, 'readwrite');
  const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error || new Error('Storage error')); });
  fn(...names.map((n) => tx.objectStore(n)));
  return done;
}
async function read(name, fn) { return result(fn((await db()).transaction(name).objectStore(name))); }

export async function listDocs() {
  return (await read('docs', (s) => s.getAll())).sort((a, b) => b.modified - a.modified);
}
export const getDoc = (id) => read('docs', (s) => s.get(id));
export async function getPages(doc) {
  const all = new Map((await read('pages', (s) => s.index('doc').getAll(doc.id))).map(({ doc: _, ...p }) => [p.key, p]));
  return doc.order.map((k) => all.get(k)).filter(Boolean);
}
export const getFiles = (docId) => read('files', (s) => s.index('doc').getAll(docId));
export const getFile = (id) => read('files', (s) => s.get(id));

// put: changed or new pages, del: keys of removed pages, files: new files.
export const saveDoc = (doc, put = [], del = [], files = []) => write(['docs', 'pages', 'files'], (d, p, f) => {
  d.put(doc);
  put.forEach((page) => p.put({ ...page, doc: doc.id }));
  del.forEach((key) => p.delete([doc.id, key]));
  files.forEach((file) => f.put(file));
});
export const putFile = (file) => write(['files'], (f) => { f.put(file); });
export const deleteFiles = (ids) => write(['files'], (f) => { ids.forEach((id) => f.delete(id)); });
export const deleteDoc = (id) => write(['docs', 'pages', 'files'], (d, p, f) => {
  d.delete(id);
  [p, f].forEach((s) => {
    s.index('doc').openKeyCursor(id).onsuccess = (e) => { const c = e.target.result; if (c) { s.delete(c.primaryKey); c.continue(); } };
  });
});

// Asks the browser not to clear the notes when the disk gets full.
export function keepStorage() { try { navigator.storage.persist().catch(() => {}); } catch { /* not supported */ } }

export const storageProblem = (e) => e && e.name === 'QuotaExceededError'
  ? 'Not saved: the browser has no storage left for this site. Export your notes, then delete some.'
  : 'Not saved: the browser refused to store the note (' + (e && e.message || e) + '). Export it to keep your changes.';

// ── Preferences ─────────────────────────────────────────
const KEY = 'browserpad.prefs';
const DEFAULTS = {
  theme: 'auto',            // auto | light | dark
  orient: 'auto',           // auto (follows the screen) | landscape | portrait
  paper: 'blank',
  finger: 'auto',           // auto (draws until a pen is used) | draw | scroll
  penSeen: false,
  side: null,               // page list shown? null = depends on the screen
  tool: 'pen',
  style: {
    pen: { color: '#000000', width: 1.5, opacity: 1 },
    hl: { color: '#ffe100', width: 14, opacity: 1 },
    shape: { color: '#d00000', width: 2, opacity: 1, fill: false },
    text: { color: '#000000', size: 14, font: 'sans', bold: false, opacity: 1 }
  }
};
export const prefs = structuredClone(DEFAULTS);
try {
  const { style, ...rest } = JSON.parse(localStorage.getItem(KEY)) || {};
  Object.assign(prefs, rest);
  Object.keys(prefs.style).forEach((k) => Object.assign(prefs.style[k], style && style[k]));
} catch { /* nothing stored yet, or storage is blocked */ }
export function savePrefs(patch) {
  Object.assign(prefs, patch);
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage is blocked: they last until reload */ }
}
