/* ============================================================
   map-voting.js — Pre-battle map voting overlay.

   WHAT WAS WRONG
   --------------
   Two separate complaints pointed at this one file.

   1) "I pick a map and get dumped back on the main menu, and only
      ~10 seconds later do I actually drop into the battle."

      The overlay ran a fixed countdown that ALWAYS ran to zero.
      Clicking a map card only recorded a vote (`_vote`); it never
      finalized. So picking a map did nothing at all for ten seconds,
      and because the overlay's backdrop is translucent you could see
      the main menu sitting behind it the whole time. That is exactly
      the "moved to main menu" symptom.

      FIX: picking a map ENDS the round. Vote, then finalize, then
      straight into the battle. There is no mandatory wait any more.

   2) "Both tabs are voting and it says 1 vote total, it should say 2."

      `_votes` was a purely local object. Each browser tab counted only
      its own vote, so two players voting on the same map produced two
      independent "1 vote" tallies that never met.

      The server has had a voting endpoint for a while now
      (POST /api/match/vote {playerId, map} -> {votes, tally, winner})
      but nothing ever called it. Now it does: votes are pushed to the
      server, the shared tally is polled back, and every tab renders the
      same numbers. Two players on the same map really do show "2".

   With more than one human in the match the round holds briefly so
   both players can vote and both drop into the SAME map -- one second
   of lock-in, and "all humans have voted" ends it early. Solo, it is
   instant.
   ============================================================ */

