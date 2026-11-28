/* ============================================================
   minimap-capture.mjs — regenerate the map pictures.

   WHY THIS IS A TOOL AND NOT A BUILD STEP
   ---------------------------------------
   The pictures are of the game's own maps: recoloured by the ground-mask rule
   in world.js and lit by each map's own lighting, so the only renderer that
   can produce them is the game itself running in a browser. This script starts
   the receiver that writes the files and prints the snippet to paste into the
   game's console. Run it when a map changes, when the ground rule changes, or
   when a map is added to the roster.

   USAGE
   -----
     node tools/minimap-capture.mjs            # starts the receiver, prints the snippet
     #   ... in a second terminal, serve the game:
     #   python -m http.server 8123 --bind 127.0.0.1
     #   open http://127.0.0.1:8123/ , wait for Ready!, open the console
     #   paste the snippet, wait for `finished: true`

   WHAT IT WRITES (all under assets/maps/)
     minimaps/<id>.webp   1024x1024, straight down, orthographic
     minimaps/<id>.json   the world rect those pixels cover
     previews/<id>.webp   1600x900 vote card render of the same map

   The rect matters: renderToCanvas() and every live overlay on the big map go
   through World.worldToMap(), which fits the picture rect to the canvas, so
   the tank icons land on the pixels of the map they are actually on.
   ============================================================ */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const SNIPPET = String.raw`
(async () => {
  const SAVE = 'http://127.0.0.1:8791/save?kind=';
  const post = (kind, name, blob) => fetch(SAVE + kind + '&name=' + name,
    { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
  const toBlob = async (u) => (await fetch(u)).blob();

  const cap = async (id) => {
    const w = Menu.game.world, g = Menu.game, gameRend = Menu.game.renderer;
    const def = MapVoting.getMaps().find(m => m.id === id);
    const grp = await w.loadGLBModel(def.glb, def.scale);
    grp.updateMatrixWorld(true);

    /* Footprint = the main cluster of visible meshes. Several maps park a stray
       prop hundreds of units away; a Box3 of the whole group drags it in and
       leaves the map a small island in a huge crop. */
    const vol = b => Math.max(0.0001, (b.max.x - b.min.x) * (b.max.y - b.min.y) * (b.max.z - b.min.z));
    const boxes = [];
    grp.traverse(n => {
      if (!n.isMesh || !n.visible) return;
      if (n.userData && (n.userData.isVoid || n.userData.isCollider)) return;
      const b = new THREE.Box3().setFromObject(n);
      if (!b.isEmpty() && isFinite(b.min.x)) boxes.push({ b, v: vol(b) });
    });
    boxes.sort((a, c) => c.v - a.v);
    const fp = boxes.length ? boxes[0].b.clone() : new THREE.Box3().setFromObject(grp);
    for (let pass = 0; pass < 4; pass++) for (const e of boxes) if (e.b.intersectsBox(fp)) fp.union(e.b);
    const size = fp.getSize(new THREE.Vector3());
    const c = fp.getCenter(new THREE.Vector3());

    g._fitWorldToMap(new THREE.Box3().setFromObject(grp), def);
    await new Promise(r => setTimeout(r, 700));       /* ground recolor settles */

    if (!window.__rend) {
      window.__rend = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      window.__rend.setPixelRatio(1);
      window.__rend.outputColorSpace = THREE.SRGBColorSpace;
    }
    const rend = window.__rend;
    rend.toneMapping = gameRend.toneMapping;          /* same look as the game */
    rend.toneMappingExposure = gameRend.toneMappingExposure;

    const sc = w.scene, fog = sc.fog, bg = sc.background;
    sc.fog = null; sc.background = new THREE.Color(0x1d2a1a);
    rend.setClearColor(0x1d2a1a, 1);
    const hideList = sc.children.filter(o => o !== grp && !o.isLight && o.visible);
    hideList.forEach(o => { o.visible = false; });

    /* --- the square minimap the big map draws --- */
    const side = Math.max(size.x, size.z) * 1.02, h = side / 2, S = 1024;
    rend.setSize(S, S, false);
    const cam = new THREE.OrthographicCamera(-h, h, h, -h, 1, 40000);
    cam.position.set(c.x, 6000, c.z); cam.up.set(0, 0, -1); cam.lookAt(c.x, 0, c.z);
    cam.updateProjectionMatrix();
    rend.render(sc, cam);
    const rect = { id, x0: +(c.x - h).toFixed(2), z0: +(c.z - h).toFixed(2), x1: +(c.x + h).toFixed(2), z1: +(c.z + h).toFixed(2) };
    const blob = await toBlob(rend.domElement.toDataURL('image/webp', 0.9));

    /* --- the 16:9 vote card render --- */
    const CW = 1600, CH = 900, SQ = 900;
    const p = new THREE.PerspectiveCamera(40, 1, 1, 40000);
    const R = Math.max(size.x, size.z), d = R * 1.35, elev = 66 * Math.PI / 180;
    p.position.set(c.x, c.y + Math.sin(elev) * d, c.z + Math.cos(elev) * d);
    p.lookAt(c.x, c.y, c.z);
    p.updateProjectionMatrix();
    rend.setSize(SQ, SQ, false);
    rend.render(sc, p);
    const out = document.createElement('canvas'); out.width = CW; out.height = CH;
    const x = out.getContext('2d');
    x.filter = 'blur(26px) brightness(0.5) saturate(0.9)';
    x.drawImage(rend.domElement, 0, 0, CW, CH);
    x.filter = 'none';
    x.drawImage(rend.domElement, (CW - SQ) / 2, 0, SQ, SQ);
    const cardBlob = await toBlob(out.toDataURL('image/webp', 0.9));

    hideList.forEach(o => { o.visible = true; });
    sc.fog = fog; sc.background = bg;

    await post('minimaps', id + '.webp', blob);
    await post('minimaps', id + '.json', new Blob([JSON.stringify(rect)], { type: 'text/plain' }));
    await post('previews', id + '.webp', cardBlob);
    return id + ' ' + Math.round(blob.size / 1024) + 'kb';
  };

  window.__capState = { done: [], busy: null, errors: [], finished: false };
  for (const id of MapVoting.getMaps().map(m => m.id)) {
    window.__capState.busy = id;
    try { window.__capState.done.push(await cap(id)); }
    catch (e) { window.__capState.errors.push(id + ': ' + (e && e.message)); }
  }
  window.__capState.busy = null;
  window.__capState.finished = true;
  console.log('capture finished', window.__capState);
})();
`;

console.log('starting the receiver (writes into assets/maps/minimaps and /previews)...');
const srv = spawn(process.execPath, [join(here, 'minimap-capture-server.mjs')], { stdio: 'inherit' });
const stop = () => { try { srv.kill(); } catch (e) {} process.exit(0); };
process.on('SIGINT', stop);

console.log('\n--- paste this into the game console (http://127.0.0.1:8123/) ---\n');
console.log(SNIPPET);
console.log('--- Ctrl+C here when it prints "capture finished" ---');
