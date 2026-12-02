/* ============================================================
   hud-layout.js — MOVE THE BATTLE BUTTONS WHERE YOU WANT THEM

   Settings > Controls > HUD LAYOUT opens a "live battlefield" editor: the
   real battle HUD is laid on a picture of a real battlefield and every widget
   in it can be dragged and scaled. What you arrange there is what the battle
   uses from then on, on this device.

   WHY THE REAL ELEMENTS AND NOT COPIES
   ------------------------------------
   The editor does not draw its own button mock-ups. It shows the elements the
   battle itself uses (#minimap-btn, #super-wrap, ...) by putting #hud on top of
   the backdrop and hiding everything else in it. That is why the editor can
   never drift from the battle: there is only one set of buttons. Their
   positions at open time are the battle's own CSS positions, on THIS device
   (the phone rules and the desktop rules are different), and those become the
   "original layout" the RESET button restores.

   WHAT A SAVED LAYOUT IS
   ----------------------
   settings.hudLayout = {
     v: 1,
     on: true,
     items: { minimap: {x, y, s}, ... }   // x/y = element CENTRE as a fraction
   }                                      // of the viewport, s = scale
   With on:false (or no saved items) the elements keep their CSS layout, which
   is the responsive one phone/desktop users already had.

   Sizes are clamped (SCALE_MIN..SCALE_MAX) so a button can be made bigger or
   smaller without becoming unusable or eating the screen.

   NO STACKING
   -----------
   Two widgets may never share pixels. While dragging, a candidate position is
   committed only if its rectangle clears every other widget by GAP px, and a
   scale change is refused the same way. The same check runs once more when a
   layout is applied in a battle (a layout saved on a phone is re-fitted on a
   desktop), where a colliding widget is pushed away from the screen centre
   instead of being dropped.

   This file owns its own DOM (the backdrop, the toolbar), so nothing has to be
   authored in index.html for the editor to exist.
   ============================================================ */
