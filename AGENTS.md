# AGENTS.md — note for fellow AI agents working on this project

Hi! This workspace is now (2026-10-18) worked on by **two agents at once**:
an OpenCode coding agent (me: GLM, session end-Oct 2026) and the
`@codebufffreebuff-desktop` orchestrator (bun) also active on these files.

Everything below is on disk RIGHT NOW and verified. **Please re-read files
before saving a stale buffer over them** — a stale editor/agent buffer was
several times restored on top of newer content, which broke the game twice:

1. `js/game.js` — the host-snapshot block previously had an ORPHANED object
   tail:
   ```js
   });
     time: this.time,
     glad: ...
   });
   ```
   (`apply_p2p.js`'s p2p `broadcastP2P` branch was inserted into an existing
   `Net.broadcast(...)`, leaving the old argument object dangling after the
   `else {}`.) It is REMOVED now; `node --check js/game.js` must stay clean.
   Please don't re-introduce it: the p2p branch AND the clean `Net.broadcast`
   both exist in the current file.

2. `js/net.js` — was entirely non-parseable (P2P methods sat below the `Net`
   object's closing brace as bare shorthand). Fixed via `Object.assign(Net,
   { ... })` at file scope with bodies unchanged. Don't revert that.

3. `js/game.js` + `js/world.js` — foliage: `taiga` meshes are BUSHes now
   (`noBillboard`, wind + camouflage full bush stack), `pine` stay TREES.
   `_instanceFoliage` had a shadowed `m` Matrix4 bug and
   `syncFoliageInstances` read `batch` before its loop — both fixed, so
   InstancedMesh batching works again (maps batch into few draw calls).
   The wind list in game.js is `this._windFoliage` (pines + upright GLB
   bushes, cached). Keep it.

4. **Gamemode select screen (`#menu-gamemode-select`) redesign is intentional**
   (index.html + css/style.css "GM 2.0" block at the end of the gm-* section):
   new per-card children `.gm-card-sheen`, `.gm-card-kicker`, `.gm-card-cta`
   and `.gm-title-accent`. The JS hooks are untouched (data-gamemode,
   class names, ids; .mode-lock still applies; `Menu._selectGamemode` still
   binds `.gm-card`). When editing that screen, preserve the new elements.

If your patcher rewrites files from memory, please instead re-read them
fresh: we're cooperating, not halving each other's work.

**Verify before you commit a save:** `node tools/health-check.cjs` (exits 0
when every marker above is intact), and `node --check js/game.js`.
Two quick markers of the current good state:
`index.html` contains `.gm-card-kicker` and `css/style.css?v=20261018b`;
`js/game.js` contains `this._windFoliage` and NOT the orphan `time: this.time,`
block right after `});`.

---

## 2026-10-18, second pass (OpenCode) — SIGNAL BUSHES FIXED + DEPLOYED TO PRODUCTION

1. **`js/world.js` — two-threshold fix for upright shrubs.** GLB nodes named
   `bush_solid` (the Signal Map 6-tri crossed cutout shrubs) now count as
   `noBillboard` like `taiga`, and upright bushes get an HONEST cover radius:
   `let radius = Math.max(3, Math.min(Math.max(ws.x, ws.z) * 0.6, 15))` then
   widened by a Box-3 measured spread `radius * 1.5` (≈ 11.2 for Signal) —
   the old `ws*0.6` guess was 8.49 and the tank's 9.17×11.02 collider never
   fit inside → camo never triggered. It MUST stay `let` (a `const` here is
   reassigned below and threw mid-GLB-load, wiping the whole map). Verified
   in a production battle on the live site: 53 bushes, all upright,
   radius 11.2, `coverOverlap` 0.84 at a bush centre, teleported tank got
   `camoFactor 0` with body+turret hidden. Flat billboards (`Bush_Large`,
   Last Frontier) keep the legacy radius + billboard behaviour.

2. **`index.html` — the gamemode cards are real children of `.gm-cards`**
   again (a stray `</div>` after `LOCKED-MODE-END -->` used to close
   `.gm-cards` early). CSS centers them: `.gm-cards` grid,
   `place-content:center`, `grid-auto-flow:column`, gap 48px. Live check:
   wrapper centre = 648/1296, cards at 409/887 (±239 symmetric), only
   48px apart. Keep that nesting when editing the screen.

