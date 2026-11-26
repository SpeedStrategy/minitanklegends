/* ============================================================================
   PROTOTYPE PARK — the hidden test map.

   HOW IT IS FOUND. Type  prototype1  anywhere while you are playing (the
   keystrokes are buffered and ignored while you are typing in a text field, so
   this cannot fire from a chat box). The park is built in the world you are in
   rather than being a separate GLB: a floating grid platform with ramps,
   stairs, a gap jump, a spiral tower, a bowl and a launch ramp, all real Rapier
   colliders the drive can climb, jump and roll off.

   IT HAS AN ARENA OF ITS OWN. Typing the code now calls
   Game.startPrototypePark(), which tears the current match down and puts up an
   EMPTY void arena with one tank in it — no map, no bots, no objectives — and
   then builds this platform on it. That is what it always described, but the
   first version dropped the park into whatever was already running (and, from
   the hangar, started a whole Base Defend match to have somewhere to put it),
   so "prototype1" showed Paperland, ten bots and a working Base Defend.

   FALLING OFF = BACK ON THE PAD. With no map there is nothing under the
   platform, so tick() (called from Game's update while the park is live)
   catches a hull that has dropped below the pad and respawns it on the start
   line, full health, at rest.

   WHY IT IS BUILT HERE AND NOT AS A MAP FILE. Every map in this game is a .glb
   with an authored trimesh; adding one would mean shipping a model and a map
   entry that the voting screen, the bases and the fog would all have to know
   about. The park is a testing toy, so it is a set of static boxes dropped into
   whatever match is already running — no new map entry, no new collision path,
   nothing for the rest of the game to learn.

   IT IS ALSO THE PHYSICS TUNER'S HOME. Entering the code opens the live
   handling editor (js/physics-tuner.js); F9 toggles it afterwards.
   ========================================================================== */
