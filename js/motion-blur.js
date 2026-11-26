/* ============================================================
   motion-blur.js — camera motion blur made from the picture itself.

   WHAT THIS DRAWS NOW, AND WHY IT CHANGED.

   The first version of this effect was a field of white speed lines: cheap,
   but it read as the SCREEN being blurred rather than the SCENE moving — a
   white haze over the whole view the moment the camera turned, with no
   relation to what was on screen.

   Real motion blur is made of the image. A camera swing drags the world across
   the lens, so the trail has to be the world: this module copies the rendered
   frame at reduced size and blends a few progressively weaker copies back over
   the live picture, offset along the direction the view is sliding and scaled
   slightly for forward motion. The scene visibly trails behind itself, the
   live frame underneath stays sharp, and when the camera is still there is
   nothing to draw and nothing is drawn.

   WHY AN OVERLAY AND NOT A POST-PROCESS PASS.

   A true accumulation pass means a second full-screen render target, a
   reprojection shader and a resolve, every frame, on top of the ink chain this
   game already runs — and the renderer here has two backends (WebGPU and
   WebGL) whose post paths do not share a line of code. Copying the finished
   canvas costs one half-resolution blit, works identically on both backends,
   and cannot change what the scene renders.

   IF THE FRAME CANNOT BE READ. The drawing buffer is deliberately not
   preserved (see the renderer's attributes — preserving it costs every frame
   of the game for the sake of this one effect). Some backends therefore hand
   back an empty canvas. The first captures are probed; if they come back blank
   the module falls back to the stylised speed lines instead of smearing
   transparent black over the screen.

   THE TWO SETTINGS THE PLAYER OWNS (Settings > Camera):

     Motion Blur   Off / Light / Medium / Strong — how much of the effect the
                   scene can produce; the frame's own motion is scaled by it.
     Trail Style   Short / Long / Smooth          — how far and how the picture
                   smears: a tight trail, a longer one, or many fine copies.

   The module is deliberately dumb: Game measures how fast the view is sliding
   and hands over the pixel offset; this file only knows how to draw that.
   ============================================================ */
