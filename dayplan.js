/* Plan my day (v232): bottom drops on the way out and/or home with trolling in between, timed around your leave and back times.
 * Loaded the first time it's opened. It uses the same scores as Where to fish (scoreFish), the same
 * water distances (fishSea), your boat speed, and the Outlook's seas, wind and NOAA warnings.
 *
 * How a plan is made:
 *   1. Score every cell inside your run for the fish you picked (or every fish in season, for "Best").
 *   2. Take the best trolling areas, and for each one the bottom spots that cost little extra running.
 *   3. Try the orders that get you home on time. A stop is worth its score times the hours there, and each hour is
 *      weighted by what published studies say about when that fish feeds (TIMES below). Fish with no such study get a flat day.
 */
// app.js hands over the pieces it uses (its own variables aren't visible from another file)
window.BLDayInit = (APP) => {
'use strict';
const { map, store, portRow, nwTzOff, S, SPECIES, tx, esc, speciesFor, onBottom, invalidateTimeData, refresh, setFishCollapsed, PN, PN_HOOK, loadDepths, depthsIn, scoreFish, inBox = (b, fn) => fn(), rangeBearing, FATHOM, sample, BOAT, olLoad, chart, openPick, planDrift, dir8, hotWhy, status, fmtLL, fmTxt, watersTxt = () => '', open3D, startNav, newId, ROUTES, saveRoutes, clamp } = APP;
const H = 3600e3, MIN = 60e3;
const $id = (i) => document.getElementById(i);
const DP = { day: 0, plan: null, list: null, key: '', no: { bot: [], top: [], deep: [] }, tok: 0, skip: {}, layer: L.layerGroup().addTo(map) };
const OPT = { out: true, troll: true, home: true, bot: 'best', top: 'best', leave: '', back: '16:00', drop: 1, deep: false, dp: 'best', deepH: 2, how: 'troll', pref: 'even', ...store.get('dayOpt', {}) };
if (OPT.botOn == null) OPT.botOn = !!(OPT.out || OPT.home);   // v276: one yes/no replaces the out / home ticks
const kite = () => OPT.how === 'kite';     // v260: the surface stops are fished by trolling or kite fishing (Steve: "plan the drifts")
const topWord = (s) => (s.dk === 'kite' ? 'Kite fish' : 'Troll');
const saveOpt = () => store.set('dayOpt', OPT);

// ---------- when each fish feeds ----------
// Only what published studies support (docs/fish-score-science.md, v232). Most of them separate day from night, not one hour from
// another, so most fish get a flat day and the spot and the run decide. Solunar periods and slack tide count for nothing: the one
// direct test of solunar tables found they didn't predict catch, and nothing we found ties tide stage to hook-and-line catch.
// hit = [weight, test]: r = hours since sunrise, s = hours to sunset, h = hour of the day. night = weight in the dark (1 if unknown).
const SAY = {
  day: 'Caught more by day than at night in longline studies. No hour of the day stood out.',
  act: 'Tagged fish were active all day and quiet at night, so any daylight hour works.',
  gold: 'Older fishery reports put their best hours at about 10 AM to 3 PM.',
  sword: 'Most daytime swords are landed from about 10 AM to 3 PM. That may partly be when people fish for them.',
  bft: 'Other bluefin species feed most around first light. Atlantic bluefin haven\'t been studied as well.',
  am: 'Gulf catches ran a little higher in the morning and midday. The difference was small.',
  snap: 'Red snapper fed day and night in stomach studies, with less in them at dusk.',
  had: 'Lines set before dawn caught more haddock in research trials, so first light gets a small edge.',
  cod: 'Research trials found no difference between day and night.',
  none: 'We found no good study on their best hour, so the spot and the run decided the time.',
};
const DAY = { night: 0.4, say: 'day' };
const mid = (w, say, night) => ({ night, say, hit: [w, (r, s, h) => h >= 10 && h < 15] });
const TIMES = {
  yellowfin: DAY, wahoo: DAY, white: DAY, blue: DAY, mahi: DAY, dorado: DAY, blueP: DAY,
  seabass: { night: 0.3, say: 'act' }, trigger: { night: 0.4, say: 'act' },
  golden: mid(1.25, 'gold', 0.3), swordD: mid(1.15, 'sword', 0.3),
  haddock: { night: 1, say: 'had', hit: [1.08, (r) => r >= -1.5 && r < 1] }, cod: { night: 1, say: 'cod' },
  bluefin: { night: 0.5, say: 'bft', hit: [1.1, (r) => r >= -0.5 && r < 2] },
  snapper: { night: 1, say: 'snap', hit: [0.9, (r, s) => s < 1 && s > -1] },
  redgrouper: { night: 1, say: 'am', hit: [1.03, (r, s, h) => h >= 6 && h < 16] },
};
const hourOf = (t) => (((t + off()) % (24 * H)) + 24 * H) % (24 * H) / H;
function bite(k, t, sun) {
  const f = TIMES[k]; if (!f) return 1;
  const r = (t - sun.rise) / H, s = (sun.set - t) / H, h = hourOf(t);
  return f.hit && f.hit[1](r, s, h) ? f.hit[0] : r < -0.5 || s < -0.5 ? f.night : 1;
}
function timing(s, sun) {
  const f = TIMES[s.k], t = tx(SAY[f?.say || 'none']);
  return f?.hit && f.hit[0] >= 1.1 && bite(s.k, (s.a + s.b) / 2, sun) !== f.hit[0] ? `${t} ${tx("The day's other stops kept this one out of their best hours.")}` : t;
}

// ---------- the port's clock ----------
// v245: on the side of the dateline the chart is drawn on (Taveuni, Tonga, Samoa), or the route line crossed the whole world
const home = () => { const p = portRow(S.home); return p && p[2] < -165 ? [p[0], p[1], p[2] + 360] : p; };
const off = () => nwTzOff(home()[2]);
const dayStart = (d) => { const n = new Date(Date.now() + off()); return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + d) - off(); };
const ymdOf = (d) => new Date(dayStart(d) + off() + 12 * H).toISOString().slice(0, 10);
const hm = (t) => { const x = new Date(Math.round(t / (5 * MIN)) * 5 * MIN + off()); let h = x.getUTCHours(); const m = String(x.getUTCMinutes()).padStart(2, '0'), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${m} ${ap}`; };
const r5 = (t) => Math.round(t / (5 * MIN)) * 5 * MIN;      // v238: lengths come from the times on screen, so 8:30 + the run = the next time shown
const dur = (ms) => { const m = Math.max(1, Math.round(ms / (5 * MIN))) * 5; return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const lang = () => (window.BL_I18N?.lang === 'es' ? 'es' : window.BL_I18N?.lang === 'pt' ? 'pt-BR' : 'en-US');
const dayName = (d, long) => (d === 0 ? tx('Today') : d === 1 ? tx('Tomorrow') : new Date(dayStart(d) + off() + 12 * H).toLocaleDateString(lang(), { weekday: long ? 'long' : 'short', timeZone: 'UTC' }));
function sunOf(d) {
  const p = home(), t0 = dayStart(d), ev = Solunar.summary(t0, p[1], p[2], []).events;
  return { rise: ev.find((x) => x.k === 'sunrise')?.t ?? t0 + 6.5 * H, set: ev.find((x) => x.k === 'sunset')?.t ?? t0 + 18.5 * H };
}
DP.day = new Date(Date.now() + off()).getUTCHours() >= 11 ? 1 : 0;        // past 11 in the morning you're planning tomorrow
const atClock = (d, s) => { const [h, m] = s.split(':').map(Number); return dayStart(d) + h * H + m * MIN; };
const autoLeave = (d) => { const x = new Date(Math.round((sunOf(d).rise - 45 * MIN + off()) / (15 * MIN)) * 15 * MIN); return `${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`; };

// ---------- the fish ----------
const label = (k) => SPECIES[k].label;
const openOn = (k, d) => { const p = home(), y = ymdOf(d), B = window.BLOutlook; return !B || (!B.offSeason(k, p[1], p[2], y) && !B.mostlyClosed(k, p[1], p[2], y) && !B.closedNow(k, p[1], p[2], y)); };
function choices(grp) {                                             // every fish of that kind here, in season or not
  const p = home();
  return speciesFor(APP.ocean(), p[1], p[2]).filter(([k, v]) => !v.inshore && k !== 'swordN' && (grp === 'deep' ? k === 'golden' || k === 'swordD' : grp === 'bot' ? onBottom(k) : !onBottom(k) && !v.drop)).map(([k]) => k);
}
const OPTK = { bot: 'bot', top: 'top', deep: 'dp' };
const LAST = new Set(['falsealb', 'bonito', 'mako', 'spanish']);                 // few people plan a day around these: "Best" uses them only when nothing else is in season
const noBot = () => !choices('bot').length, noDeep = () => !choices('deep').length, wantOut = () => OPT.botOn && !noBot(), wantHome = () => OPT.botOn && !noBot();   // we don't score any bottom fish on that coast (the Pacific so far)
// what this plan really does: a part you ticked is left out when nothing scores well for it (DP.skip)
const doOut = () => wantOut() && !DP.skip.bot, doHome = () => wantHome() && !DP.skip.bot, doTroll = () => OPT.troll && !DP.skip.top;
const poolOf = (grp, d) => {
  const c = choices(grp), one = OPT[OPTK[grp]]; if (one !== 'best' && c.includes(one)) return [one];
  const ok = c.filter((k) => openOn(k, d) && !(grp === 'bot' && OPT.deep && k === 'golden')), good = ok.filter((k) => !LAST.has(k) && !rare(k)); return good.length ? good : ok;
};

// ---------- getting the water ready ----------
const wait = (ms) => new Promise((z) => setTimeout(z, ms));
function covered() {                                                // is the whole run scored, as far as the charts reach?
  const p = home(), g = S.data.fish, w = S.data.sst?.win; if (!g || !w || S.prod !== 'fish') return false;
  const dl = S.maxRun / 60 * 0.9, dlo = dl / Math.cos(p[1] * Math.PI / 180), lo = p[2] + Math.round(((w.w + w.e) / 2 - p[2]) / 360) * 360;
  // the depths load on their own: right after a port change they can still be the last port's
  const b = S.data.bathy, at = (y, x) => { const v = b ? sample(b, p[1] + y * dl * 0.7, lo + x * dlo * 0.7) : NaN; return v === v; };
  if (![[1, 0], [-1, 0], [0, 1], [0, -1]].every(([y, x]) => at(y, x))) return false;
  return w.s <= p[1] - dl && w.n >= p[1] + dl && w.w <= lo - dlo && w.e >= lo + dlo;
}
async function ready(say, live) {
  if (S.date) { S.date = null; S.hour = null; invalidateTimeData(); refresh(); }
  if (S.fc) { S.fc = 0; refresh(); }
  if (S.prod !== 'fish') document.querySelector('.prod[data-prod=fish]')?.click();
  PN.fit = false; setFishCollapsed(true); await wait(60); $id('dayPanel').hidden = false;
  if (!covered()) {
    const p = home(), dl = S.maxRun / 60, dlo = dl / Math.cos(p[1] * Math.PI / 180);
    const fit = () => { map.stop(); map.fitBounds([[p[1] - dl, p[2] - dlo], [p[1] + dl, p[2] + dlo]], { animate: false }); }; fit();
    say(tx('Reading the water inside your run…'));
    for (let i = 0; i < 80 && live(); i++) { await wait(300); if (covered()) break; if (i % 8 === 4 && !map.getBounds().contains([p[1], p[2]])) fit();      // a move still under way took the chart somewhere else
      if (i > 45 && S.data.fish && S.data.sst) break; }
  }
  if (!live()) return false;
  if (!S.data.sst) throw new Error(tx("The water temp chart didn't load. Try again in a minute."));
  return true;
}
async function scoreAll(keys, say, live) {
  await loadDepths(keys); const out = [], box = DP.box ||= map.getBounds();     // v254: every fish on one grid, even if the chart moves
  for (const k of keys) {
    if (!live()) return out;
    if (!depthsIn(k)) continue;                                     // its feeding-depth temps didn't load: it would score too high
    say(tx('Scoring {f}…', { f: tx(label(k)).toLowerCase() })); await wait(0);
    const o = inBox(box, () => scoreFish(k, true)); if (o) out.push({ k, o });
  }
  return out;
}
// the cells worth a stop: best fish per cell, inside the run by water, in your depth range
// close = also keep this many of the best spots for their distance, so a good spot near the inlet is always in the running
function cells(list, gap, min, cap, close = 0) {
  if (!list.length) return [];
  let deep = 0; const g = list[0].o.fishGrid, n = g.nx * g.ny, all = [], p = home(), [dMin, dMax] = S.fishDepth;
  for (let c = 0; c < n; c++) {
    let best = min, who = null;
    for (const { k, o } of list) {
      const v = o.fishGrid.v[c]; if (!(v > best)) continue;
      const sp = SPECIES[k], kt = o.fishCur.v[c]; if (sp.curOk && kt > sp.curOk + 1.5) continue;
      best = v; who = k;
    }
    if (!who) continue;
    const o = list.find((x) => x.k === who).o, lat = g.lat0 + Math.floor(c / g.nx) * g.dlat, lon = g.lon0 + (c % g.nx) * g.dlon, fm = -o.fishX.dep[c] / FATHOM;
    if ((dMin != null && fm < dMin) || (dMax != null && fm > dMax)) continue;
    const line = rangeBearing([p[1], p[2]], [lat, lon])[0], sea = o.fishSea ? o.fishSea.v[c] : line; if (!(sea <= S.maxRun)) continue;
    if (fm === fm) deep++;
    all.push({ c, k: who, lat, lon, s: best, fm, home: Math.max(line, sea) });
  }
  const out = [], take = (rank, max) => { all.sort((a, b) => rank(b) - rank(a)); for (const x of all) { if (out.length >= max) break; if ((deep && x.fm !== x.fm) || out.some((y) => rangeBearing([x.lat, x.lon], [y.lat, y.lon])[0] < gap)) continue; out.push(x); } };
  take((x) => x.s, cap); if (close) take((x) => x.s - x.home / 2, out.length + close);
  return out;
}
const PAIR = new Map();
function between(a, b) {                                            // nm from stop to stop, or Infinity with land in the way
  const key = `${a.lat},${a.lon}|${b.lat},${b.lon}`; if (PAIR.has(key)) return PAIR.get(key);
  let d = rangeBearing([a.lat, a.lon], [b.lat, b.lon])[0]; const n = Math.ceil(d);
  for (let i = 1; i < n; i++) if (sample(DP.bathy || S.data.bathy, a.lat + (b.lat - a.lat) * i / n, a.lon + (b.lon - a.lon) * i / n) >= 0) { d = Infinity; break; }
  PAIR.set(key, d); return d;
}

// ---------- putting the day together ----------
// value of fishing one stop from a to b: score (squared, so a better spot is worth some running) x the hours, weighted by feeding time
// v276: when the forecast has the wind building through the day (DP.late), an afternoon hour far offshore is worth less,
// so the far water comes first and the drops close to the inlet are saved for the ride home
function worth(x, a, b, sun) {
  let v = 0; const q = (x.s / 100) ** 2, far = DP.late ? clamp(((x.home || 0) - 8) / 20, 0, 1) : 0;
  for (let t = a; t < b - 1; t += 15 * MIN) { const f = Math.min(1, (b - t) / (15 * MIN)), late = far ? 1 - 0.35 * far * clamp((hourOf(t) - 12) / 3, 0, 1) : 1; v += q * 0.25 * f * bite(x.k, t, sun) * late; }
  return v;
}
// keep = cells that must stay, by slot: { out, top, deep, home }. A midday drop splits the trolling: troll, drop, troll again.
function bestDay(...a) { const r = fitDay(true, ...a); return r.none === 'time' ? fitDay(false, ...a) : r; }      // the midday drop really at midday, unless the day can't hold that
function fitDay(noon, L0, leave, back, sun, keep = {}, deep = OPT.deep) {
  const kt = BOAT.kts, hrs = (back - leave) / H;
  let best = null, close = null;
  const kept = new Set(Object.values(keep)), ok = (grp, x) => kept.has(x.c) || !DP.no[grp].some((y) => rangeBearing([x.lat, x.lon], y)[0] < 3);
  const pick = (grp, list) => list.filter((x) => ok(grp, x)).map((x) => ({ ...x, grp }));
  const B0 = doOut() || doHome() ? pick('bot', L0.bots) : [], T0 = doTroll() ? pick('top', L0.tops) : [null], X0 = deep ? pick('deep', L0.deeps) : [null];
  // v287 (Tyler: "for preference of bottom fishing vs. trolling ask that too"): with both on, the one they'd rather do counts more
  const both = doTroll() && (doOut() || doHome()), pf = both ? OPT.pref || 'even' : '', wB = pf === 'bot' ? 1.6 : pf === 'even' ? 1.3 : 1, wT = pf === 'troll' ? 1.6 : 1;
  const DL = pf === 'bot' ? [1, 1.5, 2] : pf === 'troll' ? [0.75] : pf === 'even' ? [1, 1.5] : [0.75, 1, 1.5];   // even: an hour or more on the bottom
  const tryIt = (stops, lens) => {                                  // lens: hours at each stop, or { f } = a share of whatever is left
    let nm = stops[0].home; for (let i = 1; i < stops.length; i++) nm += between(stops[i - 1], stops[i]); nm += stops[stops.length - 1].home;
    if (!(nm < 1e5)) return;
    const left = hrs - nm / kt, free = left - lens.reduce((q, x) => q + (x.f ? 0 : x), 0), len = lens.map((x) => (x.f ? x.f * free : x));
    if (free < (doTroll() ? 1 : 0.5) || Math.min(...len) < 0.5) { if (!close || nm / kt < close) close = nm / kt; return; }
    // v237: 100 nm costs as much as an hour on perfect water. Hillsboro used to run 32 nm for 87 with 74 to 77 right outside the inlet
    let t = leave, v = -nm * 0.01, at = null; const plan = [];
    stops.forEach((x, i) => {
      t += (at ? between(at, x) : x.home) / kt * H; const a = t, b = t + len[i] * H;
      v += worth(x, a, b, sun) * (x.grp === 'bot' ? wB : x.grp === 'top' ? wT : 1); plan.push([a, b]); t = b; at = x;
      if (x.slot === 'deep' && noon) { const h = hourOf((a + b) / 2); if (h < 10.5 || h > 15) v = -1e9; }
    });
    // v300: a midday drop splits the surface fishing (troll or kite, drop, troll or kite again); the unsplit days are kept only for a day too short to split
    if (noon && stops.some((x) => x.slot === 'deep') && stops.filter((x) => x.slot === 'top').length === 1) v *= 0.8;
    if (v < -1e8) { close ??= nm / kt; return; }
    if (!best || v > best.v) best = { v, nm, legs: [stops[0].home, ...stops.slice(1).map((x, i) => between(stops[i], x)), stops[stops.length - 1].home], stops, plan, end: t + stops[stops.length - 1].home / kt * H };
  };
  // the best spots to add to a trip that already goes to x: each extra mile of running costs a point and a half
  const near = (list, x, n) => (x ? list.map((y) => ({ y, r: y.s - 1.5 * (y.home + between(y, x) - x.home) })).filter((y) => y.r > 0).sort((a, b) => b.r - a.r) : list.map((y) => ({ y }))).filter((y, i) => i < n || kept.has(y.y.c)).map((y) => y.y);
  let nearX = false, nearB = false;
  for (const T of T0) {
    if (keep.top && T && T.c !== keep.top) continue;
    for (const X of deep ? near(X0, T, T ? 6 : 12) : [null]) {
      if (keep.deep && X && X.c !== keep.deep) continue;
      nearX = true;
      const hub = T || X, cand = near(B0, hub, X ? 7 : hub ? 12 : 40);
      // v276: the planner decides: a drop on the way out, on the way home, or both, whichever makes the better day (at least one)
      for (const a of doOut() ? [null, ...cand] : [null]) for (const b of doHome() ? [null, ...cand] : [null]) for (const dl of (a || b) && (T || X) ? DL : [1]) {
        if ((doOut() || doHome()) && !a && !b) continue;
        // v300: a bottom drop is its own stop, never on the trolling water (Stuart put the triggerfish drop on the sailfish spot)
        if ((a && b && (a === b || between(a, b) < 2)) || (a && X && between(a, X) < 1) || (b && X && between(b, X) < 1) || (a && T && between(a, T) < 2) || (b && T && between(b, T) < 2) || (keep.out && a?.c !== keep.out) || (keep.home && b?.c !== keep.home)) continue;
        nearB = true;
        const go = (mid, lens) => tryIt([a && { ...a, slot: 'out' }, ...mid, b && { ...b, slot: 'home' }].filter(Boolean), [a && dl, ...lens, b && dl].filter((x) => x != null));
        const t = T && { ...T, slot: 'top' }, x = X && { ...X, slot: 'deep' };
        if (t && x) { for (const f of [0.15, 0.3, 0.45, 0.6, 0.75]) go([t, x, t], [{ f }, OPT.deepH, { f: 1 - f }]); go([t, x], [{ f: 1 }, OPT.deepH]); go([x, t], [OPT.deepH, { f: 1 }]); }
        else if (t) go([t], [{ f: 1 }]);
        else if (x) go([x], [{ f: 1 }]);
        else if (a && b) for (const f of [0.35, 0.5, 0.65]) tryIt([{ ...a, slot: 'out' }, { ...b, slot: 'home' }], [{ f }, { f: 1 - f }]);
        else { const o = a || b; tryIt([{ ...o, slot: a ? 'out' : 'home' }], [{ f: 1 }]); }
      }
    }
  }
  return best || { none: close != null ? 'time' : deep && !nearX ? 'deep' : !nearB ? 'bot' : 'spots', run: close };
}

async function build(keep) {
  const my = ++DP.tok, live = () => my === DP.tok, msg = $id('dayMsg'), say = (t) => { if (live()) msg.textContent = t; };
  const d = DP.day, sun = sunOf(d), leave = Math.max(atClock(d, OPT.leave || autoLeave(d)), d ? 0 : Math.ceil(Date.now() / (15 * MIN)) * 15 * MIN), back = atClock(d, OPT.back || '16:00');
  $id('dayOut').innerHTML = ''; $id('dayPanel').classList.remove('done'); msg.className = 'hint'; DP.plan = null; DP.skip = {}; store.set('dayPlan', null); clearMap();
  const bad = (t) => { if (live()) { msg.textContent = t; msg.className = 'hint err'; $id('dayGo').disabled = false; } };
  if (noDeep()) OPT.deep = false;
  if (!doOut() && !doTroll() && !doHome() && !OPT.deep) return bad(tx('Say yes to bottom fishing, surface fishing or both.'));
  if (!home()) return bad(tx('Pick a home port first.'));
  if (back - leave < 2 * H) return bad(d === 0 && leave > atClock(d, OPT.leave || autoLeave(d)) ? tx('Not enough of today is left. Pick another day, or get back later.') : tx('Give it at least two hours between leaving and getting back.'));
  $id('dayGo').disabled = true;
  try {
    // scored within the last half hour with the same choices: keep it ("Another spot", new times), whatever the chart shows now
    const key = [S.home, S.maxRun, d, OPT.bot, OPT.top, OPT.dp, OPT.deep, doTroll(), doOut() || doHome(), String(S.fishDepth), S.skip.join(), !!S.usOnly].join('|');
    if (DP.key !== key || !DP.list || Date.now() - DP.at > 30 * MIN) {
      if (!await ready(say, live)) return;
      const bk = doOut() || doHome() ? poolOf('bot', d) : [], tk = doTroll() ? poolOf('top', d) : [];
      if ((doOut() || doHome()) && !bk.length && !tk.length) return bad(tx('No bottom fish are in season here on that day. Pick one yourself, or untick the bottom drops.'));
      if (doTroll() && !tk.length && !bk.length) return bad(tx('No trolling fish are in season here on that day. Pick one yourself, or untick trolling.'));
      for (let n = 0; ; n++) {
        const was = [S.data.sst, S.data.bathy, S.data.fx_bot];
        DP.box = null; const bots = await scoreAll(bk, say, live), tops = await scoreAll(tk, say, live), deeps = await scoreAll(poolOf('deep', d), say, live); if (!live()) return;
        PAIR.clear(); DP.bathy = S.data.bathy; DP.no = { bot: [], top: [], deep: [] };
        DP.list = { bots: cells(bots, 2.5, 35, 160), tops: cells(tops, 6, 35, 10, 6), deeps: cells(deeps, 3, 35, 60) };
        if (n < 2 && [S.data.sst, S.data.bathy, S.data.fx_bot].some((x, i) => x !== was[i])) continue;      // a chart landed halfway through: score them all on the same one
        if (n || ((!tk.length || DP.list.tops.length) && (!bk.length || DP.list.bots.length))) break;
        say(tx('Reading the water inside your run…')); await wait(3000);      // nothing at all: give late charts one more chance
      } DP.key = key; DP.at = Date.now();
    }
    say(tx('Fitting the day together…')); await wait(0);
    // v306 (round 21: a ticked deep drop on a 6-14 ft day said "No sword water" instead of "Stay in"): on a stay-in day, any
    // reason the plan can't be made gives way to the weather verdict
    let poor = null;
    { const o = await Promise.race([olLoad().catch(() => null), wait(5000)]); if (!live()) return; const w = o?.port === S.home ? o.days.find((x) => x.ymd === ymdOf(d)) : null; DP.late = !!w?.why?.some((t) => /^wind building/.test(t)); if (w?.cls === 'poor') poor = w; }
    const nope = (m) => bad(poor ? `${tx("We'd stay in.")} ${poor.warn ? `NOAA ${poor.warn}. ` : ''}${tx(poor.label)}: ${BLOutlook.seasTxt(poor)} · ${BLOutlook.windTxt(poor)}` : m);
    // one half came up empty: plan the other and say so
    if (doTroll() && !DP.list.tops.length && (DP.list.bots.length || (OPT.deep && DP.list.deeps.length))) DP.skip.top = true;
    else if ((doOut() || doHome()) && !DP.list.bots.length && DP.list.tops.length) DP.skip.bot = true;
    if (doTroll() && !DP.list.tops.length) return nope(tx('No trolling water scores well inside {n} nm. Try a longer run or another fish.', { n: S.maxRun }));
    if ((doOut() || doHome()) && !DP.list.bots.length) return nope(tx('No bottom spot scores well inside {n} nm. Try a longer run or another fish.', { n: S.maxRun }));
    if (OPT.deep && !DP.list.deeps.length) return nope(tx('No sword or golden tile water scores well inside {n} nm. Try a longer run, or untick the midday drop.', { n: S.maxRun }));
    let r = bestDay(DP.list, leave, back, sun, keep);
    if (r.none && keep) r = bestDay(DP.list, leave, back, sun);   // nothing else fits with the other stops: let them move too
    if (r.none && (DP.no.bot.length || DP.no.top.length || DP.no.deep.length)) { DP.no = { bot: [], top: [], deep: [] }; r = bestDay(DP.list, leave, back, sun); }   // been through them all: start over
    if (r.none === 'bot' && doTroll() && !OPT.deep) { DP.skip.bot = true; r = bestDay(DP.list, leave, back, sun); }
    if (r.none === 'time' && doTroll() && !OPT.deep && DP.list.bots.length && (doOut() || doHome())) { const run = r.run; DP.skip.top = true; const q = bestDay(DP.list, leave, back, sun); if (q.none) DP.skip.top = false; else { r = q; DP.skip.far = run; } }
    if (r.none === 'time') return nope(tx("That's not enough time: the running alone takes about {h}. Get back later, speed up, or drop a stop.", { h: dur(r.run * H) }));
    if (r.none === 'deep') return nope(tx('The sword and golden tile water is too far from the trolling water. Untick one, or try a longer run.'));
    if (r.none) return nope(tx('No bottom spots are close to the trolling water. Try only one of them, or a longer run.'));
    // not asked for, but worth knowing: a good sword or golden tile spot close to the route
    let tip = null;
    if (!OPT.deep && doTroll() && DP.list.deeps.length && !r.stops.some((x) => x.k === 'golden')) { const q = bestDay(DP.list, leave, back, sun, Object.fromEntries(r.stops.map((x) => [x.slot, x.c])), true), x = q.stops?.find((y) => y.slot === 'deep'); if (x && x.s >= 60 && q.nm - r.nm <= 20) tip = { k: x.k, s: Math.round(x.s), nm: Math.max(1, Math.round(q.nm - r.nm)) }; }
    const ol = await Promise.race([olLoad().catch(() => null), wait(5000)]); if (!live()) return;
    const w = ol?.port === S.home ? ol.days.find((x) => x.ymd === ymdOf(d)) : null, p = home();
    // v250: the next good day after the one picked, else the closest one before it (Monday said "nothing better" with a good Sunday ahead)
    const nd = w && w.cls === 'poor' ? [d + 1, d + 2, d + 3, d + 4, d + 5, d + 6, d - 1, d - 2, d - 3, d - 4, d - 5].filter((i) => i > 0 && i < 7).find((i) => ol.days.some((x) => x.ymd === ymdOf(i) && x.cls !== 'poor' && !(x.warnRank > 0))) : null;      // the next day worth planning
    DP.plan = { tip, late: DP.late, skip: { ...DP.skip }, home: [p[0], p[1], p[2]], off: off(), ymd: ymdOf(d), leave, end: r.end, nm: r.nm, legs: r.legs, kts: BOAT.kts, gph: BOAT.gph, sun,
      wx: w ? { label: w.label, cls: w.cls, seas: BLOutlook.seasTxt(w), wind: BLOutlook.windTxt(w), warn: w.warn || '', rank: w.warnRank || 0, at: ol.at, next: nd ?? null } : null,
      stops: r.stops.map((x, i) => ({ lat: +x.lat.toFixed(5), lon: +x.lon.toFixed(5), k: x.k, c: x.c, grp: x.grp, slot: x.slot, s: Math.round(x.s), fm: x.fm, a: r.plan[i][0], b: r.plan[i][1] })) };
    if (DP.plan.stops.some((s) => s.grp !== 'top' || kite())) { say(tx('Planning the drifts…')); await planDrifts(DP.plan, live); if (!live()) return; }
    store.set('dayPlan', DP.plan); msg.textContent = ''; show(true); status('');
  } catch (e) { console.warn('day plan', e); bad(e.message || tx('Something went wrong. Try again.')); }
  finally { if (live()) $id('dayGo').disabled = false; }
}


// ---------- the drifts at each stop: kite fishing (v260) and, since v262, every bottom stop ----------
// Kite: each drift starts 15 min up-current of the spot, so the current and wind carry the baits over it, and lasts up to 45 min.
// Bottom: start far enough up-drift that the baits reach the bottom just before the spot (about 100 ft a minute with a bottom rig,
// 200 with a deep-drop weight), drift 10 min past it (20 on a deep drop), reel up, run back up and drop again.
// Either way a drift stops early if it runs shallow or out of current readings. Each step uses the current chart plus the tide
// and the wind forecast for that step's time (app.js planDrift), so drifts later in the day turn with the tide.
async function planDrifts(P, live) {
  for (const s of P.stops) {
    delete s.drifts; delete s.driftErr; delete s.dk;
    const bot = s.grp !== 'top'; if (!bot && !kite()) continue;
    const ft = (s.fm || 0) * 6, drop = bot ? Math.min(15, Math.max(1, Math.ceil(ft / (ft > 600 ? 200 : 100)))) : 0;
    const UP = bot ? Math.ceil((drop + 2) / 5) * 5 : 15, AFTER = bot ? (s.grp === 'deep' ? 20 : 10) : 30, SET = bot ? 3 : 10;   // SET: kites up / rigs baited
    const out = []; let t = s.a + SET * MIN;
    while (t < s.b - (bot ? 10 : 20) * MIN && out.length < (bot ? 16 : 12)) {
      // v300: a kite drift that would leave too little for another full one runs on to the end of the stop (Stuart: one 45 min drift in 90 min)
      const rem = Math.floor((s.b - t) / MIN / 5) * 5, max = !bot && rem - (UP + AFTER) < 40 ? rem : Math.min(UP + AFTER, rem); if (max < UP + 5) break;
      const r = await planDrift(s.lat, s.lon, { t, up: UP, max, grid: null }); if (!live()) return;
      if (r.err) { s.driftErr = r.err; break; }
      const st = r.pts[0], en = r.pts[r.pts.length - 1], back = rangeBearing(st, en)[0];
      const slow = r.kt < 0.3;
      out.push({ a: t, b: slow ? s.b : t + r.mins * MIN, st: st.map((x) => +x.toFixed(5)), en: en.map((x) => +x.toFixed(5)), kt: +r.kt.toFixed(1), dir: Math.round(r.dir), slow,
        tide: r.tide ? +r.tide.kt.toFixed(1) : null, tideTo: r.tide ? Math.round(r.tide.to) : null, wind: r.wind ? Math.round(r.wind.kt) : null, windFrom: r.wind ? Math.round(r.wind.from) : null,
        pts: r.pts.filter((_, i) => i % 3 === 0 || i === r.pts.length - 1).map(([a, b]) => [+a.toFixed(4), +b.toFixed(4)]) });
      if (slow) break;                                              // the boat barely moves: one long drift (bump the motor, or anchor)
      t += r.mins * MIN + back / BOAT.kts * H + SET * MIN;
    }
    if (out.length) { s.drifts = out; s.dk = bot ? 'bot' : 'kite'; s.drop = drop; s.back = +rangeBearing(out[0].st, out[0].en)[0].toFixed(1); }
  }
}
// drifts that repeat (same start within 0.1 nm, same way within 30 deg) show as one line: "7:30-12:05, 15 drifts"
function driftGroups(D) {
  const G = [];
  for (const d of D) { const g = G[G.length - 1]; if (g && rangeBearing(g[0].st, d.st)[0] < 0.1 && Math.abs(((d.dir - g[0].dir + 540) % 360) - 180) <= 30) g.push(d); else G.push([d]); }
  return G.map((g) => ({ ...g[0], b: g[g.length - 1].b, n: g.length }));
}
function driftList(s) {
  if (!s.drifts) return s.driftErr && (s.grp !== 'top' || kite()) ? `<small class="dp-why">${esc(s.driftErr)}</small>` : '';
  const d0 = s.drifts[0], bot = s.dk === 'bot', m = Math.round((d0.b - d0.a) / MIN);
  const turn = s.drifts.some((d) => Math.abs(((d.dir - d0.dir + 540) % 360) - 180) > 45);
  let head = d0.slow ? (bot ? tx('The boat barely drifts here ({k} kt): anchor up-current of the spot, or bump the motor to hold over it.', { k: d0.kt })
    : tx('The boat barely drifts here ({k} kt), so plan one long drift and bump the motor to work the spot.', { k: d0.kt }))
    : s.drifts.length === 1 ? (bot ? tx('One drift of about {m} min, drifting {k} kt toward {d}. Start up-drift so the baits are down ({f} ft, about {u} min to drop) as you cross the spot.', { m, k: d0.kt, d: dir8(d0.dir), f: Math.round((s.fm || 0) * 6), u: s.drop })
      : tx('One drift of about {m} min, drifting {k} kt toward {d}.', { m, k: d0.kt, d: dir8(d0.dir) }))
    : bot ? tx('{n} drifts of about {m} min, drifting {k} kt toward {d}. Start up-drift so the baits are down ({f} ft, about {u} min to drop) as you cross the spot, then reel up, run {x} nm back and drop again.', { n: s.drifts.length, m, k: d0.kt, d: dir8(d0.dir), f: Math.round((s.fm || 0) * 6), u: s.drop, x: s.back })
    : tx('{n} drifts of about {m} min, drifting {k} kt toward {d}. Between drifts, reel in, run {x} nm back up and set the kites again.', { n: s.drifts.length, m, k: d0.kt, d: dir8(d0.dir), x: s.back });
  // v301 (UAT: captains slow the drift at about 1-1.3 kt, once the lead lifts off the bottom; a deep-drop weight holds to about 2.5)
  if (bot && !d0.slow && d0.kt > (s.grp === 'deep' ? 2.5 : 1.3)) head += ' ' + tx('That is fast for the bottom: use a drift sock, or bump the motor into the drift to slow it.');
  if (turn) head += ' ' + tx('The tide or wind turns during this stop, so later drifts go another way. Use each start point.');
  const why = (d) => [d.tide != null ? (d.tide < 0.15 ? tx('little tide') : tx('tide {t} kt toward {td}', { t: d.tide, td: dir8(d.tideTo) })) : '', d.wind != null ? tx('wind {w} kt from {wd}', { w: d.wind, wd: dir8(d.windFrom) }) : ''].filter(Boolean).join(', ');
  return `<small class="dp-why">${head}</small><ol class="dp-drifts">${driftGroups(s.drifts).map((d) => `<li><b>${hm(d.a)}-${hm(d.b)}</b>${d.n > 1 ? ` ${tx('{n} drifts', { n: d.n })},` : ''} ${d.kt} kt ${dir8(d.dir)} · ${tx('start')} ${fmtLL(d.st[0], d.st[1])} · ${tx('pick up')} ${fmtLL(d.en[0], d.en[1])}${why(d) ? `<br><span class="dp-dw">${esc(why(d))}</span>` : ''}</li>`).join('')}</ol>`;
}
// v266: a fish that is seldom caught here (yellowfin off Stuart): "Best" skips it, and a hand pick says so on the stop
const rare = (k) => { const p = home(); return window.BLOutlook?.rareHere?.(k, p[1], p[2]) || null; };
function rareLine(s) { const r = rare(s.k); return r ? `<small class="dp-why dp-shut"><b>${tx(r.head)}</b> ${esc(tx(r.note))}</small>` : ''; }
// v261 (round 18): a fish picked by hand can be closed. Plan it, but say so on the stop.
function shutLine(s, P) {
  const B = window.BLOutlook, p = home(), o = B?.closedNow?.(s.k, s.lat, s.lon, P.ymd, true) || B?.closedNow?.(s.k, p[1], p[2], P.ymd); if (!o) return '';
  const f = tx(label(s.k)), t = o.opens ? tx('{f}: keeping them is closed in {p} until {d}.', { f, p: tx(o.shut), d: tx(o.opens) }) : tx('{f}: keeping them is closed in {p} now. Check the state rules for the next opening.', { f, p: tx(o.shut) });
  return `<small class="dp-why dp-shut"><b>${tx('Season closed.')}</b> ${esc(t)}${o.note ? ' ' + esc(tx(o.note)) : ''} ${tx('Catch and release only.')}</small>`;
}
// ---------- showing it ----------
const legs = (P) => { const pts = [[P.home[1], P.home[2]], ...P.stops.map((s) => [s.lat, s.lon]), [P.home[1], P.home[2]]]; return pts.slice(1).map((b, i) => { const [nm, brg] = rangeBearing(pts[i], b); return { nm: P.legs[i], brg, round: P.legs[i] > nm * 1.12 + 1 }; }); };
function clearMap() { DP.layer.clearLayers(); document.body.classList.remove('dayplan'); $id('dayChip').hidden = true; if (PN_HOOK.paint) PN_HOOK.paint(); chart.draw(); }
function drawMap(fit) {
  const P = DP.plan, ll = [[P.home[1], P.home[2]], ...P.stops.map((s) => [s.lat, s.lon]), [P.home[1], P.home[2]]]; DP.layer.clearLayers();
  L.polyline(ll, { color: '#000', weight: 5, opacity: 0.6, interactive: false }).addTo(DP.layer); L.polyline(ll, { color: '#fbe36a', weight: 2.5, dashArray: '9 6', interactive: false }).addTo(DP.layer);
  P.stops.forEach((s, i) => {
    if (P.stops.findIndex((x) => x.c === s.c && x.k === s.k) < i) return;      // back to the same trolling water: one pin, both numbers
    const nn = P.stops.map((x, j) => (x.c === s.c && x.k === s.k ? j + 1 : 0)).filter(Boolean);
    const m = L.marker([s.lat, s.lon], { title: `${i + 1}. ${tx(label(s.k))}`, zIndexOffset: 900, icon: L.divIcon({ className: '', html: `<div class="dp-pin ${s.grp} p${P.stops.length > 3 ? { out: 0, top: 1, deep: 2, home: 0 }[s.slot] : i}"><b>${nn.join('·')}</b><span>${esc(tx(label(s.k)))}<br>${nn.map((j) => hm(P.stops[j - 1].a)).join(', ')}</span></div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(DP.layer);
    m.on('click', () => openStop(i));
  });
  P.stops.forEach((s) => (s.drifts || []).forEach((d, j) => {      // kite drifts: the first one bold, later ones thin (the wind shifts them)
    L.polyline(d.pts, { color: '#000', weight: j ? 4 : 6, opacity: 0.6, interactive: false }).addTo(DP.layer);
    L.polyline(d.pts, { color: '#ffd23f', weight: j ? 1.5 : 3, dashArray: '6 5', interactive: false }).addTo(DP.layer);
    if (!j) for (const [p, c] of [[d.st, '#3ce07a'], [d.en, '#ff5a5a']]) L.circleMarker(p, { radius: 5, color: '#000', weight: 2, fillColor: c, fillOpacity: 1, interactive: false }).addTo(DP.layer);
  }));
  document.body.classList.add('dayplan'); if (PN_HOOK.paint) PN_HOOK.paint(); chart.draw();
  if (fit) map.fitBounds(L.latLngBounds(ll), innerWidth <= 1024 ? { paddingTopLeft: [30, 90], paddingBottomRight: [60, innerWidth <= 640 ? 190 : 230], maxZoom: 11 } : { paddingTopLeft: [60, 70], paddingBottomRight: [510, 70], maxZoom: 11 });
}
function openStop(i) {
  const s = DP.plan.stops[i]; let pick = null;
  try { const o = depthsIn(s.k) && inBox(DP.box, () => scoreFish(s.k, true, (c, v) => (c === s.c ? v : 0))), f = o?.fishSpots?.[0]; if (f && rangeBearing([f.lat, f.lon], [s.lat, s.lon])[0] < 2) { const sp = S.species; S.species = s.k; try { pick = hotWhy(f, i); if (pick?.html) pick.html = pick.html.replace(/#\d+ \S+ \d+, (\S)/, (m, c) => c.toUpperCase()); } finally { S.species = sp; } } } catch (e) { console.warn('stop', e); }
  if (innerWidth <= 1024) $id('dayPanel').hidden = true;
  const title = `${i + 1}. ${tx(label(s.k))} · ${hm(s.a)}-${hm(s.b)}`;
  setTimeout(() => openPick({ lat: s.lat, lon: s.lon, ...(pick || {}), title }), 80);
}
const zone = (P) => (P.off === -new Date(P.leave).getTimezoneOffset() * MIN ? new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date(P.leave)).find((x) => x.type === 'timeZoneName')?.value || '' : '');
const gal = (P) => (P.gph ? Math.round(P.nm / P.kts * P.gph) : 0);
function text(P) {
  const L0 = legs(P), out = [`${tx('Day plan')}: ${P.home[0]}, ${new Date(P.ymd + 'T12:00:00Z').toLocaleDateString(lang(), { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}`, `${hm(P.leave)} ${tx('Leave {p}', { p: P.home[0] })}`];
  P.stops.forEach((s, i) => { out.push(`${hm(s.a)}-${hm(s.b)} ${tx(s.grp === 'top' ? topWord(s) : s.grp === 'deep' ? 'Deep drop' : 'Bottom')}: ${tx(label(s.k))} (${s.s}/100), ${fmtLL(s.lat, s.lon)}, ${fmTxt(s.fm)}, ${L0[i].nm.toFixed(1)} nm @ ${Math.round(L0[i].brg)}°T`); { const w = shutLine(s, P).replace(/<[^>]+>/g, ''); if (w) out.push(`   ${w}`); } driftGroups(s.drifts || []).forEach((d) => out.push(`   ${d.n > 1 ? tx('{n} drifts', { n: d.n }) : tx('Drift')} ${hm(d.a)}-${hm(d.b)}: ${tx('start')} ${fmtLL(d.st[0], d.st[1])}, ${tx('pick up')} ${fmtLL(d.en[0], d.en[1])}, ${d.kt} kt ${dir8(d.dir)}`)); });
  out.push(`${hm(P.end)} ${tx('Back at the dock')}. ${P.nm.toFixed(0)} nm, ${dur(P.nm / P.kts * H)} ${tx('of running')}`); return out.join('\n');
}
function show(fit) {
  // v292: a saved plan kept the weather verdict it was made with (Tyler kept seeing "Stay in" at 4 ft after the 8 ft change).
  // Re-read the Outlook for that day once per opening and redraw if the verdict moved.
  { const P = DP.plan;
    if (P?.wx && !P.wxFresh) {
      P.wxFresh = true;
      Promise.race([olLoad().catch(() => null), wait(5000)]).then((ol) => {
        const w = ol && ol.port === P.home?.[0] ? ol.days.find((x) => x.ymd === P.ymd) : null;
        if (!w || DP.plan !== P) return;
        const nx = { ...P.wx, label: w.label, cls: w.cls, seas: BLOutlook.seasTxt(w), wind: BLOutlook.windTxt(w), warn: w.warn || '', rank: w.warnRank || 0 };
        if (nx.cls !== 'poor') nx.next = null;
        if (JSON.stringify(nx) === JSON.stringify(P.wx)) return;
        P.wx = nx; store.set('dayPlan', { ...P, wxFresh: undefined }); show(false);
      });
    } }
  const P = DP.plan, L0 = legs(P), el = $id('dayOut'), today = P.ymd === new Date(Date.now() + P.off).toISOString().slice(0, 10);
  const row = (t, html, cls = '') => `<li class="${cls}"><time>${t}</time><div>${html}</div></li>`;
  const run = (l, t0, t1) => row('', `${l.nm.toFixed(0)} nm ${l.round ? tx('around the land') : `@ ${Math.round(l.brg)}°T`} · ${dur(r5(t1) - r5(t0))}`, 'run');
  const stay = P.wx?.cls === 'poor';
  const wx = P.wx ? `<p class="dp-wx ol-${P.wx.cls}">${P.wx.warn ? `<b>NOAA ${esc(P.wx.warn)}.</b> ` : ''}<b>${esc(tx(P.wx.label))}</b>: ${esc(P.wx.seas)} · ${esc(P.wx.wind)}</p>${stay ? `<p class="dp-tip dp-stay"><b>${tx("We'd stay in.")}</b> ${tx('The plan below is only for a day with better weather.')}${P.wx.next != null ? `<button data-a="day" data-d="${P.wx.next}">${tx('Plan {d} instead', { d: esc(dayName(P.wx.next, true)) })}</button>` : ` ${tx('Nothing better in the 7-day forecast yet.')}`}</p>` : ''}` : `<p class="hint">${tx("Couldn't get the seas and wind for that day. Check the marine forecast before you go.")}</p>`;
  const when = new Date(`${P.ymd}T12:00:00Z`).toLocaleDateString(lang(), { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  $id('dayPanel').classList.add('done'); $id('dayPanel').scrollTop = 0;
  el.innerHTML = `<p class="dp-head"><b>${esc(when)}</b><button data-a="change">${tx('Change')}</button></p>${wx}${P.late && !stay ? `<p class="hint">${tx('The wind builds in the afternoon, so the far water comes first and the close drops wait for the ride home.')}</p>` : ''}${stay ? `<details class="dp-any"${DP.any === P.ymd ? ' open' : ''}><summary>${tx('Show the plan anyway')}</summary>` : ''}<ol class="dp-list">${row(hm(P.leave), `<b>${tx('Leave {p}', { p: esc(P.home[0]) })}</b>`)}${P.stops.map((s, i) => (L0[i].nm < 0.5 ? '' : run(L0[i], i ? P.stops[i - 1].b : P.leave, s.a)) + row(`${hm(s.a)}`, `<b>${i + 1}. ${tx(s.grp === 'top' ? topWord(s) : s.grp === 'deep' ? 'Deep drop' : 'Bottom fish')}: ${esc(tx(label(s.k)))}</b> <span class="dp-s">${s.s}/100</span>
      <small>${tx('Until {t}', { t: hm(s.b) })} (${dur(r5(s.b) - r5(s.a))}) · ${fmtLL(s.lat, s.lon)} · ${fmTxt(s.fm)}</small>${watersTxt(s.lat, s.lon) ? `<small class="near">${watersTxt(s.lat, s.lon)}</small>` : ''}
      ${shutLine(s, P)}${rareLine(s)}${driftList(s)}<small class="dp-why">${s.s < 50 ? `<b>${tx('Slow: this is the best we could find for them.')}</b> ` : ''}${esc(timing(s, P.sun))}</small>
      <span class="dp-btns"><button data-i="${i}" data-a="why">${tx('Why here')}</button>${s.grp !== 'top' ? `<button data-i="${i}" data-a="3d">${tx('3-D bottom')}</button>` : ''}<button data-i="${i}" data-a="next">${tx('Another spot')}</button></span>`, s.grp)).join('')}${run(L0[L0.length - 1], P.stops[P.stops.length - 1].b, P.end)}${row(hm(P.end), `<b>${tx('Back at the dock')}</b>`)}</ol>${P.skip?.far ? `<p class="dp-tip">${tx('The trolling water is too far for this day: about {h} of running. So this is a bottom day. Get back later or speed up to add it.', { h: dur(P.skip.far * H) })}</p>` : P.skip?.top ? `<p class="dp-tip">${tx('Nothing to troll for scores well inside your run, so this is a bottom day.')}</p>` : P.skip?.bot ? `<p class="dp-tip">${tx('No bottom spot scores well close enough, so this is a trolling day.')}</p>` : ''}${P.tip ? `<p class="dp-tip">${tx('<b>{f} water scoring {s}/100</b> is close by, about {n} nm more running. Drop for them at midday?', { f: esc(tx(label(P.tip.k))), s: P.tip.s, n: P.tip.nm })} <button data-a="deep">${tx('Add a midday drop')}</button></p>` : ''}
    <p class="hint">${tx('{n} nm in all, {h} of it running', { n: P.nm.toFixed(0), h: dur(P.nm / P.kts * H) })}${gal(P) ? tx(', about {g} gal for the runs. Trolling and idling burn more.', { g: gal(P) }) : '.'} ${P.nm / P.kts * H > (P.end - P.leave) / 2 ? `<b>${tx('More than half this day is running. Leave earlier or get back later for more fishing.')}</b> ` : ''}${L0.some((l) => l.round) ? tx('The lines on the chart are straight. Go around land and shoals.') + ' ' : ''}${P.end > P.sun.set ? `<b>${tx('You get back after dark: sunset is {t}.', { t: hm(P.sun.set) })}</b> ` : ''}${today ? '' : tx('Spots are from the newest charts, and the water moves. Plan it again the night before.') + ' '}${zone(P) ? tx('Times are {z}, your clock.', { z: zone(P) }) : tx("Times are the port's, by its longitude.")} ${tx('Check seasons, limits and the marine forecast before you go.')}</p>
    <div class="row"><button data-a="go">${tx('Go')}</button><button data-a="save" class="ghost">${tx('Save route')}</button><button data-a="copy" class="ghost">${tx('Copy')}</button><button data-a="clear" class="ghost">${tx('Clear plan')}</button></div>${stay ? '</details>' : ''}`;
  // v241: a stay-in day keeps the route off the chart too, until they ask for it
  const any = el.querySelector('.dp-any'); if (any && !any.open) clearMap(); else drawMap(fit);
  if (any) any.querySelector('summary').onclick = () => setTimeout(() => { if (DP.plan !== P) return; DP.any = any.open ? P.ymd : null; if (any.open) drawMap(true); else clearMap(); }, 0);
  chip();
}
function chip() { const c = $id('dayChip'), P = DP.plan; c.hidden = !P || !$id('dayPanel').hidden; if (P) c.innerHTML = `<button data-a="open"><b>${tx('Your day')}</b> ${hm(P.leave)} - ${hm(P.end)} · ${tx(P.stops.length === 1 ? '1 stop' : '{n} stops', { n: P.stops.length })} ›</button><button data-a="clear" aria-label="${tx('Clear the day plan')}">&times;</button>`; }
function clear() { DP.tok++; DP.plan = null; store.set('dayPlan', null); $id('dayOut').innerHTML = ''; $id('dayPanel').classList.remove('done'); $id('dayGo').disabled = false; clearMap(); }
const points = (P) => [{ lat: P.home[1], lon: P.home[2], name: P.home[0] }, ...P.stops.map((s, i) => ({ lat: s.lat, lon: s.lon, name: `${i + 1} ${label(s.k)}` })), { lat: P.home[1], lon: P.home[2], name: P.home[0] }];
async function act(e) {
  const b = e.target.closest('button[data-a]'); if (!b) return; const a = b.dataset.a, P = DP.plan, i = +b.dataset.i;
  if (a === 'open') { open(); return; }
  if (a === 'clear') { clear(); return; }
  if (a === 'day') { DP.day = +b.dataset.d; form(); DP.no = { bot: [], top: [], deep: [] }; build(); return; }
  if (a === 'change') { $id('dayPanel').classList.remove('done'); $id('dayPanel').scrollTop = 0; return; }
  if (!P) return;
  if (a === 'why') openStop(i);
  if (a === '3d') open3D(P.stops[i].lat, P.stops[i].lon, tx(label(P.stops[i].k)));
  if (a === 'next') {
    const at = [P.stops[i].lat, P.stops[i].lon]; DP.no[P.stops[i].grp].push(at); const keep = {};
    if (OPT.troll || OPT.deep) P.stops.forEach((s) => { if (s.slot !== P.stops[i].slot) keep[s.slot] = s.c; });
    build(keep);
  }
  if (a === 'deep') { OPT.deep = true; OPT.dp = 'best'; saveOpt(); form(); build(Object.fromEntries(P.stops.map((s) => [s.slot, s.c]))); }
  if (a === 'go') { $id('dayPanel').hidden = true; startNav(points(P), tx('Day plan')); }
  if (a === 'save') { const r = { id: newId(), name: `${tx('Day plan')} ${P.ymd} ${P.home[0]}`.slice(0, 80), pts: points(P).map((x) => [x.lat, x.lon, x.name.slice(0, 60)]), t: new Date().toISOString() }; ROUTES.unshift(r); saveRoutes(); b.textContent = tx('Saved'); b.disabled = true; }
  if (a === 'copy') { try { await navigator.clipboard.writeText(text(P)); b.textContent = tx('Copied'); setTimeout(() => { b.textContent = tx('Copy'); }, 1500); } catch (x) { status(tx('The browser blocked copying.'), true); } }
}

// ---------- the panel ----------
function form() {
  for (const g of ['bot', 'top', 'deep']) if (OPT[OPTK[g]] !== 'best' && !choices(g).includes(OPT[OPTK[g]])) OPT[OPTK[g]] = 'best';
  const d = DP.day, opt = (grp) => `<option value="best">${tx('Best in season')}</option>${choices(grp).sort((a, b) => tx(label(a)).localeCompare(tx(label(b)))).map((k) => `<option value="${k}"${OPT[OPTK[grp]] === k ? ' selected' : ''}>${esc(tx(label(k)))}${openOn(k, d) ? '' : ` (${tx('not in season')})`}</option>`).join('')}`;
  
  $id('dayForm').innerHTML = `<div class="bt-tabs">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<button type="button" data-d="${i}" class="${i === d ? 'on' : ''}">${i === 1 ? tx('Tmrw') : dayName(i)}</button>`).join('')}</div>
    <div class="row2"><span class="lbl">${tx('Leaving from')}</span><button type="button" class="port-btn" id="dayPort">${esc(S.home || tx('Pick a port'))}</button></div>
    <div class="dp-two"><label>${tx('Leave')}<input type="time" id="dayLeave" step="900" value="${OPT.leave || autoLeave(d)}"></label><label>${tx('Back by')}<input type="time" id="dayBack" step="900" value="${OPT.back}"></label></div>
    <div class="dp-two"><label>${tx('Cruise, kt')}<input type="number" id="dayKts" min="3" max="80" value="${BOAT.kts}"></label><label>${tx('Max run, nm')}<input type="number" id="dayRun" min="20" max="200" step="5" value="${S.maxRun}"></label></div>
    ${noBot() ? `<p class="hint">${tx("We don't score reef and bottom fish on this coast yet.")}</p>` : `<div class="row2"><span class="lbl">${tx('Bottom fishing?')}</span><span class="bt-tabs dp-yn">${[[1, 'Yes'], [0, 'No']].map(([v, l]) => `<button type="button" data-yn="${v}" class="${!!v === OPT.botOn ? 'on' : ''}" aria-pressed="${!!v === OPT.botOn}">${tx(l)}</button>`).join('')}</span></div>`}
    <div class="row2"${wantOut() ? '' : ' hidden'}><span class="lbl">${tx('Bottom fish')}</span><select id="dayBot">${opt('bot')}</select></div>
    ${noDeep() || !wantOut() ? '' : `<label><input type="checkbox" id="dayX"${OPT.deep ? ' checked' : ''}> ${tx('Midday deep drop: sword or golden tile')}</label>`}
    ${OPT.deep && !noDeep() ? `<div class="row2"><span class="lbl">${tx('Deep drop for')}</span><select id="dayDp">${opt('deep')}</select></div>
    <div class="row2"><span class="lbl">${tx('Deep drop time')}</span><select id="dayDH">${[1, 1.5, 2, 3, 4].map((h) => `<option value="${h}"${OPT.deepH === h ? ' selected' : ''}>${dur(h * H)}</option>`).join('')}</select></div>` : ''}
    ${`<div class="row2"><span class="lbl">${tx('Surface fishing?')}</span><span class="bt-tabs dp-yn">${[[1, 'Yes'], [0, 'No']].map(([v, l]) => `<button type="button" data-tr="${v}" class="${!!v === OPT.troll ? 'on' : ''}" aria-pressed="${!!v === OPT.troll}">${tx(l)}</button>`).join('')}</span></div>`}
    <div class="row2"${OPT.troll ? '' : ' hidden'}><span class="lbl">${tx('How')}</span><select id="dayHow"><option value="troll"${kite() ? '' : ' selected'}>${tx('Trolling')}</option><option value="kite"${kite() ? ' selected' : ''}>${tx('Kite fishing (plan the drifts)')}</option></select></div>
    <div class="row2"${OPT.troll ? '' : ' hidden'}><span class="lbl">${tx('Surface fish')}</span><select id="dayTop">${opt('top')}</select></div>
    ${OPT.troll && wantOut() ? `<div class="row2"><span class="lbl">${tx('More time for')}</span><span class="bt-tabs dp-yn">${[['bot', 'Bottom'], ['even', 'Even'], ['troll', 'Surface']].map(([v, l]) => `<button type="button" data-pf="${v}" class="${(OPT.pref || 'even') === v ? 'on' : ''}" aria-pressed="${(OPT.pref || 'even') === v}">${tx(l)}</button>`).join('')}</span></div>` : ''}`;
  const q = (id, f) => { $id(id).onchange = () => { f($id(id)); saveOpt(); }; };
  $id('dayForm').querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => { DP.day = +b.dataset.d; form(); }; });
  // v276 (Tyler: "when to leave, when to return, do you want to bottom fish, do you want to troll, then it plans your day"): two yes/no
  // questions; where and how long to drop (on the way out, on the way home or both) is the planner's call
  $id('dayForm').querySelectorAll('[data-yn]').forEach((b) => { b.onclick = () => {
    OPT.botOn = b.dataset.yn === '1'; if (!OPT.botOn) OPT.deep = false;
    saveOpt(); form();
  }; });
  $id('dayForm').querySelectorAll('[data-pf]').forEach((b) => { b.onclick = () => { OPT.pref = b.dataset.pf; saveOpt(); form(); }; });
  $id('dayPort').onclick = (e) => { e.stopPropagation(); $id('dayPanel').hidden = true; $id('homeTop').click(); };
  q('dayLeave', (x) => { OPT.leave = x.value === autoLeave(DP.day) ? '' : x.value; }); q('dayBack', (x) => { OPT.back = x.value || '16:00'; x.value = OPT.back; });
  q('dayKts', (x) => { $id('rtKts').value = x.value; $id('rtKts').onchange(); x.value = BOAT.kts; });
  q('dayRun', (x) => { const n = clamp(Math.round((+x.value || 60) / 5) * 5, 20, 200), m = $id('maxRun'); x.value = n; m.value = n; m.oninput(); m.onchange(); });
  $id('dayForm').querySelectorAll('[data-tr]').forEach((b) => { b.onclick = () => { OPT.troll = b.dataset.tr === '1'; saveOpt(); form(); }; });
  if ($id('dayX')) q('dayX', (x) => { OPT.deep = x.checked; form(); });
  if ($id('dayDp')) { q('dayDp', (x) => { OPT.dp = x.value; }); q('dayDH', (x) => { OPT.deepH = +x.value; }); }
  q('dayHow', (x) => { OPT.how = x.value; form(); }); q('dayBot', (x) => { OPT.bot = x.value; }); q('dayTop', (x) => { OPT.top = x.value; });
}
function open() { map.closePopup(); form(); $id('dayTitle').textContent = tx('Plan my day'); $id('dayGo').textContent = tx('Plan it'); $id('dayPanel').hidden = false; $id('dayPanel').scrollTop = 0; $id('dayChip').hidden = true; }
$id('dayClose').onclick = () => { $id('dayPanel').hidden = true; };
$id('dayGo').onclick = () => { DP.no = { bot: [], top: [], deep: [] }; build(); };
$id('dayOut').onclick = act; $id('dayChip').onclick = act;
new MutationObserver(chip).observe($id('dayPanel'), { attributes: true, attributeFilter: ['hidden'] });
PN_HOOK.dayOn = () => !!DP.plan && document.body.classList.contains('dayplan');
// a plan stays until the day is over, so it's still there with no signal
{ const P = store.get('dayPlan', null); if (P && P.end > Date.now() && P.stops?.every((s) => SPECIES[s.k])) { DP.plan = P; show(false); } else if (P) store.set('dayPlan', null); }
return { open, DP, OPT, build, bestDay };
};
