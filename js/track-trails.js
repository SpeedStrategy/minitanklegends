/* ============================================================================
   TRACK TRAILS — one draw call for the whole battle's tread marks.

   WHAT WAS WRONG WITH THE OLD ONES. Every tank owned a mesh and a material, and
   stamped a mark on a timer whether or not it was touching the ground: 23
   tanks meant 23 transparent draw calls, marks laid in mid-air after a jump
   (a floating ribbon stretching from the take-off point to the landing one),
   and quads lying flat at y = 0.01 that sank into every ramp the game has.

   WHAT THIS IS. ONE BufferGeometry, allocated once, holding a fixed ring of
   1500 quads (3000 triangles) for EVERY tank in the match. When the ring is
   full the oldest slot is reused, so the triangle count, the memory and the
   draw call are constant forever. Stamping is:

     * GROUNDED ONLY — the tank's own suspension rays (Tank._tks.grounded, the
       same array the springs use) decide, per track, left and right;
     * AIRBORNE = NEW STRIP — a track with no contact clears its last stamp, so
       landing starts a fresh mark instead of drawing a triangle through the air;
     * DISTANCE BASED — a quad every 0.45 m of travel, not on a timer;
     * SLOPE ALIGNED — the quad's corners are placed on the ground contact
       points lifted 0.025 m along the ground normal, so a mark follows a ramp
       and cannot z-fight with it, with polygonOffset as a second guard.

   ZERO ALLOCATION PER FRAME: every scratch value is a module-level number or a
   pre-allocated typed array; the per-tank state is two small records created
   once and reused. The only per-frame GPU work is one ranged upload of the
   slots that actually changed.

   Units: the numbers above are METRES (the hull file's units). The game runs at
   metresPerUnit = 0.6, so 0.45 m = 0.75 u, 0.42 m = 0.7 u, 0.025 m = 0.042 u.
   ========================================================================== */
