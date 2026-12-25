/* Breakline 3-D bottom (v229). Loaded the first time someone opens it.
 * Depth, finest first, each read straight from the source by the browser:
 *   1. NOAA BlueTopo: survey-built depth for US waters, 2 to 16 m cells, cloud-optimized GeoTIFFs read a block at a time
 *      (data/bluetopo.json = the tile list). Its source table also says which cells came from a full sonar survey and
 *      which were filled in between old soundings.
 *   2. NOAA NCEI sonar mosaics: the gridded surveys (BAG) and raw multibeam (~90 m, worldwide), laid over water the first source only filled in.
 *   3. GMRT (Lamont-Doherty): multibeam sonar for the rest of the world, ~60 to 100 m where a ship has mapped it.
 *   3b. v275: volunteer boat sonar (NOAA Crowdsourced Bathymetry, gridded by csb.py to ~110 m cells on our tile bucket):
 *      where the bottom was only filled in, the surface is nudged toward what boats really read, smoothly, never over a survey.
 *   4. NOAA NCEI DEM mosaic: everywhere, coarse offshore. It answers in half a second, so it draws first and the others sharpen it.
 */
(() => {
'use strict';
const S3 = 'https://noaa-ocs-nationalbathymetry-pds.s3.amazonaws.com/';
const NCEI = 'https://gis.ngdc.noaa.gov/arcgis/rest/services/', DEM = 'DEM_mosaics/DEM_all', BAG = 'bag_bathymetry', MB = 'multibeam_mosaic';
const GMRT = 'https://www.gmrt.org/services/GridServer';
const CSB = 'https://breakline-tiles.tcsudbrink.workers.dev/csb/';
const FM = 1.8288, D2R = Math.PI / 180, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrap = (lo) => ((((lo + 180) % 360) + 360) % 360) - 180;
// v275: every request gets its own time limit, so a stalled server falls back to the next source instead of leaving
// "Loading the bottom…" up for minutes (Tyler, Dec 11: NOAA's image server hung)
const within = (sig, ms) => { try { return AbortSignal.any([sig, AbortSignal.timeout(ms)].filter(Boolean)); } catch (e) { return sig; } };

// ---------- lat/lon to UTM meters (GRS80) ----------
function utm(lat, lon, zone) {
  const a = 6378137, f = 1 / 298.257222101, k0 = 0.9996, e2 = f * (2 - f), ep = e2 / (1 - e2), ph = lat * D2R, l = (lon - (zone * 6 - 183)) * D2R;
  const s = Math.sin(ph), c = Math.cos(ph), t = Math.tan(ph) ** 2, N = a / Math.sqrt(1 - e2 * s * s), C = ep * c * c, A = c * l;
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * ph - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * ph)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * ph) - 35 * e2 ** 3 / 3072 * Math.sin(6 * ph));
  return [500000 + k0 * N * (A + (1 - t + C) * A ** 3 / 6 + (5 - 18 * t + t * t + 72 * C - 58 * ep) * A ** 5 / 120),
    k0 * (M + N * Math.tan(ph) * (A * A / 2 + (5 - t + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * t + t * t + 600 * C - 330 * ep) * A ** 6 / 720))];
}

// ---------- a small reader for NOAA's GeoTIFFs: only the header and the blocks under the box ----------
const inflate = async (buf) => new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
async function range(url, a, n, sig) {
  const r = await fetch(url, { headers: { Range: `bytes=${a}-${a + n - 1}` }, signal: within(sig, 15000) });
  if (r.status === 206) return r.arrayBuffer();
  try { r.body?.cancel(); } catch { /* done with it */ }
  const e = new Error(`tile ${r.status}`); e.status = r.status; throw e;
}
const HEADS = new Map();
async function tiff(url, sig) {
  if (HEADS.has(url)) return HEADS.get(url);
  let buf = await range(url, 0, 65536, sig), dv = new DataView(buf), geo = null;
  if (dv.getUint16(0) !== 0x4949 || dv.getUint16(2, true) !== 42) throw new Error('not a tiff');
  const lv = [], want = [256, 257, 259, 277, 317, 322, 323, 324, 325, 33550, 33922]; let at = dv.getUint32(4, true);
  while (at && at + 2 <= buf.byteLength) {
    const n = dv.getUint16(at, true), T = {};
    for (let i = 0; i < n; i++) {
      const p = at + 2 + i * 12, tag = dv.getUint16(p, true), ty = dv.getUint16(p + 2, true), cnt = dv.getUint32(p + 4, true), sz = { 1: 1, 3: 2, 4: 4, 12: 8 }[ty];
      if (!sz || !want.includes(tag)) continue;
      let o = p + 8;
      if (sz * cnt > 4) { o = dv.getUint32(p + 8, true); if (o + sz * cnt > buf.byteLength) { buf = await range(url, 0, o + sz * cnt + 65536, sig); dv = new DataView(buf); } }
      T[tag] = Array.from({ length: cnt }, (_, k) => (ty === 3 ? dv.getUint16(o + k * 2, true) : ty === 4 ? dv.getUint32(o + k * 4, true) : ty === 12 ? dv.getFloat64(o + k * 8, true) : dv.getUint8(o + k)));
    }
    if (T[33550]) geo = { res: T[33550][0], x0: T[33922][3], y0: T[33922][4] };
    if (T[324]) lv.push({ w: T[256][0], h: T[257][0], bw: T[322][0], bh: T[323][0], off: T[324], len: T[325], bands: T[277]?.[0] || 1, comp: T[259][0], pred: T[317]?.[0] || 1 });
    at = dv.getUint32(at + 2 + n * 12, true);
  }
  if (!geo || !lv.length || ![8, 32946].includes(lv[0].comp) || lv[0].pred !== 1) throw new Error('unexpected tiff');
  const h = { url, lv, ...geo, blocks: new Map() };
  HEADS.set(url, h); if (HEADS.size > 12) HEADS.delete(HEADS.keys().next().value);
  return h;
}
function block(h, li, b, sig) {
  const k = `${li}/${b}`; if (h.blocks.has(k)) return h.blocks.get(k);
  const L = h.lv[li], p = (async () => {
    if (!L.len[b]) return null;
    const u = await inflate(await range(h.url, L.off[b], L.len[b], sig)), n = L.bw * L.bh, f = new Float32Array(u.buffer, 0, n * L.bands), z = new Float32Array(n), c = new Int32Array(n);
    for (let i = 0; i < n; i++) { const v = f[i * L.bands]; z[i] = v > -12000 && v < 9000 ? v : NaN; const s = L.bands > 2 ? f[i * L.bands + 2] : 0; c[i] = s > 0 ? s : 0; }
    return { z, c };
  })();
  p.catch(() => h.blocks.delete(k)); h.blocks.set(k, p); if (h.blocks.size > 24) h.blocks.delete(h.blocks.keys().next().value);
  return p;
}

