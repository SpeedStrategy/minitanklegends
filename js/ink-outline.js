/* ============================================================================
   ink-outline.js — ANIME INK OUTLINES, DRAWN FROM THE CAMERA, NOT FROM GEOMETRY

   WHAT THIS REPLACES, AND WHY

   Every ink line in this game used to be an INVERTED HULL: the same mesh drawn
   a second time, back-faces only, inflated along its normals in black. It is a
   good trick and it is why the tanks read so well up close, but it has four
   costs that cannot be tuned away, only paid:

     1. A LINE PER MESH. A tank is ~10 hulls, so a tank is ~10 extra draw calls
        before any map geometry. MAP_OUTLINES_ENABLED sits at `false` in
        game.js for exactly this reason: 41 map hulls meant 41 more draws, and
        the map lost its ink to keep the frame budget.
     2. IT CANNOT OUTLINE A SILHOUETTE. The hull knows only about its own
        triangles. The edge between a tank and the wall behind it is not a
        triangle in any mesh, so it never gets a line.
     3. IT CANNOT OUTLINE A CREASE THE MODEL DID NOT AUTHOR. Two touching meshes
        are two hulls with a seam, not one shape with an edge.
     4. WIDTH IS A WORLD-SPACE NUMBER. The push happens before projection, so a
        "1 pixel" line is a different number of pixels at every zoom level and
        needs camera-distance compensation on every material, every frame.

   This module draws the lines from the DEPTH BUFFER instead: after the scene is
   rendered, one full-screen pass asks, per pixel, "does the surface next to me
   sit much nearer or farther than I do?" Where the answer changes, there is an
   edge — silhouette against background, tank against wall, prop against floor —
   and it is painted black. The mesh stack is not touched at all, so:

     * zero extra draw calls per object (the whole frame is ONE extra pass)
     * outlines appear on everything: tanks, GLB maps, props, the garage
     * the line width is in PIXELS and stays in pixels at every zoom level
     * nothing to rebuild when the camera moves, because nothing was baked

   HOW IT IS WIRED

   An EffectComposer renders the scene into a render target that carries a
   DepthTexture, then runs the ink ShaderPass over the colour buffer. The same
   handle can drive a scene that already has post effects (the garage's SSAO +
   bloom) by being handed those passes through `extras`.

   TWO DETAILS THAT ARE NOT OPTIONAL

   a) THE DEPTH TEXTURE MUST BE SHARED BETWEEN THE COMPOSER'S TWO BUFFERS.
      EffectComposer ping-pongs between renderTarget1 and renderTarget2, and it
      CLONES the target you give it — including its depth texture, which is then
      empty. On the frames where RenderPass happens to draw into the clone, the
      ink pass would sample a depth buffer that was never written and outline
      either everything or nothing. One depth texture, attached to both buffers,
      is the fix: only one of them is ever being drawn into at a time.

   b) THE THRESHOLD IS RELATIVE, NOT ABSOLUTE.
      The classic snippet compares the linear-depth difference against a fixed
      constant. Linear depth is normalised by the whole near..far range, so the
      same 0.002 means ~2 world units in a battle scene with far = 900 and
      ~0.002 units in a garage with far = 90 — the same shader is either blind
      or covered in noise depending on which scene it is in. Dividing the
      difference by the depth at that pixel makes the threshold unitless: it
      answers "how much does depth change, as a fraction of how far away this
      is", which is what the eye is judging anyway. Default 0.02 means 2%: flat
      surfaces pass, silhouettes and creases are caught, distance no longer
      needs a magic number per scene.

   This file is a plain script (no modules, no build step) like every other
   gameplay file here. It only reads window.THREE and window.InkOutline.
   ============================================================================ */
