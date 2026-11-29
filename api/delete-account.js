// POST /api/delete-account: permanently deletes the signed-in user's Breakline account (App Store rule 5.1.1(v)).
// 1. Cancels any live Stripe subscription right away, so they're never charged again.
// 2. Deletes the Supabase sign-in user; every table keys off auth.users "on delete cascade", so their profile,
//    spots, routes, trips, catches, water alerts, subscription row and crew data go with it.
// Billing records Stripe keeps for tax law stay in Stripe (the privacy policy says so).
import { env, json, userFrom, subscriptionRow, stripe, SB_URL } from './_lib.js';

export async function POST(request) {
  if (!env.SUPABASE_SECRET_KEY) return json({ error: 'not_configured' }, 503);
  const user = await userFrom(request);
  if (!user) return json({ error: 'Sign in first.' }, 401);
  try {
    const sub = await subscriptionRow(user.id).catch(() => null);
    if (sub?.stripe_subscription_id && env.STRIPE_SECRET_KEY && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(sub.status)) {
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
