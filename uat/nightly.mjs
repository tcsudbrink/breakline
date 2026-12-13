// Overnight tester: drives a real Chrome through every fishing region on the live site and writes a report.
//   node uat/nightly.mjs --mode=full|phone|picks [--zones=ma,sefl] [--out=dir] [--shots]
//   full  = desktop, every chart in every region
//   phone = 390x844 touch, the main charts in every region
//   picks = Where to fish for every fish on every region's list: on water, inside the run, right depth, right temps
// No npm packages: Node 22+ and Chrome. It blocks /api/usage and the ad tags, so it never shows up as a visitor, signs in
// to nothing and saves nothing. NOAA requests are counted and cut off at CAP so it can't lean on their servers.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}`)); return a ? (a.split('=')[1] ?? true) : d; };
const MODE = arg('mode', 'full'), ONLY = arg('zones', ''), OUT = path.resolve(arg('out', 'uat-out')), SHOTS = !!arg('shots', false), CAP = MODE === 'picks' ? 0 : +arg('cap', 500);   // picks: 25 fish x 52 regions, all from Breakline's own copies
const SITE = arg('site', 'https://www.breaklinefishing.com'), PHONE = MODE === 'phone', W = PHONE ? 390 : 1280, H = PHONE ? 844 : 800;
const ALL = ['sst', 'goes', 'chl', 'ssh', 'cur', 'sss', 'mld', 'o2', 'tdep', 'tbot', 'phyc', 'zsd', 'ftle', 'shear', 'weed', 'wx', 'bottom', 'fish', 'ana'];
const LAYERS = MODE === 'picks' ? ['sst', 'fish'] : PHONE ? ['sst', 'chl', 'cur', 'wx', 'fish', 'ana'] : ALL;
const SLOW = 30000;                                       // the house rule: nothing may take 30 s
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => p && fs.existsSync(p));
const expected = (() => { try { return JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url))); } catch (e) { return { blank: [] }; } })();

const rep = { mode: MODE, started: new Date().toISOString(), version: null, zones: {}, problems: [], errors: {}, failed: {}, noaa: 0 };
const bad = (zone, what, detail = '', level = 'fix') => { rep.problems.push({ level, zone, what, detail }); console.log(`  ! [${level}] ${zone}: ${what} ${detail}`); };
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

// ---------- Chrome ----------
let ws, chrome, id = 0, prof; const pend = new Map();
const send = (method, params = {}, ms = 60000) => new Promise((r, j) => { const i = ++id; const t = setTimeout(() => { pend.delete(i); j(new Error(`${method} timed out`)); }, ms); pend.set(i, (d) => { clearTimeout(t); r(d); }); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr, ms) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.split('\n')[0] || 'script error'); return r.result?.result?.value; };
const app = (code, ms) => js(`window.__x(${JSON.stringify(code)})`, ms);   // runs inside app.js
const mouse = (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...o });

async function launch() {
  const port = 9400 + Math.floor(Math.random() * 400); prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-uat-'));
  chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--no-sandbox', '--disable-extensions', '--disable-dev-shm-usage', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
  for (let i = 0; i < 100 && !ws; i++) { try { const p = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch (e) { /* not up yet */ } if (!ws) await sleep(200); }
  await new Promise((r) => ws.addEventListener('open', r));
  const reqs = new Map();
  ws.addEventListener('message', async (m) => {
    const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
    const p = d.params;
    if (d.method === 'Runtime.exceptionThrown') { const e = p.exceptionDetails; bump(rep.errors, `${(e.exception?.description || e.text).split('\n')[0].slice(0, 200)} @${(e.url || '').split('/').pop()}:${e.lineNumber + 1}`); }
    else if (d.method === 'Network.requestWillBeSent') { reqs.set(p.requestId, p.request.url); if (/\/erddap\//.test(p.request.url)) { if (rep.noaa < CAP) rep.noaa++; if (CAP && rep.noaa === CAP && !rep.capped) { rep.capped = true; block(true); bad('all', `NOAA cap of ${CAP} requests reached, the rest were blocked`, '', 'note'); } } }
    else if (d.method === 'Network.responseReceived' && p.response.status >= 400) bump(rep.failed, `${p.response.status} ${short(p.response.url)}`);
    else if (d.method === 'Network.loadingFailed' && !p.canceled && !p.blockedReason) bump(rep.failed, `${p.errorText} ${short(reqs.get(p.requestId) || '')}`);
    else if (d.method === 'Fetch.requestPaused') {
      try {                                                // open a door into app.js so the test can ask it questions
        const b = await send('Fetch.getResponseBody', { requestId: p.requestId }); let s = Buffer.from(b.result.body, b.result.base64Encoded ? 'base64' : 'utf8').toString('utf8');
        const at = s.lastIndexOf('})();'); if (at > 0) s = `${s.slice(0, at)}window.__x = (c) => eval(c);\n${s.slice(at)}`; else console.log('end of app.js not found');
        const fr = await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/javascript; charset=utf-8' }], body: Buffer.from(s, 'utf8').toString('base64') }); if (fr.error) console.log('hook refused:', fr.error.message);
      } catch (e) { console.log('hook failed:', e.message); send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); }
    }
  });
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
  await block(CAP === 0);                                   // --cap=0 is also the "what if NOAA is down" test
  { const f = await send('Fetch.enable', { patterns: [{ urlPattern: '*/app.js*', requestStage: 'Response' }] }); if (f.error) console.log('Fetch.enable:', f.error.message); }
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: PHONE ? 2 : 1, mobile: PHONE });
  if (PHONE) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}
