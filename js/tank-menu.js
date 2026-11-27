/* ============================================================
   tank-menu.js — Fullscreen tank detail menu
   3D viewer fills screen, UI overlays on top.
   Night lighting, grid floor, bold fonts, icons.
   ============================================================ */

window.TankMenu = (function(){

  var MECHANICS = {
    flamethrower: {
      name:'Flamethrower', icon:'🔥',
      desc:'Short-range continuous fire stream. Ignores armor and deals damage over time. Devastating in close quarters but useless at range. Tip: close the gap behind cover, burn the target, then back off before overheat.'
    },
    magazine: {
      name:'Magazine', icon:'🔁',
      desc:'Fires a burst of shells in quick succession, then reloads the full magazine. Timing your bursts is key. Tip: dump the whole magazine into one target, then use cover during the reload.'
    },
    railgun: {
      name:'Railgun', icon:'⚡',
      desc:'Charged electromagnetic shot that pierces through armor and enemies. Slow fire rate but devastating penetration. Tip: hold high ground and line up shots through multiple targets.'
    },
    healShells: {
      name:'Heal Shells', icon:'💚',
      desc:'Specialized rounds that repair allied tanks on impact. Support your team by keeping them in the fight. Tip: stay behind the front line and top up teammates between fights.'
    },
    doubleBarrel: {
      name:'Double Barrel', icon:'🎯',
      desc:'Twin cannons fire alternating shots. Higher sustained damage output but requires careful aim to align both barrels. Tip: toggle double fire on slow targets, single for sustained fire.'
    },
    autocannon: {
      name:'Autocannon', icon:'💥',
      desc:'Rapid-fire rotary cannon. Shreds light targets with sheer volume of fire but struggles against heavy armor. Tip: hold the trigger on one target and never let them breathe.'
    },
    heatMagazine: {
      name:'HEAT Magazine', icon:'💣',
      desc:'Explosive anti-tank rounds in a magazine. Each shell deals massive burst damage but magazine reload is punishing. Tip: commit to one target and keep firing; reposition only after the magazine empties.'
    },
    splashShells: {
      name:'Splash Shells', icon:'💣',
      desc:'Shells burst on impact, damaging nearby enemies. Tip: fire at the ground next to targets to splash; never duel head-on.'
    },
    landmines: {
      name:'Landmines', icon:'💣',
      desc:'Throws landmines that detonate on proximity or after 30s. Tip: seed mines across choke points and retreat paths, not at the enemy directly.'
    },
    burstFire: {
      name:'Burst Fire', icon:'🎯',
      desc:'Fires a multi-round burst with a short delay between shots. Tip: lead targets and fire the burst into their path.'
    },
    shotgun: {
      name:'Shotgun', icon:'🔫',
      desc:'Fires a spread of glowing pellets; devastating up close, and the kick throws the tank backwards. Tip: get inside 20m, aim centre mass, and keep firing.'
    },
    salvoGear: {
      name:'Salvo Gear', icon:'⚙',
      desc:'A switch beside the super slot: SINGLE fires one shell, SALVO fires both magazine shells at once for double damage and double kick. One second between flips, and it never needs reloading.'
    },
    artillery: {
      name:'Artillery', icon:'💣',
      desc:'Arcs shells over cover to splash a whole group. Tip: stay behind cover, lob shells over obstacles, and never let enemies close to 22m.'
    }
  };

  var TANK_MECHANICS = {
    coolbuddy: [],
    helix:     ['flamethrower'],
    striker:   ['railgun'],
    ghost:     [],
    sturmratte:['doubleBarrel','railgun'],
    rapid:     ['magazine'],
    vulkan:    ['heatMagazine'],
    panzer:    [],
    demolisher:['landmines'],
    grom:      ['splashShells'],
    burst:     ['shotgun','salvoGear'],
    predator:  ['burstFire'],
    double:    ['doubleBarrel','magazine'],
    mortar:    ['artillery'],
    hellfire:  [],
    bradley:   ['autocannon'],
    striker2:  ['railgun','splashShells','magazine']
  };

  var STAT_ICONS = {
    hp:'❤️', damage:'⚔️', speed:'💨', reload:'⏱️', magazine:'🔁',
    mass:'⚖️', viewRange:'👁️', shellSpeed:'🚀', armor:'🛡️'
  };

  /* Spray system data keys */
  const SPRAY_SETTINGS_KEY = 'tankparty_sprays';

  function loadSpraysData(){
    try{
      return JSON.parse(localStorage.getItem(SPRAY_SETTINGS_KEY) || '{}');
    }catch(e){ return {}; }
  }
  function saveSpraysData(data){
    localStorage.setItem(SPRAY_SETTINGS_KEY, JSON.stringify(data));
  }
  function getOwnedSprays(){
    var owned = (loadSpraysData().owned || []).slice();
    // The store keeps its own copy in tankparty_settings; merge it in so a
    // spray bought in the store shows up here (and vice-versa).
    try{
      if(typeof window.getOwnedSprays === 'function'){
        (window.getOwnedSprays() || []).forEach(function(id){
          if(!owned.includes(id)) owned.push(id);
        });
      }
    }catch(e){}
    return owned;
  }
  function addOwnedSpray(sprayId){
    var data = loadSpraysData();
    if(!data.owned) data.owned = [];
    if(!data.owned.includes(sprayId)) data.owned.push(sprayId);
    saveSpraysData(data);
    try{
      if(typeof window.addOwnedSpray === 'function') window.addOwnedSpray(sprayId);
    }catch(e){}
  }
  function getEquippedSprays(){
    return loadSpraysData().equipped || {};
  }
  /* Which tank (if any) is currently wearing this spray. */
  function getSprayOwner(sprayId){
    var eq = getEquippedSprays();
    var ids = Object.keys(eq);
    for(var i = 0; i < ids.length; i++){
      var v = eq[ids[i]];
      var has = Array.isArray(v) ? v.indexOf(sprayId) >= 0 : v === sprayId;
      if(has) return ids[i];
    }
    return null;
  }
  /* ============================================================
     HOW MANY SPRAYS A TANK WEARS

     WHAT WAS WRONG: one spray was a tank's entire budget, and that one spray
     could be stamped three times. So owning three sprays gave you no more than
     owning one, and the "3" in the UI meant three copies of the same sticker.

     WHAT IT MEANS NOW: a spray is one stamp. The 3 limit is how many DIFFERENT
     sprays a tank can carry, and it is additionally capped by how many you
     actually own — own one spray and you can place exactly one. Each spray
     still lives on exactly one tank, so taking it to another tank means taking
     it off this one first.

     The stored record stays a plain map, tankId -> id or array of ids. Both
     shapes are read: saves written before this change hold a string, and
     rewriting them on load would log every player out of their spray for no
     reason.
     ============================================================ */
  var MAX_SPRAYS = 3;

  function equippedListFor(tankId){
    var eq = getEquippedSprays();
    var v = eq[tankId];
    var list = Array.isArray(v) ? v.slice() : (v ? [v] : []);
    var owned = getOwnedSprays();
    /* A spray only counts while you own it — you get them from the store. */
    return list.filter(function(id){ return owned.indexOf(id) >= 0; });
  }
  function sprayBudget(){
    return Math.min(MAX_SPRAYS, getOwnedSprays().length);
  }
  function saveEquippedList(tankId, list){
    var data = loadSpraysData();
    if(!data.equipped) data.equipped = {};
    if(list && list.length) data.equipped[tankId] = list.slice(0, MAX_SPRAYS);
    else delete data.equipped[tankId];
    saveSpraysData(data);
  }
  function addEquippedSpray(tankId, sprayId){
    if(!sprayId) return false;
    if(getOwnedSprays().indexOf(sprayId) < 0) return false;
    var owner = getSprayOwner(sprayId);
    if(owner && owner !== tankId) return false;
    var list = equippedListFor(tankId);
    if(list.indexOf(sprayId) >= 0) return true;
    if(list.length >= sprayBudget()) return false;
    list.push(sprayId);
    saveEquippedList(tankId, list);
    return true;
  }
  function removeEquippedSpray(tankId, sprayId){
    saveEquippedList(tankId, equippedListFor(tankId).filter(function(id){ return id !== sprayId; }));
  }
  /* Legacy single-value setter, kept for the two callers that mean "all of it"
     (unequip everything) and for any save that still spells a spray as a string. */
  function setEquippedSpray(tankId, sprayId){
    if(!sprayId){ saveEquippedList(tankId, []); return; }
    var owner = getSprayOwner(sprayId);
    if(owner && owner !== tankId) return;
    saveEquippedList(tankId, [sprayId]);
  }
  function getEquippedSprayForTank(tankId){
    return equippedListFor(tankId)[0] || null;
  }
  function getSprayPlacements(){
    return loadSpraysData().placements || {};
  }
  function setSprayPlacement(tankId, placement){
    var data = loadSpraysData();
    if(!data.placements) data.placements = {};
    if(placement){
      data.placements[tankId] = placement;
    }else{
      delete data.placements[tankId];
    }
    saveSpraysData(data);
  }
  function getSprayPlacement(tankId){
    var placements = getSprayPlacements();
    return placements[tankId] || null;
  }

  var _currentTank = null;
  /* THE GHOST TRY-ON (Style tab): the style the viewer is wearing right now
     without it being equipped. It lives only for as long as this screen is
     open — it is never written to the save, and every exit (closing the tank,
     switching tab, equipping something) clears it and repaints the tank with
     what is really equipped. */
  var _viewStyle = null;
  /* Ghost try-on for paints: { id, part } or null. Never saved. */
  var _viewPaint = null;
     var _scene = null, _camera = null, _renderer = null, _tankGroup = null, _ink = null;
  /* Polished display floor: a planar reflection of the tank, plus the white
     floor marks. Built once per viewer and torn down with it. */
  var _floorGroup = null, _floorMat = null, _reflectRT = null, _reflectCam = null;
  var _reflectTexMatrix = null, _reflectSize = new THREE.Vector2(1, 1);
  var _floorMarks = [], _floorMarkMats = [], _floorHidden = [];
  var _reflectTmp = new THREE.Vector3(), _reflectTmp2 = new THREE.Vector3();
  var _previewTank = null;   /* the real Tank the viewer is showing */
  var _viewerHost = null;
  var _dragRoot = null;
  var _bottomRO = null;
  var _bottomH = 0;         /* px the bottom block covers; see the look target lift */
  var _tankReady = false;   /* tank geometry finished building (model loads async) */
  var _usingModel = false;  /* preview shows the real GLB instead of the box build */
  var _gunBox = null;       /* root-space box covering the gun */
  var _viewerToken = 0;     /* bumped by destroy() so a late model load bails out */
  var _loopId = null;
  var _dragging = false, _lastX = 0, _lastY = 0, _rotY = 0, _velX = 0;
  /* Never on its own — see the turntable block near onDragStart(). */
  var _autoRotate = false, _autoTimer = null;
  /* ZOOM IS A 0..1 SLIDER OVER A GEOMETRIC RANGE, not a straight line between
     two points. 0 is the farthest stop, 1 the closest, and the distance is
     interpolated in ratio space so one wheel notch moves the camera by the same
     PROPORTION wherever it currently is -- a linear lerp crawls when you are
     far out and slams into the tank when you are close in.

     The two stops are the old ones doubled. The screen used to open at `far`
     with `near` a little over half of it; `near` is now half of that again
     (2x more zoom in) and `far` is twice the old far (2x more zoom out).
     _ZOOM_HOME puts the opening view back exactly where it was, so a player
     who never touches the wheel sees the same framing as before. */
  var _ZOOM_IN  = 0.29;     /* x the framed distance, closest stop */
  var _ZOOM_OUT = 2.0;      /* x the framed distance, farthest stop */
  var _ZOOM_HOME = Math.log(_ZOOM_OUT) / Math.log(_ZOOM_OUT / _ZOOM_IN);
  var _zoom = _ZOOM_HOME;
  var _zoomTarget = _ZOOM_HOME;

  /* Spray placement state */
  var _placeMode = false;
  var _selectedSpray = null;
  var _sprayMarker = null;
  /* Placement tools: roll (degrees) and size (multiplier), plus which tool's
     number bubble is open. Dragging a tool sideways edits its value. */
  var _sprayRot = 0;
  var _placeTool = null;
  var _toolDrag = null;
  var _raycaster = new THREE.Raycaster();
  var _mouse = new THREE.Vector2();

  /* ============================================================
     PROGRESSION 2.x UI — the XP bar + level buy in the tank window,
     and the FULLSCREEN RESEARCH SCREEN opened by the UPGRADE button:
     dark-gray blueprint grid, fading top/bottom ribbons, horizontal
     card chains joined with arrows, small black outlines everywhere,
     white/gray base colors with amber reserved for buttons and
     special numbers. Per-tank state lives in window.Progression.
     ============================================================ */

  /* Inline white gear glyph — the one currency the upgrade screen knows. */
  function gearSvg(cls){
    return '<svg class="' + (cls || 'tm-gear-ico') + '" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="3.2"/>' +
      '<path d="M12 2.6v2.8M12 18.6v2.8M2.6 12h2.8M18.6 12h2.8M5.4 5.4l2 2M16.6 16.6l2 2M18.6 5.4l-2 2M7.4 16.6l-2 2"/>' +
    '</svg>';
  }

  /* one source of truth for the XP/level block html.
     THE ONLY CURRENCY HERE IS THE GEAR: a full XP line pays exactly one, the
     button reads CLAIM!, and it never asks for cash or upgrade points. */
  function xpBlockHtml(tankId){
    var prog = window.Progression ? Progression.xpProgress(tankId) : null;
    if(!prog) return '<div class="tm-xp-block" id="tm-xp-block"><div class="tm-xp-text">progression unavailable</div></div>';
    var why = '';
    if(!prog.canClaim && !prog.maxed) why = 'Need ' + Math.ceil(prog.need - prog.bank) + ' more XP from battles';
    return '<div class="tm-xp-block' + (prog.canClaim ? ' ready' : '') + '" id="tm-xp-block">' +
      '<div class="tm-xp-head">' +
        '<span class="tm-lv-badge" id="tm-lv-badge">' + (prog.maxed ? 'MAX' : 'LV ' + prog.level) + '</span>' +
        '<span class="tm-cur-chip tm-gear" title="Gears — one per completed XP line, 25 per tank">' + gearSvg() +
          '<b id="tm-cur-gear">' + fmtInt(prog.gears) + '</b><i class="tm-gear-cap">/' + prog.gearCap + '</i></span>' +
      '</div>' +
      '<div class="tm-xp-track" title="' + prog.bank + ' / ' + prog.need + ' XP">' +
        '<div class="tm-xp-fill" id="tm-xp-fill" style="width:' + prog.pct.toFixed(1) + '%"><span class="tm-xp-text" id="tm-xp-text">' + prog.pct.toFixed(0) + '%</span></div>' +
      '</div>' +
      '<div class="tm-xp-foot" id="tm-xp-foot">' +
        '<span class="tm-xp-req" id="tm-xp-req">' + fmtInt(prog.bank) + ' / ' + fmtInt(prog.need) + ' XP</span>' +
        (prog.maxed
          ? '<span class="tm-xp-cost">' + gearSvg('tm-gear-ico sm') + ' MAX LEVEL · ' + fmtInt(prog.gears) + ' gears</span>'
          : '<span class="tm-xp-cost" title="A completed XP line pays one gear">' + gearSvg('tm-gear-ico sm') + ' +1 GEAR</span>' +
            '<button class="tm-lvlup-btn' + (prog.canClaim ? ' ready' : '') + '" id="tm-lvlup" data-why="' + esc(why) + '"' + (prog.canClaim ? '' : ' disabled') + '>CLAIM!</button>') +
      '</div>' +
    '</div>';
  }

  function fmtInt(n){ return (window.Menu && Menu.fmtNum) ? Menu.fmtNum(n) : String(n|0); }
  function esc(v){ return String(v).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

  /* --------------------------------- merged battle stat rows --
     The data behind the fresh stats panel: label + base + bought
     total + unit for every stat the progression can raise. */
  function statsRows(tankId){
    var def = TANKS[tankId];
    var st = window.Progression ? window.Progression.tankStats(tankId) : {};
    var L = st.levels || {};
    var rows = [];
    var add = function(group, label, baseVal, upVal, unit){
      rows.push({ g: group, label: label, base: baseVal, up: upVal, unit: unit || '' });
    };
    add('FIRING', 'Damage', def.damage, def.damage + st.dmgBonus);
    if(def.magSize){
      add('FIRING', 'Magazine', def.magSize, def.magSize);
      add('FIRING', 'Mag reload', def.magReload, Math.max((window.Progression && window.Progression.KNOBS.MAG_RELOAD_FLOOR) || 0.3, def.magReload - st.fireCdS), 's');
    } else {
      add('FIRING', 'Reload', def.reload, Math.max((window.Progression && window.Progression.KNOBS.RELOAD_FLOOR) || 0.05, def.reload - st.fireCdS), 's');
    }
    add('FIRING', 'Shell speed', def.shellSpeed, Math.round(def.shellSpeed * (st.shellVelMult || 1) * 10) / 10);
    add('FIRING', 'Range', def.shellRange, def.shellRange, 'm');
    add('MOBILITY', 'Speed', def.speed, def.speed + st.speedBonus, 'km/h');
    var revFrac = (CONFIG && CONFIG.REVERSE_SPEED_PENALTY) ? 1 / CONFIG.REVERSE_SPEED_PENALTY : 0.6667;
    var revBase = Math.round(def.speed * revFrac * 10) / 10;
    var revUp = Math.round((def.speed + st.speedBonus) * (revFrac + st.reverseKmh / Math.max(6, def.speed)) * 10) / 10;
    add('MOBILITY', 'Reverse speed', revBase, revUp, 'km/h');
    add('MOBILITY', 'Hull turn', def.turn, (def.turn * st.turnMult), '°/s');
    add('MOBILITY', 'Turret turn', def.turretTurn, def.turretTurn * st.turretMult, '°/s');
    add('MOBILITY', 'Acceleration', def.accel, def.accel);
    add('SURVIVABILITY', 'HP', def.hp, def.hp + st.hpBonus);
    add('SURVIVABILITY', 'View range', def.viewRange, def.viewRange, 'm');
    if(def.armor){
      add('SURVIVABILITY', 'Ricochet front', def.armor.front, def.armor.front + st.ricoBonus, '°');
      add('SURVIVABILITY', 'Ricochet side', def.armor.sides, def.armor.sides + st.ricoBonus, '°');
      add('SURVIVABILITY', 'Ricochet back', def.armor.back, def.armor.back + st.ricoBonus, '°');
    }
    var baseCD = (CONFIG && CONFIG.SUPER_COOLDOWN) || 60;
    var chargeDmg = (CONFIG && CONFIG.SUPER_CHARGE_DAMAGE) || 300;
    add('SYSTEMS', 'Super charge', chargeDmg, Math.round(chargeDmg * Math.max((window.Progression && Progression.KNOBS.SUPER_CD_FLOOR) || 8, baseCD - st.superCoolS) / baseCD), ' dmg');
    add('SYSTEMS', 'Super charge rate', 1, st.chargeMult, '×');
    add('SYSTEMS', 'Passive super charge', 0, Math.round(st.passiveRate * 1000) / 10, '% of bar /s');
    add('SYSTEMS', 'Penetration', 0, st.penPct, '% (vs ricochet angle)');
    /* Combat perks: only listed once bought, so a fresh tank's panel stays short. */
    if(st.regenPctS) add('PERKS', 'Field repairs', 0, st.regenPctS, '% HP/s after ' + st.regenDelayS + 's');
    if(st.armorPct) add('PERKS', 'Damage taken', 0, -st.armorPct, '%');
    if(st.lastStandPct) add('PERKS', 'Last stand', 0, st.lastStandPct, '% dmg <35% HP');
    if(st.scavengePct) add('PERKS', 'Scavenger', 0, st.scavengePct, '% HP per kill');
    if(st.overdriveS) add('PERKS', 'Overdrive', 0, st.overdriveS, 's +30% speed per kill');
    if(st.critPct) add('PERKS', 'Weak spot', 0, st.critPct, '% x1.75 hits');
    if(st.lifestealPct) add('PERKS', 'Leech rounds', 0, st.lifestealPct, '% of damage healed');
    if(st.execPct) add('PERKS', 'Executioner', 0, st.execPct, '% dmg vs <30% HP');
    if(st.corrupt) add('PERKS', 'Corruption', 0, 5, 's rot after a kill');
    if(st.fracturePct) add('PERKS', 'Fracture', 0, st.fracturePct, '% dmg per repeated hit (max 3)');
    if(st.brittlePct) add('PERKS', 'Sunder', 0, st.brittlePct, '% extra dmg taken · 3s');
    if(st.slipPct) add('PERKS', 'Slipstream', 0, -st.slipPct, '% dmg at top speed');
    return rows;
  }

  /* ------------------------------------------------- fresh stats table --
     The right-side stats panel now reads the MERGED (bought) numbers:
     research shows up directly in the garage, e.g. "max speed 24 km/h +3".
     Same class names as before, so the old CSS keeps working. */
  var STAT_TIPS = {
    'Damage': 'Damage dealt per shot to enemy tanks. Tree: +3 per Damage level.',
    'Magazine': 'Number of shells fired before reloading the full magazine.',
    'Mag reload': 'Time to reload the whole magazine. Tree: −0.1s per Firerate.',
    'Reload': 'Time between shots. Faster reload = more sustained damage. Tree: −0.1s per Firerate.',
    'Shell speed': 'Velocity of fired shells. Higher = easier to hit moving targets.',
    'Range': 'Maximum distance shells travel before disappearing.',
    'Max speed': 'Maximum forward movement speed. Tree: +3 km/h per Speed level.',
    'Reverse speed': 'Speed while driving backwards. Tree: +3 km/h per Reverse level.',
    'Hull turn': 'How fast the tank body rotates. Tree: +10% per Turning level.',
    'Turret turn': 'How fast the turret tracks targets. Tree: +5% per Turret turning level.',
    'Acceleration': 'How quickly the tank reaches top speed. Higher = snappier handling.',
    'Mass': 'Tank weight. Heavier = harder to push, more stable but slower.',
    'HP': 'Hit points — how much damage you can take before destruction. Tree: +7 per Health level.',
    'View range': 'How far you can spot enemies. Higher = earlier detection.',
    'Ricochet front': 'Ricochet angle vs frontal hits — arriving shells wider than this bounce off. Tree: +4° per Ricochet armor level.',
    'Ricochet side': 'Ricochet angle vs side hits. Tree: +4° per Ricochet armor level.',
    'Ricochet back': 'Ricochet angle vs rear hits. Tree: +4° per Ricochet armor level.',
    'Super cooldown': 'Seconds between super abilities. Tree Super cool: −1s per level (floor 8s).',
    'Super charge rate': 'How fast the super bar fills. Tree Super charge: ×1.10 per level.',
    'Passive super charge': 'The super bar fills on its own once Passive charge is researched.',
    'Penetration': 'Your shells shrink the enemy ricochet window when they hit.',
    'Gadget cooldown': 'HOLD: unused yet — the gadget mechanic arrives in a later update.',
    'Regen wait': 'HOLD: unused yet — the regen mechanic arrives in a later update.',
    'Regen strength': 'HOLD: unused yet — the regen mechanic arrives in a later update.',
  };

  function statsPanelHtml(tankId){
    if(!window.Progression) return '';
    var rows = statsRows(tankId);
    var order = ['FIRING', 'MOBILITY', 'SURVIVABILITY', 'SYSTEMS', 'PERKS'];
    var icons = { 'FIRING': '🎯', 'MOBILITY': '💨', 'SURVIVABILITY': '🛡️', 'SYSTEMS': '⚡', 'PERKS': '🧪' };
    var html = '<div class="tm-panel tm-stats-panel tm-fresh">';
    order.forEach(function(g){
      var got = rows.filter(function(r){
        return r.g === g && !(r.base === 0 && r.up === 0);
      });
      if(g === 'SYSTEMS'){
        got = got.filter(function(r){ return !(r.label === 'Super charge rate' && Math.abs(r.up - 1) < 0.001); });
      }
      if(!got.length) return;
      html += '<div class="tm-stats-section">' +
        '<div class="tm-section-title"><span class="tm-section-icon">' + icons[g] + '</span> ' + g + '</div>';
      got.forEach(function(r){
        var label = r.label === 'Speed' ? 'Max speed' : r.label;
        var upV = Math.round(r.up * 100) / 100;
        var delta = '';
        if(typeof r.base === 'number' && Math.abs(r.up - r.base) > 0.001){
          var d = Math.round((r.up - r.base) * 100) / 100;
          delta = '<span class="tm-stat-delta">' + (d > 0 ? '+' : '−') + Math.abs(d) + '</span>';
        }
        html += '<div class="tm-stat-row">' +
          '<span class="tm-stat-label">' + label + '</span>' +
          '<span class="tm-stat-val">' + upV + (r.unit ? '<i class="tm-stat-unit">' + r.unit + '</i>' : '') + delta + '</span>' +
          '<div class="tm-tooltip">' + (STAT_TIPS[label] || STAT_TIPS[r.label] || '') + '</div></div>';
      });
      html += '</div>';
    });
    return html + '</div>';
  }

  /* ------------------------------------------- FULLSCREEN RESEARCH SCREEN --
     Opens from the UPGRADE button: blueprint grid, three horizontal
     upgrade paths joined with arrows, ribbons fading at both ends. */

  var SUPER_UNLOCK_LVL = 5;   /* was the SUPER radio tab gate */
  var SUPER_NAMES = { big_shells: 'Big shells', mine_dash: 'Mine dash', airstrike: 'Airstrike', molotov: 'Molotov', bush: 'Camouflage bush', cloak: 'Cloak', panzers: 'Panzer drop', reload_boost: 'Rapid reload', landfield: 'Minefield' };

  function superChipHtml(tankId){
    var prog = window.Progression.xpProgress(tankId);
    if(prog.level < SUPER_UNLOCK_LVL){
      return '<div class="tr-super locked" title="Earn XP, buy tank levels — the super table lives here from level 5">⚡ SUPER — UNLOCKS AT TANK LEVEL 5</div>';
    }
    var def = TANKS[tankId];
    var st = Progression.tankStats(tankId);
    var baseCD = (CONFIG && CONFIG.SUPER_COOLDOWN) || 60;
    var effCd = Math.max(Progression.KNOBS.SUPER_CD_FLOOR, baseCD - st.superCoolS);
    var name = (typeof SUPER_INFO !== 'undefined' && SUPER_INFO[def.superType] && SUPER_INFO[def.superType].name) || SUPER_NAMES[def.superType] || 'Super';
    return '<div class="tr-super open" title="Live in battle right now">' +
      '⚡ ' + name.toUpperCase() + ' · charged by <b>' + Math.round(((CONFIG && CONFIG.SUPER_CHARGE_DAMAGE) || 300) * effCd / baseCD) + '</b> damage' +
      (st.chargeMult > 1 ? ' · ×' + st.chargeMult.toFixed(2) + ' charge' : '') +
      '</div>';
  }

  /* WHITE LINE ICONS ONLY (game icon rules). One path set, reused by name,
     drawn in currentColor so a card can dim a locked icon without a second
     asset. Corruption is the requested one: a plate that dissolves into
     flecks from one cracked corner. */
  var TP_ICONS = {
    plate: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h6M8 17h4"/>',
    layers: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 10h16M4 14h16"/>',
    armor: '<path d="M12 3l7 3v6c0 4.2-3 7.2-7 9-4-1.8-7-4.8-7-9V6z"/>',
    shield: '<path d="M12 3l7 3v6c0 4.2-3 7.2-7 9-4-1.8-7-4.8-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
    repair: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>',
    ricochet: '<path d="M4 18h6a4 4 0 004-4V8"/><path d="M11 5l3-2.5L17 5"/><circle cx="18" cy="18" r="2"/>',
    flag: '<path d="M6 21V4"/><path d="M6 5h10l-2 3 2 3H6"/>',
    scav: '<path d="M5 8h14l-1.6 11H6.6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
    core: '<path d="M12 3l7 5v8l-7 5-7-5V8z"/><circle cx="12" cy="12" r="2.4"/>',
    track: '<rect x="4" y="7" width="16" height="10" rx="3"/><circle cx="8" cy="12" r="1.6"/><circle cx="16" cy="12" r="1.6"/>',
    gears: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.6M12 18.4V21M3 12h2.6M18.4 12H21M5.6 5.6l1.9 1.9M16.5 16.5l1.9 1.9M18.4 5.6l-1.9 1.9M7.5 16.5l-1.9 1.9"/>',
    turn: '<path d="M20 12a8 8 0 11-2.6-5.9"/><path d="M20 4v4h-4"/>',
    turret: '<circle cx="10" cy="14" r="4"/><path d="M13 11l7-5"/>',
    reverse: '<path d="M20 12H5"/><path d="M10 7l-5 5 5 5"/>',
    grip: '<path d="M4 8h16M4 12h16M4 16h16"/>',
    bolt: '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/>',
    turbo: '<path d="M4 12h9"/><path d="M4 8h6M4 16h6"/><path d="M14 8l6 4-6 4z"/>',
    spring: '<path d="M4 12h3l2-4 3 8 2-4h6"/>',
    crew: '<circle cx="9" cy="9" r="3"/><path d="M3 20a6 6 0 0112 0"/><path d="M17 8v6M14 11h6"/>',
    blitz: '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/><path d="M18 4l3 3M3 17l3 3"/>',
    barrel: '<path d="M4 12h15"/><path d="M16 9v6M19 8v8"/>',
    powder: '<path d="M6 18c0-4 2-6 6-6s6 2 6 6"/><path d="M12 12V5M9 6l3-3 3 3"/>',
    sights: '<circle cx="12" cy="12" r="7"/><path d="M12 5v4M12 15v4M5 12h4M15 12h4"/>',
    shell: '<path d="M12 3l4 6v10H8V9z"/><path d="M8 15h8"/>',
    pen: '<path d="M4 12h12"/><path d="M12 8l4 4-4 4"/><path d="M19 5v14"/>',
    crit: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    reload: '<path d="M20 12a8 8 0 11-2.3-5.6"/><path d="M20 4v4h-4"/><path d="M9 12h6"/>',
    leech: '<path d="M12 3s6 6.2 6 10a6 6 0 11-12 0c0-3.8 6-10 6-10z"/>',
    exec: '<circle cx="12" cy="10" r="6"/><path d="M9.5 9h.01M14.5 9h.01M9.5 13h5"/><path d="M7 21l2-3M17 21l-2-3"/>',
    he: '<circle cx="12" cy="14" r="5"/><path d="M12 3v4M9 6l3-3 3 3"/>',
    cool: '<path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9"/>',
    skull: '<path d="M5 11a7 7 0 1114 0v3l-2 2v3H7v-3l-2-2z"/><circle cx="9.5" cy="11" r="1.4"/><circle cx="14.5" cy="11" r="1.4"/>',
    kit: '<rect x="4" y="7" width="16" height="12" rx="2"/><path d="M9 7V5h6v2M12 11v4M10 13h4"/>',
    sand: '<path d="M3 18h18"/><path d="M6 18c0-4 2-8 6-10 4 2 6 6 6 10"/><path d="M9 15h6"/>',
    medkit: '<rect x="4" y="6" width="16" height="13" rx="2"/><path d="M12 9v6M9 12h6"/>',
    angle: '<path d="M4 20h16"/><path d="M4 20L16 6"/><path d="M11 20a7 7 0 00-1.4-4.2"/>',
    reactive: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
    control: '<path d="M4 7h16M4 12h16M4 17h10"/><circle cx="17" cy="17" r="2.4"/>',
    fort: '<path d="M4 20V9l3-2V4h3v3M14 4h3v3l3 2v11z"/><path d="M4 20h16"/>',
    bunker: '<path d="M3 20V11l9-6 9 6v9z"/><path d="M9 20v-5h6v5"/>',
    feather: '<path d="M20 4C11 4 5 9 4 18"/><path d="M20 4c0 8-5 12-12 12"/><path d="M8 16l-4 4"/>',
    wind: '<path d="M3 9h11a3 3 0 100-6"/><path d="M3 14h15a3 3 0 110 6"/><path d="M3 19h7"/>',
    fuel: '<path d="M5 21V5a2 2 0 012-2h5a2 2 0 012 2v16"/><path d="M5 12h9"/><path d="M17 8l2 2v7a2 2 0 11-4 0V9"/>',
    sabot: '<path d="M12 3l3 5v7H9V8z"/><path d="M9 15h6"/><path d="M6 19h12"/>',
    burst: '<path d="M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/>',
    mark: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    stand: '<path d="M12 21V8"/><path d="M7 21h10"/><path d="M12 8l6-3v6z"/>',
    speed: '<path d="M4 7l4 5-4 5"/><path d="M12 7l4 5-4 5"/>',
    frame: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M8 4v16M16 4v16M4 8h16M4 16h16"/>',
    wall: '<rect x="3" y="6" width="18" height="13" rx="1"/><path d="M3 12h18M9 6v6M15 12v7"/>',
    corrupt: '<rect x="5" y="4" width="14" height="14" rx="2"/><path d="M8 8l3 3-2 1 4 4"/><path d="M17 18v2M20 20h-2M9 21h.01M13 21h.01"/>',
    fracture: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M12 4v5l-3 3 3 2v6"/>',
    sunder: '<path d="M12 3l7 3v6c0 4.2-3 7.2-7 9-4-1.8-7-4.8-7-9V6z"/><path d="M12 3v18"/>',
  };

  function tpIcon(name){
    var d = TP_ICONS[name] || TP_ICONS.gears;
    return '<span class="tp-node-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg></span>';
  }

  function tpPips(st){
    if(st.max < 2) return '';
    var out = '<span class="tp-pips" aria-hidden="true">';
    for(var i = 0; i < st.max; i++) out += '<i class="' + (i < st.bought ? 'on' : '') + '"></i>';
    return out + '</span>';
  }

  function trNodeHtml(st){
    var node = st.node;
    var cls = 'tp-node' +
      (st.maxed ? ' maxed' : '') +
      (st.canBuy ? ' canbuy' : '') +
      (!st.reqOk ? ' locked' : '') +
      (st.bought > 0 ? ' owned' : '') +
      (st.reserved ? ' reserved' : '') +
      (st.custom ? ' custom' : '') +
      (st.side ? ' side' : '') +
      (st.final ? ' final' : '');
    var reqHtml = (st.reqOk || !st.reqText) ? '' : '<span class="tp-req">🔒 ' + esc(st.reqText) + '</span>';
    var resHtml = st.reserved ? '<span class="tp-res">HOLD: UNUSED YET</span>' : '';
    return '<div class="' + cls + '" data-node="' + st.id + '">' +
      (st.maxed ? '<span class="tp-corner" aria-hidden="true">MAX</span>' : '') +
      (st.custom ? '<span class="tp-custom-tag">CUSTOM</span>' : '') +
      '<div class="tp-node-head"><span class="tp-node-name">' + tpIcon(node.icon) + node.name + '</span>' +
        '<span class="tp-node-lvl">' + st.bought + '/' + st.max + '</span></div>' +
      '<div class="tp-node-desc">' + node.desc + '</div>' +
      '<div class="tp-node-foot">' + reqHtml + resHtml + tpPips(st) +
        (st.maxed ? '' : '<button class="tp-buy" data-node="' + st.id + '"' + (st.canBuy ? '' : ' disabled') + '>BUY · ' + node.cost + ' ⚙</button>') +
      '</div>' +
    '</div>';
  }

  /* THE TREE AS A GRAPH. Each node carries a grid slot (gx lane, gy tier) in
     upgrade-tree.js; cards are placed on that grid and the requirement links
     are drawn underneath as curves, so a fork reads as one card feeding two
     and a merge as two feeding one. Links are measured from the real cards
     after they are in the DOM (drawTreeLinks), so a taller card can never
     leave a line pointing at empty space. */
  var TG = { LANE: 206, TIER: 208, CARD: 176, PADX: 16, PADY: 44 };
  /* Horizontal mode transposes the graph: progression runs left→right (gy on
     X) while the four paths still stack top→bottom (gx on Y). Lanes are
     narrower than tiers because a card is 176 wide but only ~150 tall. */
  var TGH = { HX: 244, HY: 176, CARD: 176, PADX: 22, PADY: 64 };
  var RESEARCH_LAYOUT_KEY = 'tankparty_research_layout';
  /* HORIZONTAL IS THE DEFAULT. Only an explicit 'vertical' in the save turns
     it back, so every new player opens on the left→right path. */
  function researchHorizontal(){
    try { return localStorage.getItem(RESEARCH_LAYOUT_KEY) !== 'vertical'; }
    catch(e){ return true; }
  }
  function setResearchHorizontal(on){
    try { localStorage.setItem(RESEARCH_LAYOUT_KEY, on ? 'horizontal' : 'vertical'); }
    catch(e){}
  }

  function treeGraphHtml(tankId){
    var T = Progression.TREE, maxX = 0, maxY = 0, cards = '';
    var horiz = researchHorizontal();
    Object.keys(T).forEach(function(id){
      var n = T[id];
      if(n.gx == null) return;
      if(!Progression.nodeVisible(tankId, id)) return;   /* other hull classes */
      maxX = Math.max(maxX, n.gx); maxY = Math.max(maxY, n.gy);
      var st = Progression.nodeState(tankId, id);
      var merge = (n.req && n.req.length > 1)
        ? '<span class="tr-merge">' + (n.orMode ? 'ANY PATH' : 'BOTH PATHS') + '</span>' : '';
      var left = horiz ? (TGH.PADX + n.gy * TGH.HX) : (TG.PADX + n.gx * TG.LANE);
      var top  = horiz ? (TGH.PADY + n.gx * TGH.HY) : (TG.PADY + n.gy * TG.TIER);
      cards += '<div class="tr-slot" style="left:' + left + 'px;top:' + top + 'px">' +
        merge + trNodeHtml(st) + '</div>';
    });
    var tags = '';
    Progression.COLS.forEach(function(col){
      var root = Object.keys(T).filter(function(id){ return T[id].col === col && T[id].gy === 0; })[0];
      if(!root) return;
      if(horiz){
        tags += '<div class="tr-lane-tag horiz" style="left:' + (TGH.PADX - 10) +
          'px;top:' + (TGH.PADY + T[root].gx * TGH.HY - 26) + 'px">' +
          Progression.COL_TITLES[col] + '</div>';
      }else{
        tags += '<div class="tr-lane-tag" style="left:' + (TG.PADX + T[root].gx * TG.LANE) + 'px">' + Progression.COL_TITLES[col] + '</div>';
      }
    });
    var w = horiz
      ? TGH.PADX * 2 + maxY * TGH.HX + TGH.CARD
      : TG.PADX * 2 + maxX * TG.LANE + TG.CARD;
    var h = horiz
      ? TGH.PADY + maxX * TGH.HY + TGH.HY
      : TG.PADY + maxY * TG.TIER + TG.TIER;
    return '<div class="tr-graph' + (horiz ? ' horiz' : '') + '" style="width:' + w + 'px;height:' + h + 'px">' +
      '<svg class="tr-links" width="' + w + '" height="' + h + '" aria-hidden="true"></svg>' +
      tags + cards + '</div>';
  }

  function drawTreeLinks(scr, tankId){
    var graph = scr.querySelector('.tr-graph');
    var svg = graph && graph.querySelector('.tr-links');
    if(!svg) return;
    var horiz = graph.classList.contains('horiz');
    var T = Progression.TREE, out = '';
    var box = function(id){
      var el = graph.querySelector('.tp-node[data-node="' + id + '"]');
      var slot = el && el.parentNode;
      if(!el || !slot) return null;
      return { x: slot.offsetLeft + el.offsetLeft + el.offsetWidth / 2,
               left: slot.offsetLeft + el.offsetLeft,
               right: slot.offsetLeft + el.offsetLeft + el.offsetWidth,
               cy: slot.offsetTop + el.offsetTop + el.offsetHeight / 2,
               top: slot.offsetTop + el.offsetTop,
               bottom: slot.offsetTop + el.offsetTop + el.offsetHeight };
    };
    Object.keys(T).forEach(function(id){
      var n = T[id];
      (n.req || []).forEach(function(r){
        var a = box(r.id), b = box(id);
        if(!a || !b) return;
        var on = Progression.nodeBought(tankId, r.id) >= r.lvl;
        if(horiz){
          var x1 = a.right + 2, x2 = b.left - 4, dx = Math.max(24, (x2 - x1) * 0.5);
          out += '<path class="tr-link' + (on ? ' on' : '') + '" d="M' + x1 + ' ' + a.cy +
            ' C' + (x1 + dx) + ' ' + a.cy + ' ' + (x2 - dx) + ' ' + b.cy + ' ' + x2 + ' ' + b.cy + '"/>';
          out += '<circle class="tr-link-end' + (on ? ' on' : '') + '" cx="' + x2 + '" cy="' + b.cy + '" r="4"/>';
        }else{
          var y1 = a.bottom + 2, y2 = b.top - 4, dy = Math.max(24, (y2 - y1) * 0.5);
          out += '<path class="tr-link' + (on ? ' on' : '') + '" d="M' + a.x + ' ' + y1 +
            ' C' + a.x + ' ' + (y1 + dy) + ' ' + b.x + ' ' + (y2 - dy) + ' ' + b.x + ' ' + y2 + '"/>';
          out += '<circle class="tr-link-end' + (on ? ' on' : '') + '" cx="' + b.x + '" cy="' + y2 + '" r="4"/>';
        }
      });
    });
    svg.innerHTML = out;
  }

  /* Tech points currently spent in this tank's tree (what REFUND gives back). */
  function refundableTech(tankId){
    var T = Progression.TREE, n = 0;
    Object.keys(T).forEach(function(id){ n += Progression.nodeBought(tankId, id) * T[id].cost; });
    return n;
  }

  function researchHtml(tankId){
    var def = TANKS[tankId];
    var prog = Progression.xpProgress(tankId);
    var rows = treeGraphHtml(tankId);
    var horiz = researchHorizontal();
    return '<div class="tm-research' + (horiz ? ' horizontal' : '') + '" id="tm-research">' +
      '<div class="tr-ribbon" aria-hidden="true"></div><div class="tr-ribbon soft" aria-hidden="true"></div>' +
      '<div class="tr-head">' +
        /* Layout switch lives in the TOP-LEFT corner; horizontal is the default. */
        '<button class="tr-layout-toggle" id="tr-layout-toggle" title="Switch the upgrade tree between left→right and top→bottom">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true">' +
            '<path d="M4 5h6M4 12h6M4 19h6M14 5h6M14 12h6M14 19h6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
            '<path d="M10 5h4M10 12h4M10 19h4" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 3" stroke-linecap="round"/>' +
          '</svg>' +
          '<span>' + (horiz ? 'HORIZONTAL' : 'VERTICAL') + '</span>' +
        '</button>' +
        '<button class="tr-back" id="tr-back">◀ BACK</button>' +
        '<div class="tr-titlewrap">' +
          '<div class="tr-title">UPGRADE RESEARCH</div>' +
          '<div class="tr-sub">' + (def ? def.name.toUpperCase() : '') + ' · ' + Progression.tankClass(tankId).toUpperCase() + ' HULL</div>' +
        '</div>' +
        '<div class="tr-meta">' +
          '<div class="tr-chips">' +
            '<span class="tr-chip">TANK LEVEL<b>' + prog.level + '</b></span>' +
            '<span class="tr-chip tr-chip-gear" title="Gears — one per completed XP line, 25 per tank">' + gearSvg('tm-gear-ico sm') +
              'GEARS<b>' + prog.gears + '</b><i class="tr-chip-cap">/' + prog.gearCap + '</i></span>' +
            '<button class="tr-back tr-refund" id="tr-refund" title="Remove every bought card on this tank and get all its gears back"' +
              (refundableTech(tankId) ? '' : ' disabled') + '>↺ REFUND ' + refundableTech(tankId) + ' ⚙</button>' +
          '</div>' +
          superChipHtml(tankId) +
        '</div>' +
      '</div>' +
      '<div class="tr-rows">' + rows + '</div>' +
      '<div class="tr-foot">' +
        '<span>1 DMG = 1 XP</span><span>KILL = 250 XP</span><span>HEAL = 2 XP</span>' +
        '<span>MINUTE = ' + (Progression.KNOBS.XP_PER_MIN || 25) + ' XP</span>' +
        '<span class="tf-amber">CLAIM! = +1 GEAR</span>' +
        '<span>' + (Progression.KNOBS.PATH_TOTAL_GEARS || 20) + ' GEARS WALK A PATH · ' +
          (Progression.KNOBS.GEAR_CAP || 25) + ' MAX</span>' +
      '</div>' +
      '<div class="tr-ribbon soft" aria-hidden="true"></div><div class="tr-ribbon" aria-hidden="true"></div>' +
    '</div>';
  }

  /* Bring the card the player is working on into view.

     The tree is a canvas of roughly 2880 x 1720 units (a phone sees one
     corner of it), so after the screen opened — and again after every buy,
     when the frontier moves — the next upgrade could be several screens away
     with no cue about which direction. This centres the selected card, or the
     first buyable/next one, and does nothing at all when it is already
     comfortably on screen, so manual panning is never fought. */
  function showSelectedNode(scr){
    var rows = scr && scr.querySelector('.tr-rows');
    if(!rows || !rows.scrollTo) return;
    /* Order of preference: the card the player picked, then anything buyable,
       then the frontier (unlocked, not owned, not maxed). A brand-new tank has
       no bought cards at all, so the frontier is its first root. */
    var pickers = ['.tp-node.selected', '.tp-node.next', '.tp-node.canbuy',
                   '.tp-node:not(.locked):not(.owned):not(.maxed)',
                   '.tp-node:not(.locked)'];
    var el = null;
    for(var i = 0; i < pickers.length && !el; i++) el = rows.querySelector(pickers[i]);
    if(!el) return;
    var pad = 24;
    var r = el.getBoundingClientRect();
    var box = rows.getBoundingClientRect();
    if(r.left >= box.left + pad && r.right <= box.right - pad &&
       r.top >= box.top + pad && r.bottom <= box.bottom - pad) return;
    /* Centre it in CONTENT coordinates. Rect maths has to be re-derived from
       the live scroll offset every time and silently overshoots while the
       layout is still settling after a re-render; offsetLeft/offsetTop are
       the card's position inside .tr-graph (its offset parent), which is
       exactly the coordinate space the scroll container uses. */
    var slot = el.closest ? (el.closest('.tr-slot') || el) : el;
    /* Instant, not smooth: a smooth scroll is driven by rAF, so in a
       backgrounded or throttled tab it simply never runs and the tree stays
       where it was (which is how this looked broken the first time). The jump
       happens once, on open and after a buy — never during panning. */
    rows.scrollTo({
      left: slot.offsetLeft + slot.offsetWidth / 2 - rows.clientWidth / 2,
      top:  slot.offsetTop + slot.offsetHeight / 2 - rows.clientHeight / 2
    });
  }

  function openResearch(tankId){
    if(!window.Progression) return;
    var wrap = document.getElementById('menu-tank');
    if(!wrap) return;
    var old = document.getElementById('tm-research');
    var keepScroll = 0, keepScrollX = 0;
    if(old){
      var oldRows = old.querySelector('.tr-rows');
      if(oldRows){ keepScroll = oldRows.scrollTop; keepScrollX = oldRows.scrollLeft; }
      old.remove();
    }
    wrap.insertAdjacentHTML('beforeend', researchHtml(tankId));
    var scr = document.getElementById('tm-research');
    drawTreeLinks(scr, tankId);
    /* reveal twice-guarded: rAF animates when the tab is visible, the
       timeout guarantees the screen opens even in a background tab */
    var reveal = function(){
      if(scr.classList.contains('open')) return;
      scr.classList.add('open');
      drawTreeLinks(scr, tankId);
      var rowsEl = scr.querySelector('.tr-rows');
      if(rowsEl){
        if(keepScroll) rowsEl.scrollTop = keepScroll;
        if(keepScrollX) rowsEl.scrollLeft = keepScrollX;
      }
      showSelectedNode(scr);
    };
    requestAnimationFrame(reveal);
    setTimeout(reveal, 60);
    var back = document.getElementById('tr-back');
    if(back) back.onclick = closeResearch;
    var toggle = document.getElementById('tr-layout-toggle');
    if(toggle) toggle.onclick = function(){
      setResearchHorizontal(!researchHorizontal());
      openResearch(tankId);
    };
    /* REFUND asks twice: the first tap arms it for 3 s, the second refunds. */
    var refund = document.getElementById('tr-refund');
    if(refund) refund.onclick = function(){
      if(!refund.classList.contains('armed')){
        refund.classList.add('armed');
        refund.textContent = 'TAP AGAIN TO REFUND';
        setTimeout(function(){
          if(!refund.isConnected || !refund.classList.contains('armed')) return;
          refund.classList.remove('armed');
          refund.textContent = '↺ REFUND ' + refundableTech(tankId) + ' ⚙';
        }, 3000);
        return;
      }
      refund.classList.remove('armed');
      var r = Progression.refundTree(tankId);
      if(r.ok){ openResearch(tankId); refreshTankProgUI(tankId); refreshStatsPanel(tankId); }
      else if(window.Menu) Menu.toast(r.why || 'Nothing to refund');
    };
    scr.querySelectorAll('.tp-buy').forEach(function(btn){
      btn.onclick = function(){
        var r = Progression.buyNode(tankId, btn.dataset.node);
        if(r.ok){ openResearch(tankId); refreshTankProgUI(tankId); refreshStatsPanel(tankId); }
        else if(window.Menu) Menu.toast(r.why || 'Cannot buy');
      };
    });
  }

  function closeResearch(){
    var scr = document.getElementById('tm-research');
    if(!scr) return;
    scr.classList.remove('open');
    scr.classList.add('closing');
    setTimeout(function(){ if(scr.parentNode) scr.parentNode.removeChild(scr); }, 260);
  }

  /* buy a tank level from the xp card (and refresh everything that shows tech) */
  function doLevelUp(tankId){
    var r = Progression.buyLevel(tankId);
    if(r.ok){
      refreshTankProgUI(tankId);
      if(document.getElementById('tm-research')) openResearch(tankId);
    }
    else if(window.Menu) Menu.toast(r.why || 'Cannot level up');
  }

  /* The garage stats panel behind the research screen, redrawn after a buy or
     a refund so it never shows the tree as it was before. */
  function refreshStatsPanel(tankId){
    var old = document.querySelector('#menu-tank .tm-stats-panel');
    if(old) old.outerHTML = statsPanelHtml(tankId);
  }

  function refreshTankProgUI(tankId){
    var block = document.querySelector('.tm-xp-col');
    if(!block) return;
    block.innerHTML = xpBlockHtml(tankId);
    var lvl = document.getElementById('tm-lvlup');
    if(lvl) lvl.onclick = function(){ doLevelUp(tankId); };
  }

  function getMechanics(tankId){
    var list = (TANK_MECHANICS[tankId] || []).map(function(k){ return MECHANICS[k]; }).filter(Boolean);
    var sup = TANKS[tankId] && typeof SUPER_INFO !== 'undefined' && SUPER_INFO[TANKS[tankId].superType];
    if(sup) list.unshift({ name:'Super: ' + sup.name, icon:sup.icon, desc:sup.desc });
    return list;
  }

  function show(tankId){
    var def = TANKS[tankId];
    if(!def) return;
    _currentTank = tankId;
    _viewStyle = null;          /* a new tank starts with no ghost paint */
    _viewPaint = null;

    var wrap = document.getElementById('menu-tank');
    if(!wrap) return;

    var mechanics = getMechanics(tankId);
    var mechHtml = '';
    if(mechanics.length){
      mechHtml = '<div class="tm-mechanic-cards">';
      mechanics.forEach(function(m){
        mechHtml += '<div class="tm-mech-card">' +
          '<div class="tm-mech-head"><span class="tm-mech-icon">' + m.icon + '</span><span class="tm-mech-name">' + m.name + '</span></div>' +
          '<div class="tm-mech-desc">' + m.desc + '</div>' +
        '</div>';
      });
      mechHtml += '</div>';
    } else {
      mechHtml = '<div class="tm-mech-card tm-mech-empty">' +
        '<div class="tm-mech-head"><span class="tm-mech-icon">⚙️</span><span class="tm-mech-name">Standard</span></div>' +
        '<div class="tm-mech-desc">Standard firing system.</div></div>';
    }

    wrap.innerHTML =
      /* 3D viewer fills entire screen */
      '<div class="tm-viewer" id="tm-viewer">' +
        '<div class="tm-viewer-loading" id="tm-viewer-loading">Loading...</div>' +
      '</div>' +

      /* UI overlay — top left: back + name */
      '<div class="tm-overlay-top-left">' +
        '<div class="tm-back" id="tm-back" tabindex="0" role="button">' +
          '<span class="tm-icon">◀</span> BACK' +
        '</div>' +
        '<h2 class="tm-tank-name">' + def.name + '</h2>' +
        '<p class="tm-tank-desc">' + (def.desc || '') + '</p>' +
      '</div>' +

      /* UI overlay — right panel */
      '<div class="tm-overlay-right">' +

        /* Mechanic card */
        '<div class="tm-panel tm-mech-panel">' +
          '<div class="tm-panel-header"><span class="tm-icon">🔧</span> MECHANICS</div>' +
          mechHtml +
        '</div>' +

        /* Stats — the fresh merged table (units + amber deltas) */
        statsPanelHtml(tankId) +

      '</div>' +

      /* UI overlay — bottom: progression columns + cosmetics */
      '<div class="tm-overlay-bottom">' +
        '<div class="tm-bottom-actions">' +
          '<div class="tm-left-col">' +
            '<button class="tm-btn tm-btn-upgrade" id="tm-upgrade"><span class="tm-icon">⬆</span> UPGRADE</button>' +
            '<button class="tm-btn tm-btn-select" id="tm-select"><span class="tm-icon">✔</span> SELECT TANK</button>' +
          '</div>' +
          '<div class="tm-xp-col" id="tm-xp-col">' +
            xpBlockHtml(tankId) +
          '</div>' +
        '</div>' +
        '<div class="tm-cosmetics-bar">' +
          /* Action buttons live ABOVE the tab row so they never sit under the
             panel content — see renderSprayActions(). */
          '<div class="tm-spray-actions" id="tm-spray-actions"></div>' +
          '<div class="tm-cosmo-tabs">' +
            '<button class="tm-cosmo-tab active" data-cosmo="sprays"><span class="tm-icon">🏷️</span> Sprays</button>' +
            '<button class="tm-cosmo-tab" data-cosmo="paint"><span class="tm-icon">🎨</span> Paint</button>' +
            '<button class="tm-cosmo-tab" data-cosmo="style"><span class="tm-icon">✨</span> Style</button>' +
          '</div>' +
          '<div class="tm-cosmo-body" id="tm-cosmo-body"><div class="tm-cosmo-placeholder">Coming soon</div></div>' +
        '</div>' +
      '</div>';

    /* Wire events */
    document.getElementById('tm-back').onclick = function(){
      destroy();
      if(window.Menu) Menu.show('menu-collections');
    };
    document.getElementById('tm-select').onclick = function(){
      if(window.Menu){
        Menu.settings.selectedTank = tankId;
        if(window.saveSettings) saveSettings(Menu.settings);
        destroy();
        Menu.show('menu-main');
        Menu.toast('Selected: ' + def.name);
      }
    };
    document.getElementById('tm-upgrade').onclick = function(){
      openResearch(tankId);
    };
    var lvlBtn = document.getElementById('tm-lvlup');
    if(lvlBtn) lvlBtn.onclick = function(){ doLevelUp(tankId); };

    wrap.querySelectorAll('.tm-cosmo-tab').forEach(function(tab){
      tab.onclick = function(){
        wrap.querySelectorAll('.tm-cosmo-tab').forEach(function(t){ t.classList.remove('active'); });
        tab.classList.add('active');
        var body = document.getElementById('tm-cosmo-body');
        var cosmoType = tab.dataset.cosmo;
        var actionBar = document.getElementById('tm-spray-actions');
        if(cosmoType === 'sprays'){
          /* Leaving the Style/Paint tab ends any try-on. */
          _viewStyle = null;
          _viewPaint = null;
          applyStyleToPreview();
          applyPaintsToPreview();
          renderViewBanner();
          renderSpraysTab(body);
        }else if(cosmoType === 'style'){
          exitPlaceMode();
          _viewPaint = null;
          applyPaintsToPreview();
          if(actionBar) actionBar.innerHTML = '';
          renderStylesTab(body);
        }else{
          /* PAINT: per-part colour over the hull or the turret. The stamp bar
             belongs to Sprays, so it is emptied here the same way the Style
             tab empties it. */
          exitPlaceMode();
          _viewStyle = null;
          applyStyleToPreview();
          renderViewBanner();
          if(actionBar){ actionBar.innerHTML = ''; actionBar.classList.remove('active'); }
          renderPaintTab(body);
          highlightPart(_paintPart);
        }
      };
    });

    /* Initial tab render (sprays is active by default) */
    var activeTab = wrap.querySelector('.tm-cosmo-tab.active');
    if(activeTab && activeTab.dataset.cosmo === 'sprays'){
      var body = document.getElementById('tm-cosmo-body');
      renderSpraysTab(body);
    }
    /* Leaving the paint tab takes its white highlight with it — the overlay is
       a preview of a choice, not part of the tank. */
    wrap.querySelectorAll('.tm-cosmo-tab').forEach(function(tab){
      tab.addEventListener('click', function(){
        if(tab.dataset.cosmo !== 'paint') clearPaintHighlight();
      });
    });

    /* Build the viewer straight away. Waiting for a frame meant the preview
       never appeared while the tab was in the background (rAF doesn't run). */
    initViewer(def);
    loadSprayTextures();
  }


  /* ============================================================
     STYLES — one texture mapped over the whole tank
     ============================================================ */

  function renderStylesTab(body){
    if(!body) return;
    var tankId = _currentTank;
    if(!window.TankStyles){
      body.innerHTML = '<div class="tm-cosmo-placeholder">Styles unavailable</div>';
      return;
    }
    TankStyles.setPreviewTank(tankId);

    var equipped = TankStyles.equippedForTank(tankId);
    var defs = TankStyles.DEFS;
    var list = TankStyles.LIST;
    /* A paint that is no longer in the catalog (or a tank that changed under
       us) cannot stay in the ghost slot. */
    if(_viewStyle && !defs[_viewStyle]) _viewStyle = null;
    renderViewBanner();

    var html = '<div class="tm-styles-container">';
    html += '<div class="tm-sprays-section">';
    html += '<div class="tm-sprays-section-title"><span class="tm-ico">🎨</span>Tank Styles' +
            '<span class="tm-spray-budget">' + list.length + ' styles</span></div>';
    html += '<div class="tm-styles-grid">';

    var shown = 0;
    list.concat(TankStyles.FX_LIST || []).forEach(function(key){
      var def = defs[key];
      if(!def) return;
      var owned = TankStyles.ownsStyle(key);
      var isEquipped = equipped === key;
      var isViewing = _viewStyle === key;
      var owner = TankStyles.ownerOfStyle(key);
      var wornElsewhere = owner && owner !== tankId;
      shown++;

      html += '<div class="tm-style-card' + (owned ? ' owned' : '') + (isEquipped ? ' equipped' : '') + (isViewing ? ' viewing' : '') + '" data-style="' + key + '">';
      /* THE ICON TEMPLATE: camo in an ink frame, paint-roller chip pinned over
         its bottom-left corner. Built by TankStyles so every screen that shows
         a paint -- this one and the store -- renders the same card. */
      html += TankStyles.artMarkup(key, { className: isEquipped ? 'is-equipped' : '' });
      html += '<div class="tm-style-info">';
      html += '<span class="tm-style-name">' + def.name + '</span>';
      html += '<span class="tm-style-desc">' + def.desc + '</span>';
      html += '<div class="tm-style-actions">';
      if(isEquipped){
        html += '<button class="tm-style-btn tm-style-unequip" data-style="' + key + '">↩ Remove Style</button>';
      }else{
        if(owned && !wornElsewhere){
          html += '<button class="tm-style-btn tm-style-equip" data-style="' + key + '">✨ Equip</button>';
        }else if(!owned){
          /* EQUIP IS ON EVERY CARD, owned or not. A card whose only button is
             View reads as "there is no way to wear this at all"; the locked
             button says where to get it (the note under the card) and clicking
             it explains instead of silently doing nothing. */
          html += '<button class="tm-style-btn tm-style-equip is-locked" data-style="' + key + '" data-locked="1">✨ Equip</button>';
        }
        /* VIEW is offered on everything you are not already wearing — the
           paints you do not own (the point of it) and the ones already on
           another tank, which you cannot equip from here either. */
        html += '<button class="tm-style-btn tm-style-view' + (isViewing ? ' is-viewing' : '') + '" data-style="' + key + '" title="Try this paint on the tank without equipping it">' +
                (isViewing ? EYE_OFF_ICON + ' Exit view' : EYE_ICON + ' View') + '</button>';
      }
      html += '</div>';
      if(!owned){
        html += '<span class="tm-style-note">🛍️ Buy in the store — ' + def.price + ' gold</span>';
      }else if(wornElsewhere){
        html += '<span class="tm-style-note">🔄 On another tank</span>';
      }
      html += '</div></div>';
    });
    html += '</div></div></div>';
    body.innerHTML = html;

    body.querySelectorAll('.tm-style-equip').forEach(function(btn){
      btn.onclick = function(){
        var id = btn.dataset.style;
        if(btn.dataset.locked || !TankStyles.ownsStyle(id)){
          var d = TankStyles.DEFS[id] || {};
          if(window.Menu) Menu.toast('🛍️ Buy ' + (d.name || 'this style') + ' in the store — ' + (d.price || 1200) + ' gold');
          return;
        }
        var ok = TankStyles.equipStyle(tankId, btn.dataset.style);
        if(ok){
          _viewStyle = null;          /* equipping ends the try-on */
          applyStyleToPreview();
          renderStylesTab(body);
          if(window.Menu) Menu.toast('✨ Style equipped');
        }
      };
    });
    /* THE WHOLE CARD IS THE TARGET, not just the button.
       A style card is a picture of a paint, so clicking the paint is what a
       player tries first. Only cards that can be equipped this instant take the
       click — owned, not already worn here, not worn on another tank — so a
       locked card cannot equip itself by being clicked, and the buttons keep
       their own handlers. */
    body.querySelectorAll('.tm-style-card').forEach(function(card){
      if(card.classList.contains('equipped')) return;
      card.onclick = function(ev){
        if(ev.target.closest('button')) return;
        var id = card.dataset.style;
        if(!id || !TankStyles.ownsStyle(id)) return;
        if(TankStyles.ownerOfStyle(id) && TankStyles.ownerOfStyle(id) !== tankId) return;
        var ok = TankStyles.equipStyle(tankId, id);
        if(ok){
          _viewStyle = null;          /* equipping ends the try-on */
          applyStyleToPreview();
          renderStylesTab(body);
          if(window.Menu) Menu.toast('✨ Style equipped');
        }
      };
    });
    body.querySelectorAll('.tm-style-unequip').forEach(function(btn){
      btn.onclick = function(){
        TankStyles.equipStyle(tankId, null);
        _viewStyle = null;
        applyStyleToPreview();
        renderStylesTab(body);
        if(window.Menu) Menu.toast('Style removed');
      };
    });
    /* THE GHOST TRY-ON. Nothing here writes to the save: it only repaints the
       preview tank and remembers which paint is being shown, so leaving the
       tab, equipping anything or closing the menu puts the real paint back. */
    body.querySelectorAll('.tm-style-view').forEach(function(btn){
      btn.onclick = function(ev){
        ev.stopPropagation();
        var id = btn.dataset.style;
        /* Keep the horizontal scroll position of the styles row across the
           re-render, so clicking View does not jump back to the first card. */
        var grid = body.querySelector('.tm-styles-grid');
        var savedScroll = grid ? grid.scrollLeft : 0;
        _viewStyle = (_viewStyle === id) ? null : id;
        applyStyleToPreview();
        renderStylesTab(body);
        var newGrid = body.querySelector('.tm-styles-grid');
        if(newGrid) newGrid.scrollLeft = savedScroll;
        if(window.Menu){
          Menu.toast(_viewStyle ? ('👁 Trying on: ' + (defs[_viewStyle].name || _viewStyle) + ' — nothing equipped') : 'Preview off');
        }
      };
    });
  }

  /* ============================================================
     PAINTS — one coat, one part

     THE MODEL. A paint is not a style. A style is one texture over the whole
     tank; a paint is chosen for the HULL or for the TURRET, in two separate
     slots, so a tank can wear two colours at once. They share the shelf with
     everything else cosmetic: fixed height, one row, sideways scroll.

     THE COST. Every paint arrives with two coats. One coat covers one part,
     so one paint can dress a whole tank and is then spent; taking a coat back
     off returns it. That is the "1 per tank point" rule in the brief: a full
     body costs two, a hull alone costs one.

     THE HIGHLIGHT. Hovering the tank lights the part under the pointer with a
     wide white outline and white ribbons crawling over it — the ribbons are a
     shader on the part's own geometry, so they follow every panel of the
     model instead of being a decal stuck to one face.
     ============================================================ */

  var _paintPart = 'hull';
  var _hlUsed = [];          /* overlay meshes currently attached to the tank */
  var _hlPart = null;

  function paintTabActive(){
    var t = document.querySelector('#menu-tank .tm-cosmo-tab.active');
    return !!(t && t.dataset.cosmo === 'paint');
  }

  /* White ribbons, drawn in world space so they wrap the gearbox and the
     skirts alike, and animated by the clock rather than by any per-frame
     bookkeeping: onBeforeRender runs whenever the mesh is drawn. */
  function ribbonMesh(geo){
    var mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader:
        'varying vec3 vW;\n' +
        'void main(){\n' +
        '  vec4 w = modelMatrix * vec4(position, 1.0);\n' +
        '  vW = w.xyz;\n' +
        '  gl_Position = projectionMatrix * viewMatrix * w;\n' +
        '}',
      fragmentShader:
        'uniform float uTime;\n' +
        'varying vec3 vW;\n' +
        'void main(){\n' +
        '  float t = (vW.x * 0.8 + vW.y * 1.25 + vW.z * 0.8) * 0.35 - uTime * 0.16;\n' +
        '  float f = fract(t);\n' +
        '  float band = smoothstep(0.00, 0.05, f) * (1.0 - smoothstep(0.28, 0.38, f));\n' +
        '  float a = 0.14 + 0.62 * band;\n' +
        '  gl_FragColor = vec4(1.0, 1.0, 1.0, a);\n' +
        '}',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    var m = new THREE.Mesh(geo, mat);
    m.userData.isPaintHl = true;
    m.scale.setScalar(1.012);
    m.renderOrder = 26;
    m.onBeforeRender = function(){
      mat.uniforms.uTime.value = ((window.performance && performance.now) ? performance.now() : Date.now()) / 1000;
    };
    return m;
  }

  function clearPaintHighlight(){
    _hlPart = null;
    for(var i = 0; i < _hlUsed.length; i++){
      var e = _hlUsed[i];
      try{
        if(e.parent) e.parent.remove(e);
        if(e.material && e.material.dispose) e.material.dispose();
      }catch(err){}
    }
    _hlUsed.length = 0;
  }

  function highlightPart(part){
    clearPaintHighlight();
    if(!window.TankPaints || !_previewTank || !_previewTank.root || !_tankReady) return;
    var meshes = TankPaints.paintableMeshes(_previewTank.root).filter(function(m){
      return TankPaints.partOfMesh(m, _previewTank) === part;
    });
    meshes.forEach(function(m){
      try{
        /* Wide white outline: the same geometry, back faces only, grown a few
           percent. Cheap, and it reads on a dark or a light paint alike. */
        var outline = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({
          color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.9,
          depthWrite: false,
        }));
        outline.scale.setScalar(1.055);
        outline.userData.isPaintHl = true;
        outline.renderOrder = 25;
        m.add(outline);
        _hlUsed.push(outline);

        var ribbons = ribbonMesh(m.geometry);
        m.add(ribbons);
        _hlUsed.push(ribbons);
      }catch(e){}
    });
    _hlPart = part;
  }

  function applyPaintsToPreview(){
    if(!window.TankPaints || !_previewTank) return;
    try{
      TankPaints.applyToTank(_previewTank);
      /* Ghost try-on: paint the viewed colour over the selected part without
         saving or consuming a coat. Applied last so it overrides the saved
         paint on that part's meshes only. */
      if(_viewPaint && _viewPaint.id){
        var P = window.TankPaints;
        var meshes = P.paintableMeshes(_previewTank.root).filter(function(m){
          return P.partOfMesh(m, _previewTank) === _viewPaint.part;
        });
        var mat = P.materialFor ? P.materialFor(_viewPaint.id) : null;
        if(mat){
          meshes.forEach(function(m){
            if(!m.userData._paintBase) m.userData._paintBase = m.material;
            m.material = mat;
            m.userData._viewPainted = true;
          });
        }
      }
    }catch(e){ console.warn('paint preview:', e); }
  }

  function renderPaintTab(body){
    if(!body) return;
    var tankId = _currentTank;
    if(!window.TankPaints){
      body.innerHTML = '<div class="tm-cosmo-placeholder">Paints unavailable</div>';
      return;
    }
    var P = TankPaints;
    var parts = P.partsFor(tankId);

    var html = '<div class="tm-sprays-container"><div class="tm-sprays-section">';
    html += '<div class="tm-sprays-section-title"><span class="tm-ico">🖌️</span>Paint' +
            '<span class="tm-spray-budget">one coat per part · 2 coats per paint</span></div>';

    /* The part switch. It is the first thing on the shelf because everything
       below it applies to the part it names — a paint click with no part in
       mind is the only way this screen could lie about what it did. */
    html += '<div class="tm-paint-parts">';
    ['hull', 'turret'].forEach(function(part){
      var cur = parts[part];
      html += '<button type="button" class="tm-paint-part' + (_paintPart === part ? ' on' : '') + '" data-part="' + part + '">' +
        '<i class="tm-paint-part-dot" style="background:' + (cur ? P.swatchColor(cur) : 'rgba(255,255,255,0.12)') + '"></i>' +
        '<span class="tm-paint-part-name">' + P.PART_LABEL[part] + '</span>' +
        '<span class="tm-paint-part-state">' + (cur ? P.DEFS[cur].name : 'bare steel') + '</span>' +
      '</button>';
    });
    html += '<button type="button" class="tm-paint-clear" id="tm-paint-clear"' + (parts[_paintPart] ? '' : ' disabled') + '>Remove</button>';
    html += '</div>';

    html += '<div class="tm-paints-grid tm-sprays-grid">';
    P.LIST.forEach(function(id){
      var d = P.DEFS[id];
      if(!d) return;
      var owned = P.ownsPaint(id);
      var coats = P.coatsOf(id);
      var on = parts[_paintPart] === id;
      var sw = d.kind === 'anim'
        ? '<div class="tm-paint-swatch is-anim" style="background-image:url(&quot;' + P.swatchUrl(id) + '&quot;)"></div>'
        : '<div class="tm-paint-swatch" style="background:' + d.color + '"></div>';
      var tag = on ? 'ON THIS PART'
              : !owned ? 'IN A PACK'
              : coats > 0 ? (coats + (coats === 1 ? ' coat' : ' coats'))
              : 'ALL COATS IN USE';
      var isViewingPaint = _viewPaint && _viewPaint.id === id && _viewPaint.part === _paintPart;
      html += '<div class="tm-paint-card' + (owned ? ' owned' : ' locked') + (on ? ' on' : '') + (isViewingPaint ? ' viewing' : '') + '" data-paint="' + id + '">' +
        sw +
        '<span class="tm-paint-name">' + d.name + (d.kind === 'anim' ? ' <b class="tm-paint-anim">✦</b>' : '') + '</span>' +
        '<span class="tm-paint-desc">' + d.desc + '</span>' +
        '<span class="tm-paint-tag' + (on ? ' on' : '') + '">' + tag + '</span>' +
        '<button class="tm-style-btn tm-style-view tm-paint-view' + (isViewingPaint ? ' is-viewing' : '') + '" data-paint="' + id + '" title="Try this paint on the selected part without equipping it">' +
          (isViewingPaint ? EYE_OFF_ICON + ' Exit view' : EYE_ICON + ' View') + '</button>' +
      '</div>';
    });
    html += '</div></div></div>';
    body.innerHTML = html;

    body.querySelectorAll('.tm-paint-part').forEach(function(btn){
      btn.onclick = function(){
        _paintPart = btn.dataset.part;
        _viewPaint = null;          /* view was for the previous part */
        renderPaintTab(body);
        highlightPart(_paintPart);
        try { Audio.click(); }catch(e){}
      };
    });
    var clear = document.getElementById('tm-paint-clear');
    if(clear) clear.onclick = function(){
      if(!window.TankPaints) return;
      if(TankPaints.clearPart(tankId, _paintPart)){
        applyPaintsToPreview();
        renderPaintTab(body);
        if(window.Menu) Menu.toast('Paint removed from the ' + TankPaints.PART_LABEL[_paintPart].toLowerCase());
      }
      try { Audio.click(); }catch(e){}
    };

    body.querySelectorAll('.tm-paint-card').forEach(function(card){
      card.onclick = function(){
        var id = card.dataset.paint;
        if(!window.TankPaints || !id) return;
        var res = TankPaints.paintPart(tankId, _paintPart, id);
        if(!res.ok){
          if(window.Menu) Menu.toast(res.why);
          return;
        }
        _viewPaint = null;          /* equipping ends the try-on */
        applyPaintsToPreview();
        renderPaintTab(body);
        highlightPart(_paintPart);
        if(window.Menu) Menu.toast('🖌️ ' + TankPaints.DEFS[id].name + ' on the ' + TankPaints.PART_LABEL[_paintPart].toLowerCase());
        try { Audio.click(); }catch(e){}
      };
    });
    /* Ghost try-on for paints: preview a colour on the selected part without
       consuming a coat or saving. */
    body.querySelectorAll('.tm-paint-view').forEach(function(btn){
      btn.onclick = function(ev){
        ev.stopPropagation();
        var id = btn.dataset.paint;
        if(!window.TankPaints || !id) return;
        if(_viewPaint && _viewPaint.id === id && _viewPaint.part === _paintPart){
          _viewPaint = null;
        } else {
          _viewPaint = { id: id, part: _paintPart };
        }
        applyPaintsToPreview();
        renderPaintTab(body);
        highlightPart(_paintPart);
        if(window.Menu){
          Menu.toast(_viewPaint ? ('👁 Trying on: ' + (TankPaints.DEFS[id].name || id) + ' — nothing equipped') : 'Preview off');
        }
        try { Audio.click(); }catch(e){}
      };
    });
  }

  /* The VIEW button's icons, drawn inline so they take the label's colour and
     weight — an emoji would render in its own palette and at its own size.
     13px at a 10px label reads as an icon beside words, not a picture. */
  var EYE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.8-6.6 10-6.6S22 12 22 12s-3.8 6.6-10 6.6S2 12 2 12z"/><circle cx="12" cy="12" r="2.9"/></svg>';
  var EYE_OFF_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5l14 14"/><path d="M9.9 5.7A11 11 0 0 1 12 5.4c6.2 0 10 6.6 10 6.6a19 19 0 0 1-3.5 4.2"/><path d="M6.3 8.1A18.6 18.6 0 0 0 2 12s3.8 6.6 10 6.6a11 11 0 0 0 4.3-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

  /* The strip above the tabs while a ghost paint is on the tank. Lives in the
     action bar (which the Style tab otherwise leaves empty) so it is always on
     screen next to the tank it describes, never scrolled away in the panel. */
  function renderViewBanner(){
    var bar = document.getElementById('tm-spray-actions');
    if(!bar) return;
    if(!_viewStyle){
      if(bar.dataset.styleBanner === '1'){
        bar.innerHTML = '';
        bar.classList.remove('active');
        delete bar.dataset.styleBanner;
      }
      return;
    }
    var d = (window.TankStyles && TankStyles.DEFS[_viewStyle]) || {};
    bar.dataset.styleBanner = '1';
    bar.classList.add('active');
    bar.innerHTML = '<div class="tm-style-preview-note">' +
      '<span>👁 Trying on <b>' + (d.name || _viewStyle) + '</b> — not equipped, nothing saved</span>' +
      '<button class="tm-style-preview-exit" type="button">Exit view</button>' +
    '</div>';
    var exit = bar.querySelector('.tm-style-preview-exit');
    if(exit) exit.onclick = function(){
      _viewStyle = null;
      applyStyleToPreview();
      renderStylesTab(document.getElementById('tm-cosmo-body'));
    };
  }

  /* Paint / strip the style on whatever preview is currently in the viewer
     (GLB model or the box fallback).

     THE ONE RULE: the viewer shows the GHOST paint while a try-on is active
     and the equipped paint otherwise, and it is always stripped first.
     Stripping matters — applyToModel backs up the material it replaces, so a
     second style painted over the first would make the FIRST one the thing
     "Remove Style" restores. */
  function _previewRoot(){
    return _tankGroup;
  }
  function _wantedPreviewStyle(){
    if(!window.TankStyles) return null;
    if(_viewStyle && TankStyles.DEFS[_viewStyle]) return _viewStyle;
    return TankStyles.equippedForTank(_currentTank);
  }
  function applyStyleToPreview(){
    if(!window.TankStyles || !_tankGroup) return Promise.resolve(false);
    var want = _wantedPreviewStyle();
    TankStyles.removeFromModel(_tankGroup);
    var p = want ? TankStyles.applyToModel(_tankGroup, want) : Promise.resolve(false);
    return Promise.resolve(p).then(function(ok){
      /* A texture load can outlive a click on another paint. If the choice
         moved while this one was loading, the newer call wins. */
      if(_wantedPreviewStyle() !== want) return applyStyleToPreview();
      /* PAINTS GO ON AFTER THE STYLE — every time. A style replaces the material
         of every paintable mesh, so a paint applied before it would be painted
         over. Reapplying here is what makes a hull colour survive a style swap
         instead of silently vanishing until the menu is reopened. */
      applyPaintsToPreview();
      return ok;
    });
  }
  function removeStyleFromPreview(){
    if(!window.TankStyles || !_tankGroup) return;
    TankStyles.removeFromModel(_tankGroup);
  }

    /* ============================================================
     SPRAYS

     THE RULES THIS UI HAS TO TELL THE TRUTH ABOUT:

       * a spray is a sticker you own, not a "type with three charges";
       * a tank wears as many DIFFERENT sprays as you own, up to MAX_SPRAYS —
         so owning one spray means one stamp, not three;
       * one spray = one stamp. Putting it down again moves it;
       * tapping a spray is enough: it goes on the hull and the tank is armed
         for placement at once, with no second button to hunt for;
       * the size is chosen BEFORE it goes on, and the hover ghost shows exactly
         where and how big it will land, with an arrow pointing at the spot.
     ============================================================ */

  var SPRAY_MIN = 0.55, SPRAY_MAX = 1.5;
  var _spraySize = 1.0;        /* multiplier on TankSprays.SPRAY_SIZE */

  function clampSpraySize(v){
    v = parseFloat(v);
    if(!isFinite(v)) return 1;
    return Math.max(SPRAY_MIN, Math.min(SPRAY_MAX, v));
  }

  function tankLabelFor(id){
    try{
      var d = window.TANKS && TANKS[id];
      if(d && d.name) return d.name;
    }catch(e){}
    return id;
  }

  function sprayStateFor(key){
    var tankId = _currentTank;
    if(equippedListFor(tankId).indexOf(key) >= 0) return { on: true, other: null };
    var owner = getSprayOwner(key);
    if(owner && owner !== tankId) return { on: false, other: owner };
    return { on: false, other: null };
  }

  function sprayHintText(worn, budget){
    if(!_tankReady) return 'Loading tank…';
    if(!getOwnedSprays().length) return 'You do not own a spray yet — the store has one.';
    if(!_selectedSpray) return 'Tap a spray below, then tap the tank where it should go.';
    if(worn.length >= budget) return 'Every slot is used — tap the tank to MOVE a stamp, or ✕ to take one off.';
    return 'Hover the tank to see the stamp, then click to place it.';
  }

  function renderSpraysTab(body){
    if(!body) return;
    var tankId = _currentTank;
    var owned = getOwnedSprays();
    var worn = equippedListFor(tankId);
    var budget = sprayBudget();
    var placement = readPlacement(tankId);
    var stamps = (placement && placement.stamps) || [];

    /* Opening the tab on a painted tank arms the first spray it wears, so
       moving an existing stamp is one hover away instead of a click away. */
    if(!_selectedSpray && worn.length) _selectedSpray = worn[0];
    if(_selectedSpray && worn.indexOf(_selectedSpray) < 0) _selectedSpray = null;
    _placeMode = !!(_selectedSpray && _tankReady);
    if(!_placeMode) hideGhost();

    var html = '<div class="tm-sprays-container">';

    html += '<div class="tm-sprays-section">';
    html += '<div class="tm-sprays-section-title"><span class="tm-ico">🏷️</span>Your sprays' +
            '<span class="tm-spray-budget">' + worn.length + ' / ' + budget + stampPips(worn.length, budget) + '</span></div>';

    if(!owned.length){
      html += '<div class="tm-spray-empty">' +
                '<div class="tm-spray-placeholder">No sprays yet — the store has a free one.</div>' +
                '<button class="tm-spray-btn tm-spray-store" id="tm-spray-store">🛒 Open Store</button>' +
              '</div>';
    }else{
      html += '<div class="tm-sprays-grid">';
      owned.forEach(function(key){
        var def = SPRAY_DEFS[key];
        if(!def) return;
        var st = sprayStateFor(key);
        var isSel = st.on && _selectedSpray === key;
        var stamped = stamps.some(function(s){ return s.spray === key; });
        var cls = 'tm-spray-card' + (st.on ? ' worn' : '') + (isSel ? ' active' : '') + (st.other ? ' locked' : '');
        html += '<div class="' + cls + '" data-wear="' + key + '">';
        html += '<span class="tm-spray-art" style="background-image:url(' + def.texture + ')"></span>';
        html += '<span class="tm-spray-name">' + def.name + '</span>';
        if(st.other){
          html += '<span class="tm-spray-tag">On ' + tankLabelFor(st.other) + '</span>';
        }else if(st.on){
          html += '<span class="tm-spray-tag on">' + (stamped ? 'Placed' : 'Tap the tank') + '</span>';
          html += '<button class="tm-spray-x" data-strip="' + key + '" title="Take off this tank">✕</button>';
        }else{
          html += '<span class="tm-spray-tag">Tap to wear</span>';
        }
        html += '</div>';
      });
      html += '</div>';
    }
    html += '</div>';

    /* The size slider is drawn in the action strip (renderSprayActions), not as
       a second panel here — it is one thin control and does not need a card. */
    html += '</div>';
    body.innerHTML = html;
    renderSprayActions();

    body.querySelectorAll('[data-wear]').forEach(function(card){
      card.onclick = function(ev){
        if(ev.target && ev.target.closest && ev.target.closest('[data-strip]')) return;
        wearSpray(card.dataset.wear);
      };
    });
    body.querySelectorAll('[data-strip]').forEach(function(btn){
      btn.onclick = function(ev){
        if(ev.stopPropagation) ev.stopPropagation();
        stripSpray(btn.dataset.strip);
      };
    });
    var storeBtn = document.getElementById('tm-spray-store');
    if(storeBtn){
      storeBtn.onclick = function(){ if(window.Menu && Menu.show) Menu.show('menu-store'); };
    }
  }

  /* ONE TAP PUTS IT ON AND ARMS IT. This is the whole of "it should be simple":
     wearing a spray and placing it used to be two different screens. */
  function wearSpray(key){
    var tankId = _currentTank;
    var st = sprayStateFor(key);
    if(st.other){
      if(window.Menu && Menu.toast) Menu.toast('That spray is on the ' + tankLabelFor(st.other) + ' — take it off there first');
      return;
    }
    if(!st.on && !addEquippedSpray(tankId, key)){
      var b = sprayBudget();
      if(window.Menu && Menu.toast){
        Menu.toast(b ? 'This tank already wears ' + b + ' — take one off first' : 'You do not own a spray yet');
      }
      return;
    }
    armPlacement(key);
    renderSpraysTab(document.getElementById('tm-cosmo-body'));
  }

  function stripSpray(key){
    removeEquippedSpray(_currentTank, key);
    removeStampMeshes(key);
    var placement = readPlacement(_currentTank);
    if(placement && placement.stamps){
      placement.stamps = placement.stamps.filter(function(s){ return s.spray !== key; });
      setSprayPlacement(_currentTank, placement.stamps.length ? placement : null);
    }
    if(_selectedSpray === key){
      _selectedSpray = equippedListFor(_currentTank)[0] || null;
      _placeMode = !!(_selectedSpray && _tankReady);
      if(!_placeMode) hideGhost();
    }
    renderSpraysTab(document.getElementById('tm-cosmo-body'));
  }

  /* The bar ABOVE the tab row, so it stays reachable however tall the panel
     content grows. Deliberately thin: the placement work happens on the hull,
     not in a button strip, so there is one button here and it is "undo". */
  function renderSprayActions(){
    var bar = document.getElementById('tm-spray-actions');
    if(!bar) return;
    var tankId = _currentTank;
    var worn = equippedListFor(tankId);
    var placement = readPlacement(tankId);
    var stamps = (placement && placement.stamps) || [];

    if(!worn.length || !_tankReady){
      bar.innerHTML = '';
      bar.classList.remove('active');
      renderSprayTools();
      return;
    }

    var budget = sprayBudget();
    var html = '<span class="tm-spray-actions-label">🏷️ ' + stamps.length + ' / ' + budget + stampPips(stamps.length, budget) + '</span>';
    html += '<span class="tm-spray-actions-hint">' +
            (stamps.length < budget ? 'Tap the tank to stamp' : 'Tap the tank to move a stamp') + '</span>';

    /* THE SIZE, AS ONE THIN CONTROL INSTEAD OF A SECOND PANEL.

       A whole bordered card was spent on a single slider, which took half the
       bottom of the screen and left a large empty block next to the sprays.
       The control is a slider — it needs a row, not a room — so it lives here,
       in the strip that already talks about the stamp, between the count it
       applies to and the undo button. The percentage keeps it honest after a
       drag: you can see the limit you stopped at. */
    html += '<span class="tm-spray-size' + (_placeMode ? '' : ' off') + '" title="Stamp size">' +
              '<span class="tm-spray-size-end">S</span>' +
              '<input type="range" id="tm-spray-size" min="' + Math.round(SPRAY_MIN * 100) +
                 '" max="' + Math.round(SPRAY_MAX * 100) + '" step="5" value="' +
                 Math.round(_spraySize * 100) + '"' + (_placeMode ? '' : ' disabled') + '>' +
              '<span class="tm-spray-size-end">L</span>' +
              '<span class="tm-spray-size-val" id="tm-spray-size-val">' + Math.round(_spraySize * 100) + '%</span>' +
            '</span>';

    if(stamps.length){
      html += '<button class="tm-spray-btn tm-spray-clear" id="tm-spray-clear">🧹 Clear paint</button>';
    }
    bar.innerHTML = html;
    bar.classList.add('active');
    renderSprayTools();
    var clear = document.getElementById('tm-spray-clear');
    if(clear) clear.onclick = function(){ clearSprayPlacement(); };

    var slider = document.getElementById('tm-spray-size');
    if(slider){
      slider.oninput = slider.onchange = function(){
        _spraySize = clampSpraySize(parseInt(slider.value, 10) / 100);
        var out = document.getElementById('tm-spray-size-val');
        if(out) out.textContent = Math.round(_spraySize * 100) + '%';
        updateGhostFromLastPointer();
      };
    }
  }

  /* ============================================================
     PLACEMENT TOOLS — roll and size, on the left edge.

     Two compact slabs. Clicking one opens its number; dragging it sideways
     edits that number (right = more, left = less). The change is applied to
     the hover ghost live and committed to the selected spray's saved stamp
     when the pointer is released, so a drag never re-projects the tank per
     pixel. White bold SVG, the same game-style slab as every other control.
     ============================================================ */
  var TOOL_ICONS = {
    rotate: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M20 4v6h-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    scale: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  function currentStamp(){
    if(!_selectedSpray) return null;
    var p = readPlacement(_currentTank);
    var list = (p && p.stamps) || [];
    for(var i = 0; i < list.length; i++) if(list[i].spray === _selectedSpray) return list[i];
    return null;
  }

  function toolValue(which){
    return which === 'rotate' ? Math.round(_sprayRot) + '°' : Math.round(_spraySize * 100) + '%';
  }

  function renderSprayTools(){
    var host = document.getElementById('menu-tank');
    if(!host) return;
    var rail = document.getElementById('tm-spray-tools');
    if(!_placeMode || !_selectedSpray || !_tankReady){
      if(rail) rail.remove();
      return;
    }
    if(!rail){
      rail = document.createElement('div');
      rail.id = 'tm-spray-tools';
      rail.className = 'tm-spray-tools';
      host.appendChild(rail);
    }
    rail.innerHTML = ['rotate','scale'].map(function(which){
      return '<button type="button" class="tm-stool' + (_placeTool === which ? ' on' : '') + '" data-tool="' + which + '" title="' +
        (which === 'rotate' ? 'Rotate the stamp — drag right/left' : 'Scale the stamp — drag right/left') + '">' +
        TOOL_ICONS[which] +
        '<b class="tm-stool-val">' + toolValue(which) + '</b>' +
      '</button>';
    }).join('');
    rail.querySelectorAll('.tm-stool').forEach(function(btn){ bindSprayTool(btn); });
  }

  function syncToolValues(){
    var rail = document.getElementById('tm-spray-tools');
    if(!rail) return;
    rail.querySelectorAll('.tm-stool').forEach(function(btn){
      var which = btn.dataset.tool;
      btn.classList.toggle('on', _placeTool === which);
      var val = btn.querySelector('.tm-stool-val');
      if(val) val.textContent = toolValue(which);
    });
  }

  function bindSprayTool(btn){
    var which = btn.dataset.tool;
    var moved = false;
    btn.addEventListener('pointerdown', function(e){
      e.preventDefault(); e.stopPropagation();
      _placeTool = which;
      var st = currentStamp();
      if(st){
        if(which === 'rotate' && typeof st.rot === 'number') _sprayRot = st.rot;
        if(which === 'scale' && st.size && st.size[0]) _spraySize = clampSpraySize(st.size[0] / TankSprays.SPRAY_SIZE);
      }
      moved = false;
      _toolDrag = { which: which, x: e.clientX, rot: _sprayRot, size: _spraySize };
      try { btn.setPointerCapture(e.pointerId); }catch(err){}
      syncToolValues();
    });
    btn.addEventListener('pointermove', function(e){
      if(!_toolDrag || _toolDrag.which !== which) return;
      var dx = e.clientX - _toolDrag.x;
      if(Math.abs(dx) > 2) moved = true;
      if(!moved) return;
      if(which === 'rotate') _sprayRot = _toolDrag.rot + dx * 0.7;
      else _spraySize = clampSpraySize(_toolDrag.size + dx * 0.005);
      syncToolValues();
      updateGhostFromLastPointer();
    });
    var end = function(e){
      if(!_toolDrag || _toolDrag.which !== which) return;
      _toolDrag = null;
      if(!moved) return;
      var stamp = currentStamp();
      if(stamp) commitStampTransform(stamp);
      if(_placeTool === 'scale'){
        var slider = document.getElementById('tm-spray-size');
        if(slider) slider.value = Math.round(_spraySize * 100);
        var out = document.getElementById('tm-spray-size-val');
        if(out) out.textContent = Math.round(_spraySize * 100) + '%';
      }
    };
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('click', function(e){ e.stopPropagation(); syncToolValues(); });
  }

  function commitStampTransform(rec){
    var z = new THREE.Vector3(0, 0, 1);
    var q = new THREE.Quaternion().fromArray(rec.quat);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(z, THREE.MathUtils.degToRad(_sprayRot - (rec.rot || 0))));
    var s = TankSprays.SPRAY_SIZE * _spraySize;
    addStampRecord({
      spray: rec.spray, texture: rec.texture,
      pos: rec.pos, quat: q.toArray(), rot: _sprayRot,
      size: [s, s, TankSprays.SPRAY_DEPTH]
    });
  }

  function armPlacement(key){
    _selectedSpray = key || equippedListFor(_currentTank)[0] || null;
    _placeMode = !!(_selectedSpray && _tankReady);
    var st = currentStamp();
    _sprayRot = st && typeof st.rot === 'number' ? st.rot : 0;
    if(st && st.size && st.size[0]) _spraySize = clampSpraySize(st.size[0] / TankSprays.SPRAY_SIZE);
    hideGhost();
    renderSprayActions();
  }

  function exitPlaceMode(){
    _placeMode = false;
    _placeTool = null;
    hideGhost();
    renderSprayActions();
  }
  /* ---------------------------------------------------------------
     LEGACY PLACEMENTS.

     A stamp written before the shared frame was measured against the
     menu's own hand-built preview tank, and that frame no longer exists —
     there is nothing left to convert it into. Keeping the paint is not
     possible and guessing would put it somewhere arbitrary, so those
     records are moved to a backup key (never deleted outright) and asked
     to be placed again. New records carry `v`, the frame they were
     authored in, and are replayed exactly.
     --------------------------------------------------------------- */
  var LEGACY_PLACEMENTS_KEY = 'tankparty_sprays_legacy_placements';

  function isCurrentPlacement(p){
    return !!(p && p.v === TankSprays.PLACEMENT_V);
  }

  function retireLegacyPlacement(tankId, p){
    try{
      var old = {};
      try{ old = JSON.parse(localStorage.getItem(LEGACY_PLACEMENTS_KEY) || '{}'); }catch(e){ old = {}; }
      old[tankId] = p;
      localStorage.setItem(LEGACY_PLACEMENTS_KEY, JSON.stringify(old));
    }catch(e){}
    setSprayPlacement(tankId, null);
    if(window.Menu && Menu.toast){
      Menu.toast('Sprays on this tank were placed in an older frame — place them again');
    }
  }

  /* Every read of a placement goes through here, so the migration happens once
     and only on the screen where it can be explained. */
  function readPlacement(tankId){
    var p = getSprayPlacement(tankId);
    if(!p || isCurrentPlacement(p)) return p;
    retireLegacyPlacement(tankId, p);
    return null;
  }

  /* Strip every stamp mesh off the preview — all of them, or just one spray's.
     The geometry is built per stamp and this meshes are its only owner; the
     material is shared with every other tank wearing that spray (and flagged
     sharedWithCache so a dying tank cannot take it away), so it outlives them. */
  function removeStampMeshes(sprayId){
    if(!_tankGroup) return;
    var doomed = [];
    _tankGroup.traverse(function(o){
      if(o.userData && o.userData.isSpray && (!sprayId || o.userData.spray === sprayId)) doomed.push(o);
    });
    doomed.forEach(function(o){
      if(o.parent) o.parent.remove(o);
      if(o.geometry) o.geometry.dispose();
    });
  }

  function clearSprayPlacement(){
    setSprayPlacement(_currentTank, null);
    removeStampMeshes(null);
    hideGhost();
    renderSpraysTab(document.getElementById('tm-cosmo-body'));
  }
  function placeSprayAt(hit){
    if(!_selectedSpray || !_previewTank) return;
    var sprayDef = SPRAY_DEFS[_selectedSpray];
    if(!sprayDef) return;

    var mesh = hit.object;
    if(!hit.face || !TankSprays.isPaintable(mesh)) return;

    var norm = hit.face.normal.clone().transformDirection(mesh.matrixWorld).normalize();
    var quatW = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), norm);
    /* Roll around the stamp's own normal, so the art turns on the panel. */
    quatW.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(_sprayRot)));

    /* The tap lands in world space; the stamp is SAVED in the tank root's own
       space, which is the space the battle replays it in. The turntable spins
       a group above the root, so its angle drops out of the record and the
       stamp comes back on the same panel at any turntable angle. */
    var f = TankSprays.toRootFrame(_previewTank, hit.point.clone(), quatW);
    var s = TankSprays.SPRAY_SIZE * _spraySize;

    addStampRecord({
      spray: _selectedSpray,
      texture: sprayDef.texture,
      pos:  f.pos.toArray(),
      quat: [f.quat.x, f.quat.y, f.quat.z, f.quat.w],
      rot: _sprayRot,
      size: [s, s, TankSprays.SPRAY_DEPTH]
    });
  }

  function newPlacement(){
    return { v: TankSprays.PLACEMENT_V, stamps: [] };
  }

  /* Build the stamp, save it and draw it — all through the one projection the
     battle uses, on a tank built by the same code. `rec` is already root-space.

     ONE STAMP PER SPRAY: a record is keyed by `spray`, so placing the same
     spray again MOVES its stamp instead of stacking a second copy — which is
     what "one spray = one stamp" has to mean once the budget counts sprays. */
  function addStampRecord(rec){
    if(!_previewTank || !rec || !rec.spray) return;
    var placement = readPlacement(_currentTank) || newPlacement();
    if(!placement.stamps || !Array.isArray(placement.stamps)) placement.stamps = [];

    var idx = -1;
    for(var i = 0; i < placement.stamps.length; i++){
      if(placement.stamps[i].spray === rec.spray){ idx = i; break; }
    }
    var budget = sprayBudget();
    if(idx < 0 && placement.stamps.length >= budget){
      if(window.Menu && Menu.toast){
        Menu.toast('All ' + budget + ' spray slot' + (budget === 1 ? '' : 's') + ' used — take one off first');
      }
      return;
    }

    var parts = TankSprays.project(_previewTank, rec);
    if(!parts.length) return;   /* nothing solid under the projector — no record */

    var saved = { spray: rec.spray, texture: rec.texture, pos: rec.pos, quat: rec.quat, size: rec.size,
      rot: typeof rec.rot === 'number' ? rec.rot : 0 };
    if(idx >= 0) placement.stamps[idx] = saved;
    else placement.stamps.push(saved);
    setSprayPlacement(_currentTank, placement);

    removeStampMeshes(rec.spray);   /* the previous position of this same spray */
    TankSprays.texture(rec.texture).then(function(tex){
      if(tex && _previewTank) TankSprays.addDecals(_previewTank, parts, tex, rec.spray);
      renderSpraysTab(document.getElementById('tm-cosmo-body'));
    });
  }

  /* Re-project every saved stamp onto the freshly built tank. Paint only comes
     back with the sprays the tank still wears: a spray taken off (or no longer
     owned) leaves no sticker behind. */
  function restoreStamps(){
    var worn = equippedListFor(_currentTank);
    if(!worn.length) return;
    var placement = readPlacement(_currentTank);
    if(!placement || !placement.stamps || !placement.stamps.length) return;
    if(!_previewTank) return;

    var keep = [], dropped = false;
    placement.stamps.forEach(function(rec){
      /* A spray that is not worn any more cannot stay painted. */
      if(!rec.spray || worn.indexOf(rec.spray) < 0){ dropped = true; return; }
      var parts = TankSprays.project(_previewTank, rec);
      /* Don't let a stamp that no longer shows take up a slot. If NOTHING
         projects we leave the records alone — a tank that was still building
         must never cost you paint you already placed. */
      if(!parts.length){ dropped = true; return; }
      keep.push(rec);
      TankSprays.texture(rec.texture).then(function(tex){
        if(tex) TankSprays.addDecals(_previewTank, parts, tex, rec.spray);
      });
    });
    if(dropped && keep.length !== placement.stamps.length){
      placement.stamps = keep;
      setSprayPlacement(_currentTank, keep.length ? placement : null);
    }
  }
  const SPRAY_DEFS = {
    first_spray: { name: 'First Spray', icon: '🏷️', texture: 'assets/sprays/first_spray.webp', free: true },
  };

  /* One lamp per slot the tank actually has — owning one spray draws one lamp,
     not three, so the bar cannot promise room you do not have. */
  function stampPips(count, budget){
    var n = Math.max(0, Math.min(6, (budget === undefined ? MAX_SPRAYS : budget) | 0));
    var html = ' <span class="tm-spray-pips">';
    for(var i = 0; i < n; i++) html += '<i class="' + (i < count ? 'on' : '') + '"></i>';
    return html + '</span>';
  }
  /* ---------------------------------------------------------------
     THE HOVER GHOST

     What the spray will look like, where it will land and how big it will be
     — before the click. Without it, placing a sticker is a guess that costs a
     stamp, a menu round-trip and the player's patience.

     Two pieces: a quad carrying the spray's own art at the exact size, and a
     yellow arrow floating just off the surface pointing at it. The arrow is the
     part that answers "where", which a translucent square on a curved hull does
     not answer on its own.
     --------------------------------------------------------------- */
  var _sprayGhost = null, _ghostQuad = null, _ghostFrame = null, _ghostArrow = null;
  var _ghostTexFor = null, _ghostOn = false, _ghostPickAt = 0, _lastPointer = null;

  function ensureGhost(){
    if(_sprayGhost || !_scene) return _sprayGhost;
    var g = new THREE.Group();
    g.visible = false;

    var quad = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffdb00, transparent: true, opacity: 0.42,
        depthWrite: false, side: THREE.DoubleSide, fog: false
      })
    );
    quad.renderOrder = 2000;
    g.add(quad);

    var frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: 0xffdb00, transparent: true, opacity: 0.95, depthTest: false, fog: false })
    );
    frame.position.z = 0.004;
    frame.renderOrder = 2001;
    g.add(frame);

    var arrow = new THREE.Group();
    /* An ink cone behind a yellow one: the double-cone trick gives the marker a
       black outline from every angle without a shader. */
    var ink = new THREE.Mesh(
      new THREE.ConeGeometry(0.15, 0.40, 14),
      new THREE.MeshBasicMaterial({ color: 0x0b0e13, fog: false, depthTest: false, side: THREE.BackSide })
    );
    ink.scale.set(1.34, 1.2, 1.34);
    ink.renderOrder = 2002;
    var head = new THREE.Mesh(
      new THREE.ConeGeometry(0.15, 0.40, 14),
      new THREE.MeshBasicMaterial({ color: 0xffdb00, fog: false, depthTest: false })
    );
    head.renderOrder = 2003;
    arrow.add(ink);
    arrow.add(head);
    /* Aimed per hover in updateGhost(): the cone stands off the sticker and
       leans back at it, so it reads as an arrow from any camera angle. */
    g.add(arrow);

    _scene.add(g);
    _sprayGhost = g; _ghostQuad = quad; _ghostFrame = frame; _ghostArrow = arrow;
    return g;
  }

  function updateGhost(hit){
    if(!hit || !hit.face || !_scene) return;
    var mesh = hit.object;
    if(!TankSprays.isPaintable(mesh)){ hideGhost(); return; }
    ensureGhost();
    if(!_sprayGhost) return;

    var norm = hit.face.normal.clone().transformDirection(mesh.matrixWorld).normalize();
    var s = TankSprays.SPRAY_SIZE * _spraySize;

    _sprayGhost.position.copy(hit.point).addScaledVector(norm, 0.05);
    _sprayGhost.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), norm);
    _sprayGhost.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(_sprayRot)));
    _ghostQuad.scale.set(s, s, 1);
    _ghostFrame.scale.set(s, s, 1);

    /* A CONE POINTING ALONG THE NORMAL IS A DOT.

       The arrow used to be planted on the surface facing into it. Looking at a
       hull from the front — the normal case, because that is the panel you are
       aiming at — means looking straight down the cone's axis, so the marker
       degraded into a yellow circle with no direction in it at all.

       It now stands off the sticker, offset ALONG the hull (the component of
       world-up that lies in the surface plane) and slightly out of it, with its
       tip turned back at the stamp centre. The axis is then roughly
       perpendicular to the view, which is the only way an arrow can read as an
       arrow. On a flat top deck, where "along the hull" collapses, the offset
       is taken from a tangent instead so it still has a direction. */
    var invQ = _sprayGhost.quaternion.clone().invert();
    var upLocal = new THREE.Vector3(0, 1, 0).applyQuaternion(invQ);
    upLocal.z = 0;                       /* keep it in the surface plane */
    if(upLocal.lengthSq() < 0.04) upLocal.set(0, 1, 0);
    upLocal.normalize();
    var lift = upLocal.multiplyScalar(s * 1.05);
    lift.z = 0.34 + s * 0.14;            /* just off the paint */
    _ghostArrow.position.copy(lift);
    _ghostArrow.scale.setScalar(Math.max(0.85, s * 0.45));
    _ghostArrow.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), lift.clone().negate().normalize());


    var def = SPRAY_DEFS[_selectedSpray];
    if(def && _ghostTexFor !== def.texture){
      _ghostTexFor = def.texture;
      TankSprays.texture(def.texture).then(function(tex){
        if(!tex || !_ghostQuad) return;
        _ghostQuad.material.map = tex;
        _ghostQuad.material.color.set(0xffffff);
        _ghostQuad.material.opacity = 0.62;
        _ghostQuad.material.needsUpdate = true;
      });
    }

    _sprayGhost.visible = true;
    _ghostOn = true;
  }

  function hideGhost(){
    _ghostOn = false;
    if(_sprayGhost) _sprayGhost.visible = false;
  }

  function updateGhostFromLastPointer(){
    if(!_placeMode || !_lastPointer) return;
    var pick = raycastTank(_lastPointer.x, _lastPointer.y);
    if(!pick || pick.refused) hideGhost();
    else updateGhost(pick.hit);
  }
  /* One picker for the hover ghost and the click alike, so the thing you see is
     always the thing you get. */
  function raycastTank(clientX, clientY){
    if(!_camera || !_tankGroup) return null;
    var host = _viewerHost || document.getElementById('tm-viewer');
    if(!host) return null;
    var rect = host.getBoundingClientRect();
    if(!rect.width || !rect.height) return null;
    _mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_mouse, _camera);
    /* The turntable only updates matrices inside the render loop; make sure they
       are current before raycasting (the loop may not have run yet). */
    _camera.updateMatrixWorld(true);
    _tankGroup.updateMatrixWorld(true);
    var hits = _raycaster.intersectObject(_tankGroup, true);
    for(var i = 0; i < hits.length; i++){
      var hit = hits[i], obj = hit.object, u = obj.userData || {};
      if(!obj.isMesh || obj.visible === false) continue;
      if(!obj.geometry || !obj.geometry.getAttribute('position')) continue;
      /* Shells, old stamps and the paint highlight's own overlays are not
         targets — otherwise hovering a highlighted part would pick the white
         ribbon instead of the armour under it. */
      if(u.isOutline || u.isSpray || u.noSpray || u.isPaintHl) continue;
      /* Say why nothing happened rather than silently dropping the tap. A click
         on a named gun part, or on the front of the turret where every barrel
         sits, is refused here AND by the same projection in battle, so the two
         can never disagree about where a stamp may go. */
      if(TankSprays.isGunMesh(obj) || inGunZone(hit.point)) return { hit: hit, refused: true };
      return { hit: hit, refused: false };
    }
    return null;
  }

  function onHover(e){
    _lastPointer = { x: e.clientX, y: e.clientY };
    /* PAINT TAB: the part under the pointer is the part that lights up. This
       runs before the spray branch and returns, because the two modes cannot
       both be armed — placement belongs to Sprays and this belongs to Paint. */
    if(paintTabActive()){
      if(!_tankReady || !_previewTank || !window.TankPaints || _dragging) return;
      var nowP = (window.performance && performance.now) ? performance.now() : Date.now();
      if(nowP - _ghostPickAt < 40) return;
      _ghostPickAt = nowP;
      var pp = raycastTank(e.clientX, e.clientY);
      var wantPart = (pp && !pp.refused) ? TankPaints.partOfMesh(pp.hit.object, _previewTank) : _paintPart;
      if(wantPart !== _hlPart) highlightPart(wantPart);
      return;
    }
    if(!_placeMode || !_selectedSpray || !_tankReady || !_previewTank || _dragging) return;
    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    if(now - _ghostPickAt < 40) return;      /* ~25 rays a second, not 200 */
    _ghostPickAt = now;
    var pick = raycastTank(e.clientX, e.clientY);
    if(!pick || pick.refused) hideGhost();
    else updateGhost(pick.hit);
  }

  /* Warm the one shared texture cache for every spray in the catalogue, so
     the match does not pay to load what this menu already looked at. */
  function loadSprayTextures(){
    Object.keys(SPRAY_DEFS).forEach(function(key){
      TankSprays.texture(SPRAY_DEFS[key].texture);
    });
  }

  /* ============================================================
     POLISHED DISPLAY FLOOR

     A real planar reflection without an addon: the scene is rendered once
     from a camera mirrored through y = 0 into a half-res target, and the
     floor shader projects that target back onto itself. Because only the
     tank is left visible during that pass (the floor, marks and lamp are
     hidden), the plate shows the tank and nothing else — the mirror the
     screen asks for, not a second world.
     ============================================================ */
  function floorLine(points, width, opacity, additive){
    var geo = new THREE.LineGeometry();
    geo.setPositions(points);
    var mat = new THREE.LineMaterial({
      color: 0xffffff, linewidth: width, transparent: true, opacity: opacity,
      depthWrite: false, depthTest: true, worldUnits: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    mat.resolution.set(window.innerWidth || 1, window.innerHeight || 1);
    var line = new THREE.Line2(geo, mat);
    line.renderOrder = additive ? 2 : 3;
    line.frustumCulled = false;
    _floorMarkMats.push(mat);
    return line;
  }

  function buildDisplayFloor(){
    if(!_scene) return;
    _floorMarks = [];
    _floorMarkMats = [];
    _floorHidden = [];
    _floorGroup = new THREE.Group();
    _scene.add(_floorGroup);

    _reflectRT = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType, depthBuffer: true
    });
    _reflectRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
    _reflectCam = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
    _reflectCam.up.set(0, -1, 0);
    _reflectTexMatrix = new THREE.Matrix4();

    _floorMat = new THREE.ShaderMaterial({
      transparent: false,
      uniforms: {
        tReflect: { value: _reflectRT.texture },
        textureMatrix: { value: _reflectTexMatrix },
        uTint: { value: new THREE.Color(0x070a10) },
        uSheen: { value: new THREE.Color(0x8fb6e6) }
      },
      vertexShader: [
        'uniform mat4 textureMatrix;',
        'varying vec4 vProj;',
        'varying vec3 vWorld;',
        'void main(){',
        '  vec4 wp = modelMatrix * vec4(position, 1.0);',
        '  vWorld = wp.xyz;',
        '  vProj = textureMatrix * wp;',
        '  gl_Position = projectionMatrix * viewMatrix * wp;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform sampler2D tReflect;',
        'uniform vec3 uTint;',
        'uniform vec3 uSheen;',
        'varying vec4 vProj;',
        'varying vec3 vWorld;',
        'void main(){',
        '  vec2 uv = vProj.xy / max(vProj.w, 0.0001);',
        '  vec3 refl = texture2D(tReflect, clamp(uv, 0.001, 0.999)).rgb;',
        '  float r = length(vWorld.xz);',
        '  float near = 1.0 - smoothstep(10.0, 46.0, r);',
        '  float fres = pow(1.0 - clamp(vProj.w * 0.008, 0.0, 1.0), 2.0);',
        '  vec3 base = uTint + refl * (0.42 + 0.26 * fres) * (0.55 + 0.45 * near);',
        '  base += uSheen * 0.035 * (1.0 - smoothstep(4.0, 34.0, r));',
        '  base *= 1.0 - smoothstep(46.0, 78.0, r);',
        '  gl_FragColor = vec4(base, 1.0);',
        '  #include <tonemapping_fragment>',
        '  #include <colorspace_fragment>',
        '}'
      ].join('\n')
    });
    var floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), _floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.renderOrder = -2;
    _floorGroup.add(floor);

    /* White floor marks: a bold enclosing ring and the hull footprint as a
       rounded square, each with a wider, faint copy underneath for the
       emission glow. Line2 keeps the width in screen pixels, so they stay
       bold at every zoom. */
    var circle = [], R = 4.6, SEG = 64;
    for(var i = 0; i <= SEG; i++){
      var a = i / SEG * Math.PI * 2;
      circle.push(Math.cos(a) * R, 0.012, Math.sin(a) * R);
    }
    var ringGlow = floorLine(circle, 13, 0.16, true);
    var ring = floorLine(circle, 4.2, 0.95, false);
    _floorGroup.add(ringGlow); _floorGroup.add(ring);
    _floorMarks.push({ kind: 'ring', line: ring, glow: ringGlow });

    var box = [], boxGlow = floorLine([0,0.012,0, 1,0.012,0], 12, 0.14, true);
    var boxLine = floorLine([0,0.012,0, 1,0.012,0], 3.6, 0.92, false);
    _floorGroup.add(boxGlow); _floorGroup.add(boxLine);
    _floorMarks.push({ kind: 'box', line: boxLine, glow: boxGlow });
  }

  function roundedRectPoints(minX, maxX, minZ, maxZ, r, y){
    var pts = [];
    var corners = [
      [maxX - r, maxZ - r, 0],
      [minX + r, maxZ - r, Math.PI / 2],
      [minX + r, minZ + r, Math.PI],
      [maxX - r, minZ + r, Math.PI * 1.5]
    ];
    corners.forEach(function(c){
      for(var s = 0; s <= 6; s++){
        var a = c[2] + (s / 6) * Math.PI / 2;
        pts.push(c[0] + Math.cos(a) * r, y, c[1] + Math.sin(a) * r);
      }
    });
    pts.push(pts[0], pts[1], pts[2]);
    return pts;
  }

  /* Sized from the same hull box the camera is framed with, so the square is
     the tank's footprint and the ring encloses that square. */
  function updateFloorFootprint(){
    if(!_floorGroup || !_tankBox || _tankBox.isEmpty()) return;
    var hw = Math.max(1, (_tankBox.max.x - _tankBox.min.x) / 2);
    var hd = Math.max(1, (_tankBox.max.z - _tankBox.min.z) / 2);
    var margin = 0.55;
    var boxPts = roundedRectPoints(-hw - margin, hw + margin, -hd - margin, hd + margin, Math.min(1.1, Math.min(hw, hd) * 0.45), 0.014);
    var r = Math.max(hw, hd) * 1.42 + 0.9;
    var circle = [], SEG = 64;
    for(var i = 0; i <= SEG; i++){
      var a = i / SEG * Math.PI * 2;
      circle.push(Math.cos(a) * r, 0.012, Math.sin(a) * r);
    }
    _floorMarks.forEach(function(m){
      var pts = m.kind === 'ring' ? circle : boxPts;
      try { m.line.geometry.setPositions(pts); } catch(e){}
      try { m.glow.geometry.setPositions(pts); } catch(e){}
    });
  }

  function renderReflection(){
    if(!_reflectRT || !_reflectCam || !_renderer || !_camera || !_scene) return;
    var size = _renderer.getDrawingBufferSize(new THREE.Vector2());
    var rw = Math.max(320, Math.floor(size.x / 2)), rh = Math.max(240, Math.floor(size.y / 2));
    if(rw !== _reflectSize.x || rh !== _reflectSize.y){
      _reflectSize.set(rw, rh);
      _reflectRT.setSize(rw, rh);
    }
    _reflectCam.fov = _camera.fov;
    _reflectCam.aspect = _camera.aspect;
    _reflectCam.near = _camera.near;
    _reflectCam.far = _camera.far;
    _reflectCam.updateProjectionMatrix();
    var p = _camera.position;
    _camera.getWorldDirection(_reflectTmp);
    _reflectTmp2.copy(p).addScaledVector(_reflectTmp, 10);
    _reflectCam.position.set(p.x, -p.y, p.z);
    _reflectCam.up.set(0, -1, 0);
    _reflectCam.lookAt(_reflectTmp2.x, -_reflectTmp2.y, _reflectTmp2.z);
    _reflectCam.updateMatrixWorld(true);
    _reflectCam.matrixWorldInverse.copy(_reflectCam.matrixWorld).invert();

    _reflectTexMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    _reflectTexMatrix.multiply(_reflectCam.projectionMatrix);
    _reflectTexMatrix.multiply(_reflectCam.matrixWorldInverse);

    var hidden = [[_floorGroup, _floorGroup.visible]];
    _floorGroup.visible = false;
    if(_sprayGhost && _sprayGhost.visible) hidden.push([_sprayGhost, true]);
    _sprayGhost && (_sprayGhost.visible = false);
    _floorHidden.forEach(function(o){ if(o && o.visible){ hidden.push([o, true]); o.visible = false; } });

    var bg = _scene.background;
    _scene.background = null;
    var prev = _renderer.getRenderTarget();
    var prevAuto = _renderer.autoClear;
    _renderer.autoClear = true;
    _renderer.setRenderTarget(_reflectRT);
    _renderer.clear();
    _renderer.render(_scene, _reflectCam);
    _renderer.setRenderTarget(prev);
    _renderer.autoClear = prevAuto;
    _scene.background = bg;
    hidden.forEach(function(h){ h[0].visible = h[1]; });
  }

  /* --- 3D Viewer (fullscreen, night lighting, polished floor) --- */
  function initViewer(def){
    var host = document.getElementById('tm-viewer');
    var loading = document.getElementById('tm-viewer-loading');
    if(!host) return;
    /* Tear down any previous viewer first — otherwise every reopen leaked a
       WebGL context and a second animation loop. */
    destroy();
    _viewerHost = host;

    var W = window.innerWidth;
    var H = window.innerHeight;

    _scene = new THREE.Scene();
    _scene.background = new THREE.Color(0x0a0c10);
    _scene.fog = new THREE.FogExp2(0x0a0c10, 0.04);

    _camera = new THREE.PerspectiveCamera(36, W/H, 0.1, 100);
    _camera.position.set(12, 5, 12);
    _camera.lookAt(0, 0.8, 0);

    try{
      _renderer = new THREE.WebGLRenderer({antialias:true, alpha:false, preserveDrawingBuffer:true});
    }catch(e){
      console.warn('TankMenu WebGL failed:', e);
      if(loading) loading.style.display = 'none';
      return;
    }
    _renderer.setSize(W, H);
    _renderer.setPixelRatio(/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ? 1 : Math.min(devicePixelRatio, 2));
    _renderer.shadowMap.enabled = true;
    _renderer.shadowMap.type = THREE.PCFShadowMap;
    _renderer.toneMapping = THREE.ACESFilmicToneMapping;
    _renderer.toneMappingExposure = 1.0;
    _renderer.autoClear = true;
    _renderer.autoClearColor = true;
    _renderer.setClearAlpha(1.0);
    host.innerHTML = '';
    host.appendChild(_renderer.domElement);

    /* SAME OUTLINES AS THE BATTLE/GARAGE: screen-space ink so the GLB tank reads
       like the main-menu preview instead of a flat-shaded mesh. Resolves to
       null on any failure and the viewer keeps drawing the old way. */
    if(window.InkOutline && typeof window.InkOutline.attach === 'function'){
      window.InkOutline.attach({
        renderer: _renderer, scene: _scene, camera: _camera,
        width: W, height: H,
        outline: { thickness: 1.6, threshold: 0.022, opacity: 0.95, color: 0x0a0a0c },
        samples: 0, fxaa: true
      }).then(function(ink){ _ink = ink || null; }).catch(function(){ _ink = null; });
    }

    /* Night lighting — no directional sun, soft ambient fill */
    var hemi = new THREE.HemisphereLight(0x4466aa, 0x222233, 0.6);
    _scene.add(hemi);
    var amb = new THREE.AmbientLight(0x334466, 0.8);
    _scene.add(amb);

    /* Subtle point lights around the tank for clear visibility */
    var pLight1 = new THREE.PointLight(0x6688cc, 1.2, 20);
    pLight1.position.set(4, 6, 4);
    _scene.add(pLight1);
    var pLight2 = new THREE.PointLight(0x4466aa, 0.8, 18);
    pLight2.position.set(-4, 5, -3);
    _scene.add(pLight2);
    var pLight3 = new THREE.PointLight(0x5577bb, 0.5, 15);
    pLight3.position.set(0, 3, 5);
    _scene.add(pLight3);

    /* Rim light from below-behind for dramatic edge */
    var rim = new THREE.PointLight(0x3344ff, 0.4, 12);
    rim.position.set(0, -1, -4);
    _scene.add(rim);

    /* POLISHED FLOOR. The grid is gone: the tank stands on a dark, glossy
       plate that reflects it, with two white floor marks (an enclosing ring
       and the hull's footprint as a rounded square). */
    buildDisplayFloor();

    /* --- Overhead lamp -------------------------------------------------
       A fixture hanging above the tank, the pool of light it throws on the
       floor, and the cone of light falling from it. */
    function radialGlowTexture(){
      var c = document.createElement('canvas');
      c.width = c.height = 128;
      var g = c.getContext('2d');
      var grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255,240,214,1)');
      grad.addColorStop(0.45, 'rgba(255,230,184,0.5)');
      grad.addColorStop(1, 'rgba(255,224,168,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      var t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    var lampY = 13;
    var lampAngle = 0.40;                       /* half-angle of the beam */

    /* The light itself, pointing straight down. */
    var lamp = new THREE.SpotLight(0xffeed2, 2.6, 0, lampAngle, 0.55, 0);
    lamp.position.set(0, lampY, 0);
    lamp.target.position.set(0, 0, 0);
    _scene.add(lamp);
    _scene.add(lamp.target);

    /* The fixture and its bulb. Transparent so _fadeLamp() can dissolve them
       when the camera rises past the lamp on its way to the top-down view;
       the base opacities it restores are kept in _lampParts below. */
    var fixture = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 0.95, 0.5, 24),
      new THREE.MeshBasicMaterial({ color: 0x191c22, fog: false, transparent: true, opacity: 1 }));
    fixture.position.set(0, lampY + 0.25, 0);
    _scene.add(fixture);
    var bulb = new THREE.Mesh(
      new THREE.CircleGeometry(0.6, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe7b8, fog: false,
        transparent: true, opacity: 0.95, side: THREE.DoubleSide }));
    bulb.rotation.x = Math.PI / 2;              /* face downwards */
    bulb.position.set(0, lampY, 0);
    _scene.add(bulb);

    /* The beam: an open cone from the bulb down to the floor, barely there. */
    var coneH = lampY;
    var coneR = Math.tan(lampAngle) * lampY;
    var coneGeo = new THREE.ConeGeometry(coneR, coneH, 48, 1, true);
    coneGeo.translate(0, -coneH / 2, 0);        /* apex at the bulb, mouth on the floor */
    var beam = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
      color: 0xffe3ac, transparent: true, opacity: 0.10,
      side: THREE.DoubleSide, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false
    }));
    beam.position.set(0, lampY, 0);
    _scene.add(beam);

    /* What the top-down camera would have to look through. The lamp fixture,
       its bulb and the beam cone fade as the camera climbs past them; the
       SpotLight and the pool on the floor stay, so the tank's lighting does
       not change when you tilt. */
    _lampParts = [
      { obj: fixture, op: 1 },
      { obj: bulb,    op: 0.95 },
      { obj: beam,    op: 0.10 }
    ];

    /* The light area on the ground — a soft warm patch under the tank. */
    var pool = new THREE.Mesh(
      new THREE.CircleGeometry(coneR * 1.25, 48),
      new THREE.MeshBasicMaterial({
        map: radialGlowTexture(), transparent: true, opacity: 0.45,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.02;
    _scene.add(pool);
    /* The reflection pass draws the tank only — the fixture, beam and light
       pool would otherwise paint a second lamp under the floor. */
    _floorHidden.push(fixture, bulb, beam, pool);

    /* ---------------------------------------------------------------
       THE PREVIEW IS A REAL TANK.

       This used to load the GLB here and install it by hand. That built a
       LOOKALIKE, and the lookalike was not the same tank:

         * the solved model quaternion went on the model group, while battle
           puts it on _bodyOrient/_turretOrient, nested inside bodyGroup and
           turretGroup;
         * battle SPLITS the model into hull and turret and puts each in its
           own hierarchy, so the turret sits somewhere the flat preview never
           put it;
         * battle centres the model BEFORE it rotates it, this centred it
           after — a different position by the length of the centring offset;
         * battle applies modelRotate, modelFlipY, modelAutoFlip and every
           Tank Editor override (position, rotation, tracks). None of that was
           read here.

       Six ways for the surface under a spray to be somewhere else, and the
       bounding-box remap that used to paper over it could not undo any of
       them. That is the whole of "my sprays move about in battle".

       So the menu stops guessing and builds the tank the way the battle does:
       `new Tank(...)`, the same call js/tank-editor.js makes, with no physics
       world. The preview IS the battle tank, and a stamp saved in its root
       space needs no translation at all — the turntable spins a group ABOVE
       the root, so its angle drops out of the record by itself.
       --------------------------------------------------------------- */
    _tankGroup = new THREE.Group();
    _tankReady = false;
    _usingModel = false;
    _gunBox = null;
    _previewTank = null;
    _scene.add(_tankGroup);

    /* Tank only reaches for a model once Models says the file exists, and the
       catalogue is filled by a probe. On a cold load nobody has probed yet, so
       without this the preview would quietly fall back to the box build and
       show a different tank from the one you drive.

       Only when the catalogue is missing: probe() REPLACES _available wholesale
       rather than merging into it, so re-probing here would throw away the
       game's own results for every other tank.

       The token is captured now, so a menu that was closed while the probe was
       in flight builds nothing at all. */
    var entryToken = _viewerToken;
    var probed = (!def.model || typeof Models === 'undefined' || !Models.probe || Models._available)
      ? Promise.resolve(null)
      : Models.probe([def.model]).catch(function(){ return null; });
    probed.then(function(){
      if(entryToken !== _viewerToken) return;
      buildPreviewTank(def, loading);
    });

    function finishTank(loading){
      _tankReady = true;
      _tankGroup.position.y = 0.15;   /* same float above the floor as before */
      frameCamera();
      updateFloorFootprint();
      computeGunZone();
      restoreStamps();
      /* Style (cosmetics tab): whatever just landed gets the equipped style
         painted on, then the tab re-renders so a "Loading tank..." state
         refreshes into the real controls. */
      if(window.TankStyles){
        TankStyles.setPreviewTank(_currentTank);
        /* applyStyleToPreview, not applyToPreview: the model can land AFTER a
           paint has been clicked, and the try-on has to survive that. */
        applyStyleToPreview().then(function(){
          var st = document.querySelector('#menu-tank .tm-cosmo-tab.active');
          if(st && st.dataset.cosmo === 'style'){
            renderStylesTab(document.getElementById('tm-cosmo-body'));
          }
          if(st && st.dataset.cosmo === 'paint'){
            renderPaintTab(document.getElementById('tm-cosmo-body'));
            highlightPart(_paintPart);
          }
        });
      } else {
        applyPaintsToPreview();
      }
      if(loading) loading.style.display = 'none';
      /* The tab body was rendered before the tank existed — refresh it so the
         "Loading tank..." placeholder becomes the actual place/clear controls. */
      var activeTab = document.querySelector('#menu-tank .tm-cosmo-tab.active');
      if(activeTab && activeTab.dataset.cosmo === 'sprays'){
        renderSpraysTab(document.getElementById('tm-cosmo-body'));
      }
    }

    function buildPreviewTank(def, loading){
      var token = _viewerToken;
      var t = null;
      try{
        /* A COPY of the def, so nothing here can write back into the live
           config object the game itself reads. Tank only ever reads from its
           def, so a shallow copy is enough. */
        var previewDef = Object.assign({}, def);
        /* A preview that keeps playing its firing clip is a preview you
           cannot aim a stamp at, and the rest pose is the one battle sprays
           are authored against. */
        previewDef.playAnims = false;
        /* The viewer owns a WebGL renderer, so this tank is built in GLSL even when
           the battle is running WebGPU — see Tank#_nodeMaterials. */
        /* meshOutlines: the menu viewer is its own little scene and never runs
           the ink post chain, so the thick silhouette has to come from the
           tank's own shell. Without it the preview was the one screen where
           a tank had edge ink but no silhouette around the model. */
        t = new Tank(previewDef, { physicsWorld: null, materials: 'webgl', meshOutlines: true });
      }catch(err){
        console.warn('Menu tank build failed:', err);
        t = null;
      }
      if(!t || !t.root){ if(loading) loading.style.display = 'none'; return; }

      _previewTank = t;
      /* Nameplate, drown bar and view rings are battle HUD, not the tank. */
      if(t._overlayGroup) t._overlayGroup.visible = false;
      t.root.position.set(0, 0, 0);
      _tankGroup.add(t.root);
      _usingModel = !!(t.def && t.def.model && typeof Models !== 'undefined' && Models.hasModel(t.def.model));

      /* Tank builds its box fallback synchronously and swaps in the GLB when
         the model resolves, so the whole preview is only correct — and only
         worth framing or stamping — once that promise is done. */
      var ready = (t._modelReady && typeof t._modelReady.then === 'function')
        ? t._modelReady : Promise.resolve();
      ready.catch(function(){ return null; }).then(function(){
        if(token !== _viewerToken){          /* the menu was closed meanwhile */
          try{ t.dispose(); }catch(e){}
          return;
        }
        finishTank(loading);
      });
    }

    _rotY = 0;
    _velX = 0;
    _autoRotate = false;
    /* Every tank opens on the framing the screen has always used: the old far
       distance, the old three-quarter angle. The freedom is there to use. */
    _zoom = _zoomTarget = _ZOOM_HOME;
    _camPitch = _CAM_PITCH_HOME;

    /* Drag events — on the whole screen, not just the canvas. A press that
       starts on a control is filtered out inside onDragStart(). */
    _dragRoot = document.getElementById('menu-tank') || host;
    _dragRoot.addEventListener('mousedown', onDragStart);
    window.addEventListener('mousemove', onDragMove);
    window.addEventListener('mouseup', onDragEnd);
    _dragRoot.addEventListener('touchstart', onTouchStart, {passive:false});
    window.addEventListener('touchmove', onTouchMove, {passive:false});
    window.addEventListener('touchend', onDragEnd);
    /* Click for spray placement */
    host.addEventListener('click', onClick);
    /* Hover feeds the placement ghost — where the stamp would land and how big
       it would be, before the click is spent. Assigned rather than added, so a
       reopened viewer replaces the handler instead of queueing a second one. */
    host.onmousemove = onHover;
    host.onmouseleave = function(){
      hideGhost();
      /* Leaving the tank puts the highlight back on the part the shelf is
         currently painting, so the screen never sits there unlit. */
      if(paintTabActive()) highlightPart(_paintPart);
    };
    /* The stat column ends where the bottom block begins.

       The bottom block grows and shrinks with the cosmetics panel, and the
       stats column is a fixed overlay, so the two overlapped: the last rows
       sat BEHIND the XP strip and the upgrade buttons with no way to reach
       them. The gap is measured from the real element rather than hard-coded,
       because it changes when the sprays tab expands or a tab body collapses.
       CSS uses the number to cap the column; nothing is hidden, it scrolls. */
    var bottomBlock = document.querySelector('#menu-tank .tm-overlay-bottom');
    var menuRoot = document.getElementById('menu-tank');
    if(bottomBlock && menuRoot && window.ResizeObserver){
      var applyBottomGap = function(){
        var h = Math.round(bottomBlock.getBoundingClientRect().height);
        _bottomH = h;
        menuRoot.style.setProperty('--tm-bottom-h', h + 'px');
      };
      _bottomRO = new ResizeObserver(applyBottomGap);
      _bottomRO.observe(bottomBlock);
      applyBottomGap();
    }
    /* The column scrolls now, so it must always open at the top — a screen
       that remembers being halfway down its own stats reads as broken. */
    var statCol = document.querySelector('#menu-tank .tm-overlay-right');
    if(statCol) statCol.scrollTop = 0;

    /* Zoom events */
    host.addEventListener('wheel', onWheel, {passive:false});
    host.addEventListener('touchstart', onPinchStart, {passive:false});
    window.addEventListener('touchmove', onPinchMove, {passive:false});

    animate();

    /* Resize handler */
    window.addEventListener('resize', onResize);
  }

  function onResize(){
    if(!_renderer || !_camera) return;
    var w = window.innerWidth, h = window.innerHeight;
    _camera.aspect = w/h;
    _camera.updateProjectionMatrix();
    _renderer.setSize(w, h);
    if(_ink && typeof _ink.setSize === 'function'){ try { _ink.setSize(w, h); }catch(e){} }
    _floorMarkMats.forEach(function(m){ m.resolution.set(w, h); });
  }

  /* ── turning the tank ────────────────────────────────────────────────

     Two rules were wrong for a detail screen.

     The tank spun on its own. A model that keeps moving while you are trying
     to read its stats, or aim a sticker at its flank, is noise: the thing you
     are looking at drifts away from you. It now stands still until you turn
     it, and the turn you gave it is kept.

     The turn only worked if the drag STARTED on the hull. That is a hidden
     rule — the screen looks like a turntable, so grabbing any empty part of it
     should behave like one. Drags now start anywhere, except on a control: a
     press that begins on a button, the tab row or the cosmetics panel belongs
     to that control and must never turn the tank under it. */
  var _clickThreshold = 5; // pixels
  var _dragStartX = 0, _dragStartY = 0;
  var _noSprayToastAt = 0;
  var DRAG_BLOCKERS = 'button, input, a, label, .tm-panel, .tm-overlay-top-left, ' +
    '.tm-overlay-right, .tm-bottom-actions, .tm-cosmetics-bar, .tm-spray-card, .tm-cosmo-tab, .tm-spray-tools';

  function dragAllowed(target){
    return !(target && target.closest && target.closest(DRAG_BLOCKERS));
  }
  function onDragStart(e){
    if(!dragAllowed(e.target)) return;
    _dragging = true;
    _lastX = e.clientX;
    _lastY = e.clientY;
    _velX = 0;
    _dragStartX = e.clientX;
    _dragStartY = e.clientY;
  }
  function onTouchStart(e){
    if(e.touches.length !== 1 || !dragAllowed(e.target)) return;
    e.preventDefault();
    _dragging = true;
    _lastX = e.touches[0].clientX;
    _lastY = e.touches[0].clientY;
    _velX = 0;
    _dragStartX = e.touches[0].clientX;
    _dragStartY = e.touches[0].clientY;
  }
  /* HORIZONTAL IS THE TURNTABLE, VERTICAL IS THE ELEVATION.

     The drag used to read X only, so the camera was locked to one elevation
     and the top of the tank could not be seen at all -- on a model whose
     roof, hatch and turret top are half its character. Dragging down now
     climbs toward a straight-down view (the same direction as OrbitControls:
     pull the front of the model toward you and you end up looking at its
     top), dragging up comes back down to hull height. */
  function _dragBy(dx, dy){
    _rotY += dx * 0.008;
    _velX = dx * 0.008;
    _camPitch = Math.max(_CAM_PITCH_MIN, Math.min(_CAM_PITCH_MAX, _camPitch + dy * 0.006));
  }
  function onDragMove(e){ if(!_dragging) return; var dx=e.clientX-_lastX, dy=e.clientY-_lastY; _dragBy(dx, dy); _lastX=e.clientX; _lastY=e.clientY; }
  function onTouchMove(e){ if(!_dragging||e.touches.length!==1) return; e.preventDefault(); var dx=e.touches[0].clientX-_lastX, dy=e.touches[0].clientY-_lastY; _dragBy(dx, dy); _lastX=e.touches[0].clientX; _lastY=e.touches[0].clientY; }
  function onDragEnd(){ _dragging=false; }

  function onClick(e){
    /* PAINT TAB: clicking the tank picks the part to paint. */
    if(paintTabActive() && _previewTank && window.TankPaints){
      if(Math.hypot(e.clientX - _dragStartX, e.clientY - _dragStartY) > _clickThreshold) return;
      var pk = raycastTank(e.clientX, e.clientY);
      if(!pk || pk.refused) return;
      var part = TankPaints.partOfMesh(pk.hit.object, _previewTank);
      if(part !== _paintPart){
        _paintPart = part;
        renderPaintTab(document.getElementById('tm-cosmo-body'));
        highlightPart(part);
        try { Audio.click(); }catch(err){}
      }
      return;
    }
    if(!_placeMode || !_selectedSpray || !_previewTank) return;
    /* A drag is a turn of the turntable, not a stamp. */
    if(Math.hypot(e.clientX - _dragStartX, e.clientY - _dragStartY) > _clickThreshold) return;

    var pick = raycastTank(e.clientX, e.clientY);
    if(!pick) return;
    e.preventDefault();
    if(pick.refused){ toastGun(); return; }
    placeSprayAt(pick.hit);
  }

  /* Say why nothing happened instead of silently ignoring the tap. */
  function toastGun(){
    var now = Date.now();
    if(now - _noSprayToastAt <= 1500) return;
    _noSprayToastAt = now;
    if(window.Menu && Menu.toast) Menu.toast('Sprays can’t be put on the gun');
  }

  /* Zoom: wheel */
  function onWheel(e){
    e.preventDefault();
    /* A tenth of the slider per notch: ten notches from the farthest stop to
       the closest. The distance changes by a constant RATIO each notch (see
       _ZOOM_IN/_ZOOM_OUT), because the range is now four times as long as it
       used to be and a fixed linear step would make the far half feel dead. */
    _zoomTarget += e.deltaY > 0 ? -0.1 : 0.1;
    _zoomTarget = Math.max(0, Math.min(1, _zoomTarget));
  }

  /* Zoom: pinch */
  var _pinching = false, _pinchDist = 0;
  function onPinchStart(e){
    if(e.touches.length === 2){
      e.preventDefault();
      _pinching = true;
      _pinchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    }
  }
  function onPinchMove(e){
    if(!_pinching || e.touches.length !== 2) return;
    e.preventDefault();
    var d = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    var delta = (d - _pinchDist) * 0.005;
    _zoomTarget += delta;
    _zoomTarget = Math.max(0, Math.min(1, _zoomTarget));
    _pinchDist = d;
  }

  /* Camera: ONE distance (set by frameCamera() once the preview tank is known
     — the box build and a real GLB are wildly different sizes) and two angles.

     It used to be two hard-coded POINTS, far and near, and the animation slid
     the camera along the straight line between them. That made the elevation a
     constant: the only two views the screen could ever show were both from the
     same 16-degree three-quarter angle, a little closer or a little farther.

     Now the camera orbits a target at (0, _lookY, 0): _CAM_AZIMUTH is the fixed
     three-quarter yaw the screen has always used, _camPitch is the elevation
     the player drags, and the distance comes from the zoom slider. The opening
     view is identical to the old one. */
  var _baseDist = 17.7;              /* replaces the old far vector's length */
  var _lookY = 0.8;
  var _CAM_AZIMUTH = Math.PI / 4;    /* the 45-degree three-quarter view */
  var _CAM_PITCH_HOME = 0.287;       /* the elevation it has always opened at */
  var _CAM_PITCH_MIN = 0.03;         /* essentially level with the hull */
  var _CAM_PITCH_MAX = 1.536;        /* 88 degrees: straight down at the tank */
  var _camPitch = _CAM_PITCH_HOME;
  /* Lamp parts that can sit between a high camera and the tank. See _fadeLamp. */
  var _lampParts = null;
  /* The tank's own box in turntable-local space, and the guard that stops the
     closest zoom from ending up inside the hull. See _hullClearance. */
  var _tankBox = null;

  /* Fit the camera to whatever the preview tank turned out to be. Tank.boxOf
     skips invisible nodes, so the hidden nameplate and drown bar cannot drag
     the framing, and it walks geometry bounding boxes rather than
     re-measuring every mesh — which is all the old setFromObject over the
     whole group was doing. */
  function frameCamera(){
    if(!_tankGroup || !_previewTank) return;
    var box = Tank.boxOf(_tankGroup, true);
    if(box.isEmpty()) return;
    var r = box.getBoundingSphere(new THREE.Sphere()).radius;
    if(!isFinite(r) || r <= 0) return;
    var halfFov = (36 * Math.PI / 180) / 2;
    var d = Math.max(17.26, r / Math.tan(halfFov) * 0.85);
    /* 1.0247 is the length of the old (0.695, 0.290, 0.695) far vector, so the
       opening framing distance is exactly what it was. */
    _baseDist = d * 1.0247;
    /* Cache the hull box in the turntable's own frame. Measured with the
       turntable rotation temporarily at zero, because Tank.boxOf returns a
       WORLD box and the group's yaw would bake the current angle into it.
       Once per tank; _hullClearance() re-rotates it per frame instead. */
    try {
      var yaw = _tankGroup.rotation.y;
      _tankGroup.rotation.y = 0;
      _tankGroup.updateMatrixWorld(true);
      _tankBox = Tank.boxOf(_tankGroup, true);
      _tankGroup.rotation.y = yaw;
      _tankGroup.updateMatrixWorld(true);
      if(_tankBox.isEmpty()) _tankBox = null;
    } catch(e){ _tankBox = null; }
    if(_usingModel){
      var c = box.getCenter(new THREE.Vector3());
      _lookY = Math.max(0.8, c.y * 0.9);
    }else{
      _lookY = 0.8;
    }
  }

  /* THE GUN ZONE, derived from the same bounds the battle measures.

     On a real model the barrel is baked into the turret mesh, so there is no
     part to flag and no node to ask: the rule is a box — the front third of
     the tank, the central strip, above the hull. Both sides now build it from
     the tank's own paintable bounds through the same function, so a spot the
     menu refuses to stamp is exactly a spot the battle refuses to paint. */
  function computeGunZone(){
    _gunBox = null;
    if(!_previewTank) return;
    var b = TankSprays.localBox(_previewTank);
    if(!b || b.isEmpty()) return;
    _gunBox = TankSprays.gunBox(b);      /* already in root space */
  }
  function inGunZone(worldPoint){
    if(!_gunBox || !_previewTank) return false;
    var p = _previewTank.root.worldToLocal(worldPoint.clone());
    return _gunBox.containsPoint(p);
  }

  /* Distance along the view ray at which it leaves the hull box, or Infinity
     when the ray misses it. Slab method; the origin is the look point, which
     sits inside the hull on every preview tank. */
  function _boxExitT(box, ox, oy, oz, dx, dy, dz){
    var o = [ox, oy, oz], d = [dx, dy, dz];
    var lo = [box.min.x, box.min.y, box.min.z], hi = [box.max.x, box.max.y, box.max.z];
    var tmin = -Infinity, tmax = Infinity;
    for(var i = 0; i < 3; i++){
      if(Math.abs(d[i]) < 1e-6){
        if(o[i] < lo[i] || o[i] > hi[i]) return Infinity;
        continue;
      }
      var t1 = (lo[i] - o[i]) / d[i], t2 = (hi[i] - o[i]) / d[i];
      if(t1 > t2){ var tt = t1; t1 = t2; t2 = tt; }
      if(t1 > tmin) tmin = t1;
      if(t2 < tmax) tmax = t2;
      if(tmin > tmax) return Infinity;
    }
    return tmax;
  }

  /* KEEP THE CAMERA OUT OF THE HULL.

     The closest zoom stop is twice as close as the old one, and the old one was
     never inside the model because the camera only ever travelled along a line
     that started well outside it. A tank is not a sphere: its bounding box is
     ~10 units long and ~6 wide, and the turntable lets it turn so that the long
     axis points at the camera. At full zoom that would put the near plane inside
     the hull, i.e. the view fills with the inside of the turret.

     So the zoom distance is floored at the point where the view ray leaves the
     tank's own box, in the box's frame. The camera still reaches the 2x stop on
     any tank where there is room (a side-on hull usually leaves plenty) and
     simply stops short when the nose is pointed at it. 0.35 units of margin
     keeps the near plane clear of the surface. */
  function _hullClearance(ux, uy, uz){
    if(!_tankBox) return 0;
    /* Rotate the view direction into the turntable's frame rather than rotating
       the box: the group's yaw is the only transform between them. This is the
       INVERSE of THREE's Y rotation (world x = lx·cos + lz·sin, world z =
       -lx·sin + lz·cos), so the signs are the transpose of it -- rotating the
       direction the same way as the tank would test the mirrored angle. */
    var cy = Math.cos(_rotY), sy = Math.sin(_rotY);
    var lx = ux * cy - uz * sy;
    var lz = ux * sy + uz * cy;
    var t = _boxExitT(_tankBox, 0, _lookY, 0, lx, uy, lz);
    if(!isFinite(t) || t <= 0) return 0;
    return t + 0.35;
  }

  /* The lamp hangs at y = 13 directly over the tank, so any camera that climbs
     past it is looking THROUGH it — straight down, the fixture sits in the
     middle of the frame and covers the roof the player tilted up to see. The
     fixture, bulb and beam fade out as the camera passes the fixture; the
     SpotLight itself keeps shining, so the tank is lit exactly the same.
     Faded on height, not pitch, because the zoom range moves the camera's
     height as well — at 2x out, a 40-degree tilt is already above the lamp. */
  function _fadeLamp(){
    if(!_lampParts || !_camera) return;
    var k = 1 - THREE.MathUtils.smoothstep(_camera.position.y, 9.5, 13.0);
    for(var i = 0; i < _lampParts.length; i++){
      var p = _lampParts[i];
      if(!p || !p.obj) continue;
      p.obj.visible = k > 0.02;
      if(p.obj.material) p.obj.material.opacity = p.op * k;
    }
  }

  function animate(){
    _loopId = requestAnimationFrame(animate);
    if(!_renderer||!_scene||!_camera) return;
    /* No idle spin: the turntable only moves when it is turned. Momentum from
       the last drag coasts to a stop. */
    _rotY += _velX;
    _velX *= 0.93;
    if(Math.abs(_velX) < 0.00005) _velX = 0;
    if(_tankGroup) _tankGroup.rotation.y = _rotY;

    /* Smooth zoom interpolation, then a geometric distance out of it. */
    _zoom += (_zoomTarget - _zoom) * 0.08;
    var dist = _baseDist * Math.pow(_ZOOM_OUT, 1 - _zoom) * Math.pow(_ZOOM_IN, _zoom);
    var cp = Math.cos(_camPitch), sp = Math.sin(_camPitch);
    var ux = Math.sin(_CAM_AZIMUTH) * cp, uy = sp, uz = Math.cos(_CAM_AZIMUTH) * cp;
    var clear = _hullClearance(ux, uy, uz);
    if(clear > dist) dist = clear;
    _camera.position.set(ux * dist, _lookY + uy * dist, uz * dist);
    /* Lift the tank up the screen by aiming a little BELOW it. The bottom
       block (actions + cosmetics shelf) owns the lower part of the window, and
       a tank centred on the free area's middle used to sit half behind it.
       Converting a share of the block's height to world units at the current
       orbit distance keeps the lift the same number of PIXELS at every zoom,
       so the tank never drifts down as the player zooms out. */
    var liftPx = Math.min(_bottomH * 0.35, 180);
    var worldPerPx = (2 * dist * Math.tan(36 * Math.PI / 180 / 2)) / Math.max(1, window.innerHeight);
    _camera.lookAt(0, _lookY - liftPx * worldPerPx, 0);
    _fadeLamp();

    /* The battle rewrites the shared outline width from the camera distance
       every frame. The viewer never did, so its hull kept the material's
       default width while battle/garage outlines breathed with the zoom —
       the same tank read with a different line here. Drive it identically. */
    if(_previewTank && typeof _previewTank._applyOutlineScale === 'function'){
      _reflectTmp.set(0, _lookY, 0);
      var camDistO = _camera.position.distanceTo(_reflectTmp);
      var outlineS = Math.min(1.8, Math.max(1.0, 0.4 + camDistO * 0.01));
      _previewTank._applyOutlineScale(1 + (outlineS - 1) * 0.2);
    }

    /* The floor reflects the tank before the frame's ink pass consumes it. */
    renderReflection();

    if(_ink){ try { _ink.render(); } catch(e){ _renderer.render(_scene, _camera); } }
    else { _renderer.render(_scene, _camera); }
  }

  function destroy(){
    _viewerToken++;              /* any model still loading now bails out */
    _viewStyle = null;           /* the try-on never outlives the screen */
    _tankReady = false;
    _usingModel = false;
    _gunBox = null;
    /* FREE THE PREVIEW TANK.
       It is a whole Tank: nameplate canvas, drown-bar canvas, per-tank
       material clones and any geometry batching built. Dropping the group
       and walking away left all of it on the GPU, once per tank opened, for
       the life of the page. Tank.dispose() frees exactly what this tank
       owns and skips the shared model geometry, the shared outline material
       and the shared spray materials — which are all flagged for it. */
    clearPaintHighlight();
    if(_previewTank){
      try{ _previewTank.dispose(); }catch(e){}
      _previewTank = null;
    }
    if(_loopId){ cancelAnimationFrame(_loopId); _loopId=null; }
    if(_ink){ try { if(typeof _ink.dispose === 'function') _ink.dispose(); }catch(e){} _ink = null; }
    /* dispose() alone keeps the WebGL context; browsers only allow about 16. */
    if(_renderer){ _renderer.dispose(); try { _renderer.forceContextLoss(); } catch(e){} _renderer=null; }
    if(_floorGroup){
      _floorGroup.traverse(function(o){
        if(o.geometry) o.geometry.dispose();
        if(o.material){
          if(o.material === _floorMat) return;   /* one material, disposed below */
          o.material.dispose();
        }
      });
      _floorGroup = null;
    }
    if(_floorMat){ _floorMat.dispose(); _floorMat = null; }
    if(_reflectRT){ _reflectRT.dispose(); _reflectRT = null; }
    _reflectCam = null; _reflectTexMatrix = null;
    _floorMarks = []; _floorMarkMats = []; _floorHidden = [];
    _scene=null; _camera=null; _tankGroup=null;
    /* The ghost lived in that scene. Dropping the references (rather than
       reusing them) is what makes the next viewer build a fresh one, in ITS
       scene, instead of pointing a new turntable at a disposed group. */
    _sprayGhost=null; _ghostQuad=null; _ghostFrame=null; _ghostArrow=null;
    _ghostTexFor=null; _ghostOn=false; _lastPointer=null;
    _placeMode=false;
    _placeTool=null; _toolDrag=null;
    var toolRail = document.getElementById('tm-spray-tools');
    if(toolRail) toolRail.remove();
    _dragging=false; _autoRotate=false; _zoom=_ZOOM_HOME; _zoomTarget=_ZOOM_HOME;
    _camPitch=_CAM_PITCH_HOME; _lampParts=null; _tankBox=null; _bottomH=0;
    window.removeEventListener('resize', onResize);
    if(_dragRoot){
      _dragRoot.removeEventListener('mousedown',onDragStart);
      _dragRoot.removeEventListener('touchstart',onTouchStart);
      _dragRoot = null;
    }
    if(_bottomRO){ try{ _bottomRO.disconnect(); }catch(e){} _bottomRO = null; }
    var host = document.getElementById('tm-viewer');
    if(host){
      host.removeEventListener('touchmove',onTouchMove);
      host.removeEventListener('wheel',onWheel);
      host.removeEventListener('touchstart',onPinchStart);
      host.removeEventListener('click',onClick);
      host.onmousemove = null;
      host.onmouseleave = null;
    }
    window.removeEventListener('mousemove',onDragMove);
    window.removeEventListener('mouseup',onDragEnd);
    window.removeEventListener('touchend',onDragEnd);
    window.removeEventListener('touchmove',onPinchMove);
  }

  return {
    show:show, destroy:destroy, getMechanics:getMechanics, MECHANICS:MECHANICS, TANK_MECHANICS:TANK_MECHANICS,
    /* Diagnose: which preview tank is up, which part the paint shelf is aimed
       at, and how many highlight overlays are attached to it. */
    debug: function(){
      return { tank: _previewTank, tankId: _currentTank, part: _paintPart, hlPart: _hlPart, hlCount: _hlUsed.length,
        zoom: _zoom, zoomTarget: _zoomTarget, pitch: _camPitch, baseDist: _baseDist, lookY: _lookY,
        cam: _camera ? { x: _camera.position.x, y: _camera.position.y, z: _camera.position.z } : null,
        hullBox: _tankBox ? { min: _tankBox.min.toArray(), max: _tankBox.max.toArray() } : null };
    },
  };
})();
