// Breakline Wrapped (v101, Tyler 2026-12-05: "like Spotify Wrapped"): a person's year on Breakline. How they used the
// app (days, hours on the charts, favorite chart and water, the hour they check it), Ask Breakline, spots and alerts,
// their trips, what they caught, and a score for each fish: how good the water it came out of was for that species.
// Used by the app (GET /api/trial-followup?job=wrapped, signed in) and the year-end email (api/_outlook.js, Dec 31).
import { sbAdmin } from './_lib.js';
import { appData } from './_trialwater.js';
import '../outlook.js';

const O = globalThis.BLOutlook;
const CHART = { sst: 'Water temperature', ana: 'Breaks & eddies', fish: 'Where to fish', chl: 'Water color', wx: 'Wind & seas', shear: 'Current shear',
  bottom: 'Bottom fishing', ssh: 'Sea height', ftle: 'Current lines', goes: 'Hourly satellite temps', tdep: 'Temp at depth', cur: 'Currents',
  tbot: 'Bottom temp', phyc: 'Plankton', zsd: 'Clarity', sal: 'Salinity', sss: 'Salinity', o2: 'Oxygen', mld: 'Mixed layer' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sum = (a) => a.reduce((x, y) => x + y, 0);
const top = (o, n = 3) => Object.entries(o).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n);
const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
// percentiles only mean something with a real cohort: at least 10 anglers with any of it
const pctBelow = (all, mine) => (all.length >= 10 ? Math.round(100 * all.filter((x) => x < mine).length / (all.length - 1)) : null);

// how good the water a fish came out of was for that species, 0-100: temperature in its sweet spot (70%), on a temp
// break (30%). From the conditions the app saved with the catch.
function catchScore(c, sp) {
  const T = c.conditions?.T, brk = c.conditions?.brk, parts = [];
  if (sp && T != null && T === T) parts.push([0.7, T >= sp.best[0] && T <= sp.best[1] ? 100 : T >= sp.hard[0] && T <= sp.hard[1] ? 65 : 25]);
  if (brk != null && brk === brk) parts.push([0.3, brk >= 0.27 ? 100 : brk >= 0.15 ? 70 : 45]);
  if (!parts.length) return null;
  return Math.round(sum(parts.map(([w, v]) => w * v)) / sum(parts.map(([w]) => w)));
}

