// Outlook emails (run from api/trial-followup.js?job=outlook every 10 minutes by Supabase pg_cron; Vercel's
// 12-function cap is why it rides along there):
//   - good-day alert: about 5 PM the user's time, when one of the next 3 days scores at or above their bar
//   - daily report: about 6 PM (today's fishing + tomorrow), off unless they turn it on
//   - weekly report: Sunday about 6 PM (the week's fishing + the week ahead)
//   - monthly report: the 1st about 8 AM (last month)        - quarterly: Jan/Apr/Jul/Oct 1st about 8 AM (last quarter)
// Each one is saved in user_reports (unique per user, kind and period, so nothing goes twice, and the app can show it
// again). Scoring is outlook.js, the same file the app uses. Settings come from profiles.settings: home, tz, limits,
// notify {good, min, daily, weekly, monthly, quarterly}.
import crypto from 'node:crypto';
import { env, sbAdmin, sendEmail } from './_lib.js';
import { pushTo } from './_push.js';
import { moonCounts, moonFor } from './_moon.js';
import '../outlook.js';
import { fishWater, spLabel } from './_fishwater.js';
import { wrappedFor, wrappedHtml } from './_wrapped.js';

const O = globalThis.BLOutlook;
const SITE = 'https://www.breaklinefishing.com';
const APP = `${SITE}/app`;
const FROM = 'Breakline <alerts@breaklinefishing.com>';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NOTIFY_DEFAULT = { good: true, min: 62, daily: false, weekly: true, monthly: true, quarterly: true, wrapped: true };

