/* ============================================================================
   CRASH GUARD — one small, quiet overlay instead of a wall of text.

   WHAT THIS IS FOR

     The game can stop in three ways a player can actually see:

       1. It never starts. index.html paints "Initializing..." and the boot
          module dies (a stale cached script, a 404, a browser that refused a
          module) — nothing throws anywhere the player can read, the page just
          sits there forever.
       2. It throws while running: an uncaught error, or a promise nobody
          caught. The battle loop is guarded, so most of these surface as "it
          kicked me to the menu" rather than as a visible error.
       3. The GPU takes the 3D context back. The canvas goes black (or, in the
          garage, only emissive-lit textures stay visible) while the DOM keeps
          working.

     Every one of those used to be reported with a wide monospace paragraph
     pinned to the bottom of the screen — unreadable on a phone, impossible to
     dismiss, and it covered the game. This replaces all of it.

   WHAT THE PLAYER GETS

     A blurred view of the game behind a small centred spinner and one short
     line of white, bold, black-outlined text, plus RELOAD and CLOSE. Nothing
     is a permanent brick: the overlay can always be dismissed, and it never
     takes more than the middle of the screen.

   SELF-HEALING FIRST

     A boot that has not finished after BOOT_AUTO_RELOAD_MS is almost always a
     stale cached script, and one reload with a cache-busting query fixes it.
     So the guard reloads ONCE by itself before it ever shows a message. A
     second stall inside the same few minutes means the reload did not help,
     and that is when the overlay appears — with the reload button, so the
     player is never stuck behind a decision the page made for them.

   Plain classic script, loaded BEFORE the boot module in index.html, so a
   module that fails to load at all is still covered.
   ============================================================================ */
