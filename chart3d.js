/* Breakline 3-D chart (v485). Loaded the first time someone taps 3D. (Tyler: "convert the whole screen to the 3D map like Time Zero")
 * The flat chart keeps running underneath: it loads the data, and everything it draws is laid over the sea floor here.
 *   - ground: a grid of heights around the view. The app's own depth grids first (at once, and offline), then NOAA's DEM
 *     mosaic, then close in the same sonar surveys the 3-D bottom view uses (bottom3d.js).
 *   - picture: the chart's layers painted onto a canvas bigger than the screen, because a tilted view sees past its edges.
 *   - words: lifted out of that picture and drawn upright on top, so they read whichever way the chart is turned.
 *   - pins, the boat, popups: the chart's own live elements, moved to where they belong in 3-D, so a tap works as always.
 * Places are in "world" units: web mercator, 0 to 1 across the globe.
 */
(() => {
'use strict';
const MEM = [];
const FM = 1.8288, D2R = Math.PI / 180, EARTH = 40075016.686, FOV = 0.66, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// DEM_all answers 0 offshore once a box is past ~300 nm, so zoomed out it's the global mosaic (same depths, always filled)
const DEM = (z) => `https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/${z >= 11 ? 'DEM_all' : 'DEM_global_mosaic'}/ImageServer/exportImage`;
const wx = (lon) => lon / 360 + 0.5, wy = (lat) => { const s = Math.sin(clamp(lat, -85, 85) * D2R); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const lonOf = (x) => (x - 0.5) * 360, latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / D2R;

const VS = `#version 300 es
in vec2 p; in float h; in vec2 g; uniform mat4 M; uniform vec4 box, near, far; uniform vec2 tgt; uniform float W, up, mid, cap;
out float d; out vec2 gr, uv, uf; out float fog; uniform float R;
void main(){ vec2 w=box.xy+p*box.zw, q=(w-tgt)*W; d=h; gr=g; uv=(w-near.xy)/near.zw; uf=(w-far.xy)/far.zw; fog=length(q)/R; gl_Position=M*vec4(q.x,(min(h,cap)-mid)*up,q.y,1.); }`;
const FS = `#version 300 es
precision highp float; in float d; in vec2 gr, uv, uf; in float fog; uniform sampler2D tn, tf; uniform float lo, hi, ex, hasN, hasF, every; uniform vec3 sky, land; uniform vec4 sea; uniform float dep, q[9]; out vec4 c;
vec3 ramp(float t){ vec3 a[5]=vec3[5](vec3(.05,.10,.20),vec3(.07,.18,.34),vec3(.10,.30,.48),vec3(.20,.46,.60),vec3(.46,.68,.72)); float x=clamp(t,0.,1.)*4.; int i=int(min(floor(x),3.)); return mix(a[i],a[i+1],x-float(i)); }
// red is shallow, blue is deep, like a plotter's 3-D. Half the steps follow how much bottom lies at each depth, so a flat shelf beside a canyon still shows its shape
vec3 depthCol(float d){ vec3 a[9]=vec3[9](vec3(.86,.10,.10),vec3(.96,.38,.10),vec3(.99,.68,.14),vec3(.97,.92,.25),vec3(.52,.84,.22),vec3(.10,.68,.32),vec3(.08,.66,.72),vec3(.12,.40,.84),vec3(.13,.16,.52));
  if(d>=q[0]) return a[0]; for(int i=0;i<8;i++) if(d>=q[i+1]) return mix(a[i],a[i+1],(q[i]-d)/max(q[i]-q[i+1],.001)); return a[8]; }
float edge(vec2 u,float s){ vec2 e=min(u,1.-u); return smoothstep(0.,s,min(e.x,e.y)); }
void main(){
  vec3 k = d>0. ? land : dep>.5 ? depthCol(d) : mix(ramp((d-lo)/max(hi-lo,.01)),sea.rgb,sea.a);
  if(every>0. && d<0.){ float f=d/every, w=fwidth(f); if(w<.45) k=mix(k,vec3(.02,.06,.12),(1.-smoothstep(0.,1.3,abs(fract(f-.5)-.5)/w))*.35); }
  if(hasF>.5 && dep<.5 && d<=0.){ vec4 t=texture(tf,uf); k=mix(k,t.rgb/max(t.a,.001),t.a*edge(uf,.02)); }
  if(hasN>.5){ vec4 t=texture(tn,uv); k=mix(k,t.rgb/max(t.a,.001),t.a*edge(uv,.05)); }
  vec3 n=normalize(vec3(-gr.x*ex,1.,-gr.y*ex)), L=normalize(vec3(-.55,.78,-.42));
  float s=max(dot(n,L),0.)/.78;
  k*=d>0. ? .9 : (dep>.5 ? clamp(.38+.62*s,.3,1.3) : clamp(.66+.36*s,.6,1.15));
  c=vec4(mix(k,sky,smoothstep(.55,1.,fog)),1.);
}`;
const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };

const CSS = `#map.c3d-on>.c3d{position:absolute;inset:0;width:100%;height:100%;z-index:300}#map>.c3d.gl{touch-action:none;cursor:grab;outline:none;outline-offset:-4px}#map>.c3d.gl:focus-visible:not(.ptr){outline:3px solid #6cc7ff}#map>.c3d.ov{pointer-events:none}
#map.c3d-on .c3d-hid,#map.c3d-on>.flow-canvas{visibility:hidden!important}
#map.c3d-on .leaflet-marker-icon,#map.c3d-on .leaflet-tooltip,#map.c3d-on .leaflet-popup{transition:none!important}
.c3d-bar{position:absolute;left:10px;top:150px;z-index:900;display:flex;flex-direction:column;gap:5px}
.c3d-bar button{width:40px;height:40px;padding:0;display:grid;place-items:center;border-radius:9px;border:1px solid #35506e;background:#0b1727e8;color:#eaf3fb;cursor:pointer}.c3d-bar button:focus-visible{outline:3px solid #6cc7ff;outline-offset:2px}.c3d-bar button:disabled{opacity:.45}
.c3d-bar.fold button:not(.c3d-mn){display:none}@media (max-width:640px){.c3d-bar{gap:4px}.c3d-bar button{height:38px}}
.c3d-bar button.on{border-color:#fff;box-shadow:0 0 0 1px #fff}
.c3d-key{position:absolute;left:58px;top:150px;z-index:899;pointer-events:none;display:grid;grid-template-columns:12px auto;gap:3px 6px;padding:6px 8px;border-radius:9px;background:#0b1727e0;border:1px solid #35506e;color:#eaf3fb;font:600 11px/1 system-ui,sans-serif}
.c3d-key[hidden]{display:none}.c3d-key b{grid-column:1/3;font-size:11px;color:#b9c9da}.c3d-key i{border-radius:4px;height:150px;background:linear-gradient(#db1a1a,#f5611a,#fcad24,#f7eb40,#85d638,#1aad52,#14a8b8,#1f66d6,#212985)}.c3d-key span{display:flex;flex-direction:column;justify-content:space-between;white-space:nowrap}.c3d-key u{text-decoration:none}
@media (max-width:640px){body.pp-open .c3d-bar,body.pp-open .c3d-key{visibility:hidden}}
body.whyplay .c3d-dc{visibility:hidden}
#map.c3d-on .why-img{transition:none}
body.c3d-depth #legend{display:none!important}
.c3d-tip{position:absolute;left:50%;transform:translateX(-50%);top:150px;z-index:899;padding:9px 13px;border-radius:10px;background:#0b1727f2;border:1px solid #35506e;color:#fff;font:600 14px/1.35 system-ui,sans-serif;text-align:center;width:max-content;max-width:min(30em,calc(100% - 130px));pointer-events:none}`;

// api: { map, tx, depthAt(lat,lon)->m, paint(ctx,size), picks()->[{lat,lon,n,col,r}], deep()->Promise<BL3D>, step(range fm)->fm, bg()->color or '', onExit(), store, offline() }
function start(api) {
  const { map, tx } = api, box = map.getContainer();
  const el = (t, c, h = '') => { const e = document.createElement(t); e.className = c; e.innerHTML = h; return e; };
  if (!document.getElementById('c3dCss')) { const s = el('style', ''); s.id = 'c3dCss'; s.textContent = CSS; document.head.append(s); }
  const cv = el('canvas', 'c3d gl'), ov = el('canvas', 'c3d ov');
  const gl = cv.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' }); if (!gl) return null;
  cv.tabIndex = 0; cv.setAttribute('role', 'application'); cv.setAttribute('aria-label', tx('3-D chart. Arrow keys move it, Q and E turn it, R and F tilt it, plus and minus zoom.'));
  const c2 = ov.getContext('2d'), phone = () => Math.min(innerWidth, innerHeight) < 640;
  const N = phone() ? 320 : 480, TEX = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const born = performance.now(), marks = {};
  let on = true, raf = 0, w = 1, h = 1, dpr = 1, M = null, eye = null, far = 1;
  const c0 = map.getCenter(), cam = { x: wx(c0.lng), y: wy(c0.lat), z: map.getZoom(), yaw: 0, pit: 0.02, mid: 0 }, to = { yaw: 0, pit: phone() ? 0.78 : 0.86 };      // starts flat and leans over, so it's clear it's the same chart
  const W = () => 256 * 2 ** cam.z, ppm = () => W() / (EARTH * Math.cos(latOf(cam.y) * D2R));
  let G = null, ex = 1, exTo = 1, stretch = 1, words = [], want = api.store.get('c3dDepth', true) !== false, depth = want && !api.busy(), near = null, wide = null, lastT = 0;

  // ---------- GL ----------
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error('3-D chart shader', gl.getShaderInfoLog(x)); return x; };
  const P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(P); gl.useProgram(P);
  const UL = {}, U = (n) => (UL[n] ??= gl.getUniformLocation(P, n)), buf = {};
  for (const [k, sz] of [['p', 2], ['h', 1], ['g', 2]]) { const l = gl.getAttribLocation(P, k); buf[k] = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf[k]); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 0, 0); }
  const CNT = (N - 1) * (N - 1) * 6;
  {
    const a = new Float32Array(N * N * 2), ix = new Uint32Array(CNT); let q = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i; a[k * 2] = i / (N - 1); a[k * 2 + 1] = j / (N - 1);
      if (i < N - 1 && j < N - 1) { ix[q++] = k; ix[q++] = k + N; ix[q++] = k + 1; ix[q++] = k + 1; ix[q++] = k + N; ix[q++] = k + N + 1; }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.p); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
  }
  gl.enable(gl.DEPTH_TEST);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT))); return t; };
  const TN = tex(), TF = tex();
  const upload = (t, c) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); };

  // ---------- the ground ----------
  const side = () => clamp(Math.max(w, h) * 1.4, 900, 1900);                   // the painted square, in chart pixels
  const at = (x, y) => {                                                       // height (m) at a world point
    if (!G) return 0; const a = (x - G.x) / G.s * (N - 1), b = (y - G.y) / G.s * (N - 1), i = clamp(Math.floor(a), 0, N - 2), j = clamp(Math.floor(b), 0, N - 2), u = clamp(a - i, 0, 1), v = clamp(b - j, 0, 1), k = j * N + i;
    return (G.h[k] * (1 - u) + G.h[k + 1] * u) * (1 - v) + (G.h[k + N] * (1 - u) + G.h[k + N + 1] * u) * v;
  };
  function setGround(g) {
    const H = g.h, m = g.s * EARTH * Math.cos(latOf(g.y + g.s / 2) * D2R) / (N - 1), gr = new Float32Array(N * N * 2);
    for (let p = 0; p < 40; p++) { let left = 0; const c = H.slice(); for (let k = 0; k < H.length; k++) if (c[k] !== c[k]) { const i = k % N; let s = 0, n = 0; for (const q of [i ? k - 1 : -1, i < N - 1 ? k + 1 : -1, k - N, k + N]) if (q >= 0 && q < H.length && c[q] === c[q]) { s += c[q]; n++; } if (n) H[k] = s / n; else left++; } if (!left) break; }
    for (let k = 0; k < H.length; k++) if (H[k] !== H[k]) H[k] = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = i ? i - 1 : 0, b = i < N - 1 ? i + 1 : i, c = j ? j - 1 : 0, d = j < N - 1 ? j + 1 : j, k = (j * N + i) * 2; gr[k] = (H[j * N + b] - H[j * N + a]) / ((b - a) * m); gr[k + 1] = (H[d * N + i] - H[c * N + i]) / ((d - c) * m); }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.h); gl.bufferData(gl.ARRAY_BUFFER, H, gl.DYNAMIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, buf.g); gl.bufferData(gl.ARRAY_BUFFER, gr, gl.DYNAMIC_DRAW);
    const first = !G; G = g; relief(); if (first) { ex = exTo; cam.mid = at(cam.x, cam.y); } kick();
  }
  // how much to stretch heights so this water's shape reads: its deep-to-shallow range gets about a seventh of the screen
  function relief() {
    if (!G) return; const r = 0.62 * Math.max(w, h) / W(), v = [];
    for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++) { const z = at(cam.x + (i / 39 - 0.5) * 2 * r * w / Math.max(w, h), cam.y + (j / 39 - 0.5) * 2 * r * h / Math.max(w, h)); if (z < -0.3) v.push(z); }
    v.sort((a, b) => a - b); const lo = v.length ? v[Math.floor(v.length * 0.01)] : -10, hi = v.length ? v[Math.floor((v.length - 1) * 0.99)] : 0;
    { const wet = v.length ? v : [-10, -1], n = wet.length - 1, qt = (f) => wet[Math.round(n * f)], a = qt(0.98), b = qt(0.02); G.q = Array.from({ length: 9 }, (_, i) => 0.55 * qt(0.98 - 0.96 * i / 8) + 0.45 * (a + (b - a) * i / 8)); for (let i = 1; i < 9; i++) if (G.q[i] > G.q[i - 1] - 0.05) G.q[i] = G.q[i - 1] - 0.05; key(); }
    G.lo = lo; G.hi = Math.max(hi, lo + 1); exTo = clamp(0.095 * (w + h) / (Math.max(4, hi - lo) * ppm()), 1, 150);
  }
  // ground already fetched, kept while the page is open: turning 3-D on again, or going back, needs no download
  const kept = (G0) => { MEM.unshift(G0); if (MEM.length > 5) MEM.pop(); };
  let gAc = null, gT = 0, gTok = 0;
  const own = (x, y, s) => { const H = new Float32Array(N * N), q = Math.ceil(N / 160), m = Math.ceil((N - 1) / q) + 1, c = new Float32Array(m * m), st = s / (N - 1) * q;
    for (let j = 0; j < m; j++) { const la = latOf(y + j * st); for (let i = 0; i < m; i++) { const lo = ((lonOf(x + i * st) + 540) % 360 + 360) % 360 - 180; c[j * m + i] = api.depthAt(la, lo); } }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = i / q, b = j / q, I = Math.min(m - 2, a | 0), J = Math.min(m - 2, b | 0), u = a - I, v = b - J, k = J * m + I; H[j * N + i] = (c[k] * (1 - u) + c[k + 1] * u) * (1 - v) + (c[k + m] * (1 - u) + c[k + m + 1] * u) * v; }
    return H; };
  function needGround() {
    const s = side() * 2.1 / W(), half = side() / 2 / W(), z = Math.round(cam.z);
    const covers = (g) => g && g.full && g.z === z && g.h.length === N * N && cam.x - half > g.x && cam.x + half < g.x + g.s && cam.y - half > g.y && cam.y + half < g.y + g.s && Math.hypot(cam.x - g.x - g.s / 2, cam.y - g.y - g.s / 2) < g.s * (z >= 11 ? 0.16 : 0.24);
    if (covers(G)) return; const m = MEM.find(covers); if (m) { clearTimeout(gT); gTok++; gAc?.abort(); setGround({ ...m }); return; }
    clearTimeout(gT); gT = setTimeout(() => loadGround(cam.x - s / 2, cam.y - s / 2, s, z), G ? 350 : 0);
  }
  async function loadGround(x, y, s, z) {
    const my = ++gTok; gAc?.abort(); gAc = new AbortController(); const sig = gAc.signal, live = () => on && my === gTok, g = { x, y, s, z, h: null, full: false };
    const mine = own(x, y, s); let have = 0; for (const v of mine) if (v === v) have++;
    const keep = mine.slice(); if (have > N * N * 0.3 || !G) setGround({ ...g, h: mine });
    let base = null;
    try {
      const xs = x + Math.round(0.5 - (x + s / 2)), c = s / (N - 1) / 2, X = (v) => ((v - 0.5) * EARTH).toFixed(1), Y = (v) => ((0.5 - v) * EARTH).toFixed(1);
      if (xs >= 0 && xs + s <= 1 && y > 0.05 && y + s < 0.95) {
        const r = await fetch(`${DEM(z)}?bbox=${X(xs - c)},${Y(y + s + c)},${X(xs + s + c)},${Y(y - c)}&bboxSR=3857&imageSR=3857&size=${N},${N}&format=bsq&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`, { signal: AbortSignal.any ? AbortSignal.any([sig, AbortSignal.timeout(12000)]) : sig });
        const b = await r.arrayBuffer(); if (!r.ok || b.byteLength < N * N * 4) throw new Error('no depth');
        base = new Float32Array(b.slice(0, N * N * 4)); for (let k = 0; k < base.length; k++) if (!(Math.abs(base[k]) < 12000)) base[k] = keep[k];
      }
    } catch (e) { if (e.name === 'AbortError' && !live()) return; console.warn('3-D chart depth', e.message); }
    if (!live()) return;
    if (!marks.noaa) marks.noaa = performance.now() - born; if (base) { setGround({ ...g, h: base.slice(), full: true }); kept(G); } else if (G && G.x === x) G.full = true;            // the app's own grid will do here
    if (z < 11) return;
    // close in: the surveys, over the middle of the grid, fading into the coarse depth at their edge
    const la = latOf(y + s / 2), nm = Math.min(25, side() * 1.15 / W() * 21600 * Math.cos(la * D2R));
    const B3 = await api.deep().catch(() => null); if (!live() || !B3) return;
    const F = await B3.depthBox(la, ((lonOf(x + s / 2) + 540) % 360 + 360) % 360 - 180, nm, 420, sig).catch(() => null); if (!live() || !F) return;
    const H = (base || keep).slice(), fx = lonOf(x + s / 2);
    for (let j = 0; j < N; j++) { const fy = (latOf(y + j * s / (N - 1)) - F.s) / F.dLat; if (fy < 0 || fy > F.N - 1) continue;
      for (let i = 0; i < N; i++) { const gx = (lonOf(x + i * s / (N - 1)) - fx + F.dLon * (F.N - 1) / 2) / F.dLon; if (gx < 0 || gx > F.N - 1) continue;
        const a = Math.min(F.N - 2, gx | 0), b = Math.min(F.N - 2, fy | 0), u = gx - a, v = fy - b, k = b * F.N + a, q = (F.z[k] * (1 - u) + F.z[k + 1] * u) * (1 - v) + (F.z[k + F.N] * (1 - u) + F.z[k + F.N + 1] * u) * v; if (q !== q) continue;
        const e = clamp(Math.min(gx, fy, F.N - 1 - gx, F.N - 1 - fy) / 30, 0, 1), o = H[j * N + i]; H[j * N + i] = o === o ? o * (1 - e) + q * e : q; } }
    setGround({ ...g, h: H, full: true }); const i = MEM.findIndex((q) => q.x === x && q.s === s); if (i >= 0) MEM.splice(i, 1); kept(G); marks.survey ??= performance.now() - born;
  }

  // ---------- the picture ----------
  const pic = document.createElement('canvas'), pf = document.createElement('canvas'), LIVE = /leaflet-(marker|tooltip|popup|shadow)-pane/, SKIP = /leaflet-relief-pane/;
  const copies = new Map();                                                    // pictures from other sites, fetched again in a way WebGL may use
  const usable = (im) => {
    const u = im.currentSrc || im.src; if (!u) return null; if (/^(data|blob):/.test(u) || new URL(u, location.href).origin === location.origin) return im.complete && im.naturalWidth ? im : null;
    let c = copies.get(u); if (!c) { c = new Image(); c.crossOrigin = 'anonymous'; c.onload = () => soon(); c.src = u; copies.set(u, c); if (copies.size > 260) copies.delete(copies.keys().next().value); }
    return c.complete && c.naturalWidth ? c : null;
  };
  const svgs = new Map();
  const svgPic = (s) => {
    if (![...s.querySelectorAll('path,image,circle,rect')].some((p) => p.tagName !== 'path' || (p.getAttribute('d') || 'M0 0') !== 'M0 0')) return null;
    const t = new XMLSerializer().serializeToString(s); let c = svgs.get(t); if (!c) { c = new Image(); c.onload = () => soon(); c.src = `data:image/svg+xml,${encodeURIComponent(t)}`; svgs.set(t, c); if (svgs.size > 8) svgs.delete(svgs.keys().next().value); }
    return c.complete && c.naturalWidth ? c : null;
  };
  // paint the chart's panes onto a square centred on the chart: px = its width in chart pixels
  const COLORS = /leaflet-(data|clsbg|photo|enc)-pane/;
  function panes(ctx, px, scale, only) {
    const o = box.getBoundingClientRect(), dx = (px - w) / 2 - o.left, dy = (px - h) / 2 - o.top;
    const list = [...map.getPane('mapPane').children].filter((p) => !LIVE.test(p.className) && !SKIP.test(p.className) && !(depth && COLORS.test(p.className)) && (!only || only.test(p.className))).sort((a, b) => (+getComputedStyle(a).zIndex || 0) - (+getComputedStyle(b).zIndex || 0));
    for (const p of list) {
      const cs = getComputedStyle(p), po = +cs.opacity;
      for (const e of p.querySelectorAll('canvas,img,svg')) {
        if (e === api.chart?.()) continue; if (e.parentElement?.closest('svg')) continue;
        const r = e.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) continue; const x = r.left + dx, y = r.top + dy; if (x > px || y > px || x + r.width < 0 || y + r.height < 0) continue;
        const im = e.tagName === 'IMG' ? usable(e) : e.tagName === 'CANVAS' ? (e.width ? e : null) : svgPic(e); if (!im) continue;
        const es = getComputedStyle(e); let a = po * (e.classList.contains('leaflet-tile') ? 1 : +es.opacity); for (let q = e.parentElement; q && q !== p; q = q.parentElement) a *= +getComputedStyle(q).opacity;
        if (a < 0.01) continue; ctx.globalAlpha = a; ctx.globalCompositeOperation = cs.mixBlendMode === 'multiply' ? 'multiply' : 'source-over'; ctx.filter = es.filter && es.filter !== 'none' ? es.filter : 'none';
        try { ctx.drawImage(im, x, y, r.width, r.height); } catch { /* a picture that isn't ready */ }
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
      if (!only && /leaflet-chart-pane/.test(p.className)) chartOn(ctx, px, scale);
    }
  }
  // the chart's own lines, marks and names: painted for the bigger square by telling the map, for a moment, that it is that big
  function chartOn(ctx, px, scale) {
    const size = L.point(px, px), off = L.point((px - w) / 2, (px - h) / 2), gp = map._getMapPanePos;
    map.getSize = () => size.clone(); map._getMapPanePos = function () { return gp.call(map).add(off); };
    const list = []; let hold = null; const st = ctx.strokeText.bind(ctx), ft = ctx.fillText.bind(ctx), flat = (m) => Math.abs(m.b) < 0.01 && Math.abs(m.c) < 0.01;
    ctx.strokeText = (t, x, y) => { const m = ctx.getTransform(); if (!flat(m)) return st(t, x, y); hold = { t, x, y, col: ctx.strokeStyle, lw: ctx.lineWidth }; };
    ctx.fillText = (t, x, y) => {
      const q = hold; hold = null; const m = ctx.getTransform(); if (!q || q.t !== t || q.x !== x || q.y !== y || !flat(m)) return ft(t, x, y);
      const c = ctx.measureText(t); list.push({ t, px: (m.a * x + m.e) / scale, py: (m.d * y + m.f) / scale, font: ctx.font, fill: ctx.fillStyle, halo: q.col, lw: q.lw, al: ctx.textAlign, bl: ctx.textBaseline, a: ctx.globalAlpha, wd: c.width });
    };
    ctx.save();
    try { api.paint(ctx, size); } catch (e) { console.warn('3-D chart paint', e); } finally { ctx.restore(); delete ctx.strokeText; delete ctx.fillText; delete map.getSize; delete map._getMapPanePos; }
    const c = map.getCenter(), cx = wx(c.lng), cy = wy(c.lat), k = 256 * 2 ** map.getZoom();
    words = list.map((q) => ({ ...q, x: cx + (q.px - px / 2) / k, y: cy + (q.py - px / 2) / k }));
  }
  let pT = 0, pAt = 0, pMs = 0, wideKey = '';
  function soon() { if (!on || pT) return; pT = setTimeout(() => { pT = 0; capture(); }, clamp(Math.max(90, pAt + pMs * 3 - performance.now()), 90, 900)); }
  function capture() {
    if (!on) return; if (depth !== (want && !api.busy())) setD(!depth);      // Why here and the time loops show their own colors, then the depth colors come back
    keyAt(); const t0 = performance.now(), px = side(), T = Math.round(Math.min(TEX, px * Math.min(2, dpr))), k = 256 * 2 ** map.getZoom(), c = map.getCenter(), cx = wx(c.lng), cy = wy(c.lat), bg = depth ? '' : api.bg();
    if (!(px > 0) || map._animatingZoom) { soon(); return; }
    pic.width = pic.height = T; const x = pic.getContext('2d'); x.setTransform(T / px, 0, 0, T / px, 0, 0); if (bg) { x.fillStyle = bg; x.fillRect(0, 0, px, px); }
    panes(x, px, T / px);
    try { upload(TN, pic); near = [cx - px / 2 / k, cy - px / 2 / k, px / k, px / k]; } catch (e) { console.warn('3-D chart picture', e.message); }
    // further out, the color layer alone: its picture reaches past the screen, so the water runs on toward the horizon
    const fx = px * 2.1, F = 1024; pf.width = pf.height = F; const y = pf.getContext('2d'); y.setTransform(F / fx, 0, 0, F / fx, 0, 0); if (bg) { y.fillStyle = bg; y.fillRect(0, 0, fx, fx); }
    panes(y, fx, F / fx, /leaflet-(data|clsbg|land)-pane/);
    try { upload(TF, pf); wide = [cx - fx / 2 / k, cy - fx / 2 / k, fx / k, fx / k]; } catch { wide = null; }
    pAt = performance.now(); pMs = pAt - t0; kick();
  }

  // ---------- the view ----------
  function view() {
    const f = 1 / Math.tan(FOV / 2), asp = w / h, D = h / 2 * f, nr = D * 0.04, fr = D * 12, cp = Math.cos(cam.pit), sp = Math.sin(cam.pit), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const fz = [sp * sy, cp, sp * cy], rx = [cy, 0, -sy], up = [-cp * sy, sp, -cp * cy], e = fz.map((v) => v * D), dot = (a) => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
    eye = { e, fz, rx, up, f, asp };
    return mul(new Float32Array([f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + nr) / (nr - fr), -1, 0, 0, 2 * fr * nr / (nr - fr), 0]), new Float32Array([rx[0], up[0], fz[0], 0, rx[1], up[1], fz[1], 0, rx[2], up[2], fz[2], 0, dot(rx), dot(up), dot(fz), 1]));
  }
  const upOf = () => ex * stretch * ppm(), cap = () => (G ? Math.max(2, (G.hi - G.lo) * 0.06) : 2);
  const scr = (x, y, z) => { const k = W(), a = (x - cam.x) * k, b = (Math.min(z, cap()) - cam.mid) * upOf(), c = (y - cam.y) * k, q = M[3] * a + M[7] * b + M[11] * c + M[15]; return q <= 1 ? null : [((M[0] * a + M[4] * b + M[8] * c + M[12]) / q + 1) / 2 * w, (1 - (M[1] * a + M[5] * b + M[9] * c + M[13]) / q) / 2 * h, q]; };
  const put = (lat, lng, top) => { const x = wx(lng), y = wy(lat); return scr(x, y, top ? Math.max(0, at(x, y)) : at(x, y)); };
  const ray = (px, py) => { const { rx, up, fz, f, asp } = eye, a = (px / w * 2 - 1) * asp / f, b = (1 - py / h * 2) / f; return [0, 1, 2].map((k) => rx[k] * a + up[k] * b - fz[k]); };
  const plane = (px, py) => { const d = ray(px, py), e = eye.e; if (d[1] > -0.05) return null; const t = -e[1] / d[1]; return [e[0] + d[0] * t, e[2] + d[2] * t]; };
  function under(px, py) {                                                     // the place on the bottom under a pixel
    if (!G || !M) return null; const d = ray(px, py), e = eye.e, k = W(), u = upOf(), D = Math.hypot(...e), hAt = (t) => { const x = cam.x + (e[0] + d[0] * t) / k, y = cam.y + (e[2] + d[2] * t) / k; return e[1] + d[1] * t - (Math.min(at(x, y), cap()) - cam.mid) * u; };
    const st = D / 260; let a = D * 0.1; for (let t = a; t < D * 5; t += st * Math.max(1, t / D)) { if (hAt(t) <= 0) { let b = t; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (hAt(m) <= 0) b = m; else a = m; } const x = cam.x + (e[0] + d[0] * b) / k, y = cam.y + (e[2] + d[2] * b) / k; return L.latLng(latOf(y), lonOf(x)); } a = t; }
    return null;
  }
  const kick = () => { if (on && !raf) raf = requestAnimationFrame(frame); };
  function frame(t) {
    raf = 0; if (!on) return; const dt = Math.min(60, t - lastT || 16), k = 1 - Math.exp(-dt / 110); lastT = t; let go = false;
    const ease = (v, q, e) => { if (Math.abs(q - v) < e) return q; go = true; return v + (q - v) * k; };
    cam.yaw = ease(cam.yaw, to.yaw, 0.001); cam.pit = ease(cam.pit, to.pit, 0.001); ex = ease(ex, exTo, exTo * 0.004); if (G) cam.mid = ease(cam.mid, at(cam.x, cam.y), 0.4 / upOf());
    draw(); if (!marks.first) marks.first = performance.now() - born; if (go) kick();
  }
  function draw() {
    M = view(); gl.viewport(0, 0, cv.width, cv.height); const sky = [0.05, 0.1, 0.17]; gl.clearColor(...sky, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.clearRect(0, 0, w, h); if (!G) { place(); return; }
    gl.uniformMatrix4fv(U('M'), false, M); gl.uniform4f(U('box'), 0, 0, 0, 0);
    // relative to the middle of the view, so a phone's 32-bit numbers don't jitter zoomed in
    gl.uniform4f(U('box'), G.x - cam.x, G.y - cam.y, G.s, G.s); gl.uniform2f(U('tgt'), 0, 0);
    gl.uniform1f(U('hasN'), near ? 1 : 0); gl.uniform1f(U('hasF'), wide ? 1 : 0); if (near) gl.uniform4f(U('near'), near[0] - cam.x, near[1] - cam.y, near[2], near[3]); if (wide) gl.uniform4f(U('far'), wide[0] - cam.x, wide[1] - cam.y, wide[2], wide[3]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, TN); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, TF); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(U('tn'), 0); gl.uniform1i(U('tf'), 1);
    for (const [q, v] of Object.entries({ W: W(), up: upOf(), mid: cam.mid, cap: cap(), lo: G.lo, hi: G.hi, ex: ex * stretch, every: api.step((G.hi - G.lo) / FM) * FM, R: side() * 1.04 })) gl.uniform1f(U(q), v); gl.uniform3f(U('sky'), ...sky); { const k = api.look(); gl.uniform3f(U('land'), ...k.land); gl.uniform1f(U('dep'), depth ? 1 : 0); gl.uniform1fv(U('q'), G.q); gl.uniform4f(U('sea'), ...(k.sea || [0, 0, 0]), k.sea ? 1 : 0); }
    gl.drawElements(gl.TRIANGLES, CNT, gl.UNSIGNED_INT, 0);
    // names and numbers
    const used = [], free = (b) => { if (used.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) return false; used.push(b); return true; }, D = Math.hypot(...eye.e), faint = (p) => clamp((D * 2 - p[2]) / (D * 0.5), 0, 1);
    const pk = api.picks().map((q) => ({ q, p: put(q.lat, q.lon) })).filter((q) => q.p); for (const { q, p } of pk) used.push([p[0] - q.r, p[1] - q.r, p[0] + q.r, p[1] + q.r]);
    c2.lineJoin = 'round';
    // latitude and longitude, where each line leaves the screen
    c2.font = '700 11px system-ui, sans-serif'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
    { const r = side() / 2 / W(), flat = Math.abs(Math.cos(cam.yaw)) > 0.707; for (const q of api.grid()) { let best = null, bd = 1e9; const left = (q.k === 'lat') === flat, c = q.k === 'lat' ? wy(q.v) : wx(q.v);
      for (let i = -30; i <= 30; i++) { const x = q.k === 'lat' ? cam.x + i / 30 * r : c, y = q.k === 'lat' ? c : cam.y + i / 30 * r; if (Math.abs(x - cam.x) > r || Math.abs(y - cam.y) > r) continue; const p = scr(x, y, at(x, y)); if (!p || p[0] < (depth ? (phone() ? 122 : 156) : 82) || p[0] > w - 92 || p[1] < topY || p[1] > h - 24) continue; const d = left ? p[0] : p[1]; if (d < bd) { bd = d; best = p; } }
      if (!best || bd > (left ? w * 0.34 + 60 : topY + h * 0.2)) continue; const hw = c2.measureText(q.t).width / 2 + 5; if (!free([best[0] - hw - (left ? 0 : 14), best[1] - (left ? 19 : 9), best[0] + hw + (left ? 0 : 14), best[1] + (left ? 19 : 9)])) continue;
      c2.fillStyle = 'rgba(8,17,27,.85)'; c2.beginPath(); c2.roundRect(best[0] - hw, best[1] - 8.5, hw * 2, 17, 4); c2.fill(); c2.fillStyle = '#fff'; c2.fillText(q.t, best[0], best[1] + 0.5); } }
    for (const q of words) {
      const p = scr(q.x, q.y, at(q.x, q.y)); if (!p || p[0] < -80 || p[1] < -20 || p[0] > w + 80 || p[1] > h + 20) continue; const a = q.a * faint(p); if (a < 0.05) continue;
      const x0 = q.al === 'center' ? p[0] - q.wd / 2 : q.al === 'right' || q.al === 'end' ? p[0] - q.wd : p[0]; if (!free([x0 - 2, p[1] - 7, x0 + q.wd + 2, p[1] + 7])) continue;
      c2.globalAlpha = a; c2.font = q.font; c2.textAlign = q.al; c2.textBaseline = q.bl; c2.lineWidth = q.lw; c2.strokeStyle = q.halo; c2.strokeText(q.t, p[0], p[1]); c2.fillStyle = q.fill; c2.fillText(q.t, p[0], p[1]);
    }
    c2.globalAlpha = 1; c2.textAlign = 'center'; c2.textBaseline = 'middle';
    for (const { q, p } of pk.reverse()) { c2.beginPath(); c2.arc(p[0], p[1], q.r, 0, 7); c2.fillStyle = q.col; c2.fill(); c2.lineWidth = 2; c2.strokeStyle = '#000'; c2.stroke(); c2.font = `800 ${q.r + 1}px system-ui, sans-serif`; c2.fillStyle = '#000'; c2.fillText(q.n, p[0], p[1] + 0.5); }
    place();
    bar.querySelector('.c3d-n').style.transform = `rotate(${cam.yaw}rad)`;
  }
  // the live pins, labels and popups. The boat floats at the surface with a line to the bottom under it
  function place() {
    for (const id in map._layers) {
      const l = map._layers[id]; const ic = l._icon, pop = !ic && l._container && l._latlng && l._contentNode ? l._container : null; if (!ic && !pop) continue;
      const ll = l._latlng, top = ic && ic.querySelector?.('.me-tri'); const p = put(ll.lat, ll.lng, top || (pop && l === map._popup && l._source === api.me?.()));
      const e = ic || pop; if (!p || (!pop && (p[0] < -60 || p[1] < -60 || p[0] > w + 60 || p[1] > h + 60 || p[2] > Math.hypot(...eye.e) * 2.1))) { e.style.opacity = '0'; e.style.pointerEvents = 'none'; e.dataset.c3 = 1; continue; }
      if (e.dataset.c3) { e.style.opacity = ''; e.style.pointerEvents = ''; delete e.dataset.c3; }
      if (top) { const b = put(ll.lat, ll.lng); if (b) { c2.strokeStyle = '#ff8c1a'; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(p[0], p[1]); c2.lineTo(b[0], b[1]); c2.stroke(); c2.beginPath(); c2.ellipse(b[0], b[1], 6, 3, 0, 0, 7); c2.stroke(); } top.style.rotate = `${cam.yaw}rad`; }
      if (pop && l instanceof L.Popup) { const H = pop.offsetHeight, K = pop.offsetWidth / 2; { const rt = phone() ? 58 : 6; p[0] = clamp(p[0], K + 4, Math.max(K + 4, w - K - rt)); } p[1] = clamp(p[1], Math.min(h - 8, H + (phone() ? 118 : 74)), h - 8); }
      const lp = map.containerPointToLayerPoint([p[0], p[1]]);
      if (ic) { L.DomUtil.setPosition(ic, lp.round()); const tt = l._tooltip; if (tt?._container && tt._map) { tt._setPosition(lp.round()); tt._container.style.opacity = ic.dataset.c3 ? 0 : ''; } }
      else if (l instanceof L.Popup) { L.DomUtil.setPosition(pop, lp.add(l._getAnchor()).round()); l._containerBottom = -L.point(l.options.offset).y; pop.style.bottom = `${l._containerBottom}px`; }
      else if (!l._source?._icon) l._setPosition(lp.round());
    }
  }

  // ---------- keep the flat chart under us ----------
  let mine = 0, sT = 0, sAt = 0;
  function settle(now) {                                                       // move the flat chart to where we're looking; that loads what's there
    clearTimeout(sT); const wait = now ? 0 : Math.max(140, 700 - (performance.now() - sAt));
    sT = setTimeout(() => { if (!on) return; sAt = performance.now(); const z = clamp(Math.round(cam.z * 2) / 2, map.getMinZoom(), map.getMaxZoom()), ll = [latOf(cam.y), lonOf(cam.x)]; mine++; try { map.setView(ll, z, { animate: false }); } finally { mine--; } relief(); needGround(); soon(); kick(); }, wait);
  }
  const follow = () => { if (mine || !on) return; const c = map.getCenter(); cam.x = wx(c.lng); cam.y = wy(c.lat); if (!map._animatingZoom) cam.z = map.getZoom(); relief(); needGround(); kick(); };
  const ends = () => { if (!mine) { follow(); soon(); } };
  function move(dx, dy) { cam.x += dx / W(); cam.y = clamp(cam.y + dy / W(), 0.02, 0.98); kick(); }
  function zoom(k, px = w / 2, py = h / 2) {
    if (!M) return; const p = plane(px, py), z = clamp(cam.z + Math.log2(k), map.getMinZoom(), map.getMaxZoom()), r = 2 ** (z - cam.z); if (p) { const q = Math.min(1, 1.2 * Math.max(w, h) / Math.hypot(...p)); move(p[0] * q * (1 - 1 / r), p[1] * q * (1 - 1 / r)); } cam.z = z; kick(); settle();
  }
  const turn = (y, p) => { to.yaw += y; to.pit = clamp(to.pit + p, 0, 1.22); kick(); };
  const began = () => { map.fire('dragstart'); tip?.remove(); };

  const pt = new Map(); let moved = 0, two = null, lastTap = 0;
  const xy = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const stop = (e) => e.stopPropagation(); for (const k of ['mousedown', 'touchstart', 'dblclick', 'click', 'mousemove', 'mouseover', 'keydown', 'keypress']) cv.addEventListener(k, stop);
  cv.onpointerdown = (e) => { e.stopPropagation(); try { cv.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ } cv.classList.add('ptr'); cv.focus({ preventScroll: true }); pt.set(e.pointerId, [...xy(e), e.button]); moved = pt.size === 1 ? 0 : 99; two = null; };
  cv.onpointermove = (e) => {
    e.stopPropagation(); const p = xy(e), a = pt.get(e.pointerId);
    if (!a) { if (e.pointerType === 'mouse') { const u = under(...p); if (u) map.fire('mousemove', { latlng: u, containerPoint: map.latLngToContainerPoint(u), layerPoint: map.latLngToLayerPoint(u), originalEvent: e }); } return; }
    const was = [a[0], a[1]]; a[0] = p[0]; a[1] = p[1]; const dx = p[0] - was[0], dy = p[1] - was[1];
    if (pt.size === 1) {
      const m0 = moved; moved += Math.hypot(dx, dy); if (moved < 6) return; if (m0 < 6) began();
      if (a[2] === 2 || a[2] === 1 || e.shiftKey || e.ctrlKey) { to.yaw = cam.yaw -= dx * 0.006; to.pit = cam.pit = clamp(cam.pit + -dy * 0.005, 0, 1.22); kick(); return; }
      const A = plane(...was), B = plane(...p); if (A && B) { const q = Math.hypot(A[0] - B[0], A[1] - B[1]), c = Math.min(1, 4 * Math.hypot(dx, dy) / (q || 1)); move((A[0] - B[0]) * c, (A[1] - B[1]) * c); settle(); }
    } else if (pt.size === 2) {
      const [u, v] = [...pt.values()], n = { d: Math.hypot(u[0] - v[0], u[1] - v[1]), a: Math.atan2(v[1] - u[1], v[0] - u[0]), x: (u[0] + v[0]) / 2, y: (u[1] + v[1]) / 2 };
      if (!two) { two = { ...n, d0: n.d, a0: n.a, x0: n.x, y0: n.y, mode: '' }; began(); return; }
      let da = n.a - two.a; da = Math.atan2(Math.sin(da), Math.cos(da));
      // both fingers sliding up or down together leans the chart; otherwise it's pinch, twist and move
      if (!two.mode) { const turned = Math.abs(Math.atan2(Math.sin(n.a - two.a0), Math.cos(n.a - two.a0))), pin = Math.abs(n.d - two.d0), sl = Math.abs(n.y - two.y0); if (sl > 14 && pin < 12 && turned < 0.12) two.mode = 'lean'; else if (pin > 12 || turned > 0.12 || Math.abs(n.x - two.x0) > 14) two.mode = 'pinch'; }
      if (two.mode === 'lean') to.pit = cam.pit = clamp(cam.pit - (n.y - two.y) * 0.006, 0, 1.22);
      else if (two.mode === 'pinch') { const A = plane(two.x, two.y), B = plane(n.x, n.y); if (A && B) move(A[0] - B[0], A[1] - B[1]); if (two.d > 20 && n.d > 20) zoom(n.d / two.d, n.x, n.y); to.yaw = cam.yaw += da;      // the chart turns with the fingers, around the spot between them
        if (B) { const c = Math.cos(da), q = Math.sin(da); move(B[0] - (B[0] * c + B[1] * q), B[1] - (-B[0] * q + B[1] * c)); } }
      Object.assign(two, n); kick();
    }
  };
  cv.onpointerup = cv.onpointercancel = (e) => {
    e.stopPropagation(); const one = pt.size === 1, a = pt.get(e.pointerId); pt.delete(e.pointerId); two = null; if (!one) return;
    if (moved >= 6) { settle(true); return; } if (e.type !== 'pointerup' || a?.[2] === 2) return;
    const p = xy(e), now = performance.now(); if (now - lastTap < 320) { lastTap = 0; clearTimeout(cv._t); zoom(2, ...p); return; } lastTap = now;
    clearTimeout(cv._t); cv._t = setTimeout(() => { if (!on) return;
      // a tap on a numbered circle is that spot: measured where it's drawn, since over deep water that can be far from its place on the flat chart
      let hit = null; for (const q of api.picks()) { const s = put(q.lat, q.lon); if (!s) continue; const d = Math.hypot(s[0] - p[0], s[1] - p[1]) - (q.r > 9 ? 0.5 : 0); if (d <= (phone() ? 24 : 17) && (!hit || d < hit.d)) hit = { d, q }; }
      const u = hit ? L.latLng(hit.q.lat, hit.q.lon) : under(...p); if (!u) return; if (map._popup?.isOpen() && map.options.closePopupOnClick !== false) map.closePopup(); map.fire('click', { latlng: u, containerPoint: map.latLngToContainerPoint(u), layerPoint: map.latLngToLayerPoint(u), originalEvent: e }); }, 260);
  };
  cv.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); };
  const wheel = (e) => { if (e.target !== cv) return; e.preventDefault(); e.stopPropagation(); began(); zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 30 : 1), -160, 160) * (e.ctrlKey ? 0.01 : 0.0035)), ...xy(e)); };
  addEventListener('wheel', wheel, { passive: false, capture: true });
  cv.addEventListener('blur', () => cv.classList.remove('ptr'));
  cv.addEventListener('keydown', (e) => {
    const s = 90, c = Math.cos(cam.yaw), n = Math.sin(cam.yaw), go = (x, y) => { move(x * c + y * n, -x * n + y * c); settle(); }, f = { ArrowLeft: () => go(-s, 0), ArrowRight: () => go(s, 0), ArrowUp: () => go(0, -s), ArrowDown: () => go(0, s), q: () => turn(-0.2, 0), e: () => turn(0.2, 0), r: () => turn(0, 0.12), f: () => turn(0, -0.12), '+': () => zoom(1.4), '=': () => zoom(1.4), '-': () => zoom(1 / 1.4), n: north }[e.key];
    if (f && !e.metaKey && !e.ctrlKey) { e.preventDefault(); f(); }
  });

  // ---------- its own buttons ----------
  const north = () => { cam.yaw = Math.atan2(Math.sin(cam.yaw), Math.cos(cam.yaw)); to.yaw = 0; kick(); };
  const ic = (p) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`, btn = (c, t, i) => `<button type="button" class="${c}" aria-label="${tx(t)}" title="${tx(t)}">${i}</button>`;
  const bar = el('div', 'c3d-bar', btn('c3d-mn', 'Hide these buttons', '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>') + btn('c3d-nb', 'North up', '<svg class="c3d-n" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 2l4.5 10h-9z" fill="#ff5d5d"/><path d="M12 22l4.5-10h-9z" fill="#b9c9da"/></svg>')
    + btn('c3d-dc', 'Depth colors', '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="4.5" fill="#e03030"/><rect x="3" y="7.5" width="18" height="4.5" fill="#f7e83f"/><rect x="3" y="12" width="18" height="4.5" fill="#2bb556"/><rect x="3" y="16.5" width="18" height="4.5" fill="#2a66d6"/></svg>') + btn('c3d-l', 'Turn left', ic('<path d="M4 5v5h5"/><path d="M4.8 10A8 8 0 1 1 5 15.5"/>')) + btn('c3d-r', 'Turn right', ic('<path d="M20 5v5h-5"/><path d="M19.2 10A8 8 0 1 0 19 15.5"/>'))
    + btn('c3d-hi', 'Taller bottom', ic('<path d="M2.5 20 12 4l9.5 16z"/>')) + btn('c3d-lo', 'Flatter bottom', ic('<path d="M2.5 18 12 12l9.5 6z"/>')));
  const keyEl = el('div', 'c3d-key', '<b></b><i></i><span></span>'); keyEl.querySelector('b').textContent = tx('Depth');
  function key() { if (!G?.q || !keyEl) return; const t = [0, 2, 4, 6, 8].map((i) => api.fm(-G.q[i] / FM)); keyEl.querySelector('span').innerHTML = t.map((x) => `<u></u>`).join(''); keyEl.querySelectorAll('u').forEach((u, i) => { u.textContent = t[i]; }); }
  const setD = (v) => { depth = v; box.classList.toggle('c3d-depth', v); document.body.classList.toggle('c3d-depth', v); keyEl.hidden = !v; const b = bar.querySelector('.c3d-dc'); b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); b.title = tx(v ? 'Show the chart colors instead' : 'Color the bottom by depth'); b.setAttribute('aria-label', b.title); };
  const fold = (v) => { bar.classList.toggle('fold', v); const b = bar.querySelector('.c3d-mn'); b.setAttribute('aria-expanded', String(!v)); b.title = tx(v ? 'Show the 3-D buttons' : 'Hide these buttons'); b.setAttribute('aria-label', b.title); };
  fold(!!api.store.get('c3dFold', false)); bar.querySelector('.c3d-mn').onclick = () => { const v = !bar.classList.contains('fold'); api.store.set('c3dFold', v); fold(v); keyAt(); };
  setD(depth); bar.querySelector('.c3d-dc').onclick = () => { want = !want; api.store.set('c3dDepth', want); capture(); };
  let hs = clamp(+api.store.get('c3dH', 0) || 0, -3, 4); const setH = (d) => { hs = clamp(hs + d, -3, 4); stretch = 2 ** (hs / 2); bar.querySelector('.c3d-hi').disabled = hs >= 4; bar.querySelector('.c3d-lo').disabled = hs <= -3; if (d) api.store.set('c3dH', hs); kick(); };
  setH(0); bar.querySelector('.c3d-hi').onclick = () => setH(1); bar.querySelector('.c3d-lo').onclick = () => setH(-1);
  bar.querySelector('.c3d-l').onclick = () => turn(-Math.PI / 6, 0); bar.querySelector('.c3d-r').onclick = () => turn(Math.PI / 6, 0); bar.querySelector('.c3d-nb').onclick = north; L.DomEvent.disableClickPropagation(bar); L.DomEvent.disableScrollPropagation(bar);
  let tip = null; if ((api.store.get('c3dTip', 0) || 0) < 3) { api.store.set('c3dTip', (api.store.get('c3dTip', 0) || 0) + 1); tip = el('div', 'c3d-tip'); tip.setAttribute('role', 'status'); tip.textContent = matchMedia('(pointer:coarse)').matches ? tx('Drag to move. Twist two fingers to turn. Slide two fingers up or down to tilt.') : tx('Drag to move. Right-drag to turn and tilt. Scroll to zoom.'); setTimeout(() => tip?.remove(), 9000); }

  // ---------- on and off ----------
  let topY = 150; const under2 = () => { topY = api.top(); bar.style.top = `${topY - 4}px`; if (tip) tip.style.top = `${topY}px`; keyAt(); }, tick = setInterval(() => under2(), 1000);
  // phones: the depth key hangs under the last button, as tall as the chart left above the spot card; with no room there it steps aside
  const keyAt = () => { const ph = phone(), kt = ph ? bar.offsetTop + bar.offsetHeight + 8 : topY - 4, rm = ph ? Math.min(h, api.foot()) - kt - 40 : 150; keyEl.style.top = `${kt}px`; keyEl.style.left = ph ? `${bar.offsetLeft}px` : ''; keyEl.style.visibility = rm < 58 || bar.classList.contains('fold') ? 'hidden' : ''; keyEl.querySelector('i').style.height = `${clamp(rm, 58, 150)}px`; };
  const fit = () => { const r = box.getBoundingClientRect(); w = Math.max(1, r.width); h = Math.max(1, r.height); dpr = Math.min(2, devicePixelRatio || 1); for (const c of [cv, ov]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); } if (G) relief(); widen(); needGround(); soon(); kick(); };
  const tiles = L.GridLayer.prototype, tpb = tiles._getTiledPixelBounds, adj = L.Popup.prototype._adjustPan, pads = new Map();
  // tiles and routes reach out to the whole painted square, not just the screen
  tiles._getTiledPixelBounds = function (c) { if (this._map !== map) return tpb.call(this, c); const z = map._animatingZoom ? Math.max(map._animateToZoom, map.getZoom()) : map.getZoom(), s = map.getZoomScale(z, this._tileZoom), p = map.project(c, this._tileZoom).floor(), q = L.point(side(), side()).divideBy(s * 2); return L.bounds(p.subtract(q), p.add(q)); };
  L.Popup.prototype._adjustPan = function () { if (this._map !== map) return adj.call(this); kick(); };
  function widen() { const p = (side() / Math.min(w, h) - 1) / 2; for (const id in map._layers) { const l = map._layers[id]; if (l instanceof L.Renderer) { if (!pads.has(l)) pads.set(l, l.options.padding); if (l.options.padding !== p) { l.options.padding = p; try { l._update(); l.fire('update'); } catch { /* being removed */ } } } } }
  const obs = new MutationObserver(() => soon()), watch = () => { for (const p of map.getPane('mapPane').children) if (!LIVE.test(p.className)) { p.classList.add('c3d-hid'); obs.observe(p, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'width', 'd', 'opacity', 'style'] }); } };
  const added = (e) => { if (e.layer instanceof L.Renderer) widen(); kick(); }, loaded = (e) => { if (e.target.tagName === 'IMG') soon(); };
  const ro = new ResizeObserver(fit), lost = (e) => { e.preventDefault(); stopAll(); };
  function stopAll() {
    if (!on) return; on = false; cancelAnimationFrame(raf); for (const t of [pT, sT, gT, cv._t]) clearTimeout(t); clearInterval(tick); gAc?.abort(); obs.disconnect(); ro.disconnect(); removeEventListener('wheel', wheel, { capture: true });
    map.off('move zoom', follow); map.off('moveend zoomend', ends); map.off('layeradd', added); map.off('layerremove popupopen', kick); map.getPane('mapPane').removeEventListener('load', loaded, true);
    tiles._getTiledPixelBounds = tpb; L.Popup.prototype._adjustPan = adj; for (const [l, p] of pads) l.options.padding = p;
    box.classList.remove('c3d-on'); for (const p of map.getPane('mapPane').children) p.classList.remove('c3d-hid'); cv.removeEventListener('webglcontextlost', lost); cv.remove(); ov.remove(); bar.remove(); keyEl.remove(); document.body.classList.remove('c3d-depth'); tip?.remove(); gl.getExtension('WEBGL_lose_context')?.loseContext();
    for (const e of box.querySelectorAll('[data-c3]')) { e.style.opacity = ''; e.style.pointerEvents = ''; delete e.dataset.c3; } for (const e of box.querySelectorAll('.me-tri')) e.style.rotate = '';
    map.setView([latOf(cam.y), lonOf(cam.x)], clamp(Math.round(cam.z * 2) / 2, map.getMinZoom(), map.getMaxZoom()), { animate: false }); map.fire('viewreset');
    for (const id in map._layers) { const l = map._layers[id]; if (l._icon && l.update) l.update(); else if (l._contentNode && l._updatePosition) l._updatePosition(); } api.onExit();
  }
  box.prepend(cv, ov); box.append(bar, keyEl); if (tip) box.append(tip); box.classList.add('c3d-on'); cv.addEventListener('webglcontextlost', lost);
  map.on('move zoom', follow); map.on('moveend zoomend', ends); map.on('layeradd', added); map.on('layerremove popupopen', kick); map.getPane('mapPane').addEventListener('load', loaded, true);
  marks.setup = performance.now() - born; under2(); watch(); fit(); ro.observe(box); clearTimeout(pT); pT = 0; capture(); marks.ready = performance.now() - born;
  return { stop: stopAll, soon, kick, cam, to, under, put, zoom, settle, get G() { return G; }, get ex() { return ex * stretch; }, get words() { return words; }, get ms() { return pMs; }, get near() { return near; }, draw, place, gl, marks };
}
window.BLChart3D = { start };
})();