const short = (u) => { try { const x = new URL(u); return `${x.host}${x.pathname.replace(/\d{4}-?\d{2}-?\d{2}/g, 'DATE').replace(/\/\d+\/\d+\/\d+/g, '/z/y/x').slice(0, 110)}`; } catch (e) { return u.slice(0, 110); } };
const block = (noaa) => send('Network.setBlockedURLs', { urls: ['*/api/usage*', '*googletagmanager*', '*google-analytics*', '*googleadservices*', '*doubleclick*', ...(noaa ? ['*/erddap/*'] : [])] });

async function open() {
  await send('Page.navigate', { url: `${SITE}/app` });
  for (let i = 0; i < 80; i++) { await sleep(500); if (await js('!!(window.BL_READY && window.__x)').catch(() => false)) break; if (i === 79) throw new Error('the app never finished starting: ' + JSON.stringify(await js('({url:location.href,ready:!!window.BL_READY,hook:!!window.__x,src:[...document.scripts].map(s=>s.src).join(" "),title:document.title})').catch((e) => e.message)) + ' ' + JSON.stringify([rep.errors, rep.failed])); }
  await js(`document.getElementById('gate').hidden=true;document.body.classList.remove('gated');1`);
  rep.version = await js(`(document.querySelector('script[src*="app.js"]')?.src.match(/v=(\\d+)/)||[])[1]`);
}

// ---------- Is there a chart? ----------
// The share of water points on screen where the chart has a reading (and, for drawn charts, whether the drawing is there).
const COVER = `(() => { const b = map.getBounds(), g = S.prod === 'bottom' ? S.data.bathy : S.weedOnly ? S.data.sst : S.prod === 'ana' ? S.data.sst : PG(); let w = 0, v = 0;
  for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) { const la = b.getSouth() + (b.getNorth() - b.getSouth()) * i / 20, lo = b.getWest() + (b.getEast() - b.getWest()) * j / 20, z = depthAt(la, lo); if (!(z < 0)) continue; w++; const x = g ? sample(g, la, lo) : NaN; if (x === x) v++; }
  return { prod: S.weedOnly ? 'weed' : S.prod, gid: g ? [g.nx, g.ny, +g.lat0.toFixed(2), +g.lon0.toFixed(2), g.date || ''].join(' ') : '', w, v, pct: w ? Math.round(100 * v / w) : null, spots: (S.fishSpots || []).length, off: !!S.fishOff, status: $('status').hidden ? '' : $('status').textContent.slice(0, 90), drawn: !!dataLayer }; })()`;