// ---------- which cells were really surveyed (the tile's source table) ----------
const SRC = new Map();
function sources(url, sig) {
  if (SRC.has(url)) return SRC.get(url);
  const p = (async () => {
    const d = new DOMParser().parseFromString(await (await fetch(`${url}.aux.xml`, { signal: within(sig, 10000) })).text(), 'text/xml'), t = d.querySelector('GDALRasterAttributeTable'), m = new Map(); if (!t) return m;
    const N = [...t.querySelectorAll('FieldDefn > Name')].map((x) => x.textContent), iv = N.indexOf('value'), ic = N.indexOf('bathy_coverage'), iy = N.indexOf('survey_date_end'), id = N.indexOf('source_survey_id');
    for (const r of t.querySelectorAll('Row')) { const f = r.querySelectorAll('F'); 
      // sonar = multibeam or lidar that covered the bottom. Old lead-line and single-beam surveys, and anything named ".interpolated", were filled in between soundings
      const name = f[id]?.textContent || '', y = +(f[iy]?.textContent || '').slice(0, 4) || 0, gm = /^GMRT/.test(name);
      m.set(+f[iv]?.textContent, { full: gm || (y >= 1985 && !/interp|generaliz/i.test(name) && (+f[ic]?.textContent === 1 || /upsampled|_MB_/.test(name))), yr: gm ? 0 : y });
    }
    return m;
  })();
  p.catch(() => SRC.delete(url)); SRC.set(url, p); return p;
}

let IDX = null;
const index = () => { IDX ||= fetch('data/bluetopo.json', { signal: within(null, 12000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((d) => d.rows).catch((e) => { IDX = null; throw e; }); return IDX; };
const urlOf = (r) => `${S3}BlueTopo/${r[0]}/BlueTopo_${r[0]}_${r[1]}.tiff`;
// a tile that was re-issued since the list was made has a new date in its name: ask for the current one
async function openTile(r, sig) {
  try { return await tiff(urlOf(r), sig); } catch (e) {
    if (e.status !== 404 && e.status !== 403) throw e;
    const x = await (await fetch(`${S3}?list-type=2&prefix=BlueTopo/${r[0]}/`, { signal: within(sig, 10000) })).text(), m = [...x.matchAll(/_(\d{8})\.tiff</g)].pop(); if (!m) throw e;
    r[1] = +m[1]; return tiff(urlOf(r), sig);
  }
}

// ---------- fill a square box of N x N heights (m, negative = under water). Row 0 is the south edge ----------
function boxOf(lat, lon, nm, N) {
  const dLat = nm / 60 / (N - 1), dLon = dLat / Math.max(0.2, Math.cos(lat * D2R));
  return { lat, lon, nm, N, dLat, dLon, s: lat - nm / 120, w: lon - dLon * (N - 1) / 2, cell: nm * 1852 / (N - 1) };
}
function bil(v, nx, ny, x, y) {
  const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= nx || j >= ny) return NaN;
  const i1 = Math.min(nx - 1, i + 1), j1 = Math.min(ny - 1, j + 1), a = x - i, b = y - j;
  const q = v[j * nx + i] * (1 - a) * (1 - b) + v[j * nx + i1] * a * (1 - b) + v[j1 * nx + i] * (1 - a) * b + v[j1 * nx + i1] * a * b;
  return q === q ? q : v[(b > 0.5 ? j1 : j) * nx + (a > 0.5 ? i1 : i)];
}
async function fromNcei(svc, B, sig) {
  const N = B.N, w = wrap(B.w), e = w + B.dLon * (N - 1), n = B.s + B.dLat * (N - 1), hx = B.dLon / 2, hy = B.dLat / 2;
  const r = await fetch(`${NCEI}${svc}/ImageServer/exportImage?bbox=${(w - hx).toFixed(6)},${(B.s - hy).toFixed(6)},${(e + hx).toFixed(6)},${(n + hy).toFixed(6)}&bboxSR=4326&imageSR=4326&size=${N},${N}&format=bsq&pixelType=F32&interpolation=RSP_CubicConvolution&f=image`, { signal: within(sig, svc === DEM ? 10000 : 14000) });
  const buf = await r.arrayBuffer(); if (buf.byteLength < N * N * 4) throw new Error('no depth');
  const raw = new Float32Array(buf, 0, N * N), z = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = raw[(N - 1 - j) * N + i]; z[j * N + i] = Math.abs(v) < 12000 && (svc === DEM || v < -1) ? v : NaN; }
  return z;
}
// lay real sonar over water that was only filled in. The last few cells blend into what's there, so a small difference
// between two surveys doesn't turn into a ledge that isn't real
function lay(F, src, shallowest) {
  const N = Math.sqrt(F.z.length), use = new Uint8Array(N * N), E = 8; let n = 0;
  for (let k = 0; k < use.length; k++) if (!F.ok[k] && src[k] < shallowest && (F.z[k] !== F.z[k] || Math.abs(src[k] - F.z[k]) < Math.max(40, -0.5 * F.z[k]))) { use[k] = E; n++; }
  if (!n) return 0;
  for (let e = 1; e < E; e++) { const was = use.slice(); for (let k = 0; k < use.length; k++) if (was[k] === E) { const i = k % N; if ((i && was[k - 1] < E) || (i < N - 1 && was[k + 1] < E) || (k >= N && was[k - N] < E) || (k + N < use.length && was[k + N] < E)) use[k] = e; } }
  for (let k = 0; k < use.length; k++) if (use[k]) { const w = use[k] / E; F.z[k] = F.z[k] === F.z[k] ? F.z[k] * (1 - w) + src[k] * w : src[k]; if (w > 0.4) { F.ok[k] = 1; if (F.yr) F.yr[k] = 0; } }
  return n;
}

// ---------- v275: volunteer boat sonar ----------
let csbIdx = null; const csbTiles = new Map();
const csbIndex = () => (csbIdx ||= fetch(`${CSB}index.json`, { signal: within(null, 8000) }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.csb || null).catch(() => { csbIdx = null; return null; }));
function csbTile(ver, name) {
  const key = `${ver}/${name}`; if (csbTiles.has(key)) return csbTiles.get(key);
  const p = fetch(`${CSB}${key}.gz`, { signal: within(null, 10000) }).then((r) => { if (!r.ok) throw new Error(`csb ${r.status}`); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); })
    .then((b) => new DataView(b)).catch((e) => { csbTiles.delete(key); throw e; });
  csbTiles.set(key, p); if (csbTiles.size > 40) csbTiles.delete(csbTiles.keys().next().value);
  return p;
}
// the boat soundings that fall in the box: z (m, negative down; NaN where no boat has been), one value per box cell
async function fromCsb(B, sig) {
  if (typeof DecompressionStream === 'undefined') return null;
  const ix = await csbIndex(); if (!ix || sig?.aborted) return null;
  const N = B.N, w = wrap(B.w), e = w + B.dLon * (N - 1), n = B.s + B.dLat * (N - 1), want = [];
  for (let a = Math.floor(B.s); a <= Math.floor(n); a++) for (let b = Math.floor(w); b <= Math.floor(e); b++) if (ix.tiles[`${a}_${b}`]) want.push([a, b]);
  if (!want.length) return null;
  const sum = new Float32Array(N * N), cnt = new Float32Array(N * N); let hits = 0;
  for (const [a, b] of want) {
    const dv = await csbTile(ix.ver, `${a}_${b}`).catch(() => null); if (!dv || sig?.aborted) continue;
    for (let o = 0; o + 7 <= dv.byteLength; o += 7) {
      const la = a + (dv.getUint16(o, true) + 0.5) / 1000, lo = b + (dv.getUint16(o + 2, true) + 0.5) / 1000;
      const x = Math.round((lo - w) / B.dLon), y = Math.round((la - B.s) / B.dLat); if (x < 0 || y < 0 || x >= N || y >= N) continue;
      const k = y * N + x, c = Math.min(10, dv.getUint8(o + 6)); sum[k] -= dv.getUint16(o + 4, true) / 10 * c; cnt[k] += c; hits++;
    }
  }
  if (!hits) return null;
  const z = new Float32Array(N * N).fill(NaN); for (let k = 0; k < z.length; k++) if (cnt[k]) z[k] = sum[k] / cnt[k];
  return { z, hits };
}
// nudge the filled-in bottom toward the boat soundings. Boats run lines, so the differences are spread a few hundred
// metres either side and faded out, instead of pasting tracks in (that would shade as stripes that aren't on the bottom).
// Cells a full survey mapped (F.ok) are never touched. Returns the share of filled-in water that moved.
function nudge(F, C, cell) {
  const N = Math.sqrt(F.z.length), r = Math.max(2, Math.round(250 / cell)), d = new Float32Array(N * N), m = new Float32Array(N * N);
  let n = 0; for (let k = 0; k < d.length; k++) { const c = C.z[k], f = F.z[k]; if (!F.ok[k] && c === c && c < -1 && f === f && Math.abs(c - f) < Math.max(40, -0.5 * f)) { d[k] = c - f; m[k] = 1; n++; } }
  if (n < 3) return 0;
  const blur = (v) => { const t = new Float32Array(v.length), q = 2 * r + 1;
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < N; j++) { let s = 0; for (let i = -r; i <= r; i++) s += v[j * N + clamp(i, 0, N - 1)]; for (let i = 0; i < N; i++) { t[j * N + i] = s / q; s += v[j * N + Math.min(N - 1, i + r + 1)] - v[j * N + Math.max(0, i - r)]; } }
      for (let i = 0; i < N; i++) { let s = 0; for (let j = -r; j <= r; j++) s += t[clamp(j, 0, N - 1) * N + i]; for (let j = 0; j < N; j++) { v[j * N + i] = s / q; s += t[Math.min(N - 1, j + r + 1) * N + i] - t[Math.max(0, j - r) * N + i]; } }
    }
    return v; };
  blur(d); blur(m);
  let moved = 0, open = 0;
  for (let k = 0; k < d.length; k++) { if (F.ok[k] || F.z[k] !== F.z[k] || F.z[k] > -0.3) continue; open++; const W = m[k]; if (W > 1e-4) { const a = Math.min(1, W * (2 * r + 1)); F.z[k] += a * d[k] / W; if (a > 0.5) moved++; } }
  return open ? moved / open : 0;
}

