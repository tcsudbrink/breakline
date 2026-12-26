// POST /api/trial-followup: the trial-ended email flow (api/_lapse.js, v340), plus the jobs below that ride along.
// The prefetch Action calls this every run (about every 10 minutes). No secret needed: it only ever emails people
// the database says are due (public.trial_followups_due(), see supabase/schema.sql v42), and marks each one
// (profiles.trial_followup_at) so nobody gets it twice. Replies go to info@breaklinefishing.com.
import { env, json, sbAdmin, sendEmail } from './_lib.js';
import { checkinPreview, runCheckins } from './_checkin.js';   // the ~3 h sign-up check-in rides along (Vercel's 12-function cap)
import { runTrialWater, trialWaterPreview } from './_trialwater.js';   // so does the day-3 "your water showed up" email
import { runOutlook, unsubscribe, unsubPage, wrappedOpen } from './_outlook.js';   // and the good-day alerts + reports (?job=outlook)
import { fishWater } from './_fishwater.js';   // the water half of the fishing score (GET ?job=water)
import { wrappedFor, wrappedCards } from './_wrapped.js';     // Breakline Wrapped, the year in review (GET ?job=wrapped, signed in)
import { userFrom } from './_lib.js';
import '../daystats.js';     // v451 day wrapped: GET ?job=daycohort compares a day with everyone's
import { runLapse, lapsePreview } from './_lapse.js';   // v340: trial ended, didn't subscribe (replaces the single "Quick question" email)

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// v340: the old single "Quick question" trial-followup email is now Email 2 of the flow in api/_lapse.js

// One-time "founding member month" email (Tyler 2026-12-07): trial users, confirmed email, not on the free list.
// public.founding_recipients() + profiles.founding_at (claimed before sending) mean nobody gets it twice, even if
// this runs again. Stops working after Dec 10 2026. ?job=founding&preview=1 sends a sample to our inbox only.
function foundingMessage(first) {
  const hi = first ? `Hi ${first},` : 'Hi,';
  const paras = [
    "Thanks for trying Breakline this early. You're one of the first people using it, so I'm making December a founding member month: your account stays fully free through December 31, AI assistant included. No card, nothing to do.",
    'When paid plans start in January, founding members keep the $100 a year price for as long as they stay subscribed.',
    "One favor: hit reply and tell me one thing you'd change or one thing that didn't work. Every answer goes straight to our founder and our development team and shapes what we build next.",
  ];
  const text = [hi, '', ...paras.flatMap((x) => [x, '']), 'Best,', 'Tyler', 'Breakline', 'https://www.breaklinefishing.com/app'].join('\n');
  const p = 'margin:0 0 14px;';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:560px">
<p style="${p}">${esc(hi)}</p>${paras.map((x) => `<p style="${p}">${esc(x)}</p>`).join('')}
<p style="margin:0">Best,<br>Tyler<br>Breakline<br><a href="https://www.breaklinefishing.com/app">breaklinefishing.com/app</a></p>
</div>`;
  return { text, html };
}
const FOUNDING_SUBJECT = "You're A Breakline Founding Member: Free Through December 31";
async function runFounding(qs) {
  const from = 'Tyler at Breakline <info@breaklinefishing.com>', reply_to = 'info@breaklinefishing.com';
  if (qs.get('preview')) {
    const { text, html } = foundingMessage('Garrett');
    await sendEmail({ to: ['info@breaklinefishing.com'], subject: `[Preview] ${FOUNDING_SUBJECT}`, html, text, from, reply_to });
    return { preview: 'sent to info@breaklinefishing.com' };
  }
  if (qs.get('go') !== '1' || Date.now() > Date.parse('2026-12-10T05:00:00Z')) return { error: 'not open' };
  const due = (await sbAdmin('rpc/founding_recipients', { method: 'POST', body: '{}' })) || [];
  const sent = [], failed = [];
  for (const u of due.slice(0, 50)) {
    if (!u.email) continue;
    const claimed = await sbAdmin(`profiles?id=eq.${u.id}&founding_at=is.null`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ founding_at: new Date().toISOString() }),
    });
    if (!claimed?.length) continue;
    try {
      const { text, html } = foundingMessage((u.first_name || '').trim());
      await sendEmail({ to: [u.email], subject: FOUNDING_SUBJECT, html, text, from, reply_to });
      sent.push(u.id);
    } catch (e) {
      console.error('founding', u.id, String(e).slice(0, 200));
      await sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ founding_at: null }) });
      failed.push(u.id);
    }
  }
  return { due: due.length, sent: sent.length, failed: failed.length };
}

// One-time "your account is free" note for people Tyler comps by hand (free_accounts.welcome_pending, schema v48).
// ?job=welcome&dry=1 lists what would go out; &go=1 sends, claiming each row first so nobody gets it twice.
function welcomeMessage(u) {
  const first = (u.first_name || '').trim(), hi = first ? `Hi ${first},` : 'Hi,';
  const port = String(u.home_port || '').replace(/\s*\(.*\)\s*$/, '').trim();
  const paras = [
    "Thanks for signing up for Breakline. I've set your account up as free for good, AI assistant included. No trial and no card" +
      (u.founding ? ', so ignore the "through December 31" in my earlier email.' : '.'),
    ...(u.paid ? ["You don't need the subscription you started, either. Payments aren't live yet, so you weren't charged anything."] : []),
    ...(u.confirmed ? [] : ["One thing: you should have a confirmation email from Breakline. Click the link in it to finish setting up, then sign in at breaklinefishing.com/app. If it didn't show up, check spam or reply here and I'll sort it out."]),
    `If it helps you find fish${port ? ` out of ${port}` : ''} and you post a screenshot now and then, great. And if anything looks off or you'd change something, just reply here. It comes straight to me.`,
  ];
  const text = [hi, '', ...paras.flatMap((x) => [x, '']), 'Best,', 'Tyler', 'Breakline', 'https://www.breaklinefishing.com/app'].join('\n');
  const p = 'margin:0 0 14px;';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:560px">
