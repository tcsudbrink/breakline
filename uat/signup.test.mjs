// node uat/signup.test.mjs : the sign-up notice and its retry, with Supabase and Resend faked (nothing is sent)
import assert from 'node:assert';
Object.assign(process.env, { SUPABASE_SECRET_KEY: 'x', RESEND_API_KEY: 'x', NOTIFY_TO: 'owner@example.com' });
const id = '00000000-0000-0000-0000-000000000001';
let calls = [], resend = [200, '{"id":"1"}'], row;
const reset = (r) => { calls = []; resend = r || [200, '{"id":"1"}']; row = { id, first_name: 'Test', last_name: '<b>', email: 't@example.com', created_at: new Date(Date.now() - 6e5).toISOString(), notified_at: null }; };
globalThis.fetch = async (url, init = {}) => {
  url = String(url); calls.push({ url, init });
  if (url.includes('resend.com')) return new Response(resend[1], { status: resend[0] });
  if (init.method === 'PATCH') return new Response(null, { status: 204 });
  return new Response(JSON.stringify([row]));
};
const { retrySignups } = await import('../api/_signup.js');
const { POST } = await import('../api/signup-notify.js');
await import('../api/daily-recap.js');
const mails = () => calls.filter((c) => c.url.includes('resend.com')), marks = () => calls.filter((c) => c.init.method === 'PATCH');
const post = () => POST(new Request('http://x/', { method: 'POST', body: JSON.stringify({ user_id: id }) }));

reset(); assert.deepEqual(await retrySignups(new Date()), { missed: 1, sent: 1 });
assert.equal(mails().length, 1); assert.equal(marks().length, 1); assert.equal(mails()[0].init.headers['Idempotency-Key'], `signup-${id}`);
assert(mails()[0].init.body.includes('&lt;b&gt;')); const first = mails()[0].init.body;
assert(/notified_at=is\.null&created_at=gte\..*&created_at=lte\./.test(calls[0].url));
reset([500, 'down']); assert.deepEqual(await retrySignups(new Date()), { missed: 1, sent: 0 }); assert.equal(marks().length, 0);   // stays unmarked, tried again
reset([409, '{"name":"concurrent_idempotent_requests"}']); assert.equal((await retrySignups(new Date())).sent, 0); assert.equal(marks().length, 0);
reset([409, '{"name":"invalid_idempotent_request"}']); assert.equal((await retrySignups(new Date())).sent, 1); assert.equal(marks().length, 1);
reset(); const keep = row.created_at; assert.equal((await post()).status, 200); assert.equal(mails().length, 1); assert.equal(marks().length, 1);
reset([500, 'down']); assert.equal((await post()).status, 502); assert.equal(marks().length, 0);
reset(); row.notified_at = keep; assert.equal((await post()).status, 200); assert.equal(mails().length, 0);
reset(); row.created_at = new Date(Date.now() - 36e5).toISOString(); assert.equal((await post()).status, 409); assert.equal(mails().length, 0);
console.log('signup tests pass');
