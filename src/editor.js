// The editor: shows one document, edits it and saves it as it changes.
import {
  app, bounds, dragHandle, fitText, geom, layoutText, makeInk, moved, mul, newId, notePage, objMatrix, spin, turnPage, LINE
} from './model.js';
import { cssFont, mat, objSvg, paintObjects, paintRuling } from './draw.js';
import { buildPdf, openPdf, pdfProblem, renderPdfPage, renderText } from './pdf.js';
import { deleteFiles, getDoc, getFile, getFiles, getPages, keepStorage, prefs, putFile, saveDoc, savePrefs, storageProblem } from './store.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const ed = $('ed'), view = $('view'), pagesEl = $('pages'), thumbsEl = $('thumbs');
const PX = 96 / 72;                // CSS px per point at 100%
const THUMB_W = 110, CARD_W = 360;
const SVGNS = 'http://www.w3.org/2000/svg';

ed.querySelectorAll('[data-ico]').forEach((b) => { b.innerHTML = icon(b.dataset.ico); });
ed.querySelectorAll('button[title]').forEach((b) => b.setAttribute('aria-label', b.title));

// ── State ───────────────────────────────────────────────
let doc = null;                    // record in the store (see src/store.js); null = editor closed
let pages = [], undoStack = [], redoStack = [], lastTag = null;
let stored = null;                 // Map key -> page as last written; null = never saved
let headDirty = false;             // title changed since the last save
let pictured = null;               // first page as drawn in doc.thumb
let release = null;                // gives up the lock on the open document
const pdfs = new Map();            // file id -> pdf.js document
const assets = new Map();          // image id -> { url, img, w, h }
let current = null;                // key of the page being viewed
let sel = null;                    // { key, ids: Set } of the selected objects, never empty
let live = null;                   // { key, hide: Set of ids, objs: [] }: what is being drawn or dragged
let editing = null;                // open text box
let tool = 'pen';
let zoom = 1, zoomMode = 'width';
const style = prefs.style;

const pageByKey = (key) => pages.find((p) => p.key === key);
const indexOfKey = (key) => pages.findIndex((p) => p.key === key);
const selObjs = () => { const p = sel && pageByKey(sel.key); return p ? p.objs.filter((o) => sel.ids.has(o.id)) : []; };

export const isLandscape = () => prefs.orient === 'landscape' || (prefs.orient === 'auto' && !matchMedia('(orientation: portrait) and (pointer: coarse)').matches
  && !(screen.orientation && screen.orientation.type.startsWith('portrait')));

// ── Opening and closing ─────────────────────────────────
// Two tabs editing one document would overwrite each other, so the open one holds a lock.
function lock(id) {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve, reject) => {
    navigator.locks.request('browserpad.doc.' + id, { signal: AbortSignal.timeout(1500) }, () => new Promise((free) => resolve(free)))
      .catch(() => reject(new Error('This note is already open in another tab or window.')));
  });
}

// fresh: a new note as { doc, pages }. It is stored with its first change, so an untouched one leaves nothing behind.
export async function openDoc(id, fresh) {
  const free = await lock(id);
  try {
    const d = fresh ? fresh.doc : await getDoc(id);
    if (!d) throw new Error('This note does not exist in this browser.');
    const list = fresh ? fresh.pages : await getPages(d);
    const used = new Set(list.flatMap((p) => [p.src, ...p.objs.map((o) => o.img)]));
    const files = fresh ? [] : await getFiles(id);
    for (const f of files.filter((x) => used.has(x.id))) {
      if (f.type === 'application/pdf') pdfs.set(f.id, await openPdf(f.data));
      else await loadAsset(f).catch((e) => console.warn('Image lost', e));
    }
    const unused = files.filter((f) => !used.has(f.id)).map((f) => f.id);
    if (unused.length) deleteFiles(unused).catch(() => {});
    doc = { ...d };
    pages = list;
    stored = fresh ? null : new Map(list.map((p) => [p.key, p]));
    release = free;
    pictured = doc.thumb ? list[0] : null;
  } catch (e) { free(); clearMedia(); throw e; }

  headDirty = false; undoStack = []; redoStack = []; lastTag = null; sel = live = current = null;
  $('title').value = doc.title;
  document.title = doc.title + ' · BrowserPad';
  document.documentElement.classList.add('editing');
  ed.hidden = false;
  showErr(''); setStatus(fresh ? '' : 'Saved in this browser');
  toggleSide(prefs.side === null ? window.innerWidth >= 1000 : prefs.side && window.innerWidth >= 760);
  setTool(prefs.tool);
  sync();
  const v = doc.view || { mode: 'width' };
  zoomMode = v.mode;
  zoom = 0;                        // so that setZoom always lays out
  setZoom(v.mode === 'custom' ? v.zoom : fitValue(v.mode), v.mode);
  view.scrollTop = 0;
  if (v.page && pageByKey(v.page)) goTo(v.page); else findCurrent();
  view.focus({ preventScroll: true });
}

function clearMedia() {
  pdfs.forEach((p) => p.destroy());
  assets.forEach((a) => URL.revokeObjectURL(a.url));
  pdfs.clear(); assets.clear();
}
export async function closeDoc() {
  if (!doc) return true;
  if (gesture) gesture.cancel();
  await flush(true);
  if (isDirty() && !confirm('This note could not be saved. Close it and lose the latest changes?')) return false;
  clearTimeout(saveTimer); saveTimer = 0;
  doc = null;
  Array.from(views.keys()).forEach(dropView);
  clearMedia();
  pages = []; stored = null; undoStack = []; redoStack = []; sel = live = current = null;
  ed.hidden = true;
  document.documentElement.classList.remove('editing');
  document.title = 'BrowserPad';
  release();
  return true;
}
export const openId = () => doc && doc.id;

// ── Saving ──────────────────────────────────────────────
let saveTimer = 0, saveChain = Promise.resolve(), saveFailed = false;
// A new note with nothing done to it does not count.
const isDirty = () => !!doc && (headDirty || (stored ? pages.length !== stored.size || pages.some((p) => stored.get(p.key) !== p) || pages.some((p, i) => doc.order[i] !== p.key) : undoStack.length > 0));
function scheduleSave() {
  if (!saveTimer) saveTimer = setTimeout(() => flush(), 500);
}
// Writes the changed pages. withView: the user is leaving, so finish open text and remember the scroll position and zoom.
function flush(withView) {
  clearTimeout(saveTimer); saveTimer = 0;
  if (editing && withView) commitText();
  saveChain = saveChain.then(async () => {
    const dirty = isDirty();
    if (!doc || !(dirty || (withView && stored))) return;
    const list = pages, was = stored || new Map(), first = !stored, keys = new Set(list.map((p) => p.key));
    if (dirty) doc.modified = Date.now();
    // The picture for the start page takes a while on a full page, so not after every stroke.
    if (pictured !== list[0] && (withView || !doc.thumb)) { doc.thumb = await cardPicture(list[0]); pictured = list[0]; }
    if (withView) doc.view = { page: current, mode: zoomMode, zoom };
    const title = doc.title, wasDirtyHead = headDirty;
    headDirty = false;
    try {
      await saveDoc({ ...doc, order: list.map((p) => p.key) }, list.filter((p) => was.get(p.key) !== p), Array.from(was.keys()).filter((k) => !keys.has(k)));
      doc.order = list.map((p) => p.key);
      stored = new Map(list.map((p) => [p.key, p]));
      if (saveFailed) { saveFailed = false; showErr(''); }
      if (dirty) setStatus('Saved in this browser');
      if (first) keepStorage();
    } catch (e) {
      headDirty = headDirty || wasDirtyHead || title !== doc.title;
      saveFailed = true;
      setStatus('Not saved');
      showErr(storageProblem(e));
    }
  }).catch((e) => { console.error(e); showErr(storageProblem(e)); });
  return saveChain;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && doc) flush(true); });