(function(){
  if(window.TrackTrails) return;

  const MAXQ = 750;                     /* quads in the ring, game-wide (halved: marks fade 2x faster) */
  const VERTS = MAXQ * 4;

  let geo = null, mesh = null, attr = null, pos = null;
  let wptr = 0;                         /* next slot to write (ring)         */
  let dirtyMin = Infinity, dirtyMax = -1;
  let curFrame = -1;
  let sceneRef = null;

  const states = new WeakMap();
  const _n = { x: 0, y: 1, z: 0 };
  let _ray = null;

  function metres(){
    const P = (typeof CONFIG !== 'undefined' && CONFIG.TANKI_PHYSICS) ? CONFIG.TANKI_PHYSICS : null;
    return (P && P.metresPerUnit) || 0.6;
  }

  function stateFor(t){
    let s = states.get(t);
    if(!s){
      s = { s: [
        { has:false, x:0, y:0, z:0, nx:0, ny:1, nz:0 },
        { has:false, x:0, y:0, z:0, nx:0, ny:1, nz:0 },
      ] };
      states.set(t, s);
    }
    return s;
  }

  function init(game){
    if(geo) return true;
    if(!game || !game.scene || typeof THREE === 'undefined') return false;

    geo = new THREE.BufferGeometry();
    pos = new Float32Array(VERTS * 3);
    /* EVERY SLOT STARTS FAR BELOW THE WORLD. An unwritten quad must not render
       at the origin: the whole ring is drawn every frame (that is what keeps it
       one draw call), so the empty slots are parked out of sight instead of
       being skipped by a changing draw range. */
    for(let i = 0; i < VERTS; i++) pos[i * 3 + 1] = -1000;

    attr = new THREE.BufferAttribute(pos, 3);
    if(attr.setUsage && THREE.DynamicDrawUsage != null) attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', attr);

    const idx = new Uint16Array(MAXQ * 6);
    for(let i = 0; i < MAXQ; i++){
      const v = i * 4, k = i * 6;
      idx[k] = v; idx[k + 1] = v + 1; idx[k + 2] = v + 2;
      idx[k + 3] = v; idx[k + 4] = v + 2; idx[k + 5] = v + 3;
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, MAXQ * 6);

    /* Fixed material, exactly the one the brief asks for: no texture, no vertex
       colours, no lighting, no depth writes, pushed slightly toward the camera
       in depth so a mark sitting on terrain never flickers through it. */
    const mat = new THREE.MeshBasicMaterial({
      color: 0x222222,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      side: THREE.DoubleSide,
    });
    mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;         /* the buffer is edited every frame */
    mesh.renderOrder = -1;
    mesh.name = 'trackTrails';
    mesh.matrixAutoUpdate = false;      /* it never moves; skip the update   */
    game.scene.add(mesh);
    sceneRef = game.scene;

    attr.needsUpdate = true;
    return true;
  }

  /* Upload the slots written since the last upload. Called once per frame, on
     the first stamp of a NEW frame, which is one frame behind the write and
     therefore invisible. Ranged: a busy frame touches a handful of quads, not
     the 72 KB buffer. */
  function uploadPending(){
    if(!attr || dirtyMax < dirtyMin) return;
    const start = dirtyMin * 3;
    const count = (dirtyMax - dirtyMin + 1) * 3;
    try {
      if(attr.addUpdateRange){
        if(attr.clearUpdateRanges) attr.clearUpdateRanges();
        attr.addUpdateRange(start, count);
      } else if(attr.updateRange){
        attr.updateRange.offset = start;
        attr.updateRange.count = count;
      }
    } catch(e){}
    attr.needsUpdate = true;
    dirtyMin = Infinity;
    dirtyMax = -1;
  }

  /* One raycast for the ground normal, and only when a quad is actually about
     to be written (roughly every 0.45 m of travel, per track). The suspension
     already knows WHERE the track touches; this asks the same collider what
     angle that surface is at. */
  function groundNormal(t, x, y, z){
    const w = t._physWorld;
    if(!w || !w.castRayAndGetNormal || typeof RAPIER === 'undefined' || !RAPIER) return false;
    if(!_ray) _ray = new RAPIER.Ray({ x:0, y:0, z:0 }, { x:0, y:-1, z:0 });
    _ray.origin.x = x;
    _ray.origin.y = y + 1.2;
    _ray.origin.z = z;
    let hit = null;
    try {
      hit = w.castRayAndGetNormal(_ray, 4, true, undefined, undefined, undefined, t._physBody);
    } catch(e){ return false; }
    if(!hit || !hit.normal) return false;
    let nx = hit.normal.x, ny = hit.normal.y, nz = hit.normal.z;
    if(ny < 0){ nx = -nx; ny = -ny; nz = -nz; }      /* always point upward */
    const l = Math.hypot(nx, ny, nz) || 1;
    _n.x = nx / l; _n.y = ny / l; _n.z = nz / l;
    return true;
  }

  /* Per tank, per track, per frame. Returns true when this module owns trails,
     which is how Tank._updateTrails knows not to run its old path. */
  function update(t, game, dt){
    if(!t || !game || !game.scene) return false;
    if(!geo && !init(game)) return false;

    /* One upload per frame, not one per tank. The scene check rides along with
       it: if the match rebuilt its scene, the shared mesh is re-parented and
       the marks from the old one are dropped rather than left floating. */
    const f = (game._frameNo | 0);
    if(f !== curFrame){
      curFrame = f;
      uploadPending();
      if(mesh && sceneRef !== game.scene){
        sceneRef = game.scene;
        clear();
        game.scene.add(mesh);
      }
    }

    const M = metres();
    const minD = 0.45 / M;              /* metres -> units                    */
    const halfW = 0.21 / M;             /* half of 0.42 m                     */
    const lift = 0.025 / M;
    const alive = !!(t.alive && !t.dying);
    const T = t._tks;
    const st = stateFor(t);

    for(let side = 0; side < 2; side++){
      const s = st.s[side];
      if(!alive){ s.has = false; continue; }

      /* -- 1. IS THIS TRACK ON THE GROUND? -------------------------------- */
      let hit = false, cx = 0, cy = 0, cz = 0, n = 0;
      if(t._allowFall){
        if(!T || !T.grounded || !T.hitP || !T.n){ s.has = false; continue; }
        const half = T.n >> 1;
        const a = side * half, b = a + half;
        for(let i = a; i < b; i++){
          if(!T.grounded[i]) continue;
          const o = i * 3;
          cx += T.hitP[o]; cy += T.hitP[o + 1]; cz += T.hitP[o + 2];
          n++;
        }
        if(n){ cx /= n; cy /= n; cz /= n; hit = true; }
      } else {
        /* Classic kinematic hull (no suspension): the footprint under the tank
           is the contact — same place the old marks were laid. */
        const hw = t.colHalfW || 1;
        const dir = side ? 1 : -1;
        const ch = Math.cos(t.heading), sh = Math.sin(t.heading);
        cx = t.x + dir * hw * 0.55 * ch;
        cz = t.z - dir * hw * 0.55 * sh;
        cy = (t.root ? t.root.position.y : 0) + 0.02;
        hit = true;
      }

      if(!hit){
        /* AIRBORNE: no mark, and forget where the last one was so the next
           ground contact starts a clean strip instead of a ribbon through the
           air. */
        s.has = false;
        continue;
      }

      /* -- 2. FIRST CONTACT: remember it, draw nothing yet. --------------- */
      if(!s.has){
        s.has = true; s.x = cx; s.y = cy; s.z = cz;
        s.nx = 0; s.ny = 1; s.nz = 0;
        continue;
      }

      /* -- 3. DISTANCE GATE (0.45 m of travel). --------------------------- */
      const dx = cx - s.x, dy = cy - s.y, dz = cz - s.z;
      if(dx * dx + dy * dy + dz * dz < minD * minD) continue;

      /* -- 4. ALIGN TO THE SURFACE. --------------------------------------- */
      let nx = s.nx, ny = s.ny, nz = s.nz;
      if(t._allowFall && groundNormal(t, cx, cy, cz)){ nx = _n.x; ny = _n.y; nz = _n.z; }

      const dl = Math.hypot(dx, dy, dz) || 1;
      const ux = dx / dl, uy = dy / dl, uz = dz / dl;
      /* Across the strip: the ground normal crossed with the direction of
         travel, so the quad lies IN the slope rather than standing on it. */
      let sx = ny * uz - nz * uy;
      let sy = nz * ux - nx * uz;
      let sz = nx * uy - ny * ux;
      const sl = Math.hypot(sx, sy, sz);
      if(sl < 1e-4){ sx = 0; sy = 0; sz = halfW; }   /* degenerate: pick Z */
      else { sx = sx / sl * halfW; sy = sy / sl * halfW; sz = sz / sl * halfW; }

      /* Lift both ends along their own normal: 0.025 m clears the terrain. */
      const ax = s.x + s.nx * lift, ay = s.y + s.ny * lift, az = s.z + s.nz * lift;
      const bx = cx + nx * lift,      by = cy + ny * lift,      bz = cz + nz * lift;

      /* -- 5. WRITE THE RING SLOT (oldest overwritten when full). --------- */
      const slot = wptr % MAXQ;
      wptr++;
      const v = slot * 12;
      pos[v]      = ax - sx; pos[v + 1]  = ay - sy; pos[v + 2]  = az - sz;
      pos[v + 3]  = ax + sx; pos[v + 4]  = ay + sy; pos[v + 5]  = az + sz;
      pos[v + 6]  = bx + sx; pos[v + 7]  = by + sy; pos[v + 8]  = bz + sz;
      pos[v + 9]  = bx - sx; pos[v + 10] = by - sy; pos[v + 11] = bz - sz;

      const firstVert = slot * 4;
      if(firstVert < dirtyMin) dirtyMin = firstVert;
      if(firstVert + 3 > dirtyMax) dirtyMax = firstVert + 3;

      s.x = cx; s.y = cy; s.z = cz;
      s.nx = nx; s.ny = ny; s.nz = nz;
      s.stamps = (s.stamps || 0) + 1;
    }
    return true;
  }

  function reset(t){
    const s = t && states.get(t);
    if(!s) return;
    s.s[0].has = false;
    s.s[1].has = false;
  }

  function clear(){
    wptr = 0;
    curFrame = -1;
    dirtyMin = Infinity; dirtyMax = -1;
    if(pos){
      for(let i = 0; i < VERTS; i++){ pos[i * 3] = 0; pos[i * 3 + 1] = -1000; pos[i * 3 + 2] = 0; }
      if(attr) attr.needsUpdate = true;
    }
  }

  /* Per-tank counters, for verification and for the perf overlay. */
  function tankStats(t){
    const s = t && states.get(t);
    if(!s) return null;
    return { left: { has: s.s[0].has, stamps: s.s[0].stamps || 0 },
             right:{ has: s.s[1].has, stamps: s.s[1].stamps || 0 } };
  }

  function stats(){
    return {
      quads: Math.min(wptr, MAXQ),
      maxQuads: MAXQ,
      triangles: MAXQ * 2,
      drawCalls: mesh ? 1 : 0,
      inScene: !!(mesh && mesh.parent),
    };
  }

  window.TrackTrails = { update, reset, clear, init, stats, tankStats, mesh: () => mesh };
})();
