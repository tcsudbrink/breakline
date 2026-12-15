// POST /api/account?op=portal  -> { url } of Stripe's page for changing the card, switching plans or cancelling
// POST /api/account?op=delete  -> permanently deletes the signed-in user's Breakline account (App Store rule 5.1.1(v)):
//   1. cancels any live Stripe subscription right away, so they're never charged again;
//   2. deletes the Supabase sign-in user; every table keys off auth.users "on delete cascade", so their profile,
//      spots, routes, trips, catches, water alerts, subscription row, assistant usage and crew data go with it.
//   A plan bought in the App Store or Google Play can only be cancelled there; the app says so before deleting.
//   Billing records Stripe keeps for tax law stay in Stripe (the privacy policy says so).
// POST /api/account?op=store, ?op=store-hook -> subscriptions bought inside the phone apps: see _store.js
// (One file for all so the project stays inside Vercel's function limit.)
import { pushOp } from './_push.js';
import { storeHook, storeSync, inStore, liveInStore, storeName } from './_store.js';
import { env, ready, json, userFrom, subscriptionRow, stripe, origin, SB_URL } from './_lib.js';

async function portal(request, user) {
  if (!ready()) return json({ error: 'not_configured' }, 503);
  try {
    const sub = await subscriptionRow(user.id);
    if (liveInStore(sub)) return json({ error: `Your plan is billed by ${storeName(sub.store)}. Manage or cancel it in your phone's subscription settings.` }, 409);
    if (sub?.status === 'trialing') return json({ error: 'Your year is a gift: it never renews and there is no card to manage.' }, 409);
    if (!sub?.stripe_customer_id) return json({ error: 'No subscription found on this account.' }, 404);
    const s = await stripe('billing_portal/sessions', { customer: sub.stripe_customer_id, return_url: `${origin(request)}/app` });
    return json({ url: s.url });
  } catch (e) {
    console.error('portal', e);
    return json({ error: 'Could not open the subscription page. Try again in a minute.' }, 500);
  }
}

async function remove(user) {
  if (!env.SUPABASE_SECRET_KEY) return json({ error: 'not_configured' }, 503);
  try {
    const sub = await subscriptionRow(user.id).catch(() => null);
    if (sub?.stripe_subscription_id && !inStore(sub) && env.STRIPE_SECRET_KEY && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(sub.status)) {
      try { await stripe(`subscriptions/${sub.stripe_subscription_id}`, null, 'DELETE'); }
      catch (e) { if (!/No such subscription|canceled/i.test(String(e))) throw e; }
    }
    const r = await fetch(`${SB_URL}/auth/v1/admin/users/${user.id}`, {
      method: 'DELETE', headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` },
    });
    if (!r.ok) throw new Error(`auth delete ${r.status}: ${(await r.text()).slice(0, 200)}`);
    console.log('delete-account', user.id);
    return json({ ok: true });
  } catch (e) {
    console.error('delete-account', user.id, String(e).slice(0, 300));
    return json({ error: "Couldn't delete the account. Try again, or email info@breaklinefishing.com and we'll do it." }, 500);
  }
}

export async function POST(request) {
  const op = new URL(request.url).searchParams.get('op');
  if (op === 'store-hook') return storeHook(request);      // from RevenueCat, not from a signed-in person
  const user = await userFrom(request);
  if (!user) return json({ error: 'Sign in first.' }, 401);
  if (op === 'store') return storeSync(user);
  if (op === 'portal') return portal(request, user);
  if (op === 'delete') return remove(user);
  if (op === 'push') return pushOp(request, user, json);   // v304: notifications on this device
  return json({ error: 'unknown op' }, 400);
}
