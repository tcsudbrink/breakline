// Screen-record the app with a visible mouse cursor, for YouTube Shorts / Reels.
// node record.mjs <plan.json>
// plan: { url, out:"short.mp4", w:432, h:768, scale:2.5, storage:{k:v}, steps:[...] }
// Targets: {sel:"css"} | {ll:[lat,lon]} | {pick:0} (nth where-to-fish pick) | [x,y] (CSS px)
// Steps:
//   {wait:ms}                       keep recording
//   {js:"..."}                      run in page
//   {caption:"text"|null}           caption bar at the top (null hides it)
//   {move:target, ms?:700}          glide the cursor
//   {click:target, ms?:700}         glide + real click + ripple (off-screen rail buttons are scrolled in first)
//   {drag:{from:target,to:target}, ms?:1200}   press, move, release (pans the map)
//   {wheel:target, dy:-300}         mouse-wheel (map zoom); dx scrolls sideways
// Output is 1080x1920 H.264 at 30 fps.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const dir = path.dirname(path.resolve(process.argv[2]));
const W = plan.w || 432, H = plan.h || 768, SC = plan.scale || 2.5;
const FFMPEG = plan.ffmpeg || path.join(process.env.LOCALAPPDATA || '', 'Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe');
const PORT = 9333 + Math.floor(Math.random() * 500);
const prof = path.join(os.tmpdir(), 'bl-rec-' + PORT);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', '--disable-extensions', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
for (let i = 0; i < 50; i++) {
  try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch (e) { /* not up */ }
  await sleep(200);
}
await new Promise((r) => ws.addEventListener('open', r));
const frames = [];
let frameDir = path.join(dir, 'frames'); fs.rmSync(frameDir, { recursive: true, force: true }); fs.mkdirSync(frameDir);
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
  if (d.method === 'Page.screencastFrame') {
    const f = path.join(frameDir, String(frames.length).padStart(5, '0') + '.jpg');
    fs.writeFileSync(f, Buffer.from(d.params.data, 'base64'));
    frames.push({ f, t: d.params.metadata.timestamp });
    ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } }));
  }
});
const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) console.log('JS error:', JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };

await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*/api/usage*', '*googletagmanager*', '*google-analytics*'] });
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SC, mobile: true });
await send('Page.enable');

// storage on the origin, then the app
await send('Page.navigate', { url: new URL(plan.url).origin + '/robots.txt' }); await sleep(800);
await evalJs(`localStorage.clear(); ${Object.entries(plan.storage || {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('')} 1`);
await send('Page.navigate', { url: plan.url });
await sleep(plan.settle || 6000);

// cursor, click ripple, caption bar
const CURSOR = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24"><path d="M3 2 L3 19 L7.6 14.8 L10.6 21.6 L13.6 20.3 L10.6 13.6 L16.8 13.6 Z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
await evalJs(`(() => {
  const g = document.getElementById('gate'); if (g) g.hidden = true; document.body.classList.remove('gated');
  const st = document.createElement('style');
  st.textContent = '#__cur{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transition:transform 700ms cubic-bezier(.45,.05,.25,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))}'
    + '#__rip{position:fixed;z-index:2147483646;pointer-events:none;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid #ffd400;background:rgba(255,212,0,.28);opacity:0;transform:scale(.3)}'
    + '#__rip.go{animation:__rp 520ms ease-out}@keyframes __rp{0%{opacity:1;transform:scale(.3)}100%{opacity:0;transform:scale(1.5)}}'
    + '#__cap{position:fixed;left:12px;right:12px;top:118px;z-index:2147483645;pointer-events:none;background:rgba(5,15,30,.88);color:#fff;font:800 21px/1.25 system-ui,Segoe UI,sans-serif;text-align:center;padding:12px 14px;border-radius:14px;border:2px solid #ffd400;opacity:0;transition:opacity 250ms}'
    + '#__cap.on{opacity:1}';
  document.head.appendChild(st);
  const c = document.createElement('div'); c.id = '__cur'; c.innerHTML = ${JSON.stringify(CURSOR)};
  c.style.transform = 'translate(${Math.round(W * 0.62)}px,${Math.round(H * 0.6)}px)';
  const r = document.createElement('div'); r.id = '__rip';
  const k = document.createElement('div'); k.id = '__cap';
  document.documentElement.append(c, r, k);
  return 1; })()`);

