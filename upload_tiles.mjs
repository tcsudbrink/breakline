// Publish what tiles.py built to the Vercel Blob store, then drop days past the 7-day window.
// Usage: BLOB_READ_WRITE_TOKEN=... GT_PUBLIC=https://<store>.public.blob.vercel-storage.com node upload_tiles.mjs OUT
// Tiles and meta.json sit at dated paths and never change, so they cache for a year; index.json caches 5 minutes
// and goes up last, so the app never sees a day whose tiles aren't all there yet.
import { put, del } from '@vercel/blob';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const OUT = process.argv[2] || 'site_gt';
const PUB = (process.env.GT_PUBLIC || '').replace(/\/$/, '');
const CONC = 40;   // Vercel Pro allows 75 uploads a second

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

const files = [];
for await (const p of walk(OUT)) { const rel = relative(OUT, p).split(sep).join('/'); if (rel !== 'index.json') files.push(rel); }
console.log(`uploading ${files.length} files`);
const up = await pool(files, async (rel) => put(rel, await readFile(join(OUT, rel)), {
  access: 'public', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 31536000,
  contentType: rel.endsWith('.json') ? 'application/json' : 'application/octet-stream',
}));
console.log(`uploaded ${up.done}, failed ${up.failed}`);
if (up.failed) { console.log('::error::some tiles did not upload; index.json not updated, so the app keeps the previous day'); process.exit(1); }

// expired days: work out their tile paths from their meta.json and delete them (deletes are free)
const idx = JSON.parse(await readFile(join(OUT, 'index.json'), 'utf8'));
for (const [layer, lay] of Object.entries(idx.layers)) {
  for (const day of lay.expired || []) {
    const tag = day.replace(/-/g, '');
    try {
      const m = await (await fetch(`${PUB}/${layer}/${tag}/meta.json`)).json(), urls = [`${PUB}/${layer}/${tag}/meta.json`];
      for (const [z, q] of Object.entries(m.zooms)) {
        const bits = Buffer.from(q.have, 'base64');
        for (let k = 0; k < q.nx * q.ny; k++) if (bits[k >> 3] & (128 >> (k & 7))) urls.push(`${PUB}/${layer}/${tag}/${z}/${k % q.nx}/${Math.floor(k / q.nx)}.gz`);
      }
      for (let i = 0; i < urls.length; i += 500) await del(urls.slice(i, i + 500));
      console.log(`deleted ${layer} ${day}: ${urls.length} files`);
    } catch (e) { console.log(`::warning::could not delete ${layer} ${day}: ${String(e).slice(0, 120)}`); }
  }
  delete lay.expired;
}
await put('index.json', JSON.stringify(idx), { access: 'public', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 300, contentType: 'application/json' });
console.log('index.json published');
