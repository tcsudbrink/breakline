// Run limits by water, not as the crow flies (v176). A copy of seaDist in app.js: keep the two the same, so the app,
// water alerts and the Outlook fishing score agree on what's inside a run (Los Suenos' 115 nm never reaches the Caribbean).
// v176: how far each cell of a grid is from the home port by boat (nm), staying on water: the run limit used to be a
// straight line, so from Los Suenos a 115 nm run "reached" the Caribbean across Costa Rica. land(k) = known land; cells
// with no depth at all count as water, so missing data never hides a spot. Starts from the water within a few miles
// of the port; if that turns out to be a pocket (a marsh pond, a river too narrow for the grid), it starts wider.
// Returns null when the port is off the grid (callers fall back to the straight line). Infinity = can't get there.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function rangeBearing(a, b) {
  const R = 3440.065, r = Math.PI / 180;
  const p1 = a[0] * r, p2 = b[0] * r, dp = (b[0] - a[0]) * r, dl = (b[1] - a[1]) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const d = 2 * R * Math.asin(Math.sqrt(h));
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return [d, (Math.atan2(y, x) / r + 360) % 360];
}
const SEA_STEPS = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]];
export function seaDist(g, land, home, maxNm) {
  // v191: a port stored at -180..180 on a grid drawn past the dateline (Tonga at -175 on a 170-195 grid): same side as the grid
  home = [home[0], home[1], home[2] + Math.round((g.lon0 + (g.nx - 1) * g.dlon / 2 - home[2]) / 360) * 360];
  const { nx, ny } = g, n = nx * ny, hi = (home[2] - g.lon0) / g.dlon, hj = (home[1] - g.lat0) / g.dlat;
  if (!(hi >= -1 && hi <= nx && hj >= -1 && hj <= ny)) return null;
  const dy = Math.abs(g.dlat) * 60, dxAt = (j) => Math.abs(g.dlon) * 60 * Math.cos((g.lat0 + j * g.dlat) * Math.PI / 180);
  const isLand = new Uint8Array(n); let inCircle = 0;
  for (let k = 0; k < n; k++) {
    isLand[k] = land(k) ? 1 : 0;
    if (!isLand[k] && rangeBearing([home[1], home[2]], [g.lat0 + Math.floor(k / nx) * g.dlat, g.lon0 + (k % nx) * g.dlon])[0] <= maxNm) inCircle++;
  }
  const lim = maxNm * 1.02 + 2 * Math.max(dy, dxAt(0));
  for (const seedNm of [6, 12, 20]) {
    const dist = new Float64Array(n).fill(Infinity), hk = [], hd = [];   // 64-bit: the heap compares exact sums
    const push = (k, d) => { hk.push(k); hd.push(d); let c = hd.length - 1; while (c) { const p = (c - 1) >> 1; if (hd[p] <= hd[c]) break; [hd[p], hd[c]] = [hd[c], hd[p]]; [hk[p], hk[c]] = [hk[c], hk[p]]; c = p; } };
    const pop = () => { const k = hk[0], d = hd[0], lk = hk.pop(), ld = hd.pop(); if (hk.length) { hk[0] = lk; hd[0] = ld; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < hd.length && hd[l] < hd[m]) m = l; if (r < hd.length && hd[r] < hd[m]) m = r; if (m === c) break; [hd[m], hd[c]] = [hd[c], hd[m]]; [hk[m], hk[c]] = [hk[c], hk[m]]; c = m; } } return [k, d]; };
    const rc = Math.ceil(seedNm / Math.min(dy, dxAt(Math.round(clamp(hj, 0, ny - 1))))) + 1;
    for (let j = Math.max(0, Math.floor(hj) - rc); j <= Math.min(ny - 1, Math.ceil(hj) + rc); j++) for (let i = Math.max(0, Math.floor(hi) - rc); i <= Math.min(nx - 1, Math.ceil(hi) + rc); i++) {
      const k = j * nx + i; if (isLand[k]) continue;
      const d = rangeBearing([home[1], home[2]], [g.lat0 + j * g.dlat, g.lon0 + i * g.dlon])[0];
      if (d <= seedNm && d < dist[k]) { dist[k] = d; push(k, d); }
    }
    let reached = 0;
    while (hk.length) {
      const [k, d] = pop(); if (d > dist[k]) continue;
      const j = Math.floor(k / nx), i = k % nx; if (d <= maxNm) reached++;
      const dx = dxAt(j);
      // 16 directions (knight moves too), so a route around land runs at most ~3% long; never through a land cell
      for (const [a, b] of SEA_STEPS) {
        const jj = j + a, ii = i + b; if (jj < 0 || jj >= ny || ii < 0 || ii >= nx) continue;
        const kk = jj * nx + ii; if (isLand[kk]) continue;
        if (Math.abs(a) + Math.abs(b) > 1) {   // the cells the step passes between must be water too
          const a1 = Math.abs(a) === 2 ? a / 2 : 0, b1 = Math.abs(b) === 2 ? b / 2 : 0;
          if (isLand[(j + (a1 || a)) * nx + i + (b1 ? b1 : 0)] || isLand[(j + (a1 ? a1 : 0)) * nx + i + (b1 || b)]) continue;
        }
        const nd = d + Math.hypot(a * dy, b * dx); if (nd < dist[kk] && nd <= lim) { dist[kk] = nd; push(kk, nd); }
      }
    }
    if (reached >= 0.25 * inCircle) {
      // open water all the way from the port: the true straight-line distance (land within the start radius is the harbor)
      for (let k = 0; k < n; k++) {
        if (!(dist[k] < Infinity)) continue;
        const j = Math.floor(k / nx), i = k % nx, la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon, line = rangeBearing([home[1], home[2]], [la, lo])[0];
        if (line >= dist[k]) continue;
        const m = Math.ceil(2 * Math.max(Math.abs(i - hi), Math.abs(j - hj))); let clear = true;
        for (let t = 1; t < m && clear; t++) {
          const f = t / m; if (line * f <= seedNm) continue;
          const jj = Math.round(hj + (j - hj) * f), ii = Math.round(hi + (i - hi) * f);
          if (jj >= 0 && jj < ny && ii >= 0 && ii < nx && isLand[jj * nx + ii]) clear = false;
        }
        if (clear) dist[k] = line;
      }
      return dist;
    }
  }
  return null;
}