const MapVoting = (() => {
  /* =========================================================================
     THE ROSTER.

     As shipped now: Kaukaz, Paperland, Dreamland, Spacestation, Prototype,
     Town, Cargo — and nothing else. (The history below is kept because it
     records which maps were REMOVED and why — none of their files were
     deleted.)

     THE ROSTER WAS FIVE MAPS. It had been ten. Every extra card is another
     model the player might download, and the vote screen only has room to make
     a map legible at a glance. Four read at a glance; ten read as a
     spreadsheet.

     It has grown back past that as maps were designed FOR modes — the roster
     above is what shipped, and the mode filter in _roster() is what keeps a
     card from appearing where it cannot be played.

     WHAT WAS REMOVED, AND WHY IT IS SAFE.

       default      Classic Arena had glb:null — it was never a real map, it was
                    "whatever the mode loads when nothing is chosen". There is
                    now always a real map on the card list.
       oldchool     Gone.  valley    Gone.  kamchatka  Gone.
       kaukaz       Gone.  kaukaz3   Gone.
       paperland    GONE FROM THE VOTE ONLY — THE FILE AND THE MODE STAY.

     PAPERLAND: GONE FROM THE VOTE ONLY — AND THIS IS A REAL REGRESSION, NOT
     THE NONE I FIRST DESCRIBED.

     The earlier note here said removing Paperland "does NOT break Base Defend",
     on the grounds that the mode hardcodes its own map. That was wrong, and it
     is worth writing down why it was wrong, because the mistake was reading
     config.js and stopping there:

         GAMEMODES.baseDefend.glbUrl = 'assets/maps/TL_paperland.glb'   <- the FALLBACK
         Game.startBaseDefend:  if(voted && voted.glb) glbUrl = voted.glb   <- actually used

     The config value is only reached when there is NO voted map. But a vote
     ALWAYS runs before Base Defend starts — Menu._startBaseDefendSafely does
     `game.setVotedMap(this._votedMap)` immediately before `startBaseDefend()`.
     So `_votedMap` is set in practice, and the voted map is what loads. The
     hardcoded URL was a fallback that, in normal play, was never reached.

     CONSEQUENCE. Paperland is the only map in the game that ships `base`
     entities — `bluebase` and `redbase001`. With it out of the roster, NO map
     this mode can be voted onto has one, so every Base Defend round now falls
     back to base-defend.js _resolvePlacements()'s automatic placement. The mode
     still works — bases appear, take damage and can be destroyed — but they are
     guessed positions rather than designed ones, and the HUD honestly labels
     them AUTO-PLACED rather than MAP ENTITY.

     The fix is in Game.startBaseDefend, not here. A vote for Base Defend is a
     vote for an arena; the objectives belong to the map that was designed to
     have them. See the note on that branch.

     THE FILES THEMSELVES ARE NOT DELETED. TL_paperland.glb and every other
     .glb stay in assets/maps: each removed map is one commented-out entry away
     from coming back, and silently deleting a model someone spent days on is
     not something a menu edit should do on its own. Paperland in particular
     must stay — it is the Base Defend map and the only one with real bases.
     ========================================================================= */

  /* THE ROSTER — seven maps, and only these seven.

     Trimmed to what the game is actually built around. Each card now carries a
     real top-down render of the model (assets/maps/previews/<id>.webp, 1600x900
     WebP, 12-40 KB each) instead of a colour gradient, because the vote screen
     is the first thing a player sees of a map and a gradient told them nothing
     about it.

     Nothing else changed: ids, glb paths, scales and world boundaries are the
     numbers the maps were measured at, so saves and the mode filters keep
     working. The models of the maps that left the roster are still in
     assets/maps — they are one entry away from coming back. */
  const MAPS_BASE = [
    {
      id: 'kaukaz',
      name: 'Kaukaz',
      desc: 'Snowbound passes, rock cover and a flag in each base.',
      glb: 'assets/maps/kaukaz.glb',
      scale: 120,
      worldHalf: 470,
      /* Ten authored spawns (5 blue, 5 red) plus flag.002 / flag.003. */
      modes: ['gladiator', 'team-deathmatch', 'stealFlag'],
      preview: 'assets/maps/previews/kaukaz.webp'
    },
    {
      id: 'paperland',
      name: 'Paperland',
      desc: 'Layered paper hills around two bases — Base Defend lives here.',
      glb: 'assets/maps/TL_paperland.glb',
      /* Scale and boundary come from GAMEMODES.baseDefend, which is the only
         other place this map is described (glbScale 130, worldHalf 167). */
      scale: 130,
      worldHalf: 167,
      modes: ['team-deathmatch', 'captureTheCircle', 'baseDefend'],
      preview: 'assets/maps/previews/paperland.webp'
    },
    {
      id: 'dreamland',
      name: 'Dreamland',
      desc: 'Dream forests and lakes — 7 vs 7 with two flags.',
      glb: 'assets/maps/dreamland.glb',
      scale: 96,
      worldHalf: 146,
      modes: ['team-deathmatch', 'captureTheCircle', 'stealFlag'],
      preview: 'assets/maps/previews/dreamland.webp'
    },
    {
      id: 'spacestation',
      name: 'Spacestation',
      desc: 'Steel decks and tight corners arranged around one flag.',
      glb: 'assets/maps/spacestation.glb',
      scale: 109,
      worldHalf: 138,
      modes: ['team-deathmatch', 'stealFlag'],
      preview: 'assets/maps/previews/spacestation.webp'
    },
    {
      id: 'prototype',
      name: 'Prototype',
      desc: 'Bare test-range blockout — 5 vs 5, flags on for Steal the Flag.',
      glb: 'assets/maps/prototype.glb',
      scale: 120,
      worldHalf: 140,
      modes: ['team-deathmatch', 'stealFlag'],
      preview: 'assets/maps/previews/prototype.webp'
    },
    {
      id: 'town',
      name: 'Town',
      desc: 'Sunlit square, alleys and rooftops — a flag at each end.',
      glb: 'assets/maps/town.glb',
      scale: 120,
      worldHalf: 201,
      modes: ['gladiator', 'team-deathmatch', 'stealFlag'],
      preview: 'assets/maps/previews/town.webp'
    },
    {
      id: 'cargo',
      name: 'Cargo',
      desc: 'Container yard — open lanes between stacked containers.',
      glb: 'assets/maps/cargo.glb',
      scale: 120,
      worldHalf: 131,
      modes: ['team-deathmatch', 'captureTheCircle', 'baseDefend'],
      preview: 'assets/maps/previews/cargo.webp'
    }
  ];


  /* The live roster the vote screen renders. Starts as the built-in list and
     grows with dropped-in maps (below) on every refresh. */
  let MAPS = MAPS_BASE.slice();

  /* =======================================================================
     DROP-IN MAPS — a .glb in assets/maps/custom/ shows up on the vote
     screen by itself. No code change.

     HOW: the local server (server/mpserver.js) lists that folder at
     /api/maps/custom on every request, so a file copied in or replaced is
     live on the very next lobby. Anything the file name offers — spaces,
     unicode — is fine; the endpoint ships the URL encoded and static serving
     decodes it. Spawn/markers follow the existing convention the engine
     already parses: nodes named `blue`/`red` (spawn clusters), `flag`.

     SCALE / WALLS. scale defaults to 120 like the rest of the roster and
     worldHalf is left undeclared on purpose: _fitWorldToMap derives the
     boundary from the model's own extents after load, the same path every
     map without a declared boundary already takes. If a particular map
     deserves hand-picked numbers, drop a <samename>.json sidecar next to
     the .glb:

        { "name": "Cold Ridge", "desc": "one-line card blurb",
          "scale": 140, "worldHalf": 460, "preview": "thumb.jpg" }

     On a static host (the pages deploy) /api/maps/custom does not exist —
     the fetch 404s and the game runs the built-in roster exactly as before.
     A silent skip, never an error. */
  const CUSTOM_URL = 'api/maps/custom';
  /* The folder listing is a LOCAL SERVER route (server/mpserver.js, default
     port 18123). Cloudflare Pages has no such endpoint, so calling it there
     logged a 404 in every player's console on every page load -- and so did a
     plain static preview of the tree. Only ask the server that actually has
     the route; everything else keeps the built-in roster. */
  const CUSTOM_LISTING = (typeof location !== 'undefined') && location.port === '18123';
  let _customSig = '';        /* last list we applied — repaint only on change */

  function _referer(){ return 'assets/maps/custom/'; }

  function _customEntries(raw){
    if(!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for(const m of raw){
      try {
        if(!m || typeof m.url !== 'string' || !m.url) continue;
        if(typeof m.id !== 'string' || seen.has(m.id)) continue;
        seen.add(m.id);
        out.push({
          id: m.id,
          name: (typeof m.name === 'string' && m.name.trim())
            ? m.name.trim().slice(0, 40)
            : decodeURIComponent(m.url).replace(/\.glb$/i, '').replace(/[_-]+/g, ' ').trim(),
          desc: (typeof m.desc === 'string' && m.desc.trim())
            ? m.desc.trim().slice(0, 80)
            : 'Custom map — dropped into assets/maps/custom.',
          glb: _referer() + m.url,
          scale: (Number.isFinite(m.scale) && m.scale > 0) ? m.scale : 120,
          worldHalf: (Number.isFinite(m.worldHalf) && m.worldHalf > 0) ? Math.round(m.worldHalf) : undefined,
          preview: (typeof m.preview === 'string' && m.preview) ? _referer() + m.preview : null
        });
      } catch(e){ /* one bad entry never kills the list */ }
    }
    return out;
  }

  /* Re-list the folder and, if the roster actually changed, say so. Called
     from boot and re-called every time a vote screen opens — when a file name
     showed up mid-session it lands on the cards that round. */
  async function refreshCustomMaps(){
    if(!CUSTOM_LISTING) return false;
    let list = null;
    try {
      const r = await fetch(CUSTOM_URL, { cache: 'no-store' });
      if(r.ok){
        const d = await r.json();
        if(d && Array.isArray(d.maps)) list = d.maps;
      }
    } catch(e){ /* static host / server down -> built-in roster, as always */ }
    const entries = _customEntries(list || []);
    const sig = entries.map(m => m.id).join('|');
    if(sig === _customSig) return false;
    _customSig = sig;
    MAPS = MAPS_BASE.concat(entries);
    console.log('[vote] custom maps:', entries.map(m => m.id).join(', ') || '(none)');
    return true;
  }

  /* Listed as soon as the page loads, so the FIRST vote screen already has
     the folder's contents rather than waiting on the call in _show(). */
  const _bootCustom = refreshCustomMaps();

  /* Every round lasts exactly this long, whether you are alone or not, and
     whether or not everyone has voted. It is the single thing that ends the
     round, so nobody is ever locked out of a vote by clicking faster than
     somebody else. */
  const VOTE_DURATION = 15;   /* was 10 -- too little time to read six maps */

  let _overlay = null;
  let _cardsEl = null;
  let _timerEl = null;
  let _labelEl = null;
  let _votes = {};
  let _remoteVotes = {};
  let _myVote = null;
  let _onComplete = null;
  let _finishTimer = null;
  let _pollTimer = null;
  let _totalTimer = null;
  let _finalized = false;
  let _startedAt = 0;
  let _multiplayer = false;
  let _playerId = null;
  let _workerUrl = null;
  /* The match code, which is what the vote endpoint actually keys on. The old
     fetch body only sent playerId, and the server had no /vote route that
     accepted it, so every shared vote silently 404'd. */
  let _matchCode = null;
  /* How many real humans are actually in this match. Drives the lock-in: a
     solo player (or a bot-filled queue) picks a map and goes straight in, two
     or more get a short shared window so both can vote and both land on the
     same map. */
  let _expectedHumans = 1;

  /* Keep the last rendered state so the countdown can be painted from the
     rAF-free interval below without re-rendering the DOM every tick. */
  let _lastLabel = null;

  /* WHICH MAPS A MODE CAN ACTUALLY PLAY.

     This used to be a single pin — Steal the Flag was hard-wired to kaukaz,
     because kaukaz was the only map that shipped a `flag` node per base. That
     stopped being true the moment a second map arrived with flags, and a pin
     cannot express "this map is good for two modes, that one for three".

     So a map may now DECLARE the modes it is built for:

         modes: ['teamDeathmatch', 'stealFlag']

     and the vote screen offers a map when it either declares nothing (the
     original behaviour — everything plays everywhere) or names the mode being
     voted on. A map that declares nothing is never filtered, so no existing
     card changes. A renamed/removed map can never empty the screen either: if
     the filter leaves nothing, the full roster is offered rather than a blank
     vote nobody can complete. */
  let _modeFilter = null;
  let _limitOverride = null;

  /* MODES THAT MAY ONLY RUN ON NAMED MAPS.

     Steal the Flag is the one mode that cannot be improvised: it needs a `flag`
     entity standing where each team's base is. A map without authored flags
     still "works" — the mode auto-places one behind each spawn cluster — but
     that is a rescue path, not a designed objective, and the mode is balanced
     around the flag-to-flag gap.

     So the CTF vote is the maps that ship flags: kaukaz (flag.002 + flag.003,
     one in each base), dreamland (flag + flag.001), spacestation (one central
     `flag`, the other side auto-placed), prototype (FLAG + FLAG.001, one per
     side) and town (`blueflag` + `redflag`, one in each spawn cluster — the
     only map that names its flags after their teams). A map id that is renamed
     simply drops off this list until it is renamed here too.

     Every other mode takes the whole roster, minus any map that has narrowed
     itself with a `modes` array. */
  const MODE_MAPS = {
    stealflag: ['kaukaz', 'dreamland', 'spacestation', 'prototype', 'town'],
  };

  /* MODE IDS ARE SPELLED TWO WAYS IN THIS CODEBASE, so they are compared with
     the punctuation and case stripped. The menu's mode buttons use
     'team-deathmatch' while GAMEMODES keys that same mode 'teamDeathmatch',
     and `opts.mode` is whatever `_selectedGamemode` holds — the MENU spelling.
     A literal indexOf against a def that says 'teamDeathmatch' would therefore
     filter Team Deathmatch's own new maps straight out of its own vote, which
     is a silent empty hand: the map would simply never appear. */
  function _normMode(m){
    return String(m || '').toLowerCase().replace(/[^a-z]/g, '');
  }

  function _roster(){
    if(!_modeFilter) return MAPS;
    const want = _normMode(_modeFilter);
    const allow = MODE_MAPS[want] || null;
    const fits = MAPS.filter(m => {
      if(allow && allow.indexOf(m.id) < 0) return false;
      /* A map that declares its modes only plays those. */
      if(Array.isArray(m.modes) && m.modes.length &&
         !m.modes.some(x => _normMode(x) === want)) return false;
      return true;
    });
    return fits.length ? fits : MAPS;   /* a renamed map must never empty the screen */
  }

  function _init(){
    _overlay = document.getElementById('map-vote-overlay');
    _cardsEl = document.getElementById('mv-cards');
    _timerEl = document.getElementById('mv-timer');
    _labelEl = document.getElementById('mv-votes-label');
  }

  function _renderCards(){
    _cardsEl.innerHTML = '';
    _roster().forEach(map => {
      const card = document.createElement('div');
      card.className = 'mv-card';
      card.dataset.mapId = map.id;

      const preview = document.createElement('div');
      preview.className = 'mv-card-preview';
      if(map.preview){
        preview.style.backgroundImage = 'url(' + map.preview + ')';
      } else {
        preview.style.background = _gradientForMap(map.id);
      }

      const votesEl = document.createElement('div');
      votesEl.className = 'mv-card-votes';
      votesEl.id = 'mv-votes-' + map.id;
      votesEl.textContent = '0';

      const info = document.createElement('div');
      info.className = 'mv-card-info';
      info.innerHTML = '<div class="mv-card-name">' + map.name + '</div><div class="mv-card-desc">' + map.desc + '</div>';

      card.appendChild(preview);
      card.appendChild(votesEl);
      card.appendChild(info);

      card.addEventListener('click', () => _vote(map.id));
      _cardsEl.appendChild(card);
    });
  }

  /* Placeholder art for a map card with no preview image.
     These are gradients only — no map in the roster ships one — and they are
     there so a card is never a flat grey rectangle. Each one is picked to match
     what the map actually looks like, because on a four-card screen the colour
     is most of what tells them apart. */
  function _gradientForMap(id){
    const grads = {
      /* Purple: the dreamlike one, unchanged from before. */
      'dream': 'linear-gradient(135deg, #3a1e5a 0%, #5a2e7a 50%, #4a246a 100%)',
      'dreamland': 'linear-gradient(135deg, #2a4a6a 0%, #4a7aaa 50%, #3a5a8a 100%)',
      /* Green: forest and grass cover. */
      /* Concrete and metal — deliberately desaturated against Core's green, so
         the two 7v7 maps do not read as the same card. */
      /* Cold: snow, with the stone of the church and the village behind it. */
      /* Hill: grass rising into a dry, sunlit crown — distinct from Core's
         deep forest green and from Last Frontier's cold stone. */
      'hill': 'linear-gradient(135deg, #24561f 0%, #4e7a33 45%, #93a05a 100%)',
      /* Shooting range: neutral grey-green field. */
      'shootingrange': 'linear-gradient(135deg, #3a4a3a 0%, #5a6a5a 45%, #7a7a6a 100%)',
      /* Kaukaz: two bases across a contested ridge — a cold purple into an
         amber midtone, so it reads as neither the Circle's blue-green roster nor
         the Hill's grass card and is distinct at a glance from the other six. */
      'kaukaz': 'linear-gradient(135deg, #2a2440 0%, #4a3a6a 45%, #7a5a3a 100%)',
      /* Spacestation: steel hull plates and cold interior lighting — blue-grey
         with a warm strip of corridor light through the middle. */
      'spacestation': 'linear-gradient(135deg, #1c2430 0%, #3c5064 45%, #a08a5a 100%)',
      /* Prototype: bare test-range grey with an unfinished amber warning stripe
         — the map is a blockout, so the card says so. */
      'prototype': 'linear-gradient(135deg, #2a2a28 0%, #55564f 45%, #8a7a3a 100%)',
      /* Town: early-morning light over a stone square — cool sky at the top
         falling into warm sunlit paving, so the card reads as the one daylight
         map rather than as another grey blockout. */
      'town': 'linear-gradient(135deg, #6f9fc4 0%, #b8c6c0 45%, #c9a878 100%)'
    };
    /* Flat grey for a map with no entry reads as "unfinished", which is the
       honest signal if someone adds a map and forgets this table. */
    /* Flat grey only ever covered the KNOWN ids that lack an entry. A custom
       map gets a stable gradient derived from its own id instead, so five
       dropped maps are five distinguishable cards rather than five greys. */
    if(id && id.indexOf('custom-') === 0){
      let h = 0;
      for(let i = 7; i < id.length; i++){ h = (h * 31 + id.charCodeAt(i)) >>> 0; }
      const h1 = h % 360, h2 = (h1 + 45) % 360, h3 = (h1 + 210) % 360;
      return 'linear-gradient(135deg, hsl(' + h1 + ',38%,24%) 0%, hsl(' + h2 + ',42%,40%) 50%, hsl(' + h3 + ',34%,30%) 100%)';
    }
    return grads[id] || 'linear-gradient(135deg, #333, #555)';
  }

  /* Paint (or repaint) the vote list from the current MAPS. The one block
     that clears, seeds and renders — factored out because a custom map that
     lands in the folder between refreshes triggers a second call mid-round. */
  function _paintVoteList(){
    /* A repaint that happens after the player already voted must carry that
       vote forward, or the tally silently loses it. */
    const keep = _myVote;
    _votes = {};
    _roster().forEach(m => _votes[m.id] = 0);
    if(keep) _votes[keep] = 1;
    _renderCards();
    _syncUI();
  }

  function _isMultiplayer(){
    return _multiplayer && !!_workerUrl && !!_playerId;
  }

  /* Push my vote to the server so every tab in this match can see it.

     This goes over the WebSocket now, not fetch(). Polling /api/match/status
     once a second to discover a vote that had already happened was the old
     design; it cost a request per player per second for the whole vote and
     still showed stale numbers for up to a second. The server now pushes the
     tally to everyone in the match the moment it changes (Net.onVote), so the
     numbers on screen are the numbers on the server. */
  function _publishVote(mapId){
    if(!_isMultiplayer()) return;
    try {
      if(typeof Net !== 'undefined' && typeof Net.sendVote === 'function'){
        Net.sendVote(mapId);
        return;
      }
    } catch(e){ /* fall through to the HTTP path below */ }

    /* Fallback for a page without the socket transport. The vote still counts
       locally; it just is not shared. Never let this stop the match starting. */
    try {
      fetch(_workerUrl + '/api/match/vote', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({playerId: _playerId, code: _matchCode, map: mapId}),
      }).then(r => r.json()).then(d => { if(d && d.ok) _applyRemote(d); }).catch(()=>{});
    } catch(e){}
  }

  /* Server-pushed tally. Wires up once, on first show. */
  let _voteHooked = false;
  function _hookNetVotes(){
    if(_voteHooked) return;
    if(typeof Net === 'undefined' || typeof Net.onVotes !== 'function') return;
    _voteHooked = true;
    Net.onVotes((votes) => {
      _applyRemote({ votes: votes });
    });
  }

  function _applyRemote(data){
    if(!data) return;
    if(data.votes && typeof data.votes === 'object') _remoteVotes = data.votes;
    _syncUI();
  }

  /* No polling.

     The server pushes the shared tally to every client in the match whenever a
     vote lands (see _hookNetVotes), so there is nothing to poll for. The old
     1Hz /api/match/status poll existed only because the vote was published over
     fetch and nobody had a push channel -- it cost a request per player per
     second for the whole round and still lagged a second behind.

     The fallback poll is kept for a page with no socket transport, and is
     skipped entirely whenever the push hook is in place. */
  function _startVotePolling(){
    _stopVotePolling();
    if(!_isMultiplayer()) return;
    _hookNetVotes();
    if(_voteHooked) return;          /* push channel is live; nothing to poll */
    _pollTimer = setInterval(async () => {
      if(_finalized || !_isMultiplayer()) return;
      try {
        const resp = await fetch(_workerUrl + '/api/match/status?playerId=' + _playerId);
        const data = await resp.json();
        if(data && data.mapVote) _applyRemote({votes: data.mapVote});
      } catch(e){ /* transient network error; next tick tries again */ }
    }, 1000);
  }

  function _stopVotePolling(){
    if(_pollTimer){ clearInterval(_pollTimer); _pollTimer = null; }
  }

  function _tallyFor(mapId){
    /* One vote for me plus one for every OTHER player the server has heard
       from. My own playerId is counted by _votes, not by the remote map, so
       the two can never double-count. */
    let n = (_votes[mapId] || 0);
    for(const id in _remoteVotes){
      if(id === _playerId) continue;
      if(_remoteVotes[id] === mapId) n++;
    }
    return n;
  }

  function _totalVotes(){
    let t = 0;
    _roster().forEach(m => { t += _tallyFor(m.id); });
    return t;
  }

  function _remoteCount(){
    let n = 0;
    for(const id in _remoteVotes){ if(id !== _playerId) n++; }
    return n;
  }

  function _vote(mapId){
    if(_finalized) return;
    if(_myVote === mapId) return;
    if(_myVote !== null) _votes[_myVote] = Math.max(0, (_votes[_myVote] || 0) - 1);
    _myVote = mapId;
    _votes[mapId] = (_votes[mapId] || 0) + 1;
    _syncUI();
    if(Audio && Audio.click) Audio.click();

    /* Share it, then decide whether we can go now. */
    _publishVote(mapId);
    _maybeFinishEarly();
  }

  /* The vote ALWAYS runs the full VOTE_DURATION.

     It used to cut short the moment every human had voted -- and, when playing
     alone, the instant you touched a card. Both were wrong:

       * a 1-1 tie is common with two players, and whoever had not clicked yet
         was locked out of the round entirely;
       * with two players it ended the round in well under a second, so the
         shared tally was never actually seen -- it flashed past;
       * solo, the whole vote screen appeared and vanished in one frame, which
         reads as the UI glitching.

     Voting early now only records the choice and shows it on the cards. The
     timer is the single thing that ends the round, so every player gets the
     same 10 seconds to see the others' picks before the map is locked. */
  function _maybeFinishEarly(){
    /* Intentionally does not finalize. Kept as a call site so _vote() stays
       readable; the timer in _startTimer() owns the ending of the round. */
  }

  function _syncUI(){
    const totalVotes = _totalVotes();

    _roster().forEach(m => {
      const el = document.getElementById('mv-votes-' + m.id);
      if(el) el.textContent = _tallyFor(m.id);

      const card = _cardsEl.querySelector('[data-map-id="' + m.id + '"]');
      if(card){
        card.classList.toggle('voted', _myVote === m.id);
      }
    });

    if(_labelEl){
      let text;
      if(_roster().length === 1){
        /* One arena: there is nothing to tally, so say what the round is. */
        const only = _roster()[0];
        text = only.name + ' is the only arena this mode is built for';
      } else if(_myVote){
        const chosen = MAPS.find(m => m.id === _myVote);
        text = 'You voted for ' + chosen.name + ' — ' + totalVotes + ' total vote' + (totalVotes !== 1 ? 's' : '');
      } else {
        text = 'Tap a map to vote! ' + totalVotes + ' vote' + (totalVotes !== 1 ? 's' : '');
      }
      if(_isMultiplayer()){
        const others = _remoteCount();
        if(others > 0) text += ' (' + others + ' other player' + (others !== 1 ? 's' : '') + ' voting)';
      }
      /* Only touch the DOM when the text really changed: this runs on every
         vote sync and rewriting identical text still costs a layout pass. */
      if(text !== _lastLabel){
        _labelEl.textContent = text;
        _lastLabel = text;
      }
    }
  }

  /* One timer for the whole round, and it always runs the FULL VOTE_DURATION.

     There used to be two different lengths: a 3s MULTIPLAYER_LOCKIN for a
     multiplayer round and the full 10s for a solo one -- and the displayed
     countdown did not even agree with the limit it was counting down to,
     because the number shown was VOTE_DURATION while the round ended on the
     shorter lock-in. So the timer visibly said 8 while the round ended at 0.6
     seconds.

     Now the limit IS VOTE_DURATION, always, and the number on screen is the
     number that actually ends the round. */
  function _startTimer(){
    _startedAt = Date.now();
    const limit = _limitOverride || VOTE_DURATION;

    const step = () => {
      if(_finalized) return;
      const elapsed = (Date.now() - _startedAt) / 1000;

      const secs = Math.max(0, Math.ceil(limit - elapsed));
      if(_timerEl){
        /* The countdown always counts down to the round's end.

           It used to turn into a tick mark the moment you voted, which hid the
           time actually remaining -- so a player who voted early saw "✓" and
           had no idea whether the round was about to close or had ten seconds
           left. The ring still shows the remaining time either way. */
        _timerEl.textContent = String(secs);
        _timerEl.style.setProperty('--timer-pct', (Math.min(1, (limit - elapsed) / limit) * 100) + '%');
        if(_myVote === null) _timerEl.style.background = '';
      }

      if(elapsed >= limit) _finalize();
    };
    step();
    _totalTimer = setInterval(step, 200);
  }

  function _stopTimers(){
    if(_totalTimer){ clearInterval(_totalTimer); _totalTimer = null; }
    if(_finishTimer){ clearTimeout(_finishTimer); _finishTimer = null; }
    _stopVotePolling();
  }

  /* Highest tally wins. Ties break on the local vote, then at random, so two
     players who picked different maps still agree on one map. */
  function _pickWinner(){
    const roster = _roster();
    if(roster.length === 1) return roster[0].id;
    let bestId = null, best = -1;
    roster.forEach(m => {
      const t = _tallyFor(m.id);
      if(t > best){ best = t; bestId = m.id; }
    });
    if(best <= 0){
      return roster[Math.floor(Math.random() * roster.length)].id;
    }
    const tied = roster.filter(m => _tallyFor(m.id) === best).map(m => m.id);
    if(tied.length === 1) return tied[0];
    if(_myVote && tied.indexOf(_myVote) >= 0) return _myVote;
    return tied[Math.floor(Math.random() * tied.length)];
  }

  function _finalize(){
    if(_finalized) return;
    _finalized = true;
    _stopTimers();

    const winnerId = _pickWinner();
    const winner = MAPS.find(m => m.id === winnerId) || _roster()[0];

    MAPS.forEach(m => {
      const card = _cardsEl.querySelector('[data-map-id="' + m.id + '"]');
      if(!card) return;
      if(m.id === winnerId){
        card.classList.add('winner');
      } else {
        card.style.opacity = '0.3';
        card.style.transform = 'scale(0.95)';
        card.style.pointerEvents = 'none';
      }
    });

    /* Gold, not the old green — the winner card, the label and the ring are all
       gold now, and the wipe that follows is gold too. One accent per screen. */
    if(_labelEl){
      _labelEl.textContent = '⚡ ' + winner.name + ' selected!';
      _labelEl.style.color = '#ffd257';
      _lastLabel = _labelEl.textContent;
    }
    if(_timerEl){
      _timerEl.textContent = '✓';
      _timerEl.style.setProperty('--timer-pct', '100%');
      _timerEl.style.background = '#ffd257';
      _timerEl.style.color = '#1a1208';
    }

    /* A short beat so the winning card is visible, then the wipe covers the
       screen, then straight in.

       The 50ms that used to sit between the hide and the callback is gone: the
       wipe IS that gap now, and it does the job better — during those 50ms the
       main menu was visible through a cut, which is the exact thing the wipe
       exists to stop. The winner card is on screen for 700ms first, so the
       result is still readable before anything moves. */
    _finishTimer = setTimeout(() => {
      _hide(() => {
        const cb = _onComplete;
        _onComplete = null;
        if(cb) cb(winner);
      });
    }, 700);
  }

  /* THE WIPE.
     Two halves of one motion: a gold bar sweeps in from the left to reveal the
     vote screen, and sweeps back out to the left to take it away.

     The reason it is a class on the overlay rather than a CSS transition on
     the overlay itself is that the overlay is toggled with .hidden, which is
     display:none. Nothing can transition out of display:none, so the old
     opacity fade could only ever run on the way IN and never on the way out —
     which is why closing used to feel like a cut. Driving the bar explicitly
     gives both halves.

     _wipeState exists because the animation's own end has to be observed, and
     `animationend` fires for EVERY animation on the element and its children.
     The bar is one element with one animation, but the vote screen behind it
     animates too (the card stagger, the content fade), so filtering by the
     target and the animation name is not optional — without it the first card
     to finish its entrance would dismiss the whole screen. */
  /* These MUST match the animation durations in CSS (.mv-wipe-in / .mv-wipe-out).
     They are the fallback for animationend not firing, so if they drift longer
     than the CSS the panel sits mid-wipe for the difference — which is how the
     bar ended up parked across the screen the first time. Kept here as the
     single place to change when the CSS timing changes; the CSS comment on
     .mv-wipe says the same numbers and why they are what they are.

     IN  0.22s, OUT 0.18s. Deliberately quick: the vote round is ten seconds
     total and a curtain that takes half a second is a tenth of the round spent
     on a transition nobody asked to watch. */
const WIPE_IN_MS = 220;
  const WIPE_OUT_MS = 180;
  let _wipeState = null;          // 'in' | 'out'
  let _hideAfterWipe = null;      // callback queued by an interrupted 'in'

  function _wipeEl(){
    return _overlay ? _overlay.querySelector('.mv-wipe') : null;
  }

  function _wipeIn(){
    const w = _wipeEl();
    if(!w) return;
    /* An 'out' already running means the screen is on its way away; cancel it
       and come back in rather than stacking two animations on one transform. */
    _overlay.classList.remove('mv-wipe-out');
    _overlay.classList.add('mv-wipe-in');
    _wipeState = 'in';

    const done = function(e){
      /* Only this bar's own animation ends the wipe — see _wipeState above. */
      if(e.target !== w || e.animationName !== 'mvWipeIn') return;
      w.removeEventListener('animationend', done);
      /* REMOVE THE CLASS. This is the whole fix, and leaving it on is what
         breaks the screen.

         The animation is declared `both`, so it fills FORWARD from its last
         keyframe once it finishes — and the last keyframe of mvWipeIn is
         translateX(0), i.e. the bar sitting exactly across the screen. Holding
         `mv-wipe-in` therefore parks a full-screen gold panel over the entire
         vote UI for the whole round, with no way to dismiss it.

         Removing the class drops it back to the
         `:not(.mv-wipe-in):not(.mv-wipe-out)` rule, which parks the bar off the
         left edge. The comment here used to say the class "stays so the CSS
         keeps it out of the way", which is backwards: keeping it is precisely
         what puts the bar ON the screen. */
      _overlay.classList.remove('mv-wipe-in');
      _wipeState = null;
      /* A hide that arrived while we were still wiping in. */
      if(_hideAfterWipe){
        const cb = _hideAfterWipe;
        _hideAfterWipe = null;
        _wipeOut(cb);
      }
    };
    w.addEventListener('animationend', done);

    /* The same belt-and-braces the wipe-out has, and for a much worse failure:
       if this one does not fire, the bar is left sitting ACROSS THE SCREEN with
       the vote UI completely unreachable behind it. A backgrounded tab can
       swallow animationend, so "it always fires" is not a safe assumption for
       the one failure that bricks the screen.

       Guarded on _wipeState so it cannot fight the real handler — whichever
       runs first clears the state and the other becomes a no-op. */
    setTimeout(function(){
      if(_wipeState !== 'in') return;
      _overlay.classList.remove('mv-wipe-in');
      _wipeState = null;
      if(_hideAfterWipe){
        const cb = _hideAfterWipe;
        _hideAfterWipe = null;
        _wipeOut(cb);
      }
    }, WIPE_IN_MS + 100);
  }

  function _wipeOut(then){
    const w = _wipeEl();
    if(!w){ if(then) then(); return; }

    /* Ask to leave during the wipe-in: wait for it to finish, then go. Without
       this, opening and closing inside half a second leaves the class in the
       wrong state and the bar is stuck across the screen. */
    if(_wipeState === 'in'){ _hideAfterWipe = then; return; }

    _overlay.classList.remove('mv-wipe-in');
    _overlay.classList.add('mv-wipe-out');
    _wipeState = 'out';

    const done = function(e){
      if(e.target !== w || e.animationName !== 'mvWipeOut') return;
      w.removeEventListener('animationend', done);
      _overlay.classList.remove('mv-wipe-out');
      _wipeState = null;
      if(then) then();
    };
    w.addEventListener('animationend', done);

    /* The belt-and-braces timeout. If the tab is backgrounded mid-animation the
       browser may not deliver animationend at all, and the callback that drops
       the player into the battle MUST run. Firing twice is harmless because
       _finalize already latches and the callback is nulled. */
    setTimeout(function(){
      if(_wipeState !== 'out') return;
      _wipeState = null;
      _overlay.classList.remove('mv-wipe-out');
      if(then) then();
    }, WIPE_OUT_MS + 80);
  }

  function _show(opts){
    _init();
    _votes = {};
    _remoteVotes = {};
    _myVote = null;
    _finalized = false;
    _lastLabel = null;
    _modeFilter = (opts && typeof opts.mode === 'string' && opts.mode) ? opts.mode : null;
    _limitOverride = null;
    _multiplayer = !!(opts && opts.multiplayer);
    _workerUrl = (opts && opts.workerUrl) || null;
    _playerId = (opts && opts.playerId) || null;
    _matchCode = (opts && opts.code) || null;
    _expectedHumans = Math.max(1, (opts && opts.humans) ? opts.humans : 1);

    /* Seed from the match's existing tally so a player who joins a vote late
       still sees what the others have already picked. */
    if(opts && opts.mapVote && typeof opts.mapVote === 'object'){
      _remoteVotes = Object.assign({}, opts.mapVote);
    }

    _paintVoteList();
    refreshCustomMaps().then(changed => { if(changed) _paintVoteList(); });

    const lbl = document.getElementById('mv-votes-label');
    if(lbl) lbl.style.color = '';
    const tmr = document.getElementById('mv-timer');
    if(tmr){
      /* background AND color: the winner state sets both (gold fill, dark
         digit), and clearing only the fill leaves dark-on-gold digits for the
         whole of the next round. */
      tmr.style.background = '';
      tmr.style.color = '';
    }
    _overlay.classList.remove('hidden');
    _wipeIn();

    /* One arena: pre-cast the vote and shorten the beat. Done AFTER the
       overlay is up so the card is visibly voted on rather than simply
       appearing already marked. */
    if(_roster().length === 1){
      _limitOverride = 3;
      const only = _roster()[0];
      _myVote = only.id;
      _votes[only.id] = 1;
      _publishVote(only.id);
      _syncUI();
    }

    _startVotePolling();
    _startTimer();
  }

  /* `then` runs AFTER the bar has covered the screen, so whatever the player is
     about to see is revealed rather than appearing under a half-drawn curtain.
     Callers that pass nothing get the old instant-hide behaviour, which is what
     an abort wants. */
  function _hide(then){
    _stopTimers();
    _remoteVotes = {};
    _playerId = null;
    _workerUrl = null;
    _multiplayer = false;
    _modeFilter = null;
    _limitOverride = null;

    if(!then){ _overlay.classList.add('hidden'); return; }
    _wipeOut(function(){
      _overlay.classList.add('hidden');
      then();
    });
  }

  /* opts.multiplayer / opts.humans / opts.playerId / opts.workerUrl /
     opts.mapVote are all optional, so every existing call site keeps working. */
  function showVote(callback, opts){
    _onComplete = callback;
    _show(opts || {});
  }

  function getMaps(){ return MAPS; }
  function getMapById(id){ return MAPS.find(m => m.id === id); }

  return { showVote, getMaps, getMapById, refreshCustomMaps };
})();