let PORTS = null, INLETS = null;
async function ports() {
  if (PORTS) return PORTS;
  // the port list lives in app.js; read it from the site so there is one copy
  const src = await (await fetch(`${SITE}/app.js`)).text();
  const a = src.indexOf('const PORTS = ['), b = src.indexOf('\n];', a);
  PORTS = [...src.slice(a, b).matchAll(/\[(['"])(.+?)\1, (-?[\d.]+), (-?[\d.]+)\]/g)].map((m) => [m[2], +m[3], +m[4]]);
  return PORTS;
}
async function inlets() { return INLETS || (INLETS = await (await fetch(`${SITE}/data/inlets.json`)).json()); }

// one-click unsubscribe links: /api/trial-followup?job=unsub&u=<id>&w=<good|reports|all|lapse>&k=<hmac>
// lapse = the trial-ended emails (api/_lapse.js): stops that flow only
const sign = (u, w) => crypto.createHmac('sha256', env.SUPABASE_SECRET_KEY || 'x').update(`${u}|${w}`).digest('hex').slice(0, 24);
export const unsubUrl = (u, w) => `${SITE}/api/trial-followup?job=unsub&u=${u}&w=${w}&k=${sign(u, w)}`;
export async function unsubscribe(qs) {
  const u = qs.get('u'), w = qs.get('w'), k = qs.get('k');
  if (!u || !/^[0-9a-f-]{36}$/.test(u) || !['good', 'reports', 'all', 'lapse'].includes(w) || k !== sign(u, w)) return { ok: false };
  if (w === 'lapse') { await sbAdmin(`profiles?id=eq.${u}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ lapse_step: 99 }) }); return { ok: true, w }; }
  const rows = await sbAdmin(`profiles?id=eq.${u}&select=settings`);
  const st = rows?.[0]?.settings || {}, n = { ...NOTIFY_DEFAULT, ...(st.notify || {}) };
  if (w === 'good' || w === 'all') n.good = false;
  if (w === 'reports' || w === 'all') Object.assign(n, { daily: false, weekly: false, monthly: false, quarterly: false, wrapped: false });
  await sbAdmin(`profiles?id=eq.${u}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ settings: { ...st, notify: n }, updated_at: new Date().toISOString() }) });
  return { ok: true, w };
}
export const unsubPage = (r) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Breakline emails</title>
<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:60px auto;padding:0 20px;line-height:1.5;color:#1a1a1a">
<h2 style="margin:0 0 12px">${r.ok ? 'Done' : 'That link did not work'}</h2>
<p>${r.ok ? (r.w === 'lapse' ? "You won't get any more emails about your Breakline trial." : r.w === 'good' ? "You won't get good-day alerts anymore." : r.w === 'reports' ? "You won't get Breakline reports anymore." : "You won't get Breakline alerts or reports anymore.") : 'It may be old or cut off.'}
 You can turn any of them back on in the app: tap the inlet chip under your home port, then Alerts &amp; reports.</p>
<p><a href="${APP}?outlook">Open Breakline</a></p></div>`;

// ---------- the email pieces ----------
const P = 'margin:0 0 12px;';
const H = (t) => `<h3 style="font-size:15px;margin:22px 0 8px;color:#0b3a5c">${esc(t)}</h3>`;
const COL = { great: '#1f9d55', good: '#5aa832', fair: '#d4880f', poor: '#c43c4b' };
// two badges per day: WEATHER (round) and FISHING (square), each with its own reasons
const badge = (n, cls, sq, cap) => `<div style="width:40px;text-align:center;display:inline-block;vertical-align:top;margin-right:6px"><div style="width:38px;height:38px;border-radius:${sq ? 8 : 19}px;background:${n == null ? '#9aa4ae' : COL[cls]};color:#fff;font-weight:bold;text-align:center;line-height:38px">${n == null ? '-' : n}</div><div style="font-size:10px;color:#777;margin-top:2px">${cap}</div></div>`;
function dayRows(days, tz, lon, wl) {
  return `${wl ? `<p style="margin:0 0 8px;color:#555;font-size:13px">${esc(wl)}</p>` : ''}<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px">${days.map((d) => `<tr>
<td style="padding:7px 8px 7px 0;vertical-align:top;width:96px;white-space:nowrap">${badge(d.score, d.cls, false, 'weather')}${badge(d.fish?.score, d.fish?.cls, true, 'fishing')}</td>
<td style="padding:7px 0;vertical-align:top;border-bottom:1px solid #e6e9ee"><b>${esc(d.day)}</b> &middot; ${esc(d.label)}${d.fish?.label ? ` &middot; fishing ${esc(d.fish.label.toLowerCase())}` : ''}<br>
<span style="color:#555">${esc(O.seasTxt(d))} &middot; ${esc(O.windTxt(d))} &middot; ${esc(O.rainTxt(d))}${d.cross ? ` &middot; inlet ${esc(O.crossTxt(d.cross, tz, lon, d))}` : ''}</span>${d.why.length ? `<br><span style="color:#888;font-size:13px">Weather: ${esc(d.why.join('; '))}</span>` : ''}${d.fish?.why?.length ? `<br><span style="color:#888;font-size:13px">Fishing: ${esc(d.fish.why.join('; '))}</span>` : ''}</td></tr>`).join('')}</table>
<p style="margin:6px 0 12px;color:#888;font-size:12px">Seas and wind are for about 20 nm out, 6 AM to 3 PM, plus any NOAA marine warnings out to about 45 nm. Round = weather (seas, wind, rain, the inlet). Square = fishing (the water on today's charts, barometer, moon, tide, your patterns).</p>`;
}
function patternHtml(pts) {
  const ready = pts.filter((p) => p.ready);
  if (!ready.length) {
    const some = pts.filter((p) => p.logs);
    return `<p style="${P}">${some.length ? `You have ${some.map((p) => `${p.logs} ${esc(p.name.toLowerCase())}`).join(', ')} logged. Patterns show after 3 catches of a species.` : 'Log your catches in the app (Trip, then Add a catch) and Breakline will learn the water you catch each species in: temperature, depth, breaks, color, current, time of day and moon.'}</p>`;
  }
  return ready.map((p) => `<p style="margin:0 0 4px"><b>${esc(p.name)}</b> <span style="color:#777">(${p.fish} fish)</span></p><ul style="margin:0 0 12px;padding-left:20px">${p.insights.map((t) => `<li style="margin:2px 0">${esc(t)}</li>`).join('')}</ul>`).join('');
}
function fishingHtml(trips, catches, label) {
  if (!trips.length && !catches.length) return `<p style="${P}">No trips or catches logged ${label}. Next time you head out, tap Trip in the app and it tracks your day.</p>`;
  const nm = trips.reduce((s, t) => s + (t.nm || 0), 0);
  // v317: a bite that got off is logged with 'Bite, no hookup' in why; it counts as a bite, not a fish
  const miss = (c) => (c.why || []).includes('Bite, no hookup') || (c.why || []).includes('Bite, outcome open'), bites = catches.filter(miss).reduce((a, c) => a + (c.n || 1), 0);   // v457: a bite not yet called caught or lost is a bite
  catches = catches.filter((c) => !miss(c));
  const by = {}; for (const c of catches) by[c.species] = (by[c.species] || 0) + (c.n || 1);
  const sp = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${esc(O.spName(k).toLowerCase())}`);
  const days = new Set(catches.map((c) => c.caught_at.slice(0, 10))).size;
  return `<p style="${P}">${trips.length ? `${trips.length} trip${trips.length === 1 ? '' : 's'}${nm ? `, ${Math.round(nm)} nm run` : ''}. ` : ''}${catches.length ? `Caught ${sp.join(', ')}${days > 1 ? ` over ${days} days` : ''}.` : 'No catches logged.'}${bites ? ` ${bites} more bite${bites === 1 ? '' : 's'} got off.` : ''}</p>`;
}
function wrap(u, title, body, kind) {
  if (kind === 'wrapped') return wrapW(u, title, body);
  const hi = (u.first_name || '').trim();
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px">
<p style="margin:0 0 4px;color:#0b3a5c;font-weight:bold;font-size:12px;letter-spacing:1px">BREAKLINE</p>
<h2 style="margin:0 0 14px;font-size:20px">${esc(title)}</h2>
${hi ? `<p style="${P}">Hi ${esc(hi)},</p>` : ''}${body}
<p style="margin:22px 0 10px"><a href="${APP}?outlook" style="background:#0b6fb8;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Open the outlook in Breakline</a></p>
<p style="margin:18px 0 0;color:#888;font-size:12px">A guide from NOAA's wind, wave and tide forecasts, not a ruling: always look at the bar yourself and follow Coast Guard restrictions.<br>
Change which emails you get in the app (inlet chip under your home port, then Alerts &amp; reports), or <a href="${unsubUrl(u.id, 'good')}" style="color:#888">stop good-day alerts</a> &middot; <a href="${unsubUrl(u.id, 'reports')}" style="color:#888">stop reports</a>.</p></div>`;
}
function wrapW(u, title, body) {
  const hi = (u.first_name || '').trim();
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px">
<p style="margin:0 0 4px;color:#0b3a5c;font-weight:bold;font-size:12px;letter-spacing:1px">BREAKLINE</p>
<h2 style="margin:0 0 14px;font-size:22px">${esc(title)}</h2>
${hi ? `<p style="${P}">Hi ${esc(hi)}, here's your year on the water. Thanks for fishing with Breakline.</p>` : `<p style="${P}">Here's your year on the water. Thanks for fishing with Breakline.</p>`}${body}
<p style="margin:18px 0 0;color:#888;font-size:12px">From your own Breakline account: app use, trips and the catches you logged. Only you see it.<br>
Don't want these? <a href="${unsubUrl(u.id, 'reports')}" style="color:#888">Stop Breakline reports</a>.</p></div>`;
}
const text = (html) => html.replace(/<br>/g, '\n').replace(/<\/(p|h2|h3|li|tr)>/g, '\n').replace(/<li[^>]*>/g, '- ').replace(/<[^>]+>/g, '').replace(/&middot;/g, '·').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();

// ---------- what's due for one user right now ----------
// Wrapped goes public for the 2027 season (sent Jan 1 2028). Until then only the preview accounts get it.
const WRAPPED_LAUNCH = 2027, WRAPPED_PREVIEW = new Set(['7ca1903d-caa0-4bdc-8d08-190b9bd53aef']);
export const wrappedOpen = (u, year) => year >= WRAPPED_LAUNCH || WRAPPED_PREVIEW.has(u.id);
const ymdAdd = (ymd, n) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function dueKinds(u, now) {
  const tz = u.settings?.tz || 'America/New_York', n = { ...NOTIFY_DEFAULT, ...(u.settings?.notify || {}) };
  const p = O.localParts(now, tz), dom = +p.ymd.slice(8), mon = +p.ymd.slice(5, 7), k = [];
  if (n.good && p.h === 17) k.push('good');
  if (n.daily && p.h === 18) k.push('daily');
  if (n.weekly && p.wd === 'Sun' && p.h === 18) k.push('weekly');
  if (n.monthly && dom === 1 && p.h === 8) k.push('monthly');
  if (n.quarterly && dom === 1 && [1, 4, 7, 10].includes(mon) && p.h === 8) k.push('quarterly');
  if (n.wrapped && mon === 1 && dom === 1 && p.h === 10 && wrappedOpen(u, +p.ymd.slice(0, 4) - 1)) k.push('wrapped');   // Breakline Wrapped, New Year's Day morning
  return { kinds: k, tz, n, p };
}
function periodOf(kind, p) {
  if (kind === 'good' || kind === 'daily' || kind === 'weekly') return p.ymd;
  if (kind === 'wrapped') return String(+p.ymd.slice(0, 4) - 1);              // the year that just ended
  const y = +p.ymd.slice(0, 4), m = +p.ymd.slice(5, 7), pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
  if (kind === 'monthly') return `${py}-${String(pm).padStart(2, '0')}`;
  const q = Math.floor((pm - 1) / 3) + 1; return `${py}-Q${q}`;
}
function rangeOf(kind, period, p) {           // [fromISO, toISO) in UTC, close enough for "this week / last month"
  if (kind === 'daily') return [p.ymd, ymdAdd(p.ymd, 1)];
  if (kind === 'weekly') return [ymdAdd(p.ymd, -6), ymdAdd(p.ymd, 1)];
  if (kind === 'monthly') { const [y, m] = period.split('-').map(Number); return [`${period}-01`, m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`]; }
  const [y, q] = [+period.slice(0, 4), +period.slice(6)], m0 = (q - 1) * 3 + 1, m1 = m0 + 3;
  return [`${y}-${String(m0).padStart(2, '0')}-01`, m1 > 12 ? `${y + 1}-01-01` : `${y}-${String(m1).padStart(2, '0')}-01`];
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function titleOf(kind, period, port, days) {
  if (kind === 'good') return days.length === 1 ? `${days[0].day.split(',')[0]} looks ${days[0].score >= 80 ? 'great' : 'good'} out of ${port}` : `Good weather days coming out of ${port}`;
  if (kind === 'daily') return `Daily report: ${O.dayTxt(period)}`;
  if (kind === 'weekly') return `Weekly report: week ending ${O.dayTxt(period).split(', ').slice(1).join(', ')}`;
  if (kind === 'monthly') return `Monthly report: ${MONTHS[+period.slice(5) - 1]} ${period.slice(0, 4)}`;
  if (kind === 'wrapped') return `Your ${period} Breakline Wrapped`;
  return `Quarterly report: ${period.replace('-', ' ')}`;
}

async function build(u, kind, period, p, tz, n, ol, port) {
  const days = ol?.days || [], today = p.ymd;
  if (kind === 'good') {
    const ahead = days.filter((d) => d.ymd > today && d.ymd <= ymdAdd(today, 3) && d.score >= (n.min || 62));
    if (!ahead.length) return null;
    // don't repeat a day we've already flagged
    const prev = await sbAdmin(`user_reports?user_id=eq.${u.id}&kind=eq.good&created_at=gte.${new Date(Date.now() - 5 * 864e5).toISOString()}&select=data`);
    const done = new Set((prev || []).flatMap((r) => r.data?.days || []));
    const fresh = ahead.filter((d) => !done.has(d.ymd));
    if (!fresh.length) return null;
    const body = `<p style="${P}">${fresh.length === 1 ? `${esc(fresh[0].day)} is shaping up` : 'These days are shaping up'} to be good weather to fish out of ${esc(port[0])}, inside your limits (${ol.limits.seas} ft, ${ol.limits.wind} kt). The square is the fishing score for the same day:</p>${dayRows(fresh, tz, port[2], ol.waterLine)}
<p style="${P};margin-top:12px">Forecasts move, so check it again the night before. The app has the hour-by-hour inlet call and where the water is.</p>`;
    return { title: titleOf('good', period, port[0], fresh), body, data: { days: fresh.map((d) => d.ymd), scores: fresh.map((d) => d.score), fish: fresh.map((d) => d.fish?.score ?? null) } };
  }
  if (kind === 'wrapped') {
    const W = await wrappedFor(u.id, +period);
    return { title: titleOf('wrapped', period, port[0]), body: wrappedHtml(W, APP), data: W };
  }
  // reports: the user's own fishing in the period + patterns + what's ahead
  const [from, to] = rangeOf(kind, period, p);
  const [trips, catches, allC, alerts] = await Promise.all([
    sbAdmin(`trips?user_id=eq.${u.id}&started_at=gte.${from}&started_at=lt.${to}&select=id,started_at,nm`),
    sbAdmin(`catches?user_id=eq.${u.id}&deleted_at=is.null&caught_at=gte.${from}&caught_at=lt.${to}&select=species,n,caught_at,why`),
    sbAdmin(`catches?user_id=eq.${u.id}&deleted_at=is.null&select=species,n,lat,lon,caught_at,conditions,why&order=caught_at.desc&limit=1000`),
    sbAdmin(`water_alerts?user_id=eq.${u.id}&active=eq.true&select=name,last_match`).catch(() => []),
  ]);
  const pts = O.patterns(allC || [], { home: port, tz });
  const label = { daily: 'today', weekly: 'this week', monthly: 'last month', quarterly: 'last quarter' }[kind];
  let body = H(kind === 'daily' ? 'Today' : kind === 'weekly' ? 'Your week' : kind === 'monthly' ? 'Your month' : 'Your quarter') + fishingHtml(trips || [], catches || [], label);
  body += H('Your fish patterns') + patternHtml(pts);
  const wa = (alerts || []).filter((a) => a.last_match);
  if (wa.length) body += H('Your saved water') + `<ul style="margin:0 0 12px;padding-left:20px">${wa.slice(0, 5).map((a) => `<li>${esc(a.name)}: ${a.last_match.nm2 ? `${Math.round(a.last_match.nm2)} sq nm` : 'showing'}${a.last_match.dist ? `, ${Math.round(a.last_match.dist)} nm ${O.card(a.last_match.brg || 0)} of port` : ''}</li>`).join('')}</ul>`;
  const ahead = kind === 'daily' ? days.filter((d) => d.ymd > today).slice(0, 2) : days.filter((d) => d.ymd > today).slice(0, 7);
  if (ahead.length) body += H(kind === 'daily' ? `Tomorrow out of ${port[0]}` : `The week ahead out of ${port[0]}`) + dayRows(ahead, tz, port[2], ol.waterLine);
  else body += H('The days ahead') + `<p style="${P}">No forecast for ${esc(port[0])} right now.</p>`;
  return { title: titleOf(kind, period, port[0]), body, data: { trips: (trips || []).length, catches: (catches || []).length, ready: pts.filter((x) => x.ready).map((x) => x.species) } };
}

// ---------- the fishing score (v101): the water on today's charts + barometer, moon, tide and the user's patterns ----------
const WATER = new Map();
async function withFishing(u, ol, port, tz, res) {
  try {
    const own = u.settings?.species || 'yellowfin', alt = O.standIn(own, port[1], port[2], null, u.settings?.skipFish), sp = alt.key, run = u.settings?.maxRun || 60;
    const cs = await sbAdmin(`catches?user_id=eq.${u.id}&deleted_at=is.null&species=eq.${encodeURIComponent(sp)}&select=species,n,lat,lon,caught_at,conditions,why&limit=500`).catch(() => []);
    const P = O.patterns(cs || [], { home: port, tz }).find((x) => x.species === sp && x.ready) || null;
    const lo = P?.T ? +P.T[0].toFixed(1) : null, hi = P?.T ? +P.T[2].toFixed(1) : null;
    const wk = `${port[0]}|${sp}|${Math.round(run / 10)}|${lo}|${hi}`;
    if (!WATER.has(wk)) WATER.set(wk, fishWater({ port: port[0], sp, run, lo, hi }).catch((e) => { res.errors.push(`water ${port[0]}: ${String(e).slice(0, 80)}`); return null; }));
    const w = await WATER.get(wk), water = w && !w.none ? w : null;
    const moonC = moonFor(await moonCounts().catch(() => []), sp, port[1], port[2]);
    const fish = O.fishScores(ol.days, { sp, lat: port[1], moonC, water, pres: ol.pres, turns: ol.turns, tz, lon: port[2], P, inshore: water?.inshore, run: water?.run || run, tideName: ol.tide, spLabel: water?.label || O.spName(sp) });
    const wl = O.waterLine(water, water?.run || run, tz, port[2]);
    return { ...ol, waterLine: wl && alt.note ? alt.note([await spLabel(own), water?.label || O.spName(sp)]) + wl : wl, days: ol.days.map((d, i) => ({ ...d, fish: fish[i] })) };
  } catch (e) { res.errors.push(`fishing ${u.id.slice(0, 8)}: ${String(e).slice(0, 80)}`); return ol; }
}

// ---------- the run ----------
// opts: { dry: true } builds without saving or sending; { only: userId, force: 'weekly' } for previews
// v304: the line under the title on a phone notification (the email has the details)
const PUSH_BODY = { good: 'A good weather day is coming. Tap for the Outlook.', daily: "Today's fishing and tomorrow's weather.", weekly: 'Your week on the water and the week ahead.', monthly: 'Your month on the water.', quarterly: 'Your quarter on the water.', wrapped: 'Your Breakline year is ready.' };
export async function runOutlook(opts = {}) {
  const t0 = Date.now(), now = opts.at ? Date.parse(opts.at) : Date.now();
  const users = (await sbAdmin('rpc/outlook_recipients', { method: 'POST', body: '{}' })) || [];
  const [PL, IN] = await Promise.all([ports(), inlets()]);
  const cache = new Map(), res = { users: users.length, due: 0, sent: [], skipped: 0, errors: [] };
  for (const u of users) {
    if (Date.now() - t0 > 45e3) { res.timeUp = true; break; }
    if (opts.only && u.id !== opts.only) continue;
    if (!opts.only && u.access === 'expired') continue;
    let { kinds, tz, n, p } = dueKinds(u, now);
    if (opts.force) kinds = [opts.force];
    if (!kinds.length) continue;
    const port = PL.find((x) => x[0] === u.home_port);
    if (!port || !u.email) { res.skipped++; continue; }
    res.due++;
    const limits = { ...O.DEFAULT_LIMITS, ...(u.settings?.limits || {}) };
    const key = `${port[0]}|${limits.seas}|${limits.wind}|${tz}`;
    if (!cache.has(key)) cache.set(key, O.outlookFor(SITE, port, IN[port[0]], { limits, tz, runNm: 20 }).then((o) => ({ ...o, limits })).catch((e) => { res.errors.push(`wx ${port[0]}: ${String(e).slice(0, 80)}`); return null; }));
    const ol0 = await cache.get(key);
    const ol = ol0 ? await withFishing(u, ol0, port, tz, res) : null;
    for (const kind of kinds) {
      const period = periodOf(kind, p);
      try {
        if (!opts.dry && !opts.force) {
          const have = await sbAdmin(`user_reports?user_id=eq.${u.id}&kind=eq.${kind}&period=eq.${period}&select=id`);
          if (have?.length) continue;
        }
        if (kind === 'good' && !ol) continue;
        const r = await build(u, kind, period, p, tz, n, ol, port);
        if (!r) continue;
        const html = wrap(u, r.title, r.body, kind);
        if (opts.dry) { res.sent.push({ u: u.id, kind, period, title: r.title, html: opts.html ? html : undefined }); continue; }
        const to = opts.to || [u.email];
        if (!opts.force) {
          // claim it first (the unique key stops a second run), then send
          await sbAdmin('user_reports', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: u.id, kind, period, title: r.title, html, data: r.data }) });
        }
        await sendEmail({ to, subject: opts.force ? `[Preview] ${r.title}` : r.title, html, text: text(html), from: FROM, reply_to: 'info@breaklinefishing.com' });
        if (!opts.force) await sbAdmin(`user_reports?user_id=eq.${u.id}&kind=eq.${kind}&period=eq.${period}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ emailed_at: new Date().toISOString() }) });
        if (!opts.force && !opts.to) await pushTo(u.id, { title: r.title, body: r.push || PUSH_BODY[kind] || 'Open Breakline for the details.', url: '/app?outlook=1', tag: `${kind}-${period}` });
        res.sent.push({ kind, period });
      } catch (e) {
        if (!/duplicate key|23505/.test(String(e))) res.errors.push(`${kind}: ${String(e).slice(0, 120)}`);
      }
    }
  }
  res.ms = Date.now() - t0;
  return res;
}
