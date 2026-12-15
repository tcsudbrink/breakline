// Gifts: someone pays once for a year of Breakline for another person and gets a code to print or forward.
// Nothing is kept in our database: the code is a single-use Stripe promotion code, so Stripe itself guarantees it works once.
//   buy      POST /api/checkout {gift: true, plan, to, from, note}   no sign-in; a one-time Stripe payment
//   card     GET  /api/checkout?gift=cs_...                          the code, for the page the buyer lands on
//   redeem   POST /api/checkout {redeem: 'CODE'}                     signed in; turns the code into a year
// A redeemed gift is a Stripe subscription in trial for the whole year, with no card: it can't renew or charge anyone, and it
// ends by itself. status 'trialing' is how the rest of the code knows a gift (nothing else here uses Stripe trials).
// The code is worth what was paid ($100 or $200 off once), so typing it into the normal checkout isn't a loophole either.
import crypto from 'node:crypto';
import { liveInStore, storeName } from './_store.js';
import { env, stripe, sbAdmin, sendEmail, subscriptionRow, saveSubscription, PLANS } from './_lib.js';

const VER = '2026-09-30.endive';                                    // these calls are written for this Stripe version
const st = (path, params, method, key) => stripe(path, params, method, { 'Stripe-Version': VER, ...(key ? { 'Idempotency-Key': key } : {}) });
export const LABEL = { pro: 'Pro', pro_ai: 'Pro + AI' };
const SITE = 'https://www.breaklinefishing.com';
const ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';                       // no 0/O, 1/I/L: it gets read off paper
const LEN = 12;
export class Plain extends Error {}                                  // a message meant for the person using the page
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);
export const showCode = (c) => c.match(/.{1,4}/g).join('-');
const readCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const codeFor = (id) => [...crypto.createHmac('sha256', env.STRIPE_SECRET_KEY).update(`gift:${id}`).digest()].slice(0, LEN).map((b) => ABC[b % ABC.length]).join('');

export async function buy(body, base) {
  const plan = body?.plan === 'pro_ai' ? 'pro_ai' : 'pro';
  const meta = { gift: '1', plan, to: clean(body?.to, 60), from: clean(body?.from, 60), note: clean(body?.note, 300) };
  const s = await st('checkout/sessions', {
    mode: 'payment',
    line_items: { 0: { quantity: 1, price_data: { currency: 'usd', unit_amount: PLANS[plan].usd * 100, product_data: { name: `Gift: one year of Breakline ${LABEL[plan]}`, description: 'One payment. It never renews.' } } } },
    metadata: meta,
    payment_intent_data: { description: `Gift: one year of Breakline ${LABEL[plan]}`, metadata: { gift: '1', plan } },
    allow_promotion_codes: 'true',
    billing_address_collection: 'required',
    success_url: `${base}/gift?card={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/gift`,
  });
  return s.url;
}

