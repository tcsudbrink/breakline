// "Trial ended, didn't subscribe" email flow (Tyler approved 2026-12-14, PDF in marketing/lapsed-trial-flow/).
// Run from api/trial-followup.js (the 10-minute Action), because Vercel Hobby caps us at 12 functions. Who: public.lapse_due()
// (supabase/schema.sql v340): trial ends within 48 h or already ended, never subscribed, email confirmed, not on the free list
// (the people Tyler grandfathered in free forever), not stopped. profiles.lapse_step = the last step done or skipped (99 = stop).
//   0  2 days to 6 h before the trial ends   "Your Breakline Trial Ends December 31"
//   1  day 0 (6 h+ after it ends)             "Your Breakline Trial Has Ended"
//   2  day 2                                  "Quick Question About Breakline" (skipped if they already got the old one)
//   3  day 4 to 10, only if their water shows up (Florida ports: sailfish)
//   4  day 12                                 "Four Things Most People Miss In Breakline" (3-D bottom added 12-14)
//   5  day 25, with a personal single-use 10% off code    "Should I Stop Emailing You?"
// Each goes out 9-11 AM their time (step 3: 9 AM-5 PM), never on New Year's Day, at least 40 h apart. Each person is claimed
// (lapse_step moved on) before the email goes out, so overlapping runs can't double send.
import crypto from 'node:crypto';
import { env, sbAdmin, sendEmail, stripe } from './_lib.js';
import { appData, findWater, localHour } from './_trialwater.js';
import { unsubUrl } from './_outlook.js';

const SITE = 'https://www.breaklinefishing.com', APP = `${SITE}/app`;
const FROM = 'Tyler at Breakline <info@breaklinefishing.com>', REPLY = 'info@breaklinefishing.com';
const H = 3600e3, D = 24 * H;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const portName = (p) => String(p || '').replace(/\s*\(.*\)\s*$/, '').trim();

// Florida ports (Tyler: "if they say somewhere in Florida do sailfish"): east of Orange Beach AL, west of Bimini, south of
// the Georgia line (Fernandina, 30.71N, is Florida; St. Simons, 31.1N, is not; 31N in the panhandle)
export const inFlorida = (lat, lon) => lat > 24.3 && lon > -87.5 && lon < -79.95 && (lon < -82.2 ? lat < 31.0 : lat < 30.75);

// ---------- the emails ----------
const PLANS_LINES = ['Pro: $100 a year. Every chart, Where to fish and the good-day alerts', 'Pro + AI: $200 a year. Everything in Pro, plus Ask Breakline'];
const REASONS = [
  'The price ($100 a year for Pro, $200 with the AI assistant)',
  "It's missing an area, layer or feature you need",
  "You didn't get out on the water during the trial",
  "It was hard to use, or something didn't work",
  'You already use another app (which one?)',
];
const endDay = (E) => new Date(E - 60e3).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric' });

// blocks: strings are paragraphs; {list}, {btn, href}, {small}
function render(first, blocks, stop) {
  const hi = first ? `Hi ${first},` : 'Hi,', p = 'margin:0 0 14px;';
  const text = [hi, ''];
  let html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:560px">\n<p style="${p}">${esc(hi)}</p>`;
  for (const b of blocks) {
    if (typeof b === 'string') { text.push(b, ''); html += `\n<p style="${p}">${esc(b)}</p>`; }
    else if (b.list) { text.push(...b.list.map((x) => `- ${x}`), ''); html += `\n<p style="${p}">${b.list.map((x) => `- ${esc(x)}`).join('<br>')}</p>`; }
    else if (b.btn) { text.push(`${b.btn}: ${b.href}`, ''); html += `\n<p style="margin:0 0 18px"><a href="${esc(b.href)}" style="display:inline-block;background:#35c2ff;color:#04121d;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:8px">${esc(b.btn)}</a></p>`; }
  }
  text.push('Best,', 'Tyler', 'Breakline');
  html += `\n<p style="margin:0 0 18px">Best,<br>Tyler<br>Breakline</p>`;
  for (const b of blocks) if (typeof b === 'object' && b.small) { text.push('', b.small); html += `\n<p style="margin:0 0 10px;font-size:12px;color:#777">${esc(b.small)}</p>`; }
  text.push('', `Don't want these? Stop these emails: ${stop}`);
  html += `\n<p style="margin:0;font-size:12px;color:#888;border-top:1px solid #eee;padding-top:8px">Don't want these? <a href="${esc(stop)}" style="color:#888">Stop these emails</a>.</p>\n</div>`;
  return { text: text.join('\n'), html };
}

