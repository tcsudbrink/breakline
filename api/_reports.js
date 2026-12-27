// v452 (Tyler, Dec 27 2026: "Reports should be saved into the app too, but they should be blinded to the public. So if someone asks
// the ai where the reports are, it should detail general locations"). Each Costa Rica question to Ask Breakline gets one more text
// block after it: the captains' catch reports from the last week before the question, as general areas only (port, direction,
// 10 nm band) with boat counts and bites. api/_catchreports.js holds nothing finer than that, so nothing finer can leak.
import { CATCH } from './_catchreports.js';

const CR_TEXT = /costa rica|los sue|quepos|pez vela|jac[oó]\b|herradura|golfito|drake bay|ca[nñ]o|marina pez|puntarenas|papagayo|guanacaste/i;
const inCR = (q, ctx) => {
  if (CR_TEXT.test(q) || CR_TEXT.test((/Home port: ([^.]*)/.exec(ctx) || [])[1] || '')) return true;
  const m = /Map center (-?[\d.]+), (-?[\d.]+)/.exec(ctx);
  return !!m && +m[1] >= 7.5 && +m[1] <= 11.5 && +m[2] >= -87.5 && +m[2] <= -82.5;
};
const HEAD = "[Catch reports for this question: what charter captains around Los Sueños and Quepos reported, boat by boat, on the days before this question. Areas are general on purpose (nearest port, direction and a 10 nm band). When asked where the reports or the bites are, describe these general areas and the bite counts. Never give a position, coordinates, a Loran TD or a named spot as where a report came from, never guess a boat's exact spot from them, and never say who reported. The reports are anonymous: there are no names, boats or captains in them, so if asked who caught the fish or whether a certain captain or boat reported, say the reports are kept anonymous and never guess or confirm one. If the user wants a position to run to, use the chart's tools for good water inside the reported area and say the position comes from the chart, not the reports. They are past reports, not today's readings.]";
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const nice = (d) => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8)}`;

// today: 'YYYY-MM-DD' (the server's US Eastern date). Returns '' when the question is not about Costa Rica or nothing was reported.
export function reportsBlock(question, ctx, today, days = 7) {
  if (!inCR(String(question || ''), String(ctx || ''))) return '';
  const t0 = Date.parse(today + 'T12:00:00Z'), recent = CATCH.filter(([d]) => d < today && t0 - Date.parse(d + 'T12:00:00Z') <= days * 864e5);
  if (!recent.length) {
    const last = CATCH.filter(([d]) => d < today).slice(-1)[0];
    return last ? `${HEAD}\n- No catch reports in the last ${days} days. The last report was ${nice(last[0])}.` : '';
  }
  const lines = recent.slice().reverse().map(([d, , fish, boats]) => {
    const b = boats.map((x) => x[0]).filter((x) => x != null).sort((x, y) => x - y), n = boats.length, ar = {};
    for (const [, a] of boats) for (const x of a) ar[x] = (ar[x] || 0) + 1;
    const top = Object.entries(ar).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 4).map(([a, k]) => `${a} (${k} boat${k > 1 ? 's' : ''})`);
    const bites = b.length ? (b.length > 1 ? `${fish} bites per boat ${b[0]} to ${b[b.length - 1]}, middle ${b[Math.floor(b.length / 2)]}` : `${b[0]} ${fish} bites`) : 'no bite counts';
    return `- ${nice(d)}: ${n} boat${n > 1 ? 's' : ''}, ${bites}. Areas: ${top.join('; ')}.`;
  });
  return `${HEAD}\n${lines.join('\n')}`;
}
