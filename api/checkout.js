// POST /api/checkout {plan: 'pro' | 'pro_ai'} -> { url }
//   No live subscription: a Stripe Checkout page for that plan ($100/yr Pro or $200/yr Pro + AI).
//   Already on Pro and asking for Pro + AI: switches the existing subscription's price in place and charges the
//   prorated difference now (no second subscription), then sends them back to the app like a new checkout.
import { ready, json, userFrom, subscriptionRow, stripe, origin, PLANS, env } from './_lib.js';

const LIVE = ['active', 'trialing', 'past_due'];

// GET /api/checkout -> { live }: can people actually pay right now? True only with a live secret key AND a live
// price set (a live key with the default test price breaks checkout). The app's Jan 1 paywall waits for this, so
// nobody is locked out on a paywall that can't take their money if the switch to live Stripe slips.
export async function GET() {
  const live = ready() && /^sk_live_/.test(env.STRIPE_SECRET_KEY || '') && /^price_/.test(env.STRIPE_PRICE_YEARLY || '');
  return Response.json({ live }, { headers: { 'Cache-Control': 'no-store', 'CDN-Cache-Control': 'public, s-maxage=300' } });
}

export async function POST(request) {
  if (!ready()) return json({ error: 'not_configured' }, 503);
  const user = await userFrom(request);
  if (!user) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  const plan = body?.plan === 'pro_ai' ? 'pro_ai' : 'pro';
  const price = PLANS[plan].price();
  if (!price) return json({ error: 'That plan is not switched on yet.' }, 503);
  try {
    const sub = await subscriptionRow(user.id);
    const base = origin(request);
    if (sub?.stripe_subscription_id && LIVE.includes(sub.status)) {
      if (sub.plan === plan) return json({ error: 'You are already on that plan.' }, 409);
      const live = await stripe(`subscriptions/${sub.stripe_subscription_id}`, null, 'GET');
      await stripe(`subscriptions/${sub.stripe_subscription_id}`, {
        items: { 0: { id: live.items.data[0].id, price } },
        proration_behavior: plan === 'pro_ai' ? 'always_invoice' : 'create_prorations',   // upgrade: charge the difference now
        metadata: { user_id: user.id, plan },
        cancel_at_period_end: 'false',
      });
      return json({ url: `${base}/app?paid=1&plan=${plan}` });     // the webhook records the new plan
    }
    const session = await stripe('checkout/sessions', {
      mode: 'subscription',
      line_items: { 0: { price, quantity: 1 } },
      client_reference_id: user.id,
      ...(sub?.stripe_customer_id ? { customer: sub.stripe_customer_id } : { customer_email: user.email }),
      subscription_data: { metadata: { user_id: user.id, plan } },
      metadata: { user_id: user.id, plan },
      allow_promotion_codes: 'true',
      billing_address_collection: 'required',
      phone_number_collection: { enabled: 'true' },
      success_url: `${base}/app?paid=1&plan=${plan}`,
      cancel_url: `${base}/app`,
    });
    return json({ url: session.url });
  } catch (e) {
    console.error('checkout', e);
    return json({ error: 'Could not open the payment page. Try again in a minute.' }, 500);
  }
}
