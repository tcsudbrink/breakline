// GET /api/warm: pre-load Vercel's CDN with NOAA tiles for the main fishing grounds, so even a first look at
// that water comes from the CDN (~0.1 s) instead of NOAA (5-25 s). Runs here (Vercel's East Coast region)
// rather than on GitHub, because the CDN cache is per region and this is the one East Coast boats hit.
// The prefetch Action calls it every ~10 minutes; each call works through the next slice of the tile list for
// up to ~50 s, so the whole list cycles every few hours. Tiles already on the CDN come back in a blink; only
// missing or expired ones touch NOAA, 6 at a time. Builds exactly the tile URLs app.js asks for.
const SITE = 'https://www.breaklinefishing.com';
const PER_CALL = 150, BUDGET_MS = 50000;   // v150: 150 (was 90) now that the seafloor is off the list

// ---- same as app.js ----
const q = (s) => encodeURIComponent(s);
const latRange = (w, asc) => (asc ? `(${w.s}):${w.stride}:(${w.n})` : `(${w.n}):${w.stride}:(${w.s})`);
const lonRange = (w) => `(${w.w}):${w.stride}:(${w.e})`;
const TILE_CELLS = 128, TILE_SIZES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
const r4 = (x) => +x.toFixed(4);
function tileSize(res, stride) { const want = res * stride * TILE_CELLS; return [...TILE_SIZES].reverse().find((t) => t <= want) || TILE_SIZES[0]; }
function tileWins(win, res) {
  const T = tileSize(res, win.stride), pad = res * win.stride, out = [];
  for (let a = Math.floor(win.s / T); a * T < win.n; a++) for (let b = Math.floor(win.w / T); b * T < win.e; b++) {
    out.push({ s: r4(Math.max(a * T - pad, -89.99)), n: r4(Math.min((a + 1) * T + pad, 89.99)), w: r4(b * T - pad), e: r4((b + 1) * T + pad), stride: win.stride });
  }
  return out;
}
const depthUrl = (t) => `/erddap/pfeg/griddap/ETOPO_2022_v1_15s.asc?${q(`z[${latRange(t, true)}][${lonRange(t)}]`)}`;
// the boxes app.js's own seafloor copy covers (data/depth15/index.json): no NOAA depth tiles needed there
const OWN_DEPTH = [{ s: 23, n: 46, w: -98, e: -60 }, { s: 19, n: 29, w: -86, e: -71 }];
const murUrl = (w) => `/erddap/pfeg/griddap/jplMURSST41.asc?${q(`analysed_sst[(last)][${latRange(w, true)}][${lonRange(w)}]`)}`;

let LIST = null;
async function tileList() {
  if (LIST) return LIST;
  // the fishing grounds are the quick-jump views in app.js, widened half a degree
  const app = await (await fetch(`${SITE}/app.js`)).text();
  const views = [...app.matchAll(/view: \[\[(-?[\d.]+), (-?[\d.]+)\], \[(-?[\d.]+), (-?[\d.]+)\]\]/g)]
    .map((m) => ({ s: +m[1] - 0.5, w: +m[2] - 0.5, n: +m[3] + 0.5, e: +m[4] + 0.5 }));
  const sst = new Set(), dep = new Set();
  // strides the app picks zoomed in past 8 on phones and desktops (zoomed out uses the hourly saved copy)
  for (const stride of [1, 2]) for (const v of views) for (const t of tileWins({ ...v, stride }, 0.01)) sst.add(murUrl(t));
  // v150: seafloor only for the grounds outside Breakline's own copy (the international ones). With all 10,000
  // depth tiles in one list a lap took ~23 h, so the water temp tiles expired long before they came round again.
  const own = (v) => OWN_DEPTH.some((b) => v.s + 0.5 >= b.s && v.n - 0.5 <= b.n && v.w + 0.5 >= b.w && v.e - 0.5 <= b.e);
  for (const stride of [1, 2, 3]) for (const v of views) if (!own(v)) for (const t of tileWins({ ...v, stride }, 1 / 240)) dep.add(depthUrl(t));
  LIST = { sst: [...sst], dep: [...dep] };
  return LIST;
}

