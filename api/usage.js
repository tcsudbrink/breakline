// POST /api/usage { sid, plat, dev, ev: [{ kind, t, prod, area, lat, lon, z, ms, msg }] }
// Usage + health events from the app (bottom of app.js), saved to public.usage_events (supabase/schema.sql v44).
// Signed-in requests (Bearer token) are tied to the account; everyone else is just a session id.
// Read by api/daily-recap.js for the 6 PM email.
import { env, json, sbAdmin, userFrom } from './_lib.js';

const KINDS = new Set(['open', 'active', 'chart', 'warn', 'error']);
const str = (v, n) => (v == null ? null : String(v).slice(0, n));
const num = (v, lo, hi) => (Number.isFinite(+v) && +v >= lo && +v <= hi ? +v : null);

export async function POST(request) {
  if (!env.SUPABASE_SECRET_KEY) return json({ ok: false }, 503);
  let b;
  try { b = await request.json(); } catch (e) { return json({ ok: false }, 400); }
  const sid = str(b.sid, 40);
  const ev = Array.isArray(b.ev) ? b.ev.slice(0, 300) : [];
  if (!sid || !ev.length) return json({ ok: true });
  const user = request.headers.get('authorization') ? await userFrom(request).catch(() => null) : null;
  const plat = `${str(b.plat, 12) || 'web'}/${str(b.dev, 10) || '?'}`;
  const now = Date.now();
  const rows = ev.filter((e) => e && KINDS.has(e.kind)).map((e) => ({
    at: new Date(Number.isFinite(e.t) && Math.abs(now - e.t) < 864e5 ? e.t : now).toISOString(),
    sid, user_id: user?.id || null, kind: e.kind, prod: str(e.prod, 20), area: str(e.area, 80),
    lat: num(e.lat, -90, 90), lon: num(e.lon, -180, 180), z: num(e.z, 0, 22), ms: num(e.ms, 0, 36e5), msg: str(e.msg, 300), platform: plat,
  }));
  if (rows.length) {
    try { await sbAdmin('usage_events', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(rows) }); }
    catch (e) { console.error('usage insert', String(e).slice(0, 200)); return json({ ok: false }, 500); }
  }
  return json({ ok: true, n: rows.length });
}
