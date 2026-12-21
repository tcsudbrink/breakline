// node uat/ais.test.mjs : the ship-position relay (api/ais.js), no network
import assert from 'node:assert/strict';
let n = 0; const ok = (t) => { n++; console.log('ok', t); };
const f = (source, more = {}, at = [-80, 26.7]) => ({ geometry: { coordinates: at }, properties: { mmsi: 1, name: 'A', type: 30, sog: 6.1, cog: 90, seen: '2026-12-20T12:00:00Z', kind: 'vessel', source, ...more } });
let asked = [], answer = () => Response.json({ features: [f('aishub'), f('aisstream'), f('udp:x'), f('station:y', { mmsi: 2, sog: undefined }), f('udp:x', { kind: 'aton' }), f(''), f('udp:x', { seen: null })] });
globalThis.fetch = async (u, o) => { asked.push([u, o]); return answer(); };
const { GET } = await import('../api/ais.js'), get = async (q) => { const r = await GET(new Request(`https://x.test/api/ais${q}`)); return [r.status, await r.json(), r.headers.get('cache-control')]; };
delete process.env.AIS_KEY;
assert.deepEqual((await get(''))[1], { on: false }); assert.equal((await get('?c=26_-82'))[0], 404); assert.equal(asked.length, 0); ok('off without a key, and never calls the feed');
process.env.AIS_KEY = 'test-key'; assert.deepEqual((await get(''))[1], { on: true });
for (const c of ['', 'x', '27_-82', '26_-81', '90_0', '0_180', '26_-82_1']) assert.equal((await get(`?c=${c}`))[0], 400, c); assert.equal(asked.length, 0); ok('only whole cells');
const [st, j, cc] = await get('?c=26_-82'); assert.equal(st, 200); assert.equal(j.v.length, 2); assert.deepEqual(j.v.map((v) => v[0]), [1, 2]); assert.equal(j.v[1][5], null); assert.match(cc, /s-maxage=60/); ok('drops AISHub, aisstream and buoys');
assert.match(asked[0][0], /bbox=26,-82,28,-80&/); assert.equal(asked[0][1].headers.Authorization, 'Bearer test-key'); assert.ok(!JSON.stringify(j).includes('test-key')); ok('asks for the cell, key stays on the server');
answer = () => new Response('no', { status: 429 }); const bad = await get('?c=26_-82'); assert.equal(bad[0], 502); assert.equal(bad[2], 'no-store'); ok('a feed error is not cached');
console.log(n, 'passed');