window.addEventListener('pagehide', () => { if (doc) flush(true); });
window.addEventListener('beforeunload', (e) => { if (doc && (editing || isDirty())) { flush(true); e.preventDefault(); e.returnValue = ''; } });
export const saveNow = () => flush(true);

async function cardPicture(p) {
  try { return (await compose(p, Math.min(CARD_W / geom(p).W, CARD_W / geom(p).H))).toDataURL('image/webp', 0.8); } catch (e) { console.warn('Card picture failed', e); return doc.thumb || ''; }
}
$('title').addEventListener('input', function () {
  doc.title = this.value.trim() || 'Untitled';
  document.title = doc.title + ' · BrowserPad';
  headDirty = true;
  setStatus('');
  scheduleSave();
});
$('title').addEventListener('keydown', (e) => { if (e.key === 'Enter') view.focus({ preventScroll: true }); });
$('title').addEventListener('blur', function () { if (doc) this.value = doc.title; });

// ── History ─────────────────────────────────────────────
// Commits sharing a tag (dragging a slider, nudging with the arrows) make one undo step.
function commit(next, tag) {
  if (!tag || tag !== lastTag) { undoStack.push(pages); if (undoStack.length > 300) undoStack.shift(); }
  lastTag = tag || null;
  redoStack = [];
  pages = next;
  changed();
}
function changed() { setStatus(''); sync(); scheduleSave(); }
function step(from, to) {
  if (gesture) gesture.cancel();
  commitText();
  if (!from.length) return;
  to.push(pages);
  pages = from.pop();
  lastTag = null;
  changed();
}
const undo = () => step(undoStack, redoStack);
const redo = () => step(redoStack, undoStack);
$('undo').onclick = undo;
$('redo').onclick = redo;

const patchPage = (key, fn, tag) => commit(pages.map((p) => p.key === key ? fn(p) : p), tag);
const patchObjs = (key, fn, tag) => patchPage(key, (p) => ({ ...p, objs: fn(p.objs) }), tag);
// Replaces the objects with the same ids, and adds the others on top.
function putObjs(key, list, tag) {
  const by = new Map(list.map((o) => [o.id, o]));
  patchObjs(key, (objs) => {
    const out = objs.map((o) => { const n = by.get(o.id); by.delete(o.id); return n || o; });
    return out.concat(Array.from(by.values()));
  }, tag);
}

// ── DOM for pages and thumbnails ────────────────────────
const views = new Map();           // key -> { sheet, th, thSheet, items: Map of object id -> { o, el }, ... }
const onScreen = new Set(), thumbOnScreen = new Set();
const viewIO = new IntersectionObserver((entries) => entries.forEach((e) => {
  const key = e.target.dataset.key;
  if (!views.has(key)) return;
  if (e.isIntersecting) { onScreen.add(key); draw(key); } else { onScreen.delete(key); releaseView(key); }
}), { root: view, rootMargin: '600px 0px' });
const thumbIO = new IntersectionObserver((entries) => entries.forEach((e) => {
  const key = e.target.dataset.key;
  if (e.isIntersecting) { thumbOnScreen.add(key); queueThumbs(0); } else thumbOnScreen.delete(key);
}), { root: thumbsEl, rootMargin: '300px 0px' });

const layer = (cls) => '<svg class="' + cls + '"><g><g class="items"></g><g class="live"></g></g></svg>';
function makeView(key) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.dataset.key = key;
  sheet.innerHTML = '<div class="text-clip"></div>' + layer('hl') + layer('ov') + '<svg class="ui"></svg>';
  const th = document.createElement('button');
  th.type = 'button';
  th.className = 'th';
  th.draggable = true;
  th.dataset.key = key;
  th.innerHTML = '<span class="sheet"></span><span></span>';
  viewIO.observe(sheet);
  thumbIO.observe(th);
  const v = { sheet, th, thSheet: th.firstChild, items: new Map() };
  views.set(key, v);
  return v;
}
function dropView(key) {
  const v = views.get(key);
  viewIO.unobserve(v.sheet); thumbIO.unobserve(v.th);
  releaseView(key);
  onScreen.delete(key); thumbOnScreen.delete(key);
  v.sheet.remove(); v.th.remove();
  views.delete(key);
}

// Brings the DOM in line with `pages`.
function sync() {
  const keys = new Set(pages.map((p) => p.key));
  Array.from(views.keys()).forEach((k) => {
    if (keys.has(k)) return;
    if (k === current) current = null;
    dropView(k);
  });
  if (sel) { const ids = selObjs().map((o) => o.id); sel = ids.length ? { key: sel.key, ids: new Set(ids) } : null; }
  pages.forEach((p, i) => {
    const v = views.get(p.key) || makeView(p.key);
    if (pagesEl.children[i] !== v.sheet) pagesEl.insertBefore(v.sheet, pagesEl.children[i] || null);
    if (thumbsEl.children[i] !== v.th) thumbsEl.insertBefore(v.th, thumbsEl.children[i] || null);
    v.th.children[1].textContent = i + 1;
    v.th.setAttribute('aria-label', 'Page ' + (i + 1));
    if (v.page !== p) {
      v.page = p;
      const g = geom(p);
      v.thSheet.style.height = Math.round(THUMB_W * g.H / g.W) + 'px';
    }
  });
  layout();
  if (zoomMode !== 'custom') refit();
  findCurrent();
  queueThumbs(1000);
  refreshUi();
}
function layout() {
  pages.forEach((p) => {
    const g = geom(p), v = views.get(p.key);
    v.sheet.style.width = g.W * PX * zoom + 'px';
    v.sheet.style.height = g.H * PX * zoom + 'px';
    if (onScreen.has(p.key)) draw(p.key);
  });
  $('zoom-val').textContent = Math.round(zoom * 100) + '%';
  paintUi();
}

// ── Rendering ───────────────────────────────────────────
// Objects are SVG elements, kept while the object is the same one: a new stroke adds one element
// however full the page is. Highlights have their own layer, blended so the text under them stays readable.
const scratch = document.createElementNS(SVGNS, 'svg');
function svgOf(o) { scratch.innerHTML = objSvg(o, assets); return scratch.firstChild; }
function syncObjects(v, p) {
  if (v.drawn === p) return;
  const g = geom(p), next = new Map(), box = '0 0 ' + g.W + ' ' + g.H;
  const layers = ['.hl', '.ov'].map((c) => v.sheet.querySelector(c));
  layers.forEach((svg) => { svg.setAttribute('viewBox', box); svg.firstChild.setAttribute('transform', mat(g.M)); });
  const at = layers.map((svg) => svg.querySelector('.items').firstChild);
  p.objs.forEach((o) => {
    const n = o.hl ? 0 : 1, old = v.items.get(o.id);
    let el = old && old.el;
    if (!old || old.o !== o) {
      el = svgOf(o);
      if (old) { if (at[n] === old.el) at[n] = el; old.el.replaceWith(el); }
    }
    if (at[n] === el) at[n] = el.nextSibling;
    else layers[n].querySelector('.items').insertBefore(el, at[n]);
    next.set(o.id, { o, el });
  });
  v.items.forEach((x, id) => { if (!next.has(id)) x.el.remove(); });
  v.items = next;
  v.drawn = p;
}

