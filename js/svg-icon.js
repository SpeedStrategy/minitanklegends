/* ============================================================================
   svg-icon.js — TURN AN AUTHORED .svg INTO CANVAS PATHS, ALL OF IT

   WHY THIS EXISTS

   The HUD's ammo bullet was drawn from a hand-copied Path2D d-string pasted
   into game.js. Copy-paste transcription is a one-way door: the file looked
   right when it was copied, and from that moment every vector the designer
   added -- a panel line, a highlight, a whole new shape -- existed in the SVG
   and nowhere in the game. "The icon does not include all the vectors" is not a
   rendering bug to be chased, it is the predictable result of storing a picture
   as prose.

   So the picture is loaded as a picture. This module fetches the .svg, walks
   every element it contains, and bakes the geometry into two Path2D objects:

     fill   every shape that has a fill (the silhouette, and anything solid)
     stroke every shape, outlined -- the silhouette's own border plus every
            decorative line

   Both are built in ONE coordinate space: scaled so the drawing is `height`
   units tall and centred on the origin, ready for ctx.fill()/ctx.stroke() after
   a translate to wherever the icon should sit. That is the same space the old
   baked path used, so callers did not have to change.

   WHAT IS SUPPORTED (deliberately the whole vocabulary of an icon file)
   path (d, including arcs), line, polyline, polygon, rect, circle, ellipse,
   <g> (transforms accumulate down the tree), and per-element `transform` with
   translate / scale / rotate / matrix / skewX / skewY. Unknown elements are
   skipped, never fatal.

   FAILURE BEHAVIOUR

   load() resolves to null on any problem -- no fetch, 404, unparsable XML -- and
   every caller keeps its built-in fallback. An icon must never be the reason a
   battle does not start.
   ============================================================================ */