export async function wrappedFor(uid, year) {
  const y = +year || new Date().getUTCFullYear(), from = `${y}-01-01`, to = `${y + 1}-01-01`;
  const q = (path) => sbAdmin(path).catch(() => []);
  const [prof, use, allUse, ai, spots, alerts, trips, catches, allFish, { species }] = await Promise.all([
    q(`profiles?id=eq.${uid}&select=first_name,home_port,settings,created_at`),
    q(`usage_daily?user_id=eq.${uid}&day=gte.${from}&day=lt.${to}&select=day,opens,active_min,charts,areas,hours,platform`),
    q(`usage_daily?day=gte.${from}&day=lt.${to}&select=user_id,active_min`),
    q(`ai_usage?user_id=eq.${uid}&day=gte.${from}&day=lt.${to}&select=n`),
    q(`spots?user_id=eq.${uid}&created_at=gte.${from}&created_at=lt.${to}&deleted_at=is.null&select=id`),
    q(`water_alerts?user_id=eq.${uid}&created_at=gte.${from}&created_at=lt.${to}&select=id`),
    q(`trips?user_id=eq.${uid}&started_at=gte.${from}&started_at=lt.${to}&select=started_at,ended_at,nm,track&limit=400`),
    q(`catches?user_id=eq.${uid}&deleted_at=is.null&caught_at=gte.${from}&caught_at=lt.${to}&why=not.cs.%5B%22Bite%2C%20no%20hookup%22%5D&select=species,n,lat,lon,caught_at,conditions,why&limit=3000`),
    q(`catches?deleted_at=is.null&caught_at=gte.${from}&caught_at=lt.${to}&why=not.cs.%5B%22Bite%2C%20no%20hookup%22%5D&select=user_id,n&limit=20000`),
    appData(),
  ]);
  const p = prof?.[0] || {}, st = p.settings || {}, tz = st.tz || 'America/New_York';
  const ports = (await appData()).ports, home = ports[st.home || p.home_port] ? [st.home || p.home_port, ...ports[st.home || p.home_port]] : null;
  const spLabel = (k) => species[k]?.label || O.spName(k);

  // ---- the app ----
  const days = use.filter((d) => d.opens || d.active_min);
  const minutes = sum(days.map((d) => d.active_min || 0)), opens = sum(days.map((d) => d.opens || 0));
  const charts = {}, areas = {}, hours = {}, plats = {};
  for (const d of days) {
    for (const [k, v] of Object.entries(d.charts || {})) add(charts, CHART[k] || k, v);
    for (const [k, v] of Object.entries(d.areas || {})) add(areas, k, v);
    for (const [h, v] of Object.entries(d.hours || {})) add(hours, O.localParts(Date.UTC(y, 11, 15, +h), tz).h, v);
    if (d.platform) add(plats, d.platform.split('/')[0], 1);
  }
  let streak = 0, run = 0, prev = null;
  for (const d of days.map((x) => x.day).sort()) { run = prev && Date.parse(d) - Date.parse(prev) === 864e5 ? run + 1 : 1; streak = Math.max(streak, run); prev = d; }
  const byUser = {}; for (const r of allUse) add(byUser, r.user_id, r.active_min || 0);
  const peakHour = top(hours, 1)[0]?.[0];
  const byMonthUse = {}; for (const d of days) add(byMonthUse, MONTHS[+d.day.slice(5, 7) - 1], d.active_min || 0);

  // ---- the water ----
  const tr = trips.filter((t) => t.ended_at || t.nm);
  let farthest = null;
  for (const t of tr) for (const pt of (Array.isArray(t.track) ? t.track : [])) {
    if (!home || !Array.isArray(pt)) continue;
    const [d, b] = O.rangeBearing([home[1], home[2]], [pt[1], pt[2]]);
    if (!farthest || d > farthest.nm) farthest = { nm: Math.round(d), brg: Math.round(b), ymd: new Date(pt[0] * 1000).toISOString().slice(0, 10) };
  }
  const tripHours = sum(tr.map((t) => (t.ended_at ? Math.max(0, Date.parse(t.ended_at) - Date.parse(t.started_at)) / 3600e3 : 0)));
  const longest = tr.reduce((m, t) => ((t.nm || 0) > (m?.nm || 0) ? { nm: Math.round(t.nm), ymd: t.started_at.slice(0, 10) } : m), null);

  // ---- the fish ----
  const fish = sum(catches.map((c) => c.n || 1)), bySp = {}, byDay = {}, byMon = {};
  const scored = [];
  for (const c of catches) {
    const n = c.n || 1, ymd = O.localParts(Date.parse(c.caught_at), tz, c.lon).ymd;
    add(bySp, spLabel(c.species), n); add(byDay, ymd, n); add(byMon, MONTHS[+ymd.slice(5, 7) - 1], n);
    const sc = catchScore(c, species[c.species]);
    if (sc != null) scored.push({ sc, n, sp: spLabel(c.species), ymd, T: c.conditions?.T ?? null, brk: c.conditions?.brk ?? null });
  }
  const scoredFish = sum(scored.map((s) => s.n));
  const best = scored.slice().sort((a, b) => b.sc - a.sc || b.n - a.n)[0] || null;
  const onBreak = scored.filter((s) => s.brk != null), onBreakPct = onBreak.length ? Math.round(100 * sum(onBreak.filter((s) => s.brk >= 0.27).map((s) => s.n)) / sum(onBreak.map((s) => s.n))) : null;
  const fishByUser = {}; for (const r of allFish) add(fishByUser, r.user_id, r.n || 1);
  const firstC = catches.slice().sort((a, b) => Date.parse(a.caught_at) - Date.parse(b.caught_at))[0];
  const pats = O.patterns(catches, { home, tz }).filter((x) => x.ready);

  const W = {
    year: y, first: (p.first_name || '').trim(), port: home?.[0] || null, since: p.created_at || null, tz,
    app: { days: days.length, opens, minutes, hours: Math.round(minutes / 6) / 10, streak, topCharts: top(charts), topArea: top(areas, 1)[0]?.[0] || null,
      peakHour: peakHour != null ? +peakHour : null, bestMonth: top(byMonthUse, 1)[0]?.[0] || null, platform: top(plats, 1)[0]?.[0] || null,
      pctMinutes: pctBelow(Object.values(byUser), minutes), users: Object.keys(byUser).length },
    ask: sum(ai.map((r) => r.n || 0)), spots: spots.length, alerts: alerts.length,
    trips: { n: tr.length, nm: Math.round(sum(tr.map((t) => t.nm || 0))), hours: Math.round(tripHours), longest, farthest,
      days: new Set([...tr.map((t) => t.started_at.slice(0, 10)), ...Object.keys(byDay)]).size },
    fish: { n: fish, logs: catches.length, species: top(bySp, 6), bestDay: top(byDay, 1)[0] ? { ymd: top(byDay, 1)[0][0], n: top(byDay, 1)[0][1] } : null,
      bestMonth: top(byMon, 1)[0]?.[0] || null, first: firstC ? { ymd: firstC.caught_at.slice(0, 10), sp: spLabel(firstC.species) } : null,
      scoreAvg: scoredFish ? Math.round(sum(scored.map((s) => s.sc * s.n)) / scoredFish) : null,
      pct70: scoredFish ? Math.round(100 * sum(scored.filter((s) => s.sc >= 70).map((s) => s.n)) / scoredFish) : null,
      best, onBreakPct, patterns: pats.map((x) => x.name), pctFish: fish ? pctBelow(Object.values(fishByUser), fish) : null },
  };
  W.persona = persona(W);
  return W;
}

