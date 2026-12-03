// Tiny Chrome DevTools driver for store screenshots.
// node cdp.mjs <plan.json>   plan: { w, h, scale, mobile, url, storage:{k:v}, shots:[{ name, steps:[...] }] }
// steps: {js:"...", save?:"key"} | {wait:ms} | {tap:[x,y]} | {shot:"file.png"}   (saved js values -> results.json)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = path.dirname(path.resolve(process.argv[2]));
const PORT = 9333 + Math.floor(Math.random() * 500);
const prof = path.join(out, 'prof-' + PORT);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', '--disable-extensions', `--window-size=${plan.w},${plan.h}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
for (let i = 0; i < 50; i++) {
  try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch (e) { /* not up */ }
  await sleep(200);
}
await new Promise((r) => ws.addEventListener('open', r));
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) console.log('JS error:', JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };

await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*/api/usage*', '*googletagmanager*', '*google-analytics*'] });
await send('Emulation.setDeviceMetricsOverride', { width: plan.w, height: plan.h, deviceScaleFactor: plan.scale, mobile: !!plan.mobile });
if (plan.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.enable');
// optional phone emulation: { throttle: { cpu: 4, down: 1.25e6, up: 4e5, rtt: 60 } }  (bytes/s, ms)
if (plan.throttle) {
  await send('Emulation.setCPUThrottlingRate', { rate: plan.throttle.cpu || 1 });
  await send('Network.emulateNetworkConditions', { offline: false, latency: plan.throttle.rtt || 0, downloadThroughput: plan.throttle.down || -1, uploadThroughput: plan.throttle.up || -1 });
}
const results = {};
for (const s of plan.shots) {
  // fresh origin storage each shot
  await send('Page.navigate', { url: new URL(plan.url).origin + '/robots.txt' }); await sleep(800);
  await evalJs(`localStorage.clear(); ${Object.entries({ ...plan.storage, ...(s.storage || {}) }).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('')} 1`);
  await send('Page.navigate', { url: s.url || plan.url });
  for (const st of s.steps) {
    if (st.wait) await sleep(st.wait);
    if (st.js) { const v = await evalJs(st.js); if (st.save) results[st.save] = v; else if (v !== undefined && v !== null && v !== 1) console.log(s.name, '->', typeof v === 'string' ? v.slice(0, 400) : JSON.stringify(v).slice(0, 400)); }
    if (st.tap) {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: st.tap[0], y: st.tap[1], button: 'left', clickCount: 1 });
    }
    if (st.shot) {
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(out, st.shot), Buffer.from(r.result.data, 'base64')); console.log('saved', st.shot);
    }
  }
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
ws.close(); chrome.kill();
await sleep(500);
try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ }
process.exit(0);
