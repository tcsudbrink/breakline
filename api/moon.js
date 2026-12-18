// GET /api/moon: catch rates by moon phase per fish and area (api/_moon.js), for the app's fishing outlook. Counts only.
import { moonCounts } from './_moon.js';
export async function GET() {
  return Response.json({ v: 1, list: await moonCounts() }, { headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=21600' } });
}
