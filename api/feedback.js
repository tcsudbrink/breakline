// POST /api/feedback { kind, message, email?, name?, page?, website? }: feature ideas and bug reports from the
// website (/feedback) and the app (Settings > Feedback). Saves each one in public.feedback (supabase/schema.sql v43)
// and emails it to info@breaklinefishing.com with Reply-To set to the sender, so hitting Reply answers them.
// Signed-in senders (Bearer token) are identified from their account; everyone else must give an email.
// "website" is a hidden honeypot field: bots fill it, people don't.
import { env, json, sbAdmin, sendEmail, userFrom } from './_lib.js';

const KINDS = { idea: 'Feature idea', bug: 'Bug report', question: 'Question', other: 'Other' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const q = (v) => encodeURIComponent(`"${String(v).replace(/["\\]/g, '')}"`);   // quoted PostgREST value

export async function POST(request) {
  if (!env.SUPABASE_SECRET_KEY || !env.RESEND_API_KEY) return json({ error: 'not_configured' }, 503);
  let b;
  try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  if (b.website) return json({ ok: true });                       // honeypot: pretend it worked
  const kind = KINDS[b.kind] ? b.kind : 'other';
  const message = String(b.message || '').trim().slice(0, 5000);
  if (message.length < 3) return json({ error: 'Tell us a little more.' }, 400);

  const user = await userFrom(request).catch(() => null);
  let email = String(b.email || '').trim().slice(0, 200), name = String(b.name || '').trim().slice(0, 120);
  if (user) {
    email = user.email || email;
    const p = (await sbAdmin(`profiles?id=eq.${user.id}&select=first_name,last_name`).catch(() => null))?.[0];
    name = [p?.first_name, p?.last_name].filter(Boolean).join(' ') || name;
  }
  if (!EMAIL.test(email)) return json({ error: 'Add your email so we can get back to you.' }, 400);

  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim().slice(0, 60);
  const since = new Date(Date.now() - 10 * 60e3).toISOString();
  const recent = await sbAdmin(`feedback?select=id&created_at=gt.${since}&or=(email.eq.${q(email)},ip.eq.${q(ip || 'none')})`);
  if (recent.length >= 5) return json({ error: 'Thanks! That is a lot at once. Try again in a few minutes, or email info@breaklinefishing.com.' }, 429);

  const page = String(b.page || '').slice(0, 300), ua = (request.headers.get('user-agent') || '').slice(0, 300);
  const row = (await sbAdmin('feedback', {
    method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ kind, message, email, name: name || null, user_id: user?.id || null, page, ua, ip }),
  }))?.[0];

  const label = KINDS[kind], who = name ? `${name} <${email}>` : email, first = message.split('\n')[0].slice(0, 70);
  const rows = [['From', who], ['Account', user ? 'Signed in' : 'Not signed in'], ['Sent from', page], ['Device', ua]];
  try {
    await sendEmail({
      to: ['info@breaklinefishing.com'], reply_to: email,
      from: 'Breakline Feedback <info@breaklinefishing.com>',
      subject: `[${label}] ${first}${message.length > first.length ? '…' : ''}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:640px">
<p style="margin:0 0 6px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#777">${esc(label)}</p>
<div style="white-space:pre-wrap;border-left:3px solid #35c2ff;padding:6px 0 6px 14px;margin:0 0 16px">${esc(message)}</div>
<table style="font-size:13px;color:#555;border-collapse:collapse">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#888">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
<p style="font-size:12px;color:#888;margin-top:14px">Hit Reply to answer ${esc(name || 'them')} directly. Saved in Supabase &gt; feedback${row ? ` (#${row.id})` : ''}.</p></div>`,
      text: `${label}\n\n${message}\n\n${rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}`,
    });
  } catch (e) { console.error('feedback email', String(e).slice(0, 200)); }   // it's saved either way
  return json({ ok: true });
}