const looks = (p) => [p.src, p.idx, p.rot, p.paper, p.bw, p.bh].join('|');
// The page without its objects on a new canvas; k = device pixels per point.
async function renderBase(p, k, onTask) {
  const g = geom(p), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(g.W * k));
  c.height = Math.max(1, Math.round(g.H * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  if (p.src === null) paintRuling(ctx, p, k);
  else if (pdfs.has(p.src)) await renderPdfPage(pdfs.get(p.src), p, ctx, k, onTask);
  return c;
}
async function compose(p, k, base) {
  base = base || await renderBase(p, k);
  const c = document.createElement('canvas');
  c.width = base.width; c.height = base.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(base, 0, 0);
  paintObjects(ctx, p, k, assets);
  return c;
}

let drawTimer = 0;
async function draw(key) {
  const v = views.get(key), p = v && pageByKey(key);
  if (!p) return;
  const g = geom(p), look = looks(p), sig = look + '@' + zoom;
  syncObjects(v, p);
  drawText(v, p, look);
  if (v.sig === sig || v.want === sig) return;
  // While zooming, stretch the old picture and redraw once the zoom settles.
  if (v.canvas && v.look === look && !v.settled) {
    clearTimeout(drawTimer);
    drawTimer = setTimeout(() => onScreen.forEach((k) => { const w = views.get(k); if (w) { w.settled = true; draw(k); } }), 120);
    return;
  }
  v.settled = false;
  v.want = sig;
  if (v.task) v.task.cancel();
  // Cap the canvas at 16 megapixels: larger ones fail on phones.
  const k = Math.min(PX * zoom * (window.devicePixelRatio || 1), Math.sqrt(16e6 / (g.W * g.H)));
  try {
    const c = await renderBase(p, k, (t) => { if (v.want === sig) v.task = t; else t.cancel(); });
    if (v.want !== sig) return;
    if (v.canvas) v.canvas.remove();
    v.sheet.prepend(c);
    v.canvas = c; v.sig = sig; v.look = look;
  } catch (e) {
    if (!e || e.name !== 'RenderingCancelledException') console.warn('Page render failed', e);
  } finally {
    if (v.want === sig) { v.want = null; v.task = null; }
  }
}
function releaseView(key) {
  const v = views.get(key);
  if (!v) return;
  v.want = v.sig = v.look = v.textLook = null;
  if (v.task) { v.task.cancel(); v.task = null; }
  if (v.canvas) { v.canvas.remove(); v.canvas = null; }
  v.sheet.querySelector('.text-clip').innerHTML = '';
  // An object being dragged or typed keeps its page alive.
  if (live && live.key === key) return;
  v.items.forEach((x) => x.el.remove());
  v.items = new Map();
  v.drawn = null;
}
// Selectable text (pdf.js text layer). It scales through --scale-factor, so zooming does not rebuild it.
async function drawText(v, p, look) {
  const clip = v.sheet.querySelector('.text-clip');
  clip.style.setProperty('--scale-factor', PX * zoom);
  if (v.textLook === look) return;
  v.textLook = look;
  clip.innerHTML = '';
  if (!pdfs.has(p.src)) return;
  const div = document.createElement('div');
  div.className = 'textLayer';
  try {
    await renderText(pdfs.get(p.src), p, div);
    if (v.textLook === look) clip.replaceChildren(div);
  } catch (e) { console.warn('Text layer failed', e); }
}

let thumbTimer = 0, thumbBusy = false;
function queueThumbs(ms) { clearTimeout(thumbTimer); thumbTimer = setTimeout(pumpThumbs, ms); }
async function pumpThumbs() {
  if (thumbBusy) return;
  if (gesture) { queueThumbs(1000); return; }      // never while drawing
  thumbBusy = true;
  for (;;) {
    const p = pages.find((q) => thumbOnScreen.has(q.key) && views.get(q.key).thPage !== q);
    if (!p) break;
    const v = views.get(p.key), look = looks(p), k = THUMB_W * (window.devicePixelRatio || 1) / geom(p).W;
    v.thPage = p;
    try {
      if (v.thLook !== look) { v.thBase = await renderBase(p, k); v.thLook = look; }
      v.thSheet.replaceChildren(await compose(p, k, v.thBase));
    } catch (e) { console.warn('Thumbnail failed', e); }
  }
  thumbBusy = false;
}

// ── Scrolling and zoom ──────────────────────────────────
function findCurrent() {
  if (!pages.length) return;
  const line = view.getBoundingClientRect().top + view.clientHeight / 3;
  let best = pages[0].key;
  for (const p of pages) {
    if (views.get(p.key).sheet.getBoundingClientRect().top > line) break;
    best = p.key;
  }
  if (view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 2) best = pages[pages.length - 1].key;
  if (best !== current) { current = best; showCurrent(); }
}
function showCurrent() {
  views.forEach((v, k) => { v.th.classList.toggle('cur', k === current); if (k === current) v.th.setAttribute('aria-current', 'page'); else v.th.removeAttribute('aria-current'); });
  const v = views.get(current);
  if (v) {
    const a = v.th.offsetTop - thumbsEl.offsetTop, b = a + v.th.offsetHeight;
    if (a < thumbsEl.scrollTop) thumbsEl.scrollTop = a - 8;
    else if (b > thumbsEl.scrollTop + thumbsEl.clientHeight) thumbsEl.scrollTop = b - thumbsEl.clientHeight + 8;
  }
  refreshUi();
}
function goTo(key) {
  const v = views.get(key);
  if (!v) return;
  const r = v.sheet.getBoundingClientRect(), b = view.getBoundingClientRect();
  view.scrollTop += r.top - b.top - 12;
  view.scrollLeft += r.left + r.width / 2 - b.left - view.clientWidth / 2;
  current = key;
  showCurrent();
}
let scrollRaf = 0;
view.addEventListener('scroll', () => {
  if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; if (doc) findCurrent(); });
});

