/* ============================================================
   hud-backdrop-capture.mjs — the battlefield picture behind the HUD editor.

   Settings > Controls > HUD LAYOUT lays the real battle widgets over a picture
   of a real battlefield. This tool makes that picture: it starts a bot battle,
   flies a camera down onto the bots from behind and above, and keeps the
   cleanest frame out of a couple of dozen candidates.

   WHY THE GAME HAS TO TAKE IT
   ---------------------------
   The picture is a render of a real map with real tanks on it, lit by the map's
   own sun, after the ground rule recolours the floor. Only the game can draw
   that. A page cannot write files either, so this process receives the finished
   WebP and writes it into the project.

   HOW THE FRAME IS CHOSEN (what "clean" means here)
   ------------------------------------------------
   Every candidate is rejected unless:
     - the bot the camera is aimed at is actually in view and not behind a wall
       (a ray from the camera to the tank must not be blocked),
     - no wall fills the view (a fan of rays through the frame must not hit
       something within 18 units of the lens - that is the "camera staring at a
       wall" case the owner called out),
     - the pixels are a battlefield: mid brightness, real contrast, some colour.
   The survivors are ranked by contrast and how much ground the frame shows, so
   the winner is a lived-in view of the map with tanks in it, not a flat patch
   of lawn or a close-up of a rock.

   No HUD appears in the picture because it is rendered by a PRIVATE renderer
   and camera into an offscreen canvas: the DOM overlay (#hud) is not part of a
   WebGL render at all, so every button is absent by construction.

   USAGE
   -----
     node tools/hud-backdrop-capture.mjs        # starts the receiver, prints the snippet
     #   in another terminal:  python -m http.server 8123 --bind 127.0.0.1
     #   open http://127.0.0.1:8123/ , wait for Ready!, paste the snippet
     #   (or evaluate it in the browser devtools console)
   Writes assets/ui/hud-layout-bg.webp (1600x900).
   ============================================================ */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(join(dirname(fileURLToPath(import.meta.url)), '..'));
const PORT = Number(process.env.HUD_CAP_PORT || 8793);

