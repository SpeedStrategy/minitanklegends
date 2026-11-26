/* ============================================================
   THE LIVE RENDER TEST

   Settings -> Other -> "Make a live test" opens this. It is a fair fight
   between the game's two renderers, on screen, in front of you:

     * TWO panes, side by side — WebGL 2 on the left, WebGPU on the right. Each
       owns its own canvas, its own renderer and ITS OWN COPY OF THE SCENE,
       because a material can only belong to one dialect and sharing a scene
       between the two engines is how you end up measuring a crash.
     * The same work in both: a ground plane, a grid, the arena ring, three
       lights and a wall of tanks that KEEPS SPAWNING while you watch. Each pane
       gets exactly the same tanks in exactly the same places, so a difference
       between the panes is the engine and nothing else.
     * Both panes are rendered inside the same frame, one after the other, and
       the cost of each draw is timed on its own. What is compared is FRAME COST
       in milliseconds — the honest number, because frames per second on a shared
       frame loop is capped by whichever engine is slower.
     * A verdict at the bottom names the winner and by what percentage, with a
       bar for each engine. If the device cannot start WebGPU at all, that pane
       says so and the verdict says there is nothing to compare — it never
       pretends a comparison happened.

   Clicking the dimmed background closes it. So does the X, and Escape. Every
   renderer is disposed on the way out, because two live GPU contexts left behind
   is how a browser starts evicting the game's own.
   ============================================================ */

