/* AUTO-RELOAD MAGAZINE HUD — the SVG ring that replaces the canvas reload
   indicator on magazine tanks.

   Prototype: prototypes/autoreloader-hud.html. It is the same drawing — the
   game's own assets/icons/bullet-frame.svg silhouette on an R=95 arc in the
   bottom-left quadrant, rotated so every nose points at the screen centre,
   with a reload arc beside it — but the states now come from the tank instead
   of a demo timer:

     mag rounds in the gun  -> that many green shells, stacked from the bottom
     the round being loaded -> the empty slot just above the stack, filling
     an empty magazine       -> one long fill on the bottom slot (magReload)

   Firing does NOT just re-colour a slot: the spent round turns dark grey,
   orbits the centre towards the right and fades, every remaining round shifts
   one slot down the ring, and a fresh empty round slides in from the left into
   the top slot. That is what the prototype's ring-shift animation does, and it
   is ported here unchanged; `_startShift()` owns it.

   This module never touches the tank, the camera or the firing code. It is a
   pure function of `tank.def.magSize` + `tank.reloadInfo()`, polled once a
   frame from Game._updateHUD, which is why it cannot desync from gameplay:
   every non-animated frame re-derives all shell states from the tank's own
   numbers instead of keeping a private magazine. */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.AutoReloadHud) return;

  const NS = 'http://www.w3.org/2000/svg';
  const ARC_LEN = 128;          // length of the R=115 arc in the viewBox
  const R = 95;                 // shell ring radius (design units)
  const A_MID = 135;            // degrees, midline of the stack (bottom-left)
  /* SPACING IS A FIXED PITCH, NOT A FIXED SPAN.

     The slots used to be spread evenly over a 54° sweep (162..108) whatever the
     magazine size, so a 2-round gun got two shells with a shell-and-a-half of
     empty ring between them -- "big spaces". The gap between neighbours is a
     property of the shells, not of how many of them exist, so the pitch is now
     derived from the shell's own height plus one small gap, and the stack is
     centred on the same 135° midline the 162..108 span was centred on. The
     bottom slot therefore stays the bottom slot and the rounds fill upward out
     of it, which is the reading the ring has always had. */
  /* PUSHED TOGETHER: the shells in a magazine now touch, nose to tail, with no
     air between them. At the old 6 units a five-round clip read as five
     separate objects floating around the ring rather than as one loaded stack.
     The pitch is still derived from the shell's own height plus this gap, so
     nothing else about the placement changes. */
  const GAP = 0;                // viewBox units between two shells on the ring
  /* 1.5x THE PROTOTYPE'S 1.5x: 49.5 units tall.

     The shells are the whole point of this HUD, and at the old 33 units they
     still read as specks beside the health bar. Everything that has to agree
     with the size is derived from these three numbers here -- and the two
     copies in index.html that are not JS (the fill clip path, and the ready
     gradient's user space) are flagged in their own comments. Change one, check
     the other. */
  const SHELL_FULL_H = 49.5;    // 22 * 1.5 * 1.5
  const SHELL_HALF = SHELL_FULL_H / 2;
  const SHELL_W = 18;           // 8 * 1.5 * 1.5

  /* TWIN BARRELS sit at the BOTTOM of the ring, mirrored either side of the
     vertical centre line at the SAME distance from centre — one copy of the
     shell every tank uses, reflected, instead of a shell and its shifted twin.

     The pair also carries the reload: it starts spread apart and slides
     together DOWN the orbit as the gun fills, and the two noses meet at the
     bottom centre exactly when the salvo is ready. The convergence is the
     ready signal, so the shells keep their own loaded colour and no extra
     badge is needed. */
  const TWIN_SPREAD_MAX = 26;   // degrees either side of bottom, pair empty
  const TWIN_SPREAD_MIN = 6;    // degrees either side of bottom, salvo ready

  // The game's bullet-frame.svg, uniformly scaled to SHELL_FULL_H tall and
  // centred (same numbers as the prototype and as paintBullet in game.js,
  // scaled 1.5x from the 22-unit original).
  const SHELL_D = 'M250.181 353.239 L290.698 283.209 C292.93 279.352 298.476 279.289 300.795 283.094 L343.43 353.063 C345.729 356.836 346.945 361.169 346.945 365.587 L346.945 543.487 C346.945 549.976 341.685 555.237 335.195 555.237 L258.695 555.237 C252.206 555.237 246.945 549.976 246.945 543.487 L246.945 365.292 C246.945 361.06 248.062 356.902 250.181 353.239 Z';
  const SHELL_LINES_D = 'M258.695 546.153 L335.195 546.153 M296.113 286.487 L259.159 353.239 M273.518 560.82 L322.615 560.82 M322.615 331.555 L303.862 301.882';
  /* The clip path for the fill lives in index.html (clipPathUnits="userSpaceOnUse")
     and must carry this SAME transform. ---@see index.html #ar-shell-clip */
  const SHELL_TX = 'translate(-53.2665,-74.8483) scale(0.17938148)';

  let root = null;
  let shellsG = null;
  let fxG = null;
  let arcEl = null;
  let timerEl = null;

  let count = 0;                // shells currently built
  let twin = false;             // bottom-centre pair layout (two barrels)
  let builtKey = '';            // layout signature the current shells were built for
  let slots = [];               // {x,y,rot} per slot
  let shells = [];              // shell objects, index === slot
  let lastMag = -1;             // last mag count we rendered
  let anim = null;              // running ring-shift ({raf, ...})
  let latestInfo = null;
  let latestMag = 0;

  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  function el(tag, attrs) {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  function place(s, i) {
    const p = slots[i];
    s.g.setAttribute('transform',
      'translate(' + p.x.toFixed(2) + ', ' + p.y.toFixed(2) + ') rotate(' + p.rot.toFixed(2) + ')');
    s.g.setAttribute('data-idx', String(i));
  }

  /* A shell: vector halo, dark track, clipped fill (loading/ready), the game's
     panel lines and the thick black authoring outline. Same stack, same order
     as the prototype — the fill sits under the lines so they stay readable. */
  function createShell() {
    const g = el('g');
    const fx = el('g');
    g.appendChild(fx);

    const halo = el('path', {
      d: SHELL_D, transform: SHELL_TX,
      fill: 'none', stroke: '#39ff14', 'stroke-width': '3.2',
      'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke',
      opacity: '0'
    });
    fx.appendChild(halo);

    const track = el('path', {
      d: SHELL_D, transform: SHELL_TX,
      fill: 'rgba(0,0,0,0.55)'
    });
    fx.appendChild(track);

    const fill = el('rect', {
      x: String(-SHELL_W / 2), y: String(SHELL_HALF), width: String(SHELL_W), height: '0',
      'clip-path': 'url(#ar-shell-clip)',
      fill: 'url(#ar-load-grad)', opacity: '0'
    });
    fx.appendChild(fill);

    const detail = el('path', {
      d: SHELL_LINES_D, transform: SHELL_TX,
      fill: 'none', stroke: '#000', 'stroke-width': '0.9',
      'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round'
    });
    fx.appendChild(detail);

    const outline = el('path', {
      d: SHELL_D, transform: SHELL_TX,
      fill: 'none', stroke: '#000', 'stroke-width': '1.7',
      'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round'
    });
    fx.appendChild(outline);

    shellsG.appendChild(g);
    return { g: g, halo: halo, track: track, fill: fill, state: '' };
  }

  function build(n, useTwin) {
    count = n;
    twin = !!useTwin;
    builtKey = n + (twin ? '|twin' : '|arc');
    slots = [];
    twinSpread = null;
    if (twin) {
      /* The pair's poses are rewritten every frame by setTwinSpread(); these
         entries only exist so every shell has a slot record. */
      slots.push({ x: 0, y: R, rot: 0 });
      slots.push({ x: 0, y: R, rot: 0 });
    } else {
      const pitch = (SHELL_FULL_H + GAP) / R * 180 / Math.PI;   // degrees per slot
      for (let i = 0; i < n; i++) {
        const a = (A_MID + ((n - 1) / 2 - i) * pitch) * Math.PI / 180;
        slots.push({
          x: R * Math.cos(a),
          y: R * Math.sin(a),
          rot: a * 180 / Math.PI - 90
        });
      }
    }
    while (shellsG.firstChild) shellsG.removeChild(shellsG.firstChild);
    while (fxG.firstChild) fxG.removeChild(fxG.firstChild);
    shells = [];
    for (let i = 0; i < n; i++) {
      const s = createShell();
      place(s, i);
      shells.push(s);
    }
    lastMag = -1;
  }

  function setGlow(s, color) {
    if (!color) { s.halo.setAttribute('opacity', '0'); return; }
    s.halo.setAttribute('stroke', color);
    s.halo.setAttribute('opacity', '0.55');
  }

  /* Apply one visual state. Called with the same state every frame for settled
     shells, so the CSS flashes only run on an actual state CHANGE. */
  function applyState(s, state, pct) {
    if (state === 'loading') {
      if (s.state !== 'loading') {
        s.state = 'loading';
        s.fill.setAttribute('opacity', '1');
        s.fill.setAttribute('fill', 'url(#ar-load-grad)');
        s.track.setAttribute('fill', 'rgba(0,0,0,0.55)');
        setGlow(s, '#3fd06a');
        s.halo.classList.remove('halo-ready-flash');
      }
      const h = SHELL_FULL_H * clamp01(pct);
      s.fill.setAttribute('y', String(SHELL_HALF - h));
      s.fill.setAttribute('height', String(h));
      return;
    }
    if (state === s.state) return;
    s.state = state;
    if (state === 'ready') {
      s.fill.setAttribute('opacity', '1');
      s.fill.setAttribute('fill', 'url(#ar-ready-grad)');
      s.fill.setAttribute('y', String(-SHELL_HALF));
      s.fill.setAttribute('height', String(SHELL_FULL_H));
      s.track.setAttribute('fill', 'rgba(0,0,0,0.55)');
              setGlow(s, '#8dff9f');
      s.halo.classList.remove('halo-ready-flash');
      void s.halo.getBoundingClientRect();
      s.halo.classList.add('halo-ready-flash');
    } else if (state === 'fired') {
      s.fill.setAttribute('opacity', '0');
      s.fill.setAttribute('y', String(SHELL_HALF));
      s.fill.setAttribute('height', '0');
      s.track.setAttribute('fill', 'rgba(0,0,0,0.7)');
      s.halo.classList.remove('halo-ready-flash');
      setGlow(s, null);
    } else { // empty
      s.fill.setAttribute('opacity', '0');
      s.fill.setAttribute('y', String(SHELL_HALF));
      s.fill.setAttribute('height', '0');
      s.track.setAttribute('fill', 'rgba(0,0,0,0.55)');
      s.halo.classList.remove('halo-ready-flash');
      setGlow(s, null);
    }
  }

  /* Derive every shell from the tank, not from a private magazine: rounds in
     the gun sit at the BOTTOM (the firing position is the bottom slot), the
     round being loaded is the empty slot right above them, everything above
     that is empty. */
  /* ONE TWIN SHELL: toon green with a green halo when loaded, filling from the
     base while it loads, a dark chamber when empty. Attribute writes on the
     fill are per-frame only while it is actually filling; a settled shell costs
     a state comparison. */
  function applyTwinState(s, pct) {
    if (pct >= 1) {
      if (s.state === 'twin-ready') return;
      s.state = 'twin-ready';
      s.fill.setAttribute('fill', 'url(#ar-twin-grad)');
      s.fill.setAttribute('opacity', '1');
      s.fill.setAttribute('y', String(-SHELL_HALF));
      s.fill.setAttribute('height', String(SHELL_FULL_H));
      s.track.setAttribute('fill', 'rgba(0,0,0,0.55)');
              setGlow(s, '#8dff9f');
      s.halo.classList.remove('halo-ready-flash');
      void s.halo.getBoundingClientRect();   // restart the CSS flash
      s.halo.classList.add('halo-ready-flash');
      return;
    }
    if (pct > 0) {
      if (s.state !== 'twin-loading') {
        s.state = 'twin-loading';
        s.fill.setAttribute('fill', 'url(#ar-load-grad)');
        s.fill.setAttribute('opacity', '1');
        s.track.setAttribute('fill', 'rgba(0,0,0,0.55)');
        setGlow(s, '#3fd06a');
        s.halo.classList.remove('halo-ready-flash');
      }
      const h = SHELL_FULL_H * pct;
      s.fill.setAttribute('y', String(SHELL_HALF - h));
      s.fill.setAttribute('height', String(h));
      return;
    }
    if (s.state === 'twin-empty') return;
    s.state = 'twin-empty';
    s.fill.setAttribute('opacity', '0');
    s.fill.setAttribute('y', String(SHELL_HALF));
    s.fill.setAttribute('height', '0');
    s.track.setAttribute('fill', 'rgba(0,0,0,0.55)');
    setGlow(s, null);
    s.halo.classList.remove('halo-ready-flash');
  }

  /* TWIN FILLS, LEFT FIRST THEN RIGHT.

     Two shells, two barrels, and the gun loads them in order: the left barrel,
     then the right one, then both sit loaded. The tank does not model two
     timers, so the split has to come from the numbers it does give:

       a full clip reload (mag 0, magReload ticking)
           -> the whole timer is cut in half, left in the first half, right in
              the second. That is precisely "first only the left loads, then the
              right".
       a single shell reload (mag 1, reload ticking)
           -> only the first empty barrel fills, over that one timer.

     Burst's SINGLE/SALVO switch needs no special case: firing one shell leaves
     mag 1 and this fills the right shell, firing both leaves mag 0 and this
     fills them in sequence. Same rule, both modes. */
  function twinFills(mag, info) {
    const out = [0, 0];
    const loaded = Math.max(0, Math.min(2, mag | 0));
    for (let i = 0; i < 2; i++) if (i < loaded) out[i] = 1;
    if (loaded >= 2) return out;
    if (!(info && info.active && info.total > 0)) return out;
    const pct = clamp01(1 - info.left / info.total);
    if (loaded <= 0) {
      out[0] = clamp01(pct * 2);
      out[1] = clamp01((pct - 0.5) * 2);
    } else {
      out[loaded] = pct;
    }
    return out;
  }

  /* WRITE THE TWIN PAIR'S POSES. `pct` is how loaded the pair is (0..1); at 1
     the two shells have slid down the orbit until their noses meet at the
     bottom centre. Symmetric by construction: one angle is the mirror of the
     other, so the distance from centre is identical on both sides and cannot
     drift apart with the shell size. */
  let twinSpread = null;
  function setTwinSpread(pct) {
    if (!twin || count < 2) return;
    const spread = TWIN_SPREAD_MAX + (TWIN_SPREAD_MIN - TWIN_SPREAD_MAX) * clamp01(pct);
    if (twinSpread !== null && Math.abs(twinSpread - spread) < 0.05) return;
    twinSpread = spread;
    const s = spread * Math.PI / 180;
    for (let i = 0; i < 2; i++) {
      const ang = Math.PI / 2 + (i === 0 ? s : -s);   // i 0 = left, 1 = right
      const x = R * Math.cos(ang);
      const y = R * Math.sin(ang);
      const rot = ang * 180 / Math.PI - 90;
      slots[i] = { x: x, y: y, rot: rot };
      const g = shells[i].g;
      g.setAttribute('transform',
        'translate(' + x.toFixed(2) + ', ' + y.toFixed(2) + ') rotate(' + rot.toFixed(2) + ')');
      g.setAttribute('data-idx', String(i));
    }
  }

  function syncStates(mag, info) {
    if (twin) {
      const f = twinFills(mag, info);
      for (let i = 0; i < count; i++) applyTwinState(shells[i], f[i] || 0);
      /* min(), not max(): the pair is only as ready as its emptier barrel, and
         that is the moment a salvo can actually fire. */
      setTwinSpread(Math.min(f[0] || 0, f[1] || 0));
      return f[0] || 0;
    }
    const loading = !!(info && info.active && mag < count && info.total > 0);
    const pct = loading ? clamp01(1 - info.left / info.total) : 0;
    const loadingIdx = loading ? count - mag - 1 : -1;
    for (let i = 0; i < count; i++) {
      if (i >= count - mag) applyState(shells[i], 'ready', 1);
      else if (i === loadingIdx) applyState(shells[i], 'loading', pct);
      else applyState(shells[i], 'empty', 0);
    }
    return pct;
  }

  /* THE QUARTER ARC IS A FIXED LINE NOW, NOT A PROGRESS RING.

     It used to sweep with the reload and change colour with the state, which
     meant two things were saying "how full is the gun" at once -- the shells,
     and an arc beside them -- and the arc was both quieter at a glance and the
     noisier of the two to watch, because its dashoffset moved every frame.

     The shells carry the state. The arc is left as a static near-white guide
     for the eye to find the plate by ("almost invisible", as asked), drawn once
     and never touched again: no attribute write per frame, which is also one
     less style recalculation on an element the reload is not changing. */
  function updateArc(info) {
    if (!arcEl || !timerEl) return;
    const active = !!(info && info.active && info.total > 0);
    timerEl.textContent = active ? (Math.max(0, info.left)).toFixed(1) + 's' : '';
  }

  function ghostShell(gray) {
    const g = el('g');
    g.appendChild(el('path', {
      d: SHELL_D, transform: SHELL_TX,
      fill: gray ? 'rgba(88,93,102,0.95)' : 'rgba(18,22,28,0.9)'
    }));
    g.appendChild(el('path', {
      d: SHELL_LINES_D, transform: SHELL_TX,
      fill: 'none', stroke: '#000', 'stroke-width': '0.9',
      'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round'
    }));
    g.appendChild(el('path', {
      d: SHELL_D, transform: SHELL_TX,
      fill: 'none', stroke: '#000', 'stroke-width': '1.7',
      'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round'
    }));
    return g;
  }

  /* The spent round: dark grey in the slot, then it orbits the centre towards
     the RIGHT side (the prototype's direction) and fades in 0.5s. */
  function orbitOut(slotIdx) {
    const p = slots[slotIdx];
    const g = ghostShell(true);
    g.setAttribute('transform', 'translate(' + p.x.toFixed(2) + ', ' + p.y.toFixed(2) + ') rotate(' + p.rot + ')');
    g.setAttribute('opacity', '1');
    fxG.appendChild(g);
    const r = Math.hypot(p.x, p.y);
    const a0 = Math.atan2(p.y, p.x);
    const dur = 500;
    const start = performance.now();
    function step(now) {
      const t = Math.max(0, Math.min(1, (now - start) / dur));
      const e = t * t * (3 - 2 * t);
      const ang = a0 - e * (Math.PI * 0.78);
      g.setAttribute('transform',
        'translate(' + (Math.cos(ang) * r).toFixed(2) + ', ' + (Math.sin(ang) * r).toFixed(2) + ') rotate(' + (ang * 180 / Math.PI - 90).toFixed(1) + ')');
      g.setAttribute('opacity', String(1 - t));
      if (t < 1) requestAnimationFrame(step); else g.remove();
    }
    requestAnimationFrame(step);
  }

  /* One shot, one ring shift:
       - bottom round is ejected (orbit + fade),
       - every other round slides one slot down (0->1, 1->2, ...),
       - a fresh empty round slides in from the left into the top slot,
       - after the slide the array is re-indexed so slot i holds the right object.
     States are re-derived from the tank afterwards, so the animation can never
     leave a wrong round behind. */
  function startShift() {
    if (anim || count < 2) return;
    const bottom = count - 1;
    const fired = shells[bottom];
    orbitOut(bottom);
    fired.g.remove();
    applyState(fired, 'fired', 0);

    const moving = shells.slice(0, bottom);
    const fresh = createShell();
    const p0 = slots[0];
    const fromX = p0.x - 74;
    const fromY = p0.y + 14;
    fresh.g.setAttribute('transform',
      'translate(' + fromX.toFixed(2) + ', ' + fromY.toFixed(2) + ') rotate(' + p0.rot.toFixed(2) + ')');

    const dur = 300;
    const start = performance.now();
    const state = { raf: 0, mag: latestMag };

    function frame(now) {
      const t = Math.max(0, Math.min(1, (now - start) / dur));
      const e = t * t * (3 - 2 * t);
      for (let i = 0; i < moving.length; i++) {
        const a = slots[i], b = slots[i + 1];
        moving[i].g.setAttribute('transform',
          'translate(' + (a.x + (b.x - a.x) * e).toFixed(2) + ', ' + (a.y + (b.y - a.y) * e).toFixed(2) + ') ' +
          'rotate(' + (a.rot + (b.rot - a.rot) * e).toFixed(2) + ')');
      }
      fresh.g.setAttribute('transform',
        'translate(' + (fromX + (p0.x - fromX) * e).toFixed(2) + ', ' + (fromY + (p0.y - fromY) * e).toFixed(2) + ') rotate(' + p0.rot.toFixed(2) + ')');
      if (t < 1) {
        state.raf = requestAnimationFrame(frame);
      } else {
        anim = null;
        shells[count - 1] = moving[count - 2] || fresh;
        for (let i = count - 2; i >= 1; i--) shells[i] = moving[i - 1];
        shells[0] = fresh;
        for (let i = 0; i < count; i++) place(shells[i], i);
        syncStates(latestMag, latestInfo);
        updateArc(latestInfo, latestMag);
      }
    }
    anim = state;
    state.raf = requestAnimationFrame(frame);
  }

  function cache() {
    root = document.getElementById('autoreload-hud');
    if (!root) return false;
    shellsG = root.querySelector('#ar-shells');
    fxG = root.querySelector('#ar-fx');
    arcEl = root.querySelector('#ar-arc');
    timerEl = root.querySelector('#ar-timer');
    return !!(shellsG && fxG && arcEl && timerEl);
  }

  function setVisible(v) {
    if (!root) return;
    /* 'block', never '': an empty inline style would let the stylesheet's own
       `display:none` (the default for this SVG) win, and the ring would be
       "on" and invisible at the same time. */
    const d = v ? 'block' : 'none';
    if (root.style.display !== d) root.style.display = d;
  }

  /* Called once a frame by Game._updateHUD with the LOCAL tank.
     Returns true when this HUD owns the reload slot. */
  function update(tank) {
    const def = tank && tank.def;
    const n = def ? (def.magSize | 0) : 0;
    if (n < 2 || def.shellType === 'flame') { setVisible(false); return false; }
    if (!root && !cache()) return false;

    /* Two barrels draw differently from a clip: the pair sits at the bottom of
       the ring instead of climbing the arc. Double is two barrels by flag; a
       gear tank with a two-round magazine (Burst) is the same gun with a fire
       selector, so it gets the same picture -- its SINGLE/SALVO switch changes
       how many chambers empty, not how they are drawn. */
    const twinMode = !!(def.doubleBarrel || (def.gear && n === 2));
    const key = n + (twinMode ? '|twin' : '|arc');
    if (n !== count || builtKey !== key) build(n, twinMode);
    setVisible(true);

    const info = (typeof tank.reloadInfo === 'function') ? tank.reloadInfo() : null;
    if (!info) return true;
    latestInfo = info;
    latestMag = Math.max(0, Math.min(n, info.mag | 0));

    if (anim) {
      anim.mag = latestMag;
      updateArc(info, latestMag);
      return true;
    }

    if (lastMag < 0) lastMag = latestMag;
    if (latestMag < lastMag && !twin) {
      lastMag = latestMag;
      startShift();
      updateArc(info, latestMag);
      return true;
    }
    lastMag = latestMag;
    syncStates(latestMag, info);
    updateArc(info, latestMag);
    return true;
  }

  window.AutoReloadHud = {
    update: update,
    /* Kept for the battle teardown path: leaves no ghost elements behind. */
    reset: function () {
      anim = null;
      lastMag = -1;
      if (fxG) while (fxG.firstChild) fxG.removeChild(fxG.firstChild);
      setVisible(false);
    }
  };
})();
