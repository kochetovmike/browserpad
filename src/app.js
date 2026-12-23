// Entry point. Addresses: #/doc/<id> = editor, #/new = new note (app shortcut), anything else = start page.
import { closeDoc, openDoc, openId, saveNow } from './editor.js';
import { applyTheme, homeError, importPdfs, newNote, refresh } from './library.js';
import { startPwa } from './pwa.js';

const $ = (id) => document.getElementById(id);
const address = (id) => '#/doc/' + encodeURIComponent(id);

let fresh = null;                  // the new note that is about to be opened
let queue = Promise.resolve();
const route = () => { queue = queue.then(go).catch((e) => console.error(e)); return queue; };

async function go() {
  if (location.hash === '#/new') { fresh = newNote(); history.replaceState(null, '', address(fresh.doc.id)); }
  const m = /^#\/doc\/(.+)$/.exec(location.hash), id = m && decodeURIComponent(m[1]);
  if (id && id === openId()) return;
  if (openId() && !await closeDoc()) { history.pushState(null, '', address(openId())); return; }
  if (id) {
    try {
      homeError('');
      await openDoc(id, fresh && fresh.doc.id === id ? fresh : null);
      return;
    } catch (e) {
      history.replaceState(null, '', './');
      await refresh();
      homeError(e && e.message || String(e));
      return;
    } finally { fresh = null; }
  }
  await refresh();
  const target = /^#[\w-]+$/.test(location.hash) && document.querySelector(location.hash);
  if (target) target.scrollIntoView();
}
window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);

function openNew() { fresh = newNote(); location.hash = address(fresh.doc.id); }
async function openFiles(files) {
  const id = await importPdfs(Array.from(files));
  if (id) location.hash = address(id); else refresh();
}
$('new-note').onclick = openNew;
$('open-pdf').onclick = () => $('file-open').click();
$('file-open').addEventListener('change', function () { const f = Array.from(this.files); this.value = ''; openFiles(f); });
$('home').onclick = () => { location.hash = '#notes'; };

const zone = $('drop-zone'), library = $('library');
const hasFiles = (e) => Array.from(e.dataTransfer.types || []).includes('Files');
library.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); zone.classList.add('over'); } });
library.addEventListener('dragleave', (e) => { if (!library.contains(e.relatedTarget)) zone.classList.remove('over'); });
library.addEventListener('drop', (e) => { if (hasFiles(e)) { e.preventDefault(); zone.classList.remove('over'); openFiles(e.dataTransfer.files); } });

// PDFs opened with the installed app from the file manager (file_handlers in the manifest).
if ('launchQueue' in window) {
  launchQueue.setConsumer(async (launch) => {
    if (launch.files && launch.files.length) openFiles(await Promise.all(launch.files.map((h) => h.getFile())));
  });
}

applyTheme();
startPwa(saveNow);
route();
