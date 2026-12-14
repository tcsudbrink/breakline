// "Your water showed up" (Tyler 2026-12-04): on day 3-4 of the free trial, check the water inside the person's run
// from their home port for their species (temp in its best window, on a temp break, 20+ fathoms) and, if it's there,
// email them where it is with a link straight to that spot on the chart. Once per person, only when there IS water to
// show, 8 AM-8 PM their time. Run from api/trial-followup.js (the 10-minute Action), because Vercel Hobby caps us at
// 12 functions. Who's due: public.trial_water_due() (supabase/schema.sql v51).
// Species windows and port positions are read from the live app.js, so they always match the app's own picks.
import { sbAdmin, sendEmail } from './_lib.js';
import { matchAlert } from './check-alerts.js';
import { PORT_LON } from './_ports.js';
import '../outlook.js';

const SITE = 'https://www.breaklinefishing.com', LIVE = 'https://tcsudbrink.github.io/breakline/live/';
const FROM = 'Tyler at Breakline <info@breaklinefishing.com>';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let APPDATA = null;
export async function appData() {
  if (APPDATA) return APPDATA;
  const src = await (await fetch(`${SITE}/app.js?t=${Date.now()}`)).text();
  const ports = {}, species = {};
  // v204: names in double quotes too (Port O'Connor, Governor's Harbour, St. George's) were left out
  for (const m of src.matchAll(/\[(['"])(.+?)\1, (-?\d+\.\d+), (-?\d+\.\d+)\]/g)) ports[m[2]] ??= [+m[3], +m[4]];
  const block = src.slice(src.indexOf('const SPECIES = {'), src.indexOf('const REGION_OK'));
  for (const m of block.matchAll(/^\s{2}(\w+): \{ label: '([^']+)',(.*)$/gm)) {
    const t = m[3].match(/\bt: \[(\d+), (\d+), (\d+), (\d+)\]/); if (!t) continue;
    species[m[1]] = { label: m[2], best: [+t[2], +t[3]], hard: [+t[1], +t[4]], inshore: /inshore: true/.test(m[3]), bottom: /bottom: true/.test(m[3]) };
    const tp = m[3].match(/\btp: \[(\d+), (\d+), (\d+), (\d+)\]/);   // v203: Eastern Pacific window (yellowfin, wahoo)
    if (tp) species[m[1]].pac = { best: [+tp[2], +tp[3]], hard: [+tp[1], +tp[4]] };
  }
  APPDATA = { ports, species };
  return APPDATA;
}

// v203: the tropical Eastern Pacific (Mexico's Pacific side to Panama), as app.js oceanAt draws it; there a species with
// a tp window in app.js uses it (yellowfin and wahoo feed in 84-88°F water off Costa Rica)
export function isPac(lat, lon) {
  if (lat > 28.5 && lon < -115.3) return false;   // California
  return lon < -98 && lon > -150 || (lat < 16.2 && lon < -90.5) || (lat < 13.5 && lon < -87.5) || (lat < 11.2 && lon < -84.2)
    || (lat < 9.6 && lon < -82.8) || (lat < 9.05 && lon < -77.5) || (lat < 7.5 && lon < -60 && lon > -150);
}
export const spAt = (s, lat, lon) => (s?.pac && isPac(lat, lon) ? { ...s, ...s.pac } : s);

export function localHour(u, now = new Date()) {
  const lon = Number.isFinite(u.lon) ? u.lon : PORT_LON[u.port] ?? -76;
  return ((now.getUTCHours() + Math.round(lon / 15)) % 24 + 24) % 24;
}

// pick the species: theirs if it's an offshore surface fish, else yellowfin (mahi down south)
function speciesFor(u, sp, lat, lon) {
  if (u.force && sp[u.force]) return [u.force, sp[u.force]];       // v340: the trial-ended flow sends Florida ports sailfish
  const s = sp[u.species], O = globalThis.BLOutlook;
  if (s && !s.inshore && !s.bottom && !O.offSeason(u.species, lat, lon)) return [u.species, s];
  const k = O.standIn(lat < 30 ? 'mahi' : 'yellowfin', lat, lon).key;      // v208: never email about a fish that isn't around
  return [k, sp[k]];
}

export async function findWater(u) {
  const { ports, species } = await appData();
  const port = u.port && ports[u.port] ? u.port : null; if (!port) return { skip: 'no home port' };
  const [lat, lon] = ports[port], [key, sp0] = speciesFor(u, species, lat, lon), sp = spAt(sp0, lat, lon), run = Math.max(20, Math.min(150, +u.max_run || 60));
  const man = await (await fetch(`${LIVE}manifest.json?t=${Date.now()}`)).json();
  const base = { port, portLat: lat, portLon: lon, run, tempSrc: 'hourly', depth: { on: true, lo: 20, hi: null }, temp: { on: true, lo: sp.best[0], hi: sp.best[1] } };
  // best: in the species' window AND on a temp break; else just the window
  let r = await matchAlert(man, { ...base, front: { on: true, mode: 'on' } }), onBreak = true;
  if (!(r.match?.nm2 >= 5)) { r = await matchAlert(man, { ...base, front: { on: false, mode: 'on' } }); onBreak = false; }
  if (!(r.match?.nm2 >= 5)) return { skip: 'no water today', species: key };
  return { port, run, key, sp, onBreak, m: r.match };
}

// Founding member month (Tyler 2026-12-07): every trial runs through Dec 31 (midnight ET), or 5 days, whichever is later.
// Same rule as public.trial_ends_at() in supabase/schema.sql.
const FOUNDING_END = Date.parse('2027-01-01T05:00:00Z');
function message(u, w) {
  const first = (u.first_name || '').trim(), hi = first ? `Hi ${first},` : 'Hi,', nm = w.sp.label.toLowerCase();
  const link = `${SITE}/app?at=${w.m.lat},${w.m.lon}`, left = Math.max(1, Math.ceil((Math.max(Date.parse(u.created_at) + 5 * 86400e3, FOUNDING_END) - Date.now()) / 86400e3));
  const subject = `${w.sp.label} water is inside your run from ${w.port}`;
  const paras = [
    `Breakline just checked the water off ${w.port} for you. There is ${w.m.nm2.toLocaleString()} square nautical miles of ${w.sp.best[0]}-${w.sp.best[1]}°F water, the ${nm} sweet spot,${w.onBreak ? ' sitting on temp breaks' : ''} in 20+ fathoms inside your ${w.run} mile run.`,
    `The biggest patch is ${w.m.dist} miles at ${w.m.brg}° from ${w.port} (${w.m.lat.toFixed(3)}, ${w.m.lon.toFixed(3)}). Tap below to open the chart right on it, then tap "Where to fish" for the ranked spots and the reasons for each.`,
    `Your free trial has ${left} day${left === 1 ? '' : 's'} left. If you want to keep it, it's $100 a year, and you can subscribe from the app any time.`,
    'Questions or ideas? Just hit reply, it comes straight to me.',
  ];
  const text = [hi, '', ...paras.flatMap((p) => [p, '']), `Open the chart: ${link}`, '', 'Best,', 'Tyler', 'Breakline', '', `Data: ${w.m.asof}. Not for navigation.`].join('\n');
  const p = 'margin:0 0 14px;';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:560px">
<p style="${p}">${esc(hi)}</p>
<p style="${p}">${esc(paras[0])}</p>
<p style="${p}">${esc(paras[1])}</p>
<p style="margin:0 0 18px"><a href="${link}" style="display:inline-block;background:#35c2ff;color:#04121d;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:8px">Show me the water</a></p>
<p style="${p}">${esc(paras[2])}</p>
<p style="${p}">${esc(paras[3])}</p>
<p style="margin:0 0 18px">Best,<br>Tyler<br>Breakline</p>
<p style="margin:0;font-size:12px;color:#777">Data: ${esc(w.m.asof)}. Not for navigation.</p>
</div>`;
  return { subject, text, html };
}

// sample to our own inbox: Oregon Inlet, yellowfin (or whatever the water allows)
export async function trialWaterPreview(port = 'Oregon Inlet', species = 'yellowfin') {
  const u = { first_name: 'Jake', port, species, max_run: 60, created_at: new Date(Date.now() - 3 * 86400e3).toISOString() };
  const w = await findWater(u);
  if (w.skip) return { preview: 'nothing to send', ...w };
  const { subject, text, html } = message(u, w);
  await sendEmail({ to: ['info@breaklinefishing.com'], subject: `[Preview] ${subject}`, html, text, from: FROM, reply_to: 'info@breaklinefishing.com' });
  return { preview: 'sent to info@breaklinefishing.com', species: w.key, nm2: w.m.nm2, dist: w.m.dist, onBreak: w.onBreak };
}

export async function runTrialWater() {
  const due = (await sbAdmin('rpc/trial_water_due', { method: 'POST', body: '{}' })) || [];
  const sent = [], none = [], held = [], failed = [];
  for (const u of due.slice(0, 3)) {                 // each check reads charts; a few per run is plenty
    if (!u.email) continue;
    const h = localHour(u);
    if (h < 8 || h >= 20) { held.push(u.id); continue; }
    try {
      const w = await findWater(u);
      if (w.skip) {                                    // no water now: look again in 2 hours, until day 4 ends
        await sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ trial_water_tried: new Date().toISOString() }) });
        none.push(u.id); continue;
      }
      const claimed = await sbAdmin(`profiles?id=eq.${u.id}&trial_water_at=is.null`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ trial_water_at: new Date().toISOString() }),
      });
      if (!claimed?.length) continue;
      const { subject, text, html } = message(u, w);
      await sendEmail({ to: [u.email], subject, html, text, from: FROM, reply_to: 'info@breaklinefishing.com' });
      sent.push(u.id);
    } catch (e) {
      console.error('trial-water', u.id, String(e).slice(0, 200));
      await sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ trial_water_at: null }) }).catch(() => {});
      failed.push(u.id);
    }
  }
  return { due: due.length, sent: sent.length, noWater: none.length, held: held.length, failed: failed.length };
}