// one line that sums the year up
function persona(W) {
  const h = W.app.peakHour, f = W.fish, t = W.trips;
  if (f.onBreakPct != null && f.onBreakPct >= 60 && f.n >= 5) return { name: 'The Break Hunter', line: `${f.onBreakPct}% of your fish came off a temperature break. You find the edge and work it.` };
  if (t.n >= 3 && t.nm / t.n >= 70) return { name: 'The Long Runner', line: `You averaged ${Math.round(t.nm / t.n)} nm a trip. If the water is out there, you go get it.` };
  if (W.ask >= 40) return { name: 'The Strategist', line: `${W.ask} questions to Ask Breakline. You plan the day before you leave the dock.` };
  if (h != null && h >= 3 && h <= 6) return { name: 'The Before-Dawn Planner', line: `Your busiest hour on Breakline was ${h} AM (your time). Coffee, charts, then the boat.` };
  if (h != null && (h >= 21 || h <= 1)) return { name: 'The Night Scout', line: `Your busiest hour on Breakline was ${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'} (your time). Tomorrow gets planned tonight.` };
  if (W.app.topCharts.length >= 3 && W.app.minutes >= 300) return { name: 'The Chart Reader', line: `${W.app.hours} hours on the charts. You read the water like a book.` };
  if (f.n >= 10) return { name: 'The Fish Finder', line: `${f.n} fish logged. The numbers speak for themselves.` };
  return { name: 'The Scout', line: 'You spent the year learning the water. Next season you know where to start looking.' };
}

