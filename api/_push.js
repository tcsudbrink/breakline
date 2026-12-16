// Push notifications for the same things we email (water alerts, clear views, good days, reports).
// A device is opted in when it's in public.push_devices (the app adds it from Settings > Notifications on this device).
//   web   browsers and installed web apps: Web Push with our VAPID key (env VAPID_PRIVATE; the public half is in app.js)
//   fcm   the Android app: Firebase Cloud Messaging HTTP v1 (env FCM_SERVICE_ACCOUNT = the service account JSON)
//   apns  the iPhone app: Apple Push directly (env APNS_KEY = the .p8 text, APNS_KEY_ID, APNS_TEAM_ID)
// Each kind is skipped quietly until its env is set. A token the service says is gone is deleted.
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { env, sbAdmin } from './_lib.js';

export const VAPID_PUBLIC = 'BKtXy2J6ELFnzAZZkXA5KbJa1BARjbyd9nYS1v3i4wmFB_j8XYlRkmM1IfMRKo9iikuaxITDN0k57VsdP-PbShw';
const BUNDLE = 'com.breaklinefishing.app';
const b64u = (b) => Buffer.from(b).toString('base64url');

// ---------- Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID), no library ----------
function vapidAuth(endpoint) {
  const aud = new URL(endpoint).origin, now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), body = b64u(JSON.stringify({ aud, exp: now + 12 * 3600, sub: 'mailto:info@breaklinefishing.com' }));
  const pub = Buffer.from(VAPID_PUBLIC, 'base64url');
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${VAPID_PUBLIC}`;
}
const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
function encrypt(sub, payload) {
  const uaPub = Buffer.from(sub.keys.p256dh, 'base64url'), auth = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), secret = ecdh.computeSecret(uaPub), salt = crypto.randomBytes(16);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const hdr = Buffer.alloc(21); salt.copy(hdr, 0); hdr.writeUInt32BE(4096, 16); hdr[20] = 65;
  return Buffer.concat([hdr, asPub, ct]);
}
async function sendWeb(sub, msg) {
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: vapidAuth(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'normal' },
    body: encrypt(sub, JSON.stringify(msg)),
  });
  if (r.status === 404 || r.status === 410) return 'gone';
  if (!r.ok) throw new Error(`web push ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return 'ok';
}

// ---------- Firebase Cloud Messaging (Android) ----------
let fcmTok = null;
async function fcmToken(sa) {
  if (fcmTok && fcmTok.exp > Date.now() + 60e3) return fcmTok.t;
  const now = Math.floor(Date.now() / 1000);
  const un = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))}`;
  const jwt = `${un}.${b64u(crypto.sign('sha256', Buffer.from(un), sa.private_key))}`;
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}` });
  const j = await r.json();
  if (!j.access_token) throw new Error(`fcm auth ${r.status}`);
  fcmTok = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return fcmTok.t;
}
async function sendFcm(token, msg) {
  const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${await fcmToken(sa)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title: msg.title, body: msg.body }, data: { url: msg.url || '/app' }, android: { priority: 'normal', notification: { tag: msg.tag || undefined, color: '#35c2ff' } } } }),
  });
  if (r.status === 404 || (r.status === 400 && /UNREGISTERED|INVALID_ARGUMENT.*token/i.test(await r.clone().text()))) return 'gone';
  if (!r.ok) throw new Error(`fcm ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return 'ok';
}

// ---------- Apple Push (iPhone) ----------
let apnsJwt = null;
function apnsAuth() {
  if (apnsJwt && apnsJwt.at > Date.now() - 40 * 60e3) return apnsJwt.t;
  const un = `${b64u(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID }))}.${b64u(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) }))}`;
  const sig = crypto.sign('sha256', Buffer.from(un), { key: env.APNS_KEY.replace(/\\n/g, '\n'), dsaEncoding: 'ieee-p1363' });
  apnsJwt = { t: `${un}.${b64u(sig)}`, at: Date.now() };
  return apnsJwt.t;
}
function sendApns(token, msg) {
  const host = env.APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
  return new Promise((ok, no) => {
    const s = http2.connect(host); s.on('error', no);
    const req = s.request({ ':method': 'POST', ':path': `/3/device/${token}`, authorization: `bearer ${apnsAuth()}`, 'apns-topic': BUNDLE, 'apns-push-type': 'alert', 'apns-priority': '5', ...(msg.tag ? { 'apns-collapse-id': msg.tag.slice(0, 64) } : {}) });
    let status = 0, body = '';
    req.on('response', (h) => { status = h[':status']; }); req.on('data', (d) => { body += d; });
    req.on('end', () => { s.close(); if (status === 200) ok('ok'); else if (status === 410 || /BadDeviceToken|Unregistered/.test(body)) ok('gone'); else no(new Error(`apns ${status}: ${body.slice(0, 120)}`)); });
    req.end(JSON.stringify({ aps: { alert: { title: msg.title, body: msg.body }, sound: 'default', 'thread-id': msg.tag || 'breakline' }, url: msg.url || '/app' }));
  });
}

const ready = { web: () => !!env.VAPID_PRIVATE, fcm: () => !!env.FCM_SERVICE_ACCOUNT, apns: () => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID) };

// msg = { title, body, url, tag }. Never throws: a failed push must not stop the email run. Returns how many went out.
// v357: can we still send to Android? A dry run to a made-up phone: a working key is told the token is bad (400/404), a broken one 401/403.
export async function fcmCheck() {
  if (!env.FCM_SERVICE_ACCOUNT) return 'not set';
  try {
    const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT);
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, { method: 'POST', headers: { Authorization: `Bearer ${await fcmToken(sa)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ validate_only: true, message: { token: 'not-a-real-phone', notification: { title: 'check' } } }) });
    return [200, 400, 404].includes(r.status) ? 'ok' : `failed ${r.status}`;
  } catch (e) { console.error('fcm check', String(e).slice(0, 200)); return 'failed'; }
}

