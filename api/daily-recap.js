// GET|POST /api/daily-recap: the 6 PM Eastern "Breakline daily" email to the owner, and (v262) an 8 AM "Breakline overnight"
// edition covering 6 PM to 8 AM plus the night's test rounds. ?test=1&am=1 sends a test of the morning one.
// The prefetch Action calls this every ~10 minutes; it sends once per Eastern day, the first call at or after 6 PM
// (report_log, schema v44, keeps it to one). ?test=1 sends one right now (at most one test per 15 minutes).
// Recipients: Vercel env RECAP_TO (comma-separated), else NOTIFY_TO. Addresses in those lists, and plus-addressed
// (name+tag@) test accounts, are left out of the user counts.
// ?watch=1 (Supabase pg_cron, every 10 min): the prefetch watchdog. If the prefetch chain has stopped (no run in
// 25 min) it re-dispatches it (needs Vercel env GITHUB_TOKEN: fine-grained, this repo, Actions read+write), and if the
// chain is down or the charts are stale it emails the owner once (again every 6 h while down) and once on recovery.
// Covers the last 24 hours: accounts and sign-ups, top 5 users by active time, where people are looking on the chart,
// and anything that needs attention (data freshness, prefetch failures, slow chart loads, errors users saw, bug reports).
import { env, json, sbAdmin, sendEmail, SB_URL } from './_lib.js';
import { fcmCheck } from './_push.js';
import { badExperiences, chainState, NOT_OURS } from './_watch.js';
import { retrySignups } from './_signup.js';
import { appData } from './_trialwater.js';

const SEND_HOUR_ET = 18, AM_HOUR_ET = 8, MARKS_HOUR_ET = 12, MARKS_PM_HOUR_ET = 16;
const REPO = 'tcsudbrink/breakline';
const LIVE = 'https://tcsudbrink.github.io/breakline/live/manifest.json';
const PROD = { sst: 'Water temp', goes: 'Hourly temp', chl: 'Color', sss: 'Salinity', o2: 'Oxygen', tdep: 'Temp at depth', tbot: 'Bottom temp', phyc: 'Plankton',
  zsd: 'Clarity', cur: 'Currents', wx: 'Wind & seas', fish: 'Where to fish', ana: 'Analysis', ssh: 'Altimetry', mld: 'Mixed layer', ftle: 'Fronts', bottom: 'Bottom' };
const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const etParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
  .formatToParts(d).map((p) => [p.type, p.value]));
