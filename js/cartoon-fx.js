/* ============================================================
   cartoon-fx.js — hit sparks and explosions, cartoon style.

   Everything here is pooled InstancedMeshes, so a whole battle's worth of
   sparks is one draw call, explosion fire one, smoke one, their black
   outlines two, debris one and shock rings one, however many are live.
   Nothing is created per hit; spawning only writes into the pools.

     CartoonFX.sparks(scene, x, y, z, dirX, dirZ, opts)
       Hot metal sparks thrown away from an impact. dir is the way they fly
       (away from the hull that was hit); they fan out, arc down under gravity
       and stretch along their speed.

     CartoonFX.explosion(scene, x, y, z, radius, opts)
       A real explosion read as a cartoon: a white-hot flash that swells into
       yellow and orange fire balls, rolls up into dark toon-shaded smoke,
       throws debris and a shock ring along the ground. Fire and smoke carry
       the game's black outline.

     CartoonFX.update(scene, dt)   once per frame
   ============================================================ */
const CartoonFX = (() => {
  const MAX_SPARKS = 320, MAX_FIRE = 160, MAX_SMOKE = 140, MAX_DEBRIS = 90, MAX_RINGS = 12;
  const GRAVITY = 26;
  let scene = null, built = false;
  let sparkMesh, sparkLine, fireMesh, fireLine, smokeMesh, smokeLine, debrisMesh, ringMesh;
  const sparks = [], fire = [], smoke = [], debris = [], rings = [];
  /* SPARKS ARE RECYCLED, NOT ALLOCATED. One hit throws up to 48 of these and
     a firefight lands several hits a second, so allocating a fresh object per
     spark was handing the GC a burst of garbage on exactly the frames that
     also build every instance matrix in this file. A popped record is rewritten
     field by field below, so nothing here depends on a fresh object. */
  const sparkPool = [];
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
  const _z = new THREE.Vector3(0, 0, 1), _v = new THREE.Vector3(), _c = new THREE.Color(), _e = new THREE.Euler();

  /* Black hull outline that shares the puffs' instance matrices: same draw
     data, pushed out along the normal, back faces only.

     The push is baked into a copy of the geometry ONCE, on the CPU, instead
     of being done in a shader hook. It is the same maths the old
     onBeforeCompile line did (vertex += normal * width, in the geometry's own
     space, before the instance matrix), so the outline still grows and shrinks
     with each puff. The difference is that a plain material works on both
     backends: WebGPU never runs onBeforeCompile, so on WebGPU the old outline
     was the same size as the puff and simply vanished. */
  function pushedGeometry(geo, width){
    const g = geo.clone();
    const p = g.attributes.position, n = g.attributes.normal;
    for(let i = 0; i < p.count; i++){
      p.setXYZ(i, p.getX(i) + n.getX(i) * width, p.getY(i) + n.getY(i) * width, p.getZ(i) + n.getZ(i) * width);
    }
    p.needsUpdate = true;
    g.computeBoundingSphere();
    return g;
  }
  function outlineOf(src, geo, max, width){
    const mat = new THREE.MeshBasicMaterial({ color: 0x0b0c0e, side: THREE.BackSide, transparent: true, depthWrite: false });
    const m = new THREE.InstancedMesh(pushedGeometry(geo, width), mat, max);
    m.instanceMatrix = src.instanceMatrix;
    m.count = 0; m.frustumCulled = false; m.renderOrder = 5;
    return m;
  }

  function build(sc){
    if(built && scene === sc) return true;
    if(typeof THREE === 'undefined' || !sc) return false;
    if(built) clear();
    scene = sc;
    const toon = (opts) => (typeof Toon !== 'undefined' && Toon.mat) ? Toon.mat(opts) : new THREE.MeshLambertMaterial(opts);

    const sGeo = new THREE.BoxGeometry(1, 1, 1);
    sGeo.translate(0, 0, -0.5);                      /* tail behind the head */
    sparkMesh = new THREE.InstancedMesh(sGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), MAX_SPARKS);
    sparkMesh.setColorAt(0, _c.set(0xffffff));
    /* A spark is ADDITIVE, so on bright ground — sand, snow, the pale stone
       maps — it added almost nothing and read as invisible. The same black
       back-face outline the fire and smoke already use gives every spark a
       dark edge on light terrain, which is what actually makes it pop. It
       rides the spark instance matrices, so it costs no extra per-spark work. */
    sparkLine = outlineOf(sparkMesh, sGeo, MAX_SPARKS, 0.055);

    const puff = new THREE.IcosahedronGeometry(1, 1);
    fireMesh = new THREE.InstancedMesh(puff, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false }), MAX_FIRE);
    fireMesh.setColorAt(0, _c.set(0xffffff));
    fireLine = outlineOf(fireMesh, puff, MAX_FIRE, 0.07);

    smokeMesh = new THREE.InstancedMesh(puff, toon({ color: 0xffffff }), MAX_SMOKE);
    smokeMesh.setColorAt(0, _c.set(0x555555));
    smokeLine = outlineOf(smokeMesh, puff, MAX_SMOKE, 0.06);

    debrisMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.6, 0.8), toon({ color: 0x3a3a3e }), MAX_DEBRIS);
    debrisMesh.castShadow = false;

    const rGeo = new THREE.RingGeometry(0.82, 1, 40);
    rGeo.rotateX(-Math.PI / 2);
    ringMesh = new THREE.InstancedMesh(rGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false, fog: false }), MAX_RINGS);

    for(const m of [sparkMesh, fireMesh, smokeMesh, debrisMesh, ringMesh]){
      m.count = 0; m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
    }
    sparkMesh.renderOrder = 6; fireMesh.renderOrder = 4; smokeMesh.renderOrder = 3; ringMesh.renderOrder = 2;
    scene.add(sparkLine); scene.add(fireLine); scene.add(smokeLine);
    built = true;
    return true;
  }

  function clear(){
    for(const m of [sparkMesh, sparkLine, fireMesh, fireLine, smokeMesh, smokeLine, debrisMesh, ringMesh]){
      if(!m) continue;
      if(m.parent) m.parent.remove(m);
      try { m.material.dispose(); } catch(e){}
      /* Outline meshes own their pushed geometry copy. */
      if(m === sparkLine || m === fireLine || m === smokeLine){ try { m.geometry.dispose(); } catch(e){} }
    }
    try { sparkMesh.geometry.dispose(); fireMesh.geometry.dispose(); debrisMesh.geometry.dispose(); ringMesh.geometry.dispose(); } catch(e){}
    sparks.length = fire.length = smoke.length = debris.length = rings.length = 0;
    built = false; scene = null;
  }

  const rnd = (a, b) => a + Math.random() * (b - a);

  /* ---------------------------------------------------------------- sparks */
  function spawnSparks(sc, x, y, z, dx, dz, opts){
    if(!build(sc)) return;
    const o = opts || {};
    /* MORE, BIGGER, HOTTER. From the game's camera the old 10 thin sparks
       dissolved against the hull they hatched out of: the count cap, the
       widths and the speeds are all up so a landed hit reads at range. */
    const n = Math.min(o.count || 10, 48);
    const speed = o.speed || 13;
    const len = Math.hypot(dx || 0, dz || 0);
    const hasDir = len > 1e-4;
    const bx = hasDir ? dx / len : 0, bz = hasDir ? dz / len : 0;
    /* Cone half-angle, in radians. Wide on purpose: every burst throws sparks
       to visibly different bearings instead of down one bright pipe, so no
       two hits look alike. */
    /* Wide enough that no two bursts look alike. The old 1.85 rad cone was
       already broad, but every spark in a burst was BORN on the same flat
       circle at the same height, so the whole burst still read as one
       billboard fan rather than as metal scattering in three dimensions. */
    const spread = o.spread != null ? o.spread : 2.2;
    /* Birth offset along each spark's own heading, so the heads are not born
       inside the hull — that is what made them "invisible on the tank". */
    const out = o.offset != null ? o.offset : 0.6;
    const baseLife = o.life || 0.5;
    const baseW = o.width || 0.16;
    /* A per-burst bearing jitter as well as the per-spark cone: the cone alone
       is symmetric about the throw direction, so a hit that lands on the same
       spot from the same angle drew the same fan every time. */
    const baseAngle = (hasDir ? Math.atan2(bx, bz) : rnd(0, Math.PI * 2)) + rnd(-0.45, 0.45);
    for(let i = 0; i < n; i++){
      if(sparks.length >= MAX_SPARKS){
        const old = sparks.shift();
        if(old && sparkPool.length < MAX_SPARKS) sparkPool.push(old);
      }
      /* A cone around the throw direction, or all round when there is none,
         always kicked upward a little so they arc. */
      const a = baseAngle + rnd(-spread, spread);
      const v = speed * rnd(0.55, 1.35);
      const hx = Math.sin(a), hz = Math.cos(a);
      const s = sparkPool.pop() || {};
      /* Birth cloud, not a birth ring: a little scatter along the throw, a
         little across it, and a real vertical spread, so the sparks leave the
         hull as a 3D puff instead of a flat fan pinned to one height. */
      const off = out * rnd(0.65, 1.25);
      s.x = x + hx * off + rnd(-0.16, 0.16);
      s.y = y + rnd(-0.22, 0.55);
      s.z = z + hz * off + rnd(-0.16, 0.16);
      s.vx = hx * v; s.vz = hz * v;
      s.vy = rnd(1.8, 12) + (hasDir ? 0 : 2.5);
      s.life = baseLife * rnd(0.85, 1.3); s.age = 0;
      s.w = baseW * rnd(0.8, 1.45);
      sparks.push(s);
    }
  }

  /* ------------------------------------------------------------- explosion */
  function spawnExplosion(sc, x, y, z, radius, opts){
    if(!build(sc)) return;
    const R = Math.max(1.5, radius || 6);
    const o = opts || {};
    const big = R >= 6;
    /* The flash and fire: a few large balls in the middle, smaller ones round
       them, all growing fast and cooling white -> yellow -> orange -> red. */
    const nf = Math.min(big ? 14 : 8, MAX_FIRE);
    for(let i = 0; i < nf; i++){
      if(fire.length >= MAX_FIRE) fire.shift();
      const a = rnd(0, Math.PI * 2), r = i < 3 ? 0 : rnd(0.1, 0.45) * R;
      fire.push({
        x: x + Math.sin(a) * r, y: y + rnd(0.1, 0.35) * R, z: z + Math.cos(a) * r,
        vx: Math.sin(a) * rnd(1, 4), vy: rnd(1.5, 4.5), vz: Math.cos(a) * rnd(1, 4),
        size: (i < 3 ? rnd(0.42, 0.55) : rnd(0.2, 0.36)) * R, age: -i * 0.012, life: rnd(0.38, 0.6),
      });
    }
    /* Smoke rolls up out of the fire and lingers. */
    const ns = Math.min(big ? 12 : 6, MAX_SMOKE);
    for(let i = 0; i < ns; i++){
      if(smoke.length >= MAX_SMOKE) smoke.shift();
      const a = rnd(0, Math.PI * 2), r = rnd(0, 0.4) * R;
      smoke.push({
        x: x + Math.sin(a) * r, y: y + rnd(0.2, 0.6) * R, z: z + Math.cos(a) * r,
        vx: Math.sin(a) * rnd(0.4, 1.6), vy: rnd(2, 4.5), vz: Math.cos(a) * rnd(0.4, 1.6),
        size: rnd(0.25, 0.42) * R, age: -rnd(0.12, 0.3), life: rnd(1.2, 1.9),
        shade: rnd(0.22, 0.38),
      });
    }
    if(o.debris !== false){
      const nd = big ? 10 : 4;
      for(let i = 0; i < nd; i++){
        if(debris.length >= MAX_DEBRIS) debris.shift();
        const a = rnd(0, Math.PI * 2), v = rnd(6, 13) * Math.min(1.6, R / 6);
        debris.push({ x, y: y + 0.5, z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: rnd(6, 13),
          gy: o.groundY != null ? o.groundY : y - 0.3, size: rnd(0.25, 0.55), age: 0, life: rnd(1.1, 1.8),
          rx: rnd(0, 6), ry: rnd(0, 6), sr: rnd(-12, 12) });
      }
    }
    if(rings.length >= MAX_RINGS) rings.shift();
    rings.push({ x, y: (o.groundY != null ? o.groundY : y) + 0.15, z, R: R * 1.3, age: 0, life: 0.45 });
    /* A spray of sparks from the core sells the bang. */
    spawnSparks(sc, x, y + 0.4 * R, z, 0, 0, { count: big ? 18 : 8, speed: 14 + R });
  }

  /* --------------------------------------------------------------- update */
  function fireColor(t){
    /* white-hot -> yellow -> orange -> deep red */
    if(t < 0.12) return _c.setRGB(1, 1, 0.9);
    if(t < 0.35) return _c.setRGB(1, 0.86, 0.25);
    if(t < 0.65) return _c.setRGB(1, 0.52, 0.1);
    return _c.setRGB(0.78, 0.2, 0.06);
  }

  function update(sc, dt){
    if(!built) return;
    if(sc && sc !== scene){ clear(); return; }
    dt = Math.min(dt || 0.016, 0.05);
    let n = 0;
    for(let i = sparks.length - 1; i >= 0; i--){
      const s = sparks[i];
      s.age += dt;
      if(s.age >= s.life){
        const last = sparks.pop();
        if(last !== s) sparks[i] = last;
        if(sparkPool.length < MAX_SPARKS) sparkPool.push(s);
        continue;
      }
      s.vy -= GRAVITY * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      const sp = Math.hypot(s.vx, s.vy, s.vz) || 1;
      _v.set(s.vx / sp, s.vy / sp, s.vz / sp);
      _q.setFromUnitVectors(_z, _v);
      /* COOL-DOWN FADE. Snap to full brightness over the first few frames (no
         hard pop at birth), then ease out on a curve, so a spark cools and
         dims away instead of blinking off mid-flight. */
      const t = s.age / s.life;
      const fadeIn = Math.min(1, s.age / 0.05);
      const k = fadeIn * Math.pow(1 - t, 1.6);
      /* Full girth while it is hot, then it thins as it cools. */
      const w = s.w * (0.4 + 0.6 * k);
      _s.set(w, w, Math.min(2.6, sp * 0.075) * (0.45 + 0.55 * k));
      _m.compose(_p.set(s.x, s.y, s.z), _q, _s);
      sparkMesh.setMatrixAt(n, _m);
      /* White-hot core cooling through bright yellow into deep amber. The
         small gain over 1 oversaturates the head at birth, which is what
         reads as GLOW in the additive pass. */
      sparkMesh.setColorAt(n, _c.setRGB(1, 0.72 + 0.28 * k, 0.25 + 0.62 * k * k).multiplyScalar(1.25 * k));
      n++;
    }
    sparkMesh.count = sparkLine.count = n;
    if(n){ sparkMesh.instanceMatrix.needsUpdate = true; sparkMesh.instanceColor.needsUpdate = true; }

    n = 0;
    for(let i = fire.length - 1; i >= 0; i--){
      const f = fire[i];
      f.age += dt;
      if(f.age >= f.life){ fire[i] = fire[fire.length - 1]; fire.pop(); continue; }
      if(f.age < 0) continue;
      const t = f.age / f.life;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      f.vx *= 0.92; f.vz *= 0.92;
      /* Pops up fast, then shrinks away as it cools. */
      const sc2 = f.size * (t < 0.25 ? 0.35 + 2.6 * t : 1.0 - 0.75 * (t - 0.25) / 0.75);
      _m.compose(_p.set(f.x, f.y, f.z), _q.identity(), _s.set(sc2, sc2 * 0.92, sc2));
      fireMesh.setMatrixAt(n, _m);
      fireMesh.setColorAt(n, fireColor(t));
      n++;
    }
    fireMesh.count = fireLine.count = n;
    if(n){ fireMesh.instanceMatrix.needsUpdate = true; fireMesh.instanceColor.needsUpdate = true; }

    n = 0;
    for(let i = smoke.length - 1; i >= 0; i--){
      const p = smoke[i];
      p.age += dt;
      if(p.age >= p.life){ smoke[i] = smoke[smoke.length - 1]; smoke.pop(); continue; }
      if(p.age < 0) continue;
      const t = p.age / p.life;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vy *= 0.97;
      const sc2 = p.size * (0.6 + 0.9 * Math.min(1, t * 2.2)) * (t > 0.75 ? 1 - (t - 0.75) / 0.25 : 1);
      _m.compose(_p.set(p.x, p.y, p.z), _q.identity(), _s.setScalar(Math.max(0.001, sc2)));
      smokeMesh.setMatrixAt(n, _m);
      /* Starts lit orange from the fire under it, then goes to soot grey. */
      const warm = Math.max(0, 1 - t * 4);
      smokeMesh.setColorAt(n, _c.setRGB(p.shade + 0.6 * warm, p.shade + 0.25 * warm, p.shade));
      n++;
    }
    smokeMesh.count = smokeLine.count = n;
    if(n){ smokeMesh.instanceMatrix.needsUpdate = true; smokeMesh.instanceColor.needsUpdate = true; }

    n = 0;
    for(let i = debris.length - 1; i >= 0; i--){
      const d = debris[i];
      d.age += dt;
      if(d.age >= d.life){ debris[i] = debris[debris.length - 1]; debris.pop(); continue; }
      if(d.y > d.gy){
        d.vy -= GRAVITY * dt;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        d.rx += d.sr * dt; d.ry += d.sr * 0.7 * dt;
        if(d.y <= d.gy){ d.y = d.gy; d.vx = d.vz = d.vy = 0; }
      }
      const k = d.age > d.life - 0.3 ? (d.life - d.age) / 0.3 : 1;
      _q.setFromEuler(_e.set(d.rx, d.ry, 0));
      _m.compose(_p.set(d.x, d.y, d.z), _q, _s.setScalar(d.size * k));
      debrisMesh.setMatrixAt(n, _m);
      n++;
    }
    debrisMesh.count = n;
    if(n) debrisMesh.instanceMatrix.needsUpdate = true;

    n = 0;
    for(let i = rings.length - 1; i >= 0; i--){
      const r = rings[i];
      r.age += dt;
      if(r.age >= r.life){ rings[i] = rings[rings.length - 1]; rings.pop(); continue; }
      const t = r.age / r.life;
      const sc2 = r.R * (0.25 + 0.75 * Math.sqrt(t));
      _m.compose(_p.set(r.x, r.y, r.z), _q.identity(), _s.set(sc2, 1, sc2));
      ringMesh.setMatrixAt(n, _m);
      n++;
    }
    ringMesh.count = n;
    if(n) ringMesh.instanceMatrix.needsUpdate = true;
    ringMesh.material.opacity = rings.length ? 0.5 * (1 - Math.min(1, rings[0].age / rings[0].life)) : 0;
  }

  /* EMPTY THE FIELD WITHOUT TEARING THE MESHES DOWN — called from a battle
     reset (Game._cleanAllVfx).

     This is deliberately NOT clear(): clear() disposes the geometries and
     materials and sets built=false, which is right when the scene itself is
     going away, but a match reset reuses the scene — and these objects are
     warmed once per session (Game._prewarmEffects sets _effectsWarm and never
     runs twice), so disposing them here would leave the next battle to build
     eight InstancedMeshes and their shaders on its first explosion.

     What must not survive a reset is the SIMULATION: sparks, fire, smoke,
     debris and shock rings that were still in the air when the last battle
     ended stayed in these arrays and kept their instance counts, so the frozen
     burst was drawn in the middle of the next arena. Zeroing the arrays and
     the counts retires them; the meshes stay warm for the next shot. */
  function reset(){
    sparks.length = 0; fire.length = 0; smoke.length = 0; debris.length = 0; rings.length = 0;
    sparkPool.length = 0;
    for(const m of [sparkMesh, sparkLine, fireMesh, fireLine, smokeMesh, smokeLine, debrisMesh, ringMesh]){
      if(!m) continue;
      if(m.isInstancedMesh){
        m.count = 0;
        if(m.instanceMatrix) m.instanceMatrix.needsUpdate = true;
      }
    }
    if(ringMesh) ringMesh.material.opacity = 0;
  }

  return { sparks: spawnSparks, explosion: spawnExplosion, update, clear, reset };
})();
window.CartoonFX = CartoonFX;