function fitValue(mode) {
  const p = pageByKey(current) || pages[0];
  const g = geom(p), pad = window.innerWidth < 760 ? 20 : 32, w = view.clientWidth - pad;
  // Width fits the widest page, so that scrolling never runs into a page that is cut off.
  if (mode === 'width') return Math.min(2, w / (PX * pages.reduce((m, q) => Math.max(m, geom(q).W), 0)));
  return Math.min(w / (g.W * PX), (view.clientHeight - pad) / (g.H * PX));
}
// Keeps the document point under (cx, cy) in place.
function setZoom(z, mode, cx, cy) {
  z = Math.max(0.1, Math.min(6, z));
  zoomMode = mode || 'custom';
  if (Math.abs(z - zoom) < 1e-4) return;
  const box = view.getBoundingClientRect();
  if (cx === undefined) { cx = box.left + view.clientWidth / 2; cy = box.top + view.clientHeight / 3; }
  let anchor = null, r;
  for (const p of pages) {
    anchor = views.get(p.key).sheet;
    r = anchor.getBoundingClientRect();
    if (r.bottom >= cy) break;
  }
  const fx = r.width ? (cx - r.left) / r.width : 0, fy = r.height ? (cy - r.top) / r.height : 0;
  zoom = z;
  layout();
  placeEditor();
  r = anchor.getBoundingClientRect();
  view.scrollLeft += r.left + fx * r.width - cx;
  view.scrollTop += r.top + fy * r.height - cy;
}
const refit = () => { if (doc && zoomMode !== 'custom' && view.clientWidth > 40) setZoom(fitValue(zoomMode), zoomMode); };
new ResizeObserver(refit).observe(view);
view.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  setZoom(zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004), null, e.clientX, e.clientY);
}, { passive: false });
$('zoom-in').onclick = () => setZoom(zoom * 1.2);
$('zoom-out').onclick = () => setZoom(zoom / 1.2);
$('fit-w').onclick = () => setZoom(fitValue('width'), 'width');
$('fit-p').onclick = () => { const k = current; setZoom(fitValue('page'), 'page'); goTo(k); };
$('page-no').addEventListener('change', function () {
  const p = pages[Math.max(1, Math.min(pages.length, +this.value || 1)) - 1];
  if (p) goTo(p.key);
  this.value = indexOfKey(current) + 1;
});

// ── Toolbar state ───────────────────────────────────────
const styleKey = (o) => o.t === 'ink' ? (o.hl ? 'hl' : 'pen') : o.t === 'text' || o.t === 'image' ? o.t : 'shape';
const toolStyle = () => ({ pen: 'pen', hl: 'hl', text: 'text', line: 'shape', arrow: 'shape', rect: 'shape', ellipse: 'shape' }[tool]);
const HINTS = {
  select: 'Click an object, or drag a box around several.',
  eraser: 'Click or drag over what you want to remove.',
  text: 'Click where the text should start.'
};
function refreshUi() {
  const n = pages.length, i = indexOfKey(current), p = pages[i];
  if (document.activeElement !== $('page-no')) $('page-no').value = i + 1;
  $('page-no').max = n;
  $('page-count').textContent = '/ ' + n;
  $('undo').disabled = !undoStack.length;
  $('redo').disabled = !redoStack.length;
  $('pg-up').disabled = i <= 0;
  $('pg-down').disabled = i >= n - 1;
  $('pg-del').disabled = n < 2;
  $('paper').disabled = !p || p.src !== null;
  $('paper').value = p ? p.paper : 'blank';
  refreshProps();
}
const editTargets = () => editing ? [editing.o] : selObjs();
function refreshProps() {
  const objs = editTargets(), kinds = new Set(objs.length ? objs.map(styleKey) : [toolStyle()]);
  const st = objs[0] || style[toolStyle()], show = new Set();
  if (st) {
    const only = (...k) => Array.from(kinds).every((x) => k.includes(x));
    show.add('opacity');
    if (!kinds.has('image')) show.add('color');
    if (only('pen', 'hl') || (only('pen', 'hl', 'shape') && !objs.some((o) => o.fill) && !(!objs.length && st.fill && /rect|ellipse/.test(tool)))) show.add('width');
    if (objs.length ? objs.every((o) => o.t === 'rect' || o.t === 'ellipse') : /rect|ellipse/.test(tool)) show.add('fill');
    if (only('text')) ['font', 'size', 'bold'].forEach((k) => show.add(k));
    if (objs.length && !editing) show.add('object');
    if (st.color) $('p-color').value = st.color;
    $('p-opacity').value = st.opacity;
    if (st.width) $('p-width').value = st.width;
    $('p-fill').checked = !!st.fill;
    if (st.font) { $('p-font').value = st.font; $('p-bold').checked = st.bold; }
    if (st.size && document.activeElement !== $('p-size')) $('p-size').value = Math.round(st.size * 10) / 10;
  }
  $('swatches').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', !!st && st.color === b.dataset.color));
  $('props').querySelectorAll('[data-prop]').forEach((e) => { e.hidden = !show.has(e.dataset.prop); });
  $('hint').textContent = objs.length ? '' : HINTS[tool] || '';
}
// Changes the selected objects, and the tool's style for the next ones.
function setStyle(patch, tag) {
  const objs = editTargets();
  (objs.length ? new Set(objs.map(styleKey)) : [toolStyle()]).forEach((k) => { if (style[k]) Object.assign(style[k], patch); });
  savePrefs();
  const next = objs.map((o) => {
    const n = { ...o, ...patch };
    if (o.t === 'image') delete n.color;
    return o.t === 'text' ? fitText(n) : n;
  });
  if (editing) { editing.o = next[0]; placeEditor(); } else if (next.length) putObjs(sel.key, next, tag);
  refreshProps();
}
$('p-color').addEventListener('input', function () { setStyle({ color: this.value }, 'color'); });
$('p-width').addEventListener('input', function () { setStyle({ width: +this.value }, 'width'); });
$('p-opacity').addEventListener('input', function () { setStyle({ opacity: +this.value }, 'opacity'); });
$('p-size').addEventListener('input', function () { const v = +this.value; if (v >= 4 && v <= 400) setStyle({ size: v }, 'size'); });
$('p-fill').addEventListener('change', function () { setStyle({ fill: this.checked }); });
$('p-font').addEventListener('change', function () { setStyle({ font: this.value }); });
$('p-bold').addEventListener('change', function () { setStyle({ bold: this.checked }); });
$('props').addEventListener('change', () => { lastTag = null; });
[['#000000', 'Black'], ['#d00000', 'Red'], ['#0050d0', 'Blue'], ['#0a8a3a', 'Green'], ['#ffe100', 'Yellow'], ['#ffffff', 'White']].forEach(([c, name]) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'swatch'; b.style.background = c; b.title = name; b.dataset.color = c;
  b.setAttribute('aria-label', name);
  b.onclick = () => setStyle({ color: c });
  $('swatches').append(b);
});

