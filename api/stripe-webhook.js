// POST /api/stripe-webhook: Stripe tells us when a subscription starts, renews, lapses or is cancelled.
// Stripe -> Developers -> Webhooks -> endpoint https://www.breaklinefishing.com/api/stripe-webhook with events:
//   checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted
import { issue } from './_gift.js';
import { cancelAlert, inStore, liveInStore, syncStore } from './_store.js';
import { env, json, stripe, saveSubscription, subscriptionRow, verifyStripe, planOf, sbAdmin, sendEmail } from './_lib.js';

// Email the owner (Vercel NOTIFY_TO, same list as the sign-up alerts) every time someone finishes checkout.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const et = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET';
async function checkoutAlert(o, sub, uid) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_TO) return;
  const p = uid ? (await sbAdmin(`profiles?id=eq.${uid}&select=first_name,last_name,email,phone,home_port,created_at`).catch(() => null))?.[0] : null;
  const name = [p?.first_name, p?.last_name].filter(Boolean).join(' ') || o.customer_details?.name || '(no name)';
  const plan = planOf(sub) === 'pro_ai' ? 'Pro + AI' : 'Pro';
  const amt = o.amount_total != null ? `$${(o.amount_total / 100).toFixed(2)} ${String(o.currency || 'usd').toUpperCase()}` : '';
  const rows = [['Name', name], ['Email', p?.email || o.customer_details?.email], ['Phone', p?.phone], ['Home port', p?.home_port],
    ['Plan', plan], ['Charged', amt], ['Mode', o.livemode ? 'LIVE (real money)' : 'TEST mode (no money moved)'],
    ['Signed up', p?.created_at ? et(p.created_at) : ''], ['Checked out', et(Date.now())]].filter(([, v]) => v);
  const html = `<h2 style="font-family:Arial,sans-serif">New Breakline checkout</h2><table style="font-family:Arial,sans-serif;font-size:15px;border-collapse:collapse">${
    rows.map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:#666">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table>`;
  await sendEmail({ to: env.NOTIFY_TO.split(',').map((x) => x.trim()).filter(Boolean),
    from: env.NOTIFY_FROM || 'Breakline <signups@breaklinefishing.com>',
    subject: `${o.livemode ? '' : '[TEST] '}New Breakline checkout: ${name}, ${plan}${amt ? ` (${amt})` : ''}`,
    html, text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') }).catch((e) => console.error('checkout alert', String(e).slice(0, 200)));
}

const periodEnd = (s) => {
  const t = s.current_period_end ?? s.items?.data?.[0]?.current_period_end;   // moved onto the item in newer API versions
  return t ? new Date(t * 1000).toISOString() : null;
};
async function record(sub, userId) {
  const uid = userId || sub.metadata?.user_id;
  if (!uid) { console.warn('subscription without user_id', sub.id); return; }
  // v348: an old website plan ending must not switch off one they've since bought in the App Store or Google Play
  if (!['active', 'trialing', 'past_due'].includes(sub.status) && liveInStore(await subscriptionRow(uid))) return;
  await saveSubscription({
    user_id: uid,
    store: 'stripe',
    plan: planOf(sub),                        // pro ($100) or pro_ai ($200, with Ask Breakline)
    status: sub.status,                       // active, trialing, past_due, canceled, unpaid...
    current_period_end: periodEnd(sub),
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    cancel_at_period_end: !!(sub.cancel_at_period_end || sub.cancel_at),   // cancelled, still paid up until then
  });
  // ended here but also paid for in a store while this was running: the store plan takes over
  if (!['active', 'trialing', 'past_due'].includes(sub.status) && process.env.REVENUECAT_SECRET_KEY) await syncStore(uid).catch((e) => console.error('store after stripe', String(e).slice(0, 200)));
}

export async function POST(request) {
  if (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_SECRET_KEY || !env.SUPABASE_SECRET_KEY) return json({ error: 'not_configured' }, 503);
  const raw = await request.text();
  if (!verifyStripe(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET)) return json({ error: 'bad signature' }, 400);
  const ev = JSON.parse(raw), o = ev.data?.object || {};
  try {
    if (ev.type === 'checkout.session.completed' && o.mode === 'subscription' && o.subscription) {
      const sub = await stripe(`subscriptions/${o.subscription}`, null, 'GET');
      await record(sub, o.client_reference_id || o.metadata?.user_id);
      await checkoutAlert(o, sub, o.client_reference_id || o.metadata?.user_id || sub.metadata?.user_id);
    } else if (/^checkout\.session\.(completed|async_payment_succeeded)$/.test(ev.type) && o.mode === 'payment' && o.metadata?.gift === '1') {
      await issue(o.id);                       // makes the code and emails it to the buyer
    } else if (/^customer\.subscription\.(created|updated|deleted)$/.test(ev.type)) {
      const gone = ev.type.endsWith('deleted'), uid = o.metadata?.user_id, was = uid ? await subscriptionRow(uid) : null;
      await record(gone ? { ...o, status: 'canceled' } : o);
      // v356: tell the owner once, when a running plan is first set to end (or ends without that). was = our row before this event
      if (was && !inStore(was) && was.stripe_subscription_id === o.id && ['active', 'trialing', 'past_due'].includes(was.status) && !was.cancel_at_period_end && (gone || o.cancel_at_period_end || o.cancel_at)) {
        const d = o.cancellation_details || {};
        await cancelAlert({ uid, plan: planOf(o), where: 'on the website', until: gone ? null : periodEnd(o), live: !!o.livemode, key: `stripe-${ev.id}`,
          why: [{ cancellation_requested: 'they cancelled', payment_failed: 'their payment failed', payment_disputed: 'they disputed the charge' }[d.reason], d.feedback && String(d.feedback).replace(/_/g, ' '), d.comment].filter(Boolean).join('; ') });
      }
    }
    return json({ received: true });
  } catch (e) {
    console.error('webhook', ev.type, e);
    return json({ error: 'failed' }, 500);             // Stripe retries
  }
}