const GOOD = { wx: (c) => c.drawn || c.pct > 20, ana: (c) => c.drawn || c.pct > 20, fish: (c) => c.pct > 3 || c.spots || c.off, weed: (c) => c.pct > 20, goes: (c) => c.pct > 3 };
async function layer(zone, prod) {
  const t0 = Date.now(); let c = null, ok = false;
  const there = await js(`(()=>{const b=document.querySelector('.prod[data-prod="${prod}"]');if(!b)return 'missing';b.click();return 'ok'})()`);
  if (there !== 'ok') { bad(zone, `no ${prod} button`); return null; }
  let seen = 0;                                             // two good looks in a row, so a half-drawn or leftover chart doesn't pass
  while (Date.now() - t0 < SLOW + 5000) { await sleep(400); c = await app(COVER).catch((e) => ({ err: e.message })); if (c.prod === prod && (GOOD[prod] || ((x) => x.pct > 20))(c)) { if (++seen > 1) { ok = true; break; } } else seen = 0; if (/only see the Americas|Clouds have covered this water/.test(c.status || '')) return { ok: true, ms: Date.now() - t0, pct: 0, none: true }; }
  const ms = Date.now() - t0, r = { ok, ms, pct: c?.pct ?? null, grid: c?.gid, status: c?.status || '' };
  if (!ok) { if (!expected.blank.includes(`${zone}/${prod}`)) bad(zone, `${prod}: no chart after ${Math.round(ms / 1000)} s`, `${c?.err || `${c?.pct}% of the water has data`} ${r.status}`); else r.expected = true; }
  else if (ms > 15000) bad(zone, `${prod}: slow, ${(ms / 1000).toFixed(0)} s`, '', 'slow');
  return r;
}

// ---------- Moving around ----------
async function move(zone) {
  const cx = W / 2, cy = Math.round(H * 0.5);
  const at = () => app('JSON.stringify([map.getCenter().lat, map.getCenter().lng, map.getZoom()])').then(JSON.parse);
  await app('map.closePopup(), 1'); await js(`document.querySelectorAll('#pickbar .x').forEach(b=>b.click());1`).catch(() => {});
  // drag 160 px sideways and 60 up, hold still, let go: the chart must move exactly that far
  for (const [dx, dy] of [[160, -60], [-160, 60]]) {
    const a = await at();
    if (PHONE) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] }); for (let i = 1; i <= 8; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + dx * i / 8, y: cy + dy * i / 8 }] }); await sleep(16); } await sleep(250); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await mouse('mousePressed', cx, cy); for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', cx + dx * i / 8, cy + dy * i / 8); await sleep(16); } await sleep(250); await mouse('mouseReleased', cx + dx, cy + dy); }
    await sleep(500);
    const p = await app(`(()=>{const p=map.latLngToContainerPoint([${a[0]},${a[1]}]),s=map.getSize();return [p.x-s.x/2,p.y-s.y/2]})()`);
    if (Math.abs(p[0] - dx) > 14 || Math.abs(p[1] - dy) > 14) bad(zone, 'drag moved the wrong distance', `wanted ${dx},${dy} got ${p.map(Math.round)}`);
  }
  if (!PHONE) {
    const z0 = (await at())[2];
    for (const s of [-1, 1]) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: 120 * s }); await sleep(900); }
    const z1 = (await at())[2]; if (z1 !== z0) bad(zone, 'zoom in then out did not come back', `${z0} then ${z1}`);
  }
  // a real tap on open water: the readout has to open with a depth and a water temp
  const t = await app(`(()=>{const s=map.getSize(),o=map.getContainer().getBoundingClientRect();for(let r=0;r<6;r++)for(const[a,b]of[[0,0],[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1]]){const p=[s.x/2+a*r*28,s.y/2+b*r*28],l=map.containerPointToLatLng(p);p[0]+=o.left;p[1]+=o.top;const e=document.elementFromPoint(p[0],p[1]);if(depthAt(l.lat,l.lng)<-20&&e&&(e.id==='map'||e.closest('#map'))&&!e.closest('.leaflet-marker-icon,.leaflet-control,.leaflet-interactive'))return p}return null})()`);
  if (t) {
    if (PHONE) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: t[0], y: t[1] }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); } else { await mouse('mousePressed', ...t); await mouse('mouseReleased', ...t); }
    let rows = []; for (let i = 0; i < 20; i++) { await sleep(500); rows = await js(`[...document.querySelectorAll('.pp table tr')].map(r=>r.dataset.k).filter(Boolean)`); if (i > 2 && rows.includes('Depth') && rows.some((k) => /temp$/.test(k))) break; }   // the rest of the list fills in as the chart lands
    if (!rows.length) bad(zone, 'tapping the water did not open the readout', `at ${t}`);
    else for (const k of ['Depth', 'Water temp']) if (!rows.includes(k) && !(k === 'Water temp' && rows.includes('Hourly temp'))) bad(zone, `tap readout has no ${k}`, rows.join(', ') + ' | ' + await js(`document.querySelector('.pp')?.innerText.slice(0,160).replace(/\\s+/g,' ')`) + ' | ' + await app('JSON.stringify([S.prod,!!S.data.sst,map.getZoom(),map.getCenter()])'));
    await app('map.closePopup(), 1');
  }
}