let cur = [Math.round(W * 0.62), Math.round(H * 0.6)];
async function point(t) {
  if (Array.isArray(t)) return t;
  if (t.sel) {
    // clipped by a scrolling strip (the phone's layer rail)? hover the strip, then scroll it into view
    const p = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(t.sel)}); if (!e) return null;
      const r = e.getBoundingClientRect(); let box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, sc = null;
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const cs = getComputedStyle(a); if (/(auto|scroll|hidden)/.test(cs.overflowX + cs.overflowY)) { sc = a; box = a.getBoundingClientRect(); break; } }
      if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) {
        window.__scrollTo = () => e.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
        return { scroll: [box.left + (box.right - box.left) / 2, box.top + (box.bottom - box.top) / 2] }; }
      return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    if (p && p.scroll) { await glide(p.scroll, 500); await evalJs('__scrollTo(), 1'); await sleep(800); return point(t); }
    if (!p) throw new Error('no element ' + t.sel);
    return p;
  }
  let ll = t.ll;
  if (t.pick !== undefined) { const ps = await evalJs('window.__picks ? __picks() : []'); const q = ps[t.pick]; if (!q) throw new Error('no pick ' + t.pick); ll = [q.lat, q.lon]; }
  if (ll) {
    // under a panel or off-screen? pan the map (animated) so the spot sits in the clear upper part of the screen
    const q = await evalJs(`(() => { const m = __map.getContainer(), p = __map.latLngToContainerPoint([${ll[0]}, ${ll[1]}]), b = m.getBoundingClientRect(), x = b.x + p.x, y = b.y + p.y;
      const hit = x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y), clear = hit && m.contains(hit) && y > 200;
      if (!clear) { __map.panBy([x - innerWidth / 2, y - innerHeight * 0.36], { duration: 0.8 }); return 'pan'; }
      return [x, y]; })()`);
    if (q === 'pan') { await sleep(1100); return evalJs(`(() => { const p = __map.latLngToContainerPoint([${ll[0]}, ${ll[1]}]), b = __map.getContainer().getBoundingClientRect(); return [b.x + p.x, b.y + p.y]; })()`); }
    return q;
  }
  throw new Error('bad target ' + JSON.stringify(t));
}
const placeCursor = (x, y, ms) => evalJs(`(() => { const c = document.getElementById('__cur'); c.style.transitionDuration = '${ms}ms'; c.style.transform = 'translate(${x - 4}px,${y - 3}px)'; return 1; })()`);
async function glide(to, ms = 700) {
  await placeCursor(to[0], to[1], ms);
  const n = Math.max(1, Math.round(ms / 50)), [x0, y0] = cur;
  for (let i = 1; i <= n; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (to[0] - x0) * i / n, y: y0 + (to[1] - y0) * i / n }); await sleep(ms / n); }
  cur = to;
}

await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: Math.round(W * SC), maxHeight: Math.round(H * SC), everyNthFrame: 1 });
await sleep(300);
// keep frames coming even when nothing moves: a 1px invisible ticker
await evalJs(`(() => { const t = document.createElement('div'); t.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;z-index:2147483647;pointer-events:none;background:#000;opacity:.01'; document.documentElement.append(t); let k = 0; (function f() { t.style.opacity = (k++ % 2) ? '.01' : '.02'; requestAnimationFrame(f); })(); return 1; })()`);
const t0 = Date.now();

for (const st of plan.steps) {
  if (st.wait) await sleep(st.wait);
  if (st.js) await evalJs(st.js);
  if ('caption' in st) await evalJs(`(() => { const k = document.getElementById('__cap'); ${st.caption ? `k.textContent = ${JSON.stringify(st.caption)}; k.classList.add('on');` : "k.classList.remove('on');"} return 1; })()`);
  if (st.move) await glide(await point(st.move), st.ms || 700);
  if (st.click) {
    const p = await point(st.click);
    await glide(p, st.ms || 700); await sleep(120);
    await evalJs(`(() => { const r = document.getElementById('__rip'); r.style.left = '${p[0]}px'; r.style.top = '${p[1]}px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); return 1; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 }); await sleep(60); }
  }
  if (st.drag) {
    const a = await point(st.drag.from), b = await point(st.drag.to), ms = st.ms || 1200;
    await glide(a, 600); await sleep(100);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a[0], y: a[1], button: 'left', clickCount: 1 });
    const n = Math.round(ms / 33);
    for (let i = 1; i <= n; i++) {
      const e = 0.5 - Math.cos(Math.PI * i / n) / 2, x = a[0] + (b[0] - a[0]) * e, y = a[1] + (b[1] - a[1]) * e;
      await placeCursor(x, y, 0);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
      await sleep(33);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b[0], y: b[1], button: 'left', clickCount: 1 });
    cur = b;
  }
  if (st.wheel) {
    const p = await point(st.wheel); await glide(p, st.ms || 600);
    const steps = 6;
    for (let i = 0; i < steps; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p[0], y: p[1], deltaX: (st.dx || 0) / steps, deltaY: (st.dy || 0) / steps }); await sleep(90); }
  }
  if (st.log) console.log(st.log, Math.round((Date.now() - t0) / 100) / 10 + 's');
}
await sleep(400);
await send('Page.stopScreencast');
await sleep(300);
ws.close(); chrome.kill();

// frames -> mp4 (each frame held until the next one arrived)
const list = [];
for (let i = 0; i < frames.length; i++) {
  const d = i + 1 < frames.length ? frames[i + 1].t - frames[i].t : 0.5;
  list.push(`file '${frames[i].f.replace(/\\/g, '/')}'`, `duration ${Math.max(0.001, d).toFixed(4)}`);
}
list.push(`file '${frames[frames.length - 1].f.replace(/\\/g, '/')}'`);
fs.writeFileSync(path.join(frameDir, 'list.txt'), list.join('\n'));
const out = path.resolve(dir, plan.out || 'short.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(frameDir, 'list.txt'),
  '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest', '-c:a', 'aac', '-b:a', '64k',
  '-vf', 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', out], { stdio: 'inherit' });
console.log(`frames ${frames.length}, ${(frames.length ? frames[frames.length - 1].t - frames[0].t : 0).toFixed(1)} s -> ${out}`);
await sleep(300);
try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ }
if (!plan.keepFrames) fs.rmSync(frameDir, { recursive: true, force: true });
process.exit(0);