export function lapseMessage(step, u, extra = {}) {
  const first = (u.first_name || '').trim(), stop = u.id ? unsubUrl(u.id, 'lapse') : `${SITE}/app`;
  const port = portName(u.port), fish = (extra.fish || '').toLowerCase();
  const founding0 = u.founding ? ['As a founding member you keep the $100 a year price for as long as you stay subscribed.'] : [];
  const founding1 = u.founding ? ['Your founding member price of $100 a year still holds.'] : [];
  let subject, blocks;
  if (step === 0) {
    const d = endDay(Date.parse(u.trial_end));
    subject = `Your Breakline Trial Ends ${d}`;
    blocks = [`Heads up, your free Breakline trial runs through ${d}. After that the charts lock until you subscribe.`, { list: PLANS_LINES }, ...founding0, { btn: 'Keep Breakline', href: APP }];
  } else if (step === 1) {
    subject = 'Your Breakline Trial Has Ended';
    blocks = [`Your free Breakline trial ended, so the charts are locked for now. Your account${port ? ' and home port are' : ' is'} still saved, so if you subscribe everything picks up right where you left off.`,
      { list: PLANS_LINES }, ...founding1, { btn: 'Keep Breakline', href: APP }, "If something kept you from signing up, just hit reply. It comes straight to me."];
  } else if (step === 2) {
    subject = 'Quick Question About Breakline';
    blocks = ["Your Breakline trial ended and I noticed you didn't sign up. No hard feelings, but I'd really like to know why. I'm building Breakline myself, and every answer changes what I work on next.",
      'Could you hit reply and tell me in a sentence or two? For example:', { list: REASONS }, 'Even a one-word answer helps.'];
  } else if (step === 3) {
    const w = extra.w, nm = w.sp.label.toLowerCase();
    subject = `${w.sp.label} Water Is Inside Your Run From ${w.port}`;
    blocks = [`Breakline still checks the water off ${w.port}. Today there is ${w.m.nm2.toLocaleString()} square nautical miles of ${w.sp.best[0]}-${w.sp.best[1]}°F water, the ${nm} sweet spot,${w.onBreak ? ' sitting on temp breaks' : ''} in 20+ fathoms inside your ${w.run} mile run.`,
      `The biggest patch is ${w.m.dist} miles at ${w.m.brg}° from ${w.port}. Subscribe and the chart opens right on it, with the ranked spots and the reasons for each.`,
      { btn: 'Show me the water', href: `${APP}?at=${w.m.lat},${w.m.lon}` }, { small: `Data: ${w.m.asof}. Not for navigation.` }];
  } else if (step === 4) {
    subject = 'Four Things Most People Miss In Breakline';
    blocks = ['Most people try Breakline for the water temps and never get to the parts that save the most fuel:',
      { list: ['Where to fish: Breakline ranks the spots inside your run by temp, breaks, color and depth, with the reason for each',
        `Good-day alerts: an email when the water lines up off ${port || 'your port'}, so you know which days are worth the run`,
        '3-D bottom: see the ledges, humps and canyon walls under any spot in 3-D before you make the run',
        `Ask Breakline: ask "where should I go tomorrow for ${fish || 'my fish'}?" and get a heading and a distance`] },
      'All four come back the minute you subscribe.', { btn: 'Keep Breakline', href: APP }];
  } else {
    const code = extra.code;
    subject = 'Should I Stop Emailing You?';
    blocks = ["This is my last note about your Breakline trial. If now isn't the right time, no problem, I won't keep filling your inbox.",
      `If you do want back in, here's 10% off your first year: code ${code}. Tap below and it's already applied, or type it on the payment page.`,
      { list: ['Pro: $90 for the first year (normally $100)', 'Pro + AI: $180 for the first year (normally $200)'] },
      { btn: 'Come back for 10% off', href: `${APP}?promo=${code}` },
      "And if there's one thing that would have made it worth it, reply and tell me. I read every one."];
  }
  return { subject, ...render(first, blocks, stop) };
}