// ---------- Do the picks make sense? ----------
const PICKS = (k) => `(() => { const k = ${JSON.stringify(k)}, sp = SPECIES[k], o = scoreFish(k, true), home = PORTS.find((x) => x[0] === S.home); if (!o) return { none: 1 };
  const bad = [], L = o.fishSpots || []; if (sp.inshore) return { n: L.length, inshore: 1, bad };
  for (const s of L) { const z = depthAt(s.lat, s.lon), fm = s.d?.fm, d = rangeBearing([home[1], home[2]], [s.lat, s.lon])[0], t = s.lat.toFixed(2) + ',' + s.lon.toFixed(2);
    if (!(z < 0)) bad.push('on land or no depth ' + t); if (d > S.maxRun * 1.02) bad.push('past the run: ' + d.toFixed(0) + ' nm ' + t);
    const deep = typeof runDepth === 'function' ? -runDepth(s.lat, s.lon) / 1.8288 : NaN;       // v247: listed depth against the sharp depth chart
    // v321: a ledge or swordfish drop-off from the NOAA depth survey lists the survey's depth, which is sharper than the chart
    if (deep > 5 && !(s.why || []).some((w) => /NOAA depth survey|(drop-off|rise) in [\\d,]+ ft/.test(w)) && Math.abs(s.d.fm - deep) > Math.max(3, 0.2 * deep)) bad.push('listed ' + s.d.fm.toFixed(0) + ' fm, chart says ' + deep.toFixed(0) + ' ' + t);
    if (!(s.score >= 25 && s.score <= 100)) bad.push('score ' + s.score + ' ' + t);
    if (fm < sp.fm * 0.5) bad.push('far too shallow: ' + Math.round(fm) + ' fm, needs ' + sp.fm + ' ' + t);
    if (sp.surfW !== 0 && !sp.bottom && (s.d.T < sp.t[0] || s.d.T > sp.t[3])) bad.push('water ' + s.d.T.toFixed(0) + 'F outside its range ' + t);
    if (s.d?.bot && s.score >= 50 && (s.d.bot.T < sp.bot[0] || s.d.bot.T > sp.bot[3])) bad.push('bottom ' + s.d.bot.T.toFixed(0) + 'F outside its range but scored ' + s.score + ' ' + t);
    if (!s.why?.length) bad.push('no reasons given ' + t);
    // v309: offshore fish on the beach (El Salvador sails 5-8 nm off in 20 fm). Same rule as the app: 100 fm inside 3 nm, and
    // off the Pacific coast of the Americas 50 fm inside 15 nm
    // v314: the same flags (Atlantic sails off US water, bluefin east of 40W but not Gibraltar), the lagoons, 50 fm inside 6 nm
    // except East Africa, and off the Pacific Americas 100 fm inside 10 nm (not Pinas Bay) and 50 fm inside 20 nm
    if (noOffAt(s.lat, s.lon) && (offsAt(k, sp, home[1], home[2]) || k === 'bluefin')) bad.push('offshore fish inside a reef lagoon, gulf or sound ' + t);
    if (offsAt(k, sp, home[1], home[2])) { let sh = 99; for (let r = 0.5; r <= 20 && sh === 99; r += 0.5) for (let a = 0; a < 360; a += 20) { const y = s.lat + r / 60 * Math.cos(a * Math.PI / 180), x = s.lon + r / 60 * Math.sin(a * Math.PI / 180) / Math.cos(s.lat * Math.PI / 180); if (!(depthAt(y, x) < 0)) { sh = r; break; } }
      const pac = oceanAt(home[1], home[2]) === 'pac', afr = home[1] > -27 && home[1] < 5 && home[2] > 32 && home[2] < 52, pin = home[1] > 7.2 && home[1] < 7.9 && home[2] > -78.6 && home[2] < -77.9;
      if ((sh < 3 && fm < 100) || (sh < 6 && fm < 50 && !afr) || (pac && sh < 10 && fm < 100 && !pin) || (pac && sh < 20 && fm < 50)) bad.push('offshore fish too close to the beach: ' + sh + ' nm, ' + Math.round(fm) + ' fm ' + t); } }
  return { n: L.length, top: L[0]?.score ?? null, at: L[0] ? [+L[0].lat.toFixed(2), +L[0].lon.toFixed(2), Math.round(L[0].d.fm)] : null, bad }; })()`;
