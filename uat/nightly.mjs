// Overnight tester: drives a real Chrome through every fishing region on the live site and writes a report.
//   node uat/nightly.mjs --mode=full|phone|picks|inshore [--zones=ma,sefl] [--out=dir] [--shots]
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
const MODE = arg('mode', 'full'), ONLY = arg('zones', ''), OUT = path.resolve(arg('out', 'uat-out')), SHOTS = !!arg('shots', false), CAP = MODE === 'picks' || MODE === 'inshore' ? 0 : +arg('cap', 500);   // picks: 25 fish x 52 regions, all from Breakline's own copies
const SITE = arg('site', 'https://www.breaklinefishing.com'), PHONE = MODE === 'phone' || !!arg('phone', false), SIZE = String(arg('size', '')).split('x').map(Number);
const W = SIZE[0] || (PHONE ? 390 : 1280), H = SIZE[1] || (PHONE ? 844 : 800);   // --size=3440x1271: Tyler's wide monitor
const ALL = ['sst', 'goes', 'chl', 'ssh', 'cur', 'sss', 'mld', 'o2', 'tdep', 'tbot', 'phyc', 'zsd', 'ftle', 'shear', 'weed', 'wx', 'bottom', 'fish', 'ana'];
const LAYERS = MODE === 'inshore' ? ['sst'] : MODE === 'picks' ? ['sst', 'fish'] : PHONE ? ['sst', 'chl', 'cur', 'wx', 'fish', 'ana'] : ALL;
const SLOW = 30000;                                       // the house rule: nothing may take 30 s
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => p && fs.existsSync(p));
const expected = (() => { try { return JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url))); } catch (e) { return { blank: [] }; } })();

const rep = { mode: MODE, started: new Date().toISOString(), version: null, zones: {}, problems: [], errors: {}, failed: {}, noaa: 0 };
const bad = (zone, what, detail = '', level = 'fix') => { rep.problems.push({ level, zone, what, detail }); console.log(`  ! [${level}] ${zone}: ${what} ${detail}`); };
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

// --pccache=<dir> (hindcasts; not --direct: arg() would read it as --dir): NOAA requests go from this PC straight to NOAA, one at a time with a pause, and every answer is
// kept on disk, so a long rebuild never loads NOAA through the live site's server (Vercel was blacklisted once, Dec 7) and
// the seafloor and a day's water are fetched once. A refusal stops the run (exit 3).
const DIRECT = arg('pccache', ''), NOAA_HOSTS = { pfeg: 'https://coastwatch.pfeg.noaa.gov/erddap/', cw: 'https://coastwatch.noaa.gov/erddap/', upwell: 'https://upwell.pfeg.noaa.gov/erddap/', aoml: 'https://cwcgom.aoml.noaa.gov/erddap/', ndbc: 'https://www.ndbc.noaa.gov/', pacioos: 'https://pae-paha.pacioos.hawaii.edu/erddap/' };
let directQ = Promise.resolve(), directLive = 0, directWait = 0, directLast = 0;
// wait until the page has had every NOAA answer it asked for and nothing new for 6 s (the queue is slow on purpose)
const directQuiet = async (max = 600000) => { const t0 = Date.now(); while (DIRECT && Date.now() - t0 < max && (directWait > 0 || Date.now() - directLast < 6000)) await sleep(1000); };
async function direct(p) {
  const u = new URL(p.request.url), m = u.pathname.match(/^\/erddap\/(\w+)\/(.*)$/), host = m && NOAA_HOSTS[m[1]];
  const done = (status, body, type = 'text/plain') => send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'content-type', value: type }, { name: 'access-control-allow-origin', value: '*' }], body: Buffer.from(body).toString('base64') }).catch(() => {});
  if (!host) return done(404, 'unknown source');
  const pinned = !/last|latest_obs/.test(decodeURIComponent(u.search + m[2]));
  const key = (await import('node:crypto')).createHash('sha1').update(m[1] + '/' + m[2] + u.search).digest('hex'), f = path.join(DIRECT, key.slice(0, 2), key);
  if (pinned && fs.existsSync(f)) { rep.cached = (rep.cached || 0) + 1; return done(200, fs.readFileSync(f)); }
  directWait++; directLast = Date.now();
  const go = directQ.then(async () => {
    await sleep(1200); rep.noaa++; directLive++; if (arg('logq', '')) console.log('Q', pinned ? 'pin' : 'LAST', m[1], decodeURIComponent(m[2] + u.search).slice(0, 160));
    try {
      const r = await fetch(host + m[2] + u.search, { headers: { 'User-Agent': 'Breakline-hindcast/1.0' }, signal: AbortSignal.timeout(60000) });
      const t = Buffer.from(await r.arrayBuffer());
      if (r.status === 429 || (r.status === 403 && /blacklist|too many/i.test(t.toString()))) { console.log('NOAA REFUSED', m[1], r.status); fs.writeFileSync(path.join(DIRECT, 'REFUSED'), `${new Date().toISOString()} ${m[1]} ${r.status}`); process.exit(3); }
      if (r.ok && pinned) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }
      return [r.status, t, r.headers.get('content-type') || 'text/plain'];
    } catch (e) { return [504, 'NOAA not responding']; } finally { directLive--; }
  });
  directQ = go.catch(() => {});
  const [st, body, ty] = await go; directWait--; directLast = Date.now(); return done(st, body, ty);
}

// ---------- Chrome ----------
let ws, chrome, id = 0, prof; const pend = new Map();
const send = (method, params = {}, ms = 60000) => new Promise((r, j) => { const i = ++id; const t = setTimeout(() => { pend.delete(i); j(new Error(`${method} timed out`)); }, ms); pend.set(i, (d) => { clearTimeout(t); r(d); }); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr, ms) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.split('\n')[0] || 'script error'); return r.result?.result?.value; };
const app = (code, ms) => js(`window.__x(${JSON.stringify(code)})`, ms);   // runs inside app.js
const mouse = (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...o });