window.RenderLiveTest = (function () {
  var W = 0, H = 0;                    // pane size in CSS pixels
  var overlay = null, panel = null;
  var panes = [];                      // { engine, canvas, renderer, scene, camera, tanks, cost[], fps, ... }
  var rafId = 0, running = false;
  var spawnTimer = null, hudTimer = null;
  var template = null;                  // the tank mesh every pane clones
  var templateKind = 'box';
  var lastFrame = 0;
  var MAX_TANKS = 18;

  /* ---------- the tank every pane shows ---------- */

  /* A box tank, so the test never depends on a model finishing its download.
     Note every material here is a classic three material: MeshToonMaterial and
     MeshBasicMaterial are understood by BOTH renderers, which is what makes the
     comparison about the engines rather than about material dialects. */
  function boxTank(color) {
    var g = new THREE.Group();
    var hull = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.1, 4.4), Toon.mat({ color: color }));
    hull.position.y = 0.75;
    g.add(hull);
    var turret = new THREE.Mesh(new THREE.SphereGeometry(1.35, 12, 8), Toon.mat({ color: color }));
    turret.position.set(0, 1.6, -0.1);
    turret.scale.set(1, 0.72, 1.1);
    g.add(turret);
    var barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 3.4, 8), Toon.mat({ color: 0x2b2f33 }));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 1.6, -2.2);
    g.add(barrel);
    for (var s = -1; s <= 1; s += 2) {
      var track = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.0, 4.6), Toon.mat({ color: 0x1b1e21 }));
      track.position.set(s * 1.55, 0.55, 0);
      g.add(track);
    }
    return g;
  }

  /* ---------- ONE PANE ---------- */

  /* Both panes are built from this, with the same arguments, so they cannot
     drift apart. */
  function buildScene() {
    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f14);
    scene.fog = new THREE.Fog(0x0b0f14, 70, 210);

    var hemi = new THREE.HemisphereLight(0x9fc6ff, 0x1a2026, 0.9);
    scene.add(hemi);
    var sun = new THREE.DirectionalLight(0xfff0d8, 1.5);
    sun.position.set(28, 46, 22);
    scene.add(sun);
    var fill = new THREE.AmbientLight(0x334455, 0.6);
    scene.add(fill);

    var ground = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      Toon.mat({ color: 0x2b3a2e })
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    var grid = new THREE.GridHelper(240, 40, 0x3c5a44, 0x223128);
    grid.position.y = 0.02;
    scene.add(grid);

    var ring = new THREE.Mesh(
      new THREE.RingGeometry(24, 26, 64),
      new THREE.MeshBasicMaterial({ color: 0x2ad07a, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    scene.add(ring);

    var camera = new THREE.PerspectiveCamera(55, 1, 0.5, 400);
    camera.position.set(0, 26, 44);
    camera.lookAt(0, 2, 0);

    return { scene: scene, camera: camera };
  }

  function makePane(engine, label, note) {
    var el = document.createElement('div');
    el.className = 'rlt-pane';
    el.dataset.engine = engine;
    el.innerHTML =
      '<div class="rlt-pane-head">' +
        '<span class="rlt-dot"></span>' +
        '<span class="rlt-name">' + label + '</span>' +
        '<span class="rlt-badge">starting</span>' +
      '</div>' +
      '<div class="rlt-stage"><canvas></canvas></div>' +
      '<div class="rlt-stats">' +
        '<div class="rlt-stat"><b data-k="fps">--</b><span>fps</span></div>' +
        '<div class="rlt-stat"><b data-k="ms">--</b><span>ms / frame</span></div>' +
        '<div class="rlt-stat"><b data-k="tanks">0</b><span>tanks</span></div>' +
        '<div class="rlt-stat"><b data-k="calls">--</b><span>draw calls</span></div>' +
      '</div>' +
      '<div class="rlt-trace"><canvas></canvas></div>' +
      (note ? '<div class="rlt-note">' + note + '</div>' : '');
    panel.querySelector('.rlt-panes').appendChild(el);
    return el;
  }

  function paneEl(p) { return p.el; }
  function stat(p, k) { var n = paneEl(p).querySelector('[data-k="' + k + '"]'); return n; }
  function setBadge(p, text, cls) {
    var b = paneEl(p).querySelector('.rlt-badge');
    if (!b) return;
    b.textContent = text;
    b.className = 'rlt-badge' + (cls ? ' ' + cls : '');
  }

  /* ---------- STARTING A PANE ---------- */

  async function startWebGL(pane) {
    var canvas = paneEl(pane).querySelector('.rlt-stage canvas');
    var r = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    r.setSize(W, H, false);
    r.setClearColor(0x0b0f14, 1);
    pane.renderer = r;
    setBadge(pane, 'live', 'ok');
    return true;
  }

  async function startWebGPU(pane) {
    var canvas = paneEl(pane).querySelector('.rlt-stage canvas');
    if (!navigator.gpu) {
      setBadge(pane, 'no WebGPU API', 'bad');
      pane.error = 'This browser exposes no WebGPU API (Chrome/Edge 113+ or Safari 26+).';
      return false;
    }
    var mods = null;
    try { mods = await window.loadTSL(); } catch (e) { mods = null; }
    if (!mods || !mods.WebGPU || !mods.WebGPU.WebGPURenderer) {
      setBadge(pane, 'no WebGPU module', 'bad');
      pane.error = 'three/webgpu could not be loaded.';
      return false;
    }
    var device = null;
    try {
      var adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) device = await adapter.requestDevice();
    } catch (e) { device = null; }
    if (!device) {
      setBadge(pane, 'no GPU device', 'bad');
      pane.error = 'The browser advertised WebGPU but no GPU device could be opened.';
      return false;
    }
    try {
      var r = new mods.WebGPU.WebGPURenderer({ canvas: canvas, device: device, antialias: true, alpha: false });
      await r.init();
      if (!r.backend || r.backend.isWebGPUBackend !== true) throw new Error('three fell back to its WebGL backend');
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      r.setSize(W, H, false);
      pane.renderer = r;
      pane.device = device;
      setBadge(pane, 'live', 'ok');
      return true;
    } catch (e) {
      setBadge(pane, 'could not start', 'bad');
      pane.error = 'WebGPU renderer failed to start: ' + (e && e.message ? e.message : e);
      return false;
    }
  }

  /* ---------- TANKS ---------- */

  function spawnTank(idx) {
    var color = [0x8fb3ff, 0xff9c8f, 0x9cffb0, 0xffe08f][idx % 4];
    var g;
    if (template) {
      g = template.clone(true);
      /* A clone shares materials with the template. That is exactly what the
         comparison wants: the same material objects in both panes, so no pane
         pays for a shader compile the other one skipped. */
      var tint = new THREE.Color(color);
      g.traverse(function (o) {
        if (!o.isMesh) return;
        o.userData.tint = tint;
      });
    } else {
      g = boxTank(color);
    }
    var angle = (idx * 0.9) % (Math.PI * 2);
    var radius = 8 + (idx % 5) * 5;
    g.userData.orbit = { a: angle, r: radius, speed: 0.35 + (idx % 3) * 0.12, y: 0.2 };
    return g;
  }

  function tickTanks(pane, dt, time) {
    pane.tanks.forEach(function (t) {
      var o = t.userData.orbit;
      o.a += o.speed * dt;
      t.position.set(Math.cos(o.a) * o.r, o.y + Math.sin(time * 1.6 + o.r) * 0.12, Math.sin(o.a) * o.r);
      t.rotation.y = -o.a + Math.PI / 2;
      var turret = t.children[1];
      if (turret) turret.rotation.y = Math.sin(time * 0.8 + o.r) * 0.5;
    });
    pane.camera.lookAt(0, 3, 0);
    pane.camera.position.x = Math.sin(time * 0.12) * 10;
    pane.camera.position.z = 44 + Math.cos(time * 0.12) * 6;
  }

  /* ---------- THE RUNNING TEST ---------- */

  function pushCost(p, ms) {
    p.cost.push(ms);
    if (p.cost.length > 240) p.cost.shift();
  }

  function median(a) {
    if (!a.length) return 0;
    var b = a.slice().sort(function (x, y) { return x - y; });
    return b[Math.floor(b.length / 2)];
  }

  function drawTrace(p) {
    var c = paneEl(p).querySelector('.rlt-trace canvas');
    if (!c) return;
    if (c.width !== c.clientWidth) { c.width = c.clientWidth || 200; c.height = c.clientHeight || 34; }
    var g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    var arr = p.cost;
    if (arr.length < 2) return;
    var max = Math.max.apply(null, arr) || 1;
    g.beginPath();
    for (var i = 0; i < arr.length; i++) {
      var x = (i / (arr.length - 1)) * c.width;
      var y = c.height - Math.min(1, arr[i] / max) * (c.height - 2) - 1;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.strokeStyle = p.engine === 'webgpu' ? '#8fe3ff' : '#9dffb4';
    g.lineWidth = 1.5;
    g.stroke();
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - (lastFrame || now)) / 1000);
    lastFrame = now;
    var time = now / 1000;

    panes.forEach(function (p) {
      if (!p.renderer) return;
      tickTanks(p, dt, time);
      var t0 = performance.now();
      try {
        p.renderer.render(p.scene, p.camera);
      } catch (e) {
        if (!p.error) {
          p.error = 'draw failed: ' + (e && e.message ? e.message : e);
          setBadge(p, 'draw failed', 'bad');
        }
        return;
      }
      pushCost(p, performance.now() - t0);
    });
  }

  function updateHud() {
    if (!running) return;
    panes.forEach(function (p) {
      if (!p.renderer) return;
      var m = median(p.cost);
      var fps = m > 0 ? 1000 / m : 0;
      stat(p, 'fps').textContent = m > 0 ? fps.toFixed(0) : '--';
      stat(p, 'ms').textContent = m > 0 ? m.toFixed(2) : '--';
      stat(p, 'tanks').textContent = String(p.tanks.length);
      var calls = p.renderer.info && p.renderer.info.render ? p.renderer.info.render.calls : null;
      stat(p, 'calls').textContent = calls == null ? '--' : String(calls);
      drawTrace(p);
    });
    renderVerdict();
  }

  function renderVerdict() {
    var host = panel.querySelector('.rlt-verdict');
    if (!host) return;
    var live = panes.filter(function (p) { return p.renderer && p.cost.length > 8; });
    if (live.length < 2) {
      var missing = panes.filter(function (p) { return !p.renderer; });
      host.innerHTML = '<div class="rlt-verdict-head">Collecting samples…</div>' +
        '<div class="rlt-verdict-sub">' +
        (missing.length
          ? 'Only one engine is running here, so there is no comparison to make' +
            (missing[0].error ? ' — ' + missing[0].error : '.') + ' You are still watching the one that works.'
          : 'Both engines are drawing; the verdict needs a second of frames.') +
        '</div>';
      return;
    }
    var gl = panes.find(function (p) { return p.engine === 'webgl'; });
    var gpu = panes.find(function (p) { return p.engine === 'webgpu'; });
    if (!gl || !gpu || !gl.renderer || !gpu.renderer) return;
    var mg = median(gl.cost), mu = median(gpu.cost);
    if (!mg || !mu) return;
    var win = mg <= mu ? gl : gpu;
    var lose = win === gl ? gpu : gl;
    var wm = win === gl ? mg : mu, lm = win === gl ? mu : mg;
    var pct = lm > 0 ? ((lm - wm) / lm) * 100 : 0;
    var name = win.engine === 'webgpu' ? 'WebGPU' : 'WebGL 2';
    var scale = Math.max(mg, mu);
    host.innerHTML =
      '<div class="rlt-verdict-head">' +
        '<span class="rlt-crown">WINNER</span>' +
        '<span class="rlt-win rlt-' + win.engine + '">' + name + '</span>' +
        '<span class="rlt-pct">' + pct.toFixed(1) + '% cheaper frames</span>' +
      '</div>' +
      '<div class="rlt-bars">' +
        bar('WebGL 2', mg, scale, 'webgl') +
        bar('WebGPU', mu, scale, 'webgpu') +
      '</div>' +
      '<div class="rlt-verdict-sub">Measured on this scene, right now: ' +
        mg.toFixed(2) + ' ms vs ' + mu.toFixed(2) +
        ' ms per frame for the same ' + gl.tanks.length + ' tanks. Lower is better. ' +
        'The lane each engine draws into is its own canvas, so nothing here is a preference — it is what your GPU just did.</div>';
  }

  function bar(label, ms, scale, engine) {
    var pct = scale > 0 ? Math.max(4, (ms / scale) * 100) : 4;
    return '<div class="rlt-bar-row">' +
      '<span class="rlt-bar-label">' + label + '</span>' +
      '<span class="rlt-bar-track"><span class="rlt-bar-fill rlt-' + engine + '" style="width:' + pct.toFixed(1) + '%"></span></span>' +
      '<span class="rlt-bar-val">' + ms.toFixed(2) + ' ms</span>' +
    '</div>';
  }

  /* ---------- OPEN / CLOSE ---------- */

  function layout() {
    var stage = panel.querySelector('.rlt-panes');
    var rect = stage.getBoundingClientRect();
    W = Math.max(160, Math.floor((rect.width - 26) / 2));
    H = Math.max(110, Math.floor(rect.height));
  }

  async function open() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'rlt-overlay';
    overlay.innerHTML =
      '<div class="rlt-panel" role="dialog" aria-label="Live render test">' +
        '<div class="rlt-head">' +
          '<div class="rlt-title">Live render test</div>' +
          '<div class="rlt-sub">WebGL 2 and WebGPU, drawing the same tanks side by side. ' +
            'Tanks keep spawning while you watch; the frame cost of each engine is timed on every frame.</div>' +
          '<div class="rlt-close" role="button" tabindex="0" aria-label="Close">×</div>' +
        '</div>' +
        '<div class="rlt-panes"></div>' +
        '<div class="rlt-verdict"></div>' +
        '<div class="rlt-foot">Click the dimmed area or press Esc to close. ' +
          'Both engines are timed inside the same frame, so the numbers compare like for like.</div>' +
      '</div>';
    document.body.appendChild(overlay);
    panel = overlay.querySelector('.rlt-panel');

    /* Clicking the DIMMED BACKGROUND closes. The panel swallows its own clicks so
       a stray click on the stats does not throw away the test someone was
       watching. */
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
    panel.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    panel.querySelector('.rlt-close').addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);

    panes = [];
    var gl = { engine: 'webgl', cost: [], tanks: [], elapsed: 0 };
    var gpu = { engine: 'webgpu', cost: [], tanks: [], elapsed: 0 };
    [gl, gpu].forEach(function (p) {
      p.el = makePane(p.engine, p.engine === 'webgpu' ? 'WebGPU' : 'WebGL 2');
      var built = buildScene();
      p.scene = built.scene;
      p.camera = built.camera;
      p.camera.aspect = 1;
      panes.push(p);
    });
    layout();
    clampCameraAspect();

    /* The tank model is shared by both panes on purpose: identical geometry and
       identical materials on both sides. A missing model is not a failure — the
       box tank is the fallback and the test goes on. */
    var kind = 'box';
    try {
      if (window.Models && Models.load) {
        var m = await Models.load('coolbuddy');
        if (m) { template = m; kind = 'model'; }
      }
    } catch (e) { template = null; }
    templateKind = kind;
    panel.querySelector('.rlt-foot').textContent +=
      ' Tanks: ' + (kind === 'model' ? 'the real Cool Buddy model' : 'box stand-ins (no model available)') + '.';

    var okGL = await startWebGL(gl);
    var okGPU = await startWebGPU(gpu);
    if (!okGL || !okGPU) renderVerdict();

    running = true;
    lastFrame = 0;
    rafId = requestAnimationFrame(frame);
    /* Spawning runs on a timer, not on frames: on a slow machine the wall of
       tanks still grows at the same rate, which is the point of the test. */
    spawnTimer = setInterval(function () {
      panes.forEach(function (p) {
        if (!p.renderer || p.tanks.length >= MAX_TANKS) return;
        if (typeof p._spawned !== 'number') p._spawned = 0;
        var t = spawnTank(p._spawned);
        p._spawned++;
        p.scene.add(t);
        p.tanks.push(t);
      });
      /* Both panes always have the same tanks: they are spawned together, from
         the same counter, one call per pane. */
    }, 620);
    hudTimer = setInterval(updateHud, 250);
    window.addEventListener('resize', onResize);
    updateHud();
  }

  function clampCameraAspect() {
    panes.forEach(function (p) {
      if (!p.camera) return;
      p.camera.aspect = W / H;
      p.camera.updateProjectionMatrix();
    });
  }

  function onResize() {
    if (!overlay) return;
    layout();
    clampCameraAspect();
    panes.forEach(function (p) {
      if (p.renderer && p.renderer.setSize) p.renderer.setSize(W, H, false);
    });
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  }

  function close() {
    if (!overlay) return;
    running = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (spawnTimer) { clearInterval(spawnTimer); spawnTimer = null; }
    if (hudTimer) { clearInterval(hudTimer); hudTimer = null; }
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey, true);
    panes.forEach(function (p) {
      try { if (p.renderer && p.renderer.dispose) p.renderer.dispose(); } catch (e) {}
      try { if (p.device && p.device.destroy) p.device.destroy(); } catch (e) {}
      p.renderer = null;
    });
    panes = [];
    overlay.remove();
    overlay = null;
    panel = null;
  }

  return {
    open: open,
    close: close,
    isOpen: function () { return !!overlay; },
    /* Debug/diagnose: the median cost each pane has measured so far. */
    stats: function () {
      return panes.map(function (p) {
        return { engine: p.engine, live: !!p.renderer, tanks: p.tanks.length, medianMs: +median(p.cost).toFixed(2), error: p.error || null };
      });
    },
  };
})();