async function picks(zone) {
  const keys = await app(`(()=>{const h=PORTS.find(x=>x[0]===S.home);return speciesFor(oceanAt(h[1],h[2]),h[1],h[2],true).map(([k])=>k)})()`), out = {};
  for (const k of keys) {
    const sel = await js(`(()=>{const s=document.getElementById('species');if(![...s.options].some(o=>o.value==='${k}'))return 0;s.value='${k}';s.dispatchEvent(new Event('change'));return 1})()`);
    if (sel) await sleep(MODE === 'picks' ? 3500 : 1500);              // its own layers (bottom temp, depth temps) land
    const r = await app(PICKS(k), 120000).catch((e) => ({ bad: [`scoring failed: ${e.message}`] })); out[k] = r;
    for (const b of (r.bad || []).slice(0, 3)) bad(zone, `${k}: pick ${b}`);
    const shown = sel ? await app('({off:!!S.fishOff,n:(S.fishSpots||[]).length})') : null;
    if (shown?.off && shown.n) bad(zone, `${k}: out of season but picks are showing`);
  }
  return out;
}

async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 55 }); fs.writeFileSync(path.join(OUT, `${name}.jpg`), Buffer.from(r.result.data, 'base64')); }

// Water with a temp but no depth is drawn as land (open ocean off Madeira was a grey block until v246). COVER can't see it: it
// only counts water whose depth is known. So look at the middle and the four edges of each region, zoomed in.
async function falseLand(z) {
  const [[s, w], [n, e]] = await app(`ZONES['${z}'].view`), out = [];
  for (const [fy, fx] of [[0.5, 0.5], [0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]]) {
    const la = s + (n - s) * fy, lo = w + (e - w) * fx; await app(`map.setView([${la}, ${lo}], 9, { animate: false }), 1`);
    let pct = null;
    for (let i = 0; i < 12; i++) {
      await sleep(600);
      pct = await app(`(() => { const b = map.getBounds(), g = S.data.bathy, t = S.data.sst, inn = (x) => x && x.lat0 <= b.getSouth() && x.lat0 + x.dlat * (x.ny - 1) >= b.getNorth();
        if (!inn(g) || !inn(t)) return null; let q = 0, k = 0;
        for (let i = 0; i < 30; i++) for (let j = 0; j < 30; j++) { const y = b.getSouth() + (b.getNorth() - b.getSouth()) * (i + 0.5) / 30, x = b.getWest() + (b.getEast() - b.getWest()) * (j + 0.5) / 30; if (sample(t, y, x) === sample(t, y, x)) { k++; const d = sample(g, y, x); if (d !== d) q++; } }
        return k ? 100 * q / k : 0; })()`).catch(() => null);
      if (pct !== null && pct < 5) break;
    }
    if (pct >= 5) out.push(`${la.toFixed(1)},${lo.toFixed(1)} ${pct.toFixed(0)}%`);
  }
  // Zoomed out, where a built-in depth file can end inside the view (Buenaventura east of 77.5 W, until v252). No "is the
  // whole view covered" test here: a file that stops short IS the fault.
  for (const Z of [6, 7, 8]) {
    await app(`map.setView([${(s + n) / 2}, ${(w + e) / 2}], ${Z}, { animate: false }), 1`); let m = null;
    for (let i = 0; i < 14; i++) {
      await sleep(600);
      m = await app(`(() => { const b = map.getBounds(), t = S.data.sst; if (!t) return null; let q = 0, k = 0;
        for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) { const y = b.getSouth() + (b.getNorth() - b.getSouth()) * (i + 0.5) / 24, x = b.getWest() + (b.getEast() - b.getWest()) * (j + 0.5) / 24, v = sample(t, y, x); if (v == null || v !== v) continue; k++; const d = depthAt(y, x); if (d !== d) q++; }
        return k ? [100 * q / k, q, k] : [0, 0, 0]; })()`).catch(() => null);
      if (m && m[0] < 1 && i > 1) break;
    }
    if (m && m[0] >= 1) out.push(`zoom ${Z} ${m[1]} of ${m[2]} spots`);
  }
  if (out.length) bad(z, 'sea drawn as land (no depth)', out.join('; '));
}

