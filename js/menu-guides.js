/* ============================================================
   menu-guides.js — FIRST-VISIT GUIDES FOR THE SIDE MENUS

   The clan screen has had a briefing since it shipped: the first
   time you open it, a card explains what a clan is, and the
   "How clans work" button brings it back. This file gives the
   other side menus (Store, Collections, Missions, Codes) the same
   deal with one shared overlay, and Workshop/the clan screen keep
   their own guides.

   RULES IT FOLLOWS
     * One screen, three steps, two facts, three chips. Under 20 s
       to read at a beginner's pace, no paragraph longer than a
       line and a half.
     * It opens the FIRST time a menu is entered and never again on
       its own. The flag is written when it OPENS, not when it is
       closed, so quitting halfway through does not put it back on
       every visit; the ? button is always right there.
     * Only what the game actually does. No invented prices, no
       rewards that do not exist.
     * The ? is the same pill the clan screen uses (.clans-help),
       so every menu's way back to its guide looks the same.

   window.MenuGuides.show(id, force)  — open one
   window.MenuGuides.maybeShow(screenId) — first-entry check
   ============================================================ */

window.MenuGuides = (function () {
  'use strict';

  var SEEN_PREFIX = 'mtl_guide_v1_';
  var SCREEN_TO_GUIDE = {
    'menu-store': 'store',
    'menu-collections': 'collections',
    'menu-missions': 'missions',
    'menu-codes': 'codes',
  };

  /* White line icons, inline: the same rule the rest of the UI follows, so a
     guide icon is never a second asset that can go missing from a deploy. */
  var ICONS = {
    coin: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M9.6 10.2c0-1 1.1-1.8 2.4-1.8s2.4.8 2.4 1.8-1.1 1.6-2.4 1.8-2.4.8-2.4 1.8 1.1 1.8 2.4 1.8 2.4-.8 2.4-1.8"/>',
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 3 12V4a1 1 0 0 1 1-1h8a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.6z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
    hold: '<rect x="7" y="2.6" width="10" height="18.8" rx="4.4"/><circle cx="12" cy="11.6" r="2.4"/><path d="M10.8 18.2h2.4"/>',
    box: '<path d="M3 8.2 12 3.5l9 4.7v9.6L12 22.5 3 17.8z"/><path d="M3 8.2 12 13l9-4.8M12 13v9.5"/>',
    clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.2V12l3.2 2"/>',
    tank: '<rect x="3" y="12" width="18" height="6.4" rx="2"/><circle cx="11" cy="10.4" r="3.2"/><path d="M14 9.6l6-2.4"/>',
    wrench: '<path d="M15.2 3.4a4.6 4.6 0 0 0-4.2 6.2L3.6 17v3.4H7l7.4-7.4a4.6 4.6 0 0 0 6.2-4.2l-3 3-2.8-2.8z"/>',
    play: '<path d="M7 4.6 20 12 7 19.4z"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.4"/><path d="M12 2v3.4M12 18.6V22M2 12h3.4M18.6 12H22"/>',
    paint: '<path d="M12 3s6 6.2 6 10a6 6 0 0 1-12 0c0-3.8 6-10 6-10z"/><path d="M9.4 13.6a2.6 2.6 0 0 0 2.6 2.6"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.6 6h.01M4.6 12h.01M4.6 18h.01"/>',
    gift: '<rect x="3.4" y="8.6" width="17.2" height="12.4" rx="2"/><path d="M3.4 13h17.2M12 8.6V21"/><path d="M12 8.6C10.4 8.6 7 8.2 7 5.8a2.2 2.2 0 0 1 4.2-.9zM12 8.6c1.6 0 5-.4 5-2.8a2.2 2.2 0 0 0-4.2-.9z"/>',
    code: '<path d="M8.4 7.4 3.8 12l4.6 4.6M15.6 7.4 20.2 12l-4.6 4.6M13.6 5.4l-3.2 13.2"/>',
    check: '<circle cx="12" cy="12" r="8.4"/><path d="M8.4 12.2l2.4 2.4 4.8-5"/>',
    key: '<circle cx="8" cy="15.4" r="4.2"/><path d="M11 12.4 20 3.4M16.4 7l2.6 2.6M14 9.4l2.6 2.6"/>',
    lock: '<rect x="4.4" y="10.4" width="15.2" height="10.6" rx="2.4"/><path d="M8 10.4V7.6a4 4 0 0 1 8 0v2.8"/>',
    shield: '<path d="M12 2.8 4.6 5.6v6c0 4.6 3.1 8.3 7.4 9.8 4.3-1.5 7.4-5.2 7.4-9.8v-6z"/><path d="m9.2 12 2.1 2.1 3.9-4"/>',
  };

  function icon(name) {
    var d = ICONS[name] || ICONS.check;
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  }

  /* THE CONTENT. Short on purpose: every step is a verb and one sentence. */
  var GUIDES = {
    store: {
      kicker: 'SHOP BRIEFING',
      title: 'THE <em>STORE</em>',
      sub: 'Coins buy cash, gold and boxes. Buys land in Storage or on your account, never loose on this screen.',
      steps: [
        { n: '01', icon: 'coin', title: 'Earn coins', text: 'Battles and missions pay coins. This shop runs on them.' },
        { n: '02', icon: 'tag', title: 'Pick a deal', text: 'Tap a card to see exactly what it gives.' },
        { n: '03', icon: 'hold', title: 'Hold to buy', text: 'Press and keep holding. A single tap cannot spend.' },
      ],
      panels: [
        { icon: 'box', title: 'Boxes', text: 'They open in Storage and hold cash, gold and upgrade points.' },
        { icon: 'clock', title: 'Rotation', text: 'The main shelf changes when its timer runs out.' },
      ],
      chips: ['Hold to buy', 'Boxes to Storage', 'Shelf rotates'],
    },
    collections: {
      kicker: 'GARAGE BRIEFING',
      title: 'YOUR <em>TANKS</em>',
      sub: 'Every tank you own sits on this shelf. Open one to upgrade it, paint it, or send it into the next battle.',
      steps: [
        { n: '01', icon: 'tank', title: 'Browse', text: 'Scroll the shelf. Locked tanks show how to unlock them.' },
        { n: '02', icon: 'wrench', title: 'Open one', text: 'Tap a tank for its own window: stats, upgrades, looks.' },
        { n: '03', icon: 'target', title: 'Select', text: 'SELECT TANK makes it your tank in the next match.' },
      ],
      panels: [
        { icon: 'play', title: 'Upgrade paths', text: 'The UPGRADE button opens that hull\u2019s own research tree.' },
        { icon: 'paint', title: 'Looks', text: 'Paint, sprays and styles are cosmetic — they change nothing in battle.' },
      ],
      chips: ['Tap a tank', 'Per-tank upgrades', 'Select to play'],
    },
    missions: {
      kicker: 'DAILY ORDERS',
      title: 'MISSIONS',
      sub: 'Small goals that fill up while you play. Finish one, claim the reward, and a fresh list arrives tomorrow.',
      steps: [
        { n: '01', icon: 'list', title: 'Check', text: 'Open Missions to see what today asks for.' },
        { n: '02', icon: 'play', title: 'Play', text: 'Battles advance every mission on their own.' },
        { n: '03', icon: 'gift', title: 'Claim', text: 'Collect before the list resets, or the reward is gone.' },
      ],
      panels: [
        { icon: 'coin', title: 'Rewards', text: 'Cash, coins and boxes — paid straight to your account.' },
        { icon: 'clock', title: 'Reset', text: 'A new set of missions replaces the old one each day.' },
      ],
      chips: ['Auto-tracked', 'Claim before reset', 'Daily'],
    },
    codes: {
      kicker: 'ACCESS TERMINAL',
      title: 'REDEEM <em>CODES</em>',
      sub: 'Codes are posted in streams, on Discord and in patch notes. Each one works once, on one account.',
      steps: [
        { n: '01', icon: 'code', title: 'Paste', text: 'Type or paste a code. Upper and lower case both work.' },
        { n: '02', icon: 'check', title: 'Redeem', text: 'Press REDEEM. A wrong code costs you nothing.' },
        { n: '03', icon: 'box', title: 'Find it', text: 'Tanks show up in Collections, boxes in Storage.' },
      ],
      panels: [
        { icon: 'lock', title: 'One use', text: 'A code that has been redeemed cannot be used again.' },
        { icon: 'shield', title: 'Hidden clans', text: 'A clan code joins that clan directly, with no search.' },
      ],
      chips: ['Case-insensitive', 'Single use', 'Rewards to Storage'],
    },
  };

  var el = null;
  var shell = null;

  function markSeen(id) {
    try { localStorage.setItem(SEEN_PREFIX + id, '1'); } catch (e) {}
  }

  function seen(id) {
    try { return localStorage.getItem(SEEN_PREFIX + id) === '1'; } catch (e) { return false; }
  }

  function build(id) {
    var g = GUIDES[id];
    if (!g || !shell) return;
    var html = '<div class="mg-scan" aria-hidden="true"></div>';

    html += '<header class="mg-head">' +
      '<div class="mg-kicker"><i class="mg-live"></i> ' + g.kicker + '</div>' +
      '<h2 class="mg-title" id="mg-title">' + g.title + '</h2>' +
      '<p class="mg-sub">' + g.sub + '</p>' +
    '</header>';

    html += '<ol class="mg-flow">';
    g.steps.forEach(function (s, i) {
      html += '<li class="mg-step" style="--i:' + i + '">' +
        '<span class="mg-step-ico">' + icon(s.icon) + '</span>' +
        '<b>' + s.title + '</b>' +
        '<span>' + s.text + '</span>' +
        '<em>' + s.n + '</em>' +
      '</li>';
    });
    html += '</ol>';

    html += '<div class="mg-panels">';
    g.panels.forEach(function (p, i) {
      html += '<section class="mg-panel" style="--i:' + (i + 3) + '">' +
        '<span class="mg-panel-ico">' + icon(p.icon) + '</span>' +
        '<div><b>' + p.title + '</b><span>' + p.text + '</span></div>' +
      '</section>';
    });
    html += '</div>';

    html += '<div class="mg-chips">';
    g.chips.forEach(function (c) {
      html += '<span class="mg-chip">' + icon('check') + c + '</span>';
    });
    html += '</div>';

    html += '<footer class="mg-foot">' +
      '<button type="button" class="mg-go" id="mg-go">GOT IT</button>' +
      '<span class="mg-hint">Reopen this any time with the <b>?</b> button</span>' +
    '</footer>';

    shell.innerHTML = html;
    var go = shell.querySelector('#mg-go');
    if (go) go.onclick = hide;
  }

  function show(id, force) {
    if (!el) el = document.getElementById('menu-guide');
    if (!el) return;
    if (!GUIDES[id]) return;
    shell = document.getElementById('mg-shell');
    if (!shell) return;
    build(id);
    el.classList.remove('hidden');
    /* Restart the entrance: the shell is reused, so drop the class, force a
       reflow, put it back. Without the reflow the browser keeps the finished
       animation and the card just appears. */
    el.classList.remove('mg-in');
    void el.offsetWidth;
    el.classList.add('mg-in');
    markSeen(id);
    var go = document.getElementById('mg-go');
    if (go) setTimeout(function () { try { go.focus(); } catch (e) {} }, 70);
    try { if (window.Audio && Audio.click) Audio.click(); } catch (e) {}
  }

  function hide() {
    if (!el) el = document.getElementById('menu-guide');
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('mg-in');
  }

  /* Called by menu.js after a screen is shown. A guide for a screen the player
     has never opened appears once, a beat after the screen has laid out (the
     entrance would otherwise fight the menu's own animation). The visibility
     check makes a fast double-navigation safe: if the player already left, the
     guide is not thrown over the screen they are on now. */
  function maybeShow(screenId) {
    var id = SCREEN_TO_GUIDE[screenId];
    if (!id || seen(id)) return;
    setTimeout(function () {
      var scr = document.getElementById(screenId);
      if (!scr || scr.classList.contains('hidden')) return;
      show(id);
    }, 460);
  }

  function wire() {
    el = document.getElementById('menu-guide');
    shell = document.getElementById('mg-shell');
    if (!el) return;

    /* Any [data-guide] button reopens its guide. Delegated, so a menu can be
       re-rendered (Missions replaces its whole card) without losing the hook. */
    document.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-guide]') : null;
      if (!b) return;
      ev.preventDefault();
      show(b.getAttribute('data-guide'), true);
    });

    /* Backdrop click closes, a click inside the card does not. */
    el.addEventListener('click', function (ev) {
      if (ev.target === el) hide();
    });

    /* Escape closes the guide BEFORE the menu behind it reacts, so one press
       never both closes the guide and leaves the menu. */
    document.addEventListener('keydown', function (ev) {
      if (el.classList.contains('hidden')) return;
      if (ev.key === 'Escape' || ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        hide();
      }
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();

  return { show: show, hide: hide, maybeShow: maybeShow, seen: seen, GUIDES: GUIDES };
})();