// ---------- the 10% code (single use, first year only, made the moment Email 5 goes out) ----------
const COUPON = 'comeback10';
const SV = { 'Stripe-Version': '2026-09-30.endive' };   // same version and call shape as the gift codes in _gift.js
const ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const codeFor = (id) => 'BACK' + [...crypto.createHmac('sha256', env.SUPABASE_SECRET_KEY || 'x').update(`lapse|${id}`).digest()].slice(0, 6).map((b) => ABC[b % ABC.length]).join('');
async function comebackCode(id) {
  const code = codeFor(id);   // 10 characters, so it can't be mistaken for a 12-character gift code
  const have = (await stripe('promotion_codes', { code, limit: 1 }, 'GET', SV)).data?.[0];
  if (have) return code;
  await stripe('coupons', { id: COUPON, percent_off: 10, duration: 'once', name: 'Come back: 10% off the first year', metadata: { lapse: '1' } }, 'POST', SV)
    .catch((e) => { if (!/already exists/i.test(e.message)) throw e; });
  await stripe('promotion_codes', { promotion: { type: 'coupon', coupon: COUPON }, code, max_redemptions: 1, metadata: { lapse: '1', user_id: id } }, 'POST', { ...SV, 'Idempotency-Key': `lapse-${id}` });
  return code;
}

// ---------- who's due for what ----------
const localDay = (u, t) => { const d = new Date(t + Math.round((Number.isFinite(u.lon) ? u.lon : -76) / 15) * H); return [d.getUTCMonth(), d.getUTCDate()]; };
// what to do next for one person at time t: { step, send } or { wait } ; skips fall through to the next step
export function nextFor(u, t) {
  const E = Date.parse(u.trial_end), gapOk = !u.last_at || t - Date.parse(u.last_at) >= 40 * H;
  const hr = localHour(u, new Date(t)), [mo, dy] = localDay(u, t), morning = hr >= 9 && hr < 11 && !(mo === 0 && dy === 1);
  for (let n = (u.step ?? -1) + 1; n <= 5; n++) {
    if (n === 0) { if (t >= E - 6 * H) continue; if (t < E - 48 * H) return { wait: 'trial not ending yet' }; }
    if (n === 1 && t < E + 6 * H) return { wait: 'trial not over' };
    if (n === 2) { if (u.asked) continue; if (t < E + 2 * D) return { wait: 'day 2' }; }
    if (n === 3) {
      if (t > E + 10 * D) continue;
      if (t < E + 4 * D) return { wait: 'day 4' };
      if (u.water_tried && t - Date.parse(u.water_tried) < 2 * H) return { wait: 'looked for water recently' };
      const ok = hr >= 9 && hr < 17 && !(mo === 0 && dy === 1);
      return gapOk && ok ? { step: 3, skipped: n - 1 - (u.step ?? -1) } : { wait: 'hour or gap' };
    }
    if (n === 4 && t < E + 12 * D) return { wait: 'day 12' };
    if (n === 5 && t < E + 25 * D) return { wait: 'day 25' };
    return gapOk && morning ? { step: n } : { wait: 'hour or gap' };
  }
  return { wait: 'done' };
}

async function claim(u, step, sent) {
  const cur = u.step == null ? 'is.null' : `eq.${u.step}`;
  const r = await sbAdmin(`profiles?id=eq.${u.id}&lapse_step=${cur}`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ lapse_step: step, ...(sent ? { lapse_at: new Date().toISOString() } : {}) }),
  });
  return !!r?.length;
}
const undo = (u) => sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ lapse_step: u.step ?? null, lapse_at: u.last_at ?? null }) });

