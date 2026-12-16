// Tests for subscriptions bought in the phone apps (api/_store.js), with Supabase, Stripe and RevenueCat faked: node uat/store.test.mjs
process.env.SUPABASE_SECRET_KEY='x';process.env.REVENUECAT_SECRET_KEY='rk';process.env.REVENUECAT_WEBHOOK_AUTH='Bearer hook';process.env.STRIPE_SECRET_KEY='sk_test_x';process.env.STRIPE_WEBHOOK_SECRET='wh';
import crypto from 'node:crypto'; import assert from 'node:assert';
const U='11111111-1111-4111-8111-111111111111',V='22222222-2222-4222-8222-222222222222'; let rows={},rc={},saves=0,stripeSub=null,stripeCalls=[];
globalThis.fetch=async(u,i={})=>{u=String(u);const J=(b,s=200)=>new Response(b==null?'':JSON.stringify(b),{status:s});
 if(u.includes('/auth/v1/admin/users'))return J({});
 if(u.includes('/auth/v1/user'))return J({id:U,email:'a@b.c'});
 if(u.includes('api.revenuecat.com')){assert.equal(i.headers.Authorization,'Bearer rk');return J({subscriber:{subscriptions:rc[u.split('/').pop()]||{}}});}
 if(u.includes('/rest/v1/subscriptions?user_id=eq.'))return J([rows[decodeURIComponent(u.split('eq.')[1].split('&')[0])]].filter(Boolean));
 if(u.includes('/rest/v1/subscriptions?on_conflict')){const b=JSON.parse(i.body);rows[b.user_id]={...(rows[b.user_id]||{}),...b};saves++;return J(null,201);}
 if(u.includes('api.stripe.com')){stripeCalls.push(u);return J(stripeSub||{id:'x'});}
 if(u.includes('/rest/v1/profiles'))return J([{first_name:'Cap',last_name:'T',email:'a@b.c'}]);
 if(u.includes('api.resend.com')){mail.push(JSON.parse(i.body));return J({id:1});}
 throw new Error('unexpected '+u)};let mail=[];