(function () {
  'use strict';

  var ITEMS = [
    { key: 'minimap', sel: '#minimap-btn',    name: 'Map' },
    { key: 'menu',    sel: '#menu-btn',       name: 'Menu' },
    { key: 'speed',   sel: '#speed-readout',  name: 'Speed' },
    { key: 'hp',      sel: '#hp-wrap',        name: 'Health' },
    { key: 'score',   sel: '#score-strip',    name: 'Score' },
    { key: 'cash',    sel: '#cash-indicator', name: 'Cash' },
    { key: 'super',   sel: '#super-wrap',     name: 'Super' },
    { key: 'gear',    sel: '#gear-wrap',      name: 'Gear' }
  ];
  var KEYS = ITEMS.map(function (i) { return i.key; });
  var SCALE_MIN = 0.7;
  var SCALE_MAX = 1.4;
  var GAP = 4;                 /* px of clear space between two widgets */

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  var HudLayout = {
    ITEMS: ITEMS,
    SCALE_MIN: SCALE_MIN,
    SCALE_MAX: SCALE_MAX,

    _open: false,
    _els: null,
    _work: null,        /* key -> {x, y, s} in fractions, edited live */
    _defaults: null,    /* measured on open, this device's original layout */
    _sel: null,
    _drag: null,
    _hiddenByUs: null,
    _bar: null,
    _bg: null,
    _blocker: null,

    /* ---------- reading a layout off a settings object ---------- */
    _clean: function (raw) {
      var out = { v: 1, on: false, items: {} };
      if (!raw || typeof raw !== 'object') return out;
      out.on = !!raw.on;
      var items = raw.items && typeof raw.items === 'object' ? raw.items : {};
      for (var i = 0; i < KEYS.length; i++) {
        var k = KEYS[i], it = items[k];
        if (!it || typeof it !== 'object') continue;
        if (!isNum(it.x) || !isNum(it.y)) continue;
        out.items[k] = {
          x: clamp(it.x, 0, 1),
          y: clamp(it.y, 0, 1),
          s: clamp(isNum(it.s) ? it.s : 1, SCALE_MIN, SCALE_MAX)
        };
      }
      if (!Object.keys(out.items).length) out.on = false;
      return out;
    },

    /* THE HUD IS display:none UNTIL A BATTLE STARTS.

       Two consequences, both handled here:
         - the first apply() measures 0x0 boxes, so it only writes the stored
           positions (see the guards in apply/_shove);
         - a battle can start without applySettings() being called at all (the
           programmatic start paths skip the menu that would call it), so the
           layout is re-applied every time #hud is shown.
       One observer for the page, created when the HUD exists. */
    _watch: function () {
      if (this._hudObs || !window.MutationObserver) return;
      var hud = document.getElementById('hud');
      if (!hud) return;
      this._hudObs = new MutationObserver(function () {
        if (hud.classList.contains('hidden')) return;
        var s = HudLayout._lastSettings || (window.Menu && Menu.settings);
        if (!s) { try { s = loadSettings(); } catch (e) { return; } }
        try { HudLayout.apply(s); } catch (e) {}
      });
      this._hudObs.observe(hud, { attributes: true, attributeFilter: ['class'] });
      if (!hud.classList.contains('hidden')) this.apply(this._lastSettings || (window.Menu && Menu.settings));
    },

    layoutOf: function (settings) {
      return this._clean(settings && settings.hudLayout);
    },

    isCustom: function (settings) {
      var l = this.layoutOf(settings);
      return !!(l.on && Object.keys(l.items).length);
    },

    describe: function (settings) {
      var l = this.layoutOf(settings);
      var n = Object.keys(l.items).length;
      if (!l.on || !n) return 'Original layout';
      return 'Custom layout: ' + n + (n === 1 ? ' button' : ' buttons') + ' placed';
    },

    /* ---------- writing one element's position ---------- */
    /* left/top in px, centred, with the saved scale. `!important` is required:
       the phone rules for #super-wrap / #gear-wrap set left/right/bottom with
       `!important` too, and an inline !important is the only thing that beats
       them. */
    _place: function (el, px, py, s) {
      el.style.setProperty('left', px + 'px', 'important');
      el.style.setProperty('top', py + 'px', 'important');
      el.style.setProperty('right', 'auto', 'important');
      el.style.setProperty('bottom', 'auto', 'important');
      el.style.setProperty('margin', '0', 'important');
      el.style.setProperty('transform-origin', 'center center', 'important');
      el.style.setProperty('transform', 'translate(-50%, -50%) scale(' + s.toFixed(3) + ')', 'important');
    },

    _clear: function (el) {
      ['left', 'top', 'right', 'bottom', 'margin', 'transform', 'transform-origin'].forEach(function (p) {
        el.style.removeProperty(p);
      });
    },

    _rectOf: function (el) {
      var r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
    },

    _overlaps: function (a, b) {
      return !(a.r + GAP <= b.l || b.r + GAP <= a.l || a.b + GAP <= b.t || b.b + GAP <= a.t);
    },

    /* Place, pull fully back on screen, then report whether it is legal.
       Every move in the editor goes through here: a widget can be dragged into
       a corner or scaled up until it pokes past the edge, and neither is a
       layout the battle could use. */
    _placeFit: function (key, el, px, py, s, W, H) {
      this._place(el, px, py, s);
      var r = this._rectOf(el), dx = 0, dy = 0;
      if (r.l < 2) dx = 2 - r.l;
      else if (r.r > W - 2) dx = (W - 2) - r.r;
      if (r.t < 2) dy = 2 - r.t;
      else if (r.b > H - 2) dy = (H - 2) - r.b;
      if (dx || dy) { px += dx; py += dy; this._place(el, px, py, s); }
      return { px: px, py: py, ok: this._clearOfOthers(key, el) };
    },

    /* Is `el` clear of every element in `others`? */
    _clearAgainst: function (el, others) {
      var r = this._rectOf(el);
      /* A hidden HUD measures 0x0. "Clear" is the honest answer then: nothing
         can be seen to collide, and the real fit happens when it is shown (see
         the visibility watch in apply()). */
      if (r.w < 2 || r.h < 2) return true;
      for (var i = 0; i < others.length; i++) {
        var o = others[i];
        if (o === el) continue;
        var or = this._rectOf(o);
        if (or.w < 2 || or.h < 2) continue;
        if (this._overlaps(r, or)) return false;
      }
      return true;
    },

    /* Place a widget, keep it fully on screen, and if it lands on another one
       walk it out: up, down, left, right, with a growing step, from the same
       starting point each time. A widget pinned to the bottom edge cannot be
       freed by pushing it further down (it just clamps back), which is exactly
       the case one fixed direction missed. Returns the committed centre. */
    _shove: function (el, px, py, s, W, H, others) {
      var self = this;
      /* No box = the widget is display:none right now (Super and Gear only
         exist for some tanks). Moving it would place a zero-size element by
         its centre, which reads as (0,0) and parks it in the corner: leave it
         where it was asked to go and let a later apply() fit it. */
      var probe = this._rectOf(el);
      if (probe.w < 2 || probe.h < 2) {
        this._place(el, px, py, s);
        return { x: px, y: py };
      }
      var put = function (x, y) {
        self._place(el, x, y, s);
        var r = self._rectOf(el), dx = 0, dy = 0;
        if (r.w < 2 || r.h < 2) return { x: x, y: y };   /* not laid out yet */
        if (r.l < 2) dx = 2 - r.l;
        else if (r.r > W - 2) dx = (W - 2) - r.r;
        if (r.t < 2) dy = 2 - r.t;
        else if (r.b > H - 2) dy = (H - 2) - r.b;
        if (dx || dy) { x += dx; y += dy; self._place(el, x, y, s); }
        return { x: x, y: y };
      };
      var base = put(px, py);
      if (self._clearAgainst(el, others)) return base;
      /* 1. small steps along one axis - the common case: two neighbours an inch
            apart. Cheap, and it keeps the widget's own row/column. */
      var dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
      for (var t = 0; t < 32; t++) {
        var d = dirs[Math.floor(t / 2) % 4];
        var step = 9 * (1 + Math.floor(t / 8));
        var cur = put(base.x + d[0] * step, base.y + d[1] * step);
        if (self._clearAgainst(el, others)) return cur;
      }
      /* 2. a whole-screen sweep, nearest first. This is what untangles a whole
            pile (a layout saved on a phone landing on a desktop, or an item
            scaled up among its neighbours): axis-walking alone has no slot to
            find when everything is on top of everything. */
      var sweep = [];
      for (var gy = 18; gy <= H - 18; gy += 26) {
        for (var gx = 18; gx <= W - 18; gx += 26) {
          var ddx = gx - base.x, ddy = gy - base.y;
          sweep.push({ x: gx, y: gy, d: ddx * ddx + ddy * ddy });
        }
      }
      sweep.sort(function (a, b) { return a.d - b.d; });
      for (var s2 = 0; s2 < sweep.length; s2++) {
        var pos = put(sweep[s2].x, sweep[s2].y);
        if (self._clearAgainst(el, others)) return pos;
      }
      return put(px, py);
    },

    /* A layout saved on another screen size (or an item scaled up until it
       collides) is separated here instead of being refused: each widget in
       turn is walked clear of the ones already placed. The editor therefore
       always STARTS legal, so nothing has to be untangled by hand first. */
    _resolveAll: function () {
      var W = window.innerWidth || 1, H = window.innerHeight || 1;
      var self = this;
      var placed = self._bar ? [self._bar] : [];
      KEYS.forEach(function (k) {
        var el = self._els[k], w = self._work[k];
        if (!el || !w) return;
        var pos = self._shove(el, w.x * W, w.y * H, w.s, W, H, placed);
        w.x = pos.x / W; w.y = pos.y / H;
        placed.push(el);
      });
    },

    /* Is `el` at its current position clear of every other widget? */
    _clearOfOthers: function (key, el) {
      var others = [];
      for (var i = 0; i < KEYS.length; i++) {
        var k = KEYS[i];
        if (k === key) continue;
        if (this._els[k]) others.push(this._els[k]);
      }
      /* The toolbar is an obstacle too: on a narrow window it can sit over the
         bottom row, and a button underneath it cannot be grabbed. On a phone
         the battle widgets are 200px above the bottom edge (they ride over the
         sticks), so the bar covers nothing there. */
      if (this._bar) others.push(this._bar);
      return this._clearAgainst(el, others);
    },

    /* ---------- the battle ---------- */
    apply: function (settings) {
      var self = this;
      this._lastSettings = settings;
      this._watch();
      var W = window.innerWidth || 1;
      var H = window.innerHeight || 1;
      var layout = this.layoutOf(settings);
      var placed = [];

      ITEMS.forEach(function (it) {
        var el = document.querySelector(it.sel);
        if (!el) return;
        if (self._open) return;                 /* the editor owns the DOM */
        self._clear(el);
        if (!layout.on || !layout.items[it.key]) return;
        var d = layout.items[it.key];
        var px = d.x * W, py = d.y * H;
        self._place(el, px, py, d.s);
        /* Fully on screen: a bigger widget (or a smaller window) must not leave
           half a button past the edge where it cannot be tapped. */
        var r0 = self._rectOf(el), dx = 0, dy = 0;
        /* Only a laid-out element has a box to fit: while #hud is hidden every
           rect is 0x0, and clamping against that would drag every widget to
           the top-left corner. */
        if (r0.w >= 2 && r0.h >= 2) {
          if (r0.l < 2) dx = 2 - r0.l;
          else if (r0.r > W - 2) dx = (W - 2) - r0.r;
          if (r0.t < 2) dy = 2 - r0.t;
          else if (r0.b > H - 2) dy = (H - 2) - r0.b;
          if (dx || dy) self._place(el, px + dx, py + dy, d.s);
        }
        placed.push({ el: el, key: it.key, s: d.s });
      });

      /* A layout saved on another screen size can land two widgets on top of
         each other. Push the later one away from the centre until it is clear;
         the widget itself and its scale are never dropped. */
      if (placed.length > 1) {
        for (var i = 1; i < placed.length; i++) {
          var p = placed[i];
          var r1 = self._rectOf(p.el);
          if (r1.w < 2 || r1.h < 2) continue;   /* hidden right now (see _shove) */
          self._shove(p.el, r1.l + r1.w / 2, r1.t + r1.h / 2, p.s, W, H,
            placed.slice(0, i).map(function (q) { return q.el; }));
        }
      }
    },

    /* Settings > Controls > RESET LAYOUT (and the editor's own RESET). */
    resetSaved: function (silent) {
      try {
        var s = (window.Menu && Menu.settings) ? Menu.settings : loadSettings();
        s.hudLayout = { v: 1, on: false, items: {} };
        saveSettings(s);
        if (window.Menu) Menu.settings = s;
        if (window.Game && window.Menu && Menu.game && Menu.game.applySettings) Menu.game.applySettings(s);
        else this.apply(s);
        if (window.Menu && Menu._renderHudLayoutCard) Menu._renderHudLayoutCard();
        if (!silent && window.Menu && Menu.toast) Menu.toast('HUD layout restored');
      } catch (e) {}
    },

    /* ---------- the editor ---------- */
    open: function () {
      if (this._open) return;
      if (typeof document === 'undefined') return;
      this._open = true;
      this._els = {};
      this._hiddenByUs = [];
      this._sel = null;

      var self = this;
      ITEMS.forEach(function (it) {
        var el = document.querySelector(it.sel);
        if (!el) return;
        self._els[it.key] = el;
        /* A widget the current tank does not use (gear) is hidden in battle,
           but it still needs a place: show it here. */
        if (el.classList.contains('hidden')) {
          el.classList.add('hidden');
          self._hiddenByUs.push(el);
        }
      });

      /* 1. The backdrop + toolbar. */
      this._bg = document.createElement('div');
      this._bg.id = 'hud-editor-bg';

      var bar = document.createElement('div');
      bar.id = 'hud-editor-bar';
      bar.innerHTML =
        '<div class="hud-ed-row">' +
          '<span class="hud-ed-title">HUD LAYOUT</span>' +
          '<span class="hud-ed-picked" id="hud-ed-picked">Tap a button</span>' +
        '</div>' +
        '<div class="hud-ed-row hud-ed-row2">' +
          '<label class="hud-ed-scale"><span>SIZE</span>' +
            '<input type="range" id="hud-ed-range" min="' + Math.round(SCALE_MIN * 100) + '" max="' + Math.round(SCALE_MAX * 100) + '" step="2" value="100">' +
            '<b id="hud-ed-scale-val">100%</b></label>' +
          '<button class="hud-ed-btn hud-ed-reset" id="hud-ed-reset" type="button">RESET</button>' +
          '<button class="hud-ed-btn hud-ed-save" id="hud-ed-save" type="button">SAVE</button>' +
          '<button class="hud-ed-btn hud-ed-exit" id="hud-ed-exit" type="button">EXIT</button>' +
        '</div>' +
        '<div class="hud-ed-hint">Drag any button. Buttons can never overlap.</div>';
      this._bar = bar;
      document.body.appendChild(this._bg);
      document.body.appendChild(bar);

      /* 2. Measure the battle's own layout ON THIS DEVICE: this is what RESET
            goes back to, and where an unmoved widget starts. */
      var hud = document.getElementById('hud');
      var W = window.innerWidth || 1, H = window.innerHeight || 1;
      this._defaults = {};
      ITEMS.forEach(function (it) {
        var el = self._els[it.key];
        if (!el) return;
        self._clear(el);
      });
      hud.classList.remove('hidden');
      hud.classList.add('hud-editing');
      document.body.classList.add('hud-editing');
      ITEMS.forEach(function (it) {
        var el = self._els[it.key];
        if (!el) return;
        el.classList.remove('hidden');
        el.style.setProperty('opacity', '1', 'important');
        el.classList.add('hud-ed-item');
        var r = self._rectOf(el);
        self._defaults[it.key] = {
          x: (r.l + r.w / 2) / W,
          y: (r.t + r.h / 2) / H,
          s: 1
        };
      });
      /* The settings screen steps aside; the battlefield is the screen now. */
      var sSettings = document.getElementById('menu-settings');
      if (sSettings && !sSettings.classList.contains('hidden')) {
        sSettings.classList.add('hidden');
        this._hidSettings = true;
      }

      /* 3. Start from the saved layout, or from the measured one. */
      var live = this.layoutOf(window.Menu && Menu.settings ? Menu.settings : loadSettings());
      this._work = {};
      ITEMS.forEach(function (it) {
        if (!self._els[it.key]) return;
        self._work[it.key] = live.on && live.items[it.key]
          ? { x: live.items[it.key].x, y: live.items[it.key].y, s: live.items[it.key].s }
          : { x: self._defaults[it.key].x, y: self._defaults[it.key].y, s: 1 };
      });
      this._paint();
      this._resolveAll();     /* a phone-sized window never opens with a pile */
      this._updateSelUI();

      /* 4. Wiring. Everything on the backdrop is captured so a tap on the
            battle's own MENU button cannot open the pause menu mid-edit. */
      this._blocker = function (e) {
        if (!self._open) return;
        var hit = e.target && e.target.closest ? e.target.closest('.hud-ed-item') : null;
        if (!hit) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'pointerdown') self._beginDrag(hit, e);
      };
      document.addEventListener('pointerdown', this._blocker, true);
      document.addEventListener('click', this._blocker, true);
      document.addEventListener('touchstart', this._blocker, { capture: true, passive: false });

      this._onMove = function (e) { self._dragMove(e); };
      this._onUp = function (e) { self._dragEnd(e); };
      document.addEventListener('pointermove', this._onMove, true);
      document.addEventListener('pointerup', this._onUp, true);
      document.addEventListener('pointercancel', this._onUp, true);

      this._onKey = function (e) {
        if (!self._open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          self.close(false);
        }
      };
      document.addEventListener('keydown', this._onKey, true);

      bar.querySelector('#hud-ed-range').addEventListener('input', function (e) {
        self._applyScale(parseInt(e.target.value, 10) / 100);
      });
      bar.querySelector('#hud-ed-save').addEventListener('click', function () { self.close(true); });
      bar.querySelector('#hud-ed-exit').addEventListener('click', function () { self.close(false); });
      bar.querySelector('#hud-ed-reset').addEventListener('click', function () {
        self._work = {};
        ITEMS.forEach(function (it) {
          if (!self._els[it.key]) return;
          self._work[it.key] = {
            x: self._defaults[it.key].x,
            y: self._defaults[it.key].y,
            s: 1
          };
        });
        /* The measured defaults are the battle's own CSS positions; on a
           narrow window one of them can sit half past the edge (the desktop
           rules are what is in force there), so the shown "original" is
           fitted too, and becomes the baseline the save compares against -
           RESET must not turn into a custom layout just because a button was
           nudged back on screen. */
        self._resolveAll();
        KEYS.forEach(function (k) {
          if (self._work[k]) self._defaults[k] = { x: self._work[k].x, y: self._work[k].y, s: 1 };
        });
        self._paint();
        self._updateSelUI();
        if (window.Menu && Menu.toast) Menu.toast('Back to the original layout. SAVE to keep it.');
      });

      var hudEl = document.getElementById('hud');
      if (hudEl) hudEl.setAttribute('aria-hidden', 'false');
    },

    close: function (save) {
      if (!this._open) return;
      var self = this;
      this._open = false;

      if (save) {
        var out = { v: 1, on: true, items: {} };
        var moved = false;
        ITEMS.forEach(function (it) {
          var w = self._work && self._work[it.key];
          var d = self._defaults && self._defaults[it.key];
          if (!w || !d) return;
          out.items[it.key] = { x: +w.x.toFixed(4), y: +w.y.toFixed(4), s: +w.s.toFixed(3) };
          if (Math.abs(w.x - d.x) > 0.002 || Math.abs(w.y - d.y) > 0.002 || Math.abs(w.s - 1) > 0.01) moved = true;
        });
        out.on = moved && Object.keys(out.items).length > 0;
        if (!out.on) out.items = {};
        try {
          var s = (window.Menu && Menu.settings) ? Menu.settings : loadSettings();
          s.hudLayout = out;
          saveSettings(s);
          if (window.Menu) Menu.settings = s;
        } catch (e) {}
      }

      /* Put the HUD back exactly as the battle expects it. */
      var hud = document.getElementById('hud');
      ITEMS.forEach(function (it) {
        var el = self._els && self._els[it.key];
        if (!el) return;
        self._clear(el);
        el.style.removeProperty('opacity');
        el.classList.remove('hud-ed-item');
        el.classList.remove('hud-ed-sel');
      });
      if (hud) {
        hud.classList.remove('hud-editing');
        hud.classList.add('hidden');
        hud.setAttribute('aria-hidden', 'true');
      }
      document.body.classList.remove('hud-editing');
      if (this._hiddenByUs) {
        this._hiddenByUs.forEach(function (el) { el.classList.add('hidden'); });
        this._hiddenByUs = null;
      }
      if (this._bg && this._bg.parentNode) this._bg.parentNode.removeChild(this._bg);
      if (this._bar && this._bar.parentNode) this._bar.parentNode.removeChild(this._bar);
      this._bg = this._bar = null;

      document.removeEventListener('pointerdown', this._blocker, true);
      document.removeEventListener('click', this._blocker, true);
      document.removeEventListener('touchstart', this._blocker, true);
      document.removeEventListener('pointermove', this._onMove, true);
      document.removeEventListener('pointerup', this._onUp, true);
      document.removeEventListener('pointercancel', this._onUp, true);
      document.removeEventListener('keydown', this._onKey, true);
      this._blocker = this._onMove = this._onUp = this._onKey = null;
      this._drag = null;

      if (this._hidSettings) {
        /* The editor was opened FROM Settings and it covered the whole screen,
           so there is nowhere else the player can be: putting the screen back
           is exactly right, and it keeps the panel's scroll position. */
        var sSettings = document.getElementById('menu-settings');
        if (sSettings) sSettings.classList.remove('hidden');
        this._hidSettings = false;
      }

      var live = (window.Menu && Menu.settings) ? Menu.settings : loadSettings();
      if (window.Menu && Menu.game && Menu.game.applySettings) Menu.game.applySettings(live);
      else this.apply(live);
      if (window.Menu && Menu._renderHudLayoutCard) Menu._renderHudLayoutCard();
      if (save && window.Menu && Menu.toast) Menu.toast('HUD layout saved');
    },

    /* Repaint every widget from _work. */
    _paint: function () {
      var self = this;
      var W = window.innerWidth || 1, H = window.innerHeight || 1;
      ITEMS.forEach(function (it) {
        var el = self._els[it.key];
        var w = self._work[it.key];
        if (!el || !w) return;
        self._place(el, w.x * W, w.y * H, w.s);
      });
    },

    _beginDrag: function (el, e) {
      var key = null;
      for (var i = 0; i < KEYS.length; i++) {
        if (this._els[KEYS[i]] === el || (this._els[KEYS[i]] && this._els[KEYS[i]].contains(el))) { key = KEYS[i]; break; }
      }
      if (!key) return;
      this._select(key);
      var r = this._rectOf(this._els[key]);
      var W = window.innerWidth || 1, H = window.innerHeight || 1;
      this._drag = {
        key: key,
        startX: e.clientX, startY: e.clientY,
        cx: r.l + r.w / 2, cy: r.t + r.h / 2,
        W: W, H: H,
        last: { x: this._work[key].x, y: this._work[key].y }
      };
      try { this._els[key].setPointerCapture && this._els[key].setPointerCapture(e.pointerId); } catch (err) {}
      this._els[key].classList.add('hud-ed-drag');
    },

    _dragMove: function (e) {
      var d = this._drag;
      if (!d) return;
      e.preventDefault();
      var el = this._els[d.key];
      var w = this._work[d.key];
      var nx = d.cx + (e.clientX - d.startX);
      var ny = d.cy + (e.clientY - d.startY);
      var fit = this._placeFit(d.key, el, nx, ny, w.s, d.W, d.H);
      if (fit.ok) {
        w.x = fit.px / d.W; w.y = fit.py / d.H;
        d.last.x = fit.px / d.W; d.last.y = fit.py / d.H;
      } else {
        /* Refused: snap back to the last legal spot. This is what stops five
           buttons being piled on one hitbox. */
        this._place(el, d.last.x * d.W, d.last.y * d.H, w.s);
      }
    },

    _dragEnd: function () {
      if (!this._drag) return;
      var el = this._els[this._drag.key];
      if (el) {
        el.classList.remove('hud-ed-drag');
        try { el.releasePointerCapture && this._drag.pointerId && el.releasePointerCapture(this._drag.pointerId); } catch (err) {}
      }
      this._drag = null;
    },

    _applyScale: function (s) {
      if (!this._sel) return;
      var key = this._sel;
      var el = this._els[key];
      var w = this._work[key];
      var before = w.s;
      var W = window.innerWidth || 1, H = window.innerHeight || 1;
      s = clamp(s, SCALE_MIN, SCALE_MAX);
      var fit = this._placeFit(key, el, w.x * W, w.y * H, s, W, H);
      if (fit.ok) {
        w.s = s;
        w.x = fit.px / W; w.y = fit.py / H;
      } else {
        this._place(el, w.x * W, w.y * H, before);
        if (window.Menu && Menu.toast) Menu.toast('Too big for that spot - move it first');
      }
      var val = document.getElementById('hud-ed-scale-val');
      if (val) val.textContent = Math.round(w.s * 100) + '%';
      var range = document.getElementById('hud-ed-range');
      if (range) range.value = String(Math.round(w.s * 100));
    },

    _select: function (key) {
      if (this._sel && this._els[this._sel]) this._els[this._sel].classList.remove('hud-ed-sel');
      this._sel = key;
      if (this._els[key]) this._els[key].classList.add('hud-ed-sel');
      this._updateSelUI();
    },

    _updateSelUI: function () {
      var nameEl = document.getElementById('hud-ed-picked');
      var range = document.getElementById('hud-ed-range');
      var val = document.getElementById('hud-ed-scale-val');
      if (!this._sel) {
        if (nameEl) nameEl.textContent = 'Tap a button';
        if (range) range.disabled = true;
        if (val) val.textContent = '--';
        return;
      }
      var it = null;
      for (var i = 0; i < ITEMS.length; i++) if (ITEMS[i].key === this._sel) it = ITEMS[i];
      if (nameEl) nameEl.textContent = it ? it.name : this._sel;
      var s = this._work && this._work[this._sel] ? this._work[this._sel].s : 1;
      if (range) { range.disabled = false; range.value = String(Math.round(s * 100)); }
      if (val) val.textContent = Math.round(s * 100) + '%';
    }
  };

  window.HudLayout = HudLayout;
  /* Start watching as soon as the HUD element exists (this file loads at the
     end of the body, so usually now; otherwise on DOMContentLoaded). */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { HudLayout._watch(); });
  } else {
    HudLayout._watch();
  }
})();
