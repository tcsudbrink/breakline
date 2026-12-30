/* Loran-C time differences for GRI 9960 (Northeast US chain) and, since v277, GRI 7980 (Southeast US: Florida, the Gulf,
 * Georgia and South Carolina), the chain Florida charts and old fishing numbers use (14xxx / 43xxx / 62xxx).
 *
 * TD = emission delay + (secondary path time - master path time), with ellipsoidal (Vincenty)
 * distances, the standard 299.69162 m/us propagation speed and the all-seawater secondary
 * phase factor. Land-path corrections (ASF) are not modeled, so expect a small constant
 * offset in any one area; the calibration offsets in Layers take care of that.
 */
(() => {
'use strict';
const dms = (d, m, s) => d + m / 60 + s / 3600;
const STATIONS = {
  M: { name: 'Seneca', lat: dms(42, 42, 50.716), lon: -dms(76, 49, 33.308) },
  W: { name: 'Caribou', lat: dms(46, 48, 27.305), lon: -dms(67, 55, 37.159), ed: 13797.20 },
  X: { name: 'Nantucket', lat: dms(41, 15, 11.996), lon: -dms(69, 58, 38.541), ed: 26969.93 },
  Y: { name: 'Carolina Beach', lat: dms(34, 3, 46.208), lon: -dms(77, 54, 46.100), ed: 42221.65 },
  Z: { name: 'Dana', lat: dms(39, 51, 7.658), lon: -dms(87, 29, 12.086), ed: 52541.27 },
};
const V = 299.69162;   // m per microsecond
// v277: GRI 7980. Master Malone FL; secondaries and coding delays from the station list at prc68.com/I/Loran-c.shtml (W 11000,
// X 23000, Y 43000, Z 59000 us), Grangeville and Raymondville longitudes from their Wikipedia entries (that list repeats one by
// mistake). The emission delay is worked out the way the chain set it: coding delay + the master-to-secondary travel time.
// Over the land between stations that runs a little off the published figure, a constant the Settings offsets take out.
const SE = {
  M: { name: 'Malone', lat: dms(30, 59, 38.870), lon: -dms(85, 10, 8.751) },
  W: { name: 'Grangeville', lat: dms(30, 43, 33.149), lon: -dms(90, 49, 43), cd: 11000 },
  X: { name: 'Raymondville', lat: dms(26, 31, 55.141), lon: -dms(97, 50, 0), cd: 23000 },
  Y: { name: 'Jupiter', lat: dms(27, 1, 58.63), lon: -dms(80, 6, 52.97), cd: 43000 },
  Z: { name: 'Carolina Beach', lat: dms(34, 3, 46.17), lon: -dms(77, 54, 46.21), cd: 59000 },
};

// Vincenty inverse on WGS84, meters
function dist(lat1, lon1, lat2, lon2) {
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f), r = Math.PI / 180;
  const L = (lon2 - lon1) * r, U1 = Math.atan((1 - f) * Math.tan(lat1 * r)), U2 = Math.atan((1 - f) * Math.tan(lat2 * r));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lam = L, it = 0, sS, cS, sig, cA2, c2m;
  do {
    const sl = Math.sin(lam), cl = Math.cos(lam);
    sS = Math.sqrt((cU2 * sl) ** 2 + (cU1 * sU2 - sU1 * cU2 * cl) ** 2);
    if (sS === 0) return 0;
    cS = sU1 * sU2 + cU1 * cU2 * cl; sig = Math.atan2(sS, cS);
    const sA = cU1 * cU2 * sl / sS; cA2 = 1 - sA * sA;
    c2m = cA2 ? cS - 2 * sU1 * sU2 / cA2 : 0;
    const C = f / 16 * cA2 * (4 + f * (4 - 3 * cA2)), prev = lam;
    lam = L + (1 - C) * f * sA * (sig + C * sS * (c2m + C * cS * (-1 + 2 * c2m * c2m)));
    if (Math.abs(lam - prev) < 1e-12) break;
  } while (++it < 100);
  const u2 = cA2 * (a * a - b * b) / (b * b);
  const A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dS = B * sS * (c2m + B / 4 * (cS * (-1 + 2 * c2m * c2m) - B / 6 * c2m * (-3 + 4 * sS * sS) * (-3 + 4 * c2m * c2m)));
  return b * A * (sig - dS);
}

// Secondary phase factor over seawater, microseconds (Brunavs); ramped in below 537 km
function sf(m) {
  const d = m / 1000;
  const at = (x) => 129.04398 / x - 0.40758 + 0.00064576438 * x;
  return d >= 537 ? at(d) : at(537) * d / 537;
}
const pathTime = (m) => m / V + sf(m);

// v473: the 7980 W number read a steady 1.3 us low against 13 reefs in Florida Sea Grant's 1983 atlas (St. Augustine to Pensacola, median; the path from
// Malone to Grangeville is all land), so it is added here. Y and Z were already right.
SE.W.cd += 1.3;
for (const k of 'WXYZ') SE[k].ed = SE[k].cd + pathTime(dist(SE.M.lat, SE.M.lon, SE[k].lat, SE[k].lon));
const CHAIN = { 9960: STATIONS, 7980: SE };
function td(lat, lon, s, chain = '9960') {
  const C = CHAIN[chain] || STATIONS, st = C[s], M = C.M;
  return st.ed + pathTime(dist(lat, lon, st.lat, st.lon)) - pathTime(dist(lat, lon, M.lat, M.lon));
}

// TDs -> lat/lon by Newton iteration from a starting guess
function fromTd(a, sa, b, sb, guess, chain = '9960') {
  const td0 = td; const td1 = (la, lo, s) => td0(la, lo, s, chain);
  let [lat, lon] = guess;
  for (let i = 0; i < 30; i++) {
    const f1 = td1(lat, lon, sa) - a, f2 = td1(lat, lon, sb) - b, h = 1e-4;
    const j11 = (td1(lat + h, lon, sa) - td1(lat, lon, sa)) / h, j12 = (td1(lat, lon + h, sa) - td1(lat, lon, sa)) / h;
    const j21 = (td1(lat + h, lon, sb) - td1(lat, lon, sb)) / h, j22 = (td1(lat, lon + h, sb) - td1(lat, lon, sb)) / h;
    const det = j11 * j22 - j12 * j21; if (!det) return null;
    const dlat = (f1 * j22 - f2 * j12) / det, dlon = (j11 * f2 - j21 * f1) / det;
    lat -= dlat; lon -= dlon;
    if (Math.abs(dlat) + Math.abs(dlon) < 1e-9) return [lat, lon];
  }
  return Number.isFinite(lat) ? [lat, lon] : null;
}

window.Loran = { STATIONS, CHAIN, td, fromTd };
})();