function setTool(t) {
  commitText();
  tool = t;
  ed.dataset.tool = t;
  ed.querySelectorAll('button[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === t));
  if (t !== 'select') select(null);
  refreshProps();
}
// Only a tool the user picks is remembered, not the switch to Select after placing something.
const pickTool = (t) => { savePrefs({ tool: t }); setTool(t); };
ed.querySelectorAll('button[data-tool]').forEach((b) => { b.onclick = () => pickTool(b.dataset.tool); });

// ── Selection ───────────────────────────────────────────
function select(key, ids) { sel = key && ids.length ? { key, ids: new Set(ids) } : null; lastTag = null; paintUi(); refreshProps(); }
let uiOn = null, marquee = null;
function paintUi() {
  if (uiOn && views.get(uiOn)) views.get(uiOn).sheet.querySelector('.ui').innerHTML = '';
  uiOn = null;
  const key = marquee ? marquee.key : sel && sel.key, p = key && pageByKey(key);
  if (!p || editing) return;
  const g = geom(p), u = 1 / (PX * zoom);          // one screen pixel in points
  const frame = (b, dash) => '<rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" fill="none" stroke="#E5383B" stroke-width="' + u + '"' + (dash ? ' stroke-dasharray="' + 4 * u + '"' : '') + '/>';
  let s = '<g transform="' + mat(g.M) + '">';
  if (marquee) s += frame(marquee.box, true);
  else {
    const shown = live && live.key === key ? live.objs : selObjs();
    if (shown.length !== 1) s += shown.map((o) => frame(bounds(o))).join('');
    else {
      const o = shown[0], m = objMatrix(o);
      const knob = (name, x, y, cur) => {
        const c = app(m, x, y), at = 'cx="' + c[0] + '" cy="' + c[1] + '" r="';
        return '<g class="knob" data-h="' + name + '" style="cursor:' + cur + '"><circle ' + at + 12 * u + '" fill="transparent"/>'
          + '<circle ' + at + 5 * u + '" fill="#fff" stroke="#E5383B" stroke-width="' + 1.5 * u + '"/></g>';
      };
      if (o.t === 'line') s += knob('p1', o.x1, o.y1, 'crosshair') + knob('p2', o.x2, o.y2, 'crosshair');
      else {
        const c = [[0, 0], [o.w, 0], [o.w, o.h], [0, o.h]].map((q) => app(m, q[0], q[1]));
        const top = app(m, o.w / 2, 0), far = app(m, o.w / 2, -26 * u);
        s += '<path d="M' + c.map((q) => q.join(' ')).join('L') + 'ZM' + top.join(' ') + 'L' + far.join(' ') + '" fill="none" stroke="#E5383B" stroke-width="' + u + '"/>';
        s += knob('rot', o.w / 2, -26 * u, 'grab') + (o.t === 'text' ? knob('e', o.w, o.h / 2, 'ew-resize') : '')
          + knob('00', 0, 0, 'nwse-resize') + knob('10', o.w, 0, 'nesw-resize') + knob('11', o.w, o.h, 'nwse-resize') + knob('01', 0, o.h, 'nesw-resize');
      }
    }
  }
  const ui = views.get(key).sheet.querySelector('.ui');
  ui.setAttribute('viewBox', '0 0 ' + g.W + ' ' + g.H);
  ui.innerHTML = s + '</g>';
  uiOn = key;
}

// ── Pointer gestures on the pages ───────────────────────
function toBase(p, e) {
  const g = geom(p), r = views.get(p.key).sheet.getBoundingClientRect();
  return app(g.I, (e.clientX - r.left) / r.width * g.W, (e.clientY - r.top) / r.height * g.H);
}
// Shows objs on top of the page in place of the objects with the ids in `hide`, without touching the document.
function showLive(key, hide, objs) {
  const v = views.get(key);
  syncObjects(v, pageByKey(key));
  if (!live) hide.forEach((id) => { const x = v.items.get(id); if (x) x.el.style.display = 'none'; });
  live = { key, hide, objs };
  v.sheet.querySelector('.hl .live').replaceChildren(...objs.filter((o) => o.hl).map(svgOf));
  v.sheet.querySelector('.ov .live').replaceChildren(...objs.filter((o) => !o.hl).map(svgOf));
}
function endLive() {
  const l = live, v = l && views.get(l.key);
  live = null;
  if (v) {
    v.sheet.querySelectorAll('.live').forEach((g) => g.replaceChildren());
    l.hide.forEach((id) => { const x = v.items.get(id); if (x) x.el.style.display = ''; });
  }
  paintUi();
}

let gesture = null;                // { type, cancel }: at most one at a time
// onMove runs at most once per frame, with all events since the last one.
function track(e, onMove, onEnd) {
  const id = e.pointerId;
  let waiting = [], raf = 0;
  const run = () => { raf = 0; const l = waiting; waiting = []; if (l.length) onMove(l[l.length - 1], l); };
  const move = (ev) => { if (ev.pointerId === id) { waiting.push(ev); raf = raf || requestAnimationFrame(run); } };
  const end = (ev) => {
    if (ev && ev.pointerId !== id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    cancelAnimationFrame(raf);
    const ok = !!ev && ev.type === 'pointerup';
    if (ok) run();
    gesture = null;
    onEnd(ok);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  try { view.setPointerCapture(id); } catch { /* pointer already gone */ }
  gesture = { type: e.pointerType, cancel: () => end(null) };
}
// 45° steps while Shift is held.
function snap(a, b) {
  const t = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4)) * Math.PI / 4, n = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + n * Math.cos(t), a[1] + n * Math.sin(t)];
}

// Fingers: one draws or scrolls, two scroll and zoom. A resting palm must not disturb the pen.
const touches = new Map();         // pointer id -> last { x, y }
let penAt = -1e9, glide = 0;
const fingerDraws = () => prefs.finger === 'draw' || (prefs.finger === 'auto' && !prefs.penSeen);
function pan(e) {
  let last = { x: e.clientX, y: e.clientY, t: e.timeStamp }, vx = 0, vy = 0;
  track(e, (ev) => {
    const dx = ev.clientX - last.x, dy = ev.clientY - last.y, dt = Math.max(1, ev.timeStamp - last.t);
    view.scrollLeft -= dx; view.scrollTop -= dy;
    vx = 0.6 * vx + 0.4 * dx / dt; vy = 0.6 * vy + 0.4 * dy / dt;
    last = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp };
  }, (ok) => {
    if (!ok || performance.now() - last.t > 80) return;
    let t0 = performance.now();
    const roll = (t) => {
      const dt = Math.min(40, t - t0), f = Math.exp(-dt / 325);
      t0 = t;
      view.scrollLeft -= vx * dt; view.scrollTop -= vy * dt;
      vx *= f; vy *= f;
      glide = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(roll) : 0;
    };
    glide = requestAnimationFrame(roll);
  });
}
function pinch() {
  if (gesture) gesture.cancel();
  const ids = Array.from(touches.keys());
  const now = () => { const [a, b] = ids.map((i) => touches.get(i)); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) }; };
  const start = now(), z0 = zoom;
  let last = start, raf = 0;
  const run = () => {
    raf = 0;
    const n = now();
    view.scrollLeft -= n.x - last.x; view.scrollTop -= n.y - last.y;
    last = n;
    // A few pixels of finger wobble while scrolling should not change the zoom.
    if (zoom !== z0 || Math.abs(n.d / start.d - 1) > 0.06) setZoom(z0 * n.d / start.d, null, n.x, n.y);
  };
  const move = (ev) => { if (ids.includes(ev.pointerId)) raf = raf || requestAnimationFrame(run); };
  const end = (ev) => {
    if (ev && !ids.includes(ev.pointerId)) return;
    cancelAnimationFrame(raf);
    ['pointermove', 'pointerup', 'pointercancel'].forEach((n) => window.removeEventListener(n, n === 'pointermove' ? move : end));
    gesture = null;
  };
  ['pointermove', 'pointerup', 'pointercancel'].forEach((n) => window.addEventListener(n, n === 'pointermove' ? move : end));
  gesture = { type: 'touch', cancel: () => end(null) };
}
window.addEventListener('pointermove', (e) => { if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); }, true);
['pointerup', 'pointercancel'].forEach((n) => window.addEventListener(n, (e) => { touches.delete(e.pointerId); if (e.pointerType === 'pen') penAt = e.timeStamp; }, true));

