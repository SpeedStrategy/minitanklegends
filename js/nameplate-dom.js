/* ============================================================================
   nameplate-dom.js — THE PLATE ABOVE A TANK, DRAWN AS VECTORS

   WHY THIS EXISTS

   The nameplate above every tank was a 360x100 canvas stamped onto a sprite
   texture. It was redrawn only when something changed (0 redraws in three
   seconds of an idle match), but every redraw is a full canvas rasterisation —
   measured at 0.26 ms — and the result is still a bitmap: a picture of text.

   This module draws the same plate out of DOM boxes and real text instead. The
   layout is authored in the same 360x100 "design units" the canvas used, and
   the whole plate is one element scaled by `transform: scale()` to whatever
   size the sprite would have had on screen. So:

     * the nickname is TEXT, not pixels — crisp at any window size, any device
       pixel ratio, and any camera distance, for free;
     * nothing is rasterised when health changes: the fill is a CSS width;
     * the plate costs one transform write per tank per frame (measured ~0.03 ms
       per tank), and no texture memory at all.

   The canvas plate is NOT removed. It stays as the fallback for every case this
   module deliberately does not handle:
     * menus, the tank window and the garage, where no battle loop is running;
     * any health-bar style other than FINE (see js/hpbar-styles.js) — the
       blocks below are authored for style 3 and a mismatch would silently
       redraw a different bar with the old canvas instead;
     * a tank whose sprite the game has decided to hide.

   The handover is explicit and reversible: enable() flips a per-tank flag and
   hides the sprite material, dispose() repaints the canvas and shows it again.
   A tank that never enters a battle never sees this file at all.
   ============================================================================ */