// v151: PAUSED. Every tile on this list goes to NOAA's West Coast ERDDAP, which blocked Breakline's Vercel servers
// in Dec 2026; ~150 requests every 10 minutes from one address is the kind of load that gets a client blocked.
// Zoomed-in water temp (MUR) and depth now come from Breakline's own files (prefetch.py run_mur1k, data/depth15),
// so there is little left worth warming. Set WARM_ON=1 in Vercel to run it again.
// v483 (Tyler: "the new layer of the paper charts is slow"): NOAA takes 2-5 s to draw a zoomed-out chart tile nobody has asked for
// lately; after that the CDN hands it out in 0.1 s for a week. Once a day, for one hour, these calls walk the U.S. coasts' tiles
// at zooms 5-8 (another NOAA server than the one above, about 200 small pictures, and only expired ones reach it).
// The addresses must match NcLayer in app.js exactly.
export function chartTiles() {
  const R = 20037508.342789244, out = new Set();
  const dp = JSON.stringify({ ECDISParameters: { version: '10.6', DynamicParameters: { Parameter: [
    { name: 'DisplayDepthUnits', value: 3 }, { name: 'TwoDepthShades', value: 2 }, { name: 'ShallowContour', value: 1.8 },
    { name: 'SafetyContour', value: 3.7 }, { name: 'DeepContour', value: 9.1 }, { name: 'DisplayCategory', value: '1,2,4' }] } } });
  const p = { service: 'WMS', request: 'GetMap', layers: '2', styles: '', format: 'image/png', transparent: true, version: '1.3.0', display_params: dp, width: 512, height: 512, crs: 'EPSG:3857' };
  const head = `/erddap/enc/WMSServer?${Object.entries(p).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}&bbox=`;
  // s, n, w, e: Gulf, Southeast + Bahamas, Mid-Atlantic + New England, Southern California, up the West Coast, Puerto Rico, Hawaii
  const boxes = [[24, 30.5, -98, -82], [22, 34, -82, -74], [33, 45, -78, -66], [31, 35, -121, -116.5], [35, 49, -127, -121], [17, 19.5, -68, -64], [18.5, 22.5, -161, -154]];
  for (let z = 5; z <= 8; z++) {
    const n = 2 ** (z - 1), s = 2 * R / n, X = (lo) => Math.floor((lo + 180) / 360 * n), Y = (la) => Math.floor((1 - Math.asinh(Math.tan(la * Math.PI / 180)) / Math.PI) / 2 * n);
    for (const [a, b, w, e] of boxes) for (let x = X(w); x <= X(e); x++) for (let y = Y(b); y <= Y(a); y++) {
      const x0 = x * s - R, y1 = R - y * s; out.add(head + [x0, y1 - s, x0 + s, y1].map(Math.round).join(','));
    }
  }
  return [...out];
}
async function warmCharts() {
  const t0 = Date.now(), all = chartTiles(), slot = Math.floor(new Date().getUTCMinutes() / 10), per = Math.ceil(all.length / 3), mine = all.slice((slot % 3) * per, (slot % 3 + 1) * per);
  const tally = { HIT: 0, STALE: 0, MISS: 0, fail: 0 }; let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < mine.length && Date.now() - t0 < BUDGET_MS) {
      try {
        const r = await fetch(SITE + mine[next++], { headers: { 'User-Agent': 'Breakline-warm/1.0' }, signal: AbortSignal.timeout(20000) }); await r.arrayBuffer();
        const c = (r.headers.get('x-vercel-cache') || 'MISS').toUpperCase(); if (!r.ok) tally.fail++; else tally[c in tally ? c : 'MISS']++;
      } catch { tally.fail++; }
    }
  }));
  return Response.json({ list: 'charts', of: all.length, tiles: mine.length, ms: Date.now() - t0, region: process.env.VERCEL_REGION || null, ...tally }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function GET() {
  if (new Date().getUTCHours() === 8) return warmCharts();      // 3-4 AM Eastern
  if (process.env.WARM_ON !== '1') return Response.json({ paused: true, why: 'NOAA ERDDAP backoff; see api/warm.js' }, { headers: { 'Cache-Control': 'no-store' } });
  const t0 = Date.now(), L = await tileList();
  // v150: calls alternate: water temp tiles (which expire after 6 h) on even 10-minute marks, a lap every ~3.5 h;
  // the never-changing international seafloor on odd ones
  const tick = Math.floor(Date.now() / 600000), list = tick % 2 ? L.dep : L.sst;
  const slots = Math.ceil(list.length / PER_CALL), slot = Math.floor(tick / 2) % slots;
  const mine = list.slice(slot * PER_CALL, slot * PER_CALL + PER_CALL);
  const tally = { HIT: 0, STALE: 0, MISS: 0, fail: 0, skipped: 0 };
  let next = 0; const errs = new Set();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < mine.length) {
      const u = mine[next++];
      if (Date.now() - t0 > BUDGET_MS) { tally.skipped++; continue; }
      try {
        const r = await fetch(SITE + u, { headers: { 'User-Agent': 'Breakline-warm/1.0' }, signal: AbortSignal.timeout(Math.max(5000, BUDGET_MS - (Date.now() - t0))) });
        await r.arrayBuffer();
        const c = (r.headers.get('x-vercel-cache') || 'MISS').toUpperCase();
        if (!r.ok && r.status !== 404) { tally.fail++; errs.add(`HTTP ${r.status}`); } else tally[c in tally ? c : 'MISS']++;
      } catch (e) { tally.fail++; errs.add(String(e.name || e.message).slice(0, 60)); }
    }
  }));
  return Response.json({ list: tick % 2 ? 'depth' : 'sst', slot, of: slots, tiles: mine.length, total: list.length, ms: Date.now() - t0, region: process.env.VERCEL_REGION || null, ...tally, errors: [...errs] },
    { headers: { 'Cache-Control': 'no-store' } });
}
