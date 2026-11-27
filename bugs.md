# Known bugs — open list

Everything below is **known and still not fixed** in this repository
(`C:\Users\Arijus\OneDrive\Desktop\tanklegends`, branch `main`, checked against
commit `0d2b4d9`, 2026-11-27). Only open items are here; the earlier bug history
(fixed, reverted and previously reported open items) is archived in
[`docs/bugs-history.md`](docs/bugs-history.md) with its original numbers.

Severity: **P1** = players hit it now · **P2** = a feature is broken or wrong ·
**P3** = deploy / repo hygiene, no player-visible symptom yet.

| | Count |
|---|---|
| P1 — players hit it now | 3 |
| P2 — broken or wrong behaviour | 6 |
| P3 — deploy / repo hygiene | 3 |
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

1. **Upgrade screen rework (2026-11-27)** — the 20-gear maze tree, horizontal
   layout toggle, class-locked cards and custom cards were verified by a Node
   harness (20 gears on every path for every hull, 25-gear cap, class
   visibility) and `node --check` only. Nobody has looked at the rendered screen
   since.
2. **First-visit guides (2026-11-27)** — Store / Collections / Missions / Codes
   overlays and the Workshop auto-help were checked with a DOM-stub harness
   (data, word budget, wiring) but never rendered. Animation timing, the
   white-on-gold store pill and the phone layout are unconfirmed.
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

Not a bug: `bump-stamps --check`, `health-check` (15/15), `deploy-gap-check`
(286 files) and the offline-manifest check all pass on the current tree.
