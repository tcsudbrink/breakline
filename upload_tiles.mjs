// Publish what tiles.py built to the Cloudflare R2 bucket, then drop days past the 7-day window.
// Usage: CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node upload_tiles.mjs OUT
// (or R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY instead of the API token). Bucket: R2_BUCKET, default breakline-tiles.
// The bucket is served to the app by worker/tiles-worker.js on workers.dev (the domain's DNS lives at Vercel, so R2
// can't use a custom domain). Tiles and meta.json sit at dated paths and never change, so they cache for a year;
// index.json caches 5 minutes and goes up last, so the app never sees a day whose tiles aren't all there yet.
import { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const OUT = process.argv[2] || 'site_gt';
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID;
const BUCKET = process.env.R2_BUCKET || 'breakline-tiles';
const CONC = 48;
const INDEX = process.env.INDEX_KEY || 'index.json';   // v239: the weather tiles (wx.py) keep their own index, wx/index.json

// R2's S3 keys can be derived from an API token: key id = the token's id, secret = SHA-256 of the token value
async function creds() {
  if (process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) return { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY };
  const tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!tok) throw new Error('no CLOUDFLARE_API_TOKEN (or R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY)');
  for (const u of ['https://api.cloudflare.com/client/v4/user/tokens/verify', `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/tokens/verify`]) {
    const j = await (await fetch(u, { headers: { Authorization: `Bearer ${tok}` } })).json().catch(() => null);
    if (j?.success && j.result?.id) return { accessKeyId: j.result.id, secretAccessKey: createHash('sha256').update(tok).digest('hex') };
  }
  throw new Error('could not verify the Cloudflare API token');
}
const s3 = new S3Client({ region: 'auto', endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`, credentials: await creds() });

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}
async function pool(items, fn) {
  let i = 0, done = 0, failed = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < items.length) {
      const it = items[i++];
      for (let t = 0; ; t++) {
        try { await fn(it); done++; break; } catch (e) {
          if (t >= 4) { failed++; console.log('failed', it, String(e).slice(0, 120)); break; }
          await new Promise((r) => setTimeout(r, 1000 * 2 ** t));
        }
      }
      if ((done + failed) % 2000 === 0) console.log(`${done + failed} / ${items.length}`);
    }
  }));
  return { done, failed };
}
const put = async (key, body, cache) => s3.send(new PutObjectCommand({
  Bucket: BUCKET, Key: key, Body: body, CacheControl: cache,
  ContentType: key.endsWith('.json') ? 'application/json' : 'application/octet-stream',
}));

const files = [];
for await (const p of walk(OUT)) { const rel = relative(OUT, p).split(sep).join('/'); if (rel !== 'index.json') files.push(rel); }
console.log(`uploading ${files.length} files to r2://${BUCKET}`);
const up = await pool(files, async (rel) => put(rel, await readFile(join(OUT, rel)), 'public, max-age=31536000, immutable'));
console.log(`uploaded ${up.done}, failed ${up.failed}`);
if (up.failed) { console.log('::error::some tiles did not upload; index.json not updated, so the app keeps the previous day'); process.exit(1); }

// expired days: delete everything under layer/YYYYMMDD/ (deletes are free)
const idx = JSON.parse(await readFile(join(OUT, 'index.json'), 'utf8'));
for (const [layer, lay] of Object.entries(idx.layers)) {
  for (const day of lay.expired || []) {
    const prefix = `${layer}/${day.replace(/-/g, '')}/`;
    try {
      let n = 0, token;
      do {
        const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }));
        const keys = (r.Contents || []).map((o) => ({ Key: o.Key }));
        if (keys.length) { await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys, Quiet: true } })); n += keys.length; }
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      console.log(`deleted ${layer} ${day}: ${n} files`);
    } catch (e) { console.log(`::warning::could not delete ${layer} ${day}: ${String(e).slice(0, 120)}`); }
  }
  delete lay.expired;
}
await put(INDEX, JSON.stringify(idx), 'public, max-age=300');
console.log(`${INDEX} published`);
