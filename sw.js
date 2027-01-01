// Offline + speed:
//  - the page: network first (so updates land), the saved copy when offline or after 2.5 s without an answer (v468)
//  - its versioned js/css: saved copy first; a new version has a new ?v=
//  - NOAA data for a specific date never changes: cache first, instant
//  - "latest" NOAA data: use a copy under 2 hours old instantly and refresh it in the background
//  - wrecks / depth files shipped with the app: cache first
// Bump APP and the ?v= on style.css / app.js in app.html together, so a page can only ever run its own script
const APP = 'breakline-app-v491', DATA = 'breakline-data-v2';
// v199: the shell's versioned files follow APP. They were hard-coded at ?v=165, so since v166 the precache never held
// the app.js/style.css the page asks for; an offline reload only worked if a normal load had happened to cache them
const V = APP.split('-v').pop();
const SHELL = ['app', 'app.html', 'track.js', 'vendor/supabase.js', `style.css?v=${V}`, `app.js?v=${V}`, `i18n.js?v=${V}`, `bottom3d.js?v=${V}`, `chart3d.js?v=${V}`, `dayplan.js?v=${V}`, `loran.js?v=${V}`, 'solunar.js', `outlook.js?v=${V}`, `daystats.js?v=${V}`, 'manifest.webmanifest', 'icon.svg',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/d3-array.min.js', 'vendor/d3-contour.min.js',
  'data/wrecks.json', 'data/spots.json', 'data/rigs.json', 'data/bluetopo.json', 'data/tide_stations.json', 'data/places.json', 'data/overlays.json', 'data/bathy_2m.json', 'data/bathy_2m.bin', 'data/bathy_fl.json', 'data/bathy_fl.bin', 'data/bathy_cr.json', 'data/bathy_cr.bin'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));   // v194: never precache from the HTTP cache
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== APP && k !== DATA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function putData(req, res, minBytes = 0) {
  if (!res.ok) return;
  if (minBytes && +(res.headers.get('content-length') || 1e9) < minBytes) return;
  const c = await caches.open(DATA);
  const h = new Headers(res.headers); h.set('x-bl-saved', String(Date.now()));
  const blob = await res.clone().blob();
  if (minBytes && blob.size < minBytes) return;       // Copernicus' blank placeholder tiles: never keep one
  await c.put(req, new Response(blob, { status: res.status, headers: h }));
}
async function erddap(req) {
  const url = decodeURIComponent(req.url), pinned = !/last|latest_obs/.test(url);
  const c = await caches.open(DATA), hit = await c.match(req);
  if (hit) {
    const age = Date.now() - +(hit.headers.get('x-bl-saved') || 0);
    if (pinned) return hit;
    if (age < 2 * 3600 * 1000 && !/latest_obs/.test(url)) { fetch(req).then((r) => putData(req, r)).catch(() => {}); return hit; }
  }
  try { const r = await fetch(req); putData(req, r.clone()); return r; }
  catch (e) { return hit || new Response('offline', { status: 504, headers: { 'x-bl-offline': '1' } }); }   // v198: marked, so the app doesn't blame NOAA
}

// Saved data older than 12 days is pruned once per worker start (dated tiles and charts pile up otherwise)
let pruned = false;
async function prune() {
  if (pruned) return; pruned = true;
  const c = await caches.open(DATA), cut = Date.now() - 12 * 86400e3;
  for (const req of await c.keys()) {
    const r = await c.match(req); if (r && +(r.headers.get('x-bl-saved') || Date.now()) < cut) await c.delete(req);
  }
}
const CM_MIN = 1500;   // a fully see-through 256 px tile is a few hundred bytes (blank, or all land)
async function cmems(req) {
  setTimeout(() => prune().catch(() => {}), 20000);
  const c = await caches.open(DATA), hit = await c.match(req);
  if (hit) {
    const age = Date.now() - +(hit.headers.get('x-bl-saved') || 0);
    if (age < 6 * 3600 * 1000) return hit;
    fetch(req).then((r) => putData(req, r, CM_MIN)).catch(() => {});
    return hit;
  }
  const r = await fetch(req); putData(req, r.clone(), CM_MIN); return r;
}

