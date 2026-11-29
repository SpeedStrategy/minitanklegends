/* The WebGPU renderer runs the frame through the filmic tone curve; the WebGL
   build this game was tuned on does not. A flat backdrop colour (sky, fog) is
   therefore noticeably darker on WebGPU, so it is pre-brightened by the
   inverse of that curve: the shade that comes out is then the same one the
   player knows. Colours everywhere else are handled by the light trim in
   index.html. */
function _backdropColor(hex){
  if(!window.__isWebGPU) return new THREE.Color(hex);
  const aces = (x) => { const v = x*(2.51*x + 0.03) / (x*(2.43*x + 0.59) + 0.14); return v < 0 ? 0 : (v > 1 ? 1 : v); };
  const inv = (y) => { let lo = 0, hi = 8; for(let i=0;i<40;i++){ const m = (lo+hi)/2; if(aces(m) < y) lo = m; else hi = m; } return (lo+hi)/2; };
  const c = new THREE.Color(hex);
  return new THREE.Color(inv(c.r), inv(c.g), inv(c.b));
}

/* THE VOID BEHIND A GLB MAP.

   A battle map is an island: it has its own floor and its own sky. Everything
   around and under it is OUTSIDE the world, and it has to LOOK outside the
   world — empty.

   What used to be here was worse than nothing to look at, and it is exactly
   what players kept reporting: the default arena floor was parked 300 units
   below the map and scaled 8x, so all around every battlefield there was a
   huge tiled PLANE. From the top-down camera that plane covered the whole
   frame in a repeating grid, and the default arena's little water disc kept
   getting re-shown on top of the map at its centre — "a plane grid in the void
   and a circle with a fancy shader on it".

   So the default arena floor and lake are now hidden outright while a GLB map
   is loaded, and the backdrop behind the island is a deep, near-black blue
   instead of daylight sky. That is the void: one flat colour, nothing drawn.

   ARENA_BACKDROP is the colour the default (map-less) arena has always used, so
   showDefaults() can put the daylight world back for modes that want it. */
const VOID_BACKDROP = 0x0d1119;
const ARENA_BACKDROP = 0xc8ddf0;

class World {
  constructor(scene){
    this.scene = scene;
    /* True while a GLB battle map owns the arena. Cleared by Game._resetArena()
       (and by nothing else) so the daylight default arena comes back for the
       modes that still use it. */
    this._glbMapActive = false;
    this.walls = [];
    this.trees = [];
    this.bushes = [];
    this.lakes = [];
    this._customMeshes = [];
    // The active GLB battle map. Tracked SEPARATELY from _customMeshes:
    // _clearCustom() (which runs from _resetArena()/loadCustomMapData())
    // disposes + scene.remove()s everything it owns, and the live map must
    // never be in that list or the whole arena vanishes mid-battle.
    this._glbGroup = null;
    /* Where the loaded map's trees are, collected at load time by the pine/taiga
       handler in loadGLBModel and spent by _buildTreeBlobs. Reset per map, not
       per arena, for the same reason _glbPines is: a map that ships no conifers
       must not inherit the previous map's ground shadows. */
    this._treeBlobSpots = [];
    this._foliageBatches = null;
    this._waterMaterials = [];
    this._quality = 'default';
    this.size = CONFIG.WORLD_SIZE;
    this.half = this.size / 2;
    /* Spatial index for the per-frame point queries below. Built lazily by
       _ensureIndex() so the constructor stays free of ordering assumptions. */
    this._idxCell = 0;
    this._idxWall = null;
    this._idxBush = null;
    this._idxStamp = 0;
    this._idxSink = [];
    this._build();
  }

  /* =============================================================================
     SPATIAL INDEX

     collidesWallsOnly(), hidingIn() and camoFactor() were all straight linear
     scans over every wall / bush in the level, and they are called constantly:

       * collidesWallsOnly -- once per 1.5-unit step of the aim-line raymarch,
         up to 90 times per rebuild, plus once more per step of the ricochet
         prediction. On a detailed GLB map that is tens of thousands of
         comparisons on the frame after every turret twitch.
       * hidingIn + camoFactor -- both called for EVERY tank EVERY frame, and
         they scan the same bush list, so the same work is done twice over, then
         a third time by the TDM bush check.

     A GLB map pushes one wall entry per cover root and one bush entry per bush
     root, which is easily several hundred of each. Scanning all of them, that
     often, is a large and CONSTANT slice of the frame budget -- the kind of
     cost that shows up as the game hitching under load rather than at any one
     identifiable moment.

     A uniform grid fixes it: each wall/bush is registered into the cells its
     footprint touches, and a query only visits the cells under the query
     point. Query cost becomes proportional to what is actually nearby instead
     of to the size of the map.

     Rebuilt lazily and invalidated whenever walls/bushes are reassigned, so it
     can never disagree with the arrays it mirrors.
     ========================================================================== */
  _ensureIndex(){
    /* Rebuild when the arrays were REASSIGNED (map load, _resetArena, custom
       map changes) or when they GREW. A plain push() -- which is how bushes and
       custom walls arrive -- mutates the array in place, so the identity check
       alone would miss it and the index would silently stop containing the new
       geometry: a player who planted a bush would not be hidden by it.
       Checking the length as well catches every push. */
    if(this._idxWall
       && this._idxWallSrc === this.walls && this._idxBushSrc === this.bushes
       && this._idxWallLen === this.walls.length && this._idxBushLen === this.bushes.length) return;
    /* Cell size trades build cost against query cost. 10 units is a good match
       for the 3.2-unit bush radius and for walls several units wide, and keeps
       a 450-unit world down to ~45x45 cells. */
    const cell = 10;
    this._idxCell = cell;
    const grid = (items, getCell, pad) => {
      const g = new Map();
      for(const it of items){
        const cx = getCell(it, 'x', pad), cz = getCell(it, 'z', pad);
        const x0 = Math.floor((cx - cell) / cell), x1 = Math.floor((cx + cell) / cell);
        const z0 = Math.floor((cz - cell) / cell), z1 = Math.floor((cz + cell) / cell);
        for(let gx = x0; gx <= x1; gx++){
          for(let gz = z0; gz <= z1; gz++){
            const k = gx * 4096 + gz;
            let bucket = g.get(k);
            if(!bucket){ bucket = []; g.set(k, bucket); }
            bucket.push(it);
          }
        }
      }
      return g;
    };
    const wallCell = (w, axis, pad) => (axis === 'x' ? w.x : w.z);
    this._idxWall = grid(this.walls, wallCell, 0);
    /* Bushes are point-like; give them a pad equal to the query radius so the
       grid can never miss one that a radius query would have found. */
    this._idxBush = grid(this.bushes, (b, axis) => (axis === 'x' ? b.x : b.z), CONFIG.BUSH_HIDE_RADIUS + 3);
    this._idxWallSrc = this.walls;
    this._idxBushSrc = this.bushes;
    this._idxWallLen = this.walls.length;
    this._idxBushLen = this.bushes.length;
  }

  /* Invalidate after any code reassigns walls/bushes wholesale (map load,
     _resetArena, custom map changes). Cheap: the next query rebuilds.

     _coverCache goes too: it is derived from bushes AND _glbPines, and neither
     of those is one of the sources the index checks below. Without this line a
     map reload leaves the PREVIOUS map's plants in the cover list, and coverOverlap
     -- which every tank consults every frame -- reports cover from a map that is
     no longer loaded. */
  invalidateIndex(){
    this._idxWall = null;
    this._idxBush = null;
    this._idxWallSrc = null;
    this._idxBushSrc = null;
    this._idxWallLen = -1;
    this._idxBushLen = -1;
    this._coverCache = null;
  }

  /* Reusable scratch array: the query callbacks below must not allocate a new
     array per call, or the index just moves the per-frame garbage elsewhere. */
  _queryCell(grid, x, z, visit){
    const cell = this._idxCell;
    const sink = this._idxSink;
    sink.length = 0;
    const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
    for(let ix = gx - 1; ix <= gx + 1; ix++){
      for(let iz = gz - 1; iz <= gz + 1; iz++){
        const bucket = grid.get(ix * 4096 + iz);
        if(!bucket) continue;
        for(let i = 0; i < bucket.length; i++){
          const it = bucket[i];
          if(sink.indexOf(it) < 0) sink.push(it);
        }
      }
    }
    for(let i = 0; i < sink.length; i++){
      if(visit(sink[i])){ sink.length = 0; return true; }
    }
    return false;
  }

  _build(){
    const loader = new THREE.TextureLoader();
    const base = 'assets/kenney/';

    /* These two are the largest remaining textures in the game and they are
       TILED. texGround repeats 8x8 across the arena, so its 1024x1024 source
       was being magnified and shrunk through mip levels to draw ground that
       occupies most of the screen — the resolution was spent on detail no one
       could resolve, in the one place where every extra texel is paid for on
       every pixel of the floor.

       Shrunk to 512 by the shared texture budget (Models.applyTextureBudget)
       once decoded. Repetition hides the reduction completely: at 8 repeats
       across a 1000-unit arena each tile covers ~125 units, and the camera
       never resolves 1024 texels across that. */
    const shrink = (tex, slot) => {
      /* onUpdate fires once the bitmap has decoded -- the only moment the
         pixels exist to be resampled. The shrunk texture then REPLACES the
         original everywhere, because the ground and wall materials have
         already been built by the time this runs, and swapping them in place
         would leave the floor drawing from a disposed texture. */
      tex.onUpdate = (t) => {
        t.onUpdate = null;
        try {
          const small = Models._shrinkTexture(t);
          if(!small || small === t) return;
          /* Crisp texture filtering on the ground: keep white parking lines
             sharp at tilted camera angles, near-zero FPS cost. */
          try { small.anisotropy = Math.min(this.scene.__renderer.capabilities.getMaxAnisotropy(), 4); } catch(e){}
          this[slot] = small;
          this.scene.traverse(o => {
            const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
            for(const m of mats){
              if(m.map === t){ m.map = small; m.needsUpdate = true; }
            }
          });
        } catch(e){}
      };
      return tex;
    };

    this.texGround = shrink(loader.load(base + 'texture_01.webp'), 'texGround');
    this.texGround.wrapS = this.texGround.wrapT = THREE.RepeatWrapping;
    this.texGround.repeat.set(8, 8);
    /* Crisp texture filtering: keep the white parking lines on the floor sharp
       at tilted camera angles. Near-zero FPS cost (sampler property). */
    try { this.texGround.anisotropy = Math.min(this.scene.__renderer.capabilities.getMaxAnisotropy(), 4); } catch(e){}
    /* renderer may not be attached to scene yet at _build time; fall back to the game renderer. */
    if(!this.texGround.anisotropy){
      try { this.texGround.anisotropy = Math.min(window._game.renderer.capabilities.getMaxAnisotropy(), 4); } catch(e){}
    }
    this.texWall = shrink(loader.load(base + 'texture_04.webp'), 'texWall');
    this.texWall.wrapS = this.texWall.wrapT = THREE.RepeatWrapping;
    this.texWall.repeat.set(1, 1);
    this._makeGround();
    this._makeSkybox();
    this._makeLights();
    this._makeLake();
    this._makeWalls();
  }