const fmtEt = (d, o) => new Date(d).toLocaleString('en-US', { timeZone: 'America/New_York', ...o });
const pct = (a, n) => (n ? Math.round((100 * a) / n) : 0);
const quant = (arr, q) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const sec = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)} s`);
const count = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (k != null) m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
async function timed(url, init) { const t = Date.now(); const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) }); return { r, ms: Date.now() - t }; }
async function all(path) {   // page through PostgREST
  const out = [];
  for (let off = 0; off < 50000; off += 1000) {
    const rows = await sbAdmin(`${path}${path.includes('?') ? '&' : '?'}limit=1000&offset=${off}`);
    out.push(...rows); if (rows.length < 1000) break;
  }
  return out;
}

export async function GET(request) { return run(request); }
export async function POST(request) { return run(request); }

async function run(request) {
  const to = list(env.RECAP_TO || env.NOTIFY_TO);
  if (!env.SUPABASE_SECRET_KEY || !env.RESEND_API_KEY || !to.length) return json({ error: 'not_configured' }, 503);
  const now = new Date(), et = etParts(now), day = `${et.year}-${et.month}-${et.day}`;
  const sp = new URL(request.url).searchParams;
  if (sp.get('watch') === '1') return sp.get('kick') === '1' ? kick(now) : watch(now, to);
  if (sp.get('breaks') === '1') return breaks(now, to, sp.get('test') === '1');
  if (sp.get('marks') === '1') return marks(now, to, sp.get('test') === '1', day, sp.get('ed') === 'pm').catch((e) => json({ error: String(e).slice(0, 300) }, 500));
  // v466 (Tyler 2026-12-28 "a mid day who has marked what in the app message to just me"): from noon ET, once a day
  if (+et.hour >= MARKS_HOUR_ET && +et.hour < SEND_HOUR_ET && sp.get('test') !== '1') {
    // Tyler 2026-12-28: an end-of-day edition at 4 PM ET too; either one is skipped when nobody marked anything
    const r = await marks(now, to, false, day, +et.hour >= MARKS_PM_HOUR_ET).catch((e) => { console.error('marks', String(e).slice(0, 200)); return null; });
    if (r && r.status === 200 && (await r.clone().json()).ok) return r;
  }
  const test = sp.get('test') === '1', am = test ? sp.get('am') === '1' : +et.hour >= AM_HOUR_ET && +et.hour < SEND_HOUR_ET;
  if (test) {
    const last = (await sbAdmin('report_log?day=eq.test&select=sent_at'))?.[0];
    if (last && now - new Date(last.sent_at) < 15 * 60e3) return json({ skipped: 'test sent in the last 15 minutes' });
    await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ day: 'test', sent_at: now.toISOString() }) });
  } else {
    if (+et.hour < AM_HOUR_ET) return json({ skipped: `before ${AM_HOUR_ET}:00 ET` });
    const claimed = await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ day: am ? `${day}-am` : day }) });
    if (!claimed?.length) return json({ skipped: `already sent for ${day}${am ? ' (morning)' : ''}` });
  }
  try {
    const r = await build(now, request, am);
    await sendEmail({ to, from: 'Breakline Daily <info@breaklinefishing.com>', subject: (test ? '[test] ' : '') + r.subject, html: r.html, text: r.text });
    if (am) return json({ ok: true, subject: r.subject });
    // roll the last 3 days into usage_daily (kept for Breakline Wrapped), then keep 90 days of raw usage events
    await sbAdmin('rpc/usage_rollup', { method: 'POST', body: JSON.stringify({ since: new Date(now - 3 * 864e5).toISOString() }) }).catch((e) => console.error('usage_rollup', String(e).slice(0, 200)));
    await sbAdmin(`usage_events?at=lt.${new Date(now - 90 * 864e5).toISOString()}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
    await sbAdmin(`ai_log?at=lt.${new Date(now - 90 * 864e5).toISOString()}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => {});
    return json({ ok: true, subject: r.subject });
  } catch (e) {
    console.error('daily-recap', e);
    if (!test) await sbAdmin(`report_log?day=eq.${am ? `${day}-am` : day}`, { method: 'DELETE' }).catch(() => {});   // let the next call retry
    return json({ error: String(e).slice(0, 300) }, 500);
  }
}

async function build(now, request, am = false) {
  const since = new Date(now - (am ? 14 : 24) * 36e5), sinceIso = since.toISOString(), span = am ? 'overnight' : 'in the last 24 hours';
  const [usersRes, profiles, subs, free, usage, spots, trips, catches, alerts, feedback, authAct, aiLog] = await Promise.all([
    fetch(`${SB_URL}/auth/v1/admin/users?page=1&per_page=1000`, { headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` } }).then((r) => r.json()),
    all('profiles?select=id,first_name,last_name,email,home_port,lapse_step,lapse_at'),
    all('subscriptions?select=user_id,plan,status,current_period_end,cancel_at_period_end,updated_at'),
    all('free_accounts?select=email,note'),
    all(`usage_events?select=at,sid,user_id,kind,prod,area,ms,msg,platform&at=gte.${sinceIso}&order=at.asc`),
    all(`spots?select=user_id&created_at=gte.${sinceIso}&deleted_at=is.null`),
    all(`trips?select=user_id,nm&started_at=gte.${sinceIso}`),
    all(`catches?select=user_id,species,n&caught_at=gte.${sinceIso}&deleted_at=is.null`),
    all('water_alerts?select=user_id,active'),
    all(`feedback?select=id,kind,message,email,created_at&created_at=gte.${sinceIso}&order=created_at.asc`),
    // sign-in activity (schema v47): catches people on an older cached app that doesn't log usage
    sbAdmin('rpc/auth_activity', { method: 'POST', body: JSON.stringify({ since: sinceIso }) }).catch(() => []),
    all(`ai_log?select=at,user_id,chat,qn,round,q,ctx,tools,results,answer,stop,ms,tokens,model,err&at=gte.${sinceIso}&order=at.asc`).catch(() => []),
  ]);
  const users = usersRes?.users || [];
  const prof = new Map(profiles.map((p) => [p.id, p])), sub = new Map(subs.map((s) => [s.user_id, s]));
  const freeSet = new Set(free.map((f) => f.email.toLowerCase()));
  const access = (u) => {
    if (freeSet.has((u.email || '').toLowerCase())) return { k: 'free', t: 'Free' };
    const s = sub.get(u.id);
    if (s && ['active', 'trialing'].includes(s.status)) return { k: 'pro', t: s.status === 'trialing' ? 'Gift' : s.cancel_at_period_end ? 'Paid (canceling)' : 'Paid' };
    if (s && s.status === 'past_due') return { k: 'pastdue', t: 'Payment failed' };
    const left = (Math.max(new Date(u.created_at).getTime() + 5 * 864e5, Date.parse('2027-01-01T05:00:00Z')) - now) / 864e5;   // founding month: trials run through Dec 31
    return left > 0 ? { k: 'trial', t: `Trial, ${Math.ceil(left)}d left`, left } : { k: 'expired', t: 'Trial ended' };
  };
  const own = new Set([...list(env.RECAP_TO), ...list(env.NOTIFY_TO), ...free.filter((f) => f.note === 'owner').map((f) => f.email)].map((s) => s.toLowerCase()));
  const isOwn = (u) => { const e = (u.email || '').toLowerCase(); return own.has(e) || /\+[^@]*@/.test(e); };
  const real = users.filter((u) => !isOwn(u));
  const byAccess = count(real, (u) => access(u).k);
  const ac = Object.fromEntries(byAccess);
  const newUsers = users.filter((u) => new Date(u.created_at) >= since && !isOwn(u));
  const name = (id) => { const p = prof.get(id), u = users.find((x) => x.id === id); return [p?.first_name, p?.last_name].filter(Boolean).join(' ') || u?.email || 'unknown'; };

  // ---- usage ----
  const sessions = new Map();
  for (const e of usage) {
    const s = sessions.get(e.sid) || { sid: e.sid, user: e.user_id, plat: e.platform, mins: 0, areas: new Map(), prods: new Map() };
    if (e.user_id) s.user = e.user_id;
    if (e.kind === 'active') { s.mins++; if (e.area) s.areas.set(e.area, (s.areas.get(e.area) || 0) + 1); if (e.prod) s.prods.set(e.prod, (s.prods.get(e.prod) || 0) + 1); }
    if (e.kind === 'chart' && e.prod) s.prods.set(e.prod, (s.prods.get(e.prod) || 0) + 0.5);
    if ((e.kind === 'open' || e.kind === 'chart') && e.area && !s.areas.has(e.area)) s.areas.set(e.area, 0);
    sessions.set(e.sid, s);
  }
  const ss = [...sessions.values()];
  // v165: anonymous region picks (kind jump/home, area = Jump-to region key)
  const regMap = new Map();
  for (const e of usage) if ((e.kind === 'jump' || e.kind === 'home') && e.area) {
    const r = regMap.get(e.area) || { z: e.area, jump: 0, home: 0, s: new Set() }; r[e.kind]++; r.s.add(e.sid); regMap.set(e.area, r);
  }
  const regionRows = [...regMap.values()].map((r) => ({ ...r, sids: r.s.size })).sort((a, b) => b.jump + b.home - a.jump - a.home).slice(0, 25);
  // Visits: one person's activity, split wherever there's a 30+ minute gap (so a phone left open in the background and
  // picked up again later counts as a return visit). Length = active minutes in the visit (at least 1).
  const sidUser = new Map(ss.map((s) => [s.sid, s.user]));
  const byPerson = new Map();
  for (const e of usage) { const k = sidUser.get(e.sid) || e.sid; (byPerson.get(k) || byPerson.set(k, []).get(k)).push(e); }
  const visitsOf = new Map();
  for (const [k, evs] of byPerson) {
    const v = [];
    let cur = null;
    for (const e of evs) {   // already in time order
      const t = Date.parse(e.at);
      if (!cur || t - cur.last > 30 * 60e3) { cur = { start: t, last: t, mins: 0 }; v.push(cur); }
      cur.last = t; if (e.kind === 'active') cur.mins++;
    }
    for (const x of v) x.mins = Math.max(1, x.mins);
    visitsOf.set(k, v);
  }
  const allVisits = [...visitsOf.values()].flat();
  const avgVisit = allVisits.length ? allVisits.reduce((n, v) => n + v.mins, 0) / allVisits.length : null;
  const visitsPerPerson = visitsOf.size ? allVisits.length / visitsOf.size : null;
  const anon = ss.filter((s) => !s.user);
  const per = new Map();
  for (const s of ss.filter((x) => x.user)) {
    const p = per.get(s.user) || { id: s.user, mins: 0, sessions: 0, areas: new Map(), prods: new Map(), plats: new Set() };
    p.mins += s.mins; p.sessions++; p.plats.add(s.plat);
    for (const [k, v] of s.areas) p.areas.set(k, (p.areas.get(k) || 0) + v);
    for (const [k, v] of s.prods) p.prods.set(k, (p.prods.get(k) || 0) + v);
    per.set(s.user, p);
  }
  const uaDevice = (ua) => (!ua ? '' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'other');
  for (const a of authAct || []) {
    const p = per.get(a.user_id) || { id: a.user_id, mins: 0, sessions: 0, areas: new Map(), prods: new Map(), plats: new Set() };
    p.lastSeen = a.last_seen; p.firstSeen = a.first_seen; if (!p.plats.size && a.device) p.plats.add(uaDevice(a.device));
    per.set(a.user_id, p);
  }
  for (const id of [...per.keys()]) { const u = users.find((x) => x.id === id); if (!u || isOwn(u)) per.delete(id); }
  const top = [...per.values()].sort((a, b) => b.mins - a.mins || b.sessions - a.sessions || String(b.lastSeen || '').localeCompare(String(a.lastSeen || ''))).slice(0, 5);
  const mine = (rows, uid) => rows.filter((r) => r.user_id === uid);
  const topRows = top.map((p, i) => {
    const u = users.find((x) => x.id === p.id) || {}, pr = prof.get(p.id) || {};
    const areas = [...p.areas.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k]) => k).join(', ') || '-';
    const prods = [...p.prods.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k]) => PROD[k] || k).join(', ') || '-';
    const sp = mine(spots, p.id).length, tr = mine(trips, p.id).length, fish = mine(catches, p.id).reduce((n, c) => n + (c.n || 1), 0);
    const did = [sp && `${sp} spot${sp > 1 ? 's' : ''} saved`, tr && `${tr} trip${tr > 1 ? 's' : ''}`, fish && `${fish} fish logged`].filter(Boolean).join(', ');
    const seenDay = p.lastSeen && fmtEt(p.lastSeen, { year: 'numeric', month: 'numeric', day: 'numeric' }) !== fmtEt(now, { year: 'numeric', month: 'numeric', day: 'numeric' });
    const seen = p.lastSeen ? `${seenDay ? 'yesterday ' : ''}${fmtEt(p.lastSeen, { hour: 'numeric', minute: '2-digit' })}` : '';
    const vv = visitsOf.get(p.id) || [];
    const avg = vv.length ? Math.round(vv.reduce((n, v) => n + v.mins, 0) / vv.length) : null;
    return { i: i + 1, who: name(p.id), email: u.email, status: access(u).t, home: pr.home_port || '-', mins: p.mins, sessions: p.sessions, visits: vv.length, avg, seen, areas, prods, plat: [...p.plats].join(', '), did };
  });
  const areaNames = new Set(ss.flatMap((s) => [...s.areas.keys()]));
  const areaRows = [...areaNames].map((a) => {
    const inArea = ss.filter((s) => s.areas.has(a));
    return { a, people: new Set(inArea.map((s) => s.user || s.sid)).size, mins: inArea.reduce((n, s) => n + s.areas.get(a), 0) };
  }).sort((x, y) => y.people - x.people || y.mins - x.mins).slice(0, 8);
  const platRows = count(ss, (s) => s.plat);

  // ---- performance ----
  const charts = usage.filter((e) => e.kind === 'chart' && e.ms != null);
  const loadMs = charts.map((e) => e.ms);
  const byProd = count(charts, (e) => e.prod).slice(0, 8).map(([p, n]) => { const ms = charts.filter((e) => e.prod === p).map((e) => e.ms); return { p: PROD[p] || p, n, med: quant(ms, 0.5), p90: quant(ms, 0.9) }; });
  const slow = charts.filter((e) => e.ms > 10000);
  // ms = wait until a picture showed (saved copy counts); msg "full N" = when NOAA's sharp copy finished behind it (Dec 4 2026 on)
  const fullMs = charts.map((e) => +(/^full (\d+)/.exec(e.msg || '') || [])[1]).filter((n) => n > 0);
  const msgSessions = (kind) => {
    const m = new Map();
    for (const e of usage.filter((x) => x.kind === kind && !(kind === 'error' && NOT_OURS.test(x.msg || '')))) { const k = (e.msg || '').replace(/\d+(\.\d+)?/g, '#').slice(0, 140); const v = m.get(k) || { msg: e.msg, n: 0, sids: new Set() }; v.n++; v.sids.add(e.sid); m.set(k, v); }
    return [...m.values()].sort((a, b) => b.sids.size - a.sids.size || b.n - a.n).slice(0, 6);
  };
  const warns = msgSessions('warn'), errors = msgSessions('error');
  const opens = usage.filter((e) => e.kind === 'open' && e.ms != null).map((e) => e.ms);

  const health = [];
  try {
    const { r } = await timed(`${LIVE}?nc=${now.getTime()}`);
    const man = await r.json();
    const hours = Object.keys(man.items || {}).filter((k) => k.startsWith('east/goes/') && man.items[k].file).map((k) => k.split('/')[2]).sort();
    const h = (iso) => (now - Date.parse(iso.slice(0, 19) + 'Z')) / 36e5;
    const age = hours.length ? h(hours.at(-1)) : 999, mage = h(man.updated || '2000-01-01T00:00:00Z');
    health.push({ k: 'Newest hourly water temp', v: `${age.toFixed(1)} h old`, bad: age > 3, note: 'normally 1-2 h' });
    health.push({ k: 'Saved charts last updated', v: `${Math.round(mage * 60)} min ago`, bad: mage > 1.5, note: 'prefetch runs every 10 min' });
  } catch (e) { health.push({ k: 'Saved-chart manifest', v: `could not read (${String(e.message || e).slice(0, 60)})`, bad: true }); }
  try {
    const gh = { headers: { 'User-Agent': 'breakline-recap', Accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) } };
    const runs = (await (await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/prefetch.yml/runs?per_page=100&created=%3E%3D${sinceIso.slice(0, 19)}Z`, gh)).json()).workflow_runs || [];
    const done = runs.filter((r) => r.status === 'completed'), failed = done.filter((r) => r.conclusion === 'failure');
    health.push({ k: 'Prefetch runs (24 h)', v: `${done.length} done, ${failed.length} failed`, bad: done.length < 60 || pct(failed.length, done.length) > 10, note: 'expect about 140' });
  } catch (e) { health.push({ k: 'Prefetch runs', v: 'could not check GitHub', bad: false }); }
  try {
    const { r, ms } = await timed(new URL('/app', request.url).toString(), { headers: { 'User-Agent': 'breakline-recap' } });
    health.push({ k: 'App page', v: `${r.status} in ${ms} ms`, bad: !r.ok || ms > 3000 });
  } catch (e) { health.push({ k: 'App page', v: 'did not answer', bad: true }); }
  if (fullMs.length) health.push({ k: 'Sharp NOAA copy (arrives behind the saved chart)', v: `median ${sec(quant(fullMs, 0.5))}, slowest 10% over ${sec(quant(fullMs, 0.9))}`, bad: false });
  if (loadMs.length) health.push({ k: 'Chart loads', v: `${loadMs.length}: median ${sec(quant(loadMs, 0.5))}, slowest 10% over ${sec(quant(loadMs, 0.9))}`, bad: quant(loadMs, 0.9) > 12000 });
  if (opens.length) health.push({ k: 'App start', v: `median ${sec(quant(opens, 0.5))} until the app's code is running`, bad: quant(opens, 0.5) > 6000 });

  // ---- Ask Breakline: every question, the chart tools it used and what came back (schema v52) ----
  const asks = [];
  for (const r of aiLog) {
    const k = `${r.user_id}|${r.chat}|${r.qn}`;
    let a = asks.find((x) => x.k === k);
    if (!a) { a = { k, user: r.user_id, at: r.at, q: r.q, ctx: r.ctx, rounds: [], ms: 0, tin: 0, tout: 0 }; asks.push(a); }
    a.rounds.push(r); a.ms += r.ms || 0; a.tin += (r.tokens?.in || 0) + (r.tokens?.cached || 0); a.tout += r.tokens?.out || 0;
  }
  const shortIn = (o) => Object.entries(o || {}).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${k} ${typeof v === 'number' ? +v.toFixed(3) : String(v).slice(0, 40)}`).join(', ');
  for (const a of asks) {
    const fin = [...a.rounds].reverse().find((r) => r.answer && r.stop !== 'tool_use') || null;
    a.answer = fin?.answer || [...a.rounds].reverse().find((r) => r.answer)?.answer || '';
    a.errs = a.rounds.filter((r) => r.err).map((r) => r.err);
    a.done = a.rounds.some((r) => r.stop === 'end_turn');
    a.odd = a.rounds.map((r) => r.stop).filter((st) => st && !['end_turn', 'tool_use'].includes(st));
    a.steps = a.rounds.flatMap((r) => (r.tools || []).map((t) => ({ name: t.name, input: shortIn(t.input) })));
    a.res = a.rounds.flatMap((r) => r.results || []);
    a.toolErr = a.res.filter((x) => x.error || /^(error|failed|could not|no data)/i.test(x.text || ''));
  }
  const askPeople = new Set(asks.map((a) => a.user)).size, askErr = asks.filter((a) => a.errs.length || !a.done || a.odd.length || a.toolErr.length);

  // ---- needs attention ----
  const flags = [];
  for (const h of health.filter((x) => x.bad)) flags.push(`${h.k}: ${h.v}${h.note ? ` (${h.note})` : ''}.`);
  // a phone out of range isn't a fault: "No signal" stays in the messages table below but is never flagged
  for (const w of warns.filter((x) => !/^No signal:/.test(x.msg || '')).filter((x) => x.sids.size >= 2 || /couldn't load|didn't load/i.test(x.msg || ''))) flags.push(`Users saw "${w.msg}" (${w.sids.size} session${w.sids.size > 1 ? 's' : ''}).`);
  for (const e of errors.filter((x) => x.sids.size >= 2)) flags.push(`Script error in ${e.sids.size} sessions: ${e.msg}`);
  if (slow.length >= 3) flags.push(`${slow.length} chart loads took over 10 s (${count(slow, (e) => PROD[e.prod] || e.prod).map(([p, n]) => `${p} ${n}`).join(', ')}).`);
  const bugs = feedback.filter((f) => f.kind === 'bug');
  if (askErr.length) flags.push(`${askErr.length} Ask Breakline question${askErr.length > 1 ? 's' : ''} hit an error or never finished (marked below).`);
  if (bugs.length) flags.push(`${bugs.length} bug report${bugs.length > 1 ? 's' : ''} came in (below).`);
  if (ac.pastdue) flags.push(`${ac.pastdue} subscriber${ac.pastdue > 1 ? 's have' : ' has'} a failed payment.`);
  const ending = real.filter((u) => { const a = access(u); return a.k === 'trial' && a.left <= 1.5; });
  // v340: the trial-ended email flow (api/_lapse.js): who got one in the window, and who has subscribed since getting any
  const STEP = ['heads-up', 'trial ended', 'quick question', 'water', 'three things', '10% off'];
  const lp = (u) => prof.get(u.id) || {};
  const lapsed = real.filter((u) => Number.isInteger(lp(u).lapse_step) && lp(u).lapse_step < 99 && lp(u).lapse_at), lapsedToday = lapsed.filter((u) => Date.parse(lp(u).lapse_at) >= Date.parse(sinceIso));
  const lapsePaid = lapsed.filter((u) => access(u).k === 'pro').length;
  const lapseLine = lapsed.length ? `<p style="font-size:13px;margin:8px 0 0">Trial-ended emails: ${lapsedToday.length ? `${lapsedToday.map((u) => `${esc(name(u.id))} (${STEP[lp(u).lapse_step] ?? lp(u).lapse_step})`).join(', ')} today` : 'none today'}; ${lapsePaid} of ${lapsed.length} who got one have subscribed since.</p>` : '';

  // ---- email ----
  const activeN = per.size, anonN = anon.length;
  const night = am ? await overnightTests(since) : [];
  const subject = `Breakline ${am ? 'overnight' : 'daily'}: ${activeN} active user${activeN === 1 ? '' : 's'}${avgVisit != null ? ` (avg visit ${Math.round(avgVisit)} min)` : ''}, ${newUsers.length} new sign-up${newUsers.length === 1 ? '' : 's'}, ${flags.length ? `${flags.length} to look at` : 'all healthy'}`;
  const th = 'text-align:left;padding:6px 10px;border-bottom:2px solid #ddd;font-size:12px;color:#666;text-transform:uppercase;letter-spacing:.04em';
  const td = 'padding:6px 10px;border-bottom:1px solid #eee;vertical-align:top';
  const table = (head, rows) => `<table style="border-collapse:collapse;width:100%;font-size:14px;margin:0 0 6px">${head ? `<tr>${head.map((h) => `<th style="${th}">${h}</th>`).join('')}</tr>` : ''}${rows.map((r) => `<tr>${r.map((c) => `<td style="${td}">${c}</td>`).join('')}</tr>`).join('')}</table>`;
  const h2 = (t) => `<h2 style="font-size:16px;margin:26px 0 8px;color:#005790">${t}</h2>`;
  const stat = (n, l) => `<td style="padding:10px 14px;background:#f4f8fb;border-radius:6px;text-align:center"><div style="font-size:24px;font-weight:700">${n}</div><div style="font-size:12px;color:#666">${l}</div></td>`;
  const LABEL = { free: 'free', pro: 'paid', trial: 'in trial', expired: 'trial ended', pastdue: 'payment failed' };
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45;color:#1a1a1a;max-width:760px">
<p style="margin:0 0 4px;font-size:12px;color:#888">${esc(fmtEt(since, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} to ${esc(fmtEt(now, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET</p>
<h1 style="font-size:22px;margin:0 0 14px">Breakline ${am ? 'overnight' : 'daily'} recap</h1>
<table style="border-collapse:separate;border-spacing:6px;margin:0 -6px"><tr>${stat(activeN, 'active users')}${stat(avgVisit == null ? '-' : `${Math.round(avgVisit)} min`, 'avg visit')}${stat(visitsPerPerson == null ? '-' : visitsPerPerson.toFixed(1), 'visits per person')}${stat(anonN, 'signed-out visits')}${stat(newUsers.length, 'new sign-ups')}${stat(ac.pro || 0, 'paying')}${stat(ac.trial || 0, 'in trial')}${stat(real.length, 'accounts')}</tr></table>
<p style="font-size:12px;color:#888;margin:4px 0 0">Accounts: ${byAccess.map(([k, n]) => `${n} ${LABEL[k]}`).join(' · ')}. Your own and test (name+tag@) accounts are left out of the counts. A visit is a stretch of use with no 30-minute gap; length counts minutes the app was in front and being touched.</p>
${h2(flags.length ? 'Needs attention' : 'Needs attention: nothing')}
${flags.length ? `<ul style="margin:0;padding-left:20px">${flags.map((f) => `<li style="margin:0 0 4px">${esc(f)}</li>`).join('')}</ul>` : '<p style="margin:0;color:#2a7d2a">Data is fresh, the prefetch is running and nobody hit an error.</p>'}
${am ? `${h2('Overnight test rounds')}${night.length ? night.map((n) => `<p style="margin:0 0 4px"><a href="${esc(n.url)}">${esc(n.title)}</a></p>${n.lines.length ? `<ul style="margin:0 0 8px;padding-left:20px;font-size:13px">${n.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}`).join('') : '<p style="margin:0;color:#777">No test round reported overnight.</p>'}` : ''}
${!usage.length ? '<p style="margin:12px 0 0;padding:10px 12px;background:#fff8e1;border-radius:6px;font-size:13px">No app usage logged in this window yet. Usage logging started Dec 1, 2026, so Dec 2 is the first full day.</p>' : ''}
${h2('Top 5 users')}
${topRows.length ? table(['', 'User', 'Visits today', 'Where they looked', 'Used', 'Status'], topRows.map((r) => [r.i,
    `<b>${esc(r.who)}</b><br><span style="font-size:12px;color:#777">${esc(r.email || '')}<br>Home: ${esc(r.home)} · ${esc(r.plat)}</span>`,
    r.visits ? `<b>${r.visits}</b> visit${r.visits === 1 ? '' : 's'}<br><span style="font-size:12px;color:#777">avg ${r.avg} min · ${r.mins} min total</span>` : `signed in<br><span style="font-size:12px;color:#777">last ${esc(r.seen)} · older app, time not tracked</span>`,
    esc(r.areas), `${esc(r.prods)}${r.did ? `<br><span style="font-size:12px;color:#777">${esc(r.did)}</span>` : ''}`, esc(r.status)])) : `<p style="margin:0;color:#777">No signed-in use ${span}.</p>`}
${h2(`Ask Breakline: ${asks.length} question${asks.length === 1 ? '' : 's'} from ${askPeople} ${askPeople === 1 ? 'person' : 'people'}`)}
${asks.length ? asks.map((a) => {
    const bad = a.errs.length || !a.done || a.odd.length || a.toolErr.length;
    const steps = a.steps.length ? a.steps.map((st) => `<b>${esc(st.name)}</b>${st.input ? ` <span style="color:#888">(${esc(st.input)})</span>` : ''}`).join(' → ') : 'answered without looking anything up';
    const res = a.res.map((x) => `<div style="margin:2px 0 0"><span style="color:${x.error ? '#c0392b' : '#555'}">${esc(x.name)}:</span> ${esc((x.text || '').slice(0, 220))}${(x.text || '').length > 220 ? '…' : ''}</div>`).join('');
    const ans = a.answer.length > 1400 ? `${a.answer.slice(0, 1400)}…` : a.answer;
    return `<div style="border:1px solid ${bad ? '#e6b0aa' : '#e3e8ee'};border-radius:8px;padding:10px 12px;margin:0 0 10px">
<div style="font-size:12px;color:#777">${esc(name(a.user))} · ${esc(fmtEt(a.at, { hour: 'numeric', minute: '2-digit' }))} ET · ${(a.ms / 1000).toFixed(0)} s · ${a.rounds.length} round${a.rounds.length === 1 ? '' : 's'} · ${Math.round(a.tin / 1000)}k in / ${(a.tout / 1000).toFixed(1)}k out tokens</div>
<div style="margin:6px 0 2px;font-weight:700">Q: ${esc(a.q)}</div>
${a.ctx ? `<div style="font-size:11px;color:#999;margin:0 0 6px">App context sent with it: ${esc(a.ctx)}</div>` : ''}
<div style="font-size:12px;color:#444;margin:0 0 6px">Looked up: ${steps}${res ? `<div style="font-size:11px;color:#666;margin:4px 0 0;padding-left:8px;border-left:2px solid #e3e8ee">${res}</div>` : ''}</div>
<div style="white-space:pre-wrap;font-size:13px;background:#f7f9fb;border-radius:6px;padding:8px 10px">${a.answer ? esc(ans) : '<i>No answer came back.</i>'}</div>
${bad ? `<div style="font-size:12px;color:#c0392b;margin:6px 0 0">${[...a.errs.map((e) => `Error: ${e}`), ...(a.done ? [] : ['Never finished (the app stopped asking, or the person left).']), ...a.odd.map((o) => `Stopped: ${o}`), ...a.toolErr.map((x) => `Tool ${x.name} failed: ${(x.text || '').slice(0, 120)}`)].map(esc).join('<br>')}</div>` : ''}
</div>`;
  }).join('') : `<p style="margin:0;color:#777">No questions ${span}.</p>`}
${h2('Where people are using it')}
${areaRows.length ? table(['Area (nearest port to the chart)', 'People', 'Active min'], areaRows.map((r) => [esc(r.a), r.people, r.mins])) : '<p style="margin:0;color:#777">Nothing logged yet.</p>'}
${platRows.length ? `<p style="font-size:13px;color:#555;margin:6px 0 0">Devices: ${platRows.map(([p, n]) => `${esc(p)} ${n}`).join(' · ')}</p>` : ''}
${regionRows.length ? `<p style="font-size:13px;margin:10px 0 4px"><b>Regions picked</b> (Jump to and home port; anonymous)</p>${table(['Region', 'Jumps', 'Homes set', 'Sessions'], regionRows.map((r) => [esc(r.z), r.jump, r.home, r.sids]))}` : ''}
${h2('New sign-ups')}
${newUsers.length ? table(null, newUsers.map((u) => [esc(name(u.id)), esc(u.email), esc(prof.get(u.id)?.home_port || '-'), esc(access(u).t), esc(fmtEt(u.created_at, { hour: 'numeric', minute: '2-digit' }))])) : '<p style="margin:0;color:#777">None.</p>'}
${lapseLine}${ending.length ? `<p style="font-size:13px;margin:8px 0 0">Trials ending in the next day and a half: ${ending.map((u) => esc(name(u.id))).join(', ')}.</p>` : ''}
${h2('Performance')}
${table(null, health.map((h) => [esc(h.k), `${h.bad ? '<b style="color:#c0392b">' : ''}${esc(h.v)}${h.bad ? '</b>' : ''}${h.note ? ` <span style="font-size:12px;color:#888">(${esc(h.note)})</span>` : ''}`]))}
${byProd.length ? table(['Chart', 'Loads', 'Median', 'Slowest 10%'], byProd.map((r) => [esc(r.p), r.n, sec(r.med), sec(r.p90)])) : ''}
${warns.length ? `<p style="font-size:13px;margin:10px 0 4px"><b>Messages users saw</b></p>${table(null, warns.map((w) => [esc(w.msg), `${w.sids.size} session${w.sids.size > 1 ? 's' : ''}`]))}` : ''}
${errors.length ? `<p style="font-size:13px;margin:10px 0 4px"><b>Script errors</b></p>${table(null, errors.map((e) => [`<code style="font-size:12px">${esc(e.msg)}</code>`, `${e.sids.size} session${e.sids.size > 1 ? 's' : ''}`]))}` : ''}
${feedback.length ? `${h2('Feedback')}${table(null, feedback.map((f) => [esc(f.kind), esc(f.message.slice(0, 220)), esc(f.email)]))}` : ''}
${h2('Activity')}
<p style="margin:0;font-size:14px">${spots.length} spots saved · ${trips.length} trips recorded · ${catches.reduce((n, c) => n + (c.n || 1), 0)} fish logged · ${alerts.filter((a) => a.active).length} water alerts on</p>
${growthCharts(real, sub, freeSet, now)}
<p style="font-size:12px;color:#999;margin:24px 0 0">Sent by api/daily-recap.js at 6 PM ET. Raw events: Supabase &gt; usage_events; Ask Breakline: ai_log.</p></div>`;
  const text = [subject, '', 'Needs attention:', ...(flags.length ? flags.map((f) => `- ${f}`) : ['- nothing']), '', ...(am ? ['Overnight test rounds:', ...(night.length ? night.flatMap((n) => [`- ${n.title} ${n.url}`, ...n.lines.map((l) => `    ${l}`)]) : ['- none reported']), ''] : []), 'Top users:',
    ...(topRows.length ? topRows.map((r) => `${r.i}. ${r.who}: ${r.visits ? `${r.visits} visits, avg ${r.avg} min, ${r.mins} min total` : `signed in (last ${r.seen})`}, ${r.areas}, ${r.status}`) : ['- none']), '',
    `Ask Breakline (${asks.length} questions):`, ...asks.flatMap((a) => [`- ${name(a.user)}, ${fmtEt(a.at, { hour: 'numeric', minute: '2-digit' })}: ${a.q}`, `  Looked up: ${a.steps.map((st) => st.name).join(' > ') || 'nothing'}`, `  Answer: ${a.answer.slice(0, 600)}`]), '',
    'Where:', ...areaRows.map((r) => `- ${r.a}: ${r.people} people`), '', 'Performance:', ...health.map((h) => `- ${h.k}: ${h.v}`)].join('\n');
  return { subject, html, text };
}

// v419 (Tyler: "have a chart at the bottom that shows sign ups, people in trial, and paid"): the last 30 days, one bar per ET day.
// Built from tables (bgcolor cells), which Outlook, Gmail and phones all draw; no images or outside chart service.
// In trial / paid are counted as of the end of each day. Paid uses the subscription's last update as its start date (the table
// keeps no start date), so a subscriber who changed plan shows from the change. Gifts count as paid, like the account counts above.
function growthCharts(real, sub, freeSet, now) {
  const DAYS = 30, dayKey = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const days = []; for (let i = DAYS - 1; i >= 0; i--) days.push(dayKey(now - i * 864e5));
  const end = (d) => { const t = Date.parse(`${d}T23:59:59-05:00`); return Math.min(t, now); };
  const people = real.filter((u) => !freeSet.has((u.email || '').toLowerCase()));
  const paidAt = (u) => { const x = sub.get(u.id); return x && ['active', 'trialing'].includes(x.status) ? Date.parse(x.updated_at || u.created_at) : null; };
  const trialEnd = (u) => Math.max(Date.parse(u.created_at) + 5 * 864e5, Date.parse('2027-01-01T05:00:00Z'));
  const series = [
    { t: 'Sign-ups per day', c: '#005790', v: days.map((d) => people.filter((u) => dayKey(u.created_at) === d).length), tot: (v) => `${v.reduce((a, b) => a + b, 0)} in 30 days` },
    { t: 'In trial (end of day)', c: '#e08a00', v: days.map((d) => { const e = end(d); return people.filter((u) => { const c = Date.parse(u.created_at), pa = paidAt(u); return c <= e && trialEnd(u) > e && !(pa && pa <= e); }).length; }), tot: (v) => `${v[v.length - 1]} now` },
    { t: 'Free accounts (end of day)', c: '#7a5bb5', v: days.map((d) => { const e = end(d); return real.filter((u) => freeSet.has((u.email || '').toLowerCase()) && Date.parse(u.created_at) <= e).length; }), tot: (v) => `${v[v.length - 1]} now` },
    { t: 'Paid (end of day)', c: '#2a8f3d', v: days.map((d) => { const e = end(d); return people.filter((u) => { const pa = paidAt(u); return pa && pa <= e; }).length; }), tot: (v) => `${v[v.length - 1]} now` },
  ];
  const H = 70, lab = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const chart = (x) => {
    const max = Math.max(1, ...x.v), top = x.v.lastIndexOf(max);
    const bars = x.v.map((n, i) => { const h = n ? Math.max(2, Math.round((n / max) * H)) : 0;
      return `<td valign="bottom" align="center" style="padding:0 1px;vertical-align:bottom" title="${lab(days[i])}: ${n}">${n && (i === top || i === x.v.length - 1) ? `<div style="font-size:10px;color:#555;line-height:12px">${n}</div>` : ''}${h ? `<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td height="${h}" bgcolor="${x.c}" style="height:${h}px;background:${x.c};font-size:0;line-height:0">&nbsp;</td></tr></table>` : `<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td height="1" bgcolor="#dde3ea" style="height:1px;font-size:0;line-height:0">&nbsp;</td></tr></table>`}</td>`; }).join('');
    return `<p style="font-size:13px;margin:14px 0 4px"><b>${x.t}</b> <span style="color:#777">· ${x.tot(x.v)}</span></p>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="table-layout:fixed;border-bottom:1px solid #ccc"><tr style="height:${H + 14}px">${bars}</tr></table>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="font-size:10px;color:#888"><tr><td align="left">${lab(days[0])}</td><td align="center">${lab(days[15])}</td><td align="right">${lab(days[DAYS - 1])}</td></tr></table>`;
  };
  return `<h2 style="font-size:16px;margin:26px 0 8px;color:#005790">Sign-ups, trials, free and paid: last 30 days</h2>${series.map(chart).join('')}
<p style="font-size:11px;color:#999;margin:6px 0 0">Your own and test accounts are left out; free (comped) accounts have their own chart and aren't in the others. Founding month: every trial runs through Dec 31. Paid includes gifts and counts from the subscription's last change.</p>`;
}

// v262: the night's test rounds (uat.yml opens one GitHub issue per round; the repo is public, so no token needed)
async function overnightTests(since) {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/issues?state=all&per_page=20&since=${since.toISOString()}`, { headers: ghHeaders(), signal: AbortSignal.timeout(10000) });
    const L = r.ok ? await r.json() : [];
    return L.filter((i) => !i.pull_request && i.title.startsWith('Overnight test') && new Date(i.created_at) >= since).reverse().map((i) => ({
      title: i.title, url: i.html_url,
      lines: String(i.body || '').split('\n').filter((l) => /^- \*\*/.test(l) || /^\*\*Did not finish/.test(l)).map((l) => l.replace(/\*\*/g, '').replace(/^- /, '').slice(0, 220)).slice(0, 8) }));
  } catch (e) { return [{ title: 'Could not read the test rounds from GitHub', url: `https://github.com/${REPO}/issues`, lines: [] }]; }
}