export async function pushTo(userId, msg) {
  if (!env.SUPABASE_SECRET_KEY || !userId) return 0;
  let devs;
  try { devs = await sbAdmin(`push_devices?user_id=eq.${userId}&select=id,kind,token,data`); } catch (e) { return 0; }
  let n = 0;
  await Promise.all((devs || []).filter((d) => ready[d.kind]?.()).map(async (d) => {
    try {
      const r = d.kind === 'web' ? await sendWeb(d.data, msg) : d.kind === 'fcm' ? await sendFcm(d.token, msg) : await sendApns(d.token, msg);
      if (r === 'gone') await sbAdmin(`push_devices?id=eq.${d.id}`, { method: 'DELETE' });
      else { n++; await sbAdmin(`push_devices?id=eq.${d.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ last_ok: new Date().toISOString(), fails: 0 }) }); }
    } catch (e) {
      console.error('push', d.kind, d.id, String(e).slice(0, 200));
      await sbAdmin(`push_devices?id=eq.${d.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ fails: 1 + (d.fails || 0) }) }).catch(() => {});
    }
  }));
  return n;
}

// The app's opt-in: POST /api/account?op=push { on: true|false, kind, token, sub }
export async function pushOp(request, user, json) {
  const b = await request.json().catch(() => ({}));
  const kind = ['web', 'fcm', 'apns'].includes(b.kind) ? b.kind : null;
  const token = kind === 'web' ? b.sub?.endpoint : b.token;
  if (!kind || typeof token !== 'string' || token.length > 1000 || (kind === 'web' && !/^https:\/\//.test(token)) || (kind === 'web' && !(b.sub?.keys?.p256dh && b.sub?.keys?.auth))) return json({ error: 'bad device' }, 400);
  if (b.on === false) { await sbAdmin(`push_devices?token=eq.${encodeURIComponent(token)}&user_id=eq.${user.id}`, { method: 'DELETE' }); return json({ ok: true, on: false }); }
  await sbAdmin('push_devices?on_conflict=token', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: user.id, kind, token, data: kind === 'web' ? { endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth } } : null, fails: 0 }) });
  if (b.test) await pushTo(user.id, { title: 'Breakline notifications are on', body: 'Your water alerts, good days and reports will show up here too.', url: '/app', tag: 'push-on' });
  return json({ ok: true, on: true, live: ready[kind]() });
}
