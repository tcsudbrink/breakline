// /erddap/<host>/<path>?<query>  ->  NOAA ERDDAP (and NDBC), with Vercel's CDN keeping a shared copy.
// Only good answers are cached: a NOAA "busy" (503) or timeout is passed through uncached, so one bad
// moment at NOAA never sticks. Tiles from app.js repeat exactly, so after the first look (or the warm.mjs
// pre-load) everyone gets that water from the CDN in ~0.1 s and NOAA isn't asked again.
// Node runtime (not edge): NOAA can take 25+ s to start answering, past the edge runtime's 25 s limit.

const HOSTS = {
  pfeg: 'https://coastwatch.pfeg.noaa.gov/erddap/',
  cw: 'https://coastwatch.noaa.gov/erddap/',
  upwell: 'https://upwell.pfeg.noaa.gov/erddap/',
  aoml: 'https://cwcgom.aoml.noaa.gov/erddap/',
  ndbc: 'https://www.ndbc.noaa.gov/',
  pacioos: 'https://pae-paha.pacioos.hawaii.edu/erddap/',   // NOAA GFS + WaveWatch III (the weather forecast)
  enc: 'https://gis.charttools.noaa.gov/arcgis/rest/services/MCS/NOAAChartDisplay/MapServer/exts/MaritimeChartService/',   // NOAA chart tiles
};

// v151: back off when NOAA refuses us. In Dec 2026 NOAA's West Coast ERDDAP stopped answering Vercel's servers
// (connections hung ~10 s, and testers saw "Your IP address is on this ERDDAP's request blacklist"). Every app
// request still went through, and the retries made it worse. Now one refusal or hang marks that NOAA server as off
// for a while in this function instance, and the answer is cached on the CDN for a couple of minutes, so the app
// gets an instant "unavailable" (and shows the saved chart) instead of everyone queueing on a server that won't answer.
const OFF = {};                          // host -> time it may be asked again
const OFF_MS = { refused: 30 * 60 * 1000, hung: 5 * 60 * 1000 };
const NO_HUNG_BACKOFF = new Set(['ndbc', 'enc', 'pacioos']);   // a timeout here fails just that request
function off(name, why, status) {
  OFF[name] = Date.now() + OFF_MS[why];
  return new Response(why === 'refused' ? 'NOAA is refusing requests from Breakline right now' : 'NOAA not responding', {
    status, headers: { 'Cache-Control': 'no-store', 'CDN-Cache-Control': 'public, s-maxage=120', 'Access-Control-Allow-Origin': '*', 'X-Breakline-Off': why },
  });
}

export async function GET(req) {
  const u = new URL(req.url);
  // the rewrite keeps the original path; drop the path=... it may append to the query
  const m = u.pathname.match(/^\/erddap\/(\w+)\/(.*)$/), host = m && HOSTS[m[1]];
  if (!host) return new Response('unknown source', { status: 404 });
  const query = u.search.replace(/[?&]path=[^&]*$/, '');
  const pinned = !/last|latest_obs/.test(decodeURIComponent(query + m[2]));
  if ((OFF[m[1]] || 0) > Date.now()) return new Response('NOAA unavailable (backing off)', { status: 503, headers: { 'Cache-Control': 'no-store', 'CDN-Cache-Control': 'public, s-maxage=120', 'Access-Control-Allow-Origin': '*', 'X-Breakline-Off': 'backoff' } });
  let up;
  try {
    up = await fetch(host + m[2] + query, { headers: { 'User-Agent': 'Breakline/1.0 (+https://www.breaklinefishing.com)' }, signal: AbortSignal.timeout(55000) });
  } catch (e) {
    // a connection that never opens (NOAA's firewall) gives up in ~10 s; a slow answer on an open one takes the full 55 s.
    // PacIOOS (wind + seas) normally answers in ~1 s and its odd timeout is a one-off, so a single hang there must not
    // blank the weather layers for 5 minutes; it still backs off on a real refusal (403/429 below).
    return NO_HUNG_BACKOFF.has(m[1]) ? new Response('NOAA not responding', { status: 504, headers: { 'Cache-Control': 'no-store' } }) : off(m[1], 'hung', 504);
  }
  if (up.status === 403 || up.status === 429) {
    const t = await up.text().catch(() => '');
    if (up.status === 429 || /blacklist|too many requests/i.test(t)) return off(m[1], 'refused', 403);
    return new Response(t, { status: up.status, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  }
  const h = new Headers({ 'Content-Type': up.headers.get('content-type') || 'text/plain', 'Access-Control-Allow-Origin': '*' });
  if (up.ok) {
    // a fixed date (or the seafloor) never changes; "latest" is kept 6 h and refreshed in the background after that
    // v483: chart tiles stay on the device a week too (they were checked with the server again on every look)
    h.set('Cache-Control', m[1] === 'enc' ? 'public, max-age=604800' : 'public, max-age=0, must-revalidate');
    // chart tiles change with NOAA's weekly chart updates: keep a week, refresh in the background
    // v150: HF radar is hourly, so its "latest" keeps 20 min (it was 6 h, the same as the daily maps)
    const hourly = /ucsdHfr/.test(m[2]);
    h.set('CDN-Cache-Control', m[1] === 'enc' ? 'public, s-maxage=604800, stale-while-revalidate=2592000' : pinned ? 'public, s-maxage=31536000'
      : hourly ? 'public, s-maxage=1200, stale-while-revalidate=3600' : 'public, s-maxage=21600, stale-while-revalidate=604800');
  } else if (up.status === 404) {
    h.set('Cache-Control', 'public, max-age=0, must-revalidate');
    h.set('CDN-Cache-Control', 'public, s-maxage=600');       // "not published yet": ask again in 10 minutes
  } else {
    h.set('Cache-Control', 'no-store'); h.set('CDN-Cache-Control', 'no-store');
  }
  return new Response(up.body, { status: up.status, headers: h });
}
