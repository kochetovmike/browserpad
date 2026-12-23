import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');

test('the service worker precaches exactly the files of the app', () => {
  const listed = read('sw.js').match(/PRECACHE = \[([^\]]*)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const files = ['src', 'vendor', 'icons'].flatMap((d) => readdirSync(new URL(d + '/', root)).map((f) => d + '/' + f)).filter((f) => f !== 'icons/icon-maskable.svg');
  assert.deepEqual(listed.sort(), ['./', 'style.css', 'manifest.webmanifest', ...files].sort());
});

test('the deploy workflow can stamp the version', () => {
  assert.match(read('sw.js'), /^const VERSION = 'dev';$/m);
  assert.match(read('.github/workflows/deploy.yml'), /const VERSION = 'dev'/);
});
