// Backup file: "browserpad-backup 1 <header bytes>\n", a JSON header, then the contents of all files one after another.
//   header: { docs: [{ doc, pages }], files: [{ id, doc, type, name, w, h, size }] }
import { newId } from './model.js';

const MAGIC = 'browserpad-backup 1 ';

// docs: [{ doc, pages, files }]
export function packBackup(docs) {
  const files = docs.flatMap((d) => d.files);
  const header = new TextEncoder().encode(JSON.stringify({
    docs: docs.map(({ doc, pages }) => ({ doc, pages })),
    files: files.map(({ data, ...f }) => ({ ...f, size: data.byteLength }))
  }));
  return new Blob([MAGIC + header.length + '\n', header, ...files.map((f) => f.data)], { type: 'application/octet-stream' });
}

export async function unpackBackup(blob) {
  const first = (await blob.slice(0, 64).text()).split('\n')[0];
  const size = first.startsWith(MAGIC) ? +first.slice(MAGIC.length) : 0;
  if (!(size > 0)) throw new Error('This is not a BrowserPad backup.');
  let at = first.length + 1;
  const header = JSON.parse(await blob.slice(at, at + size).text());
  at += size;
  if (at + header.files.reduce((n, f) => n + f.size, 0) !== blob.size) throw new Error('The backup file is incomplete.');
  const files = [];
  for (const { size: n, ...f } of header.files) { files.push({ ...f, data: await blob.slice(at, at + n).arrayBuffer() }); at += n; }
  return header.docs.map(({ doc, pages }) => ({ doc, pages, files: files.filter((f) => f.doc === doc.id) }));
}

// The same document under new ids, to keep it next to a version that has changed since the backup.
export function asCopy({ doc, pages, files }) {
  const id = newId(), ids = new Map(files.map((f) => [f.id, newId()])), swap = (x) => ids.get(x) || x;
  return {
    doc: { ...doc, id, title: doc.title + ' (backup)' },
    pages: pages.map((p) => ({ ...p, src: p.src === null ? null : swap(p.src), objs: p.objs.map((o) => o.t === 'image' ? { ...o, img: swap(o.img) } : o) })),
    files: files.map((f) => ({ ...f, id: swap(f.id), doc: id }))
  };
}
