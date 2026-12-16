// POST /api/signup-notify { user_id }: emails the owner when someone creates a Breakline account.
// Supabase calls this from a database trigger (pg_net) the moment a profile row is created.
// No shared secret: it only ever emails about a real account made in the last 15 minutes, and only once
// (profiles.notified_at), so a stranger calling it can't spam or learn anything. A failed try is retried (api/_signup.js).
// Vercel env vars: RESEND_API_KEY (Resend), NOTIFY_TO (comma-separated addresses), optional NOTIFY_FROM.
//
// The same endpoint also takes Resend's webhook (email.bounced / email.complained), so the owner hears when a
// sign-up or sign-in email to a customer bounces (usually a mistyped address). Resend signs it with Svix:
// RESEND_WEBHOOK_SECRET (whsec_...) checks the signature. (Kept in this file: Vercel Hobby caps us at 12 functions.)
import crypto from 'node:crypto';
import { env, json, sbAdmin, sendEmail } from './_lib.js';
import { FIELDS, notifyOwner } from './_signup.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function POST(request) {
  if (request.headers.get('svix-id')) return resendEvent(request);
  if (!env.SUPABASE_SECRET_KEY) return json({ error: 'not_configured' }, 503);
  let id;
  try { id = (await request.json()).user_id; } catch (e) { return json({ error: 'bad request' }, 400); }
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return json({ error: 'bad id' }, 400);
  const p = (await sbAdmin(`profiles?id=eq.${id}&select=${FIELDS}`))?.[0];
  if (!p) return json({ error: 'no such account' }, 404);
  if (p.notified_at) return json({ ok: true, already: true });
  if (Date.now() - Date.parse(p.created_at) > 15 * 60e3) return json({ error: 'too old' }, 409);
  if (!env.RESEND_API_KEY || !env.NOTIFY_TO) { console.warn('signup-notify: RESEND_API_KEY / NOTIFY_TO not set'); return json({ error: 'email not configured' }, 503); }

  try { await notifyOwner(p); } catch (e) { console.error('signup-notify', String(e).slice(0, 300)); return json({ error: 'send failed' }, 502); }   // retrySignups() picks it up
  return json({ ok: true });
}

// ---------- Resend webhook: tell the owner when a customer email bounces ----------
function svixOk(raw, h, secret) {
  const id = h.get('svix-id'), ts = h.get('svix-timestamp'), sig = h.get('svix-signature') || '';
  if (!id || !ts || Math.abs(Date.now() / 1000 - +ts) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const want = crypto.createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest();
  return sig.split(' ').some((p) => {
    const b = Buffer.from(p.split(',')[1] || '', 'base64');
    return b.length === want.length && crypto.timingSafeEqual(b, want);
  });
}

const WHAT = { 'email.bounced': 'bounced', 'email.complained': 'was marked as spam' };

async function resendEvent(request) {
  const raw = await request.text();
  if (!env.RESEND_WEBHOOK_SECRET) { console.warn('resend webhook: RESEND_WEBHOOK_SECRET not set'); return json({ error: 'not_configured' }, 503); }
  if (!svixOk(raw, request.headers, env.RESEND_WEBHOOK_SECRET)) return json({ error: 'bad signature' }, 401);
  let ev;
  try { ev = JSON.parse(raw); } catch (e) { return json({ error: 'bad json' }, 400); }
  const what = WHAT[ev.type];
  if (!what) return json({ ok: true, ignored: ev.type });
  const d = ev.data || {};
  const to = [].concat(d.to || []).filter(Boolean);
  // our own notices to the owner bouncing would just loop; skip anything sent to NOTIFY_TO
  const mine = (env.NOTIFY_TO || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!to.length || to.every((t) => mine.includes(String(t).toLowerCase()))) return json({ ok: true, ignored: 'owner' });

  // once per email per event (Resend retries until it gets a 2xx)
  if (env.SUPABASE_SECRET_KEY) {
    const ins = await sbAdmin('email_events?on_conflict=email_id,type', {
      method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ email_id: d.email_id || request.headers.get('svix-id'), type: ev.type, recipient: to.join(', '), subject: d.subject || null,
        reason: [d.bounce?.type, d.bounce?.subType, d.bounce?.message].filter(Boolean).join(' / ') || null }),
    }).catch((e) => { console.error('email_events', e.message); return [{}]; });
    if (Array.isArray(ins) && !ins.length) return json({ ok: true, already: true });
  }

  const who = env.SUPABASE_SECRET_KEY
    ? (await sbAdmin(`profiles?email=eq.${encodeURIComponent(String(to[0]).toLowerCase())}&select=first_name,last_name,full_name,email,phone,home_port,created_at`).catch(() => []))?.[0]
    : null;
  const name = who ? ([who.first_name, who.last_name].filter(Boolean).join(' ') || who.full_name) : '';
  const reason = [d.bounce?.type, d.bounce?.subType].filter(Boolean).join(', ');
  const rows = [['Sent to', to.join(', ')], ['Email', d.subject], ['Why', reason], ['Details', d.bounce?.message],
    ['Name', name], ['Phone', who?.phone], ['Home port', who?.home_port],
    ['Signed up', who?.created_at && new Date(who.created_at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET']];
  const tip = ev.type === 'email.bounced'
    ? (who ? 'They never got this email, so they cannot confirm their account or sign in. The address is probably mistyped: reach them by phone if you have it and have them sign up again with the right address.'
           : 'No Breakline account matches this address (it may be a typo they already fixed, or a water alert to an old address).')
    : 'They marked a Breakline email as spam. Resend will stop sending to them.';
  await sendEmail({
    from: env.NOTIFY_FROM || 'Breakline <signups@breaklinefishing.com>',
    to: mine,
    subject: `Breakline email ${what}: ${to.join(', ')}${name ? ` (${name})` : ''}`,
    html: `<h2 style="font-family:Arial,sans-serif">A Breakline email ${what}</h2><table style="font-family:Arial,sans-serif;font-size:15px;border-collapse:collapse">${
      rows.filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:#666;vertical-align:top">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('')
    }</table><p style="font-family:Arial,sans-serif;font-size:14px">${esc(tip)}</p>`,
    text: rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n') + `\n\n${tip}`,
  });
  return json({ ok: true });
}
