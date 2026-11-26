/* Garage — the hangar behind the main menu.

   WHAT THIS IS
   ------------
   The player's tank is parked in the artist's garage (assets/garage/
   TL_garage_6pm.glb, the optimised export of TL_garage_OPT_final.glb) at six in
   the afternoon: low warm sun, long shafts of light across the floor, haze in
   the air. The camera orbits the tank the way a World of Tanks hangar does —
   drag to swing around, wheel to zoom in on the hull — with soft damping so it
   never snaps.

   THE MODEL
   ---------
   The export names everything, and a few of those names are load-bearing (they
   are read here, not guessed at):

     "tank"           empty marking where the player's tank stands. Its x/z is
                      the camera's focus and the floor is found by raycasting
                      straight down from it.
     "friend"         two empties either side of the tank — platoon slots. Not
       "friend.001"     used yet; these are the intended positions.
     "!fog"           ONE mesh holding the TWO fog cubes (48 verts = two
                      24-vertex boxes). They are replaced with the drifting fog
                      volumes below, so the volume blocked out in Blender is
                      what is actually hazed over.
     "radio"          a prop empty; ignored on purpose.
     "RootNode(.00N)" the stand-in demo tanks the artist left in the hall. The
                      meshes under these are hidden so only OUR tank shows.
     "!city scene" / "city scene.00N"  the backdrops outside the windows. The
                      sun and the sky are matched to their warm evening light.

   COST
   ----
   The source GLB was 94 MB, almost all of it 2K/4K PNGs. The shipped file is
   4 MB: Draco geometry + every texture re-encoded to WebP and capped at 1024
   px (tools/garage-model.md has the exact command). Nothing here builds
   geometry per frame; the haze, the shafts and the dust are a handful of
   transparent meshes and one Points object.

   If the GLB cannot be fetched (opened from disk, offline), a primitive hangar
   is built instead so the menu still has a garage behind it. Only if even that
   fails does the legacy void preview take over. */

