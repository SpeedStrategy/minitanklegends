/* ============================================================
   drag-scroll.js — click-and-drag scrolling for every menu panel.

   WHY THIS EXISTS

   Every menu card in this game is a tall box with its own scrollbar
   (settings, collections, missions, the trophy list, the shop). A mouse
   player had exactly one way to move through them: find the bar, hit the
   thin strip, drag it. There was no way to grab the CONTENT and pull it --
   which is how every other UI a player has ever used behaves.

   TOUCH IS LEFT ALONE. A touchscreen already scrolls these panels natively,
   with momentum and overscroll, and hijacking pointer events from it would
   replace a good implementation with a worse one. Only mouse input is
   handled here.

   WHAT IT WILL NOT TOUCH

   Inputs, buttons, links, sliders, canvases (the garage and every 3D preview
   are canvases and have their own drag-to-look controls), selects and
   anything marked [data-drag-scroll="off"] or inside .no-drag-scroll. The
   check is a `closest()` on the event target, so a card whose body is a
   button still clicks; the drag only begins once the pointer has actually
   travelled, and a click is never swallowed because a click does not move.

   COST

   One pointerdown listener on the document and two listeners that exist only
   while a drag is in progress. No timers, no polling, no per-frame work.
   ============================================================ */
(function(){
  'use strict';
  if(typeof window === 'undefined' || window.__dragScrollInstalled) return;
  window.__dragScrollInstalled = true;

  /* Things that own their own drag/click behaviour. */
  const SKIP = 'input,textarea,select,button,a,label,canvas,iframe,' +
               '[role="slider"],[contenteditable="true"],[data-drag-scroll="off"],' +
               '.no-drag-scroll,.range,.slider-thumb';

  const THRESHOLD = 6;        /* px of travel before a press becomes a drag */

  let target = null;          /* the scrollable element being dragged */
  let pid = null;
  let startX = 0, startY = 0, startTop = 0, startLeft = 0;
  let dragging = false;
  let savedSelect = '', savedCursor = '';

  /* The nearest ancestor that can actually scroll in the direction asked. */
  function scrollableFrom(el){
    for(let n = el; n && n !== document.body && n.nodeType === 1; n = n.parentElement){
      const cs = getComputedStyle(n);
      const oy = cs.overflowY, ox = cs.overflowX;
      const canY = /(auto|scroll|overlay)/.test(oy) && n.scrollHeight > n.clientHeight + 2;
      const canX = /(auto|scroll|overlay)/.test(ox) && n.scrollWidth > n.clientWidth + 2;
      if(canY || canX) return { el: n, x: canX, y: canY };
    }
    return null;
  }

  function cleanup(){
    if(target){
      target.style.cursor = savedCursor;
      try { target.releasePointerCapture(pid); } catch(e){}
    }
    document.body.style.userSelect = savedSelect;
    document.body.style.webkitUserSelect = savedSelect;
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onUp, true);
    target = null; pid = null; dragging = false;
  }

  function onMove(e){
    if(!target) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if(!dragging){
      if(Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return;
      dragging = true;
      document.body.style.userSelect = 'none';
      document.body.style.webkitUserSelect = 'none';
      target.style.cursor = 'grabbing';
      /* CAPTURE HERE, NOT ON POINTERDOWN.

         Taking pointer capture on pointerdown retargets the following pointerup
         to the captured element, and a click is dispatched to the nearest common
         ancestor of the press and the release -- so every click inside a panel
         landed on the panel instead of the card under the cursor. That silently
         broke tank selection both in the collection grid and in the in-battle
         tank picker: the cards are plain divs, so the click never reached them.

         Once a drag has actually started the click is worth nothing anyway, so
         capturing at that point keeps the "drag past the panel edge" behaviour
         without touching a press that turns out to be a click. */
      try { target.setPointerCapture(pid); } catch(err){}
    }
    /* The move is what a scrollbar drag would have done, so the browser's own
       text selection / image drag must not also happen. */
    e.preventDefault();
    if(target.dataset.dragY !== '0') target.scrollTop = startTop - dy;
    if(target.dataset.dragX === '1') target.scrollLeft = startLeft - dx;
  }

  function onUp(){
    cleanup();
  }

  document.addEventListener('pointerdown', (e) => {
    if(e.button !== 0 || e.pointerType === 'touch' || e.pointerType === 'pen') return;
    if(target) cleanup();
    const at = e.target;
    if(at && at.closest && at.closest(SKIP)) return;
    const s = scrollableFrom(at);
    if(!s) return;
    target = s.el;
    target.dataset.dragY = s.y ? '1' : '0';
    target.dataset.dragX = s.x ? '1' : '0';
    pid = e.pointerId;
    startX = e.clientX; startY = e.clientY;
    startTop = target.scrollTop; startLeft = target.scrollLeft;
    dragging = false;
    savedSelect = document.body.style.userSelect || '';
    savedCursor = target.style.cursor || '';
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onUp, true);
  }, true);

  /* A drag that ends outside the window (released over the address bar, or the
     window lost focus) never delivers pointerup here; clearing on blur is what
     stops the page being left with user-select:none and a grabbing cursor. */
  window.addEventListener('blur', () => { if(target) cleanup(); });
})();
