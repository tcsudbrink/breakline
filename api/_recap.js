// Day recap (v451, Tyler 2026-12-25): "at the end of the day, have a day recap with the AI telling you to answer questions
// about your day, what you caught, where and at what time". A short interview: the app sends what it knows about the day
// (track times, the stops it found, the angler's own spot names, the fish that live there) and the chat so far; each turn
// the model asks the next question and hands back everything it has heard as catches the app can put on the chart.
// The bites feed the same catches table as Track my day, so they tune Where to fish. Routed through api/ask.js
// (POST { kind: 'recap' }) because of Vercel's function cap; it doesn't use the Ask Breakline question allowance.
import Anthropic from '@anthropic-ai/sdk';
import { env, json } from './_lib.js';

const RECAP_MODEL = 'claude-haiku-5-5';     // a quick interview and some note-taking: fast and cheap is right here
const MAX_TURNS = 24;

const SYSTEM = `You are Breakline's end-of-day recap. You talk with a fisherman for a minute after their day on the water and write down where and when they got bites, so Breakline's "where to fish" model learns from it.

How to talk:
- One short question at a time, like a friendly mate at the dock. Plain words. No emojis, no em dashes.
- Start by asking how the day went and what they caught (a fish that got off counts too).
- For each fish or bite, find out roughly what time and where. "Where" can be one of the numbered stops the app found, one of their saved spots, a position, or a description (the 100 fathom curve east of the inlet, the weed line by the Steeples).
- Then ask once what they saw there that made it fish: a temp break, a color change, a weed line, birds, bait, marks on the sounder, a current edge, structure.
- Five or six questions at most. Don't ask for anything they already told you. If they say that's it, or they got nothing, wrap up warmly.
- If they caught nothing, still ask once where they looked and whether they saw any life (bait, birds, a weed line): that helps too, but log no catches.

Every turn, call the recap tool. "say" is your next message to them. "catches" is the full list so far (repeat earlier ones each time, updated). Set done to true when you're finished; then "say" is a short thank-you that tells them their bites will help pick where to fish.

For each catch:
- species: the key from the species list when it matches (mahi, sailA, yellowfin...), else the fish's name as they said it, or "unknown" for a bite they couldn't identify.
- n: how many (1 for a bite that got off).
- got_off: true if it was a bite or hookup that didn't come to the boat.
- time: "HH:MM" 24-hour local time if they gave one ("around 10" in the morning is "10:00"; "early afternoon" is "13:30"), else null.
- stop: the stop number from the app's list if they named it or it's clearly that place (by time or description), else null.
- spot: the exact name of one of their saved spots if they named it, else null.
- lat/lon: only if they gave a position.
- where: their own words for the place, short.
- why: any of these that they mentioned: Temp break, Color change, Weed line, Birds, Bait, Marks on the sounder, Bite / hookup, Current edge, Bottom / structure, Other boats.`;

const TOOL = {
  name: 'recap', description: 'Your next message to the angler and the catches heard so far.',
  input_schema: {
    type: 'object', required: ['say', 'catches', 'done'],
    properties: {
      say: { type: 'string' },
      done: { type: 'boolean' },
      catches: {
        type: 'array', items: {
          type: 'object', required: ['species', 'n', 'got_off'],
          properties: {
            species: { type: 'string' }, n: { type: 'integer' }, got_off: { type: 'boolean' },
            time: { type: ['string', 'null'] }, stop: { type: ['integer', 'null'] }, spot: { type: ['string', 'null'] },
            lat: { type: ['number', 'null'] }, lon: { type: ['number', 'null'] }, where: { type: ['string', 'null'] },
            why: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
};

const clip = (s, n) => String(s ?? '').slice(0, n);

export async function recap(user, body) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'The recap is not switched on yet.' }, 503);
  const ctx = body.ctx || {}, chat = Array.isArray(body.chat) ? body.chat.slice(-MAX_TURNS) : [];
  if (Array.isArray(body.chat) && body.chat.length > MAX_TURNS) return json({ error: 'This recap is long enough. Tap Add these to my day.' }, 413);
  const brief = [
    `Day: ${clip(ctx.day, 40)}${ctx.port ? `, out of ${clip(ctx.port, 60)}` : ''}. Their name: ${clip(ctx.name, 40) || 'not given'}.`,
    ctx.tracked ? `Tracked from ${clip(ctx.from, 10)} to ${clip(ctx.to, 10)}, ${clip(ctx.nm, 10)} nm.` : 'They did not track this day, so there is no track: get a time and a place for each bite.',
    Array.isArray(ctx.stops) && ctx.stops.length ? `Stops and turns the app found:\n${ctx.stops.slice(0, 25).map((s) => `${s.i}. ${clip(s.txt, 160)}`).join('\n')}` : '',
    Array.isArray(ctx.spots) && ctx.spots.length ? `Their saved spots: ${ctx.spots.slice(0, 60).map((s) => clip(s, 40)).join('; ')}` : '',
    Array.isArray(ctx.species) && ctx.species.length ? `Species list (key = name): ${ctx.species.slice(0, 40).map((s) => `${clip(s[0], 20)} = ${clip(s[1], 40)}`).join('; ')}` : '',
    Array.isArray(ctx.logged) && ctx.logged.length ? `Already logged for this day (don't log these again): ${ctx.logged.slice(0, 30).map((s) => clip(s, 80)).join('; ')}` : '',
  ].filter(Boolean).join('\n\n');
  // the chat alternates: the app's opening is the model's first "say"; the angler's lines are user turns
  const messages = [{ role: 'user', content: `${brief}\n\n(Start the recap.)` }];
  for (const m of chat) {
    const role = m.who === 'me' ? 'user' : 'assistant', text = clip(m.text, 1500) || '...';
    const last = messages[messages.length - 1];
    if (last.role === role) last.content += `\n${text}`; else messages.push({ role, content: text });
  }
  if (messages[messages.length - 1].role === 'assistant') messages.push({ role: 'user', content: '(no answer)' });
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 25_000 });
  try {
    const r = await client.messages.create({
      model: RECAP_MODEL, max_tokens: 1500, system: SYSTEM, tools: [TOOL], tool_choice: { type: 'tool', name: 'recap' }, messages,
    });
    const out = r.content.find((b) => b.type === 'tool_use')?.input;
    if (!out?.say) throw new Error(`no recap (${r.stop_reason})`);
    console.log('recap', user.id, chat.length, r.usage?.input_tokens, r.usage?.output_tokens);
    return json({ say: clip(out.say, 1200), done: !!out.done, catches: (out.catches || []).slice(0, 40) });
  } catch (e) {
    console.error('recap', String(e).slice(0, 300));
    return json({ error: 'The recap is not answering right now. Try again in a minute.' }, 502);
  }
}
