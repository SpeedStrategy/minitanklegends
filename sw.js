/* Tank Legends service worker.
 *
 * Two jobs now:
 *
 *  1. Make the game INSTALLABLE on Android (Chrome's "Install app" / "Add to
 *     Home screen" requires a page with a manifest + a service worker that has
 *     a fetch handler).
 *
 *  2. Serve the OFFLINE PACK when the network is not there.
 *
 *     The pack itself is downloaded by the page (js/offline-pack.js, the
 *     Settings -> Other button) into Cache Storage under OFFLINE_CACHE. This
 *     worker never populates that cache; it only reads it, and only as a
 *     fallback. That split is deliberate: the page can report progress, be
 *     cancelled, and resume, which a background install event cannot.
 *
 *     ORDER OF PREFERENCE IS NETWORK-FIRST. The game ships fresh builds on
 *     every deploy and most files carry ?v= stamps, but not all of them do
 *     (GLBs, the page itself), so a cache-first worker would happily serve
 *     last week's map forever. Network first keeps every online launch exactly
 *     as fresh as it is today; the cache is only consulted when a request
 *     fails, or immediately when the device reports itself offline.
 */
const SW_VERSION = 'tank-legends-sw-v2';
const OFFLINE_CACHE = 'mtl-offline-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/* A navigation for "/" was stored as "index.html" by the pack, because that is
 * the real file name on disk (and on the CDN). Map the two forms onto one key
 * so a reload of the start URL finds the cached page. */
function cacheKeyFor(url) {
  let path = url.pathname;
  if (path === '/' || path === '') path = '/index.html';
  /* Directory URLs ("/dev/") and the page's own name are the same document. */
  if (path.endsWith('/')) path += 'index.html';
  return url.origin + path;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  /* Only GETs from our own origin are ours to answer. Third-party requests
   * (fonts, the peerjs/nakama CDNs) fall through untouched: caching them here
   * would be a licensing question and a staleness bug at once. */
  /* HEAD matters as much as GET here. js/models.js decides which tank hulls
   * exist by HEADing every candidate URL; ignore those and, offline, every
   * tank silently falls back to a cube even though the .glb is sitting in the
   * cache. Checked before anything else so the answer is a header-only 200. */
  const isHead = req.method === 'HEAD';
  if (req.method !== 'GET' && !isHead) return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    let cache = null;
    try {
      if (await caches.has(OFFLINE_CACHE)) cache = await caches.open(OFFLINE_CACHE);
    } catch (e) { cache = null; }

    const key = cacheKeyFor(url);
    let cached = null;
    if (cache) {
      try {
        /* ignoreSearch: the pack stores bare paths, while the page asks for
         * js/menu.js?v=20261... — same file, different query string. */
        cached = await cache.match(key, { ignoreSearch: true });
      } catch (e) { cached = null; }
    }

    if (isHead) {
      if (cached) {
        /* The probe only reads status + content-type, both of which the cached
         * response carries. A body on a HEAD response is invalid anyway. */
        return new Response(null, { status: 200, statusText: 'OK', headers: cached.headers });
      }
      return fetch(req);
    }

    /* Known-offline: do not wait for a fetch that can only fail (on a phone
     * each one is a multi-second radio timeout, 422 of them). */
    const offline = (typeof self.navigator !== 'undefined' && self.navigator.onLine === false);
    if (cached && offline) return cached;

    try {
      return await fetch(req);
    } catch (err) {
      if (cached) return cached;
      /* A navigation with no cached page still deserves the game's own page
       * rather than the browser's dinosaur, when one exists. */
      if (req.mode === 'navigate' && cache) {
        const fallback = await cache.match(cacheKeyFor(new URL('/', self.location.origin)), { ignoreSearch: true });
        if (fallback) return fallback;
      }
      throw err;
    }
  })());
});

/* The page asks the worker whether it is actually in charge, so the settings
 * panel can tell the truth about offline play instead of inferring it. */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'mtl-sw-ping' && event.source) {
    event.source.postMessage({ type: 'mtl-sw-pong', version: SW_VERSION });
  }
});