const objAt = (x, y) => { const t = document.elementFromPoint(x, y); return t && view.contains(t) ? t.closest('.items > [data-id]') : null; };

view.addEventListener('pointerdown', (e) => {
  if (e.target.closest('textarea, .after-pages')) return;
  cancelAnimationFrame(glide);
  if (e.pointerType === 'pen') {
    if (!prefs.penSeen) savePrefs({ penSeen: true });
    if (gesture && gesture.type === 'touch') gesture.cancel();
    touches.clear();
  }
  if (e.pointerType === 'touch') {
    if ((gesture && gesture.type === 'pen') || e.timeStamp - penAt < 400 || touches.size > 1) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { pinch(); return; }
  }
  if (gesture) return;
  if (e.button === 1) { e.preventDefault(); pan(e); return; }
  // Button 5 is the eraser end of a pen.
  if (e.button !== 0 && e.button !== 5) return;
  const use = e.button === 5 ? 'eraser' : tool;
  const wasEditing = !!editing;
  commitText();
  const sheet = e.target.closest('.sheet'), touch = e.pointerType === 'touch';
  if (!sheet) { select(null); if (touch) pan(e); return; }
  const p = pageByKey(sheet.dataset.key), a = toBase(p, e);

  if (use === 'select') {
    const knob = e.target.closest('.knob'), hit = e.target.closest('.items > [data-id]');
    if (!knob && !hit) {
      if (!e.shiftKey) select(null);
      if (touch) pan(e);
      else if (!e.target.closest('.textLayer span')) { e.preventDefault(); getSelection().removeAllRanges(); view.focus({ preventScroll: true }); boxSelect(e, p, a); }
      return;                      // on text of the PDF, the browser selects it
    }
    e.preventDefault();
    view.focus({ preventScroll: true });
    getSelection().removeAllRanges();
    if (hit) {
      const id = hit.dataset.id, has = sel && sel.key === p.key && sel.ids.has(id);
      if (e.shiftKey) {
        const ids = sel && sel.key === p.key ? Array.from(sel.ids) : [];
        select(p.key, has ? ids.filter((x) => x !== id) : ids.concat(id));
        return;
      }
      if (!has) select(p.key, [id]);
    }
    const objs = selObjs(), ids = new Set(objs.map((o) => o.id));
    let next = null;
    track(e, (ev) => {
      const b = toBase(p, ev), dx = b[0] - a[0], dy = b[1] - a[1];
      if (!next && Math.hypot(dx, dy) * zoom < 2) return;
      next = knob ? [dragHandle(objs[0], knob.dataset.h, b, ev.shiftKey)] : objs.map((o) => moved(o, dx, dy));
      showLive(p.key, ids, next);
      paintUi();
    }, (ok) => { endLive(); if (ok && next) putObjs(p.key, next); });
    return;
  }

  // A finger that is not used for drawing scrolls, but still places text.
  if (touch && !fingerDraws() && use !== 'text') { e.preventDefault(); pan(e); return; }
  e.preventDefault();
  view.focus({ preventScroll: true });
  if (use === 'text') {
    const on = objAt(e.clientX, e.clientY), o = on && p.objs.find((x) => x.id === on.dataset.id);
    if (o && o.t === 'text') { editText(p.key, o, false); return; }
    if (wasEditing) return;
    newText(p, a);
    return;
  }
  if (use === 'eraser') { erase(e); return; }

  const id = newId();
  if (use === 'pen' || use === 'hl') {
    const hl = use === 'hl', st = { ...style[use] };
    let pts = [a], obj;
    const show = () => { obj = { ...makeInk(pts, st, hl), id }; showLive(p.key, new Set(), [obj]); };
    show();
    track(e, (ev, all) => {
      if (ev.shiftKey) pts = [pts[0], snap(pts[0], toBase(p, ev))];
      else {
        all.flatMap((q) => { const c = q.getCoalescedEvents ? q.getCoalescedEvents() : []; return c.length ? c : [q]; }).forEach((q) => {
          const b = toBase(p, q), l = pts[pts.length - 1];
          if (Math.hypot(b[0] - l[0], b[1] - l[1]) * zoom > 0.7) pts.push(b);
        });
      }
      show();
    }, (ok) => { endLive(); if (ok) putObjs(p.key, [obj]); });
    return;
  }
  // Two-corner tools: line, arrow, rectangle, ellipse.
  let obj = null, last = a;
  track(e, (ev) => {
    let b = toBase(p, ev);
    if (use === 'line' || use === 'arrow') {
      if (ev.shiftKey) b = snap(a, b);
      obj = { t: 'line', arrow: use === 'arrow', x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...style.shape, fill: false, id };
    } else {
      if (ev.shiftKey) {
        const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
        b = [a[0] + (b[0] < a[0] ? -n : n), a[1] + (b[1] < a[1] ? -n : n)];
      }
      obj = { t: use, ...boxOf(a, b), rot: 0, ...style.shape, id };
    }
    last = b;
    showLive(p.key, new Set(), [obj]);
  }, (ok) => {
    endLive();
    if (!ok || !obj || Math.hypot(last[0] - a[0], last[1] - a[1]) * zoom < 4) return;
    putObjs(p.key, [obj]);
    setTool('select');
    select(p.key, [id]);
  });
});
// Safari starts its own text selection and magnifier from touch events, whatever pointerdown does.
view.addEventListener('touchstart', (e) => { if (tool !== 'select' && e.cancelable && e.target.closest('.sheet') && !e.target.closest('textarea')) e.preventDefault(); }, { passive: false });
view.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });

const boxOf = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) });
// Selects the objects whose center is inside the dragged box; with Shift, in addition to the selection.
function boxSelect(e, p, a) {
  const before = e.shiftKey && sel && sel.key === p.key ? Array.from(sel.ids) : [];
  track(e, (ev) => { marquee = { key: p.key, box: boxOf(a, toBase(p, ev)) }; paintUi(); }, (ok) => {
    const m = marquee && marquee.box;
    marquee = null;
    const ids = ok && m ? pageByKey(p.key).objs.filter((o) => { const b = bounds(o), x = b.x + b.w / 2, y = b.y + b.h / 2; return x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h; }).map((o) => o.id) : [];
    select(p.key, Array.from(new Set(before.concat(ids))));
  });
}
function erase(e) {
  // The pen's eraser end works with any tool, but objects only react to the pointer with some.
  ed.dataset.tool = 'eraser';
  const gone = new Set(), els = [];
  let at = { x: e.clientX, y: e.clientY };
  const wipe = (x, y) => { const el = objAt(x, y); if (el && !gone.has(el.dataset.id)) { gone.add(el.dataset.id); els.push(el); el.style.display = 'none'; } };
  wipe(at.x, at.y);
  track(e, (_, all) => all.forEach((ev) => {
    // Fast moves skip pixels: check the way in between too.
    const n = Math.max(1, Math.ceil(Math.hypot(ev.clientX - at.x, ev.clientY - at.y) / 4));
    for (let i = 1; i <= n; i++) wipe(at.x + (ev.clientX - at.x) * i / n, at.y + (ev.clientY - at.y) * i / n);
    at = { x: ev.clientX, y: ev.clientY };
  }), (ok) => {
    ed.dataset.tool = tool;
    if (ok && gone.size) commit(pages.map((q) => q.objs.some((o) => gone.has(o.id)) ? { ...q, objs: q.objs.filter((o) => !gone.has(o.id)) } : q));
    else els.forEach((el) => { el.style.display = ''; });
  });
}