// ---------- Run ----------
await launch(); await open();
let zones = await app(`ZONE_GROUPS.flatMap(([,k])=>k)`); if (ONLY) zones = ONLY.split(',');
// Every home port needs a sea direction (data/inlets.json, build_inlets.py): without one the outlook judged the day 20 nm due
// east, which from Denarau was a mountain. And picking a port by the dateline must bring the map to it.
if (MODE === 'picks') {
  const gone = await app(`(async () => { const I = await (await fetch('data/inlets.json')).json(); return PORTS.filter((p) => I[p[0]]?.sea == null).map((p) => p[0]); })()`).catch((e) => [String(e.message)]);
  if (gone.length) bad('ports', 'no sea direction (run build_inlets.py)', gone.slice(0, 12).join(', '));
  for (const n of await app(`PORTS.filter((p) => Math.abs(p[2]) > 165).map((p) => p[0])`).catch(() => [])) {
    const q = JSON.stringify(n); await app(`setHome(${q}, { fly: true })`).catch(() => {}); await sleep(1500);
    const d = await app(`(() => { const b = map.getBounds(), p = portRow(${q}); return b.contains([p[1], p[2]]) || b.contains([p[1], p[2] + 360]); })()`).catch(() => false);
    if (!d) bad('ports', 'map did not go to the port', n);
  }
}
console.log(`v${rep.version} ${MODE}: ${zones.length} regions`);
for (const [n, z] of zones.entries()) {
  const t0 = Date.now(), o = rep.zones[z] = { layers: {} };
  try {
    if (n && n % 10 === 0) await open();                   // a fresh page now and then, like a new visit
    await js(`(()=>{const s=document.getElementById('zone');s.value='${z}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(1500);
    const here = await app(`({home:S.home,z:map.getZoom(),inView:(()=>{const c=map.getCenter(),v=ZONES['${z}'].view;return c.lat>v[0][0]-1&&c.lat<v[1][0]+1})()})`);
    o.home = here.home; if (!here.inView) bad(z, 'Jump to did not land on the region');
    for (const p of LAYERS) { o.layers[p] = await layer(z, p); if (p === 'sst') { await move(z); if (SHOTS) await shot(`${MODE}-${z}-sst`); if (MODE === 'full') { await falseLand(z); await js(`(()=>{const s=document.getElementById('zone');s.value='${z}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(1500); } } if (p === 'fish' && SHOTS) { await sleep(1500); await shot(`${MODE}-${z}-fish`); } }
    if (MODE === 'picks') o.picks = await picks(z);
  } catch (e) { bad(z, 'test stopped here', e.message); try { await open(); } catch (x) { bad('all', 'the app would not reopen', x.message); break; } }
  o.sec = Math.round((Date.now() - t0) / 1000);
  console.log(`${n + 1}/${zones.length} ${z} ${o.sec}s noaa ${rep.noaa}  ${Object.entries(o.layers).map(([k, v]) => `${k}:${v?.ok ? (v.ms / 1000).toFixed(1) : v?.expected ? 'none' : 'BLANK'}`).join(' ')}`);
  fs.writeFileSync(path.join(OUT, `${MODE}.json`), JSON.stringify(rep, null, 1));
}
rep.finished = new Date().toISOString();

// ---------- Report ----------
const fix = rep.problems.filter((p) => p.level === 'fix'), slow = rep.problems.filter((p) => p.level === 'slow'), L = [];
L.push(`## ${MODE} pass: v${rep.version}, ${Object.keys(rep.zones).length} regions, ${fix.length} to look at, ${slow.length} slow`, '');
const by = {}; for (const p of fix) (by[`${p.what}`] ||= []).push(p);
for (const [w, ps] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) L.push(`- **${w}** in ${ps.map((p) => p.zone).join(', ')}${ps[0].detail ? ` (${ps[0].detail.trim()})` : ''}`);
if (slow.length) L.push('', 'Slow (over 15 s):', ...slow.map((p) => `- ${p.zone} ${p.what}`));
if (Object.keys(rep.errors).length) L.push('', 'Script errors:', ...Object.entries(rep.errors).map(([k, n]) => `- ${n}x \`${k}\``));
if (Object.keys(rep.failed).length) L.push('', 'Failed requests:', ...Object.entries(rep.failed).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => `- ${n}x ${k}`));
L.push('', `NOAA requests: ${rep.noaa}.`);
fs.writeFileSync(path.join(OUT, `${MODE}.json`), JSON.stringify(rep, null, 1)); fs.writeFileSync(path.join(OUT, `${MODE}.md`), L.join('\n') + '\n');
console.log('\n' + L.join('\n'));
ws.close(); chrome.kill(); await sleep(500); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* still locked */ }
process.exit(0);
