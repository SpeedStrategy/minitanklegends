#!/usr/bin/env node
/* ============================================================================
   BUILD offline-manifest.json

   Settings -> Other -> "Download offline pack" reads this file and fetches
   every URL in it into Cache Storage, and js/sw.js then serves those files when
   the network is gone. js/offline-pack.js has always named this generator, but
   it did not exist in the tree, and neither did the manifest itself — so the
   button read a 404, reported "Could not read the file list (HTTP 404)" and
   could never work. A STALE manifest is just as bad offline: the cached
   index.html names scripts that the pack never stored, the boot module dies on
   the missing file, and the page sits on "Initializing...". Run this before
   every deploy that changes the file list.

     node tools/build-offline-manifest.js [--check]

   --check  verify the file exists and matches the tree; exit 1 when stale.

   WHAT GOES IN: exactly what the deployed page can ask for — the page itself,
   the manifest, every js/ css/ vendor/ asset file, the maps, models, sounds and
   art, plus the two JSON tables the shop reads. WHAT DOES NOT: the build and
   deploy tooling (tools/, scripts/, server/, worker/, functions/, cf-dist/,
   dev/), documentation, node_modules, .git, Blender sources, and anything over
   the 25 MiB Pages file limit (the CDN refuses those, so a pack cannot hold
   them).
   ============================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'offline-manifest.json');
const MAX_BYTES = 25 * 1024 * 1024;

/* Directories that are never part of the deployed page. */
const SKIP_DIRS = new Set([
  '.git', '.github', '.claude', '.freebuff', '.vscode',
  'node_modules', 'cf-dist', 'dev', 'tools', 'scripts', 'server', 'worker',
  'functions', 'clan-api-worker', 'docs', 'prototypes', 'test', 'archive',
  'MTL_project_TS', 'out-tests'
]);
/* Files that exist in the tree but are not requested by the page. */
const SKIP_FILES = new Set([
  'offline-manifest.json', 'package.json', 'package-lock.json', 'wrangler.toml',
  '_headers', '_routes.json', 'schema.sql', 'README.md', 'CLAUDE.md', 'AGENTS.md',
  'bugs.md', 'vite.config.js', 'server.js', '.gitignore'
]);
/* NOTE: .mjs is NOT skipped — vendor/nakama/nakama-js.esm.mjs is a module the
   page imports, and a pack without it cannot boot offline. */
const SKIP_EXT = new Set(['.blend', '.blend1', '.zip', '.log', '.md', '.pack', '.ps1', '.cjs']);

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') && e.name !== '.well-known') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(p, out);
      continue;
    }
    if (SKIP_FILES.has(e.name)) continue;
    if (SKIP_EXT.has(path.extname(e.name).toLowerCase())) continue;
    /* A source backup is never requested by the page, is never safe to serve
       (a stale copy of a game script next to the real one invites confusion),
       and used to ride along in the pack as js/game.js.bak.console-applied. */
    if (e.name.indexOf('.bak') !== -1) continue;
    let st;
    try { st = fs.statSync(p); } catch (err) { continue; }
    if (st.size > MAX_BYTES) continue;
    out.push({ url: path.relative(ROOT, p).split(path.sep).join('/'), size: st.size });
  }
  return out;
}

const files = walk(ROOT, []).sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
const bytes = files.reduce((n, f) => n + f.size, 0);
const manifest = { schema: 1, generated: new Date().toISOString(), count: files.length, bytes, files };

if (process.argv.includes('--check')) {
  let cur = null;
  try { cur = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { cur = null; }
  if (!cur) { console.error('offline-manifest.json is missing — run: node tools/build-offline-manifest.js'); process.exit(1); }
  const have = new Map((cur.files || []).map(f => [f.url, f.size]));
  const missing = files.filter(f => have.get(f.url) !== f.size);
  const extra = [...have.keys()].filter(u => !files.some(f => f.url === u));
  if (missing.length || extra.length) {
    console.error('offline-manifest.json is STALE: ' + missing.length + ' changed/new, ' + extra.length + ' gone');
    for (const m of missing.slice(0, 8)) console.error('  + ' + m.url);
    for (const x of extra.slice(0, 8)) console.error('  - ' + x);
    process.exit(1);
  }
  console.log('offline-manifest OK — ' + cur.count + ' files, ' + (cur.bytes / 1048576).toFixed(1) + ' MB');
  process.exit(0);
}

fs.writeFileSync(OUT, JSON.stringify(manifest));
console.log('offline-manifest.json — ' + manifest.count + ' files, ' + (bytes / 1048576).toFixed(1) + ' MB');