// ---------- prefetch watchdog (?watch=1) ----------
const ghHeaders = () => ({ 'User-Agent': 'breakline-watch', Accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) });
async function watch(now, to) {
  const out = { problems: [] };
  try {
    const man = await (await fetch(`${LIVE}?nc=${now.getTime()}`, { signal: AbortSignal.timeout(20000) })).json();
    const hours = Object.keys(man.items || {}).filter((k) => k.startsWith('east/goes/') && man.items[k].file).map((k) => k.split('/')[2]).sort();
    const h = (iso) => (now - Date.parse(iso.slice(0, 19) + 'Z')) / 36e5;
    out.goesAge = hours.length ? +h(hours.at(-1)).toFixed(1) : 999; out.manifestAge = +h(man.updated || '2000-01-01T00:00:00Z').toFixed(1);
    if (out.goesAge > 4) out.problems.push(`The newest hourly water temp is ${out.goesAge} hours old (normally 1-2).`);
    if (out.manifestAge > 2) out.problems.push(`The saved charts haven't updated in ${out.manifestAge} hours (normally every 10-60 minutes).`);
  } catch (e) { out.problems.push(`Couldn't read the saved-chart manifest (${String(e.message || e).slice(0, 80)}).`); }
  try {
    const runs = (await (await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/prefetch.yml/runs?per_page=12`, { headers: ghHeaders(), signal: AbortSignal.timeout(15000) })).json()).workflow_runs;
    if (!Array.isArray(runs)) throw new Error('no runs list (GitHub rate limit?)');
    // v402: a stall is put right quietly (chainState in _watch.js); the owner hears only if that isn't working. The charts
    // themselves being late is checked above, whatever the chain says.
    const c = chainState(runs, now), post = (path, body) => fetch(`https://api.github.com/repos/${REPO}/actions/${path}`, { method: 'POST', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    out.idleMin = c.idle; out.chainDown = c.down;
    let failed = '';
    if (c.nudge && env.GITHUB_TOKEN) {
      for (const r of c.stuck) { const x = await post(`runs/${r.id}/cancel`); if (x.status >= 400) await post(`runs/${r.id}/force-cancel`); }
      const r = await post('workflows/prefetch.yml/dispatches', { ref: 'main' });
      out.restarted = r.status === 204; if (!out.restarted) failed = `The watchdog tried to restart it but GitHub said ${r.status}.`;
      console.log('prefetch nudged', c.idle, 'min idle', r.status);
    } else if (c.nudge) failed = 'Automatic restart is off (no GITHUB_TOKEN in Vercel). Restart it: GitHub > breakline > Actions > prefetch > Run workflow.';
    if (c.down || (failed && c.idle > 25)) out.problems.unshift(`The prefetch chain stopped: nothing has run for ${c.idle} minutes.`, failed || 'The watchdog keeps restarting it, but GitHub is not running it.');
  } catch (e) { out.ghError = String(e.message || e).slice(0, 100); }

  const down = out.problems.length > 0;
  const last = (await sbAdmin('report_log?day=eq.watch-down&select=sent_at'))?.[0];
  const send = (subject, lines) => sendEmail({ to, from: 'Breakline Watchdog <info@breaklinefishing.com>', subject,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:640px">${lines.map((l) => `<p style="margin:0 0 10px">${esc(l)}</p>`).join('')}<p style="font-size:12px;color:#888">Checked ${esc(fmtEt(now, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET by api/daily-recap.js?watch=1 (Supabase pg_cron, every 10 min).</p></div>`,
    text: lines.join('\n\n') });
  if (down && (!last || now - new Date(last.sent_at) > 6 * 36e5)) {
    await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ day: 'watch-down', sent_at: now.toISOString() }) });
    await send(`Breakline data problem: ${out.problems[0].slice(0, 80)}`, out.problems);
    out.emailed = 'alert';
  } else if (!down && last) {
    await sbAdmin('report_log?day=eq.watch-down', { method: 'DELETE' });
    await send('Breakline data is back to normal', [`Charts are fresh again: newest hourly water temp ${out.goesAge} h old, saved charts updated ${Math.round(out.manifestAge * 60)} min ago.`]);
    out.emailed = 'recovered';
  }
  out.android = await fcmCheck();
  try { out.people = await badExperiences(now, to); } catch (e) { console.error('bad experiences', String(e).slice(0, 300)); out.people = 'failed'; }
  try { out.signups = await retrySignups(now); } catch (e) { console.error('signup retry', String(e).slice(0, 300)); out.signups = 'failed'; }
  return json(out);
}

