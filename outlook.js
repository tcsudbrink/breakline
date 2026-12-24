// Breakline outlook: inlet go/no-go, best times to cross, a score for each fishing day, and what your catches say
// (your fish patterns). One file for both sides: the app loads it as a plain <script>, and the server (api/*.js) imports
// it for the outlook alerts and the daily/weekly/monthly/quarterly reports, so the app and the emails always agree.
// Everything hangs off globalThis.BLOutlook. No imports, no DOM.
(function () {
  const KT = 1.943844, FT = 3.28084;
  const L360 = (lo) => ((lo % 360) + 360) % 360;
  const SNAP = (x) => Math.round(x * 2) / 2;                   // the 0.5° model grid (one CDN copy per square per day)
  const angDiff = (a, b) => { const d = Math.abs(((a - b) % 360) + 360) % 360; return d > 180 ? 360 - d : d; };
  const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const card = (d) => CARD[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];
  const DEFAULT_LIMITS = { seas: 8, wind: 18 };   // v287 (Tyler: "still yelling at me for 3 ft seas - change that to 8"); was 4
  // Two different scores (Tyler 2026-12-05): WEATHER (seas, wind, rain, the inlet: can you get out there and be
  // comfortable) and FISHING (the water, the barometer, the moon, the tide, your own patterns: will they bite).
  const LABELS = [[80, 'Great weather', 'great'], [62, 'Good weather', 'good'], [45, 'Fishable, bumpy', 'fair'], [0, 'Stay in', 'poor']];
  const labelOf = (s) => LABELS.find((x) => s >= x[0]);
  const FISH_LABELS = [[80, 'Hot', 'great'], [65, 'Good', 'good'], [50, 'Fair', 'fair'], [0, 'Slow', 'poor']];
  const fishLabelOf = (s) => FISH_LABELS.find((x) => s >= x[0]);

  // ---------- local time (by IANA zone; falls back to a fixed offset from the longitude) ----------
  function localParts(t, tz, lon) {
    if (tz) {
      try {
        const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
        const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
        return { ymd: `${p.year}-${p.month}-${p.day}`, h: +p.hour % 24, m: +p.minute, wd: p.weekday };
      } catch (e) { /* bad zone: fall through */ }
    }
    const d = new Date(t + Math.round((lon ?? -75) / 15) * 3600e3);
    return { ymd: d.toISOString().slice(0, 10), h: d.getUTCHours(), m: d.getUTCMinutes(), wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] };
  }
  const hmTxt = (t, tz, lon) => { const p = localParts(t, tz, lon); const h = p.h % 12 || 12; return `${h}${p.m ? `:${String(p.m).padStart(2, '0')}` : ''} ${p.h < 12 ? 'AM' : 'PM'}`; };
  const dayTxt = (ymd) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });

  // ---------- weather: NOAA GFS wind + rain, WaveWatch III seas/swell: our own copy first (wxCell), else Breakline's /erddap proxy ----------
  // base = '' in the app, 'https://www.breaklinefishing.com' on the server
  async function getJson(url, tries = 2) {
    let last;
    for (let k = 0; k < tries; k++) {
      try { const r = await fetch(url); if (r.ok) return await r.json(); last = new Error(`${r.status}`); } catch (e) { last = e; }
    }
    throw last;
  }
  // v239: our own copy (wx.py): NOAA GFS wind, gusts, rain and pressure with ECMWF seas, rebuilt after every GFS run, in small
  // files from the tile Worker. One spot is one file, so the forecast no longer waits on a NOAA data server or goes down with
  // it, and it carries gusts. When our copy is missing, unreadable or over 30 hours old, callers ask NOAA as before.
  const WXT = { url: 'https://breakline-tiles.tcsudbrink.workers.dev/wx/', idx: null, at: 0, tiles: new Map() };
  const wxGet = async (u, ms) => { const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms); try { const r = await fetch(u, { signal: ac.signal }); if (!r.ok) throw new Error(r.status); return await r.arrayBuffer(); } finally { clearTimeout(to); } };
  async function wxIndex() {
    if (typeof DecompressionStream === 'undefined') return null;
    if (!WXT.idx || Date.now() - WXT.at > 15 * 60e3) {
      WXT.at = Date.now();
      WXT.idx = wxGet(`${WXT.url}index.json?t=${Math.floor(Date.now() / 600e3)}`, 6000).then((b) => {
        const ix = JSON.parse(new TextDecoder().decode(b)), key = Object.keys(ix.layers.wx.days).sort().pop(), d = ix.layers.wx.days[key];
        return { ...ix, key, t0: d.t0 * 1000, n: d.n, vars: d.vars, run: Date.parse(`${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}T${key.slice(8)}:00Z`) };
      }).catch(() => { WXT.at = Date.now() - 14 * 60e3; return null; });      // try again in a minute
    }
    const ix = await WXT.idx;
    return ix && Date.now() - ix.run < 30 * 3600e3 ? ix : null;
  }
  function wxTile(ix, z, x, y) {
    const id = `${ix.key}/${z}/${x}/${y}`;
    if (!WXT.tiles.has(id)) {
      if (WXT.tiles.size > 40) WXT.tiles.delete(WXT.tiles.keys().next().value);
      WXT.tiles.set(id, wxGet(`${WXT.url}${id}.gz`, 12000).then((b) => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).then((b) => {
        const q = new Uint8Array(b), N = q.length / 2, v = new Int16Array(N), n = ix.n;
        if (N !== ix.vars.length * ix.side * ix.side * n) throw new Error('weather tile size');
        for (let k = 0, a = 0; k < N; k++) { if (k % n === 0) a = 0; a = (a + (q[k] | (q[N + k] << 8))) << 16 >> 16; v[k] = a; }
        return v;
      }).catch((e) => { WXT.tiles.delete(id); if (e.message === '404') return null; throw e; }));      // 404 = no sea in it
    }
    return WXT.tiles.get(id);
  }
  // the model at the grid point nearest lat, lon: { T, u, v, gust (kt), rain (mm/h), pres (hPa), hs (m), tp (s), dir (from) },
  // one value per 3 h. Seas come from the nearest sea cell within one step when this one is land. null = we have nothing here
  async function wxCell(lat, lon, z = 0) {
    const ix = await wxIndex(); if (!ix) return null;
    const d = 0.5 * 2 ** z, per = 20, gy = Math.round((lat + 90) / d), nx = Math.round(360 / d), lo = ((lon + 180) % 360 + 360) % 360, gx = Math.round(lo / d) % nx;
    const tx = Math.floor(gx / per), ty = Math.floor(gy / per), t = await wxTile(ix, z, tx, ty); if (!t) return null;
    const S = ix.side, n = ix.n, row = gy - ty * per + 1, col = gx - tx * per + 1, get = (vi, j, i) => Array.from(t.subarray((((vi * S + j) * S) + i) * n, (((vi * S + j) * S) + i + 1) * n), (x) => (x === -32768 ? null : x / ix.vars[vi][1]));
    const at = Object.fromEntries(ix.vars.map(([name], i) => [name, i])), o = { T: Array.from({ length: n }, (_, k) => ix.t0 + k * ix.step * 1000) };
    for (const k of ['u', 'v', 'gust', 'rain', 'pres', 'cloud']) o[k] = at[k] == null ? null : get(at[k], row, col);   // cloud: from v409's runs on
    let bj = row, bi = col, bd = 9; const c = Math.cos(lat * Math.PI / 180);
    for (const dj of [0, -1, 1]) for (const di of [0, -1, 1]) {
      if (!get(at.hs, row + dj, col + di).some((x) => x != null)) continue;
      const q = Math.hypot((gy + dj) * d - 90 - lat, ((gx + di) * d - lo) * c); if (q < bd) { bd = q; bj = row + dj; bi = col + di; }
    }
    for (const k of ['hs', 'tp', 'dir']) o[k] = get(at[k], bj, bi);
    return o;
  }
  const day0 = () => `${new Date(Date.now() - 24 * 3600e3).toISOString().slice(0, 10)}T00:00:00Z`;   // v286: from yesterday (UTC), so today's daytime hours stay in after 7 PM Eastern
  async function fetchWx(base, lat, lon) {
    const la = SNAP(lat), lo = L360(SNAP(lon)), d0 = day0();
    const g = (v) => `${v}[(${d0}):1:(last)][(${la})][(${lo})]`;
    const w = (v) => `${v}[(${d0}):1:(last)][(0.0)][(${la - 0.5}):1:(${la + 0.5})][(${L360(SNAP(lon) - 0.5)}):1:(${L360(SNAP(lon) + 0.5)})]`;
    const enc = (q) => encodeURIComponent(q).replace(/%2C/g, ',');
    const own = await wxCell(lat, lon).catch(() => null);
    const [G, W] = own ? [null, null] : await Promise.all([
      getJson(`${base}/erddap/pacioos/griddap/ncep_global.json?${enc(['ugrd10m', 'vgrd10m', 'pratesfc', 'prmslmsl'].map(g).join(','))}`),
      getJson(`${base}/erddap/pacioos/griddap/ww3_global.json?${enc(['Thgt', 'Tper', 'Tdir', 'shgt', 'sper', 'sdir'].map(w).join(','))}`).catch(() => null),
    ]);
    const gc = G ? G.table.columnNames : [], gr = G ? G.table.rows : [], gi = (n) => gc.indexOf(n);
    const gT = own ? own.T : gr.map((r) => Date.parse(r[0]));
    // seas: the nearest wave-model cell that is sea
    let wT = [], wv = null;
    if (W) {
      const wc = W.table.columnNames, wr = W.table.rows, ci = (n) => wc.indexOf(n);
      const cells = new Map();
      for (const r of wr) {
        const k = `${r[ci('latitude')]},${r[ci('longitude')]}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(r);
      }
      let best = null, bd = 9;
      for (const [k, rows] of cells) {
        if (!rows.some((r) => r[ci('Thgt')] != null)) continue;
        const [a, b] = k.split(',').map(Number), lo180 = b > 180 ? b - 360 : b;
        const d = Math.hypot(a - lat, (lo180 - lon) * Math.cos(lat * Math.PI / 180));
        if (d < bd) { bd = d; best = rows; }
      }
      if (best) {
        wT = best.map((r) => Date.parse(r[0]));
        wv = Object.fromEntries(['Thgt', 'Tper', 'Tdir', 'shgt', 'sper', 'sdir'].map((n) => [n, best.map((r) => r[ci(n)])]));
      }
    }
    if (own && own.hs.some((x) => x != null)) { wT = own.T; wv = { Thgt: own.hs, Tper: own.tp, Tdir: own.dir }; }
    const t0 = own ? Math.max(gT[0], Date.parse(d0)) : gT[0], t1 = Math.max(gT[gT.length - 1], wT.length ? wT[wT.length - 1] : 0), hours = [];
    for (let t = t0; t <= t1; t += 3600e3) hours.push(t);
    const lerp = (T, V, t) => {
      if (!T.length || !V || t < T[0] || t > T[T.length - 1]) return null;
      let k = 0; while (k < T.length - 2 && T[k + 1] <= t) k++;
      const a = V[k], b = V[k + 1] ?? a, f = T[k + 1] > T[k] ? (t - T[k]) / (T[k + 1] - T[k]) : 0;
      return a != null && b != null ? a + (b - a) * f : f < 0.5 ? a : b;
    };
    const near = (T, V, t) => { if (!T.length || !V || t < T[0] || t > T[T.length - 1]) return null; let k = 0, bd2 = Infinity; T.forEach((x, i) => { const d = Math.abs(x - t); if (d < bd2) { bd2 = d; k = i; } }); return V[k]; };
    const U = own ? own.u.map((x) => x / KT) : gr.map((r) => r[gi('ugrd10m')]), V = own ? own.v.map((x) => x / KT) : gr.map((r) => r[gi('vgrd10m')]), P = own ? own.rain.map((x) => x / 3600) : gr.map((r) => r[gi('pratesfc')]), PR = own ? own.pres.map((x) => x * 100) : gi('prmslmsl') >= 0 ? gr.map((r) => r[gi('prmslmsl')]) : null;
    const o = { hours, lat, lon, ws: [], wd: [], rain: [], pres: [], wh: [], wp: [], wdir: [], sh: [], sp: [], sdir: [] };
    for (const t of hours) {
      const u = lerp(gT, U, t), v = lerp(gT, V, t), p = lerp(gT, P, t);
      o.ws.push(u == null ? null : Math.hypot(u, v) * KT);
      o.wd.push(u == null ? null : (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360);      // where the wind comes FROM
      o.rain.push(p == null ? null : p * 3600);                                             // mm per hour
      const pr = PR ? lerp(gT, PR, t) : null; o.pres.push(pr == null ? null : pr / 100);     // sea-level pressure, hPa
      const h = lerp(wT, wv?.Thgt, t); o.wh.push(h == null ? null : h * FT);
      o.wp.push(lerp(wT, wv?.Tper, t)); o.wdir.push(near(wT, wv?.Tdir, t));
      const s = lerp(wT, wv?.shgt, t); o.sh.push(s == null ? null : s * FT);
      o.sp.push(lerp(wT, wv?.sper, t)); o.sdir.push(near(wT, wv?.sdir, t));
    }
    return o;
  }

  // ---------- tides: NOAA CO-OPS high/low predictions, 8 days ----------
  async function fetchTides(station) {
    if (!station) return [];
    const t = new Date(Date.now() - 18 * 3600e3), ymd = t.toISOString().slice(0, 10).replace(/-/g, '');
    try {
      const d = await getJson(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=${station}&product=predictions&datum=MLLW&interval=hilo&units=english&time_zone=gmt&format=json&begin_date=${ymd}&range=210&application=breakline`, 1);
      return (d.predictions || []).map((x) => ({ t: Date.parse(x.t.replace(' ', 'T') + ':00Z'), ft: +x.v, k: x.type === 'H' ? 'high' : 'low' }));
    } catch (e) { return []; }
  }
  // ---------- NOAA marine warnings (v230): Gale Warnings, Small Craft Advisories and the rest, straight from the
  // National Weather Service. The model point sits about 20 nm out, and on 2026-12-10 it read "to 22 kt" off Ocean City
  // while NOAA had a Gale Warning from 20 to 60 nm. Checked at four distances along the run; a warning caps the score.
  const usWater = (la, lo) => (la >= 24 && la <= 45.5 && lo >= -98 && lo <= -66 && !(la < 27.6 && lo > -79.3)) || (la >= 17.3 && la <= 19.2 && lo >= -68.2 && lo <= -64) || (la >= 18 && la <= 23 && lo >= -161 && lo <= -154) || (la >= 32.3 && la <= 49 && lo >= -126.5 && lo <= -117);
  const WARN_NM = [3, 12, 25, 45];
  const warnRank = (ev) => (/^(Gale|Storm|Hurricane|Typhoon|Hurricane Force Wind|Tropical Storm|Tsunami|Special Marine|Heavy Freezing Spray|Hazardous Seas) Warning/.test(ev) ? 2
    : /^(Small Craft Advisory|Brisk Wind Advisory|Dense Fog Advisory|(Gale|Storm|Hurricane|Typhoon|Hurricane Force Wind|Tropical Storm|Tsunami|Heavy Freezing Spray|Hazardous Seas) Watch)/.test(ev) ? 1 : 0);
  // null = these aren't US waters; { ok: false } = NOAA couldn't be reached; else { ok: true, list, nm }
  async function fetchAlerts(lat, lon, sea) {
    if (!usWater(lat, lon)) return null;
    const b = (sea ?? 90) * Math.PI / 180;
    const one = async (nm) => {
      const la = lat + nm / 60 * Math.cos(b), lo = lon + nm / 60 * Math.sin(b) / Math.cos(lat * Math.PI / 180);
      // v306: Neah Bay's sea bearing crosses into Canadian water in the Strait of Juan de Fuca (NOAA answers 400 there): skip those
      if (!usWater(la, lo) || (lo < -122.5 && lo > -125.3 && la > 48.48)) return [];
      const ac = new AbortController(), to = setTimeout(() => ac.abort(), 5000);
      try { const r = await fetch(`https://api.weather.gov/alerts/active?point=${la.toFixed(3)},${lo.toFixed(3)}`, { signal: ac.signal }); return r.ok ? (await r.json()).features || [] : r.status === 400 ? [] : null; }   // v301: 400 = the point is outside NOAA's zones (Neah Bay's 45 nm reaches Canada): nothing to warn of there, not a failure
      catch (e) { return null; } finally { clearTimeout(to); }
    };
    const got = await Promise.all(WARN_NM.map(one)), by = new Map(), read = WARN_NM.filter((_, i) => got[i]);
    if (!read.length) return { ok: false, list: [] };
    got.forEach((fs, i) => { for (const f of fs || []) {
      const p = f.properties || {}, rank = warnRank(p.event || ''); if (!rank) continue;
      const k = p.id || `${p.event}|${p.onset}|${p.ends}`;
      if (!by.has(k)) {
        const what = (String(p.description || '').match(/\*\s*WHAT\.\.\.([\s\S]*?)(?:\n\s*\n|\n\*|$)/) || [])[1] || '';
        by.set(k, { event: p.event, rank, a: Date.parse(p.onset || p.effective || p.sent), b: Date.parse(p.ends || p.expires), txt: what.replace(/\s+/g, ' ').trim().replace(/ (are )?(expected|possible)?\.?$/, '').replace(/\.$/, ''), at: [] });
      }
      by.get(k).at.push(WARN_NM[i]);
    } });
    const now = Date.now(), list = [...by.values()].filter((w) => w.a === w.a && !(w.b <= now)).sort((x, y) => y.rank - x.rank || x.a - y.a);
    for (const w of list) {
      const lo = w.at[0], hi = w.at[w.at.length - 1], first = read[0], last = read[read.length - 1];
      w.where = lo === first ? (hi === last ? '' : `out to about ${hi} nm`) : hi === last ? `from about ${lo} nm out` : lo === hi ? `about ${lo} nm out` : `about ${lo} to ${hi} nm out`;
    }
    return { ok: read.length === WARN_NM.length, list, nm: last(read) };
  }
  const last = (a) => a[a.length - 1];
  const warnTxt = (w, tz, lon) => {
    const at = (t) => `${localParts(t, tz, lon).wd} ${hmTxt(t, tz, lon)}`, on = w.a > Date.now();
    return `NOAA ${w.event}${w.where ? ` ${w.where}` : ''}${w.b === w.b ? (on ? `, ${at(w.a)} to ${at(w.b)}` : `, until ${at(w.b)}`) : ''}${w.txt ? `: ${w.txt}` : ''}`;
  };
  // put each warning on the days it covers (the 6 AM to 3 PM fishing day). A warning day is a Stay in day; an advisory day is never better than bumpy
  function applyAlerts(days, al, tz, lon) {
    if (!al?.list?.length) return days;
    return days.map((d) => {
      const t0 = Date.parse(d.ymd + 'T00:00:00Z') - 14 * 3600e3, hit = [];
      for (const w of al.list) {
        let n = 0;
        for (let t = t0; t < t0 + 50 * 3600e3; t += 3600e3) { const p = localParts(t, tz, lon); if (p.ymd === d.ymd && p.h >= 6 && p.h < 15 && t + 3600e3 > w.a && !(t >= w.b)) n++; }
        if (n >= (w.rank === 2 ? 1 : 2)) hit.push(w);
      }
      if (!hit.length) return d;
      const score = Math.min(d.score, hit[0].rank === 2 ? 20 : 50), lab = labelOf(score);
      return { ...d, score, label: lab[1], cls: lab[2], warn: hit[0].event, warnRank: hit[0].rank, nwarn: hit.length, why: [...hit.map((w) => warnTxt(w, tz, lon)), ...d.why] };
    });
  }
  // falling = outgoing (ebb) at an inlet, near enough; frac = how far through that tide (0.5 = mid-tide, strongest flow)
  function tideAt(turns, t) {
    if (!turns || turns.length < 2) return null;
    for (let i = 0; i < turns.length - 1; i++) {
      const a = turns[i], b = turns[i + 1];
      if (t >= a.t && t < b.t) return { stage: a.k === 'high' ? 'falling' : 'rising', frac: (t - a.t) / (b.t - a.t), next: b };
    }
    return null;
  }

  // ---------- the inlet, hour by hour ----------
  // The bar breaks when swell runs in against an outgoing tide; short-period seas stand up more; an onshore wind against
  // the ebb makes it worse. Uses the offshore model seas (the inlet itself isn't modeled), so it is a guide, not a ruling.
  function inletHours(wx, turns, inlet, limits) {
    const L = { ...DEFAULT_LIMITS, ...(limits || {}) }, sea = inlet?.sea;
    const out = [];
    wx.hours.forEach((t, i) => {
      const H = wx.wh[i], T = wx.wp[i], D = wx.wdir[i], W = wx.ws[i], WD = wx.wd[i];
      if (H == null && W == null) return;
      const why = [];
      const onshore = sea != null && D != null ? angDiff(D, sea) <= 70 : true;
      const onWind = sea != null && WD != null ? angDiff(WD, sea) <= 70 : false;
      const td = tideAt(turns, t), ebb = td && td.stage === 'falling', midEbb = ebb && td.frac > 0.2 && td.frac < 0.85;
      let hb = (H ?? 0) * (onshore ? 1 : 0.55);
      if (T != null && T < 7) hb *= 1.15;
      if (midEbb && onshore) { hb *= 1.45; why.push('outgoing tide into the swell'); }
      else if (ebb && onshore) { hb *= 1.2; why.push('tide starting to fall'); }
      if (midEbb && onWind && W != null && W >= 12) { hb *= 1.15; why.push('wind against the outgoing tide'); }
      let rate = 'go';
      if (hb >= L.seas || (W != null && W >= L.wind + 7)) rate = 'nogo';
      else if (hb >= L.seas * 0.65 || (W != null && W >= L.wind)) rate = 'caution';
      if (H != null && H >= L.seas) why.unshift(`${H.toFixed(1)} ft seas outside`);
      if (W != null && W >= L.wind) why.unshift(`${Math.round(W)} kt wind`);
      if (!ebb && td && onshore && rate !== 'go') why.push('incoming tide helps');
      out.push({ t, rate, bar: hb, seas: H, per: T, sdir: D, wind: W, wdir: WD, stage: td ? td.stage : null, why });
    });
    return out;
  }
  const RATE_N = { go: 0, caution: 1, nogo: 2 };
  // best hour to run out (4-10 AM) and to come back in (noon-6 PM) on one local day
  function crossingTimes(hrs, ymd, tz, lon) {
    const day = hrs.filter((h) => localParts(h.t, tz, lon).ymd === ymd);
    const pick = (a, b) => {
      const c = day.filter((h) => { const x = localParts(h.t, tz, lon).h; return x >= a && x <= b; });
      if (!c.length) return null;
      const best = c.slice().sort((x, y) => RATE_N[x.rate] - RATE_N[y.rate] || x.bar - y.bar || x.t - y.t)[0];
      // stretch it into a window of neighbouring hours that are as good
      let s = best.t, e = best.t;
      for (const h of c) if (h.rate === best.rate && h.bar <= best.bar * 1.15 + 0.2) { if (h.t === s - 3600e3) s = h.t; }
      for (const h of c) if (h.rate === best.rate && h.bar <= best.bar * 1.15 + 0.2) { if (h.t === e + 3600e3) e = h.t; }
      return { ...best, a: s, b: e + 3600e3 };
    };
    return { out: pick(4, 10), back: pick(12, 18), worst: day.reduce((m, h) => Math.max(m, RATE_N[h.rate]), 0) };
  }

  // ---------- a score for each fishing day (6 AM-3 PM out there, plus getting out and back through the inlet) ----------
  function dayScores(off, inletHrs, limits, tz, lon, nDays = 7, keepToday = false) {
    const L = { ...DEFAULT_LIMITS, ...(limits || {}) };
    const byDay = new Map();
    off.hours.forEach((t, i) => {
      const p = localParts(t, tz, lon); if (p.h < 6 || p.h > 15) return;
      if (!byDay.has(p.ymd)) byDay.set(p.ymd, []);
      byDay.get(p.ymd).push(i);
    });
    const nowP = localParts(Date.now(), tz, lon), today = nowP.ymd, out = [], hasSeas = off.wh.some((x) => x != null);
    for (const [ymd, idx] of byDay) {
      // v286: the app keeps today after 1 PM (late: true, not counted in nDays); the alert emails still drop it
      const late = ymd === today && nowP.h >= 13;
      if (ymd < today || (late && !keepToday) || out.length >= nDays + (out[0]?.late ? 1 : 0) || idx.length < 3) continue;
      const v = (arr) => idx.map((i) => arr[i]).filter((x) => x != null);
      const hs = v(off.wh), ws = v(off.ws), ps = v(off.wp), rn = v(off.rain), wd = v(off.wd);
      if (!ws.length) continue;
      if (!hs.length && hasSeas) continue;          // past the wave model's reach: don't score a day on wind alone
      const hMax = hs.length ? Math.max(...hs) : null, hMin = hs.length ? Math.min(...hs) : null;
      const wMax = Math.max(...ws), wMin = Math.min(...ws), wAvg = ws.reduce((a, b) => a + b, 0) / ws.length;
      const per = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;
      const rainMax = rn.length ? Math.max(...rn) : 0, wet = rn.length ? rn.filter((x) => x >= 0.25).length / rn.length : 0;
      const wdAvg = (Math.atan2(wd.reduce((s, d) => s + Math.sin(d * Math.PI / 180), 0), wd.reduce((s, d) => s + Math.cos(d * Math.PI / 180), 0)) * 180 / Math.PI + 360) % 360;
      let score = 100; const why = [];
      if (hMax != null) {
        const h = hMax * 0.6 + (hs.reduce((a, b) => a + b, 0) / hs.length) * 0.4;
        if (h > 2) score -= Math.min(65, (h - 2) / Math.max(0.5, L.seas - 2) * 38);
        if (hMax > L.seas * 1.25) score -= 20;
        if (per != null && per < 7 && h > 2.5) { score -= 8; why.push('short, steep chop'); }
        if (per != null && per >= 10 && h <= L.seas * 0.75) score += 4;
      }
      const w = wAvg * 0.6 + wMax * 0.4;
      if (w > 10) score -= Math.min(55, (w - 10) / Math.max(2, L.wind - 10) * 40);
      if (wMax > L.wind + 6) score -= 15;
      // rain: how hard (storms) and how much of the day (an all-day soaker)
      let rp = 0;
      if (rainMax >= 7) { rp += 25; why.push('downpours, thunderstorms likely'); } else if (rainMax >= 3) { rp += 15; why.push('heavy rain at times'); }
      else if (rainMax >= 1) { rp += 8; why.push('showers around'); } else if (rainMax >= 0.3) rp += 3;
      rp += wet * 20; if (wet >= 0.6 && rainMax < 7) why.push('rain much of the day');
      score -= Math.min(40, rp);
      if (wMax >= L.wind * 0.8) why.unshift(`wind to ${Math.round(wMax)} kt`);
      // v111: say when the wind builds (or eases) over the fishing day: morning hours vs afternoon hours
      if (ws.length >= 6) {
        const ix = idx.filter((i) => off.ws[i] != null), avg = (k) => k.reduce((a, i) => a + off.ws[i], 0) / k.length;
        const early = avg(ix.slice(0, 3)), late = avg(ix.slice(-3)), hr = (i) => hmTxt(off.hours[i], tz, lon).replace(':00', '');
        if (late - early >= 5 && late >= 12) {
          const iMax = ix.reduce((b, i) => (off.ws[i] > off.ws[b] ? i : b), ix[0]);
          why.unshift(`wind building over the day: ${Math.round(early)} kt early, ${Math.round(off.ws[iMax])} kt by ${hr(iMax)}`);
        } else if (early - late >= 5 && early >= 12) why.unshift(`wind easing over the day: ${Math.round(early)} kt early, ${Math.round(late)} kt by afternoon`);
      }
      if (hMax != null && hMax >= L.seas * 0.8) why.unshift(`seas to ${Math.round(hMax)} ft`);
      const cx = inletHrs ? crossingTimes(inletHrs, ymd, tz, lon) : null;
      if (cx?.out && cx.out.rate === 'nogo') { score -= 30; why.push('no good window to run out the inlet in the morning'); }
      else if (cx?.out && cx.out.rate === 'caution') { score -= 8; why.push('a sporty inlet in the morning'); }
      if (cx?.back && cx.back.rate === 'nogo') { score -= 25; why.push('a rough inlet coming home'); }
      else if (cx?.back && cx.back.rate === 'caution') score -= 6;
      score = Math.max(0, Math.min(100, Math.round(score)));
      // v276 (Tyler): "Stay in" only for a day nobody would go: 8 ft seas or a 30 kt blow. A bumpy 3-6 ft day is
      // "Fishable, bumpy" and still gets planned. Someone who set their own seas limit in Settings gets theirs.
      const stayH = Math.max(8, limits?.seas ?? 8);   // v288 (Tyler: "still says stay in at 3 ft fix to 8"): never below 8 ft, whatever the Settings limit
      if (score < 45 && !((hMax != null && hMax >= stayH) || wMax >= 35)) score = 45;   // v288: 35 kt (Tyler: "35 knots too")
      const lab = labelOf(score);
      out.push({ ymd, day: dayTxt(ymd), late, score, label: lab[1], cls: lab[2],
        seas: hMax != null ? [hMin, hMax] : null, per, wind: [wMin, wMax], wdir: wdAvg, wdirTxt: card(wdAvg), rain: rainMax, wet, why, cross: cx });
    }
    return out;
  }
  const rng = (a, b) => (a === b ? `${a}` : `${a}-${b}`);
  const seasTxt = (d) => (d.seas ? `${rng(Math.max(1, Math.round(d.seas[0])), Math.max(1, Math.round(d.seas[1])))} ft${d.per ? ` @ ${Math.round(d.per)} s` : ''}` : 'seas n/a');
  const windTxt = (d) => `${d.wdirTxt} ${rng(Math.round(d.wind[0]), Math.round(d.wind[1]))} kt`;
  const rainTxt = (d) => (d.rain >= 7 ? 'storms' : d.rain >= 3 ? 'heavy rain' : d.rain >= 1 ? (d.wet >= 0.5 ? 'rainy' : 'showers') : d.rain >= 0.3 ? 'a few sprinkles' : 'dry');
  // One crossing decision everywhere (app, emails): a Stay-in day gets no crossing times, and a no-go leg says
  // "no safe window" instead of printing a time.
  const crossTxt = (c, tz, lon, day) => {
    if (!c) return '';
    if (day && day.cls === 'poor') return 'stay in, no safe window out';
    const w = (x) => `${hmTxt(x.a, tz, lon)}-${hmTxt(x.b, tz, lon)}`;
    if (c.out && c.out.rate === 'nogo') return 'no safe window out';
    return [c.out && `out ${w(c.out)}${c.out.rate === 'caution' ? ' (sporty)' : ''}`,
      c.back && (c.back.rate === 'nogo' ? 'no safe window back in' : `back in ${w(c.back)}${c.back.rate === 'caution' ? ' (sporty)' : ''}`)].filter(Boolean).join(', ');
  };

  // ---------- one call: everything for a home port ----------
  // port: [name, lat, lon]; inlet: data/inlets.json row ({sea, tide}); runNm: how far out to judge the day (default 20)
  async function outlookFor(base, port, inlet, { limits, tz, runNm = 20, nDays = 7, keepToday = false } = {}) {
    const [name, lat, lon] = port, sea = inlet?.sea;
    // v300: offNm = how far out the open sea really is, where 20 nm still lands behind a reef (Belize City: inside Turneffe, 3 ft under NHC)
    const d = (inlet?.offNm || Math.min(40, Math.max(8, runNm))) / 60, b = (inlet?.off ?? sea ?? 90) * Math.PI / 180;   // v261: off = the way boats run offshore, where that isn't the inlet's own heading (Venice runs south down the passes)
    const olat = lat + d * Math.cos(b), olon = lon + d * Math.sin(b) / Math.cos(lat * Math.PI / 180);
    const [atInlet, offshore, turns, alerts] = await Promise.all([
      fetchWx(base, lat, lon),
      fetchWx(base, olat, olon).catch(() => null),
      fetchTides(inlet?.tide),
      fetchAlerts(lat, lon, sea).catch(() => ({ ok: false, list: [] })),
    ]);
    const off = offshore && offshore.wh.some((x) => x != null) ? offshore : atInlet;
    const hrs = inletHours(atInlet, turns, inlet, limits);
    const days = applyAlerts(dayScores(off, hrs, limits, tz, lon, nDays, keepToday), alerts, tz, lon);
    const now = hrs.find((h) => h.t >= Date.now() - 1800e3) || null;
    return { port: name, lat, lon, sea, tide: inlet?.tideName || null, hours: hrs, days, now, turns, alerts, at: off === offshore ? Math.round(d * 60) : 0, pres: { hours: off.hours, p: off.pres }, made: Date.now() };
  }

  // ---------- your fish patterns: what the water was like where you caught each species ----------
  const pct = (a, p) => { const v = a.filter((x) => x != null && x === x).sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))] : null; };
  const med = (a) => pct(a, 0.5);
  // moon age in days (0 = new, ~14.8 = full)
  const moonAge = (t) => { const syn = 29.530588853, ref = Date.UTC(2000, 0, 6, 18, 14); return (((t - ref) / 864e5) % syn + syn) % syn; };
  const moonTxt = (age) => {
    const dNew = Math.min(age, 29.530588853 - age), dFull = Math.abs(age - 14.77);
    if (dNew < 0.5) return 'new moon'; if (dFull < 0.5) return 'full moon';
    if (dNew < 2.5) return 'near new moon'; if (dFull < 2.5) return 'near full moon';
    return moonName(age);
  };
  // v377: the moon, per fish. 8 phases (0 new, 2 first quarter, 4 full, 6 last quarter). The starting point is what several
  // captains agree on (the captains' notes, Dec 2026); catch reports and logged catches move it as they come in (moonScores).
  const moonBucket = (age) => Math.floor(((age + 29.530588853 / 16) % 29.530588853) / (29.530588853 / 8)) % 8;
  const MOON_PH = ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'];
  function moonPrior(sp, lat, lon, month) {
    const k = String(sp || ''), car = lat != null && lat >= 10 && lat <= 27 && lon >= -80 && lon <= -59;
    if (/^(bluefin|yellowfin|bigeye|albacore)/.test(k)) return { s: [80, 70, 58, 50, 40, 48, 58, 72], low: 'tuna often feed through the bright nights and bite slow by day', high: 'daytime tuna bites tend to pick up toward the new moon' };
    if (/^blue/.test(k) && car) return { s: [60, 56, 56, 72, 88, 80, 56, 56], high: 'island blue marlin fleets fish the days around the full moon' };
    if (/^(blue|white|black|striped)/.test(k)) return { s: [62, 58, 56, 66, 74, 68, 56, 58], high: 'marlin often turn on around the moon' };
    if (/^wahoo/.test(k) && month >= 7 && month <= 9) return { s: [55, 55, 58, 70, 84, 72, 58, 55], high: 'summer wahoo bite best around the full moon' };
    if (/mutton|cubera|queen|snapper/.test(k) && month >= 5 && month <= 9) return { s: [55, 55, 58, 70, 85, 70, 55, 55], high: 'snapper gather to spawn around the summer full moons' };
    return { s: [78, 62, 48, 62, 78, 62, 48, 62] };
  }
  // C = { days: [8], fish: [8] } from Breakline catch reports and logged catches (all users, counts only) for this fish and area.
  // Each phase moves off the starting point by how much better or worse the catch rate ran on it, trusted more as days add up.
  function moonScores(sp, lat, lon, month, C) {
    const pr = moonPrior(sp, lat, lon, month), D = C?.days?.reduce((a, b) => a + b, 0) || 0, F = C?.fish?.reduce((a, b) => a + b, 0) || 0;
    if (D < 8 || !F) return { ...pr, n: 0 };
    const rate = F / D, s = pr.s.map((v, b) => { const d = C.days[b] || 0; if (!d) return v; const lift = (C.fish[b] / d) / rate; return Math.round(clamp(v + (d / (d + 12)) * clamp(45 * (lift - 1), -30, 30), 20, 95)); });
    return { ...pr, s, n: D, data: s.some((v, b) => Math.abs(v - pr.s[b]) >= 4) };
  }
  const moonName = (age) => (age < 1.85 || age >= 27.7 ? 'new moon' : age < 5.5 ? 'waxing crescent' : age < 9.2 ? 'first quarter' : age < 12.9 ? 'waxing gibbous' : age < 16.6 ? 'full moon' : age < 20.3 ? 'waning gibbous' : age < 24 ? 'last quarter' : 'waning crescent');
  const SPN = { yellowfin: 'Yellowfin tuna', bluefin: 'Bluefin tuna', bigeye: 'Bigeye tuna', blackfin: 'Blackfin tuna', albacore: 'Albacore', mahi: 'Mahi', wahoo: 'Wahoo', blue_marlin: 'Blue marlin', white_marlin: 'White marlin', sailfish: 'Sailfish', swordfish: 'Swordfish', kingfish: 'King mackerel', cobia: 'Cobia', flounder: 'Flounder', striper: 'Striped bass', red_drum: 'Red drum', black_drum: 'Black drum', trout: 'Speckled trout', snook: 'Snook', tarpon: 'Tarpon' };
  const spName = (k) => SPN[k] || String(k || 'Fish').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  function rangeBearing(a, b) {
    const R = 3440.065, toR = Math.PI / 180, dLa = (b[0] - a[0]) * toR, dLo = (b[1] - a[1]) * toR;
    const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLo / 2) ** 2;
    const y = Math.sin(dLo) * Math.cos(b[0] * toR), z = Math.cos(a[0] * toR) * Math.sin(b[0] * toR) - Math.sin(a[0] * toR) * Math.cos(b[0] * toR) * Math.cos(dLo);
    return [2 * R * Math.asin(Math.sqrt(x)), (Math.atan2(y, z) / toR + 360) % 360];
  }
  // catches: [{species, n, lat, lon, t (ms) | caught_at, c|conditions: {T, fm, chl, kt, brk, sal}, why: [...]}]
  function patterns(catches, { home, tz, minN = 3 } = {}) {
    const rows = (catches || []).filter((c) => !c.deleted && !c.deleted_at && c.species !== 'unknown').map((c) => ({
      sp: c.species, n: c.n || 1, lat: c.lat, lon: c.lon, t: typeof c.t === 'number' ? c.t : Date.parse(c.t || c.caught_at), c: c.c || c.conditions || {}, why: c.why || [],
    }));
    const by = new Map();
    for (const r of rows) { if (!by.has(r.sp)) by.set(r.sp, []); by.get(r.sp).push(r); }
    const out = [];
    for (const [sp, cs] of by) {
      const fish = cs.reduce((s, c) => s + c.n, 0), P = { species: sp, name: spName(sp), logs: cs.length, fish, ready: cs.length >= minN, insights: [] };
      if (!P.ready) { out.push(P); continue; }
      const col = (k) => cs.map((c) => c.c[k]).filter((x) => x != null && x === x);
      const T = col('T'), fm = col('fm'), chl = col('chl'), kt = col('kt'), brk = col('brk');
      if (T.length >= minN) { P.T = [pct(T, 0.2), med(T), pct(T, 0.8)]; P.insights.push(`Water ${P.T[0].toFixed(1)}-${P.T[2].toFixed(1)}°F, sweet spot about ${P.T[1].toFixed(1)}°F`); }
      if (fm.length >= minN) { P.fm = [pct(fm, 0.2), med(fm), pct(fm, 0.8)]; P.insights.push(`Depth ${Math.round(P.fm[0])}-${Math.round(P.fm[2])} fm`); }
      if (brk.length >= minN) { P.onBreak = brk.filter((x) => x >= 0.27).length / brk.length; if (P.onBreak >= 0.5) P.insights.push(`${Math.round(P.onBreak * 100)}% came on a temperature break`); else if (P.onBreak <= 0.2) P.insights.push('Most came away from the temp breaks'); }
      if (chl.length >= minN) { P.chl = [pct(chl, 0.2), med(chl), pct(chl, 0.8)]; const m = P.chl[1]; P.insights.push(m < 0.15 ? 'Clean blue water' : m < 0.35 ? `Blue-green edge water (about ${m.toFixed(2)} mg/m³)` : `Greener water (about ${m.toFixed(2)} mg/m³)`); }
      if (kt.length >= minN) { P.kt = med(kt); P.insights.push(P.kt >= 1.2 ? `Moving water, about ${P.kt.toFixed(1)} kt of current` : P.kt <= 0.5 ? 'Slack, slow water' : `About ${P.kt.toFixed(1)} kt of current`); }
      // time of day (local), month, moon
      const hrs = cs.map((c) => localParts(c.t, tz, c.lon).h), bins = [[4, 8, 'early morning (4-8 AM)'], [8, 11, 'mid-morning (8-11 AM)'], [11, 14, 'midday (11 AM-2 PM)'], [14, 18, 'afternoon (2-6 PM)'], [18, 24, 'evening'], [0, 4, 'night']];
      const hb = bins.map(([a, b, n]) => [n, hrs.filter((h) => h >= a && h < b).length]).sort((a, b) => b[1] - a[1]);
      if (hb[0][1] / cs.length >= 0.45) { P.time = hb[0][0]; P.insights.push(`Bite was mostly ${P.time}`); }
      const mons = {}; for (const c of cs) { const m = new Date(c.t).toLocaleString('en-US', { month: 'short', timeZone: tz || 'America/New_York' }); mons[m] = (mons[m] || 0) + c.n; }
      P.months = Object.entries(mons).sort((a, b) => b[1] - a[1]).map(([m]) => m);
      const ages = cs.map((c) => moonAge(c.t)), nearNF = ages.filter((a) => a < 4 || a > 25.5 || Math.abs(a - 14.77) < 3.7).length / cs.length;
      if (cs.length >= 4 && nearNF >= 0.7) { P.moon = 'nf'; P.insights.push('Mostly around the new and full moons'); }
      else if (cs.length >= 4 && nearNF <= 0.25) { P.moon = 'q'; P.insights.push('Mostly on the quarter moons'); }
      if (home) {
        const d = cs.map((c) => rangeBearing([home[1], home[2]], [c.lat, c.lon]));
        P.run = med(d.map((x) => x[0]));
        const sx = d.reduce((s, x) => s + Math.sin(x[1] * Math.PI / 180), 0), sy = d.reduce((s, x) => s + Math.cos(x[1] * Math.PI / 180), 0);
        P.brg = (Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360;
        P.insights.push(`Usually about ${Math.round(P.run)} nm ${card(P.brg)} of ${home[0]}`);
      }
      const tally = {}; for (const c of cs) for (const w of c.why) tally[w] = (tally[w] || 0) + 1;
      const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] / cs.length >= 0.4) P.insights.push(`You said "${top[0].toLowerCase()}" found the fish ${top[1]} of ${cs.length} times`);
      out.push(P);
    }
    return out.sort((a, b) => b.fish - a.fish);
  }
  // how well a day's water matches your pattern for a species (0-1), from a reading {T, fm, chl, kt, brk}
  function patternMatch(P, r) {
    if (!P?.ready || !r) return null;
    let s = 0, n = 0;
    const band = (v, q, w) => { if (v == null || !q) return; n += w; const [lo, , hi] = q, pad = (hi - lo) * 0.5 + 0.5; s += w * (v >= lo && v <= hi ? 1 : v >= lo - pad && v <= hi + pad ? 0.5 : 0); };
    band(r.T, P.T, 3); band(r.fm, P.fm, 1); band(r.chl, P.chl, 1);
    if (P.onBreak != null && r.brk != null) { n += 1.5; s += 1.5 * (r.brk >= 0.27 ? P.onBreak : 1 - P.onBreak); }
    return n ? s / n : null;
  }


  // ---------- the FISHING score for each day: a different question from the weather ----------
  // water: the server's read of today's charts inside your run (api/_fishwater.js): {label, onBreak: {nm2, dist, brg},
  //   window: {...}, mine: {...} (water matching YOUR pattern), run}. It fades toward neutral a few days out (water moves).
  // Also: barometer trend (falling = feeding, sharp rise behind a front = slow), moon (new/full, or your own moon
  // pattern), tide size (big tides move bait; counts more inshore) and how much of the water matches your pattern.
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function waterPts(w, run) {
    if (!w) return null;
    const far = (m) => (m.dist > (run || 60) * 0.75 ? -8 : m.dist < (run || 60) * 0.35 ? 4 : 0);
    if (w.onBreak?.nm2 >= 5) return { v: clamp(78 + Math.min(17, w.onBreak.nm2 / 40) + far(w.onBreak), 0, 100), txt: `${w.label} water on a temp break, ${w.onBreak.dist} nm ${card(w.onBreak.brg)}` };
    if (w.window?.nm2 >= 5) return { v: clamp(55 + Math.min(12, w.window.nm2 / 60) + far(w.window), 0, 100), txt: `${w.label} temperature water ${w.window.dist} nm ${card(w.window.brg)}, no strong break on it` };
    return { v: 18, txt: `No ${w.label.toLowerCase()} water inside your ${w.run || ''} nm run today`.replace('  ', ' ') };
  }
  // v285: the reading itself at t (hPa), for the day cards
  function presAt(pres, t) {
    if (!pres?.hours?.length) return null;
    let k = -1, bd = 5400e3; pres.hours.forEach((h, i) => { const d = Math.abs(h - t); if (d < bd && pres.p[i] != null) { bd = d; k = i; } });
    return k < 0 ? null : pres.p[k];
  }
  // "30.12 in, falling" for a day card
  const baroCard = (b) => (b ? `${(b.p * 0.02953).toFixed(2)} in (${Math.round(b.p)} mb)${b.dp == null ? '' : b.dp <= -6 ? ', dropping fast' : b.dp <= -1.5 ? ', falling' : b.dp < 1.5 ? ', steady' : b.dp < 5 ? ', rising' : ', rising sharply'}` : '');
  function presTrend(pres, t) {
    if (!pres?.hours?.length) return null;
    const at = (x) => { let k = -1, bd = 5400e3; pres.hours.forEach((h, i) => { const d = Math.abs(h - x); if (d < bd && pres.p[i] != null) { bd = d; k = i; } }); return k < 0 ? null : pres.p[k]; };
    const now = at(t); let then = at(t - 24 * 3600e3), span = 24;
    if (then == null) { then = at(t - 12 * 3600e3); span = 12; }
    if (now == null || then == null) return null;
    return (now - then) * (24 / span);
  }
  // v283 (Tyler: "add today's barometer reading to the outlook and compare it to tomorrow"): the reading now and at 7 AM
  // tomorrow (the hour the fishing score uses), each with its 24-hour trend in the same words the score uses
  const presWord = (dp) => (dp <= -6 ? 'dropping fast ahead of a front (fish often feed before it)' : dp <= -1.5 ? 'falling' : dp < 1.5 ? 'steady' : dp < 5 ? 'rising' : 'rising sharply behind a front, often a slow bite');
  function baroTxt(pres, tomorrowYmd, lon) {
    if (!pres?.hours?.length) return '';
    const at = (x) => { let k = -1, bd = 5400e3; pres.hours.forEach((h, i) => { const d = Math.abs(h - x); if (d < bd && pres.p[i] != null) { bd = d; k = i; } }); return k < 0 ? null : pres.p[k]; };
    const inHg = (p) => `${(p * 0.02953).toFixed(2)} in (${Math.round(p)} mb)`, now = Date.now(), p0 = at(now);
    if (p0 == null) return '';
    let d0 = presTrend(pres, now);
    if (d0 == null) { const p3 = at(now + 3 * 3600e3); if (p3 != null) d0 = (p3 - p0) * 8; }   // no past hours saved: the next 3 hours' trend
    const t7 = tomorrowYmd ? Date.parse(tomorrowYmd + 'T07:00:00Z') - ((lon ?? -75) / 15) * 3600e3 : null, p1 = t7 ? at(t7) : null, d1 = t7 ? presTrend(pres, t7) : null;
    let s = `Now ${inHg(p0)}${d0 != null ? `, ${presWord(d0)}` : ''}.`;
    if (p1 != null) {
      const ch = p1 - p0, chTxt = Math.abs(ch) < 0.7 ? 'about the same as now' : `${ch > 0 ? 'up' : 'down'} ${Math.abs(ch * 0.02953).toFixed(2)} in from now`;
      s += ` Tomorrow 7 AM ${inHg(p1)}, ${chTxt}.${d1 != null ? ` Into tomorrow morning it is ${presWord(d1)}, and that is what tomorrow's fishing score uses.` : ''}`;
    }
    return s;
  }
  function waterLine(water, run, tz, lon) {
    const wp = waterPts(water, run); if (!wp) return '';
    const iso = String(water.asof || '').match(/\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z?/)?.[0], t = iso ? Date.parse(iso) : NaN;
    const at = Number.isFinite(t) ? ` (charts as of ${localParts(t, tz, lon).wd} ${hmTxt(t, tz, lon)})` : '';
    return `Water, from today's charts${at}: ${wp.txt}. It moves, so it counts less each day out.`;
  }
  // v373 wind against the current (Tyler, Dec 17 2026: "You have wind, direction, and current direction"). Five captains'
  // sources agree for Southeast Florida and Keys sailfish: a hard wind blowing straight into the Stream makes the sails
  // tail down-sea and feed; wind running with the current (flat water) or a west wind across a hard current shuts it down.
  // [south, north, west, east, the way the Stream usually sets (degrees toward)]; a live reading from the chart wins.
  const STREAM = [[24.3, 25.4, -82.2, -80.2, 65], [25.4, 28.6, -80.6, -79.0, 5]];
  function windCur(d, ctx) {
    const { sp, lat, lon, cur, inshore } = ctx;
    if (sp !== 'sailA' || inshore || lat == null || !d.wind || d.wdir == null) return null;
    const box = STREAM.find(([s, n, w, e]) => lat >= s && lat < n && lon >= w && lon <= e); if (!box) return null;
    const live = cur && cur.kt >= 0.8 && cur.to === cur.to, to = live ? cur.to : box[4], kt = live ? cur.kt : null;
    const w = (d.wind[0] + d.wind[1]) / 2, a = angDiff(d.wdir, to), west = angDiff(d.wdir, 270) <= 40;
    const st = kt ? `the ${kt.toFixed(1)} kt Stream` : 'the Stream';
    if (w < 8) return [45, `light wind, so the sails won't tail on ${st}`];
    if (a <= 40) return w >= 12 ? [92, `${card(d.wdir)} wind ${Math.round(d.wind[0])}-${Math.round(d.wind[1])} kt against ${st}: sails tail and feed down-sea`] : [72, `${card(d.wdir)} wind against ${st}, a little light for tailing fish`];
    if (a >= 130) return [38, `wind running with ${st}: flat water, sails seldom tail`];
    if (west && (kt == null || kt >= 1.5)) return [35, `west wind across ${st}: often shuts the bite down`];
    return [55, `wind across ${st}`];
  }
  function fishScores(days, ctx = {}) {
    const { water, pres, turns, tz, lon, P, inshore, run, tideName, spLabel, sp, lat, moonC } = ctx;
    const stn = tideName ? ` (${String(tideName).split(',')[0]})` : '';
    const wp = waterPts(water, run), mine = water?.mine;
    const W = inshore ? { w: 0.30, p: 0.20, m: 0.15, pm: 0.15, t: 0.20 } : { w: 0.45, p: 0.20, m: 0.15, pm: 0.15, t: 0.05, wc: 0.25 };
    const ranges = []; for (let i = 0; i < (turns || []).length - 1; i++) if (turns[i].k !== turns[i + 1].k) ranges.push(Math.abs(turns[i].ft - turns[i + 1].ft));
    const avgRange = ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : null;
    return days.map((d, i) => {
      const parts = [], why = []; let baro = null;
      const fade = (v) => 50 + (v - 50) * Math.max(0.35, 1 - 0.15 * i);
      if (wp) parts.push(['w', fade(wp.v)]);
      // barometer at about 7 AM local that day
      const t7 = Date.parse(d.ymd + 'T07:00:00Z') - ((lon ?? -75) / 15) * 3600e3;   // ~7 AM local (solar time is close enough)
      const dp = presTrend(pres, t7), p7 = presAt(pres, t7);
      if (p7 != null) baro = { p: p7, dp };
      if (dp != null) {
        const v = dp <= -6 ? 60 : dp <= -1.5 ? 85 : dp < 1.5 ? 65 : dp < 5 ? 45 : 25;
        parts.push(['p', v]);
        why.push(dp <= -6 ? 'barometer dropping fast ahead of a front (fish often feed before it)' : dp <= -1.5 ? 'falling barometer' : dp < 1.5 ? 'steady barometer' : dp < 5 ? 'rising barometer' : 'sharp rise behind a front, often a slow bite');
      }
      const age = moonAge(Date.parse(d.ymd + 'T17:00:00Z')), nf = age < 2.5 || age > 27 || Math.abs(age - 14.77) < 2.5, q = Math.abs(age - 7.4) < 2.5 || Math.abs(age - 22.1) < 2.5;
      if (P?.moon) {      // your own catches have a moon pattern: that wins
        const mv = P.moon === 'nf' ? (nf ? 92 : q ? 35 : 60) : (q ? 90 : nf ? 40 : 60);
        parts.push(['m', mv]); why.push(`${moonTxt(age)}${(P.moon === 'nf' && nf) || (P.moon === 'q' && q) ? ', your best moon' : ''}`);
      } else {
        const b = moonBucket(age), M = moonScores(sp, lat, lon, +d.ymd.slice(5, 7), moonC), mv = M.s[b], pv = moonPrior(sp, lat, lon, +d.ymd.slice(5, 7)).s[b], seen = (moonC?.days?.[b] || 0) >= 3;
        parts.push(['m', mv]);
        const tag = seen && mv - pv >= 4 ? ', bites ran better on this moon in Breakline catch reports' : seen && pv - mv >= 4 ? ', bites ran slower on this moon in Breakline catch reports'
          : mv >= 72 && M.high ? `: ${M.high}` : mv <= 45 && M.low ? `: ${M.low}` : '';
        if (nf || q || tag) why.push(`${moonTxt(age)}${tag}`);
      }
      if (!avgRange) why.push('tide: no NOAA station nearby');
      if (avgRange) {                       // the day's average tide swing vs the week's
        const dayT = turns.filter((x) => localParts(x.t, tz, lon).ymd === d.ymd);
        const rs = []; for (let k = 0; k < dayT.length - 1; k++) if (dayT[k].k !== dayT[k + 1].k) rs.push(Math.abs(dayT[k].ft - dayT[k + 1].ft));
        if (rs.length) { const r = rs.reduce((x, y) => x + y, 0) / rs.length / avgRange; parts.push(['t', clamp(55 + (r - 1) * 80, 25, 90)]); why.push((r >= 1.15 ? 'big tides, strong current' : r <= 0.8 ? 'weak tides, slow current' : 'average tides') + stn); }
        else why.push(`tide: no full swing that day${stn}`);
      }
      const wc = windCur(d, ctx); if (wc) { parts.push(['wc', wc[0]]); why.push(wc[1]); }
      if (mine) {
        const v = mine.nm2 >= 5 ? clamp(70 + mine.nm2 / 50, 0, 95) : 30;
        parts.push(['pm', fade(v)]); why.push(mine.nm2 >= 5 ? `${Math.round(mine.nm2)} sq nm of water that matches where you catch them` : 'none of the water you usually catch them in is close');
      }
      let sw = 0, sv = 0; for (const [k, v] of parts) { sw += W[k]; sv += W[k] * v; }
      const score = sw ? Math.round(clamp(sv / sw, 0, 100)) : null, lab = score == null ? null : fishLabelOf(score);
      return { ymd: d.ymd, score, label: lab?.[1] || null, cls: lab?.[2] || null, why, water: !!wp, baro };
    });
  }

  // ---------- what's usually around, by month (v208) ----------
  // The scores read the water, not the calendar: white marlin water can show up off Ocean City in December with no white
  // marlin in it. SEASON = when a fish is usually around; nothing in the app or the emails recommends one outside it.
  // RULES = times you mostly can't keep one: only used when fish are put up against each other ("any fish", "try this").
  // [first month, last month], both included; 10.22 = through October 7. Fish not listed have no calendar there.
  // Typical years, not regulations. RULES from NOAA Fisheries, checked 2026-12-09: Atlantic mako retention is zero; red
  // snapper is open days a year in the South Atlantic and varies by state in the Gulf; 2026 South Atlantic gag May 1-Aug 2
  // and blueline May 1-Sep 1, golden closed Mar 27; Gulf gag Sep, amberjack Sep 1-Oct 13; Mid-Atlantic sea bass May 1-Dec 31.
  const SEASON = {
    north: { yellowfin: [5, 12], bigeye: [6, 12], mahi: [6, 10], white: [6, 10.22], blue: [6, 10.22], sailA: [7, 9], blackfin: [6, 11], wahoo: [7, 11], kingmack: [6, 10], spanish: [6, 9], cobia: [5, 9], amberjack: [6, 10], falsealb: [6, 11], bonito: [5, 11] },
    obx: { mangrove: [6, 10], bluefin: [11, 4], mahi: [5, 10], white: [5, 10], blue: [5, 10], sailA: [6, 9], spanish: [4, 10], cobia: [5, 9], falsealb: [4, 12], bonito: [4, 11] },
    south: { bluefin: [12, 4] }, gulf: {},
  };
  const RULES = {
    north: { blueline: [5, 10], seabass: [5, 12], cod: [9, 10] },
    obx: { gag: [5, 7], blueline: [5, 8], golden: [1, 3], redgrouper: [6, 12], seabass: [5, 12] },
    south: { gag: [5, 7], blueline: [5, 8], golden: [1, 3], redgrouper: [5, 12] },
    gulf: { bluefin: [0, 0], gag: [9, 9], amberjack: [9, 10] },
  };
  // v233: Cape Cod north. Sea bass are gone from New England's inshore bottom by about mid-November, at 53 F (Moser & Shepherd 2009)
  SEASON.gom = { ...SEASON.north, seabass: [5, 11.5] }; RULES.gom = RULES.north;
  // v322 (inshore research, qa/species-evidence.md Inshore): Virginia tarpon June-September (Eastern Shore seaside), NC
  // late June-September; Chesapeake trout April-December; Virginia and Maryland red drum mid-April to November; fluke inshore
  // May-October (offshore on the shelf edge in winter); New England stripers May-November (Maine and the Canal fall runs)
  // (by stretch of coast: INSEASON, below)
  const MON = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // US Atlantic and Gulf only; everywhere else there's no calendar kept, so nothing is held back
  const coastOf = (la, lo) => (la < 24 || la > 47 || lo > -60 || lo < -98.5 ? null : la >= 41.2 && lo > -71.2 ? 'gom' : la >= 36.5 ? 'north' : la >= 33.8 && lo > -79 ? 'obx' : la < 31 && lo < -81.2 ? 'gulf' : 'south');
  const during = (w, ymd) => { const m = +ymd.slice(5, 7) + (+ymd.slice(8, 10) - 1) / 31, end = Number.isInteger(w[1]) ? w[1] + 1 : w[1]; return w[0] <= w[1] ? m >= w[0] && m < end : m >= w[0] || m < end; };
  const today = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  // null = usually around (or no calendar kept), else when they are: { when: 'June to October 7' }
  // v322 (Tyler: "add the seasonality of the inshore fish too"): inshore runs by stretch of coast, finer than coastOf.
  // [fish, south, north, west, east, [first month, last month]]; the first box that holds the port wins. Sources in
  // qa/species-evidence.md (Inshore). Florida from the Keys to Tampa keeps tarpon all year (resident fish; Miami Dec-Jun,
  // the Keys Apr-Jun migrants, Boca Grande May-Jul), so it has no box.
  const INSEASON = [
    ['tarpon', 36.5, 38.6, -77.5, -74.5, [6, 9]],      // Virginia's Eastern Shore seaside, June to end of September
    ['tarpon', 33.8, 36.5, -79.0, -74.5, [6, 9]],      // Pamlico and Neuse, late June-September
    ['tarpon', 32.0, 33.8, -81.5, -78.0, [4, 10]],     // South Carolina, April-October (SC DNR)
    ['tarpon', 30.0, 32.0, -82.0, -80.0, [6, 9]],      // Georgia and the First Coast, June-September, peak August
    ['tarpon', 28.5, 30.8, -94.0, -88.5, [7, 10]],     // Louisiana and Mississippi, July-October (Grand Isle July-September)
    ['tarpon', 25.8, 30.0, -98.0, -94.0, [7, 10]],     // Texas passes, summer into fall
    ['trout', 36.5, 39.0, -77.5, -74.5, [4, 12]],      // Chesapeake: in April-May, out November-December
    ['reddrum', 36.5, 39.0, -77.5, -74.5, [4, 11]],    // Virginia shoals mid-April on, Virginia Beach and the lower Bay through fall
    ['blackdrum', 38.6, 40.6, -76.0, -73.8, [4, 10]],  // v404: Delaware Bay, the spring run April-June, a few through fall (DNREC, NJ DEP)
    ['blackdrum', 36.5, 38.6, -77.5, -74.5, [4, 11]],  // the Chesapeake and the Eastern Shore, spring run into fall (VMRC)
    ['flounder', 36.5, 41.2, -77.5, -69.0, [5, 10]],   // fluke inshore May-October, on the outer shelf in winter
    ['flounder', 41.2, 44.5, -71.2, -65.0, [6, 10]],
    ['striper', 41.2, 47.5, -71.2, -60.0, [5, 11]],    // New England: spring arrival, fall run gone by late November
    ['pompano', 36.5, 38.6, -77.5, -74.5, [6, 10]],    // v379: Virginia Beach and the Eastern Shore surf, summer into fall
    ['pompano', 33.8, 36.5, -79.0, -74.5, [4, 11]],    // the Outer Banks and NC beaches, spring to late fall; Florida all year (peak winter-spring)
    ['pompanoB', 36.5, 38.6, -77.5, -74.5, [6, 10]],   // v429: pompano from a boat, same seasons
    ['pompanoB', 33.8, 36.5, -79.0, -74.5, [4, 11]],
  ];
  function offSeason(k, la, lo, ymd) {
    const box = INSEASON.find(([f, s, n, w, e]) => f === k && la >= s && la < n && lo >= w && lo < e);
    const w = box ? box[5] : SEASON[coastOf(la, lo)]?.[k]; if (!w || during(w, ymd || today())) return null;
    const e = Math.floor(w[1]), d = Math.round((w[1] - e) * 31);
    return { when: `${MON[w[0]]} to ${MON[e]}${d ? ` ${d}` : ''}` };
  }
  function mostlyClosed(k, la, lo, ymd) {
    const c = coastOf(la, lo); if (!c) return false;
    if (k === 'mako' || k === 'snapper') return true;
    const w = RULES[c][k]; return !!w && !during(w, ymd || today());
  }
  // v266 (Tyler: "Yellowfin tuna are rarely caught in Stuart"): water can score high for a fish that seldom shows up there.
  // [fish, south, north, west, east, how much of the score to keep, why]. Southeast Florida, the Keys and the near Bahamas:
  // blackfin are the everyday tuna; a yellowfin is a lucky fish (Florida Sportsman; Palm Beach and Stuart charter reports).
  const RARE = [
    // v272: Fort Lauderdale to Fort Pierce: yellowfin picks only in the Bahamas or at buoy 41010 (app.js yfAway), and the note says so
    ['yellowfin', 26.0, 28.0, -80.6, -79.9, 0.6, "Yellowfin are rarely caught on Florida's side of the Stream here: blackfin are the tuna you usually catch. So the picks are only over in the Bahamas or around the Canaveral East buoy (41010), 120 miles off the Cape."],
    ['yellowfin', 24.3, 28.3, -81.9, -78.7, 0.6, "Yellowfin are rarely caught off Southeast Florida and the Keys. The water can look right, but blackfin are the tuna you usually catch here."],
    ['bigeye', 24.3, 28.3, -81.9, -78.7, 0.5, "Bigeye are rarely caught off Southeast Florida and the Keys, whatever the water looks like."],
    // v291 (Tyler: "white marlin should be much lower ... just not seasonally that available"): their run here is spring
    // (Key West: May-June; fishkeywest.com); in the winter sailfish season a white is an odd bycatch
    ['white', 24.3, 28.3, -81.9, -78.7, 0.5, "White marlin are rarely caught off Southeast Florida and the Keys this time of year. Their run here is in spring, mostly April to June; in winter, sailfish are the billfish.", [7, 8, 9, 10, 11, 12, 1, 2]],
    // v268 (Tyler: "double check all the rarely caught fish like yellowfin out of morehead city and charleston"). An 8th
    // field = the months it applies (1-12); none = all year. Sources in qa/species-evidence.md.
    // Crystal Coast: a real spring yellowfin run (Apr-May); thin from June on (no yellowfin landed at the 2017 Big Rock).
    ['yellowfin', 33.85, 35.0, -78.6, -76.0, 0.75, "Yellowfin show up off Morehead City mostly in spring. The rest of the year, the tuna you find are usually blackfin.", [6, 7, 8, 9, 10, 11, 12, 1, 2]],
    ['yellowfin', 35.0, 36.6, -76.5, -75.3, 0.75, "Yellowfin are thin off the Outer Banks in midsummer. Blackfin carry the summer tuna bite.", [7, 8, 9]],
    // South Carolina and Georgia: yellowfin have "all but disappeared" (Carolina Sportsman 2018); Governor's Cup: ~5 whites a year vs 57 blues, 155 sails
    ['yellowfin', 31.0, 33.85, -81.6, -78.6, 0.6, "Yellowfin are rarely caught off South Carolina and Georgia. The water can look right, but most days the tuna here are blackfin."],
    ['white', 31.0, 33.85, -81.6, -78.6, 0.7, "White marlin are not often caught off South Carolina and Georgia. Blue marlin and sailfish are far more likely."],
    ['yellowfin', 28.3, 31.0, -81.9, -80.0, 0.75, "Yellowfin are hit or miss on a normal day trip from Northeast Florida. They are more reliable far out, on the eastern side of the Gulf Stream."],
    // Virginia Saltwater Fishing Tournament 2024: 11 sailfish citations vs 113 white marlin
    ['sailA', 36.6, 40.6, -76.5, -73.5, 0.75, "Sailfish are not often caught off Virginia, Maryland and New Jersey. White marlin are the usual billfish here."],
    ['wahoo', 40.6, 42.5, -73.5, -69.5, 0.75, "Wahoo are an occasional summer catch out at the canyons, usually in clean, warm Gulf Stream water."],
    // West Florida: blue water is ~120 miles out and there is no bluewater charter fleet (Marlin 2016)
    ...['yellowfin', 'blue', 'white', 'wahoo', 'dorado'].map((k) => [k, 26.0, 29.5, -83.5, -81.9, 0.6, "Blue water is about 120 miles out from here. Few boats run that far, so this fish is rarely caught on a normal day."]),
    // Costa Rica Pacific: wahoo come every May-Aug but are a bonus fish; striped and black marlin ~0.03 a trip (UCR fishers' study)
    ['wahoo', 8.0, 11.2, -86.2, -82.9, 0.75, "Wahoo are not often caught here. When one bites, it is usually in clean, beautiful blue water, often near rocky points or floating debris."],
    ['striped', 8.0, 11.2, -86.2, -82.9, 0.6, "Striped marlin are rarely caught here. Sailfish and blue marlin are what this water usually produces."],
    ['black', 8.0, 11.2, -86.2, -82.9, 0.6, "Black marlin are rarely caught here. Sailfish and blue marlin are what this water usually produces."],
    ['wahoo', 32.5, 34.5, -120.5, -117.0, 0.5, "Wahoo almost never reach Southern California. San Diego boats run far south into Baja for them."],
  ];
  function rareHere(k, la, lo, when = new Date()) {
    const m = when.getMonth() + 1, r = RARE.find((x) => x[0] === k && la >= x[1] && la <= x[2] && lo >= x[3] && lo <= x[4] && (!x[7] || x[7].includes(m)));
    return r ? { f: r[5], note: r[6], head: r[5] <= 0.6 ? 'Rarely caught here.' : 'Not often caught here.' } : null;
  }
  // v222: red snapper seasons the states have closed for the year. [name, south, north, west, east, closed from, recheck on, opens (only when the date is set)]: after
  // the recheck date nothing is called closed until someone looks again. Checked 2026-12-10: Louisiana's private season ended Sep 7 (final
  // landings are over its share), Mississippi closed Sep 28 to May 22, Alabama closed Nov 16. Left alone on purpose: Florida is open
  // all December (Gulf, and Atlantic with the state's permit), Georgia and South Carolina too with a permit, Texas state waters all year.
  // v261 (round 18): a closure can stop at state water. [..., { coast, nm, note }]: closed only farther than nm from that coast line.
  const TX_COAST = [[25.96, -97.15], [26.6, -97.28], [27.2, -97.35], [27.6, -97.2], [27.85, -97.05], [28.1, -96.85], [28.4, -96.45], [28.65, -96.0], [28.85, -95.5], [29.1, -95.1], [29.33, -94.75], [29.55, -94.4], [29.68, -94.0], [29.72, -93.85]];
  const coastNm = (L, la, lo) => { let best = Infinity; for (let i = 1; i < L.length; i++) for (let f = 0; f <= 1; f += 0.1) { const a = L[i - 1][0] + (L[i][0] - L[i - 1][0]) * f, b = L[i - 1][1] + (L[i][1] - L[i - 1][1]) * f; best = Math.min(best, Math.hypot((la - a) * 60, (lo - b) * 60 * Math.cos(a * Math.PI / 180))); } return best; };
  const SHUT_ASOF = '2026-12-11', SHUT = { snapper: [
    // v261: Texas asked NOAA to close federal water to private boats Nov 21 to Dec 31 2026 (91 FR 75231). Texas state water (9 nm) stays open.
    // v274 (round 19): the federal rule only covers 2026; Texas then sets the 2027 federal season (2026 opened May 22, usually June 1), so not "January 1"
    ['federal water off Texas (past 9 nm)', 25.9, 29.9, -97.6, -93.8, '2026-11-21', '2027-06-01', "Texas sets next year's season, usually June 1", { coast: TX_COAST, nm: 9, note: 'Texas state water, inside 9 nm, is open.' }],
    ['Mississippi', 30.15, 30.8, -89.55, -88.4, '2026-09-28', '2027-05-01'],
    ['Alabama', 30.1, 30.8, -88.4, -87.52, '2026-11-16', '2027-05-01'],
    ['Louisiana', 28.5, 30.4, -93.8, -88.8, '2026-09-08', '2027-05-01'],
    ['North Carolina', 33.86, 36.55, -78.6, -74.5, '2026-10-12', '2027-05-01'],   // v224: the federal season was Oct 9 to 12, and NOAA's December permit season is Florida, Georgia and South Carolina only
  ], golden: [   // v226: South Atlantic recreational season closed Mar 27 2026 (limit caught), no keeping any until it opens Jan 1 (NOAA FB26-011). The Gulf is open.
    ['the South Atlantic', 29, 36.55, -81.9, -74.5, '2026-03-27', '2027-01-01', 'January 1'],
    ['the South Atlantic', 25.3, 29, -81.2, -79.6, '2026-03-27', '2027-01-01', 'January 1'],
    ['the South Atlantic', 24.2, 25.3, -82, -79.6, '2026-03-27', '2027-01-01', 'January 1'],
  ], gag: [   // v228: South Atlantic recreational season ended Aug 2 2026 (limit caught, 91 FR Apr 22 2026), then the Jan-Apr spawning closure runs to May 1. The Gulf is separate.
    ['the South Atlantic', 29, 36.55, -81.9, -74.5, '2026-08-02', '2027-05-01', 'May 1'],
    ['the South Atlantic', 25.3, 29, -81.2, -79.6, '2026-08-02', '2027-05-01', 'May 1'],
    ['the South Atlantic', 24.2, 25.3, -82, -79.6, '2026-08-02', '2027-05-01', 'May 1'],
    ['the Gulf', 24.0, 25.3, -87, -82, '2026-10-01', '2027-09-01'],     // v261: west of Key West (the Tortugas side) is Gulf water too
    ['the Gulf', 25.3, 30.8, -98, -81.6, '2026-10-01', '2027-09-01'],   // v229: federal and Florida Gulf season was Sep 1 to 30 2026 (NOAA bulletin); the 2027 dates aren't out
  ], amberjack: [   // v261 (round 18): Gulf federal season Sep 1 to Oct 13 2026, closed until Sep 1 2027 (NOAA FB26-029). State water off Florida follows it.
    ['the Gulf', 24.0, 25.3, -87, -82, '2026-10-14', '2027-09-01', 'September 1'],
    ['the Gulf', 25.3, 30.8, -98, -81.6, '2026-10-14', '2027-09-01', 'September 1'],
  ], trigger: [   // v232: Florida's Gulf season is Mar 1 to May 31 and Aug 1 to Dec 31, federal water the same (FWC, read 2026-12-10)
    ['the Gulf', 25.3, 30.8, -98, -81.6, '2027-01-01', '2027-03-01', 'March 1'],
    ['the Gulf', 25.3, 30.8, -98, -81.6, '2027-06-01', '2027-08-01', 'August 1'],
  ], cod: [   // v233: 50 CFR 648.89 and NOAA's recreational table, read 2026-12-10. One cod a day, 23 in, Sep 1 to Oct 31, and none at all from the stock west of 70W and south of Cape Cod.
    ['federal water south and west of Cape Cod (all year)', 35, 41.72, -77, -70.3, '2026-07-30', '2027-12-31'],
    ['federal water in the Gulf of Maine and on Georges Bank', 39, 45.3, -71.2, -65.5, '2026-11-01', '2027-09-01', 'September 1'],
  ], seabass: [   // v233: Massachusetts May 16 to Oct 14, 2026 (state hearing notice on 322 CMR 6). The 2027 dates weren't confirmed.
    ['Massachusetts', 41.2, 42.88, -71.2, -69.8, '2026-10-15', '2027-05-16'],
  ], haddock: [   // v233: the Gulf of Maine is shut each March (648.89). Georges Bank is open all year.
    ['the Gulf of Maine', 42, 45.3, -71.2, -66.9, '2027-03-01', '2027-04-01', 'April 1'],
  ], blueline: [   // v228: South Atlantic closed Sep 1 2026, opens May 1 2027 (NOAA bulletin, May 18 2026). North of the NC/VA line: below.
    ['the South Atlantic', 29, 36.55, -81.9, -74.5, '2026-09-01', '2027-05-01', 'May 1'],
    ['the South Atlantic', 25.3, 29, -81.2, -79.6, '2026-09-01', '2027-05-01', 'May 1'],
    ['the South Atlantic', 24.2, 25.3, -82, -79.6, '2026-09-01', '2027-05-01', 'May 1'],
    ['the Mid-Atlantic', 36.55, 45, -77.5, -66, '2026-11-15', '2027-05-15', 'May 15'],   // v229: federal season north of the NC/VA line is May 15 to Nov 14 (NOAA 2024 rule, unchanged for 2026)
  ] };
  // v233: places closed to bottom fishing for cod, haddock, pollock and the rest of the groundfish. [name, from, to (each year), rule, corners].
  // Boundaries from NOAA's own map layers (GARFO) and 322 CMR 8.07, read 2026-12-10. The app never picks a spot for these fish inside one.
  // Closed Area II: the rules we read don't clearly let private boats bottom fish it, so it counts as closed. The year-round Western Gulf
  // of Maine and Cashes Ledge areas are for commercial boats; NOAA's page lists private recreational boats as exempt.
  const GROUNDFISH = new Set(['cod', 'haddock', 'pollock', 'seabass']), AREAS = [
    ["Winter Massachusetts Bay spawning area", '11-01', '01-31', '50 CFR 648.81', [[42.393,-70.653],[42.128,-70.447],[42.14,-70.61],[42.188,-70.646],[42.209,-70.646],[42.23,-70.653],[42.253,-70.68],[42.278,-70.692]]],
    ["Massachusetts winter cod zone", '11-15', '01-31', '322 CMR 8.07', [[42.35,-70.99],[42.35,-70.667],[42.393,-70.653],[42.458,-70.707],[42.458,-70.96]]],
    ["Whaleback cod spawning area", '04-01', '06-30', '50 CFR 648.81', [[42.849,-70.537],[42.794,-70.594],[42.915,-70.698],[42.971,-70.644]]],
    ["Closed Area I North", '02-01', '04-15', '50 CFR 648.81', [[41.067,-69.017],[41.5,-69.383],[41.5,-68.794],[41.5,-68.5],[41.433,-68.5]]],
    ["Closed Area II", '01-01', '12-31', '50 CFR 648.81', [[41.308,-66.415],[41,-66.597],[41,-67.333],[42.368,-67.333],[41.977,-66.99]]],
  ];
  // the Southern New England cod stock: none may be kept, all year. Boats that can reach open cod water (Nantucket, Chatham) get no cod picks in it.
  const NOCOD = [[41.72, -77], [41.72, -70], [39, -70], [35, -70], [35, -77]];
  const inPoly = (p, la, lo) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][0] > la) !== (p[j][0] > la) && lo < (p[j][1] - p[i][1]) * (la - p[i][0]) / (p[j][0] - p[i][0]) + p[i][1]) c = !c; return c; };
  const shutAreas = (ymd) => { const m = (ymd || today()).slice(5); return AREAS.filter((a) => (a[1] <= a[2] ? m >= a[1] && m <= a[2] : m >= a[1] || m <= a[2])); };
  // the US/Canada line in the Gulf of Maine and on Georges Bank (International Court of Justice, 1984)
  const HAGUE = [[40.45, -65.70], [42.519, -67.468], [42.887, -67.743], [44.187, -67.280], [44.8, -66.9]];
  const canada = (la, lo) => { if (la < 40.45 || la > 44.8 || lo > -60) return false; const i = HAGUE.findIndex((p, j) => j && la <= p[0]), a = HAGUE[i - 1], b = HAGUE[i]; return lo > a[1] + (b[1] - a[1]) * (la - a[0]) / (b[0] - a[0]); };
  // v248: whose water a spot is in, for a boat from a US port. NOAA's US maritime boundary lines (maritimeboundaries.noaa.gov, Dec 11 2026).
  // The Bahamas line is the one the US uses; the two countries have never settled it. South of Cay Sal the split with Cuba is ours, roughly halfway.
  const L_MXP = [[32.534,-117.125],[32.531,-117.184],[32.528,-117.239],[32.553,-117.263],[32.59,-117.465],[32.616,-117.719],[32.627,-117.826],[31.88,-118.219],[31.133,-118.606],[30.848,-120.24],[30.542,-121.867]];
  const L_MXG = [[25.957,-97.146],[25.971,-96.979],[25.976,-96.924],[26.009,-96.808],[26.009,-96.705],[26.008,-94.769],[25.997,-93.455]];
  const L_CU = [[25.207,-86.553],[24.738,-85.72],[24.278,-84.769],[24.16,-84.491],[23.977,-84.0],[23.901,-83.693],[23.874,-83.55],[23.831,-83.25],[23.823,-83.0],[23.825,-82.853],[23.828,-82.815],[23.854,-82.666],[23.854,-82.416],[23.828,-82.166],[23.818,-82.003],[23.818,-81.833],[23.848,-81.5],[23.898,-81.329],[23.925,-81.215]];
  const L_BS = [[23.925,-81.215],[24.0,-81.188],[24.039,-81.151],[24.14,-81.033],[24.325,-80.756],[24.376,-80.649],[24.392,-80.603],[24.442,-80.492],[24.504,-80.323],[24.551,-80.222],[24.607,-80.064],[24.642,-79.999],[24.718,-79.827],[24.984,-79.747],[25.065,-79.708],[25.164,-79.693],[25.281,-79.69],[25.373,-79.705],[25.518,-79.703],[25.677,-79.707],[25.728,-79.716],[25.89,-79.696],[25.992,-79.667],[26.136,-79.598],[26.316,-79.532],[26.389,-79.498],[26.485,-79.498],[26.589,-79.514],[26.637,-79.526],[26.742,-79.54],[26.921,-79.577],[27.008,-79.588],[27.1,-79.588],[27.198,-79.582],[27.27,-79.571],[27.434,-79.527],[27.882,-79.476],[28.286,-79.19]];
  const southOf = (L, la, lo) => { for (let i = 1; i < L.length; i++) { const a = L[i - 1], b = L[i]; if ((a[1] <= lo) !== (b[1] <= lo)) return la < a[0] + (b[0] - a[0]) * (lo - a[1]) / (b[1] - a[1]); } return false; };
  const usPort = (la, lo) => (la > 32.53 && la < 49.5 && lo > -125 && lo < -117) || (la > 24.4 && la < 45.5 && lo > -97.9 && lo < -66.9 && !(la < 28.5 && lo > -79.9) && !(la < 25.97 && lo < -90));
  function waters(home, la, lo) {
    if (!home || la > 32.63 || !usPort(home[1], home[2])) return null;
    if (lo < -110) return (lo > -117.125 && la < 32.53) || southOf(L_MXP, la, lo) ? 'mx' : null;
    if (southOf(L_MXG, la, lo)) return 'mx';
    if (southOf(L_CU, la, lo)) return 'cu';
    if (la < 23.925 && lo > -81.215 && lo < -70) return la < 23.3 ? 'cu' : 'bs';
    if (la >= 23.925 && la < 28.286 && lo > -81.215 && lo < -70) { const i = L_BS.findIndex((p, j) => j && la <= p[0]), a = L_BS[i - 1], b = L_BS[i]; return lo > a[1] + (b[1] - a[1]) * (la - a[0]) / ((b[0] - a[0]) || 1) ? 'bs' : null; }
    return null;
  }
  const WATERS = { mx: "Mexico water: permit needed, local rules apply.", bs: "Bahamas water: permit needed, local rules apply." };
  const areaAt = (la, lo, ymd) => shutAreas(ymd).find((a) => inPoly(a[4], la, lo)) || null;
  // spot: la/lo is a fishing spot, not the home port. A port is on the beach, so a closure past state water still counts for it (picks go farther out).
  function closedNow(k, la, lo, ymd, spot) {
    const d = ymd || today(), x = (SHUT[k] || []).find(([, s, n, w, e, from, till, , o]) => la >= s && la <= n && lo >= w && lo <= e && d >= from && d < till && (!o || !spot || coastNm(o.coast, la, lo) > o.nm));
    return x ? { shut: x[0], asOf: SHUT_ASOF, opens: x[7] || null, note: x[8]?.note || '' } : null;
  }
  // the fishing score and the emails follow the fish picked in the app. When it's out of season, they read the water for one that isn't.
  function standIn(k, la, lo, ymd, skip) {
    const gone = (skip || []).includes(k), off = offSeason(k, la, lo, ymd); if (!off && !gone) return { key: k, note: '' };
    const L0 = la < 30 ? ['mahi', 'yellowfin', 'bluefin', 'wahoo', 'blackfin'] : ['yellowfin', 'bluefin', 'mahi', 'bigeye', 'wahoo'], ok = L0.filter((x) => !(skip || []).includes(x));   // v212: never a fish they left out
    const key = ok.find((x) => !offSeason(x, la, lo, ymd)) || ok[0] || 'yellowfin';
    if (!off || gone) return { key, note: '' };
    return { key, off, note: (names) => `${names[0]} aren't usually around here now (${off.when} is typical), so this looks at ${names[1].toLowerCase()} instead. ` };
  }

  globalThis.BLOutlook = {
    offSeason, mostlyClosed, closedNow, rareHere, standIn, GROUNDFISH, shutAreas, areaAt, inPoly, canada, waters, WATERS, NOCOD,
    DEFAULT_LIMITS, card, angDiff, localParts, hmTxt, dayTxt, labelOf, fishLabelOf, seasTxt, windTxt, rainTxt, crossTxt, fishScores,
    wxIndex, wxCell, fetchWx, fetchTides, tideAt, inletHours, crossingTimes, dayScores, outlookFor, fetchAlerts, applyAlerts, warnTxt,
    patterns, patternMatch, moonAge, moonName, moonTxt, moonBucket, moonPrior, moonScores, MOON_PH, waterLine, spName, rangeBearing, baroTxt, baroCard,
  };
})();