async function fromGmrt(B, sig) {
  const N = B.N, w0 = wrap(B.w), p = 0.01;
  const get = async (layer) => {
    const q = new URLSearchParams({ minlongitude: (w0 - p).toFixed(4), maxlongitude: (w0 + B.dLon * (N - 1) + p).toFixed(4), minlatitude: (B.s - p).toFixed(4), maxlatitude: (B.s + B.dLat * (N - 1) + p).toFixed(4), format: 'esriascii', resolution: B.nm > 14 ? 'high' : 'max', layer });
    const r = await fetch(`${GMRT}?${q}`, { signal: within(sig, 15000) }); if (!r.ok) throw new Error(`gmrt ${r.status}`);
    const L = (await r.text()).split(/\r?\n/), H = {}; let k = 0;
    while (/^(ncols|nrows|xll|yll|cell|nodata)/i.test(L[k] || '')) { const [a, b] = L[k++].trim().split(/\s+/); H[a.toLowerCase()] = +b; }
    const nx = H.ncols, ny = H.nrows, v = new Float32Array(nx * ny).fill(NaN); if (!(nx > 1 && ny > 1)) throw new Error('gmrt: no grid');
    for (let j = 0; j < ny; j++) { const row = (L[k + j] || '').trim().split(/\s+/); for (let i = 0; i < nx; i++) { const x = parseFloat(row[i]); if (Math.abs(x) < 12000) v[(ny - 1 - j) * nx + i] = x; } }
    return { nx, ny, v, cs: H.cellsize, w: H.xllcorner + H.cellsize / 2, s: H.yllcorner + H.cellsize / 2 };
  };
  // "topo-mask" keeps only what a ship's sonar really mapped; "topo" fills the rest from satellite estimates
  const [G, M] = await Promise.all([get('topo'), get('topo-mask').catch(() => null)]), z = new Float32Array(N * N).fill(NaN), ok = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const la = B.s + j * B.dLat, lo = w0 + i * B.dLon; z[j * N + i] = bil(G.v, G.nx, G.ny, (lo - G.w) / G.cs, (la - G.s) / G.cs);
    if (M) { const a = Math.round((lo - M.w) / M.cs), b = Math.round((la - M.s) / M.cs); if (a >= 0 && b >= 0 && a < M.nx && b < M.ny && M.v[b * M.nx + a] === M.v[b * M.nx + a]) ok[j * N + i] = 1; }
  }
  return { z, ok };
}
async function fromBlue(B, sig) {
  const rows = await index(), N = B.N, w0 = wrap(B.w), w = w0 * 1000, e = w + B.dLon * (N - 1) * 1000, s = B.s * 1000, n = s + B.dLat * (N - 1) * 1000;
  const hit = rows.filter((r) => r[4] < e && r[6] > w && r[5] < n && r[7] > s).sort((a, b) => a[3] - b[3]).slice(0, 24); if (!hit.length) return null;
  const parts = await Promise.all(hit.map(async (r) => {
    try {
      const h = await openTile(r, sig), L0 = h.lv[0]; let li = 0; while (li + 1 < h.lv.length && h.res * L0.w / h.lv[li + 1].w <= B.cell * 1.15) li++;
      const L = h.lv[li], rx = h.res * L0.w / L.w, ry = h.res * L0.h / L.h, across = Math.ceil(L.w / L.bw), need = new Set(), cells = [], id = (x, y) => Math.floor(y / L.bh) * across + Math.floor(x / L.bw);
      for (let j = 0; j < N; j++) {
        const la = B.s + j * B.dLat; if (la * 1000 < r[5] - 2 || la * 1000 > r[7] + 2) continue;
        for (let i = 0; i < N; i++) {
          const lo = w0 + i * B.dLon; if (lo * 1000 < r[4] - 2 || lo * 1000 > r[6] + 2) continue;
          const [x, y] = utm(la, lo, r[2]); let px = (x - h.x0) / rx - 0.5, py = (h.y0 - y) / ry - 0.5; if (px < -0.5 || py < -0.5 || px > L.w - 0.5 || py > L.h - 0.5) continue;
          px = clamp(px, 0, L.w - 1); py = clamp(py, 0, L.h - 1); cells.push(j * N + i, px, py);
          const a = Math.floor(px), b = Math.floor(py), a1 = Math.min(L.w - 1, a + 1), b1 = Math.min(L.h - 1, b + 1); need.add(id(a, b)).add(id(a1, b)).add(id(a, b1)).add(id(a1, b1));
        }
      }
      if (!cells.length) return null;
      const bl = new Map(), T = sources(h.url, sig).catch(() => null);
      await Promise.all([...need].map(async (b) => bl.set(b, await block(h, li, b, sig))));
      return { L, cells, bl, id, T: await T, res: r[3] };
    } catch (err) { if (err.name === 'AbortError') throw err; console.warn('3-D bottom tile', err.message); return null; }
  }));
  const z = new Float32Array(N * N).fill(NaN), ok = new Uint8Array(N * N), yr = new Uint16Array(N * N); let res = 0;
  // finest tile first; a coarser one only fills gaps, or replaces filled-in water with a real survey
  for (const P of parts) {
    if (!P) continue; const { L, cells, bl, id, T } = P; let used = 0;
    const at = (x, y, f) => { x = Math.min(x, L.w - 1); y = Math.min(y, L.h - 1); const b = bl.get(id(x, y)); return b ? b[f][(y % L.bh) * L.bw + (x % L.bw)] : NaN; };
    for (let q = 0; q < cells.length; q += 3) {
      const k = cells[q]; if (ok[k]) continue;
      const x = cells[q + 1], y = cells[q + 2], i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, have = z[k] === z[k], o = T?.get(at(Math.round(x), Math.round(y), 'c')); if (have && !o?.full) continue;
      let v = at(i, j, 'z') * (1 - a) * (1 - b) + at(i + 1, j, 'z') * a * (1 - b) + at(i, j + 1, 'z') * (1 - a) * b + at(i + 1, j + 1, 'z') * a * b; if (v !== v) v = at(Math.round(x), Math.round(y), 'z');
      if (v !== v) continue;
      z[k] = v; ok[k] = o?.full ? 1 : 0; yr[k] = o?.yr || 0; used++;
    }
    if (used > N * N * 0.15 && !res) res = P.res;
  }
  let have = 0; for (const v of z) if (v === v) have++;
  return have ? { z, ok, yr, res: res || hit[0][3], have } : null;
}