  _makeGround(){
    const mat = Toon.mat({ map: this.texGround });
    this.groundMat = mat;
    const geo = new THREE.PlaneGeometry(this.size, this.size, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(geo, mat);
    this.ground.receiveShadow = true;
    this.ground.position.set(0, 0, 0);
    this.scene.add(this.ground);
  }

  /* Load skybox-day once and use it as the void backdrop (every GLB map's
     surrounding sky). Returns the cached texture synchronously when ready,
     otherwise kicks off the load and resolves later. */
  _loadVoidSkybox(onReady){
    if(this._voidSkybox){ if(onReady) onReady(this._voidSkybox); return; }
    if(!this._voidSkyboxCallbacks) this._voidSkyboxCallbacks = [];
    if(onReady) this._voidSkyboxCallbacks.push(onReady);
    if(this._voidSkyboxLoading) return;
    this._voidSkyboxLoading = true;
    const loader = new THREE.TextureLoader();
    loader.load('skybox-day.png', (tex) => {
      try { tex.mapping = THREE.EquirectangularReflectionMapping; } catch(e){}
      try { tex.colorSpace = THREE.SRGBColorSpace; } catch(e){}
      this._voidSkybox = tex;
      this._voidSkyboxLoading = false;
      const cbs = (this._voidSkyboxCallbacks || []).splice(0);
      for(const cb of cbs){ try { cb(tex); } catch(e){} }
    }, undefined, () => { this._voidSkyboxLoading = false; });
  }

  _applyVoidBackground(){
    if(!this.scene || !this._glbMapActive) return;
    const apply = (tex) => { if(this.scene && this._glbMapActive) this.scene.background = tex; };
    if(this._voidSkybox){ apply(this._voidSkybox); }
    else { this._loadVoidSkybox(apply); if(!(this.scene.background && this.scene.background.isTexture)) this.scene.background = _backdropColor(VOID_BACKDROP); }
  }

  _makeSkybox(){
    if(this._glbMapActive){ this._applyVoidBackground(); }
    else if(this.scene){ this.scene.background = _backdropColor(ARENA_BACKDROP); }
    /* NO FOG. It was Fog(colour, 350, 500) -- near 350, far 500.

       Those numbers were written for a map whose arena is ~300 units across, so
       fog only ever touched the far backdrop. Signal Map's arena is 520 units
       and the camera sits 80+ units above the tank, so 350 units of near plane
       lands in the middle of the PLAYING FIELD: the far side of the arena was
       being washed out with backdrop colour mid-fight, which reads as the map
       going dark and muddy at distance and hides where cover is.

       Removing it rather than pushing the numbers out, because a fixed far
       value is a guess about the map, and maps here range from ~300 to ~1700
       units. One map's fog settings were never right for the other six. */
    this.scene.fog = null;
  }

  _makeLights(){
    const hemi = new THREE.HemisphereLight(0xdde8f5, 0x666655, 0.6);
    this.scene.add(hemi);
    /* The handles are kept so a MAP can retune the sky and the key light without
       rebuilding the scene graph -- see applyMapLighting(). */
    this.hemiLight = hemi;
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    const half = this.size / 2;
    const sx = this.size * 0.55, sy = this.size * 1.05, sz = this.size * 0.28;
    sun.position.set(sx, sy, sz);
    // Remember where the sun hangs relative to its target: focusShadows()
    // slides the light AND its target by the same offset, which keeps the
    // light direction (and therefore all the lighting) exactly as it is.
    this._sunOff = {x:sx, y:sy, z:sz};
    sun.castShadow = true;
    /* SHADOW RESOLUTION, AND WHY THE BIAS VALUES ARE WHAT THEY ARE.

       These three numbers were 1024 and -0.001 / 0.0005, and they produced
       diagonal stripes across flat walls and floors -- shadow acne, where a
       surface shadows itself because the depth it stores is nearer than the
       depth the shadow test compares against.

       Both numbers were wrong for the same reason, and it is scale. focusShadows
       parks a box of radius `110 + camDist * 0.7` on the player, so the shadow
       map covers roughly 280 world units. Across 1024 texels that is 0.27 units
       PER TEXEL, and normalBias of 0.0005 was under two thousandths of one
       texel -- it was rounding to nothing. A bias that does not move the
       sampled depth by at least a texel cannot resolve the quantisation it is
       meant to fix.

       The lever for acne on large flat surfaces is normalBias, not bias: it
       offsets along the surface normal rather than along the light direction,
       so it removes the self-shadowing without the peter-panning -- shadows
       visibly detaching from the objects casting them -- that a large constant
       `bias` produces on a scene this size.

       0.9 is about 6 texels at the new resolution. That is generous on purpose:
       the failure mode of being slightly too high is a shadow a little detached,
       which nobody notices, while being too low is stripes on every wall in the
       game. */
    /* 2048. This was raised to 4096 to halve the depth error on the terrain, and
       it did -- and it also quadrupled the fill cost of the shadow pass, which
       is a full extra render of every shadow-casting mesh in the box at four
       times the pixels. On a big map that is the single most expensive thing
       in the frame.

       The acne is fixed by normalBias scaling instead, which costs nothing:
       it is a constant offset, not a resolution. Resolution only buys accuracy
       you cannot get for free, and here the bias carries it. Back to 2048. */
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.bias = -0.0004;
    /* normalBias SCALED BY WORLD SIZE, because acne is a scale problem.

       Signal Map is 1,388 x 1,654 world units built from 4,065 triangles, so
       each terrain triangle is roughly 500 units across. Slope-dependent shadow
       acne comes from the depth stored across a face varying faster than one
       shadow texel, and the bigger the world the more world units one texel
       covers. A constant that works on a 300-unit map does nothing on a
       1,600-unit one -- which is exactly why this looked like it only happened
       here: it did not happen anywhere else, because the other maps are small
       enough for a constant to carry.

       0.0045 * size is about 2.3 units at this map's scale and 1.4 on a small
       one, so it tightens with the world instead of being wrong by 20x. */
    sun.shadow.normalBias = Math.max(0.15, this.size * 0.0009);
    sun.shadow.color = new THREE.Color(0x667788);
    const d = this.size * 0.8;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.camera.near = Math.max(1, sy - half * 0.9);
    sun.shadow.camera.far = Math.ceil(Math.hypot(sx + half, sy, sz + half) + this.size * 0.15);
    sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;
    const fill = new THREE.DirectionalLight(0xb0c4de, 0.25);
    fill.position.set(-this.size * 0.6, this.size * 0.47, -this.size * 0.6);
    this.scene.add(fill);
    this.fillLight = fill;
    const rim = new THREE.DirectionalLight(0xf0f0f0, 0.15);
    rim.position.set(-this.size * 0.3, this.size * 0.8, -this.size * 0.5);
    this.scene.add(rim);
    this.rimLight = rim;
    const amb = new THREE.AmbientLight(0x404040, 0.3);
    this.scene.add(amb);
    this.ambLight = amb;
  }

  /* =========================================================================
     PER-MAP LIGHTING — the time of day a level was designed for.

     Every map used to be lit by the same white midday key: it is what the
     hardcoded lights in _makeLights() are, and nothing in the game ever moved
     them. That is right for the forest and snow arenas, and wrong for a level
     an artist authored for a particular hour — Town is meant to be played in
     the morning, with a low warm sun and a high blue sky, and under the midday
     rig it read as another grey noon map.

     THE PRESET WORKS IN RATIOS OF world.size, not absolute units, because the
     sun has to stay outside the arena and its shadow camera has to keep the
     whole playable area in its frustum. The default preset reproduces the
     numbers in _makeLights() exactly, so every map that does not ask for its
     own weather is untouched — and because this is applied on EVERY map load
     (not just Town's), a match on Town can never leak its morning into the
     next map in the same session.

     What is deliberately NOT changed: the renderer's tone mapping, exposure and
     the toon ramp. Those are game-wide look, and a map is allowed to change the
     hour, not the art direction.
     ========================================================================= */
  refreshMapLighting(){
    if(!this._mapLightingSet) return false;
    return this.applyMapLighting(this._mapLightingUrl);
  }

  applyMapLighting(url){
    if(!this.sunLight) return false;
    this._mapLightingSet = true;
    this._mapLightingUrl = url || null;

    const D = {
      sky: VOID_BACKDROP,
      hemiSky: 0xdde8f5, hemiGround: 0x666655, hemiIntensity: 0.6,
      sun: 0xffffff, sunIntensity: 1.2, sunRatio: {x: 0.55, y: 1.05, z: 0.28},
      fill: 0xb0c4de, fillIntensity: 0.25,
      rim: 0xf0f0f0, rimIntensity: 0.15,
      amb: 0x404040, ambIntensity: 0.3,
      shadowTint: 0x667788,
    };

    /* MORNING. The key sits about 31 degrees up (against the default's 59), so
       shadows run long across the town instead of pooling under the tanks; the
       colour is a warm haze rather than orange, because at this height a fully
       orange sun reads as sunset. The sky is a pale, slightly cool blue and the
       ambient is tinted blue so the shaded side of a building goes cool against
       the warm key — that colour split is what makes an early sun read as
       morning rather than as "the same white light, dimmer". */
    const MORNING = {
      sky: 0x9ec6e6,
      hemiSky: 0xcfe4f7, hemiGround: 0x7d7157, hemiIntensity: 0.78,
      sun: 0xffd9a6, sunIntensity: 1.45, sunRatio: {x: 0.62, y: 0.42, z: -0.32},
      fill: 0xa9c2e2, fillIntensity: 0.30,
      rim: 0xffe9c9, rimIntensity: 0.16,
      amb: 0x46586e, ambIntensity: 0.26,
      shadowTint: 0x74839a,
    };

    const preset = /town/i.test(String(url || '')) ? MORNING : D;

    /* The backdrop colour: a GLB map's void uses skybox-day (see _applyVoidBackground);
       the default (non-GLB) arena keeps its daylight colour; Town keeps its
       morning sky. */
    const sky = this._glbMapActive ? preset.sky : ARENA_BACKDROP;
    if(this._glbMapActive && !/town/i.test(String(url || ''))){
      this._applyVoidBackground();
    } else if(this.scene && this.scene.background && this.scene.background.isColor){
      this.scene.background.setHex(sky);
    } else if(this.scene){
      this.scene.background = _backdropColor(sky);
    }

    if(this.hemiLight){
      this.hemiLight.color.setHex(preset.hemiSky);
      this.hemiLight.groundColor.setHex(preset.hemiGround);
      this.hemiLight.intensity = preset.hemiIntensity;
    }
    if(this.ambLight){
      this.ambLight.color.setHex(preset.amb);
      this.ambLight.intensity = preset.ambIntensity;
    }
    if(this.fillLight) this.fillLight.color.setHex(preset.fill);
    if(this.fillLight) this.fillLight.intensity = preset.fillIntensity;
    if(this.rimLight) this.rimLight.color.setHex(preset.rim);
    if(this.rimLight) this.rimLight.intensity = preset.rimIntensity;

    const sun = this.sunLight;
    sun.color.setHex(preset.sun);
    sun.intensity = preset.sunIntensity;
    if(sun.shadow && sun.shadow.color) sun.shadow.color.setHex(preset.shadowTint);

    /* Position as a ratio of the world, so the light direction is the SAME for
       any map size. `_sunOff` is what focusShadows() slides the light by, so it
       has to be rewritten with the new position or the key direction changes
       the moment the player moves. */
    const sx = this.size * preset.sunRatio.x;
    const sy = this.size * preset.sunRatio.y;
    const sz = this.size * preset.sunRatio.z;
    sun.position.set(sx, sy, sz);
    sun.target.position.set(0, 0, 0);
    sun.target.updateMatrixWorld();
    this._sunOff = {x: sx, y: sy, z: sz};
    this._focusX = undefined; this._focusZ = undefined;

    /* The shadow camera is sized in the same breath: a lower sun has to see
       FURTHER across the arena to still contain the far corner, and the boot
       bounds were computed for the default angle. */
    const cam = sun.shadow && sun.shadow.camera;
    if(cam){
      const half = this.size / 2;
      const d = this.size * 0.8;
      cam.left = -d; cam.right = d; cam.top = d; cam.bottom = -d;
      cam.near = Math.max(1, sy - half * 0.9);
      cam.far = Math.ceil(Math.hypot(sx + half, sy, sz + half) + this.size * 0.15);
      cam.updateProjectionMatrix();
      sun.shadow.needsUpdate = true;
    }
    return true;
  }

  // Update sun light position and shadow camera for new world size (e.g. TDM map)
  updateSunForSize(){
    if(!this.sunLight) return;
    const sx = this.size * 0.55, sy = this.size * 1.05, sz = this.size * 0.28;
    this.sunLight.position.set(sx, sy, sz);
    this.sunLight.target.position.set(0, 0, 0);
    this._sunOff = {x:sx, y:sy, z:sz};
    this._focusX = undefined; this._focusZ = undefined;
    const d = this.size * 0.8;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = Math.max(1, sy - this.half * 0.9);
    this.sunLight.shadow.camera.far = Math.ceil(Math.hypot(sx + this.half, sy, sz + this.half) + this.size * 0.15);
    this.sunLight.shadow.camera.updateProjectionMatrix();
    /* The shadow bias is DERIVED FROM THE WORLD SIZE, so it has to be re-derived
       whenever the world size changes -- which is exactly when this runs. It was
       not, so every map inherited the bias computed for whatever
       CONFIG.WORLD_SIZE happened to be at boot. On a map three times larger that
       bias is far too small to cover the texel size, and the ground shadows
       itself on every slope. See the normalBias note in _makeLights. */
    this.sunLight.shadow.normalBias = Math.max(0.5, this.size * 0.0045);
    this.sunLight.shadow.needsUpdate = true;
  }

  /* Park the sun's shadow camera on the player instead of on the whole map.
     The light and its target move together, so the light DIRECTION — and so
     every highlight and shade in the game — stays identical. What changes is
     the size of the box that is drawn into the shadow map: before, it covered
     the entire map, so every tank, wall and tree in the world was rendered a
     second time for shadows even when it was nowhere near the screen. With
     twenty tanks bunched up that second pass was half the frame. Only the
     area the player can actually see is drawn now, which also makes the
     shadows noticeably sharper. */
  focusShadows(x, z, radius){
    const sun = this.sunLight;
    if(!sun || !this._sunOff) return false;
    /* 45..240, not 60..400. The upper bound is what makes the tighter box
       actually stick: the old 400 ceiling let a caller ask for a box half the
       arena wide, which at 512 texels is 0.78 units per texel -- a shadow you
       can see the steps in. Nothing on this camera needs a box that large. */
    const r = Math.max(45, Math.min(240, radius || 160));
    if(this._focusX !== undefined &&
       Math.abs(this._focusX - x) < (r * 0.12) && Math.abs(this._focusZ - z) < (r * 0.12)) return false;
    this._focusX = x; this._focusZ = z;
    const o = this._sunOff;
    sun.position.set(x + o.x, o.y, z + o.z);
    sun.target.position.set(x, 0, z);
    sun.target.updateMatrixWorld();
    const cam = sun.shadow.camera;
    /* top ABOVE bottom. It was `cam.top = -r; cam.bottom = r` -- inverted.

       Both other places that size this camera get it right (`_makeLights` and
       `updateSunForSize` both use top = +d, bottom = -d), which is why it went
       unnoticed for so long: the map looked correct until the player moved,
       because focusShadows is the only one of the three that runs during play.

       An inverted orthographic shadow camera has a negative-determinant
       projection, so the shadow pass rasterises with flipped winding: the
       faces the depth test is supposed to keep are culled and the ones it
       should discard are kept. Every surface in the box then compares against
       the wrong depth and most of the ground reports itself as occluded. The
       result is a dark region with straight edges that follows the player,
       because the box follows the player -- which is exactly what it looked
       like, and nothing about it suggests a projection matrix. */
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
    // The light sits `dist` away from the middle of the box; keep the whole
    // box in front of the near plane and behind the far plane.
    const dist = Math.hypot(o.x, o.y, o.z);
    cam.near = Math.max(1, dist - r * 1.5);
    cam.far = Math.ceil(dist + r * 1.5 + 20);
    cam.updateProjectionMatrix();
    sun.shadow.needsUpdate = true;
    return true;
  }

  _makeLake(){
    const r = 12;
    const segs = 32;
    const geo = new THREE.CircleGeometry(r, segs);
    geo.rotateX(-Math.PI / 2);
    const mat = WaterShader.createMaterial(r);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(0, 0.05, 0);
    m.frustumCulled = false;
    this.scene.add(m);
    this._lakeMesh = m;
    this._waterMaterials.push(mat);
    this.lakes.push({ x: 0, z: 0, r: r });
  }

  /* Put the default arena floor back at its normal height (used by the modes
     that keep the default ground under a GLB map, and when leaving a match). */
  showDefaults(){
    /* Maps that bring their own floor (spacestation, prototype) must never
       re-show the default grid plane / lake on top of the GLB. */
    if(this._defaultsLockedHidden) return;
    /* NOR MUST A MAP THAT IS ALREADY LOADED.

       Several mode starters call showDefaults() after an awaited map load —
       they were written to put the old backdrop back because hideDefaults()
       used to run only once, early. With a real map in the scene that call is
       not a backdrop, it is a bug: it re-shows the default arena floor AT y=0,
       on top of the map's own terrain, and the little water disc at the arena
       centre. That is where the grid and the shader circle players kept
       seeing around the battlefield came from. */
    if(this._glbMapActive) return;
    if(this.ground){
      this.ground.position.y = 0;
      this.ground.scale.set(1, 1, 1);
      this.ground.visible = true;
    }
    if(this._lakeMesh) this._lakeMesh.visible = true;
    if(this.scene) this.scene.background = _backdropColor(ARENA_BACKDROP);
    /* Back to the plain arena, so back to plain midday light -- otherwise a
       morning key and a warm ambient would still be running over a map that
       never asked for them. */
    this.applyMapLighting(null);
  }

  _makeWalls(){
    const wallMat = Toon.mat({ map: this.texWall });
    const hw = 4;
    const hh = 6;
    const half = this.half - hw / 2;

    const addBox = (x, z, w, d, h) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(geo, wallMat);
      m.position.set(x, h / 2, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
      this.walls.push({ x, z, w, d, mesh: m });
      return m;
    };

    // Border walls
    addBox(0, -half, this.size - hw, hw, hh);
    addBox(0, half, this.size - hw, hw, hh);
    addBox(-half, 0, hw, this.size - hw, hh);
    addBox(half, 0, hw, this.size - hw, hh);

    // Corner pillars
    const pSize = 3;
    const pOff = half - pSize / 2;
    addBox(-pOff, -pOff, pSize, pSize, hh);
    addBox(pOff, -pOff, pSize, pSize, hh);
    addBox(-pOff, pOff, pSize, pSize, hh);
    addBox(pOff, pOff, pSize, pSize, hh);

    // Internal symmetrical walls — 4 blocks around the lake
    const blockW = 5, blockD = 3;
    const dist = 22;
    addBox(dist, 0, blockW, blockD, hh);
    addBox(-dist, 0, blockW, blockD, hh);
    addBox(0, dist, blockD, blockW, hh);
    addBox(0, -dist, blockD, blockW, hh);

    // 4 diagonal blocks
    const dd = 16;
    addBox(dd, dd, blockW * 0.6, blockW * 0.6, hh * 0.7);
    addBox(-dd, dd, blockW * 0.6, blockW * 0.6, hh * 0.7);
    addBox(dd, -dd, blockW * 0.6, blockW * 0.6, hh * 0.7);
    addBox(-dd, -dd, blockW * 0.6, blockW * 0.6, hh * 0.7);
  }

  collides(x, z, r){
    return this.collidesWallsOnly(x, z, r);
  }

  /* Called ~90x per aim-line rebuild and by every tank, so it must not scan the
     whole map. See the SPATIAL INDEX note in the constructor. */
  collidesWallsOnly(x, z, r){
    if(!this.walls.length) return false;
    this._ensureIndex();
    return this._queryCell(this._idxWall, x, z, (w) => {
      if(w.glbCover) return false;
      const hx = w.w / 2 + r, hz = w.d / 2 + r;
      return Math.abs(x - w.x) < hx && Math.abs(z - w.z) < hz;
    });
  }

  /* AI QUERIES, WHICH RESPECT COVER.

     collidesWallsOnly() above answers "is this a wall a TANK runs into", and it
     deliberately skips glbCover. That skip is why every AI-facing question was
     coming back "clear":

       * a line-of-sight ray passed straight through every building;
       * the bot wall-avoid probes found nothing and drove into cover;
       * the navigation grid baked as almost entirely free, so pathfinding
         correctly reported the way was clear on every single query.

     It is also inconsistent with the rest of the game. Shells are real Rapier
     bodies and they DO stop at cover, and the map teardown code calls these
     entries "cover-wall colliders". So cover was solid to gunfire and invisible
     to everything that thinks.

     This is the same query with the cover included, for sight lines and for
     navigation. Tank movement is left exactly as it was -- whether a tank
     should physically stop at scenery is a game-feel decision, not one to be
     changed silently underneath an AI request -- but the bots now see and plan
     around cover that shells already respect. */
  collidesForAI(x, z, r){
    if(!this.walls.length) return false;
    this._ensureIndex();
    return this._queryCell(this._idxWall, x, z, (w) => {
      const hx = w.w / 2 + r, hz = w.d / 2 + r;
      return Math.abs(x - w.x) < hx && Math.abs(z - w.z) < hz;
    });
  }

  _inLake(x, z, pad = 0){
    for(const l of this.lakes){
      const dx = x - l.x, dz = z - l.z;
      if(dx*dx + dz*dz < (l.r + pad)*(l.r + pad)) return true;
    }
    return false;
  }

  lakeAt(x, z){
    for(const l of this.lakes){
      const dx = x - l.x, dz = z - l.z;
      if(dx*dx + dz*dz < l.r*l.r) return l;
    }
    return null;
  }

  waveHeight(x, z, time){
    const wave = Math.sin(x * 0.2 + time * 1.5) * Math.cos(z * 0.2 + time * 1.2) * 0.04;
    return Math.max(0, wave);
  }

  randomSpawn(){
    for(let tries = 0; tries < 200; tries++){
      const x = (Math.random() - 0.5) * this.size * 0.85;
      const z = (Math.random() - 0.5) * this.size * 0.85;
      if(this._inLake(x, z, 4)) continue;
      if(this.collides(x, z, 3)) continue;
      return { x, z };
    }
    return { x: 0, z: 0 };
  }

  /* Both of these are called for EVERY tank EVERY frame and used to scan the
     entire bush list twice over, once each. They share the spatial index now,
     so the work is proportional to the bushes actually nearby. */
  hidingIn(x, z){
    if(this._inPlayerBush(x, z)) return 'bush';
    const r = CONFIG.BUSH_HIDE_RADIUS;
    const rr = r * r;
    if(!this.bushes.length) return null;
    this._ensureIndex();
    let hit = false;
    this._queryCell(this._idxBush, x, z, (b) => {
      const dx = x - b.x, dz = z - b.z;
      if(dx*dx + dz*dz < rr){ hit = true; return true; }
      return false;
    });
    return hit ? 'bush' : null;
  }
  /* Super bushes are far bigger than the fixed radius the spatial index assumes. */
  _inPlayerBush(x, z){
    for(const b of this.bushes){
      if(b.isPlayerBush && Math.hypot(x - b.x, z - b.z) < (b.radius || 3.2)) return true;
    }
    return false;
  }
  /* ============================================================================
     BUSH BODIES: A CLUMP OF BUSHES IS ONE BUSH

     Hiding has two phases (see Tank._updateCover): touching cover fades you to
     20%, and two seconds of perfect stillness makes you vanish. The question
     that decides whether the clock RESTARTS is "did I leave the bush?" — and a
     hedge is five bushes in a row, so answering it one disc at a time would
     punish a player for creeping from one leaf to the next inside what is
     visually a single continuous clump.

     So the bushes are grouped once per map into bodies: union-find over every
     pair whose discs are within BUSH_BODY_LINK of each other. Two bushes that
     touch, or nearly touch, are the same body; a bush across the map is not.

     Cost is O(n²) but it runs ONCE per map (cached on the array, like
     _coverList), on a list of a few hundred plants — not per tank per frame.

     bushBodyAt() is the per-frame query, and it is deliberately a flat scan of
     the SAME bush list the index is built from: it must return the body of the
     bush the tank is standing IN, and the spatial index is bucketed by
     BUSH_HIDE_RADIUS, which is smaller than the touch radius used here. */
  _bushBodies(){
    const bushes = this.bushes || [];
    if(this._bodyCache && this._bodySrcBush === bushes && this._bodyLen === bushes.length){
      return this._bodyCache;
    }
    const n = bushes.length;
    const parent = new Array(n);
    for(let i = 0; i < n; i++) parent[i] = i;
    const find = (i) => { while(parent[i] !== i){ parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const link = CONFIG.BUSH_BODY_LINK != null ? CONFIG.BUSH_BODY_LINK : 2.5;
    const defR = CONFIG.BUSH_HIDE_RADIUS || 3.2;
    for(let i = 0; i < n; i++){
      const a = bushes[i];
      const ar = a.radius || defR;
      for(let j = i + 1; j < n; j++){
        const b = bushes[j];
        const br = b.radius || defR;
        const dx = a.x - b.x, dz = a.z - b.z;
        const reach = ar + br + link;
        if(dx*dx + dz*dz <= reach*reach){
          const ri = find(i), rj = find(j);
          if(ri !== rj) parent[rj] = ri;
        }
      }
    }
    const ids = new Array(n);
    for(let i = 0; i < n; i++) ids[i] = find(i);
    this._bodyCache = ids;
    this._bodySrcBush = bushes;
    this._bodyLen = n;
    return ids;
  }

  /* The body id of the bush whose disc this point is inside (or just touching),
     or -1 in the open. A body id is stable for the life of the map, so a tank
     can compare it frame to frame to tell "same clump" from "new clump". */
  bushBodyAt(x, z){
    const bushes = this.bushes || [];
    if(!bushes.length) return -1;
    const ids = this._bushBodies();
    const defR = CONFIG.BUSH_HIDE_RADIUS || 3.2;
    /* Touch margin: the tank counts as in the bush when its CENTRE is within
       the bush's own radius plus a hull half-width, which is roughly where the
       leaves start overlapping the hull. */
    const touch = 1.2;
    let best = -1, bestD = Infinity;
    for(let i = 0; i < bushes.length; i++){
      const b = bushes[i];
      const r = (b.radius || defR) + touch;
      const dx = x - b.x, dz = z - b.z;
      const d = dx*dx + dz*dz;
      if(d <= r*r && d < bestD){ bestD = d; best = ids[i]; }
    }
    return best;
  }

  camoFactor(x, z){
    if(this._inPlayerBush(x, z)) return 0;
    const r = CONFIG.BUSH_HIDE_RADIUS + 2;
    const rr = r * r;
    if(!this.bushes.length) return 1;
    this._ensureIndex();
    let faded = false;
    this._queryCell(this._idxBush, x, z, (b) => {
      const dx = x - b.x, dz = z - b.z;
      if(dx*dx + dz*dz < rr){ faded = true; return true; }
      return false;
    });
    return faded ? 0.3 : 1;
  }

  /* ============================================================================
     COVER: HOW MUCH OF A TANK IS ACTUALLY UNDER SOMETHING

     hidingIn()/camoFactor() above answer "is the tank's CENTRE inside a bush",
     and they only ever look at bushes -- TREE_HIDE_RADIUS was defined in config
     and never read by either. So a tank parked against a tree, which is what
     Kaukaz is full of, got no cover at all.

     This is the overlap version, and it answers a different question: what
     FRACTION of the tank is under foliage. That is the thing the player is
     judging when they reverse into a tree and expect to be hidden, and a centre
     test gets that wrong in both directions -- it says "hidden" while a tank is
     mostly poking out past a small bush, and "exposed" while a big tank is
     almost entirely swallowed by a large one.

     WHY A GRID SAMPLE AND NOT AN AREA CALCULATION

     The honest shape is the intersection of a rotated rectangle with a circle,
     which is not worth doing per tank per frame. Instead the tank footprint is
     sampled on a small fixed lattice and a sample counts as covered when it
     falls inside ANY foliage disc. At 5x5 that is 25 point tests per tank,
     which is nothing next to the 64 the physics step already does, and the
     quantisation is well under the 50% threshold's resolution: the result can
     only land on multiples of 4%.

     WHY THE RADIUS IS HALVED

     A sample counts when it is within FOLIAGE_REACH of a plant's centre, and
     the tank's own samples are spread over its half-extents. Foliage disc
     radius is the plant's hide radius (what the player sees as cover) while
     TANK_SAMPLE_REACH is how far from the tank's centre a sample may sit and
     still count. Keeping the two separate is what lets a small tank be covered
     by a big tree and a big tank by a small bush without either being clipped
     by the other's number.

     Returns 0..1. Callers decide what counts as hidden. */
  coverOverlap(tank, halfW, halfL){
    const list = this._coverList();
    if(!list || !list.length) return 0;

    /* Fast reject: nothing within reach of the tank's outer edge can help. */
    const reach = CONFIG.COVER_SAMPLE_REACH;
    const maxR = Math.hypot(halfW, halfL) + reach;
    let any = false;
    for(let i = 0; i < list.length; i++){
      const dx = list[i].x - tank.x, dz = list[i].z - tank.z;
      const r = list[i].r + maxR;
      if(dx*dx + dz*dz <= r*r){ any = true; break; }
    }
    if(!any) return 0;

    const N = CONFIG.COVER_SAMPLES;          /* samples per axis */
    let hit = 0, total = 0;
    for(let i = 0; i < N; i++){
      /* Offset of this sample row/column within the tank footprint. */
      const fx = (N === 1) ? 0 : (i / (N - 1)) * 2 - 1;
      const sx = tank.x + fx * halfW;
      for(let j = 0; j < N; j++){
        const fz = (N === 1) ? 0 : (j / (N - 1)) * 2 - 1;
        const sz = tank.z + fz * halfL;
        total++;
        for(let k = 0; k < list.length; k++){
          const c = list[k];
          const dx = sx - c.x, dz = sz - c.z;
          const rr = c.r + reach;
          if(dx*dx + dz*dz <= rr*rr){ hit++; break; }
        }
      }
    }
    return total ? (hit / total) : 0;
  }

  /* Every plant that can hide a tank: bushes AND trees, flattened to one list
     of {x, z, r}. Built once per map and rebuilt when the cover sources
     change, because coverOverlap runs for every tank every frame.

     THREE SOURCES, NOT TWO — AND THE THIRD ONE IS THE BUG THIS FIXES.

       * this.bushes    — GLB bushes, and player-planted ones.
       * this._glbPines  — conifers inside a loaded GLB map.
       * this.trees      — the OBJ nature trees, added by _spawnStartProps and
                          by Models.js.

     `this.trees` was simply not in this list, so an OBJ tree was scenery and
     nothing else: no cover, no camouflage, no hidden — the tank could reverse
     into a tree canopy and stay plainly visible, which is what a player sees
     and reasonably reads as a bug. Only GLB pines ever granted cover, so the
     feature appeared to work on maps with authored pines and not on any map
     using the nature trees.

     The cache key tracks all three sources (identity AND length, as before),
     so a tree added mid-match is picked up on the next frame rather than
     needing a manual invalidation. */
  _coverList(){
    const bushes = this.bushes || [];
    const pines = this._glbPines || [];
    const trees = this.trees || [];
    if(this._coverSrcBush === bushes && this._coverSrcPines === pines &&
       this._coverSrcTrees === trees &&
       this._coverLenBush === bushes.length && this._coverLenPines === pines.length &&
       this._coverLenTrees === trees.length &&
       this._coverCache){
      return this._coverCache;
    }
    const out = [];
    const bR = CONFIG.BUSH_HIDE_RADIUS;
    for(const b of bushes) out.push({ x: b.x, z: b.z, r: b.radius || bR });
    /* Trees carry their own radius already (world.js computes it from the
       canopy's world scale); fall back to the configured one when it has none. */
    const tR = CONFIG.TREE_HIDE_RADIUS;
    for(const p of pines) out.push({ x: p.x, z: p.z, r: p.radius || tR });
    /* The OBJ nature trees carry no radius at all — they are pushed as bare
       {x, z, mesh}. Measured off the mesh so a big old oak and a sapling are
       not both worth the configured minimum, and the world-space scale is
       already applied to the clone that was added to the scene. */
    for(const t of trees){
      let r = t.radius;
      if(!r && t.mesh){
        try {
          const s = t.mesh.scale;
          const m = Math.max(Math.abs(s.x), Math.abs(s.z));
          r = Math.max(2.5, Math.min(m * 2.2, 14));
        } catch(e){ r = 0; }
      }
      out.push({ x: t.x, z: t.z, r: r || tR });
    }
    this._coverCache = out;
    this._coverSrcBush = bushes;
    this._coverSrcPines = pines;
    this._coverSrcTrees = trees;
    this._coverLenBush = bushes.length;
    this._coverLenPines = pines.length;
    this._coverLenTrees = trees.length;
    return out;
  }

  addPlayerBush(x, z, scale, groundY){
    const bushMat = Toon.mat({ color: 0x2e7a36, flatShading: true });
    const grp = new THREE.Group();
    const cluster = new THREE.Group();
    const sc = 1.3 * (scale || 1);
    const positions = [[0,0,0,1.1],[1.1,0.2,0.3,0.8],[-1.0,0.25,-0.4,0.75],[0.3,0.35,-1.0,0.7],[-0.2,0.15,1.0,0.8]];
    positions.forEach(p => {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(p[3] * sc, 1), bushMat);
      s.position.set(p[0] * sc, p[1] * sc + 0.5, p[2] * sc);
      s.castShadow = true; s.receiveShadow = true;
      cluster.add(s);
    });
    grp.add(cluster);
    grp.position.set(x, groundY || 0, z);
    this.scene.add(grp);
    const entry = { x, z, mesh: grp, isPlayerBush: true, radius: 3.2 * (scale || 1) };
    this.bushes.push(entry);
    return entry;
  }

  removePlayerBush(entry){
    if(!entry) return;
    const idx = this.bushes.indexOf(entry);
    if(idx >= 0) this.bushes.splice(idx, 1);
    this.scene.remove(entry.mesh);
    entry.mesh.traverse(o => { if(o.isMesh){ if(o.material) o.material.dispose(); o.geometry.dispose(); } });
  }
/* THE SCATTERED NATURE TREES ARE GONE.

     This method used to scatter thirty-odd OBJ trees over any arena whose
     authored foliage count was below six, and it used to be an empty function
     before that — which is the whole history of the camouflage feature in two
     steps: nothing was placed, then too much was placed, and neither version
     concealed anything.

     MEASURED, on a live match of a bare map, with the scatter at full tilt:
     thirty-two trees, canopy radii 2.50 to 2.93, against a tank whose collider
     half-width is 9.17. A disc that size overlaps roughly a ninth of the hull
     even with the tank parked on the tree's exact centre — coverOverlap read
     0.08 to 0.12 dead under one, which maps to a camoFactor of 1, i.e.
     completely visible.

     And they were scenery explicitly flagged `noPhysics` (see the GLB tree
     handler above), so you drove straight through them. Which made them the
     worst of both halves at once: something that reads as a solid obstacle and
     behaves like fog. "Why are these trees here and why can't I hit them" was
     the correct question and there was no good answer to give.

     Foliage here is the MAP's job. A map that wants cover ships bushes or
     conifers; those reach _coverList() through the authored path and work
     properly. A map that ships none is a bare arena, and a bare arena is a
     legitimate thing for a map to be.

     WHAT IS LEFT, and why it is not simply deleted: `treesPlaced` is the
     one-shot flag Game._spawnStartProps checks so this is asked once per match
     rather than every frame, and _buildTreeBlobs(null) tears down the merged
     shadow mesh so blobs left by a previously loaded map cannot survive into
     this one. Both still have callers and both still do their job; only the
     scattering is gone. */
  tryPlaceTrees(){
    if(this.treesPlaced) return;
    this.treesPlaced = true;
    /* The map's own trees, painted as ground discs.

       This used to pass `null`, which tore the old blobs down and built nothing:
       correct back when the scattered trees it was written for were deleted, and
       dead weight since, because the GLB handlers turned real shadow casting
       back on for every conifer. Having just removed that (see loadGLBModel), a
       forest with no ground shadow at all looks pasted onto the terrain, so the
       spots the pine/taiga handler has been collecting go here instead. */
    this._buildTreeBlobs(this._treeBlobSpots);
    this.invalidateIndex();
  }

  /* One unlit mesh holding a soft disc under every placed tree, in place of
     thirty real shadow casters. This is what the pine/taiga handlers in
     loadGLBModel buy with their `castShadow = false`: the forest keeps a
     shadow on the ground without paying for a second pass through the shadow
     map, which is the pass that cannot be frustum-culled and runs at the
     shadow map's own resolution.

     MERGED RATHER THAN ONE DISC PER TREE, because one disc per tree would be
     thirty-odd draw calls to replace thirty-odd shadow-map draws — a straight
     trade, and not obviously a win. Merged, it is ONE draw call of ten
     triangles each, which is the actual saving.

     The geometry is built by hand rather than from CircleGeometry clones plus a
     merge helper: a circle is position/normal/uv and an index, and appending
     thirty of them is a few lines that cannot silently drop an attribute the way
     a generic merge can. Every disc is written at its world position, so the
     mesh has an identity transform and its matrix never has to change. */
  _buildTreeBlobs(spots){
    if(this._treeBlobs){
      this.scene.remove(this._treeBlobs);
      if(this._treeBlobsGeo) this._treeBlobsGeo.dispose();
      if(this._treeBlobs.material) this._treeBlobs.material.dispose();
      this._treeBlobs = null; this._treeBlobsGeo = null;
    }
    if(!spots || !spots.length) return;

    const SEG = 10;                     /* ten triangles per disc — a blob is a blob */
    const perDisc = SEG + 1;            /* centre plus rim */
    const n = spots.length;

    const pos   = new Float32Array(n * perDisc * 3);
    const nor   = new Float32Array(n * perDisc * 3);
    const uv    = new Float32Array(n * perDisc * 2);
    const index = new Uint32Array(n * SEG * 3);

    let vp = 0, up = 0, ip = 0, base = 0;
    for(const s of spots){
      const r = s.r;
      /* Centre vertex first, so the fan below is a clean triangle strip. */
      pos[vp] = s.x; pos[vp+1] = 0.02; pos[vp+2] = s.z;
      nor[vp] = 0; nor[vp+1] = 1; nor[vp+2] = 0;
      uv[up] = 0.5; uv[up+1] = 0.5;
      vp += 3; up += 2; base += 1;
      for(let i = 0; i < SEG; i++){
        const a = (i / SEG) * Math.PI * 2;
        pos[vp] = s.x + Math.cos(a) * r; pos[vp+1] = 0.02; pos[vp+2] = s.z + Math.sin(a) * r;
        nor[vp] = 0; nor[vp+1] = 1; nor[vp+2] = 0;
        uv[up] = 0.5 + Math.cos(a) * 0.5; uv[up+1] = 0.5 + Math.sin(a) * 0.5;
        vp += 3; up += 2;
      }
      for(let i = 0; i < SEG; i++){
        index[ip] = base; index[ip+1] = base + 1 + i; index[ip+2] = base + 1 + ((i + 1) % SEG);
        ip += 3;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal',   new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv',       new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();

    /* Unlit and translucent: this is a painted shadow, not geometry, so it must
       not respond to the sun and must not write depth, or it punches a hole in
       the ground it is lying on. polygonOffset lifts it clear of bumpy terrain so
       a slope cannot z-fight it into stripes. */
    const mat = new THREE.MeshBasicMaterial({
      color: 0x0d1408, transparent: true, opacity: 0.34,
      depthWrite: false, fog: true, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'treeBlobs';
    mesh.renderOrder = 1;
    mesh.matrixAutoUpdate = false;      /* identity transform, world-space verts */
    mesh.updateMatrixWorld(true);
    this.scene.add(mesh);
    this._treeBlobs = mesh;
    this._treeBlobsGeo = geo;
  }

  update(dt, time, tankPos){
    /* Before anything else in here, because it is the one thing in this method
       that has to happen every frame regardless of what the water is doing. */
    this.syncFoliageInstances();
    for(const mat of this._waterMaterials){
      mat.uniforms.uTime.value = time;
      if(tankPos && mat.uniforms.uTankPosition){
        mat.uniforms.uTankPosition.value.set(tankPos.x, 0, tankPos.z);
      }
    }
  }

  loadCustomMapData(data){
    if(!data || !data.objects) return;
    // A custom map replaces the GLB battle map — swap them atomically so no
    // frame is rendered with an empty arena.
    this._disposeGLBGroup();
    this._clearCustom();
    const rockMat = Toon.mat({ color: 0x6a6e72, flatShading: true });
    const bushMat = Toon.mat({ color: 0x3a7a38, flatShading: true });
    const trunkMat = Toon.mat({ color: 0x6b4a2b });
    const leafMat = Toon.mat({ color: 0x2f8f3f, flatShading: true });
    this.spawnPoints = {};
    this.blueBoxes = [];
    data.objects.forEach(d => {
      if(d.type === 'spawnpoint'){
        const key = d.subType || 'player';
        if(!this.spawnPoints[key]) this.spawnPoints[key] = [];
        this.spawnPoints[key].push({ x:d.x, z:d.z, ry:d.ry || 0 });
        return;
      }
      if(d.type === 'gladiatorbox'){
        this.blueBoxes.push({ x:d.x, z:d.z });
        return;
      }
      if(d.type === 'tree'){
        const grp = new THREE.Group();
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.9, 3.2, 8), trunkMat);
        const fol = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5.5, 10), leafMat);
        trunk.position.y = 1.6; trunk.castShadow = trunk.receiveShadow = true;
        fol.position.y = 4.2; fol.castShadow = fol.receiveShadow = true;
        grp.add(trunk); grp.add(fol);
        grp.position.set(d.x, 0, d.z);
        grp.scale.set(d.sx || 1, d.sy || 1, d.sz || 1);
        grp.rotation.y = d.ry || 0;
        this.scene.add(grp);
        this._customMeshes.push(grp);
        this.bushes.push({ x: d.x, z: d.z, mesh: grp, custom: true });
        return;
      }
      let mesh;
      if(d.isModel && d.modelName){
        const geo = new THREE.BoxGeometry(4, 4, 4);
        const mat = Toon.mat({ color: d.color || 0x888888 });
        mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(d.x, d.y, d.z);
        mesh.scale.set(d.sx, d.sy, d.sz);
        mesh.rotation.y = d.ry;
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
        this._customMeshes.push(mesh);
        if(d.type === 'water'){
          const r = Math.max(d.sx, d.sz) * 3;
          this.lakes.push({ x: d.x, z: d.z, r, custom: true });
        } else {
          const w = 4 * d.sx, dd = 4 * d.sz;
          this.walls.push({ x: d.x, z: d.z, w, d: dd, mesh, custom: true });
        }
        const loadModel = (grp) => {
          if(!grp) return;
          const clone = grp.clone(true);
          clone.position.set(d.x, d.y, d.z);
          clone.scale.set(d.sx, d.sy, d.sz);
          clone.rotation.y = d.ry;
          clone.traverse(o => {
            if(!o.isMesh) return;
            o.castShadow = true;
            o.receiveShadow = true;
            if(o.userData && o.userData.noShadow){ o.castShadow = false; }
            // Object3D.clone() only copies the node tree — geometry and
            // material stay SHARED with Models._cache. _clearCustom() disposes
            // them, which used to free the hull geometry every tank using this
            // model was drawing from (the outline keeps its own cloned
            // geometry, so those tanks survived as outlines only). Give this
            // map object its own copies so disposal stays local.
            if(o.geometry) o.geometry = o.geometry.clone();
            if(o.material){
              o.material = Array.isArray(o.material)
                ? o.material.map(m => m.clone())
                : o.material.clone();
            }
          });
          this.scene.add(clone);
          this._customMeshes.push(clone);
          this.scene.remove(mesh);
          const idx = this.walls.findIndex(w => w.mesh === mesh);
          if(idx >= 0) this.walls[idx].mesh = clone;
        };
        if(d.modelData){
          const loader = Models.loader();
          if(loader){
            const bin = atob(d.modelData);
            const buf = new ArrayBuffer(bin.length);
            const view = new Uint8Array(buf);
            for(let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
            loader.parse(buf, '', (result) => {
              loadModel(result && result.scene ? result.scene : result);
            }, () => {});
          }
        } else if(window.Models){
          Models.load(d.modelName).then(grp => loadModel(grp));
        }
        return;
      }
      let geo;
      switch(d.kind){
        case 'cube':     geo = new THREE.BoxGeometry(6, 6, 6); break;
        case 'pyramid':  geo = new THREE.ConeGeometry(4, 7, 4); break;
        case 'cone':     geo = new THREE.ConeGeometry(3.5, 7, 18); break;
        case 'torus':    geo = new THREE.TorusGeometry(3, 1.2, 12, 24); break;
        case 'cylinder': geo = new THREE.CylinderGeometry(3, 3, 6, 18); break;
        default: geo = new THREE.BoxGeometry(6, 6, 6);
      }
      const mat = (d.type === 'water') ? Toon.mat({ color: 0x61B2FF, transparent: true, opacity: 0.85 })
                 : (d.type === 'bush' ? bushMat : rockMat);
      mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(d.x, d.y, d.z);
      mesh.scale.set(d.sx, d.sy, d.sz);
      mesh.rotation.y = d.ry;
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
      this._customMeshes.push(mesh);
      if(d.type === 'water'){
        const r = Math.max(d.sx, d.sz) * 3;
        this.lakes.push({ x: d.x, z: d.z, r, custom: true });
      } else if(d.type === 'bush'){
        this.bushes.push({ x: d.x, z: d.z, mesh, custom: true });
      } else {
        const w = 6 * d.sx, dd = 6 * d.sz;
        this.walls.push({ x: d.x, z: d.z, w, d: dd, mesh, custom: true });
      }
    });
  }

  /* Remove + dispose the active GLB battle map. Kept out of _clearCustom():
     _resetArena() fires _clearCustom() BEFORE the next map finishes its
     async load, so disposing here used to blank the arena (ground already
     hidden by hideDefaults()) until — or unless — the new GLB arrived. */
  /* ============================================================================
     FOLIAGE INSTANCING — 33 draw calls down to 3
     ============================================================================
     WHY THIS EXISTS AT ALL, since the first instinct is "just use
     InstancedMesh", which is what it does.

     Kaukaz, the biggest map in the game, ships 33 conifers. Each one is its own
     GLTF mesh, so each one is its own draw call -- and the naive reading is that
     these should have been authored as one instanced mesh in the first place.
     They are not, and that is what this method has to undo.

     MEASURED, by hashing the raw vertex bytes of every foliage node in the GLB
     rather than trusting the vertex counts:

         primitive 0   28 verts, 18 trees   -> 1 distinct byte layout
         primitive 0   46 verts, 15 trees   -> 1 distinct byte layout
         primitive 1  978 verts, 15 trees   -> 1 distinct byte layout

     Every taiga is the same 28 vertices. Every pine is the same 46-vertex bark
     plus the same 978-vertex canopy. The trees are byte-identical; only the
     node transform differs, and that lives on the node, not in the buffer. This
     is a scene that was instanced in the authoring tool and flattened on export,
     which is the normal behaviour of every DCC that writes glTF.

     So InstancedMesh is available here, and it is worth taking: 33 draw calls
     become 3, on top of the 33 shadow-map draws the pine handler no longer
     casts (see loadGLBModel). For a map whose whole point is a forest, that is
     most of the scene's submission cost.

     WHAT IS *NOT* TOUCHED, and this is the whole trick:

     The per-tree Object3D roots STAY IN THE SCENE GRAPH AND KEEP BEING MOVED BY
     THE EXISTING CODE. Game._update's foliage loop still writes
     `p.obj.rotation.x` for the wind and the contact shake; the bush billboard
     pass still writes `b.obj.rotation`; cover, noPhysics, the radius records
     and the teardown all still see the same object they saw before. None of
     that needed to know this method exists.

     What leaves the graph is only the DRAWABLE MESHES underneath those roots,
     and what replaces them is an InstancedMesh whose matrices are REBUILT FROM
     THE ROOTS' LIVE matrixWorld EVERY FRAME (syncFoliageInstances). So an
     instance matrix is always `root.matrixWorld * meshLocalOffset` -- the root
     does whatever it has always done, and the batch follows it.

     The alternative, storing each tree's matrix once at build time and letting
     the wind rotate a detached copy of the root, would have meant rewriting
     three call sites in game.js and would have been a different change with a
     different risk profile. This one cannot desynchronise from the animation
     because it reads the animation's own output.

     ANYTHING THAT DOES NOT MATCH IS LEFT ALONE. A group needs identical vertex
     bytes AND an equivalent material to be batched, and a group of one is not
     worth an InstancedMesh. A map with a hand-placed hero tree in it therefore
     still renders correctly: that tree simply stays an ordinary mesh.
     ============================================================================ */
  _instanceFoliage(grp){
    /* Roots are found by NAME, the same convention the classification above
       already established, and then walked UP to the map root so a tree whose
       bark and canopy are two child meshes is treated as one tree rather than
       two. Same walk, same reason, as the pine and bush handlers. */
    const roots = [];
    const seenRoots = new Set();
    grp.traverse(o => {
      const lower = (o.name || '').toLowerCase();
      if(!/(pine|taiga|tree|bush|forest)/.test(lower)) return;
      if(!(o.isGroup || o.isMesh)) return;
      let r = o;
      while(r.parent && r.parent !== grp) r = r.parent;
      if(seenRoots.has(r)) return;
      seenRoots.add(r);
      roots.push(r);
    });
    if(roots.length < 2) return;

    /* A geometry's identity is its VERTEX DATA, not the object: GLTFLoader
       hands every node its own BufferGeometry wrapper even when two of them
       wrap the same bytes, which is precisely the case here. Hashing position,
       normal and uv together matters -- position alone would happily batch two
       trees whose canopies share a silhouette but whose normals or wind UVs
       differ, and the batch would then draw one of them with the other's
       shading. uv in particular is what the foliage wind reads. */
    const geoKeyCache = new WeakMap();
    const geoKey = (g) => {
      let k = geoKeyCache.get(g);
      if(k) return k;
      let h = 5381;
      for(const name of ['position', 'normal', 'uv']){
        const a = g.getAttribute && g.getAttribute(name);
        if(!a || !a.array){ h = ((h * 33) ^ 0) >>> 0; continue; }
        const arr = a.array;
        for(let i = 0; i < arr.length; i++) h = ((h * 33) ^ (arr[i] * 8191 | 0)) >>> 0;
        h = ((h * 33) ^ a.itemSize) >>> 0;
      }
      h = ((h * 33) ^ (g.index ? g.index.count : 0)) >>> 0;
      k = String(h);
      geoKeyCache.set(g, k);
      return k;
    };

    /* Materials cannot be keyed by identity for the same reason geometries
       cannot. loadGLBModel replaces every GLB material with a fresh Toon.mat(),
       so Kaukaz's 18 identical taiga hold 18 DIFFERENT material objects that
       happen to describe the same surface. Keying on uuid would therefore
       produce eighteen groups of one and batch nothing at all -- which is the
       failure mode this whole method exists to avoid, and it would have looked
       like the idea simply not working.

       So the key is what the material actually LOOKS like. The map is the
       identity that matters (two taiga with different bark textures are not
       interchangeable), and colour is included because a map may legitimately
       tint individual trees. Anything not captured here falls into its own
       group and is simply not batched, which is the safe direction to be wrong
       in. */
    const matKey = (m) => {
      if(!m) return 'null';
      const c = m.color ? m.color.getHexString() : '';
      const map = m.map ? m.map.uuid : '';
      return [map, c, m.alphaTest, m.transparent, m.opacity, m.side, m.depthWrite].join(':');
    };

    grp.updateMatrixWorld(true);
    const inv = new THREE.Matrix4();
    const rel = new THREE.Matrix4();

    /* THE INSTANCE MATRICES ARE WRITTEN IN WORLD SPACE, SO THE BATCH MUST BE
       PARENTED TO THE SCENE — NOT TO THE MAP GROUP.

       This is the missing-trees bug, and it is a units mistake rather than a
       logic one.

       An InstancedMesh's per-instance matrices are applied in its OWN local
       space and then multiplied by its own world matrix on the way to the
       shader. The matrices this method writes are WORLD matrices:

           rel = inverse(root.matrixWorld) * mesh.matrixWorld      (build time)
           sync: m = root.matrixWorld * rel  ->  mesh.matrixWorld  (per frame)

       So parenting the batch to `grp` means every instance gets grp's
       transform applied to it a SECOND time. And grp carries the map's
       SCALE — 228x on Core II, 120x on Dream, 167x on Core. A tree that was
       authored at 3 units ends up at 3 x 228 x 228 units from the origin: tens
       of thousands of units away, far outside the camera's far plane, and
       therefore not drawn at all.

       That is exactly the reported symptom: a map that loads, reports its
       spawn points, and has no trees. The trees are not missing, they are
       100,000 units away. Maps where the instancing never ran (fewer than two
       batchable roots) keep their original meshes parented under grp and look
       correct, which is why it reads as "some maps".

       `inv` of the group's matrix converts a world matrix into the group-local
       one the batch needs, and is applied at BUILD time to the relative
       matrices and at SYNC time to the animated ones — so the wind still
       drives them and the scale is applied exactly once, by grp. */
    /* TWO MATRICES, AND THE SECOND ONE EXISTS BECAUSE OF A BUG THAT LOOKED LIKE A
       TYPO.

       `grpInv` is the inverse of the group's world matrix and has to stay that
       value for the whole method — it is handed to every batch so that
       syncFoliageInstances() can keep converting world matrices into
       group-local ones as the wind moves them.

       It was ALSO being used as the scratch matrix for the per-instance world
       matrix, which destroys it on the first iteration. Every batch therefore
       stored whatever the previous loop iteration left behind, and the
       conversion applied at sync time was arithmetic on garbage. That is what
       lost the trees a second time, immediately after the first fix appeared
       to work: the build-time matrices were right and the per-frame ones were
       not, so the trees were correct for one frame and wrong for every frame
       after it.

       `m` is the scratch. `grpInv` is the constant. They must never be the
       same variable. */
    const grpInv = new THREE.Matrix4();
    try { grpInv.copy(grp.matrixWorld).invert(); } catch (e) { grpInv.identity(); }
    const m = new THREE.Matrix4();      /* world matrix of one instance */
    const out = new THREE.Matrix4();   /* that instance, in grp-local space */

    const groups = new Map();       /* key -> [{ root, rel, geo, mat, mesh }] */
    for(const root of roots){
      inv.copy(root.matrixWorld).invert();
      const members = [];
      root.traverse(c => { if(c.isMesh && c.geometry && c.material) members.push(c); });
      for(const mesh of members){
        const key = geoKey(mesh.geometry) + '|' + matKey(mesh.material);
        let g = groups.get(key);
        if(!g){ g = []; groups.set(key, g); }
        rel.multiplyMatrices(inv, mesh.matrixWorld);
        g.push({
          root, mesh, geo: mesh.geometry, mat: mesh.material,
          rel: rel.clone(),
          cast: mesh.castShadow, recv: mesh.receiveShadow
        });
      }
    }

    const batches = [];
    let merged = 0;
    for(const members of groups.values()){
      if(members.length < 2) continue;      /* see the header: a group of one is not a batch */
      const first = members[0];
      const inst = new THREE.InstancedMesh(first.geo, first.mat, members.length);
      /* NOT FRUSTUM CULLED, deliberately.

         An InstancedMesh culls itself against the bounding sphere of its BASE
         geometry, which sits at the origin -- so every tree in the batch would
         be culled the moment the camera looked away from the origin, and a
         forest would blink out of existence as you drove. Recomputing a correct
         per-batch sphere is possible but ties this to a three-version detail,
         and the alternative is merely that some off-screen trees get their
         vertices transformed and discarded, which the GPU does for free. */
      inst.frustumCulled = false;
      inst.castShadow = first.cast;
      inst.receiveShadow = first.recv;
      inst.renderOrder = first.mesh.renderOrder;
      /* Added to the MAP ROOT, not to any tree: an InstancedMesh parented under
         one of the roots it is batching would have its own matrices scaled and
         rotated by that root a second time.

         The instance matrices are pre-multiplied by the inverse of grp's world
         matrix above, so grp's scale is applied exactly ONCE — by grp itself —
         rather than twice. See the grpInv note for why that was the bug. */
      grp.add(inst);

      for(let i = 0; i < members.length; i++){
        const member = members[i];
        /* Seed the batch before the original meshes leave the graph.

           syncFoliageInstances() runs immediately afterwards and overwrites
           every one of these, but an InstancedMesh whose instanceMatrix is
           still all zeros renders every instance collapsed onto the origin —
           one pile of geometry at the middle of the map — for a frame or two
           before that call lands. Writing the real matrix here means the batch
           is correct from the instant it enters the graph. */
        m.multiplyMatrices(member.root.matrixWorld, member.rel);
        out.multiplyMatrices(grpInv, m);
        inst.setMatrixAt(i, out);
        if(member.mesh.parent) member.mesh.parent.remove(member.mesh);
        /* The losers' geometry is now unreferenced by the scene graph, so the
           teardown in _disposeGLBGroup -- which walks that graph -- will never
           see it. Freed here or it leaks one geometry per tree, per map load,
           forever. The WINNER's geometry is still reachable: the InstancedMesh
           is in the graph and holds it. */
        if(member.geo !== first.geo && member.geo.dispose) { try { member.geo.dispose(); } catch(e){} }
      }
      batches.push({ inst, members, grpInv: grpInv.clone() });
      merged += members.length;
    }

    if(batches.length){
      this._foliageBatches = batches;
      console.log('[World] foliage instanced: ' + merged + ' meshes -> ' +
                  batches.length + ' draw calls');
    }
    this.syncFoliageInstances();
  }

  /* Re-derive every foliage instance matrix from the live root transforms.

     Called once per frame from update(). Unconditionally, every frame, with no
     "did anything move?" shortcut: the roots are moved by code in game.js that
     knows nothing about batching, and a dirty flag set there would have to be
     remembered by three separate animation passes. A stale instance matrix here
     does not look like a subtle lag -- it looks like a tree frozen in mid-sway
     while the wind keeps blowing around it. Thirty-three 4x4 matrix multiplies
     is roughly two microseconds; that is the right thing to spend.

     The roots' matrixWorld is whatever the renderer last computed, so a batch
     trails the wind by at most one frame. At under 1 rad/s and under 6 degrees
     of amplitude that is well under a pixel. */
  syncFoliageInstances(){
    const batches = this._foliageBatches;
    if(!batches || !batches.length) return;
    const m = this._foliageScratch || (this._foliageScratch = new THREE.Matrix4());
    /* World -> the map group's local space, so the group's scale is applied by
       the group rather than a second time by every instance. This is the other
       half of the fix; without it the batch is drawn at scale-squared, which
       puts every tree tens of thousands of units away and off the screen.

       Cached per batch, not recomputed per frame: the map group's transform
       does not change once the GLB is loaded and parented, and inverting a
       matrix 16 times a frame for a result that never differs is exactly the
       kind of cost this method's own comment elsewhere is careful to avoid. */
    const out = this._foliageScratch2 || (this._foliageScratch2 = new THREE.Matrix4());
    for(let b = 0; b < batches.length; b++){
      const batch = batches[b];
      const inst = batch.inst;
      const members = batch.members;
      const toLocal = batch.grpInv || null;
      for(let i = 0; i < members.length; i++){
        m.multiplyMatrices(members[i].root.matrixWorld, members[i].rel);
        if(toLocal) out.multiplyMatrices(toLocal, m);
        else out.copy(m);
        inst.setMatrixAt(i, out);
      }
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  _disposeGLBGroup(){
    const grp = this._glbGroup;
    this._glbGroup = null;
    if(grp){
      try {
        /* A MATERIAL'S TEXTURES ARE SEPARATE GPU ALLOCATIONS.

           Disposing a material frees its shader program hooks but not the images
           bound to it. Every battle loads a fresh copy of the map GLB, so every
           battle produced a fresh set of textures, and the teardown below freed
           the geometries and materials while leaving all of those images
           resident. Measured over four consecutive battles on the same map:
           renderer.info.memory.textures climbing 17 -> 25 -> 33 -> 41, i.e.
           exactly +8 per battle, forever, while the scene contents stayed
           identical. Left alone long enough that is several GB and then a
           context loss.

           The skip below used to test `texBudgetApplied`, which flagged EVERY
           replacement produced by the shared texture budget -- including all 19
           of a map's own. So the one texture family the guard was meant to
           protect was also the whole leak. It now tests `sharedBudget`, which
           only the model cache sets: a tank model is budgeted once and handed to
           a dozen live clones, so freeing it when one tank dies would break the
           other eleven. A map has no such sharing and owns its textures
           outright, so they are freed with it.

           Counted per texture object, not per reference, because one shared
           texture bound to twenty materials must only be freed once. */
        const seenTex = new Set();
        grp.traverse(o => {
          if(!o.isMesh) return;
          /* AN INSTANCED MESH OWNS A GPU BUFFER THAT `geometry.dispose()` DOES
             NOT KNOW ABOUT. Its instanceMatrix is a separate attribute the
             renderer allocated on first draw, and it is only released by the
             mesh's own dispose() -- which fires an event the renderer's object
             table listens for and uses to drop that buffer.

             Without this line every map load leaks one buffer per foliage batch
             for the life of the session, silently, on a path that already
             documents itself as being responsible for exactly this class of
             leak. It is safe alongside the geometry/material disposal below
             because InstancedMesh.dispose() touches only the instance matrix. */
          if(o.isInstancedMesh && o.dispose){ try { o.dispose(); } catch(e){} }
          if(o.geometry) o.geometry.dispose();
          if(o.material){
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for(const mt of mats){
              if(!mt) continue;
              for(const k in mt){
                const t = mt[k];
                if(t && t.isTexture && !seenTex.has(t.uuid)){
                  seenTex.add(t.uuid);
                  /* Only a texture shared with a still-cached model survives. */
                  if(t.userData && t.userData.sharedBudget) continue;
                  try { t.dispose(); } catch(e){}
                }
              }
              try { mt.dispose(); } catch(e){}
            }
          }
        });
      } catch(e){}
      this.scene.remove(grp);
    }
    // Everything derived from the map has to go with it: cover-wall
    // colliders, bush proxies and spawn points all point at nodes we just
    // detached, and _clearCustom() never sees them (they aren't `custom`).
    this.walls = this.walls.filter(w => !w.glbCover);
    this.bushes = this.bushes.filter(b => !(b.isGLBBush && !b.custom));
    /* Both arrays were just reassigned, so the spatial index now points at
       objects the map no longer has. Drop it; the next query rebuilds against
       the new arrays. */
    this.invalidateIndex();
    /* Everything read out of the map goes with it. The capture points in
       particular must not survive, or the next battle inherits the previous
       map's zones and the flags end up somewhere the level designer never put
       them. Clearing the LIST is what matters now -- the old single
       `_glbFlag = null` left `_glbFlags` from the previous map untouched, so
       every zone the last map declared would still be here. */
    this._glbFlag = null;
    this._glbFlags = [];
    this._void = null;
    this._glbBushes = [];
    this._glbPines = [];
    /* The batches hold matrices computed from the roots we just detached, and
       syncFoliageInstances() would happily keep writing them for as long as the
       array was non-empty -- uploading to a mesh nobody is drawing. */
    this._foliageBatches = null;
    if(grp) this.spawnPoints = {};
  }

  _clearCustom(){
    this.walls = this.walls.filter(w => !w.custom);
    this.bushes = this.bushes.filter(b => !b.custom);
    this.lakes = this.lakes.filter(l => !l.custom);
    this.invalidateIndex();
    if(this._customMeshes){
      this._customMeshes.forEach(m => {
        try {
          m.traverse(o => {
            if(o.isMesh){
              if(o.geometry) o.geometry.dispose();
              if(o.material){
                if(Array.isArray(o.material)) o.material.forEach(mt => mt.dispose());
                else o.material.dispose();
              }
            }
          });
        } catch(e){}
        this.scene.remove(m);
      });
    }
    this._customMeshes = [];
  }

  clearCustomMapData(){
    this._clearCustom();
  }

  hideDefaults(){
    /* A GLB map has arrived: the default arena floor, its walls and its lake
       are NOT the backdrop of this battle, they are the remains of another
       one. All three go away completely — see the VOID_BACKDROP comment at the
       top of this file for what used to be visible here. */
    this._glbMapActive = true;
    if(this.ground) this.ground.visible = false;
    if(this._lakeMesh) this._lakeMesh.visible = false;
    if(this.scene){ this._glbMapActive = true; this._applyVoidBackground(); }
    this.walls.forEach(w => { if(w.mesh) w.mesh.visible = false; });
    this.walls = [];
    this.bushes = [];
    this.trees = [];
    /* The trees this just dropped are still standing in the scene, so the
       clearance guard alone would leave them there on the next match — stacked
       on top of the next set. The old code left treesPlaced set for the same
       reason and never re-ran, so the pile could only grow; now that they are
       real cover and real geometry, they have to be removed rather than
       orphaned, or a second match in the same session starts inside a forest. */
    this._placedTrees = this._placedTrees || [];
    for(const t of this._placedTrees){
      if(t && t.mesh && t.mesh.parent) t.mesh.parent.remove(t.mesh);
    }
    this._placedTrees = [];
    /* The blob shadows go with them. Left behind, thirty dark discs from the
       previous map would sit on the new map's floor — and since the blob mesh
       holds world-space coordinates rather than a transform, it would not move
       when the arena did, so they would not even line up with the trees that
       made them. */
    this._buildTreeBlobs(null);
    /* And the SPOTS go with them. tryPlaceTrees() rebuilds the blobs from this
       list, and it is the thing that runs next; leaving the old coordinates in
       place would repaint the previous map's forest onto the new map's floor
       the instant the flag above is cleared. */
    this._treeBlobSpots = [];
    /* And the one-shot guard has to be cleared with them, or tryPlaceTrees()
       returns early on the next match and the arena is bare again. */
    this.treesPlaced = false;
    this.lakes = [];
    this.spawnPoints = {};
    this.invalidateIndex();
  }

  _registerGLBCoverPoints(grp, scale){
    /* THE THRESHOLD IS IN WORLD UNITS, AND THAT IS THE WHOLE FIX.

       This used to be `(scale * 1.5) ** 2`, on the assumption that Box3 was
       measuring the model in its own unscaled units. It is not: setFromObject()
       measures after the group has been scaled, so the numbers are already in
       world units.

       On a map whose GLB is loaded at scale 167 (the Core arena), that made the
       threshold (167 * 1.5)^2 = 62,750 square units. The map's actual cover
       pieces measure about 8x10 and 5x9 world units -- perfect tank-sized cover
       -- and every one of them fell an order of magnitude below the line, so
       ALL of them were silently discarded. The map loaded, looked correct, and
       ended up with `walls` EMPTY.

       And walls being empty is invisible on its own. It means:

         * every line-of-sight ray passes through every building, so bots see
           (and shoot at) enemies through walls;
         * _wallAvoid has nothing to avoid, so bots drive into cover;
         * the navigation grid bakes as almost entirely free, so pathfinding
           correctly reports "the way is clear" every single time.

       So the size test has to be a fixed number of world units -- it exists to
       skip props too small to hide a tank behind, and a tank is about 3.2 units
       wide regardless of how big the map is. Anything under ~4x4 cannot be
       cover; nothing about that depends on the map's scale factor. */
    const MIN_AREA = 16;

    /* Reject footprints that span the map. Those are the ground plane and
       similar scenery, not cover: registering one as a wall would make a single
       box the size of the arena, and every LOS ray and path query on the map
       would report a wall. The threshold is relative to the group's own extent
       so it works the same on a small arena and a large one. */
    const whole = new THREE.Box3().setFromObject(grp);
    const spanX = Math.max(1, whole.max.x - whole.min.x);
    const spanZ = Math.max(1, whole.max.z - whole.min.z);
    const MAX_AREA = spanX * spanZ * 0.25;

    /* `visited` was an Array searched with .includes() once per mesh, so this
       was O(n^2) over the whole map -- roughly 180k pointer comparisons on a
       map with 600 cover roots, plus a fresh Box3.setFromObject for each one.
       A Set makes the membership test O(1). */
    const visited = new Set();
    grp.traverse(o => {
      if(!o.isMesh) return;
      const nameLower = (o.name || '').toLowerCase();
      if(nameLower.includes('bush') || nameLower.includes('pine') || nameLower.includes('tree') || nameLower.includes('forest')) return;
      if(o.userData && (o.userData.isCollider || o.userData.noPhysics)) return;
      /* Helper / trigger meshes must never become cover walls (and therefore
         never become solid Rapier boxes in the middle of the arena).

         `cube` is NOT in this list: a Blender default mesh name is ordinary
         scenery on every map, and skipping it here also removed every crate and
         building from the bots' cover map. Testgrounds' trigger cube is already
         excluded by the noPhysics check above. `barrier` stays out because its
         bounding box spans the whole arena -- it is solid in the trimesh, not a
         tank-sized cover box. */
      if(/barrier|void|collider|hitbox|detection|zone|trigger|sensor|spawn/i.test(nameLower)) return;
      let root = o;
      while(root.parent && root.parent !== grp) root = root.parent;
      if(visited.has(root)) return;
      visited.add(root);
      const lb = new THREE.Box3().setFromObject(root);
      const sz = new THREE.Vector3();
      lb.getSize(sz);
      const area = sz.x * sz.z;
      if(area < MIN_AREA || area > MAX_AREA) return;
      /* A cover box is the root's axis-aligned footprint with no height, so a
       terrain chunk, hill or platform the tanks drive ON became a solid block
       tens of units wide. Paperland's centre registered a 65x65 "wall" that
       tanks were standing inside: every line of sight across the middle failed
       and both teams jammed nose to nose without ever firing. Real cover --
       buildings, crates, rocks -- is well under 40 units on a side. */
      if(Math.max(sz.x, sz.z) > 40) return;
      const cx = (lb.min.x + lb.max.x) / 2;
      const cz = (lb.min.z + lb.max.z) / 2;
      // No padding: the collider must match the mesh footprint exactly, so
      // there is no invisible solid extension around a piece of cover (the
      // "barrier at the centre" players kept hitting).
      const w = sz.x;
      const d = sz.z;
      this.walls.push({ x: cx, z: cz, w, d, mesh: root, glbCover: true });
    });
    /* New cover walls just landed in this.walls. */
    this.invalidateIndex();
  }

  /* A FLOATING `Plane` IN A MAP IS A RAMP WHOSE FOOT IS IN THE AIR.

     Cargo ships four 25 x 2.7 unit sheets (Plane.001 ... Plane.004) 7.2 units
     up, tipped 2.7 degrees, and each one ends exactly where a container roof
     begins (cargo.005 and cargo.001 top out at y 8.1). They were authored as
     ramps onto those roofs -- with their lower edge floating. Measured live in
     the physics world: the sheets ARE in the map trimesh (a ray fired upward
     from the ground stops at y 7.5, a dropped tank-sized box rests on them),
     but a tank driving at ground level simply passes underneath, which reads as
     "these planes are not collidable".

     This lowers the LOW edge of such a sheet to the map floor (y = 0, the
     plane every map is built on) and leaves the high edge exactly where the
     author put it. The footprint does not change, so a sheet becomes the ~19
     degree ramp it was drawn to be -- driven up, not merely shot at.

     Deliberately narrow, because `Plane` is Blender's default name and every
     other map's Plane is something else: Testgrounds' is its full-size flat
     kill plane, Spacestation's the station floor, Kaukaz's a 76-triangle
     terrain sheet. A candidate must be a THIN, SLOPED, FLOATING rectangle,
     measured against the map's own diagonal so the test does not depend on the
     map's scale. Flat, huge or grounded sheets are left untouched. */
  _lowerFloatingRamps(grp){
    if(!grp || typeof THREE === 'undefined') return 0;
    const targets = [];
    try{
      grp.updateMatrixWorld(true);
      const scale = Math.abs(grp.scale.y) || 1;
      const toLocal = new THREE.Matrix4().copy(grp.matrixWorld).invert();
      const _diag = Math.max(1, new THREE.Box3().setFromObject(grp).getSize(new THREE.Vector3()).length());
      grp.traverse(o => {
        if(!o.isMesh || o.isInstancedMesh || !o.geometry || !o.name) return;
        if(o.userData && (o.userData.noPhysics || o.userData.isCollider)) return;
        /* GLTFLoader sanitises node names, so Blender's `Plane.001` arrives
           here as `Plane001` -- both spellings have to match. */
        if(!/^plane[\d._]*$/i.test(o.name.trim())) return;
        const pos = o.geometry.attributes.position;
        /* A quad (two triangles, four to six vertices). Anything heavier is a
           modelled surface, not a sheet someone dropped in to drive on. */
        if(!pos || pos.count < 3 || pos.count > 8) return;
        o.updateWorldMatrix(true, false);
        const rel = new THREE.Matrix4().multiplyMatrices(toLocal, o.matrixWorld);
        const pts = [];
        let minY = Infinity, maxY = -Infinity;
        for(let i = 0; i < pos.count; i++){
          const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(rel);
          pts.push(p);
          if(p.y < minY) minY = p.y;
          if(p.y > maxY) maxY = p.y;
        }
        const lift = minY * scale;
        const span = (maxY - minY) * scale;
        let long = 0;
        for(let i = 0; i < pts.length; i++) for(let j = i + 1; j < pts.length; j++){
          long = Math.max(long, Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z));
        }
        long *= scale;
        let area = 0;
        for(let i = 1; i + 1 < pts.length; i++){
          const a = pts[0], b = pts[i], c = pts[i + 1];
          const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
          const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
          area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        }
        const width = long > 1e-4 ? (area * scale * scale) / long : 0;
        if(lift < 1.5) return;                  /* foot already on the floor */
        if(span < 0.2 || span > 3.0) return;    /* a flat ceiling, or a real wall */
        if(long < _diag * 0.02 || long > _diag * 0.35) return;
        if(width < 0.5 || width > _diag * 0.025) return;
        targets.push({ mesh: o, pos, rel, minY, maxY });
      });
      for(const t of targets){
        const geo = t.mesh.geometry.clone();
        const pos = geo.attributes.position;
        const invRel = t.rel.clone().invert();
        /* y = minY -> 0 (the floor), y = maxY -> maxY (where it was drawn). */
        const k = t.maxY / ((t.maxY - t.minY) || 1);
        for(let i = 0; i < pos.count; i++){
          const p = new THREE.Vector3().fromBufferAttribute(t.pos, i).applyMatrix4(t.rel);
          p.y = (p.y - t.minY) * k;
          p.applyMatrix4(invRel);
          pos.setXYZ(i, p.x, p.y, p.z);
        }
        geo.attributes.position.needsUpdate = true;
        geo.computeVertexNormals();
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        t.mesh.geometry = geo;
      }
      if(targets.length){
        console.log('[map] lowered ' + targets.length + ' floating ramp plane(s) to the floor: ' + targets.map(t => t.mesh.name).join(', '));
      }
    } catch(e){ console.warn('[map] ramp fix skipped:', e); }
    return targets.length;
  }

  loadGLBModel(url, scale){
    /* Spacestation / Prototype bring their own floor; keep the default grid
       plane and lake hidden for them. */
    this._defaultsLockedHidden = /spacestation|prototype/i.test(String(url || ''));
    return new Promise((resolve, reject) => {
      const loader = Models.loader();
      if(!loader){ reject(new Error('No GLTFLoader')); return; }
      loader.load(url, (gltf) => {
        const grp = gltf.scene;
        grp.scale.setScalar(scale);
        /* Shrink oversized map textures BEFORE they are read into the new
           toon materials below. Maps arrive with 1024x1024 skins on props that
           cover a few dozen pixels, and every one of those is a separate GPU
           upload. Doing it here means the replacement material is built around
           the small texture, rather than swapping it in afterwards and forcing
           a recompile of every affected material mid-battle. */
        try { Models.applyTextureBudget(grp); } catch(e){}
                /* Pre-pass: collect stylized grass + dirt textures. */
        var _grassTexRef = null, _dirtTexRef = null;
        grp.traverse(function(_o){
          if(!_o.isMesh || !_o.material) return;
          var _m = _o.material;
          var _n = (_m.name || "").toLowerCase();
          if(_n.includes("grass") && _m.map && !_grassTexRef) _grassTexRef = _m.map;
          if(_n.includes("concrete") && _m.map && !_dirtTexRef) _dirtTexRef = _m.map;
        });
grp.traverse(o => {
          if(o.isMesh){ o.castShadow = true; o.receiveShadow = true;
            if(o.material){
              var m = o.material;
              var nameLower = o.name ? o.name.toLowerCase() : '';
              var isBush = nameLower.includes('bush');
              var isPine = nameLower.includes('pine');
              var opts = { color: m.color };
              if(m.map) opts.map = m.map;
              if(m.side) opts.side = m.side;
              if(m.alphaTest !== undefined && m.alphaTest > 0) opts.alphaTest = m.alphaTest;
              if(isBush || isPine){
                // Foliage is alpha-CUTOUT, not alpha-BLEND: cutting a hole with
                // alphaTest still needs depth writes, otherwise the leaves stop
                // occluding and the tree reads as see-through.
                opts.depthWrite = true;
                if(m.map) opts.alphaTest = opts.alphaTest || 0.5;
              } else {
                if(m.opacity !== undefined && m.opacity < 1) opts.opacity = m.opacity;
                if(m.map && m.map.image && m.map.image.width) opts.alphaTest = opts.alphaTest || 0.5;
                // Only go transparent when the source material really is
                // translucent. An RGBAFormat map is NOT a reason to — that test
                // was true for nearly every texture, which put the whole map in
                // the transparent queue with depthWrite off and made it sort
                // itself into the void mid-battle.
                var translucent = !!m.transparent ||
                  (opts.opacity !== undefined && opts.opacity < 1);
                opts.transparent = translucent;
                opts.depthWrite = !translucent;
                opts.side = THREE.DoubleSide;
              }
              o.material = Toon.mat(opts);
               /* GROUND MASK -> GRASS/PATH COLOUR (the rule is also in AGENTS.md).

                  A map floor is very often authored as a MASK: one black-and-white
                  texture where the light areas are the paths and the dark ones are
                  everything else. Drawn as albedo it is a black-and-white floor —
                  that is exactly how Kaukaz and Dreamland shipped: on the ground, in
                  the vote card render and on the in-battle map.

                  The material NAME cannot be the test: Kaukaz calls the mask
                  material `grass` and the texture `grass`, Dreamland calls the
                  material `Material.001` and the texture `GRASS`. So the test is the
                  PIXELS — see _groundMaskVerdict — and a name only ever adds a
                  candidate, never vetoes one. */
               try { this._recolorGroundMask(o, m, { grass: _grassTexRef, dirt: _dirtTexRef }); }
               catch(_gm){ console.warn('[map] ground mask skipped:', _gm); }

              /* THE ACTUAL FIX FOR SHADOW ACNE, AND IT IS NOT A BIAS.

                 Acne is a surface shadowing itself because the depth stored in
                 the shadow map and the depth the fragment computes differ by
                 less than the map's depth precision. Every value thrown at it
                 -- bias, normalBias -- trades that self-shadowing against a
                 different artifact: negative bias detaches shadows, and a large
                 normalBias moves the sample so far along the normal that slopes
                 stop casting at all. That is why tuning the bias chased this
                 problem around the map for several deploys and never settled.

                 Rendering BACK faces into the shadow map is the structural fix.
                 For a closed solid, the far side of the object is always
                 meaningfully further from the light than the near side, so the
                 comparison cannot land on its own depth no matter how coarse
                 the map is -- which matters here, because this terrain is 500
                 units per triangle and no affordable resolution fixes that.

                 It costs nothing: the shadow pass draws the same number of
                 triangles, just the other set. */
              o.material.shadowSide = THREE.BackSide;
            }
          }
        });
        /* CEL FACETS: flat normals for every map mesh. MeshToonMaterial + a
           smooth-normal GLB put crawling band stripes across the big soft
           terrain faces (the "ordinary gradient" look the player flagged on
           the snow map). Per-face normals make every triangle pick ONE toon
           step, so the terrain shades in clean flat facets like a cartoon
           model sheet. Batchers key on vertex DATA + material identity, and
           the flatten cache shares ONE flat copy per original geometry, so
           identical parts still batch into single draw calls. The async
           grass-mask blend below only swaps MATERIALS, so it stays valid. */
        try { if(typeof Toon !== 'undefined' && Toon.flatten) Toon.flatten(grp); } catch(_e){}

        /* TOWN'S ALBEDO LIFT — the map is a two-colour blockout.

           town.glb ships ONE 512x512 texture containing exactly two colours,
           #2d2d2f and #333335 (measured by reading the decoded palette in the
           engine, not assumed). Every wall, roof and paving stone is one of
           those two 18% greys, so under any lighting the town renders as a
           near-black silhouette: a bird's-eye capture of the loaded map read a
           mean pixel of (66,66,67), with the buildings at 31-57.

           The fix is an ALBEDO MULTIPLY, not more light: the sun and ambient
           are already tuned for the morning, and raising them further would
           blow out every other prop on the map (tanks, flags, FX). Colour is
           multiplied in linear space, which is exactly the knob for "this
           surface is darker than the light says it should be" — 2.3x takes 18%
           grey to 41% and warms it a little, which is what sunlit pale stone
           looks like. Measured after the lift: mean (113,110,108) from above,
           the layout legible at a glance.

           Scoped to Town by URL and deduped by material uuid, because every
           mesh in this map shares that one material and multiplying it per mesh
           would compound. */
        if(/town/i.test(String(url || ''))){
          try {
            const seen = new Set();
            grp.traverse(o => {
              if(!o.isMesh || !o.material) return;
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              for(const m of mats){
                if(!m || !m.color || seen.has(m.uuid)) continue;
                seen.add(m.uuid);
                m.color.setRGB(2.30, 2.20, 2.05);
                m.needsUpdate = true;
              }
            });
          } catch(e){}
        }
        /* Helper meshes are authored into these maps as authoring helpers,
           not as geometry: a flat plane for the kill zone, a volume bounding a
           bot's patrol area. They must never be seen, never enter the physics
           trimesh, never be cover, and never become a SOLID box.

           There are THREE different things under the old single regex, and
           conflating them is what put an invisible wall in the middle of the
           map:

             collider / hitbox  a real collision proxy. Blender authors these
                                in place of a 10,000-triangle wall, so they are
                                meant to be solid: noPhysics keeps them out of
                                the trimesh, isCollider turns them into the one
                                cheap box collider _sandboxBuildTrimesh builds.

             void / zone / trigger / sensor / spawn / detection
                                pure helpers. Rapier built a 10-unit-tall box
                                around every one of them, and they are not
                                small. Testgrounds' bot detection cube (47
                                units, ~40 units off centre) is the one players
                                hit in the tutorial.

             barrier            THE OPPOSITE: authored perimeter geometry, not
                                a helper. Spacestation's BARRIER is four walls
                                around the arena (218 x 114 x 218 world units at
                                scale 109) and Prototype ships the same kind of
                                four-wall perimeter. Hiding it and flagging it
                                noPhysics is what deleted the visible edge of
                                the station and let tanks drive straight into
                                the void. It stays visible and it goes into the
                                trimesh like any other wall; only its oversized
                                bounding box is kept out of the cover list by
                                _registerGLBCoverPoints.

           So only the proxy names get isCollider. Pure helpers get noPhysics
           alone, which every consumer already respects: the trimesh skips
           them, the cover list skips them (noPhysics || isCollider), and the
           box-collider registration has nothing to build. */
        try { grp.traverse(o => {
          if(!o || !o.isMesh || !o.name) return;
          const nm = o.name;
          const isProxy = /collider|hitbox/i.test(nm);
          /* `barrier` is deliberately NOT in this list -- see the note above. */
          const isHelper = /void|detection|zone|trigger|sensor|spawn/i.test(nm);
          if(!isProxy && !isHelper) return;
          o.visible = false;
          o.castShadow = false; o.receiveShadow = false;
          o.userData = o.userData || {};
          o.userData.noPhysics = true;
          if(isProxy) o.userData.isCollider = true;
          o.traverse(c => {
            if(!c.isMesh) return;
            c.visible = false; c.castShadow = false; c.receiveShadow = false;
            c.userData = c.userData || {};
            c.userData.noPhysics = true;
            if(isProxy) c.userData.isCollider = true;
          });
        }); } catch(e){}
        /* A BARE `Cube` IS NOT AUTOMATICALLY A HELPER.

           This used to flag every mesh whose name matched
           /^cube(\.\d+)?$/i -- which in Blender means `Cube`, `Cube.001`,
           `Cube.002` ... i.e. almost every crate, platform and building ever
           authored with the default object name. On Spacestation that is the
           raised platform in the middle of the station; on the other maps it is
           whole city blocks. They were all left out of the physics trimesh, so
           tanks drove through solid-looking scenery like ghosts and the centre
           of the map looked like it had an invisible object in it.

           Only Testgrounds uses that default name for an actual trigger volume
           (its bot-detection cube), so the exception is scoped to that map
           instead of being applied to every level. */
        /* THE TOWN'S `barrier` IS A BOUNDARY, NOT SCENERY — hide it, keep it
           solid.

           town.glb authors a four-wall `barrier` box at ±120 world units, 89
           units tall, around a town whose own ground runs out to ±186. That is
           the level's arena edge: it is where the ground stops being walkable
           and where this file's ten spawn markers sit (the furthest blue pad is
           6 units inside it).

           What it CANNOT be is visible, because a third-person camera does not
           fit inside a 240-unit box when the player spawns 6 units from one
           wall: measured live, the camera parks 53 units BEYOND the wall at
           spawn and the wall fills the top 60% of the screen, town and tank
           hidden behind it. Hiding the mesh keeps every one of its triangles in
           the physics trimesh below — this sets `visible` only and never
           `noPhysics`, which is the distinction the helper rules above get
           wrong for a wall you still want to collide with. */
        const hideBarrier = /town|cargo/i.test(String(url || ''));
        if(hideBarrier){
          try { grp.traverse(o => {
            if(!o || !o.name || o.name.toLowerCase() !== 'barrier') return;
            o.visible = false;
            o.castShadow = false; o.receiveShadow = false;
            o.traverse(c => { if(c.isMesh) c.visible = false; });
          }); } catch(e){}
        }

        const isTutorialMap = /testgrounds|tutorial/i.test(String(url || ''));
        if(isTutorialMap){
          try { grp.traverse(o => {
            if(!o || !o.isMesh || !o.name) return;
            if(!/^cube(\.\d+)?$/i.test(o.name.trim())) return;
            o.userData = o.userData || {};
            o.userData.noPhysics = true;
            o.traverse(c => { if(c.isMesh){ c.userData = c.userData || {}; c.userData.noPhysics = true; } });
          }); } catch(e){}
        }
        /* The cargo sheets are ramps onto the containers; their feet float --
           see _lowerFloatingRamps above for the measurements and the tests a
           mesh has to pass before it is touched. */
        try { this._lowerFloatingRamps(grp); } catch(e){}
        // Replace the previous map only now that the replacement is ready, so
        // the arena is never empty between maps. hideDefaults() is deliberately
        // here too (not in the mode-start functions): hiding the default arena
        // before the async load used to leave a hole in the world for as long
        // as the GLB took to download — with no previous GLB to cover it, that
        // was a blank void behind the HUD.
        this.hideDefaults();
        /* The loaded map's own time of day, applied after hideDefaults() so it
           wins over the void backdrop that call just installed. Every map load
           goes through here, so this also RESETS the rig for a map that does
           not ask for weather of its own -- Town's morning can never leak into
           the next match. */
        this.applyMapLighting(url);
        this._disposeGLBGroup();
        this.scene.add(grp);
        this._glbGroup = grp;
        /* The square picture the big map draws under its live overlays. */
        try { this._loadMinimap(url); } catch(e){ console.warn('[map] minimap skipped:', e); }
        if(!this.spawnPoints) this.spawnPoints = {};
        /* Reset per-map, not just at teardown: a map with no `flag` node must not
           inherit the previous one's capture points -- and with more than one
           flag now possible, a map with ONE flag must not inherit the previous
           map's second. */
        this._glbFlag = null;
        this._glbFlags = [];
    this._void = null;
        this._glbBushes = [];
        this._glbPines = [];
        this._treeBlobSpots = [];
        /* Reset per-map like the others: a map with no base entity must not
           inherit the previous one's, or its bases would spawn on the far side
           of a battlefield they have nothing to do with. */
        this._glbBases = [];
        grp.traverse(o => {
          if(!o.name) return;
          const lower = o.name.toLowerCase();
          /* COLLIDER / HITBOX (opt-in simple collision).
             A mesh named `collider`, `collider_*`, `hitbox` or `hitbox_*`
             (or carrying the Blender custom property `collider`/`isCollider`)
             becomes a SIMPLE BOX COLLIDER instead of being merged into the
             map's physics trimesh:

               * its bounding box becomes a cuboid collider in Rapier,
               * the mesh itself is HIDDEN (no draw call, no shadow),
               * it is flagged noPhysics so it never enters the trimesh.

             Author the collider as a plain cube in Blender at the volume you
             want; its position/rotation/scale become the box. */
          const isCollider = (o.isMesh || o.isGroup) && (
            /^collider[.\d_]*$/.test(lower) ||
            lower.startsWith('collider_') || lower.startsWith('collider.') ||
            /^hitbox[.\d_]*$/.test(lower) ||
            lower.startsWith('hitbox_') || lower.startsWith('hitbox.') ||
            /^collision[.\d_]*$/.test(lower) ||
            (o.userData && (o.userData.collider === true || o.userData.isCollider === true || o.userData.hitbox === true))
          );
          if(isCollider){
            o.userData = o.userData || {};
            o.userData.noPhysics = true;
            o.userData.isCollider = true;
            if(o.isMesh){ o.visible = false; o.castShadow = false; o.receiveShadow = false; }
            o.traverse(c => {
              if(!c.isMesh) return;
              c.visible = false; c.castShadow = false; c.receiveShadow = false;
              c.userData = c.userData || {};
              c.userData.noPhysics = true;
              c.userData.isCollider = true;
            });
          }
          /* MAP ENTITY NAMING CONVENTION (the level designer's vocabulary).
           pine    a TREE.     taiga  a BUSH.      tree  a tree.   bush  a bush.
           flag    where Capture the Circle puts its flag.
           blue    a blue-team spawn point.  red  a red-team spawn point.

           `taiga` is the low 28-vertex taiga-forest cross-shrub, not a tree,
           so it gets the BUSH rule — this engine's whole bush stack:
           noPhysics, no shadow, camouflage (World.bushes: hidingIn, cover
           overlap, the TDM transparency check), wind and contact shake, and
           foliage instancing. It used to ride the pine rule, which treated
           the scrub as a tree: a tree's ground-shadow blob instead of cover
           you can actually hide behind, and none of the bush wind that the
           flat billboard scrub already got somewhere else.

           Bush registration flags the scrub `noBillboard` on purpose. The GLB
           bush billboard pass exists for FLAT cutout bushes (Last Frontier's
           Bush_Large, Signal Map's bush_solid): a quad that has to spin to
           face the camera. The taiga cross-shrub is real 3D — billboarded it
           would snap face-on and read flat while driving past. So it keeps
           its natural orientation, and the wind reaches it the same way it
           reaches the pines: through the foliage loop, which this file feeds
           with the root the bush handler registers.

           Kept as explicit alternatives rather than a loose regex so a name like
           "pinecone_03" can be given its own rule later without this matcher
           growing by accident. */
          /* Anchored, and with NO type guard. A `flag` node in an authored map is often
             just a parent Object3D holding the flag's meshes, and requiring
             isGroup/isMesh skipped exactly the node we were looking for — which
             is why kaukaz reported no flag at all despite shipping one.

             `^flag[.\d]*$` matches `flag`, `flag.001` and `flag001` (GLTFLoader
             strips the dots) while refusing `flagpole`, which is scenery. */
          if(/^void[.\d]*$/.test(lower)){
            /* THE VOID PLANE: INVISIBLE, NOT SOLID, AND FATAL ON CONTACT.

               A kill volume, not scenery. It is never drawn -- `visible = false`
               takes it out of the render entirely rather than relying on a
               transparent material, because a transparent plane is still
               submitted, still sorted, and still writes to the depth buffer at
               whatever alpha the exporter happened to bake in.

               And it is explicitly NOT solid. Every bush, tree and building in
               the map goes into the physics trimesh; this does not, because a
               collider you are supposed to die on would stop you before you
               arrived, which turns a kill plane into a wall. The only thing
               that reads it is the tank test in Game, which compares a tank's
               position against the bounds recorded here.

               The bounds are taken from the mesh in WORLD space, after `grp` has
               been scaled, so a map can be authored at any size and the kill
               volume still lines up with the ground it is meant to sit under. */
            const vp = new THREE.Vector3();
            o.getWorldPosition(vp);
            const vb = new THREE.Box3().setFromObject(o);
            this._void = {
              x: vp.x, y: vp.y, z: vp.z,
              minX: vb.min.x, maxX: vb.max.x,
              minZ: vb.min.z, maxZ: vb.max.z,
              topY: vb.max.y,
            };
            o.visible = false;
            o.traverse(c => {
              c.visible = false;
              c.castShadow = false;
              c.receiveShadow = false;
              c.userData = c.userData || {};
              c.userData.noPhysics = true;
              c.userData.isVoid = true;
            });
          }

          /* TEAM-NAMED FLAGS: `blueflag` / `redflag`.

             THE FLAG BRANCH BELOW CANNOT SEE THESE. It is anchored to
             `^flag[.\d]*$`, so a map that labels its objective by team -- which
             is the clearest way to author a capture-the-flag map, and what
             town.glb does -- matched nothing at all. Worse than nothing: the
             spawn classification further down tests `lower.includes('blue')`,
             so `blueflag` was collected as a SIXTH BLUE SPAWN POINT and a tank
             respawned standing on top of its own objective.

             Recorded here, with the team carried on the mark, and RETURNED
             before the spawn loop can claim it. StealFlag._resolveFlags reads
             `m.team` first, so these now land on the right side by name instead
             of by whichever spawn cluster happens to be nearer. */
          const teamFlag = /^(blue|red)[._\s-]?flag[.\d]*$/.exec(lower);
          if(teamFlag){
            const tp = new THREE.Vector3();
            o.getWorldPosition(tp);
            if(!this._glbFlags) this._glbFlags = [];
            this._glbFlags.push({ x: tp.x, y: tp.y, z: tp.z, team: teamFlag[1], name: o.name });
            if(!this._glbFlag) this._glbFlag = this._glbFlags[0];
            return;
          }

          if(/^flag[.\d]*$/.test(lower)){
            /* THE FLAG CONVENTION: a node named `flag` marks where Capture the
               Circle puts its flag.

               THIS NOW COLLECTS A LIST, because Signal Map has two of them and
               the old single-object assignment kept only the last one found.
               That is the quietest possible failure: the map loads, one flag
               is built, and the second objective simply does not exist. Nothing
               errors, so there is nothing to notice.

               `_glbFlag` is kept as the first entry so anything still reading
               the old single value keeps working, and because a one-flag map
               is genuinely the one-flag case rather than a special case. */
            const fp = new THREE.Vector3();
            o.getWorldPosition(fp);
            if(!this._glbFlags) this._glbFlags = [];
            this._glbFlags.push({ x: fp.x, y: fp.y, z: fp.z, name: o.name });
            if(!this._glbFlag) this._glbFlag = this._glbFlags[0];
          }

          /* `tree` is a TREE TOO.

             This branch used to be pines only, and every other tree was handled
             by the `tree` rule further down, which did nothing but switch its
             physics off. That is the whole of "the trees do not move": kaukaz's
             foliage is named `tree`, `tree.020`, `tree-high-round.003`, so it
             never reached the pine list, never reached the wind loop, and stood
             dead still next to bushes that were swaying. Measured on kaukaz:
             pines 0, while the node dump shows dozens of `tree*` meshes.

             WHAT IS DELIBERATELY NOT INCLUDED: a node with many meshes under
             it. Some maps group their whole forest under one parent, and
             climbing to that parent and rotating it would tilt the entire
             level instead of one tree. Anything that looks like a collection
             keeps the old treatment (noPhysics only). */
          if((lower.includes('pine') || lower.includes('tree')) && (o.isGroup || o.isMesh)){
            let root = o;
            while(root.parent && root.parent !== grp) root = root.parent;
            if(!this._glbPines.some(p => p.obj === root)){
              root.traverse(c => {
                if(!c.isMesh) return;
                c.userData = c.userData || {};
                c.userData.noPhysics = true;
                /* FOLIAGE DOES NOT CAST A REAL SHADOW. See _buildTreeBlobs.

                   Measured on Kaukaz, the biggest map in the game: 33 conifers,
                   every one its OWN geometry (33 meshes for 33 trees) and every
                   one of them alpha-CUTOUT against a texture. The generic
                   `castShadow = true` applied to every GLB mesh further up this
                   function was therefore putting 33 alpha-tested trees through
                   the shadow pass on top of the 33 they already cost in the main
                   pass.

                   The shadow pass is the worst place to spend that. It is not
                   culled by the camera -- it is culled by the LIGHT, so a tree
                   behind the player is still drawn into the shadow map -- and it
                   runs at the shadow map's own resolution, which setQuality()
                   holds at 1024 for every tier except fancy. An alpha-tested
                   surface there has to sample its texture and discard per
                   fragment to produce an edge nobody is looking at, because a
                   tree's shadow lands on the ground under a tree you cannot see
                   the top of.

                   The ground shadow is not lost, only moved: _buildTreeBlobs
                   paints it as one merged unlit disc mesh for the whole forest,
                   which is the thing this file already worked out how to do. */
                c.castShadow = false;
              });
              const wp = new THREE.Vector3();
              root.getWorldPosition(wp);
              const ws = new THREE.Vector3();
              root.getWorldScale(ws);
              const radius = Math.max(3, Math.min(Math.max(ws.x, ws.z) * 0.5, 10));
              let pieceCount = 0;
              root.traverse(c => { if(c.isMesh) pieceCount++; });
              /* A "tree" with more than a handful of meshes is a forest group,
                 not a tree. Registering it would give the wind one lever for
                 the whole level. It still gets its shadow/blob treatment below
                 — only the sway is skipped. */
              if(pieceCount > 8){
                root.traverse(c => {
                  if(!c.isMesh) return;
                  c.userData = c.userData || {};
                  c.userData.noPhysics = true;
                  c.castShadow = false;
                });
              } else {
                this._glbPines.push({
                  obj: root, x: wp.x, z: wp.z, radius,
                  _shakeTime: 0, _shakeActive: false,
                  _origRotX: root.rotation.x, _origRotZ: root.rotation.z,
                  /* The contact shake squashes the crown a little, and that has
                     to be undone exactly when the shake ends — so the resting
                     scale is recorded instead of being assumed to be 1. */
                  _baseScaleX: root.scale.x, _baseScaleY: root.scale.y, _baseScaleZ: root.scale.z
                });
                /* Blob spots are collected here rather than walked back out of
                   _glbPines later, so the shadow pass above cannot be reintroduced
                   for one species without the ground shadow following it. */
                this._treeBlobSpots.push({ x: wp.x, z: wp.z, r: radius * 0.85 });
              }
            }
          }
          if(((lower.includes('bush') || lower.includes('taiga')) || lower.includes('forest')) && (o.isGroup || o.isMesh)){
            let root = o;
            while(root.parent && root.parent !== grp) root = root.parent;
            if(!this._glbBushes.some(b => b.obj === root)){
              /* NOBILLBOARD -- the one field that decides how the wind drives
                 this bush. A `taiga` or `bush_solid` root is a real 3D shrub
                 that stands up on its own, so the foliage loop in game.js owns
                 its rotation; a plain `bush` is a flat cutout that the
                 billboard pass spins to face the camera, and a rotation write
                 here would fight it. The `solid` half is for the Signal map:
                 its `bush_solid.*` stands are crossed cutout-photo planes
                 (tools/plant-probe.mjs), upright geometry that already faces
                 every direction -- the billboard pass turning them to the
                 camera made the whole undergrowth rotate to stare at the
                 player. */
              const noBillboard = lower.includes('taiga') || lower.includes('solid');
              /* NOT SOLID. This was briefly made solid on a reading of "set
                 solid" as "give it a collider", which was wrong: it turned 53
                 pieces of scrub into obstacles in a 305-unit arena and a tank
                 driving into a hedge stopped dead instead of slowing down and
                 getting hidden. A bush you bounce off is not cover, it is a
                 wall. Foliage is noPhysics and stays that way; the wind, the
                 contact shake and the hide are the feedback. */
              const solid = false;
              root.traverse(c => {
                if(!c.isMesh) return;
                c.userData = c.userData || {};
                if(!solid) c.userData.noPhysics = true;
                /* A billboarded, double-sided, alpha-CUTOUT quad has no business
                   casting a shadow map entry: the shadow it casts is the
                   uncut rectangle of the quad, which reads as a grey sheet lying
                   next to the bush rather than as its shade. Cheaper and more
                   correct to give it none. See the pine handler above. */
                c.castShadow = false;
              });
              const wp = new THREE.Vector3();
              root.getWorldPosition(wp);
              const ws = new THREE.Vector3();
              root.getWorldScale(ws);
              /* `let`, not `const`: the upright-shrub measure below may widen
                 this radius, and a reassignment to a const throws mid-GLB-load,
                 which took the whole map down with it (Signal came up as a
                 default half-500 void with no props at all). */
              let radius = Math.max(3, Math.min(Math.max(ws.x, ws.z) * 0.6, 15));
              if(noBillboard){
                /* AN HONEST COVER RADIUS FOR UPRIGHT SHRUBS. The legacy radius
                   reads the node scale (getWorldScale), which is uniform and
                   knows nothing about how wide the authored MESH is. On the
                   Signal map it lands at 8.5, and the default tank's collider
                   is 18.3 x 22 -- a ~404 u2 footprint against a cover circle
                   of ~226 u2. COVER_HIDE_FRACTION is 50% of the footprint, so
                   the best overlap even dead-centre in the bush was 0.44:
                   camoFactor never reached hidden and the tank sat in the
                   scrub fully visible, which is why the bushes there "did not
                   hide you". Last Frontier never saw this -- its cutouts clamp
                   the legacy radius at 15, a circle that dwarfs any footprint.
                   The box is measured once at registration, so this is
                   load-time cost only. 1.35 turns half the visual spread into
                   a cover radius with breathing room (Signal: ~10.2), still
                   clamped at the old 15; billboard cutouts keep the legacy
                   radius untouched. */
                const bb = new THREE.Box3().setFromObject(root);
                const ext = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.5;
                if(ext > 0) radius = Math.max(radius, Math.min(ext * 1.35, 15));
              }
              /* THE BASE ROTATION THE SWAY AND THE SHAKE ARE WRITTEN RELATIVE TO.

                 The pine handler has always recorded these (see _origRotX
                 above). Bushes did not, because bushes were never animated --
                 and when the bush sway and contact shake were added to the
                 foliage loop, every bush would have read `undefined` here and
                 written NaN into its rotation, which three.js propagates as an
                 object that silently disappears. Same failure as a missing
                 scene: no error, just a hole where a bush was. */
              const origRotX = root.rotation.x, origRotZ = root.rotation.z;
              this._glbBushes.push({ obj: root, x: wp.x, z: wp.z, flipped: false, radius, solid,
                noBillboard, _origRotX: origRotX, _origRotZ: origRotZ,
                _baseScaleX: root.scale.x, _baseScaleY: root.scale.y, _baseScaleZ: root.scale.z });
              this.bushes.push({ x: wp.x, z: wp.z, radius, mesh: root, isGLBBush: true, solid });
            }
          }
          if(lower.includes('tree') && (o.isGroup || o.isMesh)){
            let root = o;
            while(root.parent && root.parent !== grp) root = root.parent;
            root.traverse(c => {
              if(!c.isMesh) return;
              c.userData = c.userData || {};
              c.userData.noPhysics = true;
              c.castShadow = false;      /* as for pine/taiga above */
            });
          }

          /* THE BASE CONVENTION — checked BEFORE the spawn classification below,
             and that ordering is not cosmetic.

             `bluebase` and `redbase` contain "blue" and "red", so the substring
             test further down claims them as TEAM SPAWN POINTS. That is exactly
             what it did to paperland.glb, whose bases were picked up as a sixth
             spawn on each side and then had a respawning tank parked on top of
             them. Handling the base name first and returning is what keeps a
             base a base.

             Matching is deliberately loose about the separator, because this is a
             level designer's naming convention and they will not all write it the
             same way: `base`, `base.001` (GLTFLoader's dedupe suffix), `bluebase`
             and `blue_base` all mean the same thing. A bare `base` with no team
             in the name is recorded with team null — BaseDefend then decides its
             side from which spawn cluster it is nearest to.

             No type guard, for the same reason the `flag` branch has none: in an
             authored map the base is very often an empty Object3D holding the
             base's meshes, and `bluebase` in paperland is exactly that. */
          if(/^(?:(blue|red)[._-]?)?base[.\d]*$/.test(lower)){
            const wp3 = new THREE.Vector3();
            o.getWorldPosition(wp3);
            let team3 = null;
            const mt = /^(blue|red)[._-]?base/.exec(lower);
            if(mt) team3 = mt[1];
            this._glbBases.push({ x: wp3.x, y: wp3.y, z: wp3.z, team: team3, name: o.name });
            return;
          }

          let team = null;
          if(lower.includes('blue')) team = 'blue';
          else if(lower.includes('red')) team = 'red';
          else if(lower.includes('spawn')) team = 'player';
          else return;
          const wp2 = new THREE.Vector3();
          o.getWorldPosition(wp2);
          let ry = 0;
          if(o.rotation && o.rotation.y !== 0) ry = o.rotation.y;
          else if(o.quaternion){
            const q = o.quaternion.clone();
            const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
            ry = e.y;
          }
          if(!this.spawnPoints[team]) this.spawnPoints[team] = [];
          this.spawnPoints[team].push({ x: wp2.x, y: wp2.y, z: wp2.z, ry });
        });
        grp.updateMatrixWorld(true);
        this._registerGLBCoverPoints(grp, scale);
        /* Rebuild the ground shadows HERE, not only from tryPlaceTrees().

           tryPlaceTrees() is one-shot behind `treesPlaced`, and the map load is
           asynchronous: on a cold start the match-start call can easily run
           before this GLB finishes downloading, which would leave
           `_treeBlobSpots` empty, paint nothing, and then never be asked again
           because the flag is already set. The tree would be standing in the
           open for the rest of the match. Rebuilding on map load makes the
           blobs a property of the map rather than of a call order. */
        this._buildTreeBlobs(this._treeBlobSpots);
        /* LAST, after classification and after the cover points are registered:
           it removes meshes from the graph, and anything that walks the graph
           afterwards would be walking a forest that is no longer there.

           GUARDED, and it has to be. This runs inside the GLTFLoader callback,
           so anything it throws rejects the promise loadGLBModel() returns —
           which unwinds the entire mode starter, lands in menu.js's catch, and
           puts the player back at the main menu with the map never appearing.

           Foliage batching is an OPTIMISATION. It is not allowed to be able to
           prevent a match from starting. The failure mode it produces is
           indistinguishable from "the map is broken": no map, no tanks, a
           console line about draw calls, and a player who pressed PLAY and got
           thrown out again. A missing batch costs some frames; a rejected map
           load costs the whole game.

           The try/catch is around the CALL rather than inside the function so
           that the abandoned state it may leave behind — batches half-built,
           meshes detached but not replaced — cannot be observed by anything
           that runs afterwards. Resetting the batch list here means the next
           sync() sees nothing and does nothing, which is exactly the state a
           map with no batchable foliage is in anyway. */
        try { this._instanceFoliage(grp); }
        catch(e) {
          this._foliageBatches = null;
          console.warn('[World] foliage batching failed; drawing trees unbatch' +
                       'ed instead:', e);
        }
        console.log('[World] GLB spawnPoints:', Object.keys(this.spawnPoints).map(k => k + ':' + this.spawnPoints[k].length), 'bushes:', this._glbBushes.length, 'pines:', this._glbPines.length, 'coverWalls:', this.walls.length);
        resolve(grp);
      }, undefined, reject);
    });
  }

  /* =====================================================================
     GROUND MASKS — THE RULE (mirrored in AGENTS.md).

     A texture whose decoded pixels are (almost) all grey AND which contains
     real black and real white is GROUND: it is a mask, not a colour, whatever
     it is called. A texture or material called grass / ground / terrain /
     floor is ground as well. Black becomes grass green, white becomes path
     brown, smoothstepped between, so the floor lands as a cartoon field with
     sandy paths instead of a zebra.

     Contrast is part of the test on purpose: Cargo's `texture_07` is 100%
     grey and nearly uniform (a dark panel), and a flat grey slab is not a
     mask. Grey without range is left exactly as it was.
     ===================================================================== */
  _recolorGroundMask(mesh, srcMat, palettes){
    if(!mesh || !srcMat) return;
    const tex = srcMat.map;
    if(!tex) return;
    const img = tex.image;
    if(!img || !img.width || !img.height){
      /* Not decoded yet (a texture that arrived after the mesh). Retry a
         handful of times, then leave the map alone rather than guess. */
      mesh.userData = mesh.userData || {};
      const tries = (mesh.userData._gmTries = (mesh.userData._gmTries || 0) + 1);
      if(tries <= 20){
        setTimeout(() => { try { this._recolorGroundMask(mesh, srcMat, palettes); } catch(e){} }, 120);
      }
      return;
    }
    if(!this._groundMaskVerdicts) this._groundMaskVerdicts = new Map();
    if(!this._groundMaskTextures) this._groundMaskTextures = new Map();

    const key = tex.uuid;
    let verdict = this._groundMaskVerdicts.get(key);
    if(verdict === undefined){
      verdict = World._groundMaskVerdict(img, srcMat, mesh);
      this._groundMaskVerdicts.set(key, verdict);
    }
    if(!verdict) return;

    let out = this._groundMaskTextures.get(key);
    if(!out){
      out = World._groundMaskTexture(img, tex, palettes);
      if(!out) return;
      this._groundMaskTextures.set(key, out);
      console.log('[map] ground recoloured:', (srcMat.name || tex.name || mesh.name || '?'),
                  verdict.grayPct + '% grey, range ' + verdict.range, verdict.named ? '(named ground)' : '');
    }
    mesh.material = Toon.mat({ color: 0xffffff, map: out, side: THREE.DoubleSide });
    if(mesh.material) mesh.material.needsUpdate = true;
    /* WHICH MESHES ARE THE FLOOR is knowledge only this function has, and one
       other thing needs it: tools/minimap-capture.mjs crops each map picture to
       the ground it finds here, so the picture is the field the players drive
       on instead of the field plus the map's decorative base plate. Marked on
       the mesh, so the capture reads it back rather than guessing again. */
    mesh.userData = mesh.userData || {};
    mesh.userData.tkGround = true;
  }

  /* Is this texture a ground MASK? Sampled on a 48x48 copy — enough to know
     that there is no colour and that there is real contrast, and cheap enough
     to run on every texture of a map. */
  static _groundMaskVerdict(img, mat, mesh){
    let data;
    try {
      const N = 48;
      const c = document.createElement('canvas');
      c.width = c.height = N;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, N, N);
      data = x.getImageData(0, 0, N, N).data;
    } catch(e){ return null; }   /* not drawable -> not ours to touch */

    let grey = 0, n = 0, minL = 255, maxL = 0;
    for(let i = 0; i < data.length; i += 4){
      const r = data[i], g = data[i+1], b = data[i+2];
      if(Math.max(r, g, b) - Math.min(r, g, b) <= 10) grey++;
      const l = (r + g + b) / 3;
      if(l < minL) minL = l;
      if(l > maxL) maxL = l;
      n++;
    }
    const grayPct = Math.round(grey / n * 100);
    const range = Math.round(maxL - minL);
    const named = /grass|ground|terrain|floor|mask|land/i.test(
      String((mat && mat.name) || '') + ' ' + String((mat && mat.map && mat.map.name) || '') +
      ' ' + String((mesh && mesh.name) || ''));
    if(grayPct < 95 || range < 90) return null;
    return { grayPct, range, named };
  }

  /* Build the recoloured texture: black -> grass, white -> path. The source
     texture's wrapping, repeat, offset, flipY and colour space are COPIED, or
     the mask would land mirrored and tiled differently from the floor it
     replaces (GLB textures are flipY:false; a fresh CanvasTexture is not). */
  static _groundMaskTexture(img, srcTex, palettes){
    try {
      const cw = Math.min(1024, img.width), ch = Math.min(1024, img.height);
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, cw, ch);
      const idat = x.getImageData(0, 0, cw, ch);
      const src = idat.data;

      /* A map may ship REAL grass and dirt images (Fields does). They are only
         usable when they are not the mask itself — Kaukaz names its mask
         "grass", and blending a mask with itself is a no-op that leaves the
         floor grey. */
      const pick = (t) => {
        if(!t || t === srcTex) return null;
        const im = t.image;
        if(!im || !im.width || !im.height) return null;
        const pc = document.createElement('canvas');
        pc.width = cw; pc.height = ch;
        const px = pc.getContext('2d', { willReadFrequently: true });
        px.drawImage(im, 0, 0, cw, ch);
        return px.getImageData(0, 0, cw, ch).data;
      };
      const pa = palettes || {};
      const grass = pick(pa.grass);
      const dirt = pick(pa.dirt);

      /* Grass green and packed-dirt brown, both already in the map palette
         (they are the colours the Fields blend fell back to). */
      const GRASS = [74, 124, 42], PATH = [138, 106, 74];
      for(let k = 0; k < src.length; k += 4){
        const t = (src[k] + src[k+1] + src[k+2]) / 765;   /* 0 black .. 1 white */
        const e = t * t * (3 - 2 * t);
        const n = (Math.random() - 0.5) * 8;
        if(grass && dirt){
          src[k]   = Math.max(0, Math.min(255, grass[k]   * (1 - e) + dirt[k]   * e + n));
          src[k+1] = Math.max(0, Math.min(255, grass[k+1] * (1 - e) + dirt[k+1] * e + n));
          src[k+2] = Math.max(0, Math.min(255, grass[k+2] * (1 - e) + dirt[k+2] * e + n));
        } else {
          src[k]   = Math.max(0, Math.min(255, GRASS[0] * (1 - e) + PATH[0] * e + n));
          src[k+1] = Math.max(0, Math.min(255, GRASS[1] * (1 - e) + PATH[1] * e + n));
          src[k+2] = Math.max(0, Math.min(255, GRASS[2] * (1 - e) + PATH[2] * e + n));
        }
        src[k+3] = 255;
      }
      x.putImageData(idat, 0, 0);

      const out = new THREE.CanvasTexture(c);
      out.wrapS = srcTex.wrapS; out.wrapT = srcTex.wrapT;
      out.magFilter = srcTex.magFilter; out.minFilter = srcTex.minFilter;
      out.repeat.copy(srcTex.repeat); out.offset.copy(srcTex.offset);
      out.center.copy(srcTex.center); out.rotation = srcTex.rotation;
      out.flipY = srcTex.flipY;
      out.colorSpace = srcTex.colorSpace;
      out.anisotropy = srcTex.anisotropy;
      out.needsUpdate = true;
      return out;
    } catch(e){ console.warn('[map] ground mask texture failed:', e); return null; }
  }

  /* =====================================================================
     THE MAP'S PICTURE (assets/maps/minimaps/<id>.webp).

     A square, straight-down, ORTHOGRAPHIC render of exactly the square this
     world maps to — [-half, half] on both axes — so the overlays the big map
     paints on top of it (tank icons, gladiator chunks, the airdrop) land on
     the right pixels. Regenerate them with tools/minimap-capture.mjs after a
     map or the ground rule changes; a map with no picture keeps the drawn
     schematic in renderToCanvas().
     ===================================================================== */
  _loadMinimap(url){
    this._minimapImage = null;
    this._minimapRect = null;
    this._mapView = null;
    this._minimapReady = false;
    const id = this._minimapIdFor(url);
    if(!id) return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { if(this._minimapImage === img) this._minimapReady = true; };
    img.onerror = () => { if(this._minimapImage === img) this._minimapImage = null; };
    this._minimapImage = img;
    img.src = 'assets/maps/minimaps/' + encodeURIComponent(id) + '.webp';
    /* WHERE THE PICTURE SITS IN THE WORLD.

       The capture crops to the footprint of the map (square, centred on the
       model box) instead of the whole kill boundary, because a map only
       fills part of its world and several are parked well off centre —
       Kaukaz is 346 units wide inside a 1280-unit square, so an uncropped
       picture is three quarters empty. The sidecar carries the world rect
       the pixels cover, and renderToCanvas() maps it through worldToMap. */
    fetch('assets/maps/minimaps/' + encodeURIComponent(id) + '.json')
      .then(r => (r && r.ok) ? r.json() : null)
      .then(o => {
        if(this._minimapImage !== img || !o || !isFinite(o.x0) || !isFinite(o.x1)) return;
        this._minimapRect = o;
        /* 4% of breathing room around the map, then the canvas is fitted to it. */
        const mx = (o.x1 - o.x0) * 0.04, mz = (o.z1 - o.z0) * 0.04;
        this._mapView = { x0: o.x0 - mx, z0: o.z0 - mz, x1: o.x1 + mx, z1: o.z1 + mz };
      })
      .catch(() => {});
  }

  /* Roster id first (paperland's file is TL_paperland.glb), the file's own
     base name for a dropped-in custom map. */
  _minimapIdFor(url){
    const u = String(url || '');
    try {
      if(typeof MapVoting !== 'undefined' && MapVoting.getMaps){
        const def = MapVoting.getMaps().find(m => m && m.glb === u);
        if(def && def.id) return def.id;
      }
    } catch(e){}
    const base = u.split('/').pop().replace(/\.glb$/i, '').trim();
    return base || null;
  }


  setQuality(quality){
    this._quality = quality || 'default';
    /* Fancy gets 1024, everything else 512. This used to be 4096 / 2048, then
       2048 / 1024 — and 1024 still measured at roughly TEN MILLISECONDS per
       shadow update on a Radeon Vega M at 1920x1080, because the cost of this
       pass is depth fill into the map, not the geometry drawn into it (ninety
       casters and eleven thousand triangles were not the problem; four
       megapixels of depth buffer were). It fires every third frame, so it was
       also the source of the periodic 25 ms stalls that made the adaptive
       scaler give up and drop the whole game to 60% resolution.

       512 with a tighter focus box (see focusShadows) keeps 0.29 units per
       texel — slightly sharper than the 1024 map it replaces — for a quarter
       of the pixels. */
    if(this.sunLight){
      this.sunLight.castShadow = (this._quality !== 'low' && this._quality !== 'ultralow');
      const s = this._quality === 'ultra' ? 1024 : 512;
      if(this.sunLight.shadow.mapSize.width !== s){
        this.sunLight.shadow.mapSize.set(s, s);
        this.sunLight.shadow.map = null;
        this.sunLight.shadow.needsUpdate = true;
        if(window._game) window._game._shadowDirty = true;
      }
    }
    // Low quality disables fog for performance
    if(this._quality === 'low' && this.scene.fog){
      this.scene.fog.near = 400;
      this.scene.fog.far = 600;
    } else if(this.scene.fog && this._quality !== 'low'){
      this.scene.fog.near = 350;
      this.scene.fog.far = 500;
    }
  }

  renderToCanvas(ctx, w, h, opts = {}){
    /* THE MAP'S OWN PICTURE.

       This used to be a schematic — a flat green square, lakes as circles and
       walls as grey boxes — because there was nothing better to draw. Every
       roster map now ships assets/maps/minimaps/<id>.webp: a straight-down
       ORTHOGRAPHIC render of the real, recoloured ground, cropped to the map's
       own footprint, with a .json sidecar saying which world rect those pixels
       cover (renderToCanvas draws it through worldToMap). The tank icons, the
       zone chunks and the airdrop the live loop paints on top therefore land on
       the right pixels, and the player recognises the map they are standing on.
       A map with no picture (a custom .glb) keeps the schematic. */
    const pic = this._minimapImage;
    const rect = this._minimapRect;
    if(pic && rect && pic.complete && pic.naturalWidth > 0){
      /* The border around the picture: dark grey, not the old dark green. One
         neutral colour on the panel, the vote card and the pictures' own void
         (tools/minimap-capture.mjs stamps the same value into the pixels), so
         a map's out-of-bounds area always looks like the same place. */
      ctx.fillStyle = '#2b3034';
      ctx.fillRect(0, 0, w, h);
      /* The picture covers its OWN square of the world (a map does not fill
         the whole kill boundary — several are a third of it and parked off
         centre), so it is drawn into the mapped rect rather than stretched
         over the canvas. worldToMap is the same function the tank icons and
         the zone chunks use, which is what keeps them on the right pixels. */
      const [px0, py0] = this.worldToMap(rect.x0, rect.z0, w);
      const [px1, py1] = this.worldToMap(rect.x1, rect.z1, w);
      ctx.drawImage(pic, px0, py0, px1 - px0, py1 - py0);
      ctx.strokeStyle = 'rgba(0,0,0,.55)';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, w - 4, h - 4);
      return;
    }
    const scale = w / this.size;
    const ox = w / 2, oy = h / 2;
    const toPx = (x, z) => [ox + x * scale, oy + z * scale];
    ctx.fillStyle = '#4a6a2a';
    ctx.fillRect(0, 0, w, h);
    this.lakes.forEach(l => {
      const [px, py] = toPx(l.x, l.z);
      ctx.fillStyle = '#2a8aba';
      ctx.beginPath();
      ctx.arc(px, py, l.r * scale, 0, 7);
      ctx.fill();
    });
    ctx.fillStyle = '#6a6e72';
    this.walls.forEach(wl => {
      if(wl.border) return;
      ctx.fillRect(ox + (wl.x - wl.w / 2) * scale, oy + (wl.z - wl.d / 2) * scale, wl.w * scale, wl.d * scale);
    });
    ctx.strokeStyle = '#888';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }

  worldToMap(x, z, canvasSize){
    /* With a picture loaded the big map shows the MAP, not the whole kill
       boundary: the view is the picture rect plus a margin, scaled to fit.
       Both the picture and every live overlay go through this one function,
       so zooming here moves the icons with the pixels. */
    const v = this._mapView;
    if(v){
      const vw = v.x1 - v.x0, vh = v.z1 - v.z0;
      const sc = canvasSize / Math.max(vw, vh);
      const ox = (canvasSize - vw * sc) / 2, oy = (canvasSize - vh * sc) / 2;
      return [ox + (x - v.x0) * sc, oy + (z - v.z0) * sc];
    }
    const scale = canvasSize / this.size;
    return [canvasSize / 2 + x * scale, canvasSize / 2 + z * scale];
  }
}