// ---------- the year-end email ----------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hourTxt = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const dayTxt = (ymd) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
export function wrappedCards(W) {
  // the same cards the app shows, as [kicker, big, line] (empty ones are dropped)
  const c = [], a = W.app, t = W.trips, f = W.fish;
  c.push([`Your ${W.year} on Breakline`, W.first ? `${W.first}, this was your year on the water.` : 'This was your year on the water.', W.port ? `Home port: ${W.port}` : '']);
  if (a.days) c.push(['On the charts', `${a.days} day${a.days === 1 ? '' : 's'}`, `${a.hours} hours reading the water${a.streak > 1 ? `, with a ${a.streak}-day streak` : ''}.${a.pctMinutes != null && a.users >= 10 ? (a.pctMinutes >= 100 ? ' More time on the charts than any other Breakline angler.' : a.pctMinutes >= 50 ? ` More time on the charts than ${a.pctMinutes}% of Breakline anglers.` : '') : ''}`]);
  if (a.topCharts.length) c.push(['Your go-to chart', a.topCharts[0][0], a.topCharts.length > 1 ? `Then ${a.topCharts.slice(1).map((x) => x[0].toLowerCase()).join(' and ')}.` : '']);
  if (a.topArea) c.push(['The water you watched most', `Off ${a.topArea}`, a.peakHour != null ? `Your busiest hour on Breakline: ${hourTxt(a.peakHour)} (your time).` : '']);
  if (W.ask || W.spots || W.alerts) c.push(['Working the plan', [W.ask && `You asked Breakline ${W.ask} question${W.ask === 1 ? '' : 's'}`, W.spots && `${W.spots} spot${W.spots === 1 ? '' : 's'} saved`, W.alerts && `${W.alerts} water alert${W.alerts === 1 ? '' : 's'}`].filter(Boolean).join(' · '), '']);
  if (!t.n && !W.spots) c.push(['On the water', 'No trips or spots logged yet', 'Start a trip when you leave the dock and Breakline tracks the run for you.']);
  if (t.n) c.push(['On the water', `${t.n} trip${t.n === 1 ? '' : 's'} · ${t.nm.toLocaleString()} nm`, [t.hours && `${t.hours} hours tracked`, t.farthest && `farthest out: ${t.farthest.nm} nm ${O.card(t.farthest.brg)} of ${W.port}`, t.longest && `longest run: ${t.longest.nm} nm on ${dayTxt(t.longest.ymd)}`].filter(Boolean).join(', ') + '.']);
  if (f.n) {
    c.push(['What you caught', `${f.n} fish`, `${f.species.map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ')}.${f.bestDay && f.bestDay.n > 1 ? ` Best day: ${f.bestDay.n} on ${dayTxt(f.bestDay.ymd)}.` : ''}${f.pctFish != null && f.pctFish >= 50 ? (f.pctFish >= 100 ? ' More fish than any other Breakline angler.' : ` More fish than ${f.pctFish}% of Breakline anglers.`) : ''}`]);
    if (f.scoreAvg != null) c.push(['Your catch score', `${f.scoreAvg} / 100`, `How good the water your fish came out of was for each species (temperature in its sweet spot, on a break). ${f.pct70}% came from water scoring 70 or better.${f.best ? ` Top score: a ${f.best.sp.toLowerCase()} on ${dayTxt(f.best.ymd)}, ${f.best.sc}/100${f.best.T != null ? ` in ${(+f.best.T).toFixed(1)}°F` : ''}.` : ''}`]);
    if (f.patterns.length) c.push(['Breakline learned your water', f.patterns.join(', '), 'Enough catches to map the water you catch them in. Your patterns now feed your fishing score.']);
  } else c.push(['Your logbook', 'No catches logged yet', 'Log your catches next season (Trip, then Add a catch) and next year your Wrapped scores every fish.']);
  c.push(['Your angler type', W.persona.name, W.persona.line]);
  return c;
}
export function wrappedHtml(W, appUrl) {
  const cards = wrappedCards(W);
  const card = ([k, big, line], i) => `<tr><td style="padding:0 0 12px"><div style="background:${['#0b3a5c', '#0e4f73', '#12636b', '#1b5e44', '#3a4f86', '#5b3f86'][i % 6]};border-radius:14px;padding:22px 22px 20px;color:#fff">
<div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;opacity:.8">${esc(k)}</div>
<div style="font-size:26px;font-weight:bold;line-height:1.2;margin:6px 0 6px">${esc(big)}</div>${line ? `<div style="font-size:14px;line-height:1.5;opacity:.92">${esc(line)}</div>` : ''}</div></td></tr>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">${cards.map(card).join('')}</table>
<p style="margin:6px 0 14px"><a href="${appUrl}?wrapped=${W.year}" style="background:#35c2ff;color:#04121d;font-weight:bold;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block">See your Wrapped in the app</a></p>`;
}
