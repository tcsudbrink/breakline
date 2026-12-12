// Serves the global daily tiles from the R2 bucket to the app, read-only, with CORS.
// Deployed by .github/workflows/tiles.yml (wrangler deploy --config worker/wrangler.toml) to
// https://breakline-tiles.<account subdomain>.workers.dev. Only tile paths are served; anything else is a 404.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' };
// v275: csb/ = volunteer boat sonar cells (csb.py): csb/index.json and csb/YYYYMMDD/<lat>_<lon>.gz
const KEY = /^((wx\/|csb\/)?index\.json|[a-z]+\/\d{8}(\d\d)?\/(meta\.json|\d{1,2}\/\d{1,5}\/\d{1,5}\.gz)|csb\/\d{8}\/-?\d{1,2}_-?\d{1,3}\.gz)$/;

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405, headers: CORS });
    const key = new URL(req.url).pathname.slice(1);
    if (!KEY.test(key)) return new Response('not found', { status: 404, headers: CORS });
    const obj = await env.TILES.get(key);
    if (!obj) return new Response('not found', { status: 404, headers: { ...CORS, 'Cache-Control': 'public, max-age=300' } });
    const h = new Headers(CORS);
    obj.writeHttpMetadata(h);
    h.set('ETag', obj.httpEtag);
    if (!h.has('Cache-Control')) h.set('Cache-Control', key.endsWith('index.json') ? 'public, max-age=300' : 'public, max-age=31536000, immutable');
    return new Response(req.method === 'HEAD' ? null : obj.body, { headers: h });
  },
};