async function launch() {
  const port = 9400 + Math.floor(Math.random() * 400); prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-uat-'));
  chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--no-sandbox', '--disable-extensions', '--disable-dev-shm-usage', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
  // Dec 22: Chrome took >20 s to come up at 4 AM and the run died (ws undefined), so wait up to 60 s, then retry once with a new Chrome
  for (let i = 0; i < 300 && !ws; i++) { try { const p = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch (e) { /* not up yet */ } if (!ws) await sleep(200); }
  if (!ws) { try { chrome.kill(); } catch (e) { /* gone */ } if (!launch.retried) { launch.retried = true; console.log('Chrome did not start in 60 s, retrying'); return launch(); } throw new Error('Chrome did not start (twice)'); }
  await new Promise((r) => ws.addEventListener('open', r));
  const reqs = new Map();
  ws.addEventListener('message', async (m) => {
    const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
    const p = d.params;
    if (d.method === 'Runtime.exceptionThrown') { const e = p.exceptionDetails; bump(rep.errors, `${(e.exception?.description || e.text).split('\n')[0].slice(0, 200)} @${(e.url || '').split('/').pop()}:${e.lineNumber + 1}`); }
    else if (d.method === 'Network.requestWillBeSent') { reqs.set(p.requestId, p.request.url); if (/\/erddap\//.test(p.request.url)) { if (rep.noaa < CAP) rep.noaa++; if (CAP && rep.noaa === CAP && !rep.capped) { rep.capped = true; block(true); bad('all', `NOAA cap of ${CAP} requests reached, the rest were blocked`, '', 'note'); } } }
    else if (d.method === 'Network.responseReceived' && p.response.status >= 400) bump(rep.failed, `${p.response.status} ${short(p.response.url)}`);
    else if (d.method === 'Network.loadingFailed' && !p.canceled && !p.blockedReason) bump(rep.failed, `${p.errorText} ${short(reqs.get(p.requestId) || '')}`);
    else if (d.method === 'Fetch.requestPaused' && DIRECT && /\/erddap\//.test(p.request.url)) direct(p);
    else if (d.method === 'Fetch.requestPaused') {
      try {                                                // open a door into app.js so the test can ask it questions
        const b = await send('Fetch.getResponseBody', { requestId: p.requestId }); let s = arg('app', '') ? fs.readFileSync(arg('app', ''), 'utf8') : Buffer.from(b.result.body, b.result.base64Encoded ? 'base64' : 'utf8').toString('utf8');   // --app=app.js: unreleased code on the live site's data
        // --hg (hindcast): let a past day's scoring read the hourly fill the test puts in S.data.goes (window.__HG)
        if (arg('hg', '')) { const k0 = 'const h = S.date ? NaN : goesAt(la, lo);'; if (s.includes(k0)) s = s.replace(k0, 'const h = S.date && !window.__HG ? NaN : goesAt(la, lo);'); else console.log('hg: scorer line not found'); }
        const at = s.lastIndexOf('})();'); if (at > 0) s = `${s.slice(0, at)}window.__x = (c) => eval(c);\n${s.slice(at)}`; else console.log('end of app.js not found');
        const fr = await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/javascript; charset=utf-8' }], body: Buffer.from(s, 'utf8').toString('base64') }); if (fr.error) console.log('hook refused:', fr.error.message);
      } catch (e) { console.log('hook failed:', e.message); send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); }
    }
  });
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
  await block(CAP === 0);                                   // --cap=0 is also the "what if NOAA is down" test
  { const f = await send('Fetch.enable', { patterns: [{ urlPattern: '*/app.js*', requestStage: 'Response' }, ...(DIRECT ? [{ urlPattern: '*/erddap/*', requestStage: 'Request' }] : [])] }); if (f.error) console.log('Fetch.enable:', f.error.message); }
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
  // v345: what the last 24 hours saw here, for the hourly chart: it shows one hour with the cloud in black (v329), so a cloudy hour is not a missing chart
  let day = 0; if (S.prod === 'goes' && S.data.goes) for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) { const la = b.getSouth() + (b.getNorth() - b.getSouth()) * i / 20, lo = b.getWest() + (b.getEast() - b.getWest()) * j / 20; if (depthAt(la, lo) < 0) { const x = sample(S.data.goes, la, lo); if (x === x) day++; } }
  return { dayPct: w ? Math.round(100 * day / w) : null, comp: g?.comp || 0, prod: S.weedOnly ? 'weed' : S.prod, gid: g ? [g.nx, g.ny, +g.lat0.toFixed(2), +g.lon0.toFixed(2), g.date || ''].join(' ') : '', w, v, pct: w ? Math.round(100 * v / w) : null, spots: (S.fishSpots || []).length, off: !!S.fishOff, status: $('status').hidden ? '' : $('status').textContent.slice(0, 90), drawn: !!dataLayer }; })()`;
// 2026-12-18: since v364 a cloudy hour shows the daily map dimmed underneath with "Clouds hide N% of this water this hour. The dimmer
// part is the daily Temp map" (hourNote only says it when that map fills 3%+ of the water), so that is a chart, not a blank
const GOOD = { wx: (c) => c.drawn || c.pct > 20, ana: (c) => c.drawn || c.pct > 20, fish: (c) => c.pct > 3 || c.spots || c.off, weed: (c) => c.pct > 20, goes: (c) => c.pct > 3 || (c.drawn && /clear this hour/.test(c.status) && (c.dayPct > 3 || parseInt(c.status) <= 10)) || (c.drawn && /^Clouds hide \d+% of this water this hour/.test(c.status)), sst: (c) => c.pct > (c.comp ? 3 : 20) || (c.comp && c.drawn && /satellite looks stacked/.test(c.status)) };   // a 1-day composite under cloud is patchy too
async function layer(zone, prod) {
  const t0 = Date.now(); let c = null, ok = false;
  const there = await js(`(()=>{const b=document.querySelector('.prod[data-prod="${prod}"]');if(!b)return 'missing';b.click();return 'ok'})()`);
  if (there !== 'ok') { bad(zone, `no ${prod} button`); return null; }
  let seen = 0;                                             // two good looks in a row, so a half-drawn or leftover chart doesn't pass
  while (Date.now() - t0 < SLOW + 5000) { await sleep(400); c = await app(COVER).catch((e) => ({ err: e.message })); if (c.prod === prod && (GOOD[prod] || ((x) => x.pct > 20))(c)) { if (++seen > 1) { ok = true; break; } } else seen = 0; if (/only see the Americas|No hourly satellite temps here|Clouds have covered this water/.test(c.status || '')) return { ok: true, ms: Date.now() - t0, pct: 0, none: true }; }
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
  const t = await app(`(()=>{const s=map.getSize(),o=map.getContainer().getBoundingClientRect();for(let r=0;r<6;r++)for(const[a,b]of[[0,0],[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1]]){const p=[s.x/2+a*r*28,s.y/2+b*r*28],l=map.containerPointToLatLng(p);p[0]+=o.left;p[1]+=o.top;const e=document.elementFromPoint(p[0],p[1]);const q=L.point(p[0]-o.left,p[1]-o.top);if(depthAt(l.lat,l.lng)<-20&&e&&(e.id==='map'||e.closest('#map'))&&!e.closest('.leaflet-marker-icon,.leaflet-control,.leaflet-interactive')&&!ANA_HIT.some(h=>q.x>=h.b[0]-6&&q.x<=h.b[2]+6&&q.y>=h.b[1]-6&&q.y<=h.b[3]+6)&&!pickAt(q))return p}return null})()`);
  if (t) {
    if (PHONE) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: t[0], y: t[1] }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); } else { await mouse('mousePressed', ...t); await mouse('mouseReleased', ...t); }
    let rows = []; for (let i = 0; i < 20; i++) { await sleep(500); rows = await js(`[...document.querySelectorAll('.pp table tr')].map(r=>r.dataset.k).filter(Boolean)`); if (i > 2 && rows.includes('Depth') && rows.some((k) => /temp$/.test(k))) break; }   // the rest of the list fills in as the chart lands
    if (!rows.length) bad(zone, 'tapping the water did not open the readout', `at ${t} | ` + await js(`(()=>{const e=document.elementFromPoint(${t[0]},${t[1]});return (e?e.tagName+'#'+e.id+'.'+(e.className.baseVal??e.className):'nothing')+' | popup: '+(document.querySelector('.leaflet-popup')?.innerText||'none').slice(0,120)})()`).catch(() => '') + ' | ' + await app(`(()=>{const o=map.getContainer().getBoundingClientRect(),x=${t[0]}-o.left,y=${t[1]}-o.top;return 'eddy:'+ANA_HIT.some(h=>x>=h.b[0]&&x<=h.b[2]&&y>=h.b[1]&&y<=h.b[3])+' pick:'+!!pickAt(L.point(x,y))+' status:'+$('status').textContent.slice(0,80)})()`).catch(() => ''));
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
    // Jan 2: since v492 an out-of-season or closed fish is scored on purpose, with a notice on top of its list. Picks without the notice are the fault now
    const shown = sel ? await app(`({off:!!(shutNow('${k}')||seasonOff('${k}')),n:(S.fishSpots||[]).length,said:/Out of season|Season closed/.test(document.querySelector('#spotList li.off')?.textContent||'')})`) : null;
    if (shown?.off && shown.n && !shown.said) bad(zone, `${k}: out of season, picks are showing without the notice`);
  }
  return out;
}

// ---------- v322: inshore fish, every region (Tyler: "Loop through the world on the inshore species") ----------
// Where each one actually lives (FishBase / NOAA / FWC ranges), to catch a fish offered where it isn't, or missing where it is
const INSHORE_RANGE = {
  reddrum: [[24.6, 39, -98, -74.5], [21, 26, -98, -96.4]], blackdrum: [[24.6, 40.6, -98, -73.8], [18.5, 26, -98, -89]], trout: [[24.6, 39, -98, -74.5], [18.5, 26, -98, -89]], flounder: [[25, 44.5, -98, -65]],
  striper: [[34.3, 47.5, -82, -60]], snook: [[24.3, 29.5, -83.2, -79.8], [-23, 23.5, -98, -34]], tarpon: [[-25, 38.5, -98, -34]] };
// none of the US estuary fish in the Bahamas or Bermuda; tarpon are in the Bahamas (Andros, Bimini) but not Bermuda
const NOEST = (la, lo) => (la < 27.5 && la > 20.5 && lo > -79.8 && lo < -72) || (la > 31 && la < 33.5 && lo > -66 && lo < -63.5);
const inRange = (k, la, lo) => (INSHORE_RANGE[k] || []).some(([s, n, w, e]) => la >= s && la <= n && lo >= w && lo <= e) && !(NOEST(la, lo) && (k !== 'tarpon' || la > 31)) && !(k === 'snook' && NOEST(la, lo));
async function inshore(zone) {
  const h = await app(`(()=>{const h=PORTS.find(x=>x[0]===S.home);return [h[1],h[2],oceanAt(h[1],h[2]),speciesFor(oceanAt(h[1],h[2]),h[1],h[2],true).filter(([,v])=>v.inshore).map(([k])=>k)]})()`), out = { offered: h[3] };
  for (const k of Object.keys(INSHORE_RANGE)) { const off = h[3].includes(k), live = inRange(k, h[0], h[1]);
    if (off && !live) bad(zone, `inshore: ${k} offered here, outside where it lives`);
    if (!off && live && h[2] === 'atl') bad(zone, `inshore: ${k} lives here but is not offered`); }
  if (!h[3].length) return out;
  await app(`(map.setView([${h[0]},${h[1]}],12,{animate:false}),1)`); await sleep(6000);
  for (const k of h[3]) {
    const sel = await js(`(()=>{const s=document.getElementById('species');if(![...s.options].some(o=>o.value==='${k}'))return 0;s.value='${k}';s.dispatchEvent(new Event('change'));return 1})()`);
    if (!sel) { bad(zone, `inshore: ${k} not in the fish menu`); continue; }
    let r = null; for (let i = 0; i < 12; i++) { await sleep(1000); r = await app(`(()=>{const k='${k}',sp=SPECIES[k],h=PORTS.find(x=>x[0]===S.home),L=S.fishSpots||[],bad=[];
      for(const s of L){const t=s.lat.toFixed(3)+','+s.lon.toFixed(3),z=depthAt(s.lat,s.lon),d=rangeBearing([h[1],h[2]],[s.lat,s.lon])[0];
        if(!(z<0)&&!s.name&&!['pier','jetty','inlet','bridge'].includes(s.kind))bad.push('on land '+s.kind+' '+t);
        if(d>40)bad.push('far from home: '+d.toFixed(0)+' nm '+t);
        if(!(s.score>=15&&s.score<=100))bad.push('score '+s.score+' '+t);
        if(!INSHORE_FISH[k]?.kind[s.kind])bad.push('no reason for '+s.kind+' '+t);
        if(s.t===s.t&&(s.t<sp.t[0]||s.t>sp.t[3])&&s.score>=50)bad.push('water '+s.t.toFixed(0)+'F outside its range but scored '+s.score+' '+t);
        if(s.ft===s.ft&&s.ft>sp.ft[1]*3)bad.push('listed '+Math.round(s.ft)+' ft, it uses '+sp.ft.join('-')+' '+t);
        let w='';try{w=hotWhy(s,0).html}catch(e){bad.push('why card failed: '+e.message)}if(w&&w.length<300)bad.push('why card is short '+t)}
      return {n:L.length,off:!!S.fishOff,kinds:L.map(s=>s.kind),top:L[0]?[L[0].score,L[0].kind,L[0].name||'',+L[0].lat.toFixed(3),+L[0].lon.toFixed(3)]:null,bad}})()`); if (r.n) break; }
    out[k] = r;
    if (!r.n && !r.off) bad(zone, `inshore: ${k}: no picks near the home port`);
    for (const b of (r.bad || []).slice(0, 3)) bad(zone, `inshore: ${k}: ${b}`);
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
// v343 (Tyler: "make sure none of the issues of latency exist nightly"): --mode=feel [--size=WxH] [--phone] measures what a
// hand on the chart feels, not just whether it draws: for each saved-copy chart (composites, hourly, daily temp, Where to fish)
// at zoom 7, 9 and 11, three real drags, the second starting 300 ms after the first lets go (Tyler's "pan, then it lags
// before I can pan again"). Per drag: the longest frozen moment (long task) from the drag to 1.5 s after it, the longest gap
// between frames while dragging, and whether the pan reloaded the whole chart (refresh) though the chart already covered it.
// Also: chart load time, picker open time. Writes <out>/feel-<size>.json and adds problems like the other modes.
if (MODE === 'feel') {
  const ZS = (ONLY || 'sefl,crs,ma').split(','), tag = `${W}x${H}${PHONE ? '-phone' : ''}`, res = { size: tag, version: rep.version, runs: [] };
  const CHARTS = [['sst', 'comp1'], ['sst', 'comp3'], ['sst', 'comp7'], ['goes', null], ['sst', null], ['fish', null]].filter(([p, s]) => !arg('charts') || String(arg('charts')).split(',').includes(s || p));   // --charts=comp1,sst
  // count whole-chart reloads and record long tasks / frame gaps, inside the app
  // 2026-12-17: __rs counts only the reloads that came back with the same saved area. At zoom 7 on a wide monitor one drag is
  // about 7 degrees, so the middle of the screen crosses into another saved box and the reload brings water that wasn't there.
  // A reload overtaken by the next one is judged by that next one. __rl lists every swap, for the JSON.
  await app(`(window.__rc=0, window.__rs=0, window.__rl=[], window.__wk=()=>{const g=S.data[S.prod],w=g&&g.win;return w?(w.zones||[w.s,w.n,w.w,w.e].join()):'none'},
    refresh=((f)=>function(){const n=++window.__rc,a=window.__wk(),r=f.apply(this,arguments);Promise.resolve(r).catch(()=>{}).then(()=>{if(n!==window.__rc)return;const b=window.__wk();window.__rl.push(a+' > '+b);if(a===b)window.__rs++});return r})(refresh),
    window.__lt=[], new PerformanceObserver(l=>l.getEntries().forEach(e=>window.__lt.push([e.startTime,e.duration]))).observe({type:'longtask',buffered:false}),
    window.__fr=[], (function f(t){window.__fr.push(t);if(window.__fr.length>4000)window.__fr.splice(0,2000);requestAnimationFrame(f)})(performance.now()), 1)`);
  const drag = async (dx, dy) => {
    const cx = W / 2, cy = Math.round(H * 0.55);
    if (PHONE) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] }); for (let i = 1; i <= 10; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + dx * i / 10, y: cy + dy * i / 10 }] }); await sleep(16); } await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await mouse('mousePressed', cx, cy); for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', cx + dx * i / 10, cy + dy * i / 10); await sleep(16); } await mouse('mouseReleased', cx + dx, cy + dy); }
  };
  for (const z of ZS) {
    await js(`(()=>{const s=document.getElementById('zone');s.value='${z}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(6000);
    const start = await app('JSON.stringify([map.getCenter().lat, map.getCenter().lng])').then(JSON.parse);
    for (const [prod, src] of CHARTS) {
      await app(`(map.setView(${JSON.stringify(start)},map.getZoom(),{animate:false}),1)`); await sleep(800);   // v359: the drags added up, and by the fifth chart sefl was being tested over Dallas
      if (src) await app(`(S.src.sst='${src}',store.set('src2',S.src),invalidateTimeData(),1)`);
      else if (prod === 'sst') await app(`(S.src.sst='mur',store.set('src2',S.src),invalidateTimeData(),1)`).catch(() => {});
      const name = src || prod, t0 = Date.now();
      const lr = await layer(z, prod); if (!lr?.ok) continue;
      for (const zoom of [7, 9, 11]) {
        await app(`(map.setZoom(${zoom},{animate:false}),1)`); await sleep(zoom >= 11 ? 7000 : 5000);
        const out = { zone: z, chart: name, zoom, loadMs: lr.ms, drags: [] };
        for (const [k, [dx, dy]] of [[-Math.round(W * 0.18), -40], [Math.round(W * 0.18), 40], [-Math.round(W * 0.12), 60]].entries()) {
          const t = await js('performance.now()'), rc0 = await app('window.__rc'), rs0 = await app('window.__rs'), rl0 = await app('window.__rl.length');
          await drag(dx, dy); await sleep(k === 0 ? 300 : 1500);               // drag 2 starts 300 ms after drag 1 lets go
          if (k === 0) { await drag(-dx, -dy); await sleep(1500); }
          const m = await app(`(()=>{const t=${t},lt=window.__lt.filter(x=>x[0]>=t),fr=window.__fr.filter(x=>x>=t);let gap=0;for(let i=1;i<fr.length;i++)gap=Math.max(gap,fr[i]-fr[i-1]);
            return {lt:Math.round(Math.max(0,...lt.map(x=>x[1]))),blocked:Math.round(lt.reduce((a,x)=>a+Math.max(0,x[1]-50),0)),gap:Math.round(gap),reloads:window.__rc-${rc0},same:window.__rs-${rs0},swaps:window.__rl.slice(${rl0})}})()`);
          out.drags.push(m);
        }
        const worst = (k) => Math.max(...out.drags.map((d) => d[k])), same = out.drags.reduce((a, d) => a + d.same, 0);
        const where = `${name} zoom ${zoom} ${tag}`;
        if (worst('lt') >= 400) bad(z, `${where}: the chart froze ${worst('lt')} ms after a pan`, JSON.stringify(out.drags));
        else if (worst('lt') >= 200) bad(z, `${where}: a ${worst('lt')} ms hitch after a pan`, JSON.stringify(out.drags), 'slow');
        if (worst('gap') >= 400) bad(z, `${where}: the chart stopped moving for ${worst('gap')} ms mid-drag`, JSON.stringify(out.drags));
        if (same >= 2 && !['fish', 'ana'].includes(prod)) bad(z, `${where}: ${same} needless whole-chart reloads in 4 pans`, 'the reload came back with the same saved area');
        res.runs.push(out); console.log(z, where, JSON.stringify(out.drags));
      }
      await app(`(map.setZoom(7,{animate:false}),1)`); await sleep(1500);
    }
    // the picker: open to cards on screen
    const tp = Date.now(); await js(`document.getElementById('dPick').click()`);
    let n = 0; for (let i = 0; i < 60 && n < 3; i++) { await sleep(250); n = await js(`[...document.querySelectorAll('#pkGrid .pk canvas')].filter(c=>c.closest('.pk')&&!/loading/.test(c.closest('.pk').querySelector('em').textContent)).length`); }
    const pk = Date.now() - tp; res.runs.push({ zone: z, picker: pk }); if (pk > 8000) bad(z, `picker took ${(pk / 1000).toFixed(1)} s to show 3 charts ${tag}`, '', pk > 15000 ? 'fix' : 'slow');
    await js(`document.getElementById('pkClose').click()`);
  }
  await app(`(S.src.sst='mur',store.set('src2',S.src),1)`).catch(() => {});
  // the overnight issue (report.mjs) reads <mode>.json / .md: one table per screen size, worst of the three drags
  const rows = res.runs.filter((r) => r.drags).map((r) => { const w = (k) => Math.max(...r.drags.map((d) => d[k])); return `| ${r.zone} | ${r.chart} | ${r.zoom} | ${w('lt')} | ${w('gap')} | ${r.drags.reduce((a, d) => a + d.reloads, 0)} | ${r.drags.reduce((a, d) => a + d.same, 0)} | ${(r.loadMs / 1000).toFixed(1)} |`; });
  const pk = res.runs.filter((r) => r.picker).map((r) => `${r.zone} ${(r.picker / 1000).toFixed(1)} s`).join(', ');
  const fixN = rep.problems.filter((p) => p.level === 'fix').length;
  const md = [`### Feel (${tag}, v${rep.version}): ${fixN ? `${fixN} to look at` : 'smooth'}`, 'Worst of 3 drags per chart and zoom. Frozen = longest stretch the page could not respond (over 400 ms is a fault, over 200 a hitch). Reloads = whole-chart reloads in 4 pans; needless = the ones that came back with the same saved area (Where to fish re-scores on every pan by design).', '',
    '| Region | Chart | Zoom | Frozen ms | Stalled frame ms | Reloads | Needless | Chart load s |', '|---|---|---|---|---|---|---|---|', ...rows, '', pk ? `Picker to 3 charts: ${pk}` : '',
    ...rep.problems.map((p) => `- [${p.level}] ${p.zone}: ${p.what}`)].join('\n');
  fs.writeFileSync(path.join(OUT, `feel-${tag}.json`), JSON.stringify({ ...res, mode: 'feel', finished: true, problems: rep.problems }, null, 1));
  fs.writeFileSync(path.join(OUT, `feel-${tag}.md`), md + '\n');
  console.log(`feel ${tag}: ${rep.problems.length} problems`); ws.close(); chrome.kill(); process.exit(0);
}
if (MODE === 'arrive') {
  // v346 (Tyler: "I went to FIJI on my phone and it wouldn't load"): arrive in a region with each chart the last visit may have left on
  const ZS = (ONLY || 'fiji,ton,sam,cal').split(','), runs = [];
  const CASES = [['sst', 'mur'], ['sst', 'comp1'], ['sst', 'comp3'], ['sst', 'comp7'], ['sst', 'geopolar'], ['sst', 'pmday'], ['goes', 'mur'], ['chl', 'cm_l4'], ['chl', 'comp3'], ['chl', 'n21'], ['fish', 'comp1'], ['ana', 'comp1'], ['ssh', 'mur'], ['bottom', 'mur']];
  for (const z of ZS) for (const [prod, src] of CASES) {
    try {
      const fam = prod === 'chl' ? 'chl' : 'sst';
      await js(`localStorage.clear();localStorage.setItem('breakline.view','[38.1,-74.3]');localStorage.setItem('breakline.zoom','7.5');localStorage.setItem('breakline.home','"Ocean City Inlet"');localStorage.setItem('breakline.prod','"${prod}"');localStorage.setItem('breakline.src2','${JSON.stringify({ [fam]: src })}');1`);
      await open(); await sleep(3000);
      const t0 = Date.now(); await js(`(()=>{const s=document.getElementById('zone');s.value='${z}';s.dispatchEvent(new Event('change'));return 1})()`);
      let c = null, ms = null, seen = 0;
      while (Date.now() - t0 < 36000) { await sleep(400); c = await app(COVER).catch((e) => ({ err: e.message })); const now = await app(`JSON.stringify([S.prod,S.src.${fam}])`).then(JSON.parse).catch(() => []); c.now = now.join('/'); const at = prod === 'goes' && c.prod === 'sst' ? 'sst' : prod; const pass = /\/(pmday|n21)$/.test(c.now) && c.drawn && c.pct > 3;   /* Dec 31: one satellite pass under cloud is patchy (NOAA-21 off San Diego was 12% clear, all of it drawn), not a missing chart */ if (c.prod === at && (pass || (GOOD[at] || ((x) => x.pct > 20))(c))) { if (++seen > 1) { ms = Date.now() - t0; break; } } else seen = 0; if (/only see the Americas|Clouds have covered|Clouds hid almost all/.test(c.status || '')) { ms = Date.now() - t0; break; } }
      runs.push({ z, prod, src, ms, pct: c?.pct, now: c?.now, status: c?.status }); console.log(z, prod, src, ms === null ? 'NEVER' : `${(ms / 1000).toFixed(1)} s`, `${c?.pct}%`, c?.now, (c?.status || c?.err || '').slice(0, 140));
      await js(`(()=>{const s=document.getElementById('zone');s.value='ma';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(2500);
      const back = await app(`JSON.stringify([S.prod,S.src.${fam}])`).then(JSON.parse); const want = ['fish', 'ana'].includes(prod) ? 'mur' : src;   // v351: picks and Analysis always use the cloud-free map
      if (back[0] !== prod || back[1] !== want) bad(z, `back home from ${z}, ${prod}/${src} became ${back.join('/')}`);
      if (ms === null) bad(z, `arriving with ${prod}/${src}: no chart after 36 s`, c?.status || ''); else if (ms > 8000) bad(z, `arriving with ${prod}/${src}: ${(ms / 1000).toFixed(0)} s`, '', 'slow');
    } catch (e) { bad(z, `arriving with ${prod}/${src}: test stopped`, e.message); await open().catch(() => {}); }
  }
  fs.writeFileSync(path.join(OUT, 'arrive.json'), JSON.stringify({ mode: 'arrive', finished: true, version: rep.version, runs, problems: rep.problems, failed: rep.failed, errors: rep.errors }, null, 1));
  fs.writeFileSync(path.join(OUT, 'arrive.md'), [`### Arrive (v${rep.version}): ${rep.problems.filter((p) => p.level === 'fix').length || 'nothing'} to look at`, 'Opens the app in the mid-Atlantic with each chart left on, jumps to the region, and times the first real chart.', '', ...rep.problems.map((p) => `- [${p.level}] ${p.zone}: ${p.what} ${p.detail}`)].join('\n') + '\n');
  console.log('failed', JSON.stringify(rep.failed), 'errors', JSON.stringify(rep.errors)); ws.close(); chrome.kill(); process.exit(0);
}
// v334: Classic tiles (--reg=fla --hour=ISO): the region framed with the satellite picture under it, then the browser
// spot view: --mode=spot --lat --lon [--z=14] [--png] : centre on a position, ring it, screenshot (phone size with --phone)
if (MODE === 'spot') {
  const r = await app(`(async()=>{map.setView([${arg('lat', '26.1')},${arg('lon', '-80.03')}],${arg('z', '14')},{animate:false});
    L.circleMarker([${arg('lat', '26.1')},${arg('lon', '-80.03')}],{radius:16,color:'#ff2bd6',weight:2,fill:false}).addTo(map);
    await new Promise(r=>setTimeout(r,9000));chart?.draw?.();await new Promise(r=>setTimeout(r,1500));return {z:map.getZoom(),c:map.getCenter()}})()`, 60000);
  console.log(JSON.stringify(r)); await sleep(1500);
  const sh = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(arg('png', 'spot.png'), Buffer.from(sh.result.data, 'base64'));
  ws.close(); chrome.kill(); process.exit(0);
}
if (MODE === 'tiles') {
  await js(`(()=>{const s=document.getElementById('zone');s.value='${arg('zone', 'sefl')}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(8000);
  await js(`(()=>{const b=document.querySelector('.prod[data-prod="goes"]');b&&!b.classList.contains('active')&&b.click();return 1})()`); await sleep(9000);
  const r = await app(`(async()=>{const R=CLASSIC_REGIONS.find(x=>x.id==='${arg('reg', 'fla')}');map.fitBounds([[R.s,R.w],[R.n,R.e]],{animate:false});await new Promise(r=>setTimeout(r,3000));
    if(!S.classic)document.querySelector('.lg-cls').click();await new Promise(r=>setTimeout(r,6000));
    if('${arg('hour', '')}'){S.hour='${arg('hour', '')}';invalidateTimeData();await refresh();await new Promise(r=>setTimeout(r,9000));}
    autoRange(true);renderRaster();drawLegend();await new Promise(r=>setTimeout(r,5000));
    const g=PG();return {reg:S.clsReg,range:S.range.goes,domain:S.domain,times:g.times,img:clsImgLayer?.t||null,clear:g.clearPct,legend:document.getElementById('lgTitle').innerText,status:document.getElementById('status').innerText}})()`, 90000);
  console.log(JSON.stringify(r, null, 1)); await sleep(2500);
  let sh = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(arg('png', 'tiles.png'), Buffer.from(sh.result.data, 'base64'));
  const r2 = await app(`(async()=>{openPicker('${arg('fam', 'goes')}');await new Promise(r=>setTimeout(r,15000));return {n:PK.items.length,sat:document.querySelectorAll('.pk-im.sat').length,scale:document.getElementById('pkScale').innerText}})()`, 60000);
  console.log(JSON.stringify(r2, null, 1));
  sh = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(arg('png', 'tiles.png').replace('.png', '_grid.png'), Buffer.from(sh.result.data, 'base64'));
  ws.close(); chrome.kill(); process.exit(0);
}
// v326: Classic hourly temps (--classic=0|1), Florida east coast like the RipCharts screenshot
if (MODE === 'classic') {
  await js(`(()=>{const s=document.getElementById('zone');s.value='${arg('zone', 'sefl')}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(8000);
  await js(`(()=>{const b=document.querySelector('.prod[data-prod="${arg('prod', 'goes')}"]');b&&!b.classList.contains('active')&&b.click();return 1})()`); await sleep(9000);
  const r = await app(`(async()=>{map.setView([28.6,-80.3],8,{animate:false});await new Promise(r=>setTimeout(r,4000));
    if(${arg('classic', '1')}&&!S.classic)document.querySelector('.lg-cls').click();await new Promise(r=>setTimeout(r,9000));
    if('${arg('hour', '')}'){S.hour='${arg('hour', '')}';invalidateTimeData();refresh();await new Promise(r=>setTimeout(r,12000));}
    if(${arg('tight', '0')}){S.auto=false;S.range[S.prod]='${arg('tight', '0')}'.includes('-')?'${arg('tight', '0')}'.split('-').map(Number):[75,83];renderRaster();drawLegend();}
    const g=PG();let n=0,nan=0;for(const x of g.raw||[]){n++;if(x!==x)nan++;}
    return {classic:S.classic,hasRaw:!!S.data.goes?.raw,pg:!!g.classic,times:g.times,range:S.range.goes,rawNaNpct:n?Math.round(100*nan/n):null,pixel:dataLayer?.getElement()?.className,legend:document.getElementById('lgTitle').innerText}})()`, 60000);
  console.log(JSON.stringify(r, null, 1)); await sleep(1500);
  const sh = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(arg('png', 'classic.png'), Buffer.from(sh.result.data, 'base64'));
  ws.close(); chrome.kill(); process.exit(0);
}
// v325: the corrected next drift on a made-up track (--case=kite|bottom)
// v362: --mode=script --file=steps.mjs: run your own steps in the tester's Chrome (default export gets the helpers)
if (MODE === 'script') {
  try { await (await import(new URL(`file:///${path.resolve(arg('file', '')).replace(/\\/g, '/')}`))).default({ js, app, send, sleep, mouse, OUT, rep, PHONE, png: async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, `${n}.png`), Buffer.from(r.result.data, 'base64')); } }); } catch (e) { console.log('script failed:', e.message); }
  console.log('errors', JSON.stringify(rep.errors), 'failed', JSON.stringify(rep.failed).slice(0, 600)); ws.close(); chrome.kill(); process.exit(0);
}
if (MODE === 'drifttest') {
  const CASE = arg('case', 'kite'), C = CASE === 'kite' ? { zone: 'crs', home: 'Los Sueños', sp: 'sailP', at: [9.30, -84.75] } : { zone: arg('zone', 'sefl'), home: arg('home', 'Palm Beach Inlet'), sp: arg('sp', 'grouper'), at: arg('at', '26.72,-80.01').split(',').map(Number) };
  await js(`(()=>{const s=document.getElementById('zone');s.value='${C.zone}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(8000);
  await app(`(setHome(${JSON.stringify(C.home)},{remember:false}),1)`); await sleep(3000);
  await js(`(()=>{const b=document.querySelector('.prod[data-prod="fish"]');if(b&&!b.classList.contains('active'))b.click();return 1})()`); await sleep(5000);
  await js(`(()=>{const s=document.getElementById('species');s.value='${C.sp}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(10000);
  // a run out at 20 kt, then a 25 minute drift at a made-up 1.1 kt toward 060 (so the correction has something to fix), then running
  const r = await app(`(async()=>{const now=Date.now(),[la0,lo0]=${JSON.stringify(C.at)},P=[];let t=now-60*60e3;
    for(let k=0;k<6;k++){P.push([t,la0-0.05+k*0.008,lo0-0.03+k*0.004,20]);t+=60e3;}
    let la=la0,lo=lo0;const ve=1.1*Math.sin(60*Math.PI/180),vn=1.1*Math.cos(60*Math.PI/180);
    if('${CASE}'==='bottom'){const W=(WRECKS||[]).filter(w=>w[2]==='W').map(w=>[Math.hypot(w[0]-la0,w[1]-lo0),w]).sort((a,b)=>a[0]-b[0])[0][1];
      la=W[0]-0.2*vn/1.1/60;lo=W[1]-0.2*ve/1.1/60/Math.cos(W[0]*Math.PI/180);window.__wreck=W;}
    for(let k=0;k<=25;k++){P.push([t,+la.toFixed(5),+lo.toFixed(5),1.1]);t+=60e3;la+=vn/60/60;lo+=ve/60/60/Math.cos(la*Math.PI/180);}
    for(let k=0;k<3;k++){P.push([t,la+0.01*(k+1),lo,18]);t+=60e3;}
    S.trip={id:'test',pts:P,t0:P[0][0]};map.setView([la0,lo0],12,{animate:false});
    const t1=performance.now();const r=await nextDrift(P,now);if(r.err)return r;drawNextDrift(r);
    return {ms:Math.round(performance.now()-t1),wreck:window.__wreck,nd:r.nd,start:r.pts[0],pick:r.pts.at(-1),mins:r.mins,kt:r.kt,dir:r.dir,html:NEXTD.html.replace(/<[^>]+>/g,' ')}})()`, 60000);
  console.log(JSON.stringify(r, null, 1)); await sleep(2500);
  const sh = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(arg('png', `drift-${CASE}.png`), Buffer.from(sh.result.data, 'base64'));
  ws.close(); chrome.kill(); process.exit(0);
}
// v389: SST projection hindcast (Tyler: "come up with a good process to recursively get better at projecting the future sst
// hourly based on the previous ones"). For each area, take saved hourly temp passes from the last ~2 days, move each forward
// 3-24 h with the forecast currents at several strengths (k), and score it against the pass that really came at that hour:
// ec = how well the edges line up (correlation of the temperature gradient), mae = average miss in °F after the bias, bias =
// how much warmer the real water ran. The scores fold into a running state (newer runs count more), and the app projects with
// the k that has done best for that area and lead, plus the bias. --state=<file> reads/writes it; default is a fresh one.
if (MODE === 'sstproj') {
  const BOXES = { obx: ['east', 33.5, 37.5, -77, -72.5], ne: ['east', 38.5, 41.5, -74.5, -68], sefl: ['fl', 24.8, 29, -80.6, -77.2], gulf: ['east', 26, 30, -90, -84],
    cr: ['cr', 8, 11.5, -87, -84], cabo: ['cabo', 21.5, 24.5, -112, -108.5], haw: ['haw', 18.5, 22.5, -160.5, -154.5], pr: ['pr', 17.5, 19.2, -68, -64.5] };
  const KS = [0, 0.1, 0.25, 0.4, 0.6, 1], LEADS = [3, 6, 9, 12, 15, 18, 21, 24];
  const want = ONLY ? ONLY.split(',') : Object.keys(BOXES), stF = arg('state', ''), raw = [];
  for (const id of want) {
    const [zone, s0, n0, w0, e0] = BOXES[id]; const t0 = Date.now();
    const r = await app(`(async()=>{await preReady;const zone='${zone}',bx={s:${s0},n:${n0},w:${w0},e:${e0}};
      const keys=Object.keys(PRE.items).filter(k=>k.startsWith(zone+'/goes/')&&PRE.items[k].file&&!PRE.items[k].none).map(k=>k.split('/')[2]).sort(), has=new Set(keys);
      const iso=(t)=>new Date(t).toISOString().slice(0,13)+':00:00Z', now=Date.now();
      const bases=keys.filter(k=>/T(00|06|12|18):/.test(k)&&Date.parse(k)<now-3*3600e3).slice(-${+arg('bases', 8)});
      map.fitBounds([[bx.s,bx.w],[bx.n,bx.e]],{animate:false}); const win=windowFor(0.083,300);
      const crop=(g)=>{const cl=(x,n)=>clamp(x,0,n-1),la0=Math.min(g.lat0,g.lat0+(g.ny-1)*g.dlat),dl=Math.abs(g.dlat),fl=g.dlat<0;
        const i0=cl(Math.floor((bx.w-g.lon0)/g.dlon),g.nx),i1=cl(Math.ceil((bx.e-g.lon0)/g.dlon),g.nx),j0=cl(Math.floor((bx.s-la0)/dl),g.ny),j1=cl(Math.ceil((bx.n-la0)/dl),g.ny),nx=i1-i0+1,ny=j1-j0+1,v=new Float32Array(nx*ny);
        for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const jj=fl?g.ny-1-(j0+j):j0+j;v[j*nx+i]=g.v[jj*g.nx+i0+i];}return {nx,ny,dlat:dl,dlon:g.dlon,lat0:la0+j0*dl,lon0:g.lon0+i0*g.dlon,v};};
      const G=async(t)=>crop(await preGrid(PRE.items[zone+'/goes/'+t],SST_C));
      const grad=(g,get)=>{const o=new Float32Array(g.nx*g.ny).fill(NaN);for(let j=1;j<g.ny-1;j++)for(let i=1;i<g.nx-1;i++){const a=get(j,i+1)-get(j,i-1),b=get(j+1,i)-get(j-1,i);o[j*g.nx+i]=Math.hypot(a,b);}return o;};
      const metric=(D,A)=>{const at=(j,i)=>sample(A,D.lat0+j*D.dlat,D.lon0+i*D.dlon),dv=(j,i)=>D.v[j*D.nx+i];let n=0,sb=0;const P=[];
        for(let j=0;j<D.ny;j++)for(let i=0;i<D.nx;i++){const d=dv(j,i),a=at(j,i);if(d===d&&a===a){n++;sb+=a-d;P.push([d,a]);}}
        if(n<120)return null;const bias=sb/n;let m=0;for(const[d,a]of P)m+=Math.abs(a-d-bias);
        const gd=grad(D,dv),ga=grad(D,at);let x=0,y=0,xx=0,yy=0,xy=0,c=0;for(let q=0;q<gd.length;q++){const u=gd[q],w=ga[q];if(u===u&&w===w){c++;x+=u;y+=w;xx+=u*u;yy+=w*w;xy+=u*w;}}
        const ec=c>100?(xy-x*y/c)/Math.sqrt(Math.max(1e-9,(xx-x*x/c)*(yy-y*y/c))):NaN;return {n,bias:+bias.toFixed(3),mae:+(m/n).toFixed(3),ec:+ec.toFixed(4)};};
      const out=[];
      for(const b of bases){let B;try{B=await G(b);}catch(e){continue}
        const tb=Date.parse(b),ft=[0,6,12,18,24].map(h=>iso(tb+h*3600e3));let frames;
        try{frames=await Promise.all(ft.map(t=>Promise.all([loadCmems(CM.uo6,win,t,260),loadCmems(CM.vo6,win,t,260)]).then(([u,v])=>({...u,u:u.v.map(x=>Math.abs(x)<3?x:NaN),vv:v.v.map(x=>Math.abs(x)<3?x:NaN),time:t}))));}catch(e){out.push({b,err:'cur '+e.message});continue}
        for(const L of ${JSON.stringify(LEADS)}){const t=iso(tb+L*3600e3);if(!has.has(t))continue;let A;try{A=await G(t);}catch(e){continue}
          const ks={};for(const k of ${JSON.stringify(KS)}){const m=metric(computeDrift(B,frames,L,k,0,160),A);if(m)ks[k]=m;}
          if(Object.keys(ks).length)out.push({b,L,th:+t.slice(11,13),ks});}
        await new Promise(r=>setTimeout(r,0));}
      return {bases,out};})()`, 900000).catch((e) => ({ err: e.message }));
    console.log(id, 'bases', r.bases?.length, 'rows', r.out?.length, r.err || '', `${Math.round((Date.now() - t0) / 1000)}s`);
    raw.push({ id, ...r });
  }
  // fold into the running state: per area and lead, a running average where each new comparison counts 20% (newer weighs more)
  let st = { v: 1, areas: {} }; if (stF && fs.existsSync(stF)) st = JSON.parse(fs.readFileSync(stF, 'utf8'));
  const seen = (st.seen ||= {});
  for (const a of raw) for (const row of a.out || []) {
    if (!row.ks) continue; const tag = `${a.id}|${row.b}|${row.L}`; if (seen[tag]) continue; seen[tag] = 1;
    const A = (st.areas[a.id] ||= { leads: {}, bias: {} }), Lz = (A.leads[row.L] ||= {});
    for (const [k, m] of Object.entries(row.ks)) { const c = (Lz[k] ||= { ec: m.ec, mae: m.mae, n: 0 }), w = Math.max(0.2, 1 / (c.n + 1)); c.ec += w * (m.ec - c.ec); c.mae += w * (m.mae - c.mae); c.n++; c.ec = +c.ec.toFixed(4); c.mae = +c.mae.toFixed(3); }
    const bk = `${row.L}@${Math.floor(row.th / 3) * 3}`, b0 = row.ks['0.25'] || Object.values(row.ks)[0], bb = (A.bias[bk] ||= { v: b0.bias, n: 0 }), w = Math.max(0.2, 1 / (bb.n + 1)); bb.v = +(bb.v + w * (b0.bias - bb.v)).toFixed(3); bb.n++;
  }
  for (const k of Object.keys(seen)) if (Date.now() - Date.parse(k.split('|')[1]) > 10 * 864e5) delete seen[k];
  // the pick per area and lead: best edge match, unless a smaller k is within 0.005 of it (prefer the gentler push)
  for (const A of Object.values(st.areas)) { A.k = {}; for (const [L, Lz] of Object.entries(A.leads)) { const e = Object.entries(Lz).filter(([, c]) => c.n >= 2); if (!e.length) continue; const top = Math.max(...e.map(([, c]) => c.ec)); A.k[L] = +e.filter(([, c]) => c.ec >= top - 0.005).map(([k]) => +k).sort((x, y) => x - y)[0]; } }
  st.at = new Date().toISOString();
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'sstproj-raw.json'), JSON.stringify(raw)); fs.writeFileSync(path.join(OUT, 'sstproj-state.json'), JSON.stringify(st)); if (stF) fs.writeFileSync(stF, JSON.stringify(st));
  console.log('\n## SST projection hindcast: edge match (ec, higher is better) by current strength k, per area and lead');
  for (const [id, A] of Object.entries(st.areas)) for (const [L, Lz] of Object.entries(A.leads)) console.log(`${id} +${L}h  ${KS.map((k) => `k${k}:${Lz[k] ? Lz[k].ec.toFixed(3) : '  -  '}`).join(' ')}  mae0.25=${Lz['0.25']?.mae ?? '-'}  pick k=${A.k[L] ?? '-'} (n=${Lz['0']?.n || 0})`);
  ws.close(); chrome.kill(); process.exit(0);
}
// v324: shear on vs off, same page, same data (--zones=crs:Los Sueños:sailP,...)
if (MODE === 'shab') {
  const res = [];
  for (const z of arg('zones', 'crs:Los Sueños:sailP').split(',')) {
    const [zone, home, spk] = z.split(':');
    await js(`(()=>{const s=document.getElementById('zone');s.value='${zone}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(8000);
    await app(`(setHome(${JSON.stringify(home)},{remember:false}),1)`); await sleep(3000);
    await js(`(()=>{const b=document.querySelector('.prod[data-prod="fish"]');if(b&&!b.classList.contains('active'))b.click();return 1})()`); await sleep(5000);
    await js(`(()=>{const s=document.getElementById('species');s.value='${spk}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(14000);
    const r = await app(`(()=>{const one=(off)=>{S.noShr=off;FISH_OUT.clear();const t=performance.now();const o=scoreFish('${spk}',true);const ms=Math.round(performance.now()-t);
      return {ms,top:(o?.fishSpots||[]).slice(0,8).map(s=>[s.score,+s.lat.toFixed(2),+s.lon.toFixed(2)])}};
      const a=one(true),b=one(false);S.noShr=false;FISH_OUT.clear();return {off:a,on:b}})()`, 120000);
    res.push({ zone, spk, ...r }); console.log(zone, spk, 'off', r.off.ms + 'ms', JSON.stringify(r.off.top)); console.log(zone, spk, 'on ', r.on.ms + 'ms', JSON.stringify(r.on.top));
  }
  ws.close(); chrome.kill(); process.exit(0);
}
// v323 (Tyler: "tell me ... if there's any kind of correlation between more bites and a condition"): --mode=cond --file=<day>.json
// measures the water at each reported catch on that day's data and writes it into the file as catches[i].cond. The picture is
// left alone. Reports are approximate, so each reading is the spot itself and the strongest temperature break within 3 nm.
async function wxAt(lat, lon, day) {
  const d0 = new Date(Date.parse(day + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
  const u = `https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl&wind_speed_unit=kn&start_date=${d0}&end_date=${day}&timezone=auto`;
  const r = await fetch(u); if (!r.ok) throw new Error(`open-meteo ${r.status}`); const h = (await r.json()).hourly;
  const at = (hh) => h.time.indexOf(`${day}T${String(hh).padStart(2, '0')}:00`), am = [6, 7, 8, 9, 10, 11, 12].map(at).filter((k) => k >= 0);
  if (!am.length) return {};
  let ex = 0, ey = 0, sp = 0, gu = 0;
  for (const k of am) { const s0 = h.wind_speed_10m[k], th = h.wind_direction_10m[k] * Math.PI / 180; sp += s0; ex += s0 * Math.sin(th); ey += s0 * Math.cos(th); gu = Math.max(gu, h.wind_gusts_10m[k] ?? 0); }
  const k9 = at(9), p9 = h.pressure_msl[k9], p0 = h.pressure_msl[k9 - 24];
  return { windKt: +(sp / am.length).toFixed(1), windDir: Math.round((Math.atan2(ex, ey) * 180 / Math.PI + 360) % 360), gustKt: +gu.toFixed(1),
    pressHpa: p9 != null ? +p9.toFixed(1) : null, pressChg: p9 != null && p0 != null ? +(p9 - p0).toFixed(1) : null };
}
if (MODE === 'cond') {
  const F0 = arg('file', ''), C = JSON.parse(fs.readFileSync(F0, 'utf8'));
  await js(`(()=>{const s=document.getElementById('zone');s.value='${C.zone || 'crs'}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(8000);
  await app(`(setHome(${JSON.stringify(C.home || 'Los Sueños')},{remember:false}),1)`); await sleep(3000);
  await js(`(()=>{const b=document.querySelector('.prod[data-prod="fish"]');if(b&&!b.classList.contains('active'))b.click();return 1})()`); await sleep(5000);
  const today = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  if (C.date < today) { await app(`(S.prod='fish',S.hour=null,S.date='${C.date}',invalidateTimeData(),refresh(),1)`); await sleep(15000); }
  await js(`(()=>{const s=document.getElementById('species');s.value='sailP';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(12000);
  // --convonly (Tyler 2026-12-27: "you want either where the current is converging or going away from each other ... Remeasure please"):
  // adds only the current's convergence to each point's existing cond, nothing else touched. div = du/dx + dv/dy (kt per nm) over
  // 0.083 deg (5 nm), the same spacing as shear. conv = -div at the point (+ = water pushing together, - = spreading apart);
  // convMax / divMax = the strongest pushing-together / spreading-apart within 0.05 deg (3 nm), like the break and the edges.
  // --deep (Tyler 2026-12-27 "do all the recommendations"): the water below the surface from Copernicus (temp at 8 depths, 1/12 deg;
  // oxygen at 8 depths, 1/4 deg): depth of the 68/75/79 F water, thermocline strength, how deep the low-oxygen water starts, and
  // the thickness of the warm, oxygenated surface layer; plus the Costa Rica Dome (shallowest 68 F water in the region).
  // --hist: the days before: chlorophyll 1-30 days back, where the water came from over 7 days (and how green that was), how long
  // temp breaks have held (model temp, 3 days), and 3-day temp change. Both Copernicus only (not NOAA); merged into cond.
  // --shape (Tyler 2026-12-27 "stable edge for a few days, bluer water near the drop off, acute angles of current edges, fingers of
  // blue water through green water, warmest subsurface temperatures especially when they come in over the edge"). Copernicus only.
  //  edgeT5/edgeC5 = share of the last 6 days (today + 5) with a temp (0.08+ F/nm) / color (0.012+ log10/nm) edge within 3 nm; *Mean = how strong on average
  //  tBend5/cBend5 = how much the edges within 5 nm turn (0 = one straight edge, 1 = edges meeting at sharp angles / corners)
  //  curCross = how squarely the current runs across the strongest temp edge (1 = straight across, 0 = along it); curCrossKt = that x speed
  //  finger = how much greener the water is on both sides than along the best line through the spot (a tongue of blue in green);
  //  greenFrac6 = share of the 6 nm ring greener than the spot; relChl = spot vs the 3-15 nm median (log10, - = bluer)
  //  dropNm = nm to the nearest steep bottom (30+ fm per nm); blueDrop = bluer-than-around x nearness to the drop
  //  t47/t66/t92 = temp at 47/66/92 m (F); t66rel = vs the 3-15 nm median; t66max5 = warmest 66 m within 5 nm, vs the spot's median ring
  //  upKt = current pushing up the slope (kt, + = toward shallower); warmOver = upKt x t66rel (warm water below riding up over the edge)
  if (arg('shape', false)) {
    const PTS = JSON.stringify(C.catches.map((c) => [c.lat, c.lon]));
    const r = await app(`(async()=>{const iso=(d)=>d.toISOString().slice(0,10),b0=new Date((S.date||iso(new Date(Date.now()-5*3600e3)))+'T12:00:00Z'),dm=(k)=>iso(new Date(b0-k*864e5)),n=(v,d)=>v===v&&v!=null&&isFinite(v)?+v.toFixed(d):null,NM=1/60;
      const W1=windowFor(0.083,360),Wc=windowFor(CM.chl_l4.res,360),Wg=windowFor(CM.ugos.res,300),TS=[],CH=[];
      for(let k=0;k<=5;k++){TS.push(await loadCmems(CM.thetao,W1,dm(k)).catch(()=>null));CH.push(await loadCmems(CM.chl_l4,Wc,dm(k)).catch(()=>null));}
      const TL={};for(const l of [3,4,5]) TL[l]=await loadCmems({...CM.thetao,elev:ZLEV[l].e},W1,dm(0)).catch(()=>null);
      const U=await loadCmems(CM.ugos,Wg,dm(0)).catch(()=>null),V=await loadCmems(CM.vgos,Wg,dm(0)).catch(()=>null);
      const med=(a)=>{a=a.filter(x=>x===x).sort((x,y)=>x-y);return a.length?a[a.length>>1]:NaN;},avg=(a)=>{a=a.filter(x=>x===x);return a.length?a.reduce((x,y)=>x+y,0)/a.length:NaN;};
      const off=(la,lo,dn,de)=>[la+dn*NM,lo+de*NM/Math.cos(la*Math.PI/180)];
      const ring=(la,lo,r,k,f)=>{const o=[];for(let a=0;a<k;a++){const t=2*Math.PI*a/k;const [x,y]=off(la,lo,r*Math.cos(t),r*Math.sin(t));o.push(f(x,y));}return o;};
      const tF=(g)=>(x,y)=>{const v=g?sample(g,x,y):NaN;return v===v?v*1.8+32:NaN;},lcG=(g)=>(x,y)=>{const c=g?sample(g,x,y):NaN;return c>0?Math.log10(c):NaN;};
      const gr=(f,x,y)=>{const a=f(...off(x,y,1,0)),b=f(...off(x,y,-1,0)),c=f(...off(x,y,0,1)),d=f(...off(x,y,0,-1));const gn=(a-b)/2,ge=(c-d)/2;return gn===gn&&ge===ge?[Math.hypot(gn,ge),gn,ge]:null;};
      const near=(f,la,lo,R)=>{const o=[];for(let dn=-R;dn<=R;dn++)for(let de=-R;de<=R;de++){if(dn*dn+de*de>R*R)continue;const [x,y]=off(la,lo,dn,de),g=gr(f,x,y);if(g)o.push([...g,x,y]);}return o;};
      const bend=(pts,th)=>{const m=Math.max(...pts.map(p=>p[0]));if(!(m>=th))return NaN;const s=pts.filter(p=>p[0]>=m*0.5);if(s.length<4)return NaN;let cx=0,sy=0;for(const p of s){const a=2*Math.atan2(p[1],p[2]);cx+=Math.cos(a);sy+=Math.sin(a);}return 1-Math.hypot(cx,sy)/s.length;};
      const fm=(x,y)=>{const d=depthAt(x,y);return d===d&&d<0?-d/1.8288:NaN;},cur=(x,y)=>{const u=U?sample(U,x,y):NaN,v=V?sample(V,x,y):NaN;return u===u&&v===v?[u*1.944,v*1.944]:null;};
      return ${PTS}.map(([la,lo])=>{const o={},T0=tF(TS[0]),C0=lcG(CH[0]);
        const eT=TS.map(g=>{const p=near(tF(g),la,lo,3);return p.length?Math.max(...p.map(q=>q[0])):NaN;}),eC=CH.map(g=>{const p=near(lcG(g),la,lo,3);return p.length?Math.max(...p.map(q=>q[0])):NaN;});
        const okT=eT.filter(v=>v===v),okC=eC.filter(v=>v===v);o.edgeT5=okT.length?n(okT.filter(v=>v>0.08).length/okT.length,2):null;o.edgeC5=okC.length?n(okC.filter(v=>v>0.012).length/okC.length,2):null;o.edgeT5Mean=n(avg(eT),3);o.edgeC5Mean=n(avg(eC),4);
        const pT=near(T0,la,lo,5),pC=near(C0,la,lo,5);o.tBend5=n(bend(pT,0.06),2);o.cBend5=n(bend(pC,0.008),2);
        const p3=near(T0,la,lo,3).sort((a,b)=>b[0]-a[0])[0];if(p3&&p3[0]>0){const c=cur(p3[3],p3[4]);if(c){const sp=Math.hypot(c[0],c[1]),cs=sp?Math.abs(c[1]*p3[1]+c[0]*p3[2])/(sp*p3[0]):NaN;o.curCross=n(cs,2);o.curCrossKt=n(cs*sp,2);}}
        const c0=C0(la,lo),cr=[];for(const r of [3,6,9,12,15])cr.push(...ring(la,lo,r,16,C0));o.relChl=n(c0-med(cr),3);
        let fb=NaN;for(let a=0;a<4;a++){const t=a*Math.PI/4,al=[],ac=[];for(const d of [-6,-3,3,6]){al.push(C0(...off(la,lo,d*Math.cos(t),d*Math.sin(t))));ac.push(C0(...off(la,lo,-d*Math.sin(t),d*Math.cos(t))));}const v=avg(ac)-Math.max(avg(al),c0);if(v===v&&!(fb>=v))fb=v;}o.finger=n(fb,3);
        const r6=ring(la,lo,6,16,C0).filter(v=>v===v);o.greenFrac6=r6.length&&c0===c0?n(r6.filter(v=>v>c0+0.1).length/r6.length,2):null;
        let dn=NaN;for(let r=0;r<=15&&dn!==dn;r+=0.5)for(const [x,y] of r?ring(la,lo,r,24,(x,y)=>[x,y]):[[la,lo]]){const g=gr(fm,x,y);if(g&&g[0]>=30){dn=r;break;}}o.dropNm=dn===dn?dn:(fm(la,lo)===fm(la,lo)?20:null);
        o.blueDrop=o.relChl!=null&&o.dropNm!=null?n(-o.relChl*Math.exp(-o.dropNm/3),3):null;
        const T66=tF(TL[4]);o.t47=n(tF(TL[3])(la,lo),2);o.t66=n(T66(la,lo),2);o.t92=n(tF(TL[5])(la,lo),2);const tr=[];for(const r of [3,6,9,12,15])tr.push(...ring(la,lo,r,16,T66));const tm=med(tr);o.t66rel=n(T66(la,lo)-tm,2);
        let mx=NaN;for(const r of [0,1.5,3,4.5])for(const v of r?ring(la,lo,r,12,T66):[T66(la,lo)])if(v===v&&!(mx>=v))mx=v;o.t66max5=n(mx-tm,2);
        const bg=gr(fm,la,lo),c=cur(la,lo);if(bg&&bg[0]>0&&c){o.upKt=n(-(c[1]*bg[1]+c[0]*bg[2])/bg[0],3);if(o.t66rel!=null)o.warmOver=n(o.upKt*o.t66rel,3);}
        o.shape=1;return o;});})()`, 900000);
    C.catches.forEach((c, i) => { c.cond = { ...(c.cond || {}), ...r[i] }; }); fs.writeFileSync(F0, JSON.stringify(C, null, 1));
    console.log(JSON.stringify(r.slice(0, 2))); ws.close(); chrome.kill(); process.exit(0);
  }
  if (arg('deep', false) || arg('hist', false)) {
    const DEEP = !!arg('deep', false), PTS = JSON.stringify(C.catches.map((c) => [c.lat, c.lon]));
    const code = DEEP ? `(async()=>{const day=S.date||null,Z=ZLEV,dep=[0.5,15.81,29.445,47.374,65.807,92.326,155.851,318.127],n=(v,d)=>v===v&&v!=null&&isFinite(v)?+v.toFixed(d):null;
      const W1=windowFor(0.083,360),W4=windowFor(0.25,300),T=[],O=[];
      for(let l=0;l<Z.length;l++){T.push(await loadCmems(l?{...CM.thetao,elev:Z[l].e}:CM.thetao,W1,day).catch(()=>null));O.push(await loadCmems(l?{...CM.o2,elev:Z[l].e}:CM.o2,W4,day).catch(()=>null));}
      if(T.filter(Boolean).length<6) throw new Error('deep temps missing');
      const pr=(gs,la,lo)=>gs.map(g=>g?sample(g,la,lo):NaN);
      const iso=(p,th)=>{if(!(p[0]===p[0]))return NaN;if(p[0]<th)return 0;for(let i=1;i<p.length;i++){if(!(p[i]===p[i]))return NaN;if(p[i]<th)return dep[i-1]+(dep[i]-dep[i-1])*(p[i-1]-th)/(p[i-1]-p[i]);}return 330;};
      const d20at=(la,lo)=>iso(pr(T,la,lo),20);
      let dmin=Infinity,dml=null,all=[];for(let la=6;la<=13;la+=0.25)for(let lo=-94;lo<=-82;lo+=0.25){const v=d20at(la,lo);if(v===v){all.push(v);if(v<dmin){dmin=v;dml=[la,lo];}}}
      all.sort((a,b)=>a-b);const dmed=all.length?all[all.length>>1]:NaN;
      return ${PTS}.map(([la,lo])=>{const t=pr(T,la,lo),ox=pr(O,la,lo),o={};
        o.d20=n(iso(t,20),1);o.d24=n(iso(t,24),1);o.d26=n(iso(t,26),1);
        let ts=NaN,tz=NaN;for(let i=1;i<t.length;i++){const g=(t[i-1]-t[i])/(dep[i]-dep[i-1]);if(g===g&&!(ts>=g)){ts=g;tz=(dep[i]+dep[i-1])/2;}}o.tcStr=n(ts,3);o.tcDepth=n(tz,1);o.dT50=n(t[0]-t[3],2);
        o.o2_15=n(ox[1],1);o.o2_47=n(ox[3],1);o.o2_92=n(ox[5],1);o.do150=n(iso(ox,150),1);o.do100=n(iso(ox,100),1);o.do50=n(iso(ox,50),1);
        o.hab=n(Math.min(iso(t,24),iso(ox,100)),1);
        let gr=NaN;const c0=o.d20;if(c0!=null)for(const r of [0,2.5,5])for(let a=0;a<(r?8:1);a++){const x=la+r/60*Math.cos(a*Math.PI/4),y=lo+r/60*Math.sin(a*Math.PI/4)/Math.cos(la*Math.PI/180),dd=0.083;
          const g=Math.hypot(d20at(x+dd,y)-d20at(x-dd,y),d20at(x,y+dd)-d20at(x,y-dd))/(2*dd*60);if(g===g&&!(gr>=g))gr=g;}o.d20Grad5=n(gr,2);
        o.domeInt=n(dmed-dmin,1);o.domeNm=dml?n(Math.hypot((la-dml[0])*60,(lo-dml[1])*60*Math.cos(la*Math.PI/180)),0):null;o.deep=1;return o;});})()`
    : `(async()=>{const iso=(d)=>d.toISOString().slice(0,10),b0=new Date((S.date||iso(new Date(Date.now()-5*3600e3)))+'T12:00:00Z'),dm=(k)=>iso(new Date(b0-k*864e5)),n=(v,d)=>v===v&&v!=null&&isFinite(v)?+v.toFixed(d):null;
      const Wc=windowFor(CM.chl_l4.res,360),Wg=windowFor(CM.ugos.res,300),W1=windowFor(0.083,360),chl={},U=[],V=[],TS=[];
      for(const k of [0,1,2,3,4,5,6,7,10,14,21,30]) chl[k]=await loadCmems(CM.chl_l4,Wc,dm(k)).catch(()=>null);
      for(let k=0;k<=7;k++){U.push(await loadCmems(CM.ugos,Wg,dm(k)).catch(()=>null));V.push(await loadCmems(CM.vgos,Wg,dm(k)).catch(()=>null));}
      for(let k=0;k<=3;k++) TS.push(await loadCmems(CM.thetao,W1,dm(k)).catch(()=>null));
      const lc=(k,la,lo)=>{const g=chl[k];if(!g)return NaN;const c=sample(g,la,lo);return c>0?Math.log10(c):NaN;},avg=(a)=>{a=a.filter(x=>x===x);return a.length?a.reduce((x,y)=>x+y,0)/a.length:NaN;};
      const grad=(g,la,lo)=>{if(!g)return NaN;let b=NaN;for(const r of [0,1.5,3])for(let a=0;a<(r?8:1);a++){const x=la+r/60*Math.cos(a*Math.PI/4),y=lo+r/60*Math.sin(a*Math.PI/4)/Math.cos(la*Math.PI/180),dd=0.083;
        const v=Math.hypot(sample(g,x+dd,y)-sample(g,x-dd,y),sample(g,x,y+dd)-sample(g,x,y-dd))*1.8/(2*dd*60);if(v===v&&!(b>=v))b=v;}return b;};
      return ${PTS}.map(([la,lo])=>{const o={},l0=lc(0,la,lo);
        o.chlM3=n(avg([1,2,3].map(k=>lc(k,la,lo))),3);o.chlM7=n(avg([1,2,3,4,5,6,7].map(k=>lc(k,la,lo))),3);o.chlM14=n(avg([1,2,3,4,5,6,7,10,14].map(k=>lc(k,la,lo))),3);o.chlM30=n(avg([1,2,3,4,5,6,7,10,14,21,30].map(k=>lc(k,la,lo))),3);o.chlChg7=n(l0-o.chlM7,3);
        let x=la,y=lo,up=[],cv=0,cn=0,ok=true;for(let k=0;k<7&&ok;k++){for(let s=0;s<4;s++){const u=U[k]&&sample(U[k],x,y),v=V[k]&&sample(V[k],x,y);if(!(u===u&&v===v)){ok=false;break;}
          const dd=0.125,du=(sample(U[k],x,y+dd)-sample(U[k],x,y-dd))/(2*dd*111e3*Math.cos(x*Math.PI/180)),dv=(sample(V[k],x+dd,y)-sample(V[k],x-dd,y))/(2*dd*111e3);if(du===du&&dv===dv){cv+=-(du+dv)*86400;cn++;}
          x-=v*21600/111e3;y-=u*21600/(111e3*Math.cos(x*Math.PI/180));}if(ok)up.push(lc(k+1,x,y));}
        const uu=up.filter(z=>z===z);o.upChl7=n(avg(uu),3);o.upChlMax7=n(uu.length?Math.max(...uu):NaN,3);o.upNm7=n(Math.hypot((x-la)*60,(y-lo)*60*Math.cos(la*Math.PI/180)),1);o.convHist7=n(cn?cv/cn*7:NaN,4);
        const gs=TS.map(g=>grad(g,la,lo));o.frontNow=n(gs[0],3);o.frontPersist=n(gs.filter(v=>v>0.05).length/Math.max(1,gs.filter(v=>v===v).length),2);o.frontMean3=n(avg(gs),3);o.frontTrend=n(gs[0]-gs[3],3);
        o.sstChg3=TS[0]&&TS[3]?n((sample(TS[0],la,lo)-sample(TS[3],la,lo))*1.8,2):null;o.hist=1;return o;});})()`;
    const r = await app(code, 900000);
    C.catches.forEach((c, i) => { c.cond = { ...(c.cond || {}), ...r[i] }; }); fs.writeFileSync(F0, JSON.stringify(C, null, 1));
    console.log(JSON.stringify(r.slice(0, 2))); ws.close(); chrome.kill(); process.exit(0);
  }
  // --extra (Tyler 2026-12-27 "do all the recommendations", from ChatGPT's list): eddy spin / stretch, bottom shape, contour
  // distances, and how a spot's temp and color compare with the water around it. Merged into the existing cond like --convonly.
  if (arg('extra', false)) {
    const ex = await app(`(()=>{const n=(v,d)=>v===v&&v!=null&&isFinite(v)?+v.toFixed(d):null, D=S.data, g=S.fishT||D.sst, NM=1/60;
      const med=(a)=>{a=a.filter((x)=>x===x).sort((x,y)=>x-y);return a.length?a[a.length>>1]:NaN;}, avg=(a)=>{a=a.filter((x)=>x===x);return a.length?a.reduce((x,y)=>x+y,0)/a.length:NaN;};
      const ring=(la,lo,rNm,k,f)=>{const o=[];for(let a=0;a<k;a++){const t=2*Math.PI*a/k;o.push(f(la+rNm*NM*Math.cos(t),lo+rNm*NM*Math.sin(t)/Math.cos(la*Math.PI/180)));}return o;};
      const fm=(x,y)=>{const d=depthAt(x,y);return d===d&&d<0?-d/1.8288:NaN;}, lc=(x,y)=>{if(!D.chl)return NaN;const c=sample(D.chl,x,y);return c>0?Math.log10(c):NaN;};
      const q=(x,y)=>{const c=curAt(x,y);return c?[c[0]*1.944,c[1]*1.944]:null;};
      const kin=(x,y)=>{const dd=0.083,a1=q(x-dd,y),a2=q(x+dd,y),b1=q(x,y-dd),b2=q(x,y+dd);if(!a1||!a2||!b1||!b2)return null;const k=2*dd*60,cs=Math.cos(x*Math.PI/180);
        const ux=(b2[0]-b1[0])/(k*cs),uy=(a2[0]-a1[0])/k,vx=(b2[1]-b1[1])/(k*cs),vy=(a2[1]-a1[1])/k,z=vx-uy,st=Math.hypot(ux-vy,vx+uy);return [z,st,st*st-z*z];};
      return ${JSON.stringify(C.catches.map((c) => [c.lat, c.lon]))}.map(([la,lo])=>{
        const o={}, k0=kin(la,lo); if(k0){o.vort=n(k0[0],4);o.strain=n(k0[1],4);o.okubo=n(k0[2],5);}
        let vmax=NaN; for(const r of [1.5,3,4.5]) for(const v of ring(la,lo,r,8,kin)) if(v&&!(vmax>=Math.abs(v[0]))) vmax=Math.abs(v[0]); o.vortMax5=n(vmax,4);
        if(D.ssh){let e=NaN;for(const r of [0,2.5,5]) for(const [x,y] of r?ring(la,lo,r,8,(x,y)=>[x,y]):[[la,lo]]){const dd=0.083,a=Math.hypot(sample(D.ssh,x+dd,y)-sample(D.ssh,x-dd,y),sample(D.ssh,x,y+dd)-sample(D.ssh,x,y-dd))/(2*dd*60);if(a===a&&!(e>=a))e=a;} o.sshGrad5=n(e,3);}
        const d0=fm(la,lo); let slope=NaN, lo5=d0, hi5=d0;
        for(const r of [0,1,2,3,4,5]) for(const [x,y] of r?ring(la,lo,r,12,(x,y)=>[x,y]):[[la,lo]]){const dd=NM,gx=(fm(x,y+dd/Math.cos(x*Math.PI/180))-fm(x,y-dd/Math.cos(x*Math.PI/180)))/2,gy=(fm(x+dd,y)-fm(x-dd,y))/2,s0=Math.hypot(gx,gy);if(s0===s0&&!(slope>=s0))slope=s0;const z=fm(x,y);if(z===z){if(!(lo5<=z))lo5=z;if(!(hi5>=z))hi5=z;}}
        o.slope5=n(slope,1); o.drange5=n(hi5-lo5,0);
        const r5=avg(ring(la,lo,5,16,fm)), r15=avg(ring(la,lo,15,24,fm)); o.bpi5=n(r5-d0,0); o.bpi15=n(r15-d0,0);   // + = the bottom here sits higher than around it
        for(const T of [100,200,500,1000]){let best=NaN; if(d0===d0){const up=d0>T; for(let r=0.5;r<=20&&best!==best;r+=0.5) for(const z of ring(la,lo,r,24,fm)) if(z===z&&(z>T)!==up){best=r;break;}} o['dist'+T]=best===best?best:(d0===d0?25:null);}
        const t0=sample(g,la,lo), c0=lc(la,lo), tr=[], cr=[]; for(const r of [3,6,9,12,15]){tr.push(...ring(la,lo,r,16,(x,y)=>sample(g,x,y)));cr.push(...ring(la,lo,r,16,lc));}
        o.relT15=n(t0-med(tr),2); o.relChl15=n(c0-med(cr),3); o.relT3=n(t0-avg(ring(la,lo,3,16,(x,y)=>sample(g,x,y))),2);
        let cm=NaN; for(const r of [2,4,6,8,10]) for(const v of ring(la,lo,r,16,lc)) if(v===v&&!(cm>=v)) cm=v; o.chlMax10=n(cm,3); o.chlContrast10=n(cm-c0,3);
        o.extra=1; return o;});})()`, 120000);
    C.catches.forEach((c, i) => { c.cond = { ...(c.cond || {}), ...ex[i] }; }); fs.writeFileSync(F0, JSON.stringify(C, null, 1));
    console.log(JSON.stringify(ex.slice(0, 2))); ws.close(); chrome.kill(); process.exit(0);
  }
  if (arg('convonly', false)) {
    const cv = await app(`(()=>{const n=(v,d)=>v===v&&v!=null?+v.toFixed(d):null;
      return ${JSON.stringify(C.catches.map((c) => [c.lat, c.lon]))}.map(([la,lo])=>{
        const q=(x,y)=>{const c=curAt(x,y);return c?[c[0]*1.944,c[1]*1.944]:null;};
        const dv=(x,y)=>{const dd=0.083,a1=q(x-dd,y),a2=q(x+dd,y),b1=q(x,y-dd),b2=q(x,y+dd);if(!a1||!a2||!b1||!b2)return NaN;const k=2*dd*60;return (b2[0]-b1[0])/(k*Math.cos(x*Math.PI/180))+(a2[1]-a1[1])/k;};
        let cmx=NaN,dmx=NaN;for(let r=0;r<=0.05;r+=0.01)for(let a=0;a<(r?8:1);a++){const v=dv(la+r*Math.sin(a*Math.PI/4),lo+r*Math.cos(a*Math.PI/4));if(v===v){if(!(cmx>=-v))cmx=-v;if(!(dmx>=v))dmx=v;}}
        const d0=dv(la,lo);return {conv:n(-d0,4),convMax:n(cmx,4),divMax:n(dmx,4)};});})()`, 60000);
    C.catches.forEach((c, i) => { c.cond = { ...(c.cond || {}), ...cv[i] }; }); fs.writeFileSync(F0, JSON.stringify(C, null, 1));
    console.log(JSON.stringify(cv)); ws.close(); chrome.kill(); process.exit(0);
  }
  const out = await app(`(()=>{const g=S.fishT||S.data.sst, n=(v,d)=>v===v&&v!=null?+v.toFixed(d):null;
    return ${JSON.stringify(C.catches.map((c) => [c.lat, c.lon]))}.map(([la,lo])=>{
      let br=0; for(let r=0.01;r<=0.05;r+=0.01) for(let a=0;a<8;a++){const x=la+r*Math.sin(a*Math.PI/4),y=lo+r*Math.cos(a*Math.PI/4);
        for(const [dx,dy] of [[0.02,0],[0,0.02]]){const t1=sample(g,x-dx,y-dy),t2=sample(g,x+dx,y+dy); if(t1===t1&&t2===t2) br=Math.max(br,Math.abs(t2-t1)/(Math.hypot(dx,dy*Math.cos(la*Math.PI/180))*2*60));}}
      const cu=curAt(la,lo), d=depthAt(la,lo);
      return {score:n(sample(S.data.fish,la,lo),0), temp:n(tempNear(la,lo),1), breakF:n(br,2), chl:S.data.chl?n(sample(S.data.chl,la,lo),2):null,
        depthFm:d===d?Math.round(Math.abs(d)/1.8288):null, curKt:cu?n(Math.hypot(cu[0],cu[1])*1.944,2):null, curDir:cu?Math.round((Math.atan2(cu[0],cu[1])*180/Math.PI+360)%360):null, ssh:S.data.ssh?n(sample(S.data.ssh,la,lo),2):null,
        ...(()=>{const D=S.data,mx=(gr,f)=>{if(!gr)return null;let b=NaN;for(let r=0;r<=0.05;r+=0.01)for(let a=0;a<(r?8:1);a++){const v=f(la+r*Math.sin(a*Math.PI/4),lo+r*Math.cos(a*Math.PI/4));if(v===v&&!(b>=v))b=v;}return b===b?b:null;};
          const edge=(gr,dd)=>mx(gr,(x,y)=>{const a1=sample(gr,x-dd,y),a2=sample(gr,x+dd,y),b1=sample(gr,x,y-dd),b2=sample(gr,x,y+dd);return Math.hypot((a2-a1),(b2-b1))/(2*dd*60);});
          let sh=null;{const q=(x,y)=>{const c=curAt(x,y);return c?[c[0]*1.944,c[1]*1.944]:null;};sh=mx(1,(x,y)=>{const dd=0.083,a1=q(x-dd,y),a2=q(x+dd,y),b1=q(x,y-dd),b2=q(x,y+dd);if(!a1||!a2||!b1||!b2)return NaN;const k=2*dd*60;
            return Math.hypot((a2[0]-a1[0])/k,(b2[0]-b1[0])/k,(a2[1]-a1[1])/k,(b2[1]-b1[1])/k);});}
          return {plk:D.fx_plk?n(sample(D.fx_plk,la,lo),2):null, plkEdge:D.fx_plk?n(edge(D.fx_plk,0.25),3):null, sal:D.fx_sal?n(sample(D.fx_sal,la,lo),2):null, salEdge:D.fx_sal?n(edge(D.fx_sal,0.083),3):null,
            o2:D.fx_ox?n(sample(D.fx_ox,la,lo),2):null, mldFt:D.fx_mld?Math.round(sample(D.fx_mld,la,lo))||null:null, front:D.fx_frt?n(mx(D.fx_frt,(x,y)=>sample(D.fx_frt,x,y)),2):null, shear:sh==null?null:n(sh,3)};})()};})})()`, 60000);
  // v343 (Tyler: "add the wind, barometric pressure, wind direction, current direction"): the morning's weather at each catch
  // (6 AM-noon local, Open-Meteo's archived model hours): mean wind and its direction (from), top gust, pressure at 9 AM and its
  // change over the 24 h before. curDir (above) is where the current is flowing to.
  // --nowx: water only (the morning trained-model grid: weather is the same everywhere that day and the model leaves it out)
  if (!arg('nowx', false)) for (const [i, c] of C.catches.entries()) { try { Object.assign(out[i], await wxAt(c.lat, c.lon, C.date)); } catch (e) { console.warn('weather', c.label, e.message); } }
  C.catches.forEach((c, i) => { c.cond = out[i]; }); fs.writeFileSync(F0, JSON.stringify(C, null, 1));
  console.log(JSON.stringify(out)); ws.close(); chrome.kill(); process.exit(0);
}
// v322 (Tyler: "I want to do this daily ... the 1am picks then later that day we get the results ... I don't want 2 days on
// the same picture"): --mode=forecast saves the day's picks (qa/compare/<date>.json) and a picture of them on that night's
// water (<date>-am.png, with where the map sat so catches can be drawn on it later: uat/compare_catches.py)
if (MODE === 'forecast') {
  const HOME = arg('home', 'Los Sueños'), ZONE = arg('zone', 'crs'), RUN = +arg('run', 60), DIR = arg('dir', 'qa/compare');
  const PORTS2 = arg('ports', 'Los Sueños|Quepos (Pez Vela)').split('|');
  const day = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  await js(`(()=>{const s=document.getElementById('zone');s.value='${ZONE}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(8000);
  await app(`(setHome(${JSON.stringify(HOME)},{remember:false}),1)`); await sleep(4000);
  await js(`(()=>{const b=document.querySelector('.prod[data-prod="fish"]');if(b&&!b.classList.contains('active'))b.click();return 1})()`); await sleep(5000);
  // --asof=YYYY-MM-DD rebuilds a past day's picks from that day's daily water (the hourly satellite is only kept ~5 days)
  // --water=YYYY-MM-DD (with --asof): the water that was out by 4 AM that morning (the day before), so a hindcast never sees the day itself
  const WDAY = arg('water', '') || arg('asof', '');
  if (WDAY) { await app(`(S.prod='fish',S.hour=null,S.date='${WDAY}',invalidateTimeData(),refresh(),1)`); await sleep(15000); }
  await js(`(()=>{const s=document.getElementById('species');s.value='sailP';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(12000);
  if (DIRECT) { await directQuiet(); await js(`(()=>{const s=document.getElementById('species');s.value='blueP';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(4000); await directQuiet();
    await js(`(()=>{const s=document.getElementById('species');s.value='sailP';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(6000); await directQuiet(); }
  // --hg=<file> (hindcast): the hourly water a 4 AM run had that morning (qa/hindcast/goes_fill.py), newest clear pixel over 24 h
  if (arg('hg', '')) { const G = JSON.parse(fs.readFileSync(arg('hg', ''), 'utf8'));
    await app(`(()=>{const G=${JSON.stringify(G)};const v=Float32Array.from(G.v,(x)=>x==null?NaN:x);
      S.data.goes={lat0:G.lat0,dlat:G.dlat,lon0:G.lon0,dlon:G.dlon,nx:G.nx,ny:G.ny,v,raw:v,times:G.times,clearPct:G.clearPct,anyPct:G.anyPct,win:{s:G.lat0+(G.ny-1)*G.dlat,n:G.lat0,w:G.lon0,e:G.lon0+(G.nx-1)*G.dlon,pre:true,stride:1}};
      window.__HG=1;FISH_OUT.clear();return 1})()`, 60000); }
  const F = await app(`(()=>{DEPBY={};S.maxRun=${RUN};const P=${JSON.stringify(PORTS2)}.map(n=>PORTS.find(p=>p[0]===n)).filter(Boolean);
    const one=(k,n)=>(scoreFish(k,true)?.fishSpots||[]).slice(0,n).map((s,i)=>({fish:k==='sailP'?'Sailfish':'Blue marlin',n:i+1,score:s.score,lat:+s.lat.toFixed(4),lon:+s.lon.toFixed(4),fm:Math.round(s.d?.fm||0),
      from:P.map(p=>{const[d,b]=rangeBearing([p[1],p[2]],[s.lat,s.lon]);return [p[0],Math.round(d),Math.round(b)]})}));
    const o={sail:one('sailP',8),blue:one('blueP',3)};buildFish();
    return {water:S.data.goes?.times?.slice(-1)[0]||S.data.sst?.date||'',ports:P.map(p=>p.slice(0,3)),picks:[...o.sail,...o.blue]}})()`, 120000);
  const pre = `${DIR}/${arg('asof', '') || arg('date', day)}`;
  // --keep: picks already saved for that day (made at 4 AM ET; 1 AM before Dec 15) are kept; only the picture is redrawn
  const old = arg('keep', false) && fs.existsSync(`${pre}.json`) ? JSON.parse(fs.readFileSync(`${pre}.json`, 'utf8')) : null;
  if (old) { F.picks = old.picks.map((p) => ({ ...p, n: p.n })); }
  const C = { date: arg('asof', '') || arg('date', day), made: old?.made || (arg('hg', '') ? `4 AM hindcast (rebuilt ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}) on the hourly satellite to 2 AM ET, daily map elsewhere` : arg('water', '') ? `4 AM hindcast (rebuilt ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}) on the day before's water` : arg('asof', '') ? `Rebuilt ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} from that day's water` : '') || `${new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET forecast`, home: HOME, run: RUN, zone: ZONE, water: F.water, ports: F.ports, picks: F.picks, catches: old?.catches || [], extent: arg('extent', '8.75,-85.1,9.75,-84.0').split(',').map(Number) };
  const draw = (C) => { const g = L.layerGroup().addTo(map), all = [];
    try { setFishCollapsed(true); } catch (e) {}
    Object.defineProperty(S, 'fishSpots', { get: () => [], set: () => {}, configurable: true });   // only the saved tags on the picture
    const st = document.createElement('style'); st.textContent = `#fishPanel,#pickBar,.pn-pin,.pn-ring,.pn-hit{display:none!important}
      .cmp{transform:translate(-50%,-50%);white-space:nowrap;font:700 12px system-ui;border-radius:12px;padding:2px 7px;box-shadow:0 1px 4px #0008}
      .cmp.p{background:#fff;color:#0b3d5c;border:2px solid #0b3d5c}.cmp.b{background:#1f4fd1;color:#fff;border:2px solid #fff;transform:translate(-50%,40%)}.cmp.h{background:#222;color:#fff}
      .cmpL{position:absolute;z-index:2000;left:0;right:0;bottom:0;background:#fffffff5;color:#111;font:13px/1.4 system-ui;padding:8px 14px 10px;box-shadow:0 -2px 8px #0006}
      .cmpL b{font-size:15px}.cmpL .ks{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin-top:5px}.cmpL .k{display:flex;gap:8px;align-items:center}.cmpL .sw{flex:0 0 84px;text-align:center}
      .cmpL em{font-style:normal;display:inline-block}.cmpL .dot{width:16px;height:16px;border-radius:8px;background:#e8272f;border:3px solid #fff;box-shadow:0 0 0 1px #999}
      .cmpL .grad{width:78px;height:12px;border-radius:3px;background:linear-gradient(90deg,#1a1030,#7b2a8c,#e8603c,#fbd35a)}
      .leaflet-bottom,.lg,#legend,#hint,.hint-move{display:none!important}`; document.head.appendChild(st);
    const tag = (ll, html, cls) => { all.push(ll); L.marker(ll, { interactive: false, icon: L.divIcon({ className: '', html: `<div class="cmp ${cls}">${html}</div>`, iconSize: null }) }).addTo(g); };
    const at = {}; for (const p of C.picks) (at[p.lat + ',' + p.lon] ||= []).push(p);
    for (const L0 of Object.values(at)) tag([L0[0].lat, L0[0].lon], L0.map((p) => `${p.fish === 'Sailfish' ? 'S' : 'B'}${p.n} · ${p.score}`).join(' &nbsp;'), L0[0].fish === 'Sailfish' ? 'p' : 'b');
    for (const [n, la, lo] of C.ports) tag([la, lo], n, 'h');
    const B = L.latLngBounds(all); if (C.extent) B.extend(L.latLngBounds([C.extent[0], C.extent[1]], [C.extent[2], C.extent[3]]));   // where the boats run, so the day's catches land on the picture
    map.fitBounds(B.pad(0.06), { animate: false, paddingTopLeft: [20, 70], paddingBottomRight: [60, 175] });   // clear of the key at the bottom
    const M = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], dd = new Date(C.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const d = document.createElement('div'); d.className = 'cmpL';
    const water = /T/.test(C.water) ? new Date(C.water).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric' }) + ' ET satellite' : new Date(C.water.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' daily satellite';
    const row = (sw, t) => `<div class="k"><span class="sw">${sw}</span><span>${t}</span></div>`;
    d.innerHTML = `<b>${dd} ${M[+C.date.slice(5, 7)]} ${+C.date.slice(8)}: where Breakline said to go, and what was caught</b>`
      + `<div class="ks">${row('<em class="cmp p" style="transform:none">S1 · 96</em>', `Sailfish pick, #1 = best, with its score out of 100. ${C.made}, from ${C.home}, ${C.run} nm run, no depth limit.`)}`
      + row('<em class="cmp b" style="transform:none">B1 · 87</em>', 'Blue marlin pick from the same forecast.')
      + row('<em class="dot"></em>', 'A reported catch or bite that day, with the count. A red line is a boat\'s run with bites along it.')
      + row('<em class="grad"></em>', `Shading: the sailfish score of the water (${water}). Bright yellow is the best water, purple is fair, dark is poor.`)
      + row('<em class="cmp h" style="transform:none">Quepos</em>', 'Home ports. Thin lines are depth contours in fathoms (1 fm = 6 ft); small gold diamonds are named spots and FADs.')
      + `</div>`;
    document.body.appendChild(d); return 1; };
  await app(`(${draw.toString()})(${JSON.stringify(C)})`); await sleep(7000);
  C.view = await app(`(()=>{const b=map.getBounds(),r=map.getContainer().getBoundingClientRect();return {n:b.getNorth(),s:b.getSouth(),w:b.getWest(),e:b.getEast(),x:r.left,y:r.top,w_px:r.width,h_px:r.height}})()`);
  const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${pre}-am.png`, Buffer.from(r.result.data, 'base64'));
  fs.writeFileSync(`${pre}.json`, JSON.stringify(C, null, 1)); console.log('saved', `${pre}.json`, `${pre}-am.png`, C.picks.length, 'picks', 'noaa', rep.noaa, 'cached', rep.cached || 0);
  ws.close(); chrome.kill(); process.exit(0);
}
// v322 (Tyler: "show me where you thought the fishing should be and then overlay the bites on the map"): --mode=compare
// --file=qa/compare/<date>.json draws the saved picks and the reported catches on the chart and saves a picture
if (MODE === 'compare') {
  const C = JSON.parse(fs.readFileSync(arg('file', ''), 'utf8'));
  await js(`(()=>{const s=document.getElementById('zone');s.value='${C.zone}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(9000);
  await js(`(()=>{const b=document.querySelector('.prod[data-prod="fish"]');if(b&&!b.classList.contains('active'))b.click();return 1})()`); await sleep(6000);
  await js(`(()=>{const s=document.getElementById('species');s.value='${C.species}';s.dispatchEvent(new Event('change'));return 1})()`); await sleep(9000);
  const draw = (C) => { const g = L.layerGroup().addTo(map), all = [];
    // only the saved picks: the app's own live picks, its panel and the spot bar come off the picture
    try { setFishCollapsed(true); } catch (e) {} try { chart.draw(); } catch (e) {}
    map.eachLayer((l) => { if (l instanceof L.Marker && l.options.icon?.options?.html && /hs|hot|pick/i.test(l.options.icon.options.className + l.options.icon.options.html)) map.removeLayer(l); });
    const tag = (ll, html, cls) => { all.push(ll); L.marker(ll, { interactive: false, icon: L.divIcon({ className: '', html: `<div class="cmp ${cls}">${html}</div>`, iconSize: null }) }).addTo(g); };
    const st = document.createElement('style'); st.textContent = `.cmp{transform:translate(-50%,-50%);white-space:nowrap;font:700 12px system-ui;border-radius:12px;padding:2px 7px;box-shadow:0 1px 4px #0008}
      .cmp.p{background:#fff;color:#0b3d5c;border:2px solid #0b3d5c}.cmp.b{background:#1f4fd1;color:#fff;border:2px solid #fff}
      .cmp.c{background:#e8272f;color:#fff;border:2px solid #fff;font-size:13px}.cmp.e{background:#ffd23f;color:#222;border:2px solid #222;font-weight:600}
      .cmp.h{background:#222;color:#fff}.cmp.side{transform:translate(12px,4px)}#fishPanel,#pickBar,.pn{display:none!important}.cmpL{position:absolute;z-index:2000;left:12px;top:12px;background:#fffffff2;color:#111;font:13px/1.45 system-ui;padding:10px 12px;border-radius:8px;max-width:330px;box-shadow:0 2px 8px #0006}
      .cmpL b{font-size:15px}.cmpL i{display:inline-block;width:12px;height:12px;border-radius:6px;margin-right:6px;vertical-align:-1px}`; document.head.appendChild(st);
    const at = {}; for (const p of C.picks) (at[p.lat + ',' + p.lon] ||= []).push(p);   // same spot for two fish: one tag
    for (const L0 of Object.values(at)) tag([L0[0].lat, L0[0].lon], L0.map((p) => `${p.fish === 'Sailfish' ? 'S' : 'B'}${p.n} · ${p.score}`).join(' &nbsp;'), L0[0].fish === 'Sailfish' ? 'p' : 'b');
    // catches: a dot on the exact spot, the words beside it, so they never sit on a pick
    const dot = (ll, txt, cls) => { all.push(ll); L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: cls === 'c' ? '#e8272f' : '#ffd23f', fillOpacity: 1, interactive: false }).addTo(g);
      L.marker(ll, { interactive: false, icon: L.divIcon({ className: '', html: `<div class="cmp ${cls} side">${txt}</div>`, iconSize: null }) }).addTo(g); };
    for (const c of C.earlier || []) dot([c.lat, c.lon], `${c.date}: ${c.label}`, 'e');
    for (const c of C.catches) dot([c.lat, c.lon], c.label, 'c');
    for (const [n, la, lo] of C.ports) tag([la, lo], n, 'h');
    map.fitBounds(L.latLngBounds(all).pad(0.12), { animate: false });
    const d = document.createElement('div'); d.className = 'cmpL';
    const M = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], day = `${M[+C.date.slice(5, 7)]} ${+C.date.slice(8)}`;
    d.innerHTML = `<b>${C.title}</b><br><i style="background:#fff;border:2px solid #0b3d5c"></i>${C.made || 'Forecast'}: sailfish picks (S, score)<br><i style="background:#1f4fd1"></i>Same forecast: blue marlin picks (B)<br><i style="background:#e8272f"></i>Reported ${day} catches${C.catches.length ? '' : ' (none sent yet)'}<br><i style="background:#ffd23f;border:1px solid #222"></i>Earlier days' catches<br><span style="font-weight:700;color:#b8860b">&#9670;</span> Numbered diamonds: the app's own picks now, on the newest water${S.home ? ` (from ${S.home})` : ''}<br><small>Shading: the sailfish score for that newest water.</small>`;
    document.body.appendChild(d); return all.length; };
  await app(`(${draw.toString()})(${JSON.stringify(C)})`); await sleep(6000);
  const out = arg('png', C.date + '-compare.png'), r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(out, Buffer.from(r.result.data, 'base64')); console.log('saved', out);
  ws.close(); chrome.kill(); process.exit(0);
}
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
    if (MODE === 'inshore') o.inshore = await inshore(z);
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
