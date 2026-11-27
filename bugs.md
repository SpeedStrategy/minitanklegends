# Known bugs — open list

Everything below is **known and still not fixed** in this repository
(`C:\Users\Arijus\OneDrive\Desktop\tanklegends`, branch `main`, checked against
commit `e6c1d98`, 2026-11-27). Only open items are here; the earlier bug history
(fixed, reverted and previously reported open items) is archived in
[`docs/bugs-history.md`](docs/bugs-history.md) with its original numbers.

Severity: **P1** = players hit it now · **P2** = a feature is broken or wrong ·
**P3** = deploy / repo hygiene, no player-visible symptom yet.

| | Count |
|---|---|
| P1 — players hit it now | 4 |
| P2 — broken or wrong behaviour | 9 |
| P3 — deploy / repo hygiene | 11 |
| Known limits (by design, not bugs) | 2 |
| Unverified areas (may hide bugs) | 5 |

---

## P1 — players hit it now

### 1. Returning browsers can run a mix of two builds (stale cache stamps)

**54 of the 87 stamped `js/` + `css/` files** in `index.html` have a `?v=` older
than the file's last commit, so a browser that already cached that URL keeps the
old bytes after a deploy. The page can end up running a half-old build.

Verified by comparing every `?v=` in `index.html` with
`git log -1 --format=%cs -- <file>`:

| File | Stamp | Last changed |
|---|---|---|
| `js/xray.js` | `20261008p` | 2026-11-15 |
| `js/net.js` | `20261025c` | 2026-11-12 |
| `js/base-defend.js` | `20261027e` | 2026-11-26 |
| `js/config.js` | `20261124…` | 2026-11-26 |
| `js/cartoon-fx.js`, `js/world.js`, `js/projectile.js`, `js/bot.js`, `js/input.js`, `js/tank-styles.js`, ~40 more | 2026-11-19…24 | 2026-11-26 |
| `css/results.css`, `css/ui-pro-picker.css`, `css/ui-pro-settings-cartoon.css` | `20261121…` | 2026-11-26 |
| `css/render-live-test.css` | `20261116…` | 2026-11-26 |

Nine files use an epoch-style stamp (`?v=1787330007`, mid-August 2026) that is
not the `YYYYMMDDx` format the rest of the project and
`tools/bump-stamps.mjs` use; six of those are older than their file:
`js/shaders.js`, `js/obj_data.js`, `js/nakama-net.js`, `js/gladiator-map.js`,
`js/clan-default-layout.js`, `js/auth.js`.

**Why it matters:** this repo has already shipped a build where a cached
`config.js` without the trophy fields persisted wins as 0, and an old
`index.html` pointed at a script that no longer existed. A stale stamp is the
same failure mode, quieter.

**Fix:** stamp every game file with one build value on every deploy (or derive
it from `git rev-parse --short HEAD`), and make `bump-stamps --check` fail on any
`?v=` older than the file's last commit. Do not hand-bump only the files a pass
touched.

### 2. Multiplayer rubber-banding: the host still drives other players' tanks

Reported symptom: "connected players cannot drive — their tank teleports back
constantly."

Production still runs the old architecture: each client simulates its own hull,
the host re-simulates the same hull from input that arrives one RTT late, and
`_applyHostState` walks the owner back toward the host's copy. The correction
constants are still live in `js/game.js:273-274` (`CORRECT_DEADZONE = 2.0`,
`CORRECT_RATE = 45`), so the harder you drive, the bigger the fight.