<p style="${p}">${esc(hi)}</p>${paras.map((x) => `<p style="${p}">${esc(x)}</p>`).join('')}
<p style="margin:0">Best,<br>Tyler<br>Breakline<br><a href="https://www.breaklinefishing.com/app">breaklinefishing.com/app</a></p>
</div>`;
  return { text, html };
}
const WELCOME_SUBJECT = 'Your Breakline Account Is Free';
async function runWelcome(qs) {
  const from = 'Tyler at Breakline <info@breaklinefishing.com>', reply_to = 'info@breaklinefishing.com';
  const due = (await sbAdmin('rpc/welcome_due', { method: 'POST', body: '{}' })) || [];
  if (qs.get('dry')) return { due: due.map((u) => ({ first: u.first_name, port: u.home_port, confirmed: u.confirmed, founding: u.founding, paid: u.paid, text: welcomeMessage(u).text })) };
  if (qs.get('go') !== '1') return { error: 'add go=1 or dry=1' };
  const sent = [], failed = [];
  for (const u of due.slice(0, 20)) {
    const key = encodeURIComponent(u.email);
    const claimed = await sbAdmin(`free_accounts?email=eq.${key}&welcomed_at=is.null`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ welcomed_at: new Date().toISOString(), welcome_pending: false }),
    });
    if (!claimed?.length) continue;
    try {
      const { text, html } = welcomeMessage(u);
      await sendEmail({ to: [u.email], subject: WELCOME_SUBJECT, html, text, from, reply_to });
      sent.push(u.first_name || '?');
    } catch (e) {
      console.error('welcome', String(e).slice(0, 200));
      await sbAdmin(`free_accounts?email=eq.${key}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ welcomed_at: null, welcome_pending: true }) });
      failed.push(u.first_name || '?');
    }
  }
  return { due: due.length, sent, failed };
}

