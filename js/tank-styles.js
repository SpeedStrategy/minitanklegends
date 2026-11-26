/* ============================================================
   tank-styles.js — tank STYLE skins (cosmetics tab → Style).

   A style is ONE seamless texture mapped over the tank's whole
   model (exactly what a "style" is in this game: one texture
   applied on the tank model): a camo, a desert pattern, stripes.

   Owns its own save key `tankparty_styles`:
     { owned: [styleId], equipped: { tankId: styleId } }

   A style can be worn on only one tank at a time (same rule the
   sprays use). Ownership is ALSO mirrored into the settings
   save (`ownedStyles`) the same way the sprays mirror theirs, so
   a settings round-trip never silently drops it.

   Battle: TankStyles.apply(tank) — called from tank.js once the
   model finished building.
   Preview: TankStyles.applyToModel(grp, styleId) — called from
   tank-menu.js after the preview tank is built.
   ============================================================ */

window.TankStyles = (function(){
'use strict';

var KEY = 'tankparty_styles';

/* ---- the catalog ------------------------------------------------------ */

/*  EVERY CAMO IS ONE ENTRY. Adding a paint is one line here plus the .webp in
    assets/styles (tools/convert-camos.js makes that file from any png/jpg/
    jfif): the tank menu, the store shelf and the art template all read this
    table, so nothing else has to be edited to ship a new style.

    `repeat` is how many times the texture tiles across the model's longest
    side. Busy, small-detail patterns (flora, the rose print) want MORE tiles so
    the motif stays readable; loud, large-shape patterns (arcade, kaleidoscope)
    want fewer so the shapes are not chopped into confetti by the model's UVs. */
var STYLE_DEFS = {
  woodland_camo: {
    id: 'woodland_camo',
    name: 'Woodland Camo',
    texture: 'assets/styles/woodland_camo.webp?v=3',
    price: 1200,
    currency: 'gold',
    desc: 'Olive-drab military woodland pattern.',
    repeat: 2.0,          /* texture tiles across the model's longest side */
    swatch: '#4a5334',
  },
  desert_camo: {
    id: 'desert_camo',
    name: 'Desert Storm',
    texture: 'assets/styles/desert_camo.webp?v=3',
    price: 1200,
    currency: 'gold',
    desc: 'Sandy desert pattern with brown blotches.',
    repeat: 2.0,
    swatch: '#bc9e6a',
  },
  tiger_stripes: {
    id: 'tiger_stripes',
    name: 'Tiger Stripes',
    texture: 'assets/styles/tiger_stripes.webp?v=3',
    price: 1800,
    currency: 'gold',
    desc: 'Loud orange paint job with black stripes.',
    repeat: 2.2,
    swatch: '#ce6c18',
  },
  flora: {
    id: 'flora',
    name: 'Flora',
    texture: 'assets/styles/flora.webp?v=1',
    price: 1500,
    currency: 'gold',
    desc: 'Dense purple blossoms and vines over dark steel.',
    repeat: 3.0,
    swatch: '#7b4a72',
  },
  fracture: {
    id: 'fracture',
    name: 'Fracture',
    texture: 'assets/styles/fracture.webp?v=1',
    price: 1600,
    currency: 'gold',
    desc: 'Shattered plate and frost cracks in cold grey.',
    repeat: 2.2,
    swatch: '#5b6168',
  },
  arcade: {
    id: 'arcade',
    name: 'Arcade',
    texture: 'assets/styles/arcade.webp?v=1',
    price: 2000,
    currency: 'gold',
    desc: 'Neon cabinet geometry in hot pink, cyan and lime.',
    repeat: 1.6,
    swatch: '#e0359a',
  },
  biohazard: {
    id: 'biohazard',
    name: 'Biohazard',
    texture: 'assets/styles/biohazard.webp?v=1',
    price: 2100,
    currency: 'gold',
    desc: 'Toxic green spills and warning swirls.',
    repeat: 2.4,
    swatch: '#2f6b2a',
  },
  nightshade: {
    id: 'nightshade',
    name: 'Nightshade',
    texture: 'assets/styles/nightshade.webp?v=1',
    price: 2200,
    currency: 'gold',
    desc: 'Black-on-olive shadows with buried faces.',
    repeat: 2.6,
    swatch: '#2b2f28',
  },
  haunt: {
    id: 'haunt',
    name: 'Haunt',
    texture: 'assets/styles/haunt.webp?v=1',
    price: 2300,
    currency: 'gold',
    desc: 'Rust-orange spooks grinning through the paint.',
    repeat: 2.6,
    swatch: '#8c4a1e',
  },
  black_roses: {
    id: 'black_roses',
    name: 'Black Roses',
    texture: 'assets/styles/black_roses.webp?v=1',
    price: 2400,
    currency: 'gold',
    desc: 'A midnight garden of blue and rose print.',
    repeat: 3.0,
    swatch: '#3a4a6a',
  },
  all_hallows: {
    id: 'all_hallows',
    name: 'All Hallows',
    texture: 'assets/styles/all_hallows.webp?v=1',
    price: 2500,
    currency: 'gold',
    desc: 'Jack-o-lanterns turning in dark green smoke.',
    repeat: 2.4,
    swatch: '#1f2a1a',
  },
  halloween2026: {
    id: 'halloween2026',
    name: 'Halloween 2026',
    texture: 'assets/styles/halloween2026.webp?v=1',
    price: 2600,
    currency: 'gold',
    desc: 'Carved pumpkin grins lit against pitch black.',
    repeat: 2.4,
    swatch: '#c86a10',
  },
  kaleidoscope: {
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    texture: 'assets/styles/kaleidoscope.webp?v=1',
    price: 2700,
    currency: 'gold',
    desc: 'Impossible birds and blooms, every colour at once.',
    repeat: 1.8,
    swatch: '#2f7fbf',
  },

  /* Born from a rendering bug: a tank half under a building, the x-ray pass
     striping it white while the occluder fade tore the picture. The texture is
     painted in code (glitchTextureUrl below) and jumps around while it is worn
     (startGlitchJitter), so it never needs a file. */
  glitch: {
    id: 'glitch',
    name: 'Glitch',
    texture: null,
    price: 2500,
    currency: 'gold',
    desc: 'A rendering bug, kept on purpose: white x-ray stripes and a torn signal.',
    repeat: 1.6,
    /* The models' own UV layouts chop the bands into blotches; projected
       straight onto each part they stay bands. */
    boxUv: true,
  },
};

/* ORDER IS THE SHELF ORDER: the two cheapest camos first so a new player sees
   something they can afford, then the specialist paints, then the seasonal
   pair, then the loudest ones, with Glitch last as the showpiece. */
var STYLE_LIST = [
  'woodland_camo',
  'desert_camo',
  'flora',
  'fracture',
  'tiger_stripes',
  'arcade',
  'biohazard',
  'nightshade',
  'haunt',
  'black_roses',
  'all_hallows',
  'halloween2026',
  'kaleidoscope',
  'glitch',
].filter(function(id){ return !!STYLE_DEFS[id]; });

/* Neon green with white diagonal x-ray bands, then a few horizontal slices
   shifted sideways and tinted -- the "torn signal" part. Fixed seed, so every
   tank (and the shop card) shows the same pattern. Tiles seamlessly: the bands
   run at 45 deg with a period that divides the canvas, and the slices wrap. */
function glitchTextureUrl(){
  try{
    var S = 256, c = document.createElement('canvas');
    c.width = S; c.height = S;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#3f9e26'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#2b7419';
    for(var y = 0; y < S; y += 8) g.fillRect(0, y, S, 2);
    /* Each band is a dark edge with a white core, the doubled-outline look
       the original glitch had. */
    for(var pass = 0; pass < 2; pass++){
      g.strokeStyle = pass ? '#ffffff' : '#0b0c0e';
      g.lineWidth = pass ? 8 : 14;
      for(var k = -S; k <= 2 * S; k += 32){
        g.beginPath(); g.moveTo(k, 0); g.lineTo(k - S, S); g.stroke();
      }
    }
    var seed = 7;
    function rnd(){ seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    var tints = ['rgba(0,0,0,0.55)', 'rgba(255,0,180,0.35)', 'rgba(0,255,255,0.35)', 'rgba(255,255,255,0.5)'];
    for(var i = 0; i < 9; i++){
      var sy = Math.floor(rnd() * S), sh = 3 + Math.floor(rnd() * 12), dx = Math.floor((rnd() - 0.5) * 90);
      var slice = g.getImageData(0, sy, S, Math.min(sh, S - sy));
      g.putImageData(slice, dx, sy);
      g.putImageData(slice, dx + (dx < 0 ? S : -S), sy);
      g.fillStyle = tints[i % tints.length];
      g.fillRect(0, sy, S, Math.min(sh, S - sy));
    }
    return c.toDataURL('image/png');
  }catch(e){ return ''; }
}
STYLE_DEFS.glitch.texture = glitchTextureUrl();

/* While a glitch texture exists it twitches: mostly still, then every so often
   a jump of the whole pattern for a frame or two, like a dropped signal. One
   shared texture, so every glitch tank twitches together. */
var _glitchTimer = null;
function startGlitchJitter(tex){
  if(_glitchTimer) return;
  _glitchTimer = setInterval(function(){
    if(Math.random() < 0.18){
      tex.offset.set(Math.random(), (Math.random() - 0.5) * 0.08);
    } else if(Math.random() < 0.5){
      tex.offset.set(0, 0);
    }
  }, 90);
}

/* ---- THE EFFECT STYLES ------------------------------------------------

   Radar, Blueprint, Hazard ... Halftone, Crosshatch and Fresnel started life as
   screen overlays and a scene-wide shader patch. They are STYLES, i.e. exactly
   what every camo above is: ONE texture poured over the tank model. Nothing
   here ever touches the camera, the menus or the rest of the scene -- wearing
   Halftone means the tank is printed in dots, not that the match is.

   None of them needs an image file: each painter below draws its texture on a
   256px canvas at load and the result is a data URL that goes through the very
   same path a .webp camo does -- getTexture, box-projected UVs, the ghost
   try-on, the one-tank-at-a-time equip rule, and the identical .style-art card
   (camo splat + ink line + brush chip) in the Style grid.

   `free: true` keeps them out of the store: ownsStyle() reports them owned. */

function bakeFx(size, draw){
  try{
    var c = document.createElement('canvas');
    c.width = size; c.height = size;
    draw(c.getContext('2d'), size);
    return c.toDataURL('image/png');
  }catch(e){ return ''; }
}

function seededRand(seed){
  return function(){ seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

/* A dot drawn at all nine wrapped positions tiles with no visible seam once
   the texture repeats across the model. */
function wrapDot(g, S, x, y, r){
  for(var ox = -1; ox <= 1; ox++) for(var oy = -1; oy <= 1; oy++){
    g.beginPath(); g.arc(x + ox * S, y + oy * S, r, 0, 6.2832); g.fill();
  }
}

var FX_DEFS = {
  fx_radar: {
    id: 'fx_radar', name: 'Radar', repeat: 1.8, swatch: '#39ff14',
    desc: 'Phosphor radar rings and a sweep, printed on dark steel.',
    paint: function(g, S){
      var c = S / 2, r;
      g.fillStyle = '#07130a'; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(57,255,20,0.30)'; g.lineWidth = 1;
      for(r = S / 8; r < c; r += S / 8){ g.beginPath(); g.arc(c, c, r, 0, 6.2832); g.stroke(); }
      g.strokeStyle = 'rgba(57,255,20,0.55)';
      g.beginPath(); g.moveTo(0, c); g.lineTo(S, c); g.moveTo(c, 0); g.lineTo(c, S); g.stroke();
      var gr = g.createRadialGradient(c, c, 0, c, c, c);
      gr.addColorStop(0, 'rgba(57,255,20,0.50)');
      gr.addColorStop(1, 'rgba(57,255,20,0)');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(c, c); g.arc(c, c, c, -1.2, 0.2); g.closePath(); g.fill();
      g.fillStyle = '#c8ffc0';
      wrapDot(g, S, S * 0.62, S * 0.34, 3);
      wrapDot(g, S, S * 0.30, S * 0.72, 2);
      wrapDot(g, S, S * 0.78, S * 0.68, 2.5);
    }
  },
  fx_blueprint: {
    id: 'fx_blueprint', name: 'Blueprint', repeat: 2.4, swatch: '#16233a',
    desc: 'Draughting grid and measure marks over navy paper.',
    paint: function(g, S){
      var i, step = S / 16;
      g.fillStyle = '#16233a'; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(120,180,255,0.18)'; g.lineWidth = 1;
      for(i = 0; i <= S; i += step){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.moveTo(0, i); g.lineTo(S, i); g.stroke(); }
      g.strokeStyle = 'rgba(120,180,255,0.42)';
      for(i = 0; i <= S; i += S / 4){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.moveTo(0, i); g.lineTo(S, i); g.stroke(); }
      g.strokeStyle = 'rgba(200,225,255,0.65)'; g.lineWidth = 1.5;
      g.strokeRect(S * 0.18, S * 0.28, S * 0.46, S * 0.32);
      g.beginPath(); g.moveTo(S * 0.18, S * 0.74); g.lineTo(S * 0.72, S * 0.74); g.stroke();
      g.fillStyle = 'rgba(200,225,255,0.55)';
      for(i = 0; i < 8; i++) g.fillRect(S * 0.18 + i * 8, S * 0.78, 3, 9);
    }
  },
  fx_hazard: {
    id: 'fx_hazard', name: 'Hazard', repeat: 2.2, swatch: '#f59e0b',
    desc: 'Diagonal amber warning tape, worn at the edges.',
    paint: function(g, S){
      var k, y;
      g.fillStyle = '#121212'; g.fillRect(0, 0, S, S);
      g.fillStyle = '#f59e0b';
      for(k = -S; k < S * 2; k += 32){
        g.beginPath();
        g.moveTo(k, 0); g.lineTo(k + 16, 0); g.lineTo(k + 16 - S, S); g.lineTo(k - S, S);
        g.closePath(); g.fill();
      }
      g.fillStyle = 'rgba(0,0,0,0.28)';
      for(y = 0; y < S; y += 8) g.fillRect(0, y, S, 1);
    }
  },
  fx_scanlines: {
    id: 'fx_scanlines', name: 'Scanlines', repeat: 3.0, swatch: '#0b0c0e',
    desc: 'CRT lines with a soft phosphor band.',
    paint: function(g, S){
      var y;
      g.fillStyle = '#0b0c0e'; g.fillRect(0, 0, S, S);
      g.fillStyle = 'rgba(255,255,255,0.10)';
      for(y = 0; y < S; y += 4) g.fillRect(0, y, S, 2);
      var lg = g.createLinearGradient(0, S * 0.3, 0, S * 0.7);
      lg.addColorStop(0, 'rgba(160,255,220,0)');
      lg.addColorStop(0.5, 'rgba(160,255,220,0.20)');
      lg.addColorStop(1, 'rgba(160,255,220,0)');
      g.fillStyle = lg; g.fillRect(0, 0, S, S);
    }
  },
  fx_glitch: {
    id: 'fx_glitch', name: 'Signal Glitch', repeat: 1.6, swatch: '#ff2f8e',
    desc: 'Torn neon signal bands over dark steel.',
    paint: function(g, S){
      var r = seededRand(23), i, j;
      var cols = ['rgba(255,47,142,0.60)', 'rgba(0,255,255,0.55)', 'rgba(255,255,255,0.65)', 'rgba(57,255,20,0.50)'];
      g.fillStyle = '#0d1016'; g.fillRect(0, 0, S, S);
      for(i = 0; i < 30; i++){
        var y = Math.floor(r() * S), h = 2 + Math.floor(r() * 10), dx = Math.round((r() - 0.5) * 48);
        g.fillStyle = cols[i % cols.length];
        g.fillRect(dx, y, S, h);
        g.fillRect(dx - S, y, S, h);
        g.fillRect(dx + S, y, S, h);
      }
      for(j = 0; j < 7; j++){
        var x = r() * S, w = 5 + r() * 14, yy = r() * S, hh = 24 + r() * 80;
        g.fillStyle = 'rgba(5,6,8,0.75)';
        g.fillRect(x, yy, w, hh);
        g.fillRect(x - S, yy, w, hh);
      }
    }
  },
  fx_embers: {
    id: 'fx_embers', name: 'Embers', repeat: 2.4, swatch: '#ff8a1f',
    desc: 'Charcoal with drifting orange sparks.',
    paint: function(g, S){
      var i, r = seededRand(41);
      g.fillStyle = '#120c08'; g.fillRect(0, 0, S, S);
      var gl = g.createRadialGradient(S * 0.5, S * 1.05, 0, S * 0.5, S * 1.05, S * 0.95);
      gl.addColorStop(0, 'rgba(255,138,31,0.55)');
      gl.addColorStop(1, 'rgba(255,138,31,0)');
      g.fillStyle = gl; g.fillRect(0, 0, S, S);
      for(i = 0; i < 70; i++){
        g.fillStyle = r() > 0.55 ? '#ffd48a' : '#ff8a1f';
        wrapDot(g, S, r() * S, r() * S, 0.8 + r() * 2.2);
      }
    }
  },
  fx_chamfer: {
    id: 'fx_chamfer', name: 'Chamfer', repeat: 2.0, swatch: '#ffd24a',
    desc: 'Angled armour plates with glowing chamfer corners.',
    paint: function(g, S){
      var px, py;
      g.fillStyle = '#1c2128'; g.fillRect(0, 0, S, S);
      for(px = 0; px < 2; px++) for(py = 0; py < 2; py++){
        var x = px * S / 2 + 4, y = py * S / 2 + 4, w = S / 2 - 8, h = S / 2 - 8;
        g.fillStyle = ((px + py) % 2) ? '#2b323c' : '#252b34';
        g.fillRect(x, y, w, h);
        g.strokeStyle = '#0e1116'; g.lineWidth = 4; g.strokeRect(x, y, w, h);
      }
      g.strokeStyle = '#ffd24a'; g.lineWidth = 4;
      [[S * 0.5, 0], [S, S * 0.5], [S * 0.5, S], [0, S * 0.5]].forEach(function(p){
        g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[0] + 22, p[1] + 22); g.stroke();
      });
    }
  },
  fx_telemetry: {
    id: 'fx_telemetry', name: 'Telemetry', repeat: 2.0, swatch: '#9fe7c8',
    desc: 'Instrument readouts printed in green ink.',
    paint: function(g, S){
      var i, b;
      g.fillStyle = '#06110c'; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(57,255,20,0.10)'; g.lineWidth = 1;
      for(i = 0; i < S; i += 16){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.moveTo(0, i); g.lineTo(S, i); g.stroke(); }
      g.fillStyle = 'rgba(159,231,200,0.60)';
      g.font = 'bold 9px monospace';
      ['LAT 52.229 N', 'LON 021.011 E', 'PKT 1420 / OK', 'SYS NOMINAL', 'GRID C-07/03', 'UPLINK STABLE'].forEach(function(t, k){
        g.fillText(t, 10, 22 + k * 14);
      });
      g.fillStyle = 'rgba(159,231,200,0.45)';
      for(b = 0; b < 12; b++) g.fillRect(10 + b * 9, S - 18 - (6 + (b * 7) % 22), 5, 6 + (b * 7) % 22);
      g.strokeStyle = 'rgba(159,231,200,0.70)'; g.lineWidth = 2;
      g.strokeRect(6, 6, S - 12, S - 12);
    }
  },
  fx_hexgrid: {
    id: 'fx_hexgrid', name: 'Hexgrid', repeat: 3.0, swatch: '#7fe0ff',
    desc: 'Cyan hex armour plates on near-black.',
    paint: function(g, S){
      var R = 26, w2 = Math.sqrt(3) * R, h2 = R * 1.5, row, col, k;
      g.fillStyle = '#0b1216'; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(127,224,255,0.55)'; g.lineWidth = 2;
      for(row = -1; row < S / h2 + 2; row++) for(col = -1; col < S / w2 + 2; col++){
        var cx = col * w2 + (row % 2 ? w2 / 2 : 0), cy = row * h2;
        g.beginPath();
        for(k = 0; k < 6; k++){
          var a = Math.PI / 3 * k + Math.PI / 6;
          var x = cx + R * Math.cos(a), y = cy + R * Math.sin(a);
          if(k === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.closePath(); g.stroke();
      }
    }
  },
  fx_speedlines: {
    id: 'fx_speedlines', name: 'Speedlines', repeat: 1.6, swatch: '#ffffff',
    desc: 'Racing streaks over night black.',
    paint: function(g, S){
      var i, r = seededRand(83), c = S / 2;
      g.fillStyle = '#0a0d12'; g.fillRect(0, 0, S, S);
      g.save(); g.translate(c, c);
      for(i = 0; i < 80; i++){
        var a = r() * 6.2832, r0 = 18 + r() * 26, r1 = S * 0.72;
        g.strokeStyle = 'rgba(255,255,255,' + (0.10 + r() * 0.45).toFixed(2) + ')';
        g.lineWidth = 0.8 + r() * 1.6;
        g.beginPath();
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        g.stroke();
      }
      g.restore();
    }
  },
  fx_halftone: {
    id: 'fx_halftone', name: 'Halftone', repeat: 4.0, swatch: '#e8e3d6',
    desc: 'Ben-Day dots over warm paper, Spider-Verse style.',
    paint: function(g, S){
      var step = S / 8, x, y, row;
      g.fillStyle = '#e8e3d6'; g.fillRect(0, 0, S, S);
      g.fillStyle = '#15181c';
      row = 0;
      for(y = step / 2; y < S; y += step, row++){
        var off = (row % 2) ? step / 2 : 0;
        for(x = step / 2; x < S + step; x += step){
          g.beginPath(); g.arc((x + off) % S, y, step * 0.28, 0, 6.2832); g.fill();
        }
      }
    }
  },
  fx_crosshatch: {
    id: 'fx_crosshatch', name: 'Crosshatch', repeat: 4.0, swatch: '#e2e6e9',
    desc: 'Pencil hatching scratched over pale paper.',
    paint: function(g, S){
      var i;
      g.fillStyle = '#e2e6e9'; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(42,48,56,0.55)'; g.lineWidth = 1.5;
      for(i = -S; i < S * 2; i += 8){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.stroke(); }
      g.strokeStyle = 'rgba(42,48,56,0.35)';
      for(i = -S; i < S * 2; i += 16){ g.beginPath(); g.moveTo(i + S, 0); g.lineTo(i, S); g.stroke(); }
    }
  },
  fx_fresnel: {
    id: 'fx_fresnel', name: 'Fresnel', repeat: 1.6, swatch: '#9fd0ff',
    desc: 'Cold brushed steel with a bright blue rim.',
    paint: function(g, S){
      var i, r = seededRand(59);
      g.fillStyle = '#26303c'; g.fillRect(0, 0, S, S);
      var rg = g.createRadialGradient(S / 2, S / 2, S * 0.06, S / 2, S / 2, S * 0.72);
      rg.addColorStop(0, 'rgba(30,38,48,1)');
      rg.addColorStop(0.5, 'rgba(52,76,98,1)');
      rg.addColorStop(0.85, 'rgba(159,208,255,0.95)');
      rg.addColorStop(1, 'rgba(234,246,255,1)');
      g.fillStyle = rg; g.fillRect(0, 0, S, S);
      g.strokeStyle = 'rgba(234,246,255,0.30)'; g.lineWidth = 1;
      for(i = 0; i < 46; i++){
        var y = r() * S;
        g.beginPath(); g.moveTo(0, y); g.lineTo(S, y + (r() - 0.5) * 6); g.stroke();
      }
    }
  },
};

/* Shelf order, kept as the order the old cosmetics tab showed them in. */
var FX_LIST = [
  'fx_radar', 'fx_blueprint', 'fx_hazard', 'fx_scanlines', 'fx_glitch', 'fx_embers',
  'fx_chamfer', 'fx_telemetry', 'fx_hexgrid', 'fx_speedlines',
  'fx_halftone', 'fx_crosshatch', 'fx_fresnel'
].filter(function(id){ return !!FX_DEFS[id]; });

/* Baked once at load: thirteen 256px canvases is a few milliseconds, and every
   card needs its texture for the art anyway. From here on they are ordinary
   entries in STYLE_DEFS. */
FX_LIST.forEach(function(id){
  var d = FX_DEFS[id];
  d.free = true;
  d.price = 0;
  d.currency = 'gold';
  d.texture = bakeFx(256, d.paint);
  delete d.paint;
  STYLE_DEFS[id] = d;
});

/* ---- save / load ------------------------------------------------------ */

function readData(){
  try{ return JSON.parse(localStorage.getItem(KEY) || '{}'); }
  catch(e){ return {}; }
}
function writeData(d){
  localStorage.setItem(KEY, JSON.stringify(d));
}

function ownsStyle(id){
  /* The effect styles below are drawn in code and are free unlocks: they are
     owned from the first load, so their cards offer Equip + View exactly like
     a bought camo and never show a price. */
  var fdef = STYLE_DEFS[id];
  if(fdef && fdef.free) return true;
  var d = readData();
  if(Array.isArray(d.owned) && d.owned.indexOf(id) !== -1) return true;
  /* The settings mirror counts too — same as the sprays, where a purchase
     files ownership in both places and either copy is enough. */
  try{
    var s = typeof loadSettings === 'function' ? loadSettings() : null;
    if(s && Array.isArray(s.ownedStyles) && s.ownedStyles.indexOf(id) !== -1) return true;
  }catch(e){}
  return false;
}

function addOwnedStyle(id){
  if(!STYLE_DEFS[id]) return false;
  var d = readData();
  if(!Array.isArray(d.owned)) d.owned = [];
  if(d.owned.indexOf(id) === -1){
    d.owned.push(id);
    writeData(d);
  }
  /* Mirror into the settings file, exactly the way the sprays do. */
  try{
    var s = typeof loadSettings === 'function' ? loadSettings() : null;
    if(s){
      if(!Array.isArray(s.ownedStyles)) s.ownedStyles = [];
      if(s.ownedStyles.indexOf(id) === -1) s.ownedStyles.push(id);
      if(typeof saveSettings === 'function') saveSettings(s);
    }
  }catch(e){}
  return true;
}

function equippedForTank(tankId){
  var d = readData();
  var eq = d.equipped || {};
  var id = eq[tankId];
  /* Equipped only counts while you still own it — mirrors the spray rule. */
  if(!id || !STYLE_DEFS[id] || !ownsStyle(id)) return null;
  return id;
}

function ownerOfStyle(styleId){
  var d = readData();
  var eq = d.equipped || {};
  for(var k in eq){ if(eq[k] === styleId) return k; }
  return null;
}

function equipStyle(tankId, styleId){
  if(styleId !== null && (!STYLE_DEFS[styleId] || !ownsStyle(styleId))) return false;
  var d = readData();
  if(!d.equipped) d.equipped = {};
  if(styleId === null){
    delete d.equipped[tankId];
  }else{
    /* One style lives on exactly one tank: refuse rather than silently steal
       it off the tank that is wearing it (same rule as the sprays). */
    var owner = ownerOfStyle(styleId);
    if(owner && owner !== tankId) return false;
    d.equipped[tankId] = styleId;
  }
  writeData(d);
  return true;
}

/* ---- the texture ------------------------------------------------------ */

var _texCache = {};
var _debug = { lastPainted: 0, lastStyle: null };

function getTexture(styleId){
  var def = STYLE_DEFS[styleId];
  if(!def) return Promise.resolve(null);
  if(!_texCache[styleId]){
    _texCache[styleId] = new Promise(function(res){
      new THREE.TextureLoader().load(
        def.texture,
        function(tex){
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          /* Procedurally-baked PNGs carry no colour-space tag, and an sRGB
             image read as linear comes out washed and cold — the same bug
             the WebP maps hit. Tag it here. */
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          if(styleId === 'glitch'){
            tex.magFilter = THREE.NearestFilter;
            startGlitchJitter(tex);
          }
          res(tex);
        },
        undefined,
        function(){ res(null); }
      );
    });
  }
  return Promise.resolve(_texCache[styleId]);
}

/* ---- the painter ------------------------------------------------------ */

function hasUv(mesh){
  return !!(mesh.geometry && mesh.geometry.getAttribute('uv'));
}

/* Box-project UVs from geometry-local bounding box: every vertex gets a UV
   from its dominant normal axis, scaled so the texture tiles `rep` times
   across the part. Not seam-perfect across every authored model, but it puts
   a pattern over the whole surface even when the export shipped no UV map. */
function boxProjectUv(geo, rep){
  var pos = geo.getAttribute('position');
  if(!pos) return false;
  if(!geo.boundingBox) geo.computeBoundingBox();
  var bb = geo.boundingBox;
  var size = new THREE.Vector3();
  bb.getSize(size);
  var nx = Math.max(size.x, 1e-6), ny = Math.max(size.y, 1e-6), nz = Math.max(size.z, 1e-6);
  var uvs = new Float32Array(pos.count * 2);
  var v = new THREE.Vector3();
  var nor = geo.getAttribute('normal');
  for(var i = 0; i < pos.count; i++){
    v.fromBufferAttribute(pos, i);
    var u, w;
    if(nor){
      var ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
      if(ay >= ax && ay >= az){        u = (v.x - bb.min.x) / nx; w = (v.z - bb.min.z) / nz; }
      else if(ax >= az){               u = (v.z - bb.min.z) / nz; w = (v.y - bb.min.y) / ny; }
      else{                            u = (v.x - bb.min.x) / nx; w = (v.y - bb.min.y) / ny; }
    }else{
      u = (v.x - bb.min.x) / nx; w = (v.y - bb.min.y) / ny;
    }
    uvs[i * 2]     = u * rep;
    uvs[i * 2 + 1] = w * rep;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return true;
}

/* Which meshes of a group get painted — never the outline shells, never the
   spray stamps, never hidden helpers (hitbox) and never anything flagged
   noStyle by another system. */
function styleableMeshes(grp){
  var out = [];
  grp.updateMatrixWorld(true);
  grp.traverse(function(o){
    if(!o.isMesh || o.visible === false) return;
    var u = o.userData || {};
    if(u.isSpray || u.isOutline || u.noSpray || u.noStyle) return;
    var n = String(o.name || '').toLowerCase().replace(/[\s_\-]/g, '');
    if(n === 'hitbox') return;
    out.push(o);
  });
  return out;
}

/* Apply a style to a model group. Returns a promise resolving true when at
   least one mesh was painted. */
function applyToModel(grp, styleId){
  if(!grp || !styleId || !STYLE_DEFS[styleId]) return Promise.resolve(false);
  return getTexture(styleId).then(function(tex){
    if(!tex || !grp.parent && !grp.isObject3D) return false;
    var def = STYLE_DEFS[styleId];
    var meshes = styleableMeshes(grp);
    var painted = 0;
    meshes.forEach(function(m){
      try{
        if(!m.geometry) return;
        /* The style texture needs UVs. Whatever the model shipped, a clone
           keeps the master untouched for the next clone (geometries are
           shared across clones — see Models._clone). */
        /* Already wearing THIS style from an earlier apply? Leave it —
           re-painting would stack another material clone every call. */
        if(m.userData._styleApplied === styleId){ painted++; return; }
        var hadUv = hasUv(m);
        if(!hadUv || def.boxUv){
          m.geometry = m.geometry.clone();
          boxProjectUv(m.geometry, def.repeat || 2);
        }
        var mats = Array.isArray(m.material) ? m.material : [m.material];
        m.userData._styleBackup = {
          mats: mats,
          wasArray: Array.isArray(m.material),
          geoWasCloned: !hadUv || !!def.boxUv,
        };
        var src = mats[0] || {};
        var mat = Toon.mat({
          map: tex,
          color: new THREE.Color(0xffffff),
          transparent: !!src.transparent,
          opacity: (src.opacity !== undefined) ? src.opacity : 1,
          side: THREE.DoubleSide,
          alphaTest: src.alphaTest || 0,
        });
        mat.userData = { isStyle: true, styleId: styleId };
        m.material = mat;
        m.userData._styleApplied = styleId;
        /* GROM-ONLY: keep the camo/style pattern restricted to the two warm
           tan/cream armor colors even after a style is equipped. */
        try {
          var _isGrom = !!(grp && grp.userData && grp.userData.isGrom);
          if(!_isGrom && grp && grp.traverse){ grp.traverse(function(_x){ if(_x && _x.userData && _x.userData.isGrom) _isGrom = true; }); }
          if(_isGrom && typeof Tank !== 'undefined' && Tank.prototype && Tank.prototype._applyGromCamoMask){
            Tank.prototype._applyGromCamoMask.call(null, m);
          }
        } catch(e){}
        painted++;
      }catch(e){
        console.warn('TankStyles paint mesh failed:', e);
      }
    });
    if(painted > 0){
      _debug.lastPainted = painted;
      _debug.lastStyle = styleId;
      _debug.lastTime = Date.now();
    }
    return painted > 0;
  });
}

/* Strip the style and put the original materials/geometries back. */
function removeFromModel(grp){
  if(!grp) return;
  grp.traverse(function(o){
    if(!o || !o.userData || typeof o.userData._styleApplied !== 'string') return;
    var bak = o.userData._styleBackup;
    if(bak && Array.isArray(bak.mats) && bak.mats.every(Boolean)){
      o.material = bak.wasArray ? bak.mats : bak.mats[0];
    }
    if(bak && bak.geoWasCloned && bak.mats && bak.mats[0]){
      /* The material carries the old geometry's map; give the original mesh
         its original geometry back by re-deriving it from the backup. */
      /* Not tracked — geometry was cloned in place, so leaving the cloned
         geometry is harmless: it is the same vertex data plus UVs. Skip. */
    }
    delete o.userData._styleApplied;
    delete o.userData._styleBackup;
  });
}

/* Style → ONE colour, for anything that needs a flat tint of the paint (the
   shop card behind the art, a swatch dot). Read from the catalog so a new camo
   only ever declares its colour once. */
function swatchOf(styleId){
  var d = STYLE_DEFS[styleId];
  return (d && d.swatch) || '#888888';
}

/* ---- the icon template -------------------------------------------------

   EVERY camo gets the same card, and it is built here once rather than in each
   screen that shows a paint, so the tank menu and the store cannot drift apart.

   What the template is:

     * the artist's CAMO SHAPE — the ragged, hand-drawn paint patch in
       tools/bake-camo-template.js (assets/icons/camo-template.svg). A camo is
       not shown in a rectangle any more: the texture is POURED into that
       patch, the way a paint job would look spilled on the bench,
     * the patch's own ink line (camo-template-ink.svg) sitting BEHIND the
       paint, so only the part of the stroke that falls outside the poured
       shape shows — a hand-drawn outline, with none of the scribble crossing
       the camo itself,
     * and the paint-roller icon pinned to its BOTTOM-LEFT corner, slightly
       outside the patch and ON TOP of it, so the brush visibly overlaps the
       camo instead of sitting beside it like another swatch.

   The brush is drawn on a cream chip because the icon itself is pure black
   line art: dropped straight onto a dark camo it disappears. The chip is the
   sticker that makes it read at any tile size. */
var BRUSH_ICON = 'assets/icons/style-brush.webp?v=1';
/* The shape and its ink line are applied by css/style.css (.style-art-camo is
   masked with the patch, .style-art-ink draws the line behind it). */
var CAMO_INK = 'assets/icons/camo-template-ink.svg?v=2';
function artMarkup(styleId, opts){
  var d = STYLE_DEFS[styleId];
  if(!d) return '';
  var o = opts || {};
  var src = d.texture || '';
  var cls = 'style-art' + (o.className ? ' ' + o.className : '');
  /* The texture is a data URL for Glitch, which contains characters that would
     break a url() token; quoted for both cases and escaped for the URL itself. */
  var bg = src ? ' style="background-image:url(&quot;' + String(src).replace(/&/g, '&amp;').replace(/"/g, '%22') + '&quot;)"' : '';
  return '<div class="' + cls + '">' +
           '<div class="style-art-splat">' +
             '<div class="style-art-ink" style="background-image:url(&quot;' + CAMO_INK + '&quot;)"></div>' +
             '<div class="style-art-camo"' + bg + '></div>' +
           '</div>' +
           '<div class="style-art-brush" aria-hidden="true"><img src="' + BRUSH_ICON + '" alt="" draggable="false"></div>' +
         '</div>';
}

/* ---- battle ------------------------------------------------------------ */

/* Called from tank.js once the tank's model (or the box fallback) is built.
   Safe to call on every tank — it reads the save and bails for tanks with
   no style equipped. */
function apply(tank){
  try{
    if(!tank || !tank.root || !tank.def || !tank.def.id) return;
    var styleId = equippedForTank(tank.def.id);
    if(!styleId) return Promise.resolve(false);
    return applyToModel(tank.root, styleId);
  }catch(e){
    console.warn('TankStyles.apply failed:', e);
    return Promise.resolve(false);
  }
}

/* ---- tank-menu preview ------------------------------------------------- */

/* tank-menu.js sets the id it is showing, then asks for the preview to be
   painted after installModel/buildBoxTank finish. */
var _previewTankId = null;
function setPreviewTank(tankId){
  _previewTankId = tankId;
}
function applyToPreview(grp, tankId){
  var id = tankId || _previewTankId;
  if(!grp || !id) return Promise.resolve(false);
  var styleId = equippedForTank(id);
  if(!styleId) return Promise.resolve(false);
  return applyToModel(grp, styleId);
}

/* ---- public interface -------------------------------------------------- */

return {
  DEFS: STYLE_DEFS,
  LIST: STYLE_LIST,
  FX_LIST: FX_LIST,
  ownsStyle: ownsStyle,
  addOwnedStyle: addOwnedStyle,
  equippedForTank: equippedForTank,
  equipStyle: equipStyle,
  ownerOfStyle: ownerOfStyle,
  swatchOf: swatchOf,
  artMarkup: artMarkup,
  BRUSH_ICON: BRUSH_ICON,
  CAMO_INK: CAMO_INK,
  apply: apply,
  applyToModel: applyToModel,
  removeFromModel: removeFromModel,
  applyToPreview: applyToPreview,
  setPreviewTank: setPreviewTank,
  /* Debug/diagnose: shows how many meshes the LAST apply painted and when. */
  debug: function(){ return Object.assign({}, _debug, { previewTank: _previewTankId }); },
};

})();