A fix exists only in `dev/js/` (owner-authoritative movement:
`applyOwnerState`, `_combatUpdate`, host relays at 20 Hz), and it has **never
been promoted**. The one attempt to copy it into `js/` broke aiming, turrets,
physics and the Mortar and was reverted (history #45), so `dev/` is not trusted
either.

**Where:** `js/game.js` (`_applyHostState`, input send), `js/tank.js`
(`applyNetSnapshot`), `js/net.js`.
**Needed before closing:** two real devices on `/dev/`, then on a preview
deployment: movement, aiming, Mortar, respawn, and a mid-match reconnect.

### 3. The match update loop swallows exceptions (`FREEZE-GUARD`)

Errors thrown inside the per-frame update are caught and logged at most 5 times
(`[FREEZE-GUARD]`); after that the match simply stops updating: frozen camera,
no shooting, HP stuck. This hid the `endX is not defined` bug for a whole
session (history #64).

Keeping the guard is deliberate, but the failure is silent to the player and
easy to miss in a console nobody opens.

**Where:** `js/game.js` main loop / freeze guard.
**Fix (suggested):** show a small on-screen "battle error" toast with the first
message, and/or report it to the crash guard, so a frozen match is visible
instead of looking like lag.

### 21. Grom has no model: the tank renders as the placeholder box

`js/config.js:1121` gives Grom `model:'grom'`, but the file on disk is
`mini_tank_legends_models/tl_GROM_FIX.glb`. Nothing maps one name to the other —
`Models.load()` builds `CONFIG.MODEL_DIR + name + ext` and `Models.probe()` HEADs
`.glb`, `.gltf`, `.dae` — so all three probes fail and the tank keeps the
procedural cube body.

Verified in a local browser (boot → Ready!):

- network: `HEAD mini_tank_legends_models/grom.glb` 404, `.gltf` 404, `.dae` 404
  (three of the four console 404s on a normal load);
- `Models._available.grom === false`;
- `Models.hasModel('grom') === false`;
- `await Models.load('grom') === null`.

Grom is not a corner case: it is `unlockedTanks` by default
(`js/config.js:1767`) and sits in collection 1 slot 5 (`js/menu.js:4106`), so a
new player meets a cube on the collection path.

`cf-dist/js/config.js` still carries the working pair
`model:'tl_GROM_FIX', modelScale:0.45` while the root has
`model:'grom', modelScale:1.2`, so this looks like a rename that only landed on
the config side. `js/tank.js:3855` also still special-cases
`def.model === 'grom'`, which is why the rename looked complete.

**Fix:** restore `model:'tl_GROM_FIX'` (and the `0.45` scale the file was
measured at), or rename the GLB to `grom.glb` and re-measure `modelScale` — the
1.2 value is 2.7× the scale the mesh actually needs.

---

## P2 — broken or wrong behaviour

### 4. `GET /api/maps/custom` 404s on every page load

`js/map-voting.js:444` sets `CUSTOM_URL = 'api/maps/custom'` and line 499 calls
`refreshCustomMaps()` unconditionally at boot. The endpoint exists only on the
local `server/mpserver.js`; Cloudflare Pages answers 404, so every visit logs a
failed request.

**Fix:** skip the fetch unless the page is served by the local server (e.g.
`location.hostname === '127.0.0.1' || location.port`), or ship a static
`assets/maps/custom/index.json` that Pages can serve.

### 5. Shop editor's default backdrop points at a file that does not exist

`saves/shop.json` has `"backdrop": "assets/shop/background.png"` and
`js/editor123.js:5957` uses the same string as its placeholder, but
`assets/shop/background.png` is not in the repo, so a shop using the default
backdrop requests a missing image.

**Fix:** ship the image, or clear the default so the shop falls back to its
built-in background.

### 6. Two empty `<img src="">` placeholders

`#shop-buy-image` and `#shop-receive-image` in `index.html` have `src=""`. Some
browsers treat that as a relative URL and re-request the page as an image; until
JS fills them they show as broken/hidden images.

**Fix:** use `hidden` with no `src` attribute (or a 1×1 transparent data URI)
and reveal them when the real source is set.

### 7. Ten scripts are loaded by nothing; two features are silently dead

`js/` contains scripts that `index.html` never references:

`bullet-trail-contrail.js`, `flamethrower-effect.js`, `garage-editor.js`,
`items.js`, `loader.js`, `local-reset.js`, `missions-bg.js`, `neon-dash-map.js`,
`shell-trace.js`, `sprite-pool.js`.

Two of them back real features that are therefore dead code behind a guard:

- `js/missions.js:464` (`if(window.MissionsBG) window.MissionsBG.mount(...)`) and
  `js/menu.js:777` call `window.MissionsBG`, but `js/missions-bg.js` is never
  loaded — the mission-briefing particle background never appears.
- `FlamethrowerEffect` is defined in `js/flamethrower-effect.js` and referenced
  by nothing that is loaded; no flame cone uses it.

**Fix:** load the scripts whose features are meant to exist, and delete the rest
(or move them to `archive/`).

### 8. A tank can rarely fall through the map at match start

Reported after the second dev merge and never reproduced reliably: a hull
tunnels through the terrain on spawn; the rescue teleports it back, and the
camera shows black in the meantime.

**Where:** spawn placement + Rapier collider setup (`js/game.js`
`_clampSpawnsToMap`, `js/tank.js` physics body).
**Fix:** spawn 1–2 units above the measured ground and let the tank settle,
and/or make the rescue snap the camera immediately.

### 9. `dev/` is a stale, published alternate game page

`dev/index.html` still stamps `css/style.css?v=20261025m` and
`js/game.js?v=20261027dev`, and its scripts are a different netcode branch
(`applyOwnerState` exists only there). It is served at
`https://tanklg.pages.dev/dev/` (HTTP 200), so anyone can land on an old build
with a "DEV PREVIEW" banner.

It also carries open bug #46 from the history: `dev/js/game.js` `spawnShot()`
references an undeclared variable, so a shot would throw in that tree. The file
parses (`node --check` is clean), so it is a runtime fault, not syntax.

**Fix:** decide whether `/dev/` should exist at all; if yes, rebuild it from
`js/` + a real owner-authority patch and stamp it; if no, stop publishing it.

### 13. Profile statistics reset on every reload (`stats` is not whitelisted)

`loadSettings()` rebuilds the settings object from a 66-key literal, and
**`stats` is not one of the keys**. Everything written there is dropped on the
next load:

- `Menu.bumpStat()` (`js/menu.js:1093`) counts `battles`, `wins` and stamps
  `createdAt`.
- The play-time ticker (`js/game.js:10180`) adds `playSec` every second and
  saves the settings every 60 s.
- The profile card reads exactly those fields back
  (`js/menu.js:1316-1328`).

So every launch shows **0 Battles, 0 Victories, 0s play time**, and the
"Account created" tile reads today's date for guests. This undoes the fix that
was made for the created-date bug in `docs/bugs-history.md` #69.

**Fix:** add `stats` to the `loadSettings` whitelist and to its catch fallback
(the same way `trophyCount` and `winBoxes` were added), or move the counters to
their own storage key.

### 14. P2P host mode can never be switched on

`Menu._renderNetSettings()` (`js/menu.js:3699`) starts with
`const wrap = document.getElementById('net-settings'); if(!wrap) return;` — and
`#net-settings` does not exist in `index.html` and is created nowhere. The
settings screen calls the renderer, it returns immediately, so the On/Off
control documented in its own markup never appears.

Even setting the value by hand would not stick: `p2pHostFastPath` is also
missing from the `loadSettings` whitelist, and the fast path is gated on it
(`js/game.js:7853`), so rooms always use the relay.

**Fix:** add the `#net-settings` container to the network settings section and
whitelist `p2pHostFastPath` — or delete the dead control and the gate.

---

### 22. The store's "New deals in 6h 31m" is never true — the shelf never rotates

The store advertises a rotating shelf and a daily free claim
(`Menu._updateShopTimer`, `shopdata.js:FREE_OFFER`), but the function that does
both is effectively unreachable:

```js
init(){
  this._loadShopFile();
  if(!this._loaded || !this.offers.length){
    this._loadFromFile().catch(() => {}).then(loaded => {
      if(!loaded) this.refreshDaily();   // <-- only on a MISSING shop file
    });
  }
```

`refreshDaily()` is the only code that sets `shop_daykey` and resets
`shop_free_claimed` to `'0'`, and it is also the only caller of
`_pickWeighted()`. Because `saves/shop.json` ships and parses, `_loaded` is
true, so the branch never runs. The only other caller of `refreshDaily()` in
the repo is the shop editor (`js/editor123.js:6249`).

Verified in a local browser after opening the STORE screen: the header said
"New deals in 6h 31m", while

- `SHOP_DATA._loaded === true`, `SHOP_DATA.offers.length === 15` (the static
  file, not a daily pick of 6);
- `localStorage.shop_daykey === null` — `refreshDaily()` has never run in this
  browser;
- `localStorage.shop_free_claimed === null`, so the first "Daily Free 100 cash"
  works once and then `isFreeClaimed()` stays true **for ever**: the reset lives
  in the same unreachable function.

Two symptoms, one cause. Either the curated `saves/shop.json` is the intended
shelf — then delete the timer and the "rotating" copy — or `refreshDaily()` must
be called on load when the day key has changed (and the curated file is only a
fallback).

---

## P3 — deploy / repo hygiene

### 10. Deploy still ships the whole repository root

`wrangler.toml` uses `pages_build_output_dir = "."`, so everything reachable
from the root is public. Verified live (HTTP 200):

`/dev/` (stale game, above), `/cf-dist/` (33 MB duplicate build),
`/MTL_project_TS/` (19 MB second Vite app), `/tools/`, `/scripts/`, `/docs/`,
`/archive/`, `/prototypes/`, `/saves/` (including `shop.json`), plus the local
server/worker code.

That is ~53 MB of extra payload and several alternate entry points, one of them
stale. It also means any file added to the repo is published by default.

**Fix:** point the deploy at a staging directory that contains only the runtime
tree (the old `cf-dist` recipe did this), or add an ignore step to
`tools/build-cloudflare.js` and deploy its output instead of `.`.

### 11. A 703 KB source backup ships and is in the offline pack

`js/game.js.bak.console-applied` (703,714 bytes) is reachable at
`https://tanklg.pages.dev/js/game.js.bak.console-applied`, has a second copy in
`cf-dist/js/`, and is listed in `offline-manifest.json`, so every offline-pack
download fetches it too (manifest: 462 files, 111.5 MB).

**Fix:** delete both copies, add `*.bak*` to the deploy ignore, rebuild the
manifest, and add a manifest check that rejects backup/source-map files.

### 12. Dead asset paths left in comments/examples (cosmetic)

`assets/models/model.gltf` (GLTFLoader example), `sounds/ambient.ogg` /
`sounds/song.ogg` (three.js examples) and `assets/vfx/explosion.mp4`
(`js/video-vfx.js` example — the real clip is
`assets/vfx/TL_vfxexplosion.mp4`) do not exist. Nothing requests them at
runtime; they only mislead the next editor.

**Fix:** point the examples at real files or delete them.

### 15. The performance overlay's transport row is never filled (id typo)

`js/game.js:1125` creates `<div id="perf-row-transport">`, but the updater at
`js/game.js:1272` looks up `getElementById('perfrow-transport')` (missing
hyphen). The row stays empty forever, so the P2P/relay indicator never shows.

**Fix:** `perf-row-transport`.

### 16. Duplicate no-op statement after the ping readout

`js/game.js:1268-1270` is:

```js
 document.getElementById('perf-row-ping').textContent =
   'Ping       ' + pingStr;
   'Ping       ' + pingStr;
```

The third line is an expression statement whose value is thrown away — dead
code left over from the transport row above, and a sign that block was edited
with the wrong brace/indent. It costs nothing at runtime but hides the intent.

**Fix:** delete the stray line.

### 17. Controls and readouts wired to elements that do not exist

These ids are looked up with a null guard, but no element with that id is in
`index.html` or created by any loaded script, so the feature behind them is
silently absent:

| id | Looked up in | What never appears |
|---|---|---|
| `spec-exit` | `js/game.js:9237` | the spectator HUD's exit button (leaving relies on the pause menu) |
| `night-mode-btn` | `js/menu.js:631` | the old night-mode toggle (night mode is still reachable from Settings) |
| `btn-play-sp`, `btn-play-mp` | `js/menu.js:1691` | legacy PLAY handlers from `tank-party.html` |
| `research-xp-total` | `js/research.js:1157` | a header XP total in the Workshop (node cards still show XP) |
| `btn-graphics` | `js/dev-commands.js:231` | a dev-console shortcut button |
| `dev-stage-banner` | `js/game.js:22174` | only a debug-log label on production |

**Fix:** either add the missing elements or delete the dead lookups; the
spectator one is the only one with a player-visible consequence.

### 18. Style/paint ownership mirrors are dropped by the settings whitelist

`js/tank-styles.js:588` and `js/shopdata.js:190` push owned styles into
`s.ownedStyles`; `js/tank-paints.js:197` pushes packs into `s.ownedPaints`. Both
fields are missing from `loadSettings`, so the mirror is lost on every reload.
Ownership survives only because the per-feature keys (`tankparty_styles`,
`tankparty_paints`) are the real stores — but the code comments promise "either
copy counts", and any path that resets one store while trusting the mirror
would lose a purchase.

**Fix:** whitelist `ownedStyles` and `ownedPaints` (and their equipped
companions if they are meant to mirror too), exactly like `ownedSprays`.

### 19. `settings.playerColor` is read but never written or saved

`js/menu.js:7760` uses `this.settings.playerColor || 0x888888`, but no code ever
assigns or saves `playerColor`, and it is not whitelisted — the colour is
always the grey fallback. Either a colour picker was removed without cleaning
this up, or the intent was to mix the tank colour and it never landed.

**Fix:** delete the read, or wire a real setting and whitelist it.

### 23. "Play anyway" on the fullscreen prompt is forgotten on every reload

`Menu._initFullscreen()` sets `this._fsDismissed = false` on every boot, and the
only persistence is that in-memory flag (`js/menu.js:397`). The intent is
clearly to remember the choice — the comment above `dismiss()` describes the
"I dismissed it and it came back" complaint — but that fix only covers resizes
within one page load.

Verified: `#btn-dismiss-fullscreen` ("Play anyway (not recommended)") was
clicked, and the card was back on screen after every reload of the page. For a
player who never wants fullscreen this is a modal on every visit, on top of the
first-run screens.

**Fix:** store the dismissal (`localStorage` key, cleared by "Enter
Fullscreen" succeeding), or drop the prompt once it has been answered.

### 24. The guest screen says progress is lost when the tab closes — it is not

The chooser's guest card reads: "Progress will **not be saved**; it stays on
this device and is gone when you close the tab." The second half is false and
contradicts the first: guest progress lives in `tankparty_settings` /
`tankparty_storage` in `localStorage` and survives reloads, tab closes and
browser restarts (`js/login-gate.js:242-271` writes only `mtl_guest` and
`mtl_choice_made`; nothing clears the save). The same card also offers the
sign-up path that "carries this garage across", which only makes sense because
the garage is still there.

Verified in a local browser: chose Guest, played through the menus, reloaded —
`tankparty_settings` (with cash, unlocks and stats) was still present and the
game opened straight into the menu.

**Fix:** say what is true — progress is saved on this device only, and does not
follow the player to another browser or device.

### 25. `tpUp`/`tpGup` are written by the upgrade tree but never read

`js/upgrade-tree.js:288-289` copies legacy `s.up` / `s.gup` into
`Menu.settings.tpUp` / `tpGup`, but nothing reads those fields and they are not
whitelisted. Since the gear rework the wallet is `tech`, so this is a leftover
migration that silently does nothing.

**Fix:** delete the two lines, or finish the migration and read them where the
old tech balance is expected.

---

## Known limits (by design, not bugs)

- **The Hill is lopsided.** One team's spawn sits near a ramp to the plateau and
  the other's does not, so captures there favour one side. This is map data
  (`assets/maps/TL_the hillfix.glb` spawns), not a code fault.
- **Bots cannot climb the plateau.** Bot nav samples ground height and treats
  steps taller than ~2.5 units as walls, so bots route around The Hill's
  plateau instead of climbing it; a capture zone up there can stall.

---

## Unverified areas (may hide bugs)

These were changed or claimed working but not seen working end-to-end. Treat
them as "probably fine, not proven":

1. **Upgrade screen rework (2026-11-27)** — now rendered once in a local
   browser (735×800): `#tm-research` opens from UPGRADE with 63 `.tp-node`
   cards, the gear chip reads `GEARS 0/25`, CLAIM! is disabled with
   "Need 250 more XP from battles", and `#tr-layout-toggle` flipped
   `horizontal` → `vertical`, re-rendered all 63 cards and persisted
   `tankparty_research_layout`. Still unconfirmed: the 20-gear walk clicked
   through in the UI, class-locked cards on a hull other than coolbuddy, and
   the phone layout.
2. **First-visit guides (2026-11-27)** — now rendered in a local browser for
   Store (3 steps + 3 chips + GOT IT in a `dialog`), Collections ("YOUR
   TANKS"), Missions ("MISSIONS") and Codes ("REDEEM CODES"), each with its
   `mtl_guide_v1_<id>` flag written on open, and the reopen pills
   (`[data-guide]`) re-open the matching guide. The Workshop auto-help appears
   ~1.2 s after the entry wipe. Still unconfirmed: phone layout and the
   white-on-gold store pill's contrast.
3. **Multiplayer** — no end-to-end test since the October rework; needs the
   match server and two devices (also blocks P1 #2).
4. **WebGPU** — verified on one NVIDIA adapter on desktop only; phones, Intel /
   AMD / Apple adapters and frame-time under load are untested. The preview
   pane cannot screenshot a WebGPU canvas.
5. **Full matches in the automated browser** — the browser tab is backgrounded,
   `requestAnimationFrame` is throttled and a match stalls at "Placing spawns".
   Map vote, menus and PLAY were exercised; live battles were played manually
   before the last two passes, not after them.

---

## How this list was produced

- Read the previous `bugs.md` and `docs/error-list.md` (2026-11-26 audit).
- Compared all 87 `?v=` stamps in `index.html` against
  `git log -1 --format=%cs` for each file (54 date-stale, 6 of 9 epoch-stamped
  files stale too).
- Listed `js/*.js` files not referenced by `index.html` (10), searched for
  guards that can never be true (`MissionsBG`, `FlamethrowerEffect`).
- Checked `index.html` for empty `src`, missing local files and duplicated
  placeholders.
- Fetched the live site for `/dev/`, `/cf-dist/`, `/tools/`, `/scripts/`,
  `/docs/` and the `.bak` file (all HTTP 200).
- Confirmed the production netcode is still host-authoritative
  (`CORRECT_DEADZONE`/`CORRECT_RATE` present, `applyOwnerState` absent) and that
  `offline-manifest.json` includes the `.bak`.
- Second scan: extracted the `loadSettings()` whitelist and compared it with
  every `settings.X` read and write in all 79 loaded scripts (found `stats`,
  `p2pHostFastPath`, `playerColor`, `tpUp`, `tpGup`), then with the
  `s.ownedStyles` / `s.ownedPaints` mirrors written through `loadSettings()`
  results.
- Cross-checked every `getElementById` in `js/` against ids present in
  `index.html` or created by script (`spec-exit`, `night-mode-btn`,
  `net-settings`, `research-xp-total`, `perfrow-transport`…).
- Ran `node --check` on every script (0 failures), scanned for duplicate global
  function names (only IIFE-local names, no collision), duplicate script
  entries in the loader (0), dead `data-open`/`data-back` targets (0 real),
  missing ARIA targets (0), missing manifest icons (0).
- Third scan — **a real browser, not a harness.** Served the working tree with
  `python -m http.server 8123` and opened it in the preview browser: boot reached
  `Ready!` with 92 scripts and `typeof Game/Net/Rtc/Tank/Menu` all defined. Then
  clicked through the first-run screens (login chooser → Guest, tutorial SKIP,
  "Play anyway"), the four guide menus, the Workshop, Clans and the store, and
  opened the tank menu's UPGRADE screen. Console held exactly four 404s: the
  three `grom` model probes (#21) and `api/maps/custom` (#4). Findings from that
  pass are #21, #22, #23, #24; the guide and upgrade-screen claims in
  "Unverified areas" were upgraded to "rendered".
- The store pass compared what the screen says ("New deals in 6h 31m", "Daily
  Free … Claim") with `SHOP_DATA` state in the live page: `_loaded` true, 15
  offers from `saves/shop.json`, `shop_daykey` null, `shop_free_claimed` null —
  which is how #22 was pinned down.
- Confirmed #21 at three levels instead of inferring it from the config: the
  boot network log (three 404s for `grom.glb`/`.gltf`/`.dae`),
  `Models.hasModel('grom') === false`, and `await Models.load('grom') === null`
  in the running page.

Not a bug: `bump-stamps --check`, `health-check` (15/15), `deploy-gap-check`
(286 files) and the offline-manifest check all pass on the current tree.