const SNIPPET = String.raw`
(async () => {
  const SAVE = 'http://127.0.0.1:` + PORT + String.raw`/save?name=hud-layout-bg.webp';
  const log = (...a) => console.log('[hud-bg]', ...a);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const g = window.Menu && Menu.game;
  if (!g || !g.world) { log('no game'); return { ok: false, why: 'no game' }; }

  /* ---------- 1. a real battle, on a real map, with bots in it ----------
     The map matters: without a voted map startSingleplayer() builds the test
     platform, whose floor is a grey grid with no scenery (and, in that test
     arena, bots fall straight through it). A real roster map gives a real
     battlefield - and a bot standing on it. */
  const grounded = (t) => t && t.isBot && t.alive && !t.dying &&
    t.root && t.root.position && t.root.position.y > -2;
  const liveBots = () => (g.tanks || []).filter(grounded);

  if (!g.localTank || liveBots().length < 2) {
    let picked = null;
    try {
      /* MapVoting is a bare global (a top-level const), NOT window.MapVoting:
         testing window.MapVoting silently skipped the map and rendered the
         grey test platform instead. */
      const maps = (typeof MapVoting !== 'undefined' && MapVoting.getMaps) ? MapVoting.getMaps() : [];
      picked = maps.find(m => m && m.id === 'kaukaz') || maps.find(m => m && m.glb) || null;
      if (picked && g.setVotedMap) g.setVotedMap(picked);
      log('map:', picked ? picked.id : '(default)');
    } catch (e) { log('map pick failed', e && e.message); }
    log('starting a battle');
    try { Menu.game.startSingleplayer(); } catch (e) { log('start failed', e && e.message); }
    for (let i = 0; i < 80 && liveBots().length < 2; i++) await sleep(500);
  }
  if (liveBots().length < 2) { log('no standing bots - abort'); return { ok: false, why: 'no bots' }; }
  log('bots on the field:', liveBots().length);
  await sleep(5000);                       /* let them leave the spawn cluster */

  /* ---------- 2. a private renderer + camera (the HUD cannot appear) ---------- */
  const W = 1600, H = 900;
  if (!window.__hudBgRend) {
    window.__hudBgRend = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    window.__hudBgRend.setPixelRatio(1);
    window.__hudBgRend.outputColorSpace = THREE.SRGBColorSpace;
  }
  const rend = window.__hudBgRend;
  rend.setSize(W, H, false);
  try {
    rend.toneMapping = g.renderer.toneMapping;
    rend.toneMappingExposure = g.renderer.toneMappingExposure;
  } catch (e) {}

  const sc = g.world.scene;
  const cam = new THREE.PerspectiveCamera(55, W / H, 0.5, 6000);
  const ray = new THREE.Raycaster();

  const posOf = (t) => {
    const p = t.pos || (t.body && t.body.translation && t.body.translation()) || (t.root && t.root.position);
    return new THREE.Vector3(p.x, p.y, p.z);
  };
  const headingOf = (t) => {
    if (typeof t.heading === 'number') return t.heading;
    if (t.root) return t.root.rotation.y;
    return 0;
  };

  /* Meshes we may hit when we ask "is the view blocked". Tanks are left out:
     a hull right under the lens is not scenery, and counting it would reject
     perfectly good frames that happen to look over the tank's own turret. */
  const tankRoots = new Set((g.tanks || []).map(t => t.root).filter(Boolean));
  const underTank = (n) => {
    let p = n;
    while (p) { if (tankRoots.has(p)) return true; p = p.parent; }
    return false;
  };
  const blockers = [];
  sc.traverse(n => {
    if (!n.isMesh || !n.visible) return;
    if (n.userData && (n.userData.isVoid || n.userData.isShell || n.userData.isBillboard)) return;
    if (underTank(n)) return;
    blockers.push(n);
  });
  const hits = (from, dir, far) => {
    ray.set(from, dir.clone().normalize());
    ray.far = far;
    const h = ray.intersectObjects(blockers, false);
    return h.length ? h[0].distance : Infinity;
  };

  /* ---------- 3. score one candidate ---------- */
  const stats = (canvas) => {
    const cv = document.createElement('canvas');
    cv.width = 96; cv.height = 54;
    const x = cv.getContext('2d');
    x.drawImage(canvas, 0, 0, 96, 54);
    const d = x.getImageData(0, 0, 96, 54).data;
    let sum = 0, sum2 = 0, chroma = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += l; sum2 += l * l;
      chroma += Math.abs(d[i] - d[i + 1]) + Math.abs(d[i + 1] - d[i + 2]);
      n++;
    }
    const mean = sum / n;
    const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    return { mean, sd, chroma: chroma / n };
  };

  /* ---------- dress the scene for the photograph ----------
     Two things ruin a frame for reasons that have nothing to do with the
     camera angle:
       - the void past a map's edge renders BLACK, because the game's own
         top-down camera never looks at it. The sky is pale blue and the fog is
         taken off for the shot, so the far terrain is there instead of a black
         band;
       - enemies outside the player's fog are drawn in the X-RAY stripe layer,
         which is right in a battle and noise in a picture. That layer is hidden
         and every hull shown solid while the camera is down.
     All of it is put back before this function returns. */
  const scBg = sc.background, scFog = sc.fog;
  const sky = new THREE.Color(0xa9d6ef);
  let xrayGroup = null;
  sc.children.forEach(c => { if (c.name && /xray/i.test(c.name)) xrayGroup = c; });
  const xrayWas = xrayGroup ? xrayGroup.visible : null;
  if (xrayGroup) xrayGroup.visible = false;
  const visWas = [];
  (g.tanks || []).forEach(t => {
    if (!t.root) return;
    visWas.push([t.root, t.root.visible]);
    t.root.visible = true;
  });
  /* Per-tank see-through layers (the x-ray shell and the damage ghost) and the
     world-space markers (floating "Ricochet!" sprites, range/aim lines) are
     battle feedback, not scenery: a ghosted hull reads as a rendering bug on a
     still picture. Hidden for the shot, restored afterwards. */
  ['_xray', '_hpGhost'].forEach(k => {
    (g.tanks || []).forEach(t => {
      const o = t[k];
      if (o && typeof o.visible === 'boolean') { visWas.push([o, o.visible]); o.visible = false; }
    });
  });
  sc.traverse(n => {
    if (n.isSprite || n.isLine || n.isLineLoop) { visWas.push([n, n.visible]); n.visible = false; }
  });
  sc.background = sky;
  sc.fog = null;
  const restoreScene = () => {
    sc.background = scBg;
    sc.fog = scFog;
    if (xrayGroup) xrayGroup.visible = xrayWas;
    visWas.forEach(pair => { pair[0].visible = pair[1]; });
  };

  let best = null;
  const tried = [];
  const bots = liveBots();
  /* lateral offsets, tried in order; they are also what makes each round a
     different composition of the same fight */
  const angles = [0, 0.7, -0.7, 1.3, -1.3];
  let attempt = 0;
  /* Every camera looks ACROSS the map (set up outside the bot, aimed past it
     toward the map centre), so the far half of the frame is scenery rather
     than the empty void past the edge. */
  const centre = new THREE.Vector3(0, 0, 0);

  outer:
  for (let round = 0; round < 4; round++) {
    for (const a of angles) {
      if (attempt >= 24) break outer;
      const leg = attempt;
      const b = bots[attempt % bots.length];
      attempt++;
      if (!b) continue;
      const p = posOf(b);
      const toC = new THREE.Vector3(centre.x - p.x, 0, centre.z - p.z);
      if (toC.lengthSq() < 1) toC.set(0, 0, -1);
      toC.normalize();
      const side = new THREE.Vector3(-toC.z, 0, toC.x);
      const backDist = 22 + (leg % 3) * 6;
      const upDist = 30 + (leg % 2) * 5;
      const camPos = new THREE.Vector3(
        p.x - toC.x * backDist + side.x * a * 12,
        p.y + upDist,
        p.z - toC.z * backDist + side.z * a * 12
      );
      const look = new THREE.Vector3(p.x + toC.x * 7, p.y + 1.5, p.z + toC.z * 7);
      cam.position.copy(camPos);
      cam.lookAt(look);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();

      /* the tank must be in frame */
      const ndc = new THREE.Vector3(p.x, p.y + 1.2, p.z).project(cam);
      if (Math.abs(ndc.x) > 0.8 || Math.abs(ndc.y) > 0.75) continue;

      /* and the lens must not be looking into a wall */
      const toTank = look.clone().sub(camPos);
      const dTank = toTank.length();
      if (hits(camPos, toTank, dTank * 0.95) < dTank * 0.9) continue;

      let wall = 0, ground = 0, samples = 0;
      for (let gx = -1; gx <= 1; gx++) {
        for (let gy = -1; gy <= 1; gy++) {
          const target = new THREE.Vector3(gx * 0.6, gy * 0.5, 0.5).unproject(cam);
          const dir = target.sub(camPos);
          const far = dir.length() * 4;
          const dist = hits(camPos, dir, far);
          samples++;
          if (dist < 18) wall++;
          if (dist < 140) ground++;
        }
      }
      const wallFrac = wall / samples;
      const groundFrac = ground / samples;
      if (wallFrac > 0.28) continue;

      rend.render(sc, cam);
      const s = stats(rend.domElement);
      if (s.mean < 46 || s.mean > 196 || s.sd < 14) continue;

      const score = s.sd + groundFrac * 26 - wallFrac * 70 + Math.min(20, s.chroma * 0.6);
      tried.push({ score: +score.toFixed(1), mean: +s.mean.toFixed(1), sd: +s.sd.toFixed(1), wallFrac: +wallFrac.toFixed(2), groundFrac: +groundFrac.toFixed(2) });
      if (!best || score > best.score) {
        best = { score, url: rend.domElement.toDataURL('image/webp', 0.92) };
        log('new best', score.toFixed(1), 'sd', s.sd.toFixed(1), 'wall', wallFrac.toFixed(2), 'ground', groundFrac.toFixed(2));
      }
    }
    if (best) break;                        /* first clean frame is enough */
  }

  restoreScene();
  if (!best) { log('no clean frame found', tried); return { ok: false, why: 'no frame', tried }; }

  const blob = await (await fetch(best.url)).blob();
  const res = await fetch(SAVE, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
  const out = await res.json().catch(() => ({}));
  log('saved', out, 'score', best.score.toFixed(1));
  return { ok: true, bytes: out.bytes, score: +best.score.toFixed(1), tried };
})();
`;