// ---------- WebGL ----------
const VS = `#version 300 es
in vec2 p; in float h; in vec2 g; in float o; uniform mat4 M; uniform float ex, mid, span; out float d; out vec2 gr; out float ok;
void main(){ d=h; gr=g; ok=o; gl_Position=M*vec4(p.x, (h-mid)/span*ex, p.y, 1.); }`;
const FS = `#version 300 es
precision highp float; in float d; in vec2 gr; in float ok; uniform float lo, hi, every, ex, steep, showSrc; out vec4 c;
vec3 ramp(float t){ vec3 a[7]=vec3[7](vec3(.16,.10,.34),vec3(.12,.24,.60),vec3(.07,.47,.75),vec3(.13,.69,.66),vec3(.53,.82,.42),vec3(.98,.84,.35),vec3(.96,.50,.24)); float x=clamp(t,0.,1.)*6.; int i=int(min(floor(x),5.)); return mix(a[i],a[i+1],x-float(i)); }
void main(){
  vec3 k = d>0. ? vec3(.36,.38,.36) : ramp((d-lo)/max(hi-lo,.01));
  float s=length(gr);
  if(steep>.5 && d<=0.) k = mix(vec3(.16,.22,.32), mix(vec3(.98,.82,.30),vec3(.95,.22,.16),clamp((s-.06)/.22,0.,1.)), clamp((s-.015)/.045,0.,1.));
  vec3 n=normalize(vec3(-gr.x*ex,1.,-gr.y*ex)), L=normalize(vec3(-.62,.72,-.42));
  k*=.34+.86*max(dot(n,L),0.);
  if(every>0. && d<0.){ float f=d/every, w=fwidth(f); if(w<.45){ float a=1.-smoothstep(0.,1.3,abs(fract(f-.5)-.5)/w); k=mix(k,vec3(.02,.05,.10),a*.55); } }
  if(showSrc>.5 && ok<.5 && d<0.){ float l=dot(k,vec3(.3,.59,.11)); k=mix(vec3(l),k,.12)*.62; }
  c=vec4(k,1.);
}`;
const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };

const CSS = `#b3d{position:fixed;inset:0;z-index:3000;background:radial-gradient(120% 90% at 50% 20%,#12263d,#070d16 75%);color:#e8f0f8;display:flex;flex-direction:column;font:14px/1.35 system-ui,sans-serif;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
#b3d canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none}#b3d .gl{cursor:grab}#b3d .ov{pointer-events:none}
#b3d header{position:relative;z-index:2;display:flex;gap:10px;align-items:flex-start;padding:10px 12px;pointer-events:none}#b3d header>div{flex:1;min-width:0;text-shadow:0 1px 4px #000}#b3d header button{pointer-events:auto}
#b3d h2{margin:0;font-size:17px;color:#fff}#b3d .src{margin:2px 0 0;font-size:13px;color:#c3d2e2;max-width:46em}
#b3d button{font:600 14px system-ui,sans-serif;min-height:40px;padding:8px 12px;border-radius:9px;border:1px solid #35506e;background:#13243aee;color:#eaf3fb;cursor:pointer;white-space:nowrap}
#b3d button:focus-visible,#b3d input:focus-visible{outline:3px solid #6cc7ff;outline-offset:2px}#b3d canvas:focus-visible{outline:3px solid #6cc7ff;outline-offset:-4px}
#b3d button.on{background:#38bdf8;border-color:#38bdf8;color:#04121f}#b3d button.x{display:flex;align-items:center;gap:7px;min-height:46px;padding:0 15px 0 12px;background:#fff;border-color:#fff;color:#07111d;font-size:15px;box-shadow:0 2px 12px #000a}#b3d .x b{font-size:26px;line-height:1;font-weight:700}#b3d button.x{font-size:15px!important}#b3d button.x::before,#b3d button.x::after{content:none}
#b3d .stage{position:absolute;inset:0}#b3d footer{position:relative;z-index:2;margin-top:auto;padding:8px 12px 12px;display:flex;flex-direction:column;gap:8px;pointer-events:none}#b3d footer button,#b3d footer input{pointer-events:auto}
#b3d .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;text-shadow:0 1px 4px #000}#b3d .row>span{color:#c3d2e2;font-size:13px}
#b3d .tip{align-self:center;background:#0b1727f2;border:1px solid #35506e;border-radius:10px;padding:8px 12px;display:flex;gap:10px;align-items:center;max-width:min(34em,94vw)}#b3d .tip[hidden]{display:none}#b3d .tip b{font-size:15px;color:#fff}
#b3d input[type=range]{flex:1;min-width:80px;max-width:240px;accent-color:#38bdf8;height:30px;margin:0}#b3d .key{height:10px;border-radius:5px;flex:1;min-width:60px;max-width:240px;background:linear-gradient(90deg,#f5803d,#fad659,#87d16b,#21b0a8,#1278bf,#1f3d99,#291a57)}
#b3d .msg{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;font-size:16px;text-align:center;padding:24px}#b3d .msg[hidden]{display:none}
@media (max-width:640px){#b3d footer{gap:6px;padding:6px 8px 8px}#b3d button{padding:7px 9px;font-size:13px}#b3d header{padding:8px 8px 8px 12px}#b3d h2{font-size:16px}#b3d .row{flex-wrap:nowrap}#b3d .sizes>span{display:none}#b3d .row button{flex:1}}`;

let V = null;
function close() {
  if (!V) return;
  const v = V; V = null; v.ac.abort(); cancelAnimationFrame(v.raf); removeEventListener('resize', v.onSize); document.removeEventListener('keydown', v.onKey, true);
  v.gl?.getExtension('WEBGL_lose_context')?.loseContext(); v.el.remove(); if (v.back?.isConnected) v.back.focus?.({ preventScroll: true });
}

