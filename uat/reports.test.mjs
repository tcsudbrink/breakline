// v452: the catch reports Ask Breakline sees must stay blinded. node uat/reports.test.mjs
import assert from 'node:assert/strict';
import { CATCH } from '../api/_catchreports.js';
import { reportsBlock } from '../api/_reports.js';

const AREA = /^(within 10 nm of (Los Sueños|Quepos)|\d0-\d+0 nm (N|NE|E|SE|S|SW|W|NW) of (Los Sueños|Quepos))$/;
for (const [d, zone, fish, boats] of CATCH) {
  assert.match(d, /^\d{4}-\d\d-\d\d$/); assert.equal(zone, 'crs'); assert.equal(typeof fish, 'string');
  for (const [b, areas] of boats) {
    assert.ok(b === null || Number.isInteger(b), `bites ${b}`);
    for (const a of areas) assert.match(a, AREA, `not a general area: ${a}`);
  }
}
const ctx = 'Sun Dec 27, 7:00 AM ET. Home port: Los Sueños. Species selected: Sailfish. Map center 9.500, -84.700,';
const b = reportsBlock('where are the reports?', ctx, '2026-12-27');
assert.ok(b.startsWith('[Catch reports'), 'Costa Rica question gets the block');
assert.doesNotMatch(b.split('\n').slice(1).join('\n'), /\d+\.\d+|°|\d+\/\d+/, 'no positions in the report lines');
assert.equal(reportsBlock('any tuna off Hatteras?', 'Home port: Oregon Inlet. Map center 35.200, -75.100,', '2026-12-27'), '', 'other areas get nothing');
assert.ok(reportsBlock('how was Quepos this week', 'Home port: Oregon Inlet. Map center 35.200, -75.100,', '2026-12-27').length > 0, 'named in the question');
assert.ok(!/2026-12-27/.test(b) && !b.includes('Dec 27:'), 'never the day itself');
console.log('reports ok', CATCH.length, 'days');
