# Error list — audit of 2026-11-26

Scan of the deployed tree (`index.html`, `js/`, `css/`, `sw.js`, `functions/`) plus
the live site at `https://tanklg.pages.dev`. Severity: **high** = affects players
now, **medium** = wrong behaviour or wasted bytes, **low** = cosmetic / hygiene.

## Open

| # | Sev | Error | Evidence | Fix |
|---|-----|-------|----------|-----|
| 1 | high | **50 cache stamps are older than the code they point at.** A returning browser keeps its old copy of those scripts/styles, so it can run a mix of two builds. Worst cases: `js/xray.js` stamped `20261008p` but changed 2026-11-15; `js/net.js` `20261025c` vs 2026-11-12; `js/base-defend.js` `20261027e` vs 2026-11-26; also `config, cartoon-fx, models, world, hpbar-styles, motion-blur, tank-sprays, tank-styles, projectile, input, bot, drag-scroll, ink-outline, svg-icon, nameplate-dom, upgrade-tree, graphics-settings, steal-flag, map-voting, autoreload-hud, tutorial, track-trails, physics-tuner, prototype-park, render-live-test, net, net-cursors, rtc-net, session-guard, roster-factory, payments, sandbox-room, dev-commands, map-importer, missions, shopdata, tank-paints, muzzle-pop, video-vfx, water-shader, water-tsl, bullet-trail, session-guard` and `css/results, ui-pro-picker, ui-pro-settings-cartoon, render-live-test`. | `git log -1 --format=%cs -- js/<file>` vs the `?v=` in `index.html` | Bump every stamp to a build-wide value (or generate them) and add the check to `tools/bump-stamps.mjs` |
| 2 | high | **The whole repo root is published.** `/dev/` serves a complete, stale alternate game page (121 KB, "DEV PREVIEW" banner, September stamps) and `/cf-dist/` a 33 MB duplicate build. `/archive/`, `/test/`, `/scripts/`, `/tools/`, `/prototypes/`, `/saves/`, `/server/`, `/worker/`, `/clan-api-worker/`, `/MTL_project_TS/` (19 MB second Vite app) are all reachable (HTTP 200). | `curl https://tanklg.pages.dev/{dev,cf-dist,archive,test,scripts,tools,saves,docs,MTL_project_TS}/` → 200 | Deploy a staging directory (or make `wrangler.toml` point at one) instead of `.`; keep only the runtime tree |
| 3 | medium | **A 703 KB source backup ships and is downloadable**: `js/game.js.bak.console-applied` → 200, and it is listed in `offline-manifest.json`, so the offline pack downloads it too. (`cf-dist/js/` has a second copy.) | `curl -I .../js/game.js.bak.console-applied` | Delete it; add `*.bak*` to the deploy ignore (already in `.gitignore` for git only) |
| 4 | medium | **Ten scripts in `js/` are loaded by nothing**: `items, loader, sprite-pool, shell-trace, neon-dash-map, missions-bg, local-reset, bullet-trail-contrail, flamethrower-effect, garage-editor`. Two are still called behind guards that are always false, so the feature is silently dead: `window.MissionsBG` (missions briefing particles) and `FlamethrowerEffect`. | `grep -L js/<file> index.html`; `js/missions.js:457` | Delete them, or load the ones whose features are meant to exist |
| 5 | medium | **`assets/shop/background.png` does not exist** but is the shop editor's default backdrop (`js/editor123.js` placeholder) and the value in `saves/shop.json`, so a shop with the default backdrop requests a missing file. | reference scan | Ship the image or clear the value |
| 6 | low | **`GET /api/maps/custom` 404s on every boot.** It exists only on the local `server/mpserver.js`; `map-voting.js` documents the static-host 404 as an intentional silent skip, but the browser still logs a failed request on every page load. | `performance.getEntriesByType('resource')` on production | Skip the fetch when the page is not served by the local server |
| 7 | low | **Two `<img src="">` placeholders** in `index.html` (`shop-buy-image`, `shop-receive-image`) load an empty source; they render as broken/hidden until JS fills them. | `index.html:964,1022` | Use `hidden` + no `src`, or a 1×1 data URI |
| 8 | low | **Misleading dead paths in comments/examples**: `assets/models/model.gltf` (GLTFLoader example), `sounds/ambient.ogg` / `sounds/song.ogg` (three.js examples), `assets/vfx/explosion.mp4` (`js/video-vfx.js` usage example — the real clip is `assets/vfx/TL_vfxexplosion.mp4`). | reference scan | Point the examples at real files or drop them |
| 9 | low | **Known-open items in `bugs.md`**: #40 the match update loop swallows exceptions (`FREEZE-GUARD`, logged at most 5×), #44 player-authoritative netcode fix lives only in `dev/` and was never promoted (two-device test outstanding), #46 `dev/js/game.js` `spawnShot` used an undeclared variable. | `bugs.md` | Track / fix separately |

## Fixed during this audit

| # | Error | Commit |
|---|-------|--------|
| A | `js/editor123.js` defined `_parseModelData` **twice** in one object literal; the second silently won and had lost the "parse produced no scene" guard and the parse-error log, so an unusable model was cached as `undefined`. | `ac14121` |
| B | `js/garage-editor.js` had the `state.mode === 'time'` branch **twice** — the first copy rendered the lights panel, so the Time-of-day panel was unreachable. | `ac14121` |
| C | Missing-asset requests: `assets/menu.mp3`, `assets/shop/shop.mp3`, `assets/1.mp3` (real `Audio.playMusic` calls), `assets/muzzle-flash-img.png` (dead picture-flash path incl. prewarm/updater/cleanup), plus the `skull.png` / `glb_data.js` names in comments. | `a1ce2f5` |

## Checked and clean

- `node --check` on every game script (only the ESM `js/loader.js` skipped).
- ESLint static-defect rules (duplicate keys/args/else-if, unreachable code, self-compare/self-assign, constant binary expressions, unsafe negation/optional chaining, NaN/typeof misuse) — only A and B above were real.
- Cross-file `no-undef`: every remaining hit is a guarded optional global (`GS`, `AUTH_API`, `nakamajs`, `RTCPeerConnection`, `GLTFExporter`, `SessionGuard`, `RosterFactory`).
- All eight stylesheets brace-balanced; no stray `}`.
- No duplicate `id` at runtime, no dead `href="#…"` anchors; all JSON parses; PWA icons exist.
- No secrets or credentials in any publicly served file.
- No unreferenced files under `assets/` (0 by name).
- Live boot reaches `Ready!` with 79 scripts and `Game/Net/Tank/CrashGuard` defined.

## Not tested

A full match: the automated browser tab is backgrounded, `document.visibilityState`
is `hidden`, so `requestAnimationFrame` is throttled and the match stalls at
"Placing spawns" without an exception. Menus, gamemode select, PLAY and the map
vote were exercised; the battle itself needs a visible window or a phone.
