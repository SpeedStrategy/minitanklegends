/* ============================================================
   upgrade-tree.js — TANK PROGRESSION 3.0

   ONE CURRENCY: THE GEAR.
   A tank earns XP in battle, the XP line in the tank window fills,
   and CLAIM! turns one completed line into one gear. 25 levels =
   25 gears, and that is every gear a tank can ever earn.

   Each of the four paths is a maze, not a queue: 12 tiers, forks
   where two cards both open the next tier, and side cards that
   hang off the chain and never lead anywhere.  Walking the chain
   straight to the last card costs exactly 20 gears — the 20th
   gear buys the final card — so the five gears left over are the
   only budget the side cards get.

   Side cards are also where the tree differs per hull class:
   heavy-only plates, light-only tracks, medium-only drills.  The
   same card is worth different amounts on a light / medium /
   heavy hull (CLASS_MODS), so two tanks researching "Armour
   plating" do not get the same thing.

   CUSTOM CARDS: a handful of cards are not "+N% to a stat" but a
   small rule that fires in battle (corruption, fracture,
   slipstream, sunder). They are deliberately quiet — every one is
   capped low enough that it decides a duel, never a match.
   They are implemented in tank.js (takeDamage / _tickCorruption).

   window.Progression  — the system (gears, xp, tree, stats)
   window.UpgradeTree  — compat shim: same names game.js and tank.js
                         already call (getRibbons, recordBattle).
   ============================================================ */

