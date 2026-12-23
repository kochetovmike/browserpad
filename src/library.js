// The start page: list of documents, opening PDFs, preferences, backup.
import { newId, notePage } from './model.js';
import { openPdf, pagesOf } from './pdf.js';
import { deleteDoc, getFiles, getPages, keepStorage, listDocs, prefs, saveDoc, savePrefs, storageProblem } from './store.js';
import { asCopy, packBackup, unpackBackup } from './backup.js';
import { download, isLandscape } from './editor.js';
import { icon } from './icons.js';
import { esc } from './draw.js';

const $ = (id) => document.getElementById(id);
const when = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const showErr = (msg) => { $('home-err').textContent = msg; $('home-err').classList.toggle('on', !!msg); };
export { showErr as homeError };

$('nav-sections').innerHTML = [
  ['#notes', 'Notes', 'home'], ['#preferences', 'Preferences', 'prefs'], ['#about', 'About', 'about'],
  ['https://github.com/kochetovmike/browserpad', 'Source', 'source']
].map(([href, label, ico]) => '<li><a href="' + href + '"' + (href[0] === '#' ? '' : ' target="_blank" rel="noopener"') + '>' + icon(ico, 'nav-icon') + label + '</a></li>').join('');
$('nav-recent').open = matchMedia('(min-width: 760px)').matches;

export async function refresh() {
  let docs = [];
  try { docs = await listDocs(); } catch (e) { showErr('This browser does not let the site store data (' + (e && e.message || e) + '), so notes cannot be saved. Private windows often cause this.'); }
  const href = (d) => '#/doc/' + encodeURIComponent(d.id);
  $('notes-lead').textContent = docs.length ? 'Last edited first.' : 'Nothing here yet. Notes and the PDFs you open will be listed here.';
  $('docs').innerHTML = docs.map((d) => '<div class="dl-card" data-id="' + esc(d.id) + '">'
    + '<a class="doc-thumb" href="' + href(d) + '" tabindex="-1" aria-hidden="true">' + (/^data:image\//.test(d.thumb) ? '<img src="' + esc(d.thumb) + '" alt="">' : '') + '</a>'
    + '<h3 title="' + esc(d.title) + '">' + esc(d.title) + '</h3>'
    + '<p>' + (d.kind === 'pdf' ? 'PDF · ' : '') + d.order.length + (d.order.length === 1 ? ' page' : ' pages') + ' · ' + when(d.modified) + '</p>'
    + '<div class="actions"><a class="btn btn-secondary" href="' + href(d) + '" aria-label="Open ' + esc(d.title) + '">Open</a>'
    + '<button type="button" class="ghost" data-del aria-label="Delete ' + esc(d.title) + '">Delete</button></div></div>').join('');
  $('nav-recent').hidden = !docs.length;
  $('nav-recent-list').innerHTML = docs.slice(0, 8).map((d) => '<li><a href="' + href(d) + '">' + icon(d.kind, 'nav-icon') + esc(d.title) + '</a></li>').join('');
  $('backup').disabled = !docs.length;
}
$('docs').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-del]')) return;
  const card = e.target.closest('.dl-card'), title = card.querySelector('h3').textContent;
  if (!confirm('Delete "' + title + '"? This cannot be undone.')) return;
  try { await deleteDoc(card.dataset.id); } catch (err) { showErr('Could not delete the note: ' + (err && err.message || err)); }
  refresh();
});

// ── New documents ───────────────────────────────────────
const newDoc = (title, kind, pages) => ({ id: newId(), title, kind, created: Date.now(), modified: Date.now(), order: pages.map((p) => p.key), thumb: '', view: null });
export function newNote() {
  const pages = [notePage(isLandscape(), prefs.paper)];
  return { doc: newDoc('Note ' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), 'note', pages), pages };
}
// Stores the PDFs and returns the id of the last one, or null.
export async function importPdfs(files) {
  const problems = [];
  let id = null;
  showErr('');
  $('new-note').disabled = $('open-pdf').disabled = true;
  for (const f of files) {
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { problems.push(f.name + ' is not a PDF.'); continue; }
    let pdf = null;
    try {
      const data = await f.arrayBuffer(), fileId = newId();
      pdf = await openPdf(data);
      const pages = await pagesOf(pdf, fileId), doc = newDoc(f.name.replace(/\.pdf$/i, ''), 'pdf', pages);
      doc.thumb = await picture(pdf);
      try { await saveDoc(doc, pages, [], [{ id: fileId, doc: doc.id, type: 'application/pdf', name: f.name, w: 0, h: 0, data }]); } catch (e) { problems.push(storageProblem(e)); continue; }
      id = doc.id;
      keepStorage();
    } catch (e) {
      problems.push(f.name + (e && e.name === 'PasswordException' ? ' is password-protected, which is not supported.' : ' could not be read (' + (e && e.message || e) + ').'));
    } finally { if (pdf) pdf.destroy(); }
  }
  $('new-note').disabled = $('open-pdf').disabled = false;
  if (problems.length) showErr(problems.join(' '));
  return problems.length ? null : id;
}
async function picture(pdf) {
  const page = await pdf.getPage(1), v = page.getViewport({ scale: 1 }), c = document.createElement('canvas');
  const viewport = page.getViewport({ scale: 360 / Math.max(v.width, v.height) });
  c.width = viewport.width; c.height = viewport.height;
  await page.render({ canvasContext: c.getContext('2d'), viewport }).promise;
  return c.toDataURL('image/webp', 0.8);
}

// ── Preferences ─────────────────────────────────────────
export function applyTheme() {
  if (prefs.theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = prefs.theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.content = prefs.theme === 'auto' ? (m.media.includes('dark') ? '#0F0F0F' : '#FFFFFF') : prefs.theme === 'dark' ? '#0F0F0F' : '#FFFFFF';
  });
}
document.querySelectorAll('[data-pref]').forEach((s) => {
  s.value = prefs[s.dataset.pref];
  s.addEventListener('change', () => { savePrefs({ [s.dataset.pref]: s.value }); applyTheme(); });
});

// ── Backup ──────────────────────────────────────────────
const say = (msg) => { $('prefs-status').textContent = msg; };
$('backup').onclick = async () => {
  say('Creating the backup…');
  try {
    const all = [];
    for (const doc of await listDocs()) all.push({ doc, pages: await getPages(doc), files: await getFiles(doc.id) });
    download(packBackup(all), 'BrowserPad ' + new Date().toISOString().slice(0, 10) + '.browserpad');
    say('Backed up ' + all.length + (all.length === 1 ? ' note.' : ' notes.'));
  } catch (e) { say('The backup failed: ' + (e && e.message || e)); }
};
$('restore').onclick = () => $('file-restore').click();
$('file-restore').addEventListener('change', async function () {
  const f = this.files[0];
  this.value = '';
  if (!f) return;
  say('Restoring…');
  try {
    const have = new Map((await listDocs()).map((d) => [d.id, d]));
    let added = 0, same = 0;
    for (let d of await unpackBackup(f)) {
      const old = have.get(d.doc.id);
      if (old && old.modified === d.doc.modified) { same++; continue; }
      if (old) d = asCopy(d);      // never overwrite a note that has changed since
      await saveDoc(d.doc, d.pages, [], d.files);
      added++;
    }
    say('Restored ' + added + (added === 1 ? ' note' : ' notes') + (same ? '; ' + same + ' already here.' : '.'));
  } catch (e) { say('The restore failed: ' + (e && e.message || e)); }
  refresh();
});
