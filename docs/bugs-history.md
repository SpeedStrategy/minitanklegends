# Bugs found — historical record

> This is the archive of every bug found up to 2026-11-26, including the ones
> that are fixed. **The current open list lives in [`../bugs.md`](../bugs.md).**
> Numbering here (#1–#102) is referenced by commits, AGENTS.md and
> `error-list.md`, so it is kept as it was.

Every bug found while working on Tank Legends (Oct 25–26, 2026), with
where it was and what happened to it. Status: **Fixed**, **Open** (known, not
fixed yet) or **Reverted** (a fix that caused problems and was rolled back).

Most were already in the game before these sessions; the few I introduced
myself are marked *(mine)*.

## Matches and game modes

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 1 | Bots never fired at anyone in any team mode: the "is this an ally?" check compared a bot's team with **itself** (`me.team === me.team`), so every tank looked like a teammate. Every match ended 0 damage / 0 kills. | `js/bot.js` `_sweep` | Fixed |
| 2 | Bots had no objective in Capture the Circle — with no enemy in sight they wandered randomly, so teams never met and nobody stood in the zone. | `js/bot.js` | Fixed |
| 3 | Base Defend bots froze: `const target` was reassigned to the enemy base, which threw on every think, and the error was swallowed. | `js/bot.js` `decide` | Fixed |
| 4 | Base Defend bots treated the base like a tank (look for cover, peek, hold) and never advanced on it. | `js/bot.js` | Fixed |
| 5 | Tanks spawned outside the map's kill boundary on Last Frontier (spawns at x≈-450, boundary 345) and Core II — two-thirds of the field died on every respawn. | `js/game.js` `_fitWorldToMap`, `js/map-voting.js` | Fixed |
| 6 | Huge terrain pieces (hills, platforms up to 128×128) were registered as solid "cover", blocking bots' line of sight and paths across the middle of Paperland. | `js/world.js` | Fixed |
| 7 | Bots pathed straight into cliffs — the navigation grid had no idea of ground height (The Hill's plateau). | `js/bot-nav.js` | Fixed |
| 8 | Bots got stuck on props and kept ramming the same spot. | `js/bot.js` | Fixed |
| 9 | Bots stalked enemies they could no longer see instead of going for the zone on the bigger maps. | `js/bot.js` | Fixed |
| 10 | Bots never used their super abilities — supers only ran for the player. | `js/game.js` `_updateSupers` | Fixed |
| 11 | Every super could be used **once per match**: its `'done'` state was never cleared and blocked reactivation. | `js/tank.js` `activateSuper`, `js/game.js` | Fixed |
| 12 | Double's Minefield and Inferno's Molotov dropped an **airstrike** instead — the airstrike branch caught every targeting super. | `js/game.js` | Fixed |
| 13 | Minefield never started its cooldown (hidden by bug 11). | `js/game.js` | Fixed |
| 14 | Duplicate bot names on one scoreboard (two "Red Hellcat"s). | `js/game.js` | Fixed |
| 15 | PLAY did nothing after the first match: leaving a match wiped PLAY's click handler. | `js/menu.js` `_hidePlayCountdown` | Fixed |
| 16 | Endless "SEARCHING" when the match server was unreachable: a socket still *connecting* counted as connected. | `js/net.js` `_open` | Fixed |
| 17 | Escape opened the pause menu but could never close it. | `js/menu.js` | Fixed |
| 18 | A won Capture the Circle / Base Defend match was always recorded as a **loss** (no golden point, no box). | `js/game.js` | Fixed |
| 19 | The results screen showed the **previous** match's rewards (the battle was recorded after the screen read it). | `js/game.js` | Fixed |
| 20 | Elimination wins recorded the battle twice (double XP). | `js/game.js` | Fixed |

## Physics

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 21 | Tanks flipped onto their backs/sides and never recovered — on The Hill more than half the tanks ended up upside down, spinning in place. | `js/tank.js` `_keepUpright` | Fixed |
| 22 | Physics used one variable-length step per frame: jittery contacts, tunnelling on slow frames, and the whole game in slow motion below 30 fps. Now equal sub-steps of at most 1/60 s. | `js/game.js` main loop | Fixed |
| 23 | Tanks could climb on top of each other and get stuck there. | `js/tank.js` `_unstack` | Fixed |
| 24 | *(mine)* First version of the anti-stacking fix shoved falling tanks off the map at spawn. | `js/tank.js` | Fixed |

## Camera and controls

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 25 | Mouse aim was dead: the mouse movement was read twice per frame and the second (always zero) read pinned the turret to one direction. | `js/game.js` | Fixed |
| 26 | Camera turned the long way round (wrong angle wrapping for negative angles, 3 places). | `js/game.js` | Fixed |
| 27 | The strategic camera direction was never reset between matches. | `js/game.js` | Fixed |
| 28 | Uncaught pointer-lock error on phones every match. | `js/input.js` | Fixed |
| 29 | Camera settings and ◀ ▶ rotate buttons that did nothing after the camera change. | `js/menu.js`, `css/style.css` | Fixed (removed) |

## Menus, mobile and economy

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 30 | Tall menus lost their top past the screen edge on phones (could not scroll to it). | `css/style.css` | Fixed |
| 31 | Several menus had no reachable back button on phones; the phone back gesture left the page. | `js/menu.js` | Fixed |
| 32 | Sandbox panel didn't scroll — map arrows unreachable. | `css/style.css` | Fixed |
| 33 | Login dialog had no close button and its top was cut off on phones. | `js/menu.js`, `css/style.css` | Fixed |
| 34 | Main-menu tank preview off-centre and oversized. | `js/menu.js` | Fixed |
| 35 | Garbled characters in player-visible text ("Team Deathmatch Ã¢â‚¬â€ Round 1") from double-encoded UTF-8. | `js/game.js`, `js/login-gate.js`, `css/style.css` | Fixed |
| 36 | Starter boxes were handed out again on every settings load (10 free boxes each time) — with upgrade points in boxes, an unlimited upgrade-point source. | `js/config.js` `ensureStarterBoxes` | Fixed |
| 37 | The four crate slots on the main menu were decorative — clicking them did nothing. | `index.html` | Fixed (now the win-box tracker) |
| 38 | "Turning speed" upgrade described itself as turret speed. | `js/upgrade-tree.js` | Fixed |

## Loading and stability

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 39 | Intermittent dead start ("CONFIG is not defined"): game scripts were downloaded in parallel and **executed in arrival order**, not list order. | `index.html` script loader | Fixed |
| 40 | Errors thrown inside the match update are swallowed (logged at most 5 times as `FREEZE-GUARD`), which hid bug 3 completely. | `js/game.js` | Open — kept as a safety net; watch the console for `[FREEZE-GUARD]` |
| 41 | 18 harmless 404s on every boot from probing model files that never exist. | `js/game.js` | Fixed |
| 42 | `THREE.Sprite` raycast errors when placing Base Defend bases. | `js/base-defend.js` | Fixed |
| 43 | Music tracks (`menu.mp3`, `shop.mp3`, `1.mp3`) and a muzzle-flash picture were requested but never existed (a 404 per menu, store and shop visit). All the calls and the dead picture path are removed. | `js/menu.js`, `js/game.js` | Fixed |

## Multiplayer

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 44 | Non-host players feel lag and get pulled back: the host re-simulates their tank from late input and corrects them toward it. | `js/game.js`, `js/tank.js`, `js/net.js` | Open — a fix exists in `dev/js/` |
| 45 | *(mine)* Copying the `dev/` netcode into the live game broke aiming, turrets, physics and the Mortar. | `js/` | Reverted |
| 46 | The `dev/` version of `spawnShot` used an undeclared variable — every shot would throw. | `dev/js/game.js` | Open in `dev/` only |

## Found Oct 27

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 47 | After a Base Defend match where a base was destroyed, the **next** match crashed while starting and dropped you to the main menu right after the map vote (the wreck smoke was disposed as if it were a base). | `js/base-defend.js` `_kill` | Fixed |
| 48 | Inferno could not damage enemy bases at all — the flamethrower only checked tanks. | `js/projectile.js`, `js/base-defend.js` | Fixed |
| 49 | *(mine, caught in testing)* First version of the Inferno base fix stacked every overlapping flame cone — a base melted in 3 seconds. Now one cone per tank per frame, scaled to ~50 HP/s. | `js/base-defend.js` | Fixed |
| 50 | The aim line always ran the full gun range, so its end never followed the cursor. It now ends at the cursor (mouse aim). | `js/game.js` `_updateAimLine` | Fixed |
| 51 | Settings fields `winBoxes`, `brawlCamV1` (and the new `camView`) were dropped by `loadSettings()`'s field list — reloading reset the 6-boxes-per-12-hours limit. | `js/config.js` | Fixed |
| 52 | Searching for a match always took the server's full 15 s even with nobody else queued. Now 3 s when alone (the server's window still applies when other players are waiting). | `js/menu.js` | Fixed (client side) |

| 53 | Tank hitboxes were about **twice the size** of the tanks (Cool Buddy: 18 x 22 box around an 8 x 10 hull) and offset from them — the "invisible spot" that pushed other tanks away. The editor's hitbox sizes are already in world units and were doubled again. Now measured from the loaded model (hull footprint, hull bottom to turret top) and offset to it. | `js/tank.js` `_fitHitboxToModel` | Fixed |
| 54 | Hitboxes reached only 1–3 units above the hull centre while guns fire from 4–8 units up, so shells flew over them and only a 2D fallback check caught hits. | `js/tank.js` | Fixed |
| 55 | Shells left from the barrel tip, which on animated gun parts measured anywhere from 4.8 units below the hull (shell born inside the ground, dies at once) to 8.5 above it (flies over every tank). Direct-fire shells now leave at the middle of the shooter's hitbox. | `js/game.js` `spawnShot` | Fixed |
| 56 | With the taller hitbox the muzzle sits inside the firing tank's own box, which knocked its shell off course; shells now ignore their own tank while leaving the barrel (Rapier contact hook). | `js/game.js` `_physHooks`, `js/projectile.js` | Fixed |
| 57 | Mortar shells never hit map geometry: the terrain/wall check called `game._shellSegmentHit`, which did not exist, so they fell through roofs and walls and burst at world height 0. | `js/game.js` `_shellSegmentHit` | Fixed |
| 58 | Mortar's tank check compared the shell's height with a fixed ~5 units from world zero, so on maps whose floor is higher up shells passed through tanks and burst on the ground under them. | `js/projectile.js` `_updateArtillery` | Fixed |
| 59 | Blast damage was measured from the tank's centre, so a shell landing on the nose of a long tank could miss it. Now measured from the hitbox edge. | `js/projectile.js` `_detonate`, `js/tank.js` `distTo2D` | Fixed |
| 60 | A tank under a roof showed only as white x-ray stripes: the roof fade only checked one ray to the tank's centre and left the roof's outline shell solid. Now 5 rays (centre + hull corners) and outlines fade with their mesh. The look itself was kept as the **Glitch** skin (shop, 2500 gold). | `js/game.js` `_updateOccluders`, `js/tank-styles.js` | Fixed |
| 61 | Camera: the angled view, the Settings > Camera View switch and the `/camera dynamic|strategic|tp` console commands are removed — top-down is the only camera. | `js/game.js`, `js/menu.js`, `js/config.js` | Done |

## Found Oct 30

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 64 | `endX is not defined`: every frame an Inferno was alive, the aim line threw and skipped the rest of the match update. Camera, HUD, supers, deaths and input stopped updating: frozen camera, no shooting, HP stuck at 100, looking invincible. | `js/game.js` `_updateAimLine` | Fixed |
| 65 | Bots read `p.dir.x` on every projectile; mines and other direction-less ones threw every frame, stopping the bot loop and everything after it. This was the "some supers crash the game" report. | `js/bot.js` `_detectIncomingShell` | Fixed |
| 66 | A tank could stay alive at 0 HP. It now always goes through the normal death. | `js/tank.js` | Fixed |
| 67 | A super cut short by death came back with the respawned tank (cloak, targeting). | `js/tank.js` `respawn` | Fixed |
| 68 | Mines, molotov fire, bomb strikes and super bushes were placed at world height 0, under the ground on most maps. | `js/game.js` `_groundY` | Fixed |
| 69 | "Account created" was the date you first opened the profile card. Signed-in accounts now use the server's date; guests use their first launch. | `js/menu.js` | Fixed |
| 70 | Claimed mission cards flipped back when the menu was reopened. | `js/missions.js` | Fixed |
| 71 | A finger that dragged off a joystick plus a second touch counted as a pinch, so driving changed the zoom. | `js/input.js` | Fixed |
| 72 | Tank screen, Collections and win/lose screens overlapped or overflowed on phones. | `css/style.css` | Fixed |

| 73 | Sturmratte's escort panzers had no spawn point, so in Capture the Circle and Base Defend a dead one came back where it died, forever. They also had no team and could shoot their own side, and counted on the scoreboard. This is the likely cause of "tanks respawn where they died". | `js/game.js` | Fixed |

| 74 | *(mine)* The contact-filter callback added for shells could leave Rapier locked ("recursive use of an object"), after which physics never stepped again. Removed; shells now start just outside the firing tank's hitbox. | `js/game.js`, `js/projectile.js` | Fixed |
| 75 | "Too many active WebGL contexts": the tank screen and a menu preview released their renderer without freeing its context, so opening them repeatedly could cost the oldest one, possibly the game's. | `js/tank-menu.js`, `js/menu.js` | Fixed |

| 76 | *(mine)* Walls vanished while you touched them: the roof fade cast rays from the raised camera to the hull corners, which clipped the top of any wall beside the tank. It now only fades what is directly overhead. | `js/game.js` `_updateOccluders` | Fixed |

## Known limits (not bugs, but worth knowing)

- On The Hill, only one team's spawn sits near a ramp, so captures there are lopsided.
- Multiplayer has not been tested end-to-end in these sessions (it needs the online match server).

## Found Oct 28

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 62 | Upgrades bought for a tank were applied to EVERY tank of that type, so upgrading Cool Buddy also upgraded every bot Cool Buddy. Now only your own tank wears your tree. | `js/tank.js` constructor | Fixed |
| 63 | Three tree nodes (Regen time, Regen strength, Gadget cool) cost tech points but did nothing in battle ("HOLD: UNUSED YET"). Regen is now Field repairs, Gadget cool is now Shell velocity, all three work. | `js/upgrade-tree.js`, `js/tank.js` | Fixed |

## Found Nov 26

| # | Bug | Where | Status |
|---|-----|-------|--------|
| 101 | The map/object editor's model parser was defined **twice** in the same object literal, so the second copy silently won — and that copy had dropped the "parse produced no scene" guard (a model with no scene got cached as `undefined`) and the parse-error log. The duplicate is gone; the guarded version is the only one. | `js/editor123.js` `_parseModelData` | Fixed |
| 102 | The garage editor's **Time of day** panel never opened: the `state.mode === 'time'` branch had been pasted twice, and the first copy rendered the lights panel, so the real branch was unreachable. | `js/garage-editor.js` `renderModeContent` | Fixed |

## Found Nov 1

| # | Bug | Status |
|---|-----|--------|
| 77 | Second match after leaving one had no tank physics: a stale `_sandboxTrimeshBody` from the old world was removed from the new one, which panics inside Rapier and wedges it. Cleared in `_resetPhysics`. | Fixed |
| 78 | Bots turned the long way round: `_angleDiff` used `%`, which keeps the sign. Now atan2. | Fixed |
| 79 | Bot timers ran off `game.dt` but bots think every 4th frame, so they ran about 4x slow. New brain uses `game.time`. | Fixed |
| 80 | Phone profile screen: top of the card was cut off with no way to scroll to it. | Fixed |
| 81 | Phone store: sidebar took half the screen and BACK was clipped. Trophy road: X scrolled off screen when horizontal. | Fixed |
| 82 | GPU memory leak: every map stayed in video memory after leaving (398 to 1397 geometries in 6 matches). Now freed after each match. | Fixed |
| 83 | Capture the Circle flag: its loader had no Draco decoder, so a compressed flag model failed to load. Uses the shared loader now. | Fixed |
| 84 | Panzers ignored walls: `_wallAvoid` result was thrown away. | Fixed |
| 85 | PC steering inverted: D turned the hull counter-clockwise (left), A clockwise. Phones were already correct. | Fixed |
| 86 | Tanks spawned at stray angles from map markers, red facing away from the enemy, and the camera sat crooked. `_alignSpawns` squares everyone to the map facing the enemy side, camera straight behind. | Fixed |
| 87 | A second copy (deploys 3b52e9a4, c6aa0edc on Nov 1-2) was built from Oct 31 code plus the old dev/index.html, so dev lost the Nov 1 work and regained the login wall and DEV banner. Merged by hand; see AGENTS.md. | Fixed |
| 88 | Sprays sat in a different place in battle than in the tank menu: stamps were projected against the battle pose (hull heading lives below root). Projected in the rest pose now. | Fixed |
| 89 | Battle and menu painted GLB tanks with team/def colours instead of the model's own. | Fixed |
| 90 | Platoon voice never connected: no peer answered incoming calls. | Fixed |
| 91 | A tank in a dip fogged its whole view: fog rays stopped at the surrounding slope. | Fixed |
| 92 | Third dev merge: missing `}` in style.css silently disabled every rule after `.ts-nav-btn`; duplicate `#hp-wrap` line closed `#hud` early so HUD parts lived outside it. | Fixed |
| 93 | Hull tilt was only a drawing: the box collider lay flat on the ground and could not pitch or roll. Replaced by four spring rays (`_suspension`); the body now really tilts. | Fixed |
| 94 | Gravity maps multiplied every drive rate by 2.5 (`slopeMul`): 0→top in 0.3 s, stop in 0.25 s. Removed; per-tank engines in `CONFIG.TANK_ENGINES`. | Fixed |
| 95 | Airborne tanks were still driven as if on the ground (velocity rewritten along the hull every frame). Air now keeps momentum; shots in the air kick 2x. | Fixed |
| 96 | WebGPU could never start from this repo: three.webgpu.js / three.tsl.min.js missing from vendor/three. | Fixed |
| 97 | WebGPU mode: main-menu preview (own WebGL renderer) received the WebGPU tank outline material and threw every frame. Per-backend outline pools + explicit `preview` flag. | Fixed |
| 98 | WebGPU mode: x-ray stripes drawn over the player's visible tank (no vertex bias in TSL, no stencil buffer). | Fixed |
| 99 | WebGPU mode: explosion/spark outlines missing (onBeforeCompile ignored). Outline push baked into geometry. | Fixed |
| 100 | Five tank models missing (box tanks) and three stale (Ghost 5x too big). Synced from production, MODEL_VER 10. | Fixed |
| 101 | Grom had no model: `model:'grom'` while the file is `tl_GROM_FIX.glb`, so all three probes 404'd and the tank rendered as the cube placeholder. |
| 102 | "Play anyway" on the fullscreen prompt was forgotten on every reload: the dismissal only lived in memory. |
| 103 | The guest chooser claimed progress was "gone when you close the tab"; it is localStorage and survives. Copy corrected. |
| 104 | The performance overlay's transport row was never filled (`perfrow-transport` typo) and a duplicate no-op statement sat after the ping readout. |
| 105 | Two shop `<img src="">` placeholders made the browser re-request the page as an image. |
| 106 | "Daily Free" was claimable once per browser, ever — the day reset lived in `refreshDaily()`, which never ran while `saves/shop.json` loaded. New `SHOP_DATA.ensureDaily()`. |
| 107 | The upgrade tree was unusable on a phone: a ~2880 x 1720 canvas with no way to find the card you need. 44 px controls, momentum panning, and the working card is scrolled into view. |
| 108 | Respawned tanks came back WHITE. `flash()` whitens every material and keeps the real colour in `userData._preFlash`; `_startDeath()` cancels that flash's restore timer but snapshotted `m.color` (white), so `_restoreDeathColors()` painted white back on the next life. |
| 109 | A player killed in a TDM round respawned with no joysticks. `_startSpectate()` hides them and only the ordinary respawn path returned them; the round reset calls `_stopSpectate()` alone, which now restores them for a live local tank while the match runs. |
| 110 | "Follow turret" did nothing on a phone: the camera chased `_dynTurretTarget`, which only mouse movement ever wrote, so the view stayed on the bearing it was born with. The aim stick now latches the camera bearing when it is taken and the world angle it produces drives the follow camera. | Fixed |
| 111 | Camera looked away from the tank and the tank could not be seen: the follow-turret look-ahead was `stopDist * 0.55`, which pushed the hull to 52% below centre at a steep pitch — under the joysticks and the HP bar. The look-ahead is now a fixed fraction of the half field of view, so the tank sits just below centre at every zoom and pitch (measured −0.11…−0.32 NDC, was up to −0.52). Camera easing is also dt-corrected, so it no longer soft-lags on a slow phone. | Fixed |
| 112 | Super and gear buttons could not be tapped on a phone: both sat at bottom 206px directly over the 254px aim joystick, which is z-index 100, so the ring took every touch. They now sit on the 45° line out of the bottom-right corner, above the stick (right = bottom = stick top + 20px), with the gear 30px left and 36px below the super, their own stacking layer, and a 16px hit pad on each that cannot reach the other. | Fixed |
| 113 | The mobile HUD lagged: the doubled joysticks carried a `backdrop-filter: blur()` over a 266px patch of the WebGL canvas, re-blurred by the compositor for every frame of every battle. The rings are drawn with gradients and hard shadows now. The map/menu slots also lost their amber/blue plates — white icon only, key cap in the corner of the hit area. | Fixed |
| 114 | A map's floor could be a black-and-white MASK texture, and it was drawn as albedo: Kaukaz and Dreamland shipped a zebra floor (and the vote card render and the in-battle map showed it too). `World._recolorGroundMask` now classifies every map texture by its PIXELS — grey (R≈G≈B across ≥95% of a 48×48 sample) WITH real contrast (range ≥ 90) is a ground mask, whatever it is called — and rebuilds it: black → grass green, white → brown path, smoothstepped. A texture named grass/ground/terrain/floor is ground as well, and a flat grey panel (Cargo's `texture_07`) is left alone. | Fixed |
| 115 | The in-battle map (M, and the top-left map button) drew a schematic: a flat green square, lakes as circles, walls as grey boxes. It now draws `assets/maps/minimaps/<id>.webp`, a straight-down orthographic render of the real map, plus a `.json` sidecar with the world rect those pixels cover; `World.worldToMap` fits that rect to the canvas, so the tank icons, zone chunks and airdrop land on the right pixels. A map with no picture (a custom .glb) keeps the schematic. | Fixed |
| 116 | Both map picture sets were stale after the ground rule (they still showed the black-and-white floor) and the vote cards had no way to be regenerated. `tools/minimap-capture.mjs` + `minimap-capture-server.mjs` re-render every roster map from the game itself — minimap, sidecar and 1600×900 card — and all seven were regenerated. | Fixed |
| 117 | A device that could not hold 60 had exactly one lever: fewer pixels. The governor dropped the render ratio to its 0.6 floor, the picture went visibly soft, and on a fill-bound phone the frame often still missed — "blurry and still laggy". The quality ladder in `_step` now sheds cost before sharpness, one rung per two 900 ms reports: L1 drops the FXAA pass and stretches the shadow pass to one frame in four, L2 drops the shadow map entirely (a whole second scene render), L3 drops the ink pass; only then may the pixel ratio fall. Every rung is left again after ~5 clean seconds, and a device that holds 60 never leaves L0, so the default picture is unchanged. | Fixed |
| 118 | A 120 Hz phone asked rAF for 120 frames a second of a frame that takes 11-20 ms, so it missed most of them, ran hot and thermally throttled below 60 and stayed there. `_loop` now holds 60 (`HOLD60_GAP` 14.5 ms) when — and only when — the panel's own refresh is faster than the frame: measured 8.3 ms fast percentile AND a median between 11 and 22 ms. dt comes from the frame that ran, so the sim still advances at wall-clock speed. | Fixed |
| 119 | Shader programs were validated one by one at load (`checkShaderErrors`), each one a main-thread stall on a phone for a console message the driver already prints. The battle renderer switches that off; 94 programs stop blocking the loading screen. | Fixed |
| 120 | A per-frame `tanks.filter(...)` in `_update` allocated a fresh array inside the victory test — garbage the phone collector has to find mid-match. It is a counter now. | Fixed |
| 121 | On a phone the gun could only be swung around the compass. The right stick set a BEARING (`_touchAimBase + PI - relAngle`) and the elevation came from `_solveShotAim`'s touch branch, which snapped to an enemy within ~8 degrees of that line or else the ground a fixed 45 units ahead — so there was no way to aim up or down at all, and no mark on screen showing where the shot would go. The stick is a POINTER now: it drags a real crosshair at `CONFIG.TOUCH_AIM_PX_PER_S` x deflection, over the whole screen (no radius clamp, and it holds its place when the finger lifts), and the gun is solved from that crosshair by the same raycast the mouse uses — bearing and elevation. The aim ring (`#strategic-reticle`) rides the finger and `#impact-reticle` still marks where the shell lands, so a phone now shows the same two marks a PC does. Follow-turret holds the camera still on touch instead of chasing the solved aim (that would close the camera/ray feedback loop). | Fixed |
| 122 | The map picture a player actually opened (the top-left map button in a battle) was a flat, shadowless diagram: the capture rendered with the shadow map off, so every rock, wall and building floated on plain green, and several maps sat as a small island inside their own pale base plate. The void around it was dark green in three different places (the capture clear colour, `renderToCanvas`'s fill, `#bigmap-canvas`'s CSS). The pictures are real top-down renders now: shadow map on, the map's own sun dropped to 46 degrees and its ambient halved for the shot, the crop taken from the meshes the ground rule marked (`userData.tkGround`) and then trimmed to what the render actually shows, and one void grey `#2b3034` everywhere — including a pixel stamp for maps whose out-of-bounds floor renders black. All seven maps and both picture sets were regenerated; each `.json` rect followed its crop, so tank icons stay on the pixels of the map they are standing on. | Fixed |
| 123 | The two battle sticks were white dials with white knobs, the same white/grey as every HUD plate, so the shooting controls read as generic control rings. They are green gunsights on dark grey now: dark dial face, green reticle (two rings, crosshair, centre dot, 12/3/6/9 ticks), green-rimmed knob with a lit green centre, dark label chips with green lettering, and green (not white) for the armed state — with the warning red of the cancel ring darkened so it does not punch a white hole in the palette. Same 8px cartoon outline and hard shadow, still no backdrop blur. | Fixed |
| 124 | Spawning into a battle could leave the camera somewhere else entirely — the map from the menu's position, the tank nowhere near the middle of the screen — and a reload only sometimes helped. The follow camera EASES toward the tank (a lerp is what keeps it from jittering with the hull), which is only right when it already starts near the tank. At spawn it does not: the camera is still wherever the menu or the previous battle left it, and on a slow load the hull exists for seconds before the intro starts, so that wrong view sits on screen while the map settles. Now the camera SNAPS on the first spawn alignment, on `_spawnLocal`, and on a local respawn (`_snapCameraNext`), and both the battle and the countdown camera snap anyway when their target is more than two view distances away — a guard that catches the cases no flag knows about and cannot fire during normal play. | Fixed |
| 125 | A crash left the game admitting it was broken and then letting the player carry on in the broken state — "a menu appears saying something went wrong, and after it my map does not visually load". The overlay only offered a RELOAD button, and a battle that keeps throwing kept the picture alive on the state that killed it. Now the game repairs itself: `CrashGuard.heal()` says what it is doing, waits 1.4 s and reloads fresh (SessionGuard resumes the match), two uncaught errors in ten seconds during a battle heal instead of nagging, and `Game._maybeSelfHeal` heals on the third consecutive frame failure. One repair per cooldown, so an unfixable crash still ends on a message rather than a reload loop. | Fixed |
| 126 | The phone's aim crosshair "disappears of my view", "slides like ice" and never comes back to the tank. The ring was a RATE control (knob offset × 1150 px/s), so it lagged the thumb, travelled on after it stopped, and stayed wherever the last drag abandoned it — usually off-screen — while `body.is-mobile #strategic-reticle{display:none}` hid it outright on a phone. It is a position control now inside a disc of 0.42 × the short screen side, so it sits where the thumb is and cannot leave the view, glides home on release, and the gun is solved from it only while the finger is actually aiming (at rest the turret holds its bearing instead of casting into the ground under the hull). | Fixed |
| 127 | The drive stick had eight 45-degree sectors; the owner asked for twelve. It snaps to 30-degree sectors with 6 degrees of hysteresis, and each sector's dominant axis is normalised to 1 so a 30-degree push keeps full throttle instead of crawling. | Fixed (requested change) |
| 128 | A thumb cannot see which of the twelve drive directions it just picked. Three chevrons now march out of the nose along the direction of travel (out of the back when reversing), and a rotation arc appears beside the hull on the side the nose is swinging toward when turning on the spot. Flat planes on the ground, not billboards, because the camera is top-down. | Fixed (requested change) |
| 129 | Every SETTINGS tab showed the same rows: the control binds sat in each section, the camera, graphics and other panels shared one flat list, and the old tab decorator rebuilt the labels from a hardcoded array so an authored tab was overwritten. The screen is five separate authored screens now (CONTROLS, COMBAT, CAMERA, GRAPHICS, OTHER) with one card per real group, and both decorators stand down on authored markup (`tab.querySelector('.st-txt')`, `panel.dataset.layout === 'cards'`). | Fixed (requested change) |
| 130 | The battle joysticks had exactly one look and no way to tell driving from shooting. A new COMBAT section offers five cartoon skins (crosshair, pad, ring, octagon, Gunsight) chosen and coloured separately for the drive stick and the aim stick, applied by `Input.applyStickAppearance` as `data-skin` + `--sk-col`, saved with `stickDriveSkin/stickAimSkin/stickDriveColor/stickAimColor`. | Fixed (requested change) |
| 131 | The battle buttons had one fixed layout per screen size and no way to move them: on a phone the map/menu pair and the super/gear pair sat where the CSS put them, over the fight and over each other's thumb room. Settings > Controls > HUD LAYOUT now opens a battlefield picture with the REAL battle widgets on it (map, menu, speed, health, score, cash, super, gear), draggable and sizeable 70-140%, saved per device and applied with inline !important so it also beats the phone rules. | Fixed (requested change) |
| 132 | Two buttons could be dropped on the same hitbox (five piled on one spot, then saved). A drag or a size change that does not clear every other widget by 4px is refused, a layout opened on a different screen size is fitted by small steps and then a nearest-first sweep, widgets are kept fully on screen, and the toolbar counts as an obstacle. | Fixed (requested change) |
| 133 | The picture behind the editor is taken by the game itself (`tools/hud-backdrop-capture.mjs`): a bot battle on a real map, a camera behind each bot, and the first frame that is not a wall, keeps the bot in view and has real contrast. The x-ray shells, damage ghosts and floating battle text are hidden for the shot and the void past the map edge is painted sky rather than black. | Fixed (requested change) |
| 134 | A layout applied while `#hud` was still `display:none` measured 0x0 boxes and parked widgets in the top-left corner (Super ended up at -37,-37 in a real match). The fit passes now skip unmeasurable elements, and a MutationObserver re-applies the layout the moment the HUD is shown - which also covers battle starts that never call `applySettings`. | Fixed |
| 135 | Profile statistics reset on every reload: `loadSettings()` rebuilds the settings object from a whitelist, and `stats` was not on it, so battles, wins, kills, damage, play time and `createdAt` were dropped on every load and the profile always read 0. `stats` is whitelisted and sanitised field by field. | `js/config.js` | Fixed |
| 136 | The style/paint ownership mirrors (`ownedStyles`, `ownedPaints`) were dropped by the same whitelist, so the promise that "either copy counts" was not true. Both are whitelisted as string arrays, like `ownedSprays`. | `js/config.js` | Fixed |
| 137 | Every page load fetched `api/maps/custom`, a route only the local match server has, so production logged a 404 on every visit. The listing is asked for only when the page is served on the server's default port (18123). | `js/map-voting.js` | Fixed |
| 138 | The shop's default backdrop named `assets/shop/background.png`, a file that has never been in the repo, and the localStorage copy of the shop handed it back even after the JSON was corrected. The known-missing default now loads as "no backdrop". | `saves/shop.json`, `js/shopdata.js` | Fixed |
| 139 | Cache stamps: 54 `?v=` values were older than their files and 8 were epoch numbers, so a returning browser could run half an old build. `bump-stamps --all` stamps every local js/css reference with one build value (including the leading-slash reference it used to skip); all 89 stamps now carry 20261202. | `tools/bump-stamps.mjs`, `index.html` | Fixed |
| 140 | A 703 KB `js/game.js.bak.console-applied` was published at `/js/` and listed in the offline pack. Both copies are deleted and `.bak` files are excluded from the manifest. | `tools/build-offline-manifest.js` | Fixed |
| 141 | The HUD editor set pointer capture when a drag began but never stored `pointerId`, so it was never released. The drag record now carries the id. | `js/hud-layout.js` | Fixed |