// GET ?job=unsub: the one-click "stop these emails" links in the outlook emails
export async function GET(request) {
  const qs = new URL(request.url).searchParams;
  // GET ?job=water&port=&sp=&run=[&lo=&hi=]: today's water for the fishing score (api/_fishwater.js). Public chart
  // data only (no user data), cached at the CDN for 30 minutes per port/species/run.
  if (qs.get('job') === 'water') {
    const r = await fishWater({ port: qs.get('port'), sp: qs.get('sp'), run: qs.get('run'), lo: qs.get('lo'), hi: qs.get('hi') })
      .catch((e) => ({ none: 'error', err: String(e).slice(0, 120) }));
    return new Response(JSON.stringify(r), { headers: { 'Content-Type': 'application/json', 'Cache-Control': r.err ? 'no-store' : 'public, max-age=600, s-maxage=1800, stale-while-revalidate=3600' } });
  }
  // GET ?job=daycohort (v451): how patient and how fast everyone's tracked days were, as two sorted lists of numbers and
  // nothing else (no ids, places or dates), so the day wrapped can say "more patient than 70% of Breakline anglers".
  // Empty until there are 10+ days from 5+ anglers. Cached at the CDN for 6 hours.
  if (qs.get('job') === 'daycohort') {
    let out = { n: 0 };
    try {
      const rows = await sbAdmin('trips?select=user_id,track&ended_at=not.is.null&order=started_at.desc&limit=400');
      const S = rows.map((r) => ({ u: r.user_id, s: globalThis.BLDay.stats((r.track || []).map((p) => [p[0] * 1000, p[1], p[2], p[3]])) })).filter((x) => x.s && x.s.hrs >= 1);
      if (S.length >= 10 && new Set(S.map((x) => x.u)).size >= 5) {
        const col = (k) => S.map((x) => x.s[k]).filter((v) => v != null).sort((a, b) => a - b);
        out = { n: S.length, sit: col('sit'), top: col('top'), nm: col('nm'), turns: col('turns') };
      } else out = { n: S.length };
    } catch (e) { console.error('daycohort', String(e).slice(0, 200)); }
    return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600, s-maxage=21600' } });
  }
  if (qs.get('job') === 'wrapped') {
    const user = await userFrom(request);
    if (!user || !env.SUPABASE_SECRET_KEY) return json({ error: 'Sign in to see your Wrapped.' }, 401);
    const y = Math.max(2026, Math.min(new Date().getUTCFullYear(), +qs.get('year') || new Date().getUTCFullYear()));
    if (!wrappedOpen(user, y)) return json({ error: 'Breakline Wrapped arrives with the 2027 season.' }, 403);
    try { const W = await wrappedFor(user.id, y); return new Response(JSON.stringify({ ...W, cards: wrappedCards(W) }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } }); }
    catch (e) { console.error('wrapped', String(e).slice(0, 200)); return json({ error: "Couldn't build your Wrapped right now. Try again in a minute." }, 500); }
  }
  if (qs.get('job') !== 'unsub' || !env.SUPABASE_SECRET_KEY) return new Response('Not found', { status: 404 });
  const r = await unsubscribe(qs).catch(() => ({ ok: false }));
  return new Response(unsubPage(r), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export async function POST(request) {
  if (!env.SUPABASE_SECRET_KEY || !env.RESEND_API_KEY) return json({ error: 'not_configured' }, 503);
  {
    // ?job=outlook: good-day alerts + reports (api/_outlook.js). Previews (?force=weekly&only=<user id>) go to our inbox only.
    const qs = new URL(request.url).searchParams;
    if (qs.get('job') === 'founding') return json(await runFounding(qs));
    if (qs.get('job') === 'welcome') return json(await runWelcome(qs));
    // ?job=lapse&preview=1: every email of the trial-ended flow to our inbox. &dry=1[&at=ISO]: who would get what (sends nothing)
    if (qs.get('job') === 'lapse') return json(qs.get('preview') ? await lapsePreview(qs.get('step') ? +qs.get('step') : undefined) : await runLapse({ dry: true, at: qs.get('at') || undefined }));
    if (qs.get('job') === 'outlook') {
      const force = qs.get('force'), only = qs.get('only');
      if (force && (!only || !['good', 'daily', 'weekly', 'monthly', 'quarterly', 'wrapped'].includes(force))) return json({ error: 'force needs a kind and only=<user id>' }, 400);
      return json(await runOutlook({ dry: !!qs.get('dry'), html: !!qs.get('html'), at: qs.get('at') || undefined,
        ...(force ? { force, only: only || undefined, to: ['info@breaklinefishing.com'] } : {}), ...(only && !force ? { only } : {}) }));
    }
  }
  if (new URL(request.url).searchParams.get('checkin_preview')) return json(await checkinPreview());
  const qs = new URL(request.url).searchParams;
  if (qs.get('water_preview')) return json(await trialWaterPreview(qs.get('port') || undefined, qs.get('species') || undefined));
  let checkins = null;
  try { checkins = await runCheckins(); } catch (e) { console.error('checkins', String(e).slice(0, 200)); checkins = { error: true }; }
  let water = null;
  try { water = await runTrialWater(); } catch (e) { console.error('trial-water', String(e).slice(0, 200)); water = { error: true }; }
  let lapse = null;
  try { lapse = await runLapse(); } catch (e) { console.error('lapse', String(e).slice(0, 200)); lapse = { error: true }; }
  return json({ lapse: lapse && { due: lapse.due, sent: lapse.sent?.length, failed: lapse.failed?.length }, checkins, water });
}