async function water(u) {
  const { ports } = await appData(), pp = ports[u.port];
  const fl = pp && inFlorida(pp[0], pp[1]);
  return findWater({ ...u, species: fl ? 'sailA' : u.species, force: fl ? 'sailA' : undefined });
}
const fishName = async (u) => {
  const { ports, species } = await appData(), pp = ports[u.port];
  if (pp && inFlorida(pp[0], pp[1])) return 'sailfish';
  const s = species[u.species]; return s && !s.bottom && !s.inshore ? s.label.replace(/ \(.*\)$/, '') : '';
};

// run: send what's due. dry: list what would happen (at = pretend it's that time). Previews go to our inbox only.
export async function runLapse({ dry = false, at } = {}) {
  const t = at ? Date.parse(at) : Date.now();
  const due = (await sbAdmin('rpc/lapse_due', { method: 'POST', body: '{}' })) || [];
  const out = { due: due.length, sent: [], skipped: [], waiting: {}, failed: [] };
  let waterChecks = 0;
  for (const u of due) {
    if (!u.email) continue;
    const nx = nextFor(u, t);
    if (nx.wait) { out.waiting[nx.wait] = (out.waiting[nx.wait] || 0) + 1; continue; }
    if (dry) { out.sent.push({ step: nx.step, trial_end: u.trial_end }); continue; }   // public endpoint: no names or emails
    if (out.sent.length >= 20) break;
    try {
      if (nx.step === 3) {
        if (waterChecks++ >= 3) continue;                               // each check reads charts; a few per run is plenty
        const w = await water(u);
        if (w.skip) { await sbAdmin(`profiles?id=eq.${u.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ lapse_water_tried: new Date().toISOString() }) }); continue; }
        if (!(await claim(u, 3, true))) continue;
        const m = lapseMessage(3, u, { w });
        await sendEmail({ to: [u.email], subject: m.subject, html: m.html, text: m.text, from: FROM, reply_to: REPLY }).catch(async (e) => { await undo(u); throw e; });
        out.sent.push({ id: u.id, step: 3 }); continue;
      }
      if (!(await claim(u, nx.step, true))) continue;
      const extra = nx.step === 4 ? { fish: await fishName(u) } : nx.step === 5 ? { code: await comebackCode(u.id).catch(async (e) => { await undo(u); throw e; }) } : {};
      const m = lapseMessage(nx.step, u, extra);
      await sendEmail({ to: [u.email], subject: m.subject, html: m.html, text: m.text, from: FROM, reply_to: REPLY }).catch(async (e) => { await undo(u); throw e; });
      out.sent.push({ id: u.id, step: nx.step });
    } catch (e) {
      console.error('lapse', u.id, String(e).slice(0, 200));
      out.failed.push(u.id);
    }
  }
  return out;
}

// every email to our own inbox, for a sample person: Jake, Oregon Inlet, yellowfin; plus Email 3 for Jupiter Inlet (sailfish)
export async function lapsePreview(only) {
  const u = { first_name: 'Jake', port: 'Oregon Inlet', species: 'yellowfin', max_run: 60, founding: true, trial_end: '2027-01-01T05:00:00Z' };
  const sent = [], none = [];
  const go = async (step, uu, extra) => { if (only != null && step !== only) return; const m = lapseMessage(step, uu, extra); await sendEmail({ to: [REPLY], subject: `[Preview ${step}] ${m.subject}`, html: m.html, text: m.text, from: FROM, reply_to: REPLY }); sent.push(`${step}: ${m.subject}`); };
  for (const s of [0, 1, 2]) await go(s, u);
  if (only == null || only === 3) for (const uu of [u, { ...u, port: 'Jupiter Inlet', species: 'mahi' }]) {
    const w = await water(uu); if (w.skip) none.push(`${uu.port}: ${w.skip}`); else await go(3, uu, { w });
  }
  await go(4, u, { fish: await fishName(u) });
  await go(5, u, { code: 'BACKSAMPLE' });
  return { sent, none };
}
