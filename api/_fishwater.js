// The water half of the FISHING score (v101): what today's charts show inside your run from your home port for your
// species. Same chart reader as water alerts and the trial "your water showed up" email (check-alerts.js matchAlert),
// so the app (GET /api/trial-followup?job=water) and the outlook emails read the water the same way.
//   onBreak: species-window water sitting on a temp break   window: species-window water anywhere
//   mine:    water inside YOUR temperature band (lo/hi from your catch pattern), when the app sends one
import { matchAlert } from './check-alerts.js';
import { appData, spAt } from './_trialwater.js';

const LIVE = 'https://tcsudbrink.github.io/breakline/live/';
let MAN = null, MAN_T = 0;
async function manifest() {
  if (!MAN || Date.now() - MAN_T > 5 * 60e3) { MAN = await (await fetch(`${LIVE}manifest.json?t=${Math.floor(Date.now() / 300e3)}`)).json(); MAN_T = Date.now(); }
  return MAN;
}
const pick = (r) => (r?.match?.nm2 >= 5 ? { nm2: r.match.nm2, dist: r.match.dist, brg: r.match.brg, lat: r.match.lat, lon: r.match.lon } : null);
const asofOf = (...rs) => rs.map((r) => r?.match?.asof || r?.asof).find(Boolean) || null;

export const spLabel = async (k) => (await appData()).species[k]?.label || 'Those fish';
export async function fishWater({ port, sp, run, lo, hi }) {
  const { ports, species } = await appData();
  const pp = ports[port]; if (!pp) return { none: 'unknown port' };
  const s = spAt(species[sp] || species.yellowfin, pp[0], pp[1]), key = species[sp] ? sp : 'yellowfin';
  const R = Math.max(10, Math.min(150, Math.round((+run || 60) / 10) * 10));
  const surface = !s.inshore && !s.bottom;
  const base = { port, portLat: pp[0], portLon: pp[1], run: R, tempSrc: 'hourly',
    depth: { on: surface, lo: 20, hi: null }, temp: { on: true, lo: s.best[0], hi: s.best[1] } };
  const man = await manifest();
  const [brk, win, mine] = await Promise.all([
    matchAlert(man, { ...base, front: { on: true, mode: 'on' } }),
    matchAlert(man, { ...base, front: { on: false, mode: 'on' } }),
    lo != null && hi != null && +hi > +lo ? matchAlert(man, { ...base, temp: { on: true, lo: +lo, hi: +hi }, front: { on: false, mode: 'on' } }) : null,
  ]);
  if (brk?.none && win?.none) return { none: brk.none, label: s.label, key, run: R };
  return { key, label: s.label, best: s.best, run: R, inshore: !surface, onBreak: pick(brk), window: pick(win), mine: mine ? (pick(mine) || { nm2: 0 }) : null,
    asof: asofOf(brk, win) };
}