(function () {
  'use strict';
  if (window.CrashGuard) return;

  /* MEASURED FROM THE LAST SIGN OF PROGRESS, NOT FROM PAGE LOAD.

     This was a flat 30 seconds from load, and a healthy cold start on this
     machine legitimately passed it: the guard reloaded a page that was still
     assembling the garage and compiling shaders. On a phone that is worse —
     the reload restarts a minute of work and can look like the game "kicking
     itself out". So the clock is reset by any change to the loading bar or the
     status line, which is what progress looks like from outside. Only a boot
     that has genuinely stopped moving reaches the threshold. */
  var BOOT_AUTO_RELOAD_MS = 45000;
  /* Reloading again before this has passed would just loop. */
  var AUTO_RELOAD_COOLDOWN_MS = 180000;
  /* How long the self-repair message stays up before the reload. Long enough
     for the player to see the game doing something about it, short enough not
     to feel like another stall. */
  var HEAL_DELAY_MS = 1400;
  var STORE_KEY = 'mtl_crash_autoreload';

  var el = null, titleEl = null, subEl = null, spinEl = null, styleDone = false;
  var shown = false, sticky = false;
  var healTimer = 0;
  var bootDone = false;
  var bootAt = Date.now();
  var watchdog = 0;
  var lastReason = '';

  function now() { return Date.now(); }

  function injectStyle() {
    if (styleDone) return;
    styleDone = true;
    try {
      var st = document.createElement('style');
      st.id = 'crash-guard-style';
      st.textContent =
        '#crash-overlay{position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;' +
          'background:rgba(9,10,12,.52);' +
          '-webkit-backdrop-filter:blur(16px) saturate(115%);backdrop-filter:blur(16px) saturate(115%);' +
          'font-family:Arial,Helvetica,sans-serif;-webkit-tap-highlight-color:transparent;touch-action:manipulation}' +
        /* NO OPACITY ANYWHERE. A CSS animation that ends at opacity 1 still
           COMPUTES as 0 while it is not advancing — and a throttled or occluded
           page does not advance animations. The overlay would then be built,
           marked visible, and draw nothing: exactly the "I got no message at
           all" failure it exists to prevent. The entrance is transform-only,
           and the element is fully opaque from its first frame. */
        '#crash-overlay.cg-on{display:flex}' +
        '#crash-overlay .cg-card{display:flex;flex-direction:column;align-items:center;gap:16px;' +
          'padding:24px 22px;max-width:min(88vw,430px);text-align:center;' +
          'animation:cg-pop .16s ease-out both}' +
        '@keyframes cg-pop{from{transform:scale(.965)}to{transform:scale(1)}}' +
        '#crash-overlay .cg-spin{position:relative;width:64px;height:64px;border-radius:50%;' +
          'border:7px solid #0b0c0e;box-shadow:0 0 0 2px #0b0c0e,0 8px 22px rgba(0,0,0,.45);' +
          'animation:cg-spin 1s linear infinite}' +
        '#crash-overlay .cg-spin::before{content:"";position:absolute;inset:-7px;border-radius:50%;' +
          'border:7px solid transparent;border-top-color:#fff;border-right-color:#fff}' +
        '@keyframes cg-spin{to{transform:rotate(360deg)}}' +
        '#crash-overlay .cg-title{font-size:clamp(18px,5.2vw,26px);font-weight:900;letter-spacing:1.2px;line-height:1.15;' +
          'color:#fff;text-shadow:-2px 0 0 #000,2px 0 0 #000,0 -2px 0 #000,0 2px 0 #000,' +
          '-2px -2px 0 #000,2px -2px 0 #000,-2px 2px 0 #000,2px 2px 0 #000,0 4px 10px rgba(0,0,0,.55)}' +
        '#crash-overlay .cg-sub{font-size:14px;font-weight:700;line-height:1.5;color:#fff;max-width:340px;' +
          'text-shadow:-1px 0 0 #000,1px 0 0 #000,0 -1px 0 #000,0 1px 0 #000,-1px -1px 0 #000,1px 1px 0 #000}' +
        '#crash-overlay .cg-row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:2px}' +
        '#crash-overlay .cg-btn{appearance:none;cursor:pointer;font:900 14px/1 Arial,Helvetica,sans-serif;letter-spacing:.6px;' +
          'padding:12px 20px;border-radius:12px;border:3px solid #0b0c0e;background:#fff;color:#0b0c0e;' +
          'box-shadow:0 4px 0 #0b0c0e;transition:transform .08s ease,box-shadow .08s ease}' +
        '#crash-overlay .cg-btn:active{transform:translateY(3px);box-shadow:0 1px 0 #0b0c0e}' +
        '#crash-overlay .cg-btn.cg-ghost{background:rgba(255,255,255,.86)}' +
        '@media (prefers-reduced-motion:reduce){#crash-overlay .cg-spin{animation-duration:2.4s}}';
      (document.head || document.documentElement).appendChild(st);
    } catch (e) { /* no style support: the overlay still shows, just plainer */ }
  }

  function build() {
    if (el) return el;
    injectStyle();
    el = document.createElement('div');
    el.id = 'crash-overlay';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-live', 'assertive');

    var card = document.createElement('div');
    card.className = 'cg-card';

    spinEl = document.createElement('div');
    spinEl.className = 'cg-spin';
    spinEl.setAttribute('aria-hidden', 'true');

    titleEl = document.createElement('div');
    titleEl.className = 'cg-title';
    titleEl.textContent = 'SOMETHING WENT WRONG';

    subEl = document.createElement('div');
    subEl.className = 'cg-sub';

    var row = document.createElement('div');
    row.className = 'cg-row';

    var reload = document.createElement('button');
    reload.className = 'cg-btn';
    reload.type = 'button';
    reload.textContent = 'RELOAD';
    reload.onclick = function (e) { e.stopPropagation(); reloadFresh(); };

    var close = document.createElement('button');
    close.className = 'cg-btn cg-ghost';
    close.type = 'button';
    close.textContent = 'CLOSE';
    close.onclick = function (e) { e.stopPropagation(); hide(); };

    row.appendChild(reload);
    row.appendChild(close);
    card.appendChild(spinEl);
    card.appendChild(titleEl);
    card.appendChild(subEl);
    card.appendChild(row);
    el.appendChild(card);

    /* Tapping the blur closes it too — on a phone the buttons are a thumb away
       and the overlay must never feel like a wall. */
    el.addEventListener('click', function () { if (!sticky) hide(); });

    var add = function () {
      try { (document.body || document.documentElement).appendChild(el); } catch (e) {}
    };
    if (document.body) add();
    else document.addEventListener('DOMContentLoaded', add);

    return el;
  }

  /* One reload with a cache-busting query. The offline pack is NOT touched:
     the query only makes the browser revalidate this document and the scripts
     it names, which is exactly what a stale-cache boot needs. */
  function reloadFresh() {
    try {
      var u = location.href.replace(/[?&]fresh=\d+/, '');
      u += (u.indexOf('?') === -1 ? '?' : '&') + 'fresh=' + now();
      location.replace(u);
    } catch (e) { try { location.reload(); } catch (e2) {} }
  }

  function autoReloadAllowed() {
    try {
      var last = parseInt(sessionStorage.getItem(STORE_KEY) || '0', 10) || 0;
      return !last || (now() - last) > AUTO_RELOAD_COOLDOWN_MS;
    } catch (e) { return false; }
  }

  function markAutoReload() {
    try { sessionStorage.setItem(STORE_KEY, String(now())); } catch (e) {}
  }

  function show(reason, opts) {
    opts = opts || {};
    if (shown) {
      /* A second, later message is usually the more specific one (a real error
         after a generic stall), so it replaces the text rather than queueing. */
      if (reason) setText(reason);
      return;
    }
    shown = true;
    sticky = !!opts.sticky;
    lastReason = reason || '';
    build();
    setText(reason);
    try { el.classList.add('cg-on'); } catch (e) {}
  }

  function setText(reason) {
    if (!subEl) return;
    subEl.textContent = reason ||
      'The game hit a problem it could not get past. Your progress is saved.';
  }

  function hide() {
    if (!el) return;
    shown = false;
    sticky = false;
    try { el.classList.remove('cg-on'); } catch (e) {}
  }

  /* SELF-REPAIR: WAIT A MOMENT, THEN RELOAD ON OUR OWN.

     The owner's report was the sequence "a menu appears saying something went
     wrong, and after it my map does not visually load". That is the worst of
     both worlds: the game admitted it was broken and then let the player carry
     on in the broken state — a battle with no map, a HUD over nothing.

     A game that is broken should not be played. So a failure discovered while
     a battle is running now reloads by itself: it says what it is doing, waits
     just over a second (a reload fired inside a throwing frame can race the
     very state that broke, and the player deserves to see that something is
     happening), and then reloads fresh. SessionGuard's resume puts the player
     back into the match they were in, so "heals itself" means "you are in your
     battle again", not "you are at the menu".

     One repair per cooldown, shared with the boot watchdog: a page that breaks
     again immediately afterwards gets the message with its buttons instead of
     a reload loop. */
  function heal(reason) {
    if (healTimer) return;
    if (!autoReloadAllowed()) {
      show(reason || 'The game hit a problem it could not get past. Reload to continue.');
      return;
    }
    markAutoReload();
    build();
    shown = true;
    sticky = true;
    lastReason = reason || '';
    setText(reason || 'The game hit a problem. Fixing it for you — one moment.');
    try { el.classList.add('cg-on'); } catch (e) {}
    try { console.warn('[crash-guard] self-repair: reloading in ' + HEAL_DELAY_MS + 'ms'); } catch (e) {}
    healTimer = setTimeout(function () {
      healTimer = 0;
      reloadFresh();
    }, HEAL_DELAY_MS);
  }

  /* Is there a battle on screen to save? Only a match is worth interrupting;
     an error in a menu keeps the message it always had. */
  function inBattle() {
    try {
      var G = (window.Menu && Menu.game) || window.Game;
      return !!(G && G.running);
    } catch (e) { return false; }
  }

  /* Called by the game once the menu is genuinely on screen. Stops the stall
     watchdog for this load. */
  function booted() {
    bootDone = true;
    bootAt = now();
    if (watchdog) { clearInterval(watchdog); watchdog = 0; }
    /* A load that DID finish clears the auto-reload cooldown, so a later
       genuine stall is still allowed its one free repair. */
    try { sessionStorage.removeItem(STORE_KEY); } catch (e) {}
    if (shown) hide();
  }

  /* What "still working" looks like from outside: the bar moved, or the status
     line changed. A blocked main thread cannot change either, so a frozen boot
     and a hung one look the same — which is the point. */
  var lastSig = null;
  function progressSig() {
    try {
      var b = document.getElementById('loading-bar');
      var s = document.getElementById('loading-status');
      return (b ? b.style.width : '') + '|' + (s ? s.textContent : '');
    } catch (e) { return ''; }
  }

  function checkBoot() {
    if (bootDone) return;
    var root = document.documentElement;
    var booting = root && root.classList && root.classList.contains('booting');
    if (!booting) { booted(); return; }
    /* A hidden tab is throttled by the browser and is not stuck. */
    if (document.hidden) { bootAt = now(); lastSig = progressSig(); return; }
    var sig = progressSig();
    if (sig !== lastSig) { lastSig = sig; bootAt = now(); return; }
    var stuckFor = now() - bootAt;
    if (stuckFor < BOOT_AUTO_RELOAD_MS) return;
    /* First repair attempt: reload on its own. No message, no decision. */
    if (autoReloadAllowed()) {
      markAutoReload();
      try { console.warn('[crash-guard] boot stalled for ' + Math.round(stuckFor / 1000) + 's — reloading once'); } catch (e) {}
      reloadFresh();
      return;
    }
    show('The game is taking much longer than it should to start. Reload to try again.', { sticky: true });
  }

  /* ---- global failure hooks ------------------------------------------------
     Resource errors (a <script> or <img> that failed) are NOT game crashes:
     they arrive on the element, not on window, and most of them are optional
     art. Only errors with a message are treated as failures. */
  /* ONE STRAY ERROR IS NOT A CRASH.

     The game runs a lot of third-party code (peerjs, nakama, three), and a
     single uncaught error in any of it — a websocket closing, an autoplay
     refusal, a promise from an abandoned navigation — used to be enough to put
     a message over the middle of a battle. That is a nag, not a rescue.

     So the overlay waits for a SECOND failure inside ERROR_WINDOW_MS. A real
     crash is a loop: it throws again on the next frame, the next event, the
     next retry. Two in ten seconds is that; one is noise, and it stays in the
     console where it belongs. */
  var ERROR_WINDOW_MS = 10000;
  var errorCount = 0, firstErrorAt = 0;

  function noteError(what, detail) {
    try { console.warn('[crash-guard] ' + what + ':', detail); } catch (x) {}
    /* While the game is still booting, the stall watchdog is the better
       messenger: it knows whether a reload is the answer. */
    if (!bootDone) return;
    var t = now();
    if (!firstErrorAt || (t - firstErrorAt) > ERROR_WINDOW_MS) {
      firstErrorAt = t;
      errorCount = 0;
    }
    errorCount++;
    if (errorCount < 2) return;
    /* Two failures in ten seconds while a match is running is a broken game, not
       a nag: repair it rather than hand the player a reload button over a dead
       battlefield. Outside a battle the message is the right answer. */
    if (inBattle()) {
      heal('The battle hit an error. Fixing it for you — one moment.');
      return;
    }
    show('The game hit an unexpected error. Reload to continue.');
  }

  window.addEventListener('error', function (e) {
    if (!e || !e.message) return;
    noteError('uncaught', e.message);
  }, true);

  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    /* AbortError is a navigation or a cancelled download, and NotAllowedError
       is the browser refusing autoplay until the player touches the page:
       neither is a failure. */
    if (r && (r.name === 'AbortError' || r.name === 'NotAllowedError')) return;
    noteError('unhandled rejection', r && (r.message || r));
  });

  window.CrashGuard = {
    show: show,
    hide: hide,
    booted: booted,
    heal: heal,
    reload: reloadFresh,
    isShown: function () { return shown; }
  };

  /* Watch the boot flag from the first tick. setTimeout polling rather than an
     interval of a second, because the stall is measured in tens of seconds and
     this must not be the thing that keeps a throttled tab awake. */
  function tick() {
    try { checkBoot(); } catch (e) {}
    if (!bootDone) watchdog = setTimeout(tick, 2000);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { bootAt = now(); tick(); });
  } else {
    tick();
  }
})();