(function () {
  'use strict';

  /* How much of the measured motion reaches the screen. Off is a hard zero so
     the canvas is never even cleared twice in a row. */
  var LEVEL = { off: 0, light: 0.42, medium: 0.70, strong: 1 };

  /* THE TRAIL STYLES.

     taps    how many copies of the frame are laid down (more = smoother)
     spread  how far the furthest copy is pushed, as a multiple of the measured
             screen-space slide
     alpha   total opacity the copies add up to; below 1 on purpose, so the
             live frame is always the sharpest thing on screen
     zoom    extra outward scale per copy, for the smear of driving forward
     ...     and the speed-line fallback's own numbers, kept so a backend that
             cannot give us its frame still gets an effect instead of nothing. */
  var STYLE = {
    thin:  { taps: 3, spread: 0.85, alpha: 0.50, zoom: 0.010,
             count: 150, minW: 1.0, maxW: 1.8, len: 0.34, lineAlpha: 0.62, inner: 0.34 },
    bold:  { taps: 4, spread: 1.15, alpha: 0.62, zoom: 0.016,
             count: 64,  minW: 3.0, maxW: 7.0, len: 0.26, lineAlpha: 0.55, inner: 0.40 },
    dense: { taps: 5, spread: 1.55, alpha: 0.72, zoom: 0.006,
             count: 260, minW: 0.8, maxW: 1.3, len: 0.46, lineAlpha: 0.34, inner: 0.28 }
  };

  var cv = null, ctx = null, w = 0, h = 0;
  var cap = null, capCtx = null, capW = 0, capH = 0;
  /* A 1x1 canvas that exists only to answer "is this backend giving us its
     frame?". It carries willReadFrequently, which the CAPTURE buffer must not:
     marking the buffer itself read-frequently moves it off the GPU, and the
     one full-frame blit per frame is the whole cost of the effect. */
  var probeCv = null, probeCtx = null;
  var srcCanvas = null;
  var smooth = 0;      /* eased intensity, so the effect fades instead of popping */
  var cleared = true;  /* has the canvas been cleared since it last drew? */
  /* 0 = this backend will not give us its frame, 1 = it will, -1 = not decided
     yet. Undecided keeps trying for a few frames: the very first capture can
     legitimately land before anything has been drawn. */
  var readable = -1, probeFrames = 0;

  function ensure() {
    if (cv && document.body.contains(cv)) return true;
    var hud = document.getElementById('hud');
    if (!hud) return false;
    cv = document.createElement('canvas');
    cv.id = 'motion-blur';
    cv.setAttribute('aria-hidden', 'true');
    /* FIRST CHILD, z-index 0, never negative.

       #hud does not create a stacking context (its computed z-index is auto),
       so a negative z-index here does not mean "behind my HUD siblings" — it
       means "behind the page", which put the whole effect under the 3D canvas
       where it was invisible. As the first child at z-index 0 it paints after
       #game-root (later in the document) and before every HUD widget that
       follows it, which is exactly the layer wanted.

       Nothing here may ever take a click. */
    cv.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;' +
      'pointer-events:none;z-index:0;';
    hud.insertBefore(cv, hud.firstChild);
    ctx = cv.getContext('2d', { alpha: true });

    /* THE CAPTURE BUFFER. Smaller than the screen by design: a motion-blurred
       frame has no detail to preserve, and every copy is blended anyway. This
       is what keeps the whole effect to one small blit plus a few soft draws. */
    cap = document.createElement('canvas');
    capCtx = cap.getContext('2d', { alpha: true });
    probeCv = document.createElement('canvas');
    probeCv.width = 1; probeCv.height = 1;
    probeCtx = probeCv.getContext('2d', { alpha: true, willReadFrequently: true });

    resize();
    window.addEventListener('resize', resize);
    return true;
  }

  function resize() {
    if (!cv || !ctx) return;
    w = cv.width = Math.max(1, Math.round(window.innerWidth));
    h = cv.height = Math.max(1, Math.round(window.innerHeight));
    var s = Math.min(0.5, 700 / Math.max(w, h));
    capW = Math.max(2, Math.round(w * s));
    capH = Math.max(2, Math.round(h * s));
    if (cap) { cap.width = capW; cap.height = capH; }
    if (capCtx) capCtx.clearRect(0, 0, capW, capH);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    cleared = true;
    readable = -1;
    probeFrames = 0;
  }

  /* The canvas the scene is drawn into. Game hands this over every frame; the
     guard makes the repeat call free. */
  function setSource(c) {
    if (c && c !== srcCanvas) { srcCanvas = c; readable = -1; probeFrames = 0; }
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  /* Copy this frame into the buffer. Returns false while the backend has not
     proved it will hand its frame back (or after it proves it will not). */
  function capture() {
    if (!capCtx || !srcCanvas) return false;
    try {
      capCtx.clearRect(0, 0, capW, capH);
      capCtx.drawImage(srcCanvas, 0, 0, capW, capH);
    } catch (e) {
      readable = 0;
      return false;
    }
    if (readable === 1) return true;
    if (readable === 0) return false;
    /* One pixel in the middle settles it: the 3D canvas is opaque, so a
       transparent centre means nothing was handed back. A few attempts first,
       because the opening frames of a match can legitimately be empty. */
    probeFrames++;
    var d = null;
    try {
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.drawImage(cap, 0, 0, 1, 1);
      d = probeCtx.getImageData(0, 0, 1, 1).data;
    } catch (e) { d = null; }
    if (d && d[3] > 0) { readable = 1; return true; }
    if (probeFrames >= 30) readable = 0;
    return false;
  }

  /* THE SMEAR. Copies of this frame, each further along the measured slide and
     a touch larger, laid down at decreasing opacity. */
  function drawSmear(strength, motion, cfg) {
    var n = cfg.taps;
    if (n < 2) return;
    var dx = clamp(motion.dx || 0, -180, 180) * cfg.spread;
    var dy = clamp(motion.dy || 0, -180, 180) * cfg.spread;
    var zoom = (motion.zoom || 0) * cfg.zoom;
    var per = (cfg.alpha * strength) / (n - 1);

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    for (var i = 1; i < n; i++) {
      var f = i / (n - 1);
      /* The nearest copy is the strongest: the picture fades out behind itself
         instead of stacking into an even haze. */
      ctx.globalAlpha = per * (1 - 0.35 * f);
      var s = 1 + zoom * f;
      /* Scale about the middle, then slide: the centre of the view stays put
         while the edges of the smear travel furthest. */
      ctx.setTransform(s, 0, 0, s,
        w * 0.5 - (w * s) * 0.5 + dx * f,
        h * 0.5 - (h * s) * 0.5 + dy * f);
      ctx.drawImage(cap, 0, 0, w, h);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* FALLBACK: the old speed lines, for a backend that will not hand back its
     frame. Kept exactly as it was so those players still get an effect. */
  function drawLines(strength, turnBias, cfg) {
    var n = Math.max(1, Math.round(cfg.count * (0.35 + 0.65 * strength)));
    var cx = w * 0.5, cy = h * 0.5;
    var reach = Math.max(w, h);
    var lenBase = reach * cfg.len * (0.45 + 0.55 * strength);
    var bias = clamp(turnBias || 0, 0, 1);

    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      if (bias > 0.02) {
        var side = Math.random() < 0.5 ? 0 : Math.PI;
        a = a * (1 - bias) + (side + (Math.random() - 0.5) * 0.85) * bias;
      }
      var dirX = Math.cos(a), dirY = Math.sin(a);
      var r0 = reach * cfg.inner * (0.75 + Math.random() * 0.55);
      var len = lenBase * (0.35 + Math.random() * 0.9);
      var x0 = cx + dirX * r0, y0 = cy + dirY * r0;
      var alpha = cfg.lineAlpha * strength * (0.35 + Math.random() * 0.75);
      ctx.strokeStyle = 'rgba(255,255,255,' + alpha.toFixed(3) + ')';
      ctx.lineWidth = cfg.minW + Math.random() * (cfg.maxW - cfg.minW);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + dirX * len, y0 + dirY * len);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function levelOf(name) {
    return (name in LEVEL) ? LEVEL[name] : 0;
  }

  function styleOf(name) {
    return STYLE[name] ? name : 'thin';
  }

  /* intensity  0..1  how much motion the view actually has, already scaled by
                    the player's Motion Blur level
     motion          { dx, dy, zoom, turnBias } — screen-space slide of the
                    world this frame, in pixels, plus the amount of it that is
                    rotation rather than forward travel
     dt              frame time, for the fade */
  function update(intensity, motion, styleName, dt) {
    intensity = clamp(intensity || 0, 0, 1);
    if (!ensure()) return;

    var k = 1 - Math.exp(-(dt > 0 ? dt : 0.016) * 14);
    smooth += (intensity - smooth) * k;
    if (smooth < 0.012) {
      smooth = 0;
      if (!cleared) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);
        cleared = true;
      }
      return;
    }

    var cfg = STYLE[styleOf(styleName)];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    cleared = false;

    if (capture()) drawSmear(smooth, motion || {}, cfg);
    else drawLines(smooth, (motion && motion.turnBias) || 0, cfg);
  }

  /* The camera changed mode or the match ended: drop the effect immediately
     rather than easing it away over a frame or two of dead air. */
  function stop() {
    smooth = 0;
    if (ctx && !cleared) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      cleared = true;
    }
  }

  window.MotionBlur = {
    update: update,
    stop: stop,
    refresh: resize,
    setSource: setSource,
    levelOf: levelOf,
    styleOf: styleOf
  };
})();