window.Progression = (function () {
  'use strict';

  var LS_KEY = 'tankparty_progression_v1';

  /* ---------------------------------------------------------- knobs */
  var KNOBS = {
    XP_PER_MIN: 25,
    XP_KILL: 250,
    XP_HEAL: 2,
    XP_PARTICIPATE: 10,
    MAX_LEVEL: 25,
    GEAR_PER_LEVEL: 1,
    GEAR_CAP: 25,           /* 25 levels x 1 gear — nothing else pays gears */
    PATH_TOTAL_GEARS: 20,   /* a straight walk down one path, final card included */
    GUP_PER_WIN: 1,
    REGEN_DELAY: 10,        /* s without taking damage before regen starts */
    SUPER_CD_FLOOR: 8,      /* never make the super spammable */
    RELOAD_FLOOR: 0.05,
    MAG_RELOAD_FLOOR: 0.3,
    PEN_CAP_PRC: 60,
  };

  /* ------------------------------------------------ class scaling ----
     The same card lands differently on a light, a medium and a heavy
     hull. 1.0 is "as written". A light gets more out of speed and less
     out of armour; a heavy gets the reverse. */
  var CLASS_MODS = {
    light:  { hp: 0.75, defHp: 0.75, armor: 0.85, speed: 1.15, reverse: 1.15, turn: 1.15, turret: 1.15, dmg: 0.90 },
    medium: { hp: 1.00, defHp: 1.00, armor: 1.00, speed: 1.00, reverse: 1.00, turn: 1.00, turret: 1.00, dmg: 1.00 },
    heavy:  { hp: 1.40, defHp: 1.40, armor: 1.25, speed: 0.75, reverse: 0.75, turn: 0.85, turret: 0.85, dmg: 1.10 },
  };
  var CLASS_LABEL = { light: 'LIGHT HULL', medium: 'MEDIUM HULL', heavy: 'HEAVY HULL' };

  /* ------------------------------------------------ card helpers ---- */
  function c(id, name, icon, desc, per, max, extra) {
    var o = { id: id, name: name, icon: icon, desc: desc, per: per || {}, max: max || 1 };
    if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    return o;
  }
  function fork(a, b) { return { fork: [a, b] }; }

  /* ------------------------------------------------- the four paths --
     slots[] is the chain, read top to bottom (vertical) or left to right
     (horizontal). A slot is one card — or a fork, where either card opens
     the next tier. Sum of every slot's max = 20 gears. */
  var PATHS = [
    {
      col: 'health', gx: 1.0, title: 'SURVIVAL PATH',
      slots: [
        c('hp_rivets', 'Riveted plates', 'plate', '+5 max HP', { hp: 5 }, 1),
        c('hp_layers', 'Layered hull', 'plate', '+5 max HP per level', { hp: 5 }, 2),
        c('hp_spall', 'Spall liner', 'armor', 'Take 2% less damage', { armor: 2 }, 1),
        c('hp_repairs', 'Field repairs', 'repair', 'Repair 1% HP/s after 10s out of fire, per level', { regen: 1 }, 2),
        fork(
          c('hp_ricochet', 'Ricochet plating', 'ricochet', '+2° ricochet angle', { rico: 2 }, 1),
          c('hp_tracks', 'Track guards', 'armor', 'Take 2% less damage', { armor: 2 }, 1)
        ),
        c('hp_frame', 'Reinforced frame', 'plate', '+6 max HP per level', { hp: 6 }, 2),
        c('hp_patch', 'Emergency patch', 'repair', 'Each kill repairs 4% HP, per level', { scavenge: 4 }, 2),
        c('hp_laststand', 'Last stand', 'flag', 'Below 35% HP: +5% damage, per level', { lastStand: 5 }, 2),
        fork(
          c('hp_bulwark', 'Bulwark', 'armor', 'Take 2% less damage', { armor: 2 }, 1),
          c('hp_drills', 'Repair drills', 'repair', 'Field repairs heal +0.5% HP/s', { regen: 0.5 }, 1)
        ),
        c('hp_scavenger', 'Scavenger plates', 'scav', 'Each kill repairs 3% HP, per level', { scavenge: 3 }, 2),
        c('hp_ablative', 'Ablative armour', 'armor', 'Take 2% less damage per level', { armor: 2 }, 2),
        c('hp_juggernaut', 'Juggernaut core', 'core', '+10 max HP, +1% HP/s repair and 2% less damage per level', { hp: 10, regen: 1, armor: 2 }, 2),
      ],
      sides: [
        c('side_track_repair', 'Track repair', 'repair', '+6 max HP', { hp: 6 }, 1, { at: 2, dir: 1, classes: ['heavy'] }),
        c('side_corruption', 'Corruption', 'corrupt', 'After a kill your next hit rots the target: 5s, 1% HP/s and 8% slower', { corrupt: 1 }, 1, { at: 5, dir: 1, custom: true }),
        c('side_thick_oil', 'Thick oil', 'armor', 'Take 2% less damage', { armor: 2 }, 1, { at: 7, dir: 1, classes: ['heavy'] }),
        c('side_adrenaline', 'Adrenaline', 'speed', '+1 km/h and +5% hull turn', { speed: 1, turn: 5 }, 1, { at: 10, dir: 1, classes: ['light'] }),
      ],
    },
    {
      col: 'speed', gx: 3.2, title: 'MOBILITY PATH',
      slots: [
        c('sp_tracks', 'Light tracks', 'track', '+1 km/h', { speed: 1 }, 1),
        c('sp_gearbox', 'Gearbox tune', 'gears', '+1 km/h per level', { speed: 1 }, 2),
        c('sp_steering', 'Steering rack', 'turn', '+10% hull turn', { turn: 10 }, 1),
        c('sp_turretdrive', 'Turret drive', 'turret', '+8% turret turn per level', { turret: 8 }, 2),
        fork(
          c('sp_reverse', 'Reverse gear', 'reverse', '+2 km/h reverse speed', { reverse: 2 }, 1),
          c('sp_grip', 'Track grip', 'grip', '+1 km/h and +4% hull turn', { speed: 1, turn: 4 }, 1)
        ),
        c('sp_overdrive', 'Overdrive', 'bolt', 'Each kill: +30% speed for 1.5s, per level', { overdrive: 1.5 }, 2),
        c('sp_turbo', 'Turbo', 'turbo', '+1 km/h per level', { speed: 1 }, 2),
        c('sp_pivot', 'Quick pivot', 'turn', '+8% hull turn per level', { turn: 8 }, 2),
        fork(
          c('sp_supercharger', 'Supercharger', 'charge', '+1 km/h and +4% turret turn', { speed: 1, turret: 4 }, 1),
          c('sp_springs', 'Racing springs', 'spring', '+6% hull turn and +2 km/h reverse', { turn: 6, reverse: 2 }, 1)
        ),
        c('sp_suspension', 'Racing suspension', 'spring', '+6% hull turn per level', { turn: 6 }, 2),
        c('sp_drills', 'Crew drills', 'crew', '+6% hull turn and +6% turret turn per level', { turn: 6, turret: 6 }, 2),
        c('sp_blitz', 'Blitz drive', 'blitz', '+1 km/h and +10% hull turn per level', { speed: 1, turn: 10 }, 2),
      ],
      sides: [
        c('side_feather', 'Featherweight', 'feather', '+1 km/h', { speed: 1 }, 1, { at: 1, dir: 1, classes: ['light'] }),
        c('side_slipstream', 'Slipstream', 'wind', 'At 70%+ of top speed, take 3% less damage', { slip: 3 }, 1, { at: 6, dir: 1, custom: true }),
        c('side_rally', 'Rally drills', 'crew', '+4% hull turn and +4% turret turn', { turn: 4, turret: 4 }, 1, { at: 9, dir: 1, classes: ['medium'] }),
        c('side_fuel', 'Fuel injection', 'fuel', '+1 km/h', { speed: 1 }, 1, { at: 10, dir: 1, classes: ['heavy'] }),
      ],
    },
    {
      col: 'damage', gx: 5.4, title: 'FIREPOWER PATH',
      slots: [
        c('fp_rifled', 'Rifled barrel', 'barrel', '+1 damage', { dmg: 1 }, 1),
        c('fp_powder', 'Powder charge', 'powder', '+1 damage per level', { dmg: 1 }, 2),
        c('fp_sights', 'Gunner sights', 'sights', '-0.04s reload', { fire: 0.04 }, 1),
        c('fp_ap', 'AP shells', 'shell', '+1 damage per level', { dmg: 1 }, 2),
        fork(
          c('fp_longbarrel', 'Long barrel', 'barrel', '+8% shell speed', { shellVel: 8 }, 1),
          c('fp_muzzle', 'Muzzle brake', 'burst', '-0.05s reload', { fire: 0.05 }, 1)
        ),
        c('fp_pen', 'Penetrator', 'pen', '+1% penetration per level', { pen: 1 }, 2),
        c('fp_weakspot', 'Weak spot', 'crit', '+4% chance of a x1.75 hit, per level', { crit: 4 }, 2),
        c('fp_rammer', 'Rammer', 'reload', '-0.04s reload per level', { fire: 0.04 }, 2),
        fork(
          c('fp_leech', 'Leech rounds', 'leech', 'Heal 2% of the damage you deal', { lifesteal: 2 }, 1),
          c('fp_exec', 'Executioner', 'exec', '+6% damage to tanks under 30% HP', { exec: 6 }, 1)
        ),
        c('fp_he', 'High explosive', 'he', '+2 damage per level', { dmg: 2 }, 2),
        c('fp_supercool', 'Super cool', 'cool', '-1.5s super cooldown per level', { superCool: 1.5 }, 2),
        c('fp_annihilator', 'Annihilator', 'skull', '+2 damage and +4% crit chance per level', { dmg: 2, crit: 4 }, 2),
      ],
      sides: [
        c('side_sabot', 'Sabot core', 'pen', '+1% penetration', { pen: 1 }, 1, { at: 2, dir: 1, classes: ['heavy'] }),
        c('side_fracture', 'Fracture', 'fracture', 'Hits on the same hull in a row: +2.5% damage each, up to 3 (4s window)', { fracture: 2.5 }, 1, { at: 6, dir: 1, custom: true }),
        c('side_burstloader', 'Burst loader', 'reload', '-0.04s reload', { fire: 0.04 }, 1, { at: 7, dir: 1, classes: ['light'] }),
        c('side_stabilizer', 'Stabilizer', 'sights', '+4% turret turn and -0.02s reload', { turret: 4, fire: 0.02 }, 1, { at: 10, dir: 1, classes: ['medium'] }),
      ],
    },
    {
      col: 'defense', gx: 7.6, title: 'DEFENSE PATH',
      slots: [
        c('df_plating', 'Armour plating', 'plate', '+6 max HP', { defHp: 6 }, 1),
        c('df_spaced', 'Spaced armour', 'armor', 'Take 2% less damage per level', { armor: 2 }, 2),
        c('df_autorepair', 'Auto-repair', 'repair', 'Repair 1% HP/s after 10s out of fire', { regen: 1 }, 1),
        c('df_bracing', 'Hull bracing', 'frame', '+6 max HP per level', { defHp: 6 }, 2),
        fork(
          c('df_kit', 'Repair kit', 'kit', 'Each kill repairs 3% HP', { medkit: 3 }, 1),
          c('df_bulwark', 'Bulwark', 'wall', 'Take 2% less damage', { armor: 2 }, 1)
        ),
        c('df_sandbags', 'Sandbags', 'sand', 'Take 2% less damage per level', { armor: 2 }, 2),
        c('df_medkit', 'Crew medkit', 'medkit', 'Each kill repairs 2% HP per level', { medkit: 2 }, 2),
        c('df_angle', 'Armour angle', 'ricochet', '+2° ricochet angle per level', { rico: 2 }, 2),
        fork(
          c('df_reactive', 'Reactive plates', 'layers', '+5 max HP', { defHp: 5 }, 1),
          c('df_control', 'Damage control', 'repair', 'Repair +1% HP/s', { regen: 1 }, 1)
        ),
        c('df_spallshield', 'Spall shield', 'shield', 'Take 2% less damage per level', { armor: 2 }, 2),
        c('df_fortress', 'Fortress', 'fort', '+8 max HP per level', { defHp: 8 }, 2),
        c('df_bunker', 'Bunker core', 'bunker', '+12 max HP and 2% less damage per level', { defHp: 12, armor: 2 }, 2),
      ],
      sides: [
        c('side_skirts', 'Heavy skirts', 'plate', 'Take 2% less damage', { armor: 2 }, 1, { at: 2, dir: -1, classes: ['heavy'] }),
        c('side_sloped', 'Sloped hull', 'ricochet', '+1° ricochet angle', { rico: 1 }, 1, { at: 5, dir: -1, classes: ['light'] }),
        c('side_sunder', 'Sunder', 'sunder', 'Your hits mark the target: +2% damage taken from everyone for 3s', { brittle: 2 }, 1, { at: 6, dir: -1, custom: true }),
        c('side_standfast', 'Stand fast', 'stand', '+4 max HP', { defHp: 4 }, 1, { at: 10, dir: -1, classes: ['medium'] }),
      ],
    },
  ];

  var COLS = ['health', 'speed', 'damage', 'defense'];
  var COL_TITLES = {};
  var TREE = {};
  var TIER_IDS = {};

  PATHS.forEach(function (path) {
    COL_TITLES[path.col] = path.title;
    TIER_IDS[path.col] = [];
    var prevIds = null;
    var lastTier = 0;
    path.slots.forEach(function (slot, tier) {
      lastTier = tier;
      var cards = slot.fork || [slot];
      var req;
      if (!prevIds) req = [];
      else {
        req = prevIds.map(function (id) { return { id: id, lvl: TREE[id].max }; });
      }
      var orMode = !!(prevIds && prevIds.length > 1);
      var ids = [];
      cards.forEach(function (card, i) {
        var gx = path.gx + (cards.length > 1 ? (i ? 0.95 : -0.95) : 0);
        TREE[card.id] = {
          name: card.name, icon: card.icon, desc: card.desc,
          col: path.col, gx: gx, gy: tier, tier: tier,
          max: card.max || 1, cost: card.cost || 1,
          req: req, orMode: orMode, per: card.per || {},
          custom: !!card.custom, classes: card.classes || null,
          final: tier === path.slots.length - 1,
        };
        ids.push(card.id);
      });
      TIER_IDS[path.col][tier] = ids;
      prevIds = ids;
    });
    /* SIDE CARDS: hang off a chain card, open nothing, cost spare gears only. */
    (path.sides || []).forEach(function (card) {
      var anchor = TIER_IDS[path.col][card.at] && TIER_IDS[path.col][card.at][0];
      if (!anchor) return;
      TREE[card.id] = {
        name: card.name, icon: card.icon, desc: card.desc,
        col: path.col, gx: path.gx + (card.dir || 1) * 1.05, gy: card.at, tier: card.at,
        max: card.max || 1, cost: card.cost || 1,
        req: [{ id: anchor, lvl: 1 }], orMode: false, per: card.per || {},
        custom: !!card.custom, classes: card.classes || null,
        side: true, final: false,
      };
    });
  });

  /* Tabs kept for the older radios; the tree is the whole screen now. */
  var TABS = [
    { id: 'tree', label: 'UPGRADE TREE', unlock: 0 },
    { id: 'super', label: 'SUPER', unlock: 5 },
    { id: 'gadgets', label: 'GADGETS', unlock: 10 },
    { id: 'gears', label: 'GEARS', unlock: 15 },
    { id: 'styles', label: 'STYLES', unlock: 25 },
  ];

  /* ------------------------------------------------- tank class ----- */
  function tankClass(tankId) {
    try {
      var d = (typeof TANKS !== 'undefined' && TANKS) ? TANKS[tankId] : null;
      var hull = d && d.tankiHull;
      if (hull === 'wasp') return 'light';
      if (hull === 'mammoth') return 'heavy';
      return 'medium';
    } catch (e) { return 'medium'; }
  }

  function nodeVisible(tankId, id) {
    var n = TREE[id];
    if (!n) return false;
    if (!n.classes) return true;
    return n.classes.indexOf(tankClass(tankId)) >= 0;
  }

  /* ------------------------------------------------- persistence */
  function loadState() {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {};
    } catch (e) { return {}; }
  }

  function saveState(s) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch (e) {}
    /* Mirror the currencies into the settings store so the profile screen,
       the auth cloud sync and any future top-bar chip all read one ball. */
    try {
      if (window.Menu && Menu.settings) {
        Menu.settings.tpUp = s.up || 0;
        Menu.settings.tpGup = s.gup || 0;
        if (typeof saveSettings === 'function') saveSettings(Menu.settings);
      }
    } catch (e) {}
  }

  function blank() {
    /* `tech` is the gear wallet. The name is kept so old saves keep their
       gears — a level 12 tank walks into 3.0 with 12 gears, not zero. */
    return { xp: 0, level: 0, tech: 0, nodes: {} };
  }

  function tankState(tankId) {
    var s = loadState();
    s.tanks = s.tanks || {};
    if (!s.tanks[tankId]) s.tanks[tankId] = blank();
    if (typeof s.up !== 'number') s.up = 0;
    if (typeof s.gup !== 'number') s.gup = 0;
    return s;
  }

  /* ------------------------------------------------------- economy */
  function xpNeeded(level) {
    return Math.round(250 + 75 * level);          /* 250 + 75·L */
  }

  function xpProgress(tankId) {
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    var need = xpNeeded(st.level);
    var bank = st.xp;
    var maxed = st.level >= KNOBS.MAX_LEVEL;
    return {
      level: st.level,
      gears: st.tech,
      gearCap: KNOBS.GEAR_CAP,
      earned: Math.min(KNOBS.GEAR_CAP, st.level * KNOBS.GEAR_PER_LEVEL),
      bank: bank,
      need: need,
      pct: Math.max(0, Math.min(100, bank / need * 100)),
      canClaim: !maxed && bank >= need,
      canLevel: !maxed && bank >= need,     /* old name, same rule */
      maxed: maxed,
      currencies: { up: t.up || 0, gup: t.gup || 0 },
    };
  }

  /* The XP line is full: spend it and take one gear. No cash, no upgrade
     points — the gear is the only thing this button touches. */
  function claimLevel(tankId) {
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    if (st.level >= KNOBS.MAX_LEVEL) return { ok: false, why: 'Max level' };
    var need = xpNeeded(st.level);
    if (st.xp < need) return { ok: false, why: 'Need ' + Math.ceil(need - st.xp) + ' more XP' };
    st.xp -= need;                    /* bank carries the surplus */
    st.level += 1;
    st.tech += KNOBS.GEAR_PER_LEVEL;  /* the gear */
    saveState(t);
    if (window.Menu && Menu.toast) Menu.toast('Level ' + st.level + ' — +1 gear');
    return { ok: true, level: st.level, gears: st.tech };
  }

  /* Old name — other files still call buyLevel(). */
  function buyLevel(tankId) { return claimLevel(tankId); }

  /* ------------------------------------------------- tree helpers */
  function nodeBought(tankId, id) {
    var t = tankState(tankId);
    var n = t.tanks[tankId].nodes[id];
    return n || 0;
  }

  function reqSatisfied(tankId, node) {
    if (!node.req || !node.req.length) return { ok: true };
    for (var i = 0; i < node.req.length; i++) {
      var r = node.req[i];
      var got = nodeBought(tankId, r.id) >= r.lvl;
      if (node.orMode && got) return { ok: true };
      if (!node.orMode && !got) {
        return { ok: false, text: TREE[r.id].name + ' ×' + r.lvl };
      }
    }
    return node.orMode
      ? { ok: false, text: node.req.map(function (r) { return TREE[r.id].name + ' ×' + r.lvl; }).join(' OR ') }
      : { ok: true };
  }

  function nodeState(tankId, id) {
    var node = TREE[id];
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    var bought = st.nodes[id] || 0;
    var req = reqSatisfied(tankId, node);
    var visible = nodeVisible(tankId, id);
    return {
      id: id, node: node, bought: bought, max: node.max,
      gears: st.tech,
      maxed: bought >= node.max,
      reqOk: req.ok, reqText: req.text || '',
      affordable: st.tech >= node.cost,
      canBuy: visible && bought < node.max && req.ok && st.tech >= node.cost,
      visible: visible,
      custom: !!node.custom,
      classes: node.classes,
      side: !!node.side,
      final: !!node.final,
      reserved: false,
    };
  }

  function buyNode(tankId, id) {
    var ns = nodeState(tankId, id);
    if (!ns.visible) return { ok: false, why: 'Not for this hull' };
    if (ns.maxed) return { ok: false, why: 'Already maxed' };
    if (!ns.reqOk) return { ok: false, why: 'Requires ' + ns.reqText };
    if (!ns.affordable) return { ok: false, why: 'Not enough gears' };
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    st.tech -= ns.node.cost;
    st.nodes[id] = (st.nodes[id] || 0) + 1;
    saveState(t);
    if (window.Menu && Menu.toast) Menu.toast(ns.node.name + ' → level ' + st.nodes[id]);
    return { ok: true, newLevel: st.nodes[id], gearsLeft: st.tech };
  }

  /* --------------------------------------------- merged battle stats --
     One source of truth for every system that wants upgraded numbers:
     the 3D window stats table, tank.js spawn overrides, the projection
     ricochet pass.  Base tank stats in `base`, totals in `up`. */
  function tankStats(tankId) {
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    var cls = tankClass(tankId);
    var mod = CLASS_MODS[cls] || CLASS_MODS.medium;
    var n = {}, acc = {};
    Object.keys(TREE).forEach(function (id) {
      var lv = st.nodes[id] || 0;
      n[id] = lv;
      if (!lv) return;
      var per = TREE[id].per || {};
      Object.keys(per).forEach(function (k) { acc[k] = (acc[k] || 0) + per[k] * lv; });
    });

    var num = function (k, m) { return (acc[k] || 0) * (m == null ? 1 : m); };
    var hpBonus = Math.round(num('hp', mod.hp) + num('defHp', mod.defHp));
    var dmgBonus = Math.round(num('dmg', mod.dmg));
    var speedBonus = Math.round(num('speed', mod.speed) * 10) / 10;
    var reverseKmh = Math.round(num('reverse', mod.reverse) * 10) / 10;
    var turnMult = 1 + num('turn', mod.turn) / 100;
    var turretMult = 1 + num('turret', mod.turret) / 100;
    var regenPctS = num('regen');
    var regenDelayS = regenPctS > 0 ? KNOBS.REGEN_DELAY : 0;

    return {
      levels: n,
      tankClass: cls,
      classLabel: CLASS_LABEL[cls],
      hpBonus: hpBonus,
      dmgBonus: dmgBonus,
      speedBonus: speedBonus,
      reverseKmh: reverseKmh,
      ricoBonus: Math.round(num('rico') * 10) / 10,
      turnMult: turnMult,
      turretMult: turretMult,
      penPct: Math.min(KNOBS.PEN_CAP_PRC, num('pen')),
      superCoolS: num('superCool'),
      chargeMult: 1 + num('charge') / 100,
      passiveRate: num('passive') / 100,
      fireCdS: num('fire'),
      regenDelayS: regenDelayS,
      regenPctS: regenPctS,
      armorPct: num('armor', mod.armor),
      lastStandPct: num('lastStand'),
      scavengePct: num('scavenge') + num('medkit'),
      overdriveS: num('overdrive'),
      critPct: num('crit'),
      lifestealPct: num('lifesteal'),
      execPct: num('exec'),
      shellVelMult: 1 + num('shellVel') / 100,
      /* custom cards */
      corrupt: num('corrupt') > 0,
      fracturePct: num('fracture'),
      brittlePct: num('brittle'),
      slipPct: num('slip'),
      anyBought: Object.keys(n).some(function (k) { return n[k] > 0; }),
    };
  }

  /* REFUND: every node this tank bought is removed and the gears spent on
     them come back, so the tree can be walked a different way. Levels (and
     the gears already claimed) are kept. */
  function refundTree(tankId) {
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    var back = 0;
    Object.keys(st.nodes || {}).forEach(function (id) {
      var node = TREE[id];
      back += (st.nodes[id] || 0) * (node ? node.cost : 0);
    });
    if (!back) return { ok: false, why: 'Nothing to refund' };
    st.nodes = {};
    st.tech += back;
    saveState(t);
    if (window.Menu && Menu.toast) Menu.toast('Refunded ' + back + ' gears');
    return { ok: true, refunded: back, gears: st.tech };
  }

  /* Clone a tank definition with every bought upgrade baked in. Called
     from tank.js when the tank spawns, so the battle uses the real numbers. */
  function defWithUpgrades(def) {
    if (!def || !def.id) return def;
    var s = tankStats(def.id);
    var vanilla = true;
    Object.keys(s.levels).forEach(function (k) { if (s.levels[k] > 0) vanilla = false; });
    if (vanilla) return def;   /* untouched tanks keep a shared def — zero risk */

    var d = Object.assign({}, def);
    d.hp = def.hp + s.hpBonus;
    d.damage = def.damage + s.dmgBonus;
    d.speed = def.speed + s.speedBonus;
    d.turn = (def.turn || 1.8) * s.turnMult;
    d.turretTurn = (def.turretTurn || 2.4) * s.turretMult;
    if (def.armor) d.armor = {
      front: def.armor.front + s.ricoBonus,
      sides: def.armor.sides + s.ricoBonus,
      back: def.armor.back + s.ricoBonus,
    };
    if (def.magSize) d.magReload = Math.max(KNOBS.MAG_RELOAD_FLOOR, (def.magReload || 3) - s.fireCdS);
    else d.reload = Math.max(KNOBS.RELOAD_FLOOR, (def.reload || 1) - s.fireCdS);
    if (def.shellSpeed && s.shellVelMult !== 1) d.shellSpeed = def.shellSpeed * s.shellVelMult;
    /* The rest ride on the tank instance (super cd, passive charge,
       penetration), because they read engine CONFIG times at spawn. */
    return d;
  }

  /* -------------------------------------------- battle XP book-keeping --
     Called once per battle end with the whole local tank stat sheet. */
  var lastAward = null;

  function recordBattle(o) {
    o = o || {};
    var tankId = o.tankId || (window.Menu && Menu.settings ? Menu.settings.selectedTank : null);
    if (!tankId) return null;
    var t = tankState(tankId);
    var st = t.tanks[tankId];
    var kills = o.kills || 0;
    var damage = Math.round(o.damage || 0);
    var heals = Math.round(o.heals || 0);
    var minutes = Math.max(0, Math.floor(o.minutes || 0));
    var won = !!o.won;

    var xp = damage * 1 + kills * KNOBS.XP_KILL + heals * KNOBS.XP_HEAL
      + minutes * KNOBS.XP_PER_MIN + KNOBS.XP_PARTICIPATE;
    st.xp += xp;

    var gup = won ? KNOBS.GUP_PER_WIN : 0;
    t.gup = (t.gup || 0) + gup;
    saveState(t);

    var box = null;
    if (won && typeof grantWinBox === 'function') {
      try { box = grantWinBox(); } catch (e) { box = null; }
    }

    var ready = st.xp >= xpNeeded(st.level) && st.level < KNOBS.MAX_LEVEL;
    lastAward = { tankId: tankId, xp: xp, gup: gup, box: box, level: st.level, ready: ready, won: won };
    return lastAward;
  }

  function getLastAward() { return lastAward; }

  /* Upgrade points still arrive from boxes and the store's BANK trade; they
     are a separate (older) track and no longer buy cards. */
  function addUp(n) {
    n = Math.max(0, Math.round(n || 0));
    if (!n) return 0;
    var t = loadState();
    t.up = (t.up || 0) + n;
    saveState(t);
    return t.up;
  }

  function getUp() { return loadState().up || 0; }

  /* ------------------------------------------------ UpgradeTree shim -- */
  var RIBBON_LEVELS = [10, 18, 25];

  function getRibbons(tankId) {
    var st = tankState(tankId).tanks[tankId];
    var lvl = st ? (st.level || 0) : 0;
    var n = 0;
    RIBBON_LEVELS.forEach(function (l) { if (lvl >= l) n++; });
    return n;
  }

  window.UpgradeTree = {
    getXP: function (tankId) { return tankState(tankId).tanks[tankId].xp; },
    getRibbons: getRibbons,
    recordBattle: recordBattle,
    getTotalXP: function () { return 0; },
    getMilestones: function () { return []; },
    showMenu: function () {},
    destroyMenu: function () {},
  };

  return {
    KNOBS: KNOBS, TREE: TREE, COLS: COLS, COL_TITLES: COL_TITLES, TABS: TABS,
    CLASS_MODS: CLASS_MODS, tankClass: tankClass, nodeVisible: nodeVisible,
    tankState: tankState,
    xpNeeded: xpNeeded, xpProgress: xpProgress,
    claimLevel: claimLevel, buyLevel: buyLevel,
    nodeState: nodeState, nodeBought: nodeBought, buyNode: buyNode, refundTree: refundTree,
    tankStats: tankStats, defWithUpgrades: defWithUpgrades,
    recordBattle: recordBattle, getLastAward: getLastAward,
    addUp: addUp, getUp: getUp,
    getRibbons: getRibbons,
    LS_KEY: LS_KEY,
  };
})();
