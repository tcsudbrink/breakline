// Landing-page demo chart (v104): a read-only look at today's water temp, straight from Breakline's saved copies
// (the same files the app uses: live/manifest.json + value-encoded PNGs). Pan, zoom, tap for the temperature.
// Loads Leaflet and the data only when the section scrolls into view, so the page itself stays fast.
(() => {
  const box = document.getElementById('demoMap'); if (!box) return;
  const LIVE = 'https://tcsudbrink.github.io/breakline/live/';
  const STOPS = ['#2a0a4a', '#3b1f9e', '#1d5fd6', '#14a6e0', '#1fd1b0', '#7ddc3a', '#f2e030', '#f8a22a', '#e9472a', '#b5122f', '#6e0a1e'];
  const AREAS = {
    // v199: zones are painted in order, the finer one last. Florida alone stopped at 28.5 N, a hard edge across the
    // state on a wide screen; the East Coast box underneath fills the rest
    ma: { label: 'Mid-Atlantic & Outer Banks', zones: ['east'], view: [[34.6, -77.2], [40.4, -70.2]] },
    fl: { label: 'Florida & the Bahamas', zones: ['east', 'fl'], view: [[23.8, -83.2], [28.2, -76.2]] },
    gulf: { label: 'Northern Gulf', zones: ['east'], view: [[26.6, -92.0], [30.6, -84.6]] },
    cr: { label: 'Costa Rica', zones: ['cr'], view: [[7.6, -87.6], [11.2, -83.4]] },
    cancun: { label: 'Isla Mujeres & Cancún', zones: ['cancun'], view: [[19.9, -87.6], [22.3, -85.4]] },
  };
  const note = document.getElementById('demoNote');
  const say = (t) => { if (note) note.textContent = t; };
  const loadCss = (h) => new Promise((ok) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = h; l.onload = ok; l.onerror = ok; document.head.appendChild(l); });
  const loadJs = (s) => new Promise((ok, no) => { const e = document.createElement('script'); e.src = s; e.onload = ok; e.onerror = no; document.head.appendChild(e); });
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const LUT = (() => { const c = STOPS.map(hex), out = new Uint8ClampedArray(256 * 3); for (let i = 0; i < 256; i++) { const t = i / 255 * (c.length - 1), k = Math.min(c.length - 2, Math.floor(t)), f = t - k; for (let j = 0; j < 3; j++) out[i * 3 + j] = c[k][j] + (c[k + 1][j] - c[k][j]) * f; } return out; })();
  const F = (c) => c * 9 / 5 + 32;

  let map, man, overlays = [], grids = [], cur = null;
  const DEC = new Map();
  const pickEntry = (zone) => {
    const it = man.items;
    const mur = Object.keys(it).filter((k) => k.startsWith(`${zone}/sst/mur/`) && it[k].file).sort().pop();
    const gp = Object.keys(it).filter((k) => k.startsWith(`${zone}/sst/geopolar/`) && it[k].file).sort().pop();
    const k = [mur, gp].filter(Boolean).sort((a, b) => b.split('/').pop().localeCompare(a.split('/').pop()))[0];
    return k ? it[k] : null;
  };
  async function decode(e) {
    const r = await fetch(LIVE + e.file); if (!r.ok) throw new Error('chart file missing');
    const bmp = await createImageBitmap(await r.blob()), c = document.createElement('canvas'); c.width = e.nx; c.height = e.ny;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
    const px = x.getImageData(0, 0, e.nx, e.ny).data, [lo, hi] = man.enc[e.enc], v = new Float32Array(e.nx * e.ny);
    for (let i = 0; i < v.length; i++) { const q = px[i * 4]; v[i] = q <= 1 ? NaN : F(lo + (q - 1) / 254 * (hi - lo)); }
    return { ...e, v };   // rows run north -> south (PNG order): lat = lat0 + j * dlat, dlat < 0
  }
  function paint(gs, view) {
    // stretch the colors across what's in the area's view (2nd-98th percentile), like the app's Auto range
    const [[s, w], [n, ea]] = view, vals = [];
    const g0 = gs[gs.length - 1];   // the finest grid sets the range
    for (let j = 0; j < g0.ny; j++) { const la = g0.lat0 + j * g0.dlat; if (la < s || la > n) continue; for (let i = 0; i < g0.nx; i++) { const lo = g0.lon0 + i * g0.dlon; if (lo < w || lo > ea) continue; const t = g0.v[j * g0.nx + i]; if (t === t) vals.push(t); } }
    vals.sort((a, b) => a - b);
    const a = vals[Math.floor(vals.length * 0.02)] ?? 40, b = vals[Math.floor(vals.length * 0.98)] ?? 85;
    for (const o of overlays) map.removeLayer(o); overlays = [];
    for (const g of gs) overlays.push(paintOne(g, a, b));
    const lg = document.getElementById('demoLegend');
    if (lg) lg.innerHTML = `<span>${Math.round(a)}°F</span><i style="background:linear-gradient(90deg,${STOPS.join(',')})"></i><span>${Math.round(b)}°F</span>`;
  }
  function paintOne(g, a, b) {
    // the grid is even in latitude, the map is Mercator: resample each output row from the latitude it lands on
    const N = g.lat0 - g.dlat / 2, S = g.lat0 + (g.ny - 0.5) * g.dlat;
    const my = (la) => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360)), yN = my(N), yS = my(S), H = g.ny * 2;
    const c = document.createElement('canvas'); c.width = g.nx; c.height = H;
    const x = c.getContext('2d'), img = x.createImageData(g.nx, H);
    for (let r = 0; r < H; r++) {
      const yy = yN + (yS - yN) * (r + 0.5) / H, la = (Math.atan(Math.exp(yy)) - Math.PI / 4) * 360 / Math.PI;
      const j = Math.round((la - g.lat0) / g.dlat); if (j < 0 || j >= g.ny) continue;
      for (let i = 0; i < g.nx; i++) {
        const t = g.v[j * g.nx + i]; if (t !== t) continue;
        const k = Math.round(Math.max(0, Math.min(1, (t - a) / (b - a))) * 255) * 3, o = (r * g.nx + i) * 4;
        img.data[o] = LUT[k]; img.data[o + 1] = LUT[k + 1]; img.data[o + 2] = LUT[k + 2]; img.data[o + 3] = 235;
      }
    }
    x.putImageData(img, 0, 0);
    // cell centers -> image edges (dlat < 0: row 0 is the north edge)
    const bounds = [[g.lat0 + (g.ny - 0.5) * g.dlat, g.lon0 - g.dlon / 2], [g.lat0 - g.dlat / 2, g.lon0 + (g.nx - 0.5) * g.dlon]];
    return L.imageOverlay(c.toDataURL(), bounds, { opacity: 1, interactive: false }).addTo(map);
  }
  async function show(key) {
    const A = AREAS[key]; cur = key;
    document.querySelectorAll('#demoAreas button').forEach((b) => b.classList.toggle('on', b.dataset.a === key));
    map.setMaxBounds(null); map.setMinZoom(4); map.fitBounds(A.view);
    const es = A.zones.map(pickEntry).filter(Boolean); if (!es.length) { say('No chart saved for this area right now. Try another.'); return; }
    const e = es[es.length - 1];
    say('Loading today’s water…');
    try {
      const gs = await Promise.all(es.map((x) => { if (!DEC.has(x.file)) DEC.set(x.file, decode(x).catch((er) => { DEC.delete(x.file); throw er; })); return DEC.get(x.file); }));
      if (cur !== key) return;
      grids = gs; paint(gs, A.view);
      // keep panning inside the widest box, so nobody drags into a blank edge (the union of two boxes is an L shape,
      // which left blank corners zoomed out)
      const big = gs.reduce((m, g) => (g.nx * Math.abs(g.dlon) * g.ny * Math.abs(g.dlat) > m.nx * Math.abs(m.dlon) * m.ny * Math.abs(m.dlat) ? g : m));
      const N = big.lat0 - big.dlat / 2, S = big.lat0 + (big.ny - 0.5) * big.dlat, W = big.lon0 - big.dlon / 2, E = big.lon0 + (big.nx - 0.5) * big.dlon;
      map.setMaxBounds([[S, W], [N, E]]); map.setMinZoom(Math.max(4, map.getBoundsZoom([[S, W], [N, E]], true)));
      const d = new Date(e.time).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
      say(`Water temp, cloud-free, ${d}. Tap the water for a reading. The full chart adds temp breaks, color, eddies, currents and where to fish.`);
    } catch (err) { say('Couldn’t load the chart right now. Try again in a minute.'); }
  }
  async function start() {
    say('Loading today’s water…');
    try {
      await loadCss('vendor/leaflet.css'); await loadJs('vendor/leaflet.js');
      man = await (await fetch(`${LIVE}manifest.json?t=${Math.floor(Date.now() / 600000)}`)).json();
    } catch (e) { say('Couldn’t load the chart right now.'); return; }
    map = L.map(box, { zoomSnap: 0.25, minZoom: 4, maxZoom: 10, attributionControl: true, scrollWheelZoom: false, worldCopyJump: false });
    const ESRI = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/';
    L.tileLayer(`${ESRI}World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { attribution: 'Esri, HERE, Garmin, OpenStreetMap · NASA JPL MUR / NOAA', maxZoom: 10 }).addTo(map);
    map.createPane('labels').style.zIndex = 650; map.getPane('labels').style.pointerEvents = 'none';
    L.tileLayer(`${ESRI}World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: 'labels', maxZoom: 10 }).addTo(map);
    map.on('click', (ev) => {
      if (!grids.length) return;
      const { lat, lng } = ev.latlng; let t = NaN;
      for (const g of [...grids].reverse()) {   // the finest grid first
        const j = Math.round((lat - g.lat0) / g.dlat), i = Math.round((lng - g.lon0) / g.dlon);
        t = i >= 0 && j >= 0 && i < g.nx && j < g.ny ? g.v[j * g.nx + i] : NaN; if (t === t) break;
      }
      const ll = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lng).toFixed(2)}°${lng >= 0 ? 'E' : 'W'}`;
      L.popup({ closeButton: false, className: 'demo-pop' }).setLatLng(ev.latlng)
        .setContent(t === t ? `<b>${t.toFixed(1)}°F</b><br><small>${ll}</small><br><a href="/app?signup">See the breaks here &rarr;</a>` : `<small>${ll}<br>Land or no data</small>`).openOn(map);
    });
    document.querySelectorAll('#demoAreas button').forEach((b) => { b.onclick = () => show(b.dataset.a); });
    show('ma');
  }
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '300px' });
  io.observe(box);
})();