const B=new URL('../api/',import.meta.url).href;
const A=await import(B+'account.js'),C=await import(B+'checkout.js'),W=await import(B+'stripe-webhook.js');
const day=864e5,iso=(d)=>new Date(Date.now()+d*day).toISOString();
const sub=(o)=>({store:'app_store',expires_date:iso(300),grace_period_expires_date:null,unsubscribe_detected_at:null,billing_issues_detected_at:null,refunded_at:null,is_sandbox:true,...o});
const rq=(op,b,auth='Bearer t')=>new Request('https://x.test/api/account?op='+op,{method:'POST',headers:{authorization:auth},body:b?JSON.stringify(b):undefined});
const hook=(type,ids,auth='Bearer hook')=>A.POST(rq('store-hook',{event:{type,id:'e',app_user_id:ids[0],transferred_from:ids.slice(1)}},auth));
let n=0;const ok=(m)=>{n++;console.log('ok',m)};
assert.equal((await hook('RENEWAL',[U],'Bearer no')).status,401);ok('wrong webhook password refused');
rc[U]={breakline_pro_yearly:sub()};assert.equal((await A.POST(rq('store'))).status,200);assert.deepEqual([rows[U].plan,rows[U].status,rows[U].store],['pro','active','app_store']);ok('purchase turns Pro on');
let r=await C.POST(new Request('https://x.test/api/checkout',{method:'POST',headers:{authorization:'Bearer t'},body:'{"plan":"pro_ai"}'}));assert.equal(r.status,409);assert.equal(stripeCalls.length,0);ok('website checkout blocked while store plan runs');
r=await A.POST(rq('portal'));assert.equal(r.status,409);ok('website billing page points to the store');
rc[U].breakline_pro_ai_yearly=sub({expires_date:iso(200)});await hook('PRODUCT_CHANGE',[U]);assert.equal(rows[U].plan,'pro_ai');ok('upgrade wins during overlap');
rc[U]={breakline_pro_ai_yearly:sub({unsubscribe_detected_at:iso(-1)})};await hook('CANCELLATION',[U]);assert.deepEqual([rows[U].status,rows[U].cancel_at_period_end],['active',true]);ok('cancelled keeps access until the end');
rc[U]={breakline_pro_ai_yearly:sub({expires_date:iso(-1),grace_period_expires_date:iso(10),billing_issues_detected_at:iso(-1)})};await hook('BILLING_ISSUE',[U]);assert.equal(rows[U].status,'past_due');ok('failed card keeps access in grace');
rc[U]={breakline_pro_ai_yearly:sub({refunded_at:iso(-1)})};await hook('CANCELLATION',[U]);assert.equal(rows[U].status,'canceled');ok('refund ends access');
rc[U]={breakline_pro_yearly:sub({store:'play_store'})};await hook('INITIAL_PURCHASE',[U]);assert.equal(rows[U].store,'play_store');ok('Google Play purchase');
rc[V]=rc[U];rc[U]={};await hook('TRANSFER',[V,U]);assert.deepEqual([rows[U].status,rows[V].status],['canceled','active']);ok('restore on another account moves it');
rows[U]={user_id:U,plan:'pro',status:'active',store:'stripe',stripe_subscription_id:'sub_1'};rc[U]={breakline_pro_yearly:sub({expires_date:iso(-5)})};await hook('EXPIRATION',[U]);assert.deepEqual([rows[U].status,rows[U].store],['active','stripe']);ok('old store plan never touches a live website plan');
const st=async(type,o)=>{const raw=JSON.stringify({type,data:{object:o}}),t=Math.floor(Date.now()/1000);return W.POST(new Request('https://x.test',{method:'POST',headers:{'stripe-signature':`t=${t},v1=${crypto.createHmac('sha256','wh').update(`${t}.${raw}`).digest('hex')}`},body:raw}));};
const so=(status)=>({id:'sub_1',status,customer:'cus',metadata:{user_id:U,plan:'pro'},items:{data:[{price:{id:'p'},current_period_end:Date.now()/1000+9e6}]}});
rc[U]={breakline_pro_yearly:sub()};await st('customer.subscription.deleted',so('canceled'));assert.deepEqual([rows[U].status,rows[U].store],['active','app_store']);ok('website plan ends, store plan takes over');
await st('customer.subscription.deleted',so('canceled'));assert.equal(rows[U].store,'app_store');ok('late website cancel does not switch off store plan');
rows={};rc={};await st('customer.subscription.created',so('active'));assert.deepEqual([rows[U].status,rows[U].store],['active','stripe']);ok('website subscription still recorded');
stripeCalls=[];await A.POST(rq('delete'));assert.equal(stripeCalls.length,1);ok('delete still cancels a website plan');
process.env.RESEND_API_KEY='r';process.env.NOTIFY_TO='o@x.test';const subj=()=>mail.map((m)=>m.subject);
rows={};mail=[];rc[U]={breakline_pro_ai_yearly:sub({store:'play_store',unsubscribe_detected_at:iso(-1)})};await hook('CANCELLATION',[U]);assert.deepEqual(subj(),['[TEST] Breakline cancellation: Cap T, Pro + AI']);assert.match(mail[0].text,/in Google Play\nAccess: keeps it until/);ok('store cancellation is emailed');
mail=[];rc[U]={breakline_pro_yearly:sub({store:'play_store',expires_date:iso(-1)}),breakline_pro_ai_yearly:sub({store:'play_store'})};await hook('CANCELLATION',[U]);assert.equal(mail.length,0);await hook('RENEWAL',[U]);assert.equal(mail.length,0);ok('an upgrade or renewal is not a cancellation');
rows={};rc={};mail=[];await st('customer.subscription.created',so('active'));await st('customer.subscription.updated',so('active'));assert.equal(mail.length,0);
await st('customer.subscription.updated',{...so('active'),livemode:true,cancel_at_period_end:true,cancellation_details:{reason:'cancellation_requested',feedback:'too_expensive'}});assert.deepEqual(subj(),['Breakline cancellation: Cap T, Pro']);assert.match(mail[0].text,/they cancelled; too expensive/);
await st('customer.subscription.updated',{...so('active'),cancel_at_period_end:true});await st('customer.subscription.deleted',so('canceled'));assert.equal(mail.length,1);ok('website cancellation is emailed once');
console.log(n,'passed');
