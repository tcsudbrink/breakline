// GET /api/ais            -> {on}: is a ship feed connected?
// GET /api/ais?c=26_-82   -> ships heard in the last 30 minutes in that 2-degree cell (its south-west corner), for the Ships layer.
// Off until AIS_KEY (Vercel env, a commercial token from the feed) is set. AIS_UA names the app and a contact, as the feed asks.
// Answers are shared from the CDN for a minute, so any number of people looking at one cell cost the feed one request.
import { env } from './_lib.js';

const FEED = 'https://ais.openwaters.io/v1/vessels';
// AISHub bars passing its positions on to others and aisstream.io never published terms (and closes 31 Dec 2026): never relay either
const BARRED = /^(aishub|aisstream)/;
const reply = (body, status, age) => Response.json(body, { status, headers: { 'Cache-Control': age ? `public, max-age=${Math.min(age, 30)}, s-maxage=${age}, stale-while-revalidate=${age}` : 'no-store' } });
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);

export function pack(fc) {
  return (fc?.features || []).filter((f) => { const p = f.properties || {}; return (!p.kind || p.kind === 'vessel') && p.source && !BARRED.test(p.source) && f.geometry?.coordinates?.length >= 2 && Date.parse(p.seen); })
    .map(({ properties: p, geometry: { coordinates: [lon, lat] } }) => [p.mmsi, String(p.name || '').slice(0, 30), num(p.type) || 0, +lat.toFixed(5), +lon.toFixed(5), num(p.sog), num(p.cog), num(p.heading), num(p.length) || 0, Math.round(Date.parse(p.seen) / 1000), String(p.destination || '').slice(0, 30)]);
}

export async function GET(request) {
  const on = !!env.AIS_KEY, c = new URL(request.url).searchParams.get('c');
  if (c === null) return reply({ on }, 200, 300);
  if (!on) return reply({ error: 'no ship feed connected' }, 404, 60);
  const m = /^(-?\d{1,2})_(-?\d{1,3})$/.exec(c), la = m && +m[1], lo = m && +m[2];
  if (!m || la % 2 || lo % 2 || la < -80 || la > 82 || lo < -180 || lo > 178) return reply({ error: 'bad cell' }, 400, 300);
  try {
    const r = await fetch(`${FEED}?bbox=${la},${lo},${la + 2},${lo + 2}&max_age=30m`, { headers: { Authorization: `Bearer ${env.AIS_KEY}`, 'User-Agent': env.AIS_UA || 'marine-chart/1.0' }, signal: AbortSignal.timeout(7000) });
    if (!r.ok) throw new Error(`feed ${r.status}`);
    return reply({ v: pack(await r.json()), credit: 'Contains information from the Open Waters AIS volunteer database (openwaters.io), ODbL 1.0.' }, 200, 60);
  } catch (e) { console.error('ais', String(e.message || e)); return reply({ error: 'the ship feed did not answer' }, 502, 0); }
}
