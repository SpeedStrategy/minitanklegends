/* ============================================================
   menu.js — All UI: main menu, multiplayer, host/join, hidden
   code (copy + 5s toast), collections, settings (rebindable keys
   + aim-line opacity/color + view-range width), map editor
   launcher, ESC menu, background images, host map selection.
   ============================================================ */

/* ============================================================
   BOX_DROP_TABLE — SINGLE SOURCE OF TRUTH for crate drops.
   _openBox() rolls against this table AND the info panel
   (ⓘ button) renders from it, so displayed chances never lie.
   weight = relative odds (summed automatically), amounts = the
   exact pools the roll picks from.
   ============================================================ */
/* Boxes are the main source of upgrade points (key 'up' is credited to
   Progression, not to settings -- see the claim handler in _openBox). */
const BOX_DROP_TABLE = [
  { name:'Upgrade Points', icon:'assets/rewards/upgradepoints.webp', key:'up', weight:45, amounts:[10,15,20,25,40] },
  { name:'Coins', icon:'assets/currency/coin.webp', key:'coins', weight:30, amounts:[200,350,500,750,1000] },
  { name:'Cash',  icon:'assets/currency/cash.webp', key:'cash',  weight:18, amounts:[50,100,150,200,300] },
  { name:'Gold',  icon:'assets/currency/gold.webp', key:'gold',  weight:7,  amounts:[500,750,1000,1500,2000,3000] },
];
/* How long PLAY searches for other players when the queue is empty. */
const QUICK_SEARCH_MS = 3000;
/* Store BANK trade: cash for upgrade points. */
const BANK_TRADE = { cash: 100, up: 10 };
const BOX_DROP_TOTAL_WEIGHT = BOX_DROP_TABLE.reduce(function(s, e){ return s + e.weight; }, 0);

/* How long the queue waits for another player before filling the rest with bots.

   WAS `const SEARCH_SECONDS = 5`, with a comment claiming it "must match
   QueueWait on the server". It did not: the server waits 15 seconds. So the
   button sat on "SEARCHING 5s+" for ten seconds while the player was still being
   matched — a timer that is both wrong and, being a local constant, wrong in a
   way nothing could report.

   The number now comes from the server, in the `queued` reply
   (`botFillDelayMs`), and is read via TDMMatchmaker.queueDelayMs. Nothing here
   needs to be kept in step with the server any more, which is the entire point:
   a constant that must match a remote value is a constant that will not. */

/* TDMMatchmaker is a top-level `const` in matchmaking.js. A top-level const is
   NOT a property of window, so `window.TDMMatchmaker` is ALWAYS undefined and
   any guard written against it silently disables the queue for every mode.
   That is exactly why "multiplayer was not working": the existence check
   failed, the code fell through to the local no-queue path, and two players
   pressing PLAY each got their own private match. Probe the bare identifier. */
/* "Multiplayer is available" no longer means "a URL is configured".

   It used to check CONFIG.MATCHMAKING_URL, which is just location.origin --
   true on every page that is served over http, whether or not anything is
   listening behind it. So the two multiplayer modes always looked ready, went
   through the queue, and then failed at the first request. The real question is
   whether the transport can reach a match server, and the only honest answer is
   to have tried: Net.connect() resolves on success and rejects on failure. */
function tdmReady(){
  return (typeof TDMMatchmaker !== 'undefined' && !!TDMMatchmaker)
      && (typeof Net !== 'undefined' && !!Net && typeof Net.joinQueue === 'function');
}

/* Has a match server actually answered? Resolves to a boolean rather than
   throwing, and is safe to call before anything has connected. Used to decide
   whether to bother queueing at all: if there is no server, queueing can only
   fail slowly, and a clear "offline" beats a 15 second search that goes
   nowhere. */
const _tdmServerProbe = (function(){
  let p = null;
  return function(){
    if(typeof Net === 'undefined' || typeof Net.connect !== 'function') return Promise.resolve(false);
    if(p) return p;
    p = Net.connect().catch(() => false);
    /* Do not cache a failure forever: the player may start the server, or the
       tunnel may come back, without reloading the page. */
    p = p.then(ok => { if(!ok) p = null; return ok; });
    return p;
  };
})();

/* Escape for an HTML attribute value AND for text content. The trophy names go
   into a title="" as well as into the cell body, and a name containing a quote
   would otherwise break out of the attribute and take the rest of the markup
   with it. Trophy names are authored in config.js today and contain neither
   character, which is exactly why this has to be here before the first one does. */
function escAttr(v){
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const Menu = {
  settings: loadSettings(),
  hostCfg: { maxPlayers:8, isPublic:true, fakePlayers:4, code:'------', useCustomMap:false, gamemode:'deathmatch' },
  escOpen: false,


  init(game){
    this.game = game;
    console.log('[MENU] init() starting, game:', !!game);
    /* The six camera stops were redefined as the brawl camera (config.js).
       A stage saved under the old meaning -- 0 was a hull-hugging chase cam --
       is reset once to the new default. */
    if(this.settings && !this.settings.brawlCamV1){
      this.settings.brawlCamV1 = true;
      this.settings.cameraStage = 2;
      try { saveSettings(this.settings); } catch(e){}
      try { if(game && game.applySettings) game.applySettings(this.settings); } catch(e){}
    }
    /* NEW DEFAULTS FOR EVERYBODY, ONCE.

       loadSettings() only supplies a default when a key is MISSING, and every
       existing player already has these three saved (from the old defaults),
       so changing the constants in config.js alone would only ever reach a
       brand-new profile. This one-time pass hands the new defaults to the
       saves that predate them: the low 40° camera angle and the much lighter
       22% X-ray fade. Guarded by its own flag so a player who then picks 85°
       or 90% keeps it -- the migration must not fight the settings screen. */
    if(this.settings && !this.settings.camDefaultsV2){
      this.settings.camDefaultsV2 = true;
      /* The default is an INDEX into CONFIG.CAM_PITCH_OPTIONS, and that list
         gained 20° and 30° at the front -- index 0 now means 20°, so the
         fallback has to name the 40° default instead of the number zero. */
      const pitchDef = (typeof CONFIG !== 'undefined' && typeof CONFIG.CAM_PITCH_DEFAULT_IDX === 'number') ? CONFIG.CAM_PITCH_DEFAULT_IDX : 0;
      if(typeof this.settings.camPitchIdx !== 'number') this.settings.camPitchIdx = pitchDef;
      else if(this.settings.camPitchIdx === 4) this.settings.camPitchIdx = pitchDef;   // old default 85°
      if(this.settings.xrayOpacity == null || this.settings.xrayOpacity === 0.92) this.settings.xrayOpacity = 0.22;
      if(!this.settings.zoomMode) this.settings.zoomMode = 'distance';
      try { saveSettings(this.settings); } catch(e){}
      try { if(game && game.applySettings) game.applySettings(this.settings); } catch(e){}
    }
    document.body.classList.add(this._detectPlatform() === 'desktop' ? 'is-desktop' : 'is-mobile');
    try { Audio.init(); } catch(e){ console.warn('Audio.init failed:', e); }
    try { Audio.hookButtons(); } catch(e){ console.warn('Audio.hookButtons failed:', e); }
    try { SHOP_DATA.init(); } catch(e){ console.warn('SHOP_DATA.init failed:', e); }
    try { this._preloadCrateVideo(); } catch(e){ console.warn('preloadCrateVideo failed:', e); }
    try { this._checkWeeklyReset(); } catch(e){ console.warn('checkWeeklyReset failed:', e); }
    try { this._checkDailyClanXP(); } catch(e){ console.warn('checkDailyClanXP failed:', e); }
    try { this._wireButtons(); } catch(e){ console.error('Menu._wireButtons failed:', e); }
    try { this._renderBinds(); } catch(e){}
    try { this._renderJoystickSettings(); } catch(e){ console.warn('[settings] sticks:', e); }
    try { this._renderAimSettings(); } catch(e){}
    try { this._renderViewSettings(); } catch(e){}
    try { this._renderXraySettings(); } catch(e){}
    try { this._renderCamSettings(); } catch(e){}
    try { this._renderCameraSettings(); } catch(e){}
    try { this._renderGraphicsSettings(); } catch(e){}
    try { this._renderOtherSettings(); } catch(e){}
    try { this._loadCollectionsFromStorage(); } catch(e){}
    try { this._renderCollections(); } catch(e){}
    try { this._wireSettingsTabs(); } catch(e){}
    try { this._initRangeStyling(); } catch(e){}
    try { this._renderProfile(); } catch(e){}
    try { this._applyBackgrounds(); } catch(e){}
    try { this._wireEsc(); } catch(e){}
    try { this._wireKeyboardScroll(); } catch(e){ console.error('Menu._wireKeyboardScroll failed:', e); }
    try { this._wireBackKey(); } catch(e){ console.error('Menu._wireBackKey failed:', e); }
    try { this._liftBackButtons(); } catch(e){ console.error('Menu._liftBackButtons failed:', e); }
    try { this._wireMobileBack(); } catch(e){}
    try { this._wirePeerPresence(); } catch(e){}
    try { this._wireMinimapKey(); } catch(e){}
    try { this._updateMapHint(); } catch(e){}
    try { this._wireCodes(); } catch(e){}
    try { this._wireNightMode(); } catch(e){}
    try { this._initFullscreen(); } catch(e){ console.error('Menu._initFullscreen failed:', e); }
    try { this._initScaling(); } catch(e){ console.error('Menu._initScaling failed:', e); }
    try { this._initRotateLock(); } catch(e){ console.error('Menu._initRotateLock failed:', e); }
    try { this._loadClanData(); } catch(e){}
    // Tab: instantly return to the main menu from any screen (ignored during a match)
    window.addEventListener('keydown', (e) => {
      if(e.key === 'Tab'){
        e.preventDefault();
        if(this.game && this.game.running) return;
        this.show('menu-main');
      }
    });
    try { this.show('menu-main'); } catch(e){ console.error('Menu.show(menu-main) failed:', e); }
    try { this.settings.stats = this.settings.stats || {}; if(!this.settings.stats.createdAt){ this.settings.stats.createdAt = Date.now(); saveSettings(this.settings); } } catch(e){}
    console.log('[MENU] init() complete');
    // Auto-join from URL param ?room=CODE
    const params = new URLSearchParams(window.location.search);
    const roomCode = params.get('room');
    if(roomCode && roomCode.length >= 4 && this.game){
      setTimeout(() => this.game.startClient(roomCode.toUpperCase()), 500);
    }
  },

  /* ============================================================
     Fullscreen / Orientation system
     ============================================================ */

  /* --- Platform detection --- */
  _detectPlatform(){
    const ua = navigator.userAgent;
    // iPadOS 13+ reports as Mac but has touch support
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Mac/i.test(ua) && 'ontouchstart' in window && navigator.maxTouchPoints > 0);
    const isAndroid = /Android/i.test(ua);
    if(isIOS) return 'ios';
    if(isAndroid) return 'android';
    return 'desktop';
  },

  /* ============================================================================
     FULLSCREEN DETECTION — WHY THIS NEEDS HELP

     `_isFullscreen` used to read only the element-fullscreen properties, which
     is correct and useless at the same time. Those properties describe ONE
     thing: the Fullscreen API, where a specific element is expanded over the
     page.

     F11 is not that. F11 is the BROWSER hiding its own chrome, and no API
     reports it, on any browser. So:

       * the player presses F11 — the exact thing the prompt tells them to do
       * no fullscreenchange event fires
       * a resize fires, because the viewport really did change
       * _isFullscreen() says false, correctly, about a thing nobody can observe
       * the prompt is raised again

     In Chrome that resolves itself by accident, because pressing F11 while the
     element-fullscreen request from the button is still settling sometimes
     fires fullscreenchange. In Firefox it does not, at all: F11 is invisible,
     resize keeps firing, and the prompt keeps coming back. The player is stuck
     in a loop with a "press F11" hint that provokes the loop.

     So F11 is tracked explicitly. The keydown is the reliable signal; the
     viewport check catches the player who leaves fullscreen with Esc or with
     the browser's own menu instead of pressing F11 again. Both are needed —
     either one alone leaves a hole.
     ============================================================================ */
  _fsIsElementFullscreen(){
    return !!(document.fullscreenElement || document.webkitFullscreenElement ||
              document.mozFullScreenElement || document.msFullscreenElement);
  },

  /* True when the viewport has taken the whole screen. Chrome, Firefox and
     Edge all report innerHeight ~= screen.height in browser fullscreen, and all
     of them keep the gap between the window and the viewport small. The
     tolerance is loose on purpose: this only ever runs on a resize, and a
     false positive just means we do not nag someone who is already wide. */
  _fsLooksFullscreen(){
    try {
      const gapY = Math.abs((window.screen.height - window.innerHeight));
      const gapX = Math.abs((window.screen.width - window.innerWidth));
      return window.innerHeight >= window.screen.height - 24 &&
             gapY <= 160 && gapX <= 160;
    } catch(e){ return false; }
  },

  _isFullscreen(){
    return this._fsIsElementFullscreen() || this._fsF11 === true || this._fsLooksFullscreen();
  },

  /* ============================================================================
     REQUEST FULLSCREEN — AND ACTUALLY REPORT FAILURE

     This used to be:

         el.requestFullscreen().catch(() => {});

     The `.catch(() => {})` is the bug. A rejected request is the NORMAL
     outcome on a fair number of setups — Firefox refuses when the document is
     not focused, when the gesture was consumed, or when the origin has no
     fullscreen permission — and swallowing it meant the button hid the overlay
     regardless, so the player was told nothing, left in a window, and then had
     the prompt raised at them again a second later. It looked like the button
     did nothing at all.

     Now it returns a promise. The caller decides what to do about a failure,
     and the default is to say so and keep the prompt up rather than silently
     pretend.
     ============================================================================ */
  _requestFullscreen(){
    const el = document.documentElement;
    const attempts = [
      el.requestFullscreen,
      el.webkitRequestFullscreen,
      el.mozRequestFullScreen,
      el.msRequestFullscreen,
    ].filter(f => typeof f === 'function');

    /* No API at all — which is every iPhone and iPad in Safari. Saying so is
       the whole point; the previous version called nothing and reported
       success. */
    if(!attempts.length) return Promise.reject(new Error('no-fullscreen-api'));

    let lastErr = null;
    /* Sequential rather than parallel: the prefixed names are the same
       function on modern browsers, so trying them at once fires several
       requests and Firefox rejects all but the first. */
    return attempts.reduce((chain, fn) => chain.catch(() => {
      try { return Promise.resolve(fn.call(el)); }
      catch(e){ lastErr = e; throw e; }
    }), Promise.reject(lastErr || new Error('no-attempt')))
      .then(() => { this._fsF11 = true; return true; })
      .catch((err) => {
        /* A rejected element request still leaves F11 available, so the honest
           message points at F11 rather than leaving the player stuck. */
        throw err;
      });
  },

  /* Shown when a fullscreen request fails. Kept in one place so the wording is
     the same wherever it is triggered. */
  /* Shown when a fullscreen request fails, or CLEARED when it succeeds.
     `reason` of null means "nothing is wrong, take the message away" — which is
     why it is handled first and explicitly. It used to fall through to the
     refusal branch, so every DISMISS of the prompt printed "your browser
     refused the fullscreen request" on the card the player had just closed,
     which is both untrue and the last thing they read before playing. */
  _fullscreenFailed(reason){
    const el = document.getElementById('fs-status');
    if(!el) return;
    if(reason == null){
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    const noApi = (reason === 'no-fullscreen-api');
    el.textContent = noApi
      ? 'This browser cannot go fullscreen on this device — Safari on iPhone and iPad does not support it. "Add to Home Screen" is the way to play fullscreen there.'
      : 'Your browser refused the fullscreen request. Press F11 instead — it works even where the button does not.';
    el.classList.remove('hidden');
    if(this.toast) this.toast(noApi ? 'Fullscreen unavailable on this device' : 'Fullscreen blocked — press F11');
  },
  _fullscreenOk(){ this._fullscreenFailed(null); },

  /* --- Show only one section inside the overlay --- */
  _showSection(id){
    document.querySelectorAll('.fs-section').forEach(s => s.classList.add('hidden'));
    const el = document.getElementById(id);
    if(el) el.classList.remove('hidden');
  },

  /* --- Orientation polling --- */
  _startOrientationPoll(callback, interval){
    this._stopOrientationPoll();
    this._orientTimer = setInterval(() => {
      const result = callback();
      if(result === 'stop'){
        this._stopOrientationPoll();
      }
    }, interval || 200);
  },

  _stopOrientationPoll(){
    if(this._orientTimer){
      clearInterval(this._orientTimer);
      this._orientTimer = null;
    }
  },

  /* --- UI scaling --- */
  _initScaling(){
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // Always treat viewport as landscape: longer side = width, shorter = height
      const vpW = Math.max(w, h);
      const vpH = Math.min(w, h);
      const scale = Math.min(vpW / 896, vpH / 414, 1.5); // cap at 1.5x
      document.documentElement.style.setProperty('--ui-scale', scale);
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', () => setTimeout(update, 200));
  },

  /* --- landscape only, on phones ---

     The game is a landscape game: the HUD, the joysticks and the menus are all
     laid out for a wide window. Rather than invent a portrait layout, a phone
     held upright gets a screen that asks it to turn.

     Only PHONES, never a desktop window somebody dragged tall — and never the
     hub (tanklg.pages.dev/hub), which is a separate page with its own CSS and
     is perfectly readable in portrait. */
  _initRotateLock(){
    const el = document.getElementById('rotate-lock');
    if(!el) return;
    const isPhone = this._detectPlatform() !== 'desktop';
    const update = () => {
      /* The layout viewport is a fixed 1280 wide on a phone, so "portrait" here
         means the window is taller than it is wide, whatever the CSS scale. */
      const portrait = window.innerHeight > window.innerWidth + 40;
      const on = isPhone && portrait;
      el.classList.toggle('hidden', !on);
      document.body.classList.toggle('rotate-locked', on);
    };
    this._updateRotateLock = update;
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', () => setTimeout(update, 250));
    /* `resize` can arrive before the metrics settle on iOS. */
    setTimeout(update, 600);
  },

/* --- Init: entry point --- */
  _initFullscreen(){
    /* The answer is remembered ACROSS RELOADS. This flag used to be born false
       on every boot, so "Play anyway (not recommended)" was forgotten and the
       card returned on every single visit. Entering fullscreen clears the key
       again, so a player who changes their mind gets asked again. */
    this._fsDismissed = false;
    try { this._fsDismissed = localStorage.getItem('mtl_fs_dismissed') === '1'; } catch(e){}
    this._fsF11 = false;
    const overlay = document.getElementById('menu-fullscreen-prompt');
    if(!overlay){
      /* No overlay in the document at all. Point the refresh hook at a no-op
         rather than leaving the placeholder that HIDES the overlay — the boot
         watchdog looks for a function here and would report a working feature
         for one that was never on the page. */
      this._refreshFullscreenState = function(){};
      return;
    }
    this._fullscreenOverlay = overlay;

    /* ONE definition of "dismissed".
       The old code repeated the same four lines in six places, and they were
       not the same four lines: the close button and the inline HTML handlers
       did not set _fsDismissed the way the menu.js buttons did. So the prompt
       could be closed and then come straight back on the next resize, which is
       the "I dismissed it and it came back" behaviour. Everything funnels
       through here now. */
    const dismiss = (remember) => {
      overlay.classList.add('hidden');
      if(remember !== false){
        this._fsDismissed = true;
        try { localStorage.setItem('mtl_fs_dismissed', '1'); } catch(e){}
      }
      try { this._fullscreenFailed(null); } catch(e){}
      try { this._checkRenderingTips(); } catch(e){}
    };

    /* --- BUTTONS FIRST, BEFORE ANY DETECTION. ---
       _initFullscreen is called inside a try/catch at init, so anything that
       throws further down used to leave every button on the card dead while
       the card stayed on screen — a modal with nothing working on it. The
       buttons must not depend on a heuristic initialising successfully. */
    const enterBtn = document.getElementById('btn-enter-fullscreen');
    if(enterBtn) enterBtn.onclick = (e) => {
      if(e && e.stopPropagation) e.stopPropagation();
      try { this._fullscreenOk(); } catch(err){}
      /* The prompt stays up until the request actually SUCCEEDS. Hiding it
         first and hoping is precisely what made a rejected request look like
         a working button that had entered fullscreen. */
      this._requestFullscreen().then(() => {
        try { localStorage.removeItem('mtl_fs_dismissed'); } catch(e){}
        dismiss();
      }).catch((err) => {
        try { this._fullscreenFailed(err && err.message); } catch(e2){}
        /* Prompt stays. F11 is offered in the message and is bound below, so
           there is always a way forward. */
      });
    };

    const wireDismiss = (id) => {
      const b = document.getElementById(id);
      if(b) b.onclick = (e) => { if(e && e.stopPropagation) e.stopPropagation(); dismiss(); };
    };
    wireDismiss('btn-dismiss-fullscreen');
    wireDismiss('btn-fs-close');
    wireDismiss('btn-ios-rotate-dismiss');
    wireDismiss('btn-android-rotate-dismiss');
    wireDismiss('btn-ios-dismiss');
    /* This button was in the markup with NO handler anywhere in the codebase,
       so on the Android fullscreen card the only working control was the one
       that could fail. */
    wireDismiss('btn-android-play');

    const androidFsBtn = document.getElementById('btn-android-fullscreen');
    if(androidFsBtn) androidFsBtn.onclick = (e) => {
      if(e && e.stopPropagation) e.stopPropagation();
      try { this._fullscreenOk(); } catch(err){}
      this._requestFullscreen().then(() => dismiss()).catch((err) => {
        try { this._fullscreenFailed(err && err.message); } catch(e2){}
      });
    };

    /* --- F11 AND ESCAPE ---
       Escape was named in a comment here ("Close button & Escape key") and had
       never actually been bound. */
    document.addEventListener('keydown', (e) => {
      const isF11 = (e.key === 'F11' || e.key === 'f11' || e.keyCode === 122);
      if(isF11){
        /* NO preventDefault. It does not reliably cancel the browser's own
           fullscreen toggle and in some builds it stops it outright — so the
           player pressed the key the card tells them to press and nothing
           happened, which is the most confusing version of this bug there is.
           All we need is to KNOW they pressed it. */
        if(!this._fsIsElementFullscreen()) this._fsF11 = true;
        /* Pressing F11 IS choosing fullscreen, so the prompt has done its job.
           Hiding it here is what breaks the loop: no prompt means no resize
           handler fighting the player. */
        if(!overlay.classList.contains('hidden')) dismiss();
        /* If the browser is still windowed a moment later the key was swallowed
           — some Linux window managers and kiosk shells do that. Say so and
           bring the prompt back rather than leaving it hidden and unexplained. */
        setTimeout(() => {
          if(!this._isFullscreen()){
            try { this._fullscreenFailed(null); } catch(e){}
            if(overlay.classList.contains('hidden')){
              this._showSection('fs-desktop');
              overlay.classList.remove('hidden');
            }
          }
        }, 450);
        return;
      }
      if(e.key === 'Escape' && !overlay.classList.contains('hidden')){
        /* An explicit, discoverable way out. This is not a bypass — the card
           offers declining in three other ways; Escape is the fourth. */
        dismiss();
      }
    });

    /* --- DETECTION, once the buttons are safe --- */
    const update = (forceShow) => {
      if(this._fsDismissed){ overlay.classList.add('hidden'); return; }
      if(!forceShow && this._fsPromptShownOnce) return;
      if(this._isFullscreen()){ overlay.classList.add('hidden'); return; }

      const isLandscape = window.innerWidth > window.innerHeight;
      const plat = this._detectPlatform();
      const isMobile = plat === 'ios' || plat === 'ios-standalone' || plat === 'android';
      const root = document.documentElement;
      const canFS = typeof root.requestFullscreen === 'function' ||
                    typeof root.webkitRequestFullscreen === 'function';

      this._fsPromptShownOnce = true;

      if(isMobile){
        if(isLandscape){
          /* Landscape. Only nag about fullscreen where it is actually
             possible. iOS cannot do element fullscreen at all, so offering the
             button there is worse than not offering it. Android gets its own
             card — which was UNREACHABLE before, because nothing anywhere ever
             called _showSection('fs-android-buttons'). */
          if(plat === 'android' && !this._fsIsElementFullscreen() && canFS){
            this._showSection('fs-android-buttons');
            overlay.classList.remove('hidden');
            return;
          }
          overlay.classList.add('hidden');
          return;
        }
        this._showSection(plat === 'android' ? 'fs-android-rotate' : 'fs-ios-rotate');
        overlay.classList.remove('hidden');
        return;
      }

      if(!canFS){
        /* A desktop browser with no fullscreen API. Do not show a card whose
           main button cannot work — say why and move on. */
        this._fullscreenFailed('no-fullscreen-api');
        overlay.classList.add('hidden');
        return;
      }
      this._showSection('fs-desktop');
      overlay.classList.remove('hidden');
    };

    this._refreshFullscreenState = update;

    /* Re-evaluate the F11 flag on every resize. This is what catches LEAVING
       fullscreen with Esc or the browser's own menu — transitions no keydown
       we can observe will ever report, and the reason the old loop felt random:
       it depended entirely on whether the player happened to press F11 again. */
    const onResize = () => {
      if(this._fsIsElementFullscreen()){
        this._fsF11 = false;                 /* element fullscreen is authoritative */
        overlay.classList.add('hidden');
        return;
      }
      if(this._fsLooksFullscreen()){
        this._fsF11 = true;
        overlay.classList.add('hidden');
        return;
      }
      if(this._fsF11) this._fsF11 = false;   /* left fullscreen by Esc */
      if(this._fsDismissed) return;
      if(this.game && this.game.running) return;   /* never interrupt a match */
      update(true);
    };
    window.addEventListener('resize', onResize);

    const fsChange = () => {
      if(this._isFullscreen()){ overlay.classList.add('hidden'); return; }
      if(this._fsDismissed) return;
      if(this.game && this.game.running) return;
      update(true);
    };
    document.addEventListener('fullscreenchange', fsChange);
    document.addEventListener('webkitfullscreenchange', fsChange);
    document.addEventListener('mozfullscreenchange', fsChange);
    document.addEventListener('MSFullscreenChange', fsChange);

    /* Clicking the dimmed area outside the card closes it. Previously the
       backdrop swallowed the click and did nothing, so a prompt that appeared
       over a menu the player was using looked stuck and uninteractive. */
    overlay.addEventListener('click', (e) => {
      if(e.target === overlay) dismiss();
    });

    /* Initial check. */
    update(true);
    try { this._checkRenderingTips(); } catch(e){}
  },

  /* --- Rendering tips (mobile, after fullscreen/orientation prompt) --- */
  _checkRenderingTips: function(){
    var rt = document.getElementById('rendering-tips');
    if(!rt || rt.classList.contains('hidden') === false) return;
    var plat = this._detectPlatform();
    var isMobile = plat === 'ios' || plat === 'ios-standalone' || plat === 'android';
    if(!isMobile) return;
    if(localStorage.getItem('tankparty_rt_dismissed')) return;
    // Don't show if fullscreen overlay is still visible
    if(this._fullscreenOverlay && !this._fullscreenOverlay.classList.contains('hidden')) return;

    rt.classList.remove('hidden');
    document.getElementById('rt-check-row').onclick = function(){
      document.getElementById('rt-checkbox').classList.toggle('checked');
    };
    document.getElementById('rt-understood').onclick = function(){
      if(document.getElementById('rt-checkbox').classList.contains('checked')){
        localStorage.setItem('tankparty_rt_dismissed', '1');
      }
      document.getElementById('rendering-tips').classList.add('hidden');
    };
  },

  /* Re-check when returning to a menu or during gameplay */
  _refreshFullscreenState(){}, // placeholder, overridden in _initFullscreen

  _loadMysteryImg(){
    const img = new Image();
    img.src = 'assets/ui/mystery-crate.webp';
    this._mysteryImg = img;
  },

  _wireNightMode(){
    const btn = document.getElementById('night-mode-btn');
    if(!btn) return;
    const isNight = localStorage.getItem('nightMode') === '1';
    const isStrong = localStorage.getItem('nightModeStrong') === '1';
    btn.classList.toggle('night', isNight);
    document.body.classList.toggle('night', isNight);
    if(isNight && isStrong) document.body.classList.add('strong');
    btn.onclick = () => {
      Audio.click();
      const nowNight = btn.classList.toggle('night');
      localStorage.setItem('nightMode', nowNight ? '1' : '0');
      document.body.classList.toggle('night', nowNight);
      if(!nowNight) document.body.classList.remove('strong');
    };
  },

  hideTouchControls(){
    document.querySelectorAll('.joystick-container, #cam-rotate-btns').forEach(el =>
      el.classList.add('joystick-hidden')
    );
  },

  _cinematicTransition(callback){
    const overlay = document.getElementById('menu-transition-overlay');
    if(!overlay){ callback(); return; }
    overlay.classList.remove('cinematic-fade-out', 'flash', 'cinematic-fade-in');
    overlay.style.display = 'block';
    void overlay.offsetWidth;
    overlay.classList.add('cinematic-fade-in');
    setTimeout(() => {
      if(callback) callback();
      overlay.classList.remove('cinematic-fade-in');
      void overlay.offsetWidth;
      overlay.classList.add('cinematic-fade-out');
      setTimeout(() => {
        overlay.classList.remove('cinematic-fade-out');
        overlay.style.display = 'none';
      }, 600);
    }, 450);
  },

  /* ---------- THE MENU WIPE: a screen-filling grid of squares ---------- */
  /* Menu-to-menu switches play a cartoon tile transition: a grid of white
     squares scales in along a diagonal wave until it covers the screen, the
     switch happens underneath, then the squares scale back out the same way.
     The whole thing runs about a second. Pure DOM + CSS transitions,
     transform only. Respects prefers-reduced-motion by doing nothing. */
  _tileWipe(callback){
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      callback(); return;
    }
    if (this._wipeRunning) {
      /* a wipe is already mid-flight: perform the switch under the cover it
         is about to show and let that run finish on schedule */
      this._wipeQueue.push(callback);
      return;
    }
    this._wipeRunning = true;
    this._wipeQueue = [];

    /* one cell every ~96px, clamped so tiny and giant screens both get a
       decent-looking grid */
    const vw = Math.max(320, window.innerWidth);
    const vh = Math.max(240, window.innerHeight);
    const cols = Math.min(18, Math.max(10, Math.round(vw / 96)));
    const rows = Math.min(12, Math.max(6, Math.round(vh / 96)));

    const w = document.getElementById('menu-wipe');
    const host = w || document.createElement('div');
    host.id = 'menu-wipe';
    host.className = 'menu-wipe';
    host.style.setProperty('--mw-cols', cols);
    host.style.setProperty('--mw-rows', rows);
    host.classList.remove('reveal');
    while (host.firstChild) host.removeChild(host.firstChild);
    const frag = document.createDocumentFragment();
    const CELL = 20;               /* ms per step of the diagonal wave */
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('i');
        cell.style.setProperty('--d', ((r + c) * CELL) + 'ms');
        cell.style.setProperty('--d2', (((rows - 1 - r) + (cols - 1 - c)) * CELL + 40) + 'ms');
        frag.appendChild(cell);
      }
    }
    host.appendChild(frag);
    if (!w) document.body.appendChild(host);
    void host.offsetWidth;
    host.classList.add('busy', 'cover');

    const coverMax = (rows + cols - 2) * CELL + 180;
    const revealMax = (rows + cols - 2) * CELL + 260;
    const me = this;
    setTimeout(function () {
      if (callback) callback();
      const queued = me._wipeQueue || [];
      /* any switches requested while airborne land under this cover */
      for (let i = 0; i < queued.length; i++) { try { queued[i](); } catch (e) {} }
      me._wipeQueue = [];
      void host.offsetWidth;
      host.classList.remove('cover');
      host.classList.add('reveal');
      setTimeout(function () {
        host.classList.remove('reveal', 'busy');
        me._wipeRunning = false;
      }, revealMax);
    }, coverMax + 60);
  },

  show(id, opts={}){
    // Release pointer lock so cursor is visible in menus
    if(document.pointerLockElement) document.exitPointerLock();

    // Touch controls are gameplay-only: any menu hides them (covers every
    // exit path, even ones that skip leaveToMenu).
    this.hideTouchControls();

    /* THE PROFILE CARD RENDERS WHEN IT IS OPENED.

       _renderProfileCard() was called from exactly one place - bumpStat() - so
       the card's contents were whatever the last stat bump happened to leave
       behind, and opening the profile showed the literal "Player" from the
       markup. It is also why a stale name survived: the card was painted once,
       early, and nothing repainted it.

       A screen must be painted when it is shown. Not when something else
       happens to touch it. */
    if (id === 'menu-profile') {
      try { this._renderProfileCard(); } catch (e) {}
    }
    // Full-screen overlays replace the menu background, so the main preview
    // (garage) is stopped there; card menus (codes, settings, …) sit on top
    // of the menu layer and keep the garage running behind them.
    if(['menu-collections','menu-store','menu-shop-buy','menu-shop-receive',
        'menu-platoon','menu-preview','menu-clan-ui','menu-missions',
        'menu-sandbox'].indexOf(id) >= 0 ||
       id === 'menu-custom-full'){
      this._stopMainPreview();
    }
    /* Opening the Sandbox panel wires its buttons exactly once (the module
       guards on its own `built` flag) and refreshes the room if one is already
       running, so coming back from a battle shows the state you left. */
    if(id === 'menu-sandbox' && window.SandboxRoom){
      try{ SandboxRoom.init(); SandboxRoom.refresh(); }catch(e){ console.warn('Sandbox panel:', e); }
    }
    // Unmount MissionsBG particle animation when leaving missions menu
    if(id !== 'menu-missions' && window.MissionsBG) window.MissionsBG.unmount();
    /* A SCREEN ID THAT DOES NOT EXIST MUST NOT BLANK THE UI.

       _switch() hides EVERY .menu first and reveals the target afterwards. A
       stale or misspelled id therefore did not just fail to open a screen: the
       getElementById() returned null, classList threw, and the player was left
       on an empty menu background with nothing on it and no way back except a
       reload. Refuse before anything has been hidden. */
    const _screen = document.getElementById(id);
    if(!_screen){
      console.warn('[menu] no such screen:', id);
      return;
    }
    const _switch = () => {
      document.querySelectorAll('.menu').forEach(m=> m.classList.add('hidden'));
      /* The clan briefing is an overlay over the clan screen, not a screen of its
         own, so it has to come down with it — otherwise navigating away leaves
         it floating over the hangar. */
      if(id !== 'menu-clans'){
        const _ci = document.getElementById('clan-intro');
        if(_ci) _ci.classList.add('hidden');
      }
      /* Same rule for the shared menu guides (js/menu-guides.js): they are
         overlays over one screen, so navigating away takes them down. */
      if(window.MenuGuides) MenuGuides.hide();
      if(this._collectionsKeyHandler){
        window.removeEventListener('keydown', this._collectionsKeyHandler);
        this._collectionsKeyHandler = null;
      }
      _screen.classList.remove('hidden');
      if(!opts.skipReveal) _screen.classList.add('cinematic-menu');
      document.getElementById('hud').classList.add('hidden');
      document.getElementById('ui-layer').classList.remove('game-active');
    };
    const hud = document.getElementById('hud');
    const fromGameplay = opts.cinematic !== false && hud && !hud.classList.contains('hidden');
    if(fromGameplay && !this._transitionBusy){
      this._transitionBusy = true;
      this._cinematicTransition(() => {
        _switch();
        this._postMenuShow(id);
      });
    } else {
      /* Menu switches stay INSTANT on purpose: the white-square wipe is not a
         menu transition, it is reserved for the single moment that deserves
         one -- picking one of the two research tanks (research.js). */
      _switch();
      this._postMenuShow(id);
    }
  },

  _postMenuShow(id){
    /* Tell the watchdog what is happening BEFORE doing any of it. If the main
       thread wedges inside this function, the report on the next load names
       this exact menu instead of just "the game froze". Cheap, synchronous, and
       the only thing that can attribute a main-thread hang. */
    try { if(window.__mtlMark) window.__mtlMark('menu:open:' + id); } catch(e){}
    /* The screen that was just shown owns the top-left back chip now; everyone
       else's stays hidden in the slot. */
    try { this._liftBackButtons(); } catch(e){}
    if(id !== 'menu-store' && id !== 'menu-shop-buy' && id !== 'menu-shop-receive'){
      if(this._shopTimer){ clearInterval(this._shopTimer); this._shopTimer = null; }
      /* Same reason as Escape: any hold or reveal still running belongs to a
         screen we have just left. */
      this._cancelShopHold(true);
      this._clearShopReceiveTimers();
    }
    // Re-evaluate fullscreen overlay when returning to any menu
    if(this._refreshFullscreenState) this._refreshFullscreenState();
    // Wait a frame so the new screen has laid out before measuring its back button.
    requestAnimationFrame(() => { try { this._refreshMobileBack(); } catch(e){} });
    if(id === 'menu-main'){
      try { if(window.__mtlMark) window.__mtlMark('menu:main:preview'); } catch(e){}
      try { this._renderWinBoxes(); } catch(e){}
      if(!this._customMenuActive()){
        /* `active` is not the same question as "is the preview already in this
           menu". A WARM instance is active during boot, parked in the loading
           screen: counting it here meant the main menu decided its preview was
           already running and never claimed it, so the live hangar stayed
           behind a hidden loading screen. It has to be started (which adopts
           the warm instance) exactly once. */
        const previewRunning = !!(window.Garage && Garage.active && !Garage.warmActive);
        /* BUILT BEHIND THE MENU, NOT IN FRONT OF IT.

           _startMainPreview() builds the hangar synchronously: a 4 MB GLB, a
           renderer, textures, lights. Calling it here meant this function -- the
           one that has just un-hidden the main menu -- did not return until all
           of that was done, so the menu could not paint until the hangar had
           been built. Leaving a match therefore sat on the old screen for the
           whole build before flipping to a finished-looking menu.

           Nothing on this screen is waiting on the preview, so it is scheduled
           for after the first paint. The token makes a later call supersede
           this one: navigating away and back twice can never leave two builds
           racing each other. */
        if(!previewRunning) this._scheduleMainPreview();
      } else if(window.Garage && Garage.warmActive){
        /* An edited main menu has no preview host to adopt into, so the warm
           instance would sit in a hidden loading screen holding a WebGL
           context forever. Let it go; it is a warm start, not a promise. */
        try { Garage.stop(); } catch(e){}
      }
      if(this._customMenuActive()) this._renderCustomMainMenu();
      else this._restoreDefaultMainMenu();
      this._renderProfile();
    }
    if(id === 'menu-clans'){
      this._renderClanLanding();
      this._wireClanIntroHelp();
      this._maybeShowClanIntro();
    }
    if(id === 'menu-settings'){
      /* The panels are rendered once at boot, before this screen is ever shown;
         decorating here means the first look is already the card grid. */
      this._decorateSettings();
      this._renderHudLayoutCard();
    }
    if(id === 'menu-store'){
      this._renderShop();
    }
    if(id === 'menu-collections'){
      setTimeout(() => {
        this._renderCollections();
      }, 50);
    }
    if(id === 'menu-storage'){
      this._initStorageGrid();
      this._updateCurrencies();
    }
    if(id === 'menu-codes'){
      const revertBtn = document.getElementById('btn-revert-map');
      if(revertBtn) this._refreshRevertBtn(revertBtn);
    }
    if(id === 'menu-missions'){
      if(window.Missions) Missions.render('daily');
    }
    if(id !== 'menu-tank'){
      if(window.TankMenu) TankMenu.destroy();
    }
    /* FIRST VISIT: Store, Collections, Missions and Codes each explain
       themselves once (js/menu-guides.js). Already-seen screens no-op. */
    if(window.MenuGuides) MenuGuides.maybeShow(id);
    this._transitionBusy = false;
  },
  _customMenuActive(){ return localStorage.getItem('tankparty_custommainmenu') === '1'; },

  _renderCustomMainMenu(){
    const useCustom = localStorage.getItem('tankparty_custommainmenu') === '1';
    if(!useCustom) return;
    let data;
    try{ data = JSON.parse(localStorage.getItem('tankparty_menueditor')); }catch(e){}
    if(!data || !data.length){
      localStorage.removeItem('tankparty_custommainmenu');
      return;
    }
    // Hide sidebar, crates, and play button, show custom card
    const side = document.getElementById('main-menu-side');
    if(side) side.style.display = 'none';
    const crates = document.getElementById('main-menu-crates');
    if(crates) crates.style.display = 'none';
    const play = document.getElementById('btn-play');
    if(play) play.style.display = 'none';
    const card = document.getElementById('menu-custom-card');
    if(!card) return;
    card.classList.remove('hidden');
    card.innerHTML = '';
    card.style.cssText = 'width:100%;max-width:100%;height:100%;border:none;background:transparent;backdrop-filter:none;box-shadow:none;padding:0;position:relative;overflow:hidden';
    const container = document.createElement('div');
    container.style.cssText = 'position:absolute;inset:0;overflow:hidden';
    data.forEach(d=>{
      if(d.type === 'image' && d.imageData){
        const img = document.createElement('img');
        img.src = d.imageData;
        img.style.cssText = `position:absolute;left:${d.x}px;top:${d.y}px;width:${d.w}px;height:${d.h}px;pointer-events:none`;
        container.appendChild(img);
      } else if(d.type === 'button'){
        const btn = document.createElement('div');
        btn.textContent = d.label || 'Button';
        const hx = d.hitbox?.x != null ? d.hitbox.x : 0;
        const hy = d.hitbox?.y != null ? d.hitbox.y : 0;
        const hw = d.hitbox?.w || d.w;
        const hh = d.hitbox?.h || d.h;
        btn.style.cssText = `position:absolute;left:${d.x+hx}px;top:${d.y+hy}px;width:${hw}px;height:${hh}px;margin:0;background:${d.bgColor||'#383838'};color:#fff;display:flex;align-items:center;justify-content:center;border-radius:12px;cursor:pointer;font-weight:600;font-size:15px;letter-spacing:.5px;transition:.15s`;
        btn.onmouseover = ()=> btn.style.background = '#444';
        btn.onmouseout = ()=> btn.style.background = d.bgColor || '#383838';
        if(d.command && d.command !== 'none'){
          btn.onclick = ()=>{
            if(d.command === 'back'){
              localStorage.removeItem('tankparty_custommainmenu');
              Menu.show('menu-main');
              return;
            }
            if(d.command === 'singleplayer' && Menu.game){ Menu.game.startSingleplayer(); return; }
            if(d.command === 'preview'){ Menu.show('menu-preview'); return; }
            const el = document.querySelector(`[data-open="${d.command}"]`);
            if(el) el.click();
          };
        }
        container.appendChild(btn);
      }
    });
    const resetBtn = document.createElement('div');
    resetBtn.textContent = '← Default Menu';
    resetBtn.style.cssText = 'position:absolute;bottom:10px;left:50%;transform:translateX(-50%);color:var(--muted);font-size:12px;cursor:pointer;padding:8px 16px';
    resetBtn.onclick = ()=>{
      localStorage.removeItem('tankparty_custommainmenu');
      this.show('menu-main');
    };
    container.appendChild(resetBtn);
    card.appendChild(container);
  },

  _restoreDefaultMainMenu(){
    const side = document.getElementById('main-menu-side');
    if(side) side.style.display = '';
    const crates = document.getElementById('main-menu-crates');
    if(crates) crates.style.display = '';
    const play = document.getElementById('btn-play');
    if(play) play.style.display = '';
    const card = document.getElementById('menu-custom-card');
    if(card) card.classList.add('hidden');
  },
  refreshProfile(){
    this._renderProfile();
  },
  /* THE AVATAR, IN BOTH SLOTS IT APPEARS IN.

     There are two of them: the badge on the main menu and the 64px box on the
     profile card. They each used to pick "the first trophy you happen to own" on
     their own, so the two could show different pictures and neither of them
     could show a CHOICE — equipping one was impossible because nothing recorded
     the choice. Both now read the equipped id through the same two helpers in
     config.js, and both are written from here, so a click in the trophy menu
     repaints them together. */
  _paintAvatar(){
    const face = (typeof getEquippedTrophy === 'function') ? getEquippedTrophy() : null;
    const owned = (typeof ownedTrophyIds === 'function') ? ownedTrophyIds() : (this.settings.trophyOwnedIds || []);
    const html = face
      ? '<img src="' + face.icon + '" alt="" draggable="false">'
      : '<span class="profile-avatar-empty">+</span>';
    const title = face
      ? 'Avatar: ' + face.name + (owned.length ? ' — ' + owned.length + ' earned' : '')
      : 'No trophies yet — earn one to pick an avatar';
    for(const id of ['profile-strip-avatar', 'pcard-avatar']){
      const el = document.getElementById(id);
      if(!el) continue;
      el.innerHTML = html;
      /* `has-trophies` is what the stylesheet keys the greyed-out look off, so
         it has to mean "there is a real trophy to show" and not "some trophy
         exists somewhere in the catalogue". */
      el.classList.toggle('has-trophies', !!face);
      el.title = title;
    }
  },

  _renderProfile(){
    const s = this.settings;
    const nameEl = document.getElementById('profile-name');
    const clanEl = document.getElementById('profile-clan');
    const cashEl = document.getElementById('profile-cash-num');
    const goldEl = document.getElementById('profile-gold-num');
    const coinEl = document.getElementById('profile-coins-num');

    /* THE BADGE AVATAR.

       This row used to open with a hard-coded trophy emoji. It is now the real
       avatar — the trophy the player has actually equipped — so the thing on the
       main menu that says "who am I and what have I got" is telling the truth
       instead of printing a constant. With nothing owned it shows a dimmed
       empty slot rather than a trophy nobody has earned.

       It is a button because the profile screen is where the full trophy list
       lives, and this is the shortest route there from the screen the player is
       already looking at. */
    this._paintAvatar();
    const stripAvatar = document.getElementById('profile-strip-avatar');
    if(stripAvatar && !stripAvatar._wired){
      stripAvatar._wired = true;
      stripAvatar.onclick = () => { try { this.show('menu-profile'); } catch(e){} };
    }

    if(nameEl){
      /* Same rule as the card, and for the same reason. This is the strip
         version of the profile card, and it had its own copy of the bug: it
         printed the stored name while the card printed the account name, so
         the two halves of the same screen disagreed. Where an account exists,
         its username wins. */
      const auth = window.Auth;
      const signedIn = !!(auth && typeof auth.loggedIn === 'function' && auth.loggedIn());
      nameEl.textContent = (signedIn && auth.user ? (auth.user.username || '') : '')
        || s.playerName || 'Player';
    }
    if(clanEl){
      clanEl.textContent = s.playerClan ? '[' + s.playerClan + ']' : '';
    }
    const trophyEl = document.querySelector('#profile .profile-trophy');
    const trophyCount = (s.trophyCount || 0);
    if(trophyEl) trophyEl.style.display = trophyCount > 0 ? '' : 'none';
    if(cashEl) cashEl.textContent = (s.cash||0);
    if(goldEl) goldEl.textContent = (s.gold||0);
    if(coinEl) coinEl.textContent = (s.coins||0);
    const profileEl = document.getElementById('profile');
    if(profileEl) profileEl.onclick = (e) => {
      if(e.target.closest('.profile-name')) return;
      /* CONTROLS INSIDE THE HEADER OWN THEIR CLICK.
         This handler opens the profile card for any click that bubbles out of
         #profile, and the gear, the trophy roadmap button and the avatar are
         all INSIDE #profile. Their handlers run first, then this one ran last
         and replaced whatever they had just opened - which is why the settings
         gear on the main menu showed the profile card. A target that has its
         own screen (or its own data-open) must not fall through to here. */
      if(e.target.closest('.profile-strip-avatar, .trophy-menu-btn, [data-open]')) return;
      Audio.click();
      this.show('menu-profile');
      this._renderProfileCard();
    };
  },
  bumpStat(key, n){
    try{
      const s = this.settings;
      s.stats = s.stats || {};
      if(key === 'createdAt' && !s.stats.createdAt) s.stats.createdAt = Date.now();
      else s.stats[key] = (s.stats[key] || 0) + (n || 1);
      saveSettings(s);
    }catch(e){}
  },
  _renderProfileCard(){
    const s = this.settings;
    s.stats = s.stats || {};
    if(!s.stats.createdAt) s.stats.createdAt = Date.now();
    /* A signed-in account has a real date on the server. A guest's starts at
       their first launch (stamped in init), not at the first look at this card. */
    const authCreated = (window.Auth && Auth.user && Auth.user.createdAt) || 0;
    if(authCreated && authCreated !== s.stats.createdAt){ s.stats.createdAt = authCreated; try { saveSettings(s); } catch(e){} }
    const nameEl = document.getElementById('pcard-name-text');
    const clanEl = document.getElementById('pcard-clan');
    const accEl = document.getElementById('pcard-account');
    /* ONE NAME. NEVER TWO.

       This used to print the locally generated nickname as the heading and let
       the account line underneath print the real one, so a signed-in player saw
       a bold "Player8459" with "Account: Vostok" under it. Two names for one
       person is not a feature, and it read as a bug because it was one.

       So the heading shows whichever single name applies, and the line below is
       a status rather than a second name: "Guest" while playing without an
       account, nothing at all once there is one — because by then the heading
       is already the account name and repeating it underneath adds nothing. */
    const auth = window.Auth;
    const signedIn = !!(auth && typeof auth.loggedIn === 'function' && auth.loggedIn());
    const username = signedIn && auth.user ? (auth.user.username || '') : '';
    if(nameEl) nameEl.textContent = username || s.playerName || 'Player';
    if(clanEl) clanEl.textContent = s.playerClan ? '[' + s.playerClan + ']' : '';
    if(accEl){
      const status = signedIn ? '' : 'Guest';
      accEl.textContent = status;
      accEl.classList.toggle('hidden', !status);
    }
    const trophyEl = document.querySelector('#menu-profile .profile-trophy');
    const trophyCount = (s.trophyCount || 0);
    if(trophyEl) trophyEl.style.display = trophyCount > 0 ? '' : 'none';

    /* ONE control opens the menu, and it is the avatar.

         The second box beside it — a dashed "add trophy" slot — is gone. It
         duplicated the avatar's job, it could not add anything (trophies are
         earned in a match, not attached by hand), and it pushed the player's
         name a whole 64px to the right for nothing. It is not merely
         un-referenced here: the element is out of the markup, so nothing in
         this file looks for it any more and the two files cannot disagree about
         how many controls this row has. */
      const avatar = document.getElementById('pcard-avatar');
      const pop = document.getElementById('pcard-trophy-pop');
      if(pop){
      const roster = (typeof getTrophyCatalog === 'function') ? getTrophyCatalog() : [];
      const owned = new Set((typeof ownedTrophyIds === 'function') ? ownedTrophyIds() : (s.trophyOwnedIds || []));
      const equippedId = (typeof getEquippedTrophyId === 'function') ? getEquippedTrophyId() : null;

      /* OWNED FIRST, THEN EVERYTHING ELSE, AND NOTHING PADDED IN.

         The old build padded the grid out to a minimum of sixteen cells so it
         would not look empty. That invented trophies that do not exist: the
         catalogue is supposed to be "every trophy in the game, locked ones
         included", and padding it with blanks makes a player who owns one of
         two think there are sixteen to earn. The grid is five across and as
         tall as the list needs, with the scroll doing the rest.

         Every trophy in the catalogue is drawn whatever the player owns — the
         locked ones are what makes the list worth looking at. */
      const ownedList = roster.filter(t => owned.has(t.id));
      const lockedList = roster.filter(t => !owned.has(t.id));
      const ordered = ownedList.concat(lockedList);

      /* The avatar slot is written by _paintAvatar, which both slots share, so
         the badge on the main menu and this card cannot show two different
         pictures and equipping one updates the other. */
      this._paintAvatar();

      /* THE CELL IS THE EQUIP BUTTON.

         Owned cells are gold and clickable; locked cells are dark grey and
         shake when clicked, because a locked trophy that silently ignores the
         click reads as a broken menu rather than as a trophy you have not
         earned. The chosen one carries `.equipped` and an ON badge. */
      pop.innerHTML =
        '<div class="trophy-grid">' + ordered.map(t => {
          const isOwned = owned.has(t.id);
          const isOn = isOwned && t.id === equippedId;
          const note = isOn ? ' — equipped'
                    : isOwned ? ' — click to equip'
                    : (t.hint ? ' — ' + t.hint + ' (locked)' : ' — locked');
          return '<div class="trophy-cell' + (isOwned ? ' owned' : ' locked') + (isOn ? ' equipped' : '') + '"' +
                   ' data-trophy="' + escAttr(t.id) + '"' +
                   ' title="' + escAttr(t.name + note) + '">' +
            (isOn ? '<span class="trophy-cell-on" aria-hidden="true">ON</span>' : '') +
            '<img class="trophy-cell-icon" src="' + t.icon + '" alt="" draggable="false">' +
            '<span class="trophy-cell-name">' + escAttr(t.name) + '</span>' +
          '</div>';
        }).join('') + '</div>' +
        '<div class="trophy-pop-foot">' +
          (owned.size
            ? owned.size + ' of ' + roster.length + ' earned — click one to wear it'
            : 'None earned yet — they unlock as you play') +
        '</div>';

      const grid = pop.querySelector('.trophy-grid');
      if(grid){
        grid.onclick = (e) => {
          const cell = e.target.closest('.trophy-cell');
          if(!cell) return;
          const id = cell.getAttribute('data-trophy');
          if(!id) return;
          if(!owned.has(id)){
            Audio.click();
            cell.classList.remove('denied');
            void cell.offsetWidth;
            cell.classList.add('denied');
            return;
          }
          if(typeof setEquippedTrophy !== 'function' || !setEquippedTrophy(id)) return;
          Audio.click();
          /* Move the ring in place instead of re-running _renderProfileCard.
             Re-rendering would rebind the document-level dismiss listener below
             on every click, and the menu would start needing two clicks to
             close after a few equips. */
          pop.querySelectorAll('.trophy-cell').forEach(c => {
            const on = c.getAttribute('data-trophy') === id;
            c.classList.toggle('equipped', on);
            const badge = c.querySelector('.trophy-cell-on');
            if(on && !badge){
              const b = document.createElement('span');
              b.className = 'trophy-cell-on';
              b.setAttribute('aria-hidden', 'true');
              b.textContent = 'ON';
              c.insertBefore(b, c.firstChild);
            } else if(!on && badge){
              badge.remove();
            }
          });
          this._paintAvatar();
          if(typeof window.refreshAvatarIcons === 'function') window.refreshAvatarIcons();
        };
      }
        '</div>';

      /* THE MENU OPENS AT THE CURSOR.

         Opened from the click point rather than from the avatar's box, and
         FLIPPED when it would run off an edge. Both halves matter: anchored to
         the box it can only ever appear in one place, and near the right-hand
         edge of the window a naive left/top drops it off-screen, which is how
         "click the trophy and nothing happens" is reported. */
      const canPop = () => !document.fullscreenElement && !(this.game && this.game.running);
      const place = (cx, cy) => {
        const r = pop.getBoundingClientRect();
        const w = r.width || 300, h = r.height || 200;
        const GAP = 14;
        let x = cx + GAP, y = cy + GAP;
        if(x + w > window.innerWidth - 8) x = Math.max(8, cx - GAP - w);
        if(y + h > window.innerHeight - 8) y = Math.max(8, cy - GAP - h);
        pop.style.left = Math.round(x) + 'px';
        pop.style.top = Math.round(y) + 'px';
      };
      const open = (cx, cy) => {
        if(!canPop()) return;
        pop.classList.remove('hidden');
        /* Measured AFTER it is shown, so the flip uses its real size — a menu
           measured while display:none is 0x0 and always thinks it fits. */
        place(cx, cy);
      };
      const close = () => pop.classList.add('hidden');

      const toggleAt = (e) => {
        e.stopPropagation();
        if(pop.classList.contains('hidden')) open(e.clientX, e.clientY);
        else close();
      };
      if(avatar){ avatar.onclick = toggleAt; }

      /* Click-away and Escape both dismiss it. Left open it covers the very
         stats it is describing, and there is no other way back to the screen
         underneath. */
      this._trophyDismiss = (e) => {
        if(pop.contains(e.target) || (avatar && avatar.contains(e.target))) return;
        close();
      };
      document.addEventListener('pointerdown', this._trophyDismiss, true);
      this._trophyEscape = (e) => { if(e.key === 'Escape') close(); };
      document.addEventListener('keydown', this._trophyEscape);

      /* Close it when the screen itself goes away, or the listener outlives the
         overlay and the next profile visit stacks a second one on top. */
      const card = pop.closest('#menu-profile');
      if(card && !card._trophyHooked){
        card._trophyHooked = true;
        const obs = new MutationObserver(() => {
          if(card.classList.contains('hidden')) this._closeTrophyMenu();
        });
        obs.observe(card, { attributes: true, attributeFilter: ['class'] });
      }
    }
    if(accEl){
      /* Same rule as the heading, for the same reason.

         This is the line that actually reached the screen. _renderProfileCard
         sets the status correctly, but this function runs afterwards and wrote
         "Account: <username>" into the same element, directly underneath a
         heading showing the generated nickname — which is exactly the two-name
         card that was reported. Fixing only the first writer left this one to
         put it straight back.

         The heading owns the name. This line is a status, and when there is an
         account there is nothing to say, because the heading is already it. */
      const logged = typeof Auth !== 'undefined' && Auth.loggedIn ? Auth.loggedIn() : false;
      const status = logged ? '' : 'Guest';
      accEl.textContent = status;
      accEl.classList.toggle('hidden', !status);
    }
    const tanksOwned = (s.unlockedTanks || ['coolbuddy']).length;
    const totalTanks = typeof TANKS === 'object' ? Object.keys(TANKS).filter(k => k !== 'tankdisplay' && k !== 'dummy').length : 0;
    const playSec = s.stats.playSec || 0;
    const h = Math.floor(playSec / 3600), m = Math.floor((playSec % 3600) / 60), sec = playSec % 60;
    const playStr = (h ? h + 'h ' : '') + (m || h ? m + 'm ' : '') + sec + 's';
    const created = new Date(s.stats.createdAt).toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' });
    const cash = s.cash || 0, gold = s.gold || 0, coins = s.coins || 0;
    const grid = document.getElementById('pcard-grid');
    if(grid){
      grid.innerHTML =
        this._statTile('Account created', created) +
        this._statTile('Time played', playStr) +
        this._statTile('Tanks owned', tanksOwned + ' / ' + totalTanks) +
        this._statTile('Battles', (s.stats.battles || 0) + '', 'trophy') +
        this._statTile('Victories', (s.stats.wins || 0) + '', 'star') +
        '<div class="stat-tile"><div class="stat-label">Gold</div><div class="stat-value"><img class="cur-img cur-lg" src="assets/currency/gold.webp" alt="gold"> ' + gold + '</div></div>' +
        '<div class="stat-tile"><div class="stat-label">Cash</div><div class="stat-value"><img class="cur-img cur-lg" src="assets/currency/cash.webp" alt="cash"> ' + cash + '</div></div>' +
        '<div class="stat-tile"><div class="stat-label">Coins</div><div class="stat-value"><img class="cur-img cur-lg" src="assets/currency/coin.webp" alt="coins"> ' + coins + '</div></div>';
    }
  },
  /* The icon argument used to be an emoji character. Emoji are a font, not an
     icon: they change shape per OS, carry their own colour and ignore the tile's
     tint. These are the same two glyphs drawn as inline SVG at currentColor. */
  _statTile(label, value, icon){
    const P = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    const shapes = {
      trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5.5H4.5V8A3.5 3.5 0 0 0 8 11.5M17 5.5h2.5V8A3.5 3.5 0 0 1 16 11.5"/><path d="M12 14v3M9 20h6M10 17h4"/>',
      star:   '<path d="m12 3.4 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.6l5.9-.9z"/>',
    };
    const svg = (icon && shapes[icon]) ? '<svg class="stat-ico" viewBox="0 0 24 24" ' + P + '>' + shapes[icon] + '</svg>' : '';
    return '<div class="stat-tile"><div class="stat-label">' + svg + label + '</div><div class="stat-value">' + value + '</div></div>';
  },
  showHUD(){
    if(this._shopTimer){ clearInterval(this._shopTimer); this._shopTimer = null; }
    // A match is starting: drop the menu preview (garage or legacy) so the
    // hidden canvas stops rendering behind the game.
    if(window.Garage) Garage.stop();
    this._stopMainPreview();
    document.querySelectorAll('.menu').forEach(m=> m.classList.add('hidden'));
    document.querySelectorAll('.menu').forEach(m=> m.classList.remove('cinematic-menu'));
    const overlay = document.getElementById('menu-transition-overlay');
    if(overlay){ overlay.classList.remove('cinematic-fade-in','cinematic-fade-out','flash'); overlay.style.display = 'none'; }
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('ui-layer').classList.add('game-active');
  },

  toast(msg){
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(()=> t.classList.add('hidden'), 5000);
  },

  /* ---------- background images (auto-detect; falls back to gradient) ---------- */
  _applyBackgrounds(){
    const tryImg = (url, el)=>{
      const i = new Image();
      i.onload = ()=>{ el.style.backgroundImage = `linear-gradient(rgba(10,10,10,.55),rgba(10,10,10,.75)), url(${url})`; el.style.backgroundSize='cover'; el.style.backgroundPosition='center'; };
      i.onerror = ()=>{};
      i.src = url;
    };
    tryImg('assets/ui/menu-background.webp', document.getElementById('menu-main'));
    tryImg('assets/ui/menu-background.webp', document.getElementById('menu-multiplayer'));
  },

  /* ---------- free roam ---------- */
  _startFreeRoam(){
    if(typeof NakamaNet === 'undefined'){
      this.toast('Nakama not available — use Battle Mode → Private Room');
      return;
    }
    if(!NakamaNet.socket || !NakamaNet.socket.isConnected){
      this.toast('Connecting to world server...');
      NakamaNet.connectSocket().then(() => {
        this.game.startFreeRoam();
      }).catch(e => {
        this.toast('Could not connect: ' + (e.message || 'server offline'));
      });
      return;
    }
    this.game.startFreeRoam();
  },

  /* ---------- wiring ---------- */
  _wireButtons(){
    document.querySelectorAll('[data-open]').forEach(b=>{
      b.onclick = ()=>{
        const t = b.dataset.open;
        if(t==='singleplayer'){ this.game.startSingleplayer(); return; }
        /* TRAINING starts a mode on the Testgrounds map, exactly like
           singleplayer starts one on the voted map. It is not a .menu panel,
           so falling through to show('menu-training') would hide every screen
           and reveal nothing. js/tutorial.js owns the lesson; it starts it on
           the first run and leaves free practice once it is finished. */
        if(t==='training'){
          if(typeof Tutorial !== 'undefined' && Tutorial.startTraining){
            /* Unfinished -> the lesson. Finished -> free practice, because a
               player who has passed it asked for the range, not the course. */
            Tutorial.startTraining(!Tutorial.isDone());
          }
          return;
        }
        /* FOUNDRY IS AN OVERLAY, NOT A PANEL. There is no #menu-foundry for
           show() to reveal: js/research.js owns that screen (its own back
           control, its own Escape handling, its own scroll). Falling through
           to show() would hide every menu and display nothing at all. */
        if(t==='workshop'){
          if(typeof Research !== 'undefined' && Research.openPanel) Research.openPanel();
          else this.toast('Workshop is not ready yet');
          return;
        }
        if(t==='clans'){
          // If already in a clan, go straight to the clan UI layout
          if(this._clanData){
            this.show('menu-clan-ui');
            this._renderClanUI();
            return;
          }
          this.show('menu-clans');
          return;
        }
        this.show('menu-'+t);
      };
    });
    document.querySelectorAll('[data-back]').forEach(b=>{
      b.onclick = ()=>{
        let t = b.dataset.back;
        /* Back controls are lifted out of their menu into the top-left slot, so
           closest() no longer finds it -- fall back to the owner id recorded at
           lift time, or the collections screen would forget it was opened from
           the platoon and drop the player on the main menu instead. */
        const cur = b.closest('.menu') || (b._mtlBackHome ? document.getElementById(b._mtlBackHome) : null);
        if(t === 'menu-main' && cur && cur.id === 'menu-collections' && this._platoonReturn){
          t = 'menu-platoon';
        }
        if(t === 'menu-main') this._platoonReturn = false;
        this.show(t);
      };
    });

    // platoon button
    const platoonBtn = document.getElementById('btn-platoon');
    if(platoonBtn) platoonBtn.onclick = ()=>{
      Audio.click();
      this.show('menu-platoon');
    };

    // multiplayer screen
    document.getElementById('btn-host-room').onclick = ()=>{
      this.hostCfg.code = Net.staticCode();
      this._refreshHostCode();
      this._refreshMapChoice();
      this.show('menu-host');
    };
    document.getElementById('btn-join-room').onclick = async ()=>{
      this.show('menu-join');
      const list = document.getElementById('room-list');
      list.innerHTML = '<div class="muted">Searching for public rooms…</div>';
      const rooms = await Net.listPublicRooms();
      if(!rooms.length){
        list.innerHTML = '<div class="muted">No public rooms found.<br>You can host one, or join a hidden room with a code.</div>';
        return;
      }
      list.innerHTML='';
      rooms.forEach(r=>{
        const row = document.createElement('div'); row.className='room-row';
        row.innerHTML = `<div><div class="rn">Room ${r.code}</div><div class="rm">${r.name||'Public'} • ${r.count||0}/${r.max||8}</div></div><div>Join →</div>`;
        row.onclick = ()=> this.game.startClient(r.code);
        list.appendChild(row);
      });
    };
    document.getElementById('btn-join-hidden').onclick = ()=> this.show('menu-join-hidden');

    // host settings
    document.querySelectorAll('.seg-opt').forEach(o=>{
      o.onclick = ()=>{
        o.parentElement.querySelectorAll('.seg-opt').forEach(x=>x.classList.remove('active'));
        o.classList.add('active');
        this.hostCfg.isPublic = (o.dataset.vis === 'public');
        document.getElementById('host-code-row').classList.toggle('hidden', this.hostCfg.isPublic);
      };
    });
    // host gamemode toggle (Deathmatch / Gladiator)
    const hostModeSeg = document.getElementById('host-gamemode-seg');
    if(hostModeSeg){
      hostModeSeg.querySelectorAll('.seg-opt').forEach(o=>{
        o.onclick = ()=>{
          hostModeSeg.querySelectorAll('.seg-opt').forEach(x=>x.classList.remove('active'));
          o.classList.add('active');
          this.hostCfg.gamemode = o.dataset.mode;
        };
      });
    }
    document.getElementById('host-maxplayers').oninput = e=> this.hostCfg.maxPlayers = Math.max(1,Math.min(20,+e.target.value||1));
    document.getElementById('host-fakeplayers').oninput = e=> this.hostCfg.fakePlayers = Math.max(0,Math.min(20,+e.target.value||0));
    document.getElementById('host-code').onclick = ()=> this._copyCode();
    document.getElementById('btn-copy-link').onclick = ()=> this._copyInviteLink();
    document.getElementById('btn-start-host').onclick = ()=>{
      this.game.setUseCustomMap(this.hostCfg.useCustomMap);
      this.game.startHost(this.hostCfg);
    };
    // map choice in host screen
    const mapBig = document.getElementById('host-map-big');
    const mapMine = document.getElementById('host-map-mine');
    if(mapBig) mapBig.onclick = ()=>{ this.hostCfg.useCustomMap=false; this._refreshMapChoice(); };
    if(mapMine) mapMine.onclick = ()=>{ this.hostCfg.useCustomMap=true; this._refreshMapChoice(); };

    // hidden join
    document.getElementById('btn-connect-hidden').onclick = ()=>{
      const code = document.getElementById('hidden-code-input').value.trim().toUpperCase();
      if(code.length<4){ this.toast('Enter a valid code'); return; }
      this.game.startClient(code);
    };
    document.getElementById('bigmap-close').onclick = ()=>{
      document.getElementById('bigmap').classList.add('hidden');
      if(this.game && this.game._needsPointerLock && this.game._needsPointerLock()){
        const c = this.game.renderer && this.game.renderer.domElement;
        if(c) c.requestPointerLock();
      }
    };
      document.getElementById('minimap-btn').onclick = ()=> this.game.toggleBigMap();
      document.getElementById('menu-btn').onclick = ()=>{
        if(this.game && this.game.running){
          this.game._showScoreboard();
        } else {
          this.toggleEsc();
        }
      };
    // Scoreboard bottom buttons
    var sbResume = document.getElementById('sb-resume');
    if(sbResume) sbResume.onclick = ()=> document.getElementById('scoreboard-overlay').classList.add('hidden');
    var sbExit = document.getElementById('sb-exit');
    if(sbExit) sbExit.onclick = ()=>{
      document.getElementById('scoreboard-overlay').classList.add('hidden');
      if(this.game) this.game.leaveToMenu();
    };
    /* The shop's Buy and Back are wired where they are used, in _showShopBuy
       and _shopReceive. There used to be a block here looking up
       `shop-buy-cancel` and `shop-receive-ok` — neither id has ever existed in
       the markup, so it never bound anything. Removed rather than left as a
       rule that reads like it is doing something. */

    // Play buttons
    const btnPlay = document.getElementById('btn-play');
    if(btnPlay) btnPlay.onclick = ()=> this.startSelectedGamemode();
    
    // Gamemode button
    const btnGamemode = document.getElementById('btn-gamemode');
    if(btnGamemode) btnGamemode.onclick = ()=> this.show('menu-gamemode-select');
    
    // Gamemode squares (legacy)
    document.querySelectorAll('.gamemode-square').forEach(square => {
      square.onclick = ()=> this._selectGamemode(square.dataset.gamemode);
    });
    // Fullscreen gamemode cards
    document.querySelectorAll('.gm-card').forEach(card => {
      card.onclick = ()=> this._selectGamemode(card.dataset.gamemode);
    });
    /* TRAINING IS NOT A MODE. Clicking its card opens the two choices instead of
       selecting anything: the lesson (always the course) and free practice on
       the same Testgrounds range with no objectives. Both close the menu first,
       because startTutorial starts a battle and a panel left open would sit on
       top of the tank — the same rule the settings Tutorial button follows. */
    const trainCard = document.getElementById('gm-card-training');
    if(trainCard){
      trainCard.addEventListener('click', (e)=>{
        if(e.target.closest('.gm-train-btn')) return;
        if(Audio && Audio.click) Audio.click();
        trainCard.classList.toggle('train-open');
      });
      const startTrain = (withTutorial) => {
        if(!(window.Tutorial && Tutorial.startTraining)){ this.toast('Training is not available'); return; }
        trainCard.classList.remove('train-open');
        this.show('menu-main');
        Tutorial.startTraining(withTutorial);
      };
      const tutBtn = document.getElementById('gm-train-tutorial');
      if(tutBtn) tutBtn.onclick = (e)=>{ e.stopPropagation(); if(Audio && Audio.click) Audio.click(); startTrain(true); };
      const testBtn = document.getElementById('gm-train-test');
      if(testBtn) testBtn.onclick = (e)=>{ e.stopPropagation(); if(Audio && Audio.click) Audio.click(); startTrain(false); };
      /* Leaving the screen drops the open panel, so coming back never shows the
         two buttons floating over a card nobody clicked. */
      document.addEventListener('click', (e)=>{
        if(!trainCard.contains(e.target)) trainCard.classList.remove('train-open');
      }, true);
    }
    /* Only modes that actually have a card can be selected. This also stops a
       mode card being clicked while the map vote is open, which used to stack a
       second mode start on top of the one already loading. */
    document.querySelectorAll('.gamemode-square').forEach(sq => {
      if(!document.querySelector('.gm-card[data-gamemode="' + sq.dataset.gamemode + '"]')){
        sq.classList.add('disabled');
        sq.title = 'Not available yet';
      }
    });
    /* ------------------------------------------------------------------
       THE ONE PLAYABLE MODE

       Capture the Circle is the only finished mode, so it is the only one
       offered. The others are commented out of index.html; this is the second
       half of that lock, and it matters because the mode is persisted.

       Without it, a player who selected Sandbox in a previous session still has
       'sandbox' in localStorage. Their cards are gone, so nothing can change
       the selection, but PLAY would still read the stored value and start a
       mode they cannot see and that cannot end -- pressing PLAY then appears to
       do nothing at all, which is exactly the "game is broken" symptom.

       Note that merely changing the FALLBACK is not enough. The stored value
       has to be validated against the modes that actually have a card, or it
       wins and the lock does nothing. That was the first version of this fix and
       it did not work.

       To re-enable a mode: uncomment its card in index.html. Nothing else here
       needs changing. */
    const storedMode = localStorage.getItem('tankparty_gamemode');
    const modeAvailable = (m) => !!document.querySelector('.gm-card[data-gamemode="' + m + '"]');
    this._selectedGamemode = (storedMode && modeAvailable(storedMode))
      ? storedMode
      : 'captureTheCircle';
    if(storedMode && !modeAvailable(storedMode)){
      console.warn('[gamemode] stored mode "' + storedMode + '" is no longer available, using captureTheCircle');
      localStorage.setItem('tankparty_gamemode', 'captureTheCircle');
    }
    this._syncGamemodeIcon();
    document.querySelectorAll('.gamemode-square').forEach(sq =>
      sq.classList.toggle('active', sq.dataset.gamemode === this._selectedGamemode)
    );
    document.querySelectorAll('.gm-card').forEach(c =>
      c.classList.toggle('selected', c.dataset.gamemode === this._selectedGamemode)
    );
    // Gladiator result overlay buttons
    const gladPlay = document.getElementById('glad-play-btn');
    if(gladPlay) gladPlay.onclick = ()=>{
      document.getElementById('glad-result').classList.add('hidden');
      try {
        if(this.game) this.game.startGladiator();
      } catch(err){
        // Never dead-end the player on a failed restart: drop back to the menu.
        console.error('Play again failed:', err);
        try { if(this.game) this.game.leaveToMenu(); } catch(e2){ console.error('menu fallback:', e2); }
        this.toast('Could not restart — back to menu');
      }
    };
    const gladWatch = document.getElementById('glad-watch-btn');
    if(gladWatch) gladWatch.onclick = ()=>{
      document.getElementById('glad-result').classList.add('hidden');
      if(this.game && this.game._startSpectate) this.game._startSpectate();
    };
    const gladExit = document.getElementById('glad-exit-btn');
    if(gladExit) gladExit.onclick = ()=>{
      try { if(this.game) this.game.leaveToMenu(); }
      catch(err){
        console.warn('Exit to menu failed:', err);
        document.getElementById('glad-result').classList.add('hidden');
        this.show('menu-main');
      }
    };
    // Free Roam / Battle Mode (index.html)
    const btnPlayFree = document.getElementById('btn-play-freeroam');
    if(btnPlayFree) btnPlayFree.onclick = ()=>{ if(this.game) this._startFreeRoam(); };
    const btnPlayBattle = document.getElementById('btn-play-battle');
    if(btnPlayBattle) btnPlayBattle.onclick = ()=> this.show('menu-battle-select');
    const btnBattleSP = document.getElementById('btn-battle-sp');
    if(btnBattleSP) btnBattleSP.onclick = ()=>{
      if(!this.game) return;
      const self = this;
      MapVoting.showVote(function(winner){
        self._votedMap = winner;
        self.game.startSingleplayer();
      }, {multiplayer:false, humans:1});
    };
    const btnBattleMP = document.getElementById('btn-battle-mp');
    if(btnBattleMP) btnBattleMP.onclick = ()=> this.show('menu-multiplayer');
    const btnPlayBack = document.getElementById('btn-play-back');
    if(btnPlayBack) btnPlayBack.onclick = ()=> this.show('menu-main');
    // Legacy (tank-party.html)
    const btnPlaySP = document.getElementById('btn-play-sp');
    if(btnPlaySP) btnPlaySP.onclick = ()=>{
      if(!this.game) return;
      const self = this;
      MapVoting.showVote(function(winner){
        self._votedMap = winner;
        self.game.startSingleplayer();
      }, {multiplayer:false, humans:1});
    };
    const btnPlayMP = document.getElementById('btn-play-mp');
    if(btnPlayMP) btnPlayMP.onclick = ()=> this.show('menu-multiplayer');

    // Settings: reset and save&exit
    const btnReset = document.getElementById('btn-settings-reset');
    const btnSaveExit = document.getElementById('btn-settings-saveexit');
    if(btnReset) btnReset.onclick = ()=>{
      this.settings = resetSettings();
      saveSettings(this.settings);
      this._renderBinds();
      this._renderJoystickSettings();
      this._renderAimSettings();
      this._renderViewSettings();
      this._renderXraySettings();
      this._renderCamSettings();
      this._renderGraphicsSettings();
      this._renderOtherSettings();
      this._renderNetSettings();
      this._wireSettingsTabs();
      if(this.game) this.game.applySettings(this.settings);
      this._updateMapHint();
      this.toast('Settings reset to defaults');
    };
    if(btnSaveExit) btnSaveExit.onclick = ()=>{
      saveSettings(this.settings);
      this.show('menu-main');
    };
    /* HUD LAYOUT (Settings > Controls). The editor lives in js/hud-layout.js
       and owns its own screen; this is only the door and the way back. */
    const btnHudEdit = document.getElementById('btn-hud-editor');
    if(btnHudEdit) btnHudEdit.onclick = ()=>{
      if(!window.HudLayout){ this.toast('HUD editor unavailable'); return; }
      saveSettings(this.settings);
      HudLayout.open();
    };
    const btnHudReset = document.getElementById('btn-hud-reset');
    if(btnHudReset) btnHudReset.onclick = ()=>{
      if(window.HudLayout) HudLayout.resetSaved();
      else { this.settings.hudLayout = {v:1, on:false, items:{}}; saveSettings(this.settings); }
    };

    // Preview back button
    const pb = document.getElementById('btn-preview-back');
    if(pb) pb.onclick = ()=>{ this._closePreview(); this.show('menu-main'); };

    // ESC menu buttons
    document.getElementById('esc-yes').onclick = ()=>{ this._closeEsc(); this.game.leaveToMenu(); };
    document.getElementById('esc-no').onclick  = ()=> this._resumeGame();

    // Clan system buttons — both need an account (see _requireAccount)
    document.getElementById('btn-create-clan-menu').onclick = ()=>{
      if(this._requireAccount('create a clan')) this.show('menu-create-clan');
    };
    document.getElementById('btn-search-clans-menu').onclick = ()=>{
      if(this._requireAccount('join a clan')) this.show('menu-search-clans');
    };
    
    // Clan visibility toggle
    document.querySelectorAll('.clan-visibility-seg .seg-opt').forEach(o=>{
      o.onclick = ()=>{
        o.parentElement.querySelectorAll('.seg-opt').forEach(x=>x.classList.remove('active'));
        o.classList.add('active');
      };
    });

    // Create clan submit
    document.getElementById('btn-create-clan-submit').onclick = ()=> this._createClan();

    // Search public clans
    document.getElementById('btn-search-public-clans').onclick = ()=> this._searchPublicClans();
    
    // Join hidden clan
    document.getElementById('btn-join-hidden-clan').onclick = ()=> this._joinHiddenClan();

    // Clan UI actions
    document.getElementById('btn-copy-clan-code').onclick = ()=> this._copyClanCode();
    document.getElementById('btn-leave-clan').onclick = ()=> this._leaveClan();
    document.getElementById('btn-send-chat').onclick = ()=> this._sendChatMessage();
    
    // Chat input enter key
    const chatInput = document.getElementById('clan-chat-input');
    if(chatInput){
      chatInput.onkeydown = (e)=>{
        if(e.code === 'Enter') this._sendChatMessage();
      };
    }
  },

  /* ---------- Tank Preview ---------- */
  _previewRenderer: null,
  _previewScene: null,
  _previewCamera: null,
  _previewTank: null,
  _previewLoopId: null,

  _initPreview(){
    this._closePreview(); // cleanup any previous
    const id = this.settings.selectedTank;
    const def = TANKS[id];
    if(!def) return;

    document.getElementById('preview-name').textContent = def.name;
    document.getElementById('preview-loading').style.display = 'flex';
    const relText = def.magSize ? `Mag ${def.magSize} / Reload ${def.magReload}s (burst ${def.reload}s)` : `Reload ${def.reload}s`;
    document.getElementById('preview-stats').innerHTML =
      `HP ${def.hp} &bull; DMG ${def.damage} &bull; Speed ${def.speed} &bull; ${relText}<br>Mass ${def.mass} &bull; View Range ${def.viewRange}m`;

    const host = document.getElementById('preview-canvas-host');
    const W = host.clientWidth || 480;
    const H = host.clientHeight || 320;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x20242a);
    this._previewScene = scene;

    const cam = new THREE.PerspectiveCamera(40, W/H, 0.1, 100);
    cam.position.set(8, 6, 8);
    cam.lookAt(0, 0, 0);
    this._previewCamera = cam;

    /* Same phone budget as the main-menu preview — see _isLowPowerPreview. */
    const lowPower = this._isLowPowerPreview();
    const renderer = new THREE.WebGLRenderer({antialias: !lowPower, alpha: false});
    renderer.setSize(W, H);
    renderer.setPixelRatio(lowPower ? 1 : Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = !lowPower;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);
    this._previewRenderer = renderer;

    // Lights
    const hemi = new THREE.HemisphereLight(0xdfeaff, 0x55502e, 1.2);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4dc, 1.5);
    sun.position.set(10, 20, 10);
    sun.castShadow = true;
    scene.add(sun);
    scene.add(sun.target);
    const amb = new THREE.AmbientLight(0x6a6a78, 0.5);
    scene.add(amb);

    // Ground plane
    const groundGeo = new THREE.PlaneGeometry(16, 16);
    groundGeo.rotateX(-Math.PI/2);
    const groundMat = Toon.mat({
      color: 0x2a2f2a
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = -0.05;
    ground.receiveShadow = true;
    scene.add(ground);

    // Build tank
    const previewTank = new THREE.Group();
    const bodyMat = Toon.mat({
      color: def.color
    });
    const b = def.body;
    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.l), bodyMat);
    bodyMesh.position.y = b.h/2;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    previewTank.add(bodyMesh);
    try{ previewTank.add(Tank.createOutlineMesh(bodyMesh, null, false)); }catch(e){}
    try{ if(typeof Tank !== 'undefined') Tank.prototype._addCreaseLines.call(null, bodyMesh); }catch(e){}
    // Treads
    const treadMat = Toon.mat({color: 0x222226});
    [-1, 1].forEach(s => {
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, b.l+0.2), treadMat);
      t.position.set(s*(b.w/2+0.05), 0.25, 0);
      t.castShadow = true;
      previewTank.add(t);
    });

    // Turret
    const turretGroup = new THREE.Group();
    const tDef = def.turret;
    const turretMat = Toon.mat({
      color: def.turretColor
    });
    const turretMesh = new THREE.Mesh(new THREE.BoxGeometry(tDef.w, tDef.h, tDef.l), turretMat);
    turretMesh.position.y = tDef.h/2;
    turretMesh.castShadow = true;
    turretGroup.add(turretMesh);
    try{ turretGroup.add(Tank.createOutlineMesh(turretMesh, null, false)); }catch(e){}
    try{ if(typeof Tank !== 'undefined') Tank.prototype._addCreaseLines.call(null, turretMesh); }catch(e){}

    // Barrel
    const barrelMat = Toon.mat({color: 0x2a2a2e});
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(def.barrelR, def.barrelR, def.barrelLen, 10),
      barrelMat
    );
    barrel.rotation.x = Math.PI/2;
    barrel.position.set(0, tDef.h*0.4, tDef.l/2 + def.barrelLen/2);
    barrel.castShadow = true;
    turretGroup.add(barrel);

    turretGroup.position.y = b.h;
    previewTank.add(turretGroup);
    previewTank.position.y = 0;

    scene.add(previewTank);
    this._previewTank = previewTank;

    document.getElementById('preview-loading').style.display = 'none';

    // Animation loop
    let angle = 0;
    const loop = () => {
      this._previewLoopId = requestAnimationFrame(loop);
      angle += 0.008;
      previewTank.rotation.y = angle;
      turretGroup.rotation.y = Math.sin(angle * 0.7) * 0.4;
      renderer.render(scene, cam);
    };
    loop();
  },

  _closePreview(){
    if(this._previewLoopId){
      cancelAnimationFrame(this._previewLoopId);
      this._previewLoopId = null;
    }
    if(this._previewRenderer){
      this._previewRenderer.dispose();
      try { this._previewRenderer.forceContextLoss(); } catch(e){}
      this._previewRenderer = null;
    }
    this._previewScene = null;
    this._previewCamera = null;
    this._previewTank = null;
  },

  /* ---------- Main Menu Inline Preview ---------- */
  _mainPreviewRenderer: null,
  _mainPreviewScene: null,
  _mainPreviewCam: null,
  _mainPreviewTank: null,
  _mainPreviewLoopId: null,
  _mainPreviewTurretGroup: null,

  /* Run _startMainPreview once the menu has actually painted. See the call in
     _postMenuShow: the build is heavy and nothing here waits on it. */
  _scheduleMainPreview(){
    const token = (this._previewToken = (this._previewToken || 0) + 1);
    const run = () => {
      if(token !== this._previewToken) return;              /* superseded */
      const main = document.getElementById('menu-main');
      if(!main || main.classList.contains('hidden')) return; /* left again */
      if(window.Garage && Garage.active && !Garage.warmActive) return;
      try { this._startMainPreview(); } catch(e){ console.warn('Main preview:', e); }
    };
    /* Two frames: the first lets the class change from _postMenuShow lay out,
       the second runs after that layout has been painted. The timeout is the
       fallback for a hidden tab, where rAF does not run at all. */
    setTimeout(() => {
      if(token !== this._previewToken) return;
      if(typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(run));
      else run();
    }, 0);
  },

  /* IS THIS A PHONE / TABLET?

     Asked by both menu previews before they build a WebGL renderer. The menu
     preview is on screen the whole time a player is in the garage, and it was
     building a 2x-pixel-ratio, MSAA, shadow-casting scene at 60 fps — on a phone
     that is several times the cost of an actual battle, spent on a decorative
     turntable. `is-mobile` is set at boot by _detectPlatform, and the media
     query catches a browser that lied about its platform. */
  _isLowPowerPreview(){
    try {
      if(document.body && document.body.classList.contains('is-mobile')) return true;
      if(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
      return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    } catch(e){ return false; }
  },

  _startMainPreview(){
    const host = document.getElementById('main-menu-preview-canvas');
    if(!host) return;

    /* ONE PREVIEW, ALWAYS.

       Every main-menu visit calls this. It builds a whole second WebGLRenderer
       and its own requestAnimationFrame loop. It never used to stop whatever was
       already running first, so returning to the main menu after visiting a
       submenu left the previous renderer AND its loop alive: a full-rate 3D
       render loop rendering into a canvas that had been pulled out of the DOM,
       with its scene, textures and context all retained.

       That is a permanent CPU/GPU tax that compounds on every menu visit, and
       browsers cap live WebGL contexts (around 16). Past the cap the browser
       force-loses the OLDEST context -- which is the MAIN GAME's renderer, not
       the preview's. The result is the main game going black or locking up
       after a certain number of menu visits, which is very hard to connect back
       to browsing menus.

       Stopping first makes the limit structural instead of hopeful: there can
       never be more than one preview renderer, no matter how the player
       navigates. */
    this._stopMainPreview();
    // v1.02: the WoT-style garage IS the main-menu preview. Typing 'garage' in
    // the Codes menu now switches it OFF (stored as '0'), which is the only way
    // to get the old void-tank preview back.
    /* DEV BUILDS ONLY. The hangar is an early-access feature: production
       (tanklg.pages.dev) keeps the classic preview, and the garage appears
       only on the /dev deployment. Localhost and file:// count as dev so the
       feature can be worked on offline. */
    const _devBuild = /\/dev(\/|$)/.test(location.pathname)
      || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
      || location.protocol === 'file:';
    const wantGarage = _devBuild && localStorage.getItem('tankparty_garage_preview') !== '0';
    if(wantGarage && window.Garage){
      const def = TANKS && (TANKS[this.settings.selectedTank] || TANKS.coolbuddy);
      const tankId = def ? this.settings.selectedTank : 'coolbuddy';
      try{
        /* THE LOADING SCREEN'S GARAGE IS THIS ONE.

           boot builds the hangar behind the progress bar (Garage.warmLoadingScreen),
           and that instance is moved in here rather than thrown away and
           rebuilt: same canvas, same textures, same camera, no second 4 MB
           load and no flash of the still at the hand-over. adopt() answers
           false when there is nothing to move -- no warm instance, or the
           player is on a different tank now -- and the normal start takes
           over from there. */
        if(Garage.adopt && Garage.adopt(host, tankId)) return;
        if(Garage.start(host, tankId) !== false) return;
      }catch(e){ console.warn('Garage start failed:', e); }
    }
    this._startMainPreviewLegacy(host);
  },

  async _startMainPreviewLegacy(host){
    if(!host) return;
    const def = TANKS[this.settings.selectedTank];
    if(!def) return;

    /* IN-FLIGHT GUARD.

       This function is `async` and awaits Models.load() before it builds
       anything. It is reachable from three different call sites, and nothing
       stopped two of them overlapping. When they did:

         * two WebGLRenderers were created and left in the DOM at once
         * two rAF loops ran forever
         * _stopMainPreview() only cancels the loop id it knows about, so the
           other one survived -- running full time forever, rendering into a
           canvas nobody can see, with its scene and renderer retained

       Two rAF loops each rendering a full 3D tank plus a leaked WebGL context
       is a permanent CPU tax that gets worse every time the tank selection is
       opened, and it presents as the menu getting slower and slower and then
       hanging. Bailing out if another start is already in progress costs
       nothing: the one that is running is building the thing we want. */
    if(this._mainPreviewStarting){
      return;
    }
    this._mainPreviewStarting = true;
    try {
      await this._startMainPreviewLegacyInner(host, def);
    } finally {
      /* Always cleared, including on a throw. A guard left set by a failed
         start would permanently disable the preview instead. */
      this._mainPreviewStarting = false;
    }
  },

  /* Find the node the preview's aim loop is allowed to yaw: an actual turret,
     named as such by the exporter. Returns null when the model has no separate
     turret, which is the common case, and null means "leave the tank alone"
     rather than "yaw whatever is handy". */
  _findPreviewTurret(root){
    let found = null;
    try {
      root.traverse(o => {
        if(found || !o.name) return;
        if(/turret|tur[^a-z]/i.test(String(o.name))) found = o;
      });
    } catch(e){}
    return found;
  },

  async _startMainPreviewLegacyInner(host, def){
    const W = host.clientWidth || 320;
    const H = host.clientHeight || 220;

    const scene = new THREE.Scene();
    scene.background = null;
    this._mainPreviewScene = scene;

    const previewDist = 7, previewH = previewDist*0.78+3;
    const cam = new THREE.PerspectiveCamera(55, W/H, 0.1, 100);
    cam.position.set(0, previewH, -previewDist);
    cam.lookAt(0, 1.2, 0);
    this._mainPreviewCam = cam;

    /* ONE PIXEL PER CSS PIXEL ON A PHONE. The preview is a tank on an empty
       floor behind a menu: at DPR 2 on a 1080p phone that is 4x the fragments
       for detail nobody can resolve through a blur of menu panels, and it was
       the single biggest reason the garage stuttered. Desktop keeps its 2x and
       MSAA exactly as before. */
    const lowPower = this._isLowPowerPreview();
    const renderer = new THREE.WebGLRenderer({antialias: !lowPower, alpha: true});
    renderer.setClearColor(0x000000, 0);
    renderer.setSize(W, H);
    renderer.setPixelRatio(lowPower ? 1 : Math.min(devicePixelRatio, 2));
    host.innerHTML = '';
    host.appendChild(renderer.domElement);
    this._mainPreviewRenderer = renderer;
    this._mainPreviewLowPower = lowPower;

    const hemi = new THREE.HemisphereLight(0xdfeaff, 0xbbbbbb, 0.8);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(10, 20, 10);
    scene.add(sun);
    const amb = new THREE.AmbientLight(0xaaaaaa, 0.6);
    scene.add(amb);

    const previewTank = new THREE.Group();
    this._mainPreviewTank = previewTank;
    this._mainPreviewTurretGroup = null;
    this._mainPreviewTrails = [];
    
    /* THE SAME TANK AS EVERYWHERE ELSE. This used to load the raw GLB and frame
       it by hand, so the main menu showed a different object from the battle and
       the tank menu (no outlines, no style, no sprays). It now builds the very
       same Tank class both of those use, then fits it to the preview. */
    let modelLoaded = false;
    let tankObj = null;
    try {
      tankObj = new Tank(Object.assign({}, def, { playAnims: false }), { physicsWorld: null, materials: 'webgl', meshOutlines: true });
    } catch(err){ console.warn('Preview tank build failed:', err); tankObj = null; }
    if(tankObj && tankObj.root){
      this._mainPreviewTankObj = tankObj;
      if(tankObj._overlayGroup) tankObj._overlayGroup.visible = false;
      tankObj.root.position.set(0, 0, 0);
      const fit = new THREE.Group();
      fit.add(tankObj.root);
      previewTank.add(fit);
      const frame = () => {
        fit.scale.setScalar(1); fit.position.set(0, 0, 0); fit.updateMatrixWorld(true);
        let box = new THREE.Box3().setFromObject(tankObj.root);
        const size = box.getSize(new THREE.Vector3());
        const footprint = Math.max(size.x, size.z);
        if(footprint > 0.001){ fit.scale.setScalar(4.4 / footprint); fit.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(tankObj.root); }
        const c = box.getCenter(new THREE.Vector3());
        fit.position.set(-c.x, -c.y, -c.z);
      };
      frame();
      const ready = (tankObj._modelReady && tankObj._modelReady.then) ? tankObj._modelReady : Promise.resolve();
      ready.catch(() => null).then(() => {
        if(this._mainPreviewTank !== previewTank) return;
        frame();
        try { if(window.TankStyles && TankStyles.applyToPreview) TankStyles.applyToPreview(fit, def.id); } catch(e){}
        try { if(window.TankSprays) TankSprays.apply(tankObj, { preview: true }); } catch(e){}
      });
      modelLoaded = true;
    }

    if(!modelLoaded){
      // Fallback to box tank
      const bodyMat = Toon.mat({color: def.color});
      const b = def.body;
      const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.l), bodyMat);
      bodyMesh.position.y = b.h/2;
      bodyMesh.castShadow = true;
      previewTank.add(bodyMesh);
      try{ previewTank.add(Tank.createOutlineMesh(bodyMesh, null, false)); }catch(e){}
    try{ if(typeof Tank !== 'undefined') Tank.prototype._addCreaseLines.call(null, bodyMesh); }catch(e){}
    }
    
    scene.add(previewTank);
    let trailTimer = 0;
    let turretAim = 0;
    let turretTimer = 0;

    let t = 0;
    let heading = 0;
    const turnSpeed = 1.5;
    /* Draw every other frame on a phone — see the renderer above. The UPDATE
       still runs every frame, so the tank drives at the same speed it always
       did; only the GPU work is halved. */
    let skipDraw = false;

    const loop = () => {
      if(!this._mainPreviewTrails){ cancelAnimationFrame(this._mainPreviewLoopId); return; }
      this._mainPreviewLoopId = requestAnimationFrame(loop);
      t += 0.016;

      const fwd = Math.max(0.02, 0.4 + 0.55 * Math.sin(t * 0.05));
      let turnDir = 0;
      const turnPulse = Math.sin(t * 0.045) + Math.sin(t * 0.033) + Math.sin(t * 0.019);
      if(Math.abs(turnPulse) > 2.15) turnDir = Math.sign(turnPulse) * 0.6;
      heading += turnDir * turnSpeed * 0.016;
      const sx = Math.sin(heading) * fwd * 3.5 * 0.016;
      const sz = Math.cos(heading) * fwd * 3.5 * 0.016;
      const px = previewTank.position.x + sx;
      const pz = previewTank.position.z + sz;
      previewTank.position.set(px, 0, pz);
      previewTank.rotation.y = heading;
      turretTimer += 0.016;
      if(turretTimer > 2.5 + Math.sin(t * 0.11) * 1.2){
        turretTimer = 0;
        turretAim = Math.sin(t * 0.23) * 0.9 + Math.sin(t * 0.09) * 0.3;
      }
      const turret = this._mainPreviewTurretGroup;
      if(turret) turret.rotation.y += (turretAim - turret.rotation.y) * 0.045;

      cam.position.lerp(new THREE.Vector3(
        px - Math.sin(heading) * previewDist,
        previewH,
        pz - Math.cos(heading) * previewDist
      ), 0.08);
      cam.lookAt(px, 1.2, pz);

      // Track trails
      const spd = Math.abs(fwd) * 3.5;
      if(spd > 0.5){
        trailTimer += 0.016;
        if(trailTimer >= Math.max(0.05, 0.8 / spd)){
          trailTimer = 0;
          if(!Menu._trailGeo){
            Menu._trailGeo = new THREE.BoxGeometry(0.35, 0.02, 0.5);
          }
          const off = def.body.w/2 + 0.05;
          const back = -def.body.l/2;
          const ch = Math.cos(heading), sh = Math.sin(heading);
          const order = this._mainPreviewTrails.length;
          [-1, 1].forEach(side => {
            const mat = new THREE.MeshBasicMaterial({color:0x1a1a1a, transparent:true, opacity:0.45, depthWrite:false});
            const mesh = new THREE.Mesh(Menu._trailGeo, mat);
            mesh.position.set(px + side*off*ch + back*sh, 0.01, pz - side*off*sh + back*ch);
            mesh.rotation.y = heading;
            mesh.renderOrder = order;
            scene.add(mesh);
            this._mainPreviewTrails.push({mesh, life:2, maxLife:2});
          });
        }
      }

      for(let i=this._mainPreviewTrails.length-1; i>=0; i--){
        const seg = this._mainPreviewTrails[i];
        seg.life -= 0.016;
        seg.mesh.material.opacity = (seg.life / seg.maxLife) * 0.45;
        if(seg.life <= 0){
          scene.remove(seg.mesh);
          seg.mesh.material.dispose();
          this._mainPreviewTrails.splice(i, 1);
        }
      }
      while(this._mainPreviewTrails.length > 200){
        const old = this._mainPreviewTrails.shift();
        scene.remove(old.mesh);
        old.mesh.material.dispose();
      }

      if(lowPower){
        skipDraw = !skipDraw;
        if(skipDraw) return;
      }
      renderer.render(scene, cam);
    };

    // Resize handler for orientation changes
    const onResize = () => {
      const w = host.clientWidth || 320;
      const h = host.clientHeight || 220;
      renderer.setSize(w, h);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    };
    window.addEventListener('resize', onResize);
    this._mainPreviewResizeHandler = onResize;

    loop();
  },

  _stopMainPreview(){
    /* A warm instance is the loading screen's, not this menu's: it is started
       during boot, before the menu exists, and _startMainPreview moves it in
       instead of stopping it. Without this guard every boot would kill the
       garage it had just built and then rebuild it two seconds later -- the
       exact cost the warm start exists to remove. Once adopted, warmActive is
       false again and every other call site stops it as before. */
    if(window.Garage && !Garage.warmActive) Garage.stop();
    if(this._mainPreviewTankObj){ try { this._mainPreviewTankObj.dispose(); } catch(e){} this._mainPreviewTankObj = null; }
    if(this._mainPreviewResizeHandler){
      window.removeEventListener('resize', this._mainPreviewResizeHandler);
      this._mainPreviewResizeHandler = null;
    }
    if(this._mainPreviewLoopId){
      cancelAnimationFrame(this._mainPreviewLoopId);
      this._mainPreviewLoopId = null;
    }
    if(this._mainPreviewRenderer){
      /* dispose() releases the renderer's own objects but does NOT surrender the
         WebGL context. The browser keeps that context alive until it is either
         garbage collected or explicitly lost, and it counts against a hard
         per-page limit. forceContextLoss() is what actually frees the slot --
         without it, every preview renderer this page ever made is still
         occupying one. */
      try { this._mainPreviewRenderer.dispose(); } catch(e){}
      try {
        const gl = this._mainPreviewRenderer.getContext && this._mainPreviewRenderer.getContext();
        const ext = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if(ext && ext.loseContext) ext.loseContext();
        else if(this._mainPreviewRenderer.forceContextLoss) this._mainPreviewRenderer.forceContextLoss();
      } catch(e){}
      this._mainPreviewRenderer = null;
    }
    if(this._mainPreviewTrails){
      this._mainPreviewTrails.forEach(s => {
        if(this._mainPreviewScene) this._mainPreviewScene.remove(s.mesh);
        s.mesh.material.dispose();
      });
      this._mainPreviewTrails = null;
    }
    this._mainPreviewScene = null;
    this._mainPreviewCam = null;
    this._mainPreviewTank = null;
    this._mainPreviewTurretGroup = null;
    const host = document.getElementById('main-menu-preview-canvas');
    if(host) host.innerHTML = '';
  },

  toggleMainPreviewMode(){
    /* The garage ships ON, so the stored flag is a veto rather than a request:
       only '0' turns it off, and anything else (including nothing at all) shows
       the hangar. */
    const off = localStorage.getItem('tankparty_garage_preview') === '0';
    localStorage.setItem('tankparty_garage_preview', off ? '1' : '0');
    this.toast(off ? 'Main menu preview: garage' : 'Main menu preview: classic void tank');
    if(window.Garage){ try{ Garage.stop(); }catch(e){} }
    this._stopMainPreview();
    this._startMainPreview();
  },

  _refreshHostCode(){
    document.getElementById('host-code').textContent = this.hostCfg.code;
    document.getElementById('host-code-row').classList.toggle('hidden', this.hostCfg.isPublic);
  },
  _refreshMapChoice(){
    const big = document.getElementById('host-map-big');
    const mine = document.getElementById('host-map-mine');
    if(!big || !mine) return;
    big.classList.toggle('selected', !this.hostCfg.useCustomMap);
    mine.classList.toggle('selected', this.hostCfg.useCustomMap);
    mine.classList.toggle('disabled', !hasCustomMap());
    if(!hasCustomMap() && this.hostCfg.useCustomMap){ this.hostCfg.useCustomMap=false; big.classList.add('selected'); }
  },

  async _copyCode(){
    try{
      await navigator.clipboard.writeText(this.hostCfg.code);
      this.toast('Copied to clipboard');
    }catch(e){
      const ta=document.createElement('textarea'); ta.value=this.hostCfg.code;
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      this.toast('Copied to clipboard');
    }
  },

  _copyInviteLink(){
    const url = window.location.origin + window.location.pathname + '?room=' + this.hostCfg.code;
    try{
      navigator.clipboard.writeText(url).then(() => this.toast('Invite link copied!')).catch(() => this._fallbackCopy(url));
    }catch(e){
      this._fallbackCopy(url);
    }
  },
  _fallbackCopy(text){
    const ta=document.createElement('textarea'); ta.value=text;
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    this.toast('Invite link copied!');
  },

  /* ---------- ESC menu (works anywhere) ---------- */
  _wireEsc(){
    var self = this;
    window.addEventListener('keydown', e=>{
      if(e.code!=='Escape') return;
      if(document.activeElement && /input|textarea/i.test(document.activeElement.tagName)) return;
      // If big map is open, close it on Escape
      if(!document.getElementById('bigmap').classList.contains('hidden')){
        document.getElementById('bigmap').classList.add('hidden');
        if(self.game && self.game.cameraMode === 'dynamic'){
          const c = self.game.renderer && self.game.renderer.domElement;
          if(c) c.requestPointerLock();
        }
        return;
      }
      // If scoreboard is open, close it on Escape
      var sbOv = document.getElementById('scoreboard-overlay');
      if(sbOv && !sbOv.classList.contains('hidden')){
        sbOv.classList.add('hidden');
        return;
      }
      // Escape: exit immediately when the match result overlay is up
      var gladOv = document.getElementById('glad-result');
      if(gladOv && !gladOv.classList.contains('hidden')){
        if(self.game) self.game.leaveToMenu();
        return;
      }
      /* The pause menu is itself a `.menu`, so it has to be handled before the
         generic branch below -- which has no case for it and returned without
         doing anything: Escape opened the pause menu but could never close it. */
      var escEl = document.getElementById('esc-menu');
      if(escEl && !escEl.classList.contains('hidden')){
        self._resumeGame();
        return;
      }
      // Escape: close big map or pop settings menu to main menu
      var visibleMenu = document.querySelector('.menu:not(.hidden)');
      if(visibleMenu){
        var mid = visibleMenu.id;
        if(mid === 'menu-settings' && self.settings) saveSettings(self.settings);
        if(mid === 'menu-store' || mid === 'menu-shop-buy' || mid === 'menu-shop-receive'){
          /* Leaving mid-hold must not leave a rAF loop running against a screen
             that is no longer on top of anything: the purchase would fire while
             the player is on the main menu. */
          self._cancelShopHold(true);
          self._clearShopReceiveTimers();
          self.show('menu-main');
          return;
        }
        if(mid === 'menu-storage' || mid === 'menu-profile'){
          self.show('menu-main');
          return;
        }
        if(mid === 'menu-collections'){
          self.show(self._platoonReturn ? 'menu-platoon' : 'menu-main');
          self._platoonReturn = false;
          return;
        }
        if(mid === 'menu-platoon'){
          self._platoonReturn = false;
          self.show('menu-main');
          return;
        }
        /* Closing the Sandbox panel must not leave a hosted room running in the
           background holding a peer open -- that is a live connection nobody can
           see and nobody asked for any more. */
        if(mid === 'menu-sandbox'){
          if(window.SandboxRoom) { try{ SandboxRoom.leave(); }catch(e){} }
          self.show('menu-main');
          return;
        }
        return;
      }
      // No menu open — toggle ESC/pause menu during gameplay
      if(self.game && self.game.running){
        self.toggleEsc();
      }
    });
  },
  /* KEYBOARD SCROLL — every scrollable panel in the game can be scrolled with
     the arrow keys / PageUp / PageDown / Home / End instead of grabbing the
     scrollbar thumb with the mouse. Only acts while a menu or the pause menu is
     open, so gameplay keeps its own bindings. The target is the scrollable
     element under the cursor (or the focused element's scrollable ancestor, or
     the first scrollable container in the open menu). */
  _wireKeyboardScroll(){
    const self = this;
    let lastMouse = { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) };
    window.addEventListener('mousemove', function(e){ lastMouse.x = e.clientX; lastMouse.y = e.clientY; }, { passive: true });

    function isScrollable(el){
      if(!el || el === document || el === document.body || el === document.documentElement) return false;
      let st;
      try { st = getComputedStyle(el); } catch(e){ return false; }
      const oy = st.overflowY, ox = st.overflowX;
      const canY = (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 2;
      const canX = (ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 2;
      return canY || canX;
    }
    function findScrollable(){
      let el = document.activeElement;
      while(el && el !== document.body && el !== document.documentElement){
        if(isScrollable(el)) return el;
        el = el.parentElement;
      }
      try {
        let under = document.elementFromPoint(lastMouse.x, lastMouse.y);
        while(under && under !== document.body && under !== document.documentElement){
          if(isScrollable(under)) return under;
          under = under.parentElement;
        }
      } catch(e){}
      const menu = document.querySelector('.menu:not(.hidden)');
      if(menu){
        const all = menu.querySelectorAll('*');
        for(let i = 0; i < all.length; i++){ if(isScrollable(all[i])) return all[i]; }
      }
      const esc = document.getElementById('esc-menu');
      if(esc && !esc.classList.contains('hidden')){
        const all2 = esc.querySelectorAll('*');
        for(let i = 0; i < all2.length; i++){ if(isScrollable(all2[i])) return all2[i]; }
      }
      return null;
    }

    window.addEventListener('keydown', function(e){
      if(e.defaultPrevented) return;
      if(document.activeElement && /input|textarea/i.test(document.activeElement.tagName)) return;
      const menuOpen = !!document.querySelector('.menu:not(.hidden)');
      const escOpen = !!(document.getElementById('esc-menu') && !document.getElementById('esc-menu').classList.contains('hidden'));
      if(!menuOpen && !escOpen) return;
      const key = e.key;
      const scrollKeys = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End'];
      if(scrollKeys.indexOf(key) === -1) return;
      const target = findScrollable();
      if(!target) return;
      const step = 80;
      let dx = 0, dy = 0;
      if(key === 'ArrowUp') dy = -step;
      else if(key === 'ArrowDown') dy = step;
      else if(key === 'ArrowLeft') dx = -step;
      else if(key === 'ArrowRight') dx = step;
      else if(key === 'PageUp') dy = -(target.clientHeight * 0.85);
      else if(key === 'PageDown') dy = (target.clientHeight * 0.85);
      else if(key === 'Home'){ target.scrollTop = 0; target.scrollLeft = 0; e.preventDefault(); return; }
      else if(key === 'End'){ target.scrollTop = target.scrollHeight; target.scrollLeft = target.scrollWidth; e.preventDefault(); return; }
      if(dx || dy){
        target.scrollTop += dy;
        target.scrollLeft += dx;
        e.preventDefault();
      }
    });
  },
  _wireMinimapKey(){
    if(document.body.classList.contains('is-mobile')) return;
    const self = this;
    window.addEventListener('keydown', e=>{
      if(document.activeElement && /input|textarea/i.test(document.activeElement.tagName)) return;
      if(e.code !== (self.settings.binds.minimap || 'KeyM')) return;
      if(document.getElementById('hud').classList.contains('hidden')){
        var _specHud2 = document.getElementById('spectator-hud');
        if(!_specHud2 || _specHud2.classList.contains('hidden')) return;
      }
      self.game.toggleBigMap();
    });
  },
  _updateMapHint(){
    if(document.body.classList.contains('is-mobile')) return;
    const el = document.querySelector('.map-key-hint');
    if(el) el.textContent = this._keyLabel(this.settings.binds.minimap || 'KeyM');
  },
  /* ONE "BACK" FOR EVERY MENU.

     Each screen already owns its way out: a [data-back] button, a named back
     control, or a branch in the Escape handler that also tears down whatever
     the screen was running (shop holds, sandbox rooms). goBack() picks that
     same path instead of guessing a destination, so the floating mobile back
     button and the phone's own back gesture can never skip a cleanup. */
  /* Every control that can be a screen's way out. #tm-back (garage) and
     .ms-back-btn (missions) are named because those two screens are built by
     their own modules rather than authored in index.html. */
  _BACK_SELECTOR: '[data-back], #btn-play-back, #shop-back-main, #shop-back-buy, #shop-receive-back, #pl-back, #btn-preview-back, #collections-back, #me-back, #tm-back, .ms-back-btn',
  _ESC_OWNED_MENUS: ['menu-store','menu-shop-buy','menu-shop-receive','menu-storage','menu-profile','menu-collections','menu-platoon','menu-sandbox'],
  _ownBack(menu){
    /* Phones hide these (the floating back replaces them), but clicking still works. */
    const all = [...menu.querySelectorAll(this._BACK_SELECTOR)];
    /* Lifted controls no longer live inside their menu -- they sit in the shared
       top-left slot (see _liftBackButtons) -- so they have to be found by owner
       as well, or goBack would report "this screen has no back button" and take
       the Escape fallback instead of the screen's own cleanup path. */
    document.querySelectorAll('#mtl-back-slot > *').forEach(b=>{
      if(b._mtlBackHome === menu.id) all.push(b);
    });
    return all.find(b => b.offsetParent !== null) || all[0] || null;
  },

  /* ==========================================================================
     EVERY MENU'S WAY OUT IS IN THE SAME CORNER

     The control itself is the screen's own: same node, same onclick, so shop
     holds, sandbox teardown and the settings save-exit keep working exactly as
     before. All that changes is where it is parented -- a zero-size slot on
     <body> -- and a class that pins it to the top-left of the viewport.

     Parented rather than merely repositioned because several of these buttons
     live inside .menu-card, and a backdrop-filtered element is a containing
     block for fixed descendants: `position:fixed` there would be relative to
     the CARD and the button would sit in the card's corner, not the screen's.

     Idempotent, and re-run on every menu switch so controls that a screen
     creates on demand are picked up too. */
  /* THE LOOK OF THE BACK CHIP, ON WHATEVER BUTTON OWNS IT.

     The controls it replaces are worded a dozen different ways -- "Back",
     "<- Back", "◀ BACK", "← RETURN TO HQ", a bare arrow -- and their width grew
     with the label, which is what let a long one cover the heading behind it. So
     the words come out and one white arrow goes in: the control is already a way
     out, so the word is telling the player something the arrow says faster.

     The shortcut is drawn with the SAME key art Settings > Controls uses for the
     Z bind (assets/icons/keybinds), not a typed "Z", so the badge here and the
     chip in the bind list are recognisably the same key.

     Idempotent: a decorated control is left alone, because a screen that
     re-renders its panel hands us a brand new node instead. */
  _decorateBackChip(b){
    if(!b || b.querySelector('.mtl-back-glyph')) return b;
    while(b.firstChild) b.removeChild(b.firstChild);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'mtl-back-glyph');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const head = document.createElementNS(NS, 'path');
    head.setAttribute('d', 'M10.5 5.5 L4.5 12 L10.5 18.5');
    const shaft = document.createElementNS(NS, 'path');
    shaft.setAttribute('d', 'M4.5 12 H19.5');
    svg.appendChild(head);
    svg.appendChild(shaft);
    b.appendChild(svg);

    let zIcon = '';
    try { zIcon = this._keyIconFor('KeyZ'); } catch(e){}
    if(zIcon){
      const img = document.createElement('img');
      img.className = 'mtl-back-key';
      img.src = zIcon + '?v=20261031a';
      img.alt = 'Z';
      img.draggable = false;
      b.appendChild(img);
    }
    b.setAttribute('aria-label', 'Back');
    b.setAttribute('title', 'Back (Z)');
    return b;
  },

  _liftBackButtons(){
    /* The research overlay's back is not a .menu child (it lives in the fixed
       rs-overlay), so it is decorated here rather than lifted -- same chip, same
       glyph, same key badge. Runs before the mobile bail-out so a phone gets the
       same square instead of a 44px box full of wrapped text. */
    try { this._decorateBackChip(document.getElementById('research-back')); } catch(e){}
    /* Phones already have their own floating back; do not fight it. */
    if(document.body.classList.contains('is-mobile')) return false;
    let slot = document.getElementById('mtl-back-slot');
    if(!slot){
      slot = document.createElement('div');
      slot.id = 'mtl-back-slot';
      slot.setAttribute('aria-hidden', 'false');
      document.body.appendChild(slot);
    }
    /* Controls that a screen re-renders (the garage replaces its whole panel,
       missions rebuild their card) arrive as a NEW node each time. Appending it
       alongside the previous one would leave a stale chip first in the slot and
       that stale copy is the one that would stay visible, so a same-key arrival
       replaces its predecessor. Key is the node's own identity, not just the
       menu: the clan screen genuinely has two different back controls and both
       must stay. */
    const keyOf = b => b._mtlBackHome + '|' + (b.id || b.className || b.textContent.trim());
    const byKey = {};
    [...slot.children].forEach(b=>{ byKey[keyOf(b)] = b; });
    document.querySelectorAll('.menu').forEach(menu=>{
      [...menu.querySelectorAll(this._BACK_SELECTOR)].forEach(b=>{
        if(b._mtlBackHome) return;
        b._mtlBackHome = menu.id;
        /* Key from the ORIGINAL node (its id, else class, else text), before the
           label is swapped for the glyph -- a re-rendered control has to match
           the one it replaces. */
        const k = keyOf(b);
        if(byKey[k] && byKey[k] !== b) byKey[k].remove();
        byKey[k] = b;
        this._decorateBackChip(b);
        slot.appendChild(b);
      });
    });
    const active = document.querySelector('.menu:not(.hidden)');
    /* ONE CHIP PER SCREEN. A couple of menus own two back controls (the clan
       screen has the icon arrow and a text Back); showing both would stack two
       chips in the same corner. The first in document order wins, and the rest
       stay parked in the slot, hidden. */
    const shown = {};
    [...slot.children].forEach(b=>{
      const owner = b._mtlBackHome;
      const live = !!active && owner === active.id && !shown[owner];
      if(live) shown[owner] = true;
      b.classList.toggle('mtl-back-live', live);
    });
    return true;
  },

  /* Z GOES BACK, FROM ANY MENU.

     Same entry point the phone's back gesture and the Escape handler use
     (goBack), so the shortcut cannot skip a screen's cleanup. Ignored while a
     text field has focus -- Z is a letter before it is a shortcut -- and while
     the research overlay is open, because research is fullscreen, is not a
     .menu, and answers Z itself. */
  _wireBackKey(){
    if(this._backKeyWired) return;
    this._backKeyWired = true;
    window.addEventListener('keydown', e=>{
      if(e.code !== 'KeyZ') return;
      if(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if(e.repeat) return;
      const ae = document.activeElement;
      if(ae && (/^(input|textarea|select)$/i.test(ae.tagName) || ae.isContentEditable)) return;
      if(window.Research && Research.open) return;   /* research handles its own Z */
      if(this.goBack()) e.preventDefault();
    });

    /* SOME SCREENS BUILD THEMSELVES AFTER THEY ARE SHOWN.

       Missions and the garage tank screen are empty divs in index.html and
       render their contents from js/missions.js and js/tank-menu.js, so at the
       moment _postMenuShow lifts controls there is nothing to lift and their
       back button would never reach the corner. Watching the menu subtrees
       catches it whenever it appears.

       Moving a node is itself a mutation, so this settles by construction: the
       follow-up pass finds every control already lifted and does nothing. rAF
       coalesces a burst of renders into one pass instead of one per node. */
    try {
      const self = this;
      let queued = false;
      const obs = new MutationObserver(function () {
        if (queued) return;
        queued = true;
        requestAnimationFrame(function () { queued = false; self._liftBackButtons(); });
      });
      document.querySelectorAll('.menu').forEach(m => obs.observe(m, { childList: true, subtree: true }));
      this._backObserver = obs;
    } catch (e) {}
  },
  _authOpen(){
    const ov = document.getElementById('auth-overlay');
    return !!ov && ov.classList.contains('visible');
  },
  goBack(){
    // The account dialog floats over every screen and has no close button of
    // its own; on a phone its backdrop is a sliver, so back closes it first.
    if(this._authOpen() && window.Auth && Auth.close){ Auth.close(); return true; }
    const menu = document.querySelector('.menu:not(.hidden)');
    if(!menu || menu.id === 'menu-main') return false;
    // Pause menu: back resumes the match, it must never drop to the main menu.
    if(menu.id === 'esc-menu'){ this._resumeGame(); return true; }
    if(this._ESC_OWNED_MENUS.indexOf(menu.id) < 0){
      if(menu.id === 'menu-settings'){
        const save = document.getElementById('btn-settings-saveexit');
        if(save){ save.click(); return true; }
      }
      const own = this._ownBack(menu);
      if(own){ own.click(); return true; }
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { code:'Escape', key:'Escape' }));
    if(!menu.classList.contains('hidden')) this.show('menu-main');
    return true;
  },
  /* Mobile only: a back button that appears when the screen's own back control
     is scrolled away or missing, and the phone's back gesture mapped to the
     same action instead of leaving the page mid-match. */
  _wireMobileBack(){
    if(!document.body.classList.contains('is-mobile') || this._mobileBackWired) return;
    this._mobileBackWired = true;
    const btn = document.createElement('div');
    btn.id = 'mobile-back-btn';
    btn.className = 'hidden';
    btn.setAttribute('role', 'button');
    btn.setAttribute('aria-label', 'Back');
    btn.textContent = '←';
    btn.addEventListener('click', e => { e.stopPropagation(); this.goBack(); });
    document.body.appendChild(btn);
    const refresh = () => this._refreshMobileBack();
    document.addEventListener('scroll', refresh, true);
    window.addEventListener('resize', refresh);
    const auth = document.getElementById('auth-overlay');
    if(auth) new MutationObserver(refresh).observe(auth, { attributes:true, attributeFilter:['class'] });
    const screens = new MutationObserver(refresh);
    document.querySelectorAll('.menu').forEach(m => screens.observe(m, { attributes:true, attributeFilter:['class'] }));
    refresh();
    try{
      history.pushState({ mtl:1 }, '');
      window.addEventListener('popstate', () => {
        if(!this.goBack() && this.game && this.game.running) this.toggleEsc();
        try{ history.pushState({ mtl:1 }, ''); }catch(e){}
      });
    }catch(e){}
  },
  _refreshMobileBack(){
    const btn = document.getElementById('mobile-back-btn');
    if(!btn) return;
    const menu = document.querySelector('.menu:not(.hidden)');
    const need = this._authOpen() || (!!menu && menu.id !== 'menu-main' && menu.id !== 'menu-fullscreen-prompt');
    btn.classList.toggle('hidden', !need);
  },
  toggleEsc(){
    if(this.escOpen){ this._closeEsc(); }
    else{
      // Release pointer lock when opening esc menu
      if(document.pointerLockElement) document.exitPointerLock();
      document.getElementById('esc-menu').classList.remove('hidden');
      this.escOpen = true;
    }
  },
  _closeEsc(){
    document.getElementById('esc-menu').classList.add('hidden');
    this.escOpen = false;
  },
  _resumeGame(){
    this._closeEsc();
    // Re-lock pointer when resuming gameplay
    if(this.game && this.game._needsPointerLock && this.game._needsPointerLock()){
      const c = this.game.renderer && this.game.renderer.domElement;
      if(c) c.requestPointerLock();
    }
  },

  /* ---------- settings binds ---------- */
  _renderBinds(){
    const wrap = document.getElementById('bind-list');
    wrap.innerHTML='';
    const isMobile = document.body.classList.contains('is-mobile');
    if(isMobile){
      const info = document.createElement('div');
      info.className = 'bind-row touch-controls-hint';
      info.innerHTML = '<div class="bl"><b>Touch controls</b><br><span class="hint">Left joystick: drive &amp; turn the hull — like W / A / S / D on PC<br>Right joystick: aim the turret &amp; fire<br>The camera follows your turret&rsquo;s aim</span></div>';
      wrap.appendChild(info);
      return;
    }
    Object.keys(DEFAULT_BINDS).forEach(action=>{
      if(isMobile && action === 'minimap') return;
      const row = document.createElement('div'); row.className='bind-row';
      row.innerHTML = `<div class="bl">${DEFAULT_BINDS[action].label}</div><div class="bind-key" data-action="${action}">${this._keyChipHtml(this.settings.binds[action])}</div>`;
      wrap.appendChild(row);
    });
    wrap.querySelectorAll('.bind-key').forEach(el=>{
      el.onclick = async ()=>{
        el.classList.add('binding'); el.textContent='Press a key / wheel…';
        const captured = await Input.captureBind();
        this.settings.binds[el.dataset.action] = captured;
        saveSettings(this.settings);
        el.classList.remove('binding');
        el.innerHTML = this._keyChipHtml(captured);
        this.game.applySettings(this.settings);
        this._updateMapHint();
      };
    });
  },
  /* ---------- keybind icons ----------
     Settings > Controls renders the bound key of every action as a small
     chip. assets/icons/keybinds/* carries pictorial keys for the alphabet,
     the digits and the special keys (tab, space, escape, shift, ctrl, alt,
     arrows, enter, backspace, brackets...). When an icon exists for the
     bound key the chip shows the PICTURE instead of the text - letter C
     replaces the plain "C" chip and so on. The action labels (the words in
     the left column) stay text everywhere, mouse buttons / wheel and keys
     without an icon keep the old text chip. */
  _keyIconFor(code){
    if(!code) return '';
    const ICONS = {
      ControlLeft:'001-ctrl.png', ControlRight:'001-ctrl.png',
      KeyA:'002-letter-a.png',  Space:'003-space.png',
      KeyE:'004-letter-e.png',  ArrowDown:'005-down-arrow.png',
      ShiftLeft:'006-shift.png', ShiftRight:'006-shift.png',
      ArrowLeft:'007-left-arrow.png', Escape:'008-escape-sign.png',
      KeyS:'009-letter-s.png',  Enter:'010-enter.png', NumpadEnter:'010-enter.png',
      KeyD:'011-letter-d.png',  KeyW:'012-letter-w.png',
      ArrowRight:'013-right-arrow.png', KeyQ:'014-letter-q.png',
      Tab:'015-tab.png',        AltLeft:'016-alt.png', AltRight:'016-alt.png',
      KeyC:'018-letter-c.png',  Digit1:'019-number-1.png', Numpad1:'019-number-1.png',
      ArrowUp:'020-up-arrow.png', KeyF:'021-letter-f.png',
      KeyR:'023-letter-r.png',  KeyV:'024-letter-v.png',
      KeyX:'025-letter-x.png',  KeyZ:'026-letter-z.png',
      KeyG:'027-letter-g.png',  KeyL:'028-letter-l.png',
      KeyB:'029-letter-b.png',  BracketRight:'030-close-bracket.png',
      KeyT:'031-letter-t.png',  KeyP:'032-letter-p.png',
      KeyI:'033-letter-i.png',  KeyU:'034-letter-u.png',
      Digit0:'035-number.png',  Numpad0:'035-number.png',
      KeyM:'037-letter-m.png',  Digit5:'038-number-5.png', Numpad5:'038-number-5.png',
      KeyJ:'039-letter-j.png',  KeyY:'040-letter-y.png',
      KeyH:'041-letter-h.png',  Digit3:'042-number-3.png', Numpad3:'042-number-3.png',
      Backspace:'043-back.png', Digit9:'044-number-9.png', Numpad9:'044-number-9.png',
      KeyO:'045-letter-o.png',
      Digit4:'047-number-4.png', Numpad4:'047-number-4.png',
      Minus:'048-minus.png',    NumpadSubtract:'048-minus.png',
      KeyK:'049-letter-k.png',  Digit2:'050-number-2.png', Numpad2:'050-number-2.png',
      KeyN:'051-letter-n.png',  Equal:'052-equal.png',
      Slash:'053-stroke.png',   Backslash:'054-stroke-1.png',
      BracketLeft:'056-open-bracket.png',
      Digit6:'058-number-6.png', Numpad6:'058-number-6.png',
      Digit7:'059-number-7.png', Numpad7:'059-number-7.png',
      Digit8:'060-number-8.png', Numpad8:'060-number-8.png',
    };
    const f = ICONS[code];
    return f ? 'assets/icons/keybinds/' + f : '';
  },
  _keyChipHtml(k){
    const img = this._keyIconFor(k);
    const label = this._keyLabel(k);
    if(img) return '<img class="bind-ico" src="' + img + '?v=20261031a" alt="' + label + '" title="' + label + '" draggable="false">';
    return label;
  },
  _keyLabel(k){
    if(k==='LMB') return 'LMB';
    if(k==='RMB') return 'RMB';
    if(k==='MMB') return 'MMB';
    if(k==='WheelUp') return 'Wheel ↑';
    if(k==='WheelDown') return 'Wheel ↓';
    if(k==='Space') return 'Space';
    if(k.startsWith('Key')) return k.slice(3);
    if(k.startsWith('Arrow')) return k.slice(5)+' arrow';
    return k;
  },

  /* ---------- aim line settings ---------- */
  /* ── Stylised settings sliders ────────────────────────────────────────
     The filled part of a slider track is painted from a CSS custom
     property (--pct), since a range input cannot fill itself. One
     delegated listener plus one MutationObserver keep it right for every
     slider that exists now and for any panel that gets re-rendered later. */
  _syncRange(el){
    if(!el || el.type !== 'range') return;
    const min = parseFloat(el.min || '0');
    const max = parseFloat(el.max || '100');
    const span = (max - min) || 1;
    let p = ((parseFloat(el.value) - min) / span) * 100;
    if(!isFinite(p)) p = 0;
    p = Math.max(0, Math.min(100, p));
    el.style.setProperty('--pct', p.toFixed(1) + '%');
  },

  _initRangeStyling(){
    if(this._rangeStylingOn) return;
    this._rangeStylingOn = true;
    const syncTree = (root) => {
      if(!root) return;
      if(root.nodeType === 1 && root.matches && root.matches('input[type=range]')) this._syncRange(root);
      if(root.querySelectorAll){
        const list = root.querySelectorAll('input[type=range]');
        for(let i = 0; i < list.length; i++) this._syncRange(list[i]);
      }
    };
    syncTree(document);
    document.addEventListener('input', (e) => {
      if(e.target && e.target.matches && e.target.matches('input[type=range]')) this._syncRange(e.target);
    }, true);
    if(window.MutationObserver && document.body){
      new MutationObserver((muts) => {
        for(const m of muts){
          const added = m.addedNodes;
          for(let i = 0; i < added.length; i++){
            const n = added[i];
            if(!n || n.nodeType !== 1) continue;
            if(n.matches && n.matches('input[type=range]')) this._syncRange(n);
            else if(n.querySelector && n.querySelector('input[type=range]')) syncTree(n);
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    }
  },

  /* ---------- stick style (Combat): five shapes, two sticks, any colour ----------

     The owner asked for the pads themselves to be configurable: "prepare 5
     actually different but still cartoon styles but change shape to and make
     them see it visually and allow to select different styles for driving and
     shooting and make every your created style to support color changing".

     So each tile below IS the shape it picks — the preview is built from the
     same CSS the battle stick uses (.skpre mirrors .joystick-outer/.joystick-knob
     through the skin rules in css/style.css), not a picture of it. Two
     independent slots (driving, shooting) and one colour each, because the two
     sticks do different jobs and the aim one is the control you look at. */
  _stickSkins(){
    return [
      ['crosshair', 'Crosshair', 'flat disc with a sight'],
      ['pad', 'Pad', 'soft square, big knob'],
      ['ring', 'Ring', 'thin outline, small knob'],
      ['octagon', 'Octagon', 'eight-sided frame'],
      ['dual', 'Gunsight', 'double ring dial'],
    ];
  },

  _renderJoystickSettings(){
    const wrap = document.getElementById('joystick-settings');
    if(!wrap) return;
    const s = this.settings;
    const skins = this._stickSkins();
    const known = (v, d) => (skins.some(k => k[0] === v) ? v : d);
    const dSkin = known(s.stickDriveSkin, 'dual');
    const aSkin = known(s.stickAimSkin, 'crosshair');
    const dCol = s.stickDriveColor || '#5ed36a';
    const aCol = s.stickAimColor || '#f7cf3d';
    const row = (slot, title, sub, cur, col) => `
      <div class="sk-row" data-slot="${slot}">
        <div class="sk-row-head">
          <b>${title}</b><span>${sub}</span>
          <label class="sk-colour" title="Colour">
            <input type="color" data-skcolour="${slot}" value="${col}">
            <i style="background:${col}"></i>
          </label>
        </div>
        <div class="sk-tiles">
          ${skins.map(([id, name, note]) => `
            <button type="button" class="sk-tile${cur === id ? ' active' : ''}" data-skskin="${id}" data-slot="${slot}" title="${name} - ${note}">
              <span class="skpre" data-skin="${id}" style="--sk-col:${col}">
                <span class="skpre-outer"><span class="skpre-knob"><span class="skpre-icon"></span></span></span>
              </span>
              <span class="sk-name">${name}</span>
            </button>`).join('')}
        </div>
      </div>`;
    wrap.innerHTML = row('drive', 'DRIVING', 'left stick', dSkin, dCol)
      + row('aim', 'SHOOTING', 'right stick', aSkin, aCol)
      + `<p class="set-hint">These previews are the real shapes. The stick in battle is the one picked here, in the colour picked here.</p>`;

    wrap.querySelectorAll('[data-skskin]').forEach(el => {
      el.onclick = () => {
        if(el.dataset.slot === 'drive') this.settings.stickDriveSkin = el.dataset.skskin;
        else this.settings.stickAimSkin = el.dataset.skskin;
        saveSettings(this.settings);
        try { Audio.click(); } catch(e){}
        this._renderJoystickSettings();
        this.applyStickStyle();
      };
    });
    wrap.querySelectorAll('[data-skcolour]').forEach(el => {
      el.oninput = () => {
        if(el.dataset.skcolour === 'drive') this.settings.stickDriveColor = el.value;
        else this.settings.stickAimColor = el.value;
        saveSettings(this.settings);
        this.applyStickStyle();
        /* Recolour the previews in place instead of rebuilding the panel: a
           rebuild would close the open colour picker mid-drag. */
        const rowEl = wrap.querySelector('.sk-row[data-slot="' + el.dataset.skcolour + '"]');
        if(rowEl){
          rowEl.querySelectorAll('.skpre').forEach(p => p.style.setProperty('--sk-col', el.value));
          const sw = rowEl.querySelector('.sk-colour i');
          if(sw) sw.style.background = el.value;
        }
      };
    });
  },

  /* Push the chosen skins onto the two real battle sticks. Safe any time: the
     elements only exist once a touch build has created them. */
  applyStickStyle(){
    try {
      const g = this.game || (window.Menu && Menu.game);
      if(g && g.input && g.input.applyStickAppearance) g.input.applyStickAppearance(this.settings);
    } catch(e){ /* a menu tweak must never break the page */ }
  },

  /* ---------- generic card splitter for the flat panels ----------

     Two of the panels are single runs of labels and controls (camera, other).
     Turning each run into a card by hand would mean rewriting two long template
     strings; instead every group is already introduced by a `<label>`, so the
     panel is split on those and the label becomes the card's title. `map` maps
     a heading to a group name, and headings that map to the SAME group stay in
     one card (Angle / Zoom / Motion are three cards, not six). */
  _cardifySettings(wrap, map){
    if(!wrap || !map) return;
    const keys = Object.keys(map).sort((x, y) => y.length - x.length);
    const kids = Array.from(wrap.children);
    let cur = null, curGroup = null;
    const cards = [];
    kids.forEach(node => {
      let group = null;
      if(node.tagName === 'LABEL'){
        const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
        const key = keys.find(k => txt.indexOf(k) === 0);
        if(key) group = map[key];
      }
      if(group && group !== curGroup){
        cur = document.createElement('section');
        cur.className = 'set-card';
        const h = document.createElement('h3');
        h.className = 'set-card-title';
        h.textContent = group;
        cur.appendChild(h);
        cards.push(cur);
        curGroup = group;
      }
      if(cur) cur.appendChild(node);
    });
    cards.forEach(c => wrap.appendChild(c));
  },

  _renderAimSettings(){
    const wrap = document.getElementById('aim-settings');
    if(!wrap) return;
    const des = this.settings.aimLineDesign || 'default';
    const sty = this.settings.aimLineStyle || 'fade';
    wrap.innerHTML = `
      <label>Trajectory line opacity: <span id="aim-op-val">${Math.round(this.settings.aimLineOpacity*100)}%</span></label>
      <input type="range" id="aim-op" min="0" max="100" value="${Math.round(this.settings.aimLineOpacity*100)}">
      <label>Trajectory line color</label>
      <input type="color" id="aim-color" value="${this.settings.aimLineColor}">
      <label>Trajectory line design</label>
      <div class="seg">
        <div class="seg-opt${des==='default'?' active':''}" data-aimdes="default">Default</div>
        <div class="seg-opt${des==='professional'?' active':''}" data-aimdes="professional">Professional</div>
      </div>
      <label style="margin-top:18px">
        <input type="checkbox" id="rico-toggle" ${this.settings.ricochetIndicator?'checked':''}>
        Ricochet indicator <span style="color:var(--muted);font-size:11px">(colored lines on target)</span>
      </label>
      <label style="margin-top:18px">Trajectory line style</label>
      <button type="button" class="aim-styles-btn" id="aim-styles-btn" aria-expanded="false">Styles ▾</button>
      <div class="aim-styles-panel" id="aim-styles-panel" hidden>
        <div class="aim-style-card${sty==='fade'?' active':''}" data-aimstyle="fade">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Fade tail</span>
        </div>
        <div class="aim-style-card${sty==='breakup'?' active':''}" data-aimstyle="breakup">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Break-up</span>
        </div>
        <div class="aim-style-card${sty==='taper'?' active':''}" data-aimstyle="taper">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Taper</span>
        </div>
        <div class="aim-style-card${sty==='dots'?' active':''}" data-aimstyle="dots">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Dots</span>
        </div>
        <div class="aim-style-card${sty==='zigzag'?' active':''}" data-aimstyle="zigzag">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Zigzag</span>
        </div>
        <div class="aim-style-card${sty==='wedge'?' active':''}" data-aimstyle="wedge">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Wedge</span>
        </div>
        <div class="aim-style-card${sty==='pulse'?' active':''}" data-aimstyle="pulse">
          <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">Pulse</span>
        </div>
      </div>`;
    document.getElementById('aim-op').oninput = e=>{
      this.settings.aimLineOpacity = +e.target.value/100;
      document.getElementById('aim-op-val').textContent = e.target.value+'%';
      this._commitAimSettings();
    };
    document.getElementById('aim-color').oninput = e=>{
      this.settings.aimLineColor = e.target.value;
      this._commitAimSettings();
    };
    wrap.querySelectorAll('[data-aimdes]').forEach(el=>{
      el.onclick = ()=>{
        wrap.querySelectorAll('[data-aimdes]').forEach(x=>x.classList.remove('active'));
        el.classList.add('active');
        this.settings.aimLineDesign = el.dataset.aimdes;
        this._commitAimSettings();
      };
    });
    const ricoToggle = document.getElementById('rico-toggle');
    if(ricoToggle) ricoToggle.onchange = e=>{
      this.settings.ricochetIndicator = e.target.checked;
      this._commitAimSettings();
    };

    // ---- "Styles" button: opens the three clickable line previews ----
    const stylesBtn = document.getElementById('aim-styles-btn');
    const stylesPanel = document.getElementById('aim-styles-panel');
    const paintCards = ()=>{
      stylesPanel.querySelectorAll('.aim-style-card').forEach(card=>{
        this._drawAimStylePreview(card.querySelector('canvas'), card.dataset.aimstyle);
      });
    };
    if(stylesBtn && stylesPanel){
      stylesBtn.onclick = ()=>{
        const opening = stylesPanel.hasAttribute('hidden');
        if(opening){ stylesPanel.removeAttribute('hidden'); paintCards(); }
        else stylesPanel.setAttribute('hidden','');
        stylesBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        stylesBtn.textContent = opening ? 'Styles ▴' : 'Styles ▾';
      };
      stylesPanel.querySelectorAll('[data-aimstyle]').forEach(el=>{
        el.onclick = ()=>{
          stylesPanel.querySelectorAll('[data-aimstyle]').forEach(x=>x.classList.remove('active'));
          el.classList.add('active');
          this.settings.aimLineStyle = el.dataset.aimstyle;
          this._commitAimSettings();
        };
      });
      if(!stylesPanel.hasAttribute('hidden')) paintCards();
    }
  },

  _commitAimSettings(){
    saveSettings(this.settings);
    if(this.game && this.game.applySettings) this.game.applySettings(this.settings);
  },

  /* ---------- x-ray: see the part of a tank that is behind something ---------- */

  /* The six patterns, named for the settings screen. The values are the same
     strings xray.js keeps in Xray.STYLES and the same strings config.js
     allow-lists on save, so all three have to agree — hence read off Xray
     rather than retyped, which is what stops a rename in one place silently
     breaking the other two. */
  _xrayStyles(){
    if(typeof Xray !== 'undefined' && Xray && Xray.STYLES) return Xray.STYLES.slice();
    return ['stripes','scanlines','hatch','dots','solid','pulse'];
  },

  _renderXraySettings(){
    const wrap = document.getElementById('xray-settings');
    if(!wrap) return;
    const s = this.settings;
    const sty = this._xrayStyles().indexOf(s.xrayStyle) >= 0 ? s.xrayStyle : 'stripes';
    const names = { stripes:'Diagonal stripes', scanlines:'Scanlines', hatch:'Cross-hatch',
                    dots:'Dotted grid', solid:'Solid silhouette', pulse:'Travelling pulse' };
    const op = Math.round((s.xrayOpacity != null ? s.xrayOpacity : 0.22) * 100);

    wrap.innerHTML = `
      <label style="margin-top:0">
        <input type="checkbox" id="xray-on" ${s.xrayEnabled !== false ? 'checked' : ''}>
        Show hidden tank parts
        <span style="color:var(--muted);font-size:11px">(white stripes over whatever is in front)</span>
      </label>
      <label>Hidden-part opacity: <span id="xray-op-val">${op}%</span></label>
      <input type="range" id="xray-op" min="0" max="100" value="${op}"${s.xrayEnabled === false ? ' disabled' : ''}>
      <label>Hidden-part color</label>
      <input type="color" id="xray-color" value="${s.xrayColor || '#ffffff'}"${s.xrayEnabled === false ? ' disabled' : ''}>
      <label style="margin-top:18px">Which tank</label>
      <div style="color:var(--muted);font-size:11px;line-height:1.6">Always your own, and nothing else on the field. The camera is bolted to your tank, so its turret and gun barrel hide parts of your own hull — those parts are what gets the stripes. Teammates and enemies are never striped.</div>
      <label style="margin-top:18px">Hidden-part pattern</label>
      <button type="button" class="aim-styles-btn" id="xray-styles-btn" aria-expanded="false">Patterns ▾</button>
      <div class="aim-styles-panel" id="xray-styles-panel" hidden>
        ${this._xrayStyles().map(id => `
          <div class="aim-style-card${sty === id ? ' active' : ''}" data-xraystyle="${id}">
            <canvas class="aim-style-canvas"></canvas><span class="aim-style-name">${names[id] || id}</span>
          </div>`).join('')}
      </div>`;

    const commit = () => { saveSettings(this.settings); if(this.game && this.game.applySettings) this.game.applySettings(this.settings); };
    const on = document.getElementById('xray-on');
    const opEl = document.getElementById('xray-op');
    const colEl = document.getElementById('xray-color');

    if(on) on.onchange = e => {
      this.settings.xrayEnabled = e.target.checked;
      /* Grey the controls out rather than hide them: the pattern a player has
         chosen stays visible while it is switched off, so turning it back on
         returns to exactly what they had set up. */
      [opEl, colEl].forEach(el => { if(el) el.disabled = !e.target.checked; });
      commit();
    };
    if(opEl) opEl.oninput = e => {
      this.settings.xrayOpacity = +e.target.value / 100;
      const v = document.getElementById('xray-op-val');
      if(v) v.textContent = e.target.value + '%';
      commit();
    };
    if(colEl) colEl.oninput = e => { this.settings.xrayColor = e.target.value; commit(); };

    wrap.querySelectorAll('[data-xrayscope]').forEach(el => {
      el.onclick = () => {
        wrap.querySelectorAll('[data-xrayscope]').forEach(x => x.classList.remove('active'));
        el.classList.add('active');
        this.settings.xrayScope = el.dataset.xrayscope;
        commit();
      };
    });

    const btn = document.getElementById('xray-styles-btn');
    const panel = document.getElementById('xray-styles-panel');
    const paint = () => {
      panel.querySelectorAll('.aim-style-card').forEach(card => {
        this._drawXrayPreview(card.querySelector('canvas'), card.dataset.xraystyle, this.settings.xrayColor);
      });
    };
    if(btn && panel){
      btn.onclick = () => {
        const opening = panel.hasAttribute('hidden');
        if(opening){ panel.removeAttribute('hidden'); paint(); }
        else panel.setAttribute('hidden', '');
        btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        btn.textContent = opening ? 'Patterns ▴' : 'Patterns ▾';
      };
      panel.querySelectorAll('[data-xraystyle]').forEach(el => {
        el.onclick = () => {
          panel.querySelectorAll('[data-xraystyle]').forEach(x => x.classList.remove('active'));
          el.classList.add('active');
          this.settings.xrayStyle = el.dataset.xraystyle;
          commit();
          /* Repaint: the preview is drawn in the player's colour, and the
             colour sits right above this panel. */
          paint();
        };
      });
      if(!panel.hasAttribute('hidden')) paint();
    }
  },

  /* Preview of one hidden-part pattern.

     The SAME arithmetic as the fragment shader in xray.js — same pitch, same
     thresholds, same branch per style — drawn straight into a canvas. A preview
     drawn any other way would be a picture of what the setting claims rather
     than of what it does, which is the one thing a preview must never be.

     The tank silhouette behind the bands is a rough blocky stand-in, not the
     real model: the card is a few hundred pixels wide and the point of it is
     the pattern, not the tank. */
  _drawXrayPreview(cv, style, color){
    if(!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(240, Math.round(cv.clientWidth || 300));
    const H = 88;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.height = H + 'px';
    const g = cv.getContext('2d');
    if(!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // the wall the tank is hiding behind
    g.fillStyle = '#39414d';
    g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.045)';
    for(let i = 0; i < W; i += 26) g.fillRect(i, 0, 13, H);

    const P = (typeof Xray !== 'undefined' && Xray && Xray.PERIOD_CSS) ? Xray.PERIOD_CSS : 17;
    const col = color || '#ffffff';

    /* A tank seen from the side, as a set of rectangles, clipped to the card.
       Same shape as the real thing's silhouette in plan: hull, track run, turret,
       barrel. */
    g.save();
    g.beginPath();
    const bw = W * 0.42, bx = W * 0.29, by = H * 0.44;
    g.rect(bx - bw * 0.5, by, bw, H * 0.26);                       // hull
    g.rect(bx - bw * 0.56, by + H * 0.02, bw * 0.12, H * 0.22);    // track
    g.rect(bx + bw * 0.44, by + H * 0.02, bw * 0.12, H * 0.22);
    g.rect(bx - bw * 0.17, by - H * 0.17, bw * 0.34, H * 0.17);    // turret
    g.rect(bx + bw * 0.17, by - H * 0.13, bw * 0.52, H * 0.055);   // barrel
    g.clip();

    const img = g.createImageData(Math.round(W), Math.round(H));
    const d = img.data;
    const rgb = [parseInt(col.slice(1, 3), 16) || 255,
                 parseInt(col.slice(3, 5), 16) || 255,
                 parseInt(col.slice(5, 7), 16) || 255];
    for(let y = 0; y < img.height; y++){
      for(let x = 0; x < img.width; x++){
        let m = 0;
        if(style === 'stripes')      m = ((x + y) / P % 1) >= 0.5 ? 1 : 0;
        else if(style === 'scanlines') m = ((y / (P * 0.55)) % 1) >= 0.5 ? 1 : 0;
        else if(style === 'hatch'){
          const a = ((x + y) / P % 1) >= 0.62 ? 1 : 0;
          const b = ((x - y) / P % 1) >= 0.62 ? 1 : 0;
          m = (a || b) ? 1 : 0;
        }
        else if(style === 'dots'){
          const gx = ((x / P) % 1) - 0.5, gy = ((y / P) % 1) - 0.5;
          m = Math.hypot(gx, gy) < 0.30 ? 1 : 0;
        }
        else if(style === 'solid')    m = 1;
        else                          m = ((x + y) / P % 1) >= 0.5 ? 1 : 0;   // pulse: still frame
        const o = (y * img.width + x) * 4;
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2];
        d[o + 3] = m ? 255 : 0;
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = img.width; tmp.height = img.height;
    tmp.getContext('2d').putImageData(img, 0, 0);
    g.drawImage(tmp, 0, 0, W, H);
    g.restore();
  },

  /* Static preview of one trajectory-line style, drawn the same way the real
     line is drawn (per-pixel alpha + width) so the card never lies. */
  _drawAimStylePreview(cv, style){
    if(!cv) return;
    const H = 88;
    const W = Math.max(240, Math.round(cv.clientWidth || 300));   // real box, not a guess
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(W*dpr); cv.height = Math.round(H*dpr); // bitmap matches the CSS box
    const g = cv.getContext('2d');
    g.setTransform(dpr,0,0,dpr,0,0);

    g.fillStyle = '#39443a'; g.fillRect(0,0,W,H);
    g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 1;
    for(let i=1;i<4;i++){ const y=i*H/4; g.beginPath(); g.moveTo(0,y); g.lineTo(W,y); g.stroke(); }
    g.strokeStyle = 'rgba(0,0,0,0.16)';
    for(let i=1;i<9;i++){ const x=i*W/9; g.beginPath(); g.moveTo(x,0); g.lineTo(x,H); g.stroke(); }

    const x0 = 52, x1 = W - 20, y = Math.round(H*0.5);
    const span = x1 - x0;
    const pxPerM = span / 65;
    const x50 = x0 + span*(50/65);
    g.save(); g.setLineDash([4,5]); g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.beginPath(); g.moveTo(x50, 6); g.lineTo(x50, H-6); g.stroke(); g.restore();

    // little tank at the muzzle
    g.save(); g.translate(22, y);
    g.fillStyle = '#20242a'; g.strokeStyle = '#0d0f12'; g.lineWidth = 2;
    g.beginPath(); (g.roundRect ? g.roundRect(-20,-12,40,24,5) : g.rect(-20,-12,40,24)); g.fill(); g.stroke();
    g.fillStyle = '#2b3138'; g.beginPath(); g.arc(0,0,9,0,Math.PI*2); g.fill(); g.stroke();
    g.fillStyle = '#20242a';
    g.beginPath(); (g.roundRect ? g.roundRect(4,-3,24,6,3) : g.rect(4,-3,24,6)); g.fill(); g.stroke();
    g.restore();

    // the line itself - one screen column at a time
    const BASE_PX = { fade:4.5, breakup:4.5, taper:8, dots:6, zigzag:4.5, wedge:9, pulse:5.5 };
    const base = BASE_PX[style] || 4.5;
    const styleAt = (d) => {
      if(d < 0) return {a:1, w:1};
      if(style === 'breakup'){
        if(d <= 50) return {a:1, w:1};
        const k = Math.min(1,(d-50)/15);
        const ph = ((d-50) % 4) / 4;
        if(ph > 0.60) return {a:0, w:1};
        const soft = Math.min(1, ph/0.10, (0.60-ph)/0.10);
        return {a:(0.95 - 0.78*k*k)*soft, w: 1 - 0.5*k};
      }
      if(style === 'taper'){
        const k = Math.min(1, d/65);
        let a = 1 - 0.35*Math.pow(k,1.8);
        if(d > 50) a *= 1 - 0.30*Math.min(1,(d-50)/15);
        return {a, w: 0.10 + 0.90*Math.pow(1 - k, 1.15)};
      }
      if(style === 'dots'){
        const k = Math.min(1, d/65);
        const ph = d % 4;
        if(ph > 1.5) return {a:0, w:1};
        const soft = Math.min(1, ph/0.35, (1.5-ph)/0.35);
        let a = (1 - 0.28*k*k)*soft;
        if(d > 55) a *= 1 - 0.55*Math.min(1,(d-55)/10);
        return {a, w:1};
      }
      if(style === 'wedge'){
        const k = Math.min(1, d/65);
        let a = 1;
        if(d > 55) a = 1 - 0.45*Math.min(1,(d-55)/10);
        return {a, w: 0.14 + 0.86*Math.pow(k,0.85)};
      }
      if(style === 'pulse'){
        const wave = 34;                                    // frozen mid-travel for the still
        const gg = Math.exp(-Math.pow((d - wave)/5.5, 2));
        let a = 0.82 + 0.18*gg;
        if(d > 55) a *= 1 - 0.45*Math.min(1,(d-55)/10);
        return {a, w: 0.80 + 0.75*gg};
      }
      if(style === 'zigzag'){
        if(d <= 50) return {a:1, w:1};
        const k = Math.min(1,(d-50)/15);
        return {a: 1 - 0.85*k*k, w:1};
      }
      if(d <= 50) return {a:1, w:1};
      const k = Math.min(1,(d-50)/15);
      return {a: 1 - 0.90*k*k, w: 1 - 0.30*k};
    };
    for(let px = x0; px <= x1; px++){
      const d = ((px - x0)/span)*65;
      const st = styleAt(d);
      if(st.a <= 0.01) continue;
      const w = Math.max(1, base*st.w);
      const dy = (style === 'zigzag') ? Math.sin(d * (Math.PI/6.5)) * 1.5 * pxPerM : 0;
      g.fillStyle = 'rgba(255,255,255,' + Math.min(1,st.a).toFixed(3) + ')';
      g.fillRect(px, y - w/2 + dy, 1.1, w);
    }
    g.font = '700 11px "Segoe UI",Arial'; g.textAlign = 'right';
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.fillText('65 m', x1, H - 6);
    g.textAlign = 'left';
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.fillText('50 m', x50 + 4, 14);
  },

  /* ============================================================================
     SETTINGS CHROME — the tab icons and the compact card grid.
     ---------------------------------------------------------------------------
     The panels below this point are unchanged: every control keeps its id, its
     handler and its label text, because they were all written against those ids
     long before this file had a look. What changes is the SHELL around them:

       * each tab in the rail gets an inline SVG icon (asset-free, recolours with
         the tab's own colour) instead of a line of dashed ASCII text;
       * every panel's children are re-grouped into `.set-card` tiles, one card
         per labelled control, so the screen reads as a grid of settings instead
         of one very long horizontal form.

     The grouping is done HERE rather than by rewriting seven render functions,
     and it is re-applied by a MutationObserver whenever one of those functions
     replaces its panel's innerHTML (the camera and graphics panels redraw
     themselves on every pick). Moving nodes into cards keeps their handlers
     attached — nothing is cloned.
     ========================================================================= */

  /* The one line under the HUD LAYOUT card: which layout the battle is using.
     Rewritten by js/hud-layout.js after a save or a reset. */
  _renderHudLayoutCard(){
    const el = document.getElementById('hud-layout-state');
    if(!el) return;
    let text = 'Original layout';
    try {
      text = window.HudLayout ? HudLayout.describe(this.settings) : text;
    } catch(e){}
    el.textContent = text;
    el.classList.toggle('is-custom', /^Custom/.test(text));
  },

  _settingsIconSVG(key){
    const P = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
    const shapes = {
      controls: '<rect x="2.5" y="6.5" width="19" height="11" rx="3"/><path d="M6.5 10.2h.01M10 10.2h.01M13.5 10.2h.01M17 10.2h.01M8 14h8"/>',
      aim:      '<circle cx="12" cy="12" r="7.6"/><path d="M12 2.2v4M12 17.8v4M2.2 12h4M17.8 12h4"/><circle cx="12" cy="12" r="1.4"/>',
      view:     '<path d="M2.2 12S6 5.6 12 5.6 21.8 12 21.8 12 18 18.4 12 18.4 2.2 12 2.2 12z"/><circle cx="12" cy="12" r="3"/>',
      xray:     '<path d="m12 3 9 4.8-9 4.8-9-4.8z"/><path d="m3 12.6 9 4.8 9-4.8M3 16.8l9 4.8 9-4.8"/>',
      camera:   '<path d="M3.6 8h3.2l1.6-2.3h7.2L17.2 8h3.2a1.6 1.6 0 0 1 1.6 1.6v7.8a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 17.4V9.6A1.6 1.6 0 0 1 3.6 8z"/><circle cx="12" cy="13.3" r="3.4"/>',
      graphics: '<path d="M4 7h9M18 7h2M4 12h3.5M12.5 12H20M4 17h9M18 17h2"/><circle cx="15.5" cy="7" r="2.2"/><circle cx="10" cy="12" r="2.2"/><circle cx="15.5" cy="17" r="2.2"/>',
      other:    '<rect x="3.4" y="3.4" width="7.2" height="7.2" rx="1.7"/><rect x="13.4" y="3.4" width="7.2" height="7.2" rx="1.7"/><rect x="3.4" y="13.4" width="7.2" height="7.2" rx="1.7"/><rect x="13.4" y="13.4" width="7.2" height="7.2" rx="1.7"/>',
    };
    const body = shapes[key] || shapes.other;
    return '<svg viewBox="0 0 24 24" ' + P + ' aria-hidden="true">' + body + '</svg>';
  },

  _decorateSettingsTabs(){
    const tabs = document.querySelectorAll('#menu-settings .settings-tab');
    tabs.forEach((tab, i) => {
      if(tab.dataset.iconDone === '1') return;
      /* A tab authored with its own icon, label and sub-label keeps them. The
         rework in v0.73 draws its own (CONTROLS / COMBAT / CAMERA / ...), and
         this decorator used to flatten them into an index + svg + label. */
      if(tab.querySelector('.st-txt')){ tab.dataset.iconDone = '1'; return; }
      tab.dataset.iconDone = '1';
      const key = tab.dataset.tab || 'other';
      /* The authored labels are "-- Controls --" etc.; the dashes were the old
         decoration and there is a real icon now. */
      const label = (tab.textContent || '').replace(/^--\s*/, '').replace(/\s*--$/, '').trim() || key;
      tab.innerHTML =
        '<span class="settings-tab-idx">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="settings-tab-ico">' + this._settingsIconSVG(key) + '</span>' +
        '<span class="settings-tab-label">' + label + '</span>';
    });
    if(!this._settingsObserver && window.MutationObserver){
      const host = document.querySelector('#menu-settings .settings-content');
      if(host){
        this._settingsObserver = new MutationObserver(() => this._decorateSettingsCards());
        this._settingsObserver.observe(host, { childList: true, subtree: true });
      }
    }
  },

  /* Re-group one panel's children into cards. Idempotent: a panel whose children
     are all cards is already done. */
  _decorateSettingsCards(){
    const panels = document.querySelectorAll('#menu-settings .tab-content');
    if(!panels.length) return;
    const obs = this._settingsObserver;
    const host = document.querySelector('#menu-settings .settings-content');
    if(obs) obs.disconnect();
    panels.forEach(panel => {
      /* A panel laid out BY HAND (Combat, Camera, Other in Settings 3.0) brings
         its own cards, and several of its children are un-wrapped display:contents
         grids. Regrouping those would wrap the grid itself in a card and nest
         frames inside frames, so it is left alone. */
      if(panel.dataset && panel.dataset.layout === 'cards') return;
      /* THE ROWS ARE ONE LEVEL DOWN IN MOST PANELS.

         Every render function writes into a named wrapper (#aim-settings,
         #view-settings, …), so the panel's only child is that wrapper. Walk the
         single-child chain and cardify ITS children — the wrapper has to stay in
         the DOM, because the next render replaces its innerHTML and would have
         nothing to write into otherwise. The wrapper becomes the grid. */
      let host = panel;
      while(host.children.length === 1 &&
            host.children[0].tagName === 'DIV' &&
            !host.children[0].classList.contains('seg') &&
            !host.children[0].classList.contains('set-card')){
        host = host.children[0];
      }
      host.classList.add('set-grid');
      const kids = Array.prototype.slice.call(host.children);
      if(!kids.length) return;
      if(kids.every(k => k.classList.contains('set-card'))) return;
      /* What CONTINUES a card rather than starting a new one: the control under
         its own label, the segmented picker under its label, a hint under a
         picker, and the action rows. Everything else begins a card. */
      const isCont = (el) => {
        const c = el.classList;
        if(el.tagName === 'INPUT' || el.tagName === 'BUTTON') return true;
        return c.contains('seg') || c.contains('hint') || c.contains('aim-styles-panel') ||
               c.contains('settings-action-row') || c.contains('offline-progress') ||
               c.contains('set-cont');
      };
      const cards = [];
      let cur = null;
      kids.forEach(el => {
        /* A container that renders itself empty (the mobile-only camera block on
           desktop) would otherwise leave a blank card in the grid. */
        if(el.tagName === 'DIV' && !el.children.length && !(el.textContent || '').trim() && !el.classList.contains('seg')) return;
        if(!cur || !isCont(el)){
          cur = document.createElement('div');
          cur.className = 'set-card';
          /* A bare block (the keybind list, the mobile camera block, the whole
             offline panel) is a full-width card, not a tile. */
          if(el.tagName === 'DIV' && !el.classList.contains('seg')) cur.classList.add('set-card-wide');
          if(el.tagName === 'LABEL' && el.querySelector('input[type=checkbox]')) cur.classList.add('set-card-toggle');
          if(el.classList.contains('hint')) cur.classList.add('set-card-wide');
          cards.push(cur);
        }
        cur.appendChild(el);
      });
      const frag = document.createDocumentFragment();
      cards.forEach(c => frag.appendChild(c));
      host.appendChild(frag);
    });
    if(obs && host) obs.observe(host, { childList: true, subtree: true });
  },

  _decorateSettings(){
    try { this._decorateSettingsTabs(); } catch(e){ console.warn('[settings] tabs:', e); }
    try { this._decorateSettingsCards(); } catch(e){ console.warn('[settings] cards:', e); }
  },

  /* Tab switching for settings */
  _wireSettingsTabs(){
    document.querySelectorAll('.settings-tab').forEach(tab => {
      tab.onclick = () => {
        document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        const content = document.getElementById('tab-' + tab.dataset.tab);
        if(content) content.classList.add('active');
        /* The newly shown panel may never have been decorated (or was rebuilt
           while hidden); a fresh pass also replays the card entrance animation. */
        try { this._decorateSettingsCards(); } catch(e){}
        /* THE OTHER PANEL IS REBUILT ON ENTRY.

           It was drawn once at page load, which was fine while everything on it
           was a stored preference. It now also names the tank the Tutorial
           button will spawn — and that is chosen in the garage, before the
           settings screen exists, so a load-time snapshot would keep
           announcing whichever tank was selected when the page booted. */
        if(tab.dataset.tab === 'other'){
          try { this._renderOtherSettings(); } catch(e){ console.warn('[settings] other panel:', e); }
        } else if(this._offlineUnsub){
          /* Leaving the tab closes the offline row's subscription too. */
          try { this._offlineUnsub(); } catch(e){}
          this._offlineUnsub = null;
        }
      };
    });
  },

  /* ---------- view-range settings (opacity + color + WIDTH) ---------- */
  _renderViewSettings(){
    const wrap = document.getElementById('view-settings');
    if(!wrap) return;
    const w = Math.round(this.settings.viewRangeWidth * 100);
    wrap.innerHTML = `
      <label>View-range circle opacity: <span id="view-op-val">${Math.round(this.settings.viewRangeOpacity*100)}%</span></label>
      <input type="range" id="view-op" min="0" max="100" value="${Math.round(this.settings.viewRangeOpacity*100)}">
      <label>View-range circle color</label>
      <input type="color" id="view-color" value="${this.settings.viewRangeColor}">
      <label>View-range circle width (0% = thin ring, 100% = fat ring): <span id="view-width-val">${w}%</span></label>
      <input type="range" id="view-width" min="0" max="100" value="${w}">`;
    document.getElementById('view-op').oninput = e=>{
      this.settings.viewRangeOpacity = +e.target.value/100;
      document.getElementById('view-op-val').textContent = e.target.value+'%';
      saveSettings(this.settings); this.game.applySettings(this.settings);
    };
    document.getElementById('view-color').oninput = e=>{
      this.settings.viewRangeColor = e.target.value;
      saveSettings(this.settings); this.game.applySettings(this.settings);
    };
    document.getElementById('view-width').oninput = e=>{
      this.settings.viewRangeWidth = +e.target.value/100;
      document.getElementById('view-width-val').textContent = e.target.value+'%';
      saveSettings(this.settings); this.game.applySettings(this.settings);
    };
  },

  /* ---------- camera rotation (arrows / auto / swipe) ---------- */
  _renderCamSettings(){
    const wrap = document.getElementById('cam-settings');
    if(!wrap) return;
    const isMobile = document.body.classList.contains('is-mobile');
    if(isMobile){
      const pz = this.settings.pinchZoom !== false;
      wrap.innerHTML = `
      <label>Two-Finger Zoom</label>
      <div class="seg">
        <div class="seg-opt${pz?' active':''}" data-pinchzoom="1">On</div>
        <div class="seg-opt${pz?'':' active'}" data-pinchzoom="0">Off</div>
      </div>
      <div class="hint">Pinch with two fingers anywhere on the free screen (not on the joysticks) to zoom the camera</div>`;
      wrap.querySelectorAll('[data-pinchzoom]').forEach(el=>{
        el.onclick = ()=>{
          this.settings.pinchZoom = el.dataset.pinchzoom === '1';
          saveSettings(this.settings);
          if(this.game) this.game.applySettings(this.settings);
          this._renderCamSettings();
        };
      });
      const card = document.getElementById('card-touch-cam');
      if(card) card.classList.remove('is-empty');
      return;
    }
    /* Desktop: the brawl camera never rotates, so the rotation options this
       section used to hold have nothing to steer. Zoom lives in Camera above.
       The card is emptied AND hidden — an empty titled box is worse than no box. */
    wrap.innerHTML = '';
    const card = document.getElementById('card-touch-cam');
    if(card) card.classList.add('is-empty');
  },

  /* The camera is the fixed brawl view (config.js CAMERA_STOPS), so the only
     choice left is how far out it sits. The old layout/behaviour/rotation
     options steered cameras that no longer exist and were removed rather than
     left as switches that do nothing. */
  _renderCameraSettings(){
    const wrap = document.getElementById('camera-settings');
    if(!wrap) return;
    const pitchIdx = (typeof this.settings.camPitchIdx === 'number') ? this.settings.camPitchIdx : 0;
    /* No hardcoded degree list: the options ARE config.js CAM_PITCH_OPTIONS,
       so adding an angle there adds a button here. */
    const pitchOpts = (typeof CONFIG !== 'undefined' && CONFIG.CAM_PITCH_OPTIONS) || [20, 30, 40, 45, 50, 60, 80, 85];
    const pitchNames = pitchOpts.map(v => v + '°');
    const zoomAngle = (this.settings.zoomMode === 'angle');
    /* The dev-stage camera work added Rotation (Fixed / Follow hull) and a
       Zoom picker (settings.cameraStage, 0..5) on top of the angle picker.
       All three live here now in order: angle, rotation, zoom. */
    const stage = (typeof this.settings.cameraStage === 'number') ? this.settings.cameraStage : 2;
    const stageNames = ['Closest', 'Close', 'Default', 'Far', 'Farther', 'Widest'];
    const follow = !!this.settings.camFollowHull;
    const followT = !!this.settings.camFollowTurret;
    const mb = this.settings.motionBlur || 'off';
    const mbLine = this.settings.motionBlurLine || 'thin';
    wrap.innerHTML =
      '<label>Camera Angle</label>' +
      '<div class="seg" style="display:grid; grid-template-columns:repeat(' + Math.min(4, pitchNames.length) + ',1fr); gap:4px;">' +
        pitchNames.map((n, i) => '<div class="seg-opt' + (pitchIdx===i?' active':'') + '" data-campitch="' + i + '">' + n + '</div>').join('') +
      '</div>' +
      '<div class="hint">How steeply the view looks down. 20° and 30° are the flat, field-ahead views (40° is the default); 85° is almost straight down. The distance to the tank stays the same; only the angle changes.</div>' +
      '<label style="margin-top:16px">Wheel Zoom Changes</label>' +
      '<div class="seg" style="display:grid; grid-template-columns:repeat(2,1fr); gap:4px;">' +
        '<div class="seg-opt' + (zoomAngle?'':' active') + '" data-zoommode="distance">Distance</div>' +
        '<div class="seg-opt' + (zoomAngle?' active':'') + '" data-zoommode="angle">Angle</div>' +
      '</div>' +
      '<div class="hint">Distance pulls the camera back over the six zoom steps, and the further stops also rise, so zooming out looks down on more of the field instead of only shrinking the tank. Angle parks it at one distance and scrolls through the camera angles above instead.</div>' +
      '<label style="margin-top:16px">Camera Rotation</label>' +
      '<div class="seg" style="display:grid; grid-template-columns:repeat(3,1fr); gap:4px;">' +
        '<div class="seg-opt' + ((!follow && !followT)?' active':'') + '" data-camfollow="0">Fixed</div>' +
        '<div class="seg-opt' + (follow?' active':'') + '" data-camfollow="1">Follow hull</div>' +
        '<div class="seg-opt' + (followT?' active':'') + '" data-camfollow="2">Follow turret</div>' +
      '</div>' +
      '<div class="hint">Fixed keeps one view of the field. Follow hull turns the view with your tank, so its front always points up the screen. Follow turret turns it with your aim instead, keeping the barrel pointed up the screen — better for leading shots while driving sideways.</div>' +
      '<label style="margin-top:16px">Camera Zoom</label>' +
      '<div class="seg" style="display:grid; grid-template-columns:repeat(3,1fr); gap:4px;">' +
        stageNames.map((n, i) => '<div class="seg-opt' + (stage===i?' active':'') + '" data-camstage="' + i + '">' + n + '</div>').join('') +
      '</div>' +
      '<div class="hint">The scroll wheel (or a two-finger pinch) changes this during a match.</div>' +
      /* MOTION BLUR. Lives in Camera because it is a property of the VIEW, not
         of the graphics preset: the ink chain and shadow quality change what
         the scene looks like, this changes how it feels to move. It is three
         strengths rather than a slider because the effect is already a
         judgement call — "Light / Medium / Strong" is answerable at a glance,
         "0.62" is not. */
      '<label style="margin-top:16px">Motion Blur</label>' +
      '<div class="seg" style="display:grid; grid-template-columns:repeat(4,1fr); gap:4px;">' +
        [['off','Off'],['light','Light'],['medium','Medium'],['strong','Strong']].map(function(o){
          return '<div class="seg-opt' + (mb === o[0] ? ' active' : '') + '" data-mb="' + o[0] + '">' + o[1] + '</div>';
        }).join('') +
      '</div>' +
      '<div class="hint">The picture smears behind a fast camera swing or a hard drive, and is perfectly sharp while the view is still. Off by default.</div>' +
      '<label style="margin-top:16px">Trail Style</label>' +
      '<div class="seg" style="display:grid; grid-template-columns:repeat(3,1fr); gap:4px;">' +
        [['thin','Short'],['bold','Long'],['dense','Smooth']].map(function(o){
          return '<div class="seg-opt' + (mbLine === o[0] ? ' active' : '') + '" data-mbline="' + o[0] + '">' + o[1] + '</div>';
        }).join('') +
      '</div>' +
      '<div class="hint">How far that smear reaches: a tight short trail, a longer one, or many fine copies blended into a smooth one. Pairs with any strength above.</div>';
    wrap.querySelectorAll('[data-mb]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.motionBlur = el.dataset.mb;
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderCameraSettings();
      };
    });
    wrap.querySelectorAll('[data-mbline]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.motionBlurLine = el.dataset.mbline;
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderCameraSettings();
      };
    });
    wrap.querySelectorAll('[data-campitch]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.camPitchIdx = +el.dataset.campitch;
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderCameraSettings();
      };
    });
    wrap.querySelectorAll('[data-zoommode]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.zoomMode = el.dataset.zoommode === 'angle' ? 'angle' : 'distance';
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderCameraSettings();
      };
    });
    wrap.querySelectorAll('[data-camfollow]').forEach(el=>{
      el.onclick = ()=>{
        const pick = el.dataset.camfollow;
        this.settings.camFollowHull = pick === '1';
        this.settings.camFollowTurret = pick === '2';
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderCameraSettings();
      };
    });
          wrap.querySelectorAll('[data-camstage]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.cameraStage = +el.dataset.camstage;
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderCameraSettings();
      };
    });
    this._cardifySettings(wrap, {
      'Camera Angle': 'ANGLE',
      'Wheel Zoom Changes': 'ZOOM',
      'Camera Rotation': 'ZOOM',
      'Camera Zoom': 'ZOOM',
      'Motion Blur': 'MOTION',
      'Trail Style': 'MOTION',
    });
  },

  /* ---------- graphics quality ---------- */
  _renderGraphicsSettings(){
    const wrap = document.getElementById('graphics-settings');
    if(!wrap) return;
    const q = this.settings.graphicsQuality || 'default';
    wrap.innerHTML = `
      <label>Graphics Quality</label>
      <div class="seg">
        <div class="seg-opt${q==='ultralow'?' active':''}" data-gfx="ultralow">Ultra Low</div>
        <div class="seg-opt${q==='low'?' active':''}" data-gfx="low">Low</div>
        <div class="seg-opt${q==='default'?' active':''}" data-gfx="default">Default</div>
        <div class="seg-opt${q==='ultra'?' active':''}" data-gfx="ultra">Ultra</div>
      </div>
      <div class="hint">Ultra Low: lowest resolution, no shadows.<br>
        Low: no shadows.<br>
        Default: adaptive medium quality with shadows.<br>
        <b>Ultra</b>: volumetric sun light + atmosphere, full particles. Recommended with <b>WebGPU</b>.</div>`;
    wrap.querySelectorAll('[data-gfx]').forEach(el=>{
      el.onclick = ()=>{
        const pick = el.dataset.gfx;
        wrap.querySelectorAll('[data-gfx]').forEach(x=>x.classList.remove('active'));
        el.classList.add('active');
        this.settings.graphicsQuality = pick;
        saveSettings(this.settings);
        /* Switching the quality tier must actually take effect — unlock the
           one-shot graphics lock so applySettings() can re-run, instead of
           silently saving a setting that never applies (which would lie to
           the player). Low/Default/Ultra Low apply live, with no reload. */
        if(this.game){ this.game._graphicsLocked = false; this.game.applySettings(this.settings); }
        if(pick === 'ultra'){
          const gpu = !!(navigator && navigator.gpu) && !(window._game && window._game._webgpuProbeDone && !window._game._webgpuAvailable);
          /* Ultra's volumetric sun light + atmosphere and higher shadow map
             only take full effect after a reload. Be honest about that and
             warn before reloading — never reload silently. */
          const msg = 'ULTRA graphics is recommended — your device runs it ' +
            (gpu ? 'very well with WebGPU.' : 'with WebGL 2 (no WebGPU support detected, Ultra still works).') +
            '\n\nUltra needs the game to reload before it takes full effect.\n\nReload now? (Choosing \"Cancel\" keeps your current session; the setting is saved and applies on the next launch.)';
          if(confirm(msg)) location.reload();
        }
      };
    });
  },

  /* ---------- multiplayer networking settings ---------- */
  _renderNetSettings(){
    const wrap = document.getElementById('net-settings');
    if(!wrap) return;
    const p2p = !!(this.settings && this.settings.p2pHostFastPath === true);
    const isHosting = !!(this.game && this.game.mode === 'host');
    wrap.innerHTML = `
      <label>P2P host mode</label>
      <div class="hint">When you host a room, clients connect directly to you over WebRTC instead of through the server relay. This can cut the lag your friends feel, but it only helps when their connection to you is better than their connection to the server. Leave it off unless someone is reporting lag.</div>
      <div class="seg">
        <div class="seg-opt${p2p?' active':''}" data-p2p="1">On</div>
        <div class="seg-opt${p2p?'':' active'}" data-p2p="0">Off (relay)</div>
      </div>
      <div class="hint">This only takes effect for rooms you host. Joining a room always uses whatever the host chose.</div>
      ${isHosting
        ? '<div class="muted" style="margin-top:14px">P2P is live for this room.</div>'
        : ''}
    `;
    const on = document.querySelector('[data-p2p="1"]');
    const off = document.querySelector('[data-p2p="0"]');
    if(on) on.onclick = ()=>{
      this.settings.p2pHostFastPath = true;
      saveSettings(this.settings);
      this._renderNetSettings();
      Audio.click();
    };
    if(off) off.onclick = ()=>{
      this.settings.p2pHostFastPath = false;
      saveSettings(this.settings);
      this._renderNetSettings();
      Audio.click();
    };
  },

  /* ---------- other settings (screen shake / muzzle FX / FPS) ---------- */
  _renderOtherSettings(){
    const wrap = document.getElementById('other-settings');
    if(!wrap) return;
    /* The offline row subscribes to OfflinePack for live progress. Re-rendering
       the panel builds a new row, so the old subscription has to go or every
       settings click would stack one more listener on the same module. */
    if(this._offlineUnsub){ try { this._offlineUnsub(); } catch(e){} this._offlineUnsub = null; }
    const camSen = Math.round(this.settings.cameraSensitivity != null ? this.settings.cameraSensitivity : 100);
    const sh = Math.round(this.settings.screenShake != null ? this.settings.screenShake : 100);
    const mf = this.settings.muzzleFx !== false;
    const sf = !!this.settings.showFps;
    const nm = localStorage.getItem('nightMode') === '1';
    const nmi = localStorage.getItem('nightModeStrong') === '1';
    // Graphics backend: what is running, and whether this device can do WebGPU.
    const rb = ['auto','webgpu','webgl2'].indexOf(this.settings.rendererBackend) >= 0 ? this.settings.rendererBackend : 'auto';
    /* THREE STATES, NOT TWO. "No WebGPU API at all" is a hard no; "API present
       but the adapter probe said no" is a soft no; "API present, probe still
       running" is UNKNOWN. Treating unknown as no is what greyed the WebGPU
       option out on phones that fully support it — the probe only used to run
       when WebGPU had already been chosen, so on Auto it never ran at all. */
    const gpuApi = !!(typeof navigator !== 'undefined' && navigator.gpu);
    const gpuProbed = !!(window._game && window._game._webgpuProbeDone);
    const gpuOk = gpuProbed ? !!window._game._webgpuAvailable : gpuApi;
    const gpuWhy = !gpuApi
      ? 'This browser exposes no WebGPU API at all (needs Chrome/Edge 113+ or Safari 26+).'
      : (gpuProbed && !gpuOk ? 'WebGPU is advertised here but no GPU device could be opened.' : '');
    const curBackend = (window._game && window._game._backend) ? window._game._backend : 'not started yet';
    /* The tank the lesson will spawn. _spawnLocal already reads the same
       setting, so naming it here is a promise the code keeps by itself. */
    const selDef = (typeof TANKS !== 'undefined') ? (TANKS[this.settings.selectedTank] || TANKS.coolbuddy) : null;
    const selName = selDef ? selDef.name : 'your selected tank';
    wrap.innerHTML = `
      <label>Offline play</label>
      <div class="settings-action-row">
        <div class="hint" id="offline-pack-hint" style="margin:0">Checking what is already stored…</div>
        <div class="settings-btn settings-btn-primary" id="btn-offline-pack" role="button" tabindex="0">Download offline pack</div>
      </div>
      <div class="offline-progress hidden" id="offline-pack-progress">
        <div class="offline-bar"><i id="offline-pack-fill"></i></div>
        <div class="offline-progress-text"><span id="offline-pack-pct">0%</span><span id="offline-pack-count"></span></div>
      </div>
      <div class="offline-link hidden" id="btn-offline-clear">Delete the offline files</div>
      <label>Tutorial</label>
      <div class="settings-action-row">
        <div class="hint" style="margin:0">Replays the Testgrounds lesson — look, drive, fire, targets, dummies and the live bot — with <b>${selName}</b>.
          The range stays open afterwards; nothing is paid out a second time.</div>
        <div class="settings-btn settings-btn-primary" id="btn-settings-tutorial" role="button" tabindex="0">Play tutorial</div>
      </div>
      <label style="margin-top:18px">Camera sensitivity: <span id="camsen-val">${camSen}%</span></label>
      <input type="range" id="camsen-op" min="10" max="300" value="${camSen}">
      <label style="margin-top:18px">Screen shake strength: <span id="shake-val">${sh}%</span></label>
      <input type="range" id="shake-op" min="0" max="100" value="${sh}">
      <label style="margin-top:18px">Muzzle effects (flash &amp; smoke)</label>
      <div class="seg">
        <div class="seg-opt${mf?' active':''}" data-muzzle="1">On</div>
        <div class="seg-opt${mf?'':' active'}" data-muzzle="0">Off</div>
      </div>
      <label style="margin-top:18px">Night mode</label>
      <div class="seg">
        <div class="seg-opt${nm?' active':''}" data-night="1">On</div>
        <div class="seg-opt${nm?'':' active'}" data-night="0">Off</div>
      </div>
      <div id="night-intensity-wrap" style="margin-top:12px;${nm?'':'display:none'}">
        <label>Night intensity</label>
        <div class="seg">
          <div class="seg-opt${!nmi?' active':''}" data-nightstr="0">Weak</div>
          <div class="seg-opt${nmi?' active':''}" data-nightstr="1">Strong</div>
        </div>
      </div>
      <label style="margin-top:18px">FPS counter</label>
      <div class="seg">
        <div class="seg-opt${sf?' active':''}" data-fps="1">On</div>
        <div class="seg-opt${sf?'':' active'}" data-fps="0">Off</div>
      </div>
      <div class="hint">Shows frames per second in the top-right corner during a match</div>
      <label style="margin-top:18px">Graphics backend</label>
      <div class="seg">
        <div class="seg-opt${rb==='auto'?' active':''}" data-backend="auto">Auto</div>
        <div class="seg-opt${rb==='webgpu'?' active':''}" data-backend="webgpu"${gpuOk?'':' style="opacity:.45"'}>WebGPU</div>
        <div class="seg-opt${rb==='webgl2'?' active':''}" data-backend="webgl2">WebGL 2</div>
      </div>
      <div class="hint">Auto uses WebGL 2 — it measured faster than WebGPU on this game's shaders.
        WebGPU is here if you want to try it: pick it, reload, and the game starts on the WebGPU renderer.
        If the device cannot start it, the game falls back to WebGL 2 by itself. ${gpuOk?'':'<br>' + gpuWhy}
        Running now: <b>${curBackend}</b>. A new choice is used the next time the game loads.</div>
      <label style="margin-top:18px">Live render test</label>
      <div class="settings-action-row">
        <div class="hint" style="margin:0">Opens a window with two engines — WebGL 2 and WebGPU — drawing the same tanks side by side while they keep spawning. Watch them race, then click the dimmed background to close.</div>
        <div class="settings-btn settings-btn-primary" id="btn-settings-live-test" role="button" tabindex="0">Make a live test</div>
      </div>`;
    /* OFFLINE PACK. The button is wired before the rest of the panel because
       its meaning depends on the state the module reports, not on a setting. */
    try { this._wireOfflinePack(); } catch(e){ console.warn('[settings] offline pack:', e); }
    /* START THE LESSON FROM HERE. It always plays the COURSE (true), not free
       practice: a button labelled Tutorial that quietly dropped you into an
       empty range after you had finished it once would be lying. The settings
       screen is closed first, because startTutorial starts a battle and a
       panel left open would sit on top of the tank. */
    const tutBtn = document.getElementById('btn-settings-tutorial');
    if(tutBtn) tutBtn.onclick = ()=>{
      Audio.click();
      if(window.Tutorial && Tutorial.startTraining){
        this.show('menu-main');
        Tutorial.startTraining(true);
      } else {
        this.toast('Tutorial is not available');
      }
    };
    const liveBtn = document.getElementById('btn-settings-live-test');
    if(liveBtn) liveBtn.onclick = ()=>{
      Audio.click();
      if(window.RenderLiveTest && RenderLiveTest.open){
        RenderLiveTest.open();
      } else {
        this.toast('Live test is not available');
      }
    };
    document.getElementById('camsen-op').oninput = e=>{
      this.settings.cameraSensitivity = +e.target.value;
      document.getElementById('camsen-val').textContent = e.target.value+'%';
      saveSettings(this.settings);
      if(this.game) this.game.applySettings(this.settings);
    };
    document.getElementById('shake-op').oninput = e=>{
      this.settings.screenShake = +e.target.value;
      document.getElementById('shake-val').textContent = e.target.value+'%';
      saveSettings(this.settings);
      if(this.game) this.game.applySettings(this.settings);
    };
    wrap.querySelectorAll('[data-muzzle]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.muzzleFx = el.dataset.muzzle === '1';
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderOtherSettings();
      };
    });
    wrap.querySelectorAll('[data-night]').forEach(el=>{
      el.onclick = ()=>{
        const on = el.dataset.night === '1';
        localStorage.setItem('nightMode', on ? '1' : '0');
        document.body.classList.toggle('night', on);
        const iw = document.getElementById('night-intensity-wrap');
        if(iw) iw.style.display = on ? '' : 'none';
        if(!on) document.body.classList.remove('strong');
        Audio.click();
        this._renderOtherSettings();
      };
    });
    wrap.querySelectorAll('[data-nightstr]').forEach(el=>{
      el.onclick = ()=>{
        const strong = el.dataset.nightstr === '1';
        localStorage.setItem('nightModeStrong', strong ? '1' : '0');
        document.body.classList.toggle('strong', strong);
        Audio.click();
        this._renderOtherSettings();
      };
    });
    wrap.querySelectorAll('[data-fps]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.showFps = el.dataset.fps === '1';
        saveSettings(this.settings);
        if(this.game) this.game.applySettings(this.settings);
        this._renderOtherSettings();
      };
    });
    wrap.querySelectorAll('[data-backend]').forEach(el=>{
      el.onclick = ()=>{
        this.settings.rendererBackend = el.dataset.backend;
        saveSettings(this.settings);
        Audio.click();
        this._renderOtherSettings();
      };
    });
    /* Each run of labels becomes its own card (see _cardifySettings). */
    this._cardifySettings(wrap, {
      'Offline play': 'OFFLINE',
      'Tutorial': 'TUTORIAL',
      'Camera sensitivity': 'FEEL',
      'Screen shake strength': 'FEEL',
      'Muzzle effects': 'FEEL',
      'Night mode': 'LOOK',
      'FPS counter': 'HUD',
      'Graphics backend': 'RENDERER',
      'Live render test': 'RENDERER',
    });
    /* NETWORK. _renderNetSettings has always existed and the P2P choice has
       always been saved, but its host element was never in the markup, so the
       option could not be reached at all. It lives in its own card here. */
    const netCard = document.createElement('section');
    netCard.className = 'set-card';
    netCard.innerHTML = '<h3 class="set-card-title">NETWORK</h3><div id="net-settings"></div>';
    wrap.appendChild(netCard);
    try { this._renderNetSettings(); } catch(e){ console.warn('[settings] net:', e); }
  },

  /* ---------- offline pack (Settings -> Other) ---------- */
  /* The row's whole meaning depends on what js/offline-pack.js reports, so it
     is rendered from the module's state and re-rendered on every update
     instead of being written once into innerHTML. */
  _wireOfflinePack(){
    const hint = document.getElementById('offline-pack-hint');
    const btn  = document.getElementById('btn-offline-pack');
    const clr  = document.getElementById('btn-offline-clear');
    if(!hint || !btn) return;
    if(typeof OfflinePack === 'undefined'){
      hint.textContent = 'Offline downloads are not available in this build.';
      btn.style.display = 'none';
      return;
    }
    const PF = OfflinePack;
    const render = (s)=>{
      /* The panel is rebuilt constantly; a row that has left the document is
         done listening. This is the one place that notices. */
      if(!document.body.contains(hint)){
        if(this._offlineUnsub){ try { this._offlineUnsub(); } catch(e){} this._offlineUnsub = null; }
        return;
      }
      this._renderOfflinePackBlock(s);
    };
    this._offlineUnsub = PF.onUpdate(render);
    btn.onclick = ()=>{
      Audio.click();
      const s = PF.state();
      if(s.status === 'downloading'){ PF.cancel(); this.toast('Offline download cancelled'); return; }
      /* Already complete = "Update files": re-fetch everything, because the
         point of pressing it again is to get the new build. */
      const force = s.status === 'ready';
      PF.start({ force: force }).then((r)=>{
        if(!r) return;
        /* A stopped run that left the old pack intact says so, instead of
           announcing a fresh "ready" over files it did not touch. */
        if(r.notice && r.status === 'ready'){ this.toast(r.notice); return; }
        if(r.status === 'ready'){
          this.toast('Offline pack ready — ' + r.total + ' files, ' + PF.fmtBytes(r.bytes) + '. The game works without internet now.');
        } else if(r.status === 'partial'){
          this.toast(r.error || 'Offline pack incomplete — press Download again to finish');
        } else if(r.status === 'error'){
          this.toast('Offline download failed: ' + r.error);
        }
      }).catch((e)=>{
        /* The module reports its own failures in its state; this only catches a
           throw it did not expect (a blocked Cache API, a missing manifest).
           Without it the promise rejects and the game's unhandled-rejection
           overlay fires over a download the player can simply press again. */
        console.warn('[offline-pack] start threw:', e);
        this.toast('Offline download failed: ' + ((e && e.message) || 'unknown error'));
      });
    };
    if(clr) clr.onclick = ()=>{
      Audio.click();
      PF.clear().then(()=> this.toast('Offline files deleted'));
    };
    PF.refresh();
  },

  _renderOfflinePackBlock(s){
    const hint = document.getElementById('offline-pack-hint');
    const btn  = document.getElementById('btn-offline-pack');
    const clr  = document.getElementById('btn-offline-clear');
    const prog = document.getElementById('offline-pack-progress');
    const fill = document.getElementById('offline-pack-fill');
    const pct  = document.getElementById('offline-pack-pct');
    const cnt  = document.getElementById('offline-pack-count');
    if(!hint || !btn) return;
    const PF = window.OfflinePack;
    const fb = PF ? PF.fmtBytes : (n)=> Math.round((n || 0) / 1048576) + ' MB';
    const saveData = !!(navigator.connection && navigator.connection.saveData);
    const notice = s.notice
      ? '<div style="margin:0 0 6px;color:#ffd479">' + s.notice + '</div>'
      : '';
    const showProgress = (on)=>{ if(prog) prog.classList.toggle('hidden', !on); };
    const showClear = (on)=>{
      if(!clr) return;
      clr.classList.toggle('hidden', !on);
      clr.textContent = 'Delete the offline files' + (s.bytes ? ' (' + fb(s.bytes) + ')' : '');
    };
    const persistNote = ()=>{
      if(s.persisted === true){
        return '<br><b>Storage protected</b> — the browser will not clear these files to free up space.';
      }
      if(s.persisted === false){
        return '<br><b>Storage is not protected.</b> If the phone runs low on space, or the game sits unused for a long time in a battery-saving / data-saver mode, the browser may clear these files. Freeing space, or installing the game to the home screen and downloading again, usually gets protection granted.';
      }
      return '';
    };

    if(s.status === 'unsupported'){
      hint.innerHTML = 'Offline play needs a secure (https) page that allows cache storage. This browser or page cannot keep the game files.';
      btn.style.display = 'none';
      showProgress(false); showClear(false);
      return;
    }
    btn.style.display = '';

    if(s.status === 'downloading'){
      hint.innerHTML = 'Downloading the game files… keep this tab open. Files already saved are skipped, so closing it is safe — press Download again later to continue.';
      btn.textContent = 'Cancel';
      showProgress(true); showClear(false);
      const p = s.total ? Math.min(100, Math.round(s.done / s.total * 100)) : 0;
      if(fill) fill.style.width = p + '%';
      if(pct) pct.textContent = p + '%';
      if(cnt) cnt.textContent = s.done + ' / ' + (s.total || '?') + ' files · ' + fb(s.bytes) + (s.totalBytes ? ' of ' + fb(s.totalBytes) : '');
      return;
    }

    showProgress(false);

    if(s.status === 'ready'){
      hint.innerHTML = notice + '<b>Ready.</b> ' + s.total + ' files, ' + fb(s.bytes) + ' stored' +
        (PF && s.savedAt ? ' on ' + PF.fmtDate(s.savedAt) : '') +
        '. The garage, training and battles against bots work without internet; multiplayer still needs a connection.' +
        persistNote();
      btn.textContent = 'Update files';
      showClear(true);
      return;
    }

    if(s.status === 'partial'){
      hint.innerHTML = notice + '<b>Incomplete.</b> ' + (s.error ? s.error + '. ' : '') +
        (s.filesCached || s.done) + ' of ' + (s.total || '?') + ' files are saved. Press Download to finish — files already saved are skipped.' + persistNote();
      btn.textContent = 'Finish download';
      showClear(true);
      return;
    }

    /* EVICTED — the browser deleted files that a complete pack used to hold.
       This is the state that used to be invisible: the meta said "ready", the
       cache was short a few boot files, and the game came up black with no
       explanation. Saying so plainly, and pointing at the fix, is the whole
       point of verifying. */
    if(s.status === 'evicted'){
      hint.innerHTML = '<b>The offline files are gone.</b> The browser cleared them to free up space' +
        (s.coreMissing ? ' — ' + s.coreMissing + ' game files are missing' : '') +
        '. Reconnect to the internet and press Download again. Installing the game to the home screen, ' +
        'and keeping a little free space on the device, makes the browser far less likely to do this.';
      btn.textContent = 'Download again';
      showClear(!!s.filesCached);
      return;
    }

    if(s.status === 'error'){
      hint.innerHTML = 'Download failed: ' + (s.error || 'unknown error') + '. Check the connection and try again.';
      btn.textContent = 'Try again';
      showClear(!!s.filesCached);
      return;
    }

    /* idle — nothing downloaded yet. */
    const size = s.totalBytes ? ' (about ' + fb(s.totalBytes) + ')' : '';
    const files = s.total ? s.total + ' game files' : 'every game file';
    hint.innerHTML = 'Downloads ' + files + size + ' once, so the garage, training and battles against bots keep working with no internet.' +
      (saveData ? ' <b>Data Saver is on</b> — turn it off for this site first, or the browser may pause a download this large.' : '');
    btn.textContent = 'Download offline pack';
    showClear(false);
  },

  /* ---------- collections ---------- */
  /* THIS LIST IS THE COLLECTIONS MENU. It is written out by hand, so a tank
     added to TANKS and TANK_ORDER does NOT appear here on its own — it has to
     be placed in a row or the garage is simply missing it, with no error and
     nothing in the console to explain why. That is exactly what happened to the
     Mortar: it was fully playable, fully in the roster, and invisible.

     If you add a tank, add it here too.

     SLOT ORDER IS COLUMN-MAJOR, and the two rows are drawn 1 3 5 over 2 4:

         slot 1   slot 3   slot 5
         slot 2   slot 4

     so index 0/2/4 of `tanks` is the top row and index 1/3 is the bottom row.
     _renderCollections splits them on that rule — the array order IS the slot
     numbering, and the DOM is built odd-first to match.

     A slot may hold three things:
       'tankId'          a real tank from TANKS
       { soon: 'Name' }  announced content that has no model yet. Drawn as a
                         locked COMING SOON tile carrying the planned name, so
                         the roster reads as a finished plan rather than as
                         holes in the grid.
       null              genuinely empty slot

     The number of collections is not fixed here; the research path in
     research.js walks this same list, so adding collection 5 below adds its
     five research steps automatically. */
  _COLLECTIONS: [
    /* C1 — Coolbuddy, Ark, Ghost, Grom, Sturmratte. ARK is the tank whose id is
       `striker` (config.js: name:'Ark'), so slot 2 is that id — and that legacy
       id is exactly why the tank actually NAMED Striker is `striker2` in C3.
       Hellfire, Bradley and Striker were "soon" markers until their models
       arrived (TL/fixed tanks/final) and are real tanks now, which also makes
       three research-path steps real rewards instead of signposts. */
    { id: 1, tanks: ['coolbuddy','striker','ghost','grom','sturmratte'] },
    { id: 2, tanks: ['hellfire','burst','demolisher','predator','bradley'] },
    { id: 3, tanks: [{ soon: 'Mystery' },{ soon: 'Kosmo' },'double','striker2','helix'] },
    { id: 4, tanks: ['mortar',{ soon: 'Penetrator' },{ soon: 'Liqvidator' },{ soon: 'Tesak' },{ soon: 'Destroyer' }] },
  ],

  _loadCollectionsFromStorage(){
    try {
      const raw = localStorage.getItem('tankparty_collections');
      if(!raw) return;
      const saved = JSON.parse(raw);
      if(!Array.isArray(saved) || !saved.length) return;

      /* MERGE, do not replace — but the BUILT list above is the authority.

         This key is only ever written by the collection editor, so anyone who
         has opened it has a saved layout. The old merge started from that
         layout and repaired it, which meant a stale save could delete a whole
         collection (the check demanded exactly three of them) and could put a
         tank in a slot that no longer exists.

         Inverted: the roster declared above is the layout, and a saved layout
         is only allowed to REORDER the tanks that already belong to the same
         collection. Every tank is always present, a save can never hide one,
         and a slot reserved for announced content ({ soon: 'Name' }) is never
         overwritten by a saved id. Consequence worth knowing: a save still
         cannot move a tank to a DIFFERENT collection, which is deliberate —
         tanks live in the collection declared above, and honouring a cross-
         collection move is what once let one tank appear in three collections
         at once. */
      const built = this._COLLECTIONS.map(c => c.tanks.slice());
      const home = new Map();
      built.forEach((list, ci) => list.forEach(t => { if(typeof t === 'string') home.set(t, ci); }));

      this._COLLECTIONS = this._COLLECTIONS.map((defCol, ci) => {
        const slots = built[ci].slice();
        const src = Array.isArray(saved[ci] && saved[ci].tanks) ? saved[ci].tanks : null;
        if(src){
          src.forEach((id, i) => {
            if(typeof id !== 'string' || home.get(id) !== ci) return;
            if(i >= slots.length) return;
            const at = slots.indexOf(id);
            if(at < 0 || at === i) return;
            const target = slots[i];
            /* A soon marker owns its slot: the roster's plan outranks a save. */
            if(target && typeof target !== 'string') return;
            slots[at] = target || null;
            slots[i] = id;
          });
        }
        return { id: (saved[ci] && saved[ci].id) || defCol.id, tanks: slots };
      });
    } catch(e){}
  },

  _renderCollections(){
    const track = document.getElementById('collections-track');
    if(!track) return;
    track.innerHTML = '';
    const isUnlocked = (id) => id && (this.settings.allUnlocked || (this.settings.unlockedTanks||[]).includes(id));
    const isTankSelected = (id) => id && this.settings.selectedTank === id;

    this._COLLECTIONS.forEach((col, ci) => {
      if(ci > 0){
        const lockDiv = document.createElement('div');
        lockDiv.className = 'collection-lock';
        /* Announced-only slots are not "owned", so they must not count. */
        const realSlots = col.tanks.filter(t => typeof t === 'string');
        const allOwned = realSlots.length > 0 && realSlots.every(t => isUnlocked(t));
        if(allOwned) lockDiv.classList.add('open');
        lockDiv.innerHTML = `<div class="lock-big">${allOwned ? '&#x1F513;' : '&#x1F512;'}</div><div class="lock-text">${allOwned ? 'Unlocked' : 'Locked'}</div>`;
        track.appendChild(lockDiv);
      }

      const card = document.createElement('div');
      card.className = 'collection-card';

      const label = document.createElement('div');
      label.className = 'collection-label';
      label.textContent = col.id + ' Collection';
      card.appendChild(label);

      const topRow = document.createElement('div');
      topRow.className = 'tank-row row-top';
      const botRow = document.createElement('div');
      botRow.className = 'tank-row row-bot';

      /* SLOTS ARE COLUMN-MAJOR: 1 3 5 on top, 2 4 underneath. The array order
         is the slot number, so even indices are the top row. */
      col.tanks.forEach((entry, ti) => {
        const tankId = (typeof entry === 'string') ? entry : null;
        const soon = (entry && typeof entry === 'object' && entry.soon) ? entry.soon : null;
        const slot = document.createElement('div');
        slot.className = 'tank-slot';
        if(tankId && isUnlocked(tankId)){
          slot.classList.add('unlocked');
          if(isTankSelected(tankId)) slot.classList.add('selected');
        }

        if(tankId && isUnlocked(tankId)){
          const t = TANKS[tankId];
          if(t){
            const bodyColor = '#' + t.color.toString(16).padStart(6,'0');
            const turtColor = '#' + t.turretColor.toString(16).padStart(6,'0');
            slot.innerHTML = `<div class="tank-slot-body" style="background:${bodyColor}"></div><div class="tank-slot-turret" style="background:${turtColor}"></div><div class="tank-slot-barrel" style="background:#2a2a2e"></div><div class="tank-name">${t.name}</div>`;
          }
        } else if(soon){
          /* Announced, no model yet: the planned name is shown so the roster
             reads as a plan, not as a hole. Never claimable from the garage. */
          slot.classList.add('locked', 'soon');
          slot.innerHTML = `<div class="soon-badge">COMING SOON</div><div class="lock-icon">&#x1F512;</div><div class="tank-name soon-name">${soon}</div>`;
        } else if(!entry){
          slot.classList.add('locked');
          slot.innerHTML = `<div class="lock-icon">&#x1F512;</div><div class="tank-name">Coming Soon</div>`;
        } else {
          /* Real tank, not unlocked yet: show its NAME with the padlock. The
             collections screen is the roster plan the player is working
             through, so hiding every locked tank behind the word "Locked"
             made four of five slots anonymous. */
          slot.classList.add('locked');
          const lockedDef = tankId ? TANKS[tankId] : null;
          slot.innerHTML = `<div class="lock-icon">&#x1F512;</div><div class="tank-name">${lockedDef ? lockedDef.name : 'Locked'}</div>`;
        }

        slot.addEventListener('click', ()=>{
          if(tankId && isUnlocked(tankId)){
            this.show('menu-tank');
            if(window.TankMenu) TankMenu.show(tankId);
          } else if(soon || !entry){
            this.toast(soon ? (soon + ' — coming soon!') : 'Coming Soon!');
          } else {
            this.toast('Tank locked! Research it to unlock.');
          }
        });

        if(ti % 2 === 0) topRow.appendChild(slot);
        else botRow.appendChild(slot);
      });

      card.appendChild(topRow);
      card.appendChild(botRow);
      track.appendChild(card);
    });

    // LMB drag scroll + MMB fast scroll
    const scroll = document.getElementById('collections-scroll');
    if(scroll && !scroll._dragWired){
      scroll._dragWired = true;
      let dragging = false, dragX = 0, scrollLeft = 0, fastMode = false;
      scroll.addEventListener('mousedown', (e)=>{
        if(e.button === 0 || e.button === 1){
          e.preventDefault();
          dragging = true;
          fastMode = (e.button === 1);
          dragX = e.clientX;
          scrollLeft = scroll.scrollLeft;
          scroll.style.cursor = 'grabbing';
        }
      });
      window.addEventListener('mousemove', (e)=>{
        if(!dragging) return;
        const dx = e.clientX - dragX;
        const speed = fastMode ? 3 : 1;
        scroll.scrollLeft = scrollLeft - dx * speed;
      });
      window.addEventListener('mouseup', ()=>{
        dragging = false;
        fastMode = false;
        if(scroll) scroll.style.cursor = '';
      });
      scroll.addEventListener('wheel', (e)=>{
        e.preventDefault();
        scroll.scrollLeft += e.deltaY * 2;
      }, {passive: false});
    }
  },

  showConnecting(msg){ document.getElementById('connecting').querySelector('h2').textContent = msg||'Connecting…';
    document.getElementById('connecting').classList.remove('hidden'); },
  hideConnecting(){ document.getElementById('connecting').classList.add('hidden'); },

  /* ---------- Codes ---------- */
  /* THE CODE STREAM BEHIND THE CODES SCREEN.

     Generated rather than authored: positions, sizes, speeds and phases are
     random, so the layer never lines up into a visible repeat and it costs zero
     bytes of markup. Deliberately faint (5-12% white, one in four yellow) and
     slow (16-38 s a cycle) -- it is wallpaper behind an input field, not a
     visual effect competing for attention. Pointer-events are off in CSS, so
     nothing here can swallow a click meant for the console. */
  _buildCodesBackground(){
    const host = document.getElementById('codes-fly');
    if(!host || host._built) return;
    host._built = true;
    const words = ['TANK-9F3K','TL-2026','BOX999','/CODE','MORTAR','STEALTH','GG-WP','0x7C4A','RDY-4','SECTOR-7','#4021','LOADOUT','XP+500','CLAN-2K','OBJ-115','>_'];
    let html = '';
    for(let i = 0; i < 24; i++){
      const w = words[i % words.length];
      const x = Math.round(Math.random() * 96);
      const y = Math.round(Math.random() * 96);
      const dur = (16 + Math.random() * 22).toFixed(1);
      const delay = (-Math.random() * 38).toFixed(1);
      const size = 11 + Math.round(Math.random() * 9);
      const op = (0.05 + Math.random() * 0.07).toFixed(3);
      const hot = (i % 4 === 0) ? ' hot' : '';
      html += '<span class="' + hot.trim() + '" style="left:' + x + '%;top:' + y + '%;font-size:' + size +
              'px;opacity:' + op + ';animation-duration:' + dur + 's;animation-delay:' + delay + 's">' + w + '</span>';
    }
    host.innerHTML = html;
  },

  _wireCodes(){
    this._buildCodesBackground();
    const input = document.getElementById('codes-input');
    const btn = document.getElementById('btn-redeem-code');
    if(!btn) return;
    btn.onclick = ()=>{
      const code = input.value.trim();
      if(code === 'ghadwg3u23989syf9ewnasduiuwghda'){
        this.toast('Code redeemed! Opening Menu Editor...');
        MenuEditor.open();
      } else if(code === 'editor123'){
        console.log('editor123: typeof Editor123 =', typeof Editor123);
        if(typeof Editor123 === 'undefined' || !Editor123.open){
          this.toast('Error: Editor123 not loaded. Check console.');
          return;
        }
        this.toast('Code redeemed! Opening Editor Suite...');
        try { Editor123.open(); } catch(e){ console.error(e); this.toast('Error: '+e.message); }
      } else if(code === 'op321'){
        this.settings.allUnlocked = true;
        this.settings.unlockedTanks = Array.from(new Set([...(this.settings.unlockedTanks||[]), 'demolisher', 'predator', 'double', 'burst', 'grom', 'coolbuddy', 'striker', 'ghost', 'sturmratte', 'helix', 'mortar', 'hellfire', 'bradley', 'striker2']));
        saveSettings(this.settings);
        this.toast('All tanks unlocked!');
        setTimeout(() => this._renderCollections(), 50);
      } else if(code === 'reset1'){
        this.settings = resetSettings();
        this.toast('Progress reset!');
        this.show('menu-main');
      } else if(code === 'revertmap'){
        this._revertMap();
      } else if(code.toLowerCase() === 'box999'){
        // Bonus code — grant 50 boxes through the normal storage path so they
        // show up in the crate grid exactly like earned boxes do.
        input.value = '';
        for(var bi = 0; bi < 50; bi++) addClanItem('box', { source:'code', code:'box999' });
        this._initStorageGrid();
        this._updateCurrencies();
        this.toast('Bonus code redeemed — 50 Boxes added!');
      } else if(code.toLowerCase() === 'garage'){
        input.value = '';
        this.toggleMainPreviewMode();
      } else if(code.toLowerCase() === 'fc'){
        input.value = '';
        if(window.Garage && Garage.active){
          const on = Garage.freecam();
          this.toast(on ? 'Freecam ON — WASD/arrows move, drag look, wheel speed, ESC exit' : 'Freecam OFF');
        }else if(window.Garage){
          this.toast('Opening the garage… type fc again');
          this._startMainPreview();
        }else{
          this.toast('Freecam unavailable');
        }
      } else if(code.toLowerCase() === 'prototype1'){
        /* THE HIDDEN PARK WAS NOT REDEEMABLE HERE, AND COULD NOT BE TYPED HERE
           EITHER.

           `prototype1` is the Prototype Park (js/prototype-park.js), and its
           only trigger is a keystroke buffer on the window that deliberately
           IGNORES any key pressed while the target is an input, so that a chat
           box cannot fire it. Inside this screen the focus is in
           #codes-input, which is an input, so typing the code there fed
           nothing to the buffer -- and this handler, which is the other way a
           code can be entered, did not know the word and answered "Invalid
           code". The code was real and working, and could not be redeemed from
           the one screen that exists to redeem codes.

           From the menu there is no world to build in yet, which
           PrototypePark.enter() already handles: it starts the match and
           builds the park once the arena exists. The park posts its own banner
           toast, so this does not add a second one. */
        input.value = '';
        if(window.PrototypePark && PrototypePark.enter){
          try { PrototypePark.enter(); }
          catch(e){ console.error(e); this.toast('Prototype Park failed: ' + e.message); }
        } else {
          this.toast('Prototype Park is not loaded.');
        }
      } else if(code === '/code'){
        // Handle clan code command
        if(this._handleCodeCommand(code)){
          input.value = '';
        }
      } else {
        this.toast('Invalid code');
      }
    };
    input.onkeydown = (e)=>{
      if(e.code==='Enter') btn.click();
    };
    // Revert map button
    const revertBtn = document.getElementById('btn-revert-map');
    if(revertBtn){
      revertBtn.onclick = ()=>{ this._revertMap(); };
      this._refreshRevertBtn(revertBtn);
    }
  },
  _revertMap(){
    if(!hasMainMap()){
      this.toast('No saved main map to revert.');
      return;
    }
    clearMainMap();
    this.toast('Main map reverted to original!');
    const revertBtn = document.getElementById('btn-revert-map');
    if(revertBtn) revertBtn.style.display = 'none';
  },
  _refreshRevertBtn(el){
    el.style.display = hasMainMap() ? '' : 'none';
  },

  /* ---------- storage ---------- */
  _checkWeeklyReset(){
    const s = Menu.settings;
    const wk = getWeekKey();
    if(s.clanWeekKey && s.clanWeekKey !== wk){
      checkClanWeeklyBox(s.clanWeekKey);
      s.clanWeeklyXP = 0;
      s.clanWeekKey = wk;
      s.clanWeeklyRewarded = false;
      s.clanWeekWins = 0;
      s.clanWeekWinsBonus = false;
      s.clanWeekLoginXP = 0;
      saveSettings(s);
    }
  },
  /* Daily login Clan XP: once per day while in a clan (100/day, 700/week cap,
     TL+ subscribers earn 300/day). */
  _checkDailyClanXP(){
    const s = Menu.settings;
    if(!isInClan()) return;
    const day = Math.floor(Date.now() / 86400000);
    if(s.clanLastLoginDay === day) return;
    s.clanLastLoginDay = day;
    const wk = getWeekKey();
    if(s.clanWeekKey !== wk){
      checkClanWeeklyBox(s.clanWeekKey);
      s.clanWeeklyXP = 0;
      s.clanWeekKey = wk;
      s.clanWeeklyRewarded = false;
      s.clanWeekWins = 0;
      s.clanWeekWinsBonus = false;
      s.clanWeekLoginXP = 0;
    }
    const daily = s.tlPlus ? CLAN_TLPLUS_DAILY : CLAN_LOGIN_DAILY;
    const amt = Math.min(daily, CLAN_LOGIN_WEEK_CAP - (s.clanWeekLoginXP || 0));
    if(amt > 0){
      s.clanWeekLoginXP = (s.clanWeekLoginXP || 0) + amt;
      saveSettings(s);
      addClanXP(amt);
      this.toast('+' + amt + ' daily Clan XP' + (s.tlPlus ? ' (TL+ bonus!)' : ''));
    }
  },
  _initStorageGrid(){
    const grid = document.getElementById('storage-grid');
    if(!grid) return;
    grid.innerHTML = '';
    const items = loadClanStorage();
    const boxes = items.filter(it => it.type === 'box');
    const others = items.filter(it => it.type !== 'box');
    if(boxes.length > 0){
      const slot = document.createElement('div');
      slot.className = 'storage-slot';
      slot.style.position = 'relative';
      slot.style.color = '#ffb12b';
      slot.style.fontSize = '28px';
      slot.style.border = '2px solid rgba(255,177,43,0.3)';
      slot.style.cursor = 'pointer';
      slot.title = boxes.length + ' box' + (boxes.length > 1 ? 'es' : '') + ' — click to open';
      slot.innerHTML = '';
      const boxImg = document.createElement('img');
      boxImg.src = 'assets/crate_icon.webp';
      boxImg.style.cssText = 'width:60%;height:60%;object-fit:contain;pointer-events:none;';
      boxImg.onerror = function(){ slot.textContent = '\u{1F4E6}'; };
      slot.appendChild(boxImg);
      const badge = document.createElement('div');
      badge.style.cssText = 'position:absolute;bottom:3px;right:4px;font-size:13px;font-weight:bold;color:#fff;background:rgba(0,0,0,0.8);border:1px solid rgba(255,177,43,0.5);border-radius:8px;padding:2px 6px;line-height:1.2;pointer-events:none;font-family:Arial,sans-serif;';
      badge.textContent = 'x' + boxes.length;
      slot.appendChild(badge);
      slot.addEventListener('click', ()=> this._openBox());
      slot.addEventListener('mousedown', ()=> { this._holdTimer = setTimeout(()=> this._holdOpen = true, 400); });
      slot.addEventListener('mouseup', ()=> { clearTimeout(this._holdTimer); this._holdOpen = false; });
      slot.addEventListener('mouseleave', ()=> { clearTimeout(this._holdTimer); this._holdOpen = false; });
      slot.addEventListener('touchstart', ()=> { this._holdTimer = setTimeout(()=> this._holdOpen = true, 400); }, {passive:true});
      slot.addEventListener('touchend', ()=> { clearTimeout(this._holdTimer); this._holdOpen = false; });
      grid.appendChild(slot);
    }
    for(let i = 0; i < others.length; i++){
      const slot = document.createElement('div');
      slot.className = 'storage-slot';
      slot.style.color = '#ffb12b';
      slot.style.fontSize = '14px';
      slot.style.border = '2px solid rgba(255,177,43,0.3)';
      slot.textContent = others[i].type;
      grid.appendChild(slot);
    }
    for(let i = boxes.length + others.length; i < 48; i++){
      const slot = document.createElement('div');
      slot.className = 'storage-slot';
      slot.title = 'Empty slot';
      grid.appendChild(slot);
    }
  },
  _preloadCrateVideo(){
    if(this._crateVidPreloaded) return;
    this._crateVidPreloaded = true;
    try {
      var v = document.createElement('video');
      v.preload = 'auto';
      v.muted = true;
      v.playsInline = true;
      v.src = 'assets/crate_opening.mp4';
      v.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;top:-9999px;';
      document.body.appendChild(v);
      window._preloadedCrateVid = v;
    } catch(e){}
  },
  _cleanupBoxOverlay(){
    if(this._boxInfoEsc){
      document.removeEventListener('keydown', this._boxInfoEsc, true);
      this._boxInfoEsc = null;
    }
    var old = document.getElementById('box-overlay');
    if(old){
      var vid = old.querySelector('video');
      if(vid && vid !== window._preloadedCrateVid){
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } else if(vid === window._preloadedCrateVid){
        vid.pause();
        vid.currentTime = 0;
        vid.onended = null;
        vid.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;top:-9999px;';
        document.body.appendChild(vid);
      }
      old.remove();
    }
    this._boxOpening = false;
  },
  _openBox(count){
    count = count || 1;
    if(this._boxOpening) return;
    this._boxOpening = true;
    this._cleanupBoxOverlay();
    var items = loadClanStorage();
    var totalBoxes = items.filter(function(it){ return it.type === 'box'; }).length;
    if(totalBoxes <= 0){ this._boxOpening = false; return; }
    if(count > totalBoxes) count = totalBoxes;
    for(var i = 0; i < count; i++){
      var idx = items.findIndex(function(it){ return it.type === 'box'; });
      if(idx !== -1) removeClanItem(idx);
    }

    var isBulk = count > 1;
    var bulkMult = isBulk ? Math.min(3, 1 + Math.log2(count) * 0.3) : 1;
    var rolls = [];
    for(var ri = 0; ri < count; ri++){
      var rw = Menu._rollBoxReward();
      var baseAmt = rw.amounts[Math.floor(Math.random()*rw.amounts.length)];
      rolls.push({ name:rw.name, icon:rw.icon, amount:Math.round(baseAmt * bulkMult), key:rw.key });
    }

    var self = this;
    var overlay = document.createElement('div');
    overlay.id = 'box-overlay';
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:99999;background:rgba(0,0,0,0.95);display:flex;align-items:center;justify-content:center;flex-direction:column;';
    document.body.appendChild(overlay);

    var vid = null;
    if(window._preloadedCrateVid){
      vid = window._preloadedCrateVid;
      vid.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;object-fit:contain;z-index:1;';
      overlay.appendChild(vid);
    }

    var rewardDiv = document.createElement('div');
    rewardDiv.style.cssText = 'position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;gap:16px;opacity:0;transition:opacity 0.5s ease, filter 0.4s ease;';

    var title = document.createElement('div');
    title.textContent = isBulk ? (count + ' Boxes Opened!') : 'Congratulations!';
    title.style.cssText = 'font-size:' + (isBulk ? '32px' : '38px') + ';font-weight:bold;color:#ffb12b;letter-spacing:2px;';
    rewardDiv.appendChild(title);

    var row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-direction:row;align-items:center;justify-content:center;gap:16px;flex-wrap:wrap;';

    if(isBulk){
      var totals = {};
      for(var ti = 0; ti < rolls.length; ti++){
        var rr = rolls[ti];
        if(!totals[rr.key]) totals[rr.key] = {name:rr.name, icon:rr.icon, amount:0, count:0};
        totals[rr.key].amount += rr.amount;
        totals[rr.key].count++;
      }
      var tArr = Object.values(totals);
      for(var tj = 0; tj < tArr.length; tj++){
        var t = tArr[tj];
        var card = document.createElement('div');
        card.style.cssText = 'text-align:center;';
        card.innerHTML = '<div style="width:110px;height:110px;border:3px solid #ffb12b;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(255,177,43,0.08);gap:2px;margin:0 auto;"><img src="' + t.icon + '" style="width:44px;height:44px;" loading="eager"><div style="font-size:20px;font-weight:bold;color:#ffb12b;">+' + t.amount.toLocaleString() + '</div></div><div style="font-size:13px;color:#aaa;margin-top:6px;">' + t.name + ' x' + t.count + '</div>';
        row.appendChild(card);
      }
    } else {
      var single = rolls[0];
      var card2 = document.createElement('div');
      card2.style.cssText = 'text-align:center;';
      card2.innerHTML = '<div style="width:110px;height:110px;border:3px solid #ffb12b;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(255,177,43,0.08);gap:2px;"><img src="' + single.icon + '" style="width:44px;height:44px;" loading="eager"><div style="font-size:20px;font-weight:bold;color:#fff;">+' + single.amount.toLocaleString() + '</div></div><div style="font-size:13px;color:#aaa;margin-top:6px;">' + single.name + '</div>';
      row.appendChild(card2);
    }
    rewardDiv.appendChild(row);
    overlay.appendChild(rewardDiv);

    var btnRow = document.createElement('div');
    btnRow.style.cssText = 'position:relative;z-index:2;display:flex;gap:10px;margin-top:20px;flex-wrap:wrap;justify-content:center;opacity:0;transition:opacity 0.4s ease, filter 0.4s ease;';

    var claimBtn = document.createElement('div');
    claimBtn.style.cssText = 'padding:12px 36px;background:linear-gradient(135deg,#ffb12b,#e6951a);color:#1a1a1a;font-size:16px;font-weight:bold;border-radius:25px;cursor:pointer;font-family:Arial,sans-serif;letter-spacing:1px;';
    claimBtn.textContent = 'CLAIM';
    btnRow.appendChild(claimBtn);

    var remaining = loadClanStorage().filter(function(it){ return it.type === 'box'; }).length;
    var openOpts = [];
    if(remaining >= 3) openOpts.push({label:'Open 3x', val:3});
    if(remaining >= 5) openOpts.push({label:'Open 5x', val:5});
    if(remaining >= 10) openOpts.push({label:'Open 10x', val:10});
    if(remaining > 1) openOpts.push({label:'Open All (' + remaining + ')', val:remaining});
    for(var oi = 0; oi < openOpts.length; oi++){
      (function(opt){
        var b = document.createElement('div');
        b.style.cssText = 'padding:10px 18px;background:rgba(255,255,255,0.1);border:2px solid rgba(255,255,255,0.25);border-radius:20px;color:#fff;font-size:13px;font-weight:bold;cursor:pointer;font-family:Arial,sans-serif;';
        b.textContent = opt.label;
        b.addEventListener('click', function(){
          self._holdOpen = false;
          self._cleanupBoxOverlay();
          self._openBox(opt.val);
        });
        btnRow.appendChild(b);
      })(openOpts[oi]);
    }
    overlay.appendChild(btnRow);

    /* ⓘ info button — top-left, revealed ONLY together with the rewards */
    var infoBtn = document.createElement('div');
    infoBtn.className = 'box-info-btn';
    infoBtn.title = 'Show reward chances';
    infoBtn.style.opacity = '0';
    infoBtn.style.pointerEvents = 'none';
    infoBtn.innerHTML = '<span class="box-info-btn-ico">i</span><span>REWARD CHANCES</span>';
    infoBtn.addEventListener('click', function(){ self._showBoxInfo(); });
    overlay.appendChild(infoBtn);

    var rewardsShown = false;
    function showRewards(){
      // Idempotent: the video's `ended` handler and the stall watchdog below
      // can both fire, and a second run would wire up CLAIM twice (granting
      // the rewards a second time).
      if(rewardsShown) return;
      rewardsShown = true;
      rewardDiv.style.opacity = '1';
      infoBtn.style.opacity = '1';
      infoBtn.style.pointerEvents = 'auto';
      setTimeout(function(){ btnRow.style.opacity = '1'; }, 300);
      setTimeout(function(){
        claimBtn.addEventListener('click', function(){
          self._holdOpen = false;
          self._cleanupBoxOverlay();
          for(var ci = 0; ci < rolls.length; ci++){
            if(rolls[ci].key === 'up'){
              if(window.Progression && Progression.addUp) Progression.addUp(rolls[ci].amount);
              continue;
            }
            self.settings[rolls[ci].key] = (self.settings[rolls[ci].key] || 0) + rolls[ci].amount;
          }
          /* TANK RESEARCH: a small flat amount of Research XP per crate, paid
             when the rewards are CLAIMED (this handler runs once -- showRewards
             is idempotent above). Deliberately small: crates nudge the path,
             they never replace playing a battle. */
          if(window.Research && Research.addXP){
            var rxp = ((Research.XP && Research.XP.perCrate) || 12) * count;
            if(rxp > 0) Research.addXP(rxp, count > 1 ? (count + ' crates') : 'crate');
          }
          saveSettings(self.settings);
          self._initStorageGrid();
          self._updateCurrencies();
          self._boxOpening = false;
        });
      }, isBulk ? 100 : 600);
    }

    /* Watchdog — the ⓘ REWARD CHANCES button is only revealed by
       showRewards(), which normally waits for the crate video's `ended`
       event. If that video stalls or autoplay is blocked, the rewards and
       the info button would never appear at all. Reveal them anyway. */
    var rewardFallback = setTimeout(function(){
      if(!document.body.contains(overlay)) return;
      if(vid){
        vid.style.filter = 'blur(12px)';
        vid.style.opacity = '0.4';
        try { vid.pause(); } catch(e){}
      }
      showRewards();
    }, 9000);

    if(vid){
      vid.currentTime = 0;
      vid.playbackRate = this._holdOpen ? 2 : 1;
      vid.play().catch(function(){});
      vid.onended = function(){
        vid.onended = null;
        vid.style.filter = 'blur(12px)';
        vid.style.opacity = '0.4';
        showRewards();
        if(self._holdOpen){
          var remaining = loadClanStorage().filter(function(it){ return it.type === 'box'; }).length;
          if(remaining > 0){
            setTimeout(function(){ self._cleanupBoxOverlay(); self._openBox(1); }, 300);
          }
        }
      };
    } else {
      showRewards();
      if(self._holdOpen){
        var remaining2 = loadClanStorage().filter(function(it){ return it.type === 'box'; }).length;
        if(remaining2 > 0){
          setTimeout(function(){ self._cleanupBoxOverlay(); self._openBox(1); }, 200);
        }
      }
    }
  },

  /* Weighted roll against BOX_DROP_TABLE — the exact same table
     the ⓘ info panel displays, so the shown odds are never a lie. */
  _rollBoxReward(){
    var t = Math.random() * BOX_DROP_TOTAL_WEIGHT;
    for(var i = 0; i < BOX_DROP_TABLE.length; i++){
      t -= BOX_DROP_TABLE[i].weight;
      if(t < 0) return BOX_DROP_TABLE[i];
    }
    return BOX_DROP_TABLE[BOX_DROP_TABLE.length - 1];
  },

  /* ---------- ⓘ reward-chances panel (inside box-overlay) ----------
     Slides in from the left, blurs the video/rewards behind it. */
  _showBoxInfo(){
    var overlay = document.getElementById('box-overlay');
    if(!overlay || overlay.querySelector('.box-info-panel')) return;
    try { Audio.click(); } catch(e){}
    var self = this;

    var scrim = document.createElement('div');
    scrim.className = 'box-info-scrim';
    overlay.appendChild(scrim);
    scrim.addEventListener('click', function(){ self._closeBoxInfo(); });

    var DICE_SVG = '<svg class="box-info-dice" viewBox="0 0 24 24" width="17" height="17" fill="none" aria-hidden="true">' +
      '<rect x="3" y="3" width="18" height="18" rx="4.5" stroke="currentColor" stroke-width="2"/>' +
      '<circle cx="8.5" cy="8.5" r="1.7" fill="currentColor"/>' +
      '<circle cx="12" cy="12" r="1.7" fill="currentColor"/>' +
      '<circle cx="15.5" cy="15.5" r="1.7" fill="currentColor"/></svg>';

    var rows = BOX_DROP_TABLE.map(function(e){
      var pct = Math.round((e.weight / BOX_DROP_TOTAL_WEIGHT) * 1000) / 10;
      var min = Math.min.apply(null, e.amounts);
      var max = Math.max.apply(null, e.amounts);
      return '<div class="box-info-row">' +
               '<div class="box-info-chance">' + DICE_SVG + '<span>' + pct + '%</span></div>' +
               '<div class="box-info-items">' +
                 '<div class="box-info-item">' +
                   '<div class="box-info-ico"><img src="' + e.icon + '" alt="' + e.name + '" loading="eager"></div>' +
                   '<div class="box-info-name">' + e.name + '</div>' +
                   '<div class="box-info-amount">' + min.toLocaleString() + ' &ndash; ' + max.toLocaleString() + '</div>' +
                 '</div>' +
               '</div>' +
             '</div>';
    }).join('');

    var panel = document.createElement('div');
    panel.className = 'box-info-panel';
    panel.innerHTML =
      '<div class="box-info-head">' +
        '<div class="box-info-title">BOX REWARDS</div>' +
        '<div class="box-info-close" title="Close (Esc)">&times;</div>' +
      '</div>' +
      '<div class="box-info-sub">Every box contains <b>ONE</b> of these rewards</div>' +
      rows +
      '<div class="box-info-note">Bulk opening (3x / 5x / 10x / All) multiplies the amount you get &mdash; up to <b>x3</b> &mdash; but the drop chances above never change.</div>';
    overlay.appendChild(panel);
    panel.querySelector('.box-info-close').addEventListener('click', function(){ self._closeBoxInfo(); });

    overlay.classList.add('box-info-open');
    this._boxInfoEsc = function(ev){
      if(ev.key === 'Escape'){
        ev.stopImmediatePropagation();
        ev.preventDefault();
        self._closeBoxInfo();
      }
    };
    document.addEventListener('keydown', this._boxInfoEsc, true);

    /* Force a style/layout flush first so the browser registers the
       panel's start position (translateX -105%) before we slide it in —
       works even in background tabs where rAF is frozen. */
    void panel.offsetWidth;
    panel.classList.add('open');
  },
  _closeBoxInfo(){
    if(this._boxInfoEsc){
      document.removeEventListener('keydown', this._boxInfoEsc, true);
      this._boxInfoEsc = null;
    }
    var overlay = document.getElementById('box-overlay');
    if(!overlay) return;
    var panel = overlay.querySelector('.box-info-panel');
    var scrim = overlay.querySelector('.box-info-scrim');
    try { Audio.click(); } catch(e){}
    overlay.classList.remove('box-info-open');
    if(panel) panel.classList.remove('open');
    if(scrim) scrim.classList.add('hide');
    setTimeout(function(){
      if(panel && panel.parentNode) panel.parentNode.removeChild(panel);
      if(scrim && scrim.parentNode) scrim.parentNode.removeChild(scrim);
    }, panel ? 360 : 0);
  },

  /* ============================================================
     SHOP
     ============================================================ */
  _renderShop(){
    Audio.click();
    if(this._shopTimer){ clearInterval(this._shopTimer); this._shopTimer = null; }
    this._shopShowSidebar();
    this._updateCurrencies();
    this._renderDeals();
    this._renderBundles();
    this._renderFreeOffer();
    this._updateShopTimer();
    this._wireShopSidebar();
    document.getElementById('shop-back-main').onclick = () => { Audio.click(); this.show('menu-main'); };
    this._shopTimer = setInterval(() => this._updateShopTimer(), 60000);
  },

  _updateCurrencies(){
    const s = Menu.settings;
    const ce = document.getElementById('shop-coins');
    const ge = document.getElementById('shop-gold');
    const ca = document.getElementById('shop-cash');
    if(ce) ce.textContent = s.coins || 0;
    if(ge) ge.textContent = s.gold || 0;
    if(ca) ca.textContent = s.cash || 0;
  },

  /* Guarantee the left store sidebar is always visible in every section */
  _shopShowSidebar(){
    const sb = document.querySelector('.shop-sidebar');
    if(sb){
      sb.classList.remove('hidden');
      sb.style.display = '';
      sb.style.visibility = 'visible';
    }
    document.querySelectorAll('.shop-sidebar-section').forEach(x => {
      x.classList.remove('hidden');
      x.style.display = '';
      x.style.visibility = 'visible';
    });
  },

  _wireShopSidebar(){
    document.querySelectorAll('.shop-sidebar-section').forEach(el => {
      el.onclick = () => {
        Audio.click();
        this._shopShowSidebar();
        document.querySelectorAll('.shop-sidebar-section').forEach(x => x.classList.remove('active'));
        el.classList.add('active');
        document.querySelectorAll('.shop-page').forEach(p => p.classList.add('hidden'));
        const page = document.getElementById('shop-page-' + el.dataset.section);
        if(page) page.classList.remove('hidden');
        /* Bundles are fetched live and depend on being logged in, so the page
           is rebuilt on every visit rather than once when the store opened. */
        if(el.dataset.section === 'bundles') this._renderBundles();
        if(el.dataset.section === 'bank') this._renderBank();
      };
    });
  },

  /* BANK: the one place to BUY upgrade points -- a flat trade, cash for UP. */
  _renderBank(){
    const page = document.getElementById('shop-page-bank');
    if(!page) return;
    const cash = this.settings.cash || 0;
    const up = (window.Progression && Progression.getUp) ? Progression.getUp() : 0;
    const can = cash >= BANK_TRADE.cash;
    page.innerHTML =
      '<h2 class="shop-section-title">BANK</h2>' +
      '<div class="shop-deals"><div class="shop-deal-card bank-trade' + (can ? '' : ' sold-out') + '" id="bank-trade">' +
        '<div class="shop-deal-image" style="background-image:url(&quot;assets/rewards/upgradepoints.webp&quot;)"></div>' +
        '<div class="shop-deal-amount">' + BANK_TRADE.up + '</div>' +
        '<div class="shop-deal-label">Upgrade points</div>' +
        '<div class="shop-deal-price"><img class="cur-mini" src="assets/currency/cash.webp" alt=""><span>' + BANK_TRADE.cash + '</span></div>' +
      '</div></div>' +
      '<div class="shop-real-note">You have ' + up + ' upgrade points. Upgrade points also drop from boxes.</div>';
    const card = document.getElementById('bank-trade');
    if(card) card.onclick = () => {
      if((this.settings.cash || 0) < BANK_TRADE.cash){ this.toast('Not enough cash'); return; }
      this.settings.cash -= BANK_TRADE.cash;
      saveSettings(this.settings);
      if(window.Progression && Progression.addUp) Progression.addUp(BANK_TRADE.up);
      try { Audio.click(); } catch(e){}
      this.toast('+' + BANK_TRADE.up + ' upgrade points');
      this._updateCurrencies();
      try { this._renderProfile(); } catch(e){}
      this._renderBank();
    };
  },

  /* MAIN MENU WIN-BOX TRACKER. The crate panel used to be four static
     pictures with nothing behind them. It now shows this window's six win
     boxes -- lit when earned -- and when the window resets; a click opens
     Storage, where the boxes are opened. */
  /* One box's worth of reward, credited right now (win boxes open themselves). */
  _collectBoxReward(){
    const rw = this._rollBoxReward();
    const amount = rw.amounts[Math.floor(Math.random() * rw.amounts.length)];
    if(rw.key === 'up'){
      if(window.Progression && Progression.addUp) Progression.addUp(amount);
    } else {
      this.settings[rw.key] = (this.settings[rw.key] || 0) + amount;
    }
    saveSettings(this.settings);
    try { this._updateCurrencies(); } catch(e){}
    return { name: rw.name, icon: rw.icon, amount, key: rw.key };
  },

  _renderWinBoxes(){
    const wrap = document.getElementById('main-menu-crates');
    if(!wrap || typeof winBoxStatus !== 'function') return;
    const st = winBoxStatus();
    let slots = '';
    for(let i = 0; i < st.limit; i++){
      slots += '<div class="crate-slot' + (i < st.earned ? ' earned' : '') + '">' +
        '<img src="assets/rewards/woodbox.webp" alt=""></div>';
    }
    let note = 'WIN TO EARN A BOX';
    if(st.resetsAt){
      const ms = Math.max(0, st.resetsAt - Date.now());
      const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000);
      note = (st.earned >= st.limit ? 'ALL BOXES EARNED · ' : '') + 'RESETS IN ' + h + 'H ' + m + 'M';
    }
    wrap.innerHTML = '<div class="crate-head">WIN BOXES ' + st.earned + '/' + st.limit + '</div>' +
      '<div class="crate-grid">' + slots + '</div><div class="crate-note">' + note + '</div>';
    wrap.title = 'Each win opens a box for you automatically, up to ' + st.limit + ' every 12 hours';
  },

  _renderDeals(){
    const container = document.getElementById('shop-deals');
    if(!container) return;
    container.innerHTML = '';
    const offers = SHOP_DATA.getOffers();
    
    // Prepend free spray if not owned
    const ownedSprays = getOwnedSprays ? getOwnedSprays() : [];
    const allOffers = [];
    if(!ownedSprays.includes('first_spray')){
      allOffers.push({ reward:'first_spray', amount:1, price:0, currency:'gold', stock:1, free:true, name:'First Spray', desc:'A simple gray square spray. Free for all players!' });
    }
    /* Tank styles are ALWAYS on the shelf while you do not own them — the
       daily rotation must not be able to hide a permanent product. Already-
       owned styles are dropped from the picks below the same way. */
    const ownedStylesSet = new Set(window.TankStyles ? TankStyles.LIST.filter(id => TankStyles.ownsStyle(id)) : []);
    /* THE SHELF IS THE CATALOG.

       Every style the game has is built into an offer here, from the same table
       the tank menu renders: name, description and price all come off the style
       definition, so a new camo is priced in ONE place and can never be missing
       from the store, mispriced against the menu, or described differently in
       the two. */
    const STYLE_OFFERS = {};
    if(window.TankStyles){
      TankStyles.LIST.forEach(id => {
        const d = TankStyles.DEFS[id];
        if(!d) return;
        STYLE_OFFERS['style_' + id] = {
          amount: 1,
          price: d.price || 1200,
          currency: d.currency || 'gold',
          name: d.name || id,
          desc: d.desc || '',
        };
      });
    }
    const prependedStyles = new Set();
    Object.keys(STYLE_OFFERS).forEach(reward => {
      const styleId = reward.slice('style_'.length);
      if(!ownedStylesSet.has(styleId)){
        allOffers.push(Object.assign({ reward, stock:99, priority:1 }, STYLE_OFFERS[reward]));
        prependedStyles.add(reward);
      }
    });
    /* PAINT PACKS. Permanent products like the styles above: built from the
       paint catalog, free (the brief), and dropped from the shelf once the
       pack has been claimed — the one thing the random rotation must never
       do is hide a product that is still on sale. */
    if(window.TankPaints && TankPaints.PACK_LIST){
      TankPaints.PACK_LIST.forEach(id => {
        const pack = TankPaints.PACKS[id];
        if(!pack) return;
        if(TankPaints.packOwned(id)) return;
        allOffers.push({
          reward: id,
          amount: 1,
          price: pack.free ? 0 : (pack.price || 0),
          currency: 'gold',
          stock: 99,
          priority: 1,
          free: !!pack.free,
          name: pack.name,
          desc: pack.desc || '',
        });
      });
    }
    offers.forEach(o => {
      if(o.reward && prependedStyles.has(o.reward)) return;       /* already on the shelf above */
      if(o.reward && o.reward.indexOf('style_') === 0){
        const styleId = o.reward.slice('style_'.length);
        if(ownedStylesSet.has(styleId)) return;                    /* owned — do not sell twice */
      }
      allOffers.push(o);
    });
    
    allOffers.forEach((offer, idx) => {
      const card = document.createElement('div');
      const soldOut = offer.stock === 0;
      card.className = 'shop-deal-card' + (soldOut ? ' sold-out' : '');
      /* Through the shared table, so an offer card and the buy screen for the
         same offer cannot disagree about what the item looks like. */
      const art = this._shopRewardArt(offer.reward);
      const img = art.img;
      const label = art.label;
      const curFile = offer.currency === 'gold' ? 'gold' : (offer.currency === 'coins' ? 'coin' : 'cash');
      /* A paint card carries the same paint-roller chip the tank menu uses, in
         the same bottom-left corner, so a camo is recognisable across both
         screens instead of looking like a different product in each. */
      card.innerHTML =
        '<div class="shop-deal-image' + (art.brush ? ' has-brush' : '') + '" style="background-image:url(\'' + img + '\')">' +
          (art.brush ? '<span class="shop-deal-brush"><img src="' + ((window.TankStyles && TankStyles.BRUSH_ICON) || 'assets/icons/style-brush.webp') + '" alt=""></span>' : '') +
        '</div>' +
        '<div class="shop-deal-amount">' + offer.amount + '</div>' +
        '<div class="shop-deal-label">' + label + '</div>' +
        '<div class="shop-deal-price' + (offer.currency === 'coins' ? ' coins' : '') + '"><img class="cur-mini" src="assets/currency/' + curFile + '.webp" alt=""><span>' + (offer.price === 0 ? 'FREE' : offer.price) + '</span></div>' +
        (offer.stock > 0 && offer.stock < 99 ? '<div class="shop-deal-stock">' + offer.stock + ' left</div>' : '') +
        (soldOut ? '<div class="shop-deal-stock">SOLD OUT</div>' : '');
      if(!soldOut){
        card.onclick = () => this._showShopBuy(offer);
      }
      container.appendChild(card);
    });
  },

  /* ---------- REAL-MONEY BUNDLES ----------

     The MAIN page above sells virtual currency you earn in game. This page
     sells the same currencies for actual money through Stripe, and it is a
     different kind of card on purpose: the price is a fixed euro figure, the
     card shows what the bundle CONTAINS rather than a currency icon, and
     clicking it hands off to Stripe instead of going through the hold-to-buy.

     The prices and the contents are not written here. They come from the
     server's product table (/pay/products), so the shop and the charge can
     never disagree, and a tampered client cannot invent its own price. */

  _renderBundles(){
    const container = document.getElementById('shop-bundles');
    const note = document.getElementById('shop-real-note');
    if(!container) return;
    if(!window.PAYMENTS) return;
    container.innerHTML = '';

    /* window.Auth, not a bare Auth: the store must still draw if auth.js ever
       fails to load, rather than throwing and taking the whole store down. */
    /* REAL MONEY NEEDS A REAL ACCOUNT. A bundle is charged through Stripe and
       delivered to an account, so a guest has nowhere to receive it and no way
       to get it back after closing the tab. The ask is a sentence plus a button
       that opens the same gate as everything else — not a dead grey card. */
    if(!window.Auth || !Auth.loggedIn()){
      if(note){
        note.innerHTML = '<span class="shop-account-ask">Bundles cost real money and are delivered to your account, ' +
          'so they need one first.<button type="button" class="shop-account-btn" id="shop-account-btn">Create a free account</button></span>';
        const askBtn = document.getElementById('shop-account-btn');
        if(askBtn) askBtn.onclick = () => { this._requireAccount('buy bundles'); };
      }
      return;
    }
    if(note) note.innerHTML = 'Paid with Stripe. Delivered to your account and kept if you clear this browser.';

    PAYMENTS.products().then(list => {
      container.innerHTML = '';
      if(!list.length){
        container.innerHTML = '<div class="shop-coming-soon">Nothing for sale right now</div>';
        return;
      }
      list.forEach(p => {
        const card = document.createElement('div');
        card.className = 'shop-deal-card shop-bundle-card';
        /* One icon per currency in the bundle, from the game's existing
           currency art — a two-currency bundle needs no new image. */
        const icons = (p.icons || []).map(src =>
          '<img class="cur-mini" src="' + src + '" alt="">').join('');
        card.innerHTML =
          '<div class="shop-bundle-icons">' + icons + '</div>' +
          '<div class="shop-deal-label">' + p.name + '</div>' +
          '<div class="shop-deal-sub">' + p.description + '</div>' +
          '<div class="shop-bundle-price">' + this._formatBundlePrice(p) + '</div>';
        card.onclick = () => {
          Audio.click();
          /* The button greys out for the whole trip: the redirect is a full
             page load, so nothing would un-grey it on failure. The label goes
             back if the request itself fails and we stay put. */
          card.classList.add('busy');
          const label = card.querySelector('.shop-bundle-price');
          const was = label ? label.textContent : '';
          if(label) label.textContent = 'Opening Stripe…';
          PAYMENTS.buy(p.id).catch(err => {
            card.classList.remove('busy');
            if(label) label.textContent = was;
            this.toast(err.message || 'Could not start the purchase');
          });
        };
        container.appendChild(card);
      });
    }).catch(err => {
      container.innerHTML = '<div class="shop-coming-soon">' + (err.message || 'Store unavailable') + '</div>';
    });
  },

  /* Cents to a readable euro figure. Stripe counts in the smallest unit, so
     300 is EUR 3.00 — never show "300". */
  _formatBundlePrice(p){
    const major = (p.price / 100).toFixed(2);
    const symbol = p.currency === 'eur' ? '\u20AC' : (p.currency === 'usd' ? '$' : '');
    return symbol + major;
  },

  _renderFreeOffer(){
    const el = document.getElementById('shop-free-offer');
    if(!el) return;
    const claimed = SHOP_DATA.isFreeClaimed();
    el.innerHTML =
      '<div class="shop-free-card' + (claimed ? ' claimed' : '') + '">' +
      '<div class="shop-free-icon"><img class="cur-img cur-lg" src="assets/currency/cash.webp" alt="cash"></div>' +
      '<div><div style="font-weight:700;font-size:16px">Daily Free</div>' +
      '<div class="shop-free-info">' + (claimed ? 'Claimed today' : 'Get ' + SHOP_DATA.FREE_OFFER.amount + ' cash free') + '</div></div>' +
      '<div class="shop-free-btn">' + (claimed ? 'Done' : 'Claim') + '</div></div>';
    if(!claimed){
      el.querySelector('.shop-free-card').onclick = () => {
        if(SHOP_DATA.claimFree()){
          Audio.click();
          this._updateCurrencies();
          Menu.toast('Claimed ' + SHOP_DATA.FREE_OFFER.amount + ' cash!');
          this._renderFreeOffer();
        }
      };
    }
  },

  _updateShopTimer(){
    const el = document.getElementById('shop-timer');
    if(!el) return;
    const now = Date.now();
    const nextDay = Math.ceil(now / 86400000) * 86400000;
    const remaining = nextDay - now;
    const hrs = Math.floor(remaining / 3600000);
    const mins = Math.floor((remaining % 3600000) / 60000);
    el.textContent = 'New deals in ' + hrs + 'h ' + mins + 'm';
  },

/* WHAT A REWARD LOOKS LIKE.

     One table, four places: the offer card, the buy screen, the reveal, and the
     amount line. It used to be copied inline into each of those, which is how the
     crates ended up pointing at assets/rewards/basic_crate.png — a file that has
     never existed, so every crate offer rendered as an empty box. Both crates now
     point at the crate art that IS in the project. */
  _shopRewardArt(reward){
    /* A paint pack is a product, not a paint: one tin, the pack's own name. */
    if(window.TankPaints && TankPaints.PACKS && TankPaints.PACKS[reward]){
      const pack = TankPaints.PACKS[reward];
      return { img: 'assets/icons/paint-tin.svg', label: pack.name, desc: pack.desc || '' };
    }
    return {
      cash:        { img:'assets/currency/cash.webp', label:'Cash' },
      coins:       { img:'assets/currency/coin.webp', label:'Coins' },
      gold:        { img:'assets/currency/gold.webp', label:'Gold' },
      /* Was rewards/basic_crate.png and rewards/rare_crate.png — neither file
         exists in the project. assets/crate_icon.webp is the crate artwork that
         is actually here. */
      basic_crate: { img:'assets/crate_icon.webp', label:'Basic Crate' },
      rare_crate:  { img:'assets/crate_icon.webp', label:'Rare Crate' },
      first_spray: { img:'assets/sprays/first_spray.webp', label:'First Spray' },
    }[reward] || (reward && reward.indexOf('style_') === 0 ? this._styleRewardArt(reward) : { img:'', label:reward || '' });
  },
  /* A style's card art is its own texture, straight from the catalog — including
     the code-painted Glitch, whose "texture" is a data URL. Anything that sells
     paint goes through here, so the store never needs a table of its own. */
  _styleRewardArt(reward){
    const id = String(reward).slice('style_'.length);
    const d = window.TankStyles && TankStyles.DEFS[id];
    if(!d) return { img:'', label:id };
    return { img: d.texture || '', label: d.name || id, brush: true };
  },
  _shopCurrencyIcon(currency){
    return currency === 'gold' ? 'assets/currency/gold.webp'
         : currency === 'coins' ? 'assets/currency/coin.webp'
         : 'assets/currency/cash.webp';
  },
  /* The count line: "x750" for a stack of one thing, "x2" for two crates. Always
     prefixed, so the number beside the icon is never just a bare figure. */
  _shopRewardCount(offer){
    return 'x' + (offer.amount || 1);
  },

  /* ---------- THE BUY SCREEN ---------- */

  _showShopBuy(offer){
    Audio.click();
    if(!offer || offer.stock === 0) return;

    /* Anything still running from a previous visit has to be stopped by hand:
       a hold that is mid-count when the player hits Back would fire the
       purchase for the NEXT offer they look at. */
    this._cancelShopHold(true);

    this._currentBuyOffer = offer;
    const art = this._shopRewardArt(offer.reward);
    const canAfford = SHOP_DATA.canAfford(offer);

    const wrap = document.getElementById('shop-buy-wrapper');
    if(wrap) wrap.classList.remove('done');

    const img = document.getElementById('shop-buy-image');
    if(img){ img.src = art.img; img.alt = art.label; }
    const count = document.getElementById('shop-buy-count');
    if(count) count.textContent = this._shopRewardCount(offer);
    const name = document.getElementById('shop-buy-name');
    if(name) name.textContent = offer.name || art.label;

    /* A free offer has no currency to show, so the cost line says FREE and
       carries no icon. */
    const isFree = (offer.price === 0);
    const cost = document.getElementById('shop-buy-cost');
    if(cost){
      cost.innerHTML = isFree
        ? '<span>FREE</span>'
        : '<img class="cur-mini" src="' + this._shopCurrencyIcon(offer.currency) + '" alt="">'
          + '<span>' + offer.price + '</span>';
    }

    const btn = document.getElementById('shop-buy-btn');
    if(btn){
      btn.classList.toggle('locked', !canAfford);
      /* _wireShopHold resets the label to "Hold to buy" as its first act, so the
         "not enough X" wording has to be applied AFTER it, not before. */
      this._wireShopHold(btn, offer, canAfford);
      if(!canAfford){
        const label = document.getElementById('shop-buy-btn-text');
        if(label){
          label.textContent = 'Not enough ' + (offer.currency === 'gold' ? 'gold' : offer.currency === 'coins' ? 'coins' : 'cash');
        }
      }
    }

    document.getElementById('shop-back-buy').onclick = () => {
      Audio.click();
      this._cancelShopHold(true);
      this.show('menu-store');
    };
    this.show('menu-shop-buy');
  },

  /* HOLD TO BUY.

     Three seconds of continuous pointer-down. The fill is painted from a
     rAF loop against a wall-clock start time rather than by a CSS animation,
     because the purchase has to fire on the JS clock — an animation that is
     throttled or restarted would desync from the moment money actually leaves.

     Releasing early rewinds the fill from where it is, rather than snapping to
     zero, so letting go at 90% reads as "nearly" instead of "no". */
  _wireShopHold(btn, offer, canAfford){
    const fill = document.getElementById('shop-buy-fill');
    const label = document.getElementById('shop-buy-btn-text');

    /* Reset first, ALWAYS.

       A previous hold leaves the label reading "Keep holding 0s" and the fill at
       whatever it was when it stopped. Opening an offer you cannot afford skips
       the arming code entirely, so without this the button greys out while
       still claiming you are two seconds from a purchase you cannot make. */
    if(btn._shopRaf){ cancelAnimationFrame(btn._shopRaf); btn._shopRaf = 0; }
    btn.classList.remove('pressing');
    if(fill){ fill.style.transition = ''; fill.style.width = '0%'; }
    if(label) label.textContent = 'Hold to buy';
    btn.onpointerdown = btn.onpointerup = btn.onpointerleave = btn.onpointercancel = null;
    if(btn._shopHoldWindowStop){
      window.removeEventListener('pointerup', btn._shopHoldWindowStop);
      btn._shopHoldWindowStop = null;
    }

    if(!canAfford) return;

    const HOLD_MS = 500;   /* a short, deliberate press -- 3 s felt like the store was stuck */
    const self = this;
    let start = 0, fired = false;

    const paint = (now) => {
      const t = Math.max(0, Math.min(1, (now - start) / HOLD_MS));
      if(fill) fill.style.width = (t * 100).toFixed(2) + '%';
      /* Seconds left. HOLD_MS is milliseconds, so this divides by 1000: dividing by
         100 counted tenths of a second and printed "15s" when 1.5s remained. */
      if(label) label.textContent = t > 0 ? 'Keep holding ' + ((1 - t) * HOLD_MS / 1000).toFixed(1) + 's' : 'Hold to buy';
      if(t >= 1 && !fired){
        fired = true;
        self._cancelShopHold(true);
        self._shopBuyConfirm(offer);
        return;
      }
      if(!fired) btn._shopRaf = requestAnimationFrame(paint);
    };

    btn.onpointerdown = (e) => {
      if(fired) return;
      /* Only the primary button starts a hold. A right-click drag would
         otherwise arm a three-second purchase nobody asked for. */
      if(e.button != null && e.button !== 0) return;
      e.preventDefault();
      start = performance.now();
      fired = false;
      btn.classList.add('pressing');
      Audio.click();
      if(btn._shopRaf) cancelAnimationFrame(btn._shopRaf);
      btn._shopRaf = requestAnimationFrame(paint);
    };

    const stop = () => {
      if(fired || !btn._shopRaf) return;
      cancelAnimationFrame(btn._shopRaf);
      btn._shopRaf = 0;
      btn.classList.remove('pressing');
      /* Rewind rather than snap: the fill shrinking quickly back to zero is the
         "that did not count" signal. */
      if(fill){
        fill.style.transition = 'width .18s ease-out';
        fill.style.width = '0%';
        setTimeout(() => { if(!btn._shopRaf) fill.style.transition = ''; }, 200);
      }
      if(label) label.textContent = 'Hold to buy';
    };

    btn.onpointerup = stop;
    btn.onpointerleave = stop;
    btn.onpointercancel = stop;
    /* A pointer released anywhere outside the button still ends the hold —
       otherwise dragging off the button and letting go would hold forever. */
    btn._shopHoldWindowStop = (e) => { if(!btn.contains(e.target)) stop(); };
    window.addEventListener('pointerup', btn._shopHoldWindowStop);
  },

  _cancelShopHold(hard){
    const btn = document.getElementById('shop-buy-btn');
    if(btn){
      if(btn._shopRaf){ cancelAnimationFrame(btn._shopRaf); btn._shopRaf = 0; }
      btn.classList.remove('pressing');
      btn.onpointerdown = btn.onpointerup = btn.onpointerleave = btn.onpointercancel = null;
      if(btn._shopHoldWindowStop){
        window.removeEventListener('pointerup', btn._shopHoldWindowStop);
        btn._shopHoldWindowStop = null;
      }
    }
    const fill = document.getElementById('shop-buy-fill');
    if(fill && hard){ fill.style.transition = ''; fill.style.width = '0%'; }
  },

  _shopBuyConfirm(offer){
    if(!offer) return;
    /* The hold already stopped itself; this clears the button state for good
       measure so a failure path cannot leave it looking pressed. */
    this._cancelShopHold(true);
    const ok = SHOP_DATA.purchase(offer);
    if(!ok){ this.toast('Purchase failed'); this.show('menu-store'); return; }
    Audio.click();
    this._currentRewardOffer = offer;

    /* THE BOUGHT SCREEN: the same wagon, the controls gone, CONGRADITIONS and
       Back alone. This is the state the hold hands over to. */
    const wrap = document.getElementById('shop-buy-wrapper');
    if(wrap){
      wrap.classList.add('done');
      const congrats = wrap.querySelector('.shop-buy-congrats');
      if(congrats){
        /* Re-trigger the pop animation: the class is already on the element
           from the previous purchase, and CSS animations only fire on a change
           of computed style. */
        congrats.style.animation = 'none';
        void congrats.offsetWidth;
        congrats.style.animation = '';
      }
    }
    this._updateCurrencies();
    /* A claimed paint pack must leave the shelf immediately, not on the next
       visit: the card's whole promise is "one pack each". */
    try { this._renderDeals(); } catch(e){}
  },

  /* ---------- THE REVEAL ---------- */

  _shopReceive(offer){
    const wrap = document.getElementById('shop-receive-wrapper');
    if(!wrap) return;
    /* Clear anything a previous reveal left behind, including its timers —
       visiting two offers in a row would otherwise stack two flash animations
       and two "finished" overlays on top of each other. */
    this._clearShopReceiveTimers();
    wrap.classList.remove('lit', 'finished', 'flash');

    const art = this._shopRewardArt(offer.reward);
    const img = document.getElementById('shop-receive-image');
    if(img){ img.src = art.img; img.alt = art.label; }
    const amount = document.getElementById('shop-receive-amount');
    if(amount) amount.textContent = this._shopRewardCount(offer) + ' ' + art.label;

    document.getElementById('shop-receive-back').onclick = () => {
      Audio.click();
      this._clearShopReceiveTimers();
      wrap.classList.remove('lit', 'finished', 'flash');
      this._updateCurrencies();
      this.show('menu-store');
    };

    this.show('menu-shop-receive');

    /* The sequence. flash (a beat) -> lit (wagon dims, item grows to 1.3x, rays
       spin up, count fades in) -> finished (everything but Back and
       CONGRADITIONS). */
    this._shopReceiveTimers = [
      setTimeout(() => { wrap.classList.add('flash'); }, 40),
      setTimeout(() => {
        wrap.classList.add('lit');
      }, 260),
      setTimeout(() => { wrap.classList.add('finished'); }, 1900),
    ];
  },

  _clearShopReceiveTimers(){
    if(this._shopReceiveTimers){
      this._shopReceiveTimers.forEach(t => clearTimeout(t));
      this._shopReceiveTimers = null;
    }
  },

  /* ==========================================================================
     AN ACCOUNT, BEFORE ANYTHING THAT LIVES ON ONE

     A clan is stored against the account: its roster, its chat and the tag on
     the player's name all disappear with the tab if there is no account behind
     them. Buying a bundle is the same story — there is nowhere to deliver it.

     So both entry points ask for an account ONCE, through the same gate the
     login button uses, and they do it at the moment the player tries the
     action rather than by greying the button out and leaving them to guess.
     Guests can still open and read these screens.
     ========================================================================== */
  _requireAccount(what){
    try{
      if(window.Auth && typeof Auth.loggedIn === 'function' && Auth.loggedIn()) return true;
      if(window.Auth && typeof Auth.open === 'function'){
        this.toast('Create a free account to ' + (what || 'use this') + ' — it only takes a moment');
        Auth.open('register');
        return false;
      }
    }catch(e){}
    this.toast('Create a free account to ' + (what || 'use this'));
    return false;
  },

  /* ---------- Clan System ---------- */
  _clanData: null,

  /* ==========================================================================
     THE CLAN LANDING

     This screen used to be a title, a one-line "you are in clan: X" hint and two
     buttons, on a 360px card in the middle of a 1440px screen. Everything a
     player wants to know before pressing either button — am I in one, how big is
     it, how is it doing this week, what do clans even do — was missing, and all
     the width was wasted.

     So the panel is rendered here: a hero row for the clan (or an empty state),
     four stat chips, and, for guests, a polite note that clans need an account.
     The two original buttons keep their ids and their handlers; this only adds
     the "Open Clan" shortcut and the contents of the panel. */
  _renderClanLanding(){
    const clan = this._clanData;
    const s = this.settings || {};
    const signedIn = !!(window.Auth && typeof Auth.loggedIn === 'function' && Auth.loggedIn());
    const esc = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

    const box      = document.getElementById('clan-you-body');
    const openBtn  = document.getElementById('btn-open-clan-menu');
    const createBtn= document.getElementById('btn-create-clan-menu');
    const searchBtn= document.getElementById('btn-search-clans-menu');
    const hint     = document.getElementById('clan-current-hint');
    const guestNote= document.getElementById('clans-guest-note');
    const signup   = document.getElementById('clans-signup');

    /* The old inline hint duplicated the panel below it, so it is retired. */
    if(hint){ hint.style.display = 'none'; hint.innerHTML = ''; }

    if(openBtn)   openBtn.style.display = clan ? '' : 'none';
    if(createBtn) createBtn.style.display = clan ? 'none' : '';
    if(createBtn) createBtn.classList.toggle('is-locked', !signedIn);
    if(searchBtn) searchBtn.classList.toggle('is-locked', !signedIn);
    if(guestNote) guestNote.style.display = signedIn ? 'none' : 'flex';

    if(signup && !signup._wired){
      signup._wired = true;
      signup.onclick = () => { try { if(window.Auth && Auth.open) Auth.open('register'); } catch(e){} };
    }
    if(openBtn && !openBtn._wired){
      openBtn._wired = true;
      openBtn.onclick = () => {
        if(!this._requireAccount('open your clan')) return;
        this.show('menu-clan-ui');
        try { this._renderClanUI(); } catch(e){}
      };
    }
    if(!box) return;

    if(!clan){
      box.innerHTML =
        '<div class="clan-empty">' +
          '<div class="clan-empty-ico">' + this._clanIconSVG(signedIn ? 'shield' : 'lock') + '</div>' +
          '<h3>' + (signedIn ? 'No clan yet' : 'Clans need an account') + '</h3>' +
          '<p>' + (signedIn
            ? 'You are playing solo. Join a clan to share weekly XP, use clan chat and wear a tag next to your name.'
            : 'Clan membership and clan chat are saved to your account. Create a free account to join or found one.') + '</p>' +
        '</div>';
      return;
    }

    const members = Array.isArray(clan.members) ? clan.members : [];
    const mine = members.filter(m => m && m.name === s.playerName)[0] || null;
    const role = (clan.owner && clan.owner === s.playerName) ? 'Owner' : ((mine && mine.rank) || 'Member');
    const weeklyXp = s.clanWeeklyXP || 0;
    const weekWins = s.clanWeekWins || 0;
    const created = clan.createdAt ? new Date(clan.createdAt).toLocaleDateString() : '—';
    const chip = (label, value) =>
      '<div class="clan-stat"><b>' + label + '</b><span>' + value + '</span></div>';

    box.innerHTML =
      '<div class="clan-hero">' +
        '<div class="clan-badge">' + this._clanIconSVG(clan.isHidden ? 'lock' : 'shield') + '</div>' +
        '<div class="clan-hero-id">' +
          '<h3>' + esc(clan.name) + '</h3>' +
          '<span class="clan-hero-meta">' + (clan.isHidden ? 'HIDDEN' : 'PUBLIC') +
            ' · CODE ' + esc(clan.code || '----') + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="clan-stats">' +
        chip('MEMBERS', members.length) +
        chip('YOUR ROLE', esc(role)) +
        chip('WEEKLY XP', Number(weeklyXp).toLocaleString('en-US')) +
        chip('WEEK WINS', weekWins) +
      '</div>' +
      '<div class="clan-foot-meta">Founded ' + created + ' by ' + esc(clan.owner || 'unknown') + '</div>';
  },

  /* Inline SVG for the clan screens. Emoji were used here first: they render as
     a different picture on every OS, carry their own colour, and cannot take the
     accent tint of the panel they sit in. These are drawn on a 24 grid in
     currentColor, so the badge, the empty state and the briefing all match. */
  _clanIconSVG(kind){
    const P = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    if(kind === 'lock'){
      return '<svg viewBox="0 0 24 24" ' + P + '><rect x="4" y="10" width="16" height="11" rx="2.4"/><path d="M8 10V7.2A4 4 0 0 1 16 7.2V10"/><path d="M12 14.5v2.5"/></svg>';
    }
    if(kind === 'chat'){
      return '<svg viewBox="0 0 24 24" ' + P + '><path d="M21 12a8 8 0 0 1-8 8H8l-4 3v-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14.5h4"/></svg>';
    }
    if(kind === 'crate'){
      return '<svg viewBox="0 0 24 24" ' + P + '><path d="M3 8.2 12 3.5l9 4.7v9.6L12 22.5 3 17.8z"/><path d="M3 8.2 12 13l9-4.8M12 13v9.5"/></svg>';
    }
    if(kind === 'bolt'){
      return '<svg viewBox="0 0 24 24" ' + P + '><path d="M13 2 4.5 13.5H11l-1 8.5L19.5 10H13z"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" ' + P + '><path d="M12 2.6 4.5 5.4v6.1c0 4.6 3.1 8.4 7.5 9.9 4.4-1.5 7.5-5.3 7.5-9.9V5.4z"/><path d="m9.2 12 2.1 2.1 3.9-4"/></svg>';
  },

  /* ---------- the clan briefing ---------- */

  /* Shown once per browser, the first time the clan screen opens (and any time
     "How clans work" is pressed). The flag is written when it opens, not when it
     closes: a player who reads half of it and quits should not be shown it again
     every single time, and the button is right there if they want it back. */
  _maybeShowClanIntro(force){
    const el = document.getElementById('clan-intro');
    if(!el) return;
    if(!force){
      let seen = false;
      try { seen = localStorage.getItem('mtl_clan_intro_v1') === '1'; } catch(e){}
      if(seen) return;
    }
    this._wireClanIntro();
    el.classList.remove('hidden');
    /* Replay the entrance: the overlay is reused, so the classes that drive the
       animation have to be taken off and re-added, and the reflow in between is
       what makes the browser consider it a new animation. */
    el.classList.remove('ci-in');
    void el.offsetWidth;
    el.classList.add('ci-in');
    const go = document.getElementById('clan-intro-go');
    if(go) setTimeout(() => { try { go.focus(); } catch(e){} }, 60);
    try { localStorage.setItem('mtl_clan_intro_v1', '1'); } catch(e){}
  },

  _wireClanIntro(){
    const el = document.getElementById('clan-intro');
    if(!el || el._wired) return;
    el._wired = true;
    const close = () => el.classList.add('hidden');
    const go = document.getElementById('clan-intro-go');
    if(go) go.onclick = close;
    /* The two shortcuts do what the buttons on the clan screen do — the intro is
       a signpost, so its exits lead to the real thing rather than closing onto a
       screen the player then has to navigate again. */
    const create = document.getElementById('clan-intro-create');
    if(create) create.onclick = () => {
      close();
      const b = document.getElementById('btn-create-clan-menu');
      if(b) b.click();
    };
    const search = document.getElementById('clan-intro-search');
    if(search) search.onclick = () => {
      close();
      const b = document.getElementById('btn-search-clans-menu');
      if(b) b.click();
    };
    /* Click the dimmed backdrop to dismiss, but not a click inside the card. */
    el.addEventListener('click', (e) => { if(e.target === el) close(); });
    document.addEventListener('keydown', (e) => {
      if(e.key === 'Escape' && !el.classList.contains('hidden')) close();
    });
  },

  _wireClanIntroHelp(){
    const b = document.getElementById('clan-intro-help');
    if(!b || b._wired) return;
    b._wired = true;
    b.onclick = () => this._maybeShowClanIntro(true);
  },

  _loadClanData(){
    const saved = localStorage.getItem('tankparty_clan');
    if(saved){
      try{
        this._clanData = JSON.parse(saved);
        if(this._clanData && this._clanData.name && !this.settings.playerClan){
          this._syncClanTag(this._clanData.name);
        }
      } catch(e){
        console.error('Failed to load clan data:', e);
        this._clanData = null;
      }
    }
  },

  _createClan(){
    /* The screen and the button are already gated; this is the last door. A clan
       is account state, and a guest who reached this function another way would
       otherwise leave a clan that vanishes with the tab. */
    if(!this._requireAccount('create a clan')) return;
    const nameInput = document.getElementById('clan-name-input');
    const name = nameInput.value.trim();
    
    // Check if user is already in a clan
    if(this._clanData){
      this.toast('You are already in a clan. Leave your current clan first.');
      return;
    }
    
    if(name.length < 3){
      this.toast('Clan name must be at least 3 letters');
      return;
    }

    // Check if clan name already exists
    if(this._clanNameExists(name)){
      this.toast('A clan with this name already exists.');
      return;
    }

    const visibilitySeg = document.querySelector('.clan-visibility-seg .active');
    const isHidden = visibilitySeg && visibilitySeg.dataset.vis === 'hidden';

    // Generate clan code
    const clanCode = this._generateClanCode();

    // Create clan data
    this._clanData = {
      name: name,
      code: clanCode,
      isHidden: isHidden,
      owner: this.settings.playerName || 'Player',
      members: [{ name: this.settings.playerName || 'Player', rank: 'owner', xp: 0 }],
      chat: [],
      createdAt: Date.now()
    };

    // Save to localStorage
    this._saveClanData();
    this._syncClanTag(name);

    // Register clan in the real public registry (shared across tabs)
    this._registerClan(this._clanData);

    // Announce to the shared clan lobby so other devices can find it
    if(typeof Net !== 'undefined' && Net.announceClan){
      Net.announceClan(this._clanData).catch(()=>{});
    }
    // Announce to the persistent cloud registry (works even when nobody hosts a lobby)
    this._apiAnnounceClan(this._clanData);

    // Add clan name to global clan names list
    this._addClanName(name);

    // Copy code to clipboard if hidden
    if(isHidden){
      this._copyToClipboard(clanCode);
      this.toast('Clan created! Code copied to clipboard.');
    } else {
      this.toast('Clan created successfully!');
    }

    // Show clan UI
    this.show('menu-clan-ui');
    this._renderClanUI();
  },

  _clanNameExists(name){
    // Get all clan names from localStorage
    const clanNames = JSON.parse(localStorage.getItem('tankparty_clan_names') || '[]');
    return clanNames.some(clanName => clanName.toLowerCase() === name.toLowerCase());
  },

  _addClanName(name){
    // Add clan name to global list
    const clanNames = JSON.parse(localStorage.getItem('tankparty_clan_names') || '[]');
    clanNames.push(name);
    localStorage.setItem('tankparty_clan_names', JSON.stringify(clanNames));
  },

  _removeClanName(name){
    // Remove clan name from global list
    const clanNames = JSON.parse(localStorage.getItem('tankparty_clan_names') || '[]');
    const index = clanNames.findIndex(clanName => clanName.toLowerCase() === name.toLowerCase());
    if(index !== -1){
      clanNames.splice(index, 1);
      localStorage.setItem('tankparty_clan_names', JSON.stringify(clanNames));
    }
  },

  _generateClanCode(){
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for(let i = 0; i < 8; i++){
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  },

  async _searchPublicClans(){
    if(!this._requireAccount('join a clan')) return;
    const searchInput = document.getElementById('public-clan-search');
    const searchTerm = (searchInput ? searchInput.value : '').trim().toLowerCase();

    const list = document.getElementById('public-clan-list');
    list.innerHTML = '<div class="muted">Searching for clans...</div>';

    // Local registry (this browser) + persistent cloud registry + shared lobby
    const all = this._getClanRegistry();
    const remote = await this._apiFetchClans();
    const seen = new Set(all.map(c => c.code));
    remote.forEach(c => {
      if(c && c.code && !seen.has(c.code)){ all.push(c); seen.add(c.code); }
    });
    try{
      if(typeof Net !== 'undefined' && Net.fetchClans){
        const lobbyClans = await Net.fetchClans();
        lobbyClans.forEach(c => {
          if(c && c.code && !seen.has(c.code)){ all.push(c); seen.add(c.code); }
        });
      }
    }catch(e){}
    const publicClans = all.filter(c => !c.isHidden);

    const filteredClans = searchTerm
      ? publicClans.filter(c => (c.name || '').toLowerCase().includes(searchTerm))
      : publicClans;

    if(filteredClans.length === 0){
      list.innerHTML = '<div class="muted">No public clans found matching your search.</div>';
      return;
    }

    list.innerHTML = '';
    filteredClans.forEach(clan => {
      const item = document.createElement('div');
      item.className = 'clan-list-item';
      item.innerHTML = `
        <div>
          <div class="clan-list-item-name">${clan.name}</div>
          <div class="clan-list-item-info">${(clan.members || []).length} members &bull; Owner: ${clan.owner}</div>
        </div>
        <div class="clan-list-item-action">Join</div>
      `;
      item.onclick = () => this._joinClanFromRegistry(clan);
      list.appendChild(item);
    });
  },

  async _joinHiddenClan(){
    if(!this._requireAccount('join a clan')) return;
    const codeInput = document.getElementById('hidden-clan-code');
    const code = (codeInput ? codeInput.value : '').trim().toUpperCase();

    if(code.length < 4){
      this.toast('Enter a valid clan code');
      return;
    }

    this.toast('Searching for clan...');

    // Find the clan by its secret join code: local registry first, then the
    // persistent cloud registry, then the shared lobby as a last resort
    let entry = this._getClanRegistry().find(c => (c.code || '').toUpperCase() === code);
    if(!entry) entry = await this._apiFetchClan(code);
    if(!entry && typeof Net !== 'undefined' && Net.fetchClans){
      try{
        const remote = await Net.fetchClans();
        entry = remote.find(c => (c.code || '').toUpperCase() === code);
      }catch(e){}
    }
    if(!entry){
      this.toast('No clan found with that code.');
      return;
    }
    this._joinClanFromRegistry(entry, true);
  },

  _joinClan(clan){
    this._joinClanFromRegistry(clan);
  },

  _renderClanUI(){
    if(!this._clanData) return;

    // Pull any newer member data from the shared registry (other tabs)
    this._syncClanFromRegistry();

    // Update clan name
    document.getElementById('clan-ui-name').textContent = this._clanData.name.toUpperCase();

    // Update rank badge
    const playerRank = this._getPlayerRank();
    document.getElementById('clan-ui-rank').textContent = playerRank.toUpperCase();

    // Render members list
    const membersList = document.getElementById('clan-members-list');
    membersList.innerHTML = '';
    
    this._clanData.members.forEach(member => {
      const memberItem = document.createElement('div');
      memberItem.className = 'clan-member-item';
      memberItem.innerHTML = `
        <span class="clan-member-name">${member.name}</span>
        <span class="clan-member-rank ${member.rank}">${member.rank}</span>
      `;
      membersList.appendChild(memberItem);
    });

    // Initialize chat with welcome message
    this._initClanChat();

    // Show/hide copy code button based on rank
    const copyBtn = document.getElementById('btn-copy-clan-code');
    if(playerRank === 'owner' && this._clanData.isHidden){
      copyBtn.classList.remove('hidden');
    } else {
      copyBtn.classList.add('hidden');
    }

    // Custom canvas layout mode: render the saved Clan Editor layout with live data
    const savedLayout = this._loadClanLayoutForUI();
    let layout;
    if(savedLayout){
      layout = savedLayout;
    } else if(typeof CLAN_DEFAULT_LAYOUT !== 'undefined' && CLAN_DEFAULT_LAYOUT && CLAN_DEFAULT_LAYOUT.length){
      layout = JSON.parse(JSON.stringify(CLAN_DEFAULT_LAYOUT));
    } else {
      layout = this._defaultClanLayout();
    }
    // isDefault is only true when NO user design is saved — then the
    // "design not saved" hint banner shows (it was inverted before)
    this._setupClanCanvasUI(layout, !savedLayout);
    if(savedLayout && this._clanLayoutSort && this._clanUIState){
      this._clanUIState.sortBy = (this._clanLayoutSort === 'xp') ? 'xp' : 'name';
    }
  },

  _initClanChat(){
    if(!this._clanData.chat) this._clanData.chat = [];
    if(this._clanData.chat.length === 0){
      this._clanData.chatSeq = (this._clanData.chatSeq || 0) + 1;
      this._clanData.chat.push({ id: this._clanData.chatSeq + ':System', name: 'System', rank: 'owner', msg: 'Welcome to ' + this._clanData.name + ' clan chat!' });
      this._saveClanData();
    }
    const chatMessages = document.getElementById('clan-chat-messages');
    if(!chatMessages) return;
    chatMessages.innerHTML = '';
    this._clanData.chat.forEach(m => this._addChatMessage(m.name, m.msg, m.rank, m.rank === 'owner' && m.name === 'System', m.ts));
  },

  _addChatMessage(name, message, rank, isSystem = false, ts = null){
    const chatMessages = document.getElementById('clan-chat-messages');
    const messageDiv = document.createElement('div');
    messageDiv.className = 'clan-chat-message';
    let timeStr = '';
    if(ts){
      const dt = new Date(ts);
      timeStr = String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
    }
    if(isSystem){
      messageDiv.innerHTML = `
        <span class="clan-chat-message-name" style="color: #9b59b6;">${name}</span>
        <span class="clan-chat-message-time">${timeStr}</span>
        <span class="clan-chat-message-text">${message}</span>
      `;
    } else {
      messageDiv.innerHTML = `
        <span class="clan-chat-message-rank ${rank}">${rank}</span>
        <span class="clan-chat-message-name">${name}</span>
        <span class="clan-chat-message-time">${timeStr}</span>
        <span class="clan-chat-message-text">${message}</span>
      `;
    }
    
    chatMessages.appendChild(messageDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  },

  _sendChatMessage(){
    const st = this._clanUIState;
    const input = st
      ? document.getElementById('clan-canvas-input')
      : document.getElementById('clan-chat-input');
    if(!input) return;
    const message = input.value.trim();
    
    if(!message) return;
    
    const playerName = this.settings.playerName || 'Player';
    const playerRank = this._getPlayerRank();

    // Persist message in clan data (drawn by the canvas layout + fallback DOM)
    if(!this._clanData.chat) this._clanData.chat = [];
    this._clanData.chatSeq = (this._clanData.chatSeq || 0) + 1;
    this._clanData.chat.push({ id: this._clanData.chatSeq + ':' + playerName, name: playerName, rank: playerRank, msg: message, ts: Date.now() });
    if(this._clanData.chat.length > 50) this._clanData.chat = this._clanData.chat.slice(-50);
    this._saveClanData();
    this._updateRegistryClan(this._clanData);
    this._apiAnnounceClan(this._clanData);

    if(!st) this._addChatMessage(playerName, message, playerRank, false, Date.now());
    input.value = '';
    if(st){ st.draft = ''; st.chatScroll = 0; this._updateClanCanvasCounter(input, st.layout.find(x => x.type === 'chat-input')); }
  },

  _clanMemberAction(name, act){
    const clan = this._clanData;
    if(!clan) return;
    const me = this.settings.playerName || 'Player';
    const myRank = this._getPlayerRank();
    const target = (clan.members || []).find(m => m.name === name);
    if(!target || target.name === me || target.rank === 'owner') return;
    if(act === 'rank' && myRank === 'owner'){
      target.rank = (target.rank === 'admin') ? 'member' : 'admin';
      this.toast(target.rank === 'admin' ? name + ' is now an ADMIN' : name + ' is now a member');
    } else if(act === 'kick' && (myRank === 'owner' || (myRank === 'admin' && target.rank !== 'admin'))){
      clan.members = (clan.members || []).filter(m => m.name !== name);
      this.toast(name + ' was kicked from the clan');
    } else {
      return;
    }
    this._saveClanData();
    this._updateRegistryClan(clan);
    this._apiAnnounceClan(clan);
  },

  _getPlayerRank(){
    if(!this._clanData) return 'none';
    const playerName = this.settings.playerName || 'Player';
    const member = this._clanData.members.find(m => m.name === playerName);
    return member ? member.rank : 'none';
  },

  _copyClanCode(){
    if(!this._clanData || !this._clanData.code) return;
    this._copyToClipboard(this._clanData.code);
    this.toast('Clan code copied to clipboard!');
  },

  _leaveClan(){
    if(!this._clanData) return;
    
    if(confirm('Are you sure you want to leave this clan?')){
      const playerName = this.settings.playerName || 'Player';
      const isOwner = this._getPlayerRank() === 'owner';

      if(isOwner){
        // Owner leaving dissolves the clan and removes it from the shared registry
        const clanCode = this._clanData.code;
        this._removeClanFromRegistry(this._clanData.name, this._clanData.code);
        this._removeClanName(this._clanData.name);
        if(typeof Net !== 'undefined' && Net.removeClan){
          Net.removeClan(clanCode).catch(()=>{});
        }
        this._apiRemoveClan(clanCode);
      } else {
        // Members just remove themselves from the clan and registry entry
        this._clanData.members = (this._clanData.members || []).filter(m => m.name !== playerName);
        this._updateRegistryClan(this._clanData);
      }

      this._clanData = null;
      localStorage.removeItem('tankparty_clan');
      this._syncClanTag('');
      this._stopClanCanvasUI();
      this.toast('You have left the clan.');
      this.show('menu-clans');
    }
  },

  _syncClanTag(name){
    try{
      this.settings.playerClan = name || '';
      saveSettings(this.settings);
      this.refreshProfile();
    }catch(e){}
  },

  _copyToClipboard(text){
    navigator.clipboard.writeText(text).catch(() => {
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    });
  },

  _handleCodeCommand(code){
    // Check if user is clan owner and requesting clan code
    if(code === '/code' && this._clanData){
      const playerRank = this._getPlayerRank();
      if(playerRank === 'owner'){
        this._copyClanCode();
        return true;
      } else if(playerRank !== 'none'){
        this.toast('Only clan owners can access the secret code!');
        return true;
      }
    }
    return false;
  },

  /* ---------- Clan Registry (real, shared across tabs) ---------- */
  _getClanRegistry(){
    try{ return JSON.parse(localStorage.getItem('tankparty_clan_registry') || '[]'); }catch(e){ return []; }
  },
  _setClanRegistry(list){
    try{ localStorage.setItem('tankparty_clan_registry', JSON.stringify(list)); }catch(e){}
  },

  /* ---------- Persistent clan API (Cloudflare Worker, cross-device) ---------- */
  _clanApiBase(){
    return (typeof CONFIG !== 'undefined' && CONFIG.CLAN_API_URL) ? CONFIG.CLAN_API_URL : '';
  },

  async _apiFetchClans(){
    const base = this._clanApiBase();
    if(!base) return [];
    try{
      const r = await fetch(base + '/clans', { method: 'GET' });
      if(!r.ok) return [];
      const data = await r.json();
      return Array.isArray(data) ? data : [];
    }catch(e){ return []; }
  },

  async _apiFetchClan(code){
    const base = this._clanApiBase();
    if(!base || !code) return null;
    try{
      const r = await fetch(base + '/clans?code=' + encodeURIComponent(code), { method: 'GET' });
      if(!r.ok) return null;
      return await r.json();
    }catch(e){ return null; }
  },

  async _apiAnnounceClan(clan){
    const base = this._clanApiBase();
    if(!base || !clan || !clan.code) return;
    try{
      // Stamping our own presence locally makes the member list turn green
      // immediately, before the server round-trip comes back
      const me = this.settings.playerName || '';
      if(me){
        (clan.members || []).forEach(m => { if(m && m.name === me) m.lastSeen = Date.now(); });
      }
      const summary = {
        name: clan.name,
        code: clan.code,
        isHidden: !!clan.isHidden,
        owner: clan.owner || '',
        members: clan.members || [],
        chat: (clan.chat || []).slice(-50),
        chatSeq: clan.chatSeq || 0,
        me: me
      };
      await fetch(base + '/clans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(summary)
      });
    }catch(e){}
  },

  async _apiRemoveClan(code){
    const base = this._clanApiBase();
    if(!base || !code) return;
    try{ await fetch(base + '/clans?code=' + encodeURIComponent(code), { method: 'DELETE' }); }catch(e){}
  },

  /* Sequence number of a chat message (parsed from its "seq:name" id) */
  _clanChatSeq(m){
    if(!m || !m.id) return 0;
    const n = parseInt(String(m.id).split(':')[0], 10);
    return isNaN(n) ? 0 : n;
  },

  /* Live sync: pull the clan from the API and merge members + chat locally */
  async _pollClanSync(){
    if(!this._clanData || !this._clanData.code) return;
    // Presence heartbeat: refresh our own online stamp on the server every 30s
    const now = Date.now();
    if(!this._lastClanBeat || now - this._lastClanBeat > 30000){
      this._lastClanBeat = now;
      this._apiAnnounceClan(this._clanData);
    }
    const remote = await this._apiFetchClan(this._clanData.code);
    if(!remote || !remote.members) return;
    const local = this._clanData;
    const map = new Map();
    (local.members || []).forEach(m => { if(m && m.name) map.set(m.name, m); });
    (remote.members || []).forEach(m => {
      if(!m || !m.name) return;
      const cur = map.get(m.name);
      // Adopt a remote entry when it is new, when a member rank got promoted,
      // or when it carries fresher presence data (lastSeen)
      if(!cur || (cur.rank === 'member' && m.rank === 'owner') || (m.lastSeen || 0) > (cur.lastSeen || 0)) map.set(m.name, m);
    });
    local.members = Array.from(map.values());
    // Merge remote messages in (additive only — a stale remote must never
    // remove local messages), then sort by sequence so older late-arriving
    // messages never masquerade as new ones or push the newest out of the
    // 50-message cap.
    const localIds = new Set((local.chat || []).map(m => m.id).filter(x => x != null));
    (remote.chat || []).forEach(m => {
      if(m && m.id != null && !localIds.has(m.id)) local.chat.push(m);
    });
    local.chat.sort((a, b) => this._clanChatSeq(a) - this._clanChatSeq(b));
    if(local.chat.length > 50) local.chat = local.chat.slice(-50);
    local.chatSeq = Math.max(local.chatSeq || 0, remote.chatSeq || 0);
    this._saveClanData();
    this._updateRegistryClan(local);
  },
  _registerClan(clan){
    const list = this._getClanRegistry();
    if(list.some(c => c.name.toLowerCase() === clan.name.toLowerCase())) return;
    list.push(JSON.parse(JSON.stringify(clan)));
    this._setClanRegistry(list);
  },
  _updateRegistryClan(clan){
    const list = this._getClanRegistry();
    const i = list.findIndex(c =>
      c.name.toLowerCase() === (clan.name || '').toLowerCase() && c.code === clan.code);
    if(i !== -1){
      list[i] = JSON.parse(JSON.stringify(clan));
      this._setClanRegistry(list);
    }
  },
  _removeClanFromRegistry(name, code){
    const list = this._getClanRegistry().filter(c =>
      !(c.name.toLowerCase() === (name || '').toLowerCase() && (!code || c.code === code)));
    this._setClanRegistry(list);
  },
  _syncClanFromRegistry(){
    if(!this._clanData) return;
    const entry = this._getClanRegistry().find(c =>
      c.name.toLowerCase() === (this._clanData.name || '').toLowerCase() && c.code === this._clanData.code);
    if(entry && entry.members && entry.members.length > (this._clanData.members || []).length){
      this._clanData.members = JSON.parse(JSON.stringify(entry.members));
      this._saveClanData();
    }
  },
  _saveClanData(){
    try{
      // Multi-tab guard: if the stored chat contains messages newer than the
      // in-memory copy (another tab saved a fresher state), fold them in
      // before writing so a stale tab never erases recent messages.
      const saved = localStorage.getItem('tankparty_clan');
      if(saved && this._clanData){
        try{
          const cur = JSON.parse(saved);
          if(cur && cur.chat && this._clanData.chat){
            const localMax = Math.max(0, ...this._clanData.chat.map(m => this._clanChatSeq(m)));
            const savedMax = Math.max(0, ...cur.chat.map(m => this._clanChatSeq(m)));
            if(savedMax > localMax){
              const ids = new Set(this._clanData.chat.map(m => m.id).filter(x => x != null));
              cur.chat.forEach(m => {
                if(m && m.id != null && !ids.has(m.id)) this._clanData.chat.push(m);
              });
              this._clanData.chat.sort((a, b) => this._clanChatSeq(a) - this._clanChatSeq(b));
              this._clanData.chat = this._clanData.chat.slice(-50);
            }
          }
        }catch(e){}
      }
      localStorage.setItem('tankparty_clan', JSON.stringify(this._clanData));
    }catch(e){}
  },
  _joinClanFromRegistry(entry, viaCode){
    if(!entry) return;
    if(this._clanData){
      this.toast('You are already in a clan. Leave your current clan first.');
      return;
    }
    const clan = JSON.parse(JSON.stringify(entry));
    const playerName = this.settings.playerName || 'Player';
    clan.members = clan.members || [];
    if(!clan.members.some(m => m.name === playerName)){
      clan.members.push({ name: playerName, rank: 'member', xp: 0 });
    }
    if(!clan.chat) clan.chat = [];
    this._clanData = clan;
    this._saveClanData();
    this._syncClanTag(clan.name);
    this._updateRegistryClan(clan);
    // Share the updated member list with the clan lobby
    if(typeof Net !== 'undefined' && Net.announceClan){
      Net.announceClan(clan).catch(()=>{});
    }
    // Share with the persistent cloud registry
    this._apiAnnounceClan(clan);
    this.toast('Successfully joined ' + clan.name + '!');
    this.show('menu-clan-ui');
    this._renderClanUI();
  },

  /* ============================================================
     CLAN CANVAS UI (custom layout renderer)
     Draws the Clan Editor layout (tankparty_clan_layout) in-game
     with live data: name, members, weekly XP, chat, sort, etc.
     ============================================================ */
  _clanUIState: null,

  /* Rounded-rect path (canvas roundRect may be missing on older engines) */
  _clanUIRoundRect(ctx, x, y, w, h, r){
    r = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  },

  /* Break a string into lines that each fit inside maxW (word wrap +
     hard-break for words longer than the box). Returns array of lines. */
  /* Fresh cartoon style helpers for the clan canvas UI */
  _clanCartoonPanel(ctx, x, y, w, h, r, c1, c2){
    ctx.save();
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.beginPath();
    this._clanUIRoundRect(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.strokeStyle = '#4a505c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    this._clanUIRoundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(2, r - 1));
    ctx.stroke();
    ctx.restore();
  },
  _clanOutlineText(ctx, text, x, y, font, fill, outline, align, baseline, outlineW){
    ctx.save();
    ctx.font = font;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = baseline || 'top';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = outline;
    ctx.lineWidth = outlineW || 3;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    ctx.restore();
  },
  _clanUIBreakText(ctx, text, maxW){
    const words = String(text || '').split(/(\s+)/);
    const lines = [];
    let cur = '';
    for(let i = 0; i < words.length; i++){
      const w = words[i];
      if(ctx.measureText(cur + w).width <= maxW){
        cur += w;
        continue;
      }
      if(cur) lines.push(cur);
      /* Binary search for the break point.
         This loop walked the remaining string down one character at a time,
         measuring a fresh substring at every step: O(n^2) measureText calls
         for one word. measureText is a synchronous text-shaping call into the
         platform, so on a long chat line or a wide member list this was tens
         of thousands of them PER FRAME, and the clan screen pinned the tab.
         Splitting a long unbroken word into two halves and only measuring the
         one that can still contain the break turns it into ~log2(n) calls. */
      let rest = w;
      while(rest.length){
        if(ctx.measureText(rest).width <= maxW){
          lines.push(rest);
          rest = '';
          break;
        }
        let lo = 1, hi = rest.length, best = 1;
        while(lo <= hi){
          const mid = (lo + hi) >> 1;
          if(ctx.measureText(rest.slice(0, mid)).width <= maxW){ best = mid; lo = mid + 1; }
          else hi = mid - 1;
        }
        lines.push(rest.slice(0, best));
        rest = rest.slice(best);
      }
      cur = '';
    }
    if(cur) lines.push(cur);
    return lines;
  },

  _loadClanLayoutForUI(){
    try{
      this._clanLayoutSort = null;
      const data = JSON.parse(localStorage.getItem('tankparty_clan_layout'));
      // No saved user design at all: null means "no user layout" so the
      // caller falls back to the embedded default WITH the hint banner
      if(!data) return null;
      let els = (data[0] && data[0].type === '_meta') ? data.slice(1) : data;
      const meta = (data[0] && data[0].type === '_meta') ? data[0] : null;
      this._clanLayoutSort = meta ? (meta.sortBy || null) : null;
      // Saved design is older than the installed default: use the updated default
      if(typeof CLAN_LAYOUT_VERSION !== 'undefined' && (!meta || (meta.version || 0) < CLAN_LAYOUT_VERSION)){
        if(this.toast) this.toast('Clan design updated - open the editor and press Save to keep your edits.');
        return null;
      }
      // Resolve separately-stored images back into data URLs (quota-safe save)
      els = els.map(el => {
        if(el && el.type === 'image' && typeof el.imageData === 'string' && el.imageData.indexOf('tankparty_clan_img_') === 0){
          try{
            const d = localStorage.getItem(el.imageData);
            if(d){
              const c = {};
              for(const k in el){ if(k !== 'imageData') c[k] = el[k]; }
              c.imageData = d;
              return c;
            }
          }catch(e){}
        }
        return el;
      });
      return els;
    }catch(e){ return null; }
  },

  _defaultClanLayout(){
    return [
      { type:'clan-name',   x:40,  y:20,  w:470, h:66,  fontSize:34, color:'#ffb12b', borderColor:'rgba(255,177,43,0.5)' },
      { type:'badge',       x:560, y:14,  w:70,  h:70,  label:'\u{1F3C6}', color:'#ffb12b', showFrame:false },
      { type:'progress-bar',x:40,  y:102, w:470, h:40,  fillColor:'#ffb12b', color:'#fff', borderColor:'rgba(255,200,50,0.5)' },
      { type:'xp-counter',  x:530, y:100, w:200, h:92,  label:'Weekly XP', fontSize:30, color:'#fff', borderColor:'rgba(255,200,50,0.4)' },
      { type:'time-left',   x:40,  y:158, w:470, h:34,  fontSize:16, color:'#cfd6e0', borderColor:'rgba(255,200,50,0.4)' },
      { type:'sort-buttons',x:40,  y:204, w:230, h:32,  fontSize:15, color:'#fff' },
      { type:'clan-count',  x:530, y:204, w:200, h:36,  label:'Members', fontSize:16, color:'#cfd6e0', borderColor:'rgba(255,200,50,0.4)' },
      { type:'member',      x:40,  y:252, w:310, h:300, fontSize:15, color:'#e8ecf1', borderColor:'rgba(255,200,50,0.4)', maxPlayers:20 },
      { type:'chat-body',   x:322, y:252, w:364, h:238, fontSize:14, color:'#e8ecf1', borderColor:'rgba(255,200,50,0.4)' },
      { type:'chat-input',  x:322, y:504, w:272, h:42,  label:'Type a message...', fontSize:15, color:'#fff' },
      { type:'chat-send',   x:606, y:504, w:80,  h:42,  label:'Send', fontSize:15, color:'#ffb12b' }
    ];
  },

  _setupClanCanvasUI(layout, isDefault){
    const wrap = document.getElementById('clan-canvas-wrap');
    if(!wrap){
      if(this.toast) this.toast('Please hard-refresh (Ctrl+Shift+R) to see the custom clan layout!');
      return false;
    }
    const bounds = this._getLayoutBounds(layout);
    // Fullscreen: the canvas fills the whole viewport and the layout letterboxes inside it
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const cw = Math.max(320, vw);
    const ch = Math.max(240, vh);

    const canvas = document.getElementById('clan-ui-canvas');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = cw * dpr;
    canvas.height = ch * dpr;
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';

    this._stopClanCanvasUI();

    const st = {
      canvas: canvas,
      ctx: canvas.getContext('2d'),
      dpr: dpr,
      W: cw,
      H: ch,
      layout: layout,
      isDefault: !!isDefault,
      images: {},
      sortBy: 'name',
      draft: '',
      chatScroll: 0,
      rafId: null,
      bounds: bounds
    };
    this._clanUIState = st;

    // Make sure the cartoon web fonts are ready for canvas text
    try{
      if(document.fonts){
        Promise.all([
          document.fonts.load("24px 'Lilita One'"),
          document.fonts.load("800 18px 'Nunito'"),
          document.fonts.load("700 18px 'Fredoka'")
        ]).catch(() => {});
      }
    }catch(e){}

    // Pre-decode all PNGs in the background; each pops in as soon as it is ready
    layout.forEach(el => {
      if(el.type === 'image' && el.imageData && !st.images[el.imageData]){
        const img = new Image();
        img.onload = () => { st.images[el.imageData] = img; };
        img.onerror = () => {};
        img.src = el.imageData;
      }
    });

    wrap.classList.remove('hidden');
    document.getElementById('menu-clan-ui').classList.add('canvas-mode');
    document.getElementById('menu-clan-ui').scrollTop = 0;
    window.scrollTo(0, 0);

    canvas.onclick = (e) => this._clanUIClick(e);
    canvas.onmousemove = (e) => this._clanUIHover(e);
    canvas.onwheel = (e) => {
      const st2 = this._clanUIState;
      if(!st2 || !st2.layout) return;
      const body = st2.layout.find(x => x.type === 'chat-body');
      if(!body) return;
      const r = st2.canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const s2 = this._clanUIScale();
      const lx = (x - s2.ox) / s2.scale;
      const ly = (y - s2.oy) / s2.scale;
      if(lx >= body.x && lx <= body.x + body.w && ly >= body.y && ly <= body.y + body.h){
        e.preventDefault();
        st2.chatScroll = (st2.chatScroll || 0) + e.deltaY / s2.scale;
      }
    };

    // Real visible textarea overlaid on the chat-input element: the browser
    // handles caret placement, arrow-key navigation, selection and copy, and
    // the canvas only draws the frame behind it.
    const inp = document.getElementById('clan-canvas-input');
    if(inp){
      const s = this._clanUIScale();
      const el = layout.find(x => x.type === 'chat-input');
      if(el){
        inp.style.left = (el.x * s.scale + s.ox) + 'px';
        inp.style.top  = (el.y * s.scale + s.oy) + 'px';
        inp.style.width  = (el.w * s.scale) + 'px';
        inp.style.height = ((el.h + 14) * s.scale) + 'px';
        inp.style.fontSize = (el.fontSize || 15) + 'px';
        inp.placeholder = el.label || 'Type a message...';
      }
      const ph = document.getElementById('clan-canvas-ph');
      if(ph){
        ph.style.left = (el.x * s.scale + s.ox) + 'px';
        ph.style.top  = (el.y * s.scale + s.oy) + 'px';
        ph.style.width = (el.w * s.scale) + 'px';
        ph.style.height = ((el.h + 14) * s.scale) + 'px';
        ph.style.fontSize = (el.fontSize || 15) + 'px';
        const phText = document.getElementById('clan-canvas-ph-text');
        if(phText) phText.textContent = (el.label || 'Type a message').replace(/\.+$/, '');
        const updPh = () => ph.classList.toggle('hidden', inp.value.length > 0);
        inp.addEventListener('input', updPh);
        inp.addEventListener('keyup', updPh);
        inp.addEventListener('change', updPh);
        ph.classList.remove('hidden');
        inp.placeholder = '';
      } else {
        inp.placeholder = el.label || 'Type a message...';
      }
      inp.value = '';
      inp.oninput = () => { st.draft = inp.value; this._updateClanCanvasCounter(inp, el); };
      inp.onkeydown = (e) => {
        if(e.code === 'Enter' && !e.shiftKey){
          e.preventDefault();
          this._sendChatMessage();
          inp.value = '';
          st.draft = '';
          this._updateClanCanvasCounter(inp, el);
        }
      };
      this._updateClanCanvasCounter(inp, el);
    }

    const loop = () => {
      if(document.getElementById('menu-clan-ui').classList.contains('hidden')){
        this._stopClanCanvasUI();
        return;
      }
      this._drawClanCanvasFrame();
      st.rafId = requestAnimationFrame(loop);
    };
    st.rafId = requestAnimationFrame(loop);

    // Live sync: refresh members + chat from the cloud registry while the UI is open
    this._pollClanSync();
    st.pollTimer = setInterval(() => this._pollClanSync(), 4000);

    // Measure mode (M toggles, Esc exits): click two points, the distance
    // between them shows in layout pixels so the user can report exact offsets
    st.measure = { on: false, p1: null, p2: null };
    st._keyHandler = (e) => {
      if(e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')) return;
      if(e.key === 'm' || e.key === 'M'){
        if(!st.measure) st.measure = { on: false, p1: null, p2: null };
        st.measure.on = !st.measure.on;
        st.measure.p1 = null;
        st.measure.p2 = null;
      } else if(e.key === 'Escape' && st.measure && st.measure.on){
        st.measure.on = false;
        st.measure.p1 = null;
        st.measure.p2 = null;
      }
    };
    window.addEventListener('keydown', st._keyHandler);

    // Yellow tip: clan chat syncs with a delay, not instantly
    const tip = document.getElementById('clan-sync-tip');
    if(tip){
      tip.classList.remove('hidden');
      if(this._clanTipTimer) clearTimeout(this._clanTipTimer);
      this._clanTipTimer = setTimeout(() => tip.classList.add('hidden'), 9000);
    }
    return true;
  },

  /* Char counter badge for the canvas chat input (hidden while empty) */
  _updateClanCanvasCounter(inp, el){
    let counter = document.getElementById('clan-canvas-counter');
    if(!counter){
      counter = document.createElement('div');
      counter.id = 'clan-canvas-counter';
      document.getElementById('clan-canvas-wrap').appendChild(counter);
    }
    const val = inp ? inp.value : '';
    if(!val || !el){
      counter.style.display = 'none';
      return;
    }
    const s = this._clanUIScale();
    const max = (inp && inp.maxLength) || 200;
    counter.textContent = val.length + '/' + max;
    counter.style.display = val.length ? 'block' : 'none';
    counter.style.left = (el.x * s.scale + s.ox + el.w * s.scale - 52) + 'px';
    counter.style.top  = (el.y * s.scale + s.oy - 20) + 'px';
  },

  _stopClanCanvasUI(){
    const st = this._clanUIState;
    if(st && st.rafId) cancelAnimationFrame(st.rafId);
    if(st && st.pollTimer) clearInterval(st.pollTimer);
    if(st && st._keyHandler) window.removeEventListener('keydown', st._keyHandler);
    this._clanUIState = null;
    const counter = document.getElementById('clan-canvas-counter');
    if(counter) counter.style.display = 'none';
    const tip = document.getElementById('clan-sync-tip');
    if(tip) tip.classList.add('hidden');
    if(this._clanTipTimer){ clearTimeout(this._clanTipTimer); this._clanTipTimer = null; }
    const wrap = document.getElementById('clan-canvas-wrap');
    if(wrap) wrap.classList.add('hidden');
    const menu = document.getElementById('menu-clan-ui');
    if(menu) menu.classList.remove('canvas-mode');
  },

  _getLayoutBounds(layout){
    let maxW = 800, maxH = 600;
    layout.forEach(el => {
      maxW = Math.max(maxW, el.x + el.w);
      maxH = Math.max(maxH, el.y + el.h);
    });
    return { maxW: maxW, maxH: maxH };
  },

  _clanUIScale(){
    const st = this._clanUIState;
    const scale = Math.min(st.W / st.bounds.maxW, st.H / st.bounds.maxH);
    const ox = (st.W - st.bounds.maxW * scale) / 2;
    const oy = (st.H - st.bounds.maxH * scale) / 2;
    return { scale: scale, ox: ox, oy: oy };
  },

  _drawClanCanvasFrame(){
    const st = this._clanUIState;
    if(!st) return;
    const ctx = st.ctx;
    ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
    ctx.clearRect(0, 0, st.W, st.H);
    ctx.fillStyle = '#14181e';
    ctx.fillRect(0, 0, st.W, st.H);

    const s = this._clanUIScale();
    ctx.save();
    ctx.translate(s.ox, s.oy);
    ctx.scale(s.scale, s.scale);
    const t = Date.now() / 1000;
    const self = this;
    // Images act as the background layer: draw them first so UI elements sit on top
    st.layout.forEach(el => { if(el.type === 'image') self._drawClanUIElement(el, ctx, t); });
    st.layout.forEach(el => { if(el.type !== 'image') self._drawClanUIElement(el, ctx, t); });
    ctx.restore();

    // Measure mode: grid + crosshair + point markers over the layout, and a
    // status bar with the exact pixel distances
    if(st.measure && st.measure.on){
      ctx.save();
      ctx.translate(s.ox, s.oy);
      ctx.scale(s.scale, s.scale);
      this._clanDrawMeasureOverlay(ctx, st);
      ctx.restore();
      this._clanDrawMeasureBar(ctx, st);
    }

    // Notice when no custom layout was found (user designed one in the Clan Editor)
    if(st.isDefault && !(st.measure && st.measure.on)){
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(0, st.H - 30, st.W, 30);
      ctx.fillStyle = '#ffb12b';
      ctx.font = "16px 'Lilita One', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Showing default layout \u2014 your Clan Editor design was not saved. Open Codes menu \u2192 editor123, design it, click Save, then reopen your clan.',
        st.W / 2, st.H - 15);
    }
  },

  _drawClanUIElement(el, ctx, t){
    const st = this._clanUIState;
    const hcol = el.borderColor || 'rgba(255,200,50,0.5)';
    const col = el.color || '#ffffff';
    const txtCol = el.placeholderColor || col;
    const fs = el.fontSize || 14;
    const boldFont = 'bold ' + fs + 'px Segoe UI, sans-serif';
    const baseFont = fs + 'px Segoe UI, sans-serif';
    const sf = el.showFrame !== false;
    const s = this.settings;
    const clan = this._clanData || { name: 'CLAN', members: [], chat: [] };
    const playerName = s.playerName || 'Player';

    const drawFrame = () => {
      if(!sf) return;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = hcol;
      ctx.lineWidth = 2;
      ctx.strokeRect(el.x, el.y, el.w, el.h);
      ctx.setLineDash([]);
    };

    if(el.type === 'badge'){
      const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
      const r = Math.min(el.w, el.h) / 2;
      const pulse = 1 + Math.sin(t * 2.4) * 0.06;
      ctx.beginPath();
      ctx.arc(cx, cy, r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,177,43,0.12)';
      ctx.fill();
      ctx.strokeStyle = hcol;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = txtCol;
      ctx.font = boldFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(el.label || '\u{1F3C6}', cx, cy);

    } else if(el.type === 'chat-body'){
      // Dark gray cartoon panel with a chunky light-gray border
      this._clanCartoonPanel(ctx, el.x, el.y, el.w, el.h, 18, '#3a3f49', '#262a31');
      const msgs = clan.chat || [];
      const gap = (el.gap !== undefined ? el.gap : 8);
      const lineH = fs * 1.4;
      const bubPad = 10;
      const avatarR = Math.max(10, fs * 0.55);
      const wrapW = Math.max(40, el.w - 52);
      // Build message bubbles (newest first) with pre-wrapped text
      const bubbles = [];
      for(let i = msgs.length - 1; i >= 0; i--){
        const m = msgs[i];
        const isSys = m.rank === 'owner' && m.name === 'System';
        const nameCol = isSys ? '#9b59b6' : (m.rank === 'owner' ? '#ff6b6b' : (m.rank === 'admin' ? '#ffd24a' : (m.rank && m.rank !== '-' && m.rank !== 'none' ? '#ffb12b' : '#3aa0ff')));
        const rankTag = (m.rank === 'owner' || m.rank === 'admin') ? '[' + m.rank.toUpperCase() + '] ' : '';
        const nameStr = isSys ? 'SYSTEM' : (rankTag + (m.name || '?'));
        ctx.font = '800 ' + (fs * 0.92) + "px 'Nunito', sans-serif";
        const lines = this._clanUIBreakText(ctx, (m.msg || ''), wrapW);
        const txtH = Math.max(lines.length, 1) * lineH;
        const h = bubPad + fs * 1.5 + 6 + txtH + bubPad;
        bubbles.push({ m, nameCol, nameStr, lines, h, isSys });
        if(bubbles.length > 80) break;
      }
      bubbles.reverse(); // oldest first for the stack walk
      // Stacked bubbles: consecutive messages from the same sender share a
      // tighter gap so they read as one block
      const gapArr = bubbles.map(() => gap);
      for(let i = 0; i < bubbles.length - 1; i++){
        const a = bubbles[i], b = bubbles[i + 1];
        if(a.m.name === b.m.name && a.m.rank === b.m.rank) gapArr[i] = 4;
      }
      let totalH = 0;
      for(let i = 0; i < bubbles.length; i++) totalH += bubbles[i].h + gapArr[i];
      if(bubbles.length) totalH -= gapArr[bubbles.length - 1];
      const viewH = el.h - 14;
      const maxScroll = Math.max(0, totalH - viewH);
      st.chatScroll = Math.max(0, Math.min(st.chatScroll || 0, maxScroll));
      // Draw NEWEST first, stacking UP from the bottom edge so a fresh
      // message always appears inside the window (bubbles may never go
      // below the panel, so nothing leaks over the input row)
      ctx.save();
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x + 1, el.y + 1, el.w - 2, el.h - 2, 16);
      ctx.clip();
      let y = el.y + el.h - 10 - (st.chatScroll || 0);
      for(let i = bubbles.length - 1; i >= 0; i--){
        const b = bubbles[i];
        y -= b.h;
        const top = y;
        y -= gapArr[i];
        if(top + b.h <= el.y + 4) continue;
        // Dark cartoon bubble card with drop shadow + light-gray outline
        const bx = el.x + 8, bw = el.w - 16;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        this._clanUIRoundRect(ctx, bx, top + 3, bw, b.h, 14);
        ctx.fill();
        ctx.fillStyle = b.isSys ? '#3a3550' : '#333842';
        ctx.beginPath();
        this._clanUIRoundRect(ctx, bx, top, bw, b.h, 14);
        ctx.fill();
        ctx.strokeStyle = '#4a505c';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        this._clanUIRoundRect(ctx, bx + 1.25, top + 1.25, bw - 2.5, b.h - 2.5, 12.75);
        ctx.stroke();
        // Nickname line starts near the bubble's left edge; grows right with
        // the timestamp following it (Discord-style, never spread out)
        const nameX = bx + bubPad + 8;
        const nameLineX = nameX;
        ctx.font = (fs * 0.95) + "px 'Lilita One', sans-serif";
        ctx.fillStyle = b.nameCol;
        ctx.fillText(b.nameStr, nameLineX, top + bubPad + 14);
        if(b.m.ts){
          const dt = new Date(b.m.ts);
          const tStr = String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
          ctx.font = (fs * 0.68) + "px 'Nunito', sans-serif";
          ctx.fillStyle = 'rgba(220,228,235,0.45)';
          ctx.fillText(tStr, nameLineX + ctx.measureText(b.nameStr).width + 10, top + bubPad + 18);
        }
        // Message text (chunky rounded body font) — starts right after the
        // avatar block with breathing room below the sender name; owner's
        // messages are red, admin's are yellow
        ctx.font = '800 ' + (fs * 0.92) + "px 'Nunito', sans-serif";
        ctx.fillStyle = b.isSys ? '#b48fd9' : (b.m.rank === 'owner' ? '#ff6b6b' : (b.m.rank === 'admin' ? '#ffd24a' : '#e8ecf1'));
        let ty = top + bubPad + fs * 1.5 + 6;
        for(const ln of b.lines){
          ctx.fillText(ln, nameX, ty);
          ty += lineH;
        }
      }
      ctx.restore();
      // Scrollbar hint when history overflows the box
      if(maxScroll > 1 && totalH > viewH){
        const barH = Math.max(18, viewH * (viewH / totalH));
        const barY = el.y + 8 + (viewH - barH) * ((st.chatScroll || 0) / maxScroll);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.beginPath();
        this._clanUIRoundRect(ctx, el.x + el.w - 8, barY, 5, barH, 2.5);
        ctx.fill();
      }

    } else if(el.type === 'chat-input'){
      // The real textarea (#clan-canvas-input) renders the typing UI — caret,
      // selection, wrapping rows, placeholder. Nothing to draw on canvas.

    } else if(el.type === 'chat-send'){
      // Invisible: the real send button is a PNG image drawn on top.
      // Only the hitbox stays active (clicks still send the message).

    } else if(el.type === 'member'){
      this._clanCartoonPanel(ctx, el.x, el.y, el.w, el.h, 16, '#3a3f49', '#262a31');
      ctx.font = (fs * 0.95) + "px 'Lilita One', sans-serif";
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      let items = (clan.members || []).map(m => ({
        name: m.name,
        rank: m.rank || 'member',
        xp: (m.name === playerName ? (s.clanWeeklyXP || 0) : (m.xp || 0)),
        lastSeen: m.lastSeen || 0
      }));
      if(items.length === 0) items = [{ name: clan.owner || 'Owner', rank: 'owner', xp: 0, lastSeen: 0 }];
      const sortBy = st.sortBy;
      if(sortBy === 'xp') items.sort((a, b) => b.xp - a.xp);
      else items.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      const maxP = el.maxPlayers || 20;
      const myRankHere = this._getPlayerRank();
      const myHere = this.settings.playerName || 'Player';
      st.memberPills = null;
      const pills = [];
      let rowCount = 0;
      for(let mi = 0; mi < Math.min(items.length, maxP); mi++){
        const my = el.y + 15 + mi * (fs + 16);
        if(my + fs + 10 > el.y + el.h - 6) break;
        rowCount++;
        const it = items[mi];
        const tagCol = it.rank === 'owner' ? '#ff6b6b' : (it.rank === 'admin' ? '#ffd24a' : (it.rank === 'co-leader' ? '#ffb12b' : '#e8ecf1'));
        // Presence dot (green online / red offline) + tiny label above it
        const online = it.name === myHere || (Date.now() - it.lastSeen < 90000);
        const pcol = online ? '#34d399' : '#f87171';
        ctx.font = "7px 'Nunito', sans-serif";
        ctx.textAlign = 'center';
        ctx.fillStyle = pcol;
        ctx.fillText(online ? 'online' : 'offline', el.x + 24, my);
        ctx.beginPath();
        ctx.arc(el.x + 24, my + 14, 6, 0, Math.PI * 2);
        ctx.fillStyle = pcol;
        ctx.fill();
        ctx.strokeStyle = '#4a505c';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.textAlign = 'left';
        // Rank tags only for OWNER / ADMIN (member + co-leader show plain names)
        const tagStr = (it.rank === 'owner' || it.rank === 'admin') ? '[' + it.rank.toUpperCase() + '] ' : '';
        ctx.font = (fs * 0.95) + "px 'Lilita One', sans-serif";
        ctx.fillStyle = tagCol;
        const tw = tagStr ? ctx.measureText(tagStr).width : 0;
        ctx.fillText(tagStr, el.x + 46, my);
        // XP is shown on both sort filters
        ctx.font = (fs * 0.8) + "px 'Nunito', sans-serif";
        ctx.textAlign = 'right';
        ctx.fillStyle = '#c3ccd8';
        ctx.fillText(String(it.xp) + ' xp', el.x + el.w - 16, my + 4);
        ctx.textAlign = 'left';
        ctx.font = (fs * 0.95) + "px 'Lilita One', sans-serif";
        let fillW = el.w - 16 - 46 - tw - 64;
        if(st.memberActions === it.name) fillW -= 86;
        /* Truncate to fit with a BINARY search.
           This stripped one character at a time, re-measuring each time, for
           every member, on every frame of the clan screen's rAF loop. With a
           100-member clan that is thousands of synchronous text-shaping calls
           per frame -- the single worst offender behind the "menu freezes"
           half of this. Binary search does it in ~log2(len) measurements. */
        let nStr = it.name;
        if(ctx.measureText(nStr).width > fillW && nStr.length > 1){
          let lo = 1, hi = nStr.length - 1, best = 1;
          while(lo <= hi){
            const mid = (lo + hi) >> 1;
            if(ctx.measureText(nStr.slice(0, mid)).width <= fillW){ best = mid; lo = mid + 1; }
            else hi = mid - 1;
          }
          nStr = nStr.slice(0, best) + '\u2026';
        }
        ctx.fillStyle = '#e8ecf1';
        ctx.fillText(nStr, el.x + 46 + tw, my);
        // Action pills for owners (admin toggle + kick) and admins (kick only)
        const canKick = (myRankHere === 'owner' || myRankHere === 'admin') &&
          it.name !== myHere && it.rank !== 'owner' && (myRankHere === 'owner' || it.rank !== 'admin');
        const canAdmin = myRankHere === 'owner' && it.name !== myHere && it.rank !== 'owner';
        if(st.memberActions === it.name && (canKick || canAdmin)){
          const acts = [];
          if(canAdmin) acts.push({ label: it.rank === 'admin' ? 'DEMOTE' : 'ADMIN', act: 'rank', col: '#ffb12b' });
          if(canKick) acts.push({ label: 'KICK', act: 'kick', col: '#f87171' });
          let ex = el.x + el.w - 16;
          const ph = fs * 0.72 + 8, py = my - 1;
          ctx.font = (fs * 0.72) + "px 'Nunito', sans-serif";
          for(let ai = acts.length - 1; ai >= 0; ai--){
            const a = acts[ai];
            const aw = ctx.measureText(a.label).width + 16;
            const rx = ex - aw;
            ctx.fillStyle = '#2b2f3d';
            ctx.beginPath();
            this._clanUIRoundRect(ctx, rx, py, aw, ph, 7);
            ctx.fill();
            ctx.strokeStyle = '#4a505c';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            this._clanUIRoundRect(ctx, rx + 0.75, py + 0.75, aw - 1.5, ph - 1.5, 6.25);
            ctx.stroke();
            ctx.fillStyle = a.col;
            ctx.textAlign = 'center';
            ctx.fillText(a.label, rx + aw / 2, py + (ph - fs * 0.72) / 2);
            ctx.textAlign = 'left';
            pills.push({ name: it.name, act: a.act, x: rx, y: py, w: aw, h: ph });
            ex = rx - 6;
          }
        }
      }
      st.memberPills = pills;
      if(rowCount === 0){
        ctx.fillStyle = '#c3ccd8';
        ctx.font = (fs * 0.8) + "px 'Nunito', sans-serif";
        ctx.fillText('No members yet', el.x + 24, el.y + 16);
      }

    } else if(el.type === 'progress-bar'){
      const barR = Math.min(12, el.h / 2);
      ctx.fillStyle = '#1d2126';
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x, el.y, el.w, el.h, barR);
      ctx.fill();
      ctx.strokeStyle = '#4a505c';
      ctx.lineWidth = 3;
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x + 1.5, el.y + 1.5, el.w - 3, el.h - 3, barR - 1);
      ctx.stroke();
      const cap = (typeof CLAN_XP_CAP !== 'undefined') ? CLAN_XP_CAP : 10000;
      const pct = Math.max(0, Math.min(100, (s.clanWeeklyXP || 0) / cap * 100));
      if(pct > 0){
        const grad = ctx.createLinearGradient(el.x, 0, el.x + el.w, 0);
        grad.addColorStop(0, '#ffd34d');
        grad.addColorStop(1, '#ff9f1c');
        ctx.fillStyle = grad;
        ctx.save();
        ctx.beginPath();
        this._clanUIRoundRect(ctx, el.x + 2, el.y + 2, el.w - 4, el.h - 4, barR - 1);
        ctx.clip();
        ctx.fillRect(el.x + 2, el.y + 2, (el.w - 4) * (pct / 100), el.h - 4);
        ctx.restore();
      }
      this._clanOutlineText(ctx, Math.round(pct) + '%', el.x + el.w / 2, el.y + el.h / 2, (el.h * 0.55) + "px 'Lilita One', sans-serif", '#ffffff', '#2b2f3d', 'center', 'middle', 3);

    } else if(el.type === 'xp-counter'){
      // Full cartoon card behind the number + label so the counter never
      // looks like a background that only covers half the element
      this._clanCartoonPanel(ctx, el.x, el.y, el.w, el.h, 16, '#3a3f49', '#262a31');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let vSize = el.fontSize || 28;
      const vStr = String(s.clanWeeklyXP || 0);
      while(ctx.measureText(vStr).width > el.w - 6 && vSize > 9){
        vSize--;
        ctx.font = vSize + "px 'Lilita One', sans-serif";
      }
      this._clanOutlineText(ctx, vStr, el.x + el.w / 2, el.y + el.h * 0.42, vSize + "px 'Lilita One', sans-serif", '#ff9f1c', '#14181e', 'center', 'middle', Math.max(2, vSize / 5));
      ctx.globalAlpha = 0.85;
      const lStr = el.label || 'xp';
      let lSize = Math.max(8, Math.min(el.fontSize || 14, vSize * 0.55));
      ctx.font = lSize + "px 'Nunito', sans-serif";
      while(ctx.measureText(lStr).width > el.w - 6 && lSize > 8){
        lSize--;
        ctx.font = lSize + "px 'Nunito', sans-serif";
      }
      ctx.fillStyle = '#aeb8c4';
      ctx.fillText(lStr, el.x + el.w / 2, el.y + el.h * 0.78);
      ctx.globalAlpha = 1;

    } else if(el.type === 'clan-count'){
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      this._clanOutlineText(ctx, String((clan.members || []).length), el.x + el.w / 2, el.y + el.h * 0.36, (el.fontSize || 28) + "px 'Lilita One', sans-serif", '#ff9f1c', '#14181e', 'center', 'middle', 3);
      ctx.globalAlpha = 0.8;
      ctx.font = Math.max(9, (el.fontSize || 28) * 0.42) + "px 'Nunito', sans-serif";
      ctx.fillStyle = '#aeb8c4';
      ctx.fillText(el.label || 'Members', el.x + el.w / 2, el.y + el.h * 0.78);
      ctx.globalAlpha = 1;

    } else if(el.type === 'sort-buttons'){
      const curSort = st.sortBy;
      const btnPad = 20, bh = fs + 12;
      const totalW = Math.max(el.w, btnPad + 2);
      const btnW = (totalW - btnPad) / 2;
      const by = el.y + (el.h - bh) / 2;
      ['Name', 'XP'].forEach((label, idx) => {
        const bx = el.x + (idx === 0 ? 10 : 10 + btnW + 4);
        const isActive = label.toLowerCase() === curSort;
        ctx.fillStyle = 'rgba(43,47,61,0.18)';
        ctx.beginPath();
        this._clanUIRoundRect(ctx, bx, by + 3, btnW, bh, 10);
        ctx.fill();
        ctx.fillStyle = isActive ? '#ffb12b' : '#2e333c';
        ctx.beginPath();
        this._clanUIRoundRect(ctx, bx, by, btnW, bh, 10);
        ctx.fill();
        ctx.strokeStyle = '#4a505c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        this._clanUIRoundRect(ctx, bx + 1, by + 1, btnW - 2, bh - 2, 9);
        ctx.stroke();
        ctx.fillStyle = isActive ? '#14181e' : '#c3ccd8';
        ctx.font = (fs * 0.72) + "px 'Lilita One', sans-serif";
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + btnW / 2, by + bh / 2 + 1);
      });

    } else if(el.type === 'clan-name'){
      const chipW = Math.min(el.w, ctx.measureText((clan.name || 'CLAN').toUpperCase()).width + 40);
      ctx.fillStyle = 'rgba(38,42,49,0.85)';
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x + el.w / 2 - chipW / 2, el.y + 2, chipW, el.h - 4, 12);
      ctx.fill();
      ctx.strokeStyle = '#4a505c';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x + el.w / 2 - chipW / 2 + 1.25, el.y + 3.25, chipW - 2.5, el.h - 6.5, 10.75);
      ctx.stroke();
      this._clanOutlineText(ctx, (clan.name || 'CLAN').toUpperCase(), el.x + el.w / 2, el.y + el.h / 2, (el.fontSize || 35) + "px 'Lilita One', sans-serif", '#ff9f1c', '#14181e', 'center', 'middle', 4);

    } else if(el.type === 'time-left'){
      const now = new Date();
      const daysUntilMonday = (8 - now.getDay()) % 7 || 7;
      const nextMonday = new Date(now);
      nextMonday.setDate(now.getDate() + daysUntilMonday);
      nextMonday.setHours(0, 0, 0, 0);
      const ms = nextMonday - now;
      const tStr = Math.floor(ms / 86400000) + 'd ' + Math.floor((ms % 86400000) / 3600000) + 'h ' + Math.floor((ms % 3600000) / 60000) + 'm left';
      const chipW = Math.min(el.w, ctx.measureText(tStr).width + 28);
      ctx.fillStyle = 'rgba(38,42,49,0.85)';
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x + el.w - chipW - 6, el.y + 2, chipW, el.h - 4, 12);
      ctx.fill();
      ctx.strokeStyle = '#4a505c';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      this._clanUIRoundRect(ctx, el.x + el.w - chipW - 6 + 1.25, el.y + 3.25, chipW - 2.5, el.h - 6.5, 10.75);
      ctx.stroke();
      ctx.fillStyle = '#cfd6e0';
      ctx.font = (fs * 0.95) + "px 'Nunito', sans-serif";
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(tStr, el.x + el.w - 10, el.y + el.h / 2);

    } else if(el.type === 'text'){
      ctx.fillStyle = txtCol;
      let style = '';
      if(el.bold) style += 'bold ';
      if(el.italic) style += 'italic ';
      ctx.font = style + fs + "px " + (el.bold ? "'Lilita One', sans-serif" : "'Nunito', sans-serif");
      ctx.textAlign = el.align || 'center';
      ctx.textBaseline = 'middle';
      let tx = el.x;
      if(ctx.textAlign === 'center') tx = el.x + el.w / 2;
      else if(ctx.textAlign === 'right') tx = el.x + el.w;
      ctx.fillText(el.label || '', tx, el.y + el.h / 2);

    } else if(el.type === 'image'){
      if(el.imageData && st.images[el.imageData]){
        ctx.drawImage(st.images[el.imageData], el.x, el.y, el.w, el.h);
      } else {
        drawFrame();
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(el.x, el.y, el.w, el.h);
      }
    }
  },

  /* Measure-mode overlay (drawn in layout units): 10px grid, crosshair,
     clicked points and the exact ΔX / ΔY between them */
  _clanDrawMeasureOverlay(ctx, st){
    let maxX = 800, maxY = 600;
    st.layout.forEach(el => {
      maxX = Math.max(maxX, el.x + el.w);
      maxY = Math.max(maxY, el.y + el.h);
    });
    maxX = Math.ceil(maxX / 100) * 100;
    maxY = Math.ceil(maxY / 100) * 100;
    for(let gx = 0; gx <= maxX; gx += 10){
      ctx.strokeStyle = (gx % 100 === 0) ? 'rgba(255,255,255,0.20)'
                       : (gx % 50 === 0)  ? 'rgba(255,255,255,0.10)'
                       : 'rgba(255,255,255,0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, maxY);
      ctx.stroke();
    }
    for(let gy = 0; gy <= maxY; gy += 10){
      ctx.strokeStyle = (gy % 100 === 0) ? 'rgba(255,255,255,0.20)'
                       : (gy % 50 === 0)  ? 'rgba(255,255,255,0.10)'
                       : 'rgba(255,255,255,0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(maxX, gy);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,177,43,0.55)';
    ctx.font = "11px 'Nunito', sans-serif";
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for(let gx = 100; gx < maxX; gx += 100) ctx.fillText(String(gx), gx + 2, 2);
    for(let gy = 100; gy < maxY; gy += 100) ctx.fillText(String(gy), 2, gy + 2);
    // Crosshair at the pointer
    const h = st.hover;
    if(h){
      ctx.strokeStyle = 'rgba(255,177,43,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(h.x, 0);
      ctx.lineTo(h.x, maxY);
      ctx.moveTo(0, h.y);
      ctx.lineTo(maxX, h.y);
      ctx.stroke();
    }
    // Markers + distance readout
    const m = st.measure;
    const pt = (p, label) => {
      ctx.fillStyle = 'rgba(255,177,43,0.9)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#14181e';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#14181e';
      ctx.font = "12px 'Nunito', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, p.x, p.y + 0.5);
    };
    if(m.p1) pt(m.p1, 'A');
    if(m.p2) pt(m.p2, 'B');
    if(m.p1 && m.p2){
      const dx = Math.round(m.p2.x - m.p1.x);
      const dy = Math.round(m.p2.y - m.p1.y);
      ctx.strokeStyle = 'rgba(255,177,43,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(m.p1.x, m.p1.y);
      ctx.lineTo(m.p2.x, m.p2.y);
      ctx.stroke();
      const mx = (m.p1.x + m.p2.x) / 2 + 12;
      const my = (m.p1.y + m.p2.y) / 2 - 12;
      ctx.font = "14px 'Lilita One', sans-serif";
      const line1 = 'DX ' + dx + ' px';
      const line2 = 'DY ' + dy + ' px';
      const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 16;
      ctx.fillStyle = 'rgba(14,17,22,0.88)';
      ctx.strokeStyle = 'rgba(255,177,43,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      this._clanUIRoundRect(ctx, mx, my - 26, w, 44, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffb12b';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(line1, mx + 8, my - 22);
      ctx.fillText(line2, mx + 8, my - 4);
    }
  },

  /* Measure-mode status bar (drawn in device pixels) */
  _clanDrawMeasureBar(ctx, st){
    const W = st.W, H = st.H;
    const m = st.measure;
    ctx.fillStyle = 'rgba(14,17,22,0.92)';
    ctx.fillRect(0, H - 52, W, 44);
    ctx.fillStyle = 'rgba(255,177,43,0.55)';
    ctx.fillRect(0, H - 52, W, 2);
    const parts = ['MEASURE MODE — M off · Esc clear'];
    if(m.p1) parts.push('A (' + m.p1.x + ',' + m.p1.y + ')');
    if(m.p2){
      parts.push('B (' + m.p2.x + ',' + m.p2.y + ')');
      parts.push('DX ' + Math.round(m.p2.x - m.p1.x) + ' px');
      parts.push('DY ' + Math.round(m.p2.y - m.p1.y) + ' px');
    }
    ctx.font = "16px 'Lilita One', sans-serif";
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffb12b';
    ctx.fillText(parts.join('   |   '), 16, H - 30);
    // Hovered element info + cursor coords
    let info = 'cursor: --, --';
    if(st.hover){
      info = 'cursor: ' + Math.round(st.hover.x) + ',' + Math.round(st.hover.y);
      for(let i = st.layout.length - 1; i >= 0; i--){
        const el = st.layout[i];
        if(st.hover.x >= el.x && st.hover.x <= el.x + el.w && st.hover.y >= el.y && st.hover.y <= el.y + el.h){
          info += '   element: ' + el.type + ' x:' + Math.round(el.x) + ' y:' + Math.round(el.y) + ' w:' + Math.round(el.w) + ' h:' + Math.round(el.h);
          break;
        }
      }
    }
    ctx.font = "13px 'Nunito', sans-serif";
    ctx.fillStyle = '#e8ecf1';
    ctx.fillText(info, 16, H - 12);
  },

  _clanUIHit(e, skipEl){
    const st = this._clanUIState;
    if(!st) return null;
    const r = st.canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const s = this._clanUIScale();
    const lx = (x - s.ox) / s.scale;
    const ly = (y - s.oy) / s.scale;
    for(let i = st.layout.length - 1; i >= 0; i--){
      const el = st.layout[i];
      if(el === skipEl) continue;
      if(lx >= el.x && lx <= el.x + el.w && ly >= el.y && ly <= el.y + el.h) return el;
    }
    return null;
  },

  _clanUIClick(e){
    const st = this._clanUIState;
    if(st && st.measure && st.measure.on){
      const h = st.hover;
      if(!h) return;
      const pt = { x: Math.round(h.x), y: Math.round(h.y) };
      if(!st.measure.p1) st.measure.p1 = pt;
      else if(!st.measure.p2) st.measure.p2 = pt;
      else { st.measure.p1 = pt; st.measure.p2 = null; }
      return;
    }
    // Images (PNG buttons, backgrounds) are drawn on top but only the
    // chat-send button is interactive: clicks on decorative/background PNGs
    // must fall through to the real element underneath
    let el = this._clanUIHit(e);
    while(el && el.type === 'image'){
      const r = st.canvas.getBoundingClientRect();
      const s = this._clanUIScale();
      const lx = (e.clientX - r.left - s.ox) / s.scale;
      const ly = (e.clientY - r.top - s.oy) / s.scale;
      const send = st.layout.find(x => x.type === 'chat-send');
      if(send && lx >= send.x && lx <= send.x + send.w && ly >= send.y && ly <= send.y + send.h){
        this._sendChatMessage();
        const inp = document.getElementById('clan-canvas-input');
        if(inp){ inp.value = ''; st.draft = ''; }
        return;
      }
      el = this._clanUIHit(e, el);
    }
    if(!el) return;
    if(el.type === 'sort-buttons'){
      const s = this._clanUIScale();
      const r = st.canvas.getBoundingClientRect();
      const lx = (e.clientX - r.left - s.ox) / s.scale;
      const btnPad = 20, bh = (el.fontSize || 14) + 10;
      const btnW = (Math.max(el.w, btnPad + 2) - btnPad) / 2;
      st.sortBy = (lx < el.x + 10 + btnW) ? 'name' : 'xp';
      if(Audio && Audio.click) Audio.click();
    } else if(el.type === 'member'){
      const s = this._clanUIScale();
      const r = st.canvas.getBoundingClientRect();
      const lx = (e.clientX - r.left - s.ox) / s.scale;
      const ly = (e.clientY - r.top - s.oy) / s.scale;
      // Open action pills take priority over the row click
      if(st.memberActions && st.memberPills && st.memberPills.length){
        for(const p of st.memberPills){
          if(lx >= p.x && lx <= p.x + p.w && ly >= p.y && ly <= p.y + p.h){
            this._clanMemberAction(p.name, p.act);
            st.memberActions = null;
            st.memberPills = null;
            return;
          }
        }
      }
      const clan2 = this._clanData || { members: [] };
      const me2 = this.settings.playerName || 'Player';
      const fs2 = el.fontSize || 14;
      const idx = Math.floor((ly - (el.y + 15)) / (fs2 + 16));
      if(idx >= 0 && idx < (clan2.members || []).length){
        const it = clan2.members[idx];
        const myRank2 = this._getPlayerRank();
        const can = (myRank2 === 'owner' || myRank2 === 'admin') &&
          it.name !== me2 && it.rank !== 'owner' && (myRank2 === 'owner' || it.rank !== 'admin');
        st.memberActions = (st.memberActions === it.name) ? null : (can ? it.name : null);
      } else {
        st.memberActions = null;
      }
    } else if(el.type === 'chat-input'){
      const inp = document.getElementById('clan-canvas-input');
      if(inp) inp.focus();
    } else if(el.type === 'chat-send'){
      this._sendChatMessage();
      const inp = document.getElementById('clan-canvas-input');
      if(inp){ inp.value = ''; st.draft = ''; }
    }
  },

  /* ==========================================================================
     THE SEARCH LOCK

     Shown when the player tries to change mode while a search is running.

     The lock is not a punishment and it is not silent. It says three things:
     that you are searching, why the choice is unavailable, and exactly how to
     undo it — because a disabled control with no explanation is the thing that
     makes a menu feel broken. The PLAY button is the cancel, and it is already
     labelled with the running timer, so the exit is the control the player is
     already looking at.
     ========================================================================== */
  _lockModeSelector(silent){
    const cards = document.querySelectorAll('.gm-card');
    const squares = document.querySelectorAll('.gamemode-square');
    for(const el of cards){ el.classList.add('mode-locked'); }
    for(const el of squares){ el.classList.add('mode-locked'); }

    let note = document.getElementById('mode-lock-note');
    if(!note){
      note = document.createElement('div');
      note.id = 'mode-lock-note';
      note.className = 'mode-lock-note';
      note.innerHTML =
        '<span class="mode-lock-icon" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" ' +
          'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
          '<rect x="4" y="10.5" width="16" height="10.5" rx="2.5"/>' +
          '<path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>' +
        '</svg>' +
        '</span>' +
        '<span class="mode-lock-text">' +
          '<b>Searching for players</b>' +
          '<i>The mode is locked until the match is found.</i>' +
        '</span>' +
        '<button class="mode-lock-cancel" id="mode-lock-cancel">Cancel search</button>';
      /* Appended to the mode list itself so it sits inside the panel the player
         just clicked, not floating over a different screen. */
      const host = document.querySelector('.gm-cards') || document.body;
      host.appendChild(note);
      const btn = document.getElementById('mode-lock-cancel');
      if(btn) btn.onclick = ()=>{ try { this._cancelSearch(); } catch(e){} };
    }
    note.classList.remove('hide');
    /* `silent` is the search STARTING, which the timer on the PLAY button
       already says out loud. A toast there would announce a lock nobody has
       tried yet. Refused clicks are the opposite case: the player did something
       and got nothing back, so it has to answer them. */
    if(silent) return;
    try { this.toast('Searching — cancel the search to change mode'); } catch(e){}
    /* Re-shown on every attempt so it re-animates in rather than sitting there
       having already played its entrance while the player was looking at the
       cards and not at it. */
    note.classList.remove('show');
    void note.offsetWidth;
    note.classList.add('show');
  },

  _unlockModeSelector(){
    document.querySelectorAll('.mode-locked').forEach(el => el.classList.remove('mode-locked'));
    const note = document.getElementById('mode-lock-note');
    if(note) note.classList.add('hide');
  },

  _closeTrophyMenu(){
    const pop = document.getElementById('pcard-trophy-pop');
    if(pop) pop.classList.add('hidden');
    /* The two document-level listeners are removed here rather than left to the
       overlay's own teardown. _renderProfileCard re-binds them every time the
       screen is drawn, so a visit that did not remove the previous pair would
       stack another listener per visit and the menu would take several clicks
       to open after a few profile visits. */
    if(this._trophyDismiss){ document.removeEventListener('pointerdown', this._trophyDismiss, true); this._trophyDismiss = null; }
    if(this._trophyEscape){ document.removeEventListener('keydown', this._trophyEscape); this._trophyEscape = null; }
  },

  _selectGamemode(gamemode){
    if(!gamemode) return;

    /* LOCKED WHILE SEARCHING.

       Nothing used to stand between a click here and a mode change, and that is
       a real state bug, not just a UI untidiness. The search closure captured
       its mode in a local `m` when it started; this function rewrites
       `_selectedGamemode` and writes it to localStorage, and navigates back to
       the main menu. So fifteen seconds in, the button and the icon could be
       showing "Capture the Circle" while the queue that is about to hand you a
       roster was opened for Team Deathmatch. The menu would be describing a
       different game from the one you were about to be put into, and there was
       no way to see or undo it.

       Pressing PLAY again cancels the search — the button says so — and that is
       the only exit, which is what makes the lock honest rather than a trap. */
    if(this._queued){
      this._lockModeSelector();
      return;
    }

    /* Refuse a mode that has no card. Anything reaching here from a stale
       selector square or a saved value cannot be started, so it must not become
       the selection -- otherwise PLAY would launch it with no way back. */
    const card = document.querySelector('.gm-card[data-gamemode="' + gamemode + '"]');
    if(!card){ console.warn('[gamemode] not available:', gamemode); this.toast('That mode is not available yet'); return; }
    
    // Store selected gamemode (persisted) and refresh icon + tile highlight
    this._selectedGamemode = gamemode;
    localStorage.setItem('tankparty_gamemode', gamemode);
    this._syncGamemodeIcon();
    document.querySelectorAll('.gamemode-square').forEach(sq =>
      sq.classList.toggle('active', sq.dataset.gamemode === gamemode)
    );
    document.querySelectorAll('.gm-card').forEach(c =>
      c.classList.toggle('selected', c.dataset.gamemode === gamemode)
    );
    
    if(Audio && Audio.click) Audio.click();
    
    // Drop back to the main menu — the PLAY button starts the chosen mode
    this.show('menu-main');
    const names = {'random-battle':'Random Battle', 'team-deathmatch':'Team Deathmatch', 'gladiator':'Gladiator', sandbox:'Sandbox', captureTheCircle:'Capture The Circle', baseDefend:'Base Defend', stealFlag:'Steal the Flag'};
    this.toast((names[gamemode] || gamemode) + ' selected — press PLAY');
  },

  /* ==========================================================================
     MAP VOTE CONTEXT
     Everything the vote screen needs to be multiplayer-aware in one place:
     how many real humans are in this match, which playerId to publish a vote
     under, and where the shared tally lives.

     Solo / bot-filled matches get humans = 1, which is what makes the vote
     screen end the instant a map is picked instead of sitting on a timer.
     ========================================================================== */
  _voteContext(roster){
    const humans = Math.max(1, this._matchHumans || 1);
    const canShare = humans > 1;
    return {
      multiplayer: canShare,
      humans,
      /* With the WebSocket transport the vote is pushed by the server, so a
         playerId is not required for it to be shared -- that was the old
         fetch-based precondition, and it is why two players in a real match
         still each saw "1 vote": the flag never turned on because playerId was
         null by the time the vote screen opened. */
      playerId: (typeof TDMMatchmaker !== 'undefined' && TDMMatchmaker.playerId) || null,
      code: (typeof TDMMatchmaker !== 'undefined' && TDMMatchmaker.lastMatch && TDMMatchmaker.lastMatch.code) || null,
      workerUrl: CONFIG.MATCHMAKING_URL,
      mapVote: (TDMMatchmaker.lastMatch && TDMMatchmaker.lastMatch.mapVote) || null,
      /* WHICH MODE IS VOTING. Some modes are not a map choice at all: Steal the
         Flag's two objectives are authored into Kaukaz and nowhere else, so the
         vote screen offers exactly one arena instead of pretending the player
         has a decision. The filter lives in map-voting.js, keyed on this. */
      mode: this._selectedGamemode || null,
    };
  },

  startSelectedGamemode(){
    /* Read through the validated selection, never straight from storage. These
       two sites are PLAY and the icon sync; both used to re-read localStorage
       directly, which meant a stale disabled mode could still be launched from
       here even after the menu had refused to select it. */
    const RAW = this._selectedGamemode || 'captureTheCircle';

    /* `random-battle` IS NOT A MODE. It is a shortcut that picks one of two real
       ones at the moment the battle is built — and that is now too late, because
       by then the player has already been MATCHED with other people. Each side
       would roll its own dice and one player would load Gladiator while the
       other loaded the Circle, in the same match.

       So the roll happens HERE, once, and the result is what gets queued, voted
       on and started. It also means a player who pressed "Random Battle" lands
       in the same queue as everyone who pressed that mode explicitly, instead
       of sitting in a queue nobody else is ever in.

       The resolved value is written back over the selection so the mode button,
       the icon and the toast all name the thing that is actually about to play.
       Leaving them saying "Random Battle" while the game starts the Circle is
       the menu lying about what you asked for, which is the same class of
       problem as the mode switcher letting you change your mind mid-search. */
    const m = (RAW === 'random-battle')
      ? (Math.random() < 0.5 ? 'gladiator' : 'captureTheCircle')
      : RAW;
    this._selectedGamemode = m;
    if(Audio && Audio.click) Audio.click();

    /* --- Queue for players FIRST, then map voting, then the battle ---
       Capture the Circle used to skip the queue entirely and drop straight
       into map voting, which is why two people pressing PLAY never met: each
       got their own private match. Both multiplayer modes now wait on the
       queue, and it is the queue that decides WHO is in the match. */
    const self = this;
    /* Kept on the Menu so the mode starter can see who the matchmaker actually
       put in this game. Without it the battle spawns a fixed roster of bots and
       the humans the queue just paired are silently dropped. */
    let roster = null;
    /* Clear the PREVIOUS match's leftovers first. These three are read by
       _voteContext and _startModeAfterVote to decide whether this run came
       through the queue. Left set, the next PLAY believes it is resuming a
       match that no longer exists: it skips queueing, hands the battle a stale
       roster, and the vote screen behaves as multiplayer when nobody is there.
       That reads to the player as "multiplayer is broken". */
    this._matchRoster = null;
    this._matchHumans = 1;
    this._votedMap = null;
    this._voteClientWaiting = false;
    const afterQueue = function(){
      self._queued = false;
      self._matchRoster = roster;
      MapVoting.showVote(function(winner){
        try {
          /* THE LOADING SCREEN GOES UP BEFORE ANYTHING ELSE HAPPENS.

             This used to be the worst-looking three seconds in the game. The
             vote overlay hides itself, and what is behind it is the main menu —
             so for the whole of the map load the player was looking at the main
             menu, which reads as "my vote was ignored and I got kicked to the
             menu", followed a few seconds later by being dropped into a
             battlefield they never saw arrive.

             On the client it was worse, because the wait is not the load. A
             client waits for the HOST's map announcement before it starts
             anything, so it sat on the main menu for that entire gap with
             nothing at all on screen to say it was still playing.

             So the screen is raised here, at the exact moment the vote ends, on
             both sides, and it stays up until Game._begin() — the one point
             where the battle is genuinely live. The client gets a different
             line of text because it is genuinely doing something different. */
          if(typeof BootLoading !== 'undefined'){
            if(self._voteClientWaiting){
              BootLoading.show('Waiting for the host to choose a map', 15);
            } else {
              BootLoading.show('Loading ' + (winner && winner.name ? winner.name : 'battlefield'), 25);
            }
          }

          /* WHO PICKS THE MAP.

             The host decides and tells the server; the server tells everyone
             else. A client used to run its own winner-picker over its own copy
             of the tally, and the two sides disagreed -- so the host loaded one
             map and the client loaded another, and each spawned into a world the
             other was not in. That is the "multiplayer is broken" report, and it
             is worse in Capture the Circle (different geometry, different
             spawns) than in TDM.

             So a client does NOT start here. It waits for the host's
             announcement and starts from that. */
          if(self._voteClientWaiting){
            self._startWhenMapKnown(m);
            return;
          }
          self._votedMap = winner;
          try {
            if(typeof Net !== 'undefined' && Net.sendChosenMap) Net.sendChosenMap(winner.id);
          } catch(e){}
          /* The vote is over; the cursors were only ever for the vote. Left
             running they would keep relaying mouse moves for the whole match,
             and the markers would sit on top of the HUD. */
          try { if (window.NetCursors) window.NetCursors.detach(); } catch (e) {}
          self._startModeAfterVote(m);
        } catch(err){
          console.error('Map vote callback error:', err);
          self.toast('Error starting match: ' + (err.message || err));
          try { if(typeof BootLoading !== 'undefined') BootLoading.hide(0); } catch(e){}
        }
      }, self._voteContext(roster));
    };

    /* EVERY MODE BUT SANDBOX GOES THROUGH THE QUEUE.

       Gladiator used to be excluded, and so, more to the point, was
       `random-battle` — which is not a mode at all but a shortcut that picks
       Gladiator or the Circle. So the default entry in the mode list went
       straight to the arena: press PLAY, no timer, no search, no indication
       that matchmaking existed anywhere in the product. That is the report.

       The exclusion was never about the mode being single-player. The server
       keys its queues by an arbitrary mode string and has no allowlist, and
       Gladiator is a ten-tank free-for-all that fills with nine bots precisely
       because nobody else was ever invited to look for players in it. Letting
       it queue costs nothing and gives it a chance at a real opponent.

       SANDBOX STAYS LOCAL, and it is the only mode that should: it is the mode
       you open to build something and try it out, and putting it behind a
       fifteen-second search would be actively hostile.

       The `tdmReady()` half of this condition is the other half of the report:
       if the transport is missing, every mode here silently skipped the queue
       and dropped into a local battle, so "no searching animation" was also
       what a broken socket looked like. It is handled further down, visibly. */
    const isMultiplayer = (m === 'gladiator' || m === 'captureTheCircle' ||
                           m === 'team-deathmatch' || m === 'baseDefend' ||
                           m === 'stealFlag');
    if(!isMultiplayer){ afterQueue(); return; }
    if(!tdmReady()){
      /* SAID OUT LOUD, NOT SILENTLY.

         This branch used to be the other half of "there is no searching
         animation". With the transport missing, every mode skipped the queue
         and dropped straight into a local battle with no message — so a broken
         socket and a working queue looked identical to the player, and the only
         honest description of both was the feature not existing. One line of
         text is the difference between a bug report and a diagnosis. */
      try { this.toast('Matchmaking unavailable — playing locally'); } catch(e){}
      afterQueue();
      return;
    }

    /* THE SEARCHING STATE GOES UP ON THE CLICK, NOT ON THE REPLY.

       _showPlayCountdown() used to be called from inside the queue's success
       handler, i.e. only after the reachability probe AND the joinQueue request
       had both come back. Until then the button sat there as if nothing had been
       pressed — the press animation played and that was all — which is exactly
       the "I press PLAY and it never switches to searching" report. On a slow
       tunnel, or when the socket has to time out first, that gap is seconds of
       a dead-looking button.

       Showing it here means the button visibly becomes SEARCHING with a live
       timer the instant it is pressed. Every exit path already funnels through
       _hidePlayCountdown() — offline fallback, error, cancel, stall watchdog and
       a real match — so nothing can be left stuck in that state. */
    this._showPlayCountdown(afterQueue);

    /* Is anyone actually serving? Probe before queueing, because the queue has
       a 15 second bot-fill timer and failing at the end of it wastes the
       player's time and then drops them into a solo battle with no explanation.
       Offline goes straight to a normal local match for that mode. */
    _tdmServerProbe().then(function(online){
      if(!online){
        self._hidePlayCountdown();
        self.toast('Multiplayer server offline — playing locally');
        self._matchHumans = 1;
        afterQueue();
        return;
      }
      self._startQueue(m, afterQueue, function(r){ roster = r; });
    });
  },

  /* The queue half of startSelectedGamemode, split out so the reachability
     probe above can decide whether to run it at all.

     `roster` and `afterQueue` are passed in rather than closed over: afterQueue
     assigns to the `roster` variable declared in startSelectedGamemode, and a
     closure over a *parameter* of this function would have captured a different
     binding -- so _matchRoster would always have come back null and the mode
     starter would never have seen the roster it was matched with. */
  _startQueue(m, afterQueue, setRoster){
    const self = this;
    TDMMatchmaker.init(CONFIG.MATCHMAKING_URL);
    TDMMatchmaker.onMatchStart = function(matchInfo){
      self._hidePlayCountdown();
      /* Tell the countdown watchdog the match it was waiting for turned up, so
         it stands down instead of firing its stall recovery over the top of a
         match that is arriving normally. See _showPlayCountdown. */
      self._searchGotRoom = true;
      const found = (matchInfo && matchInfo.players) ? matchInfo.players : null;
      setRoster(found);
      /* Remember who we actually got matched with. The map vote screen reads
         this to decide whether anyone is really in the match: if the queue
         filled up with bots there is nobody to wait for, and picking a map
         should drop you straight into the battle. */
      /* `found`, not `roster`: the roster variable lives in
         startSelectedGamemode and is not in scope here, so reading it threw a
         ReferenceError inside this callback. The throw happened before
         afterQueue(), so the map vote never opened at all and the player was
         left staring at a dead "SEARCHING" button. */
      self._matchHumans = (typeof TDMMatchmaker.humanCount === 'function')
        ? TDMMatchmaker.humanCount(found) : 1;
      /* The host owns the simulation and opens the arena; a client waits for
         the host's first snapshot, which is what actually pulls it into the
         battle. Either way afterQueue() runs right now, so the map vote appears
         immediately instead of after a stall. */
      self._voteClientWaiting = !!(matchInfo && matchInfo.mode === 'client');

      /* Start showing the other players' cursors for the vote. A party of
         people choosing a map in separate browser windows otherwise gives no
         sign that anyone else is even there. */
      try { if (window.NetCursors) window.NetCursors.attach(); } catch (e) {}
      /* Stand the game up BEFORE the vote.

         A client that waited until the vote finished sat on an empty world for
         the whole vote -- no map, no tanks -- and then had nothing to show for
         it. Doing it here means the roster is already on the Game by the time
         the mode starter runs, so _rosterHumans() spawns the real players, and
         the client's connecting screen is up while it waits for the host. */
      try {
        if(self.game){
          if(matchInfo && matchInfo.mode === 'host'){
            self.game.startTDMHost(matchInfo.code, found, self._matchHumans);
          } else {
            self.game.startTDMClient(matchInfo.code, found, self._matchHumans);
          }
        }
      } catch(err){
        console.error('Match setup failed:', err);
      }
      afterQueue();
    };
    TDMMatchmaker.joinQueue(
      (this.settings && this.settings.playerName) || 'Player',
      (this.settings && this.settings.selectedTank) || 'coolbuddy',
      (this.settings && this.settings.playerColor) || 0x888888,
      m                                   /* players only ever meet in the same mode */
    ).then(function(res){
      if(res && res.error){
        self._hidePlayCountdown();
        self.toast(res.error);
        return;
      }
      self._queued = true;
      /* Already showing: startSelectedGamemode raises it on the click so the
         button reacts immediately. Only re-arm it if something hid it while the
         queue was still connecting. */
      if(!self._playCountdownInterval) self._showPlayCountdown(afterQueue);
      /* SEARCH FOR 3 SECONDS WHEN NOBODY ELSE IS QUEUED. The server always
         waits its full 15 s window before filling with bots. If the queue held
         only us when we joined and no match has formed after 3 s, leave the
         queue and go straight to the map vote with bots. If another player
         was already waiting, the server's own window decides, so real
         players can still meet. */
      clearTimeout(self._quickSearchTimer);
      self._quickSearchTimer = setTimeout(function(){
        if(!self._queued || self._searchGotRoom) return;
        if((TDMMatchmaker.lastQueueSize || 1) > 1) return;
        TDMMatchmaker.onMatchStart = null;
        try { TDMMatchmaker.leaveQueue(); } catch(e){}
        self._hidePlayCountdown();
        self._matchHumans = 1;
        setRoster(null);
        afterQueue();
      }, QUICK_SEARCH_MS);
    });
  },

  /* CLIENT SIDE OF THE MAP DECISION.

     Waits for the host to announce the map, then starts on exactly that one.
     The timeout is a safety net only: if the announcement never arrives (host
     crashed mid-vote) the player is not left staring at a frozen screen, they
     get the default map and a clear message. */
  _startWhenMapKnown(m){
    const self = this;
    let done = false;
    /* Declared up front because start() clears it, and start() can run BEFORE
       the timer is ever assigned (the retained-map path below). A const
       declared further down would be in its temporal dead zone at that moment
       and clearTimeout() would throw. */
    let to = null;
    const start = function(mapId){
      if(done) return;
      done = true;
      try { if(typeof Net !== 'undefined' && Net.onMap) Net.onMap(null); } catch(e){}
      if(to) clearTimeout(to);
      const map = mapId ? MapVoting.getMapById(mapId) : null;
      if(!map){
        self.toast('Host did not choose a map — using the default');
        /* This used to ask for the id 'default', which was a roster entry with
           glb:null — a placeholder meaning "no real map". It is no longer in the
           roster, so that lookup returned null every time and _votedMap was set
           to null.

           The roster now has exactly four real models, so the honest fallback is
           a real map: the first one. Falling back to a null map means the mode
           loads whatever it defaults to, which may not be one a player voted
           for — and on a client that never saw the vote at all, that is the
           difference between the host's map and a random one. */
        const fallback = MapVoting.getMaps()[0];
        self._votedMap = fallback || null;
      } else {
        self._votedMap = map;
      }
      /* The host has spoken, so the "waiting" line on the loading screen is
         now wrong — this client is about to load the same map the host is. */
      try {
        if(typeof BootLoading !== 'undefined'){
          BootLoading.set('Loading ' + (self._votedMap ? self._votedMap.name : 'battlefield'), 45);
        }
      } catch(e){}
      try { if (window.NetCursors) window.NetCursors.detach(); } catch (e) {}
      try { self._startModeAfterVote(m); }
      catch(err){
        console.error('Start after map announcement failed:', err);
        self.toast('Could not start the battle');
        try { if(typeof BootLoading !== 'undefined') BootLoading.hide(0); } catch(e){}
      }
    };

    /* CHECK BEFORE LISTENING.

       Both vote screens finish on their own lock-in timer, independently, so
       the host's announcement frequently arrives BEFORE this client has got
       round to registering a listener for it. The message is gone, the client
       waits out its 20s timeout and then quietly loads the default map -- which
       is the desync all over again, and it looks random because it depends on
       which side's timer happened to win.

       Net.chosenMap is the retained value of that announcement, so read it
       first and only listen for anything newer. */
    try {
      if(typeof Net !== 'undefined'){
        if(Net.chosenMap){ start(Net.chosenMap); return; }
        if(Net.onMap) Net.onMap(function(mapId){ start(mapId); });
      }
    } catch(e){}

    if(done) return;
    to = setTimeout(function(){ start(null); }, 20000);
  },

  _startModeAfterVote(m){
    /* THE MODE STARTERS DROP THE NETWORK ROLE ON THE FLOOR.

       Every mode starter begins with `this.mode = 'sp'`, and several then call
       _resetArena(), which now clears the per-match network state as well. So
       by the time the arena is built, the game no longer knows it is hosting a
       match: mode is 'sp' rather than 'host', _matchRoster is null again, and
       _update()'s broadcast branch (`if(this.mode==='host')`) never runs. The
       match starts, looks completely normal locally, and is broadcast to nobody.

       That is why two players still could not play each other even once the
       queue worked: the roster was correct at vote time and then erased by the
       mode starter before the first frame.

       The fix is to make the mode starters NETWORK-AWARE rather than to patch
       each call site: _armNetMode() is called immediately before the arena is
       built, and it restores the role and roster that _resetArena just cleared.
       Solo play is untouched, because with no _netCode there is nothing to
       restore. */
    /* THE VOTED MAP HAS TO REACH THE STARTER ON EVERY PATH.

       Game.startTeamDeathmatch() reads `this._votedMap` and clears it, so the
       map has to be handed over in the same tick as the start call -- and it
       was only being handed over on the branch where a roster already existed
       from the queue. Every other TDM start (server offline, queue never
       formed, the vote timer expiring on a local match) called
       startTeamDeathmatch() bare, so _votedMap was null inside it and it fell
       back to GAMEMODES.teamDeathmatch.glbUrl. The player voted, the vote
       screen closed, and TDM played TL_map_ruins.glb -- the same arena, every
       time, for every map on the cards. No error, no toast: a silent default.

       One helper, called immediately before every TDM start, is the fix. It is
       deliberately a no-op when nothing was voted, so a direct TDM start keeps
       the mode's own map. */
    const handOverVotedMap = () => {
      try {
        if(this.game && this._votedMap) this.game.setVotedMap(this._votedMap);
      } catch(e){ console.warn('Could not pass the voted map to TDM:', e); }
    };
    const netArm = () => {
      /* Gate on the GAME's armed match, not on Menu._netCode.

         Menu has no _netCode property at all -- the match code lives on
         Game._armedCode, written by startTDMHost/startTDMClient. So the old
         guard was false on every single call and _armNetMode was never invoked
         at all: the armLog stayed empty and the match came up as plain local
         play. Read the same field _armNetMode itself checks, and let it decide. */
      if(this.game && typeof this.game._armNetMode === 'function'){
        this.game._armNetMode(m);
      }
    };

    if(m === 'random-battle'){
      const modes = ['gladiator', 'captureTheCircle'];
      const picked = modes[Math.floor(Math.random() * modes.length)];
      netArm();
      if(picked === 'captureTheCircle'){
        this._startCaptureCircleSafely();
      } else {
        this._startGladiatorSafely();
      }
      return;
    }
    if(m === 'gladiator'){
      netArm();
      this._startGladiatorSafely();
      return;
    }
    if(m === 'captureTheCircle'){
      netArm();
      this._startCaptureCircleSafely();
      return;
    }
    if(m === 'baseDefend'){
      /* Same shape as the Circle above, and for the same two reasons: netArm()
         restores the host role and roster that _resetArena() cleared inside the
         starter, and the failure path has to leave the player at the menu rather
         than in a half-built arena they cannot escape. */
      netArm();
      this._startBaseDefendSafely();
      return;
    }
    if(m === 'stealFlag'){
      /* The third UNLIMITED-RESPAWN team mode rides the same arm-start-fail
         three-step: arm the network role, start through the guarded helper,
         land at the menu on a throw. The VOTED MAP has to go with it —
         _startStealFlagSafely does that itself — because this mode plays the
         map the vote chose (kaukaz, town, spacestation or prototype) and each of
         them carries its own flags and boundary. */
      netArm();
      this._startStealFlagSafely();
      return;
    }
    if(m === 'team-deathmatch'){
      /* A match that came through the queue has ALREADY been formed by the
         time the map vote finishes. Reaching this point with a roster means we
         were matched, and re-joining the queue would put us into a second,
         different match -- dropping the pair we were just matched with. */
      if(tdmReady() && this._matchRoster){
        /* Team Deathmatch is the ONE multiplayer mode whose starter is not
           routed through the netArm() calls above -- it has its own branch
           because it needs the roster check first. It needs the arm just as
           much: startTeamDeathmatch() sets mode='sp' and calls _resetArena(),
           which is exactly what wiped the host role and the roster. Without
           this line a TDM match runs locally and broadcasts to nobody, while
           Capture the Circle works. */
        netArm();
        const humans = this._matchHumans || 1;
        if(humans <= 1 && this._voteClientWaiting){
          this.toast('Connected! Host is starting the match...');
        }
        try {
          handOverVotedMap();
          if(this.game){
            this.game.setMatchRoster(this._matchRoster);
            this.game.startTeamDeathmatch();
          }
        } catch(err){
          console.error('Start TDM failed:', err);
          try { if(this.game) this.game.leaveToMenu(); } catch(e2){}
          this.toast('Could not start team deathmatch — back to menu');
        }
        return;
      }
      /* NO ROSTER MEANS NO MATCH WAS EVER FORMED, SO START NOW.

         This was a second `TDMMatchmaker.joinQueue()` call. Two things were
         wrong with it, and together they are the "no map loads in TDM" report.

         It re-searched AFTER the player had already voted. When the queue did
         eventually answer, the start went through a path that never handed over
         the winner (see handOverVotedMap), so the mode loaded its own default
         arena and every map on the cards played the same. When the queue did
         NOT answer -- which is the common case, since the first attempt already
         failed -- the vote screen was gone, the search UI came back up and the
         loading screen sat on "Loading <map>" with nothing to show for it.

         A vote that ends with no roster is a solo match. It starts here, on the
         map that won. A player who IS in a queued match never reaches this
         point: that case returns from the roster branch above, and a client
         returns earlier still, from _startWhenMapKnown, once the host has
         announced the map. */
      /* The search chip is still on screen from the PLAY press. It was hidden
         when the queue delivered a match; nothing delivers one here, so it has
         to be taken down or the match starts under a "Searching... 1 in queue"
         banner that has nothing left to search for. */
      this._hidePlayCountdown();
      /* The queue's own "Searching… N in queue" line is a Net status that is only
         replaced by the NEXT status ("Match ABC • 1 human"), which a local start
         never produces. Net._status(null) is how that line is hidden. */
      try { if(typeof Net !== 'undefined' && Net._status) Net._status(null); } catch(e){}
      try {
        handOverVotedMap();
        if(this.game) this.game.startTeamDeathmatch();
      } catch(err){
        console.error('Start Team Deathmatch failed:', err);
        try { if(this.game) this.game.leaveToMenu(); } catch(e2){}
        this.toast('Could not start team deathmatch — back to menu');
      }
      return;
    }
    if(m === 'sandbox'){
      /* Sandbox used to start a local match the instant you pressed PLAY. It is
         now a door: open a room and host up to 14 people, or walk into somebody
         else's room with a code, or play it alone. The alone case is one button
         inside the panel rather than this branch, so both routes end in the
         same place instead of two half-screens. */
      this.show('menu-sandbox');
      return;
    }
    if(m === 'multiplayer'){
      this.show('menu-multiplayer');
      return;
    }
    // Unimplemented modes (platform-king): never let PLAY dead-end —
    // fall back to Gladiator so the button always starts a match.
    this._selectedGamemode = 'gladiator';
    localStorage.setItem('tankparty_gamemode', 'gladiator');
    this._syncGamemodeIcon();
    this.toast((m === 'sandbox' ? 'Sandbox mode' : 'Platform King mode') + ' is coming soon — starting Gladiator!');
    this._startGladiatorSafely();
  },

  _startGladiatorSafely(){
    try {
      if(this.game) this.game.setUseCustomMap(this.hostCfg.useCustomMap);
      if(this.game && this._votedMap) this.game.setVotedMap(this._votedMap);
      if(this.game) this.game.startGladiator();
    } catch(err){
      try { if(this.game) this.game.leaveToMenu(); } catch(e2){ console.error('menu fallback:', e2); }
      this._startFailed(err, 'the match');
    }
  },

  /* ==========================================================================
     WALKING BACK INTO A BATTLE AFTER A RELOAD
     --------------------------------------------------------------------------
     The server held the player's place while their tab was gone, and answered
     the reconnect with the same room, role, seed and roster. All that is left is
     to rebuild the arena on the same map and re-arm the network role, exactly as
     a normal match start does — without going back through the queue or the
     vote, because the match they are rejoining is already running.

     If any of this throws, the session is cleared and the player is left at the
     menu rather than in a half-built arena that cannot be recovered from.
     ========================================================================== */
  _resumeIntoBattle(info){
    const G = this.game;
    if(!G || !info || !info.code){ this.toast('Could not rejoin that match'); return; }

    try{
      /* The map is whatever the match already decided. The server is the
         authority on that, so ask it rather than trusting local state — this is
         the same reasoning that fixed the map desync in the first place. */
      const map = (info.mapId && typeof MapVoting !== 'undefined')
        ? MapVoting.getMapById(info.mapId) : null;

      this._votedMap = map || this._votedMap || null;
      this._matchRoster = info.roster || null;
      this._votedMapId = info.mapId || (map ? map.id : null);
      this._selectedGamemode = this._selectedGamemode || 'captureTheCircle';

      if(typeof Net !== 'undefined'){
        Net.roomCode = info.code;
        Net.role = info.role;
        Net.hostId = info.hostId;
        Net.seed = info.seed;
        Net.roster = info.roster || Net.roster;
      }

      if(map && G.setVotedMap) G.setVotedMap(map);
      if(G.setMatchRoster) G.setMatchRoster(info.roster);

      if(typeof SessionGuard !== 'undefined') SessionGuard.clear();

      /* Same entry point the vote uses once the map is known, so the restored
         battle is armed identically to a fresh one. */
      if(this._startModeAfterVote) this._startModeAfterVote();
      else this._startCaptureCircleSafely();

      this.toast('Back in the battle — match ' + info.code);
    }catch(err){
      console.error('Resume into battle failed:', err);
      if(typeof SessionGuard !== 'undefined') SessionGuard.clear();
      try{ if(G) G.leaveToMenu(); }catch(e){}
      this.toast('Could not rejoin that match — back to menu');
    }
  },

  /* ---- A TANK FELL ASLEEP / WOKE UP --------------------------------------
     The server holds a disconnected player's place for a grace period instead of
     deleting them, so their tank stays in the arena instead of vanishing. That
     has to be told to the game, or the tank just stands there looking frozen.

     Wired from _init() rather than here, because these are assignments and this
     is an object literal — statements cannot sit in a method position. */
  _wirePeerPresence(){
    if(typeof Net === 'undefined') return;
    Net.onPeerSleep = (msg) => {
      try{
        if(this.game && this.game._setTankAsleep) this.game._setTankAsleep(msg.peerId, true);
        this.toast('A player disconnected — their tank is resting');
      }catch(e){}
    };
    Net.onPeerWake = (msg) => {
      try{
        if(this.game && this.game._setTankAsleep) this.game._setTankAsleep(msg.peerId, false);
      }catch(e){}
    };
    /* Walk back into a battle the server was holding for us. */
    Net.onResume = (info) => {
      try{ if(typeof SessionGuard !== 'undefined') SessionGuard.resumeIntoBattle(info); }
      catch(e){}
    };
  },

  /* ONE PLACE FOR "THE BATTLE COULD NOT START".

     Every mode starter has the same catch: log, drop the player at the menu,
     and flash a toast. On a phone that reads as "I pressed PLAY and it put me
     back in the garage" — the toast is already fading, the reason is a console
     line nobody can see, and the button that would fix it is not offered.

     The player now gets CrashGuard's small overlay instead: the reason in one
     short line, RELOAD next to CLOSE. The menu is already restored behind it,
     so closing leaves them exactly where the old code did — just able to act. */
  _startFailed(err, label){
    const why = (err && (err.message || err.name)) ? String(err.message || err.name) : 'unknown error';
    console.error('[start] ' + label + ' failed:', err);
    try {
      if(window.CrashGuard) CrashGuard.show('The battle could not start (' + why + '). Reload to try again.');
      else this.toast('Could not start ' + label + ' — back to menu');
    } catch(e) {}
  },

  _startCaptureCircleSafely(){
    try {
      if(this.game && this._votedMap) this.game.setVotedMap(this._votedMap);
      if(this.game){
        this.game.setMatchRoster(this._matchRoster);
        this.game.startCaptureTheCircle();
      }
    } catch(err){
      /* THE REASON IS NOW VISIBLE IN THE WORLD REPORT, NOT ONLY IN A CONSOLE
         LINE NOBODY IS LOOKING AT.

         This catch has always done the same two things — log, and drop the
         player at the menu — which is why a start failure reads as "it just
         takes me back to the menu" with no way to find out why. Every theory
         about what threw had to be a guess, because the exception stops here.

         The game knows its own state at the moment it failed, and
         _reportWorld() prints exactly the numbers that distinguish the
         candidates: which mode, whether a map was fitted, how big the arena is,
         and where the tank ended up. It is called BEFORE leaveToMenu(), because
         that tears down the very state being asked about.

         Deliberately no retry and no fallback mode. A start that has thrown is
         almost never recoverable by simply trying again, and silently switching
         to a different arena would hide the failure rather than surface it. */
      try { if(this.game && this.game._reportWorld) this.game._reportWorld('start-threw'); }
      catch(e2){ /* the report must never mask the original failure */ }
      try { if(this.game) this.game.leaveToMenu(); } catch(e2){}
      this._startFailed(err, 'capture circle');
    }
  },

  _startBaseDefendSafely(){
    try {
      if(this.game && this._votedMap) this.game.setVotedMap(this._votedMap);
      if(this.game){
        this.game.setMatchRoster(this._matchRoster);
        this.game.startBaseDefend();
      }
    } catch(err){
      try { if(this.game) this.game.leaveToMenu(); } catch(e2){}
      this._startFailed(err, 'base defend');
    }
  },

  /* The mode card's guarded start. Same shape its two siblings use; setVotedMap
     is kept because a voted kaukaz still sizes the boundary through
     _fitWorldToMap even though the flags stay on the mode's own map. */
  _startStealFlagSafely(){
    try {
      if(this.game && this._votedMap) this.game.setVotedMap(this._votedMap);
      if(this.game){
        this.game.setMatchRoster(this._matchRoster);
        this.game.startStealFlag();
      }
    } catch(err){
      try { if(this.game && this.game._reportWorld) this.game._reportWorld('start-threw'); }
      catch(e2){}
      try { if(this.game) this.game.leaveToMenu(); } catch(e2){}
      this._startFailed(err, 'steal the flag');
    }
  },

  /* ==========================================================================
     THE SEARCH BUTTON

     Pressing PLAY turns the word PLAY into a timer that counts UP from 0 and
     keeps going for as long as you are in the queue. There is no cap and no "+"
     suffix: it used to stop at a hardcoded 5 seconds and then sit on "5s+",
     which was both a lie (the queue waits 15) and a dead end that looked broken.

     SIZE MUST NOT CHANGE. `.btn-play` is content-sized — padding 18px 60px and
     no width — so the label's LENGTH is the button's width. "SEARCHING  15s" is
     fourteen characters against PLAY's four, and it visibly stretched the button
     on the main menu. So the label is kept to two or three characters ("0s",
     "12s"), which is no longer than the word it replaces. Nothing but
     textContent is written: no markup, no classes that alter layout, no CSS.

     Clicking it again cancels the search, so you can change your mind. */
  _showPlayCountdown(onDone){
    const btn = document.getElementById('btn-play');
    if(!btn) return;

    /* THE NUMBER LIVES IN ITS OWN SPAN.

       The button now holds two children: the caption (`.btn-play-cap`) and the
       number (`.btn-play-num`). Writing `btn.textContent = '3s'` would replace
       BOTH and delete the caption outright, so every write here goes to the
       number span instead.

       The fallback matters because `_origText` may itself have been captured
       before this markup existed, or on a page where the span is absent — in
       which case textContent is the only way to write the label and the caption
       is simply not there to be destroyed. */
    const num = btn.querySelector('.btn-play-num');
    const setLabel = (s) => { if(num) num.textContent = s; else btn.textContent = s; };

    /* Capture the resting text ONCE. It used to be captured on every search, so
       if a search ever ended without restoring the button, the next search
       captured "SEARCHING" as the original and the button stayed stuck on it for
       the rest of the session, still wired to cancel. That is the "I click PLAY
       and nothing happens" report. */
    if(!btn._queued){
      btn._origText = num ? num.textContent : btn.textContent;
      btn._origOnclick = btn.onclick;
    }
    btn._queued = true;
    btn.classList.remove('searching-wait');
    btn.classList.add('searching');
    btn.onclick = () => { this._cancelSearch(); };

    /* THE MODE PICKER GOES LOCKED THE MOMENT THE SEARCH BEGINS, not when
       somebody tries to click it. Showing the lock on the attempt means the
       player discovers the rule by being refused, which reads as broken; showing
       it on entry means the picker visibly belongs to the search that is
       running. The PLAY button is the cancel and is already showing the timer,
       so the way out is the control they are already looking at. */
    if(typeof this._lockModeSelector === 'function') this._lockModeSelector(true);

    if(this._playCountdownInterval) clearTimeout(this._playCountdownInterval);

    /* THE WAIT IS 15 SECONDS AND THAT IS THE WHOLE PROMISE.

       Bots fill the empty slots when the window expires, so 15s is a maximum,
       not a rough guide — and the button must never count past it. An earlier
       version was told to count "unlimited" and did exactly that: it would keep
       climbing past 15 whenever the queue took a second longer than expected,
       which reads as a game that is stuck searching rather than one that is
       about to start.

       So the count is clamped to the server's own window (botFillDelayMs, which
       is 15000). Past that it HOLDS at the maximum rather than inventing a
       bigger number: if the wait really does overrun, the honest thing is to sit
       at the number that was promised while the match arrives, not to start
       counting into a second, a minute, forever. */
    const M = (typeof TDMMatchmaker !== 'undefined') ? TDMMatchmaker : null;
    const MAX_WAIT = Math.max(1, Math.round(((M && M.queueDelayMs) || 15000) / 1000));

    let secs = 0;
    let elapsed = 0;   /* NOT clamped -- see the step() note below */
    setLabel('0s');

    /* HOW LONG PAST THE WINDOW BEFORE WE ADMIT THE MATCH IS NEVER COMING.

       Six seconds. The window itself is 15, so this is not "the wait is 21
       seconds" -- it is the point at which holding a number the player was told
       is the maximum stops being honest. If the match has not arrived by then
       it is not arriving, and the player deserves to be told that rather than
       left staring at a frozen 15s.

       This exists because clamping the counter at 15 (done for good reason --
       see above) quietly removed the only visible symptom of a broken
       connection. Before the clamp the number kept climbing, so a stalled
       socket was obvious: 23s, 40s, a minute. Clamped at 15, a stalled socket
       is pixel-for-pixel identical to a match that is one second out, which is
       exactly the "counts to 15 and then nothing happens" report. The clamp was
       right and the missing watchdog was the real gap. */
    const GRACE = 6;

    const step = () => {
      if(!this._queued) return;
      /* TWO COUNTERS ON PURPOSE.

         secs is what the player sees and is clamped, so the button can never
         show a number bigger than the promise. elapsed is the raw tick count
         and is NOT clamped, because it is the watchdog's clock.

         The first attempt at this reused secs for both and could therefore never
         fire: a value pinned at 15 can never satisfy "15 + 6", so the recovery
         branch was unreachable code and the button sat on 15s forever -- which
         is the exact bug it was written to fix. Anything measuring an overrun
         must count past the clamp on its own. */
      elapsed += 1;
      secs = Math.min(elapsed, MAX_WAIT);
      setLabel(secs + 's');

      /* Two different failures, and they deserve different words.

         (a) The socket never came up at all: nothing is connected, so there was
             never a queue to be in. Report that plainly.

         (b) The socket is fine but the match still has not formed after the
             window plus grace: the server took our join and then went quiet.
             This is the one that used to hang forever, because the old test
             required BOTH conditions and a live socket satisfies "connected",
             so it could never trip. */
      const stillQueued = !!(M && M._queueing);
      const connected = !!(typeof Net !== 'undefined' && Net.connected);

      /* "DID THE MATCH FOR THIS SEARCH ARRIVE?" -- not "is a room code set?"

         The watchdog used to read Net.roomCode, which is a global that outlives
         any one search. Reconnecting after a battle, or being resumed back into
         one, sets it -- and then the condition below could never be true again,
         so the only thing standing between the player and an infinite wait was
         switched off for exactly as long as the wait was likely to last.

         This is a per-search flag instead: set by onMatchStart, which is the
         only thing that can legitimately claim the match arrived, and read by
         the watchdog that is waiting for it. */
      const gotRoom = !!(typeof Net !== 'undefined' && Net.roomCode) && this._searchGotRoom === true;
      if(this._searchGotRoom) this._searchGotRoom = false;

      if(!gotRoom && !stillQueued && !connected){
        this._recoverFromStalledSearch('Match server unreachable', onDone);
        return;
      }
      if(!gotRoom && elapsed >= MAX_WAIT + GRACE){
        this._recoverFromStalledSearch('Match server stopped responding', onDone);
        return;
      }

      this._playCountdownInterval = setTimeout(step, 1000);
    };
    /* Nothing has arrived for THIS search yet. Deliberately not seeded from
       Net.roomCode -- see above. */
    this._searchGotRoom = false;
    this._playCountdownInterval = setTimeout(step, 1000);
  },

  /* THE PLAYER IS NEVER LEFT ON A DEAD BUTTON.

     A stalled search used to have two outcomes: wait forever, or -- if the
     socket happened to be down -- fall into the old "start a solo battle"
     branch. Both are wrong in the same way: the player pressed PLAY to play
     with people, and the game silently decided otherwise (or made them watch a
     number stop moving).

     So on a stall we say what happened, put the button back the way we found it
     so it is immediately pressable again, and get them into a battle anyway.
     Bots fill the empty slots, exactly as they do when the window expires
     normally, so the game is playable and the player can press PLAY once more
     to retry real matchmaking. A battle with no players in it beats a menu
     they cannot leave. */
  _recoverFromStalledSearch(reason, onDone){
    /* We are definitively not queued any more. afterQueue also clears this on
       the normal path, but relying on the callback means a stubbed or throwing
       onDone leaves the menu believing it is still searching -- the same frozen
       state, one level up. */
    this._queued = false;
    this._hidePlayCountdown();

    /* Get the queue off the server as well as off the button, otherwise the
       player is still sitting in a queue they cannot see, and the next PLAY
       adds a second entry for the same person. */
    try { if(typeof TDMMatchmaker !== 'undefined') TDMMatchmaker.leaveQueue(); } catch(e){}

    this.toast(reason + ' — starting a battle you can play now. Press PLAY to retry online.');

    /* Only fall through to the mode starter if there is somewhere to go. The
       TDM entry point calls this with no onDone because it starts the battle
       from its own onMatchStart handler, so silently doing nothing there is
       correct -- it is already inside a start path. */
    if(onDone){ try { onDone(); } catch(e){ console.warn('stall recovery:', e); } }
  },

  _cancelSearch(){
    this._queued = false;
    try { if(typeof TDMMatchmaker !== 'undefined') TDMMatchmaker.leaveQueue(); } catch(e){}
    this._hidePlayCountdown();
    this.toast('Search cancelled');
  },

  _hidePlayCountdown(){
    const btn = document.getElementById('btn-play');
    /* THE PICKER IS UNLOCKED HERE, NOT AT THE CALL SITE. Every path that ends a
       search goes through this one function — a real match, a cancellation, the
       stall watchdog, and the offline fallback — so unlocking here is the only
       version that cannot leave the cards greyed out with no search running. */
    if(typeof this._unlockModeSelector === 'function') this._unlockModeSelector();
    if(this._playCountdownInterval){
      clearTimeout(this._playCountdownInterval);
      this._playCountdownInterval = null;
    }
    if(btn){
      /* Always clear BOTH classes. `searching-wait` was only removed on a new
         search, so a search that ended while waiting left the button styled as
         if it were still searching. */
      btn.classList.remove('searching');
      btn.classList.remove('searching-wait');
      /* Nothing to restore unless a search actually swapped the handler out.
         leaveToMenu() calls this after every battle; for an offline or local
         match no search ever ran, _origOnclick was never captured, and the
         restore below wrote `null` over PLAY's real handler -- PLAY worked
         once per page load and then did nothing at all. */
      if(!btn._queued) return;
      btn._queued = false;
      /* Restore from the captured resting text, never from whatever the button
         currently says — that is what let "SEARCHING 5s+" become permanent.

         Written through the number span when there is one, for the same reason
         the countdown writes there: textContent would take the caption with it,
         and dropping the caption on every cancel would make it flicker. */
      const num = btn.querySelector('.btn-play-num');
      if(num) num.textContent = btn._origText || 'PLAY';
      else btn.textContent = btn._origText || 'PLAY';
      btn.onclick = btn._origOnclick || null;
    }
  },

  _syncGamemodeIcon(){
    /* Read through the validated selection, never straight from storage. These
       two sites are PLAY and the icon sync; both used to re-read localStorage
       directly, which meant a stale disabled mode could still be launched from
       here even after the menu had refused to select it. */
    const m = this._selectedGamemode || 'captureTheCircle';
    const svgPaths = {
      'random-battle': '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><path d="M16 8h.01"/><path d="M8 8h.01"/><path d="M8 16h.01"/><path d="M16 16h.01"/><path d="M12 12h.01"/>',
      'team-deathmatch': '<path d="m12.5 17-.5-1-.5 1h1z"/><path d="M15 22a1 1 0 0 0 1-1v-1a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20v1a1 1 0 0 0 1 1z"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="12" r="1"/>',
      'sandbox': '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
      'captureTheCircle': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
      /* A keep on a plinth, under a flag — reads as "a thing worth defending"
         at 24px, where the more literal alternatives (a crosshair, a target) all
         collapse into the same circle-and-dot the Circle mode already uses. */
      'baseDefend': '<path d="M3 21h18"/><path d="M5 21V10l7-5 7 5v11"/><path d="M9 21v-6h6v6"/><path d="M12 5V2"/><path d="M12 2.8c1.6.5 3 .4 4.4-.4-.2 1.6.2 3 1.6 4.2-1.6.2-2.8 1-3.6 2.4-.8-1.4-2-2.2-3.6-2.4 1.4-1.2 1.8-2.6 1.6-4.2 1.4.8 2.8.9 4.4.4"/>',
      /* A pair of opposing pennants: two small flags on poles. */
      'stealFlag': '<path d="M12 2v20"/><path d="M12 3h9l-2.5 3.5L21 10h-9z"/><path d="M12 13H4l2-3-2-3h8"/>',
      'gladiator': '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><path d="M16 8h.01"/><path d="M8 8h.01"/><path d="M8 16h.01"/><path d="M16 16h.01"/><path d="M12 12h.01"/>'
    };
    const svgEl = document.getElementById('gamemode-icon');
    if(svgEl && svgPaths[m]){
      svgEl.innerHTML = svgPaths[m];
    }
  },

  _clanUIHover(e){
    const st = this._clanUIState;
    if(!st) return;
    const el = this._clanUIHit(e);
    const interactive = el && (el.type === 'sort-buttons' || el.type === 'chat-input' || el.type === 'chat-send');
    st.canvas.style.cursor = interactive ? 'pointer' : 'default';
    // Track the pointer in LAYOUT units for the measure mode overlay
    const r = st.canvas.getBoundingClientRect();
    const s = this._clanUIScale();
    st.hover = {
      x: (e.clientX - r.left - s.ox) / s.scale,
      y: (e.clientY - r.top - s.oy) / s.scale
    };
  },
};

window.Menu = Menu;