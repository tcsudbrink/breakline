// v343 (Tyler: "I want that to look against the outlook scores to compare bites per boat vs. outlook score"):
// node uat/outlook_day.mjs qa/compare/<date>.json  ->  writes J.outlook = { "<port>": { fishing, label, why, water, baro } }
// The Outlook's FISHING score for that day, rebuilt the way the app had it at 4 AM ET that morning, for each port in the
// file: the same water reader (api/_fishwater.js) over the 24 saved hourly charts before 4 AM ET (from the archive
// branch), the barometer at 7 AM local and its 24 h trend (Open-Meteo's archived model hours; the app uses NOAA GFS),
// and the moon. Same outlook.js scoring the app and the emails use. No tide: Costa Rica has no NOAA tide station.
import fs from 'node:fs';
import '../outlook.js';
const O = globalThis.BLOutlook;
const F = process.argv[2], J = JSON.parse(fs.readFileSync(F, 'utf8'));
const LIVE = 'https://tcsudbrink.github.io/breakline/live/', ARCH = 'https://raw.githubusercontent.com/tcsudbrink/breakline/archive/goes/';
// Tyler 2026-12-14: "do this as of 4am" (was 1 AM ET): the newest hourly chart at 4 AM ET that morning (3 AM in Costa Rica)
const AT = +(process.argv.find((x) => x.startsWith('--at='))?.slice(5) ?? 4);
const etOff = 12 - +new Date(`${J.date}T12:00:00Z`).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false });
const day = J.date, cut = new Date(Date.parse(`${day}T00:00:00Z`) + (AT + etOff) * 3600e3).toISOString().slice(0, 13) + ':00:00Z';
const addD = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// the live manifest's zones and encodings, with the goes hours swapped for the archived ones that were newest at 4 AM ET
const live = await (await fetch(`${LIVE}manifest.json?t=${Date.now()}`)).json();
// (the archive is written at the end of each UTC day, so today's early hours still come from the live copy)
const items = Object.fromEntries(Object.entries(live.items).filter(([k, e]) => !k.includes('/goes/') || (e.file && k.split('/goes/')[1] <= cut)));
for (const d of [addD(day, -2), addD(day, -1), day]) {
  const r = await fetch(`${ARCH}${d}/index.json`); if (!r.ok) continue;
  for (const [k, e] of Object.entries((await r.json()).items)) if (k.includes('/goes/') && e.file && k.split('/goes/')[1] <= cut) items[k] = { ...e, file: `ARCH:${d}/${e.file}` };
}
const man = { ...live, items };
const raw = globalThis.fetch;
globalThis.fetch = (u, ...a) => {
  const s = String(u);
  if (s.startsWith(`${LIVE}manifest.json`)) return Promise.resolve(new Response(JSON.stringify(man), { headers: { 'content-type': 'application/json' } }));
  if (s.startsWith(`${LIVE}ARCH:`)) return raw(ARCH + s.slice(LIVE.length + 5), ...a);
  return raw(u, ...a);
};
const { fishWater } = await import('../api/_fishwater.js');

const out = {};
for (const [name, la, lo] of J.ports || [[J.home, null, null]]) {
  const w = await fishWater({ port: name, sp: 'sailP', run: J.run || 60 });
  const water = w && !w.none ? w : null;
  const om = `https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&hourly=pressure_msl&start_date=${addD(day, -2)}&end_date=${day}&timezone=GMT`;
  const h = (await (await raw(om)).json()).hourly, pres = { hours: h.time.map((t) => Date.parse(t + ':00Z')), p: h.pressure_msl };
  const [f] = O.fishScores([{ ymd: day }], { water, pres, turns: [], tz: 'America/Costa_Rica', lon: lo, run: water?.run || J.run || 60, spLabel: water?.label });
  out[name] = { fishing: f.score, label: f.label, why: f.why, water: water ? (water.onBreak ? `on a break, ${water.onBreak.nm2} sq nm, ${water.onBreak.dist} nm` : water.window ? `in the window, ${water.window.nm2} sq nm, ${water.window.dist} nm` : 'none in range') : null,
    baro: f.baro, newestHour: Object.keys(items).filter((k) => k.startsWith('cr/goes/')).sort().pop()?.split('/')[2] || null };
  console.log(day, name, JSON.stringify(out[name]));
}
J.outlook = out; fs.writeFileSync(F, JSON.stringify(J, null, 1));