console.log('HUD backdrop receiver on http://127.0.0.1:' + PORT + ' -> assets/ui/hud-layout-bg.webp');
const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); return; }
  /* The snippet is served here too, so the game page can run it without a
     copy/paste: eval(await (await fetch('http://127.0.0.1:8793/snippet')).text())
     That is also how an agent drives the capture through the browser. */
  if (url.pathname === '/snippet') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(SNIPPET);
    return;
  }
  if (url.pathname !== '/save' || req.method !== 'POST') { res.writeHead(404); res.end('no'); return; }
  const name = String(url.searchParams.get('name') || '').replace(/[^a-z0-9._-]/gi, '');
  if (!/\.webp$/i.test(name)) { res.writeHead(400); res.end('bad name'); return; }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const buf = Buffer.concat(chunks);
    if (!buf.length) { res.writeHead(400); res.end('empty'); return; }
    const dir = join(ROOT, 'assets', 'ui');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), buf);
    console.log('saved assets/ui/' + name, buf.length, 'bytes');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, bytes: buf.length }));
  });
});
server.listen(PORT, '127.0.0.1', () => {});

console.log('\n--- paste this into the game console (a battle will start by itself) ---\n');
console.log(SNIPPET);
console.log('--- Ctrl+C here when it prints "saved" ---');
