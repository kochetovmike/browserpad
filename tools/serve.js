// Development server: http://localhost:8000/browserpad/ (same subfolder as on GitHub Pages).
//   node tools/serve.js [port] [folder]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = +process.argv[2] || 8000;
const root = process.argv[3] ? resolve(process.argv[3]) : fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!path.startsWith('/browserpad/')) { res.writeHead(302, { Location: '/browserpad/' }).end(); return; }
  let file = normalize(join(root, path.slice('/browserpad'.length)));
  if (path.endsWith('/')) file = join(file, 'index.html');
  try {
    if (!file.startsWith(root + sep)) throw new Error('outside');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(data);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, 'localhost', () => console.log('http://localhost:' + port + '/browserpad/'));
