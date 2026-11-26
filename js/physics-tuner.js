/* ============================================================================
   PHYSICS TUNER — the Prototype Park's live handling editor.

   WHAT THIS IS. A collapsible, dark-themed overlay in the top-right corner
   that edits the numbers the tank drive actually reads, one tank at a time,
   while a match is running. Every control writes into a per-tank SPEC and then
   calls Tank.applyPhysicsSpec() on the tanks of that type, which re-derives the
   unit-space hull (Tank._hullDrive), the engine rates (Tank._engine), the
   collider box, the centre of mass and the body's gravity. Nothing in the drive
   loop is bypassed or duplicated: the tuner feeds the same file the game ships.

   UNITS ARE THE HULL FILE'S OWN. m/s, m/s², deg/s, deg/s², kg, metres — the
   same numbers as CONFIG.TANKI_PHYSICS.hulls, so a preset here and the shipped
   class are directly comparable, and a pasted spec can be moved back into
   config.js unchanged.

   THERE IS NO DrivingController IN THIS PROJECT. The equivalent live object is
   CONFIG.TANKI_PHYSICS + Tank._hullDrive(), which converts the file's units
   into game units once per tank and caches the result. `updateSpec(spec)` is
   therefore PhysicsTuner.setSpec() + Tank.applyPhysicsSpec(); the rest of the
   game is untouched.

   The json it emits is exactly what the panel holds:

       { "version": 1,
         "specs": { "coolbuddy": { "maxSpeed": 12, ... }, ... } }

   so a spec copied out of the panel can be handed back and written into the
   game permanently.
   ========================================================================== */
