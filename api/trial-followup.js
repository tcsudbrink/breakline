// POST /api/trial-followup: emails anyone whose 5-day free trial ended without subscribing, once, asking why.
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

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const REASONS = [
  'The price ($100 a year for Pro, $200 with the AI assistant)',
  "It's missing an area, layer or feature you need",
  "You didn't get out on the water during the trial",
  "It was hard to use, or something didn't work",
  'You already use another app (which one?)',
];

function message(first) {
  const hi = first ? `Hi ${first},` : 'Hi,';
  const text = [hi, '',
    "Your 5-day Breakline trial ended and I noticed you didn't sign up. No hard feelings, but I'd really like to know why. I'm building Breakline myself, and every answer changes what I work on next.",
    '', 'Could you hit reply and tell me in a sentence or two? For example:',
    ...REASONS.map((r) => `- ${r}`), '',
    'Even a one-word answer helps.', '',
    'If you want to keep using it, you can subscribe any time at https://www.breaklinefishing.com/app', '',
    'Best,', 'Tyler', 'Breakline', 'info@breaklinefishing.com'].join('\n');
  const p = 'margin:0 0 14px;';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:560px">
<p style="${p}">${esc(hi)}</p>
<p style="${p}">Your 5-day Breakline trial ended and I noticed you didn't sign up. No hard feelings, but I'd really like to know why. I'm building Breakline myself, and every answer changes what I work on next.</p>
<p style="${p}">Could you hit reply and tell me in a sentence or two? For example:</p>
<ul style="margin:0 0 14px;padding-left:22px">${REASONS.map((r) => `<li style="margin:3px 0">${esc(r)}</li>`).join('')}</ul>
<p style="${p}">Even a one-word answer helps.</p>
<p style="${p}">If you want to keep using it, you can <a href="https://www.breaklinefishing.com/app">subscribe any time</a>.</p>
<p style="margin:0">Best,<br>Tyler<br>Breakline<br><a href="mailto:info@breaklinefishing.com">info@breaklinefishing.com</a></p>
</div>`;
  return { text, html };
}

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
  // ?preview=1 sends one sample (first name "Garrett") to our own inbox only, to see what customers get
  if (new URL(request.url).searchParams.get('preview')) {
    const { text, html } = message('Garrett');
    await sendEmail({ to: ['info@breaklinefishing.com'], subject: '[Preview] Quick question about Breakline', html, text,
      from: 'Tyler at Breakline <info@breaklinefishing.com>', reply_to: 'info@breaklinefishing.com' });
    return json({ preview: 'sent to info@breaklinefishing.com' });
  }
  const due = (await sbAdmin('rpc/trial_followups_due', { method: 'POST', body: '{}' })) || [];
  const sent = [], failed = [];
  for (const u of due.slice(0, 20)) {
    if (!u.email) continue;
    // claim the row first so two overlapping runs can't both send
    const claimed = await sbAdmin(`profiles?id=eq.${u.id}&trial_followup_at=is.null`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ trial_followup_at: new Date().toISOString() }),
    });
    if (!claimed?.length) continue;
    try {
      const { text, html } = message((u.first_name || '').trim());
      await sendEmail({ to: [u.email], subject: 'Quick question about Breakline', html, text,
        from: 'Tyler at Breakline <info@breaklinefishing.com>', reply_to: 'info@breaklinefishing.com' });
      sent.push(u.id);
    } catch (e) {
      console.error('trial-followup', u.id, String(e).slice(0, 200));
      await sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ trial_followup_at: null }) });
      failed.push(u.id);
    }
  }
  return json({ due: due.length, sent: sent.length, failed: failed.length, checkins, water });
}