const PAID = ['paid', 'no_payment_required'];
// The code for a paid gift. Safe to call twice (the webhook and the buyer's page both do): one payment, one code.
export async function issue(id) {
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(id || '')) throw new Plain('That gift link is not complete. Use the one in your email.');
  let s;
  try { s = await st(`checkout/sessions/${id}`, null, 'GET'); } catch (e) { if (/no such/i.test(e.message)) throw new Plain('We can\'t find that gift. Use the link in your email.'); throw e; }
  const m = s.metadata || {};
  if (m.gift !== '1') throw new Plain('That isn\'t a gift payment.');
  if (!PAID.includes(s.payment_status)) return { pending: true };
  const plan = m.plan === 'pro_ai' ? 'pro_ai' : 'pro', coupon = `gift_${hash(s.id).slice(0, 24)}`;
  const find = async () => (await st('promotion_codes', { coupon, limit: 1 }, 'GET')).data?.[0];
  let p = await find().catch((e) => { if (/no such coupon/i.test(e.message)) return null; throw e; });
  if (!p) {
    await st('coupons', { id: coupon, amount_off: PLANS[plan].usd * 100, currency: 'usd', duration: 'once', max_redemptions: 1, name: `Gift: a year of ${LABEL[plan]}`, metadata: { gift: '1', session: s.id } })
      .catch((e) => { if (!/already exists/i.test(e.message)) throw e; });
    p = await st('promotion_codes', { promotion: { type: 'coupon', coupon }, code: codeFor(s.id), max_redemptions: 1, metadata: { gift: '1', plan, session: s.id } })
      .catch(async (e) => { const q = await find(); if (q) return q; throw e; });
  }
  const g = { code: showCode(p.code), plan, to: m.to || '', from: m.from || '', note: m.note || '', used: p.times_redeemed > 0, email: s.customer_details?.email || '' };
  if (!p.metadata?.emailed) {                                        // the mail key keeps two callers at once from both sending
    const [ok] = await Promise.all([emailBuyer(s, g), alertOwner(s, g)]);
    if (ok) await st(`promotion_codes/${p.id}`, { metadata: { emailed: '1' } }, 'POST').catch((e) => console.error('gift mailed mark', e.message));
  }
  return g;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function emailBuyer(s, g) {
  if (!env.RESEND_API_KEY || !g.email) return false;
  const card = `${SITE}/gift?card=${s.id}`, who = g.to || 'them';
  const text = `Thanks for giving Breakline.\n\nGift code: ${g.code}\nOne year of Breakline ${LABEL[g.plan]}${g.to ? ` for ${g.to}` : ''}\n\nPrint or save the gift card: ${card}\n\nTo use it: go to ${SITE}/redeem, enter the code, and create an account or sign in. It works once and does not expire. The year starts when it's redeemed, or when the free trial ends if that's later. It never renews, and no card is needed.\n\nThis email has the code in it, so don't forward it until you're ready for ${who} to see it.\n\nQuestions? Just reply.\nBreakline`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#12202e;max-width:540px"><p>Thanks for giving Breakline.</p>
<div style="border:2px solid #0b79b8;border-radius:10px;padding:18px 20px;margin:18px 0"><div style="color:#5a6b7b;font-size:14px">One year of Breakline ${LABEL[g.plan]}${g.to ? ` for ${esc(g.to)}` : ''}</div><div style="font-size:26px;font-weight:bold;letter-spacing:1px;margin-top:6px">${g.code}</div></div>
<p><a href="${card}" style="display:inline-block;background:#0b79b8;color:#fff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">Print or save the gift card</a></p>
<p><b>To use it:</b> go to <a href="${SITE}/redeem">breaklinefishing.com/redeem</a>, enter the code, and create an account or sign in. It works once and does not expire. The year starts when it's redeemed, or when the free trial ends if that's later. It never renews, and no card is needed.</p>
<p>This email has the code in it, so don't forward it until you're ready for ${esc(who)} to see it.</p><p>Questions? Just reply.<br>Breakline</p></div>`;
  return sendEmail({ key: `gift-buyer-${hash(s.id).slice(0, 32)}`, to: g.email, from: 'Breakline <info@breaklinefishing.com>', reply_to: 'info@breaklinefishing.com', subject: 'Your Breakline gift code', html, text }).then(() => true, (e) => { console.error('gift email', String(e).slice(0, 200)); return false; });
}
async function alertOwner(s, g) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_TO) return;
  const rows = [['Bought by', s.customer_details?.name], ['Email', g.email], ['Plan', `Gift, ${LABEL[g.plan]}`], ['For', g.to], ['From', g.from], ['Charged', `$${((s.amount_total || 0) / 100).toFixed(2)}`], ['Mode', s.livemode ? 'LIVE (real money)' : 'TEST mode (no money moved)'],
    ['If you refund it', 'also turn the code off in Stripe: Product catalog, Coupons']].filter(([, v]) => v);
  await sendEmail({ key: `gift-owner-${hash(s.id).slice(0, 32)}`, to: env.NOTIFY_TO.split(',').map((x) => x.trim()).filter(Boolean), from: env.NOTIFY_FROM || 'Breakline <signups@breaklinefishing.com>',
    subject: `${s.livemode ? '' : '[TEST] '}Breakline gift sold: ${LABEL[g.plan]}`, text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    html: `<table style="font-family:Arial,sans-serif;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:4px 14px 4px 0;color:#666">${k}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>` }).catch((e) => console.error('gift alert', String(e).slice(0, 200)));
}

const yearAfter = (t) => { const d = new Date(t); d.setUTCFullYear(d.getUTCFullYear() + 1); return Math.floor(d / 1000); };
const HELP = 'Email info@breaklinefishing.com and we\'ll sort it out.';
export async function redeem(user, raw) {
  const code = readCode(raw);
  if (code.length !== LEN) throw new Plain(`A gift code has ${LEN} letters and numbers. Check it and try again.`);
  const p = (await st('promotion_codes', { code, limit: 1 }, 'GET')).data?.[0];
  if (!p || p.metadata?.gift !== '1') throw new Plain('We don\'t know that code. Check it and try again.');
  const plan = p.metadata.plan === 'pro_ai' ? 'pro_ai' : 'pro', sub = await subscriptionRow(user.id);
  if (liveInStore(sub)) throw new Plain(`Your plan is billed by ${storeName(sub.store)}, so a gift can't be added to it. Use this code after that plan ends, or give it to someone else. ${HELP}`);
  const live = sub?.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(sub.status);
  if (p.times_redeemed > 0 || !p.active) {
    if (p.metadata.by === user.id) return { plan, already: true, until: sub?.current_period_end || null };
    throw new Plain(`That code has already been used. ${HELP}`);
  }
  const free = await sbAdmin(`free_accounts?email=ilike.${encodeURIComponent((user.email || '').replace(/([%_\\*])/g, '\\$1'))}&select=email`);
  if (free?.length) throw new Plain('Your account is already free, so you don\'t need this. The code still works for someone else.');
  const s = p.metadata.session ? await st(`checkout/sessions/${p.metadata.session}`, { expand: { 0: 'payment_intent.latest_charge' } }, 'GET') : null, ch = s?.payment_intent?.latest_charge;
  if (ch?.refunded || ch?.disputed) throw new Plain(`That gift was refunded, so the code no longer works. ${HELP}`);
  const use = { discounts: { 0: { promotion_code: p.id } } };         // Stripe counts the one use here, in the same step as the year
  const mark = (more = {}) => st(`promotion_codes/${p.id}`, { metadata: { by: user.id, ...more } }, 'POST').catch((e) => console.error('gift mark', e.message));
  const used = (e) => { if (/promotion code|coupon|redeem/i.test(e.message)) throw new Plain(`That code has already been used. ${HELP}`); throw e; };

  if (live && sub.status !== 'trialing') {                           // they already pay: it comes off the next renewal
    if (sub.cancel_at_period_end) throw new Plain(`Your plan is set to end on ${new Date(sub.current_period_end).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })}. Use this code after that and you'll get the full year.`);
    await st(`subscriptions/${sub.stripe_subscription_id}`, use, 'POST').catch(used); await mark();
    return { plan, credit: PLANS[plan].usd, until: sub.current_period_end };
  }
  let out;
  if (live) {                                                        // a second gift: another year on the end
    if (sub.plan !== plan) throw new Plain(`You already have a gift of ${LABEL[sub.plan]} running, and this one is for ${LABEL[plan]}. ${HELP}`);
    const end = yearAfter(sub.current_period_end);
    if (end > Date.now() / 1000 + 729 * 86400) throw new Plain(`You already have more than a year of Breakline ahead of you. Keep this code and use it later: it doesn't expire.`);
    out = await st(`subscriptions/${sub.stripe_subscription_id}`, { ...use, trial_end: end, proration_behavior: 'none' }, 'POST').catch(used);
  } else {
    const trial = Date.parse(await sbAdmin('rpc/trial_ends_at', { method: 'POST', body: JSON.stringify({ signed_up: user.created_at }) })) || 0;
    const end = yearAfter(Math.max(Date.now(), trial));               // what's left of the free trial isn't taken out of the gift
    const newCustomer = async () => (await st('customers', { email: user.email, metadata: { user_id: user.id } }, 'POST', `gift-cus-${p.id}-${user.id}`)).id;
    const make = (customer) => st('subscriptions', {
      customer, items: { 0: { price: PLANS[plan].price() } }, ...use, trial_end: end, cancel_at_period_end: 'true',
      trial_settings: { end_behavior: { missing_payment_method: 'cancel' } }, metadata: { user_id: user.id, plan, gift: '1' },
    });
    const had = sub?.stripe_customer_id;
    out = await make(had || await newCustomer()).catch(async (e) => (had && /no such customer/i.test(e.message) ? make(await newCustomer()) : Promise.reject(e))).catch(used);
  }
  // the year is the gift: take the money-off part back off, so it can't also pay for a second year
  await st(`subscriptions/${out.id}`, { discounts: '' }, 'POST').catch((e) => console.error('gift discount left on', out.id, e.message));
  const until = new Date(out.trial_end * 1000).toISOString();
  await saveSubscription({ user_id: user.id, store: 'stripe', plan, status: 'trialing', current_period_end: until, stripe_customer_id: typeof out.customer === 'string' ? out.customer : out.customer?.id, stripe_subscription_id: out.id, cancel_at_period_end: true });
  await mark();
  return { plan, until };
}
