// v377: when fish bite, by moon phase, from everything Breakline sees: the captains' field reports (api/_moonreports.js) and
// every logged catch (all accounts, counted only: no names, positions or notes leave this file). For each fish and area,
// days[b] = fishing days that fell on moon phase b (0 new ... 4 full ... 7 waning crescent), fish[b] = fish caught on them.
// A day with any logged catch in the area counts as a fishing day there. outlook.js moonScores() turns this into the moon
// part of the fishing score, starting from what captains agree on and moving as the counts build.
import { sbAdmin } from './_lib.js';
import { BOX } from './_captains.js';
import { REPORTS } from './_moonreports.js';

const SYN = 29.530588853, REF = Date.UTC(2000, 0, 6, 18, 14);
const bucket = (t) => { const a = (((t - REF) / 864e5) % SYN + SYN) % SYN; return Math.floor(((a + SYN / 16) % SYN) / (SYN / 8)) % 8; };
const area = (la, lo) => Object.keys(BOX).find((k) => { const b = BOX[k]; return la >= b[0] && la <= b[1] && lo >= b[2] && lo <= b[3]; });
let CACHE = null;

export async function moonCounts() {
  if (CACHE && Date.now() - CACHE.t < 6 * 3600e3) return CACHE.v;
  const days = new Map(), fish = new Map(), add = (m, k, b, n) => { if (!m.has(k)) m.set(k, new Array(8).fill(0)); m.get(k)[b] += n; };
  for (const [ymd, r, sp, n] of REPORTS) { const b = bucket(Date.parse(ymd + 'T18:00:00Z')); add(days, `${sp}|${r}`, b, 1); add(fish, `${sp}|${r}`, b, n); }
  let rows = [];
  try {
    for (let a = 0; ; a += 1000) {
      const part = await sbAdmin(`catches?select=user_id,species,n,lat,lon,caught_at&deleted_at=is.null&order=id&offset=${a}&limit=1000`);
      rows.push(...part); if (part.length < 1000) break;
    }
  } catch (e) { console.warn('moon catches', e.message); rows = []; }
  const seen = new Map();   // area -> Set of user|day, the fishing days there
  for (const c of rows) {
    const r = area(c.lat, c.lon), t = Date.parse(c.caught_at); if (!r || !(t > 0)) continue;
    const b = bucket(t), day = `${c.user_id}|${new Date(t - (c.lon / 15) * 3600e3).toISOString().slice(0, 10)}|${b}`;
    if (!seen.has(r)) seen.set(r, new Set()); seen.get(r).add(day);
    add(fish, `${c.species}|${r}`, b, Math.min(c.n || 1, 50));
  }
  // every fish logged in an area shares that area's logged fishing days
  for (const [r, set] of seen) for (const k of fish.keys()) if (k.endsWith(`|${r}`) && !REPORTS.some((x) => `${x[2]}|${x[1]}` === k)) for (const d of set) add(days, k, +d.split('|')[2], 1);
  const v = [...fish.keys()].map((k) => { const [sp, r] = k.split('|'); return { sp, box: BOX[r], days: days.get(k) || new Array(8).fill(0), fish: fish.get(k) }; })
    .filter((x) => x.days.reduce((a, b) => a + b, 0) >= 3);
  CACHE = { t: Date.now(), v };
  return v;
}
export const moonFor = (list, sp, lat, lon) => (list || []).find((x) => x.sp === sp && lat >= x.box[0] && lat <= x.box[1] && lon >= x.box[2] && lon <= x.box[3]) || null;
