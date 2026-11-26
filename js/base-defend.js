/* ============================================================
   base-defend.js — Base Defend game mode
   ------------------------------------------------------------
   Two teams, unlimited respawns, one destructible base each.
   First team to take the enemy base to zero wins.

   THE MAP DECIDES WHERE THE BASES ARE
   ────────────────────────────────
   A map marks its bases by NAME, the same vocabulary the rest of
   the GLB loader already speaks (see World.loadGLBModel):

       base        a base, side not stated
       bluebase    the blue team's base
       redbase     the red team's base

   `base.001` and `red_base` work too — GLTFLoader appends `.001`
   to de-duplicate names, and nobody writes a separator
   consistently. A map with no base at all still plays: the bases
   are placed at the two spawn clusters instead, which is the same
   piece of ground each team is defending anyway.

   WHAT A BASE IS RIGHT NOW
   ───────────────────────
   A cube. That is deliberate and it is not a placeholder left by
   accident — it is the whole hit-volume story. Base Defend has no
   physics body and no collider for its bases, so a shell is caught
   by a 2D distance test against the base's position (see
   _baseDefendHit). A cube drawn at exactly the size that test
   uses cannot be shot "around the corner of", and swapping in a
   real model later means changing ONE number, `baseSize`.

   Visuals are still worth doing properly, because the base is the
   single object the player is aiming at all match:
     • a solid toon-shaded core in the owning team's colour
     • a darker plinth so it reads as a building, not a floating box
     • four corner posts and a top rail in a brighter tint
     • a soft ground glow in team colour
     • a hovering HP panel drawn to canvas — team name, a bar, the
       number — which redraws only when the value actually changes
     • hit flash, and a shake when it is struck
     • on death: the core falls away and the wreck smokes
   ============================================================ */

