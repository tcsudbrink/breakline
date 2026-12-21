// v355: tells the owner within about 10 minutes when someone has had a bad time in the app, instead of at 6 PM.
// Run by api/daily-recap.js?watch=1 (Supabase pg_cron, every 10 min). Looks at the last hour of usage_events and ai_log and
// emails once per problem (report_log rows "bad:<signature>", forgotten after 24 h). A new app version alerts again, so a fix
// that didn't work shows up. Ordinary messages (clouds, over land, no GPS) are never alerts.
import crypto from 'node:crypto';
import { env, sbAdmin, sendEmail } from './_lib.js';

// not our code: cross-origin errors, in-app browser bridges, email link scanners, private windows without service workers, a console
export const NOT_OURS = /^Script error\.|Java object is gone|@navigation_performance_logger|Object Not Found Matching Id|Failed to register a ServiceWorker|ReferenceError: \w+ is not defined @app:1$/i;
const LOAD = /didn't load|not responding|slow to answer/i, MISTAKE = /wrong email or password|already has|confirm your email first|you are offline/i;
const clean = (m) => String(m || '').replace(/\d+(\.\d+)?/g, '#').slice(0, 140);
const ver = (m) => (/[?&]v=(\d+)/.exec(m || '') || [])[1] || '';
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// rows: warn / error / slow chart events from real people, oldest first -> problems worth an email now
export function findProblems(rows, ai = []) {
  const out = new Map();
  const add = (key, title, urgent, r) => { const p = out.get(key) || { sig: `bad:${hash(key)}`, title, urgent, rows: [] }; p.rows.push(r); out.set(key, p); };
  const bySid = new Map(); for (const r of rows) (bySid.get(r.sid) || bySid.set(r.sid, []).get(r.sid)).push(r);
  const loads = new Map();
  for (const [sid, ev] of bySid) {
    let started = false;
    for (const r of ev) {
      const m = r.msg || '';
      if (r.kind === 'error') {
        if (NOT_OURS.test(m)) continue;
        if (/^startup halted/.test(m)) { if (started) continue; started = true; add(`start|${clean(m)}|${ver(m)}`, 'The app did not open', true, r); }   // the first error is the cause, the rest follow from it
        else add(`err|${clean(m)}|${ver(m)}`, 'Something broke in the app', false, r);
      } else if (r.kind === 'warn') {
        if (/^Payment: /.test(m)) add(`pay|${sid}|${clean(m)}`, 'A payment did not go through', true, r);
        else if (/^Sign-in: /.test(m)) { if (!MISTAKE.test(m)) add(`in|${clean(m)}`, 'Someone could not sign in or sign up', true, r); }
        else if (/^Couldn't load data \(/.test(m)) add(`data|${clean(m)}`, 'A chart failed to load', false, r);
        else if (LOAD.test(m)) (loads.get(clean(m)) || loads.set(clean(m), []).get(clean(m))).push(r);
      }
    }
    const tries = ev.filter((r) => r.kind === 'warn' && /^Sign-in: /.test(r.msg || '') && MISTAKE.test(r.msg));
    if (tries.length >= 3) for (const r of tries) add(`stuck|${sid}`, 'Someone is stuck at sign-in', true, r);
    const slow = ev.filter((r) => r.kind === 'chart' && r.ms > 10000);
    if (slow.length >= 3) for (const r of slow) add(`slow|${sid}`, 'Charts are very slow for someone', false, r);
  }
  // a chart that didn't load once is usually the source being late: only when it keeps happening to one person, or to 3 people
  for (const [k, rs] of loads) { const n = new Map(); for (const r of rs) n.set(r.sid, (n.get(r.sid) || 0) + 1); if (n.size >= 3 || Math.max(...n.values()) >= 3) for (const r of rs) add(`load|${k}`, 'Charts keep failing to load', false, r); }
  for (const a of ai) if (a.err) add(`ask|${clean(a.err)}`, 'Ask Breakline failed to answer', false, { at: a.at, user_id: a.user_id, sid: `ask-${a.user_id}`, kind: 'ask', msg: `${a.err} (question: ${String(a.q || '').slice(0, 200)})` });
  return [...out.values()].sort((a, b) => b.urgent - a.urgent);
}

// The prefetch chain, from GitHub's newest runs. idle = minutes with nothing running; stuck = unfinished runs over 30 min old
// (a run times out at 25). A gap of a minute or two between runs is normal, so nudge (ask for a run, which also wakes one
// GitHub left waiting) after 6, and call it down, worth an email, only after 45: by then several nudges have failed.
export function chainState(runs, now) {
  const min = (t) => (now - new Date(t)) / 60e3, stuck = runs.filter((r) => r.status !== 'completed' && min(r.created_at) > 30 && !(r.status === 'in_progress' && min(r.run_started_at || r.created_at) <= 30));
  if (runs.some((r) => r.status === 'in_progress' && !stuck.includes(r))) return { idle: 0, stuck, nudge: false, down: false };
  const ran = runs.filter((r) => r.status === 'completed' && r.conclusion !== 'cancelled').map((r) => min(r.updated_at)), idle = Math.round(ran.length ? Math.min(...ran) : 9999);
  return { idle, stuck, nudge: idle >= 6, down: idle > 45 };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const et = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

export async function badExperiences(now, to) {
  const since = new Date(now - 36e5).toISOString(), list = (v) => String(v || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  const [raw, ai] = await Promise.all([
    sbAdmin(`usage_events?select=at,sid,user_id,kind,prod,area,ms,msg,platform&at=gte.${since}&or=(kind.in.(warn,error),and(kind.eq.chart,ms.gt.10000))&order=at.asc&limit=1000`),
    sbAdmin(`ai_log?select=at,user_id,q,err&at=gte.${since}&err=not.is.null&order=at.asc&limit=100`).catch(() => []),
  ]);
  if (!raw.length && !ai.length) return { found: 0, sent: 0 };
  const ids = [...new Set([...raw, ...ai].map((r) => r.user_id).filter(Boolean))];
  const prof = new Map((ids.length ? await sbAdmin(`profiles?id=in.(${ids.join(',')})&select=id,first_name,last_name,email,home_port`) : []).map((p) => [p.id, p]));
  const own = new Set([...list(env.RECAP_TO), ...list(env.NOTIFY_TO)]), mine = (id) => { const e = (prof.get(id)?.email || '').toLowerCase(); return own.has(e) || /\+[^@]*@/.test(e); };
  const found = findProblems(raw.filter((r) => !mine(r.user_id)), ai.filter((r) => !mine(r.user_id)));
  if (!found.length) return { found: 0, sent: 0 };
  await sbAdmin(`report_log?day=like.bad:*&sent_at=lt.${new Date(now - 864e5).toISOString()}`, { method: 'DELETE' }).catch(() => {});
  const fresh = new Set((await sbAdmin('report_log?on_conflict=day', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify(found.map((p) => ({ day: p.sig, sent_at: now.toISOString() }))) }) || []).map((r) => r.day));
  const news = found.filter((p) => fresh.has(p.sig));
  if (!news.length) return { found: found.length, sent: 0 };
  const blocks = news.map((p) => {
    const sids = [...new Set(p.rows.map((r) => r.sid))], last = p.rows.at(-1), msgs = [...new Set(p.rows.map((r) => (r.kind === 'chart' ? `${r.prod}: waited ${Math.round(r.ms / 1000)} s` : r.msg)))].slice(0, 4);
    const who = [...new Set(p.rows.map((r) => { const u = prof.get(r.user_id); return u ? `${[u.first_name, u.last_name].filter(Boolean).join(' ') || '(no name)'}, ${u.email}${u.home_port ? `, ${u.home_port}` : ''}` : 'someone not signed in'; }))].slice(0, 6);
    return { title: p.title, lines: [['What', msgs.join(' / ')], ['Who', who.join('; ')], ['Sessions', sids.length], ['When', `${et(p.rows[0].at)}${p.rows.length > 1 ? ` to ${et(last.at)}` : ''} ET`],
      ['Where', [...new Set(p.rows.map((r) => [r.platform, r.prod, r.area].filter(Boolean).join(', ')))].filter(Boolean).slice(0, 3).join('; ')], ['Session ids', sids.slice(0, 5).join(', ')]].filter(([, v]) => v) };
  });
  try {
    await sendEmail({ to, from: 'Breakline Alerts <info@breaklinefishing.com>', subject: `Breakline Alert: ${news[0].title}${news.length > 1 ? ` (+${news.length - 1} more)` : ''}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:640px">${blocks.map((b) => `<h3 style="margin:0 0 6px">${esc(b.title)}</h3><table style="font-size:14px;margin:0 0 18px">${b.lines.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#777;vertical-align:top;white-space:nowrap">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>`).join('')}<p style="font-size:12px;color:#888">Each problem is emailed once a day at most. Claude checks for these every 30 minutes while your computer is on.</p></div>`,
      text: blocks.map((b) => `${b.title}\n${b.lines.map(([k, v]) => `${k}: ${v}`).join('\n')}`).join('\n\n') });
  } catch (e) { for (const p of news) await sbAdmin(`report_log?day=eq.${p.sig}`, { method: 'DELETE' }).catch(() => {}); throw e; }   // not sent: try again next time
  return { found: found.length, sent: news.length };
}
