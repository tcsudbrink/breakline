// The "New Breakline sign-up" email to the owner. Sent by api/signup-notify.js the moment an account is made (database trigger,
// one try), and again by retrySignups() from api/daily-recap.js?watch=1 (every 10 min) for any account whose notice never went
// out: on 2026-12-16 the trigger's one call died on a network error and the owner never heard about the sign-up.
// profiles.notified_at marks it done, and Resend's idempotency key keeps two overlapping tries to one email.
import { env, sbAdmin, sendEmail } from './_lib.js';

export const FIELDS = 'id,first_name,last_name,full_name,email,phone,home_port,signup_source,created_at,notified_at';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Founding month: trials run through Dec 31 (midnight ET) or 5 days, whichever is later. Same rule as public.trial_ends_at().
function trialLine(created) {
  const end = Math.max(Date.parse(created) + 5 * 864e5, Date.parse('2027-01-01T05:00:00Z'));
  return `Free through ${new Date(end - 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric' })}.`;
}

export async function notifyOwner(p) {
  const name = [p.first_name, p.last_name].filter(Boolean).join(' ') || p.full_name || '(no name)';
  const src = p.signup_source || {};
  const from = [src.utm_source, src.utm_campaign, src.utm_term].filter(Boolean).join(' / ') || (src.gclid ? 'Google Ads' : src.ref || 'direct');
  const rows = [['Name', name], ['Email', p.email], ['Phone', p.phone], ['Home port', p.home_port], ['Came from', from], ['Landing page', src.landing],
    ['In their words', typeof src.about === 'string' ? src.about.slice(0, 500) : ''],
    ['Signed up', new Date(p.created_at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET']].filter(([, v]) => v);
  try {
    await sendEmail({
      key: `signup-${p.id}`,
      from: env.NOTIFY_FROM || 'Breakline <signups@breaklinefishing.com>',
      to: env.NOTIFY_TO.split(',').map((s) => s.trim()).filter(Boolean),
      subject: `New Breakline sign-up: ${name}${p.home_port ? ` (${p.home_port})` : ''}`,
      html: `<h2 style="font-family:Arial,sans-serif">New Breakline sign-up</h2><table style="font-family:Arial,sans-serif;font-size:15px;border-collapse:collapse">${
        rows.map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:#666">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('')
      }</table><p style="font-family:Arial,sans-serif;font-size:13px;color:#666">${trialLine(p.created_at)} Everyone who lapses or cancels shows up in Supabase &gt; Table Editor &gt; follow_up.</p>`,
      text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    });
  } catch (e) {
    // already sent under this key, and the profile was edited since: count it as sent
    if (!/invalid_idempotent_request/.test(String(e.message))) throw e;
  }
  await sbAdmin(`profiles?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ notified_at: new Date().toISOString() }) });
}

// Accounts 2 minutes to 24 hours old with no notice. Older ones stay quiet: that would be stale news.
export async function retrySignups(now) {
  if (!env.NOTIFY_TO) return { missed: 0, sent: 0 };
  const at = (ms) => new Date(now - ms).toISOString();
  const missed = await sbAdmin(`profiles?notified_at=is.null&created_at=gte.${at(864e5)}&created_at=lte.${at(12e4)}&select=${FIELDS}&order=created_at.asc&limit=20`) || [];
  let sent = 0;
  for (const p of missed) {
    try { await notifyOwner(p); sent++; } catch (e) { console.error('signup retry', p.id, String(e).slice(0, 200)); }   // next run tries again
  }
  return { missed: missed.length, sent };
}
