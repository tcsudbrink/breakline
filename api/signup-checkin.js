// POST /api/signup-checkin: a personal "how's it going?" email from Tyler about 3 hours after someone signs up, once each.
// The prefetch Action calls this every run (about every 10 minutes). It only emails people the database says are due
// (public.checkins_due(), supabase/schema.sql v50): signed up 3-30 hours ago, not on free_accounts, not yet checked in.
// Two versions: they've opened the app since signing up (ask how it's going + one tip for their home port), or they
// haven't / never confirmed their email (a nudge to get in). Waits for 8 AM-8 PM their time (guessed from where they
// were looking on the chart, else their home port, else Eastern). Replies go to info@breaklinefishing.com.
import { env, json, sbAdmin, sendEmail } from './_lib.js';
import { PORT_LON } from './_ports.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const APP = 'https://www.breaklinefishing.com/app';
const FROM = 'Tyler at Breakline <info@breaklinefishing.com>';

function localHour(u, now = new Date()) {
  const lon = Number.isFinite(u.lon) ? u.lon : PORT_LON[u.home_port] ?? -76;
  return ((now.getUTCHours() + Math.round(lon / 15)) % 24 + 24) % 24;
}

function message(u) {
  const first = (u.first_name || '').trim(), hi = first ? `Hi ${first},` : 'Hi,';
  const port = (u.home_port || '').trim();
  let paras, subject;
  if (u.used) {
    subject = "How's Breakline treating you?";
    paras = [
      "Thanks for signing up for Breakline. I'm Tyler, I build it, and I wanted to check in.",
      "How's it going so far? Anything confusing, missing, or not working the way you expected? Just hit reply, it comes straight to me.",
      port
        ? `One tip if you haven't tried it yet: tap "Where to fish" and it will mark the best water within your run from ${port}, with the reasons for each spot.`
        : 'One tip if you haven\'t tried it yet: tap "Where to fish" and it will mark the best water within your run, with the reasons for each spot.',
    ];
  } else if (!u.confirmed) {
    subject = 'Getting into Breakline';
    paras = [
      "Thanks for signing up for Breakline. I'm Tyler, I build it, and I noticed you haven't confirmed your email yet, so you may not have been able to get in.",
      'Look for an email from Breakline with a confirm link (check spam or promotions too). Once you click it, you are in and your free trial is running.',
      "If it never showed up or something went wrong, just hit reply and I'll sort it out.",
    ];
  } else {
    subject = 'Getting started with Breakline';
    paras = [
      "Thanks for signing up for Breakline. I'm Tyler, I build it, and I wanted to make sure you got in OK.",
      `When you have a minute, open ${APP} and tap "Where to fish". It will mark the best water within your run${port ? ` from ${port}` : ''}, with the reasons for each spot.`,
      'If anything is confusing or not working, just hit reply, it comes straight to me.',
    ];
  }
  const text = [hi, '', ...paras.flatMap((p) => [p, '']), 'Best,', 'Tyler', 'Breakline'].join('\n');
  const p = 'margin:0 0 14px;';
  const link = (s) => esc(s).replace(APP, `<a href="${APP}">${APP.replace('https://', '')}</a>`);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:560px">
<p style="${p}">${esc(hi)}</p>
${paras.map((x) => `<p style="${p}">${link(x)}</p>`).join('\n')}
<p style="margin:0">Best,<br>Tyler<br>Breakline</p>
</div>`;
  return { subject, text, html };
}

export async function POST(request) {
  if (!env.SUPABASE_SECRET_KEY || !env.RESEND_API_KEY) return json({ error: 'not_configured' }, 503);
  // ?preview=1 sends all three versions (first name "Jake", Oregon Inlet) to our own inbox only
  if (new URL(request.url).searchParams.get('preview')) {
    const base = { first_name: 'Jake', home_port: 'Oregon Inlet' };
    const kinds = [['used the app', { used: true, confirmed: true }], ['confirmed, never opened the app', { used: false, confirmed: true }], ['never confirmed email', { used: false, confirmed: false }]];
    for (const [label, k] of kinds) {
      const { subject, text, html } = message({ ...base, ...k });
      await sendEmail({ to: ['info@breaklinefishing.com'], subject: `[Preview: ${label}] ${subject}`, html, text, from: FROM, reply_to: 'info@breaklinefishing.com' });
    }
    return json({ preview: 'sent 3 versions to info@breaklinefishing.com' });
  }
  const due = (await sbAdmin('rpc/checkins_due', { method: 'POST', body: '{}' })) || [];
  const sent = [], failed = [], held = [];
  for (const u of due.slice(0, 20)) {
    if (!u.email) continue;
    const h = localHour(u);
    if (h < 8 || h >= 20) { held.push(u.id); continue; }       // overnight there: try again on a later run
    const claimed = await sbAdmin(`profiles?id=eq.${u.id}&checkin_at=is.null`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ checkin_at: new Date().toISOString() }),
    });
    if (!claimed?.length) continue;
    try {
      const { subject, text, html } = message(u);
      await sendEmail({ to: [u.email], subject, html, text, from: FROM, reply_to: 'info@breaklinefishing.com' });
      sent.push(u.id);
    } catch (e) {
      console.error('signup-checkin', u.id, String(e).slice(0, 200));
      await sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ checkin_at: null }) });
      failed.push(u.id);
    }
  }
  return json({ due: due.length, sent: sent.length, held: held.length, failed: failed.length });
}