(function(){
  'use strict';
  if(typeof window === 'undefined') return;
  const root = window;

  /* ---------------------------------------------------------------------------
     THE SHADER.

     `tDepth` is a depth texture: red channel holds the non-linear window-space
     depth (as three and WebGL write it). perspectiveDepthToViewZ /
     viewZToOrthographicDepth come from <packing> and turn that into 0..1 linear
     depth, which is what the four-tap comparison below works in.
     --------------------------------------------------------------------------- */
  /* COLOURS FOR A POST-TONEMAP PASS.

     This pass runs AFTER OutputPass, so the pixels it reads are already
     tone-mapped and sRGB-encoded. `new THREE.Color(0xb5764c)` would convert
     that hex into linear working space (0.45, 0.18, 0.07) and mixing it into an
     sRGB image makes the fog come out grey instead of warm -- a real bug, and
     one that made dense fog look like a dirty window. Building the colour
     without the conversion keeps the authored value. */
  function setDisplayColor(color, hex){
    const THREE = root.THREE;
    if(color && color.setHex && THREE.LinearSRGBColorSpace) color.setHex(hex, THREE.LinearSRGBColorSpace);
    else if(color && color.setHex) color.setHex(hex);
    return color;
  }

  function displayColor(THREE, hex){
    const c = new THREE.Color();
    if(c.setHex && THREE.LinearSRGBColorSpace) c.setHex(hex, THREE.LinearSRGBColorSpace);
    else c.setHex(hex);
    return c;
  }

  function buildShader(){
    const THREE = root.THREE;
    return {
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        resolution: { value: new THREE.Vector2(1, 1) },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 900 },
        outlineColor: { value: displayColor(THREE, 0x000000) },
        outlineThickness: { value: 1.2 },
        depthThreshold: { value: 0.02 },
        opacity: { value: 1.0 },
        /* DENSE DISTANCE FOG, in the same pass as the ink.

           It used to be its own ShaderPass, and that is what produced a
           "Feedback loop formed between Framebuffer and active Texture" every
           frame: an EffectComposer ping-pongs its buffers, the scene depth
           lives on whichever buffer RenderPass last wrote, and any pass that
           SAMPLES that depth while drawing into a buffer that still has it
           attached is reading and writing the same texture — undefined in
           WebGL. The ink pass is the LAST pass, so it draws to the screen with
           the default depth buffer; sampling the scene depth there is legal.

           Fog goes in here for the same reason, and because fog should sit
           UNDER the ink lines: outlines are drawn on the fogged image, never
           faded away by it. fogStrength 0 disables it entirely. */
        fogColor: { value: displayColor(THREE, 0x000000) },
        fogDistance: { value: 1e6 },
        fogStrength: { value: 0.0 },
        fogSkyCap: { value: 0.34 }
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        #include <packing>
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 resolution;
        uniform float cameraNear;
        uniform float cameraFar;
        uniform vec3 outlineColor;
        uniform float outlineThickness;
        uniform float depthThreshold;
        uniform float opacity;
        uniform vec3 fogColor;
        uniform float fogDistance;
        uniform float fogStrength;
        uniform float fogSkyCap;
        varying vec2 vUv;

        float getLinearDepth(vec2 coord) {
          float fragCoordZ = texture2D(tDepth, coord).x;
          float viewZ = perspectiveDepthToViewZ(fragCoordZ, cameraNear, cameraFar);
          return viewZToOrthographicDepth(viewZ, cameraNear, cameraFar);
        }

        /* RECIPROCAL DISTANCE, NOT DISTANCE.

           The edge test below is a second difference, and the surface it must
           stay silent on is a PLANE. In linear depth a plane tilted away from
           the camera is not linear in screen space in a way that survives two
           taps -- the second difference of a perspective plane is small but not
           zero, and it grows with the tilt, which is the smudge that creeps in
           across the floor whenever the camera drops low.

           1/z IS affine in screen space for any plane, at any angle. Its second
           difference is therefore exactly zero on flat ground, on a wall, on a
           ramp -- and still spikes like a wall at a silhouette, because a
           discontinuity is a discontinuity. Same test, no grazing-angle noise. */
        float getInvDepth(vec2 coord) {
          float fragCoordZ = texture2D(tDepth, coord).x;
          float viewZ = perspectiveDepthToViewZ(fragCoordZ, cameraNear, cameraFar);
          return 1.0 / max(-viewZ, 0.05);
        }

        void main() {
          vec4 texel = texture2D(tDiffuse, vUv);
          vec2 texelSize = (1.0 / resolution) * outlineThickness;

          /* Fog first: the ink is drawn ON the atmosphere, not mixed into it. */
          if(fogStrength > 0.001){
            float rawCenter = texture2D(tDepth, vUv).x;
            float fogZ = perspectiveDepthToViewZ(rawCenter, cameraNear, cameraFar);
            float fogDist = max(0.0, -fogZ);

            /* A HOLD-OFF, THEN A RAMP.

               Exponential fog from zero distance sounds right and looks like
               mud: at the hangar camera the tank is ~13 units away, so an
               exp curve at a 45-unit setting already puts a third of the fog
               on the SUBJECT, and the thing the player came to look at is
               what gets hazed first. Fog is atmosphere, and atmosphere
               belongs BEHIND the subject.

               So nothing fogs until 40% of the player's distance, then a
               smoothstep takes over and is total at exactly that distance. The
               slider therefore means what it says: "I can see clearly to here,
               and past here the hall dissolves." */
            /* The floor on nearF is what keeps the SUBJECT out of the fog.
               The hangar camera orbits at 7-19 units, so a hold-off that is a
               plain fraction of a small setting starts fogging the tank the
               player came to look at -- which is how "dense fog" turns into
               "everything is brown". 24 units clears the tank at every zoom
               while still letting the far half of the hall dissolve. */
            float nearF = max(fogDistance * 0.55, 24.0);
            float fog = clamp((fogDist - nearF) / max(fogDistance - nearF, 0.001), 0.0, 1.0);
            fog = fog * fog * (3.0 - 2.0 * fog);
            /* Thickens with distance rather than arriving at a wall: the curve
               above is already smooth, this biases it so mid-range surfaces are
               visibly hazier than close ones, which is what reads as depth. */
            fog = pow(fog, 1.35);
            /* Sky pixels sit on the far plane: tint the sunset, never erase
               it. */
            if(rawCenter >= 0.99999) fog = min(fog, fogSkyCap);
            texel.rgb = mix(texel.rgb, fogColor, clamp(fog * fogStrength, 0.0, 1.0));
          }

          float invC = getInvDepth(vUv);
          float invU = getInvDepth(vUv + vec2(0.0, texelSize.y));
          float invD = getInvDepth(vUv - vec2(0.0, texelSize.y));
          float invL = getInvDepth(vUv - vec2(texelSize.x, 0.0));
          float invR = getInvDepth(vUv + vec2(texelSize.x, 0.0));

          /* CURVATURE, IN 1/z. Zero on any flat surface (see getInvDepth), so
             the floor never inks itself; large at a silhouette, where a nearer
             surface and a farther one meet inside two pixels. */
          float lapV = (invU - invC) + (invD - invC);
          float lapH = (invL - invC) + (invR - invC);
          float lap  = abs(lapV) + abs(lapH);

          /* Relative, not absolute: see note (b) in the header. The tiny floor
             keeps a pixel on the far plane from dividing by ~0. */
          float edge = lap / max(invC, 1e-4);

          /* A depth range that is a straight line into the screen (sky, a flat
             wall face) must never read as an edge just because it is far away.

             The band is deliberately narrow (threshold -> 1.45x threshold). A
             wide one turns every edge into a soft grey halo, which at a corner
             -- where three edges meet -- is a dark blob rather than a line. Ink
             wants a hard, even line; the width comes from the outlineThickness
             uniform (the tap offset), not from smearing the response. */
          float coverage = smoothstep(depthThreshold, depthThreshold * 1.45, edge) * opacity;
          gl_FragColor = vec4(mix(texel.rgb, outlineColor, coverage), texel.a);
        }
      `
    };
  }

  /* A render target whose depth is a texture, half-float colour so bloom and the
     garage's HDR sun keep their range before OutputPass tonemaps them.

     `wantStencil` is the CALLER's, not a capability test, because the two callers
     need opposite things and Firefox forces the choice:

       battle  x-ray stamps the player's own silhouette into the stencil, so the
               buffer has to carry DEPTH24_STENCIL8 (see the note below).
       garage  there is no x-ray in a hangar, so plain 24-bit depth is enough --
               and that is exactly what makes the outlines show up in Firefox.

     Firefox does not sample a combined depth-stencil attachment the way Chrome
     does: the FBO is accepted, the render is clean, and the texture reads 0
     everywhere -- no error, no warning, just a shader whose depth is a constant.
     Since both the ink edges and the distance fog are functions of that depth,
     the garage came up with NO outlines and NO fog in Firefox while Chrome, on
     the same files, had both. Depth-only is universally sampleable, so the
     garage asks for that. */
  function makeTarget(THREE, renderer, w, h, wantStencil, samples){
    /* STENCIL HAS TO SURVIVE THE ROUND TRIP.

       The battle's x-ray effect stamps the player's own visible silhouette into
       the STENCIL buffer and refuses to stripe it (see js/xray.js). Drawing the
       game into a render target without a stencil buffer would quietly turn
       that off: every hull under your own turret would come back striped, for
       as long as you had a tank.

       WebGL2 can carry depth and stencil in one texture (DEPTH24_STENCIL8), so
       the buffer keeps both while still being sampleable as depth. WebGL1
       cannot sample a combined depth-stencil texture, so it gets a depth-only
       texture and the stencil is lost -- which is why the ink chain is offered
       on WebGL2 first and simply falls back to direct drawing elsewhere. */
    const gl2 = !!(renderer && renderer.capabilities && renderer.capabilities.isWebGL2);
    const wantsStencil = !!wantStencil && gl2 && !!THREE.DepthStencilFormat && !!THREE.UnsignedInt248Type;
    /* Reported once per chain so a cross-browser report can say which path a
       machine actually took instead of guessing from the picture. */
    console.info('[ink] depth attachment: ' + (wantsStencil ? 'depth-stencil (x-ray keeps its stencil)' : 'depth-only'));
    const dt = new THREE.DepthTexture(w, h);
    if(wantsStencil){
      dt.format = THREE.DepthStencilFormat;
      dt.type = THREE.UnsignedInt248Type;
    } else {
      /* 24-bit depth, deliberately not UnsignedShortType: a battle camera sees
         from 0.1 to ~900 units, and 16-bit depth across that range steps about
         0.14 units at the far end -- inside the threshold of the ink test, which
         is how you get stippled outlines on distant hills. */
      dt.format = THREE.DepthFormat;
      dt.type = THREE.UnsignedIntType;
    }
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: wantsStencil,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthTexture: dt,
      /* Hardware MSAA on the post-processed target: WebGL2 only, and 4 only
         where the caller asks for nothing (the garage).

         MEASURED TWICE, AND THE FIRST ANSWER WAS WRONG. On a Radeon RX Vega M
         GH through ANGLE/D3D11, a 23-tank battle at 1.17 megapixels through
         this chain measured p50 33.1 ms at 4 samples, p50 33.1 ms at 2 samples
         and p50 16.7 ms at 0 samples — the same 16.7 ms the frame costs with
         the chain switched off entirely. The multisampled half-float buffer
         with a sampleable depth attachment is a slow driver path here, and
         four samples versus two costs the same because it is a fast-or-slow
         path decision rather than a per-sample price. An earlier reading
         claimed the opposite; it compared the two configurations under
         different loads, one of them CPU-bound, which is why the numbers now
         come from the same battle, back to back.

         The battle therefore asks for 0 and gets its smoothing from FXAA (that
         pass is already here, costs ~1 ms, and runs last so it smooths the ink
         lines with the geometry). The garage keeps the default 4: it has no
         frame budget to defend and MSAA is the better-looking answer there. */
      samples: (samples != null) ? samples : (gl2 ? 4 : 0)
    });
    return rt;
  }

  /* The addons live behind the page's import map ("three/addons/"), so they are
     loaded once, lazily, and shared by every caller. Never awaited by gameplay
     code: the frame that needs them draws the old way until they arrive. */
  let _addons = null;
  function loadAddons(){
    if(_addons) return _addons;
    _addons = Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/ShaderPass.js'),
      import('three/addons/postprocessing/OutputPass.js'),
      /* Optional: a failed FXAA import must cost the smoothing, never the ink,
         so it resolves to null instead of rejecting the whole Promise.all. */
      import('three/addons/shaders/FXAAShader.js').catch(() => null)
    ]).then(mods => ({
      EffectComposer: mods[0].EffectComposer,
      RenderPass: mods[1].RenderPass,
      ShaderPass: mods[2].ShaderPass,
      OutputPass: mods[3].OutputPass,
      FXAAShader: (mods[4] && mods[4].FXAAShader) || null
    })).catch(e => {
      console.warn('[ink] post-processing addons unavailable:', e);
      _addons = null;
      return null;
    });
    return _addons;
  }

  const DEFAULTS = {
    thickness: 1.2,
    threshold: 0.02,
    color: 0x000000,
    opacity: 1.0
  };

  /* ---------------------------------------------------------------------------
     create() — build the pipeline NOW, from addons the caller has already
     imported (the garage does: it needs UnrealBloomPass and SSAOPass as well).

       postFX   { EffectComposer, RenderPass, ShaderPass, OutputPass }
       extras   (postFX) => [pass, ...]   inserted between scene and ink
       outline  { thickness, threshold, color, opacity }
       drawToScreen  add an OutputPass after the ink (needed when colour comes
                     out of a HalfFloat target and the renderer tonemaps)
     --------------------------------------------------------------------------- */
  function create(opts){
    const THREE = root.THREE;
    const pp = opts && opts.postFX;
    if(!THREE || !pp || !pp.EffectComposer || !pp.RenderPass || !pp.ShaderPass) return null;
    const renderer = opts.renderer, scene = opts.scene, camera = opts.camera;
    if(!renderer || !scene || !camera) return null;
    /* EffectComposer drives a WebGLRenderer directly. The WebGPU renderer has
       no render-target API compatible with it, and passing one in would throw
       on the first frame of a match. */
    if(renderer.isWebGPURenderer) return null;

    const w = Math.max(1, Math.round(opts.width || 1));
    const h = Math.max(1, Math.round(opts.height || 1));
    const o = Object.assign({}, DEFAULTS, opts.outline || {});

    let rt, composer;
    try {
      /* Default is stencil ON: a caller that has an x-ray to protect asks for
         nothing and gets the battle's behaviour. The garage opts out (see
         makeTarget) so Firefox can sample its depth. */
      rt = makeTarget(THREE, renderer, w, h, opts.stencil !== false, opts.samples);
      composer = new pp.EffectComposer(renderer, rt);
      /* NOTE (a), CORRECTED.

         The first version of this shared ONE depth texture between the
         composer's two ping-pong buffers by assigning the same object to both.
         three keys its GL resources per texture and per target: the second
         target's setup then re-binds a texture the first target already owns,
         the buffers are rebuilt, and the texture the shader samples ends up
         EMPTY -- depth read as 0.0 everywhere, so no edge ever crossed the
         threshold and no fog ever appeared. It also produced a genuine
         "feedback loop between Framebuffer and active Texture" warning, because
         a pass was sampling a texture attached to the buffer it drew into.

         Each buffer now owns its own depth texture (the clone EffectComposer
         already makes), and render() below points the uniform at whatever
         buffer RenderPass is about to draw into this frame. RenderPass always
         renders into composer.readBuffer, so that value is known BEFORE the
         frame starts. */
      composer.setSize(w, h);
      composer.addPass(new pp.RenderPass(scene, camera));

      const shader = buildShader();
      const ink = new pp.ShaderPass(shader);
      ink.uniforms.tDepth.value = rt.depthTexture;
      ink.uniforms.cameraNear.value = camera.near;
      ink.uniforms.cameraFar.value = camera.far;
      ink.uniforms.outlineThickness.value = o.thickness;
      ink.uniforms.depthThreshold.value = o.threshold;
      if(o.fog){
        if(o.fog.color != null) setDisplayColor(ink.uniforms.fogColor.value, o.fog.color);
        if(o.fog.distance != null) ink.uniforms.fogDistance.value = o.fog.distance;
        ink.uniforms.fogStrength.value = (o.fog.strength == null) ? 0.9 : o.fog.strength;
        if(o.fog.skyCap != null) ink.uniforms.fogSkyCap.value = o.fog.skyCap;
      }
      if(ink.uniforms.outlineColor && ink.uniforms.outlineColor.value) setDisplayColor(ink.uniforms.outlineColor.value, o.color);
      if(ink.uniforms.opacity) ink.uniforms.opacity.value = o.opacity;

      if(typeof opts.extras === 'function'){
        const extra = opts.extras(pp) || [];
        for(const p of extra){
          if(!p || p === true) continue;
          /* A pass that samples the scene depth (the garage's fog) asks for it
             by declaring a tDepth uniform. The texture only exists here, so it
             is wired at insertion rather than by the caller. */
          if(p.uniforms && p.uniforms.tDepth) p.uniforms.tDepth.value = rt.depthTexture;
          composer.addPass(p);
        }
      }
      /* ORDER MATTERS: tonemap and colour-space conversion happen in
         OutputPass, and the ink must come AFTER it -- the ink mixes a fog colour
         into the picture, and that has to happen to the tonemapped image. */
      if(opts.drawToScreen !== false && pp.OutputPass) composer.addPass(new pp.OutputPass());
      /* The composer now ENDS IN A BUFFER, not on the screen: its last pass is
         OutputPass, whose result the ink has to sample. */
      composer.renderToScreen = false;

      /* ======================================================================
         THE INK AND FXAA RUN OUTSIDE THE COMPOSER, AND THAT IS THE POINT

         An ink pass that samples scene depth cannot be one of the composer's
         ping-pong passes. EffectComposer hands each pass a write buffer and a
         read buffer, and which of its two targets those are flips with every
         pass that swaps -- so a depth-sampling pass eventually draws into the
         very buffer whose depth texture it is reading. Chrome reports it
         ("Feedback loop formed between Framebuffer and active Texture"), the
         depth sample becomes illegal, and the ink plus the fog silently stop
         drawing. That was measured here, not guessed: one GL error per frame
         with the pass inside the composer, zero with it outside.

         So the composer produces the tonemapped picture in one of its buffers,
         and the last two steps are driven by hand:

           composer buffers  ->  ink (own target)  ->  FXAA (screen)

         The ink's target is OURS: no depth attachment, never sampled, never
         handed to the composer. Both textures it reads -- the composer's colour
         and the scene's depth -- belong to a framebuffer that is not the one
         being drawn into, so the feedback case simply cannot arise, whatever
         order the composer's internal swaps happen to take.

         FXAA is last so it smooths the WORLD AND THE LINES together: run it
         before the ink and the lines stay stair-stepped on top of a smoothed
         scene, which reads worse than either alone. MSAA is deliberately not
         used instead -- samples > 0 on the composer target breaks the
         DepthTexture the whole chain depends on.
         ====================================================================== */
      const inkRT = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false
      });
      let fxaa = null;
      if(opts.fxaa !== false && pp.FXAAShader && pp.ShaderPass){
        try{
          fxaa = new pp.ShaderPass(pp.FXAAShader);
          fxaa.material.uniforms.resolution.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
        }catch(e){
          console.warn('[ink] FXAA unavailable, drawing without it:', e);
          fxaa = null;
        }
      }

      const handle = {
        composer: composer,
        inkPass: ink,
        fxaaPass: fxaa,
        target: rt,
        /* The composite the ink draws into, handed out so the drawn frame can
           be read back and compared (the outline is verifiable by pixels, not
           only by eye). */
        inkTarget: inkRT,
        enabled: opts.enabled !== false,
        renderer: renderer,
        scene: scene,
        camera: camera,

        /** Draw this frame. Falls back to a plain draw whenever anything in the
            chain is off, so a caller can treat this as render(). */
        render(){
          if(!this.enabled){ renderer.render(scene, camera); return; }
          /* RenderPass draws into composer.readBuffer, so THAT is the buffer
             carrying this frame's depth -- read before the composer runs, while
             the roles are still known. */
          const depthBuf = composer.readBuffer;
          try {
            composer.render();                 // tonemapped picture, off-screen
            const src = composer.readBuffer;   // the composed image
            const dt = (depthBuf && depthBuf.depthTexture) || (src && src.depthTexture) || null;
            this._lastDepth = dt;

            if(this._probeArmed){
              /* ONE readback, on the first real frame. A depth tap that never
                 fills cannot be seen in a screenshot and does not throw: it
                 just draws no edges and no fog. Chrome and Firefox disagree
                 about which attachments they will sample, so the number is
                 printed once and can be asked for again at any time. */
              this._probeArmed = false;
              const v = this.probeDepth(dt);
              this._depthProbe = v;
              if(v === 0) console.warn('[ink] depth tap reads 0/255 -- outlines and fog cannot draw on this renderer');
              else console.info('[ink] depth tap ' + v + '/255');
            }

            if(dt) ink.uniforms.tDepth.value = dt;
            const withFXAA = !!(fxaa && fxaa.enabled);
            ink.renderToScreen = !withFXAA;
            /* ShaderPass takes (renderer, writeBuffer, readBuffer) and sets its
               own tDiffuse from readBuffer -- src, the composed image. When it
               is not the last step it draws into inkRT instead of the screen. */
            ink.render(renderer, withFXAA ? inkRT : null, src);
            if(withFXAA){
              fxaa.renderToScreen = true;
              fxaa.render(renderer, null, inkRT);
            }
          }
          catch(e){
            /* One bad frame must not cost the player the game: stop using the
               chain, say why once, and draw plainly from here on. */
            console.warn('[ink] post-processing failed, falling back:', e);
            this.enabled = false;
            renderer.render(scene, camera);
          }
        },

        /* Read one pixel of the depth tap back as 0..255. This is the cheapest
           way to tell "this GPU will not let me sample the depth attachment"
           apart from "the edge maths is wrong": the first answers 0, the
           second answers a plausible depth. Safe to call at any time; used
           automatically once per chain. */
        probeDepth(dtOverride){
          try{
            const dt = dtOverride || this._lastDepth || (composer.readBuffer && composer.readBuffer.depthTexture);
            if(!dt) return -1;
            const probeRT = new THREE.WebGLRenderTarget(1, 1);
            const probeMat = new THREE.ShaderMaterial({
              uniforms: { tProbe: { value: dt } },
              vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
              fragmentShader: 'uniform sampler2D tProbe; varying vec2 vUv;' +
                ' void main(){ float d = texture2D(tProbe, vUv).x; gl_FragColor = vec4(d, d, d, 1.0); }',
              depthTest: false, depthWrite: false
            });
            const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), probeMat);
            const probeScene = new THREE.Scene();
            probeScene.add(quad);
            const prev = renderer.getRenderTarget();
            renderer.setRenderTarget(probeRT);
            renderer.render(probeScene, new THREE.Camera());
            const px = new Uint8Array(4);
            renderer.readRenderTargetPixels(probeRT, 0, 0, 1, 1, px);
            renderer.setRenderTarget(prev);
            quad.geometry.dispose();
            probeMat.dispose();
            probeRT.dispose();
            return px[0];
          }catch(e){ console.warn('[ink] depth probe failed:', e); return -1; }
        },
        _probeArmed: true,
        _depthProbe: -1,
        _lastDepth: null,

        setSize(nw, nh){
          const W = Math.max(1, Math.round(nw)), H = Math.max(1, Math.round(nh));
          /* THE PIXEL RATIO IS PART OF THE SIZE.

             The battle renders through an adaptive scaler that raises and
             lowers renderer.setPixelRatio() during a match to hold the frame
             budget. That changes the drawing buffer WITHOUT firing a resize
             event, so a chain sized only on window resize would keep rendering
             into buffers of the old resolution and the frame would come out
             soft or stretched -- exactly the kind of bug that gets blamed on
             the shader. Applying the ratio here and remembering it lets the
             caller detect the change cheaply every frame. */
          const dpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
          if(composer.setPixelRatio && composer._pixelRatio !== dpr) composer.setPixelRatio(dpr);
          composer.setSize(W, H);
          this._dpr = dpr;
          if(rt.depthTexture) rt.depthTexture.needsUpdate = true;
          /* The ink pass works in DEVICE pixels: tDiffuse is the composer's
             own buffer, which is sized in drawing-buffer pixels, not CSS ones.
             Handing it CSS pixels makes the line half as wide on a HiDPI
             screen and not at all on a 1x one. */
          const db = renderer.getDrawingBufferSize(new THREE.Vector2());
          /* The hand-driven stage between the composer and the screen has to be
             the same number of DEVICE pixels as the composer's own buffers, or
             the ink and the FXAA pass would resample at the wrong scale. */
          inkRT.setSize(Math.max(1, Math.round(db.x)), Math.max(1, Math.round(db.y)));
          ink.uniforms.resolution.value.set(db.x, db.y);
          ink.uniforms.cameraNear.value = camera.near;
          ink.uniforms.cameraFar.value = camera.far;
          /* FXAA's uniform is the RECIPROCAL of the drawing-buffer size, in the
             same device pixels the ink uses. Handing it CSS pixels makes the
             blur radius wrong on every HiDPI screen. */
          if(fxaa && fxaa.material && fxaa.material.uniforms && fxaa.material.uniforms.resolution){
            fxaa.material.uniforms.resolution.value.set(1 / Math.max(1, db.x), 1 / Math.max(1, db.y));
          }
        },

        /* Toggle the smoothing without rebuilding the chain. */
        setFXAA(on){
          if(!fxaa) return false;
          fxaa.enabled = !!on;
          return true;
        },

        setEnabled(v){ this.enabled = !!v; if(!v) renderer.render(scene, camera); },
        isEnabled(){ return this.enabled; },

        setOutline(patch){
          const u = ink.uniforms;
          if(!patch) return;
          if(patch.thickness != null) u.outlineThickness.value = patch.thickness;
          if(patch.threshold != null) u.depthThreshold.value = patch.threshold;
          if(patch.opacity != null && u.opacity) u.opacity.value = patch.opacity;
          if(patch.color != null && u.outlineColor && u.outlineColor.value) setDisplayColor(u.outlineColor.value, patch.color);
        },

        /* Live fog control. Dragging a slider must not rebuild the chain. */
        setFog(patch){
          const u = ink.uniforms;
          if(!patch) return;
          if(patch.distance != null) u.fogDistance.value = patch.distance;
          if(patch.strength != null) u.fogStrength.value = patch.strength;
          if(patch.color != null && u.fogColor && u.fogColor.value) setDisplayColor(u.fogColor.value, patch.color);
          if(patch.skyCap != null) u.fogSkyCap.value = patch.skyCap;
        },

        dispose(){
          try { composer.passes.length = 0; } catch(e){}
          try { inkRT.dispose(); } catch(e){}
          try { if(fxaa) fxaa.material.dispose(); } catch(e){}
          try { if(ink) ink.material.dispose(); } catch(e){}
          try { if(rt.depthTexture) rt.depthTexture.dispose(); } catch(e){}
          try { rt.dispose(); } catch(e){}
          try { if(composer.renderTarget1) composer.renderTarget1.dispose(); } catch(e){}
          try { if(composer.renderTarget2) composer.renderTarget2.dispose(); } catch(e){}
        }
      };
      handle.setSize(w, h);
      return handle;
    } catch(e){
      console.warn('[ink] setup failed:', e);
      try { if(rt) rt.dispose(); } catch(e2){}
      return null;
    }
  }

  /* ---------------------------------------------------------------------------
     attach() — load the core addons, then create(). For a scene that has no
     post-processing of its own (the battle renderer). Resolves to null on any
     failure; callers keep drawing the old way.
     --------------------------------------------------------------------------- */
  function attach(opts){
    return loadAddons().then(pp => {
      if(!pp) return null;
      return create(Object.assign({}, opts, { postFX: pp }));
    }).catch(e => {
      console.warn('[ink] attach failed:', e);
      return null;
    });
  }

  root.InkOutline = {
    create: create,
    attach: attach,
    shader: function(){ return buildShader(); },
    loadAddons: loadAddons,
    /** Kept for callers that want the same defaults the pipeline uses. */
    defaults: Object.assign({}, DEFAULTS)
  };
})();
