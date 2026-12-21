// Tests for the bad-experience alerts (api/_watch.js), with Supabase and Resend faked: node uat/watch.test.mjs
process.env.SUPABASE_SECRET_KEY = 'x'; process.env.RESEND_API_KEY = 'r'; process.env.RECAP_TO = 'owner@example.com'; process.env.NOTIFY_TO = '';
import assert from 'node:assert';
const { findProblems, badExperiences } = await import('../api/_watch.js');
let n = 0; const ok = (t) => { n++; console.log('ok', t); };
const T = Date.parse('2026-12-15T20:00:00Z'); let k = 0;
const r = (sid, kind, msg, o = {}) => ({ at: new Date(T + (k++) * 1000).toISOString(), sid, user_id: null, kind, msg, prod: 'sst', area: 'Oregon Inlet', platform: 'web/phone', ...o });
const titles = (rows, ai) => findProblems(rows, ai).map((p) => p.title);
const halt = (s, v) => [r(s, 'error', `startup halted: Uncaught TypeError: ctx.roundRect is not a function @app.js?v=${v}:1875`), r(s, 'error', `startup halted: Uncaught ReferenceError: Cannot access 'tx' before initialization @app.js?v=${v}:7332`)];

// what really happened Dec 14-15
let f = findProblems([...halt('a', 348), ...halt('b', 348)]); assert.equal(f.length, 1); assert.equal(f[0].title, 'The app did not open'); assert.match(f[0].rows[0].msg, /roundRect/); assert.equal(f[0].rows.length, 2); ok('the startup crash is one alert, naming the cause');
assert.notEqual(findProblems(halt('a', 348))[0].sig, findProblems(halt('a', 355))[0].sig); ok('the same crash on a newer version alerts again');
assert.deepEqual(titles([r('c', 'error', "Uncaught TypeError: Cannot read properties of undefined (reading 'slice') @app.js?v=348:2660")]), ['Something broke in the app']); ok('a script error alerts the first time');
assert.deepEqual(titles([r('d', 'warn', 'Clouds have covered this water for the last 24 hours, so no hourly temps.'), r('d', 'warn', "You're about 18 nm inland from the nearest port (Mission Bay)."), r('d', 'warn', 'MOB needs a GPS fix: turn on your location and wait for the arrow.'),
  r('e', 'error', 'promise: Object Not Found Matching Id:3, MethodName:update, ParamCount:4'), r('e', 'error', 'Uncaught ReferenceError: S is not defined @app:1'), r('e', 'error', 'promise: Failed to register a ServiceWorker for scope')]), []); ok('normal messages and other people\'s errors stay quiet');
const L = "Some data didn't load (water temp: not published for that date/area). Tap here to try again.";
assert.deepEqual(titles([r('a', 'warn', L)]), []); assert.deepEqual(titles(['a', 'b', 'c'].map((s) => r(s, 'warn', L))), ['Charts keep failing to load']); assert.deepEqual(titles([1, 2, 3].map(() => r('a', 'warn', L))), ['Charts keep failing to load']); ok('one late chart is quiet, three are not');
assert.deepEqual(titles([r('a', 'warn', 'Sign-in: Wrong email or password.')]), []); assert.deepEqual(titles([1, 2, 3].map(() => r('a', 'warn', 'Sign-in: Wrong email or password.'))), ['Someone is stuck at sign-in']); assert.deepEqual(titles([r('a', 'warn', 'Sign-in: Database error saving new user')]), ['Someone could not sign in or sign up']); ok('sign-in trouble');
assert.deepEqual(titles([r('a', 'warn', 'Payment: Google Play 2 store problem')]), ['A payment did not go through']); ok('payment trouble');
assert.deepEqual(titles([1, 2].map(() => r('a', 'chart', 'full', { ms: 15000 }))), []); assert.deepEqual(titles([1, 2, 3].map(() => r('a', 'chart', 'full', { ms: 15000 }))), ['Charts are very slow for someone']); ok('slow charts');
assert.deepEqual(titles([], [{ at: new Date(T).toISOString(), user_id: 'u', q: 'where?', err: '529: overloaded' }]), ['Ask Breakline failed to answer']); ok('Ask failure');

// the whole run: the owner's own errors are left out, each problem is emailed once, and a failed send is tried again
const O = '11111111-1111-4111-8111-111111111111', C = '22222222-2222-4222-8222-222222222222', log = new Set(), mail = []; let usage = [], down = false;
globalThis.fetch = async (u, i = {}) => { u = decodeURIComponent(String(u)); const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
  if (u.includes('usage_events')) return J(usage); if (u.includes('ai_log')) return J([]);
  if (u.includes('profiles')) return J([{ id: O, email: 'owner@example.com' }, { id: C, first_name: 'Cap', last_name: '<b>', email: 'cap@example.com', home_port: 'Hatteras' }]);
  if (u.includes('report_log')) { if (i.method === 'DELETE') { const m = /day=eq\.(.+)$/.exec(u); if (m) log.delete(m[1]); return J([]); } return J(JSON.parse(i.body).filter((x) => !log.has(x.day) && log.add(x.day))); }
  if (u.includes('resend')) { if (down) return J({}, 500); mail.push(JSON.parse(i.body)); return J({ id: 1 }); } throw new Error(u); };
const E = (id) => r(id, 'error', 'Uncaught TypeError: boom @app.js?v=355:1', { user_id: id });
usage = [E(O)]; assert.deepEqual(await badExperiences(new Date(T), ['o']), { found: 0, sent: 0 }); ok('the owner\'s own errors are left out');
usage = [E(C)]; down = true; await assert.rejects(badExperiences(new Date(T), ['o'])); down = false;
assert.deepEqual(await badExperiences(new Date(T), ['o']), { found: 1, sent: 1 }); assert.deepEqual(await badExperiences(new Date(T), ['o']), { found: 1, sent: 0 }); assert.equal(mail.length, 1); ok('a failed send is retried, then emailed once');
assert.match(mail[0].html, /Cap &lt;b&gt;, cap@example.com, Hatteras/); ok('says who, safely');
// the prefetch chain (Dec 20 2026: a run left waiting with nothing running)
{ const { chainState } = await import('../api/_watch.js'), N = Date.parse('2026-12-21T01:00:00Z'), at = (m) => new Date(N - m * 60e3).toISOString();
  const R = (status, made, ended, conclusion = 'success') => ({ id: made, status, created_at: at(made), run_started_at: at(made), updated_at: at(ended ?? made), conclusion: status === 'completed' ? conclusion : null });
  const s = (...r) => { const x = chainState(r, N); return [x.nudge, x.down, x.stuck.length]; };
  assert.deepEqual(s(R('in_progress', 9), R('completed', 19, 9)), [false, false, 0]); assert.deepEqual(s(R('queued', 1), R('completed', 11, 1)), [false, false, 0]); ok('a healthy chain is left alone');
  assert.deepEqual(s(R('pending', 8), R('completed', 18, 8)), [true, false, 0]); assert.deepEqual(s(R('completed', 9, 7, 'cancelled'), R('completed', 18, 8)), [true, false, 0]); ok('a run left waiting is nudged in minutes, no email');
  assert.deepEqual(s(R('queued', 36), R('completed', 46, 36)), [true, false, 1]); assert.deepEqual(s(R('queued', 50), R('completed', 60, 50)), [true, true, 1]); assert.deepEqual(s(), [true, true, 0]); ok('45 minutes with nothing running is worth an email'); }
console.log(n, 'passed');