(function(){
  if(window.PhysicsTuner) return;

  const STORE = 'mtl.physicsSpecs.v1';
  const SPECS = (function(){
    try { const s = JSON.parse(localStorage.getItem(STORE) || '{}'); return (s && typeof s === 'object') ? s : {}; }
    catch(e){ return {}; }
  })();

  /* The panel is one screenful of controls, so the schema is data: section,
     label, path into the spec, range, step, unit. `toggle` rows are checkboxes
     and `int` rows snap to whole numbers. */
  const SECTIONS = [
    { title: '1. SPEED & ACCELERATION', rows: [
      { path:'maxSpeed',            label:'Max speed',              min:5,  max:20, step:0.1, unit:'m/s' },
      { path:'acceleration',        label:'Acceleration',           min:4,  max:25, step:0.1, unit:'m/s²' },
      { path:'reverseAcceleration', label:'Reverse acceleration',   min:6,  max:30, step:0.1, unit:'m/s²' },
      { path:'lateralAcceleration', label:'Lateral acceleration',   min:5,  max:35, step:0.1, unit:'m/s²', hint:'lower = more slide' },
      { path:'speedBoost',          label:'Speed boost (1.35x)',    toggle:true },
    ]},
    { title: '2. TURNING & CONTROLS', rows: [
      { path:'turnSpeed',       label:'Turn speed',        min:50,  max:200, step:1, unit:'°/s' },
      { path:'turnAcceleration',label:'Turn acceleration', min:60,  max:250, step:1, unit:'°/s²' },
      { path:'antiInertialTurnAcceleration', label:'Anti-inertial turn', min:100, max:500, step:1, unit:'°/s²' },
      { path:'reverseBackTurn', label:'Reverse back turn', toggle:true },
    ]},
    { title: '3. HULL & MASS', rows: [
      { path:'mass',                        label:'Mass',            min:800,  max:5000, step:10, unit:'kg' },
      { path:'dimensions.width',            label:'Width',           min:1.8,  max:3.5,  step:0.05, unit:'m' },
      { path:'dimensions.height',           label:'Height',          min:0.6,  max:1.5,  step:0.05, unit:'m' },
      { path:'dimensions.length',           label:'Length',          min:2.5,  max:5.0,  step:0.05, unit:'m' },
      { path:'suspension.centerOfMassYOffset', label:'COM Y offset', min:-0.4, max:0.1,  step:0.01, unit:'m' },
    ]},
    { title: '4. SUSPENSION', rows: [
      { path:'suspension.numRaysPerTrack', label:'Rays / track',    min:3,   max:8,   step:1, int:true },
      { path:'suspension.maxRayLength',    label:'Max ray length',  min:0.3, max:1.0, step:0.01, unit:'m' },
      { path:'suspension.nominalRayLength',label:'Nominal ray',     min:0.1, max:0.6, step:0.01, unit:'m' },
      { path:'suspension.dampingRatio',    label:'Damping ratio',   min:0.1, max:1.2, step:0.01 },
      { path:'suspension.trackLengthRatio',label:'Track length',    min:0.5, max:1.0, step:0.01 },
      { path:'suspension.trackInset',      label:'Track inset',     min:0.1, max:0.8, step:0.01, unit:'m' },
      { path:'suspension.rayOffset',       label:'Ray offset',      min:0.0, max:0.3, step:0.01, unit:'m' },
    ]},
    { title: '5. WORLD & RECOIL', rows: [
      { path:'gravity',       label:'Gravity',        min:-20, max:-5, step:0.5, unit:'m/s²' },
      { path:'recoilImpulse', label:'Recoil impulse', min:0,   max:10000, step:50, unit:'N·s' },
    ]},
  ];

  const HULLS = ['wasp','viking','mammoth'];
  const GRADES = ['Mk1','Mk4','Mk7+'];
  const HULL_LABEL = { wasp:'Wasp', viking:'Viking', mammoth:'Mammoth' };

  let current = null;              /* tank id being edited */
  let panel = null, bodyEl = null, tankSel = null, noteEl = null;
  let rows = [];
  let applyPending = false;

  function cfg(){ return (typeof CONFIG !== 'undefined' && CONFIG.TANKI_PHYSICS) ? CONFIG.TANKI_PHYSICS : null; }
  function allTanks(){ return (typeof TANKS !== 'undefined') ? TANKS : {}; }
  function game(){ return (window.Menu && Menu.game) || window.game || null; }

  function getPath(obj, path){
    const parts = path.split('.');
    let v = obj;
    for(const p of parts){ if(v == null) return undefined; v = v[p]; }
    return v;
  }
  function setPath(obj, path, val){
    const parts = path.split('.');
    let v = obj;
    for(let i=0;i<parts.length-1;i++){
      if(typeof v[parts[i]] !== 'object' || v[parts[i]] === null) v[parts[i]] = {};
      v = v[parts[i]];
    }
    v[parts[parts.length-1]] = val;
  }

  /* -- presets ------------------------------------------------------------- */
  function presetFor(hullId, grade){
    const P = cfg(); if(!P || !P.hulls || !P.hulls[hullId]) return null;
    const cls = P.hulls[hullId];
    const g = cls.grades[grade] || cls.grades['Mk7+'] || cls.grades[Object.keys(cls.grades)[0]];
    if(!g) return null;
    return {
      maxSpeed: g.maxSpeed, acceleration: g.acceleration,
      reverseAcceleration: g.reverseAcceleration, lateralAcceleration: g.lateralAcceleration,
      speedBoost: false,
      turnSpeed: g.turnSpeed, turnAcceleration: g.turnAcceleration,
      antiInertialTurnAcceleration: g.antiInertialTurnAcceleration,
      reverseBackTurn: P.reverseBackTurn !== false,
      mass: g.mass,
      dimensions: Object.assign({ width:2.15, height:0.82, length:3.25 }, cls.dimensions || {}),
      suspension: Object.assign({ numRaysPerTrack:5, maxRayLength:0.5, nominalRayLength:0.25,
                                  dampingRatio:0.62, trackLengthRatio:0.8, trackInset:0.4,
                                  rayOffset:0.1, centerOfMassYOffset:-0.16 },
                                cls.suspension || {}),
      gravity: (typeof P.gravity === 'number') ? P.gravity : -10,
      recoilImpulse: g.recoilImpulse,
    };
  }

  function hullIdOf(def){
    const P = cfg(); if(!P || !def) return 'viking';
    const kmh = (def.speed || 0) * ((typeof CONFIG !== 'undefined' && CONFIG.U_TO_KMH) || 2.16);
    const C = P.classByKmh || { light:40, medium:30 };
    return kmh > C.light ? 'wasp' : (kmh >= C.medium ? 'viking' : 'mammoth');
  }

  function defaultFor(tankId){
    const def = allTanks()[tankId] || null;
    const P = cfg();
    return presetFor(hullIdOf(def), (P && P.grade) || 'Mk7+') || presetFor('viking','Mk7+');
  }

  /* -- the public spec surface --------------------------------------------- */
  function specFor(tankId){
    if(!tankId) return null;
    const s = SPECS[tankId];
    return s || null;
  }
  function boostFor(tankId){
    const s = tankId ? SPECS[tankId] : null;
    return !!(s && s.speedBoost);
  }

  function save(){
    try { localStorage.setItem(STORE, JSON.stringify(SPECS)); } catch(e){}
  }

  /* Push a spec into the running tanks.

     `onlyId` defaults to the tank being edited, but an IMPORT can carry several
     tanks at once (and `applyAll` is used after one), so it can also be null for
     "every tank that has a spec". A tank whose spec was just changed must be
     re-derived even while another tank is selected — otherwise a pasted bundle
     would only take effect on whichever row the panel happened to be on. */
  function pushToTanks(onlyId){
    const g = game();
    if(!g || !g.tanks) return;
    const want = (onlyId === null) ? null : (onlyId === undefined ? current : onlyId);
    for(const t of g.tanks){
      if(!t || !t.def) continue;
      if(want === null ? !SPECS[t.def.id] : t.def.id !== want) continue;
      try { if(t.applyPhysicsSpec) t.applyPhysicsSpec(); } catch(e){}
    }
  }

  function queueApply(){
    if(applyPending) return;
    applyPending = true;
    const run = () => { applyPending = false; pushToTanks(); };
    if(window.requestAnimationFrame) requestAnimationFrame(run); else setTimeout(run, 16);
  }

  function setSpec(tankId, spec, silent){
    if(!tankId || !spec) return;
    SPECS[tankId] = spec;
    save();
    if(!silent) queueApply();
    if(tankId === current) refreshControls();
  }

  /* -- UI ------------------------------------------------------------------- */
  const CSS = `
  .pt-panel{position:fixed;top:12px;right:12px;width:302px;z-index:9500;
    background:linear-gradient(180deg,rgba(14,18,24,.97),rgba(9,12,16,.97));
    border:1px solid rgba(120,200,255,.22);border-radius:10px;
    box-shadow:0 18px 50px rgba(0,0,0,.55),0 0 0 1px rgba(0,0,0,.5) inset;
    font:11.5px/1.35 Consolas,Menlo,monospace;color:#c9d8e6;overflow:hidden;
    user-select:none;backdrop-filter:blur(6px);}
  .pt-panel.pt-off{display:none}
  .pt-head{display:flex;align-items:center;gap:8px;padding:8px 10px;cursor:pointer;
    background:linear-gradient(180deg,rgba(34,46,60,.9),rgba(18,24,32,.9));
    border-bottom:1px solid rgba(120,200,255,.16)}
  .pt-head b{font-size:11px;letter-spacing:1.4px;color:#7fd3ff;font-weight:700}
  .pt-head .pt-tag{margin-left:auto;font-size:9.5px;color:#5d7183;letter-spacing:.5px}
  .pt-body{max-height:70vh;overflow-y:auto;padding:8px 10px 10px}
  .pt-panel.pt-folded .pt-body{display:none}
  .pt-row{display:flex;align-items:center;gap:6px;margin:3px 0}
  .pt-row label{flex:0 0 118px;color:#93a7b8;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pt-row input[type=range]{flex:1;height:14px;accent-color:#39a8ff;background:transparent}
  .pt-row .pt-val{flex:0 0 58px;text-align:right;color:#e7f2fb;font-variant-numeric:tabular-nums;font-size:10.5px}
  .pt-sec{margin:9px 0 3px;padding-top:7px;border-top:1px solid rgba(120,200,255,.12);
    color:#6f8ea6;font-size:9.5px;letter-spacing:1.1px}
  .pt-actions{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:10px}
  .pt-actions button,.pt-presets button{font:10.5px Consolas,monospace;color:#cfe8ff;cursor:pointer;
    background:rgba(40,62,84,.65);border:1px solid rgba(120,200,255,.22);border-radius:5px;padding:5px 4px}
  .pt-actions button:hover,.pt-presets button:hover{background:rgba(58,104,150,.8);color:#fff}
  .pt-actions .pt-wide{grid-column:1/3}
  .pt-presets{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 2px}
  .pt-presets button{padding:3px 5px;font-size:10px}
  .pt-select{width:100%;background:rgba(16,22,30,.95);color:#dceaf6;border:1px solid rgba(120,200,255,.22);
    border-radius:5px;padding:4px 6px;font:11px Consolas,monospace;margin:2px 0 4px}
  .pt-note{color:#6f8698;font-size:9.5px;margin-top:7px;min-height:12px}
  .pt-toggle{display:flex;align-items:center;gap:6px;flex:1}
  .pt-toggle input{accent-color:#39a8ff}
  .pt-badge{display:inline-block;padding:0 4px;border-radius:3px;background:#1c3b52;color:#7fd3ff;font-size:9px}
  `;

  function el(tag, cls, txt){
    const n = document.createElement(tag);
    if(cls) n.className = cls;
    if(txt != null) n.textContent = txt;
    return n;
  }

  function build(){
    if(panel) return panel;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    panel = el('div', 'pt-panel pt-off');
    panel.id = 'pt-panel';

    const head = el('div', 'pt-head');
    const title = el('b', null, 'PHYSICS TUNER');
    const tag = el('span', 'pt-tag', 'PROTOTYPE PARK');
    head.appendChild(title); head.appendChild(tag);
    head.addEventListener('click', () => panel.classList.toggle('pt-folded'));

    bodyEl = el('div', 'pt-body');

    tankSel = el('select', 'pt-select');
    tankSel.addEventListener('change', () => selectTank(tankSel.value));

    const presets = el('div', 'pt-presets');
    for(const h of HULLS){
      for(const g of GRADES){
        const b = el('button', null, HULL_LABEL[h].slice(0,3).toUpperCase() + ' ' + g);
        b.title = HULL_LABEL[h] + ' ' + g + ' — load these numbers into the panel';
        b.addEventListener('click', () => {
          const p = presetFor(h, g);
          if(p && current){ setSpec(current, p); note('loaded preset ' + HULL_LABEL[h] + ' ' + g); }
        });
        presets.appendChild(b);
      }
    }

    bodyEl.appendChild(tankSel);
    bodyEl.appendChild(presets);

    rows = [];
    for(const sec of SECTIONS){
      bodyEl.appendChild(el('div', 'pt-sec', sec.title));
      for(const f of sec.rows){
        const row = el('div', 'pt-row');
        const lab = el('label', null, f.label);
        if(f.hint) lab.title = f.hint;
        row.appendChild(lab);
        if(f.toggle){
          const wrap = el('div', 'pt-toggle');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          wrap.appendChild(cb);
          row.appendChild(wrap);
          cb.addEventListener('change', () => {
            if(!current) return;
            const s = ensureSpec();
            setPath(s, f.path, !!cb.checked);
            save(); queueApply();
          });
          rows.push({ field:f, input:cb, kind:'toggle' });
          bodyEl.appendChild(row);
          continue;
        }
        const range = document.createElement('input');
        range.type = 'range';
        range.min = f.min; range.max = f.max; range.step = f.step || 0.01;
        const val = el('span', 'pt-val');
        const paint = () => {
          const v = getPath(current ? (SPECS[current] || {}) : {}, f.path);
          const num = (typeof v === 'number') ? v : f.min;
          range.value = num;
          val.textContent = (f.int ? Math.round(num) : (+num).toFixed(f.step >= 1 ? 0 : (f.step >= 0.1 ? 1 : 2))) + (f.unit ? ' ' + f.unit : '');
          val.title = f.label + ' (' + f.min + ' … ' + f.max + ')';
        };
        range.addEventListener('input', () => {
          if(!current) return;
          let v = parseFloat(range.value);
          if(f.int) v = Math.round(v);
          const s = ensureSpec();
          setPath(s, f.path, v);
          save();
          paint();
          queueApply();
        });
        row.appendChild(range); row.appendChild(val);
        rows.push({ field:f, input:range, readout:val, kind:'range', paint });
        bodyEl.appendChild(row);
      }
    }

    const actions = el('div', 'pt-actions');
    const mkBtn = (label, fn, wide, title) => {
      const b = el('button', wide ? 'pt-wide' : null, label);
      if(title) b.title = title;
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    mkBtn('COPY JSON', copyOne, false, 'copy this tank\'s spec');
    mkBtn('COPY ALL', copyAll, false, 'copy every tuned tank');
    mkBtn('PASTE JSON', pasteJson, false, 'paste a spec (or a {specs:{...}} bundle)');
    mkBtn('APPLY LIVE', () => { pushToTanks(); note('applied to ' + current); }, false);
    mkBtn('RESET', () => {
      if(!current) return;
      const d = defaultFor(current);
      if(d){ setSpec(current, d); note('reset to the shipped hull'); }
    }, false);
    mkBtn('CLOSE', () => close(), false);

    noteEl = el('div', 'pt-note', '');
    bodyEl.appendChild(actions);
    bodyEl.appendChild(noteEl);

    panel.appendChild(head);
    panel.appendChild(bodyEl);
    document.body.appendChild(panel);
    return panel;
  }

  function note(msg){
    if(noteEl) noteEl.textContent = msg || '';
  }

  function ensureSpec(){
    if(!current) return null;
    if(!SPECS[current]) SPECS[current] = defaultFor(current);
    return SPECS[current];
  }

  function fillTankList(){
    if(!tankSel) return;
    const ids = [];
    const all = allTanks();
    /* Every tank in the match first, then the whole roster: the panel has to be
       able to pre-tune a hull that is not on the field yet, and selecting one
       from another tank's match is the normal way to set up a comparison. */
    const g = game();
    if(g && g.tanks) for(const t of g.tanks){ if(t && t.def && t.def.id && ids.indexOf(t.def.id) < 0) ids.push(t.def.id); }
    for(const k in all) if(all[k] && all[k].id && ids.indexOf(all[k].id) < 0) ids.push(all[k].id);
    /* A tank being tuned but not in the match still has to be selectable. */
    for(const k in SPECS) if(ids.indexOf(k) < 0) ids.push(k);
    ids.sort();
    tankSel.innerHTML = '';
    for(const id of ids){
      const o = document.createElement('option');
      o.value = id;
      o.textContent = (all[id] && all[id].name ? all[id].name : id) + '  [' + id + ']';
      tankSel.appendChild(o);
    }
    if(current && ids.indexOf(current) >= 0) tankSel.value = current;
  }

  function refreshControls(){
    for(const r of rows){
      if(r.kind === 'toggle'){
        const v = getPath(SPECS[current] || {}, r.field.path);
        r.input.checked = !!v;
      } else if(r.paint){
        r.paint();
      }
    }
  }

  function selectTank(id){
    current = id;
    if(!SPECS[id]){
      const g = game();
      const live = g && g.tanks ? g.tanks.find(t => t && t.def && t.def.id === id) : null;
      /* A tank already in the match starts from what it is actually driving on
         right now, not from a guess. */
      let base = null;
      if(live && live._hullDrive){
        const h = live._hullDrive();
        if(h){
          const P = cfg() || {};
          const M = P.metresPerUnit || 0.6;
          base = {
            maxSpeed: h.maxSpeed * M, acceleration: h.accel * M,
            reverseAcceleration: h.reverseAccel * M, lateralAcceleration: h.latAccel * M,
            speedBoost: false,
            turnSpeed: h.turnRate * 180 / Math.PI, turnAcceleration: h.turnAccel * 180 / Math.PI,
            antiInertialTurnAcceleration: h.antiInertial * 180 / Math.PI,
            reverseBackTurn: !P || P.reverseBackTurn !== false,
            mass: h.mass,
            dimensions: { width: h.width * M, height: h.height * M, length: h.length * M },
            suspension: {
              numRaysPerTrack: h.rays, maxRayLength: h.maxRayLength * M,
              nominalRayLength: h.rayLength * M, dampingRatio: h.dampingRatio,
              trackLengthRatio: h.trackLengthRatio, trackInset: h.trackInset * M,
              rayOffset: h.rayOffset * M, centerOfMassYOffset: h.comY * M,
            },
            gravity: (P && typeof P.gravity === 'number') ? P.gravity : -10,
            recoilImpulse: h.recoilImpulse,
          };
        }
      }
      SPECS[id] = base || defaultFor(id);
      save();
    }
    refreshControls();
    note((SPECS[id] && SPECS[id].speedBoost) ? 'boost ON' : '');
  }

  function specJson(){
    if(!current) return '{}';
    return JSON.stringify({ version: 1, specs: { [current]: SPECS[current] } }, null, 2);
  }
  function allJson(){
    return JSON.stringify({ version: 1, specs: SPECS }, null, 2);
  }

  function copyText(txt, label){
    try {
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(txt).then(() => note(label + ' copied'), () => fallback());
      } else fallback();
    } catch(e){ fallback(); }
    function fallback(){
      /* Clipboard permission is not always there (and not in every browser);
         the console is the guaranteed channel, and the panel says where. */
      try { console.log('[PHYSICS TUNER] ' + label + ':\n' + txt); } catch(e){}
      note(label + ' printed to the console');
    }
  }

  function copyOne(){ if(current) copyText(specJson(), 'JSON'); }
  function copyAll(){ copyText(allJson(), 'all JSON'); }

  function applyPasted(obj){
    if(!obj || typeof obj !== 'object') return false;
    const bundle = (obj.specs && typeof obj.specs === 'object') ? obj.specs : null;
    if(bundle){
      let n = 0;
      for(const k in bundle){
        if(bundle[k] && typeof bundle[k] === 'object'){ SPECS[k] = bundle[k]; n++; }
      }
      save();
      if(!current && n) current = Object.keys(bundle)[0];
      fillTankList();
      refreshControls();
      pushToTanks(null);
      note('imported ' + n + ' tank spec' + (n === 1 ? '' : 's'));
      return true;
    }
    if(!current) return false;
    SPECS[current] = obj;
    save(); refreshControls(); pushToTanks();
    note('imported into ' + current);
    return true;
  }

  function pasteJson(){
    let txt = '';
    try { txt = window.prompt('Paste physics JSON (a single spec, or {"specs":{...}}):', ''); } catch(e){ return; }
    if(!txt) return;
    try {
      if(!applyPasted(JSON.parse(txt))) note('that was not a spec object');
    } catch(e){ note('not valid JSON'); }
  }

  function open(){
    build();
    fillTankList();
    if(!current){
      const g = game();
      const t = g && g.localTank;
      current = (t && t.def && t.def.id) || (tankSel && tankSel.value) || null;
      if(current) selectTank(current);
    }
    panel.classList.remove('pt-off');
    note('edits apply live');
  }
  function close(){ if(panel) panel.classList.add('pt-off'); }
  function toggle(){ if(!panel || panel.classList.contains('pt-off')) open(); else close(); }

  function isOpen(){ return !!(panel && !panel.classList.contains('pt-off')); }

  window.PhysicsTuner = {
    specs: SPECS,
    specFor, boostFor, setSpec,
    defaultFor, presetFor, open, close, toggle, isOpen,
    apply: pushToTanks,
    applyAll: () => pushToTanks(null),
    toJson: () => allJson(),
    importJson: applyPasted,
    select: (id) => { open(); selectTank(id); },
  };
})();