(function(){
  'use strict';
  if(typeof window === 'undefined') return;
  const root = window;

  /* ---- transform attributes -------------------------------------------------
     "translate(10 5) rotate(45) scale(2)" -> one DOMMatrix. Parsed by hand
     rather than by regex-per-function because order matters: the list is
     applied left to right, and rotate-then-translate is not translate-then-
     rotate. */
  function parseTransform(str){
    const m = new DOMMatrix();
    if(!str) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let hit;
    while((hit = re.exec(str)) !== null){
      const fn = hit[1];
      const a = hit[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if(a.some(n => !isFinite(n))) continue;
      let t;
      if(fn === 'matrix' && a.length >= 6) t = new DOMMatrix([a[0], a[1], a[2], a[3], a[4], a[5]]);
      else if(fn === 'translate') t = new DOMMatrix().translate(a[0] || 0, a[1] || 0);
      else if(fn === 'scale') t = new DOMMatrix().scale(a[0] == null ? 1 : a[0], a[1] == null ? (a[0] == null ? 1 : a[0]) : a[1]);
      else if(fn === 'rotate') t = new DOMMatrix().rotateSelf(a[0] || 0);
      else if(fn === 'skewX') t = new DOMMatrix().skewX(a[0] || 0);
      else if(fn === 'skewY') t = new DOMMatrix().skewY(a[0] || 0);
      if(t) m.multiplySelf(t);
    }
    return m;
  }

  /* ---- primitive -> Path2D --------------------------------------------------
     Each builder writes into the shared Path2D, already transformed. */
  function addElement(path, el, mat){
    const tag = (el.tagName || '').toLowerCase();
    const num = (name, dflt) => {
      const v = parseFloat(el.getAttribute(name));
      return isFinite(v) ? v : dflt;
    };
    const M = mat;
    switch(tag){
      case 'path': {
        const d = el.getAttribute('d');
        if(!d) return false;
        try { path.addPath(new Path2D(d), M); } catch(e){ return false; }
        return true;
      }
      case 'line': {
        const p = new Path2D();
        p.moveTo(num('x1', 0), num('y1', 0));
        p.lineTo(num('x2', 0), num('y2', 0));
        path.addPath(p, M);
        return true;
      }
      case 'polyline':
      case 'polygon': {
        const pts = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number).filter(n => isFinite(n));
        if(pts.length < 4) return false;
        const p = new Path2D();
        p.moveTo(pts[0], pts[1]);
        for(let i = 2; i + 1 < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
        if(tag === 'polygon') p.closePath();
        path.addPath(p, M);
        return true;
      }
      case 'rect': {
        const w = num('width', 0), h = num('height', 0);
        if(w <= 0 || h <= 0) return false;
        const p = new Path2D();
        if(p.roundRect) p.roundRect(num('x', 0), num('y', 0), w, h, num('rx', 0));
        else p.rect(num('x', 0), num('y', 0), w, h);
        path.addPath(p, M);
        return true;
      }
      case 'circle': {
        const r = num('r', 0);
        if(r <= 0) return false;
        const p = new Path2D();
        p.arc(num('cx', 0), num('cy', 0), r, 0, Math.PI * 2);
        path.addPath(p, M);
        return true;
      }
      case 'ellipse': {
        const rx = num('rx', 0), ry = num('ry', 0);
        if(rx <= 0 || ry <= 0) return false;
        const p = new Path2D();
        p.ellipse(num('cx', 0), num('cy', 0), rx, ry, 0, 0, Math.PI * 2);
        path.addPath(p, M);
        return true;
      }
      default:
        return false;
    }
  }

  /* Is this element painted rather than structural? `<g>` and `<defs>` are
     walked, never drawn. */
  function isContainer(el){ return /^(g|svg|defs|symbol|title|desc|style|metadata)$/i.test(el.tagName || ''); }

  function collect(el, mat, out){
    for(const child of Array.from(el.children || [])){
      const local = mat.multiply(parseTransform(child.getAttribute && child.getAttribute('transform')));
      if(isContainer(child)){ collect(child, local, out); continue; }
      const target = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const p = new Path2D();
      if(!addElement(p, child, local)) continue;
      out.push({ path: p, el: child });
    }
  }

  /* Bounding box of a set of points is not available for Path2D, so the caller
     supplies the viewBox and the module fits THAT. An icon is drawn in its
     viewBox; that is what this did until it was measured, and it was wrong in
     a way no icon could survive -- see artBounds() and the fit below. */

  /* WHERE THE ARTWORK ACTUALLY IS.

     getBBox() is only answered by a laid-out element, so the parsed SVG is
     mounted off-screen for the one measurement and taken straight back out.
     Anything that goes wrong (no body yet, a browser that will not measure a
     hidden node) falls back to the viewBox, so this can only ever improve on
     the previous behaviour. */
  function artBounds(svg, vb){
    const [vx, vy, vw, vh] = vb;
    let host = null;
    try{
      if(typeof document === 'undefined' || !document.body) return { x: vx, y: vy, w: vw, h: vh };
      host = document.createElement('div');
      host.style.cssText = 'position:absolute;left:-99999px;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden;pointer-events:none';
      const live = document.importNode(svg, true);
      live.setAttribute('width', String(vw || 1));
      live.setAttribute('height', String(vh || 1));
      host.appendChild(live);
      document.body.appendChild(host);
      const b = live.getBBox();
      if(b && b.width > 0 && b.height > 0) return { x: b.x, y: b.y, w: b.width, h: b.height };
    }catch(e){}
    finally{ if(host && host.parentNode) host.parentNode.removeChild(host); }
    return { x: vx, y: vy, w: vw, h: vh };
  }

  function bake(svgText, opts){
    const o = opts || {};
    let doc;
    try { doc = new DOMParser().parseFromString(svgText, 'image/svg+xml'); } catch(e){ return null; }
    const svg = doc && doc.documentElement;
    if(!svg || (svg.tagName || '').toLowerCase() !== 'svg') return null;
    if(doc.getElementsByTagName('parsererror').length) return null;

    let vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if(vb.length !== 4 || vb.some(n => !isFinite(n))){
      const w = parseFloat(svg.getAttribute('width')) || 0;
      const h = parseFloat(svg.getAttribute('height')) || 0;
      vb = [0, 0, w || 1, h || 1];
    }
    const [vx, vy, vw, vh] = vb;

    /* The whole document, in document coordinates. */
    const items = [];
    collect(svg, new DOMMatrix(), items);
    if(!items.length) return null;

    /* FIT THE ARTWORK, NOT THE ARTBOARD, AND SCALE BEFORE TRANSLATING.

       Two separate mistakes lived in the two lines this replaces, and together
       they made the icon invisible rather than merely wrong:

       1. The viewBox is mostly empty. bullet-frame.svg is a 595x842 artboard
          with a 100x304 bullet in the middle of it, so `height: 64` was fitted
          to the ARTBOARD and the HUD asked for a 64-unit shell and got a
          21-unit one.

       2. `translate(...).scale(...)` composes as T*S, which post-multiplies:
          the translation was applied in DOCUMENT units while the drawing was
          already scaled down. The result was translated by -297/-420 canvas
          units instead of -23/-32, so every shape landed far off the widget.
          Measured on a 208x208 canvas at the origin: 0 pixels drawn.

       So: measure what is actually drawn, fit THAT to the requested height,
       and scale first so the centring is in the scaled space. */
    const height = o.height || 64;
    const art = artBounds(svg, vb);
    const s = height / (art.h || 1);
    const cx = art.x + art.w / 2, cy = art.y + art.h / 2;
    const fit = new DOMMatrix().scale(s, s).translate(-cx, -cy);

    const fill = new Path2D();
    const stroke = new Path2D();
    let fillCount = 0, strokeCount = 0;

    for(const it of items){
      const el = it.el;
      /* Fill/stroke decision comes from the element's own attributes and its
         presentation class. The icon file uses classes with `fill` set, so a
         line without a fill is a stroke-only detail. */
      const attrFill = el.getAttribute('fill');
      const attrStroke = el.getAttribute('stroke');
      const cls = el.getAttribute('class') || '';
      const styleFill = (el.getAttribute('style') || '').match(/fill\s*:\s*([^;]+)/);
      const styleStroke = (el.getAttribute('style') || '').match(/stroke\s*:\s*([^;]+)/);
      const fillHint = (attrFill || (styleFill && styleFill[1]) || '').trim();
      const strokeHint = (attrStroke || (styleStroke && styleStroke[1]) || '').trim();
      const isLine = /^(line|polyline)$/i.test(el.tagName || '');
      /* cls-1 carries fill AND stroke in the stylesheet; cls-2 likewise. A bare
         `line` carries stroke only. Honour explicit attributes first. */
      const wantsFill = !isLine && (o.fillClassTest ? o.fillClassTest(cls, el) : true) && fillHint.toLowerCase() !== 'none';
      const wantsStroke = strokeHint.toLowerCase() !== 'none' && (isLine || /cls-1|cls-2/.test(cls) || !!strokeHint);

      const p = new Path2D();
      p.addPath(it.path, fit);
      if(wantsFill){ fill.addPath(p); fillCount++; }
      if(wantsStroke){ stroke.addPath(p); strokeCount++; }
    }

    return {
      fill: fillCount ? fill : null,
      stroke: strokeCount ? stroke : null,
      /** silhouette only == the fill path, for clipping */
      anchor: fillCount ? fill : stroke,
      viewBox: { x: vx, y: vy, w: vw, h: vh },
      scale: s,
      count: items.length,
      fillCount: fillCount,
      strokeCount: strokeCount
    };
  }

  const cache = new Map();
  function load(url, opts){
    const key = url + '|' + ((opts && opts.height) || 64);
    if(cache.has(key)) return cache.get(key);
    const p = fetch(url, { cache: 'force-cache' })
      .then(r => { if(!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(txt => bake(txt, opts))
      .catch(e => { console.warn('[svg-icon] ' + url + ' unavailable:', e && e.message); return null; });
    cache.set(key, p);
    return p;
  }

  root.SvgIcon = { bake: bake, load: load, parseTransform: parseTransform };
})();
