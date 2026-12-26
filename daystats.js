// Your day, wrapped (v451, Tyler 2026-12-25: "Spotify Wrapped for every day"): the numbers behind the day's story cards,
// from a tracked day's points. One file for both sides, like outlook.js: the app loads it as a plain <script> and the
// server (api/trial-followup.js ?job=daycohort) imports it to compare a day with everyone else's. No imports, no DOM.
// Points are [ms, lat, lon, knots|null]. Everything hangs off globalThis.BLDay.
(function () {
  const GAP = 4 * 60e3;                       // GPS paused (screen off): the same 4 minutes the app uses
  const nm = (a, b) => { const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180), dy = (b[1] - a[1]) * 60, dx = (b[2] - a[2]) * 60 * k; return Math.hypot(dx, dy); };
  const brg = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180); return (Math.atan2((b[2] - a[2]) * k, b[1] - a[1]) * 180 / Math.PI + 360) % 360; };
  const med = (a) => { if (!a.length) return null; const v = [...a].sort((x, y) => x - y); return v[Math.floor(v.length / 2)]; };

  function stats(P) {
    if (!P || P.length < 3) return null;
    const spd = P.map((p, i) => (p[3] != null && p[3] === p[3] ? p[3] : i ? nm(P[i - 1], p) / Math.max(1e-6, (p[0] - P[i - 1][0]) / 3600e3) : 0));
    let dist = 0, moving = 0, still = 0, troll = 0, top = 0;
    const cruise = [];
    for (let i = 1; i < P.length; i++) {
      const dt = P[i][0] - P[i - 1][0]; if (dt <= 0 || dt > GAP) continue;
      const d = nm(P[i - 1], P[i]); dist += d;
      const v = spd[i];
      if (v < 2) still += dt; else moving += dt;
      if (v >= 3.5 && v <= 10) troll += dt;
      if (v >= 12) cruise.push(v);
    }
    // top speed: the best 1-minute average, so one GPS jump doesn't make it
    const cum = [0]; let gapAt = [0];
    for (let i = 1; i < P.length; i++) { const g = P[i][0] - P[i - 1][0] > GAP; cum.push(cum[i - 1] + (g ? 0 : nm(P[i - 1], P[i]))); gapAt.push(gapAt[i - 1] + (g ? 1 : 0)); }
    for (let i = 0, j = 0; i < P.length; i++) {
      if (j < i) j = i;
      while (j + 1 < P.length && P[j][0] - P[i][0] < 60e3) j++;
      const dt = P[j][0] - P[i][0];
      if (dt >= 45e3 && dt <= 120e3 && gapAt[j] === gapAt[i]) top = Math.max(top, Math.min(70, (cum[j] - cum[i]) / (dt / 3600e3)));
    }
    // stops: under 2 kt for 5+ minutes, not within a mile of where the day started or ended (the dock)
    const stops = [], ends = [P[0], P[P.length - 1]];
    for (let i = 0; i < P.length;) {
      if (spd[i] >= 2) { i++; continue; }
      let j = i; while (j + 1 < P.length && spd[j + 1] < 2 && P[j + 1][0] - P[j][0] <= GAP) j++;
      const m = (P[j][0] - P[i][0]) / 60e3, mid = P[(i + j) >> 1];
      if (m >= 5 && !ends.some((e) => nm(e, mid) < 1)) stops.push({ t: P[i][0], min: Math.round(m), lat: mid[1], lon: mid[2] });
      i = j + 1;
    }
    // turns: the heading swings 45°+ over about a minute while moving 3+ kt, counted once per 2 minutes
    let turns = 0, lastT = -Infinity;
    for (let i = 0, j = 0, k = 0; i < P.length; i++) {
      if (spd[i] < 3) continue;
      while (j < i && P[i][0] - P[j][0] > 60e3) j++;
      k = Math.max(k, i); while (k + 1 < P.length && P[k][0] - P[i][0] < 60e3) k++;
      if (j === i || k === i || nm(P[j], P[i]) < 0.05 || nm(P[i], P[k]) < 0.05) continue;
      const d = Math.abs(((brg(P[i], P[k]) - brg(P[j], P[i]) + 540) % 360) - 180);
      if (d >= 45 && P[i][0] - lastT > 120e3) { turns++; lastT = P[i][0]; }
    }
    const tot = moving + still, hrs = tot / 3600e3;
    return {
      nm: +dist.toFixed(1), mi: +(dist * 1.15078).toFixed(1), hrs: +hrs.toFixed(2),
      top: Math.round(top), cruise: cruise.length ? Math.round(med(cruise)) : null,
      still: tot ? +(still / tot).toFixed(2) : 0, troll: moving ? +(troll / moving).toFixed(2) : 0,
      turns, turnsHr: hrs ? +(turns / hrs).toFixed(1) : 0,
      stops: stops.length, sit: stops.length ? Math.round(stops.reduce((s, x) => s + x.min, 0) / stops.length) : 0,
      longest: stops.reduce((b, x) => (x.min > (b?.min || 0) ? x : b), null),
    };
  }

  // the way you drove the boat, named like a kind of racer (archetypes, not real drivers: these go on shared pictures)
  function style(s) {
    if (!s) return null;
    if (s.top >= 38 && s.still < 0.35) return { name: 'The Qualifier', line: `Wide open, ${s.top} kt at the top end. You drove it like a qualifying lap: hammer down to the fish and back.` };
    if (s.still >= 0.6) return { name: 'Pit Road Pro', line: `You spent ${Math.round(s.still * 100)}% of the day sitting still. Most of the race is won in the pits, and you lived there: drifting, anchored, working one spot.` };
    if (s.turnsHr >= 6) return { name: 'Short Track Specialist', line: `${s.turns} hard turns, ${s.turnsHr} an hour. Tight corners all day, like a half-mile bullring.` };
    if (s.troll >= 0.55) return { name: 'The Pace Car', line: `${Math.round(s.troll * 100)}% of your moving time at trolling speed. Steady laps, nobody passing.` };
    if ((s.cruise || 0) >= 24) return { name: 'Superspeedway Cruiser', line: `Long, smooth runs at ${s.cruise} kt. You like the big track and the long straightaways.` };
    return { name: 'The Road Course Racer', line: `A little of everything: runs${s.stops ? ', stops' : ''} and corners.${s.turns ? ` ${s.turns} turn${s.turns === 1 ? '' : 's'}${s.stops ? ` and ${s.stops} stop${s.stops === 1 ? '' : 's'}` : ''}.` : ''}` };
  }

  // share of others below you (null until there's a real crowd: 10+ days from 5+ anglers)
  const pct = (all, mine) => (all && all.length >= 10 && mine != null ? Math.round(100 * all.filter((x) => x < mine).length / all.length) : null);

  globalThis.BLDay = { stats, style, pct };
})();
