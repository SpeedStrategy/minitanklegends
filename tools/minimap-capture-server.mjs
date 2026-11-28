/* ============================================================
   minimap-capture-server.mjs — the receiving end of the map picture capture.

   The map pictures are rendered by the GAME (it is the only thing that knows
   how a map looks after the ground rule recolours it and after its own
   lighting is applied), and a page cannot write files. So the page POSTs each
   finished WebP here and this process writes it into the project:

      POST /save?kind=minimaps&name=kaukaz.webp   (binary body)
      POST /save?kind=previews&name=kaukaz.webp
      GET  /health

   Run it with `node tools/minimap-capture-server.mjs` while capturing, then
   stop it. Nothing in the game talks to it; it is a build-time tool.

   Usage of the whole capture is documented in tools/minimap-capture.mjs.
   ============================================================ */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(join(dirname(fileURLToPath(import.meta.url)), '..'));
const ALLOWED = new Set(['minimaps', 'previews']);
const PORT = Number(process.env.MAP_CAP_PORT || 8791);

const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
};

const server = createServer((req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (url.pathname !== '/save' || req.method !== 'POST') {
    res.writeHead(404); res.end('no'); return;
  }
  const kind = String(url.searchParams.get('kind') || 'minimaps');
  const name = String(url.searchParams.get('name') || '').replace(/[^a-z0-9._-]/gi, '');
  if (!ALLOWED.has(kind) || !/\.(webp|json)$/i.test(name)) {
    res.writeHead(400); res.end('bad kind/name'); return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const buf = Buffer.concat(chunks);
    if (!buf.length) { res.writeHead(400); res.end('empty'); return; }
    const dir = join(ROOT, 'assets', 'maps', kind);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, name), buf);
      console.log('saved assets/maps/' + kind + '/' + name, buf.length, 'bytes');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: buf.length }));
    } catch (e) {
      console.error('save failed', e);
      res.writeHead(500); res.end(String(e && e.message));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('map picture receiver on http://127.0.0.1:' + PORT + ' (writes into ' + ROOT + ')');
});
