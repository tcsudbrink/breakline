// Subscriptions bought inside the iPhone and Android apps (v348). Apple / Google take the money, RevenueCat checks the
// receipts, and this writes the same public.subscriptions row Stripe writes, so access works the same everywhere.
//   POST /api/account?op=store         (signed in) the app calls it right after a purchase or restore
//   POST /api/account?op=store-hook    RevenueCat's webhook: purchases, renewals, cancellations, refunds, expirations
// Either way we ask RevenueCat what the account holds now instead of trusting the message (their own advice).
// Vercel env: REVENUECAT_SECRET_KEY (sk_..., server only), REVENUECAT_WEBHOOK_AUTH (the header value typed into RevenueCat).
// Sandbox purchases count too: Apple's and Google's reviewers and our own testers buy in the sandbox.
import crypto from 'node:crypto';
import { env, json, sbAdmin, sendEmail, subscriptionRow, saveSubscription } from './_lib.js';

const LIVE = ['active', 'trialing', 'past_due'];
const STORES = { app_store: 'app_store', mac_app_store: 'app_store', play_store: 'play_store' };
export const storeName = (s) => (s === 'app_store' ? 'the App Store' : s === 'play_store' ? 'Google Play' : '');
export const inStore = (row) => !!storeName(row?.store);
export const liveInStore = (row) => inStore(row) && LIVE.includes(row.status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// RevenueCat's answer -> our row (null = never bought anything in a store)
export function pickStore(subscriber, now = Date.now()) {
  const t = (x) => (x ? Date.parse(x) : 0);
  const all = Object.entries(subscriber?.subscriptions || {}).filter(([, s]) => STORES[s.store]).map(([id, s]) => {
    const paid = t(s.expires_date), end = Math.max(paid, t(s.grace_period_expires_date)), live = !s.refunded_at && end > now;
    return {
      plan: /pro_ai/.test(`${id} ${s.product_plan_identifier || ''}`) ? 'pro_ai' : 'pro',
      status: !live ? 'canceled' : paid <= now ? 'past_due' : 'active',      // past the paid date but in the store's grace period: card failed
      current_period_end: end ? new Date(end).toISOString() : null,
      cancel_at_period_end: live && !!s.unsubscribe_detected_at && !s.billing_issues_detected_at,
      store: STORES[s.store], live, end, sandbox: !!s.is_sandbox,
    };
  });
  // right after an upgrade both plans can look live for a moment: the bigger one wins
  all.sort((a, b) => b.live - a.live || (a.live ? (b.plan === 'pro_ai') - (a.plan === 'pro_ai') : 0) || b.end - a.end);
  return all[0] || null;
}

export async function syncStore(uid) {
  const r = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(uid)}`, { headers: { Authorization: `Bearer ${env.REVENUECAT_SECRET_KEY}` } });
  if (!r.ok) throw new Error(`revenuecat ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const s = pickStore((await r.json()).subscriber), row = await subscriptionRow(uid);
  // a website subscription or gift that's still running is never overwritten
  if (row && !inStore(row) && LIVE.includes(row.status)) { if (s?.live) console.error('paid twice: website and store', uid); return row; }
  if (!s) {                                                                  // bought here before, but it has moved to another account
    if (!liveInStore(row)) return row;
    await saveSubscription({ user_id: uid, plan: row.plan, status: 'canceled', cancel_at_period_end: false, store: row.store });
    return { ...row, status: 'canceled' };
  }
  if (!s.live && !inStore(row) && row) return row;                           // an old store plan says nothing new about a website customer
  const save = { user_id: uid, plan: s.plan, status: s.status, current_period_end: s.current_period_end, cancel_at_period_end: s.cancel_at_period_end, store: s.store };
  try { await saveSubscription(save); } catch (e) { if (/23503/.test(String(e))) return null; throw e; }   // the account was deleted
  return save;
}

export async function storeSync(user) {
  if (!env.REVENUECAT_SECRET_KEY || !env.SUPABASE_SECRET_KEY) return json({ error: 'not_configured' }, 503);
  try { const s = await syncStore(user.id); return json({ plan: s?.plan || null, status: s?.status || null }); }
  catch (e) { console.error('store sync', user.id, String(e).slice(0, 300)); return json({ error: 'Could not check your subscription. Try again in a minute.' }, 502); }
}

