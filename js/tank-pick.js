/* ============================================================
   tank-pick.js — the pre-battle screens.

   TankPick.open(game)   tank choosing: a big model you can drag to spin, a strip
                         of real model thumbnails you can drag to scroll, and
                         your team's current picks, live.
   TankPick.showVs(game) the animated VS card: enemy team, VS, your team.

   Everything shares ONE WebGL context (phones run out of them quickly): the
   visible preview canvas IS the renderer's canvas, and thumbnails are rendered
   on it one at a time, read back to images and cached.
   ============================================================ */
window.TankPick = (function(){
  'use strict';

  var R = null, _scene = null, _cam = null;
  var _thumbs = {};           /* id -> data URL */
  var _thumbSig = '';         /* cosmetics the cached icons were drawn with */
  var _thumbPending = {};     /* id -> the promise already drawing it */
  var _queue = Promise.resolve();
  var _game = null, _panel = null;
  var _shown = null, _model = null, _yaw = 0.6, _dragging = false, _lastSpin = 0;
  var _raf = 0, _rosterHash = '', _token = 0;

  /* Chrome for the picker. Emoji glyphs (the old \u2694 and trophy) were a font,
     not an icon: they changed shape per OS and could not take the panel's tint. */
  var _SVG = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  /* A chunky star, not crossed swords: the blades read as a close control in the
     title bar, and a star is the same shape the favourite marker on the cards
     uses, so the title says "pick a favourite" in one glance. */
  var ICON_SWORDS = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="#000" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="m12 2.6 2.9 6 6.6 1-4.8 4.6 1.2 6.5-5.9-3.1-5.9 3.1 1.2-6.5L2.5 9.6l6.6-1z"/></svg>';
  var ICON_TROPHY = '<svg ' + _SVG + '><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5.5H4.5V8A3.5 3.5 0 0 0 8 11.5M17 5.5h2.5V8A3.5 3.5 0 0 1 16 11.5"/><path d="M12 14v3M9 20h6M10 17h4"/></svg>';

  /* ------------------------------------------------------------
     THE ROSTER ICON POSE.

     Every card in the pre-battle picker wears a REAL render of the real
     model - no painted icon, no silhouette. The pose is the reference
     image the design was drawn against: camera square in front of the
     hull and a little above it, nose swung to screen-left so the glacis
     and the near flank both read and the barrel leads out of the card.

     Stored as angles, not as a position, so a flat scout and a tall
     howitzer get the SAME pose - the distance is constant and fitForCard()
     decides how much of the frame each one fills.
     ------------------------------------------------------------ */
  var ICON_YAW  = -0.66;                 /* model turned to screen-left */
  var ICON_ELEV = 15 * Math.PI / 180;    /* a little above the hull */
  var ICON_DIST = 9.2;
  var ICON_FOV  = 30;
  var ICON_W = 384, ICON_H = 288;
  var ICON_FILL = 0.88;                  /* how much of the frame a tank fills */

  function iconPose(){
    if(!_cam) return;
    _cam.fov = ICON_FOV;
    _cam.aspect = ICON_W / ICON_H;
    _cam.position.set(0, Math.sin(ICON_ELEV) * ICON_DIST, Math.cos(ICON_ELEV) * ICON_DIST);
    _cam.lookAt(0, 0.05, 0);
    _cam.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------
     SIZING A CARD ICON

     fit() normalises the longest FOOTPRINT to 4.4 units, which is right for
     the garage but wrong on a card: a long-barrelled tank spends most of its
     footprint on the barrel and then reads as a small box beside a stubby
     one.

     So the icon measures ITSELF instead. This reads the pixels it actually
     drew and scales the model until the silhouette fills ICON_FILL of the
     frame, then centres it.

     Measuring the model's Box3 instead was the first attempt and it was
     wrong twice over: the roster's GLBs carry invisible helper meshes that
     Box3 counts and the camera does not draw (every tank came out small and
     floating), and perspective means a scaled-up hull grows faster near the
     lens than the scale factor predicts (the long ones burst out of the
     bottom of the card). Reading the render answers both questions at once:
     this IS the tank, this IS where it landed.
     ------------------------------------------------------------ */
  function drawnBox(){
    try {
      var src = R.domElement;
      var c2 = document.createElement('canvas');
      c2.width = src.width; c2.height = src.height;
      var ctx = c2.getContext('2d');
      ctx.drawImage(src, 0, 0);
      var d = ctx.getImageData(0, 0, c2.width, c2.height).data;
      var x0 = c2.width, y0 = c2.height, x1 = -1, y1 = -1;
      for(var y = 0; y < c2.height; y++){
        var row = y * c2.width * 4;
        for(var x = 0; x < c2.width; x++){
          if(d[row + x * 4 + 3] > 8){
            if(x < x0) x0 = x;
            if(x > x1) x1 = x;
            if(y < y0) y0 = y;
            if(y > y1) y1 = y;
          }
        }
      }
      if(x1 < 0) return null;
      return { x0: x0, y0: y0, x1: x1, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1, W: c2.width, H: c2.height };
    } catch(e){ return null; }   /* a tainted canvas just means no fit */
  }

  function fitForCard(m){
    if(!_cam || !R) return;
    var W = R.domElement.width, H = R.domElement.height;
    var right = new THREE.Vector3().setFromMatrixColumn(_cam.matrixWorld, 0);
    var up = new THREE.Vector3().setFromMatrixColumn(_cam.matrixWorld, 1);
    /* Pixels to world units on the plane the model sits on. Used only for
       the centring nudge, so an approximation of depth is enough - and the
       nudge is done twice, which absorbs the error. */
    var perPx = (2 * _cam.position.length() * Math.tan(_cam.fov * Math.PI / 360)) / H;

    /* Scale. Damped, not direct: growing a hull by k makes its near face
       grow by MORE than k, so a full correction overshoots and the next one
       overshoots back. Walking in on 60% steps lands inside a pixel without
       bouncing, and 8 passes is one more than it ever needs. */
    for(var pass = 0; pass < 8; pass++){
      R.clear();
      R.render(_scene, _cam);
      var bb = drawnBox();
      if(!bb) return;
      var f = Math.max(bb.w / bb.W, bb.h / bb.H);
      if(f <= 0.0001) return;
      var k = ICON_FILL / f;
      if(Math.abs(1 - k) < 0.01) break;
      k = 1 + (k - 1) * 0.6;
      m.scale.multiplyScalar(Math.max(0.5, Math.min(2, k)));
      m.updateMatrixWorld(true);
    }

    /* Centre the visual mass. A rotated tank is not symmetric in projection
       - the barrel side hangs heavier - so a model that is geometrically
       centred still looks a few percent off-centre beside its neighbours. */
    for(var cpass = 0; cpass < 2; cpass++){
      R.clear();
      R.render(_scene, _cam);
      var fb = drawnBox();
      if(!fb) return;
      var cx = (fb.x0 + fb.x1) / 2 / W - 0.5;
      var cy = (fb.y0 + fb.y1) / 2 / H - 0.5;
      if(Math.abs(cx) < 0.004 && Math.abs(cy) < 0.004) break;
      m.position.addScaledVector(right, -cx * W * perPx);
      m.position.addScaledVector(up, cy * H * perPx);
      m.updateMatrixWorld(true);
    }
  }

  function ensureRenderer(){
    if(R) return R;
    R = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    R.setPixelRatio(1);
    R.setClearColor(0x000000, 0);
    _scene = new THREE.Scene();
    /* Studio-ish three point light. Flat enough to read the silhouette,
       with the key over the front-left shoulder so the nose and the near
       track keep their shape instead of flattening into one blob. */
    _scene.add(new THREE.AmbientLight(0xffffff, 0.82));
    var sun = new THREE.DirectionalLight(0xffffff, 1.05);
    sun.position.set(5, 9, 7);
    _scene.add(sun);
    var fill = new THREE.DirectionalLight(0xdfe9ff, 0.32);
    fill.position.set(-7, 3, 2);
    _scene.add(fill);
    _cam = new THREE.PerspectiveCamera(ICON_FOV, ICON_W / ICON_H, 0.1, 200);
    iconPose();
    return R;
  }

  /* WHAT THE ICONS ARE DRAWN FROM, AND WHY IT CHANGED.

     The cards used to load the raw GLB. That is not what any other screen
     shows: the garage and the battle build a Tank, which hides the authored
     HITBOX helpers, converts the materials to toon, draws the ink outlines and
     stamps the player's style, paints and sprays. The raw load skipped all of
     it, so a card could show grey collision cubes floating in the hull and a
     sprayed tank looked bare next to its own hangar model.

     So an icon is now a real Tank, exactly like the main menu garage builds —
     then the overlay group (health bar, labels) is switched off, because a
     thumbnail is the tank and nothing else. */
  function buildPreviewTank(def, id){
    /* `Tank` is a CLASS DECLARATION, not a window property: it is reachable as
       the bare identifier and NOT as window.Tank. Asking window for it silently
       returned undefined and every icon fell back to the raw model — the exact
       thing this function exists to replace. */
    var TankCtor = null;
    try { if(typeof Tank !== 'undefined') TankCtor = Tank; } catch(e){}
    if(!TankCtor) return null;
    var t;
    try {
      t = new TankCtor(Object.assign({}, def, { playAnims: false }), { physicsWorld: null, materials: 'webgl', meshOutlines: true });
    } catch(e){ return null; }
    if(!t || !t.root) return null;
    var ready = (t._modelReady && t._modelReady.then) ? t._modelReady : Promise.resolve();
    return ready.catch(function(){ return null; }).then(function(){
      if(!t.root) return null;
      /* No overlay for an icon: the HP bar, the drown bar and anything else the
         battle hangs over a tank are not part of its silhouette. */
      if(t._overlayGroup) t._overlayGroup.visible = false;
      /* COSMETICS, IN BATTLE ORDER: style, then paint, then sprays. The Tank
         constructor already kicks these off; running them again is a no-op for
         style and paint (both remember what they applied) and gives sprays a
         promise that resolves once the decals are stamped. */
      var jobs = [];
      try {
        if(window.TankStyles && TankStyles.applyToPreview) jobs.push(TankStyles.applyToPreview(t.root, id));
      } catch(e){}
      try {
        if(window.TankSprays && TankSprays.apply) jobs.push(TankSprays.apply(t, { preview: true }));
      } catch(e){}
      return Promise.all(jobs).catch(function(){}).then(function(){
        if(!t.root) return null;
        /* Fit by the model's own footprint: Tank has already scaled/oriented
           the model the way battle does, so this only normalises the size. */
        var holder = new THREE.Group();
        t.root.position.set(0, 0, 0);
        var box = new THREE.Box3().setFromObject(t.root);
        var size = box.getSize(new THREE.Vector3());
        var foot = Math.max(size.x, size.z);
        if(foot > 0.001) t.root.scale.multiplyScalar(4.4 / foot);
        box = new THREE.Box3().setFromObject(t.root);
        var c = box.getCenter(new THREE.Vector3());
        t.root.position.sub(c);
        holder.add(t.root);
        return holder;
      });
    });
  }

  /* What the icons depend on besides the tank id. Any of these changing means
     every cached icon is out of date: the player just equipped a style, a spray
     or a paint and expects the cards (and the end-of-battle cards, which use
     the same thumbnails) to show it. */
  function cosmeticsSig(){
    try {
      var styles = window.TankStyles ? (localStorage.getItem('tankparty_styles') || '') : '';
      var sprays = window.TankSprays ? (localStorage.getItem(TankSprays.KEY || 'tankparty_sprays') || '') : '';
      var paints = window.TankPaints ? (localStorage.getItem('tankparty_paints') || '') : '';
      return styles + '|' + sprays + '|' + paints;
    } catch(e){ return ''; }
  }
  function dropStaleIcons(){
    var sig = cosmeticsSig();
    if(sig === _thumbSig) return;
    _thumbSig = sig;
    _thumbs = {};
    _thumbPending = {};
  }

  /* The tank as a group: nose toward +Z, longest side 4.4 units, centred. */
  function buildModel(id){
    var def = TANKS[id];
    var fit = function(grp){
      var holder = new THREE.Group();
      var scale = (def.modelScale || 1) * 2;
      grp.scale.setScalar(scale);
      if(def.modelYaw != null) grp.rotation.y = def.modelYaw * Math.PI / 180;
      if(def.modelFlipY) grp.rotation.y += Math.PI;
      var box = new THREE.Box3().setFromObject(grp);
      var size = box.getSize(new THREE.Vector3());
      var foot = Math.max(size.x, size.z);
      if(foot > 0.001){ grp.scale.multiplyScalar(4.4 / foot); box = new THREE.Box3().setFromObject(grp); }
      var c = box.getCenter(new THREE.Vector3());
      grp.position.sub(c);
      holder.add(grp);
      return holder;
    };
    var fallback = function(){
      var g = new THREE.Group();
      var body = new THREE.Mesh(new THREE.BoxGeometry(3, 1, 4.4), new THREE.MeshLambertMaterial({ color: def.color || 0x888888 }));
      var tur = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.8, 2), new THREE.MeshLambertMaterial({ color: def.turretColor || 0xaaaaaa }));
      tur.position.y = 0.9;
      g.add(body); g.add(tur);
      return fit(g);
    };
    if(def.model && window.Models){
      /* hasModel() is only true once the boot probe has answered. Asking
         before that quietly hands back the cube stand-in, and a cube in a
         card never corrects itself because thumbnails are cached forever.
         So wait for the probe the boot already started instead of racing
         it: the card shows its placeholder for a moment, then the real
         tank. */
      var probed = Models._probePromise ? Promise.resolve(Models._probePromise).catch(function(){}) : Promise.resolve();
      return probed.then(function(){
        if(!Models.hasModel(def.model)) return fallback();
        var built = buildPreviewTank(def, id);
        if(built) return built.then(function(g){ return g || fallback(); }).catch(fallback);
        /* No Tank class on this page (a stripped build): the raw model is still
           closer than a box, just without the cosmetics. */
        return Models.load(def.model).then(function(g){ return g ? fit(g) : fallback(); }).catch(fallback);
      }).catch(fallback);
    }
    return Promise.resolve(fallback());
  }

  /* Draw one tank's card icon. Renders are serialised on `_queue` because
     they all share the one WebGL context, and the result is cached as a
     data URL - a card never costs a second render. */
  function thumb(id){
    dropStaleIcons();
    if(_thumbs[id]) return Promise.resolve(_thumbs[id]);
    if(_thumbPending[id]) return _thumbPending[id];
    var job = _queue.then(function(){
      if(_thumbs[id]) return _thumbs[id];
      return buildModel(id).then(function(m){
        ensureRenderer();
        var hide = _model; if(hide) hide.visible = false;
        m.rotation.y = ICON_YAW;
        _scene.add(m);
        /* Resize BEFORE measuring: fitForCard reads the pixels it just
           drew, so the buffer has to already be the icon's size or the fit
           is computed for a different frame than the one finally saved. */
        R.setSize(ICON_W, ICON_H, false);
        iconPose();
        fitForCard(m);
        R.clear();
        R.render(_scene, _cam);
        var url = '';
        try { url = R.domElement.toDataURL('image/png'); } catch(e){ url = ''; }
        _scene.remove(m);
        if(hide) hide.visible = true;
        _thumbs[id] = url;
        return url;
      });
    }).catch(function(){ return ''; });
    _thumbPending[id] = job;
    _queue = job;
    job.then(function(){ if(_thumbPending[id] === job) delete _thumbPending[id]; });
    return job;
  }

  /* EVERY CARD IN ALPHABETICAL ORDER.

     TANK_ORDER is the roster's authoring order, which is roughly by tier and
     reads as random on a wall of thumbnails: "predator" sat between
     "demolisher" and "grom", and finding a known tank meant reading every
     card. The strip is now sorted by the NAME THE CARD PRINTS (def.name, not the
     id), so the screen reads like a list and the same tank is in the same place
     every match. localeCompare, not <, because it has to agree with the sort
     players expect for names (and not throw on a missing name). */
  function pickableIds(){
    return TANK_ORDER
      .filter(function(id){ return id !== 'tankdisplay' && id !== 'dummy' && TANKS[id]; })
      .sort(function(a, b){
        return String(TANKS[a].name || a).localeCompare(String(TANKS[b].name || b), undefined, { sensitivity: 'base' });
      });
  }

  function esc(v){ return String(v == null ? '' : v).replace(/[&<>"]/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]; }); }

  /* ------------------------------------------------------------ the screen */
  function bars(def){
    var all = pickableIds().map(function(i){ return TANKS[i]; });
    var maxOf = function(k){ return Math.max.apply(null, all.map(function(d){ return d[k] || 0; })) || 1; };
    var dmg = function(d){ return Math.max(d.damage || 0, d.splashDamage || 0, d.mineDamage || 0); };
    var maxDmg = Math.max.apply(null, all.map(dmg)) || 1;
    var rows = [['HP', (def.hp || 0) / maxOf('hp')], ['SPEED', (def.speed || 0) / maxOf('speed')], ['DAMAGE', dmg(def) / maxDmg]];
    return rows.map(function(r){
      return '<div class="tkp-bar"><span>' + r[0] + '</span><i><b style="width:' + Math.round(Math.max(0.04, r[1]) * 100) + '%"></b></i></div>';
    }).join('');
  }

  function setPreview(id){
    if(_shown === id) return;
    _shown = id;
    var my = ++_token;
    var def = TANKS[id];
    var name = _panel && _panel.querySelector('.tkp-name');
    if(name) name.textContent = def.name;
    var info = _panel && _panel.querySelector('.tkp-bars');
    if(info) info.innerHTML = bars(def);
    var desc = _panel && _panel.querySelector('.tkp-desc');
    if(desc) desc.textContent = def.desc || '';
    var sup = _panel && _panel.querySelector('.tkp-super');
    var si = typeof SUPER_INFO !== 'undefined' && SUPER_INFO[def.superType];
    if(sup) sup.innerHTML = si ? '<b>' + si.icon + ' ' + esc(si.name) + '</b>' + esc(si.desc) : '';
    _queue = _queue.then(function(){
      return buildModel(id).then(function(m){
        if(my !== _token || !_scene) return;
        if(_model) _scene.remove(_model);
        _model = m;
        _scene.add(m);
      });
    }).catch(function(){});
  }

  function renderRoster(){
    if(!_panel || !_game) return;
    var me = _game.localTank;
    var mates = (_game.tanks || []).filter(function(t){ return t && !t.isDummy && !t.isPanzer && me && t.team === me.team; });
    mates.sort(function(a, b){ return (a === me ? -1 : 0) - (b === me ? -1 : 0); });
    var hash = mates.map(function(t){ return t.name + ':' + t.def.id; }).join('|');
    if(hash === _rosterHash) return;
    _rosterHash = hash;
    var box = _panel.querySelector('.tkp-team-list');
    if(!box) return;
    box.innerHTML = mates.map(function(t){
      return '<div class="tkp-mate' + (t === me ? ' me' : '') + '" data-tank="' + t.def.id + '">' +
        '<img alt="">' +
        '<div><b>' + esc(t === me ? 'YOU' : t.name) + '</b><span>' + esc(t.def.name) + '</span></div></div>';
    }).join('');
    box.querySelectorAll('.tkp-mate').forEach(function(el){
      var img = el.querySelector('img'), id = el.dataset.tank;
      thumb(id).then(function(u){ if(u) img.src = u; });
    });
  }

  function renderStrip(){
    var strip = _panel.querySelector('.tkp-strip');
    var cur = _game.localTank ? _game.localTank.def.id : null;
    var favs = _game._tankFavorites || [];
    /* Sorted by name already (see pickableIds). Favourites used to be hoisted to
       the front here, which undid that order on the very screen it was for; the
       star is a marker now, not a sort key. */
    var ids = pickableIds();
    var keep = strip.scrollLeft;
    strip.innerHTML = ids.map(function(id, i){
      return '<div class="tkp-card' + (id === cur ? ' on' : '') + '" data-id="' + id + '" style="--i:' + i + '">' +
        '<span class="tkp-star' + (favs.indexOf(id) >= 0 ? ' on' : '') + '" data-star="' + id + '" title="Favourite">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.4 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.6l5.9-.9z"/></svg>' +
        '</span>' +
        '<img alt="" draggable="false"><em>' + esc(TANKS[id].name) + '</em>' +
      '</div>';
    }).join('');
    strip.scrollLeft = keep;
    strip.querySelectorAll('.tkp-card').forEach(function(card){
      var img = card.querySelector('img');
      thumb(card.dataset.id).then(function(u){ if(u) img.src = u; });
    });
  }

  /* Drag anywhere on the strip to scroll it. A press that did not travel is a
     click, and only that picks a tank. */
  function wireStrip(strip){
    var down = false, startX = 0, startScroll = 0, moved = 0;
    strip.addEventListener('pointerdown', function(e){
      down = true; moved = 0; startX = e.clientX; startScroll = strip.scrollLeft;
      strip.classList.add('dragging');
    });
    window.addEventListener('pointermove', function(e){
      if(!down) return;
      var dx = e.clientX - startX;
      moved = Math.max(moved, Math.abs(dx));
      strip.scrollLeft = startScroll - dx;
    });
    window.addEventListener('pointerup', function(e){
      if(!down) return;
      down = false;
      strip.classList.remove('dragging');
      if(moved > 8 || !_game) return;
      var el = document.elementFromPoint(e.clientX, e.clientY);
      if(!el) return;
      var star = el.closest('[data-star]');
      if(star){ _game._toggleTankFavorite(star.dataset.star); return; }
      var card = el.closest('.tkp-card');
      if(card){ _game._switchLocalTank(card.dataset.id); setPreview(card.dataset.id); }
    });
  }

  function wirePreview(wrap){
    var last = null;
    wrap.addEventListener('pointerdown', function(e){ _dragging = true; last = e.clientX; try { wrap.setPointerCapture(e.pointerId); } catch(err){} });
    wrap.addEventListener('pointermove', function(e){
      if(!_dragging) return;
      _yaw += (e.clientX - last) * 0.012;
      last = e.clientX;
      _lastSpin = performance.now();
    });
    var up = function(){ _dragging = false; };
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);
  }

  function sizePreview(){
    var wrap = _panel && _panel.querySelector('.tkp-stage');
    if(!wrap || !R) return;
    var w = Math.max(10, wrap.clientWidth), h = Math.max(10, wrap.clientHeight);
    if(R.domElement.width !== w || R.domElement.height !== h){
      R.setSize(w, h, false);
      _cam.aspect = w / h; _cam.updateProjectionMatrix();
    }
  }

  function loop(){
    if(!_panel || _panel.classList.contains('hidden')){ _raf = 0; document.body.classList.remove('tkp-open'); return; }
    _raf = requestAnimationFrame(loop);
    if(!_model || !R) return;
    sizePreview();
    /* Spins by itself until you touch it, and again a few seconds later. */
    if(!_dragging && performance.now() - _lastSpin > 2500) _yaw += 0.008;
    _model.rotation.y = _yaw;
    R.render(_scene, _cam);
  }

  function open(game){
    _game = game;
    _panel = document.getElementById('tank-switch-panel');
    if(!_panel) return;
    if(!_panel.querySelector('.tkp-stage')){
      _panel.innerHTML =
        '<div class="tkp-title">' +
          '<span class="tkp-title-icon">' + ICON_SWORDS + '</span>' +
          '<span class="tkp-title-text">PICK YOUR TANK</span>' +
          '<span class="tkp-title-icon">' + ICON_SWORDS + '</span>' +
          '<span class="tkp-count">' + pickableIds().length + ' TANKS \u00b7 A\u2013Z</span>' +
        '</div>' +
        '<div class="tkp-team"><div class="tkp-head">' + ICON_TROPHY + ' YOUR SQUAD</div><div class="tkp-team-list"></div></div>' +
        '<div class="tkp-main">' +
          '<div class="tkp-stage" title="Drag to spin"></div>' +
          '<div class="tkp-info"><div class="tkp-name"></div><div class="tkp-desc"></div><div class="tkp-bars"></div><div class="tkp-super"></div></div>' +
        '</div>' +
        '<div class="tkp-strip"></div>';
      ensureRenderer();
      var stage = _panel.querySelector('.tkp-stage');
      stage.appendChild(R.domElement);
      wirePreview(stage);
      wireStrip(_panel.querySelector('.tkp-strip'));
    } else {
      ensureRenderer();
    }
    _panel.classList.remove('hidden');
    document.body.classList.add('tkp-open');
    _rosterHash = '';
    renderStrip();
    renderRoster();
    setPreview(game.localTank ? game.localTank.def.id : pickableIds()[0]);
    if(!_raf) _raf = requestAnimationFrame(loop);
  }

  /* -------------------------------------------------------------- VS card */
  function powerOf(t, game){
    if(t === game.localTank && window.Progression){
      try { return Progression.xpProgress(t.def.id).level; } catch(e){}
    }
    var h = 0, s = String(t.name || '');
    for(var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997;
    return (t.def.tier || 1) * 2 + (h % 6);
  }

  function vsCard(t, game, i, side){
    var me = t === game.localTank;
    return '<div class="vs-card ' + side + (me ? ' me' : '') + '" style="--i:' + i + '" data-tank="' + t.def.id + '">' +
      (me ? '<div class="vs-you">YOU</div>' : '') +
      '<img alt="">' +
      '<div class="vs-tank">' + esc(t.def.name) + '</div>' +
      '<div class="vs-player">' + esc(me ? (t.name || 'You') : t.name) + '</div>' +
      '<div class="vs-power">POWER <b>' + powerOf(t, game) + '</b></div>' +
    '</div>';
  }

  function showVs(game){
    hideVs();
    var me = game.localTank;
    if(!me) return;
    var list = (game.tanks || []).filter(function(t){ return t && !t.isDummy && !t.isPanzer; });
    var mine = list.filter(function(t){ return t.team === me.team; });
    var foes = list.filter(function(t){ return t.team !== me.team; });
    mine.sort(function(a, b){ return (a === me ? -1 : 0) - (b === me ? -1 : 0); });
    var el = document.createElement('div');
    el.id = 'vs-intro';
    el.innerHTML =
      '<div class="vs-row foes">' + foes.map(function(t, i){ return vsCard(t, game, i, 'foe'); }).join('') + '</div>' +
      '<div class="vs-mid"><span>VS</span></div>' +
      '<div class="vs-row mine">' + mine.map(function(t, i){ return vsCard(t, game, i, 'mate'); }).join('') + '</div>';
    document.body.appendChild(el);
    el.querySelectorAll('.vs-card').forEach(function(c){
      var img = c.querySelector('img');
      thumb(c.dataset.tank).then(function(u){ if(u) img.src = u; });
    });
  }

  function hideVs(){
    var el = document.getElementById('vs-intro');
    if(el && el.parentNode) el.parentNode.removeChild(el);
  }

  /* Exposed so a screen that changes cosmetics can force the next thumb() to
     redraw without knowing how the cache is keyed. */
  function invalidate(){ _thumbSig = ''; _thumbs = {}; _thumbPending = {}; }

  return { open: open, refreshTeam: renderRoster, showVs: showVs, hideVs: hideVs, thumb: thumb, invalidate: invalidate };
})();