const BaseDefend = (() => {
  let _game = null;
  let _state = null;

  let _hudEls = null;          // cached DOM for the HUD panel
  let _hudKey = '';            // last string written, so we only touch the DOM on change

  const BLUE = 0x4488ff, RED = 0xff4444;
  const AMBER = 0xfbbf24, WHITE = 0xffffff;

  const CFG = () => GAMEMODES.baseDefend;
  const MAX_HP = () => CFG().baseHp || 1000;
  const SIZE  = () => CFG().baseSize || 16;

  /* The shell-to-base test needs a radius, and it is derived from the SIZE the
     cube is actually drawn at rather than being a second number that can drift
     out of step with it. A shell that visually clips the corner of the base and
     sails past it because the hitbox is smaller than the model is the single
     most annoying thing this mode could do. */
  const HIT_R = () => SIZE() * 0.62;

  /* ── canvas helpers ──────────────────────────────────────────────────── */
  const _hex = (n) => '#' + ('000000' + (n >>> 0).toString(16)).slice(-6);

  function _radialGlow(){
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0.0, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.28)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    return t;
  }

  /* ── where the bases go ─────────────────────────────────────────────── */

  /* A map may state a base's side in its name, may leave it out, and may ship
     no base at all. All three are answered here, in one place, so the placement
     rules are readable together instead of being spread across the loader and
     the starter. */
  function _resolvePlacements(marks, ctx){
    const blueSpawns = (ctx && ctx.blueSpawns) || [];
    const redSpawns  = (ctx && ctx.redSpawns)  || [];
    const out = [];

    const centroid = (list) => {
      if(!list || !list.length) return null;
      let x = 0, z = 0;
      for(const s of list){ x += s.pos.x; z += s.pos.z; }
      return { x: x / list.length, z: z / list.length };
    };
    const blueC = centroid(blueSpawns);
    const redC  = centroid(redSpawns);

    /* The marks the loader already read off the map. */
    for(const m of (marks || [])){
      let team = m.team;
      /* A bare `base` has no side in its name, so it is assigned by which
         spawn cluster it is nearer. Guessing here rather than refusing is
         deliberate: a map that names one base `base` and the other
         `redbase` is a normal thing for a level designer to produce, and
         the geometry already says which is which. */
      if(!team){
        if(blueC && redC){
          const dBlue = Math.hypot(m.x - blueC.x, m.z - blueC.z);
          const dRed  = Math.hypot(m.x - redC.x,  m.z - redC.z);
          team = (dBlue <= dRed) ? 'blue' : 'red';
        } else {
          team = 'blue';
        }
      }
      out.push({ team, x: m.x, y: m.y, z: m.z, fromMap: true, name: m.name });
    }

    /* FALLBACK: no base entity, or only one side marked. The bases go on the
       teams' own ground — the spawn cluster, pushed a little further back from
       the middle so they are BEHIND the spawns rather than in the middle of
       them. That ordering matters: a base sitting among its own spawn points
       gets a respawning tank parked inside it, and the thing the player is
       defending becomes a place they cannot drive.

       Push distance is a fraction of the gap between the two clusters rather
       than a fixed number of units, so it behaves the same on a 240-unit map
       and a 1700-unit one. */
    const need = {};
    for(const t of ['blue', 'red']) if(!out.some(b => b.team === t)) need[t] = true;

    if(need.blue || need.red){
      let cx = 0, cz = 0, n = 0;
      if(blueC){ cx += blueC.x; cz += blueC.z; n++; }
      if(redC){ cx += redC.x; cz += redC.z; n++; }
      if(!n){ cx = 0; cz = 0; }
      else { cx /= n; cz /= n; }

      const gap = (blueC && redC) ? Math.hypot(redC.x - blueC.x, redC.z - blueC.z) : 120;
      const back = Math.max(18, gap * 0.16);

      if(need.blue){
        const p = blueC || { x: cx - gap * 0.4, z: cz };
        const dx = blueC ? (blueC.x - cx) : -1;
        const dz = blueC ? (blueC.z - cz) : 0;
        const len = Math.hypot(dx, dz) || 1;
        out.push({
          team:'blue', fromMap:false,
          x: p.x + (dx / len) * back, z: p.z + (dz / len) * back,
          y: 0, name:'blue base (auto)',
        });
      }
      if(need.red){
        const p = redC || { x: cx + gap * 0.4, z: cz };
        const dx = redC ? (redC.x - cx) : 1;
        const dz = redC ? (redC.z - cz) : 0;
        const len = Math.hypot(dx, dz) || 1;
        out.push({
          team:'red', fromMap:false,
          x: p.x + (dx / len) * back, z: p.z + (dz / len) * back,
          y: 0, name:'red base (auto)',
        });
      }
    }

    /* One base per side, always. If a map somehow declares two blue bases the
       extras are dropped rather than all being given hit points — this mode has
       exactly two objectives and the HUD, the win check and the bot target
       picker are all written on that basis. */
    const seen = new Set();
    const final = [];
    for(const b of out){
      if(seen.has(b.team)) continue;
      seen.add(b.team);
      final.push(b);
    }
    for(const t of ['blue', 'red']){
      if(!seen.has(t)) final.push({ team:t, x:0, z:0, y:0, fromMap:false, name:t + ' base (auto)' });
    }
    return final;
  }

  /* ── one base ────────────────────────────────────────────────────────── */

  function _buildBase(spot, groundY){
    const teamHex = (spot.team === 'blue') ? BLUE : RED;
    const s = SIZE();
    const half = s / 2;
    const grp = new THREE.Group();
    grp.position.set(spot.x, groundY, spot.z);

    /* THE BASE IS THE MODEL NOW.

       It used to be a team-coloured cube in a cage of posts. It is now
       assets/basedefendturret.glb — a hull with a working cannon on top — and
       the hit volume (HIT_R, derived from `s`) is still the thing the shell
       test measures, so the model is SCALED ONTO that footprint rather than
       the other way round. What can be shot at and what is drawn stay the same
       object, which is the only reason the old cube was sized from `s` too.

       The GLB arrives asynchronously and may not arrive at all. The plinth and
       the team ring below carry the silhouette in the meantime, so an objective
       is never invisible. */

    /* Plinth. Dark, wider and flatter, so the base reads as a building standing
       on the ground rather than a turret parked on the terrain. */
    const plinthMat = Toon.mat({ color: 0x1b2030, emissive: 0x000000, emissiveIntensity: 0 });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(s * 1.16, s * 0.14, s * 1.16), plinthMat);
    plinth.position.y = s * 0.07;
    plinth.receiveShadow = true;
    grp.add(plinth);

    /* Team ring, painted on the plinth's top face. Footprint marker, fallback
       silhouette, and the surface the hit flash is read on. */
    const coreMat = Toon.mat({
      color: teamHex, emissive: teamHex, emissiveIntensity: 0.55,
      transparent:true, opacity:0.95,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(s * 0.42, s * 0.5, 64), coreMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = s * 0.141;
    ring.renderOrder = 2;
    grp.add(ring);

    /* Ground glow — a soft disc of team colour under the whole thing. */
    const glowTex = _radialGlow();
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(s * 2.6, s * 2.6),
      new THREE.MeshBasicMaterial({
        map: glowTex, color: teamHex, transparent:true, opacity:0.34,
        depthWrite:false, blending:THREE.AdditiveBlending, toneMapped:false,
      })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.05;
    glow.renderOrder = 1;
    grp.add(glow);

    /* The floating HP panel. Drawn to canvas like the Circle's, because it is
       the same problem — a crisp number and bar that always faces the player and
       costs one sprite. */
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 104;
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent:true, depthWrite:false, depthTest:false,
    }));
    sprite.scale.set(s * 1.5, s * 1.5 * (104 / 320), 1);
    sprite.position.y = s * 1.35;
    sprite.renderOrder = 9;
    grp.add(sprite);

    return {
      team: spot.team, teamHex, fromMap: !!spot.fromMap, name: spot.name,
      x: spot.x, z: spot.z, y: groundY,
      hp: MAX_HP(), maxHp: MAX_HP(),
      alive: true, deadAt: 0,
      grp, core: null, plinth, ring, glow, sprite,
      mats: [coreMat, plinthMat],
      tex, canvas, glowTex,
      /* Runtime-only animation state. */
      _flash: 0, _shake: 0, _wobble: Math.random() * Math.PI * 2,
      _smoke: null, _smokeT: 0,
      _drawKey: '',
      /* The cannon. `_rig` is fitted by _attachTurret once the GLB lands; until
         then every turret field below is inert and the base is a static ring. */
      _rig: null, _rigMats: [], _teamMat: coreMat, _owner: null,
      _muzzle: new THREE.Vector3(spot.x, groundY + s * 0.5, spot.z),
      _yaw: 0, _pitch: 0, _target: null,
      _fireCd: 0.8 + Math.random() * 1.4,
    };
  }

  /* ── the base cannon (assets/basedefendturret.glb) ───────────────────── */

  /* ONE MODEL, CLONED PER BASE.

     Both bases are the same GLB and differ only in the `%teamcolor%` material,
     so the file is parsed once and `clone(true)`d. The clone SHARES geometry
     with the prototype on purpose: geometry is identical and static, and
     disposing it when one base dies would corrupt the next base built from the
     same prototype. Only the cloned team materials are per-base, and only those
     are disposed.

     The nodes that matter are the ones the model was authored with:
       turret — the rotating mass (yaw)
       gun    — the barrel (elevation, and the recoil kick back down its own
                axis, exactly what a tank's gun does when it fires)
       Empty  — the muzzle, sitting at the barrel's tip */
  let _proto = null;        // the parsed scene every base clones
  let _protoBox = null;     // its unscaled bounds, for fitting onto SIZE()
  let _loading = false;
  let _loadFailed = false;
  const _tmpV = (typeof THREE !== 'undefined') ? new THREE.Vector3() : null;

  function _cfg(key, dflt){
    const cfg = (typeof GAMEMODES !== 'undefined' && GAMEMODES.baseDefend) || {};
    const v = cfg[key];
    return (typeof v === 'number' && isFinite(v)) ? v : dflt;
  }

  function _modelUrl(){
    const cfg = (typeof GAMEMODES !== 'undefined' && GAMEMODES.baseDefend) || {};
    return cfg.turretModel || 'assets/basedefendturret.glb';
  }

  function _loadTurret(){
    if(_proto || _loading || _loadFailed) return;
    if(typeof THREE === 'undefined') return;
    _loading = true;
    try {
      const Loader = THREE.GLTFLoader || (typeof window !== 'undefined' && window.GLTFLoader);
      if(!Loader) throw new Error('GLTFLoader is not available');
      new Loader().load(_modelUrl(), gltf => {
        _loading = false;
        _proto = gltf.scene || (gltf.scenes && gltf.scenes[0]) || null;
        if(!_proto){ _loadFailed = true; return; }
        _proto.updateMatrixWorld(true);
        _protoBox = new THREE.Box3().setFromObject(_proto);
        /* Bases built while the file was in flight get their cannon now. */
        for(const b of (_state ? _state.bases : [])) if(!b._rig) _attachTurret(b);
      }, undefined, err => {
        _loading = false; _loadFailed = true;
        console.warn('[base] ' + _modelUrl() + ' failed to load:', err);
      });
    } catch(e){
      _loading = false; _loadFailed = true;
      console.warn('[base] ' + _modelUrl() + ' failed to load:', e);
    }
  }

  /* Name lookup that does not care about the exporter's casing: the model was
     described as `empty` and Blender wrote `Empty`. */
  function _findNode(root, name){
    const want = String(name).toLowerCase();
    let hit = null;
    root.traverse(o => { if(!hit && String(o.name || '').toLowerCase() === want) hit = o; });
    return hit;
  }

  function _attachTurret(b){
    if(!_proto || !b || b._rig) return;
    const s = SIZE();
    const rig = _proto.clone(true);

    /* Fit the longer horizontal axis onto the base footprint. The model is
       authored ~2.7 units nose to tail; the cube it replaces was `s` across, and
       HIT_R is derived from `s`, so this is what keeps the drawn gun inside the
       volume a shell actually stops at. */
    const size = new THREE.Vector3();
    if(_protoBox) _protoBox.getSize(size);
    const span = Math.max(size.x || 1, size.z || 1);
    const k = (s * 0.98) / span;
    rig.scale.setScalar(k);
    rig.position.y = s * 0.14;                 // standing on the plinth

    /* TEAM COLOUR. `%teamcolor%` is the one material the model leaves white for
       the game to decide; everything else is authored (metal, running gear) and
       is left alone. It is CLONED first: the prototype's material is shared by
       both bases, so tinting it in place would paint whichever team was built
       last onto both. */
    const teamMats = [];
    rig.traverse(o => {
      if(!o.isMesh) return;
      if(/hitbox/i.test(o.name || '')){ o.visible = false; return; }
      o.castShadow = true; o.receiveShadow = true;
      o.userData.noPhysics = true;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      let changed = false;
      const next = list.map(m => {
        if(!m || !/teamcolor/i.test(m.name || '')) return m;
        const c = m.clone();
        c.name = m.name + '|team';
        if(c.color) c.color.setHex(b.teamHex);
        if(c.emissive){ c.emissive.setHex(b.teamHex); c.emissiveIntensity = 0.28; }
        if('metalness' in c) c.metalness = 0.25;
        if('roughness' in c) c.roughness = 0.5;
        teamMats.push(c);
        changed = true;
        return c;
      });
      if(changed) o.material = Array.isArray(o.material) ? next : next[0];
    });

    const turret = _findNode(rig, 'turret');
    const gun    = _findNode(rig, 'gun');
    const empty  = _findNode(rig, 'empty');

    b.grp.add(rig);
    /* `core` is what the hit flash tints and what a destroyed base removes — the
       model is now that object, so both keep working without a second path. */
    b.core = rig;
    b._rig = {
      root: rig, turret, gun, empty,
      gunHome: gun ? gun.position.clone() : null,
      scale: k,
      recoil: 0,
    };
    b._rigMats = teamMats;
    if(teamMats.length) b._teamMat = teamMats[0];
  }

  /* A BASE GUN'S OWNER IS NOT A TANK, but Shell only asks three things of an
     owner: which team it is on (`Shell.isAlly`, so base shells cannot hit their
     own side), where it is (the fallback hit test skips its owner), and the
     bookkeeping `Tank.takeDamage` does when a shell lands. This stub answers all
     three, which is why a base shell is an ordinary Shell on the ordinary damage
     path — no second projectile type and no second damage rule. */
  function _turretOwner(b){
    if(b._owner) return b._owner;
    b._owner = {
      id: 'baseturret_' + b.team,
      name: (b.team === 'blue' ? 'Blue' : 'Red') + ' base turret',
      team: b.team,
      isBaseTurret: true, isDummy: false, isLocal: false, isBot: false,
      alive: true, hp: 1, maxHp: 1,
      kills: 0, assists: 0, score: 0, damageDealt: 0,
      x: b.x, y: b.y, z: b.z,
      root: { position: { x: b.x, y: b.y, z: b.z } },
      upStats: null,
      _damagedBy: new Map(),
      _chargeSuper(){}, heal(){}, healBy(){}, applyPower(){},
    };
    return b._owner;
  }

  function _fireTurret(b, target){
    if(!_game || !_state || _state._client || _state.winner || !b.alive) return false;
    const R = b._rig;
    if(!R || !b._muzzle) return false;
    const muzzle = b._muzzle.clone();
    const aimY = (target.root ? target.root.position.y : 0) + (target.colOffY || 1.2);
    const dir = new THREE.Vector3(target.x, aimY, target.z).sub(muzzle);
    if(dir.lengthSq() < 1e-4) return false;
    dir.normalize();

    const owner = _turretOwner(b);
    const def = {
      shellSpeed: _cfg('turretShellSpeed', 150),
      shellRange: _cfg('turretRange', 78),
      damage: Math.round(_cfg('turretDamage', 34)),
    };
    const shell = new Shell(owner, muzzle, dir, def, _game.physicsWorld, new THREE.Vector3());
    shell.attach(_game.scene);
    _game.projectiles.push(shell);

    /* KNOCKBACK, the tank's recoil. The gun is kicked back down its own axis
       and eases home in _updateTurret; the brief base shake is the same trick
       the hit reaction uses, so a base firing reads as something heavy having
       happened at that spot even off-screen. */
    R.recoil = 1;
    b._shake = Math.max(b._shake, 0.45);
    if(_game.spawnExplosion) _game.spawnExplosion(muzzle.x, muzzle.y, muzzle.z, b.teamHex, 3, 'boom');
    if(_game.spawnBurst) _game.spawnBurst(muzzle.x, muzzle.y, muzzle.z, {
      count: 10, tex: ['spark', 'ember'], color: b.teamHex, speed: 16, size: 0.7,
      life: 0.3, rise: 2, gravity: 6, blend: 'add',
    });
    if(_game.addShake){
      const me = _game.localTank;
      if(me){
        const d = Math.hypot(me.x - b.x, me.z - b.z);
        if(d < 60) _game.addShake(0.5 * (1 - d / 60));
      }
    }
    return true;
  }

  function _updateTurret(b, dt, t){
    const R = b._rig;
    if(!R) return;

    /* Recoil eases home even on a dead base, so a base that dies mid-kick does
       not leave its barrel hanging off the trunnions. */
    if(R.recoil > 0){
      R.recoil = Math.max(0, R.recoil - dt * 3.2);
      if(R.gun && R.gunHome) R.gun.position.z = R.gunHome.z - R.recoil * R.recoil * 0.55;
    }

    if(!b.alive || _state.winner) return;

    /* Muzzle position, in world space, from the model's own `empty` node. Read
       BEFORE the pose is changed this frame; one frame of lag at 1.9 rad/s is
       under two degrees and the shell is aimed from the same point either way. */
    if(R.empty){
      R.empty.getWorldPosition(_tmpV);
      b._muzzle.copy(_tmpV);
    }

    const range = _cfg('turretRange', 78);
    let best = null, bestD = range * range;
    const tanks = (_game && _game.tanks) || [];
    for(const tk of tanks){
      if(!tk || !tk.alive || tk.dying) continue;
      if(tk.team && tk.team === b.team) continue;
      const dx = tk.x - b.x, dz = tk.z - b.z;
      const d2 = dx * dx + dz * dz;
      if(d2 < bestD){ bestD = d2; best = tk; }
    }
    b._target = best;

    let wantYaw = 0, wantPitch = 0;
    if(best){
      const dx = best.x - b.x, dz = best.z - b.z;
      wantYaw = Math.atan2(dx, dz);
      const horiz = Math.max(0.001, Math.hypot(dx, dz));
      const aimY = (best.root ? best.root.position.y : 0) + (best.colOffY || 1.2);
      wantPitch = Math.atan2(aimY - b._muzzle.y, horiz);
    }

    /* Yaw. Shortest way round, rate-limited, so a base cannot snap-shoot a tank
       that just drove behind it. */
    const yawMax = _cfg('turretTurnSpeed', 1.9) * dt;
    if(R.turret){
      const cur = R.turret.rotation.y;
      const d = Math.atan2(Math.sin(wantYaw - cur), Math.cos(wantYaw - cur));
      R.turret.rotation.y = cur + Math.max(-yawMax, Math.min(yawMax, d));
      b._yaw = R.turret.rotation.y;
    }

    /* Elevation. Rotating the gun by -pitch raises its +Z barrel. */
    const pitchMax = _cfg('turretElevSpeed', 1.3) * dt;
    if(R.gun){
      const cur = R.gun.rotation.x;
      const d = (-wantPitch) - cur;
      R.gun.rotation.x = cur + Math.max(-pitchMax, Math.min(pitchMax, d));
      b._pitch = -R.gun.rotation.x;
    }

    b._fireCd = (b._fireCd || 0) - dt;
    if(!best || b._fireCd > 0) return;

    /* Only shoot what the barrel is actually pointing at. */
    const errYaw = Math.abs(Math.atan2(Math.sin(wantYaw - b._yaw), Math.cos(wantYaw - b._yaw)));
    if(errYaw > 0.14) return;
    if(Math.abs(wantPitch - b._pitch) > 0.22) return;

    if(_fireTurret(b, best)) b._fireCd = _cfg('turretFireInterval', 1.8);
  }

  /* ── the panel above the base ────────────────────────────────────────── */

  function _drawPanel(b, frac){
    const key = Math.round(frac * 100) + '|' + b.team + '|' + (b.alive ? 1 : 0);
    if(key === b._drawKey) return;
    b._drawKey = key;

    const c = b.canvas, x = c.getContext('2d');
    x.clearRect(0, 0, c.width, c.height);
    const col = _hex(b.teamHex);

    /* Frame */
    x.fillStyle = 'rgba(6,9,16,0.78)';
    x.beginPath(); x.roundRect(6, 10, 308, 84, 14); x.fill();
    x.lineWidth = 3;
    x.strokeStyle = b.alive ? col : 'rgba(255,255,255,0.25)';
    x.stroke();

    x.textAlign = 'center';
    x.fillStyle = b.alive ? col : '#8a90a4';
    x.font = 'bold 22px Arial';
    x.fillText((b.team === 'blue' ? 'BLUE' : 'RED') + ' BASE', 160, 40);

    if(!b.alive){
      x.fillStyle = '#ff5b3b';
      x.font = 'bold 26px Arial';
      x.fillText('DESTROYED', 160, 78);
      b.tex.needsUpdate = true;
      return;
    }

    /* Bar: dark track, then the filled portion with a glossy core. */
    const bx = 22, by = 54, bw = 276, bh = 20;
    x.fillStyle = '#15171c';
    x.beginPath(); x.roundRect(bx, by, bw, bh, 10); x.fill();

    const fw = Math.max(0, Math.min(1, frac)) * (bw - 4);
    if(fw > 2){
      x.save();
      x.beginPath(); x.roundRect(bx + 2, by + 2, bw - 4, bh - 4, 8); x.clip();
      x.fillStyle = col;
      x.fillRect(bx + 2, by + 2, fw, bh - 4);
      x.fillStyle = 'rgba(255,255,255,0.34)';
      x.fillRect(bx + 2, by + 2, fw, (bh - 4) * 0.42);
      x.restore();
    }

    x.fillStyle = '#fff';
    x.font = 'bold 17px Arial';
    x.fillText(Math.ceil(b.hp) + ' / ' + b.maxHp, 160, 90);
    b.tex.needsUpdate = true;
  }

  /* ── init / dispose ──────────────────────────────────────────────────── */

  function init(game, marks, ctx){
    _game = game;
    const spots = _resolvePlacements(marks, ctx);

    /* Sit each base on the ground under it rather than at the marker's own Y.
       GLB spawn markers carry y = 0 and the terrain is frequently not at 0
       (paperland's floor sits below the origin), so a base placed on the raw
       marker Y is buried — and a buried base cannot be seen, aimed at, or
       believed to be there.

       One downward ray per base, taken after the trimesh exists. If it misses,
       the marker's own Y is used, which is correct for the common case of a
       flat map authored with its floor at the origin. */
    const groundY = (spot) => {
      const fallback = (ctx && (ctx.box ? ctx.box.min.y : ctx.spawnY)) || 0;
      try {
        const ray = new THREE.Raycaster(
          new THREE.Vector3(spot.x, fallback + 400, spot.z),
          new THREE.Vector3(0, -1, 0), 0, 900
        );
        /* Sprites in the scene need a camera to raycast against; without one
           three.js logs an error per sprite. They are skipped below anyway. */
        ray.camera = _game.camera;
        const hits = ray.intersectObject(_game.scene, true);
        for(const h of hits){
          const o = h.object;
          if(!o || !o.visible || o.isSprite || o.isPoints || o.isLine) continue;
          if(o.userData && o.userData.noPhysics) continue;
          /* Skip anything already inside another base. */
          if(_state && _state.bases.some(b => b.grp === o || b.core === o)) continue;
          if(isFinite(h.point.y)) return h.point.y;
        }
      } catch(e){}
      return (spot.y != null) ? spot.y : fallback;
    };

    _state = { bases: [], winner: null, endedAt: 0, _client: false };
    /* Start the cannon model now; it attaches itself to every base that exists
       when it lands (see _loadTurret), so the build loop below does not wait. */
    _loadTurret();
    for(const spot of spots){
      const b = _buildBase(spot, groundY(spot));
      _state.bases.push(b);
      _game.scene.add(b.grp);
      if(_proto) _attachTurret(b);
    }

    /* HUD. */
    const hud = document.getElementById('base-hud');
    if(hud) hud.classList.remove('hidden');

    console.log('[base] bases placed:', _state.bases.map(b =>
      b.team + (b.fromMap ? ' (map: ' + b.name + ')' : ' (auto)')).join(', '));
    return _state;
  }

  function _kill(b){
    if(!b || !_game || !_game.scene) return;
    if(!b.grp) return;
    _game.scene.remove(b.grp);
    /* The cannon shares its geometry with the prototype every base clones from,
       so the rig leaves the group BEFORE the geometry sweep below — otherwise a
       match ending would dispose buffers the next match's bases still draw. */
    if(b._rig && b._rig.root && b._rig.root.parent) b._rig.root.parent.remove(b._rig.root);
    const seen = new Set();
    b.grp.traverse(o => {
      if(o.geometry && !seen.has(o.geometry)){ seen.add(o.geometry); o.geometry.dispose(); }
    });
    for(const m of b.mats) if(m) m.dispose();
    /* Only the CLONED team materials are per-base (one per base); the rest of
       the rig's materials belong to the shared prototype and must survive. */
    if(b._rigMats) for(const m of b._rigMats) if(m) m.dispose();
    b._rigMats = null; b._rig = null; b._owner = null;
    if(b.sprite && b.sprite.material) b.sprite.material.dispose();
    if(b.tex) b.tex.dispose();
    if(b.glowTex) b.glowTex.dispose();
    if(b.glow && b.glow.material) b.glow.material.dispose();
    /* The wreck smoke is a plain THREE.Group, not a base -- passing it to
       _kill() read `.grp` off it and threw, so after any match where a base
       was destroyed, the NEXT match's start crashed in dispose() and dropped
       the player back to the main menu right after the map vote. */
    if(b._smoke){
      _game.scene.remove(b._smoke);
      b._smoke.traverse(o => {
        if(o.geometry) o.geometry.dispose();
        if(o.material) o.material.dispose();
      });
      b._smoke = null;
    }
  }

  function dispose(){
    if(_state) for(const b of _state.bases) _kill(b);
    const hud = document.getElementById('base-hud');
    if(hud) hud.classList.add('hidden');
    _hudEls = null; _hudKey = '';
    _state = null; _game = null;
  }

  function getState(){ return _state; }

  /* ── damage ──────────────────────────────────────────────────────────── */

  /* THE ONE PLACE BASE HEALTH MOVES.

     Called from projectile.js for direct fire and from artillery splash. It
     takes the damage and the shooter rather than deciding whether the hit is
     legal, because the "is this allowed" rules differ between the two callers
     and duplicating them here is how a mode ends up with friendly fire nobody
     asked for.

     Returns true when a base was actually hit, which is the projectile's signal
     that the shell has been consumed. */
  function damage(b, amount, fromTank){
    if(!b || !b.alive || !_state || _state.winner) return false;
    if(amount <= 0) return false;

    b.hp -= amount;
    b._flash = 1;
    b._shake = 1;

    /* Credit the shooter. This is what the results screen and the battle cash
       read, and a base is worth far more damage than a tank — without this the
       winning blow would score nothing at all. */
    if(fromTank && fromTank !== b){
      fromTank.damageDealt = (fromTank.damageDealt || 0) + amount;
      if(!fromTank._damagedBy) fromTank._damagedBy = new Map();
      fromTank._damagedBy.set(b, (fromTank._damagedBy.get(b) || 0) + amount);
    }

    if(b.hp <= 0){
      b.hp = 0;
      b.alive = false;
      b.deadAt = _game ? (_game.time || 0) : 0;
      _onBaseDestroyed(b);
    }
    return true;
  }

  /* ── the bang ────────────────────────────────────────────────────────── */

  /* A BASE IS AN OBJECTIVE, so its death has to be the loudest thing in the
     match. It is the SAME explosion a destroyed tank gets — CartoonFX, the
     pooled fire/smoke/debris/shock-ring system `Game._killVfx` uses — scaled
     up to the base's own footprint and fired in stages: the hull goes first,
     then a couple of secondary blasts a beat later as the turret comes apart,
     and the wreck smoke the base already keeps for the rest of the match.

     Staged rather than simultaneous: everything in one frame reads as a single
     sprite, while three blasts 0.1-0.4s apart read as a machine coming apart. */
  function _blowUp(b){
    if(!b || !_game || !_game.scene) return;
    const s = SIZE();
    const gy = b.y;
    const core = gy + s * 0.55;
    const fx = (typeof CartoonFX !== 'undefined' && CartoonFX.explosion) ? CartoonFX.explosion : null;
    const blast = (x, y, z, radius) => {
      if(fx) fx(_game.scene, x, y, z, radius, { groundY: gy });
      else if(_game.spawnExplosion) _game.spawnExplosion(x, y, z, 0xffb347, Math.round(radius * 2.2), 'boom');
    };

    /* The hit itself, at hull height. */
    blast(b.x, core, b.z, s * 1.15);

    const stages = [
      [0.10, 0.85, 0.28],
      [0.24, 1.00, 0.06],
      [0.42, 0.62, 0.46],
    ];
    for(const st of stages){
      setTimeout(() => {
        if(!_game || !_game.scene) return;
        blast(b.x + (Math.random() - 0.5) * s * 0.3, gy + s * st[2],
              b.z + (Math.random() - 0.5) * s * 0.3, s * st[1]);
      }, st[0] * 1000);
    }

    /* Extra layers on top of the cartoon blast: a white-hot flash, a shower of
       sparks, and a column of smoke that outlives the fire. */
    if(_game.spawnExplosion) _game.spawnExplosion(b.x, core, b.z, 0xfff2d0, 34, 'boom');
    if(_game.spawnBurst){
      _game.spawnBurst(b.x, core, b.z, {
        count: 42, tex: ['spark', 'ember'], speed: 30, size: 0.9, life: 1.1,
        rise: 8, gravity: 22, blend: 'add',
      });
      _game.spawnBurst(b.x, gy + s * 0.3, b.z, {
        count: 28, tex: 'smoke', speed: 6, size: 2.6, life: 2.8, rise: 5, gravity: -0.8,
        grow: 3.4, blend: 'normal', fade: 0.55,
      });
    }

    /* THE CAMERA. Worth feeling from across the map: a longer reach than a tank
       kill (75) and a harder kick up close. */
    if(_game.addShake){
      const me = _game.localTank;
      const d = me ? Math.hypot(me.x - b.x, me.z - b.z) : 999;
      const reach = 140;
      if(d < reach) _game.addShake(8.0 * (1 - d / reach) * (1 - d / reach));
    }
  }

  function _onBaseDestroyed(b){
    if(!b || !_state) return;
    b.alive = false;

    /* The core is REMOVED, not just hidden: a base at zero health that is still
       standing there looks like the hit did not count, and the player will keep
       shooting it. What is left is the plinth and the trim, so the wreck still
       marks where the objective was. */
    if(b.core && b.core.parent) b.core.parent.remove(b.core);
    b.core = null;

    if(_game) _blowUp(b);

    /* THE MATCH IS OVER — and the winner is the OTHER team.

       Getting this backwards is the obvious mistake and it would hand the match
       to the side that just lost, so it is worth stating: a base at zero health
       means the team that OWNED it lost. */
    const winner = (b.team === 'blue') ? 'red' : 'blue';
    _finish(winner, b.team);
  }

  function _finish(winnerTeam, loserTeam){
    if(!_state || _state.winner) return;

    /* A CLIENT DOES NOT DECIDE THE MATCH — and the guard has to come BEFORE the
       winner is recorded, not after it.

       It used to sit below `_state.winner = winnerTeam`, which meant a client
       that damaged a base locally latched its OWN answer. That is not a
       cosmetic disagreement: applyHostSnapshot only accepts the host's winner
       `if(s.winner && !_state.winner)`, so a latch here makes the client
       IGNORE the host's real verdict and keep the wrong one. The client would
       then show a match as won by the team that lost it.

       Reaching this path at all on a client should be impossible — the host
       owns damage — so this is a guard on a bug rather than a design. */
    if(_state._client) return;

    _state.winner = winnerTeam;
    _state.endedAt = _game ? (_game.time || 0) : 0;
    if(!_game) return;

    const myTeam = (_game.localTank && _game.localTank.team) || 'blue';
    const won = (myTeam === winnerTeam);
    /* Guarded, unlike most of the calls to Menu in this codebase. This one runs
       from inside a damage handler, so a throw here does not merely lose a
       toast — it unwinds the rest of _onBaseDestroyed, which has already
       removed the core and committed the winner, leaving the match decided and
       silent. The toast is worth a typeof; the state change is not worth
       risking. */
    try {
      if(typeof Menu !== 'undefined' && Menu.toast){
        Menu.toast((_game._displaySide ? _game._displaySide(winnerTeam) : winnerTeam) === 'blue'
          ? 'Blue team wins! Enemy base destroyed!'
          : 'Red team wins! Enemy base destroyed!');
      }
    } catch(e){}

    /* Tell the match server, so a networked match ends for everyone at once and
       the clients show the same results screen the host does. */
    try {
      if(typeof Net !== 'undefined' && Net.sendMatchEnd) Net.sendMatchEnd({ winnerTeam, reason: 'base' });
    } catch(e){}

    setTimeout(() => {
      if(!_game || !_game.running) return;
      _game._awardBattleCash({
        damage: _game.localTank ? (_game.localTank.damageDealt || 0) : 0,
        assists: _game.localTank ? (_game.localTank.assists || 0) : 0,
        kills:  _game.localTank ? (_game.localTank.kills || 0) : 0,
        won,
      });
      _game._showResults({ outcome: won ? 'win' : 'loss', headline: won ? 'VICTORY' : 'DEFEAT' });
    }, 2500);
  }

  /* THE CALLBACK projectile.js LOOKS FOR. Same shape as _gladBoxHit, on
     purpose: that one is the established way a mode makes a shell stop at
     something that is not a tank, and matching it keeps both hooks readable
     side by side in the projectile update.

     A hitbox, not a collider. The bases have no rigid body, so this is a 2D
     distance test against the shell's path position — which is exactly how
     _gladBoxHit works and why adding real physics to a static objective would
     be a change of approach, not a detail. */
  function hitByShell(shell){
    if(!_state || _state.winner || !shell || shell.dead) return false;
    const r = HIT_R();
    for(const b of _state.bases){
      if(!b.alive) continue;
      /* NO FRIENDLY FIRE ON YOUR OWN BASE. A shell that leaves your own base
         area must not damage it — otherwise a defender sitting behind their own
         base chips it down every time they fire, and the mode quietly becomes
         self-defeat for whoever hides best. */
      if(shell.owner && shell.owner.team && b.team === shell.owner.team) continue;
      const dx = shell.x - b.x, dz = shell.z - b.z;
      const rr = r + (shell.radius || 0.4);
      if(dx * dx + dz * dz < rr * rr){
        const dmg = shell.damage || 0;
        damage(b, dmg, shell.owner);
        if(_game){
          _game.spawnExplosion(shell.x, 1.2, shell.z, b.teamHex, 6, 'boom');
          if(shell.owner === _game.localTank) _game.spawnHitMarker && _game.spawnHitMarker();
        }
        return true;
      }
    }
    return false;
  }

  /* Artillery splash. Separate from hitByShell because the blast is an AREA and
     not a contact, so it falls off with distance and cannot simply consume the
     shell — the shell lands, bursts, and damages whatever is near it. */
  function splashAt(x, z, radius, maxD, minD, owner){
    if(!_state || _state.winner) return false;
    let any = false;
    for(const b of _state.bases){
      if(!b.alive) continue;
      if(owner && owner.team && b.team === owner.team) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if(d > radius) continue;
      /* Linear ramp, matching the tank splash in projectile.js. A blast that lands
         ON the base should be worth more than one that clips its edge, and the
         same curve for both means a player can learn it. */
      const f = 1 - (d / radius);
      const dmg = (minD + (maxD - minD) * f) * 1.5;
      damage(b, dmg, owner);
      any = true;
    }
    return any;
  }

  /* Flamethrower. Inferno has no shell, so neither hook above ever saw it and
     an Inferno could not hurt a base at all. Same cone test the flame uses
     for tanks (along the barrel, within its half-angle), widened by the base's
     own radius because a base is big; damage per call, the caller scales by dt. */
  function coneAt(x, z, dirX, dirZ, range, tanHalf, dmgAtDist, owner){
    if(!_state || _state.winner) return false;
    /* One flame per tank per frame. A flamethrower keeps several overlapping
       cones alive at once, and each used to burn the base on its own -- an
       Inferno took a 1000 HP base to 148 in three seconds. */
    const frame = (_game && _game._frameNo) || 0;
    if(owner){
      if(owner._baseFlameFrame === frame) return false;
      owner._baseFlameFrame = frame;
    }
    const r = HIT_R();
    let any = false;
    for(const b of _state.bases){
      if(!b.alive) continue;
      if(owner && owner.team && b.team === owner.team) continue;
      const dx = b.x - x, dz = b.z - z;
      const dist = Math.hypot(dx, dz);
      if(dist - r > range) continue;
      const along = dx * dirX + dz * dirZ;
      if(along <= 0) continue;
      const perp = Math.sqrt(Math.max(0, dist * dist - along * along));
      if(perp > along * tanHalf + r) continue;
      /* x0.3: the flame's point-blank rate is tuned for 200 HP tanks; on a
         base that comes to ~50 HP/s, in line with the shell tanks. */
      damage(b, dmgAtDist(Math.max(0, dist - r)) * 0.3, owner);
      any = true;
    }
    return any;
  }

  /* ── the frame ───────────────────────────────────────────────────────── */

  function update(dt){
    if(!_state || !_game) return;
    const t = _game.time || 0;

    for(const b of _state.bases){
      /* Wreck smoke, started once when the base dies. */
      if(!b.alive && !b._smoke && _game.scene && typeof THREE !== 'undefined'){
        const g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({
          color: 0x2a2a30, transparent:true, opacity:0.30, depthWrite:false,
        });
        for(let i = 0; i < 5; i++){
          const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(SIZE() * 0.22, 1), mat);
          puff.position.set((Math.random() - 0.5) * SIZE() * 0.5,
                           SIZE() * (0.2 + i * 0.14),
                           (Math.random() - 0.5) * SIZE() * 0.5);
          puff.userData.phase = Math.random() * Math.PI * 2;
          puff.userData.y0 = puff.position.y;
          g.add(puff);
        }
        g.position.set(b.x, b.y, b.z);
        _game.scene.add(g);
        b._smoke = g;
        b._smokeMat = mat;
      }
      if(b._smoke && b._smokeMat){
        b._smokeMat.opacity = Math.max(0, 0.30 - (t - b.deadAt) * 0.04);
        for(const p of b._smoke.children){
          p.position.y = p.userData.y0 + Math.sin(t * 0.9 + p.userData.phase) * 0.5 + (t - b.deadAt) * 0.25;
          p.rotation.y += dt * 0.4;
        }
      }

      if(!b.alive){ _drawPanel(b, 0); continue; }

      /* Hit flash: the core goes white and settles back over ~0.25s. Colour is
         restored from the stored team hex every frame rather than by lerping
         toward it, so a rapid second hit cannot leave the base stuck pale. */
      if(b._flash > 0){
        b._flash = Math.max(0, b._flash - dt * 4);
        /* The model's team material, when there is one; the ring before that. */
        const m = b._teamMat || (b.core && b.core.material);
        if(m && m.color){
          m.color.setHex(WHITE).lerp(new THREE.Color(b.teamHex), 1 - b._flash);
          if(m.emissive) m.emissive.setHex(WHITE).lerp(new THREE.Color(b.teamHex), 1 - b._flash);
        }
      }

      /* Impact shake, decaying. */
      if(b._shake > 0){
        b._shake = Math.max(0, b._shake - dt * 3.2);
        const a = Math.sin(t * 60) * b._shake * 0.28;
        b.grp.position.x = b.x + a;
        b.grp.position.z = b.z + Math.cos(t * 54) * b._shake * 0.28;
      } else if(b.grp.position.x !== b.x){
        b.grp.position.set(b.x, b.y, b.z);
      }

      /* Panel redraw, gated on the value having changed. */
      _drawPanel(b, b.hp / b.maxHp);

      /* The cannon: aim, fire, recoil. */
      _updateTurret(b, dt, t);
    }

    _updateHud();
  }

  /* ── HUD ─────────────────────────────────────────────────────────────── */

  function _updateHud(){
    if(!_state) return;
    const hud = document.getElementById('base-hud');
    if(!hud) return;

    if(!_hudEls){
      _hudEls = {
        mine:  document.getElementById('base-hud-mine-fill'),
        mineN: document.getElementById('base-hud-mine-num'),
        mineT: document.getElementById('base-hud-mine-team'),
        theirs:  document.getElementById('base-hud-theirs-fill'),
        theirsN: document.getElementById('base-hud-theirs-num'),
        theirsT: document.getElementById('base-hud-theirs-team'),
      };
      if(!_hudEls.mine) return;   /* markup missing; stay silent rather than throw */
    }

    /* RELATIVE, ALWAYS. Left is YOUR base and right is THEIRS, whatever the
       teams are actually called — the same rule the Circle's ring and its panel
       follow, for the same reason: a panel that labels the player's own base RED
       is a panel that tells them the wrong thing to protect. The COLOURS come
       from Game._displayColor so they match the rest of the HUD; the LABELS are
       fixed words, because here they mean "yours" and "theirs" rather than team
       ids. */
    const myTeam = (_game && _game.localTank && _game.localTank.team) || 'blue';
    const enemy  = myTeam === 'blue' ? 'red' : 'blue';
    const mine   = _state.bases.find(b => b.team === myTeam);
    const theirs = _state.bases.find(b => b.team === enemy);

    const myFrac = mine ? Math.max(0, mine.hp / mine.maxHp) : 0;
    const thFrac = theirs ? Math.max(0, theirs.hp / theirs.maxHp) : 0;

    const key = Math.round(myFrac * 200) + '|' + Math.round(thFrac * 200) + '|' +
                (mine && !mine.alive ? 1 : 0) + '|' + (theirs && !theirs.alive ? 1 : 0) +
                '|' + (mine ? mine.fromMap : 0) + '|' + (theirs ? theirs.fromMap : 0);
    if(key === _hudKey) return;
    _hudKey = key;

    const col = (t) => (_game && _game._displayColor) ? _game._displayColor(t) : (t === 'blue' ? BLUE : RED);
    const dead = (b) => !b || !b.alive;

    if(_hudEls.mine){
      _hudEls.mine.style.width = (myFrac * 100).toFixed(1) + '%';
      _hudEls.mine.style.background = dead(mine) ? '#5a5f6b' : _hex(col(myTeam));
      _hudEls.mineN.textContent = mine ? (dead(mine) ? 'DESTROYED' : Math.ceil(mine.hp) + ' HP') : '—';
      /* A base placed by the fallback rather than by the map is worth saying so,
         quietly: a designer looking at a screenshot should be able to tell that
         the map has no `base` entity without reading the console. */
      _hudEls.mineT.textContent = (mine && !mine.fromMap) ? 'AUTO-PLACED' : 'MAP ENTITY';
    }
    if(_hudEls.theirs){
      _hudEls.theirs.style.width = (thFrac * 100).toFixed(1) + '%';
      _hudEls.theirs.style.background = dead(theirs) ? '#5a5f6b' : _hex(col(enemy));
      _hudEls.theirsN.textContent = theirs ? (dead(theirs) ? 'DESTROYED' : Math.ceil(theirs.hp) + ' HP') : '—';
      _hudEls.theirsT.textContent = (theirs && !theirs.fromMap) ? 'AUTO-PLACED' : 'MAP ENTITY';
    }
  }

  /* ── networking ──────────────────────────────────────────────────────── */

  /* The host is authoritative over base health exactly as it is over tank
     health: clients send input, not damage. Everything a client needs to draw
     the same fight is here, and nothing else — positions are static, so only the
     numbers that change are worth the bytes at 12Hz. */
  function snapshot(){
    if(!_state) return null;
    return {
      bases: _state.bases.map(b => ({ team: b.team, hp: b.hp, alive: b.alive })),
      winner: _state.winner,
    };
  }

  function applyHostSnapshot(s){
    if(!s || !s.bases) return;
    /* The client may not have opened the arena yet — the first snapshot can
       arrive before the map finishes loading. Building the mode here would put
       bases at the origin of an empty scene; the arena's own init will build
       them from the map a moment later and the next snapshot fills in the
       numbers. */
    if(!_state) return;

    for(const rec of s.bases){
      const b = _state.bases.find(x => x.team === rec.team);
      if(!b) continue;
      b.hp = rec.hp;
      /* Death is applied through the same path a local hit uses, minus the
         explosion: the client is being told this already happened, so playing
         the bang here would fire it once per snapshot for every player. */
      if(rec.alive === false && b.alive){
        b.alive = false; b.hp = 0; b.deadAt = _game ? (_game.time || 0) : 0;
        if(b.core && b.core.parent) b.core.parent.remove(b.core);
        b.core = null;
        b._drawKey = '';
      }
    }

    if(s.winner && !_state.winner){
      /* Marked as the host's answer, not decided locally: _finish() is what pays
         out and shows results, and on a client that has to be the host's
         matchend message instead (see _armNetMode's Net.onMatchEnd). */
      _state.winner = s.winner;
    }
  }

  /* Mark this instance as a client replica. Called once by the arena starter
     when Game is running as a client, so a locally-simulated hit can never
     declare a winner the host disagrees with. */
  function setClient(v){ if(_state) _state._client = !!v; }

  /* Where a bot on `team` should shoot. Returns null when the enemy base is
     already down or this is not a Base Defend match. bot.js asks for it. */
  function botTargetFor(team){
    if(!_state || _state.winner) return null;
    const enemy = (team === 'blue') ? 'red' : 'blue';
    const b = _state.bases.find(x => x.team === enemy);
    if(!b || !b.alive) return null;
    return { x: b.x, z: b.z, radius: HIT_R(), team: enemy, isBase: true, base: b };
  }

  return {
    init, update, dispose, getState, damage, hitByShell, splashAt, coneAt,
    snapshot, applyHostSnapshot, setClient, botTargetFor,
    HIT_R,
  };
})();