const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function alertOwner(ev, uid) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_TO) return;
  const p = (await sbAdmin(`profiles?id=eq.${uid}&select=first_name,last_name,email,phone,home_port`).catch(() => null))?.[0];
  const name = [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.email || '(no name)', test = ev.environment !== 'PRODUCTION';
  const plan = /pro_ai/.test(ev.product_id || '') ? 'Pro + AI' : 'Pro', where = storeName(STORES[String(ev.store).toLowerCase()]) || ev.store;
  const rows = [['Name', name], ['Email', p?.email], ['Phone', p?.phone], ['Home port', p?.home_port], ['Plan', plan], ['Bought in', where],
    ['Price', ev.price_in_purchased_currency != null ? `${ev.price_in_purchased_currency} ${ev.currency || ''} (before the store's cut)` : ''], ['Mode', test ? 'TEST (no money moved)' : 'LIVE (real money)']].filter(([, v]) => v);
  await sendEmail({ to: env.NOTIFY_TO.split(',').map((x) => x.trim()).filter(Boolean), from: env.NOTIFY_FROM || 'Breakline <signups@breaklinefishing.com>', key: `store-${ev.id}`,
    subject: `${test ? '[TEST] ' : ''}New Breakline subscription in ${where}: ${name}, ${plan}`,
    html: `<h2 style="font-family:Arial,sans-serif">New subscription in ${esc(where)}</h2><table style="font-family:Arial,sans-serif;font-size:15px;border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:#666">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table>`,
    text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') }).catch((e) => console.error('store alert', String(e).slice(0, 200)));
}

// v356: someone cancelled, on the website or in a store. why = what Stripe / the store gave as the reason, if anything.
export async function cancelAlert({ uid, plan, where, until, live, why, key }) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_TO) return;
  const p = (await sbAdmin(`profiles?id=eq.${uid}&select=first_name,last_name,email,phone,home_port,created_at`).catch(() => null))?.[0];
  const name = [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.email || '(no name)', day = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium' });
  const on = until && Date.parse(until) > Date.now();
  const rows = [['Name', name], ['Email', p?.email], ['Phone', p?.phone], ['Home port', p?.home_port], ['Plan', plan === 'pro_ai' ? 'Pro + AI' : 'Pro'], ['Bought', where],
    ['Access', on ? `keeps it until ${day(until)}` : 'has ended'], ['Reason', why], ['Signed up', p?.created_at ? day(p.created_at) : ''], ['Mode', live ? 'LIVE' : 'TEST (no real money)']].filter(([, v]) => v);
  await sendEmail({ to: env.NOTIFY_TO.split(',').map((x) => x.trim()).filter(Boolean), from: env.NOTIFY_FROM || 'Breakline <signups@breaklinefishing.com>', key,
    subject: `${live ? '' : '[TEST] '}Breakline cancellation: ${name}, ${plan === 'pro_ai' ? 'Pro + AI' : 'Pro'}`,
    html: `<h2 style="font-family:Arial,sans-serif">Subscription cancelled</h2><table style="font-family:Arial,sans-serif;font-size:15px;border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:#666">${k}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table>`,
    text: rows.map(([k, v]) => `${k}: ${v}`).join('\n') }).catch((e) => console.error('cancel alert', String(e).slice(0, 200)));
}
const WHY = { UNSUBSCRIBE: 'they cancelled', BILLING_ERROR: 'their payment failed', CUSTOMER_SUPPORT: 'refunded', PRICE_INCREASE: 'did not accept a price change', DEVELOPER_INITIATED: 'cancelled from our side' };

export async function storeHook(request) {
  if (!env.REVENUECAT_SECRET_KEY || !env.REVENUECAT_WEBHOOK_AUTH || !env.SUPABASE_SECRET_KEY) return json({ error: 'not_configured' }, 503);
  if (!same(request.headers.get('authorization'), env.REVENUECAT_WEBHOOK_AUTH)) return json({ error: 'bad authorization' }, 401);
  const ev = (await request.json().catch(() => ({})))?.event || {};
  if (ev.type === 'TEST') return json({ ok: true, test: true });
  const ids = [...new Set([ev.app_user_id, ev.original_app_user_id, ...(ev.aliases || []), ...(ev.transferred_from || []), ...(ev.transferred_to || [])])].filter((x) => UUID.test(x || '')).slice(0, 10);
  try {
    const held = []; for (const id of ids) held.push(await syncStore(id));
    if (ev.type === 'INITIAL_PURCHASE' && ids[0]) await alertOwner(ev, ids[0]);
    // an upgrade also "cancels" the old plan: only when what they hold now is ending or over
    const row = held[0];
    if (ev.type === 'CANCELLATION' && ids[0] && inStore(row) && !(LIVE.includes(row.status) && !row.cancel_at_period_end && row.status !== 'past_due')) await cancelAlert({ uid: ids[0], plan: row.plan, where: `in ${storeName(row.store)}`,
      until: LIVE.includes(row.status) ? row.current_period_end : null, live: ev.environment === 'PRODUCTION', why: WHY[ev.cancel_reason] || '', key: `store-${ev.id}` });
    return json({ ok: true, n: ids.length });
  } catch (e) { console.error('store hook', ev.type, String(e).slice(0, 300)); return json({ error: 'failed' }, 500); }   // RevenueCat retries
}
