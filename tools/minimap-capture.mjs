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
     minimaps/<id>.webp   1024x1024, straight down, orthographic, SHADOWED
     minimaps/<id>.json   the world rect those pixels cover
     previews/<id>.webp   1600x900 vote card render of the same map

   THE PICTURE IS A TOP-DOWN RENDER OF THE REAL MAP, NOT A DIAGRAM
   ---------------------------------------------------------------
   It used to render without a shadow map, so every rock, wall and building
   floated on flat green: from straight above that reads as a hand-drawn
   square, which is exactly what the owner called a "dumb map picture". The
   capture now turns the shadow map on, re-aims the map's own sun at the
   picture rect with a shadow camera sized to it, and stamps the map's void
   (anything the render left pure black, e.g. Dreamland's out-of-bounds apron)
   to one dark grey. The result is the map as it looks from above, with real
   contact shadows, on a neutral grey border instead of black or dark green.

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

  /* THE VOID IS DARK GREY, EVERYWHERE. The minimap panel, the vote card and
     the pictures all use this one value, so a map's out-of-bounds area is the
     same neutral grey whatever the map's own slab colour was. */
  const VOID = [0x2b, 0x30, 0x34];          /* #2b3034 */
  const VOID_HEX = 0x2b3034;

  /* Pure black in the render is never scenery: it is the void plane, the
     out-of-bounds apron, or a hole. Stamping it to the void grey turns all of
     those into the same quiet border instead of a black band (Dreamland) or a
     black ring around the map. Bright shadows sit well above this threshold,
     so contact shadows survive. */
  /* Returns a 2D canvas: a WebGL canvas has no 2D context, so the frame is
     copied out first and the pixels are walked on the copy. */
  const flattenVoid = (src) => {
    const cv = document.createElement('canvas');
    cv.width = src.width; cv.height = src.height;
    const x = cv.getContext('2d');
    x.drawImage(src, 0, 0);
    const im = x.getImageData(0, 0, cv.width, cv.height);
    const d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 22 && d[i + 1] < 22 && d[i + 2] < 22) {
        d[i] = VOID[0]; d[i + 1] = VOID[1]; d[i + 2] = VOID[2];
      }
    }
    x.putImageData(im, 0, 0);
    return cv;
  };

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
    sc.fog = null; sc.background = new THREE.Color(VOID_HEX);
    rend.setClearColor(VOID_HEX, 1);
    const hideList = sc.children.filter(o => o !== grp && !o.isLight && o.visible);
    hideList.forEach(o => { o.visible = false; });

    /* --- REAL SHADOWS, FROM THE MAP'S OWN SUN --------------------------
       Without this the picture is flat colour and the props float. The sun is
       the map's own light, so the picture keeps the map's lighting mood; only
       its shadow camera is re-derived here, because the game sizes that for a
       chase camera while this render needs the whole picture rect in focus.
       castShadow is switched on for every opaque mesh: the alpha-tested
       foliage is left out on purpose (the game skips it too — 33 alpha trees
       in the shadow pass is the one thing that does not fit in a frame). */
    grp.traverse(n => {
      if (!n.isMesh) return;
      const m = n.material;
      n.receiveShadow = true;
      if (!m || !(m.alphaTest > 0 || m.transparent)) n.castShadow = true;
    });
    const sun = w.sunLight;
    if (sun && sun.shadow) {
      const R = Math.max(size.x, size.z) * 0.9 + 8;
      const dir = new THREE.Vector3().subVectors(sun.position, sun.target.position);
      if (!isFinite(dir.x) || dir.lengthSq() < 1) dir.set(1, 2, 0.5);
      dir.normalize();
      /* A PICTURE WANTS A LOWER SUN. The game's sun sits at about 60 degrees so
         a chase camera sees short shadows; from straight above that is no
         shadow at all and the map flattens. The same azimuth is kept (so the
         picture still lights the map the way the map is lit) and the elevation
         is dropped to 46: every wall, rock and building now drops a shadow
         roughly its own height, which is what makes it read as 3D. */
      const ELEV = 46 * Math.PI / 180;
      const az = Math.atan2(dir.z, dir.x);
      dir.set(Math.cos(az) * Math.cos(ELEV), Math.sin(ELEV), Math.sin(az) * Math.cos(ELEV));
      sun.target.position.set(c.x, 0, c.z);
      sun.target.updateMatrixWorld();
      sun.position.copy(sun.target.position).addScaledVector(dir, R * 2.4);
      if (sun.shadow.map) { try { sun.shadow.map.dispose(); } catch (e) {} sun.shadow.map = null; }
      sun.shadow.mapSize.set(2048, 2048);
      const sc2 = sun.shadow.camera;
      sc2.left = -R; sc2.right = R; sc2.top = R; sc2.bottom = -R;
      sc2.near = R * 0.3; sc2.far = R * 5;
      sc2.updateProjectionMatrix();
      sun.shadow.bias = -0.0008;
      sun.shadow.normalBias = Math.max(0.08, R * 0.002);
    }
    /* SHADOWS NEED SOMETHING TO CONTRAST WITH. Every map fills its shade with
       a hemisphere light and two fill lights aimed at making a chase view
       look soft; from straight above that ambient is most of what is left, so
       shadows came out as a faint tint and the picture stayed flat. The
       ambient side is pulled down and the sun pushed up for the capture only
       (the intensities are put back below), which is the same map with
       readable structure instead of a paler copy of the palette. */
    const amb = [w.hemiLight, w.fillLight, w.rimLight];
    const ambWas = amb.map(l => (l ? l.intensity : 0));
    amb.forEach(l => { if (l) l.intensity *= 0.5; });
    if (sun) sun.intensity *= 1.15;
    rend.shadowMap.enabled = true;
    rend.shadowMap.type = THREE.PCFSoftShadowMap;
    rend.shadowMap.autoUpdate = true;
    rend.shadowMap.needsUpdate = true;

    /* --- WHAT THE PICTURE IS A PICTURE OF: THE FLOOR -------------------
       The footprint above is the model's outer extent, and several maps are a
       battlefield sitting on a decorative base plate whose rim is a third of
       the width. Rendering that made the panel a framed poster: pale apron,
       small map in the middle. World marks the meshes its ground rule
       recoloured (userData.tkGround), so the picture is cropped to the floor
       the players actually drive on, which is both more of the map per pixel
       and no dead apron around it.

       The mark is only trusted when the floor is most of the model: a map whose
       mask happens to cover one plaza would otherwise crop the whole map away
       and show a close-up of a square. Maps with no masked floor (Town paints
       its roads) keep the footprint they always had. */
    const gBox = new THREE.Box3();
    let gN = 0;
    grp.traverse(n => {
      if (!n.isMesh || !n.visible || !n.userData || !n.userData.tkGround) return;
      gBox.union(new THREE.Box3().setFromObject(n));
      gN++;
    });
    let viewC = c, viewSize = size;
    if (gN > 0 && !gBox.isEmpty()) {
      const gs = gBox.getSize(new THREE.Vector3());
      if (Math.max(gs.x, gs.z) >= Math.max(size.x, size.z) * 0.6) {
        viewC = gBox.getCenter(new THREE.Vector3());
        viewSize = gs;
      }
    }

    /* --- PASS 1: FIND THE MAP IN THE FRAME ---------------------------
       A footprint is a bounding box, and a bounding box lies: Dreamland's
       floor mesh reaches past everything you can see, so its crop left the map
       as an island in three quarters of empty grey. So the footprint is only
       the search area. It is rendered small, the void grey is scanned out of
       the pixels, and whatever is left is the rectangle the map actually
       occupies. Pass 2 frames that. */
    const SCAN = 384;
    const wideSide = Math.max(size.x, size.z) * 1.02, wh = wideSide / 2;
    rend.setSize(SCAN, SCAN, false);
    const wcam = new THREE.OrthographicCamera(-wh, wh, wh, -wh, 1, 40000);
    wcam.position.set(c.x, 6000, c.z); wcam.up.set(0, 0, -1); wcam.lookAt(c.x, 0, c.z);
    wcam.updateProjectionMatrix();
    rend.render(sc, wcam);
    const scanCv = document.createElement('canvas');
    scanCv.width = scanCv.height = SCAN;
    const sctx = scanCv.getContext('2d');
    sctx.drawImage(rend.domElement, 0, 0);
    const sd = sctx.getImageData(0, 0, SCAN, SCAN).data;
    const isVoid = (r, g, b) => Math.abs(r - VOID[0]) < 14 && Math.abs(g - VOID[1]) < 14 && Math.abs(b - VOID[2]) < 14;
    let bx0 = SCAN, by0 = SCAN, bx1 = -1, by1 = -1;
    for (let py = 0; py < SCAN; py++) {
      for (let px = 0; px < SCAN; px++) {
        const i = (py * SCAN + px) * 4;
        if (isVoid(sd[i], sd[i + 1], sd[i + 2])) continue;
        if (px < bx0) bx0 = px; if (px > bx1) bx1 = px;
        if (py < by0) by0 = py; if (py > by1) by1 = py;
      }
    }
    /* A map that renders nothing (or an all-void frame) keeps the crop it had. */
    if (bx1 > bx0 && by1 > by0) {
      const toW = (v) => -wh + (v / SCAN) * wideSide;
      let wx0 = c.x + toW(bx0), wx1 = c.x + toW(bx1 + 1);
      let wz0 = c.z + toW(by0), wz1 = c.z + toW(by1 + 1);
      const sq = Math.max(wx1 - wx0, wz1 - wz0) * 1.02;
      const mx = (wx0 + wx1) / 2, mz = (wz0 + wz1) / 2;
      /* TIGHTEN, NEVER WIDEN. The scan runs over the whole footprint, so on a
         map that already has a good floor crop it would happily drag the
         decorative apron back in; the crop in hand is the ceiling. The floor
         is there so a one-pixel lock (a stray prop) cannot zoom the picture
         into a corner of the map. */
      const cur = Math.max(viewSize.x, viewSize.z);
      const take = Math.min(sq, cur);
      if (take >= Math.max(size.x, size.z) * 0.2) {
        viewC = new THREE.Vector3(mx, c.y, mz);
        viewSize = new THREE.Vector3(take, size.y, take);
      }
    }

    /* --- PASS 2: THE SQUARE MINIMAP THE BIG MAP DRAWS --- */
    const side = Math.max(viewSize.x, viewSize.z), h = side / 2, S = 1024;
    rend.setSize(S, S, false);
    const cam = new THREE.OrthographicCamera(-h, h, h, -h, 1, 40000);
    cam.position.set(viewC.x, 6000, viewC.z); cam.up.set(0, 0, -1); cam.lookAt(viewC.x, 0, viewC.z);
    cam.updateProjectionMatrix();
    rend.render(sc, cam);
    const flat = flattenVoid(rend.domElement);
    const rect = { id, x0: +(viewC.x - h).toFixed(2), z0: +(viewC.z - h).toFixed(2), x1: +(viewC.x + h).toFixed(2), z1: +(viewC.z + h).toFixed(2) };
    const blob = await toBlob(flat.toDataURL('image/webp', 0.9));

    /* --- the 16:9 vote card render --- */
    const CW = 1600, CH = 900, SQ = 900;
    const p = new THREE.PerspectiveCamera(40, 1, 1, 40000);
    const R = Math.max(size.x, size.z), d = R * 1.35, elev = 66 * Math.PI / 180;
    p.position.set(c.x, c.y + Math.sin(elev) * d, c.z + Math.cos(elev) * d);
    p.lookAt(c.x, c.y, c.z);
    p.updateProjectionMatrix();
    rend.setSize(SQ, SQ, false);
    rend.render(sc, p);
    const sq = flattenVoid(rend.domElement);
    const out = document.createElement('canvas'); out.width = CW; out.height = CH;
    const x = out.getContext('2d');
    x.filter = 'blur(26px) brightness(0.5) saturate(0.9)';
    x.drawImage(sq, 0, 0, CW, CH);
    x.filter = 'none';
    x.drawImage(sq, (CW - SQ) / 2, 0, SQ, SQ);
    const cardBlob = await toBlob(out.toDataURL('image/webp', 0.9));

    hideList.forEach(o => { o.visible = true; });
    sc.fog = fog; sc.background = bg;
    amb.forEach((l, i) => { if (l) l.intensity = ambWas[i]; });
    if (sun) sun.intensity /= 1.15;

    await post('minimaps', id + '.webp', blob);
    await post('minimaps', id + '.json', new Blob([JSON.stringify(rect)], { type: 'text/plain' }));
    await post('previews', id + '.webp', cardBlob);
    return id + ' ' + Math.round(blob.size / 1024) + 'kb';
  };

  window.__capState = { done: [], busy: null, errors: [], finished: false };
  /* window.__capIds re-captures a subset while tuning one map, e.g.
     window.__capIds = ['kaukaz'] before evaluating the snippet. */
  for (const id of (window.__capIds || MapVoting.getMaps().map(m => m.id))) {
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