window.Garage = (function(){
  'use strict';

  const GLB_URL = 'assets/garage/TL_garage_6pm.glb';
  const DRACO_DIR = 'assets/draco/';
  const FOG_NODE = '!fog';
  const TANK_NODE = 'tank';
  /* The demo tank the artist left parked in the hall, and ONLY it.

     GLTFLoader runs every node name through PropertyBinding.sanitizeNodeName,
     which turns "RootNode.005" into "RootNode005" and "BZT-70.fbx" into
     "BZT-70fbx" — so a regex written against the file's own names matches
     nothing. These match what three actually hands back.

     It has to be this specific: the other RootNode groups in the export are
     real scenery (the floor slab, the roof structure, the tool trolley beside
     the tank). Hiding every RootNode subtree deletes half the garage. */
  const STANDIN = /^(RootNode00[5-9]\d*|BZT-?70)/i;
  const PROC_FLOOR_Y = 0;        // procedural hangar floor slab top

  /* SIX O'CLOCK, THE NUMBERS.

     The sun sits about 11 degrees above the horizon, across the hall from the
     default camera, so the tank is lit from the front-left and the beams cross
     the floor towards the viewer. Everything warm below is that one light
     source repeated: sun, sky glow, fog tint, dust, shafts. */
  const SUN_AZIMUTH = -1.35;             // radians, 0 = +Z (this one is nearly -X: the sun is off the hall's west wall)
  const SUN_ELEVATION = 0.19;            // ~11 degrees
  const SUN_DIR = (function(){
    const c = Math.cos(SUN_ELEVATION);
    return { x: Math.sin(SUN_AZIMUTH) * c, y: Math.sin(SUN_ELEVATION), z: Math.cos(SUN_AZIMUTH) * c };
  })();

  /* World of Tanks hangar camera: orbit only, no panning, pitch stops just
     under the horizon and around 34 degrees up, wheel zoom between a hull
     close-up and the whole bay. */
  const CAM = {
    yaw: -1.02, pitch: 0.18, dist: 13.5,
    minPitch: -0.05, maxPitch: 0.60,
    minDist: 7, maxDist: 19,
    ease: 8.5,
    /* Amplitude, in radians, of the idle sway around the starting angle. A
       continuous drift spun the tank out of the pretty three-quarter view
       within ten seconds; a sway always comes back to it. */
    idleDrift: 0.30
  };

  /* The hangar and the battle share one model scale, and at battle scale an
     8.9-unit tank fills the entire display pad and the whole frame. 0.65 uses
     the same model and proportions, just smaller in the hall, which is what
     leaves the air around the hull a WoT hangar has — and keeps the orbit
     inside the building's 35-unit width. */
  const DISPLAY_SCALE = 0.65;

  const _upVec = new THREE.Vector3(0, 1, 0);

  /* ============================================================================
     DENSE FOG, AND THE ONE NUMBER THE PLAYER OWNS

     The hangar already had fog volumes and light shafts, but they sat in the
     air as sprites: pretty, and completely unable to hide the back of the hall.
     What makes a real hangar read is DISTANCE fog -- the far end of the
     building dissolving into white while the tank stays crisp -- and that
     has to be a function of depth, not of a texture placed by hand.

     So the atmosphere is one cooperating whole:

       1. scene.fog stays null: a single fog, in a single place, or the two
          stack into one flat wash (see the note at scene.fog below).
       2. a DEPTH FOG PASS on the frame, inside the ink shader, which reads the
          same depth texture the outlines use and mixes toward white by
          distance. It covers what material fog cannot: the sky dome,
          transparent shafts, sprite fog, billboards.
     ========================================================================== */
  /* ONE THICK WHITE FOG, AT 53 METRES.

     The fog used to be warm dusk haze with a distance slider in the corner of
     the screen. Both are gone: white is what reads as real thickness against
     this sunset (a tinted haze just looks like a filter), and the distance is
     the look, not a preference. 53 units is inside the hall -- the far wall and
     the city beyond it dissolve, while the tank on its pad stays crisp at every
     camera distance the orbit allows (max 19).

     Kept as constants rather than a setting so nothing can drift them apart:
     the pass and anything else that asks read the same two numbers. */
  const FOG_COLOR = 0xffffff;
  const FOG_SKY_COLOR = 0x2a3550;
  const FOG_DISTANCE = 68;


  /* BLOOM, LOADED LAST AND OPTIONALLY.

     The sunset only reads as sun when the bright parts bleed: the city through
     the windows, the lamp housings, the top edge of the beams. UnrealBloomPass
     does that in one extra pass.

     It is a DYNAMIC import on purpose. index.html imports its addons
     statically, so a blocked CDN there stops the whole game booting; adding
     four more static imports for a menu effect would widen that failure to the
     menu. Here a failed import just logs once and the garage renders straight
     to the canvas, exactly as before. */
  let _pp = null;
  function _loadPostFX(){
    if(_pp) return Promise.resolve(_pp);
    return Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/OutputPass.js'),
      import('three/addons/postprocessing/SSAOPass.js').catch(()=>null),
      /* ShaderPass is what draws the ink outlines now (see js/ink-outline.js).
         Imported here rather than there because this module already loads the
         rest of the chain, and one import map, one set of requests. */
      import('three/addons/postprocessing/ShaderPass.js'),
      /* FXAA is optional: the outline chain is the point, the smoothing is the
         polish. A failed import resolves to null and the chain is built
         without it rather than failing. */
      import('three/addons/shaders/FXAAShader.js').catch(() => null)
    ]).then(mods => {
      _pp = {
        EffectComposer: mods[0].EffectComposer,
        RenderPass: mods[1].RenderPass,
        UnrealBloomPass: mods[2].UnrealBloomPass,
        OutputPass: mods[3].OutputPass,
        SSAOPass: (mods[4] && mods[4].SSAOPass) || null,
        ShaderPass: (mods[5] && mods[5].ShaderPass) || null,
        FXAAShader: (mods[6] && mods[6].FXAAShader) || null
      };
      return _pp;
    }).catch(e => {
      console.warn('Garage: bloom unavailable, rendering without it', e);
      _pp = { unavailable: true };
      return _pp;
    });
  }

  let _gltfScene = null;   // cached parsed garage scene
  let _procedural = null;  // cached procedural fallback scene
  let _tex = null;         // cached procedural textures
  let _state = null;       // active preview state (null when stopped)

  /* ------------------------------------------------------------------ *
   * PROCEDURAL TEXTURES
   *
   * Three soft textures, generated once and reused: the fog volume, the light
   * shaft and the dust mote. Generated rather than shipped because each is a
   * blur of white on transparent — a few hundred bytes of canvas code instead
   * of three more requests, and the fog can be re-tinted without re-exporting
   * the model.
   * ------------------------------------------------------------------ */
  function _makeTextures(){
    if(_tex) return _tex;

    /* --- fog: overlapping soft blobs on a seamless tile --- */
    const FS = 512;
    const fc = document.createElement('canvas');
    fc.width = fc.height = FS;
    const g = fc.getContext('2d');
    g.clearRect(0, 0, FS, FS);
    let seed = 1337;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    g.filter = 'blur(26px)';
    for(let i = 0; i < 46; i++){
      const x = rnd() * FS, y = rnd() * FS;
      const r = 30 + rnd() * 105;
      const a = 0.05 + rnd() * 0.13;
      /* Drawn nine times (itself and the eight wrapped neighbours) so the tile
         repeats without a seam showing as a grid in the haze. */
      for(let ox = -1; ox <= 1; ox++){
        for(let oy = -1; oy <= 1; oy++){
          const grd = g.createRadialGradient(x + ox * FS, y + oy * FS, 0, x + ox * FS, y + oy * FS, r);
          grd.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
          grd.addColorStop(0.55, 'rgba(255,255,255,' + (a * 0.45).toFixed(3) + ')');
          grd.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = grd;
          g.fillRect(x + ox * FS - r, y + oy * FS - r, r * 2, r * 2);
        }
      }
    }
    g.filter = 'none';
    const fog = new THREE.CanvasTexture(fc);
    fog.wrapS = fog.wrapT = THREE.RepeatWrapping;
    fog.minFilter = THREE.LinearFilter;
    fog.generateMipmaps = false;
    fog.colorSpace = THREE.NoColorSpace;

    /* --- shaft: bright along the middle, gone at both long ends and edges --- */
    const SW = 64, SH = 256;
    const sc = document.createElement('canvas');
    sc.width = SW; sc.height = SH;
    const s = sc.getContext('2d');
    const along = s.createLinearGradient(0, 0, 0, SH);
    along.addColorStop(0, 'rgba(255,255,255,0)');
    along.addColorStop(0.22, 'rgba(255,255,255,0.85)');
    along.addColorStop(0.62, 'rgba(255,255,255,0.45)');
    along.addColorStop(1, 'rgba(255,255,255,0)');
    s.fillStyle = along;
    s.fillRect(0, 0, SW, SH);
    const across = s.createLinearGradient(0, 0, SW, 0);
    across.addColorStop(0, 'rgba(0,0,0,1)');
    across.addColorStop(0.32, 'rgba(0,0,0,0)');
    across.addColorStop(0.68, 'rgba(0,0,0,0)');
    across.addColorStop(1, 'rgba(0,0,0,1)');
    s.globalCompositeOperation = 'destination-out';
    s.fillStyle = across;
    s.fillRect(0, 0, SW, SH);
    const shaft = new THREE.CanvasTexture(sc);
    shaft.minFilter = THREE.LinearFilter;
    shaft.generateMipmaps = false;
    shaft.colorSpace = THREE.NoColorSpace;

    /* --- mote: one soft dot for the dust Points --- */
    const mc = document.createElement('canvas');
    mc.width = mc.height = 32;
    const m = mc.getContext('2d');
    const dot = m.createRadialGradient(16, 16, 0, 16, 16, 16);
    dot.addColorStop(0, 'rgba(255,255,255,1)');
    dot.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    dot.addColorStop(1, 'rgba(255,255,255,0)');
    m.fillStyle = dot;
    m.fillRect(0, 0, 32, 32);
    const mote = new THREE.CanvasTexture(mc);
    mote.minFilter = THREE.LinearFilter;
    mote.generateMipmaps = false;
    mote.colorSpace = THREE.NoColorSpace;

    _tex = { fog: fog, shaft: shaft, mote: mote };
    return _tex;
  }

  /* ------------------------------------------------------------------ *
   * SKY
   *
   * A gradient dome rather than a physical sky: the sky only ever shows through
   * the windows here, so a full atmosphere model would buy nothing. The sun
   * disc is drawn in the shader, exactly where the directional light is.
   * ------------------------------------------------------------------ */
  function _buildSky(){
    const geo = new THREE.SphereGeometry(420, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x35507e) },
        uMid: { value: new THREE.Color(0x8f7fa6) },
        uHorizon: { value: new THREE.Color(0xffa768) },
        uGround: { value: new THREE.Color(0x6d5646) },
        uSun: { value: new THREE.Color(0xffd9a2) },
        uSunDir: { value: new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z).normalize() }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main(){',
        '  vDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uTop, uMid, uHorizon, uGround, uSun, uSunDir;',
        'varying vec3 vDir;',
        'void main(){',
        '  vec3 d = normalize(vDir);',
        '  float up = clamp(d.y, 0.0, 1.0);',
        '  vec3 col = mix(uHorizon, uTop, pow(up, 0.62));',
        '  col = mix(col, uMid, exp(-up * 7.0) * 0.55);',
        '  col = mix(col, uGround, clamp(-d.y * 3.0, 0.0, 1.0));',
        '  float sd = max(dot(d, normalize(uSunDir)), 0.0);',
        '  col += uSun * pow(sd, 400.0) * 3.0;',
        '  col += uSun * pow(sd, 12.0) * 0.45;',
        '  col += uSun * pow(sd, 2.5) * 0.10;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    sky.renderOrder = -100;
    return sky;
  }

  /* Primitive-only hangar for environments where the GLB can't be fetched
     (file:// pages block fetch; the deployed site uses the real GLB). */
  function _buildProcedural(){
    const g = new THREE.Group();
    g.userData.procedural = true;
    const mat = o => Toon.mat(o);
    const box = (w, h, d, m, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };

    const floorMat = mat({color: 0x3a3d42, roughness: 0.95, metalness: 0.05});
    box(46, 0.5, 46, floorMat, 0, -0.25, 0);
    const ringMat = mat({color: 0x1a1e24, roughness: 0.9});
    box(46.2, 0.7, 46.2, ringMat, 0, -0.6, 0);
    const grid = new THREE.GridHelper(40, 20, 0x3a3f47, 0x2b3037);
    grid.position.y = 0.01;
    g.add(grid);

    const mark = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 0.02, 48), mat({color: 0x24262b, roughness: 1}));
    mark.position.set(0, 0.02, 0);
    g.add(mark);
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.15, 3.35, 48), mat({color: 0x5a6068, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide}));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.03, 0);
    g.add(ring);

    /* Three walls and a roof: the door end is left open, which is where the
       evening light comes in. */
    const wallMat = mat({color: 0x2b2f35, roughness: 0.95});
    box(46, 6.4, 0.6, wallMat, 0, 3.2, -23);
    box(0.6, 6.4, 46, wallMat, -23, 3.2, 0);
    box(0.6, 6.4, 46, wallMat, 23, 3.2, 0);
    box(46, 0.4, 46, mat({color: 0x22262c, roughness: 0.95}), 0, 6.6, 0);
    return g;
  }

  function _load(){
    if(_gltfScene) return Promise.resolve(_gltfScene);
    if(_procedural) return Promise.resolve(_procedural);
    const Loader = (THREE && THREE.GLTFLoader) || window.GLTFLoader;
    if(!Loader) return Promise.resolve(_buildProcedural());
    const loader = new Loader();

    /* DRACO. The shipped garage is Draco-compressed, so the loader needs a
       decoder the same way Models does (js/models.js explains why GLTFLoader
       throws rather than falling back). The decoder files sit in assets/draco/
       because node_modules is not deployed. */
    try {
      const Draco = (THREE && THREE.DRACOLoader) || window.DRACOLoader;
      if(Draco){
        const draco = new Draco();
        draco.setDecoderPath(DRACO_DIR);
        loader.setDRACOLoader(draco);
      }
    } catch(e){ console.warn('Garage: DRACOLoader unavailable', e); }

    return new Promise((resolve) => {
      loader.load(GLB_URL, gltf => {
        _gltfScene = gltf.scene;
        resolve(_gltfScene);
      }, undefined, (err) => {
        // GLB fetch failed (file://, offline, CDN down). Fall back to the
        // procedural hangar so the garage still opens.
        console.warn('Garage: GLB failed, using the procedural hangar', err);
        _procedural = _buildProcedural();
        resolve(_procedural);
      });
    });
  }

  /* The floor under the tank.

     Cast from the ANCHOR's own height, not from 200 units up. The hall has a
     roof at y=14.5, so a ray from the sky hits the ceiling first and the tank
     used to be parked on top of the hangar. fromY is the anchor's world Y; the
     first surface below it is the floor slab. */
  function _floorYAt(scene, x, z, fromY){
    if(!scene || !window.THREE) return 0;
    scene.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const start = (fromY == null ? 0 : fromY) + 2;
    ray.ray.origin.set(x, start, z);
    ray.ray.direction.set(0, -1, 0);
    ray.far = start + 40;
    const hits = ray.intersectObjects(scene.children, true).filter(h => h.object.isMesh && h.object.visible);
    return (hits.length ? hits[0].point.y : 0);
  }

  /* Build tank — try real GLB model first, fall back to box */
  /* ============================================================================
     SHARP AT ANGLES -- ANISOTROPIC FILTERING ON EVERYTHING IN THE HALL

     What makes a hangar read as low resolution is not the pixel count, it is
     the floor and the long wall faces smearing into mush at a shallow angle.
     Mipmapping alone does that: it picks one level for the whole footprint.
     Anisotropic filtering samples along the direction the surface recedes, so
     the concrete keeps its grain all the way to the far wall, and the cost is
     GPU sampling -- no extra memory, no extra draw calls.

     The value is the GPU's maximum, capped by the game's own Graphics Settings
     entry when the player has one, so a machine that was deliberately dialled
     back is not quietly overridden here. Applies to every map slot, not just
     the diffuse one: a smear-free normal map is what keeps panel seams sharp.
     ========================================================================== */
  const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'specularMap', 'displacementMap'];

  function _anisotropyLimit(renderer){
    let max = 1;
    try { max = renderer.capabilities.getMaxAnisotropy() || 1; } catch(e){}
    let wanted = max;
    try {
      const s = JSON.parse(localStorage.getItem('graphicsSettings') || 'null');
      if(s && typeof s.anisotropy === 'number') wanted = Math.min(max, Math.max(1, s.anisotropy));
    } catch(e){}
    return wanted;
  }

  function _sharpenTextures(root, renderer){
    if(!root || !renderer) return 0;
    const wanted = _anisotropyLimit(renderer);
    let touched = 0;
    root.traverse(o => {
      if(!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => {
        if(!m) return;
        TEXTURE_SLOTS.forEach(slot => {
          const t = m[slot];
          if(!t || !t.isTexture || t.anisotropy === wanted) return;
          t.anisotropy = wanted;
          t.needsUpdate = true;
          touched++;
        });
      });
    });
    return touched;
  }

  async function _buildTank(def){
    const tank = new THREE.Group();

    if(def.model && window.Models && window.Models.hasModel(def.model)){
      try{
        const grp = await window.Models.load(def.model);
        if(grp){
          const scale = (def.modelScale || 1.0) * 2.0 * DISPLAY_SCALE;
          grp.scale.setScalar(scale);

          if(def.modelYaw != null){
            grp.rotation.y = def.modelYaw * Math.PI / 180;
          }
          if(def.modelFlipY){
            grp.rotation.y += Math.PI;
          }

          /* Stand the model ON the floor and CENTRE it on the anchor.

             The tank's own origin is not its middle: Cool Buddy's box runs
             8.2 units to -X of it, which parked the hull half a tank left of
             the camera's focus and off the display pad. Subtracting the box
             centre fixes both axes; subtracting box.min.y instead of the
             centre (what the old code did) then puts the tracks ON the floor
             rather than half the hull through it. */
          const box = new THREE.Box3().setFromObject(grp);
          const centre = box.getCenter(new THREE.Vector3());
          grp.position.x -= centre.x;
          grp.position.z -= centre.z;
          grp.position.y -= box.min.y;

          /* HIDE THE AUTHORED HITBOXES.

             The exports carry their collision volumes as plain cubes named
             HITBOX / HITBOX.001 / hitbox_low / collider / collision, sitting
             inside the hull. Battle tanks hide every one of them (see Tank,
             which spells out the naming rules and why a name match is not
             enough); the garage never did, because it builds the model straight
             from Models.load and skips the Tank class entirely. The result was
             grey boxes hanging off the tank in the one view the player stares
             at. Same rules here so the two views cannot disagree. */
          const helperNodes = [];
          grp.traverse(o => {
            const n = String((o && o.name) || '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if(!n) return;
            if(n === 'hitbox' || n.indexOf('hitbox') === 0 || n.indexOf('collider') >= 0 || n.indexOf('collision') >= 0){
              helperNodes.push(o);
            }
          });
          helperNodes.forEach(h => {
            h.visible = false;
            h.castShadow = false;
            h.receiveShadow = false;
            h.traverse(o => { if(o.isMesh){ o.castShadow = false; o.receiveShadow = false; } });
          });

          grp.traverse(child => {
            if(child.isMesh){
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });

          /* TOON SHADING, THE SAME CONVERSION THE BATTLE DOES.

             Models.load hands back the GLB's own MeshStandardMaterial. In a
             match every tank is rebuilt as MeshToonMaterial with flat, per-face
             normals (Tank does it before it batches, outlines and paints), so
             the hull shades in clean cel plates. The garage used the raw
             materials, which is why the same tank looked like a PBR render in
             the hangar and like the game everywhere else.

             The colour, the map and the normal map are kept: this is a shader
             change, not a repaint. Toon.flatten() is the other half -- toon
             bands on smooth vertex normals crawl across large faces, so the
             geometry gets per-face normals too, exactly as in battle. */
          grp.traverse(child => {
            if(!child.isMesh || !child.material) return;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            const converted = mats.map(mat => {
              if(!mat || mat.isMeshToonMaterial) return mat;
              if(typeof Toon === 'undefined' || !Toon.mat) return mat;
              const opts = { color: mat.color ? mat.color.clone() : new THREE.Color(0xffffff) };
              if(mat.map){
                opts.map = mat.map;
                if(mat.map.colorSpace == null || mat.map.colorSpace === THREE.NoColorSpace){
                  if(mat.map.isTexture) mat.map.colorSpace = THREE.SRGBColorSpace;
                }
              }
              if(mat.normalMap) opts.normalMap = mat.normalMap;
              if(mat.alphaTest) opts.alphaTest = mat.alphaTest;
              opts.transparent = !!mat.transparent;
              if(mat.transparent) opts.opacity = mat.opacity !== undefined ? mat.opacity : 1;
              if(mat.side != null) opts.side = mat.side;
              if(mat.emissive){ opts.emissive = mat.emissive.clone(); if(mat.emissiveMap) opts.emissiveMap = mat.emissiveMap; opts.emissiveIntensity = mat.emissiveIntensity; }
              try { return Toon.mat(opts); } catch(e){ return mat; }
            });
            child.material = Array.isArray(child.material) ? converted : converted[0];
          });
          if(typeof Toon !== 'undefined' && Toon.flatten){
            try { Toon.flatten(grp); } catch(e){}
          }

          // GROM-ONLY: restrict camo/style pattern to the two warm tan/cream
          // armor colors via an onBeforeCompile mask. All other tanks untouched.
          try {
            const _isGrom = String(def.id || def.model || '').toLowerCase().includes('grom');
            if(_isGrom){
              try { tank.userData = tank.userData || {}; tank.userData.isGrom = true; grp.userData = grp.userData || {}; grp.userData.isGrom = true; } catch(e){}
              if(typeof Tank !== 'undefined' && Tank.prototype && Tank.prototype._applyGromCamoMask){
                Tank.prototype._applyGromCamoMask.call(null, grp);
              }
            }
          } catch(e){}

          // Inner crease ink lines (solid pitch-black), matching Battle tanks.
          try {
            grp.traverse(child => {
              if(!child || !child.isMesh || !child.geometry) return;
              if(child.name && String(child.name).toLowerCase().includes('gun')) return;
              if(typeof Tank !== 'undefined' && Tank.prototype && Tank.prototype._addCreaseLines){
                Tank.prototype._addCreaseLines.call(null, child);
              }
            });
          } catch(e){}
          tank.add(grp);
          return { tank, turretGroup: grp };
        }
      }catch(err){
        console.warn('Failed to load tank model:', def.model, err);
      }
    }

    // Fallback to box tank
    return _buildBoxTank(def);
  }

  /* Box-model tank, same look as the old menu preview */
  function _buildBoxTank(def){
    const tank = new THREE.Group();
    const bodyMat = Toon.mat({color: def.color});
    const b = def.body;
    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.l), bodyMat);
    bodyMesh.position.y = b.h / 2;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    tank.add(bodyMesh);
    try{ tank.add(Tank.createOutlineMesh(bodyMesh, null, false)); }catch(e){}
    try{ if(typeof Tank !== 'undefined') Tank.prototype._addCreaseLines.call(null, bodyMesh); }catch(e){}

    const treadMat = Toon.mat({color: 0x222226});
    [-1, 1].forEach(s => {
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, b.l + 0.2), treadMat);
      t.position.set(s * (b.w / 2 + 0.05), 0.25, 0);
      t.castShadow = true;
      tank.add(t);
    });

    const turretGroup = new THREE.Group();
    const tDef = def.turret;
    const turretMat = Toon.mat({color: def.turretColor});
    const turretMesh = new THREE.Mesh(new THREE.BoxGeometry(tDef.w, tDef.h, tDef.l), turretMat);
    turretMesh.position.y = tDef.h / 2;
    turretMesh.castShadow = true;
    turretGroup.add(turretMesh);
    try{ turretGroup.add(Tank.createOutlineMesh(turretMesh, null, false)); }catch(e){}
    try{ if(typeof Tank !== 'undefined') Tank.prototype._addCreaseLines.call(null, turretMesh); }catch(e){}

    const barrelMat = Toon.mat({color: 0x2a2a2e});
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(def.barrelR, def.barrelR, def.barrelLen, 10), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, tDef.h * 0.4, tDef.l / 2 + def.barrelLen / 2);
    turretGroup.add(barrel);

    turretGroup.position.y = b.h;
    tank.add(turretGroup);
    return { tank, turretGroup };
  }

  /* ------------------------------------------------------------------ *
   * FOG: THE TWO CUBES THE ARTIST BLOCKED OUT
   *
   * "!fog" is one mesh holding two boxes (48 vertices, 72 indices). Rather than
   * texturing that mesh in place — its faces are solid walls you would see the
   * edge of — the boxes are read out of it, split at the midpoint of the long
   * axis, and rebuilt as two slightly-opaque volumes with a drifting fog
   * texture on the inside only. Two identical volumes, one texture, animated
   * UVs: the haze moves and it costs two draw calls.
   * ------------------------------------------------------------------ */
  function _buildFogVolumes(scene, tex, out){
    const node = scene.getObjectByName(FOG_NODE);
    if(!node) return { count: 0, tex: null };

    node.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(node);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    /* Hide the solid block-out itself; the volumes below stand in for it. */
    node.visible = false;

    /* ONE volume, not two. The artist's block-out had two cubes, but rendering
       them as two BackSide boxes put two sets of back faces on the shared
       mid-plane: they z-fought every frame, which read as a flickering
       "plane" cutting through the haze whenever the camera orbited. One box
       has no seam, and the depth fog (ink pass) still provides the distance
       fade, so nothing is lost. */
    const fogTex = tex.fog.clone();
    fogTex.needsUpdate = true;
    fogTex.wrapS = fogTex.wrapT = THREE.RepeatWrapping;
    fogTex.repeat.set(3, 3);
    const mat = new THREE.MeshBasicMaterial({
      map: fogTex,
      color: 0xffd2ab,          /* the evening light inside the haze */
      transparent: true,
      opacity: 0.04,
      depthWrite: false,
      side: THREE.BackSide,     /* inside faces only: a wash, not a wall */
      blending: THREE.NormalBlending,
      toneMapped: false,
      fog: false
    });

    const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(center);
    mesh.renderOrder = 6;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    scene.add(mesh);
    out.push(geo, mat, fogTex);
    return { count: 1, tex: fogTex };
  }

  /* Ground mist: a few large, nearly-flat sheets of the same fog texture just
     above the floor. They do the volume work the two cubes cannot — haze that
     pools at ankle height and drifts. */
  function _buildGroundMist(scene, tex, focus, out){
    const made = [];
    const layers = [
      { y: 0.35, size: 46, opacity: 0.055, repeat: 3.2, speed: 0.006 },
      { y: 1.20, size: 54, opacity: 0.035, repeat: 2.4, speed: -0.004 },
      { y: 2.60, size: 60, opacity: 0.022, repeat: 1.8, speed: 0.003 }
    ];
    layers.forEach(l => {
      const t = tex.fog.clone();
      t.needsUpdate = true;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(l.repeat, l.repeat);
      const geo = new THREE.PlaneGeometry(l.size, l.size);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        map: t,
        color: 0xffc79b,
        transparent: true,
        opacity: l.opacity,
        depthWrite: false,
        /* DoubleSide so the sheet does not vanish (pop) when the camera
           orbits below it -- a one-sided plane disappears the moment it is
           seen from underneath, which reads as the mist flickering out. */
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(focus.x, focus.y + l.y, focus.z - 6);
      mesh.renderOrder = 5;
      scene.add(mesh);
      made.push({ tex: t, speed: l.speed });
      out.push(geo, mat, t);
    });
    return made;
  }

  /* Volumetric shafts: soft additive slabs aligned with the sun, so the light
     reads as coming through the hall rather than as a lamp above the tank. */
  function _buildShafts(scene, tex, focus, out){
    const group = new THREE.Group();
    const made = [];
    /* Six beams crossing the hall from the window side, hung BEHIND the tank so
       they light the back of the bay instead of washing over the hull. They run
       the sun's 11-degree descent: long, low, nearly horizontal, which is what
       evening light through a wall of windows actually looks like. */
    const count = 6;
    for(let i = 0; i < count; i++){
      const t = tex.shaft.clone();
      t.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({
        map: t,
        color: 0xffcf9c,
        transparent: true,
        opacity: 0.075 + i * 0.012,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false
      });
      const w = 2.4 + (i % 3) * 0.8;      /* thickness across the beam */
      const h = 26;                        /* length along the beam */
      const geo = new THREE.PlaneGeometry(w, h);
      const mesh = new THREE.Mesh(geo, mat);
      const depth = (i - (count - 1) / 2) * 4.6;
      /* Hung high enough that a 26-unit beam on an 11-degree slope stays above
         the floor for its whole length, and behind the tank so it lights the
         back of the bay. */
      mesh.position.set(
        focus.x,
        focus.y + 5.0 + (i % 2) * 1.9,
        focus.z - 6.0 + depth
      );
      mesh.renderOrder = 7;
      group.add(mesh);
      made.push({ mesh: mesh, mat: mat, base: mat.opacity, phase: i * 1.7 });
      out.push(geo, mat, t);
    }
    scene.add(group);
    return { group: group, made: made };
  }

  /* Point every shaft's long axis down the sunlight and its face at the camera.

     A shaft is a flat quad, so a fixed rotation makes it vanish edge-on from
     half the orbit. Billboarded about the light axis it is always seen face-on
     while still reading as a beam falling at the sun's angle — the standard
     cheap god-ray trick, and the reason the light stays visible while the
     player swings the camera around the tank. */
  function _aimShafts(shafts, cam){
    if(!shafts) return;
    const travel = new THREE.Vector3(-SUN_DIR.x, -SUN_DIR.y, -SUN_DIR.z).normalize();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const m = new THREE.Matrix4();
    for(const s of shafts.made){
      /* y = the light's own direction (fixed, so the beam never leaves the sun
         angle); z = whatever part of the view direction is perpendicular to it,
         which is the facing we want; x completes the frame. Orthogonalising the
         CAMERA direction (not the beam) is the whole trick. */
      fwd.copy(cam.position).sub(s.mesh.position).normalize();
      up.copy(travel);
      const fwdPerp = fwd.clone().addScaledVector(up, -fwd.dot(up));
      if(fwdPerp.lengthSq() < 1e-5) fwdPerp.set(0, 0, 1);
      fwdPerp.normalize();
      right.crossVectors(up, fwdPerp).normalize();
      m.makeBasis(right, up, fwdPerp);
      s.mesh.quaternion.setFromRotationMatrix(m);
    }
  }

  /* Floating dust, backlit. One Points object, 220 motes, drifting slowly —
     the cheapest way to make the air itself visible. */
  function _buildDust(scene, tex, focus, out){
    const N = 220;
    const pos = new Float32Array(N * 3);
    const phase = new Float32Array(N);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for(let i = 0; i < N; i++){
      pos[i * 3] = focus.x + (rnd() - 0.5) * 34;
      pos[i * 3 + 1] = focus.y + 0.4 + rnd() * 9;
      pos[i * 3 + 2] = focus.z + (rnd() - 0.5) * 40 - 4;
      phase[i] = rnd() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      map: tex.mote,
      color: 0xffe0bc,
      size: 0.13,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 8;
    scene.add(pts);
    out.push(geo, mat);
    return { pts: pts, pos: pos, phase: phase, base: pos.slice() };
  }

  /* A soft blob under the tank. Real shadows are on too, but this is what makes
     the hull read as touching the concrete from any camera angle. */
  function _buildContactShadow(scene, focus, radius, out){
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grd.addColorStop(0, 'rgba(0,0,0,0.72)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0.36)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace;
    const geo = new THREE.PlaneGeometry(radius * 2.6, radius * 2.6);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: t, transparent: true, depthWrite: false, opacity: 0.45,
      toneMapped: false, fog: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(focus.x, focus.y + 0.03, focus.z);
    mesh.renderOrder = 4;
    scene.add(mesh);
    out.push(geo, mat, t);
    return mesh;
  }

  /* ---------- public API ---------- */

  async function start(host, selectedTankId){
    if(!host || !window.THREE) return false;
    const hasTanks = typeof TANKS !== 'undefined' && TANKS !== null;
    const def = (hasTanks && TANKS[selectedTankId]) || (hasTanks && TANKS.coolbuddy);
    if(!def) return false;
    stop();

    const _ = {
      host: host, def: def, floorY: 0, tankGroup: null, turretGroup: null,
      scene: null, cam: null, renderer: null, rafId: 0,
      /* WARM START. Set by warmLoadingScreen() when this instance was built
         behind the loading bar, cleared by adopt() when the menu takes it over.
         See the block above the public API. */
      warm: false, onReady: null, adoptWait: 0,
      focus: new THREE.Vector3(0, 0, 0),
      target: new THREE.Vector3(0, 1.5, 0),
      yaw: CAM.yaw, pitch: CAM.pitch, dist: CAM.dist,
      tYaw: CAM.yaw, tPitch: CAM.pitch, tDist: CAM.dist,
      autoDrift: true,
      dragging: false, lastX: 0, lastY: 0, t: 0, ready: false, last: 0,
      disposed: [], mist: [], shafts: null, dust: null, fogTex: null,
      fogVolumes: 0, gltfScene: null, envRT: null, sun: null,
      fcMode: false, fc: null, fcTag: null, fcHandlers: null
    };
    _state = _;

    /* MEASURE THE HOST, NOT ITS clientWidth.

       The main menu is display:none until the login gate clears, and a hidden
       element reports clientWidth 0 — so the renderer was built at the 320x220
       fallback and then stretched over a 1280x720 panel by CSS, which is where
       the soft, low-resolution background came from. getBoundingClientRect
       answers 0 too while hidden, so the WINDOW is the fallback, and a
       ResizeObserver re-measures the moment the menu is actually laid out. */
    /* Reads _.host, not the `host` argument: a warm instance started in the
       loading screen is re-hosted into the menu later (see adopt), and every
       measurement after that has to follow the element it actually renders
       into or the picture stays at the loading screen's size. */
    const measure = () => {
      const h0 = _.host || host;
      const r = h0.getBoundingClientRect();
      const w = Math.round(r.width) || h0.clientWidth || window.innerWidth || 320;
      const h = Math.round(r.height) || h0.clientHeight || window.innerHeight || 220;
      return [w, h];
    };
    const W = measure()[0];
    const H = measure()[1];
    _.composer = null;
    _.bloom = null;
    _.ink = null;
    _.fogPass = null;
    /* ONE LOOK. THE CLASSIC ONE, WITH FOG.

       The two-mode switch is gone. It existed to compare a cold "atmospheric"
       rig against classic, and the verdict was that classic's evening light is
       the one worth keeping -- so the rig is classic's and there is nothing
       left to switch between. What was worth taking from the experiment stays:
       the ink outlines and the depth fog, and the fog is now part of the hall
       rather than an option on top of it.

       `gfxMode` is kept as a constant because a dozen places ask it whether to
       take the old classic branch (no SSAO, low sun, props not casting). They
       all now get 'classic', which is exactly what "keep classic" means. */
    const gfxMode = 'classic';
    _.gfxMode = gfxMode;
    const scene = new THREE.Scene();
    _.scene = scene;

    const cam = new THREE.PerspectiveCamera(46, W / H, 0.1, 900);
    _.cam = cam;

    /* MOBILE / LOW-POWER RENDER BUDGET.

       The hangar is the most expensive thing in the game after a battle, and it
       runs on the main menu — where a phone has nothing else to do with its GPU
       and every millisecond shows up as a stuttering camera. Measured on a
       phone, the full rig (MSAA + 1.5x pixel ratio + a 2048 shadow map + bloom +
       ink + fog) is several times the cost of the battle it is a menu for.

       None of the cut options change what the garage LOOKS like at rest: the
       ink outlines and depth fog stay (they are the art direction), the painted
       light stays, and the tank still casts its shadow. What goes is the extra
       that a phone cannot see anyway at 6 inches: MSAA on a 1x buffer, the
       supersampled shadow map, and the bloom pass. */
    const LOW_POWER = (() => {
      try {
        if(document.body && document.body.classList.contains('is-mobile')) return true;
        if(window.matchMedia && window.matchMedia('(pointer: coarse)').matches &&
           !(window.matchMedia('(pointer: fine)').matches)) return true;
        return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
      } catch(e){ return false; }
    })();
    _.lowPower = LOW_POWER;
    const renderer = new THREE.WebGLRenderer({antialias: !LOW_POWER, powerPreference: 'high-performance'});
    renderer.setPixelRatio(LOW_POWER ? 1 : Math.min(devicePixelRatio || 1, 1.5));
    renderer.setSize(W, H);
    /* ACES rolls the sunset highlights off instead of clipping them; the
       exposure is lifted slightly because the hall's own materials are dark. */
    if(THREE.ACESFilmicToneMapping) renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = (gfxMode === 'atmospheric') ? 1.0 : 0.88;
    if(THREE.SRGBColorSpace && 'outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    /* PCFShadowMap, not PCFSoftShadowMap: three r185 DEPRECATED the soft type
       and substitutes PCF, logging a warning every boot. The soft look is
       bought here with a 2048 map, a wide shadow box and a small bias instead. */
    renderer.shadowMap.type = THREE.PCFShadowMap;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);
    _.renderer = renderer;

    /* A GARAGE WHOSE 3D TURNS BLACK HAS USUALLY LOST ITS GL CONTEXT.

       The hangar is the heaviest thing in the menus (a 4 MB GLB, a PMREM bake,
       fog volumes, bloom and an ink pass), and mobile GPUs hand a context back
       when the tab is backgrounded, when another tab needs one, or when memory
       runs low. Nothing here listened for that, so the canvas simply stayed
       black while the DOM kept working — which reads exactly as "all the 3D went
       black, only the glowing bits kept their colour".

       preventDefault() is what lets the browser ever restore it; three rebuilds
       its own GL state on the restored event. The loop skips the draw while the
       context is gone (drawing into a dead one is what logs the errors), and if
       it has not come back in a few seconds the player is told with the small
       overlay rather than being left looking at a black hangar. */
    try {
      renderer.domElement.addEventListener('webglcontextlost', (e) => {
        try { e.preventDefault(); } catch(err){}
        /* stop() LOSES THIS CONTEXT ON PURPOSE. Surrendering it is the whole
           point of the teardown (the browser only keeps ~16 live contexts and
           the oldest one it evicts would be the game's own), so this event is
           expected there and must never be reported as a failure. */
        if(_.stopping || _state !== _) return;
        _.glLost = true;
        if(_.glLostTimer) clearTimeout(_.glLostTimer);
        _.glLostTimer = setTimeout(() => {
          if(_.glLost && window.CrashGuard) CrashGuard.show('The 3D view stopped responding. Reload if it does not come back.');
        }, 3000);
      }, false);
      renderer.domElement.addEventListener('webglcontextrestored', () => {
        _.glLost = false;
        if(_.glLostTimer){ clearTimeout(_.glLostTimer); _.glLostTimer = 0; }
        if(window.CrashGuard) CrashGuard.hide();
      }, false);
    } catch(e){}

    /* NO CONTROLS OVER THE HANGAR.

       There used to be a fog-distance slider bottom-right. The fog is fixed now
       (53 m, white), so the panel is gone entirely rather than left holding a
       single dead control: the hall is the picture, and nothing floats over it
       competing with the tank. */
    _ownPosition(host);
    const tex = _makeTextures();

    /* Composer, if the bloom addons arrive. Never awaited: the first frames draw
       directly, and the moment the passes are ready they take over. */
    /* THE WHOLE CHAIN, INCLUDING THE INK.

       The garage is where the outlines matter most -- it is the only screen
       the player stares at without a battle going on -- and it is also the one
       scene that already had a composer, so the ink pass costs one more
       full-screen draw on top of SSAO and bloom rather than a second render of
       the hall.

       InkOutline.create() owns the render targets, the depth texture and the
       ping-pong fix (see its header); this block only says which passes go
       before the ink and how strong the line is. */
    _loadPostFX().then(pp => {
      if(_state !== _ || !pp || pp.unavailable) return;
      try{
        const wh = measure();
        const w = wh[0], h = wh[1];
        const atmospheric = (gfxMode === 'atmospheric');
        const bloomStrength = atmospheric ? 0.25 : 0.24;
        const bloomRadius = atmospheric ? 0.4 : 0.55;
        const bloomThreshold = atmospheric ? 0.85 : 1.05;

        const ink = (window.InkOutline && window.InkOutline.create) ? window.InkOutline.create({
          renderer: renderer, scene: scene, camera: cam, width: w, height: h,
          postFX: pp,
          /* NO STENCIL IN THE HANGAR. Nothing here stamps the stencil (the x-ray
             that needs it is a battle effect), and a depth-only target is the
             one Firefox can actually sample: with a combined depth-stencil
             texture it renders cleanly and reads 0 from the depth tap, which
             silently costs the garage BOTH the ink outlines and the fog. */
          stencil: false,
          extras: (p) => {
            const out = [];
            if(atmospheric && p.SSAOPass){
              const ssao = new p.SSAOPass(scene, cam, w, h);
              ssao.kernelRadius = 8;
              ssao.minDistance = 0.001;
              ssao.maxDistance = 0.1;
              out.push(ssao);
              _.ssao = ssao;
            }
            /* BLOOM IS THE FIRST THING A PHONE CAN LIVE WITHOUT. It is two
               extra full-screen blurs at half and quarter resolution, run every
               frame of the main menu, for a soft glow around the sun and the
               lamps. The ink pass and the fog (the ones you actually notice)
               are untouched — skipping bloom here just leaves them as the only
               post passes on low-power hardware. */
            if(!_.lowPower){
              const bloom = new p.UnrealBloomPass(new THREE.Vector2(w, h), bloomStrength, bloomRadius, bloomThreshold);
              out.push(bloom);
              _.bloom = bloom;
            }
            return out;
          },
          outline: {
            /* Thin in the garage. The camera is 4-6 units from a tank that fills
               a third of the screen, so the same 1.2px line that reads as ink
               on a 40-unit battlefield reads as a marker pen here. */
            thickness: atmospheric ? 1.2 : 1.3,
            /* Relative (see ink-outline.js): 2.2% depth change across a pixel.
               Tight enough to draw panel seams and the turret/hull crease, wide
               enough that the fog volumes and the painted floor do not fizz. */
            threshold: 0.022,
            opacity: atmospheric ? 0.95 : 0.92,
            color: 0x0a0a0c,
            /* DENSE DEPTH FOG. It lives in the ink pass so nothing samples
               scene depth off-screen (see ink-outline.js for the feedback loop
               that taught us that), and it is always on: the fog is not a mode
               any more, it is the hall. */
            fog: {
              color: FOG_COLOR,
              distance: FOG_DISTANCE,
              strength: 0.85,
              /* The far wall of the hall and the city beyond it are ~180 units
                 out; capping the sky keeps the sunset visible through the
                 haze instead of flattening the window into a brown rectangle. */
              skyCap: 0.30
            }
          }
        }) : null;

        if(ink){
          _.ink = ink;
          _.composer = ink.composer;
          /* The same handle under the name the rest of the garage knows it by.
             There is no fog slider any more: the pass carries the fixed fog
             configured above, and nothing but a resize touches it. */
          _.fogPass = ink;
        } else {
          /* No InkOutline (old cached page) -- build the post chain the way it
             was, so the garage still gets its bloom and SSAO. */
          const composer = new pp.EffectComposer(renderer);
          composer.setSize(w, h);
          composer.addPass(new pp.RenderPass(scene, cam));
          if(atmospheric && pp.SSAOPass){
            const ssao = new pp.SSAOPass(scene, cam, w, h);
            ssao.kernelRadius = 8;
            ssao.minDistance = 0.001;
            ssao.maxDistance = 0.1;
            composer.addPass(ssao);
            _.ssao = ssao;
          }
          const bloom = new pp.UnrealBloomPass(new THREE.Vector2(w, h), bloomStrength, bloomRadius, bloomThreshold);
          composer.addPass(bloom);
          composer.addPass(new pp.OutputPass());
          _.composer = composer;
          _.bloom = bloom;
        }
      }catch(e){ console.warn('Garage: post-processing setup failed', e); }
    });

    /* --- sky + atmosphere --- */
    const sky = _buildSky();
    scene.add(sky);
    _.disposed.push(sky.geometry, sky.material);
    /* ==========================================================================
       EVENING LIGHT, ONE RIG FOR BOTH MODES.

       The first pass at "atmospheric" replaced this rig with a cold, high-
       contrast one, and the result was the complaint that is now fixed: it read
       as DULL next to classic. Classic was never the problem. Its warm low sun,
       warm sky bounce and cool blue fill are what an evening hangar actually
       looks like, and they are the base everything else is built on now.

       So the light rig below is classic's, identical in both modes, and the two
       modes differ only in what is ADDED on top:

         classic      light haze, no SSAO, ink outlines
         atmospheric  SSAO contact shadows + DENSE distance fog (player-set) +
                      the same ink outlines, thicker

       That also means switching modes can no longer change how the tank is lit,
       only how the air around it reads -- which is the difference the toggle is
       there to show.
       ========================================================================== */
    scene.background = new THREE.Color(FOG_SKY_COLOR);
    /* ONE FOG, IN ONE PLACE: the depth pass.

       It used to be material fog PLUS the pass, and the two stacked: a surface
       at 40 units got a third from FogExp2 and half again from the pass, so the
       whole hangar read as one brown wash no matter how bright the lights were.
       Leaving scene.fog null also means the player's slider has exactly one
       meaning, and that the fog closes in with distance instead of veiling the
       whole room evenly. */
    scene.fog = null;

    /* --- lights ---
       NOTE: index.html multiplies Ambient/Hemisphere/Directional intensity by
       PI for r155+ physical lighting, so these numbers are ~3.14x the shader
       value. They are tuned against the rendered frames, not the numbers. */
    const sunDir = new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z).normalize();
    const hemi = new THREE.HemisphereLight(0xffc79b, 0x2a2f3d, 0.30);
    scene.add(hemi);
    const amb = new THREE.AmbientLight(0x53627f, 0.12);
    scene.add(amb);
    /* The sun is the evening one in both modes: low, warm, and long-shadowed.
       It is also the only shadow caster -- the fill does not cast, or the hull
       would wear two sets of shadows and read as dirty rather than lit. */
    const sun = new THREE.DirectionalLight(0xff9b52, 1.70);
    sun.castShadow = true;
    /* Half the map on a phone: the shadow is a soft contact under the hull at
       this camera distance, and 1024 is indistinguishable from 2048 there. */
    sun.shadow.mapSize.set(_.lowPower ? 1024 : 2048, _.lowPower ? 1024 : 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 170;
    sun.shadow.camera.left = -26;
    sun.shadow.camera.right = 26;
    sun.shadow.camera.top = 26;
    sun.shadow.camera.bottom = -26;
    sun.shadow.bias = -0.0007;
    sun.shadow.normalBias = 0.05;
    scene.add(sun);
    scene.add(sun.target);
    _.sun = sun;
    /* Cool sky bounce from the open end of the hall: the blue in the shadows
       that makes the orange sun look like sunlight instead of a filter. */
    const fill = new THREE.DirectionalLight(0x7d9be0, 0.30);
    fill.position.set(sunDir.x * -40, 18, sunDir.z * -40);
    scene.add(fill);
    _.fill = fill;
    _.hemi = hemi;
    _.amb = amb;

    /* Tank (built now; positioned once the floor height is known) */
    const built = await _buildTank(def);
    _.tankGroup = built.tank;
    _.turretGroup = built.turretGroup;
    scene.add(built.tank);

    /* THE HANGAR SHOWS THE TANK THE PLAYER ACTUALLY OWNS.

       This view is built from the raw model (`_buildTank`), not from the Tank
       class, so it never ran the cosmetic passes: a tank sprayed, styled or
       painted in the tank menu arrived here as bare steel, and the garage was
       the one screen where the player could not see what they had bought.

       Same order as the battle (see Tank: style, then paint, then sprays) for
       the same reason — a paint covers a part of the surface the style just
       covered, and the sprays are decals that sit on top of both.

       The paint pass needs to know which meshes are the turret. This view only
       has a separate turret group for the box fallback; for a GLB it returns
       the model itself, so passing that would paint every mesh as "turret".
       A real turret reference or none — never the whole hull under that name. */
    try {
      const tankLike = {
        root: built.tank,
        def: def,
        isLocal: false,
        turretGroup: (built.turretGroup && built.turretGroup !== built.tank) ? built.turretGroup : null,
      };
      let styleId = null;
      try {
        if(window.TankStyles && TankStyles.equippedForTank) styleId = TankStyles.equippedForTank(def.id);
      } catch(e){}
      if(styleId && window.TankStyles && TankStyles.applyToModel){
        TankStyles.applyToModel(built.tank, styleId).catch(() => null);
      }
      if(window.TankPaints && TankPaints.apply) TankPaints.apply(tankLike);
      if(window.TankSprays && TankSprays.apply) TankSprays.apply(tankLike, { preview: true });
    } catch(e){ console.warn('garage cosmetics:', e); }

    /* Resize */
    const onResize = () => {
      const wh = measure();
      renderer.setSize(wh[0], wh[1]);
      if(_.ink) _.ink.setSize(wh[0], wh[1]);
      else if(_.composer) _.composer.setSize(wh[0], wh[1]);
      cam.aspect = wh[0] / wh[1];
      cam.updateProjectionMatrix();
      /* The fog pass works in drawing-buffer pixels and reprojects depth with
         the camera planes, so both have to follow a resize. */

    };
    window.addEventListener('resize', onResize);
    _.onResize = onResize;
    if(window.ResizeObserver){
      try{
        _.ro = new ResizeObserver(onResize);
        _.ro.observe(host);
      }catch(e){}
    }
    /* The menu may already have been laid out between measuring and the first
       frame (it is animated in), so settle it once more before the loop. */
    onResize();

    /* ---------------- INTERACTION ----------------
       World of Tanks hangar rules: drag orbits (no panning), the wheel zooms,
       the pitch stops under the horizon and around 34 degrees up, and everything
       is damped so a flick of the mouse glides instead of snapping. Pinch zooms
       on touch. */
    const pointers = new Map();
    let pinchStart = 0, pinchDist = 0;

    const onDown = e => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      _.dragging = true;
      _.autoDrift = false;           /* the player has taken the camera */
      _.lastX = e.clientX; _.lastY = e.clientY;
      (_.host || host).style.cursor = 'grabbing';
      if(pointers.size === 2){
        const pts = Array.from(pointers.values());
        pinchStart = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        pinchDist = _.tDist;
      }
    };
    const onMove = e => {
      if(!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if(pointers.size >= 2){
        const pts = Array.from(pointers.values());
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if(pinchStart > 8){
          _.tDist = Math.min(CAM.maxDist, Math.max(CAM.minDist, pinchDist * (pinchStart / Math.max(8, d))));
        }
        return;
      }
      if(!_.dragging) return;
      const dx = e.clientX - _.lastX, dy = e.clientY - _.lastY;
      _.lastX = e.clientX; _.lastY = e.clientY;
      if(_.fcMode && _.fc){
        _.fc.yaw -= dx * 0.005;
        _.fc.pitch = Math.min(1.5, Math.max(-1.5, _.fc.pitch + dy * 0.005));
        return;
      }
      _.tYaw -= dx * 0.0055;
      _.tPitch = Math.min(CAM.maxPitch, Math.max(CAM.minPitch, _.tPitch + dy * 0.0038));
    };
    const onUp = e => {
      pointers.delete(e.pointerId);
      if(!pointers.size){ _.dragging = false; (_.host || host).style.cursor = 'grab'; }
      pinchStart = 0;
    };
    const onWheel = e => {
      e.preventDefault();
      if(_.fcMode && _.fc){
        _.fc.speed = Math.min(60, Math.max(0.4, _.fc.speed * (e.deltaY > 0 ? 1.12 : 0.89)));
      }else{
        _.autoDrift = false;
        _.tDist = Math.min(CAM.maxDist, Math.max(CAM.minDist, _.tDist * (e.deltaY > 0 ? 1.10 : 0.91)));
      }
    };
    (_.host || host).addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    (_.host || host).addEventListener('wheel', onWheel, {passive: false});
    _.handlers = { onDown: onDown, onMove: onMove, onUp: onUp, onWheel: onWheel };

    // Load the garage; procedural hangar replaces it if the GLB can't load
    _load().then(gltfScene => {
      if(_state !== _) return;
      _.gltfScene = gltfScene;
      scene.add(gltfScene);

      const procedural = !!(gltfScene.userData && gltfScene.userData.procedural);
      if(procedural){
        _.focus.set(0, PROC_FLOOR_Y, 0);
        _.floorY = PROC_FLOOR_Y;
        _.tankGroup.rotation.y = Math.PI;   // face the camera
      }else{
        /* Hide the exported stand-in demo tank so only OUR tank is in the bay. */
        gltfScene.traverse(o => {
          if(o !== gltfScene && STANDIN.test(o.name || '')) o.visible = false;
        });

        /* THE COLLAPSED-SHEET ARTEFACT.

           The display pad is actually two stacked objects: the pale concrete
           disc ("Cylinder.001", 11.4 across) and a 12.6 x 14 metal-grid plate
           ("Cylinder") whose top sits ~0.1 ABOVE it. From any camera that is
           looking slightly down, the grid's crumpled silhouette reads as torn
           foil lying across the pad — the single ugliest thing in the scene.
           It is hidden only while it is that large plate, so a future export
           that reuses the name for a real prop keeps it. */
        gltfScene.traverse(o => {
          if(!o.isMesh || o.name !== 'Cylinder' || !o.parent || o.parent.name !== 'Scene') return;
          const b = new THREE.Box3().setFromObject(o);
          const s = b.getSize(new THREE.Vector3());
          if(s.x > 8 && s.z > 8) o.visible = false;
        });

        const anchor = gltfScene.getObjectByName(TANK_NODE);
        let anchorY = null;
        if(anchor){
          anchor.updateWorldMatrix(true, false);
          const p = anchor.getWorldPosition(new THREE.Vector3());
          _.focus.set(p.x, 0, p.z);
          anchorY = p.y;
        }else{
          _.focus.set(0, 0, 0);
        }
        _.floorY = _floorYAt(gltfScene, _.focus.x, _.focus.z, anchorY);
        _.focus.y = _.floorY;

        /* Every visible mesh receives the sun; the hall itself does not cast,
           or the roof would shadow the whole scene and the light would never
           reach the floor. */
        gltfScene.traverse(o => {
          if(!o.isMesh) return;
          o.receiveShadow = true;
          /* ATMOSPHERIC: props near the tank cast shadows so the hull has
             contact shadow and the pad reads as solid ground. The hall's shell
             (roof/walls, and anything far from the bay) still does not cast,
             because a casting roof would black out the entire interior. */
          if(gfxMode === 'atmospheric'){
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            const isVolumetric = mats.some(m => m && m.transparent && (m.opacity < 1))
              && /cone|shaft|volume|mist|fog|beam|light/i.test(o.name || '');
            if(!isVolumetric){
              const b = new THREE.Box3().setFromObject(o);
              const c = b.getCenter(new THREE.Vector3());
              const near = Math.hypot(c.x - _.focus.x, c.z - _.focus.z) < 14
                && b.min.y < _.floorY + 6;
              o.castShadow = near;
            }
          } else {
            o.castShadow = false;
          }

          /* The city backdrops are exported with a full-white emissive, which
             under bloom blows the sky out to flat white and swallows the sunset
             behind it. Held back to a glow, the backdrops read as a city in the
             distance instead of a lightbox. */
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach(m => {
            if(!m || !m.emissive) return;
            if(/city scene/i.test(m.name || '')){
              m.emissiveIntensity = 0.55;
              m.needsUpdate = true;
            }
          });
        });
      }

      _.tankGroup.position.set(_.focus.x, _.floorY, _.focus.z);

      /* The two fog cubes, the ground mist, the shafts, the dust and the
         contact shadow all hang off the tank's position, so they are built
         here — after the anchor is known, before the first frame. */
      if(!procedural){
        const fv = _buildFogVolumes(scene, tex, _.disposed);
        _.fogVolumes = fv.count;
        _.fogTex = fv.tex;
      }
      _.mist = _buildGroundMist(scene, tex, _.focus, _.disposed);
      _.shafts = _buildShafts(scene, tex, _.focus, _.disposed);
      _.dust = _buildDust(scene, tex, _.focus, _.disposed);
      _buildContactShadow(scene, _.focus, 2.3, _.disposed);

      /* Keep the sun (and its shadow box) on the tank wherever the hall puts
         it. Classic: 60 units out and low, so the shadows are long. Atmospheric:
         higher and raking, like light falling through the hangar windows. */
      if(gfxMode === 'atmospheric'){
        sun.position.set(
          _.focus.x + sunDir.x * 45,
          _.focus.y + 34,
          _.focus.z + sunDir.z * 45
        );
      } else {
        sun.position.set(
          _.focus.x + sunDir.x * 60,
          _.focus.y + sunDir.y * 60,
          _.focus.z + sunDir.z * 60
        );
      }
      sun.target.position.set(_.focus.x, _.focus.y + 1.5, _.focus.z);
      sun.target.updateMatrixWorld();

      /* Sky reflections for the metal: one PMREM bake of the sky dome. Without
         it every painted and brushed surface reads as flat matte under a
         sunset that is otherwise all around it. */
      try{
        if(THREE.PMREMGenerator){
          const pmrem = new THREE.PMREMGenerator(renderer);
          const envScene = new THREE.Scene();
          const envSky = _buildSky();
          envScene.add(envSky);
          const rt = pmrem.fromScene(envScene, 0.04);
          scene.environment = rt.texture;
          if('environmentIntensity' in scene) scene.environmentIntensity = 0.55;
          _.envRT = rt;
          pmrem.dispose();
          envSky.geometry.dispose();
          envSky.material.dispose();
        }
      }catch(e){ console.warn('Garage: environment bake skipped', e); }

      /* Camera starts in front-right of the tank, level with its hull. */
      _.target.set(_.focus.x, _.floorY + 1.55, _.focus.z);
      const hor = CAM.dist * Math.cos(CAM.pitch);
      cam.position.set(
        _.focus.x + Math.sin(CAM.yaw) * hor,
        _.floorY + 1.55 + CAM.dist * Math.sin(CAM.pitch),
        _.focus.z + Math.cos(CAM.yaw) * hor
      );
      cam.lookAt(_.target);

      /* Everything the hall is made of exists by now: the exported scene, our
         tank, the fog volumes, the shafts and the contact shadow. One pass over
         it is all the anisotropy needs -- it is a sampler property, not a
         per-frame one. */
      _sharpenTextures(scene, renderer);

      _.ready = true;
      const h = _.host || host;
      h.style.backgroundImage = 'none';
      h.classList.add('garage-active');
      /* The warm start fades its canvas in here, on the first frame that has a
         real hangar in it, rather than on a timer that guesses. */
      if(_.onReady){ const fn = _.onReady; _.onReady = null; try { fn(); } catch(e){} }
    }).catch(err => {
      if(_state !== _) return;
      console.warn('Garage load failed:', err);
      /* A failed WARM start must not fall back into the loading screen: the void
         preview behind a progress bar is worse than the still that is already
         there. The menu will start the preview normally when it arrives. */
      const wasWarm = _.warm;
      stop();
      window.Garage._failed = true;
      if(!wasWarm && typeof Menu !== 'undefined' && Menu && Menu._startMainPreviewLegacy) Menu._startMainPreviewLegacy(host);
    });

    const tmpV = new THREE.Vector3();

    /* FRAME PACING ON LOW-POWER HARDWARE. The hangar's motion is a slow camera
       drift and a drifting haze — at 60 fps it looks the same as at 30, and the
       phone spends half the electricity and half the heat getting there. Only
       the DRAW is skipped: `_.last` is left alone on a skipped frame so the
       animation still advances by the real elapsed time on the next draw. */
    const FRAME_MS = LOW_POWER ? 32 : 0;
    const loop = (now) => {
      _.rafId = requestAnimationFrame(loop);
      if(FRAME_MS && _.lastDrawAt && (now - _.lastDrawAt) < FRAME_MS) return;
      _.lastDrawAt = now;
      const dt = _.last ? Math.min(0.05, (now - _.last) / 1000) : 0.016;
      _.last = now;
      if(!_.ready) return;
      /* Context lost: nothing to draw into until three restores it. */
      if(_.glLost) return;
      /* NOT ON SCREEN, NOT RENDERING.

         A warm instance lives in the loading screen, which spends most of its
         life either behind the login gate (display:none) or already faded out.
         Drawing a whole hangar into it would be a permanent GPU tax for pixels
         nobody can see, so a warm loop parks itself until its host is both in
         the document and inside the viewport. adopt() clears the flag, after
         which the menu owns visibility exactly as it always did. */
      if(_.warm){
        const h = _.host;
        if(!h || h.offsetParent === null) return;
        const r = h.getBoundingClientRect();
        if(r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= innerHeight) return;
      }
      _.t += dt;
      const t = _.t;

      /* Drift the haze and the dust. */
      for(const m of _.mist){
        m.tex.offset.x = (t * m.speed) % 1;
        m.tex.offset.y = (t * m.speed * 0.6) % 1;
      }
      if(_.fogTex) _.fogTex.offset.y = (t * 0.004) % 1;
      /* Breathing shafts: a slow 4% swell makes the air feel alive without any
         of them visibly pulsing. */
      if(_.shafts) _.shafts.made.forEach(s => {
        s.mat.opacity = s.base * (0.92 + 0.08 * Math.sin(t * 0.6 + s.phase));
      });
      if(_.dust){
        const p = _.dust.pos, base = _.dust.base, ph = _.dust.phase;
        for(let i = 0; i < ph.length; i++){
          p[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.35 + ph[i]) * 0.55;
          p[i * 3] = base[i * 3] + Math.cos(t * 0.22 + ph[i]) * 0.7;
        }
        _.dust.pts.geometry.attributes.position.needsUpdate = true;
      }

      if(_.fcMode && _.fc){
        const f = _.fc;
        const fcy = Math.cos(f.pitch), fsy = Math.sin(f.pitch);
        const fcx = Math.cos(f.yaw), fsx = Math.sin(f.yaw);
        const fwd = tmpV.set(fsx * fcy, fsy, fcx * fcy);
        const right = new THREE.Vector3().crossVectors(fwd, _upVec).normalize();
        const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
        const sp = f.speed * dt;
        const k = f.keys;
        if(k.KeyW || k.ArrowUp) cam.position.addScaledVector(fwd, sp);
        if(k.KeyS || k.ArrowDown) cam.position.addScaledVector(fwd, -sp);
        if(k.KeyD || k.ArrowRight) cam.position.addScaledVector(right, sp);
        if(k.KeyA || k.ArrowLeft) cam.position.addScaledVector(right, -sp);
        if(k.Space) cam.position.addScaledVector(up, sp);
        if(k.ShiftLeft || k.ShiftRight || k.KeyC) cam.position.addScaledVector(up, -sp);
        cam.lookAt(cam.position.clone().add(fwd));
        if(_.ink) _.ink.render(); else if(_.composer) _.composer.render(); else renderer.render(scene, cam);
        return;
      }

      /* Ease towards where the player put the camera. 1 - exp(-k*dt) is the
         frame-rate independent form of "move a fixed fraction each frame". */
      const ease = 1 - Math.exp(-CAM.ease * dt);
      _.yaw += (_.tYaw - _.yaw) * ease;
      _.pitch += (_.tPitch - _.pitch) * ease;
      _.dist += (_.tDist - _.dist) * ease;

      /* A slow sway around the opening angle until the first interaction — a
         completely still hangar reads as a screenshot, but a one-way drift
         wanders off into a dull corner of the hall. Stops for good once the
         player grabs the camera or scrolls. */
      if(_.autoDrift && !_.dragging){
        _.tYaw = CAM.yaw + Math.sin(_.t * 0.13) * CAM.idleDrift;
      }

      const hor = _.dist * Math.cos(_.pitch);
      cam.position.set(
        _.target.x + Math.sin(_.yaw) * hor,
        _.target.y + _.dist * Math.sin(_.pitch),
        _.target.z + Math.cos(_.yaw) * hor
      );
      cam.lookAt(_.target);
      _aimShafts(_.shafts, cam);
      /* Through the ink handle, not the raw composer: that is what re-points the
         depth tap at the buffer RenderPass is about to fill every frame, and
         what runs the one-off depth readback that says whether this renderer
         will sample its depth at all (Firefox will not sample the depth-stencil
         attachment, which is why the hangar asks for depth-only). */
      if(_.ink) _.ink.render();
      else if(_.composer) _.composer.render();
      else renderer.render(scene, cam);
    };
    _.rafId = requestAnimationFrame(loop);
    return true;
  }

  /* Freecam: detach from the orbit and fly around (code "fc" from the menu).
     WASD/arrows move, drag looks, wheel changes speed, ESC exits. */
  function freecam(){
    const _ = _state;
    if(!_ || !_.ready) return false;
    if(_.fcMode){
      _.fcMode = false;
      if(_.fcHandlers){
        window.removeEventListener('keydown', _.fcHandlers.kd);
        window.removeEventListener('keyup', _.fcHandlers.ku);
        window.removeEventListener('keydown', _.fcHandlers.esc);
        _.fcHandlers = null;
      }
      _.fc = null;
      if(_.fcTag && _.fcTag.parentNode) _.fcTag.parentNode.removeChild(_.fcTag);
      _.fcTag = null;
      _.dragging = false;
      return false;
    }
    _.fcMode = true;
    _.fc = { yaw: _.yaw % (Math.PI * 2), pitch: _.pitch, speed: 4, keys: {} };
    const kd = e => { if(_.fc && _.fc.keys) _.fc.keys[e.code] = true; };
    const ku = e => { if(_.fc && _.fc.keys) _.fc.keys[e.code] = false; };
    const esc = e => { if(e.code === 'Escape' && _.fcMode) freecam(); };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('keydown', esc);
    _.fcHandlers = { kd: kd, ku: ku, esc: esc };
    const tag = document.createElement('div');
    tag.textContent = 'FREECAM — WASD/arrows move • drag look • wheel speed • SPACE up / SHIFT down • ESC exit';
    tag.style.cssText = 'position:absolute;left:10px;bottom:8px;z-index:5;font:11px monospace;color:#9fb3c8;background:rgba(0,0,0,.5);padding:3px 8px;border-radius:6px;pointer-events:none;';
    _.host.appendChild(tag);
    _.fcTag = tag;
    return true;
  }

  function stop(){
    const _ = _state;
    if(!_) return;
    _state = null;
    /* Read by the context-loss listener: the loss that follows is deliberate. */
    _.stopping = true;
    if(_.rafId) cancelAnimationFrame(_.rafId);
    if(_.glLostTimer){ clearTimeout(_.glLostTimer); _.glLostTimer = 0; }
    if(_.handlers){
      _.host.removeEventListener('pointerdown', _.handlers.onDown);
      window.removeEventListener('pointermove', _.handlers.onMove);
      window.removeEventListener('pointerup', _.handlers.onUp);
      window.removeEventListener('pointercancel', _.handlers.onUp);
      _.host.removeEventListener('wheel', _.handlers.onWheel);
    }
    if(_.fcHandlers){
      window.removeEventListener('keydown', _.fcHandlers.kd);
      window.removeEventListener('keyup', _.fcHandlers.ku);
      window.removeEventListener('keydown', _.fcHandlers.esc);
    }
    if(_.fcTag && _.fcTag.parentNode) _.fcTag.parentNode.removeChild(_.fcTag);
    if(_.onResize) window.removeEventListener('resize', _.onResize);
    /* A hand-over that is still waiting for the loading screen to fade has to
       be cancelled with the instance, or it would move a canvas that no longer
       belongs to anything. */
    if(_.adoptWait){ clearInterval(_.adoptWait); _.adoptWait = 0; }
    if(_.ro){ try { _.ro.disconnect(); } catch(e){} _.ro = null; }
    if(_.warm && _.host && _.host.id === LOADING_MOUNT_ID){
      /* Leave the loading screen looking exactly as it did before the warm
         start: its own still back, the live layer faded out. */
      _.host.style.opacity = '0';
    }
    /* Everything start() created (the textures are clones of the cached set, so
       they are safe to release) is dropped here. The parsed GLB stays cached
       for the next visit — only the per-visit props are released. */
    if(_.disposed){
      _.disposed.forEach(d => { try { if(d && d.dispose) d.dispose(); } catch(e){} });
      _.disposed = null;
    }
    if(_.envRT){
      try { _.envRT.dispose(); } catch(e){}
      _.envRT = null;
    }
    /* The ink chain owns two render targets and a depth texture. Left to the
       garbage collector they would keep VRAM until the context dies, and every
       menu visit builds a new one. */
    if(_.ink){
      try { _.ink.dispose(); } catch(e){}
      _.ink = null;
      _.composer = null;
    }
    if(_.renderer){
      /* Same leak class as the main-menu preview: dispose() does not surrender
         the WebGL context. Browsers cap live contexts (around 16) and, past the
         cap, force-lose the OLDEST one -- which is the main game, not the
         garage. Browsing in and out of the garage preview would therefore end
         up killing the game's own renderer. */
      try { _.renderer.dispose(); } catch(e){}
      try {
        const gl = _.renderer.getContext && _.renderer.getContext();
        const ext = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if(ext && ext.loseContext) ext.loseContext();
        else if(_.renderer.forceContextLoss) _.renderer.forceContextLoss();
      } catch(e){}
      _.renderer = null;
    }
    if(_.host){
      _.host.innerHTML = '';
      _.host.style.backgroundImage = '';
      _.host.classList.remove('garage-active');
    }
  }

  /* ============================================================================
     WARM START -- THE LIVE HANGAR BEHIND THE LOADING BAR

     Boot used to spend its whole loading screen in front of a still of the
     garage, and then, half a second after the bar hit 100%, build that same
     garage for real: a 4 MB GLB, a Draco decode, a PMREM bake and a shader
     compile, all of it paid again in front of the player at the exact moment
     they were supposed to be looking at the menu.

     So the garage is built DURING boot instead, into a layer inside
     #loading-screen, and the still stays visible underneath until the first
     frame with a real hangar in it. `Menu._startMainPreview` then ADOPTS that
     instance (adopt() below) rather than starting another, which is what makes
     the hand-over invisible: same canvas, same context, same camera, already
     warm.

     Order is not an accident. garage.js is listed before game.js, so the
     DOMContentLoaded handler registered at the bottom of this file runs before
     the boot sequence's own, and the GLB starts downloading while Rapier is
     still being imported instead of after everything else has finished.

     Dev builds only, and only while the garage preview itself is on -- exactly
     the same gate Menu applies, so production never pays for a feature it does
     not show.
     ========================================================================== */
  const LOADING_MOUNT_ID = 'loading-garage';

  /* A HOST ONLY NEEDS A POSITION IF IT DOES NOT HAVE ONE.

     This used to write `host.style.position = host.style.position ||
     'relative'` -- which, at the moment it runs, is always 'relative', because
     the inline style is empty even when the stylesheet says otherwise. On the
     main menu the host is authored as position:absolute/inset:0 (it is the
     full-bleed hangar behind the menu), so that write pulled it OUT of the
     overlay and into the menu's own flow, where its height became the
     renderer's pixel height. The menu panel then grew taller than the screen
     on every aspect ratio except the one it was authored at: on a landscape
     phone (a 1556x720 layout viewport) the panel measured 972 tall, and
     everything anchored to its bottom -- the PLAY row, the nav column, the
     version tag -- sat below the screen. It also meant a 16:9 desktop window
     got a 1200px panel inside a 1080px viewport. Only a genuinely unpositioned
     host (one inside a flow layout) is given 'relative'. */
  function _ownPosition(host){
    if(!host) return;
    try{ if(getComputedStyle(host).position !== 'static') return; }catch(e){}
    if(!host.style.position) host.style.position = 'relative';
  }

  function _isDevBuild(){
    return /\/dev(\/|$)/.test(location.pathname)
      || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
      || location.protocol === 'file:';
  }

  /* The live layer, created on demand so the markup does not have to carry a
     canvas-shaped hole it may never fill. It sits directly above the still and
     directly below the vignette, so the loading screen keeps its own look. */
  function _loadingMount(){
    const screen = document.getElementById('loading-screen');
    if(!screen) return null;
    let mount = document.getElementById(LOADING_MOUNT_ID);
    if(mount) return mount;
    mount = document.createElement('div');
    mount.id = LOADING_MOUNT_ID;
    mount.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;' +
      'opacity:0;transition:opacity 0.8s ease;pointer-events:none;';
    const bg = document.getElementById('loading-bg');
    if(bg && bg.nextSibling) screen.insertBefore(mount, bg.nextSibling);
    else screen.appendChild(mount);
    return mount;
  }

  /* Menu.settings is created when menu.js loads, i.e. before DOMContentLoaded,
     so the player's chosen tank is already known this early. */
  function _bootTankId(){
    try {
      if(typeof Menu !== 'undefined' && Menu && Menu.settings && Menu.settings.selectedTank){
        return Menu.settings.selectedTank;
      }
    } catch(e){}
    return 'coolbuddy';
  }

  async function warmLoadingScreen(){
    if(!_isDevBuild()) return false;
    try { if(localStorage.getItem('tankparty_garage_preview') === '0') return false; } catch(e){}
    if(_state) return true;              // already running, warm or not
    const mount = _loadingMount();
    if(!mount) return false;

    let ok = false;
    try { ok = await start(mount, _bootTankId()); }
    catch(e){ console.warn('Garage: warm start failed', e); return false; }
    const st = _state;
    if(!ok || !st) return false;

    st.warm = true;

    /* Fade the live layer in on the first REAL frame, never before: until the
       GLB, the tank and the composer are all in, the canvas is an unpainted
       black rectangle and the still is a much better thing to be looking at. */
    const reveal = () => {
      if(_state !== st) return;
      mount.style.opacity = '1';
    };
    if(st.ready) reveal(); else st.onReady = reveal;
    return true;
  }

  /* HAND THE WARM GARAGE TO THE MENU.

     Called by Menu._startMainPreview before it would start one. Moving the
     existing canvas keeps the camera, the fog distance and every uploaded
     texture, and costs one resize -- against a full rebuild. Returns false
     when there is nothing worth adopting (no warm instance, or a different
     tank), and the caller falls through to a normal start(). */
  function adopt(host, selectedTankId){
    const st = _state;
    if(!st || !st.warm || !host) return false;

    const hasTanks = typeof TANKS !== 'undefined' && TANKS !== null;
    const def = hasTanks && (TANKS[selectedTankId] || TANKS.coolbuddy);
    /* Different tank means different geometry and a different paint job; that
       is a rebuild, not a move. */
    if(def && def !== st.def) return false;

    const move = () => {
      const _ = _state;
      if(!_ || !_.warm) return false;
      const old = _.host;
      if(_.handlers && old){
        old.removeEventListener('pointerdown', _.handlers.onDown);
        old.removeEventListener('wheel', _.handlers.onWheel);
      }
      _.host = host;
      host.innerHTML = '';
      _ownPosition(host);
      if(_.renderer && _.renderer.domElement) host.appendChild(_.renderer.domElement);
      if(_.handlers){
        host.addEventListener('pointerdown', _.handlers.onDown);
        host.addEventListener('wheel', _.handlers.onWheel, {passive: false});
      }
      if(_.ro){ try { _.ro.disconnect(); _.ro.observe(host); } catch(e){} }
      if(old && old !== host){
        old.style.backgroundImage = '';
        old.classList.remove('garage-active');
        if(old.id === LOADING_MOUNT_ID) old.style.opacity = '0';
      }
      host.style.backgroundImage = 'none';
      host.classList.add('garage-active');
      _.warm = false;
      _.onReady = null;
      if(_.onResize) _.onResize();
      return true;
    };

    /* THE LOADING SCREEN KEEPS ITS GARAGE UNTIL IT IS GONE.

       Menu starts the preview as soon as the menu exists, and that happens
       behind the loading screen: clearing and re-hosting then would empty the
       loading screen for its last few frames and put the still back. Waiting
       for BootLoading to finish and returning true keeps the caller from
       building a second garage in the meantime. */
    const BL = window.BootLoading;
    if(BL && typeof BL.isUp === 'function' && BL.isUp()){
      if(!st.adoptWait){
        st.adoptWait = setInterval(() => {
          if(_state !== st){ clearInterval(st.adoptWait); st.adoptWait = 0; return; }
          const up = !!(window.BootLoading && window.BootLoading.isUp && window.BootLoading.isUp());
          if(up) return;
          clearInterval(st.adoptWait);
          st.adoptWait = 0;
          move();
        }, 120);
      }
      return true;
    }
    return move();
  }

  /* THE KICK-OFF.

     Registered at load time, which is before game.js has registered its own
     DOMContentLoaded handler, so this is the first thing that runs once the
     scripts exist -- see the block above for why that ordering is the whole
     point. Guarded because a page opened without the loading screen (a harness,
     the editor) has nothing to warm. */
  if(typeof document !== 'undefined'){
    document.addEventListener('DOMContentLoaded', () => {
      try { warmLoadingScreen(); } catch(e){ console.warn('Garage: warm start failed', e); }
    });
  }

  return {
    start: start, stop: stop, freecam: freecam,
    warmLoadingScreen: warmLoadingScreen, adopt: adopt,
    get ready(){ return !!_gltfScene || !!_procedural; },
    get active(){ return !!_state; },
    get warmActive(){ return !!(_state && _state.warm); },
    get state(){ return _state; },
    CAM: CAM
  };
})();
