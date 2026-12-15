// POST /api/checkout {plan: 'pro' | 'pro_ai'} -> { url }
//   No live subscription: a Stripe Checkout page for that plan ($100/yr Pro or $200/yr Pro + AI).
//   {gift: true, ...} buys a year for someone else and {redeem: 'CODE'} uses one: both in _gift.js.
//   Already on Pro and asking for Pro + AI: switches the existing subscription's price in place and charges the
//   prorated difference now (no second subscription), then sends them back to the app like a new checkout.
import { buy, issue, redeem, Plain } from './_gift.js';
import { liveInStore, storeName } from './_store.js';
import { ready, json, userFrom, subscriptionRow, stripe, origin, PLANS, STRIPE_LIVE } from './_lib.js';

const LIVE = ['active', 'trialing', 'past_due'];

// GET /api/checkout -> { live }: can people actually pay right now? True only with a live secret key (the
// prices follow the key, see _lib.js). The app's Jan 1 paywall waits for this, so
// nobody is locked out on a paywall that can't take their money if the switch to live Stripe slips.
export async function GET(request) {
  const card = new URL(request.url).searchParams.get('gift');
  if (card != null) return gift(() => issue(card));
  const live = ready() && STRIPE_LIVE;
  return Response.json({ live }, { headers: { 'Cache-Control': 'no-store', 'CDN-Cache-Control': 'public, s-maxage=300' } });
}

async function gift(fn) {
  const no = { 'Cache-Control': 'no-store' };
  if (!ready()) return Response.json({ error: 'Gifts are not switched on yet.' }, { status: 503, headers: no });
  try { return Response.json(await fn(), { headers: no }); } catch (e) {
    if (e instanceof Plain) return Response.json({ error: e.message }, { status: 400, headers: no });
    console.error('gift', e);
    return Response.json({ error: 'Something went wrong on our side. Try again in a minute, or email info@breaklinefishing.com.' }, { status: 500, headers: no });
  }
}

export async function POST(request) {
  if (!ready()) return json({ error: 'not_configured' }, 503);
  const body = await request.json().catch(() => ({}));
  if (body?.gift) return gift(async () => ({ url: await buy(body, origin(request)) }));
  const user = await userFrom(request);
  if (!user) return json({ error: 'Sign in first.' }, 401);
  if (body?.redeem != null) return gift(() => redeem(user, body.redeem));
  const plan = body?.plan === 'pro_ai' ? 'pro_ai' : 'pro';
  const price = PLANS[plan].price();
  if (!price) return json({ error: 'That plan is not switched on yet.' }, 503);
  try {
    const sub = await subscriptionRow(user.id);
    const base = origin(request);
    if (liveInStore(sub)) return json({ error: `Your plan is billed by ${storeName(sub.store)}. Change it in the Breakline app on your phone.` }, 409);
    if (sub?.stripe_subscription_id && LIVE.includes(sub.status)) {
      if (sub.status === 'trialing') return json({ error: 'Your year is a gift, so there is nothing to pay. To add the AI assistant, email info@breaklinefishing.com.' }, 409);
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
    // v340: ?promo=CODE from the trial-ended Email 5 (a single-use 10% code) comes in as body.promo and is applied up front;
    // anything not a live code just falls back to the normal "Add promotion code" box
    const promo = String(body?.promo || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    const disc = promo && (await stripe('promotion_codes', { code: promo, active: 'true', limit: 1 }, 'GET').catch(() => null))?.data?.[0]?.id;
    const session = await stripe('checkout/sessions', {
      mode: 'subscription',
      line_items: { 0: { price, quantity: 1 } },
      client_reference_id: user.id,
      ...(sub?.stripe_customer_id ? { customer: sub.stripe_customer_id } : { customer_email: user.email }),
      subscription_data: { metadata: { user_id: user.id, plan } },
      metadata: { user_id: user.id, plan },
      ...(disc ? { discounts: { 0: { promotion_code: disc } } } : { allow_promotion_codes: 'true' }),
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