view.addEventListener('dblclick', (e) => {
  if (tool !== 'select') return;
  const hit = objAt(e.clientX, e.clientY), objs = selObjs();
  if (hit && objs.length === 1 && objs[0].id === hit.dataset.id && objs[0].t === 'text') editText(sel.key, objs[0], false);
});

// ── Text boxes ──────────────────────────────────────────
function newText(p, a) {
  const g = geom(p), rot = (360 - g.r) % 360;
  // Lines wrap before the right edge of the page as it is shown.
  const maxw = Math.max(60, g.W - app(g.M, a[0], a[1])[0] - 20);
  const o = { id: newId(), t: 'text', text: '', rot, x: 0, y: 0, w: 0, h: 0, ...style.text, maxw }, l = layoutText(o);
  const up = spin(rot, 0, -l.h / 2), c = spin(rot, l.w / 2, l.h / 2);
  editText(p.key, { ...o, w: l.w, h: l.h, x: a[0] + up[0] + c[0] - l.w / 2, y: a[1] + up[1] + c[1] - l.h / 2 }, true);
}
function editText(key, o, isNew) {
  const ta = document.createElement('textarea');
  ta.className = 'txt';
  ta.spellcheck = false;
  ta.value = o.text;
  ta.setAttribute('aria-label', 'Text');
  select(null);
  showLive(key, new Set([o.id]), []);
  editing = { key, o, orig: o, isNew, ta };
  views.get(key).sheet.append(ta);
  placeEditor();
  ta.focus({ preventScroll: true });
  if (!isNew) ta.select();
  ta.addEventListener('input', () => {
    editing.o = fitText({ ...editing.o, text: ta.value.replace(/\r/g, '').replace(/\t/g, '    ') });
    placeEditor();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); commitText(); view.focus({ preventScroll: true }); }
  });
  paintUi();
  refreshProps();
}
function placeEditor() {
  if (!editing) return;
  const { o, ta, key } = editing, g = geom(pageByKey(key)), z = PX * zoom;
  ta.style.transform = mat(mul([z, 0, 0, z, 0, 0], mul(g.M, objMatrix(o))));
  ta.style.font = cssFont(o, LINE);
  ta.style.color = o.color;
  ta.style.opacity = o.opacity;
  // The box is as wide as the lines may get. Its first line break then falls where layoutText puts it.
  ta.style.width = (o.maxw ? o.maxw + 0.5 : o.w + o.size) + 'px';
  ta.style.height = o.h + 'px';
}
function commitText() {
  if (!editing) return;
  const { key, o, orig, isNew, ta } = editing;
  editing = null;
  ta.remove();
  endLive();
  if (!o.text.trim()) { if (!isNew) patchObjs(key, (objs) => objs.filter((x) => x.id !== o.id)); }
  else if (o !== orig) putObjs(key, [o]);
  refreshProps();
}

// ── Object commands ─────────────────────────────────────
let clip = null;                   // copied objects, and the document their images belong to
function deleteObjs() { if (sel) { const { key, ids } = sel; patchObjs(key, (objs) => objs.filter((o) => !ids.has(o.id))); } }
function pasteObjs(objs, key) {
  const list = objs.map((o) => ({ ...moved(o, 12, 12), id: newId() }));
  putObjs(key, list);
  setTool('select');
  select(key, list.map((o) => o.id));
}
$('obj-del').onclick = deleteObjs;
$('obj-dup').onclick = () => { if (sel) pasteObjs(selObjs(), sel.key); };

// ── Images ──────────────────────────────────────────────
async function loadAsset(f) {
  const url = URL.createObjectURL(new Blob([f.data], { type: f.type })), img = new Image();
  img.src = url;
  await img.decode();
  assets.set(f.id, { url, img, w: f.w, h: f.h });
}
// Re-encoded through a canvas so that any format the browser can show works, with photo orientation applied.
async function importImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 600, h = img.naturalHeight || 600, k = Math.min(1, 3000 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise((r) => c.toBlob(r, type, 0.9));
    return { id: newId(), doc: doc.id, type, name: file.name || '', w, h, data: await blob.arrayBuffer() };
  } finally { URL.revokeObjectURL(url); }
}
// at: pointer event to place the image at; otherwise the middle of the visible part of the page.
async function addImages(files, at) {
  showErr('');
  commitText();
  const id = doc.id, sheet = at && at.target.closest && at.target.closest('.view .sheet');
  const key = sheet ? sheet.dataset.key : current;
  let point = sheet ? toBase(pageByKey(key), at) : null;
  for (const f of files) {
    let rec;
    try { rec = await importImage(f); await loadAsset(rec); } catch { showErr((f.name || 'The image') + ' could not be read.'); continue; }
    try { await putFile(rec); } catch (e) { showErr(storageProblem(e)); return; }
    const p = openId() === id && pageByKey(key);
    if (!p) return;
    const g = geom(p), k = Math.min(1 / PX, g.W * 0.6 / rec.w, g.H * 0.6 / rec.h), w = rec.w * k, h = rec.h * k;
    if (!point) {
      const r = views.get(key).sheet.getBoundingClientRect(), b = view.getBoundingClientRect();
      const mid = (Math.max(r.top, b.top) + Math.min(r.bottom, b.bottom)) / 2;
      point = toBase(p, { clientX: r.left + r.width / 2, clientY: Math.max(r.top, Math.min(r.bottom, mid)) });
    }
    const o = { id: newId(), t: 'image', img: rec.id, x: point[0] - w / 2, y: point[1] - h / 2, w, h, rot: (360 - g.r) % 360, opacity: 1 };
    putObjs(key, [o]);
    setTool('select');
    select(key, [o.id]);
    point = [point[0] + 14, point[1] + 14];
  }
}
$('add-image').onclick = () => $('file-image').click();
$('file-image').addEventListener('change', function () { const f = Array.from(this.files); this.value = ''; addImages(f); });

// ── Page commands ───────────────────────────────────────
// A new page looks like the one before it: same direction and, after a note page, same paper.
function insertPage(at) {
  commitText();
  const before = pages[at - 1], g = geom(before);
  const p = notePage(g.W >= g.H, before.src === null ? before.paper : prefs.paper);
  commit(pages.slice(0, at).concat(p, pages.slice(at)));
  goTo(p.key);
}
$('pg-add').onclick = () => insertPage(indexOfKey(current) + 1);
$('add-end').onclick = () => insertPage(pages.length);
$('pg-dup').onclick = () => {
  commitText();
  const i = indexOfKey(current), p = pages[i], n = { ...p, key: newId(), objs: p.objs.map((o) => ({ ...o, id: newId() })) };
  commit(pages.slice(0, i + 1).concat(n, pages.slice(i + 1)));
  goTo(n.key);
};
$('pg-del').onclick = () => {
  commitText();
  const i = indexOfKey(current);
  if (pages.length < 2) return;
  commit(pages.filter((p) => p.key !== current));
  goTo(pages[Math.min(i, pages.length - 1)].key);
};
function movePage(key, at) {
  commitText();
  const rest = pages.filter((p) => p.key !== key), next = rest.slice(0, at).concat(pageByKey(key), rest.slice(at));
  if (next.every((p, i) => p === pages[i])) return;
  commit(next);
  goTo(key);
}
$('pg-up').onclick = () => movePage(current, indexOfKey(current) - 1);
$('pg-down').onclick = () => movePage(current, indexOfKey(current) + 1);
$('turn').onclick = () => { commitText(); const k = current; patchPage(k, turnPage); goTo(k); };
$('paper').addEventListener('change', function () { commitText(); const paper = this.value; patchPage(current, (p) => ({ ...p, paper })); view.focus({ preventScroll: true }); });