// o: { lat, lon, title, here, nm, tx, fm(fathoms)->text, ll(lat,lon)->text, step(range in fathoms)->fathoms per line, pins(box)->[{lat,lon,name,kind}], info(lat,lon)->text, go(lat,lon) }
function open(o) {
  close();
  const tx = o.tx, el = document.createElement('section'); el.id = 'b3d'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', tx('3-D bottom'));
  if (!document.getElementById('b3dCss')) { const s = document.createElement('style'); s.id = 'b3dCss'; s.textContent = CSS; document.head.append(s); }
  const SIZES = [1, 3, 6, 12, 25], nm0 = SIZES.includes(o.nm) ? o.nm : 6;
  el.innerHTML = `<div class="stage"><canvas class="gl" tabindex="0"></canvas><canvas class="ov"></canvas></div><div class="msg" role="status"></div>
   <header><div><h2></h2><p class="src" aria-live="polite"></p></div><button type="button" class="x"><b aria-hidden="true">&times;</b>${tx('Close')}</button></header>
   <footer><div class="tip" hidden><div><b></b><br><span></span></div><button type="button" class="tgo">${tx('Show on chart')}</button></div>
    <div class="row sizes"><span>${tx('Width')}</span>${SIZES.map((n) => `<button type="button" data-nm="${n}">${n} nm</button>`).join('')}</div>
    <div class="row"><button type="button" class="bs">${tx('Steep spots')}</button><button type="button" class="bv">${tx('What was surveyed')}</button><button type="button" class="bt">${tx('Top view')}</button></div>
    <div class="row"><span class="exl"></span><input type="range" class="ex" min="0" max="100" value="50" aria-label="${tx('Height stretch')}"><span class="k0"></span><i class="key"></i><span class="k1"></span></div></footer>`;
  document.body.append(el);
  const $ = (q) => el.querySelector(q), cv = $('.gl'), ov = $('.ov'), gl = cv.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  const N = Math.min(innerWidth, innerHeight) < 640 ? 260 : 360, cam = { yaw: 0.5, pit: 0.72, dist: 1.75, x: 0, z: 0 };
  let B = null, Z = null, OK = null, YR = null, GR = null, lo = -1, hi = 0, mid = 0, exA = 1, steep = false, showSrc = false, pins = [], pick = null, cnt = 0, info = {}, M = null, dpr = 1, run = 0;
  V = { el, gl, ac: new AbortController(), back: document.activeElement, raf: 0 };
  const kick = () => { if (V?.el === el && !V.raf) V.raf = requestAnimationFrame(() => { if (V?.el === el) { V.raf = 0; draw(); } }); };
  const zoom = (k) => { cam.dist = clamp(cam.dist * k, 0.3, 4); kick(); };
  const pan = (dx, dy) => { const k = cam.dist / innerHeight, c = Math.cos(cam.yaw), s = Math.sin(cam.yaw); cam.x = clamp(cam.x - (dx * c + dy * s) * k, -0.6, 0.6); cam.z = clamp(cam.z - (-dx * s + dy * c) * k, -0.6, 0.6); kick(); };
  $('h2').textContent = o.title || tx('3-D bottom'); $('.x').onclick = close;
  V.onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') { const f = [...el.querySelectorAll('button,input,canvas.gl')].filter((b) => b.getClientRects().length), k = f.indexOf(document.activeElement); e.preventDefault(); f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); return; }
    if (document.activeElement !== cv) return;
    const m = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.07], ArrowDown: [0, -0.07] }[e.key];
    if (m) { cam.yaw += m[0]; cam.pit = clamp(cam.pit + m[1], 0.12, 1.55); kick(); e.preventDefault(); } else if (e.key === '+' || e.key === '=') zoom(0.85); else if (e.key === '-') zoom(1.18);
  };
  document.addEventListener('keydown', V.onKey, true); $('.x').focus({ preventScroll: true });
  if (!gl) { $('.msg').textContent = tx("This device can't draw 3-D."); $('footer').hidden = true; return; }

  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error('3-D bottom shader', gl.getShaderInfoLog(x)); return x; };
  const P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(P); gl.useProgram(P);
  const U = (n) => gl.getUniformLocation(P, n), buf = {};
  for (const [k, sz] of [['p', 2], ['h', 1], ['g', 2], ['o', 1]]) { const l = gl.getAttribLocation(P, k); buf[k] = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf[k]); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 0, 0); }
  {
    const a = new Float32Array(N * N * 2), ix = new Uint32Array((N - 1) * (N - 1) * 6);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i; a[k * 2] = i / (N - 1) - 0.5; a[k * 2 + 1] = 0.5 - j / (N - 1);
      if (i < N - 1 && j < N - 1) { ix.set([k, k + 1, k + N, k + 1, k + N + 1, k + N], cnt); cnt += 6; }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.p); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
  }
  gl.enable(gl.DEPTH_TEST);

  const exOf = () => Math.max(1, exA * 2 ** ((+$('.ex').value - 50) / 18));            // the middle = the height that reads best for this box
  const zAt = (lat, lon) => bil(Z, N, N, (lon - B.w) / B.dLon, (lat - B.s) / B.dLat);
  function setZ(z, ok, yr) {
    // fill pinholes from next door, then smooth lightly so survey noise doesn't sparkle
    for (let pass = 0; pass < 60; pass++) {
      const c = z.slice(); let left = 0;
      for (let k = 0; k < z.length; k++) if (c[k] !== c[k]) { const i = k % N; let s = 0, n = 0; for (const m of [i ? k - 1 : -1, i < N - 1 ? k + 1 : -1, k - N, k + N]) if (m >= 0 && m < z.length && c[m] === c[m]) { s += c[m]; n++; } if (n) z[k] = s / n; else left++; }
      if (!left) break;
    }
    const sm = new Float32Array(N * N), g = new Float32Array(N * N * 2), c = B.cell;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let s = 0, w = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const y = j + b, x = i + a; if (x < 0 || y < 0 || x >= N || y >= N) continue; const v = z[y * N + x]; if (v !== v) continue; const q = (2 - Math.abs(a)) * (2 - Math.abs(b)); s += v * q; w += q; }
      sm[j * N + i] = w ? s / w : 0;
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1), d = Math.max(0, j - 1), e = Math.min(N - 1, j + 1), k = (j * N + i) * 2;
      g[k] = (sm[j * N + b] - sm[j * N + a]) / ((b - a) * c); g[k + 1] = -(sm[e * N + i] - sm[d * N + i]) / ((e - d) * c);
    }
    Z = sm; OK = ok; YR = yr; GR = g;
    const w = []; for (let k = 0; k < sm.length; k += 3) if (sm[k] < -0.3) w.push(sm[k]);
    w.sort((a, b) => a - b); const at = (p) => w[Math.floor((w.length - 1) * p)];
    lo = w.length ? at(0.005) : -1; hi = w.length ? at(0.995) : 0; if (hi - lo < 1) { lo -= 0.5; hi += 0.5; } mid = (lo + hi) / 2;
    exA = clamp(0.2 * B.nm * 1852 / (hi - lo), 1, 120);
    for (const [k, v] of [['h', sm], ['g', g], ['o', Float32Array.from(ok)]]) { gl.bindBuffer(gl.ARRAY_BUFFER, buf[k]); gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW); }
    pins = o.pins({ s: B.s, n: B.s + B.dLat * (N - 1), w: B.w, e: B.w + B.dLon * (N - 1), lat: B.lat, lon: B.lon, nm: B.nm });
    $('.k0').textContent = o.fm(Math.max(0, -hi / FM)); $('.k1').textContent = o.fm(-lo / FM); $('.msg').hidden = true; if (pick) say(pick.lat, pick.lon); kick();
  }
  function srcText() {
    let w = 0, s = 0; const ys = new Map(); for (let k = 0; k < Z.length; k++) if (Z[k] < -0.3) { w++; if (OK[k]) { s++; if (YR?.[k]) ys.set(YR[k], (ys.get(YR[k]) || 0) + 1); } }
    if (!w) return tx('land');
    const pct = w ? Math.round(100 * s / w) : 0, [y, yn] = [...ys].sort((a, b) => b[1] - a[1])[0] || [];
    if (info.kind === 'dem') return tx("Only rough depth data here right now, so ledges and wrecks won't show.");
    const who = info.kind === 'blue' ? tx('NOAA sonar surveys and soundings, up to {n} m detail.', { n: Math.round(Math.max(info.res, B.cell)) }) : tx('Ship sonar from GMRT and NOAA, about {n} m detail.', { n: Math.round(Math.max(60, B.cell)) });
    return `${who} ${pct >= 90 ? (yn > s / 2 ? tx('Fully mapped by sonar, mostly in {y}.', { y }) : tx('Fully mapped by sonar.')) : pct >= 5 ? tx('{p}% of this box was fully mapped by sonar. The rest is filled in, so ledges there can be missing.', { p: pct }) : tx('Not fully mapped by sonar yet: the shape is filled in between soundings, so ledges can be missing.')}${pct < 90 && info.vol >= 0.02 ? ` ${tx('Volunteer boat sonar sharpened {p}% of the filled-in part.', { p: Math.max(2, Math.round(100 * info.vol)) })}` : ''} ${tx('Not for navigation.')}`;
  }
  async function load(nm) {
    const my = ++run; V.ac.abort(); V.ac = new AbortController(); const sig = V.ac.signal, live = () => my === run && V?.el === el;
    B = boxOf(o.lat, o.lon, nm, N); Z = null; pick = null; $('.tip').hidden = true; Object.assign(cam, { x: 0, z: 0 }); info = { kind: 'dem' }; delete el.dataset.ready;
    el.querySelectorAll('[data-nm]').forEach((b) => { const on = +b.dataset.nm === nm; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('.msg').hidden = false; $('.msg').textContent = tx('Loading the bottom…'); $('.src').textContent = ''; kick();
    let base = null, fine = null; const soft = (what) => (e) => { if (live()) console.warn(`3-D bottom, ${what}`, e.message); return null; };
    // v437 (Tyler, iPhone: "doesn't load at all in some places, just shows loading"): never wait on a slow survey. Rough depth
    // shows by 10 s, and by 20 s it says it couldn't load (a width button tries again) instead of "Loading" with no end
    const fail = (e) => { if (!live()) return; $('.msg').hidden = false; $('.msg').textContent = tx("Couldn't load the bottom here. Check your signal, then tap a width to try again."); if (e) setTimeout(() => { throw new Error(`3-D bottom: ${e.message || e}`); }); };
    const dog1 = setTimeout(() => { if (live() && !Z && base) { setZ(base.slice(), new Uint8Array(N * N), null); $('.src').textContent = tx('Rough depth only for now. The detailed survey is slow to load here.'); } }, 10000);
    const dog2 = setTimeout(() => { if (live() && !Z) { V.ac.abort(); fail(); } }, 20000);
    try {
    const rough = fromNcei(DEM, B, sig).then((z) => { base = z; if (live() && !fine) { setZ(z.slice(), new Uint8Array(N * N), null); $('.src').textContent = tx('Rough depth first. Loading the detailed survey…'); } }).catch(soft('rough'));
    const sonar = [BAG, MB].map((q) => fromNcei(q, B, sig).catch(soft(q))), boats = fromCsb(B, sig).catch(soft('boats'));
    const b = typeof DecompressionStream === 'undefined' ? null : await fromBlue(B, sig).catch(soft('NOAA')); if (!live()) return;
    if (b && b.have > N * N * 0.5) { fine = b; info = { kind: 'blue', res: b.res }; }
    else {
      const g = await fromGmrt(B, sig).catch(soft('GMRT')); if (!live()) return;
      if (g) { fine = g; info = { kind: 'gmrt' }; if (b) for (let k = 0; k < g.z.length; k++) if (b.ok[k]) { g.z[k] = b.z[k]; g.ok[k] = 1; } } else if (b) { fine = b; info = { kind: 'blue', res: b.res }; }
    }
    if (fine) { const [g1, g2] = await Promise.all(sonar); if (!live()) return; if (g1) lay(fine, g1, -3); if (g2) lay(fine, g2, -60); const c = await boats; if (!live()) return; info.vol = c ? nudge(fine, c, B.cell) : 0; }   // raw multibeam is too rough to trust on the shallow shelf
    if (!fine || fine.z.some((v) => v !== v)) { await rough; if (!live()) return; if (fine && base) for (let k = 0; k < base.length; k++) if (fine.z[k] !== fine.z[k]) fine.z[k] = base[k]; }
    if (fine) setZ(fine.z, fine.ok, fine.yr || null);
    if (!Z) { fail(); return; }
    $('.src').textContent = srcText(); el.dataset.ready = `${nm} ${info.kind}`;
    } catch (e) { if (!Z || e.name !== 'AbortError') fail(e.name === 'AbortError' ? null : e); } finally { clearTimeout(dog1); clearTimeout(dog2); }
  }

  // ---------- drawing ----------
  V.onSize = () => { dpr = Math.min(2, devicePixelRatio || 1); for (const c of [cv, ov]) { c.width = Math.round(innerWidth * dpr); c.height = Math.round(innerHeight * dpr); } kick(); };
  addEventListener('resize', V.onSize);
  const hY = (z) => (z - mid) / (B.nm * 1852) * exOf();
  function view() {
    const f = 1 / Math.tan(0.42), asp = cv.width / cv.height, nr = 0.02, fr = 20, dist = cam.dist * Math.max(1, 0.95 / asp);
    const Pm = new Float32Array([f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + nr) / (nr - fr), -1, 0, 0, 2 * fr * nr / (nr - fr), 0]);
    const cp = Math.cos(cam.pit), sp = Math.sin(cam.pit), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const e = [cam.x + dist * cp * sy, dist * sp, cam.z + dist * cp * cy], fz = [cp * sy, sp, cp * cy], rx = [cy, 0, -sy], up = [-sp * sy, cp, -sp * cy], dot = (a) => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
    V.eye = { e, fz, rx, up, f, asp };
    return mul(Pm, new Float32Array([rx[0], up[0], fz[0], 0, rx[1], up[1], fz[1], 0, rx[2], up[2], fz[2], 0, dot(rx), dot(up), dot(fz), 1]));
  }
  const scr = (x, y, z) => { const w = M[3] * x + M[7] * y + M[11] * z + M[15]; return w <= 0 ? null : [((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) / 2 * ov.width, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) / 2 * ov.height]; };
  function draw() {
    gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const c = ov.getContext('2d'); c.clearRect(0, 0, ov.width, ov.height); if (!Z) return;
    M = view(); const ex = exOf();
    gl.uniformMatrix4fv(U('M'), false, M); for (const [k, v] of Object.entries({ ex, mid, span: B.nm * 1852, lo, hi, every: o.step((hi - lo) / FM) * FM, steep: +steep, showSrc: +showSrc })) gl.uniform1f(U(k), v);
    gl.drawElements(gl.TRIANGLES, cnt, gl.UNSIGNED_INT, 0);
    $('.exl').textContent = tx('Height x{n}', { n: ex < 10 ? ex.toFixed(1) : Math.round(ex) });
    c.font = `600 ${13 * dpr}px system-ui,sans-serif`; c.textAlign = 'center'; c.lineJoin = 'round';
    const tag = (t, x, y, col) => { c.lineWidth = 4 * dpr; c.strokeStyle = '#04101c'; c.strokeText(t, x, y); c.fillStyle = col; c.fillText(t, x, y); }, used = [];
    const pin = (p, col, up, big) => {
      const x = (p.lon - B.w) / B.dLon / (N - 1) - 0.5, z = 0.5 - (p.lat - B.s) / B.dLat / (N - 1); if (Math.abs(x) > 0.5 || Math.abs(z) > 0.5) return;
      const g = hY(zAt(p.lat, p.lon)), a = scr(x, g, z), b = scr(x, g + up, z); if (!a || !b) return;
      c.strokeStyle = col; c.lineWidth = (big ? 2.5 : 1.5) * dpr; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke();
      c.fillStyle = col; c.strokeStyle = '#04101c'; c.beginPath(); c.arc(b[0], b[1], (big ? 6 : 4) * dpr, 0, 7); c.fill(); c.stroke(); if (!p.name) return;
      const w = c.measureText(p.name).width / 2 + 4 * dpr, r = [b[0] - w, b[1] - 24 * dpr, b[0] + w, b[1] - 6 * dpr]; if (!big && used.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) return;
      used.push(r); tag(p.name, b[0], b[1] - 10 * dpr, big ? '#fff' : col);
    };
    pin({ lat: o.lat, lon: o.lon, name: o.here || tx('Your spot') }, '#ff5d5d', 0.13, true); if (pick) pin({ ...pick, name: '' }, '#ffffff', 0.08, true);
    for (const p of pins) pin(p, { wreck: '#ff9f43', reef: '#39d98a', spot: '#7cc7ff', pick: '#ffe066' }[p.kind] || '#fff', 0.06);
    for (const [t, x, z] of [['N', 0, -0.55], ['S', 0, 0.55], ['E', 0.55, 0], ['W', -0.55, 0]]) { const q = scr(x, hY(mid), z); if (q) tag(t, q[0], q[1], t === 'N' ? '#ff8a8a' : '#b9c9da'); }
  }

  // ---------- touch, mouse, wheel ----------
  // the point on the bottom under a pixel: walk the sight line until it goes under
  function under(px, py) {
    if (!Z || !M) return null;
    const { e, fz, rx, up, f, asp } = V.eye, x = (px / innerWidth * 2 - 1) * asp / f, y = (1 - py / innerHeight * 2) / f, d = [0, 1, 2].map((k) => rx[k] * x + up[k] * y - fz[k]); let was = false;
    for (let t = 0.02; t < 14; t += 0.005) {
      const X = e[0] + d[0] * t, Y = e[1] + d[1] * t, Q = e[2] + d[2] * t;
      if (Math.abs(X) <= 0.5 && Math.abs(Q) <= 0.5) { was = true; const lat = B.s + (0.5 - Q) * (N - 1) * B.dLat, lon = B.w + (X + 0.5) * (N - 1) * B.dLon; if (Y <= hY(zAt(lat, lon))) return { lat, lon }; } else if (was) return null;
    }
    return null;
  }
  function say(lat, lon) {
    const z = zAt(lat, lon), i = clamp(Math.round((lon - B.w) / B.dLon), 0, N - 1), j = clamp(Math.round((lat - B.s) / B.dLat), 0, N - 1), k = (j * N + i) * 2, s = 100 * Math.hypot(GR[k], GR[k + 1]); pick = { lat, lon };
    $('.tip').hidden = false; $('.tip b').textContent = z >= 0 ? tx('land') : `${o.fm(-z / FM)} · ${tx('falls {n} ft in 100 ft', { n: s.toFixed(s < 10 ? 1 : 0) })}`;
    $('.tip span').textContent = [o.ll(lat, lon), o.info(lat, lon)].filter(Boolean).join(' · '); kick();
  }
  const pt = new Map(); let moved = 0, apart = 0;
  cv.onpointerdown = (e) => { try { cv.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ } pt.set(e.pointerId, [e.clientX, e.clientY, e.button]); moved = pt.size === 1 ? 0 : 99; apart = 0; };
  cv.onpointermove = (e) => {
    const a = pt.get(e.pointerId); if (!a) return; const dx = e.clientX - a[0], dy = e.clientY - a[1]; a[0] = e.clientX; a[1] = e.clientY;
    if (pt.size === 1) { moved += Math.hypot(dx, dy); if (a[2] === 2 || e.shiftKey) pan(dx, dy); else { cam.yaw -= dx * 0.006; cam.pit = clamp(cam.pit + dy * 0.005, 0.12, 1.55); kick(); } }
    else if (pt.size === 2) { const [p, q] = [...pt.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (apart > 20 && d > 20) zoom(apart / d); apart = d; pan(dx / 2, dy / 2); }
  };
  cv.onpointerup = cv.onpointercancel = (e) => { const one = pt.size === 1; pt.delete(e.pointerId); apart = 0; if (one && moved < 8 && e.type === 'pointerup') { const u = under(e.clientX, e.clientY); if (u) say(u.lat, u.lon); } };
  cv.oncontextmenu = (e) => e.preventDefault();
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -200, 200) * 0.0014)); }, { passive: false });
  el.querySelectorAll('[data-nm]').forEach((b) => { b.onclick = () => load(+b.dataset.nm); });
  const tog = (q, f) => { const b = $(q); b.setAttribute('aria-pressed', 'false'); b.onclick = () => { const on = f(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); kick(); }; };
  let top = false;
  tog('.bs', () => (steep = !steep)); tog('.bv', () => (showSrc = !showSrc)); tog('.bt', () => { top = !top; Object.assign(cam, top ? { pit: 1.55, yaw: 0 } : { pit: 0.72, yaw: 0.5 }); return top; });
  $('.ex').oninput = kick; $('.tgo').onclick = () => { const p = pick; close(); if (p) o.go(p.lat, p.lon); };
  cv.setAttribute('aria-label', tx('3-D bottom. Arrow keys turn it, plus and minus zoom.'));
  V.dbg = { zAt, cam, kick, under, get B() { return B; }, get info() { return info; }, get ok() { return OK; }, get Z() { return Z; } };
  V.onSize(); load(nm0);
}
// v267: the same sources for the flat chart (relief shading when zoomed in). One square box nm tall around lat, lon, N x N cells.
async function depthBox(lat, lon, nm, N, sig) {
  const B = boxOf(lat, lon, nm, N); let fine = null, kind = 'dem';
  const b = typeof DecompressionStream === 'undefined' ? null : await fromBlue(B, sig).catch(() => null);
  if (b && b.have > N * N * 0.5) { fine = b; kind = 'blue'; }
  else {
    const g = await fromGmrt(B, sig).catch(() => null);
    if (g) { fine = g; kind = 'gmrt'; if (b) for (let k = 0; k < g.z.length; k++) if (b.ok[k]) { g.z[k] = b.z[k]; g.ok[k] = 1; } } else if (b) { fine = b; kind = 'blue'; }
  }
  if (!fine) return null;
  const [g1, g2, c] = await Promise.all([...[BAG, MB].map((q) => fromNcei(q, B, sig).catch(() => null)), fromCsb(B, sig).catch(() => null)]);
  if (g1) lay(fine, g1, -3); if (g2) lay(fine, g2, -60); const vol = c ? nudge(fine, c, B.cell) : 0;
  let ok = 0; for (let k = 0; k < fine.ok.length; k++) ok += fine.ok[k];
  return { ...B, z: fine.z, ok: fine.ok, kind, sonar: ok / fine.ok.length, vol };
}
window.BL3D = { open, close, depthBox, fromCsb, nudge, get view() { return V?.dbg; } };
})();