(function(){
  if(window.PrototypePark) return;

  const CODE = 'prototype1';
  let buffer = '';
  let group = null;
  let built = [];            /* {body, col, mesh} for teardown */
  let banner = null;
  /* The pad's centre while the park is standing, and whether it is: both are
     what tick() needs to know when a hull has fallen out of the world. */
  let origin = null;
  let active = false;

  function game(){ return (window.Menu && Menu.game) || window.game || null; }

  function toast(msg, ms){
    if(!banner){
      banner = document.createElement('div');
      banner.style.cssText = [
        'position:fixed','left:50%','top:14px','transform:translateX(-50%)','z-index:9600',
        'padding:9px 16px','border-radius:8px','font:600 11.5px/1.3 Consolas,monospace',
        'letter-spacing:1.2px','color:#bfe9ff','background:rgba(10,16,22,.92)',
        'border:1px solid rgba(120,200,255,.35)','box-shadow:0 10px 30px rgba(0,0,0,.5)',
        'pointer-events:none','transition:opacity .25s'
      ].join(';');
      document.body.appendChild(banner);
    }
    banner.textContent = msg;
    banner.style.opacity = '1';
    clearTimeout(banner._t);
    banner._t = setTimeout(() => { if(banner) banner.style.opacity = '0'; }, ms || 2600);
  }

  /* -- geometry helpers ---------------------------------------------------- */

  /* One static box. `rotX` is a rotation about X (a ramp's pitch), applied to
     the body so the collider and the mesh share one transform. */
  function box(g, cx, cy, cz, sx, sy, sz, rotX, tint){
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const mat = new THREE.MeshStandardMaterial({
      color: tint || 0x232f3b, metalness: 0.18, roughness: 0.72,
      emissive: 0x0a1b26, emissiveIntensity: 0.55,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.position.set(cx, cy, cz);
    if(rotX) mesh.rotation.x = rotX;
    group.add(mesh);
    /* A hairline wire over the slab: the "prototype" read, and it makes the
       edges of a ramp legible against the terrain at speed. */
    try {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: 0x2fa8ff, transparent: true, opacity: 0.38 })
      );
      edges.position.copy(mesh.position);
      edges.rotation.copy(mesh.rotation);
      group.add(edges);
    } catch(e){}

    if(g && g.physicsWorld && typeof RAPIER !== 'undefined'){
      try {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), rotX || 0);
        const rb = g.physicsWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz)
            .setRotation({ x:q.x, y:q.y, z:q.z, w:q.w }));
        const col = g.physicsWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(sx/2, sy/2, sz/2).setFriction(1.35).setRestitution(0.02), rb);
        col.userData = { type:'park' };
        built.push({ rb, col, mesh });
      } catch(e){ console.warn('[park] collider failed', e); }
    }
  }

  /* A ramp whose LOW end is at (x, y, z) and which rises along +Z.
     `angle` in degrees; the slab is `len` long and `wide` across. */
  function ramp(g, x, y, z, angle, len, wide, tint){
    const a = angle * Math.PI / 180;
    const t = 0.7;                                 /* slab thickness           */
    const cx = x;
    const cy = y + (len/2) * Math.sin(a) + (t/2) * Math.cos(a);
    const cz = z + (len/2) * Math.cos(a);
    box(g, cx, cy, cz, wide, t, len, -a, tint);
    /* Returns the top of the ramp, so courses can be chained without the
       caller re-deriving the trig. */
    return { x: cx, y: y + len * Math.sin(a), z: z + len * Math.cos(a) };
  }

  function platform(g, x, y, z, w, l, tint){
    box(g, x, y - 0.5, z, w, 1, l, 0, tint);
    return { x, y, z };
  }

  /* -- the course ---------------------------------------------------------- */
  function build(){
    const g = game();
    if(!g || !g.scene) return false;
    clear();
    group = new THREE.Group();
    group.name = 'prototypePark';
    g.scene.add(group);

    const t = g.localTank || (g.tanks && g.tanks[0]) || null;
    const px = t ? t.x : 0;
    const pz = t ? t.z : 0;
    const py = t ? ((t.root && t.root.position.y) || 0) : 0;
    /* Dropped in front of the player and lifted clear of whatever terrain is
       there, so the pad is always flat and always reachable. */
    const OX = px + Math.sin(t ? t.heading : 0) * 40;
    const OZ = pz + Math.cos(t ? t.heading : 0) * 40;
    const OY = py + 6;

    /* 0. THE PAD — 130 x 130, the floor everything else stands on. */
    platform(g, OX, OY, OZ, 130, 130, 0x1b2530);

    /* 1. THE SPEED STRAIGHT — flat, 110 long, for top-speed runs and for
          watching a maxSpeed change actually do something. */
    platform(g, OX, OY, OZ + 0, 18, 110, 0x202a35);

    /* 2. A LADDER OF RAMPS up the left side: gentle, medium, steep. */
    const r1 = ramp(g, OX - 40, OY, OZ - 55, 12, 70, 10);
    platform(g, OX - 40, r1.y, r1.z + 8, 14, 18, 0x243140);
    const r2 = ramp(g, OX - 14, OY, OZ - 55, 25, 46, 10);
    platform(g, OX - 14, r2.y, r2.z + 8, 14, 16, 0x243140);
    const r3 = ramp(g, OX + 12, OY, OZ - 55, 40, 26, 10);
    platform(g, OX + 12, r3.y, r3.z + 6, 14, 14, 0x243140);
    /* ...and the cannon, which will clear the tower if the engine is up to it. */
    ramp(g, OX + 40, OY, OZ - 55, 58, 18, 9, 0x2a3a4a);

    /* 3. STAIRS — eight 0.9 steps, the step-climb test. Each box runs from the
          pad up to its own tread, so there is no gap behind a step. */
    for(let i = 0; i < 8; i++){
      const h = (i + 1) * 0.9;
      box(g, OX - 55, OY + h / 2, OZ - 10 + i * 2.2, 12, h, 2.2, 0, 0x243140);
    }

    /* 4. THE GAP JUMP — pad, a 16-unit hole, a landing pad. */
    platform(g, OX, OY + 0.9, OZ + 34, 22, 16, 0x243140);
    platform(g, OX, OY + 0.9, OZ + 66, 22, 18, 0x243140);

    /* 5. THE TOWER — five ledges spiralling up, each 2.6 higher. */
    for(let i = 0; i < 5; i++){
      const a = i * 1.15;
      const r = 13;
      box(g, OX - 58 + Math.cos(a) * r, OY + 1.8 + i * 2.6, OZ - 40 + Math.sin(a) * r,
          9, 0.8, 9, 0, 0x28374a);
    }

    /* 6. THE BOWL — two 30° faces looking at each other. */
    ramp(g, OX + 46, OY, OZ + 4, 30, 22, 16, 0x2a3a4a).x;
    ramp(g, OX + 46, OY, OZ + 44, -30, 22, 16, 0x2a3a4a);

    /* 7. A BANKED TURN — a long slab tilted sideways as well · not needed for
          the sim, but a slope the drive has to hold a line on. */
    (function(){
      const bank = 0.28;
      const geo = new THREE.BoxGeometry(16, 0.7, 40);
      const mat = new THREE.MeshStandardMaterial({ color: 0x263444, metalness: 0.2, roughness: 0.7 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(OX - 20, OY + 2.2, OZ + 58);
      mesh.rotation.set(0, 0.5, bank);
      group.add(mesh);
      if(g.physicsWorld && typeof RAPIER !== 'undefined'){
        try {
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, bank, 'YXZ'));
          const rb = g.physicsWorld.createRigidBody(
            RAPIER.RigidBodyDesc.fixed().setTranslation(mesh.position.x, mesh.position.y, mesh.position.z)
              .setRotation({ x:q.x, y:q.y, z:q.z, w:q.w }));
          const col = g.physicsWorld.createCollider(
            RAPIER.ColliderDesc.cuboid(8, 0.35, 20).setFriction(1.35), rb);
          col.userData = { type:'park' };
          built.push({ rb, col, mesh });
        } catch(e){}
      }
    })();

    /* Put the player on the pad, facing down the straight, at rest.

       NOT ONCE. A match that is still in its countdown runs _alignSpawns every
       frame and would drop the hull straight back on its start point (the first
       version of this teleported once and the tank ended up in the sky over the
       spawn ring). So the placement is retried for a few seconds until it
       sticks, and the tank's own spawn point is moved too — otherwise its next
       respawn would be back on the map instead of in the park. */
    const startZ = OZ - 46;
    g._parkOrigin = { x: OX, y: OY, z: OZ };
    origin = { x: OX, y: OY, z: OZ };
    active = true;
    if(t){
      t._spawnPos = { x: OX, y: OY + 2.2, z: startZ };
      t._spawnHeading = 0;
      placeTank(g, t, OX, OY + 2.2, startZ, 0, 12);
    }
    return true;
  }

  /* Retry a teleport until the world stops moving the hull back: every attempt
     is cheap, and it gives up quietly after `tries` frames' worth of time. */
  function placeTank(g, t, x, y, z, heading, tries){
    if(!t || !t._physBody) return;
    try {
      t._physBody.setTranslation({ x, y, z }, true);
      t._physBody.setLinvel({ x:0, y:0, z:0 }, true);
      t._physBody.setAngvel({ x:0, y:0, z:0 }, true);
      const half = heading * 0.5;
      t._physBody.setRotation({ x:0, y:Math.sin(half), z:0, w:Math.cos(half) }, true);
      t.heading = heading;
      if(!t.alive && !t.dying) t.alive = true;
    } catch(e){ return; }
    if(!(tries > 0)) return;
    setTimeout(() => {
      /* The park can be torn down inside those 260ms (the player leaves, or types
         the code again), and a retry must not drag a hull around afterwards. */
      if(!t._physBody || !active) return;
      const p = t._physBody.translation();
      const d = Math.hypot(p.x - x, p.z - z);
      /* Settled: within a couple of units and on the pad. */
      if(d < 3 && Math.abs(p.y - y) < 3) return;
      placeTank(g, t, x, y, z, heading, tries - 1);
    }, 260);
  }

  /* -- falling out of the park --------------------------------------------- */

  /* THE ONLY THING UNDER THE PAD IS NOTHING.

     There is no map in a park arena, so a hull that drives off the edge falls
     for as long as it likes. Six pad-heights is well past any of the jumps and
     well short of "gone" — enough that a tank on the launch ramp's flight is
     never snapped back mid-air. The respawn goes through Tank.respawn(), which
     restores the hull, the gun and the physics body in one place, and then
     places it on the start line the park wrote into the tank's spawn point. */
  function tick(dt){
    if(!active || !origin) return;
    const g = game();
    const t = g && g.localTank;
    if(!t || !t._physBody || !t.alive || t.dying) return;
    let y = null;
    try { y = t._physBody.translation().y; } catch(e){ y = null; }
    if(y == null || !isFinite(y)) y = t.y;
    if(!isFinite(y)) return;
    if(y > origin.y - 60) return;
    respawnOnPad(g, t);
  }

  function respawnOnPad(g, t){
    const sp = (t._spawnPos && isFinite(t._spawnPos.x)) ? t._spawnPos
             : { x: origin.x, y: origin.y + 2.2, z: origin.z - 46 };
    const heading = (t._spawnHeading != null) ? t._spawnHeading : 0;
    try {
      t.respawn(g.world, g, { x: sp.x, y: sp.y, z: sp.z, heading });
    } catch(e){
      try { placeTank(g, t, sp.x, sp.y, sp.z, heading, 0); } catch(err){}
    }
    toast('PROTOTYPE PARK · BACK ON THE PAD');
  }

  function clear(){
    const g = game();
    origin = null;
    active = false;
    if(group && g && g.scene) g.scene.remove(group);
    group = null;
    if(g && g.physicsWorld){
      for(const b of built){
        try { if(b.col) g.physicsWorld.removeCollider(b.col, true); } catch(e){}
        try { if(b.rb) g.physicsWorld.removeRigidBody(b.rb); } catch(e){}
      }
    }
    built = [];
  }

  function enter(){
    const g = game();
    if(!g){ toast('PROTOTYPE PARK — no game to build in'); return false; }

    /* ITS OWN ARENA, EVERY TIME — from the hangar, from a battle, from a park
       that is already standing. This used to start a Base Defend match when no
       game was running and otherwise build on top of whatever was: both showed
       the player a map, bots and an enemy base next to the platform. */
    if(typeof g.startPrototypePark === 'function'){
      toast('PROTOTYPE PARK · LOADING');
      try {
        g.startPrototypePark();
        openTuner();
        toast('PROTOTYPE PARK · CODE ACCEPTED');
        return true;
      } catch(e){
        console.warn('[park] own arena failed, building in place', e);
      }
    }

    /* Fallback for an older build with no startPrototypePark: build into the
       arena that is there, as before, and say so. */
    if(!g.running){
      toast('PROTOTYPE PARK — no arena to build in');
      return false;
    }
    const ok = build();
    openTuner();
    toast(ok ? 'PROTOTYPE PARK · CODE ACCEPTED' : 'PROTOTYPE PARK · BUILD FAILED');
    return ok;
  }

  function openTuner(){
    try { if(window.PhysicsTuner) PhysicsTuner.open(); } catch(e){}
  }

  /* -- the code entry ------------------------------------------------------ */
  function typingTarget(el){
    if(!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  window.addEventListener('keydown', function(e){
    if(typingTarget(e.target)) return;
    if(e.key === 'F9'){
      try { if(window.PhysicsTuner) PhysicsTuner.toggle(); } catch(err){}
      if(e.preventDefault) e.preventDefault();
      return;
    }
    if(!e.key || e.key.length !== 1) return;
    if(!/[a-z0-9]/i.test(e.key)) return;
    buffer = (buffer + e.key.toLowerCase()).slice(-32);
    if(buffer.endsWith(CODE)){
      buffer = '';
      enter();
    }
  }, true);

  window.PrototypePark = { enter, build, clear, tick, code: CODE, toast, isActive: () => active };
})();