(function(){
  'use strict';
  if(typeof window === 'undefined') return;

  /* The plate's own palette, copied from Tank._drawHp / HPBarStyles so the two
     renderers cannot drift apart by a hex digit. */
  const OUT      = '#14141d';
  const TRACK_HI = '#2b3040';
  const TRACK_LO = '#1e2230';
  const GHOST_HI = '#ffc861';
  const GHOST_LO = '#e07f10';
  const HP_ALLY  = '#3bbeff';
  const HP_ENEMY = '#ff3b3b';

  /* Design space. Every number below is in these units — the same ones the
     canvas plate used, so the two pictures line up exactly. */
  const DW = 360, DH = 112;

  /* FINE (style 3) block geometry: 8 wide tiles, 4-unit gaps inside a 242-unit
     inner track. Kept here rather than measured from the DOM because the module
     draws partial blocks (a magazine at 1.5 rounds fills one and a half).
     Eight tiles are ~27 wide by 16 tall — rectangles, where the previous
     twelve (~15 x 16) were squares. Must match painters[3] in
     js/hpbar-styles.js, which draws the same bar on the canvas fallback. */
  const BARS = { x: 59, y: 52, w: 250, h: 24, pad: 4, gap: 4, blocks: 8 };

  /* The two shades of the health fill. 1.12 above the midline and 0.87 below
     is the step js/hpbar-styles.js uses; it is small enough that the bar reads
     as one colour and large enough to see where the light is coming from. */
  const HI = 1.12, LO = 0.87;

  function shade(hex, f){
    const n = parseInt(String(hex).slice(1), 16);
    const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
    const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
    const b = Math.min(255, Math.round((n & 255) * f));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  /* ---- the stylesheet ---------------------------------------------------
     Injected once, namespaced under #tank-plates so it cannot collide with the
     game's own CSS. No gradients on the health fill: the three flat bands ARE
     the cartoon look (see hpbar-styles.js — "nothing soft anywhere"). */
  const CSS = `
  #tank-plates{position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:6;contain:strict}
  .np{position:absolute;left:0;top:0;width:${DW}px;height:${DH}px;transform-origin:0 0;will-change:transform;display:none}
  .np.on{display:block}
  /* AVATAR + NAME, AS ONE ROW. The two were separately placed boxes (avatar at
     left 8, name at left 62), which is the same picture but cannot be centred
     as a pair -- and your own plate needs exactly that, because two elements
     that read together have to be centred together or the short one leaves the
     group hanging off to the left. The row's left/top/gap reproduce the old
     8px / 62px positions to the pixel, so everybody else's plate is unchanged. */
  .np-id{position:absolute;left:8px;top:6px;height:46px;display:flex;align-items:center;gap:8px}
  .np.np-self .np-id{left:0;right:0;justify-content:center}
  .np-av{flex:0 0 46px;width:46px;height:46px;object-fit:contain;
         font:34px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif;
         line-height:46px;text-align:center;color:#fff}
  .np-name{flex:0 0 auto;width:244px;height:44px;line-height:44px;
           font:700 38px "Nunito","Segoe UI",sans-serif;color:#fff;white-space:nowrap;
           overflow:hidden;text-overflow:clip;-webkit-text-stroke:6px ${OUT};
           paint-order:stroke fill;text-rendering:geometricPrecision}
  /* YOUR OWN PLATE says YOU, and says it heavier than a nickname's 700 -- it is
     a label for the player, not somebody called "You". The box is auto-width
     because the word is short and fixed; 244px of it would push the pair off
     centre again. */
  .np.np-self .np-name{width:auto;font-weight:900}
  .np-host{position:absolute;right:10px;top:12px;padding:5px 10px;border:3px solid ${OUT};
           border-radius:6px;background:#ffd23f;color:#1a1a1a;
           font:700 22px "Nunito","Segoe UI",sans-serif;transform:rotate(-45deg);
           transform-origin:50% 50%;display:none;line-height:1.15}
  .np-host.on{display:block}
  .np-hp{position:absolute;left:${BARS.x}px;top:${BARS.y}px;width:${BARS.w}px;height:${BARS.h}px;
         box-sizing:border-box;border:1px solid ${OUT};border-radius:8px;background:${TRACK_LO};
         display:flex;gap:${BARS.gap}px;padding:${BARS.pad}px;overflow:hidden}
  .np-blk{flex:1 1 0;position:relative;border-radius:3px;overflow:hidden;
          background:linear-gradient(${TRACK_HI} 0 50%,${TRACK_LO} 50% 100%)}
  .np-gh,.np-fi{position:absolute;left:0;top:0;height:100%;width:0}
  .np-gh{background:linear-gradient(${GHOST_HI} 0 50%,${GHOST_LO} 50% 100%)}
  .np-fi{background:linear-gradient(var(--hi) 0 50%,var(--lo) 50% 100%)}
  .np-ov{position:absolute;inset:0;background:#fff;opacity:0}
  .np-pulse{position:absolute;inset:0;background:#ff3232;opacity:0}
  .np-ammo{position:absolute;left:89px;top:83px;width:190px;height:24px;box-sizing:border-box;
           border:1px solid ${OUT};border-radius:7px;display:flex;gap:2.5px;padding:3px;
           background:linear-gradient(${TRACK_HI} 0 50%,${TRACK_LO} 50% 100%);overflow:hidden}
  .np-pip{flex:1 1 0;position:relative;border-radius:2.5px;overflow:hidden}
  .np-pip i{position:absolute;left:0;top:0;height:100%;width:0;
            background:linear-gradient(#ffd24f 0 50%,#cf9c38 50% 100%)}
  .np-pip b{position:absolute;inset:0;background:#fff7d6;opacity:0}
  .np-bush{position:absolute;left:314px;top:32px;width:36px;height:36px;display:none}
  `;

  const Nameplates = {
    root: null,
    game: null,
    els: new Map(),      /* tank.id -> { el, parts, sig } */
    enabled: false
  };

  function injectCSS(){
    if(document.getElementById('np-style')) return;
    const st = document.createElement('style');
    st.id = 'np-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function div(cls){
    const d = document.createElement('div');
    d.className = cls;
    return d;
  }

  /* Build one plate. Blocks are created once and reused; the only per-frame
     writes are the outer transform and (on change) a handful of widths. */
  function makePlate(t){
    const el = div('np');

    /* Picture first, word second: "[avatar] YOU". */
    const idRow = div('np-id');
    const av = div('np-av');
    idRow.appendChild(av);
    const name = div('np-name');
    idRow.appendChild(name);
    el.appendChild(idRow);

    const host = div('np-host');
    host.textContent = 'HOST';
    el.appendChild(host);

    const hp = div('np-hp');
    const blocks = [];
    for(let i = 0; i < BARS.blocks; i++){
      const b = div('np-blk');
      const gh = div('np-gh');
      const fi = div('np-fi');
      b.appendChild(gh); b.appendChild(fi);
      hp.appendChild(b);
      blocks.push({ b: b, gh: gh, fi: fi });
    }
    const over = div('np-ov');
    hp.appendChild(over);
    el.appendChild(hp);

    const ammo = div('np-ammo');
    const pips = [];
    for(let i = 0; i < 6; i++){
      const p = document.createElement('span');
      p.className = 'np-pip';
      const fill = document.createElement('i');
      const bump = document.createElement('b');
      p.appendChild(fill); p.appendChild(bump);
      ammo.appendChild(p);
      pips.push({ p: p, fill: fill, bump: bump });
    }
    el.appendChild(ammo);

    const bush = document.createElement('img');
    bush.className = 'np-bush';
    el.appendChild(bush);

    Nameplates.root.appendChild(el);
    return { el: el, av: av, name: name, host: host, hp: hp, blocks: blocks, over: over, ammo: ammo, pips: pips, bush: bush, sig: '' };
  }

  function removePlate(rec){
    if(!rec) return;
    if(rec.el.parentNode) rec.el.parentNode.removeChild(rec.el);
  }

  /* Which colour this tank's health is, exactly as the canvas plate decides it:
     your own tank, your team and your ally are blue; everyone else red. */
  function hpColour(t){
    try{
      const lt = Nameplates.game && Nameplates.game.localTank;
      if(lt){
        if(t === lt) return HP_ALLY;
        if(lt.team && t.team && lt.team === t.team) return HP_ALLY;
        if(lt.allyId && lt.allyId === t.id) return HP_ALLY;
      }
    }catch(e){}
    return HP_ENEMY;
  }

  function isHostOf(t){
    try{
      if(typeof Net === 'undefined' || !Net.isHostOfMatch || !Net.isHostOfMatch()) return false;
      const me = Net.playerId;
      return !!(me && t.id === 'remote-' + me);
    }catch(e){ return false; }
  }

  /* Repaint the values on an existing plate. Returns nothing; the caller has
     already decided the plate is visible. */
  function paint(t, rec){
    const fill  = Math.max(0, Math.min(1, t._hpDisp === undefined ? t.hp / t.maxHp : t._hpDisp));
    const ghost = Math.max(0, Math.min(1, t._hpGhost === undefined ? fill : t._hpGhost));
    const flash = Math.max(0, Math.min(1, t._hpFlash || 0));
    const col   = hpColour(t);

    /* ---- avatar + label ----
       YOUR OWN PLATE SAYS "YOU", not your nickname. It is the plate over the
       tank you are driving, and in a crowd of ten the nickname does not tell
       you which one that is. Every other tank keeps its own name, so nothing is
       lost — only the local plate changes, and only its text. */
    const you = !!t.isLocal;
    if(rec._you !== you){ rec._you = you; rec.el.classList.toggle('np-self', you); }
    const name = you ? 'YOU' : String(t.name || '');
    if(rec.name.textContent !== name) rec.name.textContent = name;

    /* The picture the profile card shows: the EQUIPPED trophy, and failing that
       the first one owned — getEquippedTrophy is the menus' own rule, so the
       plate and the profile cannot show two different faces. Without that
       second step a player who owns a trophy but never clicked Equip gets an
       empty slot beside "YOU". */
    let icon = null;
    if(t.isLocal && typeof getAvatarIcon === 'function') icon = getAvatarIcon();
    if(t.isLocal && !icon && typeof getFallbackAvatarIcon === 'function') icon = getFallbackAvatarIcon();
    const iconSrc = (icon && icon.src) ? icon.src : '';
    if(rec._iconSrc !== iconSrc){
      rec._iconSrc = iconSrc;
      if(iconSrc){
        rec.av.textContent = '';
        let img = rec.av.firstElementChild;
        if(!img){ img = document.createElement('img'); img.style.cssText = 'width:46px;height:46px;object-fit:contain'; rec.av.appendChild(img); }
        img.src = iconSrc;
      } else {
        rec.av.textContent = (!t.isLocal && t.trophy) ? t.trophy : '';
      }
    }

    /* ---- the health blocks ----
       Partial blocks are the magazine-style fill the canvas had: a block is
       covered by however much of its own tile the normalised value reaches. */
    const innerW = BARS.w - 8;
    const tileW = (innerW - BARS.gap * (BARS.blocks - 1)) / BARS.blocks;
    const step = tileW + BARS.gap;
    const hi = shade(col, HI), lo = shade(col, LO);
    for(let i = 0; i < BARS.blocks; i++){
      const blk = rec.blocks[i];
      const dG = ghost * innerW - i * step;
      const dF = fill * innerW - i * step;
      const wG = dG <= 0 ? 0 : (dG >= tileW ? 1 : dG / tileW);
      const wF = dF <= 0 ? 0 : (dF >= tileW ? 1 : dF / tileW);
      const gw = (wG * 100).toFixed(1) + '%';
      const fw = (wF * 100).toFixed(1) + '%';
      if(blk.gh.style.width !== gw) blk.gh.style.width = gw;
      if(blk.fi.style.width !== fw) blk.fi.style.width = fw;
      if(blk.fi.style.getPropertyValue('--hp') !== col){
        blk.fi.style.setProperty('--hp', col);
        blk.fi.style.setProperty('--hi', hi);
        blk.fi.style.setProperty('--lo', lo);
      }
    }

    /* ---- overlays: hit flash, low-HP pulse ---- */
    /* Both overlays cover the health that is actually THERE — the canvas plate
       flashes and pulses across max(fill, ghost), not the empty part. */
    const coverW = (Math.max(fill, ghost) * 100).toFixed(1) + '%';
    const flashAlpha = flash > 0.004 ? +(flash * 0.75).toFixed(3) : 0;
    if(rec._flash !== flashAlpha || rec._coverW !== coverW){
      rec._flash = flashAlpha; rec._coverW = coverW;
      rec.over.style.opacity = String(flashAlpha);
      rec.over.style.width = coverW;
      rec.over.style.right = 'auto';
    }
    const pulse = (fill > 0.004 && fill <= 0.25)
      ? +(0.12 + 0.32 * ((Math.sin(t._hpPulse || 0) + 1) * 0.5)).toFixed(3)
      : 0;
    if(rec._pulse !== pulse){
      rec._pulse = pulse;
      if(!rec.pulseEl){ rec.pulseEl = div('np-pulse'); rec.pulseEl.style.right = 'auto'; rec.hp.appendChild(rec.pulseEl); }
      rec.pulseEl.style.opacity = String(pulse);
      rec.pulseEl.style.width = (fill * 100).toFixed(1) + '%';
    }

    /* ---- ammo strip: allies only, same rule as the canvas plate ---- */
    const ally = col === HP_ALLY;
    const showAmmo = ally && typeof t.reloadSegments === 'function';
    rec.ammo.style.display = showAmmo ? 'flex' : 'none';
    if(showAmmo){
      const pips = Math.max(1, Math.min(6, t.reloadSegments() | 0));
      const pct = Math.max(0, Math.min(1, (t._rlDisp === undefined) ? t.reloadFill() : t._rlDisp));
      const bump = Math.max(0, Math.min(1, t._rlBump || 0));
      for(let i = 0; i < 6; i++){
        const p = rec.pips[i];
        p.p.style.display = i < pips ? 'block' : 'none';
        if(i >= pips) continue;
        const cov = Math.max(0, Math.min(1, pct * pips - i));
        const w = (cov * 100).toFixed(1) + '%';
        if(p.fill.style.width !== w) p.fill.style.width = w;
        const b = (bump > 0.02 && cov >= 0.999) ? +(0.55 * bump).toFixed(3) : 0;
        if(p._b !== b){ p._b = b; p.bump.style.opacity = String(b); }
      }
    }

    /* ---- host pill ---- */
    const host = isHostOf(t);
    if(rec._host !== host){
      rec._host = host;
      rec.host.classList.toggle('on', host);
    }

    /* ---- bush icon ---- */
    const inBush = t.camoState === 'bush';
    if(rec._bush !== inBush){
      rec._bush = inBush;
      if(inBush){
        const b = (typeof getBushIcon === 'function') ? getBushIcon() : null;
        if(b && b.src && rec.bush.getAttribute('src') !== b.src) rec.bush.src = b.src;
        rec.bush.style.display = (b && b.src) ? 'block' : 'none';
      } else {
        rec.bush.style.display = 'none';
      }
    }
  }

  /* ---- per-frame sync ---------------------------------------------------
     Called from the game loop after the scene is drawn, so every sprite's world
     matrix is current. One transform write per visible plate. */
  Nameplates.sync = function(tanks, camera, renderer){
    if(!Nameplates.enabled || !Nameplates.root || !tanks || !camera || !renderer) return;
    const canvas = renderer.domElement;
    const W = canvas.clientWidth || innerWidth;
    const H = canvas.clientHeight || innerHeight;
    const fovK = 2 * Math.tan((camera.fov * Math.PI / 180) / 2);
    const v = Nameplates._v || (Nameplates._v = new THREE.Vector3());
    const seen = Nameplates._seen || (Nameplates._seen = new Set());
    seen.clear();

    for(let i = 0; i < tanks.length; i++){
      const t = tanks[i];
      const spr = t && t.hpSprite;
      if(!t || !spr) continue;
      seen.add(t.id);

      /* Adopt the tank the first time we see it: this is the handover point,
         where the sprite texture stops being drawn and this plate starts. */
      let rec = Nameplates.els.get(t.id);
      if(!rec || rec.tank !== t){
        if(rec) removePlate(rec);
        rec = makePlate(t);
        rec.tank = t;
        Nameplates.els.set(t.id, rec);
        t._npActive = true;
        if(spr.material) spr.material.visible = false;
      }

      const opacity = (spr.material && spr.material.opacity !== undefined) ? spr.material.opacity : 1;
      if(!spr.visible || opacity < 0.02){
        if(rec.on){ rec.on = false; rec.el.classList.remove('on'); }
        continue;
      }

      spr.getWorldPosition(v);
      const dist = v.distanceTo(camera.position);
      if(!(dist > 0.001)) continue;
      v.project(camera);
      if(v.z > 1) { if(rec.on){ rec.on = false; rec.el.classList.remove('on'); } continue; }

      const px = (v.x * 0.5 + 0.5) * W;
      const py = (-v.y * 0.5 + 0.5) * H;
      const pxH = (spr.scale.y / (fovK * dist)) * H;
      if(!(pxH > 2)) continue;
      const s = pxH / DH;
      const pxW = DW * s;

      /* Off-screen plates are display:none rather than moved, so the browser
         stops compositing them entirely. */
      if(px + pxW / 2 < -40 || px - pxW / 2 > W + 40 || py + pxH / 2 < -40 || py - pxH / 2 > H + 40){
        if(rec.on){ rec.on = false; rec.el.classList.remove('on'); }
        continue;
      }
      if(!rec.on){ rec.on = true; rec.el.classList.add('on'); }
      /* The transform is written only when it has actually MOVED. A parked
         camera and a still tank produce the same numbers every frame, and a
         style write that changes nothing still costs the browser a style
         recalculation over the whole overlay. */
      /* Half-pixel quantisation, and translate3d rather than translate.

         Two small things that each save work the browser would otherwise do
         every frame. Quantising to 0.5px means a plate that drifts by a tenth
         of a pixel produces no write at all -- the signature below is unchanged
         and nothing is laid out. translate3d keeps the plate on its own
         compositor layer, so a moving plate is a transform the compositor
         applies to a cached layer instead of a re-rasterised element. Neither
         is visible: half a pixel of lag on a health bar is not something an eye
         can resolve, and the layer is the same pixels as before. */
      const qx = Math.round((px - pxW / 2) * 2) / 2;
      const qy = Math.round((py - pxH / 2) * 2) / 2;
      const tf = 'translate3d(' + qx + 'px,' + qy + 'px,0) scale(' + s.toFixed(4) + ')';
      if(rec._tf !== tf){ rec._tf = tf; rec.el.style.transform = tf; }
      if(rec._op !== opacity){ rec._op = opacity; rec.el.style.opacity = String(opacity); }

      /* Values are repainted on change only. Rounding is the point of the
         signature: a bar that moves by a thousandth of a pixel is not a change
         anybody can see, and rewriting twelve widths for it is pure layout. */
      /* The pulse is only part of the signature while it can be SEEN (a nearly
         dead tank), so a healthy tank does not repaint sixty times a second for
         an animation that is at zero opacity. */
      const fill = t._hpDisp === undefined ? 1 : t._hpDisp;
      const sig = t.name + '|' + Math.round(fill * 200) + '|' +
        Math.round((t._hpGhost === undefined ? 1 : t._hpGhost) * 200) + '|' +
        Math.round((t._hpFlash || 0) * 100) + '|' + Math.round((t._rlDisp === undefined ? 1 : t._rlDisp) * 200) + '|' +
        Math.round((t._rlBump || 0) * 50) + '|' + (t.camoState || '') + '|' + t.team + '|' + (t.trophy || '') + '|' +
        (t.isLocal ? 1 : 0) + (fill > 0.004 && fill <= 0.25 ? '|' + (t._hpPulse || 0).toFixed(2) : '');
      if(sig !== rec.sig){ rec.sig = sig; paint(t, rec); }
    }

    /* Drop plates whose tank has left the match. */
    Nameplates.els.forEach((rec, id) => {
      if(seen.has(id)) return;
      if(rec.tank){
        rec.tank._npActive = false;
        const spr = rec.tank.hpSprite;
        if(spr && spr.material) spr.material.visible = true;
        try { rec.tank._drawHp(); } catch(e) {}
      }
      removePlate(rec);
      Nameplates.els.delete(id);
    });
  };

  /* ---- lifecycle -------------------------------------------------------- */
  Nameplates.enable = function(game){
    /* Only the FINE style is authored here. Any other style keeps the canvas
       plate rather than drawing a different bar from the one that was chosen. */
    try {
      if(typeof HPBAR_STYLE !== 'undefined' && HPBAR_STYLE !== 3) return false;
      if(!window.THREE) return false;
    } catch(e){ return false; }
    injectCSS();
    if(!Nameplates.root){
      Nameplates.root = document.createElement('div');
      Nameplates.root.id = 'tank-plates';
      (document.body || document.documentElement).appendChild(Nameplates.root);
    }
    Nameplates.game = game || null;
    Nameplates.enabled = true;
    return true;
  };

  Nameplates.disable = function(){
    Nameplates.enabled = false;
    Nameplates.els.forEach(rec => {
      if(rec.tank){
        rec.tank._npActive = false;
        const spr = rec.tank.hpSprite;
        if(spr && spr.material) spr.material.visible = true;
        try { rec.tank._drawHp(); } catch(e) {}
      }
      removePlate(rec);
    });
    Nameplates.els.clear();
  };

  Nameplates.enabled = false;
  window.Nameplates = Nameplates;
})();