async function shell(e, url) {
  const c = await caches.open(APP), ver = +url.searchParams.get('v') || 0, nav = e.request.mode === 'navigate';
  const hit = await c.match(e.request) || (ver <= +V ? await c.match(e.request, { ignoreSearch: true }) : null) || (nav ? await c.match('app') : null);
  if (hit && ver && ver <= +V) return hit;
  const net = fetch(e.request).then(async (r) => {
    if (r.ok && !r.redirected) await c.put(e.request, r.clone()).catch(() => {});      // the whole file is in before it counts as an answer
    return r;
  });
  e.waitUntil(net.catch(() => {}));
  if (!hit) return net.catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error());
  if (!nav || !navigator.onLine) { net.catch(() => {}); return hit; }
  return Promise.race([net.then((r) => (r.status >= 500 ? hit : r)), new Promise((z) => setTimeout(() => z(hit), 2500))]).catch(() => hit);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname === '/api/ais') return;   // v402: ship positions are live or nothing, never a saved copy
  if (url.pathname === '/confirm') return;   // v352: a one-time link from an email is never kept on the device
  // hourly snapshots on GitHub Pages: each file name is unique per chart, so cache first
  if (e.request.method === 'GET' && url.hostname.endsWith('github.io') && url.pathname.endsWith('.png')) {
    e.respondWith(caches.open(DATA).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // v168: Breakline's own zoomed-in tiles (1 km MUR on Pages, global daily tiles): dated, so a saved one is final;
  // their index files go to the network first and fall back to the copy the offline download saved
  const own = e.request.method === 'GET' && (url.hostname.endsWith('github.io') || url.hostname.startsWith('breakline-tiles.') && url.hostname.endsWith('.workers.dev') || (url.origin === location.origin && url.pathname.startsWith('/gt/')));
  // v172: exact-URL lookups only. ignoreSearch makes the browser scan the whole data cache, which cost ~0.7 s per tile
  // on a device with a few thousand saved files. Tile URLs never carry a query; index files are saved without one.
  if (own && url.pathname.endsWith('.gz')) {
    e.respondWith(caches.open(DATA).then(async (c) => (await c.match(url.origin + url.pathname)) || fetch(e.request)));
    return;
  }
  if (own && url.pathname.endsWith('.json') && !url.pathname.endsWith('/manifest.json')) {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match(url.origin + url.pathname)) || Response.error()));
    return;
  }
  // Copernicus map tiles: a dated tile of an observed layer never changes; model layers (forecasts) are re-run daily,
  // so use a saved copy under 6 hours old instantly and refresh older ones in the background
  if (e.request.method === 'GET' && url.hostname === 'wmts.marine.copernicus.eu' && /GetTile|GetLegend/i.test(url.search)) {
    e.respondWith(cmems(e.request)); return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/erddap/')) { e.respondWith(erddap(e.request)); return; }
  if (url.pathname.startsWith('/data/') || url.pathname.startsWith('/vendor/') || /^\/live\/.+\.png$/.test(url.pathname)) {
    // v194: this version's copy first, then the network; an offline pack's older copy (DATA cache) only when offline.
    // caches.match() searched every cache, so a device that ever saved an offline pack kept its old spots/places forever.
    e.respondWith((async () => {
      const c = await caches.open(APP), hit = await c.match(e.request); if (hit) return hit;
      try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; }
      catch (err) { return (await caches.match(e.request)) || Response.error(); }
    })());
    return;
  }
  // v468 (Tyler: "takes forever to load" coming off Wi-Fi): on a weak signal every app file waited on the network with no limit,
  // with a good copy sitting right here. A script or style of this version (or an older ?v: the precached copy is the current file)
  // comes from the device at once; the page gets 2.5 s. A newer ?v than this worker's still goes to the network.
  if (e.request.mode === 'navigate' ? /^\/app(\.html|\/)?$/.test(url.pathname) : /^\/[\w-]+\.(js|css)$/.test(url.pathname)) { e.respondWith(shell(e, url)); return; }
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(APP).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(async () => (await caches.match(e.request))
    // v199: a versioned js/css not saved under its exact URL: this version's own cache, ignoring the ?v (that cache only
    // ever holds this version's shell, so it can't hand an old app.js to a new page); page loads (/app?r=...) likewise
    || (/\.(js|css)$/.test(url.pathname) && url.search ? await (await caches.open(APP)).match(e.request, { ignoreSearch: true }) : await caches.match(e.request, { ignoreSearch: true }))
    || Response.error()));
});

// v304: push notifications (water alerts, good days, reports; api/_push.js). Tapping one opens or focuses the app at its link.
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch (x) { m = { title: 'Breakline', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Breakline', {
    body: m.body || '', tag: m.tag || undefined, renotify: !!m.tag, icon: '/apple-touch-icon.png', data: { url: m.url || '/app' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/app', self.location.origin).href;
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const t = tabs.find((c) => new URL(c.url).pathname.startsWith('/app'));
    if (t) { await t.focus(); return t.navigate ? t.navigate(url).catch(() => {}) : null; }
    return self.clients.openWindow(url);
  })());
});