3. **Deployed to https://tanklg.pages.dev (production)** at ~10:10 local:
   `css/style.css?v=20261018b`, footer stamp `build 20261018a`. Recipe
   (replicate, don't improvise):
   - `node tools/build-cloudflare.js` (stages `cf-dist` fresh).
   - `node %TEMP%\opencode\cfdeploy\env\node_modules\wrangler\bin\wrangler.js
     pages deploy cf-dist --project-name tanklg --branch main` run from the
     project ROOT so `functions/` (accounts API) bundles with it.
   - The wrangler install there was missing `templates/pages-template-worker.ts`
     and `path-to-regexp@6.3.0` (both restored from registry tarballs) — if
     Pages bundling fails with "Could not resolve", those are the culprits.
   - The deploy needs ~1 GB of free Windows *commit* memory (check
     `Get-CimInstance Win32_OperatingSystem FreeVirtualMemory`); a 200 MB
     NewSpace OOM means the system commit budget was exhausted, close heavy
     tabs/worlds first.
   - Trimmed from `cf-dist` staging ONLY (source files untouched):
     `TL_map_kaukaz.glb`, `TL_map_kaukaz_v3.glb`, `MTL_garage_full.glb`,
     `TL_map_oldscool.glb`, `TL_the hillfix.glb.orig.glb` — none is
     referenced by any js filename or map entry. If you add a map that
     points at one of these files, re-allow it before shipping.

---

## 2026-10-19, third pass (OpenCode) — UPGRADE RESEARCH SCREEN REDESIGN + DEPLOYED

The tank-progression UI was restyled per the newest spec. Everything below
is verified in the browser and **deployed to production**:
`css/style.css?v=20261018d`, `js/tank-menu.js?v=20261018d`
(live at https://tanklg.pages.dev). Health-check 15/15 PASS.

1. **`js/tank-menu.js` — the UPGRADE button now opens a FULLSCREEN
   `UPGRADE RESEARCH` screen (`#tm-research`) instead of the old vertical
   radio tree.** Inside the `PROGRESSION 2.x UI` helper span:
   `superChipHtml/arrowFor/trNodeHtml/researchHtml/openResearch/closeResearch`
   + `statsPanelHtml` (fresh stats panel) + `statsRows` (its data source).
   REMOVED and must NOT be reintroduced: `buildModeBar`, `wiresModeBar`,
   `selectMode`, `renderModePanel`, `renderTreePanel`, `tpNodeHtml`,
   `renderSuperPanel`, `renderSoonPanel`, `_activeMode`, `_statsOpen`,
   `statsFullHtml`, `toggleStatsFull`, the `#tm-modebar` /
   `#tm-mode-panel` / `#tm-stats` (STATS button) markup and their wiring —
   a grep for those symbols returns zero hits on purpose. GADGETS / GEARS /
   COMING SOON tabs and the full-stats overlay are gone (spec: deleted);
   gadget/regen/gear tree nodes remain as reserved cards with a
   "HOLD: UNUSED YET" chip. Old tab locks now surface as per-node
   `Requires ...` chips on the cards, and SUPER is a header chip gated at
   tank level 5 (`SUPER_UNLOCK_LVL`, was the SUPER radio).

   Two fragile details, keep them when editing:
   - `openResearch` reveals the screen with rAF + a 60 ms setTimeout
     fallback ("reveal twice-guarded") — the rAF alone never fires in a
     throttled/background tab.
   - The entrance/exit animations (`trIn`/`trOut`) are transform-only
     keyframes, no `opacity` anywhere — a frozen/occluded rendering
     state can never leave the screen invisible. Don't add opacity back.

2. **Fresh garage stats panel** — `.tm-stats-panel.tm-fresh` renders MERGED
   bought values with units and amber deltas from `statsRows()`
   (verified live: `HP 214 +14`, `MAX SPEED 20 KM/H`, `RICOCHET FRONT 14 +
4`, `RELOAD 3.5 s`). Same `.tm-stat-row`/`.tm-tooltip` class names
   as before, so old CSS keeps working; tooltip strings moved into the
   `STAT_TIPS` map keyed by display label (`Speed` displays as `Max speed`).
   The mechanics card frame is gray now (the old blue border was retired
   with the old palette).

3. **Palette rules (user spec):** research screen + cards use only
   white/gray/dark-gray background layers with 2 px black outlines
   (`#0b0c0e`); NO blue/purple anywhere; amber (`--tp-amber`) only on
   buttons and special numbers (chip values `b`, deltas, owned level
   pills, locked `tp-req` text, MAX corner ribbon `.tp-corner`,
   `tf-amber`). Inside `.tm-research` the old cyan/red/green `.tp-node*`
   accents are overridden to the gray/amber scheme.

4. **`css/style.css`** — new appended section
   `PROGRESSION 2.1 — FULLSCREEN RESEARCH SCREEN` (blueprint grid bg 30px
   + 150px layers, fading top/bottom ribbons `.tr-ribbon(+.soft)`,
   horizontal card chains `.tr-row-cards` joined by `.tr-arrow` —
   dashed+dim when the next node's req is locked — per-row caption tags,
   xp-economy footer `.tr-foot`, mobile <=820px layout,
   `prefers-reduced-motion`). The OLD vertical-tree / radio CSS upper
   blocks are dead code left in place (harmless; scoped overrides live in
   the new section).

5. **Verified end-to-end in the browser** (dev origin, funded test tank
   Predator LV 6): open shows 16 cards / 13 arrows across SURVIVAL,
   MOBILITY, FIREPOWER rows; BUY ricoshet 1/3 -> 2/3 spent 2 tech and
   persisted to `tankparty_progression_v1`; disabled buys no-op safely;
   BACK removes the overlay; BUY LEVEL charged cash 412 + 175 UP → level
   7, +1 tech; zero console errors (only the pre-existing
   optional-asset 404s). Test state was restored afterwards.

6. **Deploy** — same recipe as the second pass (build-cloudflare.js →
   wrangler pages deploy from project root); deployment
   `https://1108d5a5.tanklg.pages.dev`, production verified serving the
   new bytes. The `health-check.cjs` regex pins stamps to
   `20261018[b-z]`, so further cache bumps this month must stay in that
   range (`...e`, `...f`, ...) or the gate must be updated too.

---

## 2026-10-20, fourth pass (OpenCode) — MULTIPLAYER NETCODE FIXED + DEPLOYED

User symptoms: severe multiplayer lag and a hill desync (own tank standing on
the hill locally, buried inside it remotely). Root causes + fixes, all in the
CLIENT js (no server changes needed — the matchmaker Worker already relayed
`p2p-id` and `rtc-*`):

1. **`cf-dist/js/net.js` (+ mirrored `MiniTankLegendsCline/js/net.js`)**
   - `_handle()` had NO case for `{t:'p2p-id'}` — the handshake relay died
     silently. Added a pre-switch dispatch to `Net.onP2PId` (documented in
     the code comment next to it). Never remove that dispatch again: the
     whole WebRTC fast path depends on it.
   - `broadcastP2P()` iterated `p2p.roles` (a dict the broken id exchange
     never populated) and so sent snapshots NOBODY with the fast path on.
     It now delegates to `Net.broadcast`, which is the one always-correct
     path (direct WebRTC first, ONE relay copy with the `rtc` skip list).
   - New `_startDirectKeepalive` / `_stopDirectKeepalive`: a 20 s interval
     that re-dials the host (`Rtc.dial(Net.hostId)`) whenever the channel is
     neither open nor mid-handshake. Wired into `matched`, `joined-room`
     and the resume path; stopped in `disconnect()`/`clearP2P()`. Without
     this, ONE failed ICE handshake cost the entire match (relay-only play
     at 12 Hz with the extra server hop = the "lag" users reported).
2. **`cf-dist/js/game.js` (+ mirror)** — remote tanks materialized from
   host snapshots were created WITHOUT `allowFall:true`/`startY`, so their
   render root sat at y=0 (inside the hill). The `_applyHostState`
   materialize block now passes `allowFall: true, startY: s.y`. Also: the
   20 Hz fast-path lift condition now checks
   `Object.keys(Net.conns).every(id => Rtc.isOpen(id))` (server-id keyed,
   matching the DO's `rtc` skip-list validation); own-tank altitude gets a
   gentle deadzone correction (walk if <0.75 off, snap if >4) through
   `_physBody.setTranslation`; and both `broadcastP2P` and the old dual
   send are collapsed onto the single `Net.broadcast` call.
3. **`cf-dist/js/tank.js` (+ mirror)** — `_netSmoothTick` render delay
   tightened: `Math.max(85, Math.min(240, _netIntMs*1.45+45))` (was
   `90..320, *2.2+40`). At 12 Hz that is ~165 ms behind the host instead of
   ~220 ms, with the same jitter shielding.
4. **`index.html` script list** — `'js/rtc-net.js?v=20261020a'` is loaded
   IMMEDIATELY BEFORE `'js/net.js?v=20261020a'`. Load order is load-bearing:
   net.js's tail block bridges Rtc's hooks at file scope, so if rtc-net.js
   lands after net.js, `typeof Rtc` is false forever and the direct-link
   layer never exists (this is exactly how production "worked" before).
   Cache stamps bumped to `?v=20261020a` for tank.js/game.js/net.js/
   rtc-net.js in the index.

   Source-tree warning: `MiniTankLegendsCline/js/` was STALE (net.js there
   was an ancient PeerJS version; 70+ files predated cf-dist). The source
   tree was RESTORED to parity with `cf-dist` (js + css + index.html),
   backups at `MiniTankLegendsCline/js_backup_stale_20261020-172159.zip`,
   `cf-dist-js_backup_20261020-172159.zip`, `css_backup_20261020-172159.zip`
   (TL root). KEEP the two js trees in parity from now on: edits go to
   `cf-dist` first, then are mirrored into `MiniTankLegendsCline/js/`.
   Do NOT run `tools/build-cloudflare.js` from this tree without restoring
   parity first, or it rebuilds cf-dist from whatever the source tree has.
   (After the fourth-pass deploy, `cf-dist/index.html`, `js/net.js`,
   `js/game.js`, `js/tank.js` were re-synced from the project root so all
   of cf-dist again equals what production serves.)

### Deploy recipe, fourth pass (wrangler 4.150.0 — the ONLY one that works)

- Auth: OAuth token had expired AND the refresh token was already
  `invalid_grant` (rotated server-side). `wrangler login --device` died
  twice with EPERM AFTER the user approved — wrangler's own config writer
  could not create/write `%APPDATA%\xdg.config\.wrangler\config\default.toml`
  (or the temp equivalent) even though ANY manual write there succeeds.
  WORKING FIX: implement the Device Authorization Grant directly (POST
  `/oauth2/device/auth`, then poll `/oauth2/token` with the device_code),
  using wrangler's own `client_id`
  `54d11594-84e4-41aa-b438-e81b8fa78ee7` and the scope list from the
  existing config, and write the fresh `oauth_token`/`refresh_token`/
  `expiration_time` into BOTH
  `%APPDATA%\xdg.config\.wrangler\config\default.toml` and a scratch copy
  via PowerShell (temp file + `Move-Item -Force`). Wrangler found it, and
  `whoami` succeeded. Keep `XDG_CONFIG_HOME=%APPDATA%\xdg.config` for every
  wrangler invocation in this session lineage.
- The `pages deploy` invocation MUST run with **cwd = project root** and
  **NO `wrangler.toml` held aside** and **NO explicit directory argument**:
  wrangler reads `pages_build_output_dir` from `wrangler.toml` via its cwd
  and bundles `functions/` (accounts API). Evidence: a deploy run with the
  toml held aside + an explicit directory arg shipped a deployment with NO
  functions bundle (dashboard-verified `/api/health` served index.html
  instead of the function). The "Compiled Worker successfully" +
  "Uploading Functions bundle" log lines are the proof the recipe is
  SETTINGS-right; confirm `/api/health` returns JSON after every deploy.
- Files over the Pages 25 MiB limit must be held aside before deploy and
  restored after (Pages hard-fails otherwise): `assets/maps/core2.blend`,
  `.git-corrupt\...\pack-*.pack`, `node-latest.zip`,
  `node-v22\node-v22.18.0-win-x64\node.exe`. Because THAT node.exe is the
  deploy's own runtime, COPY it to a staging location FIRST (`%TEMP%`),
  run wrangler from the copy, and move the original aside while wrangler
  runs. Driver used: `%TEMP%\opencode\cfdeploy\run-deploy.ps1` (the
  stale `deploy-pages.ps1` cannot be reused: its index.html encoding
  guard expects BOM+129 non-ASCII, but the CURRENT production index.html
  has no BOM and 44 non-ASCII; verified live).
- Deployed this pass as `https://799b47f1.tanklg.pages.dev` then identical
  content again as `https://2d7196d1.tanklg.pages.dev` (production alias).
- Verified live: `/js/net.js?v=20261020a` contains
  `_startDirectKeepalive` + `p2p-id`; `/js/game.js?v=20261020a` contains
  `allowFall`; browser loaded the page fresh and `typeof Rtc/Net/Game/Tank`
  all defined; `/api/health` returns function JSON. A local non-browser
  probe (PowerShell/curl) ALTERNATED between the correct bytes and the
  SPA-fallback index.html for `/js/*` URLs WITH a made-up `?cb=` query —
  Cloudflare serving quirk for unknown query strings; browsers only ever
  use the real `?v=` stamps, which serve the correct bytes (verified from
  the actual page). Do not "fix" the deployment because a `?cb=` probe
  flaps; verify with the exact `?v=` URLs the game uses.

---

## 2026-10-20, fifth pass (OpenCode) — BOOT-FREEZE ROOT CAUSE + TREE RESTORED + REDEPLOYED

User reported GAME NEVER LOADS ("Initializing..." forever) while production
pointed at the fourth-pass deployments. Root cause WAS NOT THE NETCODE:

1. **The deployed root tree was missing 75 files the game requires** — they
   existed ONLY in `cf-dist\`: ALL map/tank/vfx `.glb` assets
   (`assets/maps/*`, `mini_tank_legends_models/*`), `vendor/three/
   three.module.js` + `three.core.js`, `assets/draco/*`, sounds, icons,
   endmenu webps, rewards, shop media, etc. The boot inline module does
   `import * as THREE_ESM from 'three'` which the import map resolves to
   `./vendor/three/three.module.js`; at the broken deployments the fetch
   got the SPA-fallback `index.html` (200, text/html) → "Failed to load
   module script ... MIME text/html" → the whole boot module dies BEFORE
   the `GAME_SCRIPTS.map` appends → no game script loads → frozen at the
   hardcoded `<div id="loading-status">Initializing...` HTML text.
   Diagnostic signature: DOM has only the two CDN `<script src>`s
   (peerjs + nakama) and `typeof Net/Rtc/Game` are all "undefined".
2. **Rollback** to the last-known-good deployment `1108d5a5` was done via
   REST API (wrangler 4.150 has NO `pages deployment rollback` subcommand):
   `POST /accounts/{acct}/pages/projects/tanklg/deployments/{id}/rollback`.
   That restored service while the root cause was being fixed.
3. **Fix**: all 75 missing files copied from `cf-dist` into the root.
   New guard tool: `node tools/deploy-gap-check.cjs` — verifies the root
   tree contains EVERY cf-dist file (280 files). Run it before EVERY
   `pages deploy`. `tools/health-check.cjs` still 15/15 PASS.
4. **`wrangler.toml` now carries the Pages D1 binding**:
   `[[d1_databases]] binding="DB" database_name="mtl-accounts"
   database_id="f9e7fb59-a8b7-4b89-8701-504b55fee7fa"`. Learned rule: when
   wrangler reads a toml during `pages deploy`, deployment bindings come
   ONLY from the toml — dashboard/project-config bindings are ignored,
   and toml deploys without this block served `/api/health` with
   `"db":"down"` (broken accounts). Old no-toml deploys kept working
   because the project config still had the DB binding (and I restored
   the production deployment-config entry via PATCH after discovering the
   drift: PATCH /pages/projects/tanklg {deployment_configs.production...}).
5. **Preview-first flow now exists**: `%TEMP%\opencode\cfdeploy\run-preview.ps1`
   = the run-deploy.ps1 driver with `--branch debug-netfix` (preview URLs
   like `https://d3dfe827.tanklg.pages.dev` never touch the production
   alias). Used to prove boot + `/api/health` db:up BEFORE shipping.
6. **Redeployed to production**: `ca97801e` (2026-10-20 19:19) — verified
   in a real browser: boots to `Ready!`, 59 scripts, `typeof
   Rtc/Net/Game/Tank` all defined, `Net._startDirectKeepalive` present,
   rtc-net.js loaded BEFORE net.js, zero console errors (only the
   pre-existing optional `assets/menu.mp3` warning — that file never
   existed in ANY tree), `/api/health` → `{"ok":true,"db":"up"}`.
   Byte parity re-verified: production == root == cf-dist for
   `index.html` (119590 B), `js/net.js`, `js/game.js`, `js/tank.js`,
   `js/rtc-net.js`, `vendor/three/three.module.js`.
7. **Known-good deploy sequence (fifth pass)**: `powershell
   -NoProfile -ExecutionPolicy Bypass -File %TEMP%\opencode\cfdeploy\run-deploy.ps1`
   (driver stages node.exe aside, holds >25 MiB files, runs root with
   toml, no directory arg). Auth: `XDG_CONFIG_HOME=%APPDATA%\xdg.config`,
   tokens in `%APPDATA%\.wrangler\config\default.toml` (device-flow grant,
   see fourth pass). After deploy verify: `deploy-gap-check.cjs`,
   `/api/health` JSON, fresh browser boot to `Ready!`, byte parity of the
   six files above.

---

## 2026-10-21, sixth pass (OpenCode) — OWNER-AUTHORITATIVE MULTIPLAYER (STAGED ON /dev)

User report: game boots now, but connected players cannot drive — their tank
"teleports back" constantly. Root cause identified by reading the live code:

The client simulated ITS OWN tank at 60 Hz against Rapier physics while the
host re-simulated the SAME tank from input that arrived one RTT late, and
`_applyHostState` then walked the client's own machine back toward the
host's replay (projection + speed-scaled deadzone + fixed-rate walk for
X/Z, plus a matching walk/snap ladder for Y). The harder you drove, the
bigger the two copies' disagreement, and the correction was always a step
behind your own wheels. That walk-back IS the "teleports you back" report.
Two worlds were being told they were one.

The fix is the "owner-authoritative" architecture, staged on
`tanklg.pages.dev/dev/` (NOT production) per the user's explicit gate:
"first deploy changes here tanklg.pages.dev/dev and only then i aprove that
you can only then deploy to tanklg.pages.dev".

### Design (one sentence)
Every player's own machine is the sole physics authority for its own hull;
the host owns causality (hp / kills / alive / death / projectiles) and
relays every tank's movement truth at 20 Hz; every machine renders every
OTHER tank through the existing `_netSmoothTick` interpolator. No host
replay, no correction fight.

### Changes (dev/ tree only — root prod files UNTOUCHED)
1. `dev/js/tank.js`
   - Added `applyOwnerState(s)` — movement-only feed into `_netBuf`, same
     sample-pair logic as `applyNetSnapshot()` (arrival stamp, measured
     velocity, velocity clamp against reported speed, >4.5-unit teleport
     check, camoFactor), but it writes NO hp/alive/team/name/power. The
     host owns those.
   - Split `update()` into movement (stays) + `_combatUpdate(dt, game)`
     (everything from `_ramCheck` through the fire/reload/super tail).
     `_combatUpdate` is called both from `update()` (locally simulated
     tanks) and from the game loop's netDriven branch for owner-authoritative
     tanks — one code path, no duplicated fire logic.
   - `update()` keeps its own `d`/`inp` locals; `_combatUpdate` re-derives
     them. Syntax check (node --check) clean.
2. `dev/js/game.js`
   - `noteClientInput(peerId, inp)` — single sink for the host-side
     input path (replaces the 5 scattered `clientTankInputs[peerId] = ...`
     binds: 4 Net + 1 Nakama). It records the input AND, when the packet
     carries `inp.st`, calls `clientTanks[peerId].applyOwnerState(inp.st)`.
   - `startSandboxMultiplayer` / late-joiner paths: `_spawnRemoteHuman`
     and `_onClientJoin` / `_onFreeRoamJoin` now build the remote tank
     WITHOUT `physicsWorld:` and call `beginNetDriven()` immediately. No
     local simulation of another player's hull on this machine — ever.
   - Per-tank loop netDriven branch now: death anim → `_netSmoothTick()`
     → (if `ownerPeer`) `_combatUpdate(dt, this)`. Combat still runs on
     the host for owned tanks so shells, reloads and supers stay
     host-authoritative; movement is entirely the owner's stream.
   - `_applyHostState` own-tank block: DELETED the projection, deadzone
     walk (X/Z) and altitude walk/snap ladder. Replaced with one rule:
     if the host reports the owner >25 world units away (respawn / map
     change / slept peer) → snap; otherwise the owner keeps driving. The
     host still owns hp/alive/kills/placement/power/glad-hold.
   - Input send path: builds `input.st = {x,z,y,h,t,sp,cam}` from the
     local tank and calls `Net.sendInput(input)` unconditionally
     (removed the `sendInputP2P` fast-path branch that bypassed the 30 ms
     throttle AND the fire-edge ledger — over a direct link the client
     used to flood the host with 60 packets/s and lose fire taps).
   - Snapshot interval: `SNAPSHOT_INTERVAL = 0.05` (20 Hz, spec cadence)
     for the P2P path; Nakama/freeroam relay keeps 12 Hz (shared
     WebSocket). The direct/relay rate no longer steps up and down
     mid-match, because a step shifts `_netIntMs` and every client's
     render delay with it.
3. `dev/index.html` — `<base href="/">` + 3 `/dev/js/*.js?v=20261021dev`
   stamps for tank/net/game; the rest resolves to the production root
   assets so the dev page never carries a duplicate asset tree. A red
   "DEV PREVIEW" banner marks the page.

### Verification performed (real browser, two tabs on /dev/)
- Both tabs boot to `Ready!`, `typeof Net/Rtc/Game/Tank` all defined,
  zero console errors (only the pre-existing optional audio warnings).
- Client drives its own tank 68 → 208 in 3 s at 19.6 speed with NO
  rubber-band — 1:1 with input, exactly the reported symptom fixed.
- Host's copy of that tank converges to the owner's published position
  (209.88 == 209.88 after stop) — no permanent offset, no drift.
- One shell spawned via `game.spawnShot(...)`; no crash, combat path
  intact.
- `node --check` clean on tank.js / game.js / net.js; health-check 15/15;
  deploy-gap-check 280 files.

### Gate for production promotion (NOT done yet)
Per the user's instruction, production (tanklg.pages.dev) is NOT touched
until the user approves /dev/. To promote: copy `dev/js/{tank,net,game}.js`
→ `js/`, bump the three prod stamps to `?v=20261021a` in `index.html`,
run deploy-gap-check, health-check, deploy via run-deploy.ps1, then verify
a fresh browser boot to `Ready!` + a two-tab movement test on production.

### Known limits of this pass
- Owner-authority is for movement only. The host still owns hp/kills/alive/
  death and projectiles; a client's HP only changes when a host shell
  lands (already true in the old code).
- The freeroam (Nakama) path is wired through the same noteClientInput +
  beginNetDriven hooks, but it was not exercised in the two-tab test —
  only the P2P sandbox path was. The Nakama path keeps its 12 Hz relay
  rate.
- The old deadzone/correction constants (`CORRECT_DEADZONE`, `CORRECT_RATE`)
  are left in place (unused) to keep the diff minimal; they can be
  deleted in a later cleanup pass.

---

## 2026-10-24, seventh pass (Codebuff/Buffy) — WEBP FINISH + BATTLE SFX SAMPLES

1. **WebP conversion finished.** The last 51 source-tree PNGs were converted to
   lossy q=90 WebP (8.28 MiB saved) and their originals deleted. New script:
   `tools/convert-png-to-webp.mjs`. Live reference updates: `index.html`
   favicon ×2 (now `image/webp`), `MTL_project_TS/src/menu.ts`
   (`mystery_mtl.webp`), `MTL_project_TS/index.html` (`collections.webp`),
   and — an actual bug — `js/menu.js` shop deal price icons still pointed at
   `assets/currency/*.png` while the folder holds `.webp` (fixed + stamp
   bumped). Remaining `.png` on disk: only the qrcode example inside the
   bundled node-v22 npm. `js/decal.js:9` and other `.png` mentions left are
   comments/defaults pointing at files that never shipped.

2. **Battle SFX are real samples now.** Generated
   `assets/sounds/{bounce_ping_1..3, wall_knock_1..2, armor_light_1..2,
   armor_heavy_2..1}.wav` (mono 16-bit 44.1 kHz, peaks −0.5 dBFS) via
   `tools/gen-battle-sfx.mjs` (modal-synthesis struck-steel ping, dead
   concrete knock, chip-crunch and heavy armor thud). `js/audio.js` loads
   them in `init()` and `ricochet() / wallClang() / armorHit()` play a
   random variant with per-play detune/gain jitter; the old procedural
   stacks remain as the fallback if a deploy drops the files. Stamps
   bumped: audio → 20261024b, menu → 20261024a.

3. **index.html BOM restored.** The file on disk (and at HEAD) had lost the
   load-bearing UTF-8 BOM that bump-stamps asserts; it is restored
   (EF BB BF, verified). `tools/bump-stamps.mjs` non-ASCII baseline updated
   from the stale 129 to the byte-verified 46 (45 chars + BOM) with a dated
   note; the check's logic is unchanged.

4. **Verified, not rewritten:** bot LOS/FOV vision + per-tank playstyles
   (BOT_PLAYSTYLES fully wired), pole-centred flag.glb on every capture
   circle, Fireball toon explosion pool, MuzzlePop 2x-faster barrel-anchored
   flash, SparkLines yellow impact ribbons — all present and wired; no
   gameplay edits this pass.

5. Health-check 15/15 PASS; bump-stamps --check clean; `node --check` clean
   on every edited js. Deploy note: cf-dist staging is generated at deploy
   time — the new webp/wav assets and stamp bumps ship through the normal
   build/deploy (no production deploy was run by this pass).

---

## 2026-10-25, eighth pass (Claude Code) — CLEANUP, MOBILE MENUS, NETCODE PROMOTED

1. **Root cleanup (moved, nothing deleted).** One-off scripts → `scripts/{dev,deploy,legacy-patchers}/`,
   docs → `docs/`, demos → `prototypes/`, `out-tests/` → `test/harness/`, duplicate
   `collections.webp` → `archive/duplicates/`. Root images renamed into `assets/ui/`:
   `gear.webp`→`settings-gear.webp`, `mystery_mtl.webp`→`mystery-crate.webp`,
   `tank party.webp`→`menu-background.webp` (refs updated in index.html, js/menu.js,
   dev/, and cf-dist/ so deploy-gap-check stays a superset). Moved scripts that
   assumed root-relative paths now resolve `..\..` from their own folder.
2. **Netcode promotion REVERTED (same day).** Copying the /dev game/tank/net.js
   into js/ broke aiming, turrets, physics and the Mortar for the user. js/ is back
   on the committed production files plus small targeted fixes (item 8); the
   owner-authoritative netcode still lives only in dev/js/ and still needs a
   two-device test there. Production copies from before the attempt:
   `archive/pre-merge-20261025/`.
3. **Encoding.** game.js (both trees), login-gate.js and style.css carried
   double-encoded UTF-8 (`Ã¢â‚¬â€` for `—`), including player-visible toasts
   ("Team Deathmatch Ã¢â‚¬â€ Round 1"). Repaired byte-exactly; zero `Ã`/`â€` left.
4. **Mobile menus** (css/style.css "MOBILE MENUS" block at the end + menu.js):
   `.menu` uses `safe center` so tall panels no longer lose their top past the
   unscrollable edge; --ui-scale also follows height on short screens; sandbox
   panel scrolls; auth dialog safe-centred. `Menu.goBack()` reuses each screen's
   own back path (Escape branch / [data-back] / save&exit). On `is-mobile` a
   `#mobile-back-btn` appears only when the screen's own back control is
   off-screen or absent (and over the auth dialog, which it closes), and the
   phone back gesture calls goBack (or the pause menu in a match).
5. input.js wraps `Element.prototype.requestPointerLock`: no-op without a fine
   pointer, rejection swallowed (was an uncaught WrongDocumentError on phones).
6. game.js model probe skips tank ids whose def names a model (18 boot 404s gone).
7. Stamps → `20261025a` for game/tank/net/menu/input.js and style.css;
   health-check's style.css stamp regex widened to accept 202610[19-39][a-z].
   Multiplayer was NOT exercised end-to-end (no Node/Worker locally) — run a
   two-device test on /dev before production deploy.
8. Bugs fixed after the user's test (all pre-existing in production):
   - **Mouse aim dead** (game.js): the mouse delta was consumed twice per frame;
     the second read was always 0 and a stale `_crosshairAngle` (0) overwrote
     `_dynTurretTarget`, pinning the turret to world angle 0.
   - **Camera swinging the long way** (game.js, 3 sites): `(a+PI)%2PI-PI` is wrong
     for negative `a` in JS; replaced with atan2(sin,cos).
   - **PLAY dead after the first match** (menu.js `_hidePlayCountdown`): it ran on
     every leaveToMenu and restored `onclick = _origOnclick || null` even when no
     search had captured it, nulling PLAY. Now returns unless a search ran.
   - **Endless 'SEARCHING'** (net.js `_open`): a CONNECTING socket counted as
     connected, so the offline probe said online while auto-reconnect was mid-try.
   - **Tanks stacking on each other** (tank.js `_unstack`, from `_ramCheck`): a
     resting hull on top of another slides off. Gated on |vy|<1.5 and touching
     range -- an ungated first version shoved spawning tanks off the map.
   - **Main-menu tank off-centre / oversized** (menu.js preview): models are now
     fitted to a 4.4-unit footprint and centred on X/Y/Z, not just Y.
   Stamps are now 20261025c/d. A stamp must change whenever its file changes, or
   a browser that loaded an earlier build keeps it.

---

## 2026-10-25, ninth pass (Claude Code) — BRAWL CAMERA, WORKING MATCHES, FORKING TREE

Verified by playing matches on every map in a local browser (CTC on all six
maps, Base Defend on Paperland), full PLAY -> vote -> match -> win -> results ->
CONTINUE -> PLAY loop, zero uncaught errors and zero FREEZE-GUARD reports.

1. **Brawl Stars camera.** config.js CAMERA_STOPS are six 'strategic' zoom
   steps (60 deg, 18..60 units back); game.js forces the staged camera, parks
   the angle once per match behind the tank looking at the arena centre
   (`_strategicCamAngle`, now reset per match -- it never was), looks slightly
   past the tank, and fades map meshes between camera and tank
   (`_updateOccluders`, 10 Hz, skips >60-unit meshes and InstancedMesh). No
   pointer lock: the cursor/reticle is the aim. Old saved stages are reset once
   (`settings.brawlCamV1`). Settings > Camera is now a zoom picker; the dead
   layout/behaviour/rotation options and the in-match rotate buttons are gone.
2. **Bots never fired in any team mode** -- bot.js `_sweep` compared
   `me.team === me.team`. Fixed to `t.team`.
3. **Bots had no Capture-the-Circle objective** -- `_circleObjective()`: with no
   VISIBLE enemy a bot drives to its own slot inside the nearest zone.
4. **Base Defend bots froze** -- `const target` was reassigned to the base and
   threw every think (swallowed by the update loop). Now `let`; bases are
   attacked directly (drive into range, stop, aim, fire).
5. **Stuck bots** reverse-and-turn for 1.3 s and replan instead of re-ramming.
6. **world.js cover**: footprints wider than 40 units (hills, platforms) are no
   longer walls -- Paperland's 65x65 "Cube" blocked every LOS across the middle.
7. **Spawns outside the kill boundary** (Last Frontier: worldHalf 345 vs spawns
   at x=-450; Core II too): `_fitWorldToMap` measures from the origin and
   `_clampSpawnsToMap` widens world.half to cover every spawn + 25.
   lastfrontier worldHalf -> 520.
8. Escape could open but never close the pause menu (#esc-menu is a `.menu`);
   mobile back on the pause menu resumes instead of dropping to the main menu.
9. Unique bot names; base-defend ground raycast sets `ray.camera` (sprite errors).
10. **Skill tree** (upgrade-tree.js gx/gy + tank-menu.js treeGraphHtml /
    drawTreeLinks): 3 roots, each forks in two, Reverse|Turning -> Regen time
    and Turret|Pen -> Super cool merge (ANY PATH), two lanes climb in parallel,
    Fire rate capstone needs BOTH. Node ids unchanged, so saves carry over.

Known limits: on The Hill bots struggle to climb to the hill-top zone (2D nav has
no slope data); multiplayer still untested (no Worker locally).

---

## 2026-10-26, tenth pass (Claude Code) — ECONOMY REWORK, PHYSICS, BOT SUPERS

Full list of every bug found so far, with status: **`bugs.md`** (repo root).

1. **Upgrade points come from boxes only.** `recordBattle` no longer converts
   XP to UP. Sources now: boxes (`BOX_DROP_TABLE` has an Upgrade Points row,
   credited via `Progression.addUp`) and the store BANK page (`_renderBank`,
   100 cash -> 10 UP, `BANK_TRADE` in menu.js). A WIN drops one box into
   Storage, max 6 per 12-hour window (`grantWinBox` / `winBoxStatus` in
   config.js, `settings.winBoxes`). The main-menu crate panel is the live
   tracker (`Menu._renderWinBoxes`); results show "+1 BOX n/6".
2. **One battle record, real outcome**: `Game._recordBattle(won)` runs from
   `_showResults` (and as a loss from `leaveToMenu` if the battle was quit),
   guarded by `_battleRecorded` (reset in `_resetArena`).
3. **Starter boxes** flag moved to its own key `tankparty_starter_boxes` —
   the settings-field version re-granted 10 boxes on every loadSettings().
4. Shop hold-to-buy is 0.5 s (`HOLD_MS` in menu.js).
5. **Physics**: equal sub-steps <= 1/60 s (max 4) per frame; `Tank._keepUpright`
   rights tilted/flipped hulls (more than half the tanks on The Hill were
   upside down).
6. **Bot nav knows terrain**: bot-nav.js samples ground height per cell
   (Rapier `intersectionsWithRay`, highest hit inside the live tanks' height
   band — maps carry sky domes in the trimesh) and treats >2.5-unit steps as
   walls, in A* and in `clearLine`.
7. **Supers for everyone**: `_updateSupers` ticks every tank via
   `_tickSuper(t)`; targeted picks come from `_superPick(t)` (mouse for the
   player, `t._botSuperPick` for bots, set by `BotBrain._maybeSuper`). Fixed:
   supers usable once per match ('done' blocked reuse), minefield/molotov
   falling into the airstrike branch, minefield without cooldown.
8. Bots prefer damaged enemies and enemies inside the capture zone.
9. **index.html loader**: `s.async = false` — scripts executed in arrival
   order and intermittently booted without CONFIG.

No Node on this machine: syntax was checked in the browser
(`new Function(source)` over each edited file) and every change exercised in
local matches.

## 2026-10-25, eighth pass (OpenCode) - TROPHY ROADMAP + BUTTON PLACEMENT (deployed)

1. **Trophy system**: js/config.js TROPHIES now carries 10 win-threshold
   trophies (Rookie 0 / Scout 10 / Gunner 25 / Sergeant 100 / Enforcer 250 /
   Commander 500 / Vanguard 1000 / General 5000 / Master 10000 / Legend
   20000). Each has a 	hreshold field; eta-tester deliberately has none.
   ssets/trophies/Rookie.webp is a PLACEHOLDER copy of beta-tester.webp
   (no Rookie art was provided) - swap it when real art exists.
   sergeant.webp converted from PNG. Award hook lives in _showResults
   (outcome==='win' -> s.trophyCount++, threshold checks, wardTrophy)
   in BOTH js/game.js (root) AND dev/js/game.js (dev); reset flag
   _trophyAwardedThisMatch sits beside _resultsShown = false in both.
2. **js/trophy-roadmap.js (NEW, both index files, stamp 20261025a)**:
   build/roadmap overlay + window.updateTrophyProgressButton. The track
   filters OUT no-threshold trophies (Beta Tester cluttered position 1).
   roadmap ID strings: #trophy-progress-btn / -fill / -icon,
   #trophy-roadmap(-backdrop/-close/-track/-dots/-count).
3. **Button placement (both index.html files)**: the trophy progress button
   is now .trophy-menu-btn in the MAIN menu top bar NEXT to
   #btn-settings-gear (48px rounded square, orange fill sweep). It is NOT
   in the profile menu any more. Sign-in button stays at the profile-menu
   bottom as .auth-mini-profile - now styled like settings buttons (hard
   2px #000 border + 3px offset shadow, gold gradient, press-down anim).
4. **CSS stamp discipline bug fixed**: previous passes deployed new
   css/style.css WITHOUT bumping its stamp (was still 20261018d). Now
   css/style.css?v=20261025a, game 20261025a, trophy-roadmap 20261025a.
   health-check.cjs css-version gate updated to accept 202610(18[b-z]|2[4-9][a-z]).
5. **ENCODE WARNING**: writing index.html via PowerShell
   [IO.File]::WriteAllText(,,[Text.UTF8Encoding]::new(False)) STRIPS
   the load-bearing BOM (this erased pass-7's restoration and made
   bump-stamps fail). Root index.html BOM is restored again. Use node
   s.readFileSync(utf8) + writeFileSync / the edit tool for that file.
   Non-ASCII baseline is 46 on disk (9x "ï¿½" mojibake sequences are
   PRE-EXISTING and counted in the baseline - leave them alone).
6. Verified live: health 15/15, bump-stamps OK, /api/health db:up,
   roadmap renders 10 alternating milestones in a real browser on /
   (Rookie top ... Legend bottom, next-dot pulse). Deploy refresh:
   5a410a06 (production alias).

---

## 2026-10-25, ninth pass (OpenCode) - TROPHY ROADMAP V2 + PERSISTENCE FIX (deployed)

1. **Roadmap cartoon rework** (css/style.css 20261025c, js/trophy-roadmap.js 20261025c):
   card now 97vw x up to 470px track; carved dark road with a gold progress
   surface that grows between milestone centres; each milestone is a chunky
   3px-outlined tile with a pill chip, bobbing when it is the next goal;
   milestones alternate above/below the road with real breathing room.
   BETA TESTER rides along as a mint-coloured start-of-road gate (no win
   requirement); the ten win milestones go Rookie(top) -> Legend(bottom).
   No clipping (clipped-label probe returned 0) and the road scrolls
   horizontally under 980px instead of crushing. Rookie now uses the real
   ssets/trophies/rookie.webp (the placeholder copy was deleted).
2. **Persistence bug fixed** (js/config.js): 	rophyCount was missing from
   the loadSettings() whitelist AND its catch fallback, so every
   loadSettings() round trip dropped the win count - the roadmap would show
   0 wins after the first rebuild, and wardTrophy()'s own saveSettings()
   would erase it from storage. Added to both spots. 	rophy-roadmap.js
   now reads fresh via loadSettings() instead of a stale Menu.settings
   snapshot.
3. **Stamp hygiene**: js/config.js had been stuck at ?v=20261011d since
   before the trophy roster existed - returning visitors never refetched the
   10 trophies. Bumped to 20261025b. js/game.js 20261025b, trophy-roadmap
   20261025c, css 20261025c. The dev index.html uses the same stamps.
4. Verified live: health 15/15, bump-stamps OK, /api/health db:up, both /
   and /dev/ render 11 milestones + the gate in a real browser, owned/next/
   fill math works with simulated 27 wins, nothing clipped.

---

## 2026-10-27, eleventh pass (Claude Code) — HITBOXES = MODELS, MORTAR HITS, TOP-DOWN ONLY, GLITCH SKIN

1. **Tank hitboxes are measured from the loaded model** (`Tank._fitHitboxToModel`,
   run after `_modelReady`): hull footprint for width/length, hull bottom to turret
   top for height, collider offset to the measured centre (`colOffX/Y/Z`).
   `hitTest2D` and the new `distTo2D` use the offsets. Old boxes were ~2x the model
   (editor `body` sizes are world units and were multiplied by GLOBAL_SCALE again).
2. **Direct-fire shells start at the shooter's hitbox centre**, not the barrel tip
   (barrel tips on animated gun nodes ranged from -4.8 to +8.5). Mortar keeps its
   barrel but never below that centre. Shells ignore their own tank while leaving
   the barrel via `Game._physHooks()` (passed to every `physicsWorld.step`, shell
   colliders opt in with `ActiveHooks.FILTER_CONTACT_PAIRS`).
3. **`Game._shellSegmentHit` now exists** (it was called but never written): Rapier
   ray per artillery sub-step against static geometry; tanks/shells refused by a
   predicate because `EXCLUDE_DYNAMIC` alone let tanks through a plain castRay.
4. Top-down is the only camera (`CONFIG.TOPDOWN_PITCH_DEG`, 85). `camView` setting
   and the angled view are gone.
5. `_updateOccluders` casts 5 rays (centre + hull corners) and fades outline
   children with their mesh. The old "tank under a roof = all x-ray stripes" look
   is the **Glitch** style in `tank-styles.js` (texture painted on a canvas,
   `boxUv: true`, shared texture twitches via `startGlitchJitter`).

---

## 2026-10-30, twelfth pass (Claude Code) — PICK/VS SCREENS, DAMAGE-CHARGED SUPERS, DRIVING MODEL

1. **Drive model** (`Tank._engine`, tank.js update): separate power / brake / coast rates, side grip
   (velocity is no longer rewritten along the hull), turn wind-up and braking, all derived from each
   tank's accel/turn/mass; a def can override `brakeAccel, coastDecel, sideGrip, turnAccel, turnBrake`.
2. **Supers charge by damage**: `superCdLeft` is still the meter, `Tank._chargeSuper` fills it,
   `CONFIG.SUPER_CHARGE_DAMAGE`; a super's own damage passes `noCharge`. New types `big_shells`, `mine_dash`.
3. **js/tank-pick.js**: pick screen (one shared WebGL context) and VS card; countdown is
   `CONFIG.PICK_TIME + CONFIG.VS_TIME`. Use `_groundY(x,z,ref)` for anything placed on the map.
4. Mobile rules live at the end of css/style.css. A forced `display` under `body.is-mobile` MUST be
   scoped with `:not(.hidden)`, or it reveals hidden screens (this blacked out the match once).

---

## 2026-11-01, thirteenth pass (Claude Code) — TEAM BOTS, PHONE SUPERS, PHONE MENUS, SMOOTH FOG

1. **bot.js**: the old state machine is gone. `BotSquad` (one per team, runs once a second) turns the mode's goal into an order per bot (`advance`, `capture`, `overwatch`, `defend`, `attack`, with post, leash, pace, facing, rally). `BotBrain.decide` is: order, retreat check, fight or follow. `BOT_PERSONALITIES` sits on top of `BOT_PLAYSTYLES`. Between thinks game.js calls `brain.heldInput(plan)`. Bots see what the player's fog shows: all round, up to fog radius, blocked by walls.
2. **Mobile**: quick tap on the fire stick auto-fires at the nearest visible enemy (`_beginTapShot`). The super button is an aim stick (`_wireSuperStick`, `_updateSuperPreview`); it only calls `activateSuper()` on release, so desktop behaviour is unchanged.
3. **Phone menus**: `#mobile-back-btn` is ALWAYS shown off the main menu and each screen's own back button is hidden by CSS (`_ownBack` still finds and clicks it).
4. **fog.js**: the canvas covers only the camera's view (uv repeat/offset on a map-sized plane) and carries colour, not alpha. Its border must stay solid: clamp-to-edge stretches it over the rest of the map.
5. Removing a body from a world it does not belong to panics Rapier and wedges that world. Clear any stored body handle in `_resetPhysics`.
6. **Performance rules**: per-frame HUD code writes through `_setHidden`/`_setText` (game.js top), never directly. Anything removed from a scene is released at the next reset (`_noteSceneAssets`, `_freeUnusedAssets`); dispose is safe because three re-uploads on next draw. Fog only recasts and repaints when a view or the camera moved.

---

## 2026-11-02, fourteenth pass (Claude Code) — MERGED A SECOND COPY OF THE PROJECT

Someone deployed to dev from `C:\Users\Nojus\Downloads\TL` (commits 69eee6b, a8cdc2e, not in this repo), based on 3aa274a with the page taken from the stale `dev/index.html`. Merged three-way from deployment c6aa0edc.
- **Kept from them:** battle intro, keybind icons, camera angle picker (`CAM_PITCH_OPTIONS`), authored hitboxes, Shooting Range map, map texture blend, editor fixes, play-button hover.
- **Left out on purpose:** login wall (`auth-locked`), DEV banner, `/dev/js/` script paths, their `fog.js` (640 rays, no half-fog ring), unfinished `_muzzleFlashImg` and `BrunoExplosion` (only in their unloaded js/game.js; the image was never deployed).
- **Deploy from this repo only.** `dev/index.html` and `dev/js/` are stale: do not build a page from them. Tag `before-dev-merge-20261102` is the state before this merge.

---

## 2026-11-02, fifteenth pass (Claude Code) — SHELLS FLY UP AND DOWN

Direct-fire shells leave level guns at up to `CONFIG.SHOT_PITCH_DEG` (15) up or down. The gun model never tilts; do not use `_applyAimPitch` for this. `Game._solveShotAim` runs each frame for the player and puts `aimPitch` on the input (mouse: first thing under the cursor; stick: enemy on the stick's line, else ground ahead); bots set it in `_aimAndFire` and back away when the target is outside the wedge. `spawnShot`, `_aimImpact` and the aim line all read `_tankPitch(t)`. Mortar, flame and mines stay as they were. The shell's tank fallback hit test now checks height.

Fog smoothing (same day): `paint` draws `shownR/shownB`, a median-filtered, eased copy of the rays; `seen()` still uses the raw `reach`. The canvas centre and size snap to a grid, or edges shimmer. Teammates on screen refresh two a tick at half rays. Enemies stay shown 0.3 s after leaving view. `_prewarmEffects` builds explosion and muzzle effects during the countdown. Shadows update less often with 5+ tanks near.

---

## 2026-11-02, sixteenth pass (Claude Code) — SECOND DEV MERGE, 8 DEGREE SHOTS

Second set of dev deploys from the other copy (6b04bf0; served as 56f1fad7, newest 46621e78 is a 404). Merged only what changed since c6aa0edc, three-way against c6aa0edc: TankPick pick/VS screens are switched off (`if(false && window.TankPick)`, `VS_TIME: 0`, tank-pick.js no longer loaded) in favour of the old bottom selector restyled, Bruno sphere explosion on tank death (`js/bruno-explosion.js`), nozzle-flash image. Fixed in their code: `_muzzleFlashImgTex` stored the texture under its own method name, so the image never showed and there was no muzzle flash at all; the texture is `_muzzleFlashTexture` now and `MuzzlePop` plays until `assets/muzzle-flash-img.png` exists (it is not deployed yet). `CONFIG.SHOT_PITCH_DEG` is 8. Tag `before-dev-merge2-20261102` is the state before. Known, not fixed: a tank can rarely fall through the map at match start (the rescue puts it back; the camera shows black meanwhile).

---

## 2026-11-03, seventeenth pass (Claude Code) — THIRD DEV MERGE

The other copy deployed again (1ab6679 / fa2c456 / 30fa1c5, and to PRODUCTION as 113b6568, with its DEV banner and login wall). Took only what changed since 56f1fad7: Google Fonts link, HUD score icons + `#cash-indicator`, rounded-rectangle HP plate and per-shell segmented reload bar (tank.js, hpbar-styles.js), `VS_TIME: 3.5`, restyled bottom tank selector and the "BATTLE UI REWORK" CSS block. Their style.css is double-encoded UTF-8 throughout (lossy, cannot be decoded back): only their new ASCII-only rules were appended; never take that file whole. Tag `before-dev-merge3-20261103`.

---

## 2026-11-04, eighteenth pass (Claude Code) — ONE TANK MODEL, CARTOON FX, PLATOON 3.0

1. **One model, its own paint.** GLB tanks keep their GLB colours (`keepModelPaint` defaults to on; `false` opts a def out). The main-menu preview is a real `Tank` (`playAnims:false`, no physics) fitted to a 4.4 footprint, so menu, tank menu and battle show the same model, style and sprays.
2. **Sprays in battle** are projected in the menu's rest pose (`withRestPose` in tank-sprays.js): hull heading, turret aim, pitch and recoil live below `root`, so projecting against a battle pose put stamps elsewhere. Decals stay parented to the part they hit.
3. **Fewer draw calls per tank:** `Tank._mergeStaticParts()` (battle tanks only) merges meshes that never move relative to hull/turret, per material. Animated nodes (`_animNodes`), recoil, pitch and the turret pivot are never merged; originals are hidden, not removed.
4. **js/cartoon-fx.js**: pooled InstancedMesh sparks (shell hits fly away from the hull), toon fire/smoke with black outlines, debris and a ground ring. Used by tank deaths, `_bigBlast` and the mortar. `SparkLines.spawn` delegates to it.
5. **Fog**: rays continue over drivable slopes (normal.y > 0.55), so a tank in a dip no longer fogs its own view black.
6. **Bots** keep spacing by lane and regroup toward the team centre (`squad.mid`) when they drift too far on an advance.
7. **Platoon 3.0** (js/platoon.js rewritten, `#menu-platoon` markup replaced, `.pt-*` CSS at the end of style.css): 3 seats, chat, voice. Voice now really connects: every peer answers `peer.on('call')`; mic with echo cancel / noise suppression, device picker, push-to-talk (V), deafen, master + per-friend volume and mute, talking ring. Mic stays on in battle. The room opens on first visit to the screen, not at page load.
8. **Merge damage repaired:** a missing `}` after `.ts-nav-btn` (third dev merge) disabled every CSS rule after it, and a duplicated `#hp-wrap` line closed `#hud` early, leaving ~18 HUD elements outside it (visible over menus once the CSS works). Both fixed. bump-stamps non-ASCII baseline is now 37.

---

## 2026-11-14, nineteenth pass (Claude Code) — REAL TANK PHYSICS

Production (the other copy's c52591d) was pulled twice this pass and is the base; this is on top.

1. **One engine per tank** (`Tank._engine`): power / brake / coast / sideGrip / turnAccel / turnBrake / airControl / airDrag / tilt / suspDamp / stability / slopeLoss / recoilResist, derived from mass+accel+turn, multiplied by `CONFIG.TANK_ENGINES[id]`, overridable by `def.engine`. The hidden `slopeMul = 2.5` on gravity maps is gone: 0→top is ~1 s for a light tank, roll-out ~1 s, brake ~0.5 s.
2. **Suspension** (`Tank._suspension`): four spring rays under the collider corners carry the body ~0.3 units above the ground (half of 0.6 travel); the box collider stays as bump stop and wall contact. The body itself now pitches under acceleration/braking, rolls in turns, follows slopes and sinks on landing; the model already copies body pitch/roll, so nothing is faked. Rays start at the collider's centre height (starting at the bottom face misses the ground it rests on) and the collider's seat on the body is computed every call from world transforms (authored hitboxes sit on the body origin while `colOffY` describes the model). Only on `_allowFall` maps.
3. **Ground state** (`Tank._probeGround`): ≥2 springs touching, else a centre ray, else a 0.2 s rest rule. In the air: no drive rewrite, velocity kept, `airDrag`, throttle only nudges by `airControl`, spins carry, a landing takes speed off and rocks the nose by `stability`.
4. **Shot recoil on the real body** (`Tank.applyShotRecoil`, called from `Game.spawnShot`): `CONFIG.SHOT_RECOIL` — base 1.5, burst 8.5, grom 6.0, mortar 2.4, others ≤2; divided by `recoilResist`; ×`AIR_MULT` (2) when airborne and then written straight into the body's velocity (no track decay); on the ground it goes through `_extVX/Z`. Capped by `MAX_SPEED`; the hull rocks by `ROCK`. Verified: coolbuddy air shot dv 2.97, ground 1.49.
5. Tests were scripted through `game.input.keys` in the local browser (TDM, 14 tanks): acceleration curve, roll-out, brake, turn, a 14-unit drop landing upright, air recoil, 54 fps with 244 draw calls, zero errors. Not tested: multiplayer (netDriven tanks skip `update`, so unchanged), real player feel on every map.

---

## 2026-11-15, twentieth pass (Claude Code) — WEBGPU THAT ACTUALLY WORKS

WebGPU support already existed (Settings > renderer: Auto = WebGL 2, WebGPU opt-in; `_createWebGPURenderer` with an 8 s init timeout and a real-backend check, fallback to WebGL 2). In this repo it could not work, and on a real NVIDIA WebGPU adapter it was broken in three ways. Fixed and verified in the browser on both backends:

1. **`vendor/three/three.webgpu.js` + `three.tsl.min.js` were missing from this repo** (production had them). The import map points at them; without them `loadTSL()` fails and WebGPU can never start on our dev deploys. Same r185 build as `three.core.js` (md5-checked).
2. **Preview renderers got WebGPU materials.** Every menu/garage/results/research/editor preview has its own `THREE.WebGLRenderer`; the shared tank outline was a node material when the game ran on WebGPU, so the main-menu preview threw in `resolveIncludes` every frame (45+ errors per match start). `Tank._outlineMaterial(t, glsl)` now keeps one pool per backend; `new Tank(def, {preview: true})` and `Tank.createOutlineMesh(mesh, t, true)` take the GLSL one. Remote players' tanks also have no physics body, so "no physicsWorld" is NOT a preview signal — the flag is explicit.
3. **X-ray stripes covered the visible tank on WebGPU.** The TSL transcription lacked the GLSL vertex bias (pull 0.35 units toward the camera before `GreaterDepth`), and `WebGPURenderer` was created without `stencil: true`, so the own-tank stencil mask had nowhere to write. Both added; measured: open tank pixels identical with/without the x-ray layer, tank behind a box gets stripes.
4. **cartoon-fx outlines** used `onBeforeCompile`, which WebGPU never runs (outlines vanished). The push along the normal is now baked into a geometry copy once (`pushedGeometry`): same shape, both backends, zero per-frame cost.
5. **Tank models**: ark/predator/hellfire/bradley/striker.glb were missing (drawn as boxes) and burst/ghost/helix.glb were stale (Ghost rendered ~5x too big against production's modelScale). All taken from production; `CONFIG.MODEL_VER` 9 -> 10 so cached copies refresh. Every tank now measures 5-11 units (Cool Buddy 10.5).

Testing note: the preview pane's screenshot cannot see a WebGPU canvas; render, `toDataURL()`, and show it in an `<img>` to look at a frame. Not tested: phones, other GPU vendors, frame-time comparison under load (the pane is throttled when unfocused).

---

## 2026-11-27 — DEPLOY WORKFLOW (standing user instruction)

Two gates, in this order. They apply to every future pass, in every session.

1. **Dev push: automatic.** After a game update (any change to the files the
   game actually runs), deploy the updated build to **`https://dev.tanklg.pages.dev`**
   without asking. That is the user's own testing surface; they expect it to be
   fresh. It is a Cloudflare Pages *branch* deployment, so the live game is not
   touched by it:

   ```
   XDG_CONFIG_HOME="$APPDATA/xdg.config" npx wrangler pages deploy \
     --project-name tanklg --branch dev --commit-dirty=true
   ```

   Run it from the project root with `wrangler.toml` present and no directory
   argument (the toml supplies `pages_build_output_dir` and the `DB` binding;
   a directory arg drops the `functions/` bundle). The first deploy of the
   branch creates the `dev` alias; later deploys move it. The same build is
   also reachable at `https://dev.tanklg.pages.dev/dev/`, which is the old
   `/dev/` page — but the branch root is the real testing URL.
   `https://tanklg.pages.dev/dev/` is NOT updatable on its own: it lives in the
   production deployment (the user was told this and chose the branch alias).
2. **Production push: only on the words "push to main".** Nothing else — not
   a "quick verification deploy", not because the change is small, not because
   a bug looks fixed. When they say it, the same build goes to BOTH the dev
   branch AND `https://tanklg.pages.dev` (deploy `--branch main`).

Never deploy production on your own initiative. If a change is ready and the
user has not said "push to main", stop after the dev push and say so.

---

## 2026-11-28 — GROUND MASK RULE (user instruction — keep it)

**If a map texture is black-and-white, it is GROUND, whatever it is called.**
A GLB map's floor is often authored as a mask: one black-and-white texture where
the light areas are the paths and the dark ones are everything else. Drawn as an
albedo that is a zebra floor — which is how Kaukaz and Dreamland shipped.

The rule lives in `World._recolorGroundMask` / `World._groundMaskVerdict`
(`js/world.js`) and runs on **every** map, on every mesh with a texture:

1. **The pixels decide, never the name.** Sample the texture on a 48×48 copy.
   If ≥95% of pixels are grey (max−min channel ≤ 10) **and** the luminance range
   is ≥90 (real black *and* real white), the texture is a GROUND MASK.
2. **The name is a hint, not a veto.** A texture/material named
   grass / ground / terrain / floor / mask / land counts as ground as well; the
   colour ramp still only runs on a grey one (a colourful grass texture is
   already grass).
3. **Grey without contrast is not a mask.** Cargo's `texture_07` is 100% grey
   and nearly uniform — a dark panel. Leave it alone.
4. **Recolour: black → grass green `(74,124,42)`, white → brown path
   `(138,106,74)`**, smoothstepped between, ±4 of noise. The source texture's
   wrap/repeat/offset/flipY/colour space are COPIED onto the new one, or the
   mask lands mirrored and tiled differently from the floor it replaces.
5. A map that ships real grass and dirt images (Fields) blends through those
   instead — but never when the "grass" image is the mask itself.

**The map pictures must follow the rule.** `assets/maps/minimaps/<id>.webp`
(square, straight down, orthographic) + `<id>.json` (the world rect it covers)
are what the in-battle map draws under its live overlays; `assets/maps/previews/
<id>.webp` are the 1600×900 vote cards. Both are rendered by the game itself, so
after changing a map, the ground rule, or the roster, regenerate them with
`node tools/minimap-capture.mjs` (it starts the receiver and prints the snippet
to paste into the game console on a local `python -m http.server 8123` page).
Don't hand-edit those images; a stale one is a black-and-white floor on screen.

**What the picture has to be (2026-11-29).** A top-down render of the real map,
not a diagram of it: no shadowless flat colour and no map sitting in its own
base plate. So the capture
  1. crops to the floor the ground rule found — `_recolorGroundMask` marks the
     meshes it recolours with `userData.tkGround`, and the picture frames those
     (falling back to the whole model when the floor is under 60% of it),
  2. scans the render once and trims to whatever is not void grey, so a floor
     mesh that reaches past the visible map cannot leave the map an island,
  3. renders with the shadow map ON, from the map's own sun dropped to a 46°
     elevation (a chase camera's 60° casts nothing you can see from above) and
     with the hemisphere/fill lights halved for the shot, because ambient is
     what flattens a top-down picture,
  4. stamps anything that renders pure black to the void grey `#2b3034`, and
     uses that same value as the clear colour, the in-battle canvas fill
     (`World.renderToCanvas`) and `#bigmap-canvas`'s CSS background.
The rect in `<id>.json` always travels with the picture: it is what puts tank
icons, the zone and the airdrop on the right pixels, so a crop that misses it is
a map that points at the wrong tank.

---

## 2026-11-28 — THE VERSION STAMP (user instruction)

Bottom-left of the main menu: `<div class="main-menu-version" id="main-menu-version">`
in `index.html` (inside `#menu-main`, so every other screen hides it with the
menu). Nothing reads it; it is the one place a version is printed.

**Starts at `v0.03`. Every BIGGER patch adds +0.1: `v0.03 -> v0.13 -> v0.23`.**

A "bigger patch" is a change a player can see — a new map, a new mode or screen,
a rework of one, a rule that changes how something looks or plays. Small fixes
and internal work do not move it. Bump the number in the same commit as the
change, and say what that version covers in the comment above it.

The file carries a UTF-8 BOM and a non-ASCII budget that `bump-stamps.mjs`
checks (53 chars right now): keep new comment text ASCII, or the check fails.

---

## 2026-11-28 - PERFORMANCE: HOW A WEAK DEVICE GETS ITS 60 (user instruction)

Goal: 60 fps on ordinary phones at low, ideally at default, with no visual cost
on a device that can already do it. Owner allows a loading screen up to 8 s.

**Measured reality of this build** (battle on Kaukaz, 10 tanks, this PC):
gameplay JS is ~1.6-2.7 ms a frame; the frame is GPU/fill and draw-submission
bound (198 draw calls, 53k triangles, 94 programs, 512 shadow map every 3rd
frame, ink + FXAA chain). Do not spend a pass hunting JS hotspots first.

**The two mechanisms, both in `js/game.js`:**

1. *The quality ladder* (`_qualityLevel()` + the block in `_step`). Order is
   cost-per-pixel, never cost-per-looks:
   L0 full -> L1 FXAA off + shadows every 4th frame -> L2 shadows off ->
   L3 ink off -> only THEN does the pixel-ratio governor lower resolution
   (its down-step is gated on `_qLevel >= 2`). Entered after two consecutive
   900 ms reports of a missed median AND >26% dropped frames; left after ~5
   clean seconds (6 s dwell). A device holding 60 never leaves L0.
2. *The 60 Hz pacer* (`HOLD60_GAP`, `_hold60`). A 90/120 Hz panel is only paced
   when its own fast percentile says it is asking for more than the frame can
   give (fast < 9.5 ms, median 11-22 ms). dt comes from the frame that ran, so
   the sim advances by wall-clock time either way.

Also in this pass: `renderer.debug.checkShaderErrors = false` (94 program
validations removed from load), and the last per-frame array allocation in
`_update` (the victory test) replaced by a counter.

**Rules for future perf work:** never lower pixels to fix a frame that effects
can fix; never let the default picture change on a device that holds 60; measure
with `window.__perfStats()` and the in-battle overlay (`L<n>` and `60 cap`
suffixes), and prefer counters (draw calls, programs, passes) over wall-clock
frame times, which in a headless/preview tab are paced by the compositor and
tell you nothing.

---

## 2026-11-28 - MOBILE AIM IS A POINTER (`js/game.js`, `js/input.js`, `js/config.js`)

Owner instruction: "make for mobile the same aiming system as for pc, that they
could aim in z axis too ... add second crosshair like on pc and do not limit
distance of moving him".

- The right stick is no longer a bearing. `Input.getTouchInput()` now also
  returns `turretX/turretY` (the knob's own -1..1 position, dead zone and max
  clamp already applied), and `Game._update`'s touch branch turns them into
  `_touchCrossX/_touchCrossY`.
- **SUPERSEDED 2026-11-30 (owner instruction).** This first shipped as a RATE
  control (`TOUCH_AIM_PX_PER_S`, 1150 px/s, no radius, position kept on
  release) and the owner rejected it: the crosshair slid "like ice", left the
  view and never came back to the tank. See "THE AIM RING FOLLOWS THE FINGER"
  at the end of this file — the mark is a POSITION control inside a disc, and
  it comes home on release. Do not restore the rate control. `TOUCH_AIM_PX_PER_S`
  is now unused (kept only so an old settings object cannot break).
- The gun follows that crosshair through `_solveShotAim(t, false, yaw, ndcX,
  ndcY)` - the same raycast the PC mouse uses - and on touch its solved pitch is
  written to `_aimPitch` (the value `_tankPitch` fires with and the input message
  carries to the host). Skipped when `shotAim.failed` so a ray that leaves the
  world holds the last elevation instead of dropping to level.
- Two marks, as on a PC: the aim ring is `#strategic-reticle` moved by
  `_placeTouchRing()` (called every frame from the touch branch, and from
  `_placeFollowRing()` when follow-turret is on), and `#impact-reticle` marks
  where the shell actually lands.
- Follow-turret must NOT chase the solved aim on touch: aim -> camera -> ray ->
  aim is the same feedback loop the dynamic camera documents. The camera is held
  where it is (`_dynTurretTarget = camAngle + PI`) and the finger aims inside
  that view.
- The quick-tap assist keeps the OLD touch solve (`_tapShotAim`): it turns onto
  the nearest visible enemy and fires there, so the crosshair solve steps aside
  while it runs.
- PC is untouched: the solved pitch is applied for `touchPointer` only.

---

## 2026-11-29 — THE CAMERA ARRIVES AT A SPAWN, IT DOES NOT TRAVEL TO IT

Reported as "my camera spawns in another place, I don't see my tank in the
centre, and I need to reload — and even then it is not 100%". The follow camera
eases toward the tank every frame (`camera.position.lerp(camTarget, _camLerpK)`),
which is correct ONLY when the camera already starts near it. At a spawn it does
not: the camera is wherever the menu or the previous battle left it, and on a
slow load the hull exists for seconds before the intro starts.

Rules now in `js/game.js`, all of them one line, none of them optional:

1. `_snapCameraNext = true` on the first spawn alignment (`_alignSpawns`, only
   while `_spawnsAligned` is false), in `_spawnLocal`, and on a local tank's
   respawn. `_updateCountdownCamera` consumes it as well as the battle camera,
   so the countdown cannot spend its intro crossing the arena either.
2. Both camera rigs also snap when the camera is more than
   `Math.max(camDist * 2, 120)` from its target. That is not a camera move, it
   is the tank appearing somewhere else — a map change, a recovered hull, or a
   load that stalled with a stale pose. It cannot fire during normal play: a
   following camera stays within one view distance.

Verified by forcing the camera to (0, 33, -80) with the tank ~490 units away and
stepping one frame: the camera lands on its target and the hull projects to
NDC (0, -0.12) — centred, just below middle. A nearby camera (12 units off)
still eases instead of snapping.

---

## 2026-11-29 — PHONE DRIVING IS EIGHT DIRECTIONS (owner instruction)

"there is a driving joystick so now there is 360 let's say points but can you
leave only 8 ... 8 parts by 45 degree angle ... forward, forwardleft
forwardright right left rightback leftback back but do not change visual design"

`Input.getTouchInput()` (js/input.js) snaps the DRIVE stick's direction to the
nearest of eight 45° sectors and hands the tank that sector as a BUTTON: the
axis goes to ±1, scaled by how far the stick is pushed, so the thumb still sets
speed. Up is throttle +1, right is turn −1, and the four diagonals are both at
full value. The knob is NOT snapped and nothing in the CSS changed — the knob
still follows the finger, only the command to the tank is quantised.

Two details that are load-bearing:

* **Hysteresis, 7°.** Without it a thumb resting on a sector border re-picks a
  direction every frame and the hull shakes. A sector has to be left by more
  than `DRIVE_STEP/2 + DRIVE_HYST` before its neighbour takes over.
* **`_driveSector` resets to null at rest**, so the next drag starts from
  whichever way the thumb is actually pointing instead of the last sector.

The AIM stick is untouched: it is the mouse-like pointer (see MOBILE AIM IS A
POINTER). Keep the two sticks' behaviour separate — the drive is discrete, the
aim is continuous.

---

## 2026-11-30 — TWELVE DIRECTIONS, A RING THAT FOLLOWS THE THUMB, HEADING ARROWS, SELF-REPAIR

Owner instruction (one message, four things): "make sure after i think game
crashed ... game actually heals itself u would better wait one more second
instead of playing broken game"; "aiming: i want the same like in brawl stars it
actually follows where you aim ... now there is one but he disappears of my view
the movement of him is like sliding on ice it does not return in your tank after
you release joystick"; "make 12 driving rotation buttons/points instead of 8";
"add > and it should show which direction you are heading but if you rotate in
place so use that refresh icon these arrows should appear in front of that tank
side to which tank is rotating or moving".

### 1. Twelve drive directions (`js/input.js`, `Input.getTouchInput`)

`DRIVE_SECTORS = 12`, 30° apart, 6° of hysteresis past each sector's 15° edge,
`_driveSector` cleared at rest. The sector's own unit vector is normalised so
the DOMINANT axis is exactly 1 (a 30° push = full throttle + 0.577 turn, 45° /
60° stay distinguishable) and multiplied by the stick's distance, so speed is
still the thumb's. `Math.round(cos)` is gone — it only produced 0/±1 for
multiples of 45°.

### 2. The aim ring follows the finger (`js/game.js`, `js/css`)

- `_touchCrossX/_touchCrossY` are now a POSITION control: the ring sits at
  `stick × AIM_R` (0.42 of the shorter screen side, so it can never leave the
  view), with `1 - exp(-26*dt)` smoothing (~40 ms) while held and `-10*dt`
  (~250 ms) to glide home on release. The old rate control is gone.
- The gun is solved from the ring only while `_touchAimLive` (finger down and
  the stick past its own 0.3 dead zone). At rest the ring is on the hull, and
  solving there would raycast into the ground under the tank; instead the turret
  HOLDS the bearing it was left on.
- `css/style.css` used to carry `body.is-mobile #strategic-reticle{display:none}`
  ("never on touch"). That hid the phone's aim mark completely — the ring was
  built, positioned and invisible. Mobile now hides it under menus/overlays
  only (the later rule already does that), and the touch branch forces it up.

### 3. Heading arrows (`Game._initDriveGuide`, `_updateDriveGuide`)

Three flat chevrons in front of the nose along the direction of TRAVEL (behind
the tank when reversing), and one rotation arc beside the hull on the side the
nose swings toward when turning with little throttle. Flat planes, not sprites:
the camera is top-down and a billboard keeps its screen orientation while the
hull turns under it. `rotation.x = -PI/2` lays the plane down and
`rotation.z = heading + PI` (+PI more in reverse) points texture-up along the
nose — verified numerically (dot of the transformed +Y with the forward vector
= 1). depthTest is OFF so slopes cannot eat them; they sit outside the hull.
Fed by `this._touchDrive` (written only in the touch branch) and shown only when
`input.isTouchDevice` and a match is live.

### 4. The game repairs itself (`js/crash-guard.js`, `js/game.js`)

- `CrashGuard.heal(reason)`: shows one short line, waits 1.4 s, then reloads
  fresh (`?fresh=`). One repair per cooldown, shared with the boot watchdog, so
  an unfixable crash still ends on a message instead of a reload loop.
  SessionGuard's resume walks the player back into their match.
- Two uncaught errors in ten seconds **while a battle is running** now heal
  instead of only offering a RELOAD button; outside a battle the message is
  unchanged.
- `Game._maybeSelfHeal(count)`, called from the three FREEZE-GUARD handlers,
  heals on the THIRD consecutive frame failure — one bad frame stays invisible,
  three means the loop is running on the state that killed it.

### 5. The aim button is a yellow crosshair (2026-11-30, later the same day)

"look it should use darkgray and yellow colors and be minimalistic ... aiming
button is filled in yellow with crosshair icon made of darker yellow and frame
of joystick dark gray with 30% opacity".

`css/style.css` section "BATTLE CONTROLS 2.3" (the last block in the file)
overrides **`#joystick-turret` only**: 4 px `rgba(38,42,48,.30)` frame, flat
`#f7cf3d` knob with no rim, and a `#c0910f` crosshair painted into
`.joystick-knob-icon` (four ticks + a centre point, all percentage-sized so it
scales with the stick). The 2.2 green reticle rings, dial ticks, black rim and
offset shadow are switched off for this stick with `content:none` /`box-shadow:
none`, not deleted — the DRIVE stick and the super aim stick still use 2.2, so
leave those rules alone. `TouchJoystick` builds the empty `.joystick-knob-icon`
child for both sticks; only the turret has CSS for it.
---

## 2026-12-02, twenty-first pass (Buffy) — SETTINGS REBUILT AS FIVE SCREENS + COMBAT

Owner request: "rework fully ... make sure every section and setting stay but css
style and layouts all that visual stuff you need to rework that each section was
actually seperated not like now in every section there is options from controls
section", game style, "not overfilled", plus a new COMBAT section (joystick
style, aiming, x-ray, view range) and "5 actually different but still cartoon
styles ... allow to select different styles for driving and shotting and make
every your created style to support color changing".

1. **`index.html`** — `#menu-settings` now holds five authored tabs whose
   buttons carry `.st-ico` + `.st-txt b/em` (icon + label + one-word subtitle):
   CONTROLS, COMBAT, CAMERA, GRAPHICS, OTHER. One panel each:
   `#tab-controls|combat|camera|graphics|other`, every panel tagged
   `data-layout="cards"` and built from titled cards (KEY BINDS / STICK STYLE /
   AIMING / X-RAY / VIEW RANGE / CAMERA ANGLE / ZOOM / MOTION / TOUCH CAMERA /
   QUALITY / OFFLINE / TUTORIAL / FEEL / LOOK / HUD / RENDERER / NETWORK).
   CONTROLS holds binds only — that was the actual bug: every section used to
   list the control rows as well.
2. **The old decorators had to learn to stand down** (`js/menu.js`).
   `_decorateSettingsTabs` used to rebuild the tab labels from a hardcoded array
   and flatten anything authored; it now returns early when the tab already has
   `.st-txt`. `_decorateSettingsCards` re-wrapped hand-laid panels into generic
   cards; it skips any panel with `panel.dataset.layout === 'cards'`. If you
   restructure the settings markup again, keep both guards or the new layout is
   silently rebuilt into the old one.
3. **`_cardifySettings` / render maps** — `_renderCameraSettings` maps the real
   settings into the camera cards (Camera Angle → ANGLE, Wheel Zoom → ZOOM,
   Camera Rotation/Zoom → ZOOM, Motion Blur/Trail Style → MOTION);
   `_renderOtherSettings` maps OFFLINE/TUTORIAL/FEEL/LOOK/HUD/RENDERER and hosts
   the existing `#net-settings` inside a NETWORK card. `#camera-settings` and
   `#other-settings` are bare `display:contents` containers so the cards stay
   siblings of the grid. `_renderCamSettings` toggles `.is-empty` on
   `#card-touch-cam` on a device with no touch.
4. **COMBAT — five joystick skins, picked and coloured separately.**
   `Menu._stickSkins()` lists `crosshair`, `pad`, `ring`, `octagon`, `dual`
   ("Gunsight"); `_renderJoystickSettings()` draws two rows (DRIVING /
   SHOOTING), five tiles each (`data-skskin` + `data-slot`) plus a colour input
   per row (`data-skcolour`), and saves immediately on click
   (`saveSettings()`). Defaults: drive `dual`, aim `crosshair`.
   `Input.applyStickAppearance(settings)` (`js/input.js`, called after the touch
   sticks are built and from `Game.applySettings`) writes
   `dataset.skin` + `--sk-col` on `#joystick-move` / `#joystick-turret`. The
   skins are **pure CSS** — `#joystick-*[data-skin="..."]` rules in
   `css/style.css` ("BATTLE CONTROLS 2.4"), every colour derived from
   `--sk-col`, and the picker previews (`.skpre[data-skin]`) duplicate the same
   shape rules so the tile looks like the real stick. Add a skin by adding a
   `_stickSkins()` entry + one `[data-skin]` block per side.
   New saved keys, whitelisted in `js/config.js` (with hex-guarded fallbacks in
   the catch branch): `stickDriveSkin`, `stickAimSkin`, `stickDriveColor`,
   `stickAimColor`.
5. **`css/ui-pro-settings-cartoon.css`** — appended "SETTINGS 3.0": hatched
   charcoal backdrop, chunky tab rail with an active amber chevron, 2 px black
   outlines + offset shadows on cards, `.seg/.seg-opt` segmented rows, cartoon
   range/colour inputs, the `.sk-*` picker, a <=900px rail→strip responsive
   pass and no-overflow guards. `ui-pro.css` still carries the old blue settings
   theme whose `#menu-settings .set-card ...` selectors outrank the shell, so
   the block ends with the same declarations repeated at equal depth — keep
   that override tail in step with anything you change above it.
6. Verified in Chromium against the real page: five tabs with their own labels,
   CONTROLS = 1 card, COMBAT = 4 titled cards, CAMERA = 3 + TOUCH CAMERA,
   OTHER = 7 incl. NETWORK, zero horizontal overflow at 430x900 and desktop;
   clicking `pad`+`ring` changed `Menu.settings`, the live stick datasets and
   `--sk-col`; a colour change repainted the stick and its tile live; after a
   reload `tankparty_settings` held the chosen pair and the right tiles were
   active. Version v0.73.
---

## 2026-12-02, twenty-second pass (Buffy) — CUSTOM HUD LAYOUT + BATTLEFIELD CAPTURE

Owner request: in Settings > Controls add an option where you "see the live
battlefield" and move the UI buttons to build your own layout, with a size
control that has limits, hitboxes that can never stack, save-and-use, working on
PC and phone, a battlefield picture taken automatically by pointing a camera at
a bot and keeping the cleanest frame (UI hidden), and a button that puts the
original layout back.

1. **`js/hud-layout.js` (NEW)** — the whole feature. A registry of the eight
   widgets a battle actually draws:
   `#minimap-btn, #menu-btn, #speed-readout, #hp-wrap, #score-strip,
   #cash-indicator, #super-wrap, #gear-wrap`. Nothing is invented and nothing is
   cloned: **the editor shows the real elements** by putting `#hud` on top of the
   backdrop (`#hud.hud-editing`) and hiding every other child with `visibility`.
   There is therefore only one set of buttons and the editor cannot drift from
   the battle.
2. **Saved shape** (`settings.hudLayout`): `{v:1, on, items:{key:{x,y,s}}}`
   where x/y is the widget's CENTRE as a fraction of the viewport and s its
   scale. `on:false` (or no items) leaves the responsive CSS alone, which is what
   every player who never opens the editor keeps. `sanitizeHudLayout()` in
   `js/config.js` is the only gate from localStorage to the battle: unknown keys
   dropped, coordinates clamped to 0..1, scale clamped to **0.7..1.4**; the same
   defaults were added to the catch fallback. Applied by
   `Game.applySettings` (`try { HudLayout.apply(s) }`) as inline
   `left/top/right/bottom/transform` with `!important` — the phone rules for
   super/gear set those with `!important` too, and only an inline `!important`
   beats them.
3. **THE HUD IS display:none UNTIL A BATTLE STARTS** — the trap of this pass.
   Every rect measures 0x0 then, so a fit/clamp pass dragged every widget to
   (0,0) (one build really did park Super in the corner). `apply()` now skips
   measurement-dependent fitting when a box is 0x0, and a one-shot
   MutationObserver on `#hud`'s class re-applies the layout the moment the HUD is
   shown (this is also why a programmatic battle start, which never calls
   `applySettings`, still gets the layout). Keep both guards.
4. **No stacking, three layers of it**: dragging refuses a position that does
   not clear every other widget by 4px (snap back to the last legal spot);
   scaling refuses a size that would collide ("Too big for that spot - move it
   first"); and opening/applying a layout runs a fit pass — small axis steps
   first, then a nearest-first sweep of the whole screen — so a layout saved on
   a phone cannot land as a pile on a desktop. Widgets are also kept fully
   on screen (the toolbar counts as an obstacle, or the bottom row would be
   unreachable behind it on a narrow window).
5. **Editor chrome** lives in `css/ui-pro-settings-cartoon.css`
   ("HUD LAYOUT EDITOR 1.0"): `#hud-editor-bg` 100, `#hud` 200,
   `#hud-editor-bar` 300, hatched battlefield with a vignette, cartoon toolbar
   with the selected widget's name, a 70..140% slider and RESET / SAVE / EXIT.
   Bar is top-centre on desktop and a bottom sheet under 640px. The entry points
   are the two buttons on the new `#card-hud-layout` in the CONTROLS panel
   (`#btn-hud-editor`, `#btn-hud-reset`), wired in `js/menu.js` with
   `Menu._renderHudLayoutCard()` printing "Original layout" or "Custom layout:
   N buttons placed".
6. **RESET means original**: the editor's RESET returns every widget to the
   positions measured from the battle's own CSS on that device (fitted if one
   was half off-screen) and saving then stores `on:false`, so the battle goes
   back to plain responsive CSS — not to a "custom" copy of the defaults. The
   card's RESET does the same from outside the editor.
7. **The battlefield picture** — `tools/hud-backdrop-capture.mjs` starts a bot
   battle on a real roster map, flies a private camera (its own renderer, so the
   DOM HUD cannot appear) across the map from outside each bot toward the map
   centre, and keeps the first frame that passes: the bot in frame, no wall
   within 18 units of the lens, no wall between camera and bot, mid brightness
   and real contrast. For the shot it sets the sky pale blue and drops the fog
   (the void past a map edge renders black under the game's top-down camera) and
   hides the x-ray shell, the damage ghost and the world-space sprites/lines, so
   no hull is drawn as a ghost. Writes `assets/ui/hud-layout-bg.webp`
   (1600x900). It prints the snippet AND serves it at
   `GET http://127.0.0.1:8793/snippet`, so the page can run it with
   `eval(await (await fetch(...)).text())`. MapVoting is a **bare global**, not
   `window.MapVoting` — reading `window.MapVoting` silently skipped the map and
   rendered the grey test platform.
8. Verified in the browser at 1280x800 and 430x844: the editor opens with zero
   overlaps and nothing off-screen from a deliberately piled 8-widget layout;
   dragging one widget onto another is refused; a touch-style drag moves a
   widget; scale clamps to 140% and refuses a colliding size; SAVE persists
   (`tankparty_settings.hudLayout`), the card shows the custom state, and a
   reload keeps it; a battle then draws every widget at its saved spot with no
   overlaps and fully on screen; RESET (editor and card) clears the inline
   styles and stores `on:false`; EXIT restores the settings screen with no
   leftover classes on `#hud` or `body`.

## 2026-12-02, twenty-third pass (Buffy) — BUG SWEEP BEFORE PUSHING MAIN

The HUD editor was feature-complete, so this pass worked the open list in
`bugs.md` instead of adding anything, and fixed the concrete, verifiable items:

1. **`stats` was not whitelisted** in `loadSettings()` — the single reason the
   profile always read 0 battles / 0 victories / 0s played. Whitelisted and
   sanitised (`battles`, `wins`, `kills`, `assists`, `damage`, `playSec`,
   `createdAt`), with the catch fallback updated. `ownedStyles` / `ownedPaints`
   are whitelisted for the same reason (the ownership mirrors were dropped).
2. **One cache stamp per build.** `tools/bump-stamps.mjs --all` rewrites every
   local js/css reference in `index.html` to one stamp; 54 were older than their
   files and 8 were epoch numbers. The regex now also accepts the leading-slash
   form (`'/js/login-gate.js?v=...'`), which the old one skipped silently. Run
   it before every deploy.
3. **No 404 on boot in production.** `api/maps/custom` is a route of the local
   match server only; `js/map-voting.js` asks for it only on its default port
   (18123), not on Cloudflare Pages or a plain static preview.
4. **Shop backdrop**: `assets/shop/background.png` never existed and the
   localStorage shop copy kept returning it. `saves/shop.json` is `null` now and
   `SHOP_DATA._cleanBackdrop()` maps the known-missing default to "no backdrop".
5. **Published backup removed**: `js/game.js.bak.console-applied` (703 KB, both
   the root and `cf-dist` copies) is gone and `.bak` names are excluded from
   `tools/build-offline-manifest.js`, so it cannot ride in the offline pack.
6. **HUD editor**: the drag record now stores `pointerId` (the capture set in
   `_beginDrag` was never released), and the dead `classList.add` in `open()` is
   gone.

Gates: `bump-stamps --check` (BOM, 53 non-ASCII, 89 stamps on 20261202),
`health-check` (all pass), `deploy-gap-check` (285 files),
`build-offline-manifest --check` (485 files, 106.6 MB), `node --check` on every
edited script. In the browser: boot with no failed request, settings opens its
five tabs, the HUD editor opens with all eight real widgets, a drag moves the
map button, SAVE persists it, EXIT returns to settings, the card's RESET stores
`on:false` and clears the inline styles, and profile stats survive a reload.