// Turning the device turns note pages that are still empty. Pages in use stay as they are.
if (screen.orientation && screen.orientation.addEventListener) {
  screen.orientation.addEventListener('change', () => {
    if (!doc || prefs.orient !== 'auto' || editing || gesture) return;
    const land = isLandscape(), next = pages.map((p) => p.src === null && !p.objs.length && (p.bw > p.bh) !== land ? turnPage(p) : p);
    if (next.every((p, i) => p === pages[i])) return;
    pages = next;                  // not an edit: nothing to undo
    sync();
    if (stored) scheduleSave();
  });
}

// ── Page list: click to go, drag to reorder ─────────────
thumbsEl.addEventListener('click', (e) => {
  const th = e.target.closest('.th');
  if (!th) return;
  goTo(th.dataset.key);
  if (window.innerWidth < 760) toggleSide(false);
});
let dragKey = null;
const clearMarks = () => thumbsEl.querySelectorAll('.before, .after').forEach((t) => t.classList.remove('before', 'after'));
function dropSpot(e) {
  const th = e.target.closest && e.target.closest('.th');
  if (!th) return null;
  const r = th.getBoundingClientRect();
  return { th, after: e.clientY > r.top + r.height / 2 };
}
thumbsEl.addEventListener('dragstart', (e) => {
  const th = e.target.closest('.th');
  if (!th) return;
  dragKey = th.dataset.key;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', '');
  th.classList.add('dragging');
});
thumbsEl.addEventListener('dragend', () => { clearMarks(); const v = views.get(dragKey); if (v) v.th.classList.remove('dragging'); dragKey = null; });
const hasFiles = (e) => Array.from(e.dataTransfer.types || []).includes('Files');
ed.addEventListener('dragover', (e) => {
  if (!hasFiles(e) && !dragKey) return;
  e.preventDefault();
  clearMarks();
  view.classList.toggle('over', !dragKey);
  const s = dragKey && dropSpot(e);
  if (s) s.th.classList.add(s.after ? 'after' : 'before');
});
ed.addEventListener('dragleave', (e) => { if (!ed.contains(e.relatedTarget)) { view.classList.remove('over'); clearMarks(); } });
ed.addEventListener('drop', (e) => {
  if (!hasFiles(e) && !dragKey) return;
  e.preventDefault();
  view.classList.remove('over');
  clearMarks();
  if (dragKey) {
    const s = dropSpot(e);
    if (s && s.th.dataset.key !== dragKey) movePage(dragKey, pages.filter((p) => p.key !== dragKey).findIndex((p) => p.key === s.th.dataset.key) + (s.after ? 1 : 0));
    return;
  }
  const images = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
  if (images.length) addImages(images, e);
  else showErr('Only images can be added to a page. To make notes on a PDF, open it from the start page.');
});
function toggleSide(on) { $('side').hidden = !on; $('side-btn').setAttribute('aria-pressed', on); }
$('side-btn').onclick = () => { toggleSide($('side').hidden); savePrefs({ side: !$('side').hidden }); };

// ── Export ──────────────────────────────────────────────
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|]+/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$('export').onclick = async function () {
  commitText();
  this.disabled = true;
  showErr(''); setStatus('Creating the PDF…');
  try {
    // An original gets a new name next to the notes made on it.
    const name = doc.title + (doc.kind === 'pdf' ? ' - notes' : '') + '.pdf';
    download(new Blob([await buildPdf(pages, doc.title, getFile)], { type: 'application/pdf' }), name);
    setStatus('Exported ' + name);
  } catch (e) { console.error(e); setStatus(''); showErr(pdfProblem(e)); }
  this.disabled = false;
};

// ── Keyboard and clipboard ──────────────────────────────
const inField = (e) => { const t = e.target; return /^(SELECT|TEXTAREA)$/.test(t.tagName) || (t.tagName === 'INPUT' && !/^(checkbox|range|color)$/.test(t.type)); };
const KEYS = { v: 'select', p: 'pen', h: 'hl', e: 'eraser', t: 'text', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse' };
document.addEventListener('keydown', (e) => {
  if (!doc) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 's') { e.preventDefault(); flush(true).then(() => { if (doc && !isDirty()) setStatus('Saved in this browser'); }); return; }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); setZoom(zoom * 1.2); return; }
  if (mod && k === '-') { e.preventDefault(); setZoom(zoom / 1.2); return; }
  if (inField(e) || e.altKey) return;
  if (mod) {
    if (k === 'z') { e.preventDefault(); (e.shiftKey ? redo : undo)(); }
    else if (k === 'y') { e.preventDefault(); redo(); }
    else if (k === 'd' && sel) { e.preventDefault(); $('obj-dup').click(); }
    else if (k === 'a' && tool === 'select' && current) { e.preventDefault(); select(current, pageByKey(current).objs.map((o) => o.id)); }
    return;
  }
  if (e.key === 'Escape') {
    if (gesture) gesture.cancel(); else if (sel) select(null); else if (tool !== 'select') setTool('select');
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteObjs(); }
  else if (/^Arrow/.test(e.key) && sel && e.target.type !== 'range') {
    e.preventDefault();
    const n = e.shiftKey ? 10 : 1;
    const d = spin(-geom(pageByKey(sel.key)).r, { ArrowLeft: -n, ArrowRight: n }[e.key] || 0, { ArrowUp: -n, ArrowDown: n }[e.key] || 0);
    putObjs(sel.key, selObjs().map((o) => moved(o, d[0], d[1])), 'nudge');
  } else if (k === 'i') $('add-image').click();
  else if (KEYS[k]) pickTool(KEYS[k]);
});
const onCopy = (e) => {
  if (!doc || inField(e) || !sel) return;
  clip = { doc: doc.id, objs: selObjs() };
  e.clipboardData.setData('text/plain', clip.objs.map((o) => o.text || '').filter(Boolean).join('\n') || ' ');
  e.preventDefault();
  if (e.type === 'cut') deleteObjs();
};
document.addEventListener('copy', onCopy);
document.addEventListener('cut', onCopy);
document.addEventListener('paste', (e) => {
  if (!doc || inField(e) || !current) return;
  const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
  if (files.length) { e.preventDefault(); addImages(files); return; }
  // Images are stored with their document, so they are not pasted into another one.
  const objs = clip ? clip.objs.filter((o) => o.t !== 'image' || clip.doc === doc.id) : [];
  if (objs.length) { e.preventDefault(); pasteObjs(objs, current); }
});

// ── Messages ────────────────────────────────────────────
function setStatus(msg) { $('status').textContent = msg; }
function showErr(msg) { $('err').textContent = msg; $('err').classList.toggle('on', !!msg); }