// ?watch=1&kick=1: test that GITHUB_TOKEN can restart the prefetch (queues one run; harmless, the concurrency group
// keeps at most one waiting). At most once per 15 minutes.
async function kick(now) {
  if (!env.GITHUB_TOKEN) return json({ ok: false, error: 'GITHUB_TOKEN is not set in Vercel (or the project was not redeployed after adding it)' });
  const last = (await sbAdmin('report_log?day=eq.kick&select=sent_at'))?.[0];
  if (last && now - new Date(last.sent_at) < 15 * 60e3) return json({ ok: false, skipped: 'kicked in the last 15 minutes' });
  await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ day: 'kick', sent_at: now.toISOString() }) });
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/prefetch.yml/dispatches`, { method: 'POST', headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: 'main' }) });
  return json({ ok: r.status === 204, status: r.status, body: r.status === 204 ? '' : (await r.text()).slice(0, 200) });
}

// v391 (Tyler: "detail the projected breaks via an email to me every morning and night"): .github/workflows/breaks.yml
// builds the report (uat/break_report.py) about 5 AM and 5 PM Eastern, pushes it to the archive branch as
// breaks/latest.json, then calls ?breaks=1. This sends that file once per edition (report_log 'breaks-<id>'), and only
// if it is fresh, so a stray call can't resend an old one. ?breaks=1&test=1 sends the latest again (once per 15 minutes).
async function breaks(now, to, test) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/breaks/latest.json?ref=archive`, { headers: { Accept: 'application/vnd.github.raw', 'User-Agent': 'breakline-recap' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) return json({ error: `breaks file ${r.status}` }, 502);
  const b = await r.json();
  if (!b?.id || !b.html) return json({ error: 'bad breaks file' }, 502);
  if (!test && now - new Date(b.at) > 3 * 36e5) return json({ skipped: 'breaks file is old', at: b.at });
  const key = test ? 'breaks-test' : `breaks-${b.id}`;
  if (test) {
    const last = (await sbAdmin(`report_log?day=eq.${key}&select=sent_at`))?.[0];
    if (last && now - new Date(last.sent_at) < 15 * 60e3) return json({ skipped: 'test sent in the last 15 minutes' });
    await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ day: key, sent_at: now.toISOString() }) });
  } else {
    const claimed = await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ day: key }) });
    if (!claimed?.length) return json({ skipped: `already sent ${b.id}` });
  }
  try {
    await sendEmail({ to, from: 'Breakline Breaks <info@breaklinefishing.com>', subject: (test ? '[test] ' : '') + b.subject, html: b.html, text: b.text });
  } catch (e) {
    if (!test) await sbAdmin(`report_log?day=eq.${key}`, { method: 'DELETE' }).catch(() => {});
    return json({ error: String(e).slice(0, 300) }, 500);
  }
  return json({ ok: true, id: b.id, subject: b.subject });
}

