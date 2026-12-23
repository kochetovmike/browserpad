import test from 'node:test';
import assert from 'node:assert/strict';
import { asCopy, packBackup, unpackBackup } from '../src/backup.js';

const sample = () => [{
  doc: { id: 'd1', title: 'Заметка ✓', modified: 5, order: ['p1'] },
  pages: [{ key: 'p1', src: 'f1', objs: [{ id: 'o1', t: 'image', img: 'f2' }, { id: 'o2', t: 'rect' }] }],
  files: [{ id: 'f1', doc: 'd1', type: 'application/pdf', data: Uint8Array.of(0, 10, 255).buffer }, { id: 'f2', doc: 'd1', type: 'image/png', data: Uint8Array.of(1, 2).buffer }]
}, { doc: { id: 'd2', title: 'Empty', modified: 6, order: [] }, pages: [], files: [] }];

test('a backup unpacks to what was packed', async () => {
  assert.deepEqual(await unpackBackup(packBackup(sample())), sample());
});

test('other files and cut off backups are refused', async () => {
  await assert.rejects(unpackBackup(new Blob(['%PDF-1.7\n...'])), /not a BrowserPad backup/);
  const b = packBackup(sample());
  await assert.rejects(unpackBackup(b.slice(0, b.size - 1)), /incomplete/);
});

test('a copy gets new ids everywhere', () => {
  const [d] = sample(), c = asCopy(d);
  assert.notEqual(c.doc.id, 'd1');
  assert.ok(c.files.every((f) => f.doc === c.doc.id));
  assert.equal(c.pages[0].src, c.files[0].id);
  assert.equal(c.pages[0].objs[0].img, c.files[1].id);
  assert.notEqual(c.files[0].id, 'f1');
});