// v466: the midday "who marked what" email (owner only, RECAP_TO). Fish and bites logged, and spots saved, today (since midnight ET),
// per person, with the nearest port, time, species, why and note. Sends once per ET day from noon
// (report_log '<day>-noon') and again from 4 PM ('<day>-4pm'), never when empty; ?marks=1&test=1[&ed=pm] sends a [test] copy now (one per 15 min).
async function marks(now, to, test, day, pm = false) {
  const key = test ? 'test-marks' : `${day}-${pm ? '4pm' : 'noon'}`;
  if (test) {
    const last = (await sbAdmin(`report_log?day=eq.${key}&select=sent_at`))?.[0];
    if (last && now - new Date(last.sent_at) < 15 * 60e3) return json({ skipped: 'test sent in the last 15 minutes' });
    await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ day: key, sent_at: now.toISOString() }) });
  } else {
    const claimed = await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ day: key }) });
    if (!claimed?.length) return json({ skipped: `${pm ? '4 PM' : 'noon'} marks already done for ${day}` });
  }
  try {
    // Tyler 2026-12-28: only today's marks (since midnight ET), by when the fish was caught / the spot was saved
    const off = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(now).find((x) => x.type === 'timeZoneName').value.match(/GMT([+-]\d+)/);
    const since = new Date(`${day}T00:00:00${off ? `${off[1][0]}${String(Math.abs(+off[1])).padStart(2, '0')}:00` : '-05:00'}`).toISOString();
    const [usersRes, profiles, free, catches, spots, ad] = await Promise.all([
      fetch(`${SB_URL}/auth/v1/admin/users?page=1&per_page=1000`, { headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` } }).then((r) => r.json()),
      all('profiles?select=id,first_name,last_name,home_port'),
      all('free_accounts?select=email,note'),
      all(`catches?select=user_id,species,n,lat,lon,caught_at,why,note,updated_at&caught_at=gte.${since}&deleted_at=is.null&order=caught_at.asc`),
      all(`spots?select=user_id,name,lat,lon,note,created_at&created_at=gte.${since}&deleted_at=is.null&order=created_at.asc`),
      appData().catch(() => ({ ports: {}, species: {} })),
    ]);
    const users = usersRes?.users || [], prof = new Map(profiles.map((p) => [p.id, p]));
    const own = new Set([...list(env.RECAP_TO), ...list(env.NOTIFY_TO), ...free.filter((f) => f.note === 'owner').map((f) => f.email)].map((s) => s.toLowerCase()));
    const ownId = new Set(users.filter((u) => { const e = (u.email || '').toLowerCase(); return own.has(e) || /\+[^@]*@/.test(e); }).map((u) => u.id));
    const who = (id) => { const p = prof.get(id), u = users.find((x) => x.id === id); return [p?.first_name, p?.last_name].filter(Boolean).join(' ') || u?.email || 'unknown'; };
    const ports = Object.entries(ad.ports || {});
    const near = (la, lo) => {
      let best = null, bd = Infinity;
      for (const [n, [pla, plo]] of ports) { const dx = (lo - plo) * Math.cos((la * Math.PI) / 180), dy = la - pla, d = Math.hypot(dx, dy) * 60; if (d < bd) { bd = d; best = n; } }
      return best ? `${Math.round(bd)} nm from ${best}` : '';
    };
    const MISS = 'Bite, no hookup', OPEN = 'Bite, outcome open';
    const sp = (k) => (k === 'unknown' ? 'Unknown fish' : ad.species?.[k]?.label || k);
    const pos = (la, lo) => `${Math.abs(la).toFixed(3)}${la >= 0 ? 'N' : 'S'} ${Math.abs(lo).toFixed(3)}${lo >= 0 ? 'E' : 'W'}`;
    const per = new Map();
    const add = (id, row) => { if (ownId.has(id)) return; const p = per.get(id) || []; p.push(row); per.set(id, p); };
    for (const c of catches) {
      const why = c.why || [], bite = why.includes(MISS) || why.includes(OPEN), reasons = why.filter((w) => w !== MISS && w !== OPEN);
      add(c.user_id, { at: c.caught_at, what: bite ? `${sp(c.species)} bite${why.includes(OPEN) ? ' (outcome open)' : ', got off'}` : `${c.n || 1} ${sp(c.species)}`,
        where: `${near(c.lat, c.lon)} (${pos(c.lat, c.lon)})`, extra: [reasons.join(', '), c.note].filter(Boolean).join(' · '), fish: bite ? 0 : c.n || 1, bite: bite ? 1 : 0 });
    }
    for (const s of spots) add(s.user_id, { at: s.created_at, what: `Saved spot "${s.name}"`, where: `${near(s.lat, s.lon)} (${pos(s.lat, s.lon)})`, extra: s.note || '', spot: 1 });
    const sum = (rows) => { const f = rows.reduce((n, r) => n + (r.fish || 0), 0), b = rows.reduce((n, r) => n + (r.bite || 0), 0), s = rows.reduce((n, r) => n + (r.spot || 0), 0);
      return [`${f}/${f + b} caught/bites`, s && `${s} spot${s === 1 ? '' : 's'} saved`].filter(Boolean).join(' · '); };   // Tyler: 18 caught of 23 bites = 18/23
    const people = [...per.entries()].map(([id, rows]) => ({ id, name: who(id), home: prof.get(id)?.home_port || '', sum: sum(rows), rows: rows.sort((a, b) => String(a.at).localeCompare(String(b.at))) }))
      .sort((a, b) => b.rows.length - a.rows.length);
    const tot = (k) => people.reduce((n, p) => n + p.rows.reduce((m, r) => m + (r[k] || 0), 0), 0);
    const nf = tot('fish'), nb = tot('bite'), ns = tot('spot');
    const when = (d) => fmtEt(d, { hour: 'numeric', minute: '2-digit' });
    // Tyler 2026-12-28 "if there's no reports, just don't send the email": the edition stays claimed, so it is not retried
    if (!people.length) return json({ skipped: 'nobody marked anything today', edition: pm ? '4pm' : 'noon' });
    const subject = `Breakline ${pm ? 'end of day' : 'midday'} marks: ${people.length} ${people.length === 1 ? 'person' : 'people'}, ${nf}/${nf + nb} caught/bites, ${ns} spot${ns === 1 ? '' : 's'}`;
    const html = `<div style="font-family:Arial,sans-serif;color:#111;max-width:720px">
<h1 style="font-size:22px;margin:0 0 6px">Who marked what</h1>
<p style="margin:0 0 16px;color:#555;font-size:14px">Fish and bites logged and spots saved today, as of ${esc(fmtEt(now, { hour: 'numeric', minute: '2-digit' }))} ET.</p>
${people.length ? people.map((p) => `<h2 style="font-size:16px;margin:18px 0 6px">${esc(p.name)}${p.home ? ` <span style="font-weight:normal;color:#777">· ${esc(p.home)}</span>` : ''}</h2>
<p style="margin:0 0 6px;font-size:14px"><b>${esc(p.sum)}</b></p>
<table style="border-collapse:collapse;font-size:13px;width:100%">${p.rows.map((r) => `<tr><td style="padding:3px 10px 3px 0;color:#555;white-space:nowrap;vertical-align:top">${esc(when(r.at))}</td><td style="padding:3px 10px 3px 0;vertical-align:top"><b>${esc(r.what)}</b><br><span style="color:#555">${esc(r.where)}</span>${r.extra ? `<br><span style="color:#777">${esc(r.extra)}</span>` : ''}</td></tr>`).join('')}</table>`).join('')
  : '<p style="margin:0;color:#777">Nobody has marked anything today.</p>'}
</div>`;
    const text = [subject, '', ...(people.length ? people.flatMap((p) => [`${p.name}${p.home ? ` (${p.home})` : ''}: ${p.sum}`, ...p.rows.map((r) => `- ${when(r.at)}: ${r.what}, ${r.where}${r.extra ? ` [${r.extra}]` : ''}`), '']) : ['Nobody has marked anything today.'])].join('\n');
    await sendEmail({ to, from: 'Breakline Daily <info@breaklinefishing.com>', subject: (test ? '[test] ' : '') + subject, html, text });
    return json({ ok: true, subject, people: people.length });
  } catch (e) {
    if (!test) await sbAdmin(`report_log?day=eq.${key}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }
}
