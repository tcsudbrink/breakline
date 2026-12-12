/* Breakline v0.3 — RipCharts-style offshore chart on free NOAA/NASA data.
 *
 * Data is fetched for whatever part of the ocean is on screen (padded), at a resolution
 * that matches the zoom. Rasters are image overlays; land, coast, depth lines, breaks,
 * eddy rings, currents and the lat/lon or Loran grid are drawn on one screen-space canvas.
 */
(() => {
'use strict';

// ---------- Config ----------
// v166: catch script errors from the very first line. The usage logger is set up near the end of this file, so a
// startup error above it (like v165's) was never reported; it reads these when it starts.
const EARLY_ERRS = [];
addEventListener('error', (e) => { if (!window.BL_READY && e.message && EARLY_ERRS.length < 5) EARLY_ERRS.push(`${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`); });
// if startup never finished, the logger below never started either: send them straight to the usage log
setTimeout(() => { if (!window.BL_READY && EARLY_ERRS.length && /^https?:/.test(location.protocol)) { try { navigator.sendBeacon('/api/usage', JSON.stringify({ sid: `early-${Date.now().toString(36)}`, plat: 'web', dev: '?', ev: EARLY_ERRS.map((m) => ({ kind: 'error', t: Date.now(), msg: `startup halted: ${m}` })) })); } catch (e) { /* best effort */ } } }, 8000);
// v166: HTML escaping, defined first. It used to sit at line ~7000, and the spot list drawn during startup (with a
// bite window on any spot) hit it before it existed: that error stopped the rest of app.js (sync, chart taps, Ask).
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const WORLD = { s: -50, n: 60, w: -180, e: 200 };   // the whole fishing world (data windows still follow the screen)
// v188: the map pans 20 degrees past the dateline (Fiji's east side, the Lau group, Tonga, Samoa) instead of stopping at
// 180. Views east of 180 use longitudes 180-200; data in -180..180 is matched to them by wrapLon/frame shifts.
const wrapLon = (lo) => ((((lo + 180) % 360) + 360) % 360) - 180;
const chartLon = (lo) => (lo < -165 ? lo + 360 : lo);   // v245: where the map should go for a port there (Taveuni opened on empty water)
// Fishing zones: quick-jump views, a default home port, and the boxes the hourly prefetch covers (keep in sync with prefetch.py)
const ZONES = {
  ne: { label: 'Northeast canyons', view: [[39.0, -74.5], [41.6, -68.5]], home: 'Montauk', box: 'east' },
  ng: { label: 'New England: Cape Cod, Nantucket, the Vineyard', view: [[40.2, -71.8], [42.4, -68.6]], home: 'Nantucket', box: 'east' },
  // v165: widened north and east so the whole run from Hudson Canyon to Baltimore Canyon (and Norfolk) is on screen
  gom: { label: 'Gulf of Maine: Cape Cod to Bar Harbor', view: [[41.8, -71.0], [44.5, -67.0]], home: 'Gloucester', box: 'east' },
  ma: { label: 'Mid-Atlantic: Hudson to Norfolk canyons', view: [[35.6, -76.4], [40.2, -71.4]], home: 'Ocean City Inlet', box: 'east' },
  obx: { label: 'OBX: Oregon Inlet', view: [[35.1, -76.0], [36.5, -74.5]], home: 'Oregon Inlet', box: 'east' },
  hat: { label: 'OBX: Hatteras', view: [[34.55, -76.1], [35.95, -74.6]], home: 'Hatteras Inlet', box: 'east' },
  // v165: 'Carolinas & Georgia' (se) and 'Florida & Bahamas' (fl) split into the grounds people actually run to
  crc: { label: 'Crystal Coast NC: Morehead City, Big Rock', view: [[33.6, -77.6], [35.2, -75.6]], home: 'Beaufort Inlet', box: 'east' },
  sc: { label: 'South Carolina: Charleston, Georgetown, Murrells Inlet', view: [[31.8, -81.0], [33.8, -78.2]], home: 'Charleston', box: 'east' },
  ga: { label: 'Georgia: Savannah, St. Simons', view: [[30.6, -81.6], [32.2, -79.4]], home: 'Savannah (Tybee)', box: 'east' },
  nefl: { label: 'Northeast Florida: Jacksonville to Cape Canaveral', view: [[28.0, -81.6], [30.8, -79.0]], home: 'Port Canaveral', box: 'east' },
  sefl: { label: 'Southeast Florida: Palm Beach to Miami (Gulf Stream)', view: [[25.3, -80.6], [27.3, -78.8]], home: 'Palm Beach Inlet', box: 'fl' },
  keys: { label: 'Florida Keys: Key Largo to Key West', view: [[23.8, -83.4], [25.6, -80.0]], home: 'Islamorada (Whale Harbor)', box: 'fl' },
  bah: { label: 'Bahamas: Bimini, Berry Islands, Abacos, Nassau', view: [[23.4, -79.6], [27.0, -76.0]], home: 'Bimini', box: 'fl' },
  sbah: { label: 'Southern Bahamas: Exumas, Cat, Long Island, Crooked, Inagua', view: [[20.7, -76.6], [24.6, -72.7]], home: 'George Town (Exuma)', box: 'fl' },
  flg: { label: 'Florida Gulf: Clearwater to Naples', view: [[24.8, -85.0], [28.4, -81.6]], home: 'Clearwater Pass', box: 'fl' },
  // v165: out to Green Canyon (west of 91W) as well as Mississippi Canyon and the Midnight Lump
  gulf: { label: 'Northern Gulf: Venice, Orange Beach, Destin', view: [[26.5, -92.5], [30.6, -85.2]], home: 'Orange Beach (Perdido Pass)', box: 'east' },
  tx: { label: 'Texas: Galveston to South Padre', view: [[25.8, -97.6], [29.6, -93.2]], home: 'Port Aransas', box: 'east' },
  bda: { label: 'Bermuda', view: [[31.4, -65.6], [33.2, -63.8]], home: "St. George's", box: 'east' },
  tci: { label: 'Turks & Caicos', view: [[20.9, -72.9], [22.3, -71.0]], home: 'Providenciales', box: 'puntacana' },
  pr: { label: 'Puerto Rico & Virgin Islands', view: [[17.4, -67.6], [19.2, -64.2]], home: 'Fajardo', box: 'pr' },
  cr: { label: 'Costa Rica (Pacific)', view: [[7.6, -87.6], [11.2, -83.4]], home: 'Los Sueños', box: 'cr' },
  crs: { label: 'Costa Rica offshore / Cocos', view: [[3.0, -90.5], [10.5, -82.5]], home: 'Quepos (Pez Vela)', box: 'cr', noKeep: true },
  cabo: { label: 'Cabo San Lucas & Mag Bay', view: [[22.3, -113.2], [25.4, -108.9]], home: 'Cabo San Lucas', box: 'cabo' },
  chiapas: { label: 'Chiapas (Puerto Chiapas)', view: [[13.0, -95.0], [15.8, -91.6]], home: 'Puerto Chiapas', box: 'chiapas' },
  guat: { label: 'Guatemala (Puerto San José)', view: [[12.6, -92.4], [14.4, -89.8]], home: 'Puerto San José (Iztapa)', box: 'chiapas' },
  pan: { label: 'Panama (Piñas Bay, Pedasí)', view: [[6.4, -80.9], [8.8, -77.8]], home: 'Piñas Bay', box: 'pan' },
  sal: { label: 'El Salvador, Honduras (Gulf of Fonseca) & Nicaragua', view: [[12.2, -90.2], [13.9, -86.6]], home: 'Bahía del Sol', box: 'cam' },
  roa: { label: 'Honduras & Belize: Roatán, Utila, Bay Islands', view: [[15.6, -88.8], [17.9, -85.6]], home: 'Roatán (West End)', box: 'hon' },
  jam: { label: 'Jamaica & Cayman', view: [[17.3, -81.8], [19.6, -76.0]], home: 'Port Antonio', box: 'hon' },
  ven: { label: 'Venezuela: La Guaira, Los Roques, Margarita', view: [[10.3, -68.4], [12.2, -63.6]], home: 'La Guaira (Marina Caraballeda)', box: 'ven' },
  abc: { label: 'Aruba, Curaçao & Bonaire', view: [[11.6, -70.6], [12.8, -67.8]], home: 'Willemstad (Curaçao)', box: 'ven' },
  ctg: { label: 'Colombia (Caribbean): Cartagena, Santa Marta', view: [[9.8, -76.4], [11.9, -73.6]], home: 'Cartagena', box: 'ven' },
  col: { label: 'Colombia (Pacific): Bahía Solano, Nuquí', view: [[4.6, -78.8], [7.2, -76.9]], home: 'Bahía Solano', box: 'col' },
  ecu: { label: 'Ecuador: Salinas & Manta', view: [[-3.2, -82.4], [-0.2, -80.2]], home: 'Salinas', box: 'ecu' },
  gal: { label: 'Galápagos', view: [[-1.6, -91.8], [0.8, -89.0]], home: 'Puerto Ayora (Santa Cruz)', box: 'ecu' },
  per: { label: 'Peru: Cabo Blanco, Máncora, Tumbes', view: [[-5.2, -82.4], [-3.0, -80.2]], home: 'Cabo Blanco', box: 'per' },
  lim: { label: 'Peru: Lima & Callao', view: [[-13.2, -78.4], [-11.0, -76.4]], home: 'Callao', box: 'per' },
  chi: { label: 'Chile: Iquique & Arica (swordfish)', view: [[-21.4, -72.4], [-17.8, -69.9]], home: 'Iquique', box: 'chi' },
  tt: { label: 'Trinidad & Tobago, Grenada', view: [[10.0, -62.6], [12.4, -60.2]], home: 'Chaguaramas (Trinidad)', box: 'ven' },
  brn: { label: 'Northeast Brazil: Natal, Recife, Fernando de Noronha', view: [[-8.4, -36.2], [-3.0, -31.8]], home: 'Natal', box: 'brn' },
  vix: { label: 'Brazil: Vitória & Espírito Santo', view: [[-21.4, -40.8], [-19.2, -37.8]], home: 'Vitória', box: 'brs' },
  rio: { label: 'Brazil: Rio, Cabo Frio & Ilhabela', view: [[-24.4, -45.8], [-22.2, -41.2]], home: 'Cabo Frio', box: 'brs' },
  cancun: { label: 'Cancún, Isla Mujeres, Cozumel', view: [[19.9, -87.6], [22.3, -85.4]], home: 'Isla Mujeres', box: 'cancun' },
  puntacana: { label: 'Punta Cana / Cap Cana (DR)', view: [[17.5, -69.8], [19.4, -67.4]], home: 'Cap Cana', box: 'puntacana' },
  // v168: tester region; the north coast sits inside the same saved Punta Cana zone
  drn: { label: 'Dominican Republic north coast: Puerto Plata, Sosúa, Samaná', view: [[19.0, -71.3], [20.4, -68.8]], home: 'Puerto Plata (Ocean World)', box: 'puntacana' },
  stlucia: { label: 'St. Lucia', view: [[13.3, -61.6], [14.5, -60.4]], home: 'Rodney Bay', box: 'stlucia' },
  cv: { label: 'Cape Verde: Sal, Boa Vista, São Vicente, Santiago', view: [[14.6, -25.6], [17.4, -22.4]], home: 'Mindelo (São Vicente)', box: 'cv' },
  azo: { label: 'Azores: Faial, Pico, São Miguel, Terceira', view: [[36.8, -31.5], [39.9, -24.8]], home: 'Horta (Faial)', box: 'azo' },
  can: { label: 'Canary Islands: Gran Canaria, Tenerife, Lanzarote', view: [[27.4, -18.4], [29.6, -13.2]], home: 'Puerto Rico (Gran Canaria)', box: 'can' },
  gib: { label: 'Southern Spain: Barbate, Tarifa, Strait of Gibraltar', view: [[35.6, -7.5], [37.4, -3.8]], home: 'Barbate', box: 'esp' },
  bal: { label: 'Balearics: Mallorca, Menorca, Ibiza', view: [[38.4, 0.8], [40.3, 4.6]], home: 'Palma (Mallorca)', box: 'esp' },
  cant: { label: 'Northern Spain: Bay of Biscay, Santander, Getaria', view: [[43.1, -6.2], [44.6, -1.5]], home: 'Santander', box: 'esp' },
  sey: { label: 'Seychelles: Mahé, Praslin, Denis, Bird', view: [[-6.0, 54.2], [-3.0, 57.0]], home: 'Victoria (Mahé)', box: 'sey' },
  haw: { label: 'Hawaii: Kona, Oahu, Maui, Kauai', view: [[18.5, -160.5], [22.6, -154.5]], home: 'Kona (Honokohau Harbor)', box: 'haw' },
  cal: { label: 'Southern California & northern Baja', view: [[31.4, -121.0], [34.6, -116.8]], home: 'San Diego (Point Loma)', box: 'cal' },
  ncal: { label: 'Central & Northern California: Monterey to Bodega Bay', view: [[35.6, -124.4], [38.8, -121.6]], home: 'Half Moon Bay (Pillar Point)', box: 'ncal' },
  pnw: { label: 'Pacific Northwest: Oregon & Washington albacore', view: [[42.0, -128.5], [48.6, -123.8]], home: 'Westport', box: 'pnw' },
  // v101: Mexico Pacific, Leeward Islands, Bahia, Madeira, Mauritius & Réunion, New Zealand
  mxp: { label: 'Mexico Pacific: Mazatlán, Puerto Vallarta, Manzanillo, Ixtapa, Acapulco', view: [[16.4, -106.8], [21.4, -99.4]], home: 'Puerto Vallarta (Marina Vallarta)', box: 'mxp' },
  lee: { label: 'Leeward Islands: Antigua, St. Maarten, St. Barth, St. Kitts', view: [[16.6, -63.4], [18.4, -61.2]], home: 'Antigua (Falmouth Harbour)', box: 'lee' },
  bba: { label: 'Brazil: Bahia (Salvador, Canavieiras, Porto Seguro)', view: [[-17.0, -39.6], [-12.6, -37.2]], home: 'Canavieiras', box: 'bba' },
  mad: { label: 'Madeira & Porto Santo', view: [[32.3, -17.6], [33.2, -16.0]], home: 'Funchal (Madeira)', box: 'mad' },
  mus: { label: 'Mauritius & Réunion', view: [[-21.5, 55.1], [-19.7, 58.0]], home: 'Black River (Mauritius)', box: 'mus' },
  nz: { label: 'New Zealand: Bay of Islands, Tutukaka, Whitianga', view: [[-37.4, 173.4], [-34.6, 176.6]], home: 'Russell (Bay of Islands)', box: 'nz' },
  // v192: views east of 180 use 180-200 so the map can pan between Fiji, Tonga and Samoa without hitting the dateline
  fiji: { label: 'Fiji: Denarau, Pacific Harbour, Suva, Savusavu, Taveuni', view: [[-19.4, 176.6], [-15.9, 180.6]], home: 'Port Denarau', box: 'fiji' },
  ton: { label: "Tonga: Nuku'alofa, Ha'apai, Vava'u", view: [[-21.7, 184.0], [-18.3, 186.6]], home: "Nuku'alofa (Faua)", box: 'ton' },
  sam: { label: 'Samoa & American Samoa: Apia, Pago Pago', view: [[-14.6, 187.6], [-13.2, 190.0]], home: 'Apia', box: 'sam' },
  zaf: { label: 'South Africa: Cape Point, Struisbaai, KZN', view: [[-35.6, 17.0], [-28.0, 33.0]], home: 'Cape Town (V&A Waterfront)', box: 'zaf' },
  ken: { label: 'Kenya & Tanzania: Watamu, Malindi, Pemba', view: [[-7.5, 38.8], [-2.2, 41.8]], home: 'Watamu', box: 'ken' },
  moz: { label: 'Mozambique: Bazaruto, Tofo, Ponta do Ouro', view: [[-27.0, 32.6], [-20.5, 36.5]], home: 'Vilanculos', box: 'moz' },
  qld: { label: 'Queensland: Cairns, Lizard Island, Gold Coast', view: [[-19.5, 144.8], [-14.2, 148.5]], home: 'Cairns', box: 'qld' },
  nsw: { label: 'New South Wales: Port Stephens, Sydney, Bermagui', view: [[-37.8, 149.2], [-31.8, 154.5]], home: 'Port Stephens', box: 'nsw' },
  vic: { label: 'Victoria, Tasmania & SA: southern bluefin', view: [[-44.0, 140.0], [-37.6, 149.8]], home: 'Portland (Victoria)', box: 'vic' },
  wa: { label: 'Western Australia: Exmouth, Ningaloo, Perth', view: [[-24.0, 111.8], [-20.6, 115.0]], home: 'Exmouth', box: 'wa' },
};
const PRE_BOX = {
  east: { s: 23.0, n: 46.0, w: -98.0, e: -60.0 }, fl: { s: 20.0, n: 28.5, w: -85.0, e: -72.0 }, cr: { s: -1.0, n: 13.0, w: -96.0, e: -78.0 },
  cabo: { s: 21.0, n: 27.5, w: -117.0, e: -106.5 }, chiapas: { s: 11.5, n: 17.5, w: -98.0, e: -90.0 }, cancun: { s: 18.5, n: 23.5, w: -89.0, e: -84.0 },
  puntacana: { s: 16.5, n: 23.5, w: -73.5, e: -66.0 }, stlucia: { s: 11.5, n: 16.0, w: -63.0, e: -59.0 },
  cv: { s: 13.5, n: 18.0, w: -26.5, e: -21.5 },
  azo: { s: 35.5, n: 41.0, w: -32.5, e: -24.0 },
  can: { s: 26.5, n: 30.5, w: -19.0, e: -12.5 },
  esp: { s: 35.0, n: 44.5, w: -10.0, e: 5.0 },
  sey: { s: -8.0, n: -2.0, w: 52.0, e: 58.0 },
  pr: { s: 16.5, n: 20.0, w: -68.5, e: -63.5 },
  haw: { s: 17.5, n: 23.5, w: -161.5, e: -153.5 },
  cal: { s: 29.5, n: 35.0, w: -122.0, e: -116.0 },
  ncal: { s: 34.5, n: 40.0, w: -126.0, e: -120.5 },
  pnw: { s: 41.5, n: 49.0, w: -130.0, e: -123.5 },
  zaf: { s: -36.5, n: -27.0, w: 16.0, e: 33.5 },
  ken: { s: -11.0, n: -1.5, w: 38.5, e: 45.0 },
  moz: { s: -27.0, n: -18.5, w: 32.5, e: 38.5 },
  qld: { s: -28.5, n: -14.0, w: 144.5, e: 156.0 },
  nsw: { s: -38.5, n: -28.0, w: 148.5, e: 155.5 },
  vic: { s: -44.5, n: -37.0, w: 137.0, e: 150.5 },
  wa: { s: -33.0, n: -20.0, w: 111.0, e: 116.5 },
  cam: { s: 10.5, n: 15.0, w: -91.5, e: -85.5 },
  pan: { s: 4.5, n: 10.0, w: -83.0, e: -77.0 },
  hon: { s: 15.0, n: 19.5, w: -89.0, e: -76.0 },
  ven: { s: 9.5, n: 13.5, w: -76.5, e: -60.5 },
  ecu: { s: -4.0, n: 2.0, w: -92.5, e: -79.5 },
  brn: { s: -9.5, n: 1.5, w: -41.0, e: -28.5 },
  brs: { s: -25.5, n: -18.5, w: -48.5, e: -37.5 },
  per: { s: -14.0, n: -3.0, w: -82.5, e: -76.0 },
  chi: { s: -24.5, n: -17.5, w: -73.5, e: -69.5 },
  col: { s: 1.0, n: 7.5, w: -81.0, e: -76.5 },
  mxp: { s: 15.5, n: 23.8, w: -107.5, e: -98.5 },
  lee: { s: 15.5, n: 19.0, w: -64.0, e: -60.5 },
  bba: { s: -18.8, n: -9.2, w: -40.5, e: -34.8 },
  mad: { s: 31.5, n: 34.0, w: -18.5, e: -15.5 },
  mus: { s: -22.0, n: -19.0, w: 54.8, e: 58.3 },
  nz: { s: -38.5, n: -34.0, w: 172.0, e: 179.0 },
};
// Boxes the hourly satellite can't see (GOES-19/18 only cover the Americas): hourly temps aren't offered there
const NO_HOURLY = new Set(['zaf', 'ken', 'moz', 'qld', 'nsw', 'vic', 'wa', 'azo', 'can', 'esp', 'sey', 'mad', 'mus', 'nz', 'fiji', 'ton', 'sam']);   // Azores/Canaries/Spain sit too low on GOES-19's horizon
// older areas share big saved boxes (east, fl...), so their home-port lists group by the Jump-to view; new areas by their own box
const NO_JUMPVIEW_GROUP = new Set(['ng', 'ne', 'ma', 'crc', 'sc', 'ga', 'nefl', 'sefl', 'keys', 'bah', 'flg', 'gulf', 'tx', 'bda', 'tci', 'pr', 'puntacana', 'drn', 'stlucia', 'cancun', 'cabo', 'chiapas', 'guat', 'cr', 'crs', 'pan']);
const FATHOM = 1.8288;
const DEPTHS_MAJOR = [50, 100, 500, 1000];
const DEPTHS_MINOR = [10, 20, 30, 40, 200, 300, 1500, 2000];
// Inshore lines, in fathoms (labelled in feet like an inshore chart): 6, 12, 18, 30 ft
const DEPTHS_INSHORE = [1, 2, 3, 5];
// depth units (Settings): auto = fathoms offshore, feet inshore (the old behavior); or all feet, fathoms or meters
let DEPTH_UNIT = (() => { try { return JSON.parse(localStorage.getItem('breakline.depthUnit')) || 'auto'; } catch (e) { return 'auto'; } })();
const fmTxt = (fm) => (DEPTH_UNIT === 'ft' || (DEPTH_UNIT === 'auto' && fm < 10) ? `${Math.round(fm * 6).toLocaleString()} ft`
  : DEPTH_UNIT === 'm' ? `${Math.round(fm * FATHOM).toLocaleString()} m` : `${Math.round(fm).toLocaleString()} fm`);
const depthTxt = (m) => fmTxt(-m / FATHOM);
// v230 (round 16: the same spot read 121 fm in one place and 724 ft in another): every depth the app writes goes through these
const fmSpan = (a, b) => { const A = fmTxt(a), B = fmTxt(b); return A === B ? A : A.split(' ')[1] === B.split(' ')[1] ? `${A.split(' ')[0]}-${B}` : `${A} to ${B}`; };
const fmIn = () => (DEPTH_UNIT === 'ft' ? [6, 'ft'] : DEPTH_UNIT === 'm' ? [FATHOM, 'm'] : [1, 'fm']);      // boxes you type a depth in (saved in fathoms)
const fmBox = (fm) => (fm == null || fm === '' ? '' : String(Math.round(fm * fmIn()[0])));
const fmUnbox = (v) => (v == null ? null : v / fmIn()[0]);
const reefTxt = (fm) => (DEPTH_UNIT === 'auto' ? `${Math.round(fm * 6)} ft` : fmTxt(fm));
const txD = (t, v, txt) => tx(t, { ...v, n: '\u00a7' }).replace(/\u00a7 (fm|ft)/, txt);      // a sentence with '{n} fm' in it, in your unit

// Inlet positions are approximate (within ~0.5 nm), for range/bearing only.
const PORTS = [
  ['Gloucester', 42.580, -70.660], ['Chatham', 41.672, -69.940], ['Nantucket', 41.300, -70.095], ["Edgartown (Martha's Vineyard)", 41.390, -70.505],
  ['Point Judith', 41.360, -71.485], ['Montauk', 41.073, -71.936], ['Shinnecock Inlet', 40.840, -72.477], ['Manasquan Inlet', 40.103, -74.030],
  ['Barnegat Inlet', 39.760, -74.095], ['Absecon Inlet', 39.373, -74.410], ['Cape May Inlet', 38.947, -74.868],
  ['Indian River Inlet', 38.610, -75.065], ['Ocean City Inlet', 38.324, -75.085], ['Chincoteague Inlet', 37.860, -75.400],
  ['Wachapreague Inlet', 37.585, -75.600], ['Lynnhaven Inlet', 36.912, -76.090], ['Rudee Inlet', 36.830, -75.965],
  ['Oregon Inlet', 35.770, -75.530], ['Hatteras Inlet', 35.198, -75.760], ['Beaufort Inlet', 34.690, -76.670],
  ['Masonboro Inlet', 34.183, -77.815], ['Charleston', 32.750, -79.870], ['Port Canaveral', 28.410, -80.590],
  // v165: South Carolina, Georgia, Northeast Florida
  ['Murrells Inlet', 33.525, -79.035], ['Georgetown (Winyah Bay)', 33.205, -79.180], ['Hilton Head (Port Royal Sound)', 32.215, -80.660],
  ['Savannah (Tybee)', 32.020, -80.845], ['St. Simons (St. Simons Sound)', 31.110, -81.370], ['Jacksonville (Mayport)', 30.398, -81.385],
  ['St. Augustine Inlet', 29.915, -81.285], ['Ponce Inlet', 29.077, -80.915], ['Sebastian Inlet', 27.861, -80.445],
  ['Fort Pierce Inlet', 27.471, -80.290], ['Jupiter Inlet', 26.944, -80.070], ['Palm Beach Inlet', 26.772, -80.037],
  ['Boca Raton Inlet', 26.336, -80.070], ['Port Everglades', 26.092, -80.110], ['Miami (Government Cut)', 25.763, -80.130],
  ['Islamorada (Whale Harbor)', 24.940, -80.610], ['Marathon', 24.700, -81.100], ['Key West', 24.552, -81.800],
  ['Naples (Gordon Pass)', 26.093, -81.805], ['Boca Grande Pass', 26.710, -82.255], ["John's Pass", 27.780, -82.785], ['Clearwater Pass', 27.965, -82.830],
  ['Venice, LA', 29.270, -89.355], ['Pensacola Pass', 30.320, -87.310], ['Orange Beach (Perdido Pass)', 30.272, -87.555], ['Destin (East Pass)', 30.390, -86.513], ['Panama City (St. Andrew Pass)', 30.120, -85.730],
  ['Galveston', 29.340, -94.700], ['Freeport', 28.935, -95.300], ["Port O'Connor", 28.400, -96.390], ['Port Aransas', 27.835, -97.045], ['South Padre Island', 26.070, -97.155],
  ["St. George's", 32.380, -64.670], ['Providenciales', 21.790, -72.280],
  ['San Juan', 18.465, -66.115], ['Fajardo', 18.330, -65.630], ['Red Hook (St. Thomas)', 18.320, -64.845], ['Road Town (Tortola)', 18.420, -64.610],
  ['Bimini', 25.730, -79.300], ['Chub Cay', 25.410, -77.900], ['Nassau', 25.080, -77.350], ['Marsh Harbour', 26.545, -77.060],
  ['Marina Papagayo', 10.640, -85.660], ['Flamingo', 10.430, -85.790], ['Los Sueños', 9.645, -84.670],
  ['Quepos (Pez Vela)', 9.420, -84.170], ['Golfito', 8.620, -83.180],
  ['Cabo San Lucas', 22.880, -109.910], ['San José del Cabo', 23.050, -109.680], ['Buena Vista (East Cape)', 23.650, -109.640],
  ['Puerto San Carlos (Mag Bay)', 24.790, -112.110], ['Puerto Magdalena', 24.630, -112.150],
  ['Puerto Chiapas', 14.700, -92.400], ['Puerto San José (Iztapa)', 13.920, -90.790],
  ['Piñas Bay', 7.570, -78.190], ['Pedasí', 7.530, -80.020],
  ['Isla Mujeres', 21.250, -86.740], ['Cancún (Puerto Juárez)', 21.180, -86.800], ['Cozumel', 20.510, -86.950], ['Puerto Aventuras', 20.500, -87.230],
  ['Cap Cana', 18.430, -68.400], ['Punta Cana (Marina)', 18.500, -68.370],
  ['Horta (Faial)', 38.530, -28.623], ['Madalena (Pico)', 38.536, -28.530], ['Lajes do Pico', 38.394, -28.255], ['Angra do Heroísmo (Terceira)', 38.653, -27.217],
  ['Ponta Delgada (São Miguel)', 37.737, -25.660], ['Vila do Porto (Santa Maria)', 36.943, -25.150],
  ['Puerto Rico (Gran Canaria)', 27.784, -15.712], ['Puerto de Mogán', 27.816, -15.765], ['Las Palmas', 28.128, -15.425], ['Los Gigantes (Tenerife)', 28.245, -16.842],
  ['Puerto Colón (Tenerife)', 28.078, -16.737], ['Puerto Calero (Lanzarote)', 28.917, -13.704], ['Morro Jable (Fuerteventura)', 28.048, -14.357], ['La Restinga (El Hierro)', 27.640, -17.981],
  ['Barbate', 36.183, -5.927], ['Tarifa', 36.008, -5.604], ['Cádiz', 36.533, -6.288], ['Sotogrande', 36.288, -5.272], ['Puerto Banús', 36.484, -4.953], ['Málaga', 36.716, -4.416],
  ['Palma (Mallorca)', 39.565, 2.635], ["Port d'Andratx (Mallorca)", 39.543, 2.388], ['Ciutadella (Menorca)', 40.003, 3.836], ['Ibiza', 38.910, 1.440],
  ['Santander', 43.462, -3.795], ['Getxo (Bilbao)', 43.338, -3.016], ['Getaria', 43.305, -2.203], ['Gijón', 43.546, -5.668],
  ['Victoria (Mahé)', -4.617, 55.455], ['Baie Sainte Anne (Praslin)', -4.340, 55.765], ['Denis Island', -3.805, 55.667], ['Bird Island', -3.721, 55.205],
  ['Falmouth (Cape Cod)', 41.545, -70.615],
  ['Mindelo (São Vicente)', 16.889, -24.990], ['Porto Novo (Santo Antão)', 17.019, -25.064], ['Palmeira (Sal)', 16.755, -22.981], ['Santa Maria (Sal)', 16.597, -22.905],
  ['Sal Rei (Boa Vista)', 16.177, -22.918], ['Tarrafal (Santiago)', 15.278, -23.757], ['Praia (Santiago)', 14.912, -23.505],
  ['Rodney Bay', 14.080, -60.950], ['Marigot Bay', 13.970, -61.030], ['Vieux Fort', 13.730, -60.950],
  // Hawaii, Southern California, South & East Africa, Australia (v52)
  // v165: Central & Northern California, Oregon, Washington
  ['Morro Bay', 35.365, -120.860], ['Monterey', 36.605, -121.890], ['Santa Cruz', 36.962, -122.002], ['Half Moon Bay (Pillar Point)', 37.495, -122.485],
  ['San Francisco (Golden Gate)', 37.808, -122.475], ['Bodega Bay', 38.300, -123.055],
  ['Brookings', 42.045, -124.275], ['Charleston (Coos Bay)', 43.350, -124.330], ['Newport, OR (Yaquina Bay)', 44.615, -124.070],
  ['Garibaldi (Tillamook Bay)', 45.555, -123.920], ['Ilwaco (Columbia River)', 46.265, -124.040], ['Westport', 46.905, -124.110], ['Neah Bay', 48.370, -124.615],
  ['Honolulu (Kewalo Basin)', 21.290, -157.860], ['Waianae (Oahu)', 21.440, -158.190], ['Kona (Honokohau Harbor)', 19.670, -156.030], ['Lahaina (Maui)', 20.870, -156.680], ['Nawiliwili (Kauai)', 21.955, -159.350], ['San Diego (Point Loma)', 32.720, -117.235], ['Mission Bay', 32.760, -117.240], ['Oceanside', 33.205, -117.395], ['Dana Point', 33.460, -117.700], ['Newport Beach', 33.595, -117.880], ['Long Beach', 33.720, -118.180], ['Redondo Beach', 33.840, -118.400], ['Marina del Rey', 33.965, -118.460], ['Channel Islands Harbor (Oxnard)', 34.160, -119.225], ['Santa Barbara', 34.405, -119.690], ['Ensenada', 31.850, -116.630], ['Cape Town (V&A Waterfront)', -33.905, 18.420], ['Hout Bay', -34.050, 18.350], ["Simon's Town", -34.190, 18.435], ['Struisbaai', -34.810, 20.060], ['Mossel Bay', -34.180, 22.145], ['Gqeberha (Port Elizabeth)', -33.960, 25.630], ['Durban', -29.870, 31.030], ['Richards Bay', -28.800, 32.090], ['Sodwana Bay', -27.540, 32.680], ['Watamu', -3.360, 40.020], ['Malindi', -3.220, 40.120], ['Mombasa', -4.060, 39.680], ['Shimoni', -4.650, 39.380], ['Pemba Island', -5.060, 39.720], ['Zanzibar', -6.160, 39.190], ['Dar es Salaam', -6.820, 39.300], ['Vilanculos', -22.000, 35.320], ['Bazaruto', -21.600, 35.450], ['Tofo (Inhambane)', -23.850, 35.550], ['Maputo', -25.970, 32.570], ['Ponta do Ouro', -26.850, 32.900], ['Lizard Island', -14.670, 145.460], ['Port Douglas', -16.480, 145.465], ['Cairns', -16.920, 145.780], ['Townsville', -19.250, 146.820], ['Mooloolaba', -26.680, 153.120], ['Brisbane (Scarborough)', -27.200, 153.100], ['Gold Coast Seaway', -27.940, 153.430], ['Coffs Harbour', -30.300, 153.150], ['Port Macquarie', -31.430, 152.920], ['Port Stephens', -32.720, 152.100], ['Sydney (Rose Bay)', -33.870, 151.260], ['Wollongong', -34.420, 150.900], ['Ulladulla', -35.360, 150.475], ['Bermagui', -36.420, 150.070], ['Eden', -37.070, 149.910], ['Portland (Victoria)', -38.345, 141.610], ['Port Fairy', -38.390, 142.240], ['San Remo', -38.520, 145.370], ['St Helens (Tasmania)', -41.320, 148.280], ['Eaglehawk Neck (Tasmania)', -43.020, 147.930], ['Hobart', -42.880, 147.330], ['Exmouth', -21.955, 114.140], ['Coral Bay', -23.140, 113.770], ['Geraldton', -28.780, 114.610], ['Hillarys (Perth)', -31.820, 115.735], ['Fremantle', -32.060, 115.740],
  // Central & South America (v94)
  ['Bahía del Sol', 13.290, -88.900], ['La Libertad (El Salvador)', 13.480, -89.320], ['Marina Puesta del Sol (Nicaragua)', 12.620, -87.370],
  ['Bocas del Toro', 9.340, -82.240], ['Roatán (West End)', 16.300, -86.590], ['Belize City', 17.490, -88.190], ['George Town (Grand Cayman)', 19.290, -81.380], ['Port Antonio', 18.180, -76.450],
  ['La Guaira (Marina Caraballeda)', 10.620, -66.850], ['Los Roques (Gran Roque)', 11.950, -66.680], ['Porlamar (Margarita)', 10.960, -63.850],
  ['Willemstad (Curaçao)', 12.110, -68.930], ['Oranjestad (Aruba)', 12.520, -70.040], ['Kralendijk (Bonaire)', 12.150, -68.270], ['Cartagena', 10.400, -75.540], ['Santa Marta', 11.240, -74.220],
  ['Salinas', -2.210, -80.970], ['Manta', -0.940, -80.720], ['Puerto Ayora (Santa Cruz)', -0.750, -90.310], ['Puerto Baquerizo Moreno (San Cristóbal)', -0.900, -89.610],
  ['Natal', -5.780, -35.200], ['Recife', -8.060, -34.870], ['Fortaleza', -3.720, -38.480], ['Fernando de Noronha', -3.840, -32.410],
  ['Vitória', -20.320, -40.290], ['Guarapari', -20.670, -40.500], ['Cabo Frio', -22.880, -42.020], ['Rio de Janeiro (Marina da Glória)', -22.920, -43.170], ['Ilhabela', -23.780, -45.360],
  ['Cabo Blanco', -4.250, -81.230], ['Máncora', -4.105, -81.050], ['Tumbes (Puerto Pizarro)', -3.505, -80.400], ['Callao', -12.050, -77.150], ['Ancón', -11.775, -77.180],
  ['Iquique', -20.210, -70.155], ['Arica', -18.475, -70.325], ['Chaguaramas (Trinidad)', 10.680, -61.640], ['Crown Point (Tobago)', 11.150, -60.840], ["St. George's (Grenada)", 12.050, -61.750],
  ['Bahía Solano', 6.220, -77.400], ['Nuquí', 5.710, -77.270], ['Buenaventura', 3.880, -77.070], ['Tumaco', 1.800, -78.780],
  ['Utila', 16.090, -86.900], ['La Ceiba', 15.790, -86.790], ['Amapala (Gulf of Fonseca)', 13.290, -87.650],
  // More U.S. inlets and harbors, Maine to Texas (v99, Tyler: Pawleys Island, Sebastian Inlet and the rest)
  ['Bar Harbor', 44.390, -68.200], ['Boothbay Harbor', 43.830, -69.630], ['Portland, ME', 43.640, -70.225], ['Portsmouth, NH', 43.060, -70.700],
  ['Newburyport (Merrimack River)', 42.820, -70.810], ['Scituate', 42.200, -70.715], ['Provincetown', 42.050, -70.180], ['Hyannis', 41.630, -70.280],
  ['Westport, MA', 41.500, -71.070], ['Newport, RI', 41.470, -71.340], ['Block Island', 41.190, -71.590],
  ['Moriches Inlet', 40.760, -72.751], ['Fire Island Inlet', 40.628, -73.290], ['Jones Inlet', 40.585, -73.570], ['East Rockaway Inlet', 40.590, -73.752],
  ['Sandy Hook (Atlantic Highlands)', 40.460, -74.010], ['Shark River Inlet', 40.186, -74.008], ['Little Egg Inlet', 39.483, -74.296],
  ['Great Egg Harbor Inlet (Ocean City, NJ)', 39.295, -74.545], ['Townsends Inlet', 39.118, -74.690], ['Hereford Inlet (Wildwood)', 39.007, -74.775],
  ['Ocracoke Inlet', 35.070, -76.020], ['Bogue Inlet (Swansboro)', 34.643, -77.112], ['New River Inlet', 34.525, -77.335], ['New Topsail Inlet', 34.355, -77.650],
  ['Carolina Beach Inlet', 34.078, -77.882], ['Southport (Cape Fear River)', 33.885, -78.010], ['Lockwoods Folly Inlet', 33.917, -78.230],
  ['Shallotte Inlet', 33.900, -78.380], ['Little River Inlet', 33.847, -78.542], ['Murrells Inlet', 33.527, -79.030], ['Pawleys Island (Pawleys Inlet)', 33.400, -79.130],
  ['Georgetown (Winyah Bay)', 33.200, -79.165], ['Edisto Beach', 32.490, -80.300], ['Hilton Head (Port Royal Sound)', 32.200, -80.630],
  ['Savannah (Tybee)', 32.030, -80.850], ['St. Simons Sound', 31.115, -81.360], ['Fernandina (St. Marys Entrance)', 30.710, -81.400],
  ['Mayport (St. Johns River)', 30.400, -81.380], ['St. Augustine Inlet', 29.913, -81.285], ['Matanzas Inlet', 29.705, -81.228], ['Ponce Inlet', 29.077, -80.913],
  ['Sebastian Inlet', 27.861, -80.443], ['St. Lucie Inlet (Stuart)', 27.163, -80.150], ['Boynton Inlet', 26.545, -80.042], ['Hillsboro Inlet', 26.257, -80.080],
  ['Haulover Inlet', 25.900, -80.123], ['Key Largo', 25.090, -80.440],
  ['Marco Island', 25.940, -81.735], ['Fort Myers Beach (Matanzas Pass)', 26.455, -81.960], ['Venice Inlet', 27.113, -82.468], ['Sarasota (Big Pass)', 27.290, -82.565],
  ['Tarpon Springs (Anclote)', 28.170, -82.840], ['Crystal River', 28.910, -82.760], ['Cedar Key', 29.130, -83.040], ['Steinhatchee', 29.665, -83.395],
  ['Apalachicola (Bob Sikes Cut)', 29.610, -84.950], ['Port St. Joe', 29.870, -85.410], ['Mexico Beach', 29.940, -85.420],
  ['Dauphin Island', 30.230, -88.030], ['Biloxi', 30.390, -88.870], ['Grand Isle', 29.270, -89.940], ['Port Fourchon', 29.100, -90.200],
  ['Cameron (Calcasieu Pass)', 29.760, -93.340], ['Sabine Pass', 29.680, -93.830], ['Matagorda', 28.590, -95.980], ['Port Mansfield', 26.560, -97.270],
  // Latin America, the Caribbean and abroad: the main sport fishing ports (v101)
  ['Walkers Cay', 27.260, -78.400], ['Green Turtle Cay', 26.760, -77.330], ['Treasure Cay', 26.670, -77.290], ['Hope Town (Abaco)', 26.540, -76.960],
  ['West End (Grand Bahama)', 26.690, -78.970], ['Port Lucaya (Grand Bahama)', 26.510, -78.650], ['Cat Cay', 25.550, -79.270], ['Great Harbour Cay (Berry Islands)', 25.750, -77.860],
  ['Harbour Island', 25.500, -76.640], ['Spanish Wells', 25.540, -76.750], ['Cape Eleuthera', 24.840, -76.340], ['Highbourne Cay (Exumas)', 24.710, -76.820],
  ['Staniel Cay (Exumas)', 24.170, -76.440], ['George Town (Exuma)', 23.510, -75.770], ['Fresh Creek (Andros)', 24.730, -77.790], ['Stella Maris (Long Island)', 23.560, -75.270], ['San Salvador (Riding Rock)', 24.060, -74.530],
  // v204: more of the Bahamas (Tyler: Marsh Harbour, Crooked Island and the rest of the out islands)
  ['Spanish Cay (Abaco)', 26.948, -77.523], ['Grand Cay (Abaco)', 27.218, -78.318], ['Man-O-War Cay (Abaco)', 26.590, -77.005], ['Sandy Point (Abaco)', 26.017, -77.403],
  ["Governor's Harbour (Eleuthera)", 25.197, -76.247], ['Rock Sound (Eleuthera)', 24.866, -76.163], ['Nicholls Town (Andros)', 25.145, -78.005], ['Mangrove Cay (Andros)', 24.240, -77.640],
  ['Congo Town (South Andros)', 23.860, -77.530], ['Emerald Bay (Exuma)', 23.630, -75.920], ["Hawk's Nest (Cat Island)", 24.145, -75.525], ['New Bight (Cat Island)', 24.290, -75.420],
  ['Clarence Town (Long Island)', 23.103, -74.963], ['Port Nelson (Rum Cay)', 23.640, -74.840], ['Landrail Point (Crooked Island)', 22.820, -74.345], ['Spring Point (Acklins)', 22.450, -73.960],
  ["Abraham's Bay (Mayaguana)", 22.365, -73.000], ['Matthew Town (Great Inagua)', 20.950, -73.675], ['Duncan Town (Ragged Island)', 22.195, -75.725],
  ['Casa de Campo (La Romana)', 18.400, -68.900], ['Puerto Plata (Ocean World)', 19.830, -70.730], ['Samaná (Puerto Bahía)', 19.200, -69.360], ['Santo Domingo (Boca Chica)', 18.450, -69.610],
  ['Rincón', 18.340, -67.260], ['Palmas del Mar', 18.080, -65.790], ['Ponce', 17.970, -66.620], ['Boquerón', 18.020, -67.180], ['Christiansted (St. Croix)', 17.750, -64.700], ['Virgin Gorda (North Sound)', 18.500, -64.360],
  ['Antigua (Falmouth Harbour)', 17.010, -61.770], ['Jolly Harbour (Antigua)', 17.070, -61.890], ['Simpson Bay (St. Maarten)', 18.030, -63.100], ['Gustavia (St. Barth)', 17.900, -62.850],
  ['Basseterre (St. Kitts)', 17.290, -62.720], ['Anguilla (Sandy Ground)', 18.200, -63.090], ['Pointe-à-Pitre (Guadeloupe)', 16.220, -61.530],
  ['Le Marin (Martinique)', 14.470, -60.870], ['Port St. Charles (Barbados)', 13.260, -59.640], ['Bridgetown (Barbados)', 13.100, -59.630], ['Blue Lagoon (St. Vincent)', 13.130, -61.200], ['Roseau (Dominica)', 15.300, -61.390],
  ['Montego Bay', 18.470, -77.930], ['Ocho Rios', 18.410, -77.100], ['Kingston (Port Royal)', 17.940, -76.840],
  ['San Pedro (Ambergris Caye)', 17.920, -87.960], ['Caye Caulker', 17.740, -88.030], ['Placencia', 16.510, -88.370], ['Guanaja', 16.450, -85.890],
  ['Playa del Carmen', 20.620, -87.070], ['Puerto Morelos', 20.850, -86.870], ['Holbox', 21.520, -87.380], ['Mahahual', 18.710, -87.710],
  ['La Paz', 24.160, -110.320], ['Loreto', 26.010, -111.340], ['Los Barriles (East Cape)', 23.680, -109.700], ['Mazatlán', 23.190, -106.430],
  ['Puerto Vallarta (Marina Vallarta)', 20.660, -105.250], ['La Cruz de Huanacaxtle (Punta Mita)', 20.750, -105.380], ['Nuevo Vallarta', 20.700, -105.300], ['Barra de Navidad', 19.200, -104.680], ['Manzanillo', 19.060, -104.320],
  ['Ixtapa-Zihuatanejo', 17.640, -101.560], ['Acapulco', 16.850, -99.900], ['Puerto Escondido', 15.860, -97.070], ['Huatulco', 15.750, -96.130],
  ['San Juan del Sur (Nicaragua)', 11.250, -85.880], ['Tamarindo', 10.300, -85.840], ['Playas del Coco', 10.550, -85.700], ['Puntarenas', 9.970, -84.830],
  ['Drake Bay', 8.690, -83.670], ['Puerto Jiménez', 8.530, -83.310],
  ['Panama City (Flamenco Marina)', 8.910, -79.520], ['Contadora (Pearl Islands)', 8.630, -79.030], ['Boca Chica (Chiriquí)', 8.220, -82.210], ['Santa Catalina (Coiba)', 7.630, -81.250], ['Shelter Bay (Colón)', 9.370, -79.950],
  ['Puerto López', -1.560, -80.810], ['Tocopilla', -22.090, -70.210], ['Antofagasta', -23.650, -70.400],
  ['Ubatuba', -23.500, -45.070], ['Angra dos Reis', -23.010, -44.320], ['Búzios', -22.750, -41.880], ['Guarujá (Santos)', -24.000, -46.260], ['João Pessoa', -7.110, -34.830],
  ['Salvador', -12.970, -38.510], ['Canavieiras', -15.680, -38.950], ['Ilhéus', -14.790, -39.030], ['Porto Seguro', -16.450, -39.060], ['Itacaré', -14.280, -38.990], ['Maceió', -9.670, -35.720],
  ['Funchal (Madeira)', 32.645, -16.910], ['Calheta (Madeira)', 32.720, -17.180], ['Quinta do Lorde (Madeira)', 32.740, -16.710], ['Porto Santo', 33.060, -16.320],
  ['Cascais', 38.690, -9.420], ['Sesimbra', 38.440, -9.100], ['Lagos (Portugal)', 37.100, -8.670], ['Portimão', 37.120, -8.530], ['Vilamoura', 37.070, -8.120],
  ['Tazacorte (La Palma)', 28.640, -17.940], ['San Sebastián (La Gomera)', 28.090, -17.110],
  ['Black River (Mauritius)', -20.360, 57.370], ['Grand Baie (Mauritius)', -20.010, 57.580], ['Trou d’Eau Douce (Mauritius)', -20.240, 57.790], ['Le Morne (Mauritius)', -20.450, 57.310], ['Saint-Gilles (Réunion)', -21.050, 55.220], ['Le Port (Réunion)', -20.930, 55.290], ['Saint-Pierre (Réunion)', -21.340, 55.480],
  ['Russell (Bay of Islands)', -35.260, 174.120], ['Whangaroa', -35.050, 173.750], ['Mangonui', -34.990, 173.530], ['Tutukaka', -35.610, 174.530],
  ['Auckland (Westhaven)', -36.840, 174.750], ['Whitianga', -36.830, 175.710], ['Tauranga', -37.640, 176.170], ['Waihau Bay', -37.620, 177.920],
  // v192: Fiji, Tonga, Samoa (stored -180..180; the map shows them past the dateline)
  ['Port Denarau', -17.773, 177.383], ['Lautoka', -17.606, 177.437], ['Pacific Harbour (Beqa)', -18.262, 178.051], ['Suva (Royal Suva Yacht Club)', -18.125, 178.423],
  ['Savusavu', -16.780, 179.335], ['Taveuni (Matei)', -16.690, -179.880], ["Nuku'alofa (Faua)", -21.135, -175.195], ["Pangai (Ha'apai)", -19.800, -174.350],
  ["Neiafu (Vava'u)", -18.650, -173.983], ['Apia', -13.828, -171.762], ['Pago Pago', -14.276, -170.690],
];

const q = (s) => encodeURIComponent(s);
const latRange = (w, asc) => (asc ? `(${w.s}):${w.stride}:(${w.n})` : `(${w.n}):${w.stride}:(${w.s})`);
// v188: ERDDAP grids stop at 180: a window east of it asks for the same water at -180..-160; one across it gets the west part
const lonRange = (w) => (w.w >= 180 ? `(${+(w.w - 360).toFixed(4)}):${w.stride}:(${+(w.e - 360).toFixed(4)})` : `(${w.w}):${w.stride}:(${Math.min(w.e, 179.99)})`);
const C2F = (c) => c * 9 / 5 + 32;

// Satellite sources you can pick between (in the chart picker) for the two main charts.
// gap: true = cloud-free analysis; false = real passes with cloud holes.
const SST_C = (c) => (c > -2.5 && c < 40 ? C2F(c) : NaN), CHL = (x) => (x > 0 && x < 200 ? x : NaN);
const SRC = {
  sst: {
    mur: { label: 'MUR cloud-free', who: 'NASA JPL, 1 km', host: 'pfeg', id: 'jplMURSST41', v: 'analysed_sst', res: 0.01, asc: true, gap: true, t: '09:00:00Z' },
    geopolar: { label: 'Geo-polar blended', who: 'NOAA, 5 km', host: 'cw', id: 'noaacwBLENDEDsstDNDaily', v: 'analysed_sst', res: 0.05, asc: true, gap: true, t: '12:00:00Z' },
    pmday: { label: 'Afternoon passes', who: 'NOAA ACSPO, 2 km, clouds', host: 'cw', id: 'noaacwLEOACSPOSSTL3SnrtPMDay', v: 'sea_surface_temperature', res: 0.02, asc: false, t: '12:00:00Z' },
    amday: { label: 'Morning passes', who: 'NOAA ACSPO, 2 km, clouds', host: 'cw', id: 'noaacwLEOACSPOSSTL3SnrtAMDay', v: 'sea_surface_temperature', res: 0.02, asc: false, t: '12:00:00Z' },
    pmnight: { label: 'Night passes (PM)', who: 'NOAA ACSPO, 2 km, clouds', host: 'cw', id: 'noaacwLEOACSPOSSTL3SnrtPMNight', v: 'sea_surface_temperature', res: 0.02, asc: false, t: '12:00:00Z' },
    amnight: { label: 'Night passes (AM)', who: 'NOAA ACSPO, 2 km, clouds', host: 'cw', id: 'noaacwLEOACSPOSSTL3SnrtAMNight', v: 'sea_surface_temperature', res: 0.02, asc: false, t: '12:00:00Z' },
    comp1: { label: '1-day composite', who: 'GOES-19 hourly + polar passes, last 24 h', comp: 1, v: 'sst', res: 0.02, cells: 300 },
    comp3: { label: '3-day composite', who: 'GOES-19 hourly + polar passes, last 72 h', comp: 3, v: 'sst', res: 0.02, cells: 300 },
    comp7: { label: '7-day composite', who: 'Polar passes, last 7 days (fills in behind clouds; older water)', comp: 7, v: 'sst', res: 0.02, cells: 300 },
  },
  chl: {
    cm_l4: { label: 'Gap-free (Copernicus)', who: 'EU Copernicus multi-sensor, 4 km, cloud-filled', cm: 'chl_l4', res: 0.0417, gap: true },
    cm_l3: { label: 'Daily pass (Copernicus)', who: 'EU Copernicus multi-sensor, 4 km, clouds', cm: 'chl_l3', res: 0.0417 },
    dineof: { label: 'Gap-filled + newest clear', who: 'NOAA VIIRS/OLCI, 2 km', host: 'cw', id: 'noaacwNPPN20S3ASCIDINEOF2kmDaily', v: 'chlor_a', alt: true, res: 0.02083, asc: false, gap: true, nrt: true, t: '12:00:00Z' },
    s3a: { label: 'Sentinel-3A pass', who: 'Copernicus OLCI, 4 km, clouds', host: 'cw', id: 'noaacwS3AOLCIchlaDaily', v: 'chlor_a', alt: true, res: 0.0375, asc: false, t: '12:00:00Z' },
    s3b: { label: 'Sentinel-3B pass', who: 'Copernicus OLCI, 4 km, clouds', host: 'cw', id: 'noaacwS3BOLCIchlaDaily', v: 'chlor_a', alt: true, res: 0.0375, asc: false, t: '12:00:00Z' },
    // v281 (Tyler: "why is the chlorophyll shot so old"): NOAA's ERDDAP stopped both VIIRS color passes (NOAA-20 Nov 24, NOAA-21
    // Dec 5 2026). NASA still makes them: prefetch.py run_nasa_chl saves each day per zone (today's from the swaths at 2 km,
    // older days from NASA's 4 km daily map). own: only Breakline's saved copy, at any zoom; there is no live server to ask.
    n21: { label: 'NOAA-21 pass', who: 'NASA VIIRS, 2-4 km, clouds', own: true, v: 'chlor_a', res: 0.02, t: '18:00:00Z' },
    n20: { label: 'NOAA-20 pass', who: 'NASA VIIRS, 2-4 km, clouds', own: true, v: 'chlor_a', res: 0.02, t: '18:00:00Z' },
    comp1: { label: '1-day composite', who: 'VIIRS + OLCI passes, newest day', comp: 1, v: 'chlor_a', res: 0.02 },
    comp3: { label: '3-day composite', who: 'VIIRS + OLCI passes, last 3 days', comp: 3, v: 'chlor_a', res: 0.02 },
    comp7: { label: '7-day composite', who: 'VIIRS + OLCI passes, last 7 days', comp: 7, v: 'chlor_a', res: 0.02 },
  },
};
// Depth levels for salinity and oxygen (the Copernicus model's own levels, in meters below the surface)
const ZLEV = [{ l: 'Surface', e: null }, { l: '~50 ft', e: -15.81 }, { l: '~100 ft', e: -29.445 }, { l: '~150 ft', e: -47.374 }, { l: '~215 ft', e: -65.807 },
  { l: '~300 ft', e: -92.326 }, { l: '~510 ft', e: -155.851 }, { l: '~1,045 ft', e: -318.127 }];
const zlevTxt = () => (S.zlev ? ` at ${ZLEV[S.zlev].l}` : '');
const CUR_SRC = { sat: 'Satellite', hycom: 'HYCOM', rtofs: 'RTOFS' };
const srcUrl = (s, w, t) => `/erddap/${s.host}/griddap/${s.id}.asc?${q(`${s.v}[(${t || 'last'})]${s.alt ? '[(0.0)]' : ''}[${latRange(w, s.asc)}][${lonRange(w)}]`)}`;
const curSrc = (fam) => SRC[fam][S.src[fam]] || Object.values(SRC[fam])[0];

// Every product: where its data lives, native resolution, how many cells to aim for across the window
// LAYER_GUIDE and KSW sit up here (not next to the code that uses them) because the legend can draw while the
// rest of this file is still waiting on a load; a const further down is not defined yet then (UAT R7: CHL crash).
// ---------- Layer guide: the ⓘ next to the legend title explains the chart you're looking at ----------
// what = what the colors are, good = what fishermen look for, watch = limits of the data.
const LAYER_GUIDE = {
  sst: {
    what: 'Surface water temperature from satellites. Pick the source under the Water temp button: single passes are the sharpest but clouds leave holes; the blended and cloud-free products fill the holes by estimating, so they smooth out small breaks.',
    good: ['Temperature breaks: places where the colors bunch up tight, meaning the water changes 1-2°F or more within a mile or two. Bait collects on them and predators patrol them.',
      'Work the warm side of a break, and anywhere a break crosses structure (canyon heads, the 100 fathom curve, humps).',
      'Match the water to the fish: open Where to fish and pick a species to see its sweet spot (yellowfin about 71-84°F, white marlin 73-84°F, mahi 73-84°F, bluefin 57-72°F).'],
    watch: 'A pass is a snapshot of the very top skin of the water, and it can be a day or more old. Breaks move several miles a day in the Gulf Stream.',
  },
  goes: {
    what: 'Surface temperature from the GOES-19 weather satellite, which sees the whole region every hour. Each pixel is the newest clear look from the last 24 hours, so you see a break moving through the day.',
    good: ['The same breaks as Water temp, but fresher: use it to check where a break is this morning, not where it was yesterday.',
      'Step through the hours to see which way a break or eddy edge is drifting, then set up ahead of it.'],
    watch: 'It is coarser (about 2 km) than the polar passes, and it cannot see through clouds. Breakline keeps its own saved copy, built straight from NOAA\'s satellite files.',
  },
  chl: {
    what: 'Chlorophyll is plankton, measured by the color of the water from space. It stands in for food and water clarity: purple and blue is clean, low-food blue water; green and yellow is plankton-rich; orange and red is dirty coastal or river water.',
    good: ['Color edges: where blue water meets green within a mile or two. One of the most reliable signs offshore, and it often shows when the temperature does not.',
      'For billfish, tuna and mahi, fish the blue side of the edge, roughly 0.1-0.3 mg/m³ ("blue-green" transition water).',
      'Green water close to a clean edge holds the bait; very green water far from any edge is usually slow for pelagics.'],
    watch: 'Clouds leave gaps. The gap-free products fill them by estimating, and NOAA\'s gap-free product can run weeks behind, so check the date in the legend.',
  },
  sss: {
    what: 'How salty the water is, in PSU (about parts per thousand). Open ocean and the Gulf Stream run 35.5-36.5; shelf water 32-34; river and sound outflow lower. The surface reading is from NASA\'s SMAP satellite; the deeper levels (pick a depth under the button) are from the Copernicus ocean model.',
    good: ['Salinity edges: a fast change in saltiness is a boundary between two water masses. It can show an edge when the surface temps have evened out, which happens a lot in summer.',
      'Blue-water species (billfish, tuna, wahoo) are most comfortable in full ocean salinity, about 35 and up.',
      'The edge of a river plume (the Mississippi, the Chesapeake, the Amazon water that reaches the Caribbean) gathers weed, bait and mahi. Fish the salty side.',
      'At depth: salty water under the surface often marks where the Gulf Stream or an eddy really is, even when the surface has been mixed by wind.'],
    watch: 'The satellite is coarse (about 25 km) and cannot read close to land, so it misses small inlet and sound outflows. Use it for the big picture, then fine-tune on temp and color.',
  },
  tdep: {
    what: 'Water temperature below the surface, from the Copernicus ocean model (about 5 mi detail, daily). Pick a depth with the Depth button. Tap ▶ on the date bar to see the model forecast up to 9 days ahead.',
    good: ['The thermocline: where the temp drops fast between two depths is where bait and gamefish hold. Compare 50, 100 and 150 ft.',
      'Tuna and billfish feed under warm surface water as long as the water below stays in their range: yellowfin and bigeye range much deeper than mahi or sailfish.',
      'A warm eddy that is deep (still warm at 300 ft) holds fish longer than a thin warm skin that the wind can mix away.',
      'Use the forecast days to see where a break or eddy is heading before your trip.'],
    watch: 'This is a model, not a satellite picture: it is smoother than the real ocean and can place an edge a few miles off. Use the satellite Temp chart for exact breaks at the surface.',
  },
  tbot: {
    what: 'Water temperature right on the bottom, from the Copernicus ocean model, daily, with a 9-day forecast.',
    good: ['Bottom fish (sea bass, tilefish, grouper, snapper, flounder, fluke) move with bottom temps, not surface temps.',
      'Cold bottom water pushing onto the shelf (a "cold pool") moves fluke, sea bass and tautog. Fish the warm side of it.',
      'In the fall, the first warm-to-cool change on the bottom starts the inshore-to-offshore migration of many bottom species.'],
    watch: 'A model at about 5 mi detail. Over rough ledges and canyon walls the real bottom temp changes faster than the chart shows.',
  },
  phyc: {
    what: 'Phytoplankton (the tiny plants at the base of the food chain), as carbon in the water, from the Copernicus biogeochemistry model. Daily, with a 9-day forecast, and depth levels.',
    good: ['Plankton feeds the bait, and the bait feeds the fish. Edges between rich (green and yellow) and poor (blue) water are where bait stacks up.',
      'Below the surface, a "deep plankton layer" at 100-200 ft often holds bait that sonar shows but the satellite color chart cannot see.',
      'Use it with Color (chlorophyll): when clouds block the satellites, this model still gives you the picture.'],
    watch: 'A model at about 15 mi detail. The satellite Color chart is sharper whenever it has a clear view.',
  },
  zsd: {
    what: 'How deep you could see a white disk in the water (Secchi depth), in feet, from Copernicus satellites, gap-filled daily. Deep blue water reads 60-150+ ft, green shelf water 10-40 ft.',
    good: ['Billfish, tuna and wahoo hunt by sight: the clear blue side of a clarity edge is where to troll.',
      'The sharp line where clear and murky water meet is a rip: bait, weed and mahi collect on it.',
      'Inshore, a little stain (10-25 ft) is good for stripers, reds and trout; gin-clear water makes them shy.'],
    watch: 'Gap-filled from about 3 mi satellite readings, so very new edges after a storm can lag by a day.',
  },
  o2: {
    what: 'Dissolved oxygen in the water, in mg/L, from the Copernicus ocean model (an estimate, not a measurement). Use the depth buttons to look below the surface: the surface is almost always well oxygenated, so the deeper levels are where this layer earns its keep.',
    good: ['Tuna and billfish burn a lot of oxygen. Yellowfin, skipjack, marlin and sailfish mostly stay in water above about 5 mg/L; bigeye and swordfish can dive into much lower oxygen.',
      'Where low-oxygen water comes up shallow (it shows as orange and red at 150-300 ft), the fish get squeezed into the top layer. That makes them easier to raise on the troll and on topwater. This is a big deal in the eastern Pacific (Costa Rica, Panama, Guatemala, Chiapas, Cabo).',
      'Where oxygen stays high deep down (blue), fish can spread out and dive, so run some baits deeper.',
      'Nearshore in the northern Gulf in summer, red near the bottom is the "dead zone": bottom fish move out of it.'],
    watch: 'Off the U.S. East Coast and in the Caribbean the oxygen stays fine to well below fishing depths, so this layer changes little there. It is a model at about 15 nm detail, updated daily: use it for the big picture.',
  },
  mld: {
    what: 'Mixed layer depth: how deep the warm, stirred-up surface layer goes before the water starts getting colder fast (the top of the thermocline). Light colors are shallow, dark colors are deep.',
    good: ['Shallow (roughly under 100-150 ft): bait and predators are pinned in a thin warm layer near the surface. Good for trolling and topwater.',
      'Deep (200 ft and more): fish have room to go deep, especially in midday sun. Run planers, downriggers or deep divers, or chunk and drop.',
      'A sharp change in mixed layer depth marks the edge of an eddy or the Gulf Stream, even under clouds.'],
    watch: 'From NOAA, about 9 km detail, daily. It has no reading over most of the continental shelf (inside about the 100 fathom line), and none for the Pacific zones.',
  },
  shear: {
    what: 'Current shear: how fast the current changes speed or direction across a mile, worked out from HF radar (near shore, every hour) and satellite currents. Bright bands are rips and current edges, where water slides past water.',
    good: ['Rips and current edges collect bait, weed and foam. Troll along a bright band.',
      'Best where a bright band lines up with a temp or color break, or crosses a ledge or canyon wall.',
      'Near shore HF radar makes it sharp (about 1 km zoomed in); offshore it comes from satellite currents and is much coarser.'],
    watch: 'Offshore, past HF radar range, it can only show broad current edges (about 15 nm detail).',
  },
  weed: {   // v261 (round 18): the Weedlines (i) opened the water temp note
    what: 'Weedlines: lines where sargassum weed is likely to be collecting, worked out from where surface currents pull water together, drawn over a gray water temp chart.',
    good: ['Troll along a weedline, and work the side with the bluest water. Mahi, wahoo, tuna and billfish hang under weed for the bait it hides.',
      'Best where a weedline sits on a temperature or color break.',
      'Scattered patches on a line matter as much as one big mat: look for birds working over them.'],
    watch: 'Weed lines move with wind and current through the day, so the lines show where weed is likely, not a photo of it. Look for it once you are there.',
  },
  ftle: {
    what: 'Fronts worked out by Breakline from the last several days of currents (the FSLE/FTLE method oceanographers use). The bright lines are where water coming from different directions is being pulled together and stretched into a line.',
    good: ['Bright ridges are convergence lines: weed, debris, foam and bait get herded onto them. Troll along them.',
      'Best of all where a bright ridge lines up with a temperature or color break: that front is real and being fed.',
      'It comes from currents, not pictures, so it works under clouds when the temp and color charts are blank.'],
    watch: 'Coarse (about 15 nm), so it tells you which area to run to. Find the exact edge on temp or color once you are there.',
  },
  ssh: {
    what: 'Altimetry: the height of the sea surface measured by satellite radar, compared with normal. Red (+) is high water, usually a warm eddy or the Gulf Stream, spinning clockwise. Blue (-) is low water, usually a cold eddy spinning counterclockwise.',
    good: ['The edges of eddies, where red meets blue or where colors bunch up, carry the fastest current and the best breaks.',
      'Warm eddies (red) bring blue water and pelagics onto the shelf edge. Cold eddies (blue) pull up nutrients, turn green and hold bait around their rims.',
      'It sees through clouds, so use it to find eddies when the temp chart is blank.'],
    watch: 'Detail is about 15 km and it is a blend of several days, so it shows the big features, not small breaks.',
  },
  cur: {
    what: 'Surface current speed (colors) and direction (arrows). Pick a source: HF radar and satellite (measured, best near the coast), or the HYCOM and RTOFS ocean models (they cover everywhere and forecast ahead).',
    good: ['Current edges, where fast water meets slow water, line up with the breaks and hold bait.',
      'Bait and pelagics stack on the up-current side of canyons, ledges, humps and wrecks, where current pushes water up.',
      'Use the arrows to plan your drift and set your spread, and to see which way a break will move.'],
    watch: 'The models can place the Gulf Stream edge several miles off. If HF radar covers your area, trust it over the models.',
  },
  wx: {
    what: 'Wind or wave forecast from the GFS and wave models. Switch between Wind and Waves with the buttons, and use the time slider to look ahead.',
    good: ['Pick your day and your run: watch the wind against the current (wind blowing into the Gulf Stream stands the seas up).',
      'A steady wind for a couple of days lines up weed and pushes warm water onto the shelf.'],
    watch: 'A forecast, not a report. Check NOAA marine forecasts before you go.',
  },
  fish: {
    what: 'Breakline\'s 0-100 hot-spot score for the species you pick. It combines the temperature sweet spot, temp breaks, color, bottom structure, eddies, and your own logged catches if you have any.',
    good: ['Bright yellow and orange are where several good signs line up. Use it as a short list of places to check.',
      'Log your catches with Track my day: after three or more catches of a species, the score tunes itself to the water you actually caught them in.'],
    watch: 'It is only as fresh as the satellite data under it, and clouds leave gaps. It is a guide, not a promise.',
  },
  ana: {
    what: 'Ocean analysis: hourly temps where clear, with breaks, eddies and currents drawn on top, so you see the whole picture on one chart.',
    good: ['Look for places where several things agree: a temp break, an eddy edge and current all in the same spot.'],
    watch: 'Built from the other layers, so it has the same gaps and lags.',
  },
  bottom: {
    what: 'The shape of the bottom, shaded so canyons, ledges and humps stand out, with depth in fathoms.',
    good: ['Canyon heads, the 100 fathom curve, ledges and humps push current up and hold bait.',
      'The best spots are where structure meets a temp or color break.'],
    watch: 'Built from NOAA survey data. Check your sounder on the spot.',
  },
};

// Map key swatches
const KSW = {   // little SVG swatches drawn the way the chart draws them
  hatch: '<svg viewBox="0 0 34 14"><rect x="1" y="1" width="32" height="12" fill="#7ddc3a"/><path d="M1 11 L11 1 M9 13 L21 1 M19 13 L31 1 M29 13 L33 9" stroke="rgba(20,45,15,.6)" stroke-width="1.3"/></svg>',
  bands: '<svg viewBox="0 0 34 14"><rect x="1" y="1" width="11" height="12" fill="#1fd1b0"/><rect x="12" y="1" width="11" height="12" fill="#7ddc3a"/><rect x="23" y="1" width="10" height="12" fill="#f2e030"/><path d="M12 1 V13 M23 1 V13" stroke="rgba(0,0,0,.5)"/></svg>',
  brk: '<svg viewBox="0 0 34 14"><path d="M2 9 L32 5" stroke="#000" stroke-width="5.5"/><path d="M2 9 L32 5" stroke="#fff" stroke-width="2.6"/></svg>',
  tl: '<svg viewBox="0 0 34 14"><path d="M2 9 L32 5" stroke="#000" stroke-width="6.6"/><path d="M2 9 L32 5" stroke="#fff" stroke-width="4.8"/><path d="M2 9 L32 5" stroke="#ff3030" stroke-width="3"/></svg>',
  pl: '<svg viewBox="0 0 34 14"><path d="M2 9 L32 5" stroke="#000" stroke-width="6.6"/><path d="M2 9 L32 5" stroke="#fff" stroke-width="4.8"/><path d="M2 9 L32 5" stroke="#2bff6a" stroke-width="3"/></svg>',
  cline: '<svg viewBox="0 0 34 14"><path d="M1 7 L33 7" stroke="#000" stroke-width="5"/><path d="M1 7 L33 7" stroke="#5dff9e" stroke-width="2.6" stroke-dasharray="9 5"/></svg>',
  kt15: '<svg viewBox="0 0 34 14"><path d="M1 7 L33 7" stroke="#000" stroke-width="5"/><path d="M1 7 L33 7" stroke="#ff6ad5" stroke-width="2.6" stroke-dasharray="4 4"/></svg>',
  fm: '<svg viewBox="0 0 34 14"><path d="M2 8 Q17 3 32 8" stroke="#fff" stroke-width="4.5" fill="none"/><path d="M2 8 Q17 3 32 8" stroke="#000" stroke-width="1.8" fill="none"/></svg>',
  iso: '<svg viewBox="0 0 34 14"><path d="M2 8 Q17 2 32 8" stroke="rgba(0,0,0,.7)" stroke-width="1.2" fill="none"/></svg>',
  warm: '<svg viewBox="0 0 34 14"><path d="M2 7 L32 7" stroke="rgba(255,255,255,.5)" stroke-width="3.4"/><path d="M2 7 L32 7" stroke="#7a0f1c" stroke-width="1.6"/></svg>',
  cold: '<svg viewBox="0 0 34 14"><path d="M2 7 L32 7" stroke="rgba(255,255,255,.5)" stroke-width="3.4" stroke-dasharray="7 5"/><path d="M2 7 L32 7" stroke="#0f2a7a" stroke-width="1.6" stroke-dasharray="7 5"/></svg>',
  weed0: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="5" fill="#fff15a" stroke="#000" stroke-width="2"/></svg>',
  weed1: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="5" fill="#ff9f1c" stroke="#000" stroke-width="2"/></svg>',
  weed2: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="5" fill="#ff4d4d" stroke="#000" stroke-width="2"/></svg>',
  weed7: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="5" fill="#c9d3dd" stroke="#000" stroke-width="2"/></svg>',
  weedL: '<svg viewBox="0 0 34 14"><path d="M2 7 L32 7" stroke="rgba(30,20,0,.9)" stroke-width="6" stroke-dasharray="9 6"/><path d="M2 7 L32 7" stroke="#ffc83a" stroke-width="3.2" stroke-dasharray="9 6"/></svg>',
  cur: '<svg viewBox="0 0 34 14"><path d="M4 7 L26 7 M20 3 L27 7 L20 11" stroke="#fff" stroke-width="1.8" fill="none"/></svg>',
  depth: '<svg viewBox="0 0 34 14"><path d="M2 8 Q17 3 32 8" stroke="rgba(10,30,60,.9)" stroke-width="1.2" fill="none" stroke-dasharray="4 3"/></svg>',
  drop: '<svg viewBox="0 0 34 14"><rect x="4" y="3" width="26" height="8" rx="2" fill="#ff8a3d" opacity=".85"/></svg>',
  spot: '<svg viewBox="0 0 34 14"><path d="M17 1 L22 7 L17 13 L12 7Z" fill="#ffb347" stroke="#000" stroke-width="1.4"/></svg>',
  reef: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="3.8" fill="#2ecc71" stroke="#000" stroke-width="1.2"/></svg>',
  ins: '<svg viewBox="0 0 34 14"><rect x="13.5" y="3.5" width="7" height="7" fill="#5fd3ff" stroke="#000" stroke-width="1.2"/></svg>',
  rig: '<svg viewBox="0 0 34 14"><path d="M13 12 L17 1.5 L21 12 M11.5 12 L22.5 12 M14.8 7 L19.2 7" stroke="#000" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M13 12 L17 1.5 L21 12 M11.5 12 L22.5 12 M14.8 7 L19.2 7" stroke="#fff" stroke-width="1.7" fill="none" stroke-linecap="round"/></svg>',
  wreck: '<svg viewBox="0 0 34 14"><path d="M10 7 L24 7 M13.5 3 L13.5 11 M17 3 L17 11 M20.5 3 L20.5 11" stroke="#000" stroke-width="3.6"/><path d="M10 7 L24 7 M13.5 3 L13.5 11 M17 3 L17 11 M20.5 3 L20.5 11" stroke="#ff9f43" stroke-width="1.6"/></svg>',
  haven: '<svg viewBox="0 0 34 14"><rect x="12.5" y="2.5" width="9" height="9" fill="#39d98a" stroke="#000" stroke-width="1.2"/></svg>',
  obst: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="3.5" fill="none" stroke="#000" stroke-width="3"/><circle cx="17" cy="7" r="3.5" fill="none" stroke="#e6e6e6" stroke-width="1.3"/></svg>',
  port: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="3.5" fill="#fff" stroke="#000" stroke-width="1.5"/></svg>',
  home: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="5" fill="#35c2ff" stroke="#000" stroke-width="1.5"/></svg>',
  pick: '<svg viewBox="0 0 34 14"><circle cx="17" cy="7" r="6.5" fill="#ffd23a" stroke="#000" stroke-width="1.5"/><text x="17" y="10" font-size="9" font-weight="800" text-anchor="middle" fill="#000">1</text></svg>',
  land: '<svg viewBox="0 0 34 14"><rect x="4" y="2" width="26" height="10" rx="2" fill="#2b2f33" stroke="#c9d1d9"/></svg>',
};

const PRODUCTS = {
  sst: {
    get name() { return `Water temp · ${curSrc('sst').label}`; }, unit: '°F', step: 0.5, get cells() { return curSrc('sst').cells || 520; }, sst: true, family: 'sst',
    get res() { return curSrc('sst').res; },
    url: (w, t) => srcUrl(curSrc('sst'), w, t),
    get v() { return curSrc('sst').v; }, conv: SST_C, fmt: (v) => v.toFixed(1) + '°F', day: (d) => `${d}T${curSrc('sst').t}`,
    stops: ['#2a0a4a', '#3b1f9e', '#1d5fd6', '#14a6e0', '#1fd1b0', '#7ddc3a', '#f2e030', '#f8a22a', '#e9472a', '#b5122f', '#6e0a1e'],
  },
  goes: {
    // Each frame is filled with the newest clear pixel from the previous 24 hours (clouds block GOES).
    // Fetched as four 6-hour chunks (k = 0 newest) so no single request is slow.
    name: 'Water temp (hourly, GOES-19)', unit: '°F', step: 0.5, res: 0.02, cells: 240, sst: true, hourly: true,
    url: (w, t, k = 0) => {
      const a = 6 * k + 5, b = 6 * k;
      const tq = t ? `(${hourAdd(t, -a)}):1:(${hourAdd(t, -b)})` : `last-${a}:1:${b ? `last-${b}` : 'last'}`;
      return `/erddap/aoml/griddap/goes19SSThourly.asc?${q(`sst[${tq}][${latRange(w, true)}][${lonRange(w)}]`)}`;
    },
    v: 'sst', conv: (c) => (c > -2.5 && c < 40 ? C2F(c) : NaN), fmt: (v) => v.toFixed(1) + '°F',
    stops: ['#2a0a4a', '#3b1f9e', '#1d5fd6', '#14a6e0', '#1fd1b0', '#7ddc3a', '#f2e030', '#f8a22a', '#e9472a', '#b5122f', '#6e0a1e'],
  },
  chl: {
    get name() { return `Chlorophyll · ${curSrc('chl').label}`; }, unit: 'mg/m³', step: 0.05, cells: 450, log: true, family: 'chl',
    get res() { return curSrc('chl').res; },
    url: (w, t) => srcUrl(curSrc('chl'), w, t),
    get nrt() { return curSrc('chl').nrt ? (w, t0, t1) => `/erddap/cw/griddap/noaacwN20VIIRSchlaDaily.asc?${q(`chlor_a[(${t0}):1:(${t1})][(0.0)][${latRange({ ...w, stride: Math.max(1, Math.round(w.stride * 0.5556)) }, false)}][${lonRange({ ...w, stride: Math.max(1, Math.round(w.stride * 0.5556)) })}]`)}` : null; },
    v: 'chlor_a', conv: CHL, fmt: (v) => (v < 1 ? v.toFixed(2) : v.toFixed(1)) + ' mg/m³', day: (d) => `${d}T${curSrc('chl').t}`,
    stops: ['#160d4f', '#1b3fa8', '#1b7fcf', '#1fb3b8', '#35c47a', '#9bd83a', '#f0dc34', '#f39a2c', '#d8432a', '#8e1626'],
  },
  sss: {
    get name() { return `Salinity${zlevTxt()}`; }, zlev: true, unit: 'PSU', step: 0.1, res: 0.083, cells: 360, cm: 'so',
    url: (w, t) => `/erddap/cw/griddap/noaacwSMAPsssDaily.asc?${q(`sss[(${t || 'last'})][(0.0)][${latRange(w, true)}][${lonRange(w)}]`)}`,
    v: 'sss', conv: (x) => (x > 20 && x < 42 ? x : NaN), fmt: (v) => `${v.toFixed(2)} PSU`, day: (d) => `${d}T12:00:00Z`,
    stops: ['#3b2a1a', '#7a5a2b', '#b89a4e', '#d9d79a', '#9fd3c7', '#4fb0c6', '#2b7bba', '#1f4a8f', '#1a2766'],
  },
  o2: {
    get name() { return `Dissolved oxygen${zlevTxt()}`; }, zlev: true, unit: 'mg/L', step: 0.1, res: 0.25, cells: 300, cm: 'o2',
    conv: (x) => (x >= 0 && x < 500 ? x * 0.032 : NaN), fmt: (v) => `${v.toFixed(1)} mg/L`,   // model gives mmol/m³; ×0.032 = mg/L
    stops: ['#4a0c2e', '#8e1b3a', '#d0453a', '#f08a3c', '#f6c95a', '#c9e27a', '#6fcf9b', '#2fa6b5', '#1f6fa8', '#1b3f7a'],
  },
  tdep: {
    get name() { return `Temp at depth${zlevTxt() || ' (surface, model)'}`; }, zlev: true, future: 9, unit: '°F', step: 0.5, res: 0.083, cells: 360, cm: 'thetao', sst: true,
    conv: (c) => (c > -3 && c < 40 ? C2F(c) : NaN), fmt: (v) => `${v.toFixed(1)}°F`,
    stops: ['#2a0a4a', '#3b1f9e', '#1d5fd6', '#14a6e0', '#1fd1b0', '#7ddc3a', '#f2e030', '#f8a22a', '#e9472a', '#b5122f', '#6e0a1e'],
  },
  tbot: {
    name: 'Bottom temp (model)', future: 9, unit: '°F', step: 0.5, res: 0.083, cells: 360, cm: 'tob',
    conv: (c) => (c > -3 && c < 40 ? C2F(c) : NaN), fmt: (v) => `${v.toFixed(1)}°F`,
    stops: ['#2a0a4a', '#3b1f9e', '#1d5fd6', '#14a6e0', '#1fd1b0', '#7ddc3a', '#f2e030', '#f8a22a', '#e9472a', '#b5122f', '#6e0a1e'],
  },
  phyc: {
    get name() { return `Plankton${zlevTxt()}`; }, zlev: true, future: 9, unit: 'mmol C/m³', step: 0.1, res: 0.25, cells: 300, cm: 'phyc', log: true,
    conv: (x) => (x > 0 && x < 100 ? x : NaN), fmt: (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} mmol C/m³`,
    stops: ['#1a1a4e', '#22407a', '#256fa0', '#2aa0a8', '#3fbf8a', '#86d25a', '#c9dc3c', '#f0c22c', '#e88a24'],
  },
  zsd: {
    name: 'Water clarity (how deep you can see)', unit: 'ft', step: 1, res: 0.0417, cells: 420, cm: 'zsd',
    conv: (m) => (m > 0 && m < 100 ? m * 3.28084 : NaN), fmt: (v) => `${Math.round(v)} ft`,
    stops: ['#4a3a1a', '#7a6a2a', '#7f8f3a', '#4f9a5a', '#2f9a8a', '#1f86b0', '#1f62c0', '#2340a8', '#1b237a'],
  },
  cur: {
    get name() { return S.fc ? 'Currents (ocean-model forecast)' : S.curSrc !== 'sat' ? `Currents (${CUR_SRC[S.curSrc]} ocean model)` : 'Currents (HF radar + satellite)'; }, unit: 'kt', step: 0.1, res: 0.25, computed: true,
    fmt: (v) => `${v.toFixed(2)} kt`,
    stops: ['#0b1a2e', '#16345e', '#1f5f9a', '#2a93c4', '#4fc3c9', '#a6dd8a', '#f2e04a', '#f6a23a', '#e5533b', '#b3123a'],
  },
  wx: {
    get name() { return S.wxMode === 'waves' ? 'Waves (forecast)' : 'Wind (forecast)'; }, get unit() { return S.wxMode === 'waves' ? 'ft' : 'kt'; },
    step: 1, res: 0.25, computed: true,
    fmt: (v) => (S.wxMode === 'waves' ? `${v.toFixed(1)} ft` : `${Math.round(v)} kt`),
    get stops() { return S.wxMode === 'waves' ? ['#0d2a4a', '#1d5a8a', '#2e95b8', '#4fc3a1', '#b9dc5a', '#f4d03f', '#f39c34', '#e0533a', '#a51d4a'] : ['#16304f', '#1f5c8f', '#2a93b8', '#45c29a', '#a5d65a', '#f2d23e', '#f39a35', '#e0503a', '#a01f56', '#5e1470']; },
  },
  fish: {
    name: 'Where to fish (hot-spot score)', unit: '/100', step: 5, res: 0.01, computed: true,
    fmt: (v) => `${Math.round(v)}/100`,
    stops: ['#0b1622', '#1b2f52', '#3b3d8a', '#7b3f9e', '#c14f8a', '#f0745f', '#f9a54a', '#fbe36a'],
  },
  ana: {
    name: 'Ocean analysis · water temp (hourly where clear)', unit: '°F', step: 0.5, res: 0.01, computed: true, sst: true,
    fmt: (v) => v.toFixed(1) + '°F',
    stops: ['#2a0a4a', '#3b1f9e', '#1d5fd6', '#14a6e0', '#1fd1b0', '#7ddc3a', '#f2e030', '#f8a22a', '#e9472a', '#b5122f', '#6e0a1e'],
  },
  ssh: {
    name: 'Altimetry (sea height)', unit: 'cm', step: 1, res: 0.125, cells: 360, diverging: true, cm: 'sla',
    url: (w, t) => `/erddap/cw/griddap/noaacwBLENDEDsshDaily.asc?${q(`sla[(${t || 'last'})][${latRange(w, true)}][${lonRange(w)}]`)}`,
    v: 'sla', conv: (m) => (Math.abs(m) < 1.5 ? m * 100 : NaN), fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(0) + ' cm', day: (d) => `${d}T12:00:00Z`,
    stops: ['#1b2a8a', '#2f63c9', '#6fa8e6', '#c4def3', '#f2f2ee', '#f6c9a3', '#ea8a5a', '#cf4630', '#8c1520'],
  },
  mld: {
    name: 'Mixed layer depth', unit: 'ft', step: 10, res: 0.083, cells: 360, cm: 'mld',
    url: (w, t) => `/erddap/cw/griddap/noaacwOHC14na.asc?${q(`omld[(${t || 'last'})][${latRange(w, true)}][${lonRange(w)}]`)}`,
    v: 'omld', conv: (m) => (m > 0 && m < 3000 ? m * 3.28084 : NaN), fmt: (v) => `${Math.round(v)} ft`, day: (d) => `${d}T12:00:00Z`,
    stops: ['#fff7d6', '#fde08a', '#f6b04a', '#e8743b', '#c9443c', '#952a5a', '#5b1f6e', '#2b1650'],
  },
  ftle: {
    name: 'Fronts (FSLE-style, from currents)', unit: '1/day', step: 0.02, res: 0.25, computed: true,
    fmt: (v) => v.toFixed(2) + ' /day',
    stops: ['#08111b', '#10263d', '#1d4a6b', '#3f7fa6', '#8fc3dc', '#e9f4f7', '#ffe38a', '#ffb13b'],
  },
  shear: {
    name: 'Current shear (rips: where the current changes fast)', unit: 'kt/nm', step: 0.05, res: 0.02, computed: true,
    fmt: (v) => `${v.toFixed(2)} kt per nm`,
    stops: ['#0a1020', '#1b2650', '#30408a', '#5a4fb0', '#9a55b8', '#d8609a', '#f58a6a', '#fbc35a', '#fff3a0'],
  },
  bottom: {
    name: 'Bottom (shaded relief)', unit: 'fm', step: 10, computed: true, noLegendRange: true,
    fmt: (v) => fmTxt(v),
    stops: ['#b9f0ec', '#6fd0dd', '#2f9cc6', '#1c64a2', '#123e73', '#0a2148'],
  },
};

// ---------- State ----------
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('breakline.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { localStorage.setItem('breakline.' + k, JSON.stringify(v)); if (SYNC_KEYS.includes(k)) ACCT_HOOK.settings?.(); },
};
// Settings saved to the signed-in account (everything else stays on this device)
const SYNC_KEYS = ['home', 'grid', 'tdPair', 'tdOff', 'species', 'maxRun', 'fishDepthBy', 'fw', 'zoneHome', 'routes', 'boat', 'limits', 'notify', 'tz', 'inletCall', 'skipFish', 'spotIcons'];
const ACCT_HOOK = {};
const USE_HOOK = {};   // usage + health logging (bottom of this file) for the daily recap
const S = {
  prod: store.get('prod', 'sst'),
  date: null, hour: null,         // null = latest
  latest: null, latestHour: null,
  data: {},                       // key -> grid (window-tagged)
  range: {}, auto: true,
  ov: { breaks: true, iso: false, rings: true, cur: false, relief: false, depth: true, ports: true, wrecks: true, buoys: true, places: true, spots: true, enc: true, drop: true, weed: true, rigs: true, ...store.get('ov', {}) },
  src: { sst: 'mur', chl: 'cm_l4', ...store.get('src2', {}) },
  species: store.get('species', 'yellowfin'), mix: store.get('mix', null), meat: store.get('meat', false) === true, usOnly: store.get('usOnly', false) === true, skip: store.get('skipFish', null) || [], anaView: 'now', maxRun: store.get('maxRun', 90),
  grid: store.get('grid', 'll'), tdPair: store.get('tdPair', 'XY'), tdOff: store.get('tdOff', [0, 0]),
  brk: store.get('brk2', 0.3),   // °F per nm; MUR is smooth, so its strongest fronts run ~0.5-1
  home: store.get('home', 'Ocean City Inlet'),
  wpts: store.get('wpts', []).map((w) => (w.id ? w : { ...w, id: newId(), u: Date.parse(w.t) || Date.now() })),
  geo: { land: [], depth: [], iso: [], breaks: [], rings: [], td: [] },
};
if (!PRODUCTS[S.prod]) S.prod = 'sst';
store.set('wpts', S.wpts); if (!store.get('wptsIds', null)) store.set('wptsIds', S.wpts.map((w) => w.id));   // pin the ids given to older spots
S.fc = 0;   // forecast hours ahead of now (0 = now)
S.wxMode = store.get('wxMode', 'wind'); S.wxH = 0; S.rfH = 0;   // rfH: radar-only forecast hours (charts with no forecast of their own)
S.curSrc = CUR_SRC[store.get('curSrc', 'sat')] ? store.get('curSrc', 'sat') : 'sat';   // currents: satellite, HYCOM or RTOFS
S.zlev = Math.min(ZLEV.length - 1, Math.max(0, store.get('zlev', 0) | 0));          // depth level for salinity / oxygen   // weather: wind or waves, hours ahead
// the grid on screen: the temp-drift forecast when one is showing, otherwise the loaded data
let ANA_SM = null, ANA_RASTER = null, ANA_ISO = null, HATCH = null;   // Analysis shading caches
const PG = () => (S.fc > 0 && PRODUCTS[S.prod].sst && S.data.drift ? S.data.drift : S.data[S.prod]);

// ---------- Helpers ----------
// Running inside the iOS / Android app (Capacitor). App Store and Play rules: no Stripe purchase buttons or price pitches in there.
const REAL_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
// v305: /app?asApp=1 makes this tab act like the store app (no prices, Stripe, gift codes) for testing what app review sees;
// ?asApp=0 turns it off. Kept for the tab only. Native plugins (push, location) still behave as the browser.
try { const q = (location.search.match(/[?&]asApp=([01])/) || [])[1]; if (q) sessionStorage.setItem('breakline.asApp', q); } catch {}
const AS_APP = !REAL_NATIVE && (() => { try { return sessionStorage.getItem('breakline.asApp') === '1'; } catch { return false; } })();
const NATIVE = REAL_NATIVE || AS_APP;
if (NATIVE) {
  document.documentElement.classList.add('native');
  // v310 (round 22): Terms, Privacy and Feedback open without the site menu, sign-up buttons or price lines (?app=1)
  addEventListener('DOMContentLoaded', () => { document.querySelectorAll('a[href="/terms"], a[href="/privacy"], a[href="/feedback"]').forEach((a) => { a.href = a.getAttribute('href') + '?app=1'; }); document.querySelector('.gate-brand')?.removeAttribute('href'); });
}
const $ = (id) => document.getElementById(id);
// v153 (round 4: "the retry toast still doesn't clear"): a "tap to try again" note now always goes away by itself
// after 12 s, whatever else is loading; the same failure isn't shown again for 90 s after that (a pan used to re-run
// the load and put it straight back); and "Trying again…" clears itself too if nothing replaces it.
const ST = { t: 0, quiet: {} };
// v197/v198: connection state. navigator.onLine only knows about the network interface; NET.down is set by a real check
// (netCheck, near the offline banner) that runs at load, every 60 s, and right after any request fails outright
const NET = { down: false, t: null, soon: null, busy: false, raw: window.fetch.bind(window), rects: [] };
const netOff = () => NET.down || !navigator.onLine;
function netSoon() { if (!NET.soon) NET.soon = setTimeout(() => { NET.soon = null; netCheck(); }, 250); }
window.fetch = (...a) => NET.raw(...a).then((r) => { if (r.headers.get('x-bl-offline')) netSoon(); return r; }, (e) => { if (e?.name !== 'AbortError') netSoon(); throw e; });
const status = (msg, err, retry) => {
  const el = $('status');
  // v198: with no signal, a chart that wasn't saved just doesn't draw: no "NOAA CoastWatch West is down" next to the
  // offline banner (the banner already says why)
  if (err && msg && netOff() && !/offline|signal/i.test(msg)) return;
  if (retry && msg && (ST.quiet[msg] || 0) > Date.now()) return;
  // v246: what a chart had to say meanwhile ("No hourly satellite temps here") waits its turn instead of getting lost
  if (ST.hold > Date.now() && msg !== ST.holdMsg && (!msg || !/…$/.test(msg))) ST.next = msg ? [S.prod, msg, err, retry] : null;
  if (ST.hold > Date.now() && !(err && msg) && msg !== ST.holdMsg) return;      // v230: the home port note isn't wiped by a chart finishing
  clearTimeout(ST.t);
  el.hidden = !msg; el.textContent = msg || ''; el.classList.toggle('err', !!err);
  el.classList.toggle('retry', !!retry); el.onclick = retry ? () => { el.onclick = null; el.classList.remove('retry'); delete ST.quiet[msg]; retry(); } : null;
  if (msg && /Use daily Temp\.$/.test(msg)) { el.classList.add('retry'); el.onclick = () => document.querySelector('.prod[data-prod="sst"]')?.click(); }   // v251: it says where to go, so a tap goes there
  const fade = (ms, m) => { ST.t = setTimeout(() => { if (el.textContent === m) { ST.quiet[m] = Date.now() + 90e3; el.hidden = true; el.textContent = ''; el.onclick = null; el.classList.remove('retry', 'err'); } }, ms); };
  if (retry && msg) fade(12000, msg);
  else if (/^Trying .* again/.test(msg || '')) fade(20000, msg);
  if (err && msg) USE_HOOK.warn?.(msg);
};
const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
const imerc = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
const isoDate = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoDate(d); };
function hourAdd(iso, h) { const d = new Date(iso); d.setUTCHours(d.getUTCHours() + h); return d.toISOString().slice(0, 13) + ':00:00Z'; }
const nice = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const niceHour = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', timeZone: 'America/New_York' }) + ' ET';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// v311 (Tyler: "Yes, per fish"): the Where to fish depth limit is kept for each fish (and for each mix), so a shallow
// limit set for sailfish no longer hides blue marlin. The old single limit carries over to the fish that was picked.
let DEPBY = store.get('fishDepthBy', null);
if (!DEPBY || typeof DEPBY !== 'object' || Array.isArray(DEPBY)) {
  DEPBY = {}; const old = store.get('fishDepth', null);
  if (Array.isArray(old) && (old[0] != null || old[1] != null)) { DEPBY[S.mix ? `mix:${S.mix}` : S.species] = old; store.set('fishDepthBy', DEPBY); }
}
const depKey = () => (S.mix ? `mix:${S.mix}` : S.species);
const depFor = (k) => DEPBY[k] || [null, null];
Object.defineProperty(S, 'fishDepth', { get: () => depFor(depKey()), set: (v) => { const k = depKey(); if (v && (v[0] != null || v[1] != null)) DEPBY[k] = v; else delete DEPBY[k]; } });

function ddm(v, pos, neg) {
  const h = v >= 0 ? pos : neg; v = Math.abs(v);
  let d = Math.floor(v), m = (v - d) * 60;
  if (m >= 59.995) { d += 1; m = 0; }
  return `${d}°${m.toFixed(2).padStart(5, '0')}'${h}`;
}
const fmtLL = (lat, lon) => `${ddm(lat, 'N', 'S')}  ${ddm(wrapLon(lon), 'E', 'W')}`;

function rangeBearing(a, b) {
  const R = 3440.065, r = Math.PI / 180;
  const p1 = a[0] * r, p2 = b[0] * r, dp = (b[0] - a[0]) * r, dl = (b[1] - a[1]) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const d = 2 * R * Math.asin(Math.sqrt(h));
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return [d, (Math.atan2(y, x) / r + 360) % 360];
}
// v176: how far each cell of a grid is from the home port by boat (nm), staying on water: the run limit used to be a
// straight line, so from Los Suenos a 115 nm run "reached" the Caribbean across Costa Rica. land(k) = known land; cells
// with no depth at all count as water, so missing data never hides a spot. Starts from the water within a few miles
// of the port; if that turns out to be a pocket (a marsh pond, a river too narrow for the grid), it starts wider.
// Returns null when the port is off the grid (callers fall back to the straight line). Infinity = can't get there.
// v178: nm from each grid cell to the nearest land (dep >= 0), two-pass chamfer; no depth = not land
function shoreNm(g, dep) { return distNm(g, (k) => dep[k] >= 0); }
// nm from each grid cell to the nearest cell where src(k) is true (two-pass chamfer)
function distNm(g, src) {
  const { nx, ny } = g, d = new Float32Array(nx * ny), dy = Math.abs(g.dlat) * 60;
  for (let k = 0; k < d.length; k++) d[k] = src(k) ? 0 : Infinity;
  const pass = (j0, j1, sj, i0, i1, si) => {
    for (let j = j0; j !== j1; j += sj) {
      const dx = Math.abs(g.dlon) * 60 * Math.cos((g.lat0 + j * g.dlat) * Math.PI / 180), dd = Math.hypot(dx, dy);
      for (let i = i0; i !== i1; i += si) {
        const k = j * nx + i; let v = d[k];
        const ip = i - si, jp = j - sj, okI = ip >= 0 && ip < nx, okJ = jp >= 0 && jp < ny;
        if (okI) v = Math.min(v, d[k - si] + dx);
        if (okJ) { v = Math.min(v, d[jp * nx + i] + dy); if (okI) v = Math.min(v, d[jp * nx + ip] + dd); const iq = i + si; if (iq >= 0 && iq < nx) v = Math.min(v, d[jp * nx + iq] + dd); }
        d[k] = v;
      }
    }
  };
  pass(0, ny, 1, 0, nx, 1); pass(ny - 1, -1, -1, nx - 1, -1, -1);
  return d;
}
const SEA_STEPS = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]];
function seaDist(g, land, home, maxNm) {
  // v191: a port stored at -180..180 on a grid drawn past the dateline (Tonga at -175 on a 170-195 grid): same side as the grid
  home = [home[0], home[1], home[2] + Math.round((g.lon0 + (g.nx - 1) * g.dlon / 2 - home[2]) / 360) * 360];
  const { nx, ny } = g, n = nx * ny, hi = (home[2] - g.lon0) / g.dlon, hj = (home[1] - g.lat0) / g.dlat;
  if (!(hi >= -1 && hi <= nx && hj >= -1 && hj <= ny)) return null;
  const dy = Math.abs(g.dlat) * 60, dxAt = (j) => Math.abs(g.dlon) * 60 * Math.cos((g.lat0 + j * g.dlat) * Math.PI / 180);
  const isLand = new Uint8Array(n); let inCircle = 0;
  for (let k = 0; k < n; k++) {
    isLand[k] = land(k) ? 1 : 0;
    if (!isLand[k] && rangeBearing([home[1], home[2]], [g.lat0 + Math.floor(k / nx) * g.dlat, g.lon0 + (k % nx) * g.dlon])[0] <= maxNm) inCircle++;
  }
  const lim = maxNm * 1.02 + 2 * Math.max(dy, dxAt(0));
  for (const seedNm of [6, 12, 20]) {
    const dist = new Float64Array(n).fill(Infinity), hk = [], hd = [];   // 64-bit: the heap compares exact sums
    const push = (k, d) => { hk.push(k); hd.push(d); let c = hd.length - 1; while (c) { const p = (c - 1) >> 1; if (hd[p] <= hd[c]) break; [hd[p], hd[c]] = [hd[c], hd[p]]; [hk[p], hk[c]] = [hk[c], hk[p]]; c = p; } };
    const pop = () => { const k = hk[0], d = hd[0], lk = hk.pop(), ld = hd.pop(); if (hk.length) { hk[0] = lk; hd[0] = ld; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < hd.length && hd[l] < hd[m]) m = l; if (r < hd.length && hd[r] < hd[m]) m = r; if (m === c) break; [hd[m], hd[c]] = [hd[c], hd[m]]; [hk[m], hk[c]] = [hk[c], hk[m]]; c = m; } } return [k, d]; };
    const rc = Math.ceil(seedNm / Math.min(dy, dxAt(Math.round(clamp(hj, 0, ny - 1))))) + 1;
    for (let j = Math.max(0, Math.floor(hj) - rc); j <= Math.min(ny - 1, Math.ceil(hj) + rc); j++) for (let i = Math.max(0, Math.floor(hi) - rc); i <= Math.min(nx - 1, Math.ceil(hi) + rc); i++) {
      const k = j * nx + i; if (isLand[k]) continue;
      const d = rangeBearing([home[1], home[2]], [g.lat0 + j * g.dlat, g.lon0 + i * g.dlon])[0];
      if (d <= seedNm && d < dist[k]) { dist[k] = d; push(k, d); }
    }
    let reached = 0;
    while (hk.length) {
      const [k, d] = pop(); if (d > dist[k]) continue;
      const j = Math.floor(k / nx), i = k % nx; if (d <= maxNm) reached++;
      const dx = dxAt(j);
      // 16 directions (knight moves too), so a route around land runs at most ~3% long; never through a land cell
      for (const [a, b] of SEA_STEPS) {
        const jj = j + a, ii = i + b; if (jj < 0 || jj >= ny || ii < 0 || ii >= nx) continue;
        const kk = jj * nx + ii; if (isLand[kk]) continue;
        if (Math.abs(a) + Math.abs(b) > 1) {   // the cells the step passes between must be water too
          const a1 = Math.abs(a) === 2 ? a / 2 : 0, b1 = Math.abs(b) === 2 ? b / 2 : 0;
          if (isLand[(j + (a1 || a)) * nx + i + (b1 ? b1 : 0)] || isLand[(j + (a1 ? a1 : 0)) * nx + i + (b1 || b)]) continue;
        }
        const nd = d + Math.hypot(a * dy, b * dx); if (nd < dist[kk] && nd <= lim) { dist[kk] = nd; push(kk, nd); }
      }
    }
    if (reached >= 0.25 * inCircle) {
      // open water all the way from the port: the true straight-line distance (land within the start radius is the harbor)
      for (let k = 0; k < n; k++) {
        if (!(dist[k] < Infinity)) continue;
        const j = Math.floor(k / nx), i = k % nx, la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon, line = rangeBearing([home[1], home[2]], [la, lo])[0];
        if (line >= dist[k]) continue;
        const m = Math.ceil(2 * Math.max(Math.abs(i - hi), Math.abs(j - hj))); let clear = true;
        for (let t = 1; t < m && clear; t++) {
          const f = t / m; if (line * f <= seedNm) continue;
          const jj = Math.round(hj + (j - hj) * f), ii = Math.round(hi + (i - hi) * f);
          if (jj >= 0 && jj < ny && ii >= 0 && ii < nx && isLand[jj * nx + ii]) clear = false;
        }
        if (clear) dist[k] = line;
      }
      return dist;
    }
  }
  return null;
}

// Loran TDs with the user's calibration offsets
// v277 (Tyler set Loran and still saw lat/lon off Fort Pierce): two chains. 9960 (Northeast) pairs are 'XY'; 7980 (Southeast:
// Florida, the Gulf, Georgia, South Carolina) pairs are '7980WZ'. Where the chosen chain doesn't reach, the other chain's usual
// pair is used (7980 W/Z on Florida's Atlantic side, W/X in the western Gulf; 9960 X/Y up north), without the offsets.
const COVER = { 9960: (lat, lon) => lat > 28 && lat < 47 && lon > -82 && lon < -62, 7980: (lat, lon) => lat > 23.5 && lat < 33.6 && lon > -98 && lon < -76.5 };
const pairOf = (p) => (p.length === 6 ? { chain: p.slice(0, 4), a: p[4], b: p[5] } : { chain: '9960', a: p[0], b: p[1] });
function pairAt(lat, lon) {
  const p = pairOf(S.tdPair || 'XY'); if (COVER[p.chain](lat, lon)) return { ...p, mine: true };
  if (p.chain === '9960' && COVER[7980](lat, lon)) return { chain: '7980', a: 'W', b: lon < -89 ? 'X' : 'Z', mine: false };
  if (p.chain === '7980' && COVER[9960](lat, lon)) return { chain: '9960', a: 'X', b: 'Y', mine: false };
  return null;
}
const pair = () => { const c = map.getCenter(), p = pairAt(c.lat, c.lng) || pairOf(S.tdPair || 'XY'); return [p.a, p.b, p.chain, p.mine !== false]; };
function tds(lat, lon, P = pairAt(lat, lon)) {
  if (!P) P = pairOf(S.tdPair || 'XY'); const o = P.mine === false ? [0, 0] : S.tdOff;
  return [Loran.td(lat, lon, P.a, P.chain) + (+o[0] || 0), Loran.td(lat, lon, P.b, P.chain) + (+o[1] || 0)];
}
const fmtTd = (lat, lon) => { const [a, b] = tds(lat, lon); return `${a.toFixed(1)} / ${b.toFixed(1)}`; };
const inLoran = (lat, lon) => !!pairAt(lat, lon);
const tdName = (lat, lon) => { const p = pairAt(lat, lon); return p ? `${p.chain} ${p.a}/${p.b}` : ''; };
// every position the app prints follows Settings > Grid: lat/lon, Loran TDs (where a chain reaches), or both
const posTxt = (lat, lon) => { const td = inLoran(lat, lon); return S.grid === 'td' && td ? `TD ${fmtTd(lat, lon)}` : S.grid === 'both' && td ? `${fmtLL(lat, lon)} · TD ${fmtTd(lat, lon)}` : fmtLL(lat, lon); };

// ---------- ERDDAP .asc ----------
function parseAsc(text) {
  const out = {}; let key = null;
  for (const line of text.split('\n')) {
    const h = line.match(/^([A-Za-z_]\w*\.[A-Za-z_]\w*)((?:\[\d+\])+)\s*$/);
    if (h) { key = h[1]; out[key] = []; continue; }
    if (!key) continue;
    if (!line.trim()) { key = null; continue; }
    const body = line.replace(/^(\[\d+\])+,\s*/, '');
    for (const s of body.split(',')) out[key].push(s.trim() === '' ? NaN : parseFloat(s));
  }
  return out;
}

// Returns a grid with rows south->north. With `all`, also returns every time slice.
function toGrid(sec, v, conv, all) {
  const lat = sec[`${v}.latitude`], lon = sec[`${v}.longitude`], raw = sec[`${v}.${v}`], t = sec[`${v}.time`];
  if (!lat || !lon || !raw) throw new Error('no data in that area');
  const ny = lat.length, nx = lon.length, n = ny * nx, nt = Math.round(raw.length / n), flip = lat[0] > lat[ny - 1];
  const slice = (k) => {
    const vals = new Float32Array(n), off = k * n;
    for (let j = 0; j < ny; j++) {
      const src = flip ? ny - 1 - j : j;
      for (let i = 0; i < nx; i++) { const x = raw[off + src * nx + i]; vals[j * nx + i] = conv ? conv(x) : x; }
    }
    return vals;
  };
  const la = flip ? lat.slice().reverse() : lat;
  const g = {
    nx, ny, lat0: la[0], dlat: ny > 1 ? (la[ny - 1] - la[0]) / (ny - 1) : 0.01, lon0: lon[0], dlon: nx > 1 ? (lon[nx - 1] - lon[0]) / (nx - 1) : 0.01,
    v: slice(nt - 1), times: t ? t.map((s) => new Date(s * 1000).toISOString()) : [],
  };
  g.date = g.times.length ? g.times[g.times.length - 1].slice(0, 10) : null;
  if (all) g.slices = Array.from({ length: nt }, (_, k) => slice(k));
  return g;
}

function sample(g, lat, lon, vals) {
  if (!g) return NaN;
  const v = vals || g.v;
  const fy = (lat - g.lat0) / g.dlat; let fx = (lon - g.lon0) / g.dlon;
  if (fx < -0.5 || fx > g.nx - 0.5) { const f2 = (lon + (lon < g.lon0 ? 360 : -360) - g.lon0) / g.dlon; if (f2 >= -0.5 && f2 <= g.nx - 0.5) fx = f2; }   // v188: across the dateline
  if (fx < -0.5 || fy < -0.5 || fx > g.nx - 0.5 || fy > g.ny - 0.5) return NaN;
  const x0 = clamp(Math.floor(fx), 0, g.nx - 1), y0 = clamp(Math.floor(fy), 0, g.ny - 1);
  const x1 = Math.min(x0 + 1, g.nx - 1), y1 = Math.min(y0 + 1, g.ny - 1);
  const tx = clamp(fx - x0, 0, 1), ty = clamp(fy - y0, 0, 1);
  const a = v[y0 * g.nx + x0], b = v[y0 * g.nx + x1], c = v[y1 * g.nx + x0], d = v[y1 * g.nx + x1];
  let s = 0, w = 0, wt;
  if (a === a) { wt = (1 - tx) * (1 - ty); s += a * wt; w += wt; }
  if (b === b) { wt = tx * (1 - ty); s += b * wt; w += wt; }
  if (c === c) { wt = (1 - tx) * ty; s += c * wt; w += wt; }
  if (d === d) { wt = tx * ty; s += d * wt; w += wt; }
  return w > 0.25 ? s / w : NaN;
}

// Faster/backup copies of the same NOAA dataset on another server (pfeg answers in ~1 s; coastwatch.noaa.gov is often slow or down)
const MIRRORS = {
  'cw/noaacwNPPN20S3ASCIDINEOF2kmDaily': ['pfeg/noaacwNPPN20S3ASCIDINEOF2kmDaily'],
  'cw/noaacwN20VIIRSchlaDaily': ['pfeg/nesdisVHNnoaa20chlaDaily'],
  'cw/noaacwBLENDEDsstDNDaily': ['pfeg/nesdisBLENDEDsstDNDaily'],
};
const HOST_NAME = { cw: 'NOAA CoastWatch (coastwatch.noaa.gov)', pfeg: 'NOAA CoastWatch West', aoml: 'NOAA AOML', ndbc: 'NDBC', pacioos: 'NOAA weather models (PacIOOS)' };
// Circuit breaker, per dataset: one that fails twice is skipped for 3 minutes so nothing else waits on it.
// If 3 different datasets on the same server are down, the whole server is treated as down.
const BREAK = {};
const isDown = (k) => (BREAK[k]?.until || 0) > Date.now();
const hostDown = (key) => isDown(key) || isDown(key.split('/')[0]);
function hostFail(key) {
  if (netOff()) return;                     // v166: no signal isn't the server's fault; don't mark it down
  const s = (BREAK[key] ||= { n: 0, until: 0 }); s.n++;
  if (s.n >= 2) { s.until = Date.now() + 3 * 60 * 1000; s.n = 0; }
  const host = key.split('/')[0];
  const downIds = Object.keys(BREAK).filter((k) => k.startsWith(host + '/') && isDown(k)).length;
  if (downIds >= 3) BREAK[host] = { n: 0, until: Date.now() + 3 * 60 * 1000 };
}
const hostOk = (key) => { BREAK[key] = { n: 0, until: 0 }; BREAK[key.split('/')[0]] = { n: 0, until: 0 }; };

async function fetchOnce(url, ms) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { signal: ac.signal }); } finally { clearTimeout(timer); }
}
const INFLIGHT = new Map();
function getText(url) {
  if (!INFLIGHT.has(url)) INFLIGHT.set(url, getTextNet(url).finally(() => INFLIGHT.delete(url)));
  return INFLIGHT.get(url);
}
async function getTextNet(url) {
  const m = url.match(/^\/erddap\/(\w+)\/griddap\/(\w+)(\..*)$/);
  const cands = [url];
  if (m && MIRRORS[`${m[1]}/${m[2]}`]) cands.unshift(...MIRRORS[`${m[1]}/${m[2]}`].map((x) => `/erddap/${x.split('/')[0]}/griddap/${x.split('/')[1]}${m[3]}`));
  let last = null;
  for (const u of cands) {
    const parts = u.split('/'), name = parts[2], host = `${name}/${(parts[4] || parts[3] || '').split(/[.?]/)[0]}`;
    if (hostDown(host)) { last = new Error(`${HOST_NAME[name] || name} is down right now`); continue; }
    // Old dates: NOAA has to pull the file from cold storage the first time (often 20-40 s), then it's quick.
    // So for dated requests wait longer, retry, and don't count the slowness as the server being down.
    const pinned = !/last/.test(decodeURIComponent(u));
    for (let i = 0; i < (pinned ? 3 : 2); i++) {
      let r;
      try { r = await fetchOnce(u, pinned ? 45000 : name === 'cw' || /nesdis/.test(host) ? 18000 : 25000); }
      catch (e) {
        last = new Error(`${HOST_NAME[name] || name} not responding`);
        if (pinned && i < 2) { if (S.date && !/ETOPO/.test(u)) status('Pulling an older date from NOAA\'s archive…'); continue; }
        hostFail(host); break;
      }
      if (r.ok) {
        const t = await r.text();
        // ERDDAP writes the lat/lon axes last, so a proxy that cuts a slow response short leaves them off
        if (!t.includes('Dataset {') || /\.longitude\[\d+\]\s*\n[^\n]*\d/.test(t)) { hostOk(host); return t; }
        last = new Error('response cut short (server slow)'); continue;
      }
      if (r.headers.get('x-bl-offline')) { last = new Error('offline, and not saved on this device'); break; }   // v198: the service worker, not NOAA
      if (r.status === 404) { last = new Error('not published for that date/area'); break; }   // try the next copy
      // v151: the proxy says NOAA refused or hung (X-Breakline-Off), or NOAA answered 403/429: that whole server is off
      // for a while. No retries: each one was another hit on a server that had already blocked us.
      const offWhy = r.headers.get('x-breakline-off');
      if (offWhy || r.status === 403 || r.status === 429) {
        BREAK[name] = { n: 0, until: Date.now() + (offWhy === 'hung' || offWhy === 'backoff' ? 5 : 20) * 60 * 1000 };
        last = new Error(`${HOST_NAME[name] || name} isn't answering Breakline right now`); break;
      }
      if (![502, 503, 504].includes(r.status)) { last = new Error(`${r.status}`); break; }
      hostFail(host); last = new Error(`${HOST_NAME[name] || name} is ${r.status === 503 ? 'busy' : 'down'} right now`);
      if (hostDown(host)) break;
      await new Promise((z) => setTimeout(z, 1500));
    }
  }
  throw last || new Error('NOAA server busy');
}

// ---------- Fixed tiles: NOAA requests always ask for the same boxes, so Vercel's CDN can keep and share them ----------
// A view is cut into tiles on a fixed grid (size picked from the source's resolution and stride), each tile padded
// one cell so neighbours overlap, fetched (up to 6 at a time) and resampled onto one grid for the view. The same
// tile URL comes up for every user who looks at that water, so after the first look it's served from the CDN
// (about 0.1 s) instead of NOAA. prefetch_warm.py builds these exact URLs to pre-load the main fishing grounds.
const TILE_CELLS = 128, TILE_SIZES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
const r4 = (x) => +x.toFixed(4);
function tileSize(res, stride) { const want = res * stride * TILE_CELLS; return [...TILE_SIZES].reverse().find((t) => t <= want) || TILE_SIZES[0]; }
function tileWins(win, res) {
  const T = tileSize(res, win.stride), pad = res * win.stride, out = [];
  for (let a = Math.floor(win.s / T); a * T < win.n; a++) for (let b = Math.floor(win.w / T); b * T < win.e; b++) {
    out.push({ a, b, T, s: r4(Math.max(a * T - pad, -89.99)), n: r4(Math.min((a + 1) * T + pad, 89.99)), w: r4(b * T - pad), e: r4((b + 1) * T + pad), stride: win.stride });
  }
  return out;
}
async function poolMap(items, n, f) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await f(items[i]).then((v) => ({ ok: v }), (e) => ({ err: e })); } }));
  return out;
}
// urlFor(tileWin) -> ERDDAP url; v / conv as toGrid. Returns one grid over win.
async function loadTiled(urlFor, win, res, v, conv, deadline) {
  const tiles = tileWins(win, res);
  const one = async (t) => toGrid(parseAsc(await getText(urlFor(t))), v, conv);
  let got;
  if (deadline) {
    // take what has landed by the deadline; the stragglers keep loading (and land in the CDN) for next time
    const done = new Array(tiles.length).fill(null);
    const all = poolMap(tiles, 6, (t) => one(t).then((g) => { done[tiles.indexOf(t)] = { ok: g }; return g; }));
    await Promise.race([all, new Promise((z) => setTimeout(z, deadline))]);
    got = done.map((x) => x || { err: new Error('slow tile') });
  } else {
    got = await poolMap(tiles, 6, one);
    // one more go at any tile that failed (NOAA often answers on the second try)
    const again = got.map((x, i) => (x.err ? i : -1)).filter((i) => i >= 0);
    if (again.length && again.length < tiles.length && !got.some((x) => /isn't answering|is down right now/.test(x.err?.message || ''))) (await poolMap(again.map((i) => tiles[i]), 3, one)).forEach((x, k) => { if (x.ok) got[again[k]] = x; });
  }
  const ok = got.map((x, i) => x.ok && { t: tiles[i], g: x.ok }).filter(Boolean);
  if (!ok.length) throw got[0].err || new Error('no data');
  const d = res * win.stride, ny = Math.max(2, Math.round((win.n - win.s) / d) + 1), nx = Math.max(2, Math.round((win.e - win.w) / d) + 1);
  const out = new Float32Array(nx * ny).fill(NaN), T = tiles[0].T, byKey = new Map(ok.map((o) => [`${o.t.a},${o.t.b}`, o.g]));
  for (let j = 0; j < ny; j++) {
    const la = win.s + j * d, a = Math.floor(la / T);
    for (let i = 0; i < nx; i++) {
      const lo = win.w + i * d, g = byKey.get(`${a},${Math.floor(lo / T)}`);
      if (g) out[j * nx + i] = sample(g, la, lo);
    }
  }
  const newest = ok.map((o) => o.g).sort((x, y) => (y.date || '').localeCompare(x.date || ''))[0];
  return { nx, ny, lat0: win.s, dlat: d, lon0: win.w, dlon: d, v: out, times: newest.times, date: newest.date, tiles: `${ok.length}/${tiles.length}`, partial: ok.length < tiles.length };
}

// ---------- Windows: fetch what is on screen, at a resolution that fits the zoom ----------
function windowFor(res, cells, pad = 0.35) {
  // v150: coarse layers snap wider so nearby views ask NOAA the exact same question and share the CDN's copy
  const b = map.getBounds().pad(pad), snap = res >= 0.25 ? 1 : res >= 0.05 ? 0.5 : 0.1;
  const w = {
    s: clamp(Math.floor(b.getSouth() / snap) * snap, WORLD.s, WORLD.n), n: clamp(Math.ceil(b.getNorth() / snap) * snap, WORLD.s, WORLD.n),
    w: clamp(Math.floor(b.getWest() / snap) * snap, WORLD.w, WORLD.e), e: clamp(Math.ceil(b.getEast() / snap) * snap, WORLD.w, WORLD.e),
  };
  const span = Math.max(w.n - w.s, w.e - w.w);
  w.stride = Math.max(1, Math.ceil(span / res / cells));
  // round stride to a power-of-two-ish ladder so nearby zooms share the cache
  const ladder = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
  w.stride = ladder.find((x) => x >= w.stride) || w.stride;
  for (const k of ['s', 'n', 'w', 'e']) w[k] = +w[k].toFixed(2);
  return w;
}
function covers(g, res, cells) {
  if (!g?.win) return false;
  const b = map.getBounds(), w = g.win, want = windowFor(res, cells, 0);
  if (w.static && map.getZoom() >= 9) return false;     // zoomed in: swap the coarse built-in depth for full resolution
  const inside = (b.getSouth() >= w.s || w.s <= WORLD.s) && (b.getNorth() <= w.n || w.n >= WORLD.n) &&
    (b.getWest() >= w.w || w.w <= WORLD.w) && (b.getEast() <= w.e || w.e >= WORLD.e);
  // not too coarse for this zoom, and not wastefully fine after zooming way out
  if (w.static) return inside;
  if (w.pre) return inside && map.getZoom() <= 8;       // prefetched snapshot: good until you zoom in past 8
  return inside && w.stride <= Math.max(1, want.stride * 1.5) && w.stride * 4 >= want.stride;
}

// ---------- Contours ----------
// v238: on a weak signal the contour script can fail to load, and then there was no depth at all: no lines, no depth scoring, and
// the planner said no water scored well. Try it again, and if it never comes keep the depths and just leave the lines off.
async function contourReady() {
  for (let i = 0; i < 3 && !(window.d3?.contours && window.d3.extent); i++) {
    if (i) await new Promise((r) => setTimeout(r, 1200 * i));
    for (const [f, fn] of [['array', 'extent'], ['contour', 'contours']]) if (!window.d3?.[fn]) await new Promise((r) => { const e = document.createElement('script'); e.src = `/vendor/d3-${f}.min.js?r=${i}`; e.onload = e.onerror = r; document.head.append(e); });
  }
}
function contourRings(g, values, thresholds) {
  if (!(window.d3?.contours && window.d3.extent)) return thresholds.map((value) => ({ value, rings: [] }));
  const gen = d3.contours().size([g.nx, g.ny]).thresholds(thresholds);
  return gen(values).map((c) => {
    const rings = [];
    for (const poly of c.coordinates) for (const ring of poly) {
      rings.push(ring.map(([x, y]) => {
        const edge = x <= 0.5 || y <= 0.5 || x >= g.nx - 0.5 || y >= g.ny - 0.5;
        return [g.lat0 + (y - 0.5) * g.dlat, g.lon0 + (x - 0.5) * g.dlon, edge];
      }));
    }
    return { value: c.value, rings };
  });
}

function fillNaN(g, vals = g.v) {
  const v = Float64Array.from(vals); const { nx, ny } = g;
  let missing = true, pass = 0;
  while (missing && pass++ < 80) {
    missing = false; const nv = v.slice();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; if (v[k] === v[k]) continue;
      let s = 0, n = 0;
      if (i > 0 && v[k - 1] === v[k - 1]) { s += v[k - 1]; n++; }
      if (i < nx - 1 && v[k + 1] === v[k + 1]) { s += v[k + 1]; n++; }
      if (j > 0 && v[k - nx] === v[k - nx]) { s += v[k - nx]; n++; }
      if (j < ny - 1 && v[k + nx] === v[k + nx]) { s += v[k + nx]; n++; }
      if (n) nv[k] = s / n; else missing = true;
    }
    v.set(nv);
  }
  for (let k = 0; k < v.length; k++) if (v[k] !== v[k]) v[k] = 0;
  return v;
}

// Upsample a coarse grid (bilinear) so 25 km fields contour into smooth rings
function upsample(g, f) {
  const nx = (g.nx - 1) * f + 1, ny = (g.ny - 1) * f + 1, v = new Float32Array(nx * ny);
  const out = { nx, ny, lat0: g.lat0, lon0: g.lon0, dlat: g.dlat / f, dlon: g.dlon / f, v };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = sample(g, g.lat0 + j * out.dlat, g.lon0 + i * out.dlon);
  return out;
}

// SST gradient in °F per nautical mile on a smoothed field, plus its direction (unit vector, in cells).
// NaN where there's no water/data.
function gradient(g) {
  const { nx, ny } = g, n = nx * ny, R = 2;
  let sm = Float32Array.from(g.v);
  for (let pass = 0; pass < 2; pass++) {          // two box passes ~ gaussian
    const nxt = new Float32Array(n).fill(NaN);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; if (g.v[k] !== g.v[k]) continue;
      let s = 0, c = 0;
      for (let dj = -R; dj <= R; dj++) { const jj = j + dj; if (jj < 0 || jj >= ny) continue;
        for (let di = -R; di <= R; di++) { const ii = i + di; if (ii < 0 || ii >= nx) continue; const x = sm[jj * nx + ii]; if (x === x) { s += x; c++; } } }
      nxt[k] = s / c;
    }
    sm = nxt;
  }
  const mag = new Float32Array(n).fill(NaN), ux = new Float32Array(n), uy = new Float32Array(n);
  for (let j = 1; j < ny - 1; j++) {
    const lat = g.lat0 + j * g.dlat, dxn = g.dlon * 60 * Math.cos(lat * Math.PI / 180), dyn = g.dlat * 60;
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i, gx = (sm[k + 1] - sm[k - 1]) / (2 * dxn), gy = (sm[k + nx] - sm[k - nx]) / (2 * dyn);
      const m = Math.hypot(gx, gy); if (m !== m) continue;
      mag[k] = m;
      // direction in grid cells (account for the cell aspect so "across the front" is right)
      const cx = gx * dxn, cy = gy * dyn, cl = Math.hypot(cx, cy) || 1; ux[k] = cx / cl; uy[k] = cy / cl;
    }
  }
  return { ...g, v: mag, ux, uy };
}

// Is this point on the crest of the gradient, i.e. the middle of the front, not its shoulders?
function onCrest(gr, lat, lon, m) {
  const fx = Math.round((lon - gr.lon0) / gr.dlon), fy = Math.round((lat - gr.lat0) / gr.dlat);
  if (fx < 1 || fy < 1 || fx >= gr.nx - 1 || fy >= gr.ny - 1) return false;
  const k = fy * gr.nx + fx, ox = gr.ux[k] * 1.5, oy = gr.uy[k] * 1.5;
  const a = sample(gr, lat + oy * gr.dlat, lon + ox * gr.dlon), b = sample(gr, lat - oy * gr.dlat, lon - ox * gr.dlon);
  return !(a > m * 1.04) && !(b > m * 1.04);
}

// ---------- Colors ----------
function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function lut(stops) {
  const c = stops.map(hex), out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255 * (c.length - 1), k = Math.min(c.length - 2, Math.floor(t)), f = t - k;
    for (let ch = 0; ch < 3; ch++) out[i * 3 + ch] = Math.round(c[k][ch] + (c[k + 1][ch] - c[k][ch]) * f);
  }
  return out;
}
const LUTS = Object.fromEntries(Object.entries(PRODUCTS).filter(([k]) => k !== 'wx').map(([k, p]) => [k, lut(p.stops)]));
{ // weather has two palettes (wind / waves)
  const keep = S.wxMode, mk = (m) => { S.wxMode = m; return lut(PRODUCTS.wx.stops); };
  const WXL = { wind: mk('wind'), waves: mk('waves') }; S.wxMode = keep;
  Object.defineProperty(LUTS, 'wx', { get: () => WXL[S.wxMode] || WXL.wind });
}
const tOf = (p, v, [lo, hi]) => (p.log ? (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) : (v - lo) / (hi - lo));
const vOf = (p, t, [lo, hi]) => (p.log ? 10 ** (Math.log10(lo) + t * (Math.log10(hi) - Math.log10(lo))) : lo + t * (hi - lo));

// ---------- Map ----------
// Popups stay clear of the buttons on the right edge and the date bar / Jump to at the top
const POP_OPTS = (w = 330) => ({ maxWidth: Math.min(w, window.innerWidth - 110),   // v223: no keepInView; it dragged the chart back whenever you panned with a reading open
  autoPanPaddingTopLeft: L.point(16, window.innerWidth <= 640 ? 132 : 100), autoPanPaddingBottomRight: L.point(window.innerWidth <= 640 ? 58 : Math.max(70, panelRightPad()), Math.max(24, PN_HOOK.pad?.() || 0)) });
// v147: on desktop a new popup opens clear of an open right-side panel (Where to fish, Analysis...), so its buttons are never underneath it
function panelRightPad() { let p = 0; document.querySelectorAll('.panel').forEach((e) => { if (e.hidden || e.offsetParent === null) return; const r = e.getBoundingClientRect(); if (r.width && r.left > innerWidth / 2) p = Math.max(p, innerWidth - r.left + 12); }); return p; }
// v230 (round 16): Tab walked through every saved spot and buoy before any button, and each one dragged the chart to itself.
// Spots are in the Spots list; the chart's markers stay out of the Tab order.
L.Marker.mergeOptions({ keyboard: false, autoPanOnFocus: false });
// v236: nobody has moved the chart on this device yet: open it at the home port, not the mid-Atlantic
const FRESH_VIEW = !store.get('view', null), HOME_AT = FRESH_VIEW && store.get('home', null) && PORTS.find((p) => p[0] === store.get('home', null));
const map = L.map('map', {
  // v166: zoom 4 showed only a grey data box on an empty grid (the charts load a screen-sized window, not the globe);
  // the floor is now the widest view that still fills: 5, or 6 on very wide screens (see minZoomFor)
  zoomControl: true, attributionControl: false, minZoom: innerWidth > 1800 ? 6 : 5, maxZoom: 14,   // v153: 16 was past every data set (a ~1 km view of plain color); 14 still shows a single wreck or ledge
  zoomSnap: 0.5,   // v223: this setting had been swallowed by the comment above since v153, so every pinch and swipe jumped a whole level
  inertiaMaxSpeed: 850,   // v223: a flick coasts at most ~530 px; with no limit it could throw the chart past everything loaded
  maxBounds: [[WORLD.s, WORLD.w], [WORLD.n, WORLD.e]], maxBoundsViscosity: 0.8, preferCanvas: true,
}).setView(HOME_AT ? [HOME_AT[1], chartLon(HOME_AT[2])] : store.get('view', [38.1, -74.3]), HOME_AT ? 8 : store.get('zoom', 7.5));
map.zoomControl.setPosition('topright');
// v223: once you move the chart yourself, an open reading never moves it again
map.on('dragstart', () => { if (map._popup) map._popup.options.autoPan = false; });
// v223: trackpads. A sideways-led two-finger swipe moves the chart (it used to zoom). Up and down still zooms, like other maps,
// but by how far the fingers travel instead of a whole level for every nudge. A mouse wheel notch is still one level.
{
  const box = map.getContainer(), sw = map.scrollWheelZoom;
  let last = 0, mode = null, sx = 0, sy = 0, panning = false, endT = 0, raw = 0, pinch = false, carry = 0;
  const endPan = () => { if (!panning) return; panning = false; map.fire('moveend').fire('dragend'); };
  box.addEventListener('wheel', (e) => {
    if (e.target.closest?.('.leaflet-popup, .leaflet-control')) return;
    const now = performance.now(), px = e.deltaMode === 0;
    if (now - last > 200) { mode = null; sx = sy = carry = raw = 0; }
    last = now;
    if (px && !e.ctrlKey && !e.metaKey && mode !== 'zoom') {
      sx += Math.abs(e.deltaX); sy += Math.abs(e.deltaY);
      if (!mode) mode = sx > sy * 1.2 ? 'pan' : 'zoom';
      if (mode === 'pan') {
        e.preventDefault(); e.stopPropagation();
        if (map._animatingZoom) return;
        if (!panning) { panning = true; map._stop(); map.fire('movestart').fire('dragstart'); }
        map._rawPanBy(L.point(e.deltaX, e.deltaY)); map.fire('move');
        clearTimeout(endT); endT = setTimeout(endPan, 160);
        return;
      }
    }
    endPan(); clearTimeout(endT);
    pinch = e.ctrlKey && px; raw = px ? Math.max(Math.abs(e.deltaY), raw * 0.5) : 999;
  }, { passive: false, capture: true });
  sw._performZoom = function () {
    const d = this._delta; this._delta = 0; this._startTime = null; if (!d) return;
    const step = map.options.zoomSnap || 0.5, lv = Math.abs(d) / 240;
    let n = 4 * Math.log(2 / (1 + Math.exp(-lv))) / Math.LN2;
    if (raw >= 50) n = Math.max(1, Math.round(n / step) * step) * Math.sign(d);      // a mouse wheel notch
    else {
      if (Math.sign(carry) !== Math.sign(d)) carry = 0;
      carry += (pinch ? n * 5 : n) * Math.sign(d);
      if (map._animatingZoom) return;                                                // zoomend below picks it up
      n = Math.trunc(carry / step) * step; if (!n) return;
      carry -= n;
    }
    go(n);
  };
  const go = (n) => {
    map._stop();
    const z = map.getZoom(), to = map._limitZoom(z + n);
    if (to !== z && sw._lastMousePos) map.setZoomAround(sw._lastMousePos, to);
  };
  map.on('zoomend', () => setTimeout(() => {
    const step = map.options.zoomSnap || 0.5, n = Math.trunc(carry / step) * step;
    if (!n || map._animatingZoom) return;
    carry -= n; if (performance.now() - last < 600) go(n); else carry = 0;
  }, 0));
}
addEventListener('resize', () => { const m = innerWidth > 1800 ? 6 : 5; if (map.getMinZoom() !== m) map.setMinZoom(m); });
const CREDITS = ('NASA JPL MUR, NOAA BlueTopo (National Bathymetric Source), GMRT (Ryan et al. 2009, CC BY), NOAA CoastWatch/AOML/STAR/ENC, NOAA ETOPO 2022 + NCEI coastal DEMs, Generated using E.U. Copernicus Marine Service Information (<a href="/terms#data" target="_blank" rel="noopener">DOIs</a>), NOAA GFS wind, seas © <a href="https://www.ecmwf.int/en/forecasts/datasets/open-data" target="_blank" rel="noopener">ECMWF</a> (CC BY 4.0, modified), NOAA CO-OPS tides, place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors. Not for navigation.');   // v137: shown at the bottom of the map key, not over the chart
map.createPane('data').style.zIndex = 300;
const reliefPane = map.createPane('relief'); reliefPane.style.zIndex = 320; reliefPane.style.mixBlendMode = 'multiply'; reliefPane.style.pointerEvents = 'none';
const chartPane = map.createPane('chart'); chartPane.style.zIndex = 450; chartPane.style.pointerEvents = 'none';
let dataLayer = null, reliefLayer = null;
// ---------- Inshore: NOAA chart overlay, high-res bottom, drop-offs, inshore picks ----------
// NOAA's official electronic chart (ENC): channels, buoys and lights, soundings in feet, shoal shading.
// Multiply blend: the chart's white water drops out and the temps show through.
const encPane = map.createPane('enc'); encPane.style.zIndex = 400; encPane.style.mixBlendMode = 'multiply'; encPane.style.pointerEvents = 'none';
const ENC_PARAMS = { ECDISParameters: { version: '10.6', DynamicParameters: { Parameter: [
  { name: 'DisplayDepthUnits', value: 2 }, { name: 'TwoDepthShades', value: 2 },
  { name: 'ShallowContour', value: 1.8 }, { name: 'SafetyContour', value: 3.7 }, { name: 'DeepContour', value: 9.1 },
  { name: 'DisplayCategory', value: '1,2,4' } ] } } };
// through our proxy so Vercel's CDN keeps each tile (NOAA's chart server can take 30 s to draw a tile the first time)
const encLayer = L.tileLayer.wms('/erddap/enc/WMSServer', {
  layers: '0,1,2,3,4,5,6,7', format: 'image/png', transparent: true, version: '1.3.0', tileSize: 512, minZoom: 11, maxZoom: 16,
  pane: 'enc', opacity: 0.85, display_params: JSON.stringify(ENC_PARAMS),
});
function syncEnc() {
  if (S.ov.enc && !map.hasLayer(encLayer)) encLayer.addTo(map); if (!S.ov.enc && map.hasLayer(encLayer)) map.removeLayer(encLayer);
  // fade the color map under the chart so buoys, channel lines and soundings read (like a boating app)
  map.getPane('data').style.opacity = encOn() ? 0.5 : 1;
}
map.on('zoomend', syncEnc);
const encOn = () => S.ov.enc && map.getZoom() >= 11;

// High-res bottom (NOAA NCEI coastal DEMs, ~3-10 m inside the inlets and sounds) for the view, once zoomed in past 12
const DEM_URL = 'https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/exportImage';
let hiTok = 0, hiTimer = null;
function queueHiDem() { clearTimeout(hiTimer); hiTimer = setTimeout(loadHiDem, 350); }
async function loadHiDem() {
  if (map.getZoom() < 12 || !(S.ov.drop || (S.prod === 'fish' && SPECIES[S.species]?.inshore))) { if (S.data.hidem) { S.data.hidem = null; S.geo.drop = null; chart.draw(); } return; }
  const b = map.getBounds().pad(0.1), sz = map.getSize();
  const s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
  const H0 = S.data.hidem;
  if (H0 && s >= H0.bb[0] && n <= H0.bb[1] && w >= H0.bb[2] && e <= H0.bb[3] && Math.abs(H0.z - map.getZoom()) < 0.6) return;
  const W = Math.min(800, Math.round(sz.x * 1.2 / 1.6)), H = Math.min(800, Math.round(sz.y * 1.2 / 1.6));
  const my = ++hiTok;
  try {
    const url = `${DEM_URL}?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}&bboxSR=4326&imageSR=4326&size=${W},${H}&format=bsq&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;
    const buf = await (await fetch(url)).arrayBuffer();
    if (my !== hiTok || buf.byteLength < W * H * 4) return;
    const raw = new Float32Array(buf.slice(0, W * H * 4)), v = new Float32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = raw[(H - 1 - j) * W + i]; v[j * W + i] = x === x && Math.abs(x) < 12000 ? x : NaN; }
    const dlat = (n - s) / H, dlon = (e - w) / W;
    S.data.hidem = { nx: W, ny: H, lat0: s + dlat / 2, lon0: w + dlon / 2, dlat, dlon, v, bb: [s, n, w, e], z: map.getZoom() };
    buildDrops();
    if (S.prod === 'fish' && SPECIES[S.species]?.inshore) buildFish();
    chart.draw();
  } catch (err) { console.warn('hi-res depth', err); }
}
// Drop-offs: where the bottom falls 6+ ft per 100 ft, between 2 and 80 ft of water
function buildDrops() {
  const g = S.data.hidem; if (!g) return;
  const { nx, ny, v } = g, img = new ImageData(nx, ny), slope = new Float32Array(nx * ny).fill(NaN);
  const dy = g.dlat * 111320;
  for (let j = 2; j < ny - 2; j++) {
    const dx = g.dlon * 111320 * Math.cos((g.lat0 + j * g.dlat) * Math.PI / 180);
    for (let i = 2; i < nx - 2; i++) {
      const k = j * nx + i, z = v[k]; if (!(z < -0.6 && z > -25)) continue;
      const gx = (v[k + 2] - v[k - 2]) / (4 * dx), gy = (v[k + 2 * nx] - v[k - 2 * nx]) / (4 * dy);
      const m = Math.hypot(gx, gy); if (m !== m) continue;
      slope[k] = m;
      if (m < 0.06) continue;
      const a = Math.min(1, (m - 0.06) / 0.18), o = k * 4;
      img.data[o] = 255; img.data[o + 1] = Math.round(120 - 80 * a); img.data[o + 2] = 20; img.data[o + 3] = Math.round(70 + 150 * a);
    }
  }
  const cv = document.createElement('canvas'); cv.width = nx; cv.height = ny;
  const cx = cv.getContext('2d'); cx.putImageData(img, 0, 0);
  // flip so north is up (rows run south -> north)
  const up = document.createElement('canvas'); up.width = nx; up.height = ny;
  const ux = up.getContext('2d'); ux.translate(0, ny); ux.scale(1, -1); ux.drawImage(cv, 0, 0);
  // the steepest edge in each ~block, with its top and bottom depths, for the inshore picks
  const blk = Math.max(6, Math.round(nx / 20)), pts = [];
  for (let J = 0; J < ny; J += blk) for (let I = 0; I < nx; I += blk) {
    let best = -1, bk = -1;
    for (let j = J; j < Math.min(ny, J + blk); j++) for (let i = I; i < Math.min(nx, I + blk); i++) { const k = j * nx + i; if (slope[k] > best) { best = slope[k]; bk = k; } }
    if (best < 0.07) continue;
    const j = Math.floor(bk / nx), i = bk % nx; let lo = 0, hi = -1e9;
    for (let dj = -4; dj <= 4; dj++) for (let di = -4; di <= 4; di++) { const x = v[(j + dj) * nx + i + di]; if (x === x && x < -0.3) { lo = Math.min(lo, x); hi = Math.max(hi, x); } }
    if (hi < -1e8) continue;
    pts.push({ lat: g.lat0 + j * g.dlat, lon: g.lon0 + i * g.dlon, top: -hi * 3.28084, bot: -lo * 3.28084, slope: best });
  }
  S.geo.drop = { img: up, bb: g.bb, pts };
}
function drawDrops(ctx) {
  const D = S.geo.drop; if (!D || !S.ov.drop || map.getZoom() < 12) return;
  const [s, n, w, e] = D.bb, [x0, y0] = project(n, w), [x1, y1] = project(s, e);
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.globalAlpha = 0.9; ctx.drawImage(D.img, x0, y0, x1 - x0, y1 - y0); ctx.restore();
}
function depthAt(lat, lon) {
  const h = sample(S.data.hidem, lat, lon); if (h === h) return h;
  const b = S.data.bathy, x = b && b.dlat > 0.006 ? runDepth(lat, lon) : NaN;      // v247: zoomed out, the chart's own depth is a ~2 nm average
  return x === x ? x : sample(b, lat, lon);
}
// ---------- v227: what the bottom is made of (Tyler 2026-12-10): real samples, not a model ----------
// data/seabed.bin (build_seabed.py): 94,000 spots around the US from USGS usSEABED grabs, cores and cameras and the bottom
// notes on NOAA charts. Loaded on the first tap. The closest one within 3 nm is shown with how far off it is; one from much
// deeper or shallower water (over the edge of a wall) doesn't count. Rock or coral close by is called out on its own.
const SEABED = ['', 'mud', 'sandy mud', 'muddy sand', 'sand', 'gravel', 'shell', 'coral', 'rock'], SBSRC = ['', 'USGS', 'USGS', 'NOAA chart'];
let SB = null, sbWait = null;
const loadSeabed = () => sbWait ||= fetch('data/seabed.bin').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status)))).then((b) => {
  const n = new DataView(b).getUint32(0, true), c = (T, at, w) => new T(b.slice(at, at + n * w));
  SB = { n, la: c(Int16Array, 4, 2), lo: c(Uint16Array, 4 + 2 * n, 2), c: c(Uint8Array, 4 + 4 * n, 1) };
}).catch(() => { sbWait = null; });
function seabedAt(lat, lon) {
  if (!SB) return null;
  const z = depthAt(lat, lon); if (z >= 0) return null;
  lon = ((lon + 540) % 360 + 360) % 360 - 180;
  const { n, la, lo, c } = SB, cl = Math.cos(lat * Math.PI / 180), find = (v) => { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (la[m] < v) a = m + 1; else b = m; } return a; };
  let best = null, hard = null, any = false;
  for (let i = find(Math.floor((lat - 0.5) * 100)), end = find(Math.ceil((lat + 0.5) * 100)); i < end; i++) {
    const y = la[i] / 100, x = lo[i] / 100 - 180, d = Math.hypot((y - lat) * 60, (x - lon) * 60 * cl); if (d > 30) continue;
    any = true; if (d > 3) continue;
    const k = c[i] & 15, s = { d, k, src: c[i] >> 4 };
    if (k >= 7 && d <= 2 && !(hard?.d <= d)) hard = s;
    if (best?.d <= d) continue;
    const zs = z < 0 && d > 0.5 ? depthAt(y, x) : NaN;
    if (zs < 0 && Math.abs(zs - z) > Math.max(18, 0.4 * -z)) continue;      // 10 fm or 40%: a different bottom
    best = s;
  }
  return best ? { ...best, hard: best.k < 7 ? hard : null } : any ? { none: true } : null;
}
// v228: what the samples mean for a golden tilefish, which lives in a burrow it digs: mud full credit, sand or gravel less, rock least.
// Mixed or no samples within ~3 nm: in between, so a blank never beats known mud.
const MUDFIT = [0, 1, 1, 0.8, 0.45, 0.3, 0.3, 0, 0];
// v233: and for cod, haddock and pollock: each fish's own list (sp.bed), from the habitat studies in docs/fish-score-science.md
function mudGrid(g, fit = MUDFIT) {
  const n = g.nx * g.ny, sum = new Float32Array(n), wt = new Float32Array(n), cy = Math.abs(g.dlat) * 60, ry = Math.ceil(3 / cy);
  const la0 = Math.min(g.lat0, g.lat0 + (g.ny - 1) * g.dlat) - 0.05, la1 = Math.max(g.lat0, g.lat0 + (g.ny - 1) * g.dlat) + 0.05;
  for (let q = 0; q < SB.n; q++) {
    const la = SB.la[q] / 100; if (la < la0) continue; if (la > la1) break;
    const raw = SB.lo[q] / 100 - 180, lo = raw + Math.round((g.lon0 + (g.nx - 1) * g.dlon / 2 - raw) / 360) * 360;
    const j = (la - g.lat0) / g.dlat, i = (lo - g.lon0) / g.dlon, cx = Math.abs(g.dlon) * 60 * Math.cos(la * Math.PI / 180), rx = Math.ceil(3 / cx); if (i < -rx || i > g.nx + rx) continue;
    const f = fit[SB.c[q] & 15];
    for (let y = Math.max(0, Math.round(j) - ry); y <= Math.min(g.ny - 1, Math.round(j) + ry); y++) for (let x = Math.max(0, Math.round(i) - rx); x <= Math.min(g.nx - 1, Math.round(i) + rx); x++) {
      const d = Math.hypot((y - j) * cy, (x - i) * cx); if (d > 3) continue;
      const w = 1 / (0.5 + d) ** 2, k = y * g.nx + x; sum[k] += w * f; wt[k] += w;
    }
  }
  return sum.map((v, k) => (wt[k] ? v / wt[k] : NaN));
}
const seabedOff = (d) => (d < 0.6 ? tx('right here') : tx('{d} nm away', { d: d.toFixed(1) }));
function seabedRow(lat, lon) {
  const b = seabedAt(lat, lon); if (!b) return null;
  if (b.none) return ['Bottom type', `<small>${tx('no sample within 3 nm')}</small>`, INFO.seabed(b)];
  const t = tx(SEABED[b.k]);
  return ['Bottom type', `${t[0].toUpperCase()}${t.slice(1)} <small>${tx('sampled')} ${seabedOff(b.d)} (${tx(SBSRC[b.src])})</small>${b.hard ? `<br><small>${tx(SEABED[b.hard.k])} ${seabedOff(b.hard.d)}</small>` : ''}`, INFO.seabed(b), tx('Depth') === 'Depth' ? { 2: 'mud', 3: 'sand' }[b.k] || t : ''];   // the phone's Depth tile only has room for one short word
}

// ---------- Inshore species: rank the structure on screen ----------
const INSHORE_WHY = {
  inlet: 'inlet: moving water funnels bait through on both tides',
  jetty: 'rocks along the jetty hold bait and break the current',
  pier: 'pilings hold bait and shade; fish the up-current side',
  bridge: 'bridge pilings and shadow lines; best on moving tide',
  rock: 'hard bottom / rocks',
  shoal: 'shoal or bar: fish the edges where it drops to the channel',
  reef: 'reef or oyster bottom holds bait',
  drop: 'drop-off: fish sit at the base and ambush bait washing off the edge',
};
const INSHORE_LBL = { inlet: 'Inlet', jetty: 'Jetty', pier: 'Pier', bridge: 'Bridge', rock: 'Rocks', shoal: 'Shoal', reef: 'Reef', drop: 'Drop-off' };
function inshoreCandidates() {
  const b = map.getBounds().pad(-0.04), out = [];
  const inV = (la, lo) => la > b.getSouth() && la < b.getNorth() && lo > b.getWest() && lo < b.getEast();
  for (const [name, la, lo] of PORTS) if (inV(la, lo)) out.push({ lat: la, lon: lo, kind: 'inlet', name });
  for (const r of SPOTS || []) {
    if (!inV(r[0], r[1])) continue;
    const k = r[3] === 'reef' ? 'reef' : r[3] === 'pier' ? (/bridge/i.test(r[2]) ? 'bridge' : 'pier') : r[3] === 'jetty' ? 'jetty' : r[3] === 'rock' ? 'rock'
      : r[3] === 'shoal/bar' ? 'shoal' : r[3] === 'inshore' ? (/bridge/i.test(r[2]) ? 'bridge' : 'shoal') : null;
    if (k) out.push({ lat: r[0], lon: r[1], kind: k, name: r[2] });
  }
  for (const [la, lo, name, kind] of PLACES || []) {
    if (kind !== 'sea' || !inV(la, lo)) continue;
    const k = /inlet|pass\b|cut\b|narrows|gut\b/i.test(name) ? 'inlet' : /shoal|bar\b|flats?\b|lump|point/i.test(name) ? 'shoal' : /channel/i.test(name) ? 'drop' : null;
    if (k) out.push({ lat: la, lon: lo, kind: k, name });
  }
  for (const p of S.geo.drop?.pts || []) if (inV(p.lat, p.lon)) out.push({ ...p, kind: 'drop', name: null });
  return out;
}
function tempNear(la, lo) {
  const g = S.fishT || S.data.sst; let t = sample(g, la, lo); if (t === t) return t;
  for (const r of [0.02, 0.04, 0.07, 0.1]) for (let a = 0; a < 8; a++) { t = sample(g, la + r * Math.sin(a * Math.PI / 4), lo + r * Math.cos(a * Math.PI / 4)); if (t === t) return t; }
  return NaN;
}
function inshoreSpots(sp) {
  const cand = inshoreCandidates(), res = [];
  for (const c of cand) {
    const t = tempNear(c.lat, c.lon), tb = sp.bot && S.data.fx_bot ? sample(S.data.fx_bot, c.lat, c.lon) : NaN;
    const tf = (t === t ? tempFit(t, sp.t) : 0.5) * (tb === tb ? 0.6 + 0.4 * tempFit(tb, sp.bot) : 1);
    const z = depthAt(c.lat, c.lon), ft = z < 0 ? -z * 3.28084 : NaN;
    let df;
    if (c.kind === 'drop') { const lo = Math.max(c.top, sp.ft[0]), hi = Math.min(c.bot, sp.ft[1]); df = hi > lo ? 1 : 0.35; }
    else if (ft !== ft) df = ['pier', 'jetty', 'inlet', 'bridge'].includes(c.kind) ? 0.75 : 0.4;
    else df = ft >= sp.ft[0] && ft <= sp.ft[1] ? 1 : ft < sp.ft[0] ? 0.5 : Math.max(0.25, 1 - (ft - sp.ft[1]) / (sp.ft[1] * 2));
    const like = sp.like[c.kind] || 0.3;
    const sc = Math.round(100 * tf * like * (0.4 + 0.6 * df));
    if (sc < 15) continue;
    const why = [];
    why.push(`${c.name ? `${c.name} · ` : ''}${INSHORE_LBL[c.kind]}`);
    if (c.kind === 'drop') { if (c.bot - c.top < 3) continue; why.push(`${Math.round(c.top)} → ${Math.round(c.bot)} ft`); } else if (ft === ft) why.push(`${Math.round(ft)} ft`);
    if (t === t) why.push(`${t.toFixed(1)}°F${tf >= 1 ? '' : tf > 0 ? ` (${sp.t[1]}-${sp.t[2]}° is best)` : ' (outside their range)'}`);
    if (tb === tb) why.push(`${tb.toFixed(0)}°F on the bottom nearby (model)`);
    why.push(INSHORE_WHY[c.kind]);
    res.push({ lat: c.lat, lon: c.lon, score: sc, why, kind: c.kind, name: c.name, ft: c.kind === 'drop' ? c.top : ft });
  }
  res.sort((a, b) => b.score - a.score);
  const out = [], per = {};
  for (const r of res) {
    if (out.some((o) => rangeBearing([o.lat, o.lon], [r.lat, r.lon])[0] < 0.35 || (r.name && o.name === r.name))) continue;
    if ((per[r.kind] = (per[r.kind] || 0) + 1) > 3) continue;     // keep the list varied
    out.push(r); if (out.length >= 8) break;
  }
  return out;
}

const Chart = L.Layer.extend({
  onAdd(m) {
    this._c = L.DomUtil.create('canvas', '', m.getPane('chart'));
    m.on('moveend zoomend resize viewreset', this.draw, this);
    m.on('zoomstart', () => { this._c.style.opacity = 0; this._zooming = true; });
    m.on('zoomend', () => { this._zooming = false; });
    // v223: the lines, spots and labels are redrawn while the chart moves. They used to wait for you to let go, so a drag opened a bare strip
    m.on('move', () => {
      if (this._zooming || this._raf || map.containerPointToLayerPoint([0, 0]).distanceTo(this._at) < Math.max(40, this._ms * 1.5)) return;
      if (performance.now() - this._end < this._ms * 2) return;      // slow machine: smooth movement comes first
      this._raf = requestAnimationFrame(() => { this._raf = 0; if (!this._zooming) this.draw(); });
    });
    this.draw();
  },
  draw() {
    const t0 = performance.now(); this._at = map.containerPointToLayerPoint([0, 0]);
    try { this._paint(); } finally { this._end = performance.now(); this._ms = this._end - t0; }
  },
  _paint() {
    const size = map.getSize(), dpr = window.devicePixelRatio || 1, c = this._c;
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
    c.width = size.x * dpr; c.height = size.y * dpr; c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
    c.style.opacity = 1;
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawChart(ctx, size);
  },
});
// v188: points and lines stored at -180..180 draw on the side of the dateline the view is on
let VIEW_LNG = map.getCenter().lng;
map.on('move', () => { VIEW_LNG = map.getCenter().lng; });
function project(lat, lon) { const p = map.latLngToContainerPoint([lat, lon + Math.round((VIEW_LNG - lon) / 360) * 360]); return [p.x, p.y]; }
let chart;   // created at the bottom, once everything it draws is defined

function strokeRings(ctx, rings, minLen = 0) {
  const spots = [];
  for (const ring of rings) {
    ctx.beginPath(); let len = 0, prev = null; const pts = [];
    for (let i = 0; i < ring.length; i++) {
      const [la, lo, edge] = ring[i], p = project(la, lo);
      if (i === 0 || (edge && ring[i - 1][2])) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      if (prev) len += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      pts.push([p[0], p[1], len, edge]); prev = p;
    }
    ctx.stroke();
    if (len > minLen) spots.push(pts);
  }
  return spots;
}
function fillRings(ctx, rings) {
  ctx.beginPath();
  for (const ring of rings) ring.forEach(([la, lo], i) => { const p = project(la, lo); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
  ctx.fill('evenodd');
}
function haloText(ctx, txt, x, y, fg = '#111', bg = 'rgba(255,255,255,.9)') {
  ctx.lineWidth = 3.5; ctx.strokeStyle = bg; ctx.strokeText(txt, x, y); ctx.fillStyle = fg; ctx.fillText(txt, x, y);
}
const hitsBox = (b, boxes) => boxes.some((o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]));
let LABELQ = null;      // v209: Analysis holds its labels and draws them last, so no line runs through a number
function flushLabels(ctx) { ctx.textAlign = 'center'; for (const [font, txt, x, y, fg, bg] of LABELQ?.splice(0) || []) { ctx.font = font; haloText(ctx, txt, x, y, fg, bg); } }
function placeLabels(ctx, spots, txt, boxes, size, every = 260, fg, bg) {
  const w = ctx.measureText(txt).width + 6, h = 14;
  for (const pts of spots) {
    for (let target = every / 2; target < pts[pts.length - 1][2]; target += every) {
      // v209: on Analysis a blocked label slides along its line to the next clear place instead of vanishing
      for (let slide = 0; slide <= (S.prod === 'ana' ? 150 : 0); slide += 30) {
        const p = pts.find((q2) => q2[2] >= target + slide);
        if (!p || p[3]) continue;
        const [x, y] = p;
        if (x < 80 || y < 80 || x > size.x - 40 || y > size.y - 110) continue;
        const b = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        if (hitsBox(b, boxes)) continue;
        boxes.push(b); if (LABELQ) LABELQ.push([ctx.font, txt, x, y, fg, bg]); else haloText(ctx, txt, x, y, fg, bg); break;
      }
    }
  }
}

function drawChart(ctx, size) {
  const z = map.getZoom(), boxes = [];
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const sstProd = PRODUCTS[S.prod].sst, ana = S.prod === 'ana';
  // v209 (Tyler: "the readings aren't clear here"): Analysis draws six kinds of line. Save the picks' and the break tags'
  // places first so no number lands under one, and thin out the lines that matter least.
  // v244: Where to fish too: ground names were written under the numbered pins (a ChatGPT reviewer spotted "Jeffreys Ledge" half hidden)
  if (S.prod === 'fish') for (const s of PN_HOOK.dayOn?.() || PN_HOOK.askOn?.() ? [] : S.fishSpots || []) { const [x, y] = project(s.lat, s.lon); const q = [x - 12, y - 12, x + 12, y + 12]; q.pin = true; boxes.push(q); }
  if (ana) {
    for (const s of S.fishSpots || []) { const [x, y] = project(s.lat, s.lon); boxes.push([x - 13, y - 13, x + 13, y + 13]); }
    LABELQ = []; ctx.font = '800 11px system-ui, sans-serif';
    for (const b of ANA?.breaks || []) {                         // break tags: clear of the latitude labels, the picks and each other
      const [x, y] = project(b.lat, b.lon); b.tagAt = null; if (x < 0 || y < 0 || x > size.x || y > size.y) continue;
      const txt = `${b.id} ${b.tc === b.tc ? `${b.tc.toFixed(0)}→${b.tw.toFixed(0)}°` : ''}${b.age ? ` · ${ageTag(b)}` : ''}`, hw = ctx.measureText(txt).width / 2 + 6;
      const tx0 = clamp(x, 60 + hw, size.x - hw - 4), at = (d) => [tx0 - hw, y + d - 10, tx0 + hw, y + d + 10], d = [-16, 18, -38, 40, -60].find((q) => !hitsBox(at(q), boxes));
      if (d == null) continue;                                   // no room: it's still in the write-up, and zooming in brings it back
      b.tagAt = [tx0, y + d, txt]; boxes.push(at(d));
    }
  }

  if (S.ov.iso && sstProd && S.prod !== 'ana') {
    for (const c of S.geo.iso) {
      if (Math.abs(c.value - Math.round(c.value)) > 1e-6) continue;
      const major = c.value % 5 === 0;
      ctx.strokeStyle = major ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.28)'; ctx.lineWidth = major ? 1 : 0.7;
      const spots = strokeRings(ctx, c.rings, 220);
      if (major) { ctx.font = '600 10.5px system-ui, sans-serif'; placeLabels(ctx, spots, `${c.value}°`, boxes, size, 600); }
    }
  }

  // Altimetry rings: solid = high (warm eddy), dashed = low (cold eddy)
  if ((S.ov.rings || S.prod === 'ana') && S.geo.rings.length) {
    const step = z >= (ana ? 10 : 8) ? 5 : 10;
    for (const c of S.geo.rings) {
      if (c.value % step !== 0 || (ana && c.value === 0)) continue;
      const strong = c.value % 20 === 0;
      ctx.setLineDash(c.value < 0 ? [7, 5] : []);
      ctx.strokeStyle = ana ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.5)'; ctx.lineWidth = strong ? 3.4 : 2.6; strokeRings(ctx, c.rings);
      ctx.strokeStyle = c.value === 0 ? 'rgba(20,20,20,.8)' : c.value > 0 ? '#7a0f1c' : '#0f2a7a'; ctx.lineWidth = strong ? 1.6 : 1;
      const spots = strokeRings(ctx, c.rings, 160);
      ctx.setLineDash([]);
      ctx.font = '700 10.5px system-ui, sans-serif';
      placeLabels(ctx, spots, `${c.value > 0 ? '+' : ''}${c.value} cm`, boxes, size, 340, c.value > 0 ? '#7a0f1c' : '#0f2a7a');
    }
  }

  // Temperature breaks: isotherm segments where the gradient is strong
  if ((S.ov.breaks || S.prod === 'ana') && sstProd && !lineOn('tl') && S.geo.breaks.length) {
    for (const [w, segs] of [[1, S.geo.breaks.filter((s) => s.k === 1)], [2, S.geo.breaks.filter((s) => s.k === 2)]]) {
      for (const [col, lw] of [['rgba(0,0,0,.9)', w === 2 ? 5.5 : 4.4], ['#fff', w === 2 ? 2.8 : 1.9]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
        for (const s of segs) {
          const p0 = project(s.a[0], s.a[1]), p1 = project(s.b[0], s.b[1]);
          ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
        }
        ctx.stroke();
      }
    }
  }

  drawLines(ctx);
  if (S.ov.weed) drawWeed(ctx, size, sstProd);
  drawDrops(ctx);
  if (S.ov.depth && S.geo.depth.length) {
    const show = new Set(z >= 8.5 ? [...DEPTHS_MAJOR, ...DEPTHS_MINOR] : z >= 7.5 ? [...DEPTHS_MAJOR, 20, 30, 200] : z >= 6 ? DEPTHS_MAJOR : [100, 1000]);
    // inshore lines once you're zoomed in on the sounds, bays and beaches (6 ft only when closer still)
    if (z >= 9) [2, 3, 5].forEach((f) => show.add(f));
    if (z >= 10) show.add(1);
    if (ana && z < 9.5) { show.clear(); [20, 50, 100, 500, 1000].forEach((f) => show.add(f)); }
    for (const c of S.geo.depth) {
      if (!show.has(c.fm)) continue;
      const major = DEPTHS_MAJOR.includes(c.fm), inshore = DEPTHS_INSHORE.includes(c.fm);
      if (inshore && encOn()) continue;          // NOAA chart has the real shoal lines
      if (inshore) {
        ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 2; strokeRings(ctx, c.rings);
        ctx.strokeStyle = 'rgba(10,30,60,.9)'; ctx.lineWidth = 0.8; ctx.setLineDash([4, 3]);
        const spots = strokeRings(ctx, c.rings, 140); ctx.setLineDash([]);
        ctx.font = 'italic 600 10.5px system-ui, sans-serif';
        placeLabels(ctx, spots, DEPTH_UNIT === 'm' ? `${Math.round(c.fm * FATHOM)}m` : DEPTH_UNIT === 'fm' ? `${c.fm}` : `${c.fm * 6}'`, boxes, size, 420);
        continue;
      }
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = major ? 3.4 : 2.4; strokeRings(ctx, c.rings);
      ctx.strokeStyle = 'rgba(10,10,10,.95)'; ctx.lineWidth = major ? 1.4 : 0.9;
      const spots = strokeRings(ctx, c.rings, 180);
      ctx.font = `${major ? 700 : 600} 11px system-ui, sans-serif`;
      placeLabels(ctx, spots, DEPTH_UNIT === 'ft' ? `${(c.fm * 6).toLocaleString()}'` : DEPTH_UNIT === 'm' ? `${Math.round(c.fm * FATHOM).toLocaleString()}m` : ana ? `${c.fm} fm` : `${c.fm}`, boxes, size, major ? 300 : 380);
    }
  }

  if (S.prod === 'ana') drawAnaShading(ctx, size, boxes);
  if (S.geo.land.length && !encOn()) {            // zoomed in, NOAA's chart has the real shoreline
    ctx.fillStyle = S.prod === 'bottom' ? '#6b6352' : '#2b2f33'; fillRings(ctx, S.geo.land);
    ctx.strokeStyle = '#c9d1d9'; ctx.lineWidth = 1; strokeRings(ctx, S.geo.land);
  }

  if ((S.ov.cur || S.prod === 'cur') && (S.data.curb || S.data.hf)) drawCurrents(ctx, size);
  if (S.ov.wrecks) drawWrecks(ctx, size, z);
  if (S.ov.rigs) drawRigs(ctx, size, z); else RIGLBL = [];
  if (S.prod === 'ana') { drawAnalysis(ctx, size, boxes); flushLabels(ctx); LABELQ = null; }
  if (S.prod === 'fish' || S.prod === 'ana') drawHotspots(ctx);
  if (S.fwHits) drawFindWater(ctx);
  if (S.prod === 'wx') drawWx(ctx);

  if (S.ov.ports) {
    ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left';
    for (const [name, la, lo] of PORTS) {
      const [x, y] = project(la, lo);
      if (x < -50 || y < -20 || x > size.x + 50 || y > size.y + 20) continue;
      const home = name === S.home, label = name;
      ctx.beginPath(); ctx.arc(x, y, home ? 5 : 3.5, 0, 7); ctx.fillStyle = home ? '#35c2ff' : '#fff'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
      if (z >= 7.5 || home) {
        const lw = ctx.measureText(label).width;
        haloText(ctx, label, x - lw - 8, y, '#fff', 'rgba(0,0,0,.75)');
        boxes.push([x - lw - 11, y - 8, x + 6, y + 8]);
      }
    }
    ctx.textAlign = 'center';
  }
  SPOT_SAID.clear(); syncShut();
  if (RIGLBL.length) drawRigNames(ctx, size, boxes);
  if (S.ov.spots) drawSpots(ctx, size, z, boxes);
  if (S.ov.places) drawPlaces(ctx, size, z, boxes);

  const cc = map.getCenter(), tdHere = inLoran(cc.lat, cc.lng);
  if ((S.grid === 'td' || S.grid === 'both') && tdHere) drawTdGrid(ctx, size, z);
  if (S.grid === 'td' && !tdHere) drawGrid(ctx, size, z);       // no Loran coverage here: fall back to lat/lon
  if (S.grid === 'll' || S.grid === 'both') drawGrid(ctx, size, z);
}

function drawGrid(ctx, size, z) {
  const stepMin = z >= 10 ? 5 : z >= 8.5 ? 10 : z >= 7.5 ? 15 : z >= 6.5 ? 30 : 60;
  const b = map.getBounds(), st = stepMin / 60;
  const lat0 = Math.floor(b.getSouth() / st) * st, lon0 = Math.floor(b.getWest() / st) * st, lab = [];
  ctx.save();
  for (let la = lat0; la <= b.getNorth() + st; la += st) {
    const whole = Math.abs(la - Math.round(la)) < 1e-6, y = project(la, b.getWest())[1];
    ctx.strokeStyle = whole ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.45)'; ctx.lineWidth = whole ? 1.2 : 0.8;
    ctx.setLineDash(whole ? [] : [6, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size.x, y); ctx.stroke();
    lab.push(['lat', la, y]);
  }
  for (let lo = lon0; lo <= b.getEast() + st; lo += st) {
    const whole = Math.abs(lo - Math.round(lo)) < 1e-6, x = project(b.getSouth(), lo)[0];
    ctx.strokeStyle = whole ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.45)'; ctx.lineWidth = whole ? 1.2 : 0.8;
    ctx.setLineDash(whole ? [] : [6, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size.y); ctx.stroke();
    lab.push(['lon', lo, x]);
  }
  ctx.setLineDash([]);
  ctx.font = '700 11px system-ui, sans-serif';
  const pxLon = Math.abs(project(b.getSouth(), lon0 + st)[0] - project(b.getSouth(), lon0)[0]);
  const pxLat = Math.abs(project(lat0 + st, b.getWest())[1] - project(lat0, b.getWest())[1]);
  const eLon = Math.max(1, Math.ceil(78 / pxLon)), eLat = Math.max(1, Math.ceil(24 / pxLat));
  const nth = (v, e) => Math.round(v / st) % e === 0;
  const fmt = (v, h) => { const a = Math.abs(v), d = Math.floor(a + 1e-9), m = Math.round((a - d) * 60); return `${d}°${String(m).padStart(2, '0')}'${h}`; };
  for (const [k, v, p] of lab) {
    if (k === 'lat' && nth(v, eLat) && p > 60 && p < size.y - 110) tag(ctx, fmt(v, v >= 0 ? 'N' : 'S'), 4, p, 'left');
    if (k === 'lon' && nth(v, eLon) && p > 90 && p < size.x - 60) { const wv = wrapLon(v); tag(ctx, fmt(wv, wv >= 0 && wv < 180 ? 'E' : 'W'), p, 60, 'center'); }
  }
  ctx.restore();
}
function tag(ctx, txt, x, y, align, bg = 'rgba(8,17,27,.85)', fg = '#fff') {
  const w = ctx.measureText(txt).width + 10, h = 17, bx = align === 'left' ? x : x - w / 2;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(bx, y - h / 2, w, h, 4); ctx.fill();
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.fillText(txt, bx + w / 2, y + 0.5);
}

// Loran TD lines: hyperbolas computed for the current view, contoured, labeled in yellow/green
let tdCache = { key: '' };
function drawTdGrid(ctx, size, z) {
  const b = map.getBounds().pad(0.1), key = `${b.toBBoxString()}|${S.tdPair}|${S.tdOff}`;
  if (tdCache.key !== key) {
    const nx = 90, ny = 70, g = { nx, ny, lat0: b.getSouth(), lon0: b.getWest(), dlat: (b.getNorth() - b.getSouth()) / (ny - 1), dlon: (b.getEast() - b.getWest()) / (nx - 1) };
    const A = new Float64Array(nx * ny), B = new Float64Array(nx * ny);
    const cc = map.getCenter(), P = pairAt(cc.lat, cc.lng);   // v277: one chain and pair across the view, so the lines don't jump at a coverage edge
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const [a, c] = tds(g.lat0 + j * g.dlat, g.lon0 + i * g.dlon, P); A[j * nx + i] = a; B[j * nx + i] = c; }
    const pick = (arr) => {
      const span = d3.max(arr) - d3.min(arr), steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];   // v151: tenths, so zoomed far in (a view under 1 us across) still shows lines
      const st = steps.find((s) => span / s <= 14) || 1000;
      const th = []; for (let k = Math.ceil(d3.min(arr) / st); k * st <= d3.max(arr); k++) th.push(+(k * st).toFixed(1));
      return { st, c: contourRings({ ...g, nx, ny }, arr, th) };
    };
    tdCache = { key, a: pick(A), b: pick(B) };
  }
  const boxes = [];
  for (const [set, col] of [[tdCache.a, '#ffd23f'], [tdCache.b, '#7dff9a']]) {
    for (const c of set.c) {
      ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 2.6; strokeRings(ctx, c.rings);
      ctx.strokeStyle = col; ctx.lineWidth = 1.1;
      const spots = strokeRings(ctx, c.rings, 120);
      ctx.font = '700 10.5px system-ui, sans-serif';
      placeLabels(ctx, spots, set.st < 1 ? c.value.toFixed(1) : `${c.value}`, boxes, size, 420, col, 'rgba(0,0,0,.85)');
    }
  }
}

// Current at a point: HF radar (hourly, 2-6 km) where it reaches, satellite geostrophic (daily, 25 km) beyond.
// label: also return where the reading came from (only the tap readout needs it; formatting the time is slow)
function curAt(lat, lon, label) {
  if (S.fc > 0) {     // forecast mode: the ocean model only (radar and satellite can't see the future)
    const f = S.data.curfc; if (!f) return null;
    const u = sample(f, lat, lon, f.u), v = sample(f, lat, lon, f.vv);
    return u === u && v === v ? [u, v, 'model forecast'] : null;
  }
  if (S.curSrc === 'sat') {
    const h1 = S.data.hf1, h6 = S.data.hf;
    if (h1 && map.getZoom() >= 9) { const u = sample(h1, lat, lon, h1.u), v = sample(h1, lat, lon, h1.vv); if (u === u && v === v) return [u, v, 'HF radar 1 km']; }
    if (h6) { const u = sample(h6, lat, lon, h6.u), v = sample(h6, lat, lon, h6.vv); if (u === u && v === v) return [u, v, 'HF radar 6 km']; }
  }
  const b = S.data.curb;
  if (b) { const u = sample(b, lat, lon, b.u), v = sample(b, lat, lon, b.vv); if (u === u && v === v) return [u, v, !label ? '' : b.model ? `${CUR_SRC[b.model]} model ${niceHour(b.time)}` : 'satellite']; }
  return null;
}
// Arrows on a fixed screen spacing, so detail scales with zoom; length and color by speed
function drawCurrents(ctx, size) {
  const sp = S.prod === 'cur' ? 34 : 46;
  for (let y = sp / 2; y < size.y; y += sp) for (let x = sp / 2; x < size.x; x += sp) {
    const ll = map.containerPointToLatLng([x, y]), c = curAt(ll.lat, ll.lng); if (!c) continue;
    const z = sample(S.data.bathy, ll.lat, ll.lng); if (z === z && z > 0) continue;
    const [u, v] = c, kt = Math.hypot(u, v) * 1.94384; if (kt < 0.05) continue;
    const L0 = Math.min(sp * 0.95, 7 + kt * 16), a = Math.atan2(-v, u), x0 = x - Math.cos(a) * L0 / 2, y0 = y - Math.sin(a) * L0 / 2;
    const x2 = x0 + Math.cos(a) * L0, y2 = y0 + Math.sin(a) * L0;
    const col = S.prod === 'cur' ? 'rgba(255,255,255,.95)' : kt >= 1.5 ? '#ff5ad1' : kt >= 0.75 ? '#fff' : 'rgba(255,255,255,.75)';
    for (const [cc, w] of [['rgba(0,0,0,.75)', 3.4], [col, 1.5]]) {
      ctx.strokeStyle = cc; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(a - 0.45) * 6, y2 - Math.sin(a - 0.45) * 6); ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(a + 0.45) * 6, y2 - Math.sin(a + 0.45) * 6); ctx.stroke();
    }
  }
}

// ---------- Weedlines ----------
// Seen: floating weed (sargassum) from USF's floating algae index (AFAI) on NOAA AOML's ERDDAP: 1.5 km, 0-38N, 98-38W
// (Gulf, Caribbean, East Coast to about Ocean City). The 7-day stack shows the most (clouds hide it); weed also seen in the
// last day draws brighter. Shallow banks, the coast and cloud edges read high on this index too, so they're masked out.
// Likely: the temp breaks on screen where the currents push water together across the break (weed, foam and bait collect
// there), from HF radar near shore and satellite currents offshore. Never holds the chart: it draws when it lands.
const WEED_COL = ['#fff15a', '#ff9f1c', '#ff4d4d', '#c9d3dd'];   // newest day, day before, 2 days before, earlier this week
// which day a weed dot was seen: "Fri, Dec 4" (from the satellite file's own date), or "earlier this week"
function weedDay(age) {
  const g = WEED?.g1s?.[age]; if (age >= 3 || !g?.date) return age >= 3 ? 'earlier this week' : 'in the last few days';
  return 'on ' + new Date(g.date.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
const WEED_BOX = { s: 0, n: 38, w: -98, e: -38 }, WEED_MINZ = 6.5, WEED_T = 8e-4, WEED_CONV = 0.1;   // AFAI threshold; convergence per day
let WEED = null, WEED_KEY = '', LW = { key: null, segs: [] };
function weedWin() {
  const b = map.getBounds().pad(0.25), sn = 0.1;
  const w = { s: Math.max(WEED_BOX.s, Math.floor(b.getSouth() / sn) * sn), n: Math.min(WEED_BOX.n, Math.ceil(b.getNorth() / sn) * sn),
    w: Math.max(WEED_BOX.w, Math.floor(b.getWest() / sn) * sn), e: Math.min(WEED_BOX.e, Math.ceil(b.getEast() / sn) * sn) };
  if (w.s >= w.n || w.w >= w.e) return null;
  const span = Math.max(w.n - w.s, w.e - w.w);
  w.stride = [1, 2, 3, 4, 6, 8, 12, 16].find((x) => span / 0.015 / x <= 400) || 16;
  for (const k of ['s', 'n', 'w', 'e']) w[k] = +w[k].toFixed(2);
  return w;
}
function weedCovers() {
  if (map.getZoom() < WEED_MINZ) return true;
  const want = weedWin(); if (!want) return true;
  const w = WEED?.win; if (!w) return false;
  const b = map.getBounds();
  return w.stride <= want.stride * 1.5 && b.getSouth() >= w.s - 0.01 && b.getNorth() <= w.n + 0.01 && b.getWest() >= w.w - 0.01 && b.getEast() <= w.e + 0.01;
}
// v164 (UAT R9): Breakline's own copy of the algae index (prefetch.py run_weed): 5-degree tiles at full resolution,
// the 7-day stack plus the newest 3 days. Build the same four grids the live read makes, for the window, from the tiles.
async function weedSaved(w) {
  await preReady; const st = PRE?.items?.['weed/state/all/latest']; if (!st?.done || !Object.keys(PRE.items).some((k) => k.startsWith('weed/7d/'))) return null;   // v219: files lost = ask NOAA, not "no weed"
  const full = Object.keys(st.done).filter((k) => st.done[k].length >= 8);   // every band of that map is in
  const t7 = full.filter((k) => k.startsWith('7d:')).sort().pop(), t1 = full.filter((k) => k.startsWith('1d:')).map((k) => k.slice(3)).sort().reverse().slice(0, 3);
  if (!t7) return null;
  const T = 5, tiles = [];
  for (let b = Math.floor(w.s / T); b <= Math.floor((w.n - 1e-9) / T); b++) for (let c = Math.floor((w.w + 98) / T); c <= Math.floor((w.e + 98 - 1e-9) / T); c++) tiles.push([b, c]);
  // v222 (round 14: "the Weedlines chart showed no dots"): this used to read every 6th cell or so on a wide view, and weed is one or two
  // cells wide, so off Jamaica it drew 19 of 1,800 sightings. Every tile is here anyway, so look for weed in all of it, like the picks do.
  const get = (id) => { const e = PRE.items[id]; return e?.file ? preGrid(e, (x) => x).catch(() => null) : null; };
  const parts = (await Promise.all(tiles.map(async ([b, c]) => ({ g7: await get(`weed/7d/${b}_${c}/latest`), g1s: await Promise.all(t1.map((d) => get(`weed/1d/${b}_${c}/${d.slice(0, 10)}`))) })))).filter((t) => t.g7);
  return { parts, date: t7.slice(3).slice(0, 10) };
}
async function loadWeed() {
  if (map.getZoom() < WEED_MINZ || weedCovers()) return;
  const w = weedWin(); if (!w) return;
  const key = JSON.stringify(w); if (key === WEED_KEY) return; WEED_KEY = key;
  if (!S.date) {
    const own = await weedSaved(w).catch((e) => { console.warn('saved weedlines', e); return null; });
    if (key !== WEED_KEY) return;
    if (own) { WEED = { win: { ...w, stride: 1 }, parts: own.parts, pts: null, date: own.date }; return; }
  }
  const url = (d, t = '(last)') => `/erddap/aoml/griddap/noaa_aoml_atlantic_oceanwatch_AFAI_${d}.asc?${q(`AFAI[${t}][${latRange(w, true)}][${lonRange(w)}]`)}`;
  try {
    // v136: the 7-day stack plus each of the newest three days, so every dot says which day the satellite saw it
    const day = (i) => getText(url('1D', i ? `last-${i}` : '(last)')).then((t) => toGrid(parseAsc(t), 'AFAI')).catch(() => null);
    const [g7, ...g1s] = await Promise.all([getText(url('7D')).then((t) => toGrid(parseAsc(t), 'AFAI')), day(0), day(1), day(2)]);
    if (key !== WEED_KEY) return;
    WEED = { win: w, parts: [{ g7, g1s }], pts: null, date: g7.date };
  } catch (e) { if (key === WEED_KEY) WEED_KEY = ''; throw e; }
}
function weedDetect(g7, g1s) {
  const { nx, ny, v } = g7, out = [];
  const hi = (i, j) => v[j * nx + i] > WEED_T;
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const x = v[j * nx + i]; if (!(x > WEED_T)) continue;
    let edge = false, nb = 0;
    for (let dj = -1; dj <= 1 && !edge; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const y = v[(j + dj) * nx + i + di]; if (y !== y) { edge = true; break; }   // next to cloud or land: glint, not weed
      if (hi(i + di, j + dj)) nb++;
    }
    if (edge || (!nb && x < 2e-3)) continue;                                   // a lone faint pixel is noise
    const la = g7.lat0 + j * g7.dlat, lo = g7.lon0 + i * g7.dlon, z = depthAt(la, lo);
    if (!(z === z && z < -30 * FATHOM) || weedCoast(la, lo)) continue;          // bottom, banks and coastal water read high on this index
    let age = 3; for (let d = 0; d < 3; d++) if (g1s[d] && sample(g1s[d], la, lo) > WEED_T) { age = d; break; }
    out.push([la, lo, age]);   // 0 = newest day, 1 = the day before, 2 = the day before that, 3 = earlier in the week
  }
  return out;
}
// v215 (round 13: "land" in a Pamlico Sound creek): depth comes in ~1/4 nm squares of whole meters, so a creek, marsh edge or
// beach reads 0 to 2 m up. With water in the next square over, call it the shoreline, not land.
function shoreline(la, lo, z) {
  if (z > 2.5) return false; const d = Math.max(0.0063, (S.data.bathy?.dlat || 0) * 1.2), e = d / Math.cos(la * Math.PI / 180);
  for (const [a, b] of [[d, 0], [-d, 0], [0, e], [0, -e], [d, e], [d, -e], [-d, e], [-d, -e]]) if (depthAt(la + a, lo + b) < 0) return true;
  return false;
}
// v222: the index reads high next to land, well past the beach. Counted over the Caribbean on Dec 9: 27% of clear water 2-3 nm from
// land "had weed", 9% at 5 nm, 2% at 9 nm, 0.1-0.5% offshore. So nothing inside 10 nm counts: that's glare off the coast, mostly.
const COAST_RING = [2, 4, 6, 8, 10].flatMap((r) => Array.from({ length: 16 }, (_, i) => [r / 60 * Math.cos(i * Math.PI / 8), r / 60 * Math.sin(i * Math.PI / 8)]));
function weedCoast(la, lo) { const cl = Math.cos(la * Math.PI / 180); return COAST_RING.some(([a, b]) => depthAt(la + a, lo + b / cl) >= 0); }
function weedPts() {
  const b = S.data.bathy; if (WEED && b && (!WEED.pts || WEED.b !== b)) { WEED.b = b; WEED.pts = WEED.parts.flatMap((t) => weedDetect(t.g7, t.g1s)).filter((p) => oceanAt(p[0], p[1]) === 'atl'); }   // the depth for a new view lands after the weed: check again
  return WEED?.pts || [];
}
// What the weed layer can say about the screen right now (never a silent blank)
// v308: the chart is on weed water (the Atlantic side; the Pacific side of Central America sits inside the weed box too)
const weedHere = () => { const c = map.getCenter(); return !!weedWin() && oceanAt(c.lat, c.lng) === 'atl'; };
function weedNote() {
  if (!weedHere()) return 'Weedlines cover the Atlantic, Gulf and Caribbean only (NOAA AOML sargassum).';
  if (map.getZoom() < WEED_MINZ) return 'Zoom in a little to see weed.';
  if (!WEED) return null;
  const vb = map.getBounds(), n = weedPts().filter((p) => vb.contains([p[0], p[1]])).length, l = PRODUCTS[S.prod].sst && !S.date ? likelyWeed().length : 0;
  if (!n && !l) return `No weed seen by satellite on screen this week (to ${WEED.date ? new Date(WEED.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'today'}), and no likely weedlines. Weed within 10 nm of land and over the banks is left off on purpose (the satellite misreads it there).`;
  return null;
}
function weedSideLoad(my) {
  const draw = () => { if (my === loading) chart.draw(); };
  const note = () => { if (my !== loading || !S.weedOnly) return; const t = weedNote(); if (t) status(t); };
  firstDraw.then(() => {
    if (map.getZoom() < WEED_MINZ || !weedHere()) { note(); return; }
    const wt = setTimeout(() => { if (my === loading && S.weedOnly && !weedCovers()) status('Loading weedlines from NOAA AOML…'); }, 600);
    const ws = setTimeout(() => { if (my === loading && S.weedOnly && !weedCovers()) status("NOAA AOML is slow with the weed data. Still trying. Tap here to try again.", true, () => { WEED_KEY = ''; weedSideLoad(loading); }); }, 15000);
    loadWeed().finally(() => { clearTimeout(wt); clearTimeout(ws); drawLegend(); if (/^(Loading weedlines|NOAA AOML is slow)/.test($('status').textContent)) status(''); }).then(() => { draw(); if (S.weedOnly) drawLegend(); setTimeout(note, 800); }, (e) => { console.warn('weed', e); if (my === loading && S.weedOnly) status("Weed data didn't load (NOAA AOML isn't answering). Tap here to try again.", true, () => { WEED_KEY = ''; weedSideLoad(loading); }); });
    if (PRODUCTS[S.prod].sst && !S.date && S.fc === 0) {    // the likely lines need currents on the temp layers too
      if (!covers(S.data.curb, 0.25, 999)) loadCurrents(1).then((c) => { if (!covers(S.data.curb, 0.25, 999)) S.data.curb = c; draw(); }).catch(() => {});
      if (Date.now() > hfCool && !covers(S.data.hf, 0.055, 320)) loadHF(false).then((h) => { S.data.hf = h; draw(); }).catch(() => { hfCool = Date.now() + 5 * 60e3; });
    }
  });
}
// temp-break segments the currents are pushing water onto (convergence across the break, per day)
function likelyWeed() {
  const B = S.geo.breaks, key = [B, S.data.curb, S.data.hf, S.data.hf1];
  if (LW.key && LW.key.every((x, i) => x === key[i])) return LW.segs;
  const out = [];
  for (const sg of B) {
    const la = (sg.a[0] + sg.b[0]) / 2, lo = (sg.a[1] + sg.b[1]) / 2, cl = Math.cos(la * Math.PI / 180);
    const dy = sg.b[0] - sg.a[0], dx = (sg.b[1] - sg.a[1]) * cl, L = Math.hypot(dx, dy); if (!L) continue;
    const ex = -dy / L, ey = dx / L;                                           // unit normal (east, north)
    if (oceanAt(la, lo) !== 'atl') continue;   // v308 (Tyler: "There's no weed in the pacific"): sargassum is an Atlantic, Gulf and Caribbean thing
    const zz = depthAt(la, lo); if (!(zz === zz && zz < -30 * FATHOM)) continue;   // break lines on shallow bank edges are bottom, not weed
    const c0 = curAt(la, lo, true); if (!c0) continue;
    const km = /HF/.test(c0[2]) ? 3 : 12, d = km / 111;
    const u1 = curAt(la - ey * d, lo - ex * d / cl), u2 = curAt(la + ey * d, lo + ex * d / cl); if (!u1 || !u2) continue;
    if ([[la - ey * d, lo - ex * d / cl], [la + ey * d, lo + ex * d / cl]].some(([y, x]) => { const z = depthAt(y, x); return !(z === z && z < -30 * FATHOM); })) continue;
    const conv = ((u1[0] * ex + u1[1] * ey) - (u2[0] * ex + u2[1] * ey)) / (2 * km * 1000) * 86400;
    if (conv > WEED_CONV) out.push(sg);
  }
  LW = { key, segs: out };
  return out;
}
function drawWeed(ctx, size, sstProd) {
  if (map.getZoom() < WEED_MINZ) return;
  if (sstProd && S.geo.breaks.length && !S.fc) {
    const segs = likelyWeed();
    if (segs.length) {
      ctx.save(); ctx.lineCap = 'butt';
      for (const [col, lw, dash] of [['rgba(30,20,0,.9)', 6, [9, 6]], ['#ffc83a', 3.2, [9, 6]]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash(dash); ctx.beginPath();
        for (const sg of segs) { const p0 = project(sg.a[0], sg.a[1]), p1 = project(sg.b[0], sg.b[1]); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); }
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  const pts = weedPts(); if (!pts.length) return;
  const st = WEED.win.stride * 0.015, a = project(WEED.win.s, WEED.win.w), c = project(WEED.win.s + st, WEED.win.w + st);
  const r = clamp(Math.abs(c[0] - a[0]) * 0.6, 3, 6);
  ctx.save();
  for (const age of [3, 2, 1, 0]) {
    ctx.beginPath();
    for (const [la, lo, f] of pts) {
      if (f !== age) continue;
      const [x, y] = project(la, lo); if (x < -10 || y < -10 || x > size.x + 10 || y > size.y + 10) continue;
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 7);
    }
    ctx.lineWidth = 2.2; ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.stroke();
    ctx.fillStyle = WEED_COL[age]; ctx.fill();
  }
  ctx.restore();
}
function weedNear(lat, lon) {
  const pts = weedPts(); if (!pts.length) return null;
  const cl = Math.cos(lat * Math.PI / 180); let best = null, bd = 1e9;
  for (const p of pts) { const d = Math.hypot((p[0] - lat) * 60, (p[1] - lon) * 60 * cl); if (d < bd) { bd = d; best = p; } }
  if (bd > 3) return null;
  return { fresh: best[2] === 0, age: best[2], txt: `Seen by satellite ${weedDay(best[2])}, ${bd < 0.8 ? 'right here' : `${bd.toFixed(1)} nm away`}` };
}
map.on('moveend', () => { if (S.ov.weed && !weedCovers()) loadWeed().then(() => chart.draw(), () => {}); });

// ---------- Current shear: how fast the current changes across a mile (rips and current edges) ----------
function buildShear() {
  const b = map.getBounds().pad(0.2), fine = S.data.hf1 && map.getZoom() >= 9 ? 0.006 : S.data.hf ? 0.02 : 0.05;
  const step = Math.max((b.getNorth() - b.getSouth()) / 200, fine);
  const ny = Math.max(3, Math.round((b.getNorth() - b.getSouth()) / step)), nx = Math.max(3, Math.round((b.getEast() - b.getWest()) / step));
  const U = new Float32Array(nx * ny).fill(NaN), V = new Float32Array(nx * ny).fill(NaN), src = new Array(nx * ny);
  const lat0 = b.getSouth(), lon0 = b.getWest();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const la = lat0 + j * step, lo = lon0 + i * step, z = sample(S.data.bathy, la, lo); if (z === z && z > 0) continue;
    const c = curAt(la, lo, true); if (!c) continue;
    const k = j * nx + i; U[k] = c[0] * 1.94384; V[k] = c[1] * 1.94384; src[k] = c[2];
  }
  // difference across each source's own grid spacing (finer than that is just interpolation, and shows up as a plaid)
  const nat = (l) => (/HF radar 1/.test(l) ? 0.009 : /HF radar/.test(l) ? 0.055 : S.data.curb?.model ? 0.083 : 0.25);
  const raw = new Float32Array(nx * ny).fill(NaN);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k0 = j * nx + i; if (U[k0] !== U[k0]) continue;
    const m = Math.max(1, Math.round(nat(src[k0]) / step));
    if (i < m || j < m || i >= nx - m || j >= ny - m) continue;
    const nb = [k0 - m, k0 + m, k0 - m * nx, k0 + m * nx];
    if (nb.some((x) => U[x] !== U[x] || src[x] !== src[k0])) continue;          // no seams where radar hands off to satellite
    const dxn = 2 * m * step * 60 * Math.cos((lat0 + j * step) * Math.PI / 180), dyn = 2 * m * step * 60;
    const ux = (U[nb[1]] - U[nb[0]]) / dxn, uy = (U[nb[3]] - U[nb[2]]) / dyn, vx = (V[nb[1]] - V[nb[0]]) / dxn, vy = (V[nb[3]] - V[nb[2]]) / dyn;
    raw[k0] = Math.sqrt(ux * ux + uy * uy + vx * vx + vy * vy);
  }
  let v = raw;
  for (let pass = 0; pass < 2; pass++) {                                         // light smoothing
    const o = new Float32Array(nx * ny).fill(NaN);
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i; if (v[k] !== v[k]) continue;
      let sum = 0, n = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const x = v[k + dj * nx + di]; if (x === x) { sum += x; n++; } }
      o[k] = sum / n;
    }
    v = o;
  }
  S.data.shear = { nx, ny, lat0, lon0, dlat: step, dlon: step, v, date: S.data.hf?.time?.slice(0, 10) || S.data.curb?.date, time: S.data.hf?.time };
}

// ---------- Wrecks, fish havens, obstructions (NOAA ENC, shipped with the app) ----------
let WRECKS = null;
// Side data (wrecks, places, spots, tide stations, buoys: ~600 KB) waits until the first chart is on screen (or 2.5 s),
// so on a phone connection it doesn't compete with the chart the user is waiting for
let firstDrawDone = null; const firstDraw = new Promise((r) => { firstDrawDone = r; setTimeout(r, 2500); });
firstDraw.then(() => fetch('data/wrecks.json')).then((r) => r.json()).then((d) => { WRECKS = d.rows; chart?.draw(); }).catch(() => {});
function drawWrecks(ctx, size, z) {
  if (!WRECKS || z < (size.x <= 640 ? 9 : 8)) return;
  const b = map.getBounds().pad(0.05), occ = new Set();
  ctx.save(); ctx.lineWidth = 1.4;
  for (const [la, lo, t] of WRECKS) {
    if (la < b.getSouth() || la > b.getNorth() || lo < b.getWest() || lo > b.getEast()) continue;
    if ((t === 'O' && z < 9.5) || (t === 'W' && z < 8.5)) continue;
    const [x, y] = project(la, lo);
    if (z < 10.5) { const k = `${Math.floor(x / 16)},${Math.floor(y / 16)}`; if (occ.has(k)) continue; occ.add(k); }   // thin the carpet until you zoom in
    if (t === 'W') {      // chart-style wreck: hull line with three masts
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3.6; wreckGlyph(ctx, x, y); ctx.strokeStyle = '#ff9f43'; ctx.lineWidth = 1.6; wreckGlyph(ctx, x, y);
    } else if (t === 'F') {   // fish haven / artificial reef
      ctx.fillStyle = '#39d98a'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.rect(x - 4.5, y - 4.5, 9, 9); ctx.fill(); ctx.stroke();
    } else {
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.stroke();
      ctx.strokeStyle = '#e6e6e6'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.stroke();
    }
  }
  ctx.restore();
}
function wreckGlyph(ctx, x, y) {
  ctx.beginPath(); ctx.moveTo(x - 7, y); ctx.lineTo(x + 7, y);
  for (const dx of [-3.5, 0, 3.5]) { ctx.moveTo(x + dx, y - 4); ctx.lineTo(x + dx, y + 4); }
  ctx.stroke();
}
function wrecksNear(lat, lon, nm = 0.75) {
  if (!WRECKS) return [];
  const out = [];
  for (const r of WRECKS) {
    if (Math.abs(r[0] - lat) > 0.02 || Math.abs(r[1] - lon) > 0.025) continue;
    const d = rangeBearing([lat, lon], [r[0], r[1]])[0]; if (d <= nm) out.push([d, r]);
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, 4);
}

// ---------- Place names (NOAA chart names in US waters, OpenStreetMap elsewhere; shipped with the app) ----------
let PLACES = null;
firstDraw.then(() => fetch('data/places.json')).then((r) => r.json()).then((d) => { PLACES = d.rows; chart?.draw(); }).catch(() => {});
// minimum zoom by kind + rank (rank 1 = major: canyons/banks/seamounts, cities)
const PLACE_Z = { sea: [6.5, 8.5], land: [8, 9], island: [7.5, 9.5], town: [7, 8.5, 10] };
const PLACE_STYLE = {
  sea: { font: 'italic 600 11.5px Georgia, "Times New Roman", serif', fg: '#bfe6ff', bg: 'rgba(3,18,34,.85)' },
  land: { font: 'italic 600 11px Georgia, "Times New Roman", serif', fg: '#f1f1e6', bg: 'rgba(0,0,0,.75)' },
  island: { font: '700 11px system-ui, sans-serif', fg: '#ffffff', bg: 'rgba(0,0,0,.75)' },
  town: { font: '500 10.5px system-ui, sans-serif', fg: '#e9e4d6', bg: 'rgba(0,0,0,.7)' },
};
function drawPlaces(ctx, size, z, boxes) {
  if (!PLACES) return;
  const b = map.getBounds().pad(0.02), seen = new Set();
  // sea features first (what matters offshore), then islands, capes, towns
  const order = ['sea', 'island', 'land', 'town'];
  ctx.save(); ctx.textBaseline = 'middle';
  let drawn = 0;
  for (const kind of order) {
    const st = PLACE_STYLE[kind]; ctx.font = st.font;
    for (const [la, lo, name, k, rank] of PLACES) {
      if (k !== kind || drawn > 160) continue;
      const minZ = PLACE_Z[k][Math.min(rank, PLACE_Z[k].length) - 1]; if (z < minZ) continue;
      if (la < b.getSouth() || la > b.getNorth() || lo < b.getWest() || lo > b.getEast()) continue;
      if (seen.has(name) || (k === 'sea' && SPOT_SAID.has(name))) continue;                      // big features have several chart labels; show one
      const [x, y] = project(la, lo), w = ctx.measureText(name).width;
      const dx = kind === 'town' ? 6 : -w / 2, at = (d) => [x + dx - 3, y + d - 8, x + dx + w + 3, y + d + 8];
      const hit = (bx, o) => !(bx[2] < o[0] || bx[0] > o[2] || bx[3] < o[1] || bx[1] > o[3]);
      const off = (bx) => bx[0] < 60 || bx[1] < 74 || bx[2] > size.x - 50 || bx[3] > size.y - 100 || boxes.some((o) => hit(bx, o));
      // v244: a pick's pin on a ground's name: slide the name just clear of it, above or below
      const tries = kind === 'sea' && boxes.some((o) => o.pin && hit(at(0), o)) ? [0, -10, 10, -16, 16, -22, 22] : [0], dy = tries.find((d) => !off(at(d))); if (dy == null) continue;
      const bx = at(dy), y2 = y + dy;
      boxes.push(bx); seen.add(name); drawn++;
      if (kind === 'town') { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 7); ctx.fillStyle = st.fg; ctx.fill(); }
      ctx.textAlign = 'left'; ctx.lineWidth = 3; ctx.strokeStyle = st.bg; ctx.strokeText(name, x + dx, y2); ctx.fillStyle = st.fg; ctx.fillText(name, x + dx, y2);
    }
  }
  ctx.restore(); ctx.textAlign = 'center';
}

// ---------- Named fishing spots: fishermen's names (vetted, sourced) + official state artificial reefs ----------
let SPOTS = null;
firstDraw.then(() => fetch('data/spots.json')).then((r) => r.json()).then((d) => { SPOTS = d.rows; chart?.draw(); }).catch(() => {});
const SPOT_SAID = new Set();      // v233: named spots labelled this time round, so the sea label of the same ground isn't written twice
const INSHORE_KINDS = new Set(['pier', 'jetty', 'rock', 'shoal/bar', 'inshore']);
const spotPass = (r) => (r[3] === 'reef' ? 'reef' : INSHORE_KINDS.has(r[3]) ? 'inshore' : 'named');
const isNamedSpot = (r) => spotPass(r) === 'named';   // lumps, holes, canyons, towers, grounds vs. reefs and inshore marks
function drawSpots(ctx, size, z, boxes) {
  if (!SPOTS || z < 7) return;
  const b = map.getBounds().pad(0.02);
  ctx.save(); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  let n = 0;
  // labels: a few at a time zoomed out, more as you zoom in (hundreds of names made the Mid-Atlantic unreadable)
  // v205: a phone shows about a third as much chart, so about a third as many names; fewer still under the picks
  const phone = size.x <= 640, cap = Math.round((z < 8.5 ? 35 : z < 9.5 ? 70 : z < 10.5 ? 140 : 260) * (phone ? (z < 9.5 ? (S.prod === 'fish' ? 0.15 : 0.35) : 0.5) : 1));
  // markers whose name doesn't fit: below zoom 12 they gather into one numbered marker per ~44 px instead of a carpet
  const CL = new Map(), clusterZ = z < 12;
  // fishermen's named spots first (bigger, orange), then reefs (green, only when zoomed in)
  for (const pass of ['named', 'reef', 'inshore']) {
    if (pass === 'reef' && z < 9) continue;
    if (pass === 'inshore' && z < 10) continue;
    if (pass === 'named' && z < 7.5) continue;
    ctx.font = pass === 'named' ? 'italic 700 11.5px system-ui, sans-serif' : '600 10.5px system-ui, sans-serif';
    for (const r of SPOTS) {
      const [la, lo, name] = r, named = pass === 'named';
      if (spotPass(r) !== pass) continue;
      if (la < b.getSouth() || la > b.getNorth() || lo < b.getWest() || lo > b.getEast()) continue;
      const [x, y] = project(la, lo);
      // zoomed out, a spot shows only where its name fits (no piles of unlabeled diamonds); zoomed in, every spot shows
      const w = ctx.measureText(name).width, bx = [x + 8, y - 8, x + 12 + w, y + 8];
      const fits = n < cap && !(bx[0] < 60 || bx[1] < 74 || bx[2] > size.x - 50 || bx[3] > size.y - 100) && !boxes.some((o) => !(bx[2] < o[0] || bx[0] > o[2] || bx[3] < o[1] || bx[1] > o[3]));
      if (!fits && (z < 9 || (pass === 'inshore' && z < 11))) continue;
      if (!fits && clusterZ) { const k = `${Math.floor(x / 44)},${Math.floor(y / 44)}`, c = CL.get(k); if (c) { c.n++; c.x += x; c.y += y; } else CL.set(k, { n: 1, x, y, r, pass }); continue; }
      if (pass === 'inshore') { ctx.fillStyle = '#5fd3ff'; ctx.fillRect(x - 3.5, y - 3.5, 7, 7); ctx.lineWidth = 1.2; ctx.strokeStyle = '#000'; ctx.strokeRect(x - 3.5, y - 3.5, 7, 7); }
      else if (named) { ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.fillStyle = '#ffb347'; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = '#000'; ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(x, y, 3.6, 0, 7); ctx.fillStyle = '#2ecc71'; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = '#000'; ctx.stroke(); }
      if (!fits) continue;
      boxes.push(bx); n++; if (named) SPOT_SAID.add(name.replace(/ \(.*/, ''));
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(name, x + 9, y);
      ctx.fillStyle = named ? '#ffd28a' : pass === 'inshore' ? '#bfeeff' : '#b8f5cf'; ctx.fillText(name, x + 9, y);
    }
  }
  // the gathered markers: a lone one draws as itself, a group as a green disc with the count (zoom in to split it)
  ctx.textAlign = 'center'; ctx.font = '800 10px system-ui, sans-serif';
  for (const c of CL.values()) {
    const x = c.x / c.n, y = c.y / c.n;
    if (c.n === 1) {
      if (c.pass === 'named') { ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.fillStyle = '#ffb347'; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = '#000'; ctx.stroke(); }
      else if (c.pass === 'inshore') { ctx.fillStyle = '#5fd3ff'; ctx.fillRect(x - 3.5, y - 3.5, 7, 7); ctx.lineWidth = 1.2; ctx.strokeStyle = '#000'; ctx.strokeRect(x - 3.5, y - 3.5, 7, 7); }
      else { ctx.beginPath(); ctx.arc(x, y, 3.6, 0, 7); ctx.fillStyle = '#2ecc71'; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = '#000'; ctx.stroke(); }
      continue;
    }
    const r = c.n < 10 ? 8 : c.n < 100 ? 10 : 12;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = 'rgba(46,204,113,.85)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
    ctx.fillStyle = '#04210f'; ctx.fillText(String(c.n), x, y + 0.5);
  }
  ctx.restore(); ctx.textAlign = 'center';
}
function spotsNear(lat, lon, nm = 1.5) {
  if (!SPOTS) return [];
  const out = [];
  for (const r of SPOTS) {
    if (Math.abs(r[0] - lat) > 0.03 || Math.abs(r[1] - lon) > 0.035) continue;
    const d = rangeBearing([lat, lon], [r[0], r[1]]); if (d[0] <= nm) out.push([d[0], d[1], r]);
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, 3);
}

// ---------- v257: Gulf oil and gas platforms (data/rigs.json, built by build_rigs.py from the government's monthly list) ----------
// [lat, lon, name or '', depth in meters, area and block], deepest first. They used to be unnamed dots, off until you found the checkbox.
let RIGS = null, RIGLBL = [];
// v275: the Florida sword features come with the chart when home is in their box, then the picks are redone if swords are up
firstDraw.then(() => { const h = homeLL(); return Promise.all([h && inSwf(h[0], h[1]) ? loadSwf() : null, h && inBoxLL(BTF_BOX, h[0], h[1]) ? loadBtf() : null]); }).then(() => {
  if (S.prod === 'fish' && S.data.sst && ((SWF.hash && S.species === 'swordD') || (BTF.hash && (S.mix === 'bot' || onBottom(S.species))))) { try { buildFish(); } catch (e) { console.warn('relief', e); } }
}).catch(() => {});
const rigsReady = firstDraw.then(() => fetch('data/rigs.json?v=301')).then((r) => r.json()).then((d) => { RIGS = d.rows; if (S.prod === 'fish' && SPECIES[S.species]?.rig && S.data.sst && rigsInRun()) { try { buildFish(); } catch (e) { console.warn('rigs', e); } } chart?.draw(); }).catch(() => {});
const RIG_DEEP = 300;                                          // meters: the shallowest rig in the yellowfin tagging study stood in 304
const rigName = (r) => (r[2] ? tx('{n} rig', { n: r[2] }) : tx('{n} platform', { n: r[4] }));
const rigsInRun = () => { const p = PORTS.find((x) => x[0] === S.home), d = (S.maxRun || 60) / 60 + 0.2; return !!p && (RIGS || []).some((r) => r[3] >= RIG_DEEP && Math.abs(r[0] - p[1]) < d && Math.abs(r[1] - p[2]) < d * 1.2); };
function rigGlyph(ctx, x, y, k) {                              // a derrick: two legs, a cross brace and the deck
  ctx.beginPath(); ctx.moveTo(x - 4 * k, y + 5 * k); ctx.lineTo(x, y - 6 * k); ctx.lineTo(x + 4 * k, y + 5 * k); ctx.moveTo(x - 5.5 * k, y + 5 * k); ctx.lineTo(x + 5.5 * k, y + 5 * k); ctx.moveTo(x - 2.3 * k, y + 0.5 * k); ctx.lineTo(x + 2.3 * k, y + 0.5 * k); ctx.stroke();
}
function drawRigs(ctx, size, z) {
  RIGLBL = []; if (!RIGS || z < 6) return;
  const b = map.getBounds().pad(0.03), occ = new Set(), gap = z < 8 ? 16 : 12;
  ctx.save(); ctx.lineCap = ctx.lineJoin = 'round';
  for (const r of RIGS) {
    const deep = r[3] >= RIG_DEEP; if (!deep && z < 8) break;    // deepest first, so the rest are shallow
    if (r[0] < b.getSouth() || r[0] > b.getNorth() || r[1] < b.getWest() || r[1] > b.getEast()) continue;
    const [x, y] = project(r[0], r[1]);
    if (z < 10.5) { const k = `${Math.floor(x / gap)},${Math.floor(y / gap)}`; if (occ.has(k)) continue; occ.add(k); }   // hundreds on the shelf: thin them until you zoom in
    const k = deep ? (z < 7.5 ? 0.85 : 1.15) : z < 9.5 ? 0.55 : 0.8;
    ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.lineWidth = deep ? 4.4 : 3.2; rigGlyph(ctx, x, y, k); ctx.strokeStyle = deep ? '#fff' : '#e3d9c6'; ctx.lineWidth = deep ? 1.9 : 1.3; rigGlyph(ctx, x, y, k);
    if (r[2] ? (deep ? z >= 7 : z >= 9.5) : z >= 10.5) RIGLBL.push([x, y, r[2] || r[4], k]);
  }
  ctx.restore();
}
function drawRigNames(ctx, size, boxes) {
  ctx.save(); ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = '700 11px system-ui, sans-serif';
  for (const [x, y, name, k] of RIGLBL) {
    const w = ctx.measureText(name).width;
    for (const [x0, y0] of [[x + 8 * k, y], [x - 9 * k - w, y], [x - w / 2, y - 14 * k], [x - w / 2, y + 14 * k]]) {   // right, left, above, below: the first that's clear
      const bx = [x0 - 2, y0 - 7, x0 + w + 2, y0 + 7];
      if (bx[0] < 60 || bx[1] < 74 || bx[2] > size.x - 50 || bx[3] > size.y - 100 || boxes.some((o) => !(bx[2] < o[0] || bx[0] > o[2] || bx[3] < o[1] || bx[1] > o[3]))) continue;
      boxes.push(bx); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(name, x0, y0); ctx.fillStyle = '#fff'; ctx.fillText(name, x0, y0); break;
    }
  }
  ctx.restore(); ctx.textAlign = 'center';
}
// the rigs by a tap: within 1.5 nm, or under your finger when zoomed out
function rigsNear(lat, lon) {
  if (!RIGS || !S.ov.rigs) return [];
  const a = map.latLngToContainerPoint([lat, lon]), px = 14, nm = Math.max(1.5, map.containerPointToLatLng([a.x, a.y]).distanceTo(map.containerPointToLatLng([a.x + px, a.y])) / 1852), out = [];
  for (const r of RIGS) { if (Math.abs(r[0] - lat) > nm / 55 || Math.abs(r[1] - lon) > nm / 48 || (r[3] < RIG_DEEP && map.getZoom() < 8)) continue; const d = rangeBearing([lat, lon], [r[0], r[1]]); if (d[0] <= nm) out.push([d[0], d[1], r]); }
  return out.sort((p, q) => p[0] - q[0]).slice(0, 2);
}

// ---------- Live NDBC buoys ----------
let buoyLayer = null, BUOYS = [];
async function loadBuoys() {
  try {
    const txt = await (await fetch('/erddap/ndbc/data/latest_obs/latest_obs.txt')).text();
    const rows = txt.split('\n').filter((l) => l && l[0] !== '#').map((l) => l.trim().split(/\s+/));
    const n = (x) => (x === 'MM' || x === undefined ? null : +x);
    BUOYS = rows.map((c) => ({
      id: c[0], lat: +c[1], lon: +c[2], t: `${c[3]}-${c[4]}-${c[5]}T${c[6]}:${c[7]}:00Z`, wdir: n(c[8]), wspd: n(c[9]), gst: n(c[10]),
      wvht: n(c[11]), dpd: n(c[12]), mwd: n(c[14]), pres: n(c[15]), atmp: n(c[17]), wtmp: n(c[18]),
    })).filter((b) => b.lat > WORLD.s && b.lat < WORLD.n && b.lon > WORLD.w && b.lon < WORLD.e);
    drawBuoys();
  } catch (e) { console.warn('buoys', e); }
}
function buoyHtml(b) {
  const kt = (ms) => (ms == null ? '–' : `${Math.round(ms * 1.94384)} kt`), ft = (m) => (m == null ? '–' : `${(m * 3.28084).toFixed(1)} ft`);
  const age = Math.round((Date.now() - new Date(b.t)) / 60000);
  return `<div class="pp"><div class="coord">NDBC ${b.id} <a href="https://www.ndbc.noaa.gov/station_page.php?station=${b.id}" target="_blank" rel="noopener">station page</a></div><table>
    <tr><td>Water temp</td><td>${b.wtmp == null ? '–' : C2F(b.wtmp).toFixed(1) + '°F'}</td></tr>
    <tr><td>Wind</td><td>${b.wdir == null ? '' : Math.round(b.wdir) + '° '}${kt(b.wspd)} g ${kt(b.gst)}</td></tr>
    <tr><td>Waves</td><td>${ft(b.wvht)}${b.dpd ? ` @ ${b.dpd} s` : ''}${b.mwd != null ? ` from ${Math.round(b.mwd)}°` : ''}</td></tr>
    <tr><td>Air / pressure</td><td>${b.atmp == null ? '–' : C2F(b.atmp).toFixed(0) + '°F'} / ${b.pres ?? '–'} hPa</td></tr>
    <tr><td>Updated</td><td>${age < 120 ? `${age} min ago` : `${Math.round(age / 60)} h ago`}</td></tr></table></div>`;
}
function drawBuoys() {
  if (buoyLayer) { map.removeLayer(buoyLayer); buoyLayer = null; }
  if (!S.ov.buoys || !BUOYS.length) return;
  // v151: the tap target was the 10 px diamond, so taps landed on the water; it's a 32 px square now, above the spots
  // offshore NDBC buoys (5-digit ids) always; shore stations (C-MAN, NOS) only when zoomed in
  const z = map.getZoom(), list = BUOYS.filter((b) => /^\d{5}$/.test(b.id) || z >= 9);
  buoyLayer = L.layerGroup(list.map((b) => {
    const label = b.wtmp != null ? `${Math.round(C2F(b.wtmp))}°` : b.wvht != null ? `${(b.wvht * 3.28084).toFixed(0)}'` : '';
    return L.marker([b.lat, b.lon], { icon: L.divIcon({ className: '', html: `<div class="buoy"><i></i>${label ? `<span>${label}</span>` : ''}</div>`, iconSize: [32, 32], iconAnchor: [16, 16] }), zIndexOffset: 500, keyboard: false, title: `Buoy ${b.id}` })
      .bindPopup(() => buoyHtml(b), POP_OPTS(300));
  })).addTo(map);
}
firstDraw.then(loadBuoys); setInterval(loadBuoys, 10 * 60 * 1000);
let lastBuoyZoomBand = null;
map.on('moveend', () => { const z = map.getZoom() >= 11; if ((dataLayer || reliefLayer) && (z ? !RCLIP || !RCLIP.contains(map.getBounds()) : !!RCLIP)) { renderRaster(); renderRelief(); } });
map.on('zoomend', () => { const band = map.getZoom() >= 9; if (band !== lastBuoyZoomBand) { lastBuoyZoomBand = band; drawBuoys(); } });

// ---------- Raster ----------
// v151: zoomed far in, the picture covering the whole data window grew to ~90,000 px across at zoom 16, past what the
// browser will draw, and the chart went blank grey. From zoom 11 in, draw only the view plus a margin, and redraw
// when the map moves out of it (moveend below).
let RCLIP = null;
function rasterize(g, pixel) {   // pixel(lat, lon, out[4]) -> sets rgba; returns {url, bounds}
  let s = g.lat0 - g.dlat / 2, n = g.lat0 + (g.ny - 0.5) * g.dlat, w = g.lon0 - g.dlon / 2, e = g.lon0 + (g.nx - 0.5) * g.dlon, cols = g.nx;
  { const sh = Math.round((VIEW_LNG - (w + e) / 2) / 360) * 360; w += sh; e += sh; }   // v188: the copy of the world on screen
  RCLIP = null;
  if (map.getZoom() >= 11) {
    const b = map.getBounds().pad(0.6), cs = Math.max(s, b.getSouth()), cn = Math.min(n, b.getNorth()), cw = Math.max(w, b.getWest()), ce = Math.min(e, b.getEast());
    if (cs < cn && cw < ce) { cols = Math.max(2, g.nx * (ce - cw) / (e - w)); s = cs; n = cn; w = cw; e = ce; RCLIP = L.latLngBounds([[s, w], [n, e]]); }
  }
  // draw at about the data's own resolution; the browser's GPU scaling does the smoothing
  const W = clamp(Math.round(cols * 1.25), 360, 1100), y0 = merc(s), y1 = merc(n);
  const H = clamp(Math.round(W * (y1 - y0) / ((e - w) * Math.PI / 180)), 50, 2400);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), d = img.data, px = [0, 0, 0, 0];
  for (let py = 0; py < H; py++) {
    const lat = imerc(y1 - (py + 0.5) / H * (y1 - y0));
    for (let qx = 0; qx < W; qx++) {
      px[3] = 0; pixel(lat, w + (qx + 0.5) / W * (e - w), px);
      const o = (py * W + qx) * 4; d[o] = px[0]; d[o + 1] = px[1]; d[o + 2] = px[2]; d[o + 3] = px[3];
    }
  }
  ctx.putImageData(img, 0, 0);
  return { url: cv.toDataURL('image/png'), bounds: [[s, w], [n, e]], cv };
}

function renderRaster() {
  const p = PRODUCTS[S.prod], g = PG();
  if (!g) { if (dataLayer) { map.removeLayer(dataLayer); dataLayer = null; } return; }
  let r;
  if (S.prod === 'bottom') {
    const lt = LUTS.bottom, rng = S.range.bottom || [0, 2500];
    r = rasterize(g, (lat, lon, o) => {
      const z = sample(g, lat, lon); if (z !== z) return;
      const sh = sample(S.data.shade, lat, lon), f = sh === sh ? 0.28 + 0.9 * sh : 1;
      if (z >= 0) { o[0] = 160 * f; o[1] = 150 * f; o[2] = 125 * f; o[3] = 255; return; }
      const t = clamp(Math.sqrt(clamp(-z / FATHOM / rng[1], 0, 1)), 0, 1), i = Math.round(t * 255) * 3;
      o[0] = Math.min(255, lt[i] * f); o[1] = Math.min(255, lt[i + 1] * f); o[2] = Math.min(255, lt[i + 2] * f); o[3] = 255;
    });
  } else if (S.prod === 'ana' && S.range.ana) {
    { const T0 = performance.now(); r = anaRaster(g); ANA_RASTER = r; (window.__perf ||= {}).raster = performance.now() - T0; }
  } else {
    const lt = LUTS[S.prod], rng = S.range[S.prod];
    if (!rng) { if (dataLayer) { map.removeLayer(dataLayer); dataLayer = null; } return; }
    r = rasterize(g, (lat, lon, o) => {
      const v = sample(g, lat, lon); if (v !== v) return;
      const i = Math.round(clamp(tOf(p, v, rng), 0, 1) * 255) * 3;
      o[0] = lt[i]; o[1] = lt[i + 1]; o[2] = lt[i + 2]; o[3] = 255;
    });
  }
  if (dataLayer) { dataLayer.setUrl(r.url); dataLayer.setBounds(L.latLngBounds(r.bounds)); }
  else dataLayer = L.imageOverlay(r.url, r.bounds, { pane: 'data', className: 'smooth' }).addTo(map);
  // Weedlines view: the temp chart goes gray and dim so the yellow weed stands out
  dataLayer.setOpacity(S.weedOnly ? 0.6 : 1); const de = dataLayer.getElement(); if (de) de.style.filter = S.weedOnly ? 'grayscale(1) brightness(.55)' : '';
}

function renderRelief() {
  queueSonar();
  const want = S.ov.relief && S.prod !== 'bottom' && S.data.shade && !SON.layer;
  if (!want) { if (reliefLayer) { map.removeLayer(reliefLayer); reliefLayer = null; } return; }
  const g = S.data.shade, dg = PG();
  const r = rasterize(g, (lat, lon, o) => {
    if (!dg || sample(dg, lat, lon) !== sample(dg, lat, lon)) return;   // only shade where the chart has data
    const sh = sample(g, lat, lon); if (sh !== sh) return;
    const v = Math.round(clamp(110 + 160 * sh, 0, 255)); o[0] = o[1] = o[2] = v; o[3] = 255;
  });
  if (reliefLayer) { reliefLayer.setUrl(r.url); reliefLayer.setBounds(L.latLngBounds(r.bounds)); }
  else reliefLayer = L.imageOverlay(r.url, r.bounds, { pane: 'relief', className: 'smooth', opacity: 0.75 }).addTo(map);
}

// ---------- v267: sonar bottom shading on the flat chart (Tyler: "C-MAP level 3D bottom mapping") ----------
// Zoomed in to 11 or more, with Bottom relief shading on (any chart) or on the Bottom chart: the 3-D view's own sources (NOAA
// BlueTopo survey depth, 2-16 m; NOAA sonar surveys and multibeam; GMRT ship sonar) shade ledges, wrecks and canyon walls.
// Drawn over the view in the relief pane (multiply), so the chart's own colors stay. Fills in a few seconds after the chart.
const SON = { tok: 0, t: null, layer: null, box: null, ac: null };
function queueSonar() { clearTimeout(SON.t); SON.t = setTimeout(loadSonar, 700); }
function dropSonar() { SON.tok++; SON.ac?.abort(); SON.ac = null; if (SON.layer) { map.removeLayer(SON.layer); SON.layer = null; SON.box = null; renderRelief(); } }
async function loadSonar() {
  if (map.getZoom() < 11 || !(S.ov.relief || S.prod === 'bottom')) { if (SON.layer || SON.ac) dropSonar(); return; }
  const b = map.getBounds(), c = b.getCenter(), cl = Math.cos(c.lat * Math.PI / 180);
  const nm = clamp(Math.max(b.getNorth() - b.getSouth(), (b.getEast() - b.getWest()) * cl) * 60 * 1.1, 2, 45);
  const X = SON.box; if (X && b.getSouth() >= X.s && b.getNorth() <= X.n && b.getWest() >= X.w && b.getEast() <= X.e && nm > X.nm * 0.45) return;   // already covered, close to the same detail
  const my = ++SON.tok; SON.ac?.abort(); const ac = SON.ac = new AbortController();
  try {
    const B3 = await load3D(); if (my !== SON.tok || !B3?.depthBox) return;
    const N = innerWidth <= 700 ? 384 : 512, g = await B3.depthBox(c.lat, c.lng, nm, N, ac.signal); if (my !== SON.tok || !g) return;
    const img = new ImageData(N, N), dx = g.dLon * 111320 * cl, dy = g.dLat * 111320, ex = 3, Lx = -0.5, Ly = 0.5, Lz = 0.707;   // light from the northwest
    let water = 0;
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const k = j * N + i, z = g.z[k]; if (!(z < -0.5)) continue; water++;
      const gx = ex * (g.z[k + 1] - g.z[k - 1]) / (2 * dx), gy = ex * (g.z[k + N] - g.z[k - N]) / (2 * dy); if (gx !== gx || gy !== gy) continue;
      const sh = (-gx * Lx - gy * Ly + Lz) / Math.hypot(gx, gy, 1), v = Math.round(255 * clamp(1 - 1.4 * (Lz - sh), 0.32, 1));   // flat water stays clear; slopes away from the light darken
      const o = (N - 1 - j) * N * 4 + i * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = v; img.data[o + 3] = 255;
    }
    if (!water) { dropSonar(); return; }
    const cv = document.createElement('canvas'); cv.width = cv.height = N; cv.getContext('2d').putImageData(img, 0, 0);
    const n = g.s + g.dLat * (N - 1), e = g.w + g.dLon * (N - 1), bb = [[g.s - g.dLat / 2, g.w - g.dLon / 2], [n + g.dLat / 2, e + g.dLon / 2]], url = cv.toDataURL();
    if (SON.layer) { SON.layer.setUrl(url); SON.layer.setBounds(L.latLngBounds(bb)); } else SON.layer = L.imageOverlay(url, bb, { pane: 'relief', className: 'smooth', opacity: 0.85, interactive: false }).addTo(map);
    SON.box = { s: g.s, n, w: g.w, e, nm, kind: g.kind, sonar: g.sonar }; SON.ac = null; renderRelief();
  } catch (x) { if (x?.name !== 'AbortError') console.warn('sonar shading', x); }
}
map.on('moveend', queueSonar);
// v240: the region can be partly clear while the water on screen is all cloud: that drew an empty chart and said "rest filled
// from the last 24 h". Say it's clouds, and one tap goes to the cloud-free daily map.
function cloudNote() {
  const g = S.data.goes; if (S.prod !== 'goes' || !g?.v || S.fc > 0) return false;
  const b = map.getBounds(); let w = 0, v = 0;
  for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
    const la = b.getSouth() + (b.getNorth() - b.getSouth()) * i / 16, lo = b.getWest() + (b.getEast() - b.getWest()) * j / 16;
    if (!(depthAt(la, lo) < -3)) continue; w++; const x = sample(g, la, lo); if (x === x) v++;
  }
  if (w < 12 || v / w > 0.04) return false;
  if ((ST.quiet[CLOUD_MSG] || 0) > Date.now()) { if (/^Loading/.test($('status').textContent)) status(''); return cloudNote.on = true; }      // just said it
  status(CLOUD_MSG, true, () => document.querySelector('.prod[data-prod="sst"]')?.click()); return cloudNote.on = true;
}
const CLOUD_MSG = 'Clouds have covered this water for the last 24 hours, so no hourly temps. Tap here for the cloud-free daily map.';
{ let t = null; map.on('moveend', () => { clearTimeout(t); t = setTimeout(() => { const was = cloudNote.on; cloudNote.on = cloudNote(); if (was && !cloudNote.on && $('status').textContent === CLOUD_MSG) status(''); }, 600); }); }
function viewValues(g, pad) {
  const b = pad ? map.getBounds().pad(pad) : map.getBounds(), out = [];
  for (let j = 0; j < g.ny; j++) {
    const la = g.lat0 + j * g.dlat; if (la < b.getSouth() || la > b.getNorth()) continue;
    for (let i = 0; i < g.nx; i++) {
      const lo = g.lon0 + i * g.dlon; if (lo < b.getWest() || lo > b.getEast()) continue;
      const v = g.v[j * g.nx + i]; if (v === v) out.push(v);
    }
  }
  return out.sort((a, b2) => a - b2);
}

// Domain = what's on screen (the slider's full travel); range = what the colors stretch across
function autoRange(force) {
  const p = PRODUCTS[S.prod], g = PG(); if (!g) return;
  { const z = map.getSize(); if (!z.x || !z.y) return; }   // v221: a minimized or hidden window has no view to take a range from: keep the last one
  S.domainProd = S.prod;   // v153: S.domain is shared by every layer; remember whose it is (see drawLegend)
  if (S.prod === 'wx') { S.domain = S.wxMode === 'waves' ? [0, 15] : [0, 40]; if (S.auto || force || !S.range.wx) S.range.wx = S.wxMode === 'waves' ? [0, 10] : [0, 30]; return; }
  if (S.prod === 'bottom') {
    const vals = viewValues(g).filter((z) => z < 0).map((z) => -z / FATHOM).sort((a, b) => a - b);
    const hi = vals.length ? Math.max(50, vals[Math.floor(vals.length * 0.98)]) : 2500;
    S.domain = [0, hi]; S.range.bottom = [0, hi]; return;
  }
  // v151: zoomed far in (zoom 14+), fewer than 10 data cells fall on screen; the range used to be dropped and the chart
  // drew nothing (blank grey). Take the colors from the water around the view instead.
  let vals = viewValues(g); for (const pad of [3, 15, 60]) { if (vals.length >= 10) break; vals = viewValues(g, pad); }
  if (vals.length < 10) { delete S.range[S.prod]; S.domain = null; return; }
  let dlo = vals[0], dhi = vals[vals.length - 1];
  let lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.floor(vals.length * 0.98)];
  if (p.diverging) { const m = Math.max(Math.abs(lo), Math.abs(hi), 5); lo = -m; hi = m; dlo = Math.min(dlo, lo); dhi = Math.max(dhi, hi); }
  if (p.log) { dlo = Math.max(0.01, dlo); lo = Math.max(dlo, lo); hi = Math.max(lo * 2, hi); dhi = Math.max(dhi, hi); }
  else { lo = Math.floor(lo / p.step) * p.step; hi = Math.ceil(hi / p.step) * p.step; if (hi - lo < p.step * 4) hi = lo + p.step * 4; dlo = Math.min(dlo, lo); dhi = Math.max(dhi, hi); }
  S.domain = [dlo, dhi];
  if (S.auto || force || !S.range[S.prod]) S.range[S.prod] = [lo, hi];
}

// ---------- Legend + dual-handle slider ----------
function fmtTick(p, v) { return p.log ? (v < 1 ? v.toFixed(2) : v.toFixed(1)) : Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1); }
function domT(v) { const p = PRODUCTS[S.prod]; return clamp(tOf(p, v, S.domain), 0, 1); }
function drawLegend() {
  const p = PRODUCTS[S.prod], g = PG(); let rng = S.range[S.prod];
  let when = '';
  if ((p.hourly || S.prod === 'fish' || S.prod === 'ana') && g?.times?.length) when = `${S.prod === 'fish' || S.prod === 'ana' ? 'Now · temps ' : ''}${niceHour(g.times[g.times.length - 1])}`;
  else if (g?.comp && p.family) when = `${g.comp === 1 ? '24 h' : `${g.comp} days`} to ${niceHour(g.times[0])} · ${g.looks} looks`;
  else if (g?.date) when = g.baseDate ? `${nice(g.date)} · gaps from ${nice(g.baseDate).replace(/^\w+, /, '')}` : nice(g.date);
  if (S.fc > 0) when = `${niceHour(fcTime(S.fc))} (+${S.fc} h forecast)`;
  const via = g?.via && !p.family ? ' · Copernicus' : (!g?.via && ['ssh', 'mld', 'sss'].includes(S.prod) ? ' · NOAA' : '');
  if (S.prod === 'cur' && S.data.curb?.model) when = niceHour(S.data.curb.time);
  const bk = g?.met ? '' : g?.backup ? ' · <b title="NOAA is not answering right now, so this is the Breakline saved copy (checked all day)">saved copy</b>' : '';
  const wn = S.weedOnly ? weedNote() : null;
  $('lgTitle').innerHTML = `<span>${S.weedOnly ? `Weedlines <small class="dim">${wn || 'over water temp (gray)'}</small>` : `${g?.met ? 'Water temp · UK Met Office' : p.name}${p.unit ? ` (${p.unit})` : ''}`}${LAYER_GUIDE[S.prod] ? ' <button class="lg-i" title="What am I looking at?" aria-label="About this layer">i</button>' : ''}</span><span>${when}${via}${bk}</span>`;
  if (!$('layerInfo').hidden) guideSync();
  // v209: Analysis says what its lines are right under the color bar; tap for the full map key
  const lk = $('lgKey'), TL = lineOn('tl'), PL = lineOn('pl'), WD = (a) => (WEED?.g1s?.[a]?.date ? `${tx('Seen')} ${weedDay(a).replace(/^on /, '')}` : ['Newest pass', 'A day older', 'Two days older'][a]);
  // v281 (Tyler: "put the weedline icons in the bottom of the slider like you do some other of our legend items")
  const WL = (S.weedOnly || (S.ov.weed && PRODUCTS[S.prod]?.sst)) && weedHere() ? [['weed0', WD(0)], ['weed1', WD(1)], ['weed2', WD(2)], ['weed7', 'Earlier this week'], ['weedL', 'Likely weedline']] : [];
  const LK = [...WL, ...(TL ? [['tl', 'Temp break']] : []), ...(PL ? [['pl', 'Plankton edge']] : [])]; lk.hidden = S.prod !== 'ana' && !LK.length;
  if (!lk.hidden) lk.innerHTML = [...LK, ...(S.prod !== 'ana' ? [] : [...(TL ? [] : [['brk', 'Temp break']]), ['cline', 'Color edge'], ['kt15', '1.5 kt current'], ['fm', 'Depth'], ['warm', 'Sea height'], ['hatch', 'Green water']])].map(([k, t]) => `<span class="k-${k}"><i>${KSW[k]}</i>${tx(t)}</span>`).join('');
  $('legend').classList.toggle('fixed', !!p.noLegendRange);
  // v153 (round 4: after Fronts -> Temp the legend kept the Fronts numbers): the domain and the tick labels belonged to
  // the last layer. Recompute for this layer, and when it has no range yet, blank the numbers instead of leaving old ones.
  if (S.domainProd !== S.prod) { autoRange(); rng = S.range[S.prod]; }
  if (!rng || !S.domain || S.domainProd !== S.prod) {
    $('lgBar').style.background = `linear-gradient(90deg, ${p.stops.join(',')})`;
    for (const id of ['lgMin', 'lgMax']) $(id).textContent = '';
    for (const id of ['thLo', 'thHi']) $(id).firstChild.textContent = '';
    return;
  }
  const a = domT(rng[0]) * 100, b = domT(rng[1]) * 100, n = p.stops.length - 1;
  const stops = p.stops.map((c, i) => `${c} ${(a + (b - a) * i / n).toFixed(2)}%`);
  $('lgBar').style.background = `linear-gradient(90deg, ${p.stops[0]} 0%, ${stops.join(',')}, ${p.stops[n]} 100%)`;
  $('thLo').style.left = `${a}%`; $('thHi').style.left = `${b}%`;
  $('thLo').firstChild.textContent = fmtTick(p, rng[0]); $('thHi').firstChild.textContent = fmtTick(p, rng[1]);
  $('lgMin').textContent = fmtTick(p, S.domain[0]); $('lgMax').textContent = fmtTick(p, S.domain[1]);
  $('lgAuto').classList.toggle('on', S.auto);
}

let rafPending = false;
function dragThumb(which, ev) {
  ev.preventDefault();
  const track = $('lgTrack').getBoundingClientRect(), p = PRODUCTS[S.prod];
  const move = (e) => {
    const t = clamp((e.clientX - track.left) / track.width, 0, 1), rng = S.range[S.prod].slice();
    let v = vOf(p, t, S.domain); if (!p.log) v = Math.round(v / p.step) * p.step;
    if (which === 0) rng[0] = Math.min(v, rng[1] - (p.log ? rng[1] * 0.1 : p.step)); else rng[1] = Math.max(v, rng[0] + (p.log ? rng[0] * 0.1 : p.step));
    S.auto = false; S.range[S.prod] = rng; drawLegend();
    if (!rafPending) { rafPending = true; setTimeout(() => { rafPending = false; renderRaster(); }, 60); }
  };
  const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); renderRaster(); };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
}
$('thLo').addEventListener('pointerdown', (e) => dragThumb(0, e));
$('thHi').addEventListener('pointerdown', (e) => dragThumb(1, e));
for (const [id, k] of [['thLo', 0], ['thHi', 1]]) {
  $(id).addEventListener('keydown', (e) => {
    const p = PRODUCTS[S.prod], d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!d || !S.range[S.prod]) return; e.preventDefault();
    const rng = S.range[S.prod].slice(); rng[k] = p.log ? rng[k] * (d > 0 ? 1.1 : 1 / 1.1) : rng[k] + d * p.step;
    if (rng[1] <= rng[0]) return; S.auto = false; S.range[S.prod] = rng; drawLegend(); renderRaster();
  });
}
$('lgKey').onclick = () => openKey();
$('lgAuto').onclick = () => { S.auto = true; autoRange(true); renderRaster(); drawLegend(); };

// ---------- Loading ----------
const dayArg = (p) => (S.date ? p.day(S.date) : null);

// ---------- Copernicus Marine (EU) backup/primary source ----------
// Their public map-tile service (no account, CORS open, CDN-cached 30 days). We ask for tiles drawn in a gray
// color scale over a known range, then turn each pixel back into a number with their exact 256-step color table.
const CMEMS = 'https://wmts.marine.copernicus.eu/teroWmts';
const CM = {
  chl_l4: { layer: 'OCEANCOLOUR_GLO_BGC_L4_NRT_009_102/cmems_obs-oc_glo_bgc-plankton_nrt_l4-gapfree-multi-4km_P1D_202311/CHL', min: 0.01, max: 50, log: true, res: 0.0417 },
  chl_l3: { layer: 'OCEANCOLOUR_GLO_BGC_L3_NRT_009_101/cmems_obs-oc_glo_bgc-plankton_nrt_l3-multi-4km_P1D_202411/CHL', min: 0.01, max: 50, log: true, res: 0.0417 },
  sla: { layer: 'SEALEVEL_GLO_PHY_L4_NRT_008_046/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D_202506/sla', min: -1.5, max: 1.5, res: 0.125 },
  ugos: { layer: 'SEALEVEL_GLO_PHY_L4_NRT_008_046/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D_202506/ugos', min: -3, max: 3, res: 0.125 },
  vgos: { layer: 'SEALEVEL_GLO_PHY_L4_NRT_008_046/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D_202506/vgos', min: -3, max: 3, res: 0.125 },
  mld: { layer: 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy_anfc_0.083deg_P1D-m_202406/mlotst', min: 0, max: 400, res: 0.083, model: true },
  so: { layer: 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy-so_anfc_0.083deg_P1D-m_202406/so', min: 28, max: 38, res: 0.083, model: true },
  // dissolved oxygen, mmol/m³ (Copernicus global biogeochemistry model, daily, 1/4°)
  o2: { layer: 'GLOBAL_ANALYSISFORECAST_BGC_001_028/cmems_mod_glo_bgc-bio_anfc_0.25deg_P1D-m_202311/o2', min: 0, max: 350, res: 0.25, model: true },
  thetao: { layer: 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy-thetao_anfc_0.083deg_P1D-m_202406/thetao', min: -2, max: 34, res: 0.083, model: true },
  tob: { layer: 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy_anfc_0.083deg_P1D-m_202406/tob', min: -2, max: 34, res: 0.083, model: true },
  phyc: { layer: 'GLOBAL_ANALYSISFORECAST_BGC_001_028/cmems_mod_glo_bgc-pft_anfc_0.25deg_P1D-m_202311/phyc', min: 0.01, max: 20, log: true, res: 0.25, model: true },
  zsd: { layer: 'OCEANCOLOUR_GLO_BGC_L4_NRT_009_102/cmems_obs-oc_glo_bgc-transp_nrt_l4-gapfree-multi-4km_P1D_202311/ZSD', min: 0.5, max: 60, log: true, res: 0.0417 },
  // ocean-model surface currents every 6 h, analysis + ~9-day forecast (for the current and temp-drift forecasts)
  uo6: { layer: 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy-cur_anfc_0.083deg_PT6H-i_202406/uo', min: -3, max: 3, res: 0.083, model: true },
  vo6: { layer: 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy-cur_anfc_0.083deg_PT6H-i_202406/vo', min: -3, max: 3, res: 0.083, model: true },
};
// Archive ("multi-year") layers for dates older than each live layer keeps. nrtDays = rolling window the live
// layer holds; nrtFrom = fixed first date of the live layer.
const CM_HIST = {
  chl_l4: { nrtDays: 7, layer: 'OCEANCOLOUR_GLO_BGC_L4_MY_009_104/cmems_obs-oc_glo_bgc-plankton_my_l4-gapfree-multi-4km_P1D_202611/CHL', from: '1997-09-06' },
  chl_l3: { nrtDays: 17, layer: 'OCEANCOLOUR_GLO_BGC_L3_MY_009_103/cmems_obs-oc_glo_bgc-plankton_my_l3-multi-4km_P1D_202611/CHL', from: '1997-09-04' },
  sla: { nrtFrom: '2024-07-01', layer: 'SEALEVEL_GLO_PHY_L4_MY_008_047/cmems_obs-sl_glo_phy-ssh_my_allsat-l4-duacs-0.125deg_P1D_202411/sla', from: '1993-01-01' },
  ugos: { nrtFrom: '2024-07-01', layer: 'SEALEVEL_GLO_PHY_L4_MY_008_047/cmems_obs-sl_glo_phy-ssh_my_allsat-l4-duacs-0.125deg_P1D_202411/ugos', from: '1993-01-01' },
  vgos: { nrtFrom: '2024-07-01', layer: 'SEALEVEL_GLO_PHY_L4_MY_008_047/cmems_obs-sl_glo_phy-ssh_my_allsat-l4-duacs-0.125deg_P1D_202411/vgos', from: '1993-01-01' },
  mld: { nrtFrom: '2022-06-01', layer: 'GLOBAL_MULTIYEAR_PHY_001_030/cmems_mod_glo_phy_my_0.083deg_P1D-m_202311/mlotst', from: '1993-01-01' },
  so: { nrtFrom: '2022-06-01', layer: 'GLOBAL_MULTIYEAR_PHY_001_030/cmems_mod_glo_phy_my_0.083deg_P1D-m_202311/so', from: '1993-01-01' },
};
function cmLayerFor(s, day) {
  const key = Object.keys(CM).find((k) => CM[k] === s || CM[k].layer === s.layer), h = key && CM_HIST[key];
  if (!h || !day) return s.layer;
  const d = day.slice(0, 10), liveFrom = h.nrtFrom || addDays(isoDate(new Date()), -h.nrtDays);
  if (d >= liveFrom) return s.layer;
  if (d < h.from) throw new Error(`no data before ${h.from}`);
  return h.layer;
}
const cmStyle = (s) => `cmap:gray,range:${s.min}/${s.max}${s.log ? ',logScale' : ''}`;
const cmTile = (s, z, x, y, day) => `${CMEMS}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${encodeURIComponent(s.layer)}&STYLE=${encodeURIComponent(cmStyle(s))}` +
  `&TILEMATRIXSET=EPSG:3857&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}&FORMAT=image/png&TIME=${day.includes('T') ? day : `${day}T00:00:00Z`}${s.elev != null ? `&ELEVATION=${s.elev}` : ''}`;
let CM_INV = null;      // gray level -> color-table index
async function cmInverse() {
  if (CM_INV) return CM_INV;
  const s = CM.sla;
  const d = await (await fetch(`${CMEMS}?SERVICE=WMTS&REQUEST=GetLegend&LAYER=${encodeURIComponent(s.layer)}&STYLE=${encodeURIComponent(cmStyle(s))}&FORMAT=application/json`)).json();
  const lut = d.continuous.cmap.colorMap, inv = new Uint8Array(256);
  for (let g = 0; g < 256; g++) { let best = 0, bd = 1e9; lut.forEach((c, k) => { const dd = Math.abs(c[0] - g); if (dd < bd) { bd = dd; best = k; } }); inv[g] = Math.round(best * 255 / (lut.length - 1)); }
  return (CM_INV = inv);
}
async function cmImage(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });   // a hung tile never holds the chart
  if (!r.ok) throw new Error(r.status === 400 ? 'not published for that date' : `Copernicus ${r.status}`);
  const bmp = await createImageBitmap(await r.blob());
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, 256, 256).data;
}
// Newest day each layer has (cached for an hour). Model layers run ahead, so "today" works for them.
// v156 (round 5: Copernicus 400s in bursts on every page load): finding the newest day walks back from today, and a
// day that isn't out yet answers 400. Keep what was found on the device for the hour it's trusted, so a reload or a
// layer switch doesn't probe again.
const CM_LATEST = new Proxy((() => { try { return JSON.parse(localStorage.getItem('breakline.cmlatest') || '{}'); } catch (e) { return {}; } })(), {
  set(o, k, v) { o[k] = v; try { localStorage.setItem('breakline.cmlatest', JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, x]) => Date.now() - x.t < 3600e3)))); } catch (e) { /* private mode */ } return true; },
});
// v162 (UAT R8: 400s from Where to fish on a fresh device): the color/clarity layers Breakline copies already say their
// newest day in the manifest, so take it from there instead of probing Copernicus day by day.
const CM_SAVED = { chl_l4: 'chl/cm_l4', chl_l3: 'chl/cm_l3', zsd: 'zsd/cm' };
async function cmLatest(s) {
  if (s.model) return isoDate(new Date());
  const hit = CM_LATEST[s.layer]; if (hit && Date.now() - hit.t < 3600e3) return hit.day;
  const sk = CM_SAVED[Object.keys(CM).find((k) => CM[k].layer === s.layer)];
  if (sk) {
    await preReady;
    const days = PRE?.items ? Object.keys(PRE.items).filter((k) => k.endsWith(`/${sk}/latest`) && PRE.items[k].file).map((k) => PRE.items[k].time.slice(0, 10)).sort() : [];
    if (days.length) { const day = days[days.length - 1]; CM_LATEST[s.layer] = { day, t: Date.now() }; return day; }
  }
  // v165: ocean color is never out for today (today answers 400), so its probe starts at yesterday
  for (let d = /OCEANCOLOUR/.test(s.layer) ? 1 : 0; d <= 6; d++) {
    const day = addDays(isoDate(new Date()), -d);
    try { await cmImage(cmTile(s, 3, 2, 3, day)); CM_LATEST[s.layer] = { day, t: Date.now() }; return day; } catch (e) { /* try the day before */ }
  }
  throw new Error('Copernicus has no recent data');
}
// Fetch + decode the tiles covering a window into a regular lat/lon grid
async function loadCmems(s, win, day, target = 360, tries = 0) {
  const inv = await cmInverse(), auto = !day, s0 = s;
  day = day || await cmLatest(s);
  s = { ...s, layer: cmLayerFor(s, day) };     // older dates come from the archive layer
  const spanLon = win.e - win.w;
  let z = clamp(Math.ceil(Math.log2(360 * target / (256 * spanLon))), 2, 10);
  z = Math.min(z, clamp(Math.ceil(Math.log2(360 / (256 * s.res / 1.5))), 2, 10));   // no finer than the data
  const tx = (lon, zz) => Math.floor((lon + 180) / 360 * 2 ** zz), ty = (lat, zz) => Math.floor((1 - merc(lat) / Math.PI) / 2 * 2 ** zz);
  while (z > 2 && (tx(win.e, z) - tx(win.w, z) + 1) * (ty(win.s, z) - ty(win.n, z) + 1) > 36) z--;
  // v165 (spec: Copernicus 400s at wide zoom): a wide view runs past 180 degrees or the Mercator pole cut, and a tile row
  // or column outside 0..2^z-1 answers 400. Keep the asks on the grid.
  const N = 2 ** z, cx = (v) => clamp(v, 0, N - 1);
  // v240: a view across the 180 line (Tonga, Samoa, Fiji) needs the columns past it too; asked for by their wrapped number below
  const over = win.e > 180 && spanLon < 180;
  const x0 = over ? tx(win.w, z) : cx(tx(Math.max(win.w, -180), z)), x1 = over ? tx(win.e, z) : cx(tx(Math.min(win.e, 179.999), z)), y0 = cx(ty(Math.min(win.n, 85), z)), y1 = cx(ty(Math.max(win.s, -85), z)), W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256;
  const mos = new Float32Array(W * H).fill(NaN);
  const lo = s.log ? Math.log10(s.min) : s.min, hi = s.log ? Math.log10(s.max) : s.max;
  let ok = 0, lastErr;
  const jobs = [], failed = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push([x, y]);
  const put = (px, x, y) => {
    let n = 0; for (let o = 3; o < px.length; o += 4) if (px[o] >= 128) { n++; break; }
    if (!n) throw new Error('empty tile');                    // Copernicus sometimes serves a blank tile for a day it hasn't finished
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const o = (j * 256 + i) * 4; if (px[o + 3] < 128) continue;
      const t = inv[px[o]] / 255, v = lo + t * (hi - lo);
      mos[((y - y0) * 256 + j) * W + (x - x0) * 256 + i] = s.log ? 10 ** v : v;
    }
  };
  const run = async (list, d, miss) => {
    let next = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < list.length) {
        const [x, y] = list[next++];
        try { put(await cmImage(cmTile(s, z, x % N, y, d)), x, y); ok++; } catch (e) { lastErr = e; miss?.push([x, y]); }
      }
    }));
  };
  await run(jobs, day, failed);
  // Copernicus publishes a new day's zoomed-out tiles before the zoomed-in ones are ready (those answer 500 for a
  // few hours), so the newest day can come back with holes or not at all. Fill the holes from the day before;
  // if most of it failed, remember that day isn't ready yet.
  if (auto && !s.model && failed.length && tries < 2) {
    const prev = addDays(day.slice(0, 10), -1);
    if (failed.length > jobs.length / 2) CM_LATEST[s0.layer] = { day: prev, t: Date.now() };
    await run(failed, prev);
  }
  if (!ok) throw lastErr || new Error('Copernicus tiles failed');
  // mosaic is Mercator; resample rows onto even latitude steps
  const pxDeg = 360 / (256 * 2 ** z), lonW = x0 * 256 * pxDeg - 180;
  const latTop = imerc(Math.PI * (1 - 2 * y0 / 2 ** z)), latBot = imerc(Math.PI * (1 - 2 * (y1 + 1) / 2 ** z));
  const dlat = pxDeg * Math.cos((latTop + latBot) / 2 * Math.PI / 180), ny = Math.floor((latTop - latBot) / dlat), v = new Float32Array(W * ny);
  for (let j = 0; j < ny; j++) {
    const lat = latBot + (j + 0.5) * dlat, row = Math.floor(((1 - merc(lat) / Math.PI) / 2 * 2 ** z - y0) * 256);
    if (row < 0 || row >= H) continue;
    v.set(mos.subarray(row * W, row * W + W), j * W);
  }
  return { nx: W, ny, lat0: latBot + dlat / 2, dlat, lon0: lonW + pxDeg / 2, dlon: pxDeg, v, times: [day.includes('T') ? day : `${day}T00:00:00Z`], date: day.slice(0, 10), src: 'cmems' };
}

// NOAA (or Copernicus) not answering: fall back to Breakline's own copy, refreshed every 10 minutes
// ---------- Sharp store: every full-resolution chart you load is kept on this device (IndexedDB) ----------
// Next time the view is inside one, it draws from here instantly. A copy under an hour old (or any past date)
// is used as-is with no NOAA call; an older "latest" copy is shown at once while NOAA is checked for newer data.
const SHARP_MB = 80, SHARP_FRESH = 60 * 60 * 1000;
let SHARP_DB = null, SHARP_META = [];
const sharpOpen = () => SHARP_DB || (SHARP_DB = new Promise((ok, no) => {
  if (!('indexedDB' in window)) { no(new Error('no IndexedDB')); return; }
  const r = indexedDB.open('breakline-sharp', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('grid'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  // v171: a browser whose IndexedDB never answers (stuck upgrade, some private modes) must not hold up every chart
  r.onblocked = () => no(new Error('IndexedDB blocked'));
  setTimeout(() => no(new Error('IndexedDB timed out')), 2500);
}));
const idbReq = (q) => new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const sharpReady = sharpOpen().then((db) => idbReq(db.transaction('meta').objectStore('meta').getAll())).then((m) => { SHARP_META = m; }).catch(() => {});
function sharpKey(prod) {
  if (prod === 'depth') return 'depth';
  const p = PRODUCTS[prod];
  if (!p || p.hourly || prod === 'goes' || (p.family && curSrc(p.family).comp)) return null;   // hourly + composites are built from Breakline's own copy already
  return `${prod}|${p.family ? S.src[p.family] : ''}|${p.zlev ? S.zlev || 0 : 0}|${S.date || 'latest'}`;
}
async function sharpGet(prod) {
  const k = sharpKey(prod); if (!k) return null;
  await sharpReady;
  const p = prod === 'depth' ? { res: 1 / 240, cells: 620 } : PRODUCTS[prod];
  const hits = SHARP_META.filter((m) => m.k === k && covers({ win: m.win }, p.res, p.cells));
  if (!hits.length) return null;
  hits.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.win.stride - b.win.stride || b.savedAt - a.savedAt);
  const m = hits[0];
  try {
    const g = await idbReq((await sharpOpen()).transaction('grid').objectStore('grid').get(m.id)); if (!g) return null;
    const old = S.date && S.date < addDays(isoDate(new Date()), -3);
    return { g: { ...g, sharp: true, savedAt: m.savedAt }, final: prod === 'depth' || !!old || Date.now() - m.savedAt < SHARP_FRESH };
  } catch (e) { return null; }
}
async function sharpPut(prod, g) {
  const k = sharpKey(prod); if (!k || !g?.win || g.pre || g.backup || g.sharp || g.subst || g.partial || g.own || g.win.static) return;
  try {
    const db = await sharpOpen(), id = `${k}|${g.win.s},${g.win.n},${g.win.w},${g.win.e},${g.win.stride}`;
    const rec = {}; for (const [a, v] of Object.entries(g)) if (typeof v !== 'function') rec[a] = v;
    const meta = { id, k, win: g.win, date: g.date || '', savedAt: Date.now(), bytes: (g.v?.length || 0) * 4 };
    // drop copies this one replaces: same layer, inside this window, same day or older
    const gone = SHARP_META.filter((m) => m.id !== id && m.k === k && m.date <= meta.date && m.win.s >= g.win.s && m.win.n <= g.win.n && m.win.w >= g.win.w && m.win.e <= g.win.e && m.win.stride >= g.win.stride);
    SHARP_META = SHARP_META.filter((m) => m.id !== id && !gone.includes(m)); SHARP_META.push(meta);
    // keep the whole store under SHARP_MB: oldest out first
    let total = SHARP_META.reduce((t, m) => t + m.bytes, 0);
    const byAge = [...SHARP_META].sort((a, b) => a.savedAt - b.savedAt);
    while (total > SHARP_MB * 1e6 && byAge.length > 1) { const m = byAge.shift(); gone.push(m); total -= m.bytes; SHARP_META = SHARP_META.filter((x) => x !== m); }
    const tx = db.transaction(['meta', 'grid'], 'readwrite');
    for (const m of gone) { tx.objectStore('meta').delete(m.id); tx.objectStore('grid').delete(m.id); }
    tx.objectStore('meta').put(meta); tx.objectStore('grid').put(rec, id);
  } catch (e) { console.warn('sharp store', e); }
}
// v163: NOAA's gap-filled color (DINEOF) stopped on Nov 5 2026. Someone who picked it would sit on a month-old map, so
// once its saved base is more than 10 days old, move them to Copernicus gap-free and say so once.
async function chlSourceCheck() {
  if (S.src.chl !== 'dineof' || S.date) return;
  await preReady; const z = PRE?.items && preZoneAt(map.getCenter()), e = z && PRE.items[`${z}/chl/dineof/latest`];
  if (!e?.time || e.time.slice(0, 10) >= addDays(isoDate(new Date()), -10)) return;
  S.src.chl = 'cm_l4'; store.set('src2', S.src);
  status(`NOAA's gap-filled color stopped updating after ${nice(e.time.slice(0, 10))}, so you're on Copernicus gap-free color now.`);
  setTimeout(() => { if (/gap-filled color stopped/.test($('status').textContent)) status(''); }, 8000);
}
async function loadGrid(prod) {
  if (PRODUCTS[prod]?.family === 'chl') await chlSourceCheck();
  const hit = await sharpGet(prod);
  // sharp copy on this device, still current: no NOAA call. v197: unless the global tiles hold a newer day (a copy saved
  // on the old path, e.g. while testing ?gt=0, kept the Keys on Dec 5 color / Dec 4 clarity for its hour)
  if (hit?.final && !(await gtNewer(prod, hit.g.date))) return hit.g;
  try {
    const g = await loadGridLive(prod);
    if (hit && g.pre && (hit.g.date || '') >= (g.date || '')) return hit.g;   // never trade a sharp copy for a coarser one of the same day
    sharpPut(prod, g); return g;
  }
  catch (e) {
    if (hit) { console.warn(`${prod}: live source failed (${e.message}); using the sharp copy saved on this device`); return { ...hit.g, backup: true }; }
    let g = null;
    try { g = await preForView(prod, true); } catch (e2) { console.warn('saved copy', e2); }
    if (!g) throw e;
    console.warn(`${prod}: live source failed (${e.message}); using the saved copy`);
    g.backup = prod !== 'goes'; return g;              // hourly GOES is always our own copy, so it's not a backup
  }
}
// v221: nothing failed, we just don't save hourly temps there, so say that plainly with no "tap to try again"
const noHourly = (m) => Object.assign(new Error(m), { plain: m });
async function loadGridLive(prod) {
  const p = PRODUCTS[prod], win = windowFor(p.res, p.cells);
  let text;
  if (S.date && !(p.zlev && S.zlev)) {
    const late = await postedBefore(prod).catch(() => null), g = late && await loadPosted(prod, win, late).catch((e) => { console.warn('posted day', e); return null; });
    if (g) return g;
  }
  // v167: global daily tiles first when the flag is on (any other answer falls through to the path below, unchanged)
  if (!p.hourly && !(p.zlev && S.zlev)) { try { const gt = await gtForProd(prod, win); if (gt) return gt; } catch (e) { console.warn('global tiles', e); } }
  // zoomed out over a prefetched zone: the hourly snapshot on our own CDN (about a second)
  try { const pg = await preForView(prod); if (pg) return pg; } catch (e) { console.warn('prefetch', e); }
  if (prod === 'goes') {
    const old = goesHours()[0];
    { const c = map.getCenter(), z = preZoneAt(c), lo = wrapLon(c.lng); if ((z && NO_HOURLY.has(z)) || (!z && (lo > -30 || lo < -165))) throw noHourly('No hourly satellite temps here: the U.S. GOES satellites only see the Americas. Use daily Temp.'); }
    throw noHourly(S.hour && old && S.hour < old ? `No hourly temps saved for that hour (the archive starts ${ARCH_START}). Use daily Temp.` : 'No hourly temps saved for this area. Use daily Temp.');
  }
  if (p.family && curSrc(p.family).comp) { const g = await loadComposite(p.family, curSrc(p.family).comp, win, null); g.src = S.src[p.family]; return g; }
  if (p.family && curSrc(p.family).own) throw noHourly(`No ${curSrc(p.family).label} saved for this area yet. Try Gap-free or a composite.`);
  // Copernicus first where it's the better/more reliable source; NOAA if it fails
  const cmKey = p.family ? curSrc(p.family).cm : p.cm;
  // UAT R7: zoomed in, gap-free color and clarity went to Copernicus tile by tile (~25 400/500s). Breakline's own copy
  // is the same 4 km product on a 0.04 degree grid, so use it at every zoom and only ask Copernicus when it's missing.
  if (cmKey && !S.date && cmSavedKey(prod)) {
    try { const g = await preForView(prod, true); if (g) return g; } catch (e) { console.warn('saved Copernicus copy', e); }
  }
  if (cmKey) {
    try {
      const cs = p.zlev && S.zlev ? { ...CM[cmKey], elev: ZLEV[S.zlev].e } : CM[cmKey];
      const g = await loadCmems(cs, win, S.date && !CM[cmKey].model ? S.date : (S.date || null));
      const out = { ...g, win, v: g.v.map((x) => (x === x && p.conv ? p.conv(x) : x)), src: p.family ? S.src[p.family] : 'cmems', via: 'Copernicus' };
      return await cmFillHoles(prod, out).catch(() => out);
    } catch (e) {
      if (p.family || !p.url || (p.zlev && S.zlev)) throw e;   // a chosen Copernicus source, or nothing else has it: report it
      console.warn('Copernicus failed, trying NOAA', e);
    }
  }
  if (p.hourly) {
    // newest chunk must load; older ones are best-effort gap fill
    const parts = await Promise.allSettled([0, 1, 2, 3].map((k) => getText(p.url(win, S.hour, k)).then((t) => toGrid(parseAsc(t), p.v, p.conv, true))));
    if (parts[0].status === 'rejected') throw parts[0].reason;
    const g = parts[0].value, older = parts.slice(1).filter((x) => x.status === 'fulfilled').map((x) => x.value);
    const slices = [...older.reverse().flatMap((o) => o.slices), ...g.slices];   // oldest -> newest
    const v = slices[slices.length - 1].slice(), last = slices[slices.length - 1];
    for (let k = slices.length - 2; k >= 0; k--) { const sl = slices[k]; for (let i = 0; i < v.length; i++) if (v[i] !== v[i]) v[i] = sl[i]; }
    let fresh = 0, any = 0; for (let i = 0; i < v.length; i++) { if (last[i] === last[i]) fresh++; if (v[i] === v[i]) any++; }
    g.clearPct = Math.round(100 * fresh / v.length); g.anyPct = Math.round(100 * any / v.length);
    g.v = v; delete g.slices; g.win = win;
    if (!S.hour) S.latestHour = g.times[g.times.length - 1];
    return g;
  }
  if (prod === 'sst' && S.src.sst === 'mur') { const own = await mur1kFor(win, S.date); if (own) { own.src = 'mur'; return own; } }
  // v165 (UAT R9): no 1 km copy for this view, but the zone's saved MUR chart exists: use it, not NOAA's jplMURSST41.
  // NOAA is asked only for a past date the saved copies don't hold.
  if (prod === 'sst' && S.src.sst === 'mur' && !S.date) { try { const g = await preForView(prod, true); if (g) return g; } catch (e) { console.warn('saved MUR', e); } }
  let g;
  // v230 (round 16: past temps failed whenever NOAA's archive was down): give NOAA a few seconds, then draw the UK Met
  // Office's daily analysis of that same day from Copernicus. Whichever answers with a chart first after that wins.
  if (prod === 'sst' && S.date) {
    const day = S.date, noaa = loadTiled((t) => p.url(t, dayArg(p)), win, p.res, p.v, p.conv).then((x) => { x.win = win; x.src = S.src.sst; return x; });
    noaa.catch(() => {});
    const soon = await Promise.race([noaa.catch(() => null), new Promise((r) => setTimeout(() => r(null), 5000))]); if (soon) return soon;
    const alt = await pastTemp(win, day).catch((e) => { console.warn('Met Office temps', e); return null; }); if (alt) return alt;
  }
  try { g = await loadTiled((t) => p.url(t, dayArg(p)), win, p.res, p.v, p.conv); }
  catch (e) {
    if (!S.date) throw e;
    if (prod === 'sst' && S.src.sst === 'mur') { const sub = await murStandIn(win).catch(() => null); if (sub) return sub; }
    g = await loadTiled((t) => p.url(t, null), win, p.res, p.v, p.conv);
  }
  g.win = win; g.src = p.family ? S.src[p.family] : null;
  if (p.nrt) await overlayNrt(g, p, win).catch((e) => console.warn('NRT chlorophyll skipped', e));
  return g;
}

// Daily cloud-free temps from the UK Met Office (OSTIA, 0.05 degree, January 2024 on), served by Copernicus, in Kelvin
async function pastTemp(win, day) {
  if (day < '2024-01-17') return null;
  const warm = Math.max(Math.abs(win.s), Math.abs(win.n)) <= 33;      // a tighter scale means finer steps between temps
  const g = await loadCmems({ layer: 'SST_GLO_SST_L4_NRT_OBSERVATIONS_010_001/METOFFICE-GLO-SST-L4-NRT-OBS-SST-V2/analysed_sst', min: warm ? 283 : 270, max: warm ? 307 : 306, res: 0.05 }, win, day);
  return { ...g, v: g.v.map((x) => (x === x ? SST_C(x - 273.15) : x)), win, src: S.src.sst, backup: true, met: true, via: 'Copernicus' };
}

// MUR runs 1-3 days behind (NASA JPL). For a newer day, use NOAA's Geo-polar cloud-free analysis of that same day.
async function murStandIn(win) {
  const gs = SRC.sst.geopolar, zone = PRE && preZoneAt(map.getCenter()), e = zone && preEntry(`${zone}/sst/geopolar/${S.date}`);
  let g;
  if (e && !e.none) g = { ...(await preGrid(e, SST_C)) };
  else { const w2 = windowFor(gs.res, PRODUCTS.sst.cells); g = await loadTiled((t) => srcUrl(gs, t, `${S.date}T${gs.t}`), w2, gs.res, gs.v, SST_C); }
  if (g.date !== S.date) return null;
  return { ...g, pre: false, win, src: 'mur', subst: 'Geo-polar blended' };
}
async function overlayNrt(g, p, win) {
  const start = addDays(g.date, 1);
  if (S.date && S.date < start) return;
  const sec = parseAsc(await getText(p.nrt(win, `${start}T12:00:00Z`, S.date ? `${S.date}T12:00:00Z` : 'last')));
  const n = toGrid(sec, p.v, p.conv, true);
  const best = n.slices[n.slices.length - 1].slice();
  for (let k = n.slices.length - 2; k >= 0; k--) { const sl = n.slices[k]; for (let i = 0; i < best.length; i++) if (best[i] !== best[i]) best[i] = sl[i]; }
  const cg = { ...n, v: best }; let painted = 0;
  for (let j = 0; j < g.ny; j++) {
    const la = g.lat0 + j * g.dlat;
    for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i; if (g.v[k] !== g.v[k]) continue;
      const v = sample(cg, la, g.lon0 + i * g.dlon); if (v === v) { g.v[k] = v; painted++; }
    }
  }
  if (painted) { g.baseDate = g.date; g.date = n.date; }
}

// ---------- Composites: every clear look in the last 1 or 3 days, stacked per pixel ----------
// Water temp: GOES-19 hourly scans + the four NOAA polar passes. Keeps the warm end of each pixel's readings
// (clouds and cloud edges read cold): the 2nd-warmest when there are 3+ looks, else the warmest. Same idea as the
// classic "warmest pixel" composites, minus the single hottest reading so one calm afternoon can't paint a fake warm spot.
// Chlorophyll: VIIRS NOAA-20/21 + OLCI Sentinel-3A/3B passes, geometric mean of the clear readings.
const COMP_PARTS = { sst: ['pmday', 'amday', 'pmnight', 'amnight'], chl: ['n21', 'n20', 's3a', 's3b'] };   // v281: both VIIRS from NASA (prefetch)
function stackComposite(fam, base, layers) {
  const n = base.nx * base.ny, cnt = new Uint16Array(n), sst = fam === 'sst';
  const a = new Float32Array(n).fill(-Infinity), b = new Float32Array(n).fill(-Infinity), sum = new Float32Array(n);
  const add = (k, x) => { cnt[k]++; if (!sst) sum[k] += Math.log10(Math.max(x, 0.001)); else if (x > a[k]) { b[k] = a[k]; a[k] = x; } else if (x > b[k]) b[k] = x; };
  let looks = 0;
  for (const g of layers) {
    const same = g.nx === base.nx && g.ny === base.ny && Math.abs(g.lat0 - base.lat0) < 1e-6 && Math.abs(g.dlat - base.dlat) < 1e-9 && Math.abs(g.lon0 - base.lon0) < 1e-6 && Math.abs(g.dlon - base.dlon) < 1e-9;
    for (const sl of g.slices || [g.v]) {
      let hit = 0;
      if (same) { for (let k = 0; k < n; k++) { const x = sl[k]; if (x === x) { add(k, x); hit++; } } }
      else {
        for (let j = 0; j < base.ny; j++) {
          const la = base.lat0 + j * base.dlat;
          for (let i = 0; i < base.nx; i++) { const x = sample(g, la, base.lon0 + i * base.dlon, sl); if (x === x) { add(j * base.nx + i, x); hit++; } }
        }
      }
      if (hit) looks++;
    }
  }
  const v = new Float32Array(n); let cov = 0;
  for (let k = 0; k < n; k++) {
    if (!cnt[k]) { v[k] = NaN; continue; }
    cov++; v[k] = sst ? (cnt[k] >= 3 ? b[k] : a[k]) : 10 ** (sum[k] / cnt[k]);
  }
  return { v, looks, coverPct: Math.round(100 * cov / n) };
}
// zone = a prefetched zone (zoomed out: stack the hourly snapshots on our CDN); otherwise fetch the window from NOAA
async function loadComposite(fam, days, win, zone) {
  const conv = fam === 'sst' ? SST_C : CHL, end = S.date ? `${S.date}T23:00:00Z` : null;
  let layers = [], base = null, polarN = 0;
  if (zone) {
    await preReady; if (!PRE) return null;
    const keys = Object.keys(PRE.items).filter((k) => k.startsWith(`${zone}/`) && !PRE.items[k].none);
    // the prefetch's ready-made composite (one file) when it was built from the newest saved hours/passes
    const ce = !S.date && preEntry(`${zone}/comp/${fam}${days}/latest`);
    if (ce?.file && ce.sig) {
      const hourLast = fam === 'sst' && days < 7 ? keys.filter((k) => k.split('/')[1] === 'goes').sort().pop()?.split('/')[2] || null : null;
      const dayLast = keys.filter((k) => { const [, f, src] = k.split('/'); return f === fam && COMP_PARTS[fam].includes(src); }).map((k) => k.split('/')[3]).sort().pop() || null;
      if (ce.sig.hourLast === hourLast && ce.sig.dayLast === dayLast) {
        const g = await preGrid(ce, conv);
        return { ...g, times: [ce.time], date: ce.time.slice(0, 10), comp: days, looks: ce.looks, coverPct: ce.coverPct, win, noPolar: ce.noPolar };
      }
    }
    let pick = [];
    if (fam === 'sst' && days < 7) {
      const hrs = keys.filter((k) => k.split('/')[1] === 'goes').sort(), last = hrs[hrs.length - 1];
      if (last) { const from = hourAdd(last.split('/')[2], -(24 * days - 1)); pick = hrs.filter((k) => k.split('/')[2] >= from); }
    }
    const passes = keys.filter((k) => { const [, f, src] = k.split('/'); return f === fam && COMP_PARTS[fam].includes(src); });
    const lastDay = passes.map((k) => k.split('/')[3]).sort().pop();
    if (lastDay) pick.push(...passes.filter((k) => k.split('/')[3] > addDays(lastDay, -days)));
    if (!pick.length) return null;
    layers = await Promise.all(pick.map((k) => preGrid(PRE.items[k], conv))); polarN = pick.filter((k) => !k.includes('/goes/')).length;
    base = layers[0];
  } else {
    const jobs = [], res = SRC[fam][`comp${days}`].res;
    const sw = (r) => ({ ...win, stride: Math.max(1, Math.round(win.stride * res / r)) });
    // (no live GOES here: NOAA retired the hourly ERDDAP feed in Nov 2026; hourly comes only from the saved zones above)
    const tq = end ? `(${addDays(S.date, 1 - days)}T00:00:00Z):1:(${end})` : days > 1 ? `last-${days - 1}:1:last` : 'last';
    // polar passes live on coastwatch.noaa.gov, which is often slow or down: give them 15 s, then stack what we have
    const cap = (pr) => Promise.race([pr, new Promise((_, no) => setTimeout(() => no(new Error('polar passes timed out')), 15000))]);
    for (const key of COMP_PARTS[fam].filter((k) => !SRC[fam][k].own)) {   // saved-only passes have no live server
      const s = SRC[fam][key], w = sw(s.res);
      jobs.push(cap(getText(`/erddap/${s.host}/griddap/${s.id}.asc?${q(`${s.v}[${tq}]${s.alt ? '[(0.0)]' : ''}[${latRange(w, s.asc)}][${lonRange(w)}]`)}`).then((t) => toGrid(parseAsc(t), s.v, conv, true))).then((g) => { g.polar = true; return g; }));
    }
    const got = await Promise.allSettled(jobs);
    layers = got.filter((x) => x.status === 'fulfilled').map((x) => x.value); polarN = layers.filter((g) => g.polar).length;
    if (!layers.length) throw got[0].reason;
    const d = res * win.stride;
    base = { nx: Math.floor((win.e - win.w) / d) + 1, ny: Math.floor((win.n - win.s) / d) + 1, lat0: win.s, dlat: d, lon0: win.w, dlon: d };
  }
  const times = layers.flatMap((g) => g.times || []).sort(), t1 = times[times.length - 1];
  const r = stackComposite(fam, base, layers);
  return {
    nx: base.nx, ny: base.ny, lat0: base.lat0, dlat: base.dlat, lon0: base.lon0, dlon: base.dlon, v: r.v, times: [t1], date: t1.slice(0, 10),
    comp: days, looks: r.looks, coverPct: r.coverPct, win, noPolar: !polarN,
  };
}

// Depth: zoomed out, cut it from the 2-arc-minute grid shipped with the app (instant, offline);
// zoomed in (or outside it), fetch full-resolution ETOPO for the view.
// One file per zone: East Coast + Gulf, Florida/Bahamas, Pacific Costa Rica
const BATHY2 = [];
// Only the depth file(s) for the water on screen: loading all 22 regions up front was ~3.5 MB on every app open,
// and on a phone that held up the first chart by seconds. The index files are tiny; each .bin loads once, when needed.
const B2_NAMES = ['2m', 'fl', 'cr', 'cabo', 'chiapas', 'cancun', 'puntacana', 'stlucia', 'haw', 'cal', 'ncal', 'pnw', 'zaf', 'ken', 'moz', 'qld', 'nsw', 'vic', 'wa', 'cv', 'azo', 'can', 'esp', 'sey', 'cam', 'pan', 'hon', 'ven', 'ecu', 'brn', 'brs', 'per', 'chi', 'col', 'mxp', 'lee', 'bba', 'mad', 'mus', 'nz'];
const bathy2Meta = Promise.all(B2_NAMES.map((n) => fetch(`data/bathy_${n}.json`).then((r) => r.json()).then((m) => ({ ...m, n })).catch((e) => { console.warn('static bathy', n, e); return null; })))
  .then((a) => a.filter(Boolean));
const B2_BIN = new Map();
function bathy2Bin(m) {
  if (!B2_BIN.has(m.n)) B2_BIN.set(m.n, fetch(`data/bathy_${m.n}.bin`).then((r) => r.arrayBuffer()).then((b) => { BATHY2.push({ ...m, z: new Int16Array(b) }); }).catch((e) => console.warn('static bathy', m.n, e)));
  return B2_BIN.get(m.n);
}
async function bathy2For(win) {
  const ms = await bathy2Meta;
  const hit = ms.filter((b) => win.n >= b.lat0 && win.s <= b.lat0 + (b.ny - 1) * b.dlat && win.e >= b.lon0 && win.w <= b.lon0 + (b.nx - 1) * b.dlon);
  await Promise.all(hit.map(bathy2Bin));
}
function bathyFromStatic(win) {
  const top = (b) => b.lat0 + (b.ny - 1) * b.dlat, right = (b) => b.lon0 + (b.nx - 1) * b.dlon;
  let B = BATHY2.find((b) => win.s >= b.lat0 && win.w >= b.lon0 && win.n <= top(b) && win.e <= right(b));
  if (!B) {
    // a view that spills past a depth file's edge (open ocean or land beyond it): use the file covering most of it
    const ov = (b) => Math.max(0, Math.min(win.n, top(b)) - Math.max(win.s, b.lat0)) * Math.max(0, Math.min(win.e, right(b)) - Math.max(win.w, b.lon0));
    const area = (win.n - win.s) * (win.e - win.w), best = BATHY2.map((b) => [b, ov(b)]).sort((x, y) => y[1] - x[1])[0];
    if (!best || best[1] < 0.4 * area) return null;
    B = best[0];
    win = { ...win, s: Math.max(win.s, B.lat0), n: Math.min(win.n, top(B)), w: Math.max(win.w, B.lon0), e: Math.min(win.e, right(B)) };
  }
  const st = Math.max(1, Math.round((win.n - win.s) / B.dlat / 620) || 1);
  const j0 = Math.floor((win.s - B.lat0) / B.dlat), j1 = Math.min(B.ny - 1, Math.ceil((win.n - B.lat0) / B.dlat - 1e-6));   // v253: rounding put this one past the last row or column, which read the far side of the file (2,001 m deep in the desert behind Iquique)
  const i0 = Math.floor((win.w - B.lon0) / B.dlon), i1 = Math.min(B.nx - 1, Math.ceil((win.e - B.lon0) / B.dlon - 1e-6));
  const ny = Math.floor((j1 - j0) / st) + 1, nx = Math.floor((i1 - i0) / st) + 1, v = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = B.z[(j0 + j * st) * B.nx + i0 + i * st];
  return { nx, ny, v, lat0: B.lat0 + j0 * B.dlat, lon0: B.lon0 + i0 * B.dlon, dlat: B.dlat * st, dlon: B.dlon * st, times: [], date: null, win: { ...win, stride: Math.round((B.dlat * st) * 240), static: true } };
}
// Zoomed in with no sharp copy yet: never make the chart wait on NOAA for the seafloor (a cold ETOPO tile can take
// 20+ s or time out). Draw the built-in 2-minute depth now and swap in full resolution when it lands.
let bathyBg = null;
// v149: zoomed-in depth from our own 15-arc-second tiles (East Coast, Gulf, Florida, Bahamas). 1 x 1 degree each,
// 240 x 240 int16 meters, rows south -> north, each row delta-coded, gzipped. A view the tiles don't cover goes to NOAA.
const D15 = { idx: null, tiles: new Map() };
const d15Index = () => (D15.idx ||= fetch('data/depth15/index.json').then((r) => r.json()).then((j) => ({ ...j, have: new Set(j.tiles) })).catch(() => null));
function d15Tile(ix, k) {
  if (!D15.tiles.has(k)) D15.tiles.set(k, !ix.have.has(k) ? Promise.resolve(null) : fetch(`data/depth15/${k}.gz`).then((r) => { if (!r.ok) throw new Error(r.status); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); })
    .then((b) => { const d = new Int16Array(b), n = ix.n, z = new Int16Array(n * n); for (let j = 0; j < n; j++) { let acc = 0; for (let i = 0; i < n; i++) { acc += d[j * n + i]; z[j * n + i] = acc; } } return z; })
    .catch((e) => { D15.tiles.delete(k); throw e; }));
  return D15.tiles.get(k);
}
// v247: the picks read the sharp depth (15 arc-seconds, ~450 m) everywhere inside your run, whatever the zoom. Zoomed out, the chart
// is on 2-minute depth, an average over ~2 nm: on a wall it was far off (a golden tile spot listed at 144 fm is 68), and 27% of
// the bottom-fish picks were more than 20% out. Loads beside the other pick layers; until it lands the chart's depth stands in.
const RUND = { key: '', z: new Map(), n: 240 };
const runTiles = () => {
  const p = PORTS.find((x) => x[0] === S.home); if (!p) return null;
  const dl = (S.maxRun || 60) / 60 + 0.05, dlo = dl / Math.cos(p[1] * Math.PI / 180), L = [];
  for (let a = Math.floor(p[1] - dl); a < p[1] + dl; a++) for (let c = Math.floor(p[2] - dlo); c < p[2] + dlo; c++) L.push([Math.hypot(a + 0.5 - p[1], c + 0.5 - p[2]), `${a}_${((c + 540) % 360) - 180}`]);
  return L.sort((x, y) => x[0] - y[0]).slice(0, 48).map((x) => x[1]);       // nearest first; 48 covers a 150 nm run
};
async function loadRunDepth() {
  const L = runTiles(), key = L ? L.join() : ''; if (!L || RUND.key === key || typeof DecompressionStream === 'undefined') return;
  const ix = await d15Index(); if (!ix) return;
  const z = new Map(); await Promise.all(L.map((k) => d15Tile(ix, k).then((t) => { if (t) z.set(k, t); }, () => {})));
  const now = runTiles(); if (!now || now.join() !== key) return;             // you changed ports meanwhile
  RUND.z = z; RUND.n = ix.n; RUND.key = L.every((k) => !ix.have.has(k) || z.has(k)) ? key : key + '?';   // '?' = some failed: try again next time
}
function runDepth(la, lo) {
  if (!RUND.z.size) return NaN;
  const w = lo - 360 * Math.floor((lo + 180) / 360), a = Math.floor(la), c = Math.floor(w), t = RUND.z.get(`${a}_${c}`), n = RUND.n;
  return t ? t[Math.min(n - 1, Math.floor((la - a) * n)) * n + Math.min(n - 1, Math.floor((w - c) * n))] : NaN;
}
async function depth15For(win) {
  try {
    const ix = await d15Index(); if (!ix || typeof DecompressionStream === 'undefined') return null;
    // v151: every saved-chart zone now, and a view only has to touch the covered area (tiles that aren't there, land
    // or water past 2,000 fm, fill from the built-in 2-minute depth), so zoomed-in depth never has to ask NOAA
    if (!ix.boxes.some((b) => win.s < b.n && win.n > b.s && win.w < b.e && win.e > b.w)) return null;
    const keys = [];
    for (let a = Math.floor(win.s); a < win.n; a++) for (let c = Math.floor(win.w); c < win.e; c++) keys.push(`${a}_${c}`);
    if (keys.length > 90 || !keys.some((k) => ix.have.has(k))) return null;
    const one = (k) => d15Tile(ix, k);
    const got = new Map(); await Promise.all(keys.map((k) => one(k).then((z) => got.set(k, z))));
    await bathy2For(win); const coarse = bathyFromStatic(win);
    const n = ix.n, d = win.stride / 240, ny = Math.max(2, Math.round((win.n - win.s) / d) + 1), nx = Math.max(2, Math.round((win.e - win.w) / d) + 1), v = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const la = win.s + j * d, a = Math.floor(la), jj = Math.min(n - 1, Math.max(0, Math.round((la - a) * n - 0.5)));
      for (let i = 0; i < nx; i++) {
        const lo = win.w + i * d, c = Math.floor(lo), z = got.get(`${a}_${c}`);
        v[j * nx + i] = z ? z[jj * n + Math.min(n - 1, Math.max(0, Math.round((lo - c) * n - 0.5)))] : coarse ? sample(coarse, la, lo) : NaN;
      }
    }
    // v246: a view over two built-in boxes has no coarse copy, so the deep squares (no fine tile) stayed empty, and empty is
    // drawn as land: open ocean south of Madeira was a grey block. The global depth tiles cover them.
    if (v.some((x) => x !== x) && gtNew()) {
      const c = await gtGrid('depth', win, Math.max(4 / 240, d * 2), null).catch(() => null);
      if (c) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (v[k] !== v[k]) v[k] = sample(c, win.s + j * d, win.w + i * d); }
    }
    return { nx, ny, v, lat0: win.s, lon0: win.w, dlat: d, dlon: d, times: [], date: null, win };
  } catch (e) { console.warn('depth15', e); return null; }
}
// v151: zoomed-in MUR water temp from Breakline's own copy (prefetch.py run_mur1k, published with the saved charts):
// 1 x 1 degree tiles, 100 x 100 cells at lat + k/100, int16 hundredths of a degree C (32767 = none), rows south ->
// north, each row delta-coded, gzipped. East Coast, Gulf, Florida, Bahamas; newest 3 days. Anything else goes to NOAA.
const M1K = { idx: null, tiles: new Map() };
async function mur1kFor(win, date) {
  try {
    M1K.idx ||= fetch(`${LIVE_BASE}mur/index.json?t=${Math.floor(Date.now() / 600000)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const ix = await M1K.idx; if (!ix || typeof DecompressionStream === 'undefined') { M1K.idx = null; return null; }
    const days = Object.keys(ix.days || {}).filter((d) => ix.days[d].complete).sort();
    const day = date || days[days.length - 1];
    if (!day || !ix.days[day]?.complete) return null;
    // v165: any overlap counts (a deep-zoom view off Port Aransas runs past 98W onto land, which MUR leaves empty anyway)
    if (!ix.boxes.some((b) => win.s < b.n && win.n > b.s && win.w < b.e && win.e > b.w)) return null;
    const have = (ix.days[day].have ||= new Set(ix.days[day].tiles)), n = ix.n, tag = day.replace(/-/g, '');
    const keys = [];
    for (let a = Math.floor(win.s); a < win.n; a++) for (let c = Math.floor(win.w); c < win.e; c++) keys.push(`${a}_${c}`);
    if (keys.length > 60) return null;
    const one = (k) => {
      const id = `${tag}/${k}`;
      if (!M1K.tiles.has(id)) M1K.tiles.set(id, !have.has(k) ? Promise.resolve(null) : fetch(`${LIVE_BASE}mur/${id}.gz`).then((r) => { if (!r.ok) throw new Error(r.status); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); })
        .then((b) => { const d = new Int16Array(b), z = new Float32Array(n * n); for (let j = 0; j < n; j++) { let acc = 0; for (let i = 0; i < n; i++) { acc = (acc + d[j * n + i]) << 16 >> 16; z[j * n + i] = acc === 32767 ? NaN : SST_C(acc / 100); } } return z; })
        .catch((e) => { M1K.tiles.delete(id); throw e; }));
      return M1K.tiles.get(id);
    };
    const got = new Map(); await Promise.all(keys.map((k) => one(k).then((z) => got.set(k, z))));
    if (![...got.values()].some(Boolean)) return null;
    const d = 0.01 * win.stride, ny = Math.max(2, Math.round((win.n - win.s) / d) + 1), nx = Math.max(2, Math.round((win.e - win.w) / d) + 1), v = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const la = win.s + j * d, a = Math.floor(la + 1e-9), jj = Math.min(n - 1, Math.max(0, Math.round((la - a) * n)));
      for (let i = 0; i < nx; i++) {
        const lo = win.w + i * d, c = Math.floor(lo + 1e-9), z = got.get(`${a}_${c}`);
        v[j * nx + i] = z ? z[jj * n + Math.min(n - 1, Math.max(0, Math.round((lo - c) * n)))] : NaN;
      }
    }
    return { nx, ny, v, lat0: win.s, lon0: win.w, dlat: d, dlon: d, times: [`${day}T09:00:00.000Z`], date: day, win, own: true };
  } catch (e) { console.warn('mur1k', e); return null; }
}
// v167: global daily tiles (tiles.py), behind the breakline.globalTiles flag (?gt=1 on, ?gt=0 off). The same
// daily layers as today, for the whole ocean, from one set of value tiles per day: SST (MUR 1 km), gap-free
// chlorophyll and clarity (4 km), sea level and satellite currents (1/8 deg). Nothing hourly comes from here.
// Grid: zoom z cell = 0.01 * 2^(7 - z) deg, 128 x 128 cells a tile, tile (x, y) from lon -180 / lat -90, rows S->N,
// int16 value/scale (log10 first for log layers), 32767 = none, rows delta-coded, gzip. When a tile set is missing
// or the flag is off, the app takes exactly the path it took before (so turning the flag off is the rollback).
const GT_URL = 'https://breakline-tiles.tcsudbrink.workers.dev/';   // the tile Worker (Cloudflare R2 behind it)
const GT = { idx: null, meta: new Map(), tiles: new Map() };
{
  const m = location.search.match(/[?&]gt=([01])/);
  if (m) store.set('globalTilesV2', m[1] === '1');
}
const gtBase = () => (/^(localhost|127\.)/.test(location.hostname) ? 'gt/' : GT_URL);
// v174: on for everyone (parity passed 2026-12-08). ?gt=0 turns it off on a device (the old path is untouched); a new key,
// so devices that tested with ?gt=0 before the switch don't stay on the old path
const gtOn = () => !!gtBase() && store.get('globalTilesV2', true) !== false;
// v175: Fronts and depth from the global tiles too, behind their own switch until checked live (?gt2=1 on, ?gt2=0 off)
{
  const m = location.search.match(/[?&]gt2=([01])/);
  if (m) store.set('gtFrontsDepthV2', m[1] === '1');
}
// v186: on for everyone (checked live 2026-12-08). ?gt2=0 turns it off on a device; a new key, so a device that tested with
// ?gt2=0 before the switch doesn't stay off
const gtNew = () => gtOn() && store.get('gtFrontsDepthV2', true) !== false;
// app product -> tile layer, when that product's current source is the one the tiles carry
const GT_OF = { sst: () => S.src.sst === 'mur' && 'sst', chl: () => S.src.chl === 'cm_l4' && 'chl', zsd: () => 'zsd', ssh: () => 'sla' };
async function gtIndex() {
  GT.idx ||= fetch(`${gtBase()}index.json?t=${Math.floor(Date.now() / 600000)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const ix = await GT.idx; if (!ix) { GT.idx = null; return ix; }
  // v172: warm each layer's newest meta.json (about 1 KB each) so the first switch to a layer skips a round trip
  if (!GT.warmed) { GT.warmed = true; for (const [l, lay] of Object.entries(ix.layers || {})) { const d = Object.keys(lay.days || {}).sort().pop(); if (d) gtMeta(l, d).catch(() => {}); } }
  return ix;
}
async function gtMeta(layer, day) {
  const id = `${layer}/${day.replace(/-/g, '')}`, rev = (await gtIndex())?.layers?.[layer]?.days?.[day]?.rev, q = rev ? `?r=${rev}` : '';   // v216: a day built again
  if (!GT.meta.has(id)) GT.meta.set(id, fetch(`${gtBase()}${id}/meta.json${q}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((m) => {
    m.q = q;
    m.bits = {}; for (const [z, q] of Object.entries(m.zooms)) m.bits[z] = Uint8Array.from(atob(q.have), (c) => c.charCodeAt(0));
    return m;
  }).catch((e) => { GT.meta.delete(id); throw e; }));
  return GT.meta.get(id);
}
const gtHas = (m, z, x, y) => { const q = m.zooms[z], k = y * q.nx + x; return !!(m.bits[z][k >> 3] & (128 >> (k & 7))); };
function gtTile(m, layer, day, z, x, y) {
  const id = `${layer}/${day.replace(/-/g, '')}/${z}/${x}/${y}`;
  if (!GT.tiles.has(id)) {
    GT.tiles.set(id, !gtHas(m, z, x, y) ? Promise.resolve(null) : fetch(`${gtBase()}${id}.gz${m.q || ''}`).then((r) => { if (!r.ok) throw new Error(r.status); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); })
      .then((b) => {
        const d = new Int16Array(b), n = m.n, out = new Float32Array(n * n);
        for (let j = 0; j < n; j++) { let acc = 0; for (let i = 0; i < n; i++) { acc = (acc + d[j * n + i]) << 16 >> 16; const x2 = acc * m.scale; out[j * n + i] = acc === m.none ? NaN : m.log ? 10 ** x2 : x2; } }
        return out;
      })
      .catch((e) => { GT.tiles.delete(id); throw e; }));
    if (GT.tiles.size > 600) GT.tiles.delete(GT.tiles.keys().next().value);
  }
  return GT.tiles.get(id);
}
// The newest day the tiles hold for a layer (or the asked-for date, if it's there); null = not built
async function gtDay(layer, date) {
  // v215: a day Copernicus served blank got published with no tiles in it (sea height, currents, Fronts on Dec 9 2026)
  const ix = await gtIndex(), D = ix?.layers?.[layer]?.days || {}, days = Object.keys(D).filter((d) => D[d].tiles !== 0).sort();
  if (!days.length) return null;
  if (date) return days.includes(date) ? date : null;
  return days[days.length - 1];
}
// A day the tiles know is blank at the source: the day before it, when that one is there (else null)
async function gtGap(layer, date) {
  const lay = (await gtIndex())?.layers?.[layer]; if (!lay || !date) return null;
  if (lay.days?.[date]?.tiles !== 0 && !(lay.blank || []).includes(date)) return null;
  for (let k = 1; k <= 3; k++) { const d = await gtDay(layer, addDays(date, -k)); if (d) return d; }
  return null;
}
// v215 (round 13: stepping back to yesterday sent ~20 refused asks a layer to NASA, NOAA and Copernicus, and Analysis sat
// on "Loading"): a recent day the source hasn't posted yet. Returns the newest day that is out, from Breakline's own
// lists (the tile index and the saved charts), so nothing is asked of a server that will only say no.
async function postedBefore(prod) {
  const p = PRODUCTS[prod]; if (!S.date || !p || p.hourly || p.future || S.date < addDays(isoDate(new Date()), -3)) return null;
  const src = p.family ? curSrc(p.family) : null; if (src && !src.gap && !src.cm) return null;
  const layer = gtOn() && GT_OF[prod]?.(), gap = layer && await gtGap(layer, S.date).catch(() => null); if (gap) return gap;
  let newest = (layer && await gtDay(layer).catch(() => null)) || '';
  await preReady;
  const cm = src ? src.cm : p.cm, key = cm ? CM_SAVED[cm] : src ? `${p.family}/${S.src[p.family]}` : null;
  if (key && PRE?.items) for (const [k, e] of Object.entries(PRE.items)) if (e.file && e.time && k.includes(`/${key}/`)) { const d = e.time.slice(0, 10); if (d > newest) newest = d; }
  return newest && newest < S.date ? newest : null;
}
async function loadPosted(prod, win, day) {
  const p = PRODUCTS[prod], zone = PRE && preZoneAt(map.getCenter());
  // NOAA's blend often beats NASA's by a day: use it when Breakline already has that day saved
  if (prod === 'sst' && S.src.sst === 'mur' && zone && PRE.items[`${zone}/sst/geopolar/${S.date}`]?.file) { const sub = await murStandIn(win).catch(() => null); if (sub) return sub; }
  const gt = await gtForProd(prod, win, day).catch(() => null); if (gt) return { ...gt, asked: S.date };
  if (!zone) return null;
  const cm = p.family ? curSrc(p.family).cm : p.cm, id = cm ? `${zone}/${CM_SAVED[cm]}/latest` : `${zone}/${p.family}/${S.src[p.family]}/${day}`, e = PRE.items[id]?.file && preEntry(id);
  if (!e) return null;
  const g = await preGrid(e, p.family === 'sst' ? SST_C : p.family === 'chl' ? CHL : p.conv);
  return { ...g, win: { ...PRE_BOX[zone], pre: true, stride: 1 }, src: p.family ? S.src[p.family] : 'cmems', asked: S.date };
}
// A grid for a window from the tiles, in the product's display units (conv), at about `target` degrees a cell
async function gtGrid(layer, win, target, conv, date) {
  if (typeof DecompressionStream === 'undefined') return null;
  const day = await gtDay(layer, date); if (!day) return null;
  const m = await gtMeta(layer, day);
  let z = Math.max(0, Math.min(m.zmax, Math.ceil(7 - Math.log2(Math.max(target, 1e-4) / m.base) - 1e-9)));
  let c, S2, xs, ys;
  for (;; z--) {
    c = m.base * 2 ** (7 - z); S2 = m.n * c;
    xs = [Math.floor((win.w + 180) / S2), Math.floor((win.e + 180 - 1e-9) / S2)]; ys = [Math.max(0, Math.floor((win.s + 90) / S2)), Math.min(m.zooms[z].ny - 1, Math.floor((win.n + 90 - 1e-9) / S2))];
    if ((xs[1] - xs[0] + 1) * (ys[1] - ys[0] + 1) <= 48 || z === 0) break;
  }
  // v188: wrap by CELL, not by tile: 360 degrees isn't a whole number of tiles, so the last tile column runs past 180 and
  // wrapping tile x = nx to x = 0 put the water east of the dateline 3.5 degrees too far east (a hard step at 176.5 W)
  const n = m.n, Wc = Math.round(360 / c), wrapI = (I) => ((I % Wc) + Wc) % Wc;
  const j0 = Math.floor((win.s + 90) / c), j1 = Math.ceil((win.n + 90) / c) - 1, i0 = Math.floor((win.w + 180) / c), i1 = Math.ceil((win.e + 180) / c) - 1;
  const txs = new Set(); for (let I = i0; I <= i1; I++) txs.add(Math.floor(wrapI(I) / n));
  const want = [];
  for (let y = ys[0]; y <= ys[1]; y++) for (const x of txs) want.push([x, y]);
  if (!want.some(([x, y]) => gtHas(m, z, x, y))) return null;
  const got = new Map();
  await Promise.all(want.map(([x, y]) => gtTile(m, layer, day, z, x, y).then((t) => got.set(`${x}_${y}`, t))));
  const ny = Math.max(2, j1 - j0 + 1), nx = Math.max(2, i1 - i0 + 1), v = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const J = j0 + j, ty = Math.floor(J / n), jj = J - ty * n;
    for (let i = 0; i < nx; i++) {
      const I = wrapI(i0 + i), tx = Math.floor(I / n), t = got.get(`${tx}_${ty}`);
      const x = t ? t[jj * n + (I - tx * n)] : NaN;
      v[j * nx + i] = x === x && conv ? conv(x) : x;
    }
  }
  return { nx, ny, v, lat0: -90 + (j0 + 0.5) * c, lon0: -180 + (i0 + 0.5) * c, dlat: c, dlon: c, times: [m.time], date: day, win: { ...win, stride: 1 }, own: true, gt: true, via: 'Breakline global' };
}
async function gtNewer(prod, date) {
  const layer = GT_OF[prod]?.(); if (!layer || !gtOn() || S.date || !date) return false;
  const d = await gtDay(layer).catch(() => null); return !!d && d > String(date).slice(0, 10);
}
async function gtForProd(prod, win, day = S.date) {
  const layer = GT_OF[prod]?.(); if (!layer || !gtOn()) return null;
  const p = PRODUCTS[prod], g = await gtGrid(layer, win, p.res * (win.stride || 1), p.conv, day);
  if (g) g.src = p.family ? S.src[p.family] : null;
  return g;
}
// Satellite currents (Copernicus DUACS ugos/vgos) for `days` days ending at the newest (or pinned) day
async function gtCurrents(days, pinned) {
  if (!gtOn() || S.curSrc !== 'sat') return null;
  if (pinned) pinned = (await gtGap('ugos', pinned)) || pinned;
  const end = await gtDay('ugos', pinned); if (!end || !(await gtDay('vgos', end))) return null;
  const win = windowFor(0.125, 360), dates = Array.from({ length: days }, (_, k) => addDays(end, k - days + 1));
  const ok = (x) => (Math.abs(x) < 3 ? x : NaN);
  const pairs = [];
  for (const d of dates) {
    const have = (await gtDay('ugos', d)) && (await gtDay('vgos', d));
    pairs.push(have ? await Promise.all([gtGrid('ugos', win, 0.08, ok, d), gtGrid('vgos', win, 0.08, ok, d)]) : null);
  }
  const good = pairs.map((x, k) => (x && x[0] && x[1] ? k : -1)).filter((k) => k >= 0);
  if (!pairs[days - 1]?.[0] || good.length < Math.ceil(days / 2)) return null;
  const full = pairs.map((x, k) => (x && x[0] && x[1] ? x : pairs[good.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a))]));
  const g = full[days - 1][0];
  return { ...g, u: g.v, vv: full[days - 1][1].v, us: full.map((x) => x[0].v), vs: full.map((x) => x[1].v), date: end, via: 'Breakline global' };
}
// v175: Fronts from the global tiles (tiles.py ftle: this app's computeFtle, run on the server for the whole ocean at
// 0.02 degrees from the same currents tiles). Zoomed in past 0.02 degrees a cell, it draws first and the app's own
// sharper calculation replaces it once the 6 days of currents land.
// v216: Dec 10 2026's Fronts were built from a blank current day and came out 0 everywhere: a flat map is no map, use the day before
async function gtFronts(win, target, day) {
  for (let k = 0; k < 3; k++) {
    const d = k ? await gtDay('ftle', addDays(day, -1)) || (await gtGap('ftle', addDays(day, -1))) : day || (await gtDay('ftle')); if (!d) return null;
    const g = await gtGrid('ftle', win, target, null, d); if (g?.v.some((x) => x > 0.02)) return g;
    day = d;
  }
  return null;
}
async function gtFtle() {
  if (!gtNew()) return null;
  const b = map.getBounds().pad(0.15), step = Math.max(b.getNorth() - b.getSouth(), b.getEast() - b.getWest()) / 220;
  const g = await gtFronts({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }, step, S.date);
  if (g) g.fine = step >= 0.019;
  return g;
}
// v175: depth from the global tiles (NOAA ETOPO 2022, 15 arc-seconds; the same data the NOAA call below returns).
// Water deeper than 3,800 m and all-land tiles are only kept at 60 arc-seconds and coarser: fill those cells from there.
async function gtDepth(win) {
  if (!gtNew()) return null;
  const t = (win.stride || 1) / 240;
  let g = await gtGrid('depth', win, t, null);
  // v197: a view that's all deep water (or all land) has no fine tiles at all: the coarse ones cover it, rather than
  // falling through to NOAA's live ETOPO (which returns 503/504 at times)
  if (!g) { const c = await gtGrid('depth', win, Math.max(4 / 240, t * 2), null); return c ? { ...c, win } : null; }
  if (g.v.some((x) => x !== x)) {
    const c = await gtGrid('depth', win, Math.max(4 / 240, t * 2), null).catch(() => null);
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i; if (g.v[k] === g.v[k]) continue;
      const x = c ? sample(c, g.lat0 + j * g.dlat, g.lon0 + i * g.dlon) : NaN;
      g.v[k] = x === x ? x : 10;     // nothing at any zoom: land
    }
  }
  return { ...g, win };
}
// local testing only: a handle for the parity checks (never set on the live site)
if (/^(localhost|127\.)/.test(location.hostname)) window.__gt = { gtGrid, gtCurrents, windowFor, PRODUCTS, mur1kFor };
async function fillDepth(g, win) {
  const c = await gtGrid('depth', win, Math.max(4 / 240, g.dlat), null); if (!c) return null;
  const d = g.dlat, e = g.dlon, j0 = Math.ceil((g.lat0 - win.s) / d - 1e-6), i0 = Math.ceil((g.lon0 - win.w) / e - 1e-6);
  const lat0 = g.lat0 - Math.max(0, j0) * d, lon0 = g.lon0 - Math.max(0, i0) * e;      // same cells as the built-in file, so its part doesn't move
  const ny = Math.ceil((win.n - lat0) / d - 1e-6) + 1, nx = Math.ceil((win.e - lon0) / e - 1e-6) + 1, v = new Float32Array(nx * ny);
  const J = Math.max(0, j0), I = Math.max(0, i0);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j - J, b = i - I, x = a >= 0 && a < g.ny && b >= 0 && b < g.nx ? g.v[a * g.nx + b] : sample(c, lat0 + j * d, lon0 + i * e);
    v[j * nx + i] = x === x ? x : 10;     // no depth at any zoom: land
  }
  return { ...g, nx, ny, v, lat0, lon0, win: { ...win, stride: g.win.stride, static: true } };
}
async function loadBathy(onSharp) {
  await contourReady();
  const win = windowFor(1 / 240, 620, 0.5);
  let g = null;
  if (map.getZoom() < 9) {
    await bathy2For(win); g = bathyFromStatic(win);
    // v252: a built-in file that covers only part of the view left the rest empty, and empty is drawn as land (water off
    // Buenaventura east of 77.5 W). Draw it now, and fill the rest from the global depth tiles as soon as they land.
    const key = `fill:${win.s},${win.n},${win.w},${win.e}`;
    if (g && gtNew() && bathyBg !== key && (g.win.s > win.s || g.win.n < win.n || g.win.w > win.w || g.win.e < win.e)) {
      const part = g; bathyBg = key;
      fillDepth(part, win).then((f) => { if (bathyBg !== key) return; bathyBg = null; if (f) { useBathy(f); onSharp?.(); } })
        .catch((e) => { console.warn('depth fill', e); if (bathyBg === key) bathyBg = null; });
    }
  }
  if (!g) {
    const hit = await sharpGet('depth');
    if (hit) g = hit.g;
    else {
      await bathy2For(win); const quick = bathyFromStatic(win);
      // with the built-in depth to fall back on, take the NOAA tiles that land within 8 s and fill the rest from it
      const own = await depth15For(win);
      if (own) { useBathy(own); return; }
      const gd = await gtDepth(win).catch((e) => { console.warn('global tile depth', e); return null; });
      if (gd) { useBathy(gd); return; }
      const sharp = () => loadTiled((t) => `/erddap/pfeg/griddap/ETOPO_2022_v1_15s.asc?${q(`z[${latRange(t, true)}][${lonRange(t)}]`)}`, win, 1 / 240, 'z', undefined, quick ? 8000 : 0)
        .then((s) => {
          s.win = win; sharpPut('depth', s);
          if (s.partial && quick) for (let j = 0; j < s.ny; j++) for (let i = 0; i < s.nx; i++) { const k = j * s.nx + i; if (s.v[k] !== s.v[k]) s.v[k] = sample(quick, s.lat0 + j * s.dlat, s.lon0 + i * s.dlon); }
          return s;
        });
      if (!quick) g = await sharp();
      else {
        g = quick;
        const key = `${win.s},${win.n},${win.w},${win.e}`;
        if (bathyBg !== key) {
          bathyBg = key;
          sharp().then((s) => { if (bathyBg !== key) return; bathyBg = null; useBathy(s); onSharp?.(); })
            .catch((e) => { console.warn('sharp depth', e); if (bathyBg === key) bathyBg = null; });
        }
      }
    }
  }
  useBathy(g);
}
function useBathy(g) {
  const vals = Float64Array.from(g.v, (x) => (x !== x ? 0 : x));
  S.geo.land = contourRings(g, vals, [0])[0].rings;
  const fms = [...DEPTHS_INSHORE, ...DEPTHS_MAJOR, ...DEPTHS_MINOR];
  S.geo.depth = contourRings(g, vals, fms.map((f) => -f * FATHOM)).map((c) => ({ fm: Math.round(-c.value / FATHOM), rings: c.rings }));
  // Hillshade (sun from the northwest, exaggerated so the seafloor reads)
  const sh = new Float32Array(g.nx * g.ny).fill(NaN), az = 315 * Math.PI / 180, alt = 45 * Math.PI / 180;
  for (let j = 1; j < g.ny - 1; j++) {
    const lat = g.lat0 + j * g.dlat, dx = g.dlon * 111320 * Math.cos(lat * Math.PI / 180), dy = g.dlat * 111320;
    for (let i = 1; i < g.nx - 1; i++) {
      const k = j * g.nx + i, ex = g.v[k] < 0 ? 12 : 3;
      const zx = (vals[k + 1] - vals[k - 1]) / (2 * dx) * ex, zy = (vals[k + g.nx] - vals[k - g.nx]) / (2 * dy) * ex;
      const slope = Math.atan(Math.hypot(zx, zy)), aspect = Math.atan2(zy, -zx);
      sh[k] = clamp(Math.cos(alt) * Math.cos(slope) + Math.sin(alt) * Math.sin(slope) * Math.cos(az - aspect), 0, 1);
    }
  }
  S.data.bathy = g; S.data.shade = { ...g, v: sh };
  S.data.bottom = g;
}

// Satellite geostrophic currents: Copernicus DUACS (daily, ~14 km, current to today) first, NOAA blended as backup
async function loadCurrents(days = 1, latest = false) {
  // HYCOM / RTOFS: the newest model run, from Breakline's saved copy (refreshed every 3 h)
  if (S.curSrc !== 'sat' && days === 1 && !S.date) {
    const m = await preModelCurrents(S.curSrc).catch((e) => { console.warn(S.curSrc, e); return null; });
    if (m) return m;
    status(`${CUR_SRC[S.curSrc]} isn't saved for this area yet; showing satellite currents.`, true);
  }
  // v153: Copernicus often answers its newest day with blank tiles for a few hours (cmLatest only checks one
  // zoomed-out tile), and named dates skip loadCmems' own fill-from-yesterday. So if the newest day comes back blank,
  // step back a day once before giving up on Copernicus (that was the "Copernicus keeps failing" in round 4).
  const pinned = S.date && !latest;
  // v157 (round 6: Fronts stuck on "2 days old"): Breakline's own 7-day copy of the Copernicus currents
  // (prefetch.py run_cmcur) comes first. It's current to within a day of Copernicus' newest, loads in well under a
  // second, and doesn't care whether Copernicus is answering 500s right now. Live Copernicus only when the copy is
  // older than yesterday, doesn't cover the view, or doesn't have the date asked for.
  { const gt = await gtCurrents(days, pinned ? S.date : null).catch((e) => { console.warn('global tile currents', e); return null; }); if (gt) return gt; }
  const own = await preCmCurrents(days, pinned ? S.date : null).catch((e) => { console.warn('saved Copernicus currents', e); return null; });
  if (own && (pinned || own.date >= addDays(isoDate(new Date()), -1))) return own;
  for (let back = 0; back < (pinned ? 1 : 2); back++) {
    try {
      const win = windowFor(0.125, 360), end = addDays(pinned ? S.date : await cmLatest(CM.ugos), -back);
      const dates = Array.from({ length: days }, (_, k) => addDays(end, k - days + 1));
      const ok = (x) => (Math.abs(x) < 3 ? x : NaN);
      // a single blank day inside the window (Copernicus skipped Dec 6 2026 for the Atlantic) used to sink the whole
      // 6-day Fronts load: borrow that day from its nearest good neighbour instead, as long as most days are there
      const got = await Promise.allSettled(dates.map((d) => Promise.all([loadCmems(CM.ugos, win, d), loadCmems(CM.vgos, win, d)])));
      const good = got.map((r, k) => (r.status === 'fulfilled' ? k : -1)).filter((k) => k >= 0);
      if (!good.length || good.length < Math.ceil(days / 2) || (days === 1 && got[0].status !== 'fulfilled')) throw got.find((r) => r.status === 'rejected')?.reason || new Error('Copernicus tiles failed');
      if (got[days - 1].status !== 'fulfilled') throw got[days - 1].reason;   // the newest day must be real
      const pairs = got.map((r, k) => (r.status === 'fulfilled' ? r.value : got[good.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a))].value));
      const us = pairs.map((pp) => pp[0].v.map(ok)), vs = pairs.map((pp) => pp[1].v.map(ok)), g = pairs[pairs.length - 1][0];
      if (back) { CM_LATEST[CM.ugos.layer] = CM_LATEST[CM.vgos.layer] = { day: end, t: Date.now() }; }
      return { ...g, win: { ...win, stride: 1 }, u: us[us.length - 1], vv: vs[vs.length - 1], us, vs, date: end, via: 'Copernicus' };
    } catch (e) { console.warn(back || pinned ? (own ? 'Copernicus currents failed, using the saved copy' : 'Copernicus currents failed, trying NOAA') : 'Copernicus newest day not ready, trying the day before', e?.message || e); }
  }
  if (own) return own;                         // an older saved Copernicus day still beats NOAA's blend (~2 days behind)
  try { return await loadCurrentsNoaa(days, latest); }
  catch (e) { const c = await preCurrents().catch(() => null); if (c) return c; throw e; }
}
async function preModelCurrents(src, zone = preZoneAt(map.getCenter())) {
  await preReady; if (!PRE || !zone) return null;
  const eu = preEntry(`${zone}/cur/${src}_u/latest`), ev = preEntry(`${zone}/cur/${src}_v/latest`);
  if (!eu?.file || !ev?.file) return null;
  const ok = (x) => (Math.abs(x) < 2.4 ? x : NaN), [gu, gv] = await Promise.all([preGrid(eu, ok), preGrid(ev, ok)]);
  return { ...gu, win: { ...PRE_BOX[zone], pre: true, stride: 1 }, u: gu.v, vv: gv.v, us: [gu.v], vs: [gv.v], src, model: src, date: eu.time.slice(0, 10), time: eu.time };
}
// Satellite currents from Breakline's saved copy (one day, ~15 nm): used when both live sources are down, and by Find your water
async function preCurrents(zone = preZoneAt(map.getCenter())) {
  await preReady; if (!PRE || !zone) return null;
  const eu = preEntry(`${zone}/cur/u/latest`), ev = preEntry(`${zone}/cur/v/latest`);
  if (!eu?.file || !ev?.file) return null;
  const ok = (x) => (Math.abs(x) < 2.4 ? x : NaN), [gu, gv] = await Promise.all([preGrid(eu, ok), preGrid(ev, ok)]);
  return { ...gu, win: { ...PRE_BOX[zone], pre: true, stride: 1 }, u: gu.v, vv: gv.v, us: [gu.v], vs: [gv.v], backup: true };
}
// v157: Breakline's own day-by-day copy of the Copernicus satellite currents (prefetch.py run_cmcur), for the zone
// holding the whole view. end = a named date, else the newest day that isn't flagged unfinished. A day missing inside
// the window borrows its nearest neighbour, as the live read does, as long as most days are there.
async function preCmCurrents(days = 1, date = null) {
  await preReady; if (!PRE?.items) return null;
  const b = map.getBounds(), box = PRE.zones || PRE_BOX;
  const hasCm = (z) => Object.keys(PRE.items).some((k) => k.startsWith(`${z}/cur/cmu/`) && PRE.items[k].file);
  // v163 (UAT R9: Fronts made 50-100 Copernicus tile asks in Texas/Hawaii): a view a little wider than any zone (a wide
  // screen in Texas reaches past the East zone's -98) used to go live; use the zone under the middle of the chart instead
  const zone = Object.keys(box).filter((z) => b.getSouth() >= box[z].s && b.getNorth() <= box[z].n && b.getWest() >= box[z].w && b.getEast() <= box[z].e && hasCm(z))
    .sort((a, c) => (box[a].n - box[a].s) * (box[a].e - box[a].w) - (box[c].n - box[c].s) * (box[c].e - box[c].w))[0] || [preZoneAt(map.getCenter())].find((z) => z && hasCm(z));
  if (!zone) return null;
  const pre = `${zone}/cur/cmu/`, ent = (d, p = 'cmu') => PRE.items[`${zone}/cur/${p}/${d}`];
  const have = Object.keys(PRE.items).filter((k) => k.startsWith(pre) && PRE.items[k].file && ent(k.slice(pre.length), 'cmv')?.file).map((k) => k.slice(pre.length)).sort();
  if (!have.length) return null;
  const done = have.filter((d) => !ent(d).inc);
  const end = date || (done.length && done[done.length - 1] >= addDays(have[have.length - 1], -1) ? done[done.length - 1] : have[have.length - 1]);
  if (!have.includes(end)) return null;
  const dates = Array.from({ length: days }, (_, k) => addDays(end, k - days + 1));
  const ok = (x) => (Math.abs(x) < 2.4 ? x : NaN);
  const got = await Promise.all(dates.map((d) => (have.includes(d) ? Promise.all([preGrid(ent(d), ok), preGrid(ent(d, 'cmv'), ok)]).catch(() => null) : null)));
  const good = got.map((g, k) => (g ? k : -1)).filter((k) => k >= 0);
  if (!got[days - 1] || good.length < Math.ceil(days / 2)) return null;
  const pairs = got.map((g, k) => g || got[good.reduce((a, c) => (Math.abs(c - k) < Math.abs(a - k) ? c : a))]);
  const g = pairs[days - 1][0];
  return { ...g, win: { ...box[zone], pre: true, stride: 1 }, u: g.v, vv: pairs[days - 1][1].v, us: pairs.map((p) => p[0].v), vs: pairs.map((p) => p[1].v), date: end, via: 'Copernicus (Breakline copy)' };
}
async function loadCurrentsNoaa(days = 1, latest = false) {
  const win = windowFor(0.25, 999), day = latest ? null : S.date, t = day ? `${day}T12:00:00Z` : null;
  const tq = days > 1 ? (t ? `(${addDays(day, -days + 1)}T00:00:00Z):1:(${t})` : `last-${days - 1}:1:last`) : `(${t || 'last'})`;
  const ok = (x) => (Math.abs(x) < 3 ? x : NaN);
  const qv = (v) => `${v}[${tq}][${latRange(win, true)}][${lonRange(win)}]`;
  let text;
  try { text = await getText(`/erddap/cw/griddap/noaacwBLENDEDNRTcurrentsDaily.asc?${q(`${qv('u_current')},${qv('v_current')}`)}`); }
  catch (e) { if (!day) throw e; return loadCurrentsNoaa(days, true); }
  const sec = parseAsc(text), u = toGrid(sec, 'u_current', ok, true), v = toGrid(sec, 'v_current', ok, true);
  return { ...u, win, u: u.v, vv: v.v, us: u.slices, vs: v.slices };
}

// Backward finite-time Lyapunov exponent from the last 6 days of geostrophic currents.
// Ridges = attracting fronts where water (and bait, weed, temperature breaks) converge.
function computeFtle(c) {
  const days = c.us.length, T = (days - 1) * 86400; if (days < 2) throw new Error('need several days of currents');
  const b = map.getBounds().pad(0.15), N = 220;
  const s = Math.max(c.lat0, b.getSouth()), n = Math.min(c.lat0 + (c.ny - 1) * c.dlat, b.getNorth());
  const w = Math.max(c.lon0, b.getWest()), e = Math.min(c.lon0 + (c.nx - 1) * c.dlon, b.getEast());
  const step = Math.max((n - s), (e - w)) / N, ny = Math.max(2, Math.round((n - s) / step)), nx = Math.max(2, Math.round((e - w) / step));
  const X = new Float64Array(nx * ny), Y = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { Y[j * nx + i] = s + j * step; X[j * nx + i] = w + i * step; }
  const vel = (lat, lon, tt) => {   // tt in seconds from the first frame
    const f = clamp(tt / 86400, 0, days - 1), k = Math.min(days - 2, Math.floor(f)), a = f - k;
    const u0 = sample(c, lat, lon, c.us[k]), u1 = sample(c, lat, lon, c.us[k + 1]);
    const v0 = sample(c, lat, lon, c.vs[k]), v1 = sample(c, lat, lon, c.vs[k + 1]);
    const u = u0 + (u1 - u0) * a, v = v0 + (v1 - v0) * a;
    if (u !== u || v !== v) return null;
    return [v / 111320, u / (111320 * Math.cos(lat * Math.PI / 180))];
  };
  const dt = -3 * 3600, steps = Math.round(T / -dt);
  for (let p = 0; p < X.length; p++) {
    let la = Y[p], lo = X[p], tt = T;
    for (let k = 0; k < steps; k++) {
      const k1 = vel(la, lo, tt); if (!k1) break;
      const k2 = vel(la + k1[0] * dt / 2, lo + k1[1] * dt / 2, tt + dt / 2); if (!k2) break;
      const k3 = vel(la + k2[0] * dt / 2, lo + k2[1] * dt / 2, tt + dt / 2); if (!k3) break;
      const k4 = vel(la + k3[0] * dt, lo + k3[1] * dt, tt + dt); if (!k4) break;
      la += dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]); lo += dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]); tt += dt;
    }
    Y[p] = la; X[p] = lo;
  }
  const out = new Float32Array(nx * ny).fill(NaN), d0 = 2 * step, Td = T / 86400;
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i, cl = Math.cos((s + j * step) * Math.PI / 180);
    if (sample(c, s + j * step, w + i * step, c.us[days - 1]) !== sample(c, s + j * step, w + i * step, c.us[days - 1])) continue;
    const a = (X[k + 1] - X[k - 1]) * cl / d0 / cl, bb = (X[k + nx] - X[k - nx]) * cl / d0;
    const cc = (Y[k + 1] - Y[k - 1]) / d0 / cl, dd = (Y[k + nx] - Y[k - nx]) / d0;
    // Cauchy-Green tensor C = F^T F, largest eigenvalue
    const c11 = a * a + cc * cc, c12 = a * bb + cc * dd, c22 = bb * bb + dd * dd;
    const tr = c11 + c22, det = c11 * c22 - c12 * c12, lmax = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det));
    if (lmax > 0) out[k] = Math.log(Math.sqrt(lmax)) / Td;
  }
  return { nx, ny, lat0: s, lon0: w, dlat: step, dlon: step, v: out, date: c.date, win: c.win };
}

// HF radar surface currents (IOOS, hourly). 6 km normally, 1 km when zoomed in. Newest of the last 3 hours per cell.
const HF = { lat: [21.74, 46.49], lon: [-97.88, -57.2] };
// v154: NOAA's West Coast ERDDAP keeps dropping and re-adding its HF radar datasets (Dec 7 2026: 'ucsdHfrE6' gone,
// then 'ucsdHfrE6_Lon0360' listed and gone again within the hour; only the 1 km 'ucsdHfrE1' stayed). Try a short
// list in order and remember the first one that answers. L = 360 for the 0-360 longitude copies.
// v156 (round 5: four 404s on every load): the 6 km ids are gone for good, so they're dropped; the working id is kept
// on the device for 12 h, so a page load asks for that one first instead of walking the list again.
// UAT R7: zoomed in, the 1 km ask walked three ids on every reload (404/403/504). It now tries one id, and a failure
// skips the 1 km detail for an hour on this device (hfSkip), so a reload doesn't ask again; the saved map still shows.
const HF_IDS = { lo: [['ucsdHfrE2', 0], ['ucsdHfrE1', 0], ['ucsdHfrE1_Lon0360', 360]], hi: [['ucsdHfrE1', 0]] };
const hfSkip = (k, ms) => { try { if (ms) localStorage.setItem(`breakline.hfskip.${k}`, String(Date.now() + ms)); return +localStorage.getItem(`breakline.hfskip.${k}`) || 0; } catch (e) { return 0; } };
const HF_OK = (() => { try { const o = JSON.parse(localStorage.getItem('breakline.hfid') || '{}'); return o.at > Date.now() - 12 * 3600e3 ? o.ids || {} : {}; } catch (e) { return {}; } })();
const hfRemember = () => { try { localStorage.setItem('breakline.hfid', JSON.stringify({ at: Date.now(), ids: HF_OK })); } catch (e) { /* private mode */ } };
// v157 (round 6: NOAA answered Breakline's server with its blacklist page again, so HF radar never loaded): the
// 6 km-spaced map now comes from Breakline's own copy (prefetch.py run_hf, East Coast + Gulf, checked hourly), and the
// browser only asks NOAA (through the proxy) when the copy is missing or more than 6 hours older than NOAA's usual lag,
// or for the 1 km detail when zoomed in. NOAA's HF maps themselves run several hours behind.
async function preHF() {
  await preReady; if (!PRE?.items) return null;
  const c = map.getCenter(), box = PRE.zones || PRE_BOX;
  const zone = Object.keys(box).filter((z) => PRE.items[`${z}/hf/u/latest`]?.file && c.lat >= box[z].s && c.lat <= box[z].n && c.lng >= box[z].w && c.lng <= box[z].e)
    .sort((a, d) => (box[a].n - box[a].s) * (box[a].e - box[a].w) - (box[d].n - box[d].s) * (box[d].e - box[d].w))[0];
  if (!zone) return null;
  const eu = PRE.items[`${zone}/hf/u/latest`], ev = PRE.items[`${zone}/hf/v/latest`]; if (!ev?.file) return null;
  const ok = (x) => (Math.abs(x) < 2.4 ? x : NaN), [gu, gv] = await Promise.all([preGrid(eu, ok), preGrid(ev, ok)]);
  return { ...gu, u: gu.v, vv: gv.v, slices: null, win: { ...box[zone], pre: true, stride: 1, hi: false }, time: eu.time, hfId: `${eu.src || 'HF'} (Breakline copy)`, ageH: (Date.now() - Date.parse(eu.time)) / 3600e3 };
}
// v165 (spec: no ucsdHfr* calls from the app at all): HF radar is Breakline's own hourly copy only (east_hf_*, fl_hf_*).
// No copy here, or a past date: no HF layer. loadHFLive stays for reference but nothing calls it.
async function loadHF(hi = false) {
  if (hi || S.date) return null;
  return preHF();
}
async function loadHFLive(hi = false) {
  const res = hi ? 0.009 : 0.055, w = windowFor(res, 320), key = hi ? 'hi' : 'lo';
  const s = Math.max(w.s, HF.lat[0]), n = Math.min(w.n, HF.lat[1]), we = Math.max(w.w, HF.lon[0]), ee = Math.min(w.e, HF.lon[1]);
  if (s >= n || we >= ee) return null;
  const tq = S.date ? `(${S.date}T10:00:00Z):1:(${S.date}T12:00:00Z)` : 'last-2:1:last';
  const list = HF_OK[key] ? [HF_OK[key], ...HF_IDS[key].filter((x) => x[0] !== HF_OK[key][0])] : HF_IDS[key];
  let last;
  for (const [id, L] of list) {
    // the 1 km grid standing in for the 6 km one: thin it so the request stays the same size
    const st = !hi && id.startsWith('ucsdHfrE1') ? Math.max(1, Math.round(w.stride * res / 0.009)) : !hi && id.startsWith('ucsdHfrE2') ? Math.max(1, Math.round(w.stride * res / 0.018)) : w.stride;
    const box = `[(${s}):${st}:(${n})][(${we + L}):${st}:(${ee + L})]`;
    let text;
    try { text = await getText(`/erddap/pfeg/griddap/${id}.asc?${q(`water_u[${tq}]${box},water_v[${tq}]${box}`)}`); }
    catch (e) { last = e; if (/isn't answering|is down right now|backing off/i.test(e.message || '')) break; continue; }   // a down server: don't walk the list
    if (HF_OK[key]?.[0] !== id) { HF_OK[key] = [id, L]; hfRemember(); }
    const sec = parseAsc(text);
    const ok = (x) => (Math.abs(x) < 4 ? x : NaN);
    const u = toGrid(sec, 'water_u', ok, true), v = toGrid(sec, 'water_v', ok, true);
    const newest = (g) => { const out = g.slices[g.slices.length - 1].slice(); for (let k = g.slices.length - 2; k >= 0; k--) for (let i = 0; i < out.length; i++) if (out[i] !== out[i]) out[i] = g.slices[k][i]; return out; };
    return { ...u, lon0: u.lon0 - L, u: newest(u), vv: newest(v), slices: null, win: { ...w, hi }, time: u.times[u.times.length - 1], hfId: id };
  }
  throw last || new Error('HF radar unavailable');
}
function hfCovers() {
  const ok = (h, res) => h !== undefined && (h === null || covers(h, res, 320));
  return ok(S.data.hf, 0.055);                 // v165: no 1 km layer any more
}

// Currents chart: speed (knots) on a fine grid over the view, from curAt()
function buildCurGrid() {
  const b = map.getBounds().pad(0.2), step = Math.max((b.getNorth() - b.getSouth()) / 260, S.data.hf1 && map.getZoom() >= 9 ? 0.006 : S.data.hf ? 0.02 : 0.04);
  const ny = Math.max(2, Math.round((b.getNorth() - b.getSouth()) / step)), nx = Math.max(2, Math.round((b.getEast() - b.getWest()) / step));
  const v = new Float32Array(nx * ny).fill(NaN), g = { nx, ny, lat0: b.getSouth(), lon0: b.getWest(), dlat: step, dlon: step, v };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const la = g.lat0 + j * step, lo = g.lon0 + i * step, z = sample(S.data.bathy, la, lo);
    if (z === z && z > 0) continue;
    const c = curAt(la, lo); if (c) v[j * nx + i] = Math.hypot(c[0], c[1]) * 1.94384;
  }
  g.date = S.data.hf?.time?.slice(0, 10) || S.data.curb?.date; g.time = S.data.hf?.time;
  S.data.cur = g;
}

// ---------- Where to fish ----------
// Temperature windows (°F): [hard min, ideal min, ideal max, hard max], plus minimum depth (fm) and what structure matters most
// ocean: 'atl' (Atlantic, Gulf, Caribbean), 'pac' (Eastern Pacific), or both
// v218 (Tyler: "deep dive into scientific research ... double check the scores"): windows checked against tagging, catch and
// survey studies; sources and what is still thin are in docs/fish-score-science.md. Change a number there and here together.
const SPECIES = {
  yellowfin: { label: 'Yellowfin tuna', ocean: 'both', t: [65, 71, 84, 89], tp: [72, 76, 86, 90], fm: 40, w: { brk: 0.35, chl: 0.2, bot: 0.25, eddy: 0.1 } },   // v228: tunas' eddy edges count half as much: studies find the warm or cold side matters, and it differs by region
  bigeye: { label: 'Bigeye tuna', ocean: 'both', t: [60, 66, 79, 84], fm: 100, w: { brk: 0.3, chl: 0.1, bot: 0.4, eddy: 0.1 } },
  bluefin: { label: 'Bluefin tuna', ocean: ['atl', 'eatl'], t: [50, 57, 72, 80], fm: 15, w: { brk: 0.35, chl: 0.3, bot: 0.2, eddy: 0.08 } },
  mahi: { label: 'Mahi', ocean: ['atl', 'eatl', 'haw', 'aus', 'ind'], t: [66, 73, 84, 90], fm: 20, w: { brk: 0.45, chl: 0.2, bot: 0.1, eddy: 0.25 } },
  white: { label: 'White marlin', ocean: ['atl', 'eatl'], t: [68, 73, 84, 88], fm: 40, w: { brk: 0.35, chl: 0.25, bot: 0.25, eddy: 0.15 } },
  blue: { label: 'Blue marlin', ocean: ['atl', 'eatl'], t: [72, 76, 87, 91], fm: 100, w: { brk: 0.35, chl: 0.1, bot: 0.25, eddy: 0.3 } },   // v228: tagged fish spent most of their time at 82-84 F (Goodyear 2008); 84 used to be where points started coming off
  sailA: { label: 'Sailfish', ocean: ['atl', 'eatl'], t: [71, 76, 84, 90], fm: 15, w: { brk: 0.4, chl: 0.25, bot: 0.25, eddy: 0.1 } },
  blackfin: { label: 'Blackfin tuna', ocean: 'atl', t: [66, 72, 83, 89], fm: 20, w: { brk: 0.35, chl: 0.2, bot: 0.35, eddy: 0.1 } },
  wahoo: { label: 'Wahoo', ocean: 'both', t: [66, 71, 82, 87], tp: [68, 73, 84, 89], fm: 30, w: { brk: 0.35, chl: 0.15, bot: 0.35, eddy: 0.15 } },
  // Nearshore + wreck fish (Dec 2026). Temps are anglers' rules of thumb (Saltwater Sportsman / Stearns table, NOAA, NC Sea Grant, FWC).
  kingmack: { label: 'King mackerel', ocean: 'atl', t: [65, 69, 82, 88], fm: 5, w: { brk: 0.35, chl: 0.25, bot: 0.35, eddy: 0.05 } },
  spanish: { label: 'Spanish mackerel', ocean: 'atl', t: [62, 70, 82, 92], fm: 2, w: { brk: 0.35, chl: 0.35, bot: 0.25, eddy: 0.05 } },
  cobia: { label: 'Cobia', ocean: 'atl', t: [63, 68, 84, 89], fm: 3, w: { brk: 0.25, chl: 0.2, bot: 0.5, eddy: 0.05 } },
  amberjack: { label: 'Greater amberjack', ocean: 'atl', t: [58, 64, 86, 90], fm: 10, surfW: 0.15, coldS: true, w: { brk: 0.1, chl: 0.05, bot: 0.35, eddy: 0, hard: 0.5 } },   // coldS (v237): hot surface water barely counts, but cold surface water counts in full, our call to stay careful: it was picking 52-57 F water off New England. v228: a reef and wreck fish; 82 F surface water used to score zero, in a Gulf summer (caught and tagged there Aug-Sep: Jackson 2018, Boyle 2022)
  falsealb: { label: 'False albacore (little tunny)', ocean: 'atl', t: [60, 67, 84, 89], fm: 3, w: { brk: 0.4, chl: 0.3, bot: 0.25, eddy: 0.05 } },
  bonito: { label: 'Atlantic bonito', ocean: 'atl', t: [60, 65, 75, 79], fm: 3, w: { brk: 0.4, chl: 0.3, bot: 0.25, eddy: 0.05 } },
  mako: { label: 'Mako shark', ocean: ['atl', 'cal'], t: [58, 64, 80, 86], fm: 20, w: { brk: 0.5, chl: 0.25, bot: 0.15, eddy: 0.1 } },
  // Eastern Pacific (Cabo, Mexico Pacific, Central America)
  dorado: { label: 'Dorado', ocean: ['pac', 'cal'], t: [66, 75, 84, 90], fm: 20, w: { brk: 0.45, chl: 0.2, bot: 0.1, eddy: 0.25 } },
  striped: { label: 'Striped marlin', ocean: ['pac', 'cal', 'haw', 'aus', 'ind'], t: [62, 69, 81, 87], fm: 50, w: { brk: 0.4, chl: 0.25, bot: 0.25, eddy: 0.1 } },
  blueP: { label: 'Blue marlin', ocean: ['pac', 'haw', 'aus', 'ind'], t: [74, 77, 86, 90], fm: 100, w: { brk: 0.35, chl: 0.1, bot: 0.25, eddy: 0.3 } },
  black: { label: 'Black marlin', ocean: ['pac', 'aus', 'ind'], t: [75, 78, 85, 89], fm: 30, w: { brk: 0.3, chl: 0.2, bot: 0.4, eddy: 0.1 } },
  sailP: { label: 'Sailfish', ocean: ['pac', 'aus', 'ind'], t: [77, 80, 88, 91], fm: 20, w: { brk: 0.4, chl: 0.3, bot: 0.2, eddy: 0.1 } },
  // Hawaii, California, Australia, Africa (v52)
  spear: { label: 'Shortbill spearfish', ocean: ['haw'], t: [72, 75, 82, 86], fm: 100, w: { brk: 0.35, chl: 0.15, bot: 0.3, eddy: 0.2 } },
  bluefinP: { label: 'Pacific bluefin', ocean: ['cal'], t: [55, 62, 70, 77], fm: 40, w: { brk: 0.35, chl: 0.3, bot: 0.2, eddy: 0.15 } },
  yellowtail: { label: 'Yellowtail (kingfish)', ocean: ['cal', 'aus'], t: [57, 63, 74, 79], fm: 15, w: { brk: 0.25, chl: 0.25, bot: 0.45, eddy: 0.05 } },
  albacore: { label: 'Albacore', ocean: ['cal', 'haw', 'aus', 'ind', 'eatl'], t: [54, 59, 68, 71], fm: 100, w: { brk: 0.45, chl: 0.25, bot: 0.1, eddy: 0.2 } },
  sbt: { label: 'Southern bluefin', ocean: ['aus'], t: [55, 61, 71, 75], fm: 20, w: { brk: 0.35, chl: 0.3, bot: 0.25, eddy: 0.1 } },
  // Swordfish, two ways. Daytime: baits on the bottom in 250-400 fm, so it's nearly all bottom structure (walls, ledges,
  // canyon edges) and bottom temp; the surface barely matters. Night: drifting the shelf edge and canyons as they come up to feed.
  // fmBest = the depth they're fished in (scores taper outside it); surfW/botW = how much surface vs bottom temp counts;
  // structW = how much of the score structure carries (0.7 for everything else).
  swordD: { label: 'Swordfish (daytime, deep drop)', ocean: ['atl', 'eatl', 'pac', 'cal', 'haw', 'aus', 'ind'], region: 'sword', t: [60, 66, 84, 88], fm: 200, fmBest: [220, 435], fmHard: true, surfW: 0, botW: 0.85, structW: 0.7, drop: true, curOk: 4, w: { brk: 0, chl: 0, bot: 1, eddy: 0 } },   // v131: surface doesn't matter at all; bottom temp + the wall + the depth. v229: tagged fish spent 87% of the day at 219-437 fm in 46-61 F water (Lerner 2013); high bottom draws some of them, not all (Braun 2015), so depth and temp carry more and a wall less
  swordN: { label: 'Swordfish (night, drift)', ocean: ['atl', 'eatl', 'pac', 'cal', 'haw', 'aus', 'ind'], region: 'sword', t: [57, 64, 84, 90], fm: 80, fmBest: [100, 600], curOk: 3, w: { brk: 0.55, chl: 0.15, bot: 0.3, eddy: 0 } },   // v228: 62,000 longline sets caught them mostly outside eddies (Hsu 2015) and best near temp fronts (Podesta 1993)
  // Bottom fish. Surface temp barely matters (surfW); bottom temp and hard bottom (reefs, wrecks, rock, ledges from the
  // spots and wreck charts: w.hard) carry the score. region: se = Hatteras south + the Gulf, bsb = the Carolinas north.
  snapper: { label: 'Red snapper', ocean: 'atl', region: 'usse', bottom: true, t: [60, 66, 86, 90], fm: 8, fmBest: [11, 55], surfW: 0.15, botW: 0.6, structW: 0.85, bot: [57, 64, 82, 88], w: { brk: 0.05, chl: 0.05, bot: 0.3, eddy: 0, hard: 0.6 } },
  gag: { label: 'Gag grouper', ocean: 'atl', region: 'gagN', bottom: true, t: [58, 64, 84, 88], fm: 5, fmBest: [8, 55], surfW: 0.15, botW: 0.6, structW: 0.85, bot: [56, 60, 75, 82], w: { brk: 0.05, chl: 0.05, bot: 0.35, eddy: 0, hard: 0.55 } },
  redgrouper: { label: 'Red grouper', ocean: 'atl', region: 'se', bottom: true, t: [60, 66, 86, 90], fm: 8, fmBest: [15, 40], surfW: 0.15, botW: 0.6, structW: 0.85, bot: [58, 63, 78, 86], w: { brk: 0.05, chl: 0.05, bot: 0.4, eddy: 0, hard: 0.5 } },   // v237: was picking 31 ft off the beach. 95% of the commercial catch came from 90-240 ft (SEDAR12-DW-03) and the average trapped fish reaches 20 in near 107 ft (from SEDAR42-DW-15)
  trigger: { label: 'Gray triggerfish', ocean: 'atl', region: 'usse', bottom: true, t: [62, 68, 86, 90], fm: 6, fmBest: [10, 45], surfW: 0.15, botW: 0.5, structW: 0.85, bot: [57, 68, 84, 88], w: { brk: 0.05, chl: 0.05, bot: 0.25, eddy: 0, hard: 0.65 } },
  // v276 (Tyler): mangrove (gray) snapper. Wrecks, reefs and ledges from the beach out to ~20 fm, best 10-120 ft; cold-shy (slow under
  // the mid-60s, die-offs near 52 F); Carolinas only in summer. FWC and Florida Museum species profiles; SEDAR 75 (gray snapper, 2022).
  mangrove: { label: 'Mangrove snapper', ocean: 'atl', region: 'mang', bottom: true, t: [64, 70, 88, 92], fm: 1, fmBest: [2, 20], fmMax: 40, surfW: 0.2, botW: 0.55, structW: 0.85, bot: [62, 68, 86, 90], w: { brk: 0.05, chl: 0.05, bot: 0.25, eddy: 0, hard: 0.65 } },
  seabass: { label: 'Black sea bass', ocean: 'atl', region: 'bsb', bottom: true, t: [40, 48, 74, 80], fm: 3, fmBest: [5, 55], surfW: 0.15, botW: 0.6, structW: 0.85, bot: [45, 49, 76, 82], winSal: [30.5, 33], w: { brk: 0.05, chl: 0.05, bot: 0.25, eddy: 0, hard: 0.65 } },
  // v233: New England groundfish. Bottom temp and depth carry the score, because a 35-year survey of 24 fish found they matter more than bottom
  // type (Methratta & Link 2006); real bottom samples (bed) and ledges add to it. Windows from NOAA's habitat papers: cod NE-190, haddock
  // NE-196, pollock NE-131 and the council's habitat maps. Haddock keep off the rocks themselves; pollock hold on steep edges.
  cod: { label: 'Atlantic cod', ocean: 'atl', region: 'cod', bottom: true, t: [36, 40, 60, 70], fm: 5, fmMax: 109, fmBest: [16, 80], surfW: 0, botW: 0.75, structW: 0.45, bot: [36, 39, 52, 60], bed: [0, 0.1, 0.2, 0.4, 0.6, 1, 0.8, 0.8, 1], w: { brk: 0, chl: 0, bot: 0.4, eddy: 0, hard: 0.6 } },
  haddock: { label: 'Haddock', ocean: 'atl', region: 'had', bottom: true, t: [36, 40, 60, 68], fm: 15, fmMax: 120, fmBest: [27, 82], surfW: 0, botW: 0.75, structW: 0.2, bot: [36, 39, 50, 55], bed: [0, 0.1, 0.25, 0.5, 0.85, 1, 0.8, 0.3, 0.4], w: { brk: 0, chl: 0, bot: 1, eddy: 0 } },
  pollock: { label: 'Pollock', ocean: 'atl', region: 'pol', bottom: true, t: [36, 40, 60, 68], fm: 10, fmMax: 164, fmBest: [41, 96], surfW: 0, botW: 0.75, structW: 0.65, bot: [36, 43, 47, 54], w: { brk: 0, chl: 0, bot: 0.65, eddy: 0, hard: 0.35 } },
  // v229 (Gulf Council EFH review, SEDAR 41 and 50, Miller 2016): gag to 55 fm, red grouper from 5 fm, triggers over a wider depth and less cold-shy,
  // bluelines go by depth and bottom temp with a slope as a help, and winter sea bass (winSal) want salty shelf water, 33+ PSU.
  blueline: { label: 'Blueline tilefish', ocean: 'atl', bottom: true, t: [55, 62, 84, 88], fm: 35, fmBest: [45, 120], surfW: 0.1, botW: 0.7, structW: 0.5, drop: true, bot: [46, 52, 64, 72], w: { brk: 0.05, chl: 0.05, bot: 0.9, eddy: 0 } },
  // v226: goldens burrow in soft mud, so depth and bottom temp carry the score and a wall only adds; off Florida they're fished in the Stream
  // (115-200 fm, 50-58 F, 2-3 kt on electric reels). Before this Port Canaveral had no picks at all. v228: mud = real bottom samples count;
  // off SC/GA steep soft mud fished best and 2 kt was the limit (Low 1983), so slope came back up a little and points come off past 2 kt.
  golden: { label: 'Golden tilefish', ocean: 'atl', region: 'gt', latMax: 41.5, bottom: true, t: [55, 62, 84, 88], fm: 50, fmBest: [80, 200], surfW: 0.1, botW: 0.7, structW: 0.5, curOk: 2, mud: true, bot: [46, 49, 59, 63], w: { brk: 0.1, chl: 0.05, bot: 0.85, eddy: 0 } },
  // Inshore (sounds, bays, inlets, beaches). ft = depth window; like = how much each kind of structure matters.
  // region: fl = Florida only, north = Outer Banks and north, south = Chesapeake and south
  flounder: { label: 'Flounder', ocean: 'atl', inshore: true, t: [46, 58, 80, 90], ft: [4, 45], like: { drop: 1, inlet: 0.9, reef: 0.85, shoal: 0.7, bridge: 0.65, pier: 0.6, jetty: 0.65, rock: 0.55 } },
  striper: { label: 'Striped bass', ocean: 'atl', inshore: true, region: 'north', t: [41, 50, 74, 84], ft: [3, 60], like: { inlet: 1, jetty: 1, bridge: 0.95, rock: 0.9, drop: 0.8, shoal: 0.8, pier: 0.6, reef: 0.5 } },
  reddrum: { label: 'Red drum', ocean: 'atl', inshore: true, t: [52, 62, 82, 88], ft: [1, 20], like: { shoal: 1, inlet: 0.9, jetty: 0.9, reef: 0.75, drop: 0.65, rock: 0.6, pier: 0.6, bridge: 0.6 } },
  trout: { label: 'Speckled trout', ocean: 'atl', inshore: true, region: 'south', t: [55, 64, 80, 86], ft: [2, 15], like: { drop: 1, shoal: 0.9, reef: 0.85, bridge: 0.7, inlet: 0.6, rock: 0.6, pier: 0.6, jetty: 0.6 } },
  snook: { label: 'Snook', ocean: 'atl', inshore: true, region: 'fl', t: [58, 70, 86, 92], ft: [2, 25], like: { bridge: 1, jetty: 1, inlet: 1, pier: 0.9, drop: 0.6, rock: 0.6, shoal: 0.5, reef: 0.4 } },
  tarpon: { label: 'Tarpon', ocean: 'atl', inshore: true, region: 'fl', t: [68, 76, 88, 92], ft: [4, 40], like: { inlet: 1, bridge: 0.9, drop: 0.8, jetty: 0.7, pier: 0.6, shoal: 0.5, reef: 0.4, rock: 0.4 } },
};
// v207: nearshore fish had a minimum depth but no maximum, so cobia could score best in 1,000 fathoms 74 miles out
for (const [k, m] of Object.entries({ cobia: 30, spanish: 15, kingmack: 40, falsealb: 40, bonito: 40, amberjack: 60, seabass: 75 })) SPECIES[k].fmMax = m;
for (const v of Object.values(SPECIES)) if (v.inshore) { v.fm = 0; v.w = { brk: 0.2, chl: 0.2, bot: 0.6, eddy: 0 }; }
// v203: tp = the temp window in the tropical Eastern Pacific (Costa Rica, Panama, Guatemala, Mexico's Pacific side).
// Yellowfin and wahoo there feed in 84-88°F surface water (the Mid-Atlantic rule of thumb tops out at 84), so from
// Los Suenos in December, at 85-87°F everywhere, Where to fish found no yellowfin water at all. t follows the home port.
for (const v of Object.values(SPECIES)) if (v.tp) {
  const base = v.t;
  Object.defineProperty(v, 't', { enumerable: true, get() { const hp = PORTS.find((x) => x[0] === S.home); return hp && oceanAt(hp[1], hp[2]) === 'pac' ? v.tp : base; } });
}
// Below the surface (Copernicus ocean model + clarity): sub = [depth level (ZLEV), temp window there] for fish that
// feed down in the water column; bot = bottom-temp window for fish that live on the bottom; clr = visibility (ft) they
// like at least (pelagics hunt by sight in clean blue water). Fish not listed here skip that part of the score.
const DEEP = {
  yellowfin: { sub: [3, [62, 66, 82, 88]], clr: 40 }, bigeye: { sub: [5, [52, 57, 76, 83]], clr: 40 },
  bluefin: { sub: [3, [46, 50, 72, 79]], clr: 20 }, mahi: { clr: 45 }, white: { sub: [2, [64, 68, 78, 83]], clr: 50 },
  blue: { sub: [3, [68, 72, 82, 86]], clr: 55 }, sailA: { clr: 40 }, blackfin: { sub: [3, [62, 66, 78, 82]], clr: 40 },
  wahoo: { sub: [2, [66, 70, 80, 84]], clr: 45 }, dorado: { clr: 45 }, striped: { sub: [2, [62, 66, 76, 80]], clr: 45 },
  blueP: { sub: [3, [70, 74, 84, 88]], clr: 55 }, black: { sub: [2, [70, 74, 84, 88]], clr: 40 }, sailP: { clr: 40 },
  spear: { sub: [3, [66, 70, 80, 84]], clr: 55 }, bluefinP: { sub: [3, [52, 56, 66, 70]], clr: 25 },
  swordD: { bot: [40, 44, 61, 65] }, swordN: { sub: [4, [52, 56, 79, 84]] },
  yellowtail: { bot: [54, 58, 68, 72], clr: 20 }, albacore: { sub: [3, [54, 57, 64, 68]], clr: 40 }, sbt: { sub: [3, [50, 54, 70, 74]], clr: 25 },
};
for (const [k, v] of Object.entries(SPECIES)) Object.assign(v, DEEP[k] || (v.inshore ? { bot: v.t } : {}));
// v218: albacore in the tropics live at 500-1,000 ft under 78-82°F surface water (Domokos 2007), so Hawaii's are scored at
// ~510 ft and the surface hardly counts. Their cool-water surface window (California, South Africa) found none there at all.
{
  const v = SPECIES.albacore, t0 = v.t, sub0 = v.sub, hi = () => { const hp = PORTS.find((x) => x[0] === S.home); return !!hp && oceanAt(hp[1], hp[2]) === 'haw'; };
  Object.defineProperty(v, 't', { enumerable: true, get: () => (hi() ? [60, 66, 84, 88] : t0) });
  Object.defineProperty(v, 'sub', { enumerable: true, get: () => (hi() ? [6, [58, 64, 77, 82]] : sub0) });
}
// v216 (Tyler: make fronts, salinity and oxygen count). w.frt = fronts worked out from the currents, w.sal = salinity edges:
// both are structure, like a temp break, so the other weights shrink to make room. Fronts come from altimetry, which is
// unreliable on the shelf: no front there means "no reading", not a lower score, so nearshore water isn't marked down.
// ox = what oxygen does: 'up' = surface feeders, low oxygen at ~300 ft squeezes them up into the top layer (a bonus, mostly
// the tropical Eastern Pacific); 'dn' = fish on the bottom, which leave water that runs short of it (the Gulf's dead zone).
// Bigeye and swordfish live with low oxygen, so it changes nothing for them.
for (const [k, v] of Object.entries(SPECIES)) {
  if (v.inshore || v.drop) { if (v.bottom) v.ox = 'dn'; continue; }
  if (v.bottom || k === 'amberjack') { v.ox = 'dn'; continue; }
  const frt = v.fm >= 15 ? 0.12 : 0, sal = 0.06, sum = v.w.brk + v.w.chl + v.w.bot + v.w.eddy;
  for (const x of ['brk', 'chl', 'bot', 'eddy']) v.w[x] = v.w[x] / sum * (1 - frt - sal);
  if (frt) v.w.frt = frt; v.w.sal = sal;
  if (k !== 'bigeye' && k !== 'swordN') { v.ox = 'up'; if (v.fm >= 15 && k !== 'blue' && k !== 'blueP') v.mld = true; }
}
// v221 (second opinion on the scores; Tyler: "Yes, fix all five"): how shallow each fish is really caught off the Mid-Atlantic, where
// the shelf is wide. From a 1983 survey of the tuna and marlin fleet, Block to Norfolk canyons (Figley, NJ; docs/fish-score-science.md).
// offs = the offshore rules (shore edges fade out) belong to the fish, so a shallower depth here doesn't switch them off.
for (const v of Object.values(SPECIES)) v.offs = !v.inshore && !v.bottom && v.fm >= 20;
// v314 (71-region beach sweep, Dec 12 2026): Atlantic sailfish and bluefin (15 fm minimums) never got the v309 beach rule,
// so sails sat 0.2-1.5 nm off Cozumel, Puerto Plata, Montego Bay, Antigua and Cap Cana, and bluefin 1.4-2.2 nm off Palma
// and Santander. They get it now, except where they really are fished off the beach: Florida and the US Southeast reef line
// for sails (v279, Fort Pierce in 120-130 ft) and the Strait of Gibraltar and the western Atlantic for bluefin.
const US_SAIL = (la, lo) => la >= 24.3 && la <= 36.6 && lo >= -97.5 && lo <= -75.4 && !(lo > -80.0 && la < 27.5);
const GIB = (la, lo) => la > 35.6 && la < 36.4 && lo > -6.6 && lo < -4.9;
const offsAt = (k, sp, la, lo) => !!sp && (sp.offs || (k === 'sailA' && !US_SAIL(la, lo)) || (k === 'bluefin' && lo > -40 && !GIB(la, lo)));
// v314: water inside a barrier reef, a gulf or a sound that offshore fish are not fished in, though it reads as open water
// on the grid: Belize's lagoon behind the barrier reef, the Great Barrier Reef lagoon off Cairns and Townsville, Exmouth Gulf
// (Ningaloo's drop is the other side of the cape) and Block Island and Long Island Sounds. [lat, lon] rings.
const NO_OFF = [
  [[18.25, -87.86], [17.95, -87.90], [17.70, -87.96], [17.50, -88.00], [17.20, -88.02], [16.90, -88.04], [16.60, -88.05], [16.30, -88.12], [16.05, -88.27], [15.85, -88.60], [15.85, -89.00], [18.60, -89.00], [18.60, -87.86]],
  [[-14.0, 145.40], [-14.7, 145.62], [-15.4, 145.74], [-16.0, 145.80], [-16.4, 145.98], [-16.8, 146.17], [-17.3, 146.45], [-17.8, 146.95], [-18.3, 147.32], [-19.0, 147.85], [-19.7, 148.40], [-19.7, 146.50], [-18.0, 145.50], [-16.0, 144.90], [-14.0, 143.80]],
  [[-21.78, 114.17], [-21.60, 114.42], [-21.70, 114.70], [-22.10, 114.70], [-22.60, 114.60], [-22.65, 114.10], [-22.20, 114.10], [-21.95, 114.12]],
  [[41.07, -71.86], [41.14, -71.62], [41.23, -71.55], [41.37, -71.50], [41.30, -72.30], [41.25, -72.90], [41.10, -73.60], [40.85, -73.80], [40.95, -73.20], [40.98, -72.60], [41.12, -72.30], [41.00, -72.00]],
].map((p) => ({ p, s: Math.min(...p.map((q) => q[0])), n: Math.max(...p.map((q) => q[0])), w: Math.min(...p.map((q) => q[1])), e: Math.max(...p.map((q) => q[1])) }));
const ringIn = (p, la, lo) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][0] > la) !== (p[j][0] > la) && lo < (p[j][1] - p[i][1]) * (la - p[i][0]) / (p[j][0] - p[i][0]) + p[i][1]) c = !c; return c; };
const noOffAt = (la, lo) => NO_OFF.some((r) => la >= r.s && la <= r.n && lo >= r.w && lo <= r.e && ringIn(r.p, la, lo));
function noOffMask(g) {
  const { nx, ny } = g, la0 = g.lat0, la1 = g.lat0 + (ny - 1) * g.dlat, lo0 = g.lon0, lo1 = g.lon0 + (nx - 1) * g.dlon;
  if (!NO_OFF.some((r) => r.n >= Math.min(la0, la1) && r.s <= Math.max(la0, la1) && r.e >= Math.min(lo0, lo1) && r.w <= Math.max(lo0, lo1))) return null;
  const m = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (noOffAt(g.lat0 + j * g.dlat, g.lon0 + i * g.dlon)) m[j * nx + i] = 1;
  return m;
}
for (const [k, lo] of Object.entries({ white: 20, blue: 30, yellowfin: 30, wahoo: 20, mahi: 15 })) {
  const v = SPECIES[k], fm0 = v.fm;
  Object.defineProperty(v, 'fm', { enumerable: true, get() { const hp = PORTS.find((x) => x[0] === S.home); return hp && hp[1] > 36.5 && hp[1] < 41.5 && hp[2] > -76.6 && hp[2] < -70.5 ? lo : fm0; } });
}
// v220 (Tyler: "They don't all need to be on the reef, but give better score to structure of the reef"): Florida sailfish get a
// bonus along the reef edge, more on charted reefs and wrecks. Like weed it closes part of the gap to a full structure score, so it
// only adds and good water elsewhere keeps its score. Captains put them in 80-250 ft from Stuart to the Keys, mostly 100-200 (no
// study gives a depth; sources in docs/fish-score-science.md). Ocean-side ports from Sebastian to Key West, and Florida's own
// edge only: the Bahamas bank and Cay Sal have the same depths.
{
  const v = SPECIES.sailA, fm0 = v.fm, on = () => { const hp = PORTS.find((x) => x[0] === S.home); return !!hp && hp[1] > 24 && hp[1] < 28 && hp[2] < -79.9 && (hp[2] > -80.7 || (hp[1] < 25.3 && hp[2] > -82.2)); };
  Object.defineProperty(v, 'fm', { enumerable: true, get: () => (on() ? 8 : fm0) });
  Object.defineProperty(v, 'reef', { enumerable: true, get: () => (on() ? 0.45 : 0) });
  // v222 (round 14: picks in 58-168 fm ranked first; captains fish 80-250 ft and slide to ~300): past 50 fm points come off, up to a fifth by 100 fm
  Object.defineProperty(v, 'deepOff', { enumerable: true, get: () => (on() ? 0.2 : 0) });
  // v270 (Tyler: "the strongest rip over good structure is where I'd want to fish for them". His friend, Palm Beach, Dec 11
  // 2026: 4 of 5 sailfish in 140-200 ft after running to the best rip he could find and fishing it). The rip is the current
  // shear from HF radar, the same as the Rips chart; it only counts over the reef edge, and only against the strongest rip
  // in the area that day, since a rip is "the best one I could find", not a fixed number.
  Object.defineProperty(v, 'rip', { enumerable: true, get: () => (on() ? 0.55 : 0) });
}
// how much a spot is "reef edge": full in 85-210 ft, fading out by 50 and 300
// v221: the ocean side only. The Keys chain, west to east: north of it is the Gulf, with the same depths and no reef edge.
const KEYS = [[-83, 24.6], [-82.1, 24.55], [-81.8, 24.55], [-81.4, 24.64], [-81.1, 24.7], [-80.75, 24.86], [-80.5, 25.02], [-80.25, 25.35], [-80.15, 25.75]];
const oceanSide = (la, lo) => {
  if (lo >= -80.15) return true; if (lo < -83) return false;
  const i = KEYS.findIndex((p) => p[0] > lo), [x0, y0] = KEYS[i - 1], [x1, y1] = KEYS[i]; return la < y0 + (y1 - y0) * (lo - x0) / (x1 - x0);
};
const reefFit = (fm, la, lo) => (lo < -79.65 && la > 24.25 && oceanSide(la, lo) ? clamp(Math.min((fm - 8) / 6, (50 - fm) / 15), 0, 1) : 0);
// v217 (Tyler: "Shouldn't altimetry play a role as well along with mixed layer depth?"). Altimetry already did (w.eddy). Mixed
// layer, same rule as the chart's own notes: shallow pins bait and fish near the surface (up to +10%), deep lets them spread
// out (down to -10%), 150-200 ft changes nothing. Not blue marlin (v218): lodge catches off Central America rose with a DEEPER layer.
// Only past 55 fm: on the shelf the water is often mixed to the bottom.
// v219 (Tyler: "Yes, add weedlines"): 73% of one East Coast study's recreational mahi came from around sargassum (Farrell 2014).
// weed = how much of the gap to a full structure score it closes. It only ever adds: the satellite misses thin lines and what's
// under cloud, and bigger mahi often hold away from the mats, so no weed seen is never a mark against a spot. Atlantic, Gulf and
// Caribbean only (the algae index we save; sargassum isn't a Pacific thing). Weed drifts, so an older sighting counts for less.
SPECIES.mahi.weed = 0.4;
// v257 (Tyler: "putting the rigs on the map, showing where to catch tuna and blue marlin"): deepwater Gulf rigs, same rule as
// weed: they close part of the gap to a full structure score, so they only ever add. Yellowfin: 90 of 110 fish tagged off the
// Mississippi delta stayed at rigs, 5.4 days on average, longer at deeper ones (Price 2022, rigs in 304 to 1,710 m). Blue marlin:
// captains' practice only, nobody has measured it, so half the weight, half the reach (a review puts catches within 5 km, Franks
// 2000) and the card says so. Receivers at the rigs heard tuna within 2 km (full credit); floating objects draw them from ~10 km. Sources in docs/fish-score-science.md.
// v312 (Tyler: "The shallowest I'd give a blue marlin pick would be 20 fathoms but that would be rare"): no blue marlin pick
// inside 20 fm. From 20 to 100 fm the usual fade keeps them rare (a quarter of the score at 20-50 fm, half at 67 fm).
SPECIES.blue.fmFloor = SPECIES.blueP.fmFloor = 20;
// v313 (Tyler: "Same for white marlin, shallowest 15 fathoms"): no white marlin pick inside 15 fm; under their 40 fm minimum the
// fade keeps them rare (a quarter of the score at 15-23 fm, half at 27 fm, full at 40 fm).
SPECIES.white.fmFloor = 15;
// v315 (Tyler: "you can do 10 fathoms for sailfish, they can be in there for sure"): no sailfish pick inside 10 fm, Atlantic or
// Pacific; between 10 fm and their minimum (15 fm Atlantic, 20 fm Pacific) the usual fade applies. The beach rules still apply.
SPECIES.sailA.fmFloor = SPECIES.sailP.fmFloor = 10;
// v316 (Tyler: "15 fathoms would definitely be a more likely pick though"; "I just don't want the sailfish in Costa Rica to be on
// the rocks"): Pacific sails score fully from 15 fm (was 20), like the Atlantic, so 10-15 fm keeps half to all of its score. Set
// after the offs flags, so they keep the beach rules: off Costa Rica 100 fm inside 10 nm and 50 fm inside 20 nm (v314).
SPECIES.sailP.fm = 15;
Object.assign(SPECIES.yellowfin, { rig: 0.4, rigOut: 5.4 }); Object.assign(SPECIES.blue, { rig: 0.2, rigOut: 2.7 });
const RIG_IN = 1.1, rigWorth = (nm, m, out) => (m < RIG_DEEP ? 0 : (0.6 + 0.4 * clamp((m - RIG_DEEP) / 900, 0, 1)) * clamp((out - nm) / (out - RIG_IN), 0, 1));
const rigBest = (la, lo, out) => { const cl = Math.cos(la * Math.PI / 180); let best = null, v = 0; for (const r of RIGS || []) { if (r[3] < RIG_DEEP) break; const nm = Math.hypot((r[0] - la) * 60, (r[1] - lo) * 60 * cl); if (nm < out && rigWorth(nm, r[3], out) > v) { v = rigWorth(nm, r[3], out); best = { nm, r }; } } return best; };
const WEED_AGE = [1, 0.85, 0.65, 0.35];                      // seen the newest day, the day before, 2 days before, earlier this week
const weedWorth = (nm, age) => WEED_AGE[age] * clamp(1 - (nm - 2) / 4, 0, 1);   // full within 2 nm of it, nothing from 6
const MLD_LO = 150, MLD_HI = 200, mldFit = (ft) => 1 + 0.1 * clamp((MLD_LO - ft) / 75, 0, 1) - 0.1 * clamp((ft - MLD_HI) / 150, 0, 1);
const OX_UP = 5, OX_DN = 2.5;                                  // mg/L: where the squeeze starts (3.5 mL/L in Prince 2010 = 5.0 mg/L; v216 read it as mg/L) / where bottom fish start leaving
// The extra Copernicus layers the picks use. Kept apart from the chart layers so the chart's depth picker doesn't move them.
const FX = {
  sub: { cm: 'thetao', res: 0.083, cells: 360, conv: (c) => (c > -3 && c < 40 ? C2F(c) : NaN) },
  bot: { cm: 'tob', res: 0.083, cells: 360, conv: (c) => (c > -3 && c < 40 ? C2F(c) : NaN) },
  plk: { cm: 'phyc', res: 0.25, cells: 300, conv: (x) => (x > 0 && x < 100 ? x : NaN) },
  clr: { cm: 'zsd', res: 0.0417, cells: 420, conv: (m) => (m > 0 && m < 100 ? m * 3.28084 : NaN) },
  sal: { cm: 'so', res: 0.083, cells: 360, conv: (x) => (x > 20 && x < 42 ? x : NaN) },
  ox: { cm: 'o2', res: 0.25, cells: 300, lev: 5, conv: (x) => (x >= 0 && x < 500 ? x * 0.032 : NaN) },     // ~300 ft, for surface feeders
  oxb: { cm: 'o2', res: 0.25, cells: 300, lev: 2, conv: (x) => (x >= 0 && x < 500 ? x * 0.032 : NaN) },    // ~100 ft, for bottom fish
  mld: { cm: 'mld', res: 0.083, cells: 360, conv: (m) => (m > 0 && m < 3000 ? m * 3.28084 : NaN) },
  frt: { res: 0.04, cells: 300 },                                // Breakline's own Fronts tiles
};
// the saved 5-degree weed tiles the picks need: everything inside the run from the home port, plus the view
function weedTiles() {
  const hp = PORTS.find((x) => x[0] === S.home); if (S.date || !hp || oceanAt(hp[1], hp[2]) !== 'atl') return null;
  const dl = (S.maxRun || 60) / 60 + 0.1, dlo = dl / Math.cos(hp[1] * Math.PI / 180), v = map.getBounds(), near = v.getNorth() - v.getSouth() < 8 && v.intersects([[hp[1] - 8, hp[2] - 8], [hp[1] + 8, hp[2] + 8]]);
  const s = Math.max(WEED_BOX.s, near ? Math.min(hp[1] - dl, v.getSouth()) : hp[1] - dl), n = Math.min(WEED_BOX.n, near ? Math.max(hp[1] + dl, v.getNorth()) : hp[1] + dl);
  const w = Math.max(WEED_BOX.w, near ? Math.min(hp[2] - dlo, v.getWest()) : hp[2] - dlo), e = Math.min(WEED_BOX.e, near ? Math.max(hp[2] + dlo, v.getEast()) : hp[2] + dlo), out = [];
  for (let b = Math.floor(s / 5); b * 5 < n; b++) for (let c = Math.floor((w + 98) / 5); c * 5 - 98 < e; c++) out.push(`${b}_${c}`);
  return out.length ? out : null;
}
const weedHas = (g, t = weedTiles()) => !t || (!!g && t.every((x) => g.tiles.has(x)));
// Breakline's own saved copy only: the picks never wait on NOAA for it
async function loadWeedPicks() {
  const want = weedTiles(); if (!want) return null; await preReady; if (!PRE?.items) throw new Error('no saved charts list yet');
  const it = PRE?.items || {}, days = [...new Set(Object.keys(it).filter((k) => k.startsWith('weed/1d/')).map((k) => k.split('/')[3]))].sort().reverse().slice(0, 3);
  const get = (id) => (it[id]?.file ? preGrid(it[id], (x) => x) : null);   // no entry = nothing seen there; a failed download throws, so the next refresh tries again
  const tiles = new Map(await Promise.all(want.map(async (t) => [t, { g7: await get(`weed/7d/${t}/latest`), g1s: await Promise.all(days.map((d) => get(`weed/1d/${t}/${d}`))) }])));
  return { tiles, days };
}
// the same dots the Weedlines chart draws (shallow banks, the coast and cloud edges left out)
function weedSeen(fx) {
  const b = gid(S.data.bathy); if (fx.pts && fx.b === b) return fx.pts; fx.b = b; fx.pts = [];
  for (const t of fx.tiles.values()) if (t.g7) for (const p of weedDetect(t.g7, t.g1s)) if (oceanAt(p[0], p[1]) === 'atl') fx.pts.push(p);
  return fx.pts;
}
// did the satellite see the water here at all this week?
function weedClear(fx, la, lo) {
  if (weedCoast(la, lo)) return false;
  const g = fx.tiles.get(`${Math.floor(la / 5)}_${Math.floor((lo + 98) / 5)}`)?.g7; if (!g) return false;
  const j = Math.round((la - g.lat0) / g.dlat), i = Math.round((lo - g.lon0) / g.dlon);
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const y = j + a, x = i + b; if (y >= 0 && x >= 0 && y < g.ny && x < g.nx && g.v[y * g.nx + x] === g.v[y * g.nx + x]) return true; }
  return false;
}
// v237: black sea bass spend the winter on the outer shelf north of Hatteras. [lat, too shallow below, full credit from] in fathoms.
// Tags, spring trawls and December party boats agree (Moser & Shepherd 2009, Fabrizio 2013, NOAA's habitat document): about 175-300 ft
// off New York and 130-280 ft off New Jersey to Maryland in December, deeper after New Year. The exact cutoffs are our call.
// South of Hatteras they stay put, so the rule fades out by 35 N.
const BASS_DEC = [[35, 3, 5], [36.5, 10, 20], [39, 13, 22], [41, 17, 29]], BASS_JAN = [[35, 3, 5], [36.5, 10, 20], [39, 22, 40], [41, 25, 43]];
function bassDepth(la) {
  const m = +(S.date || new Date().toISOString()).slice(5, 7), L = m === 12 ? BASS_DEC : BASS_JAN, i = L.findIndex((x) => la <= x[0]);
  if (i === 0) return L[0].slice(1); if (i < 0) return L[L.length - 1].slice(1);
  const a = L[i - 1], b = L[i], f = (la - a[0]) / (b[0] - a[0]); return [a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
}
const winterSal = (sp) => { const m = +(S.date || new Date().toISOString()).slice(5, 7); return !!sp.winSal && (m === 12 || m <= 4); };   // the shelf's winter: Dec to Apr
const oxKey = (sp) => (sp.ox === 'up' ? 'ox' : sp.ox === 'dn' ? 'oxb' : null);
// which of them the current species still needs for this view: [[key, depth level]]
function fxNeeded() {
  const sp = SPECIES[S.species] || SPECIES.yellowfin, want = [['plk', 0], ['clr', 0]];
  if (sp.sub) want.push(['sub', sp.sub[0]]); if (sp.bot) want.push(['bot', 0]);
  if (sp.w.frt) want.push(['frt', 0]); if (sp.w.sal || sp.winSal) want.push(['sal', 0]); if (sp.ox) want.push([oxKey(sp), FX[oxKey(sp)].lev]); if (sp.mld) want.push(['mld', 0]); if (sp.weed) want.push(['weed', 0]);
  return want.filter(([k, lev]) => { if (k === 'weed') return !weedHas(S.data.fx_weed); const g = S.data[`fx_${k}`], f = FX[k]; return !(covers(g, f.res, f.cells) && (g.lev || 0) === lev); });
}
async function loadFx(k, lev) {
  if (k === 'weed') return loadWeedPicks();
  if (k === 'frt') {
    const w = windowFor(FX.frt.res, FX.frt.cells), day = S.date ? (await gtGap('ftle', S.date)) || S.date : null;
    const g = gtNew() ? await gtFronts(w, FX.frt.res * w.stride, day) : null;
    return g && { ...g, win: w, lev };
  }
  const f = FX[k], win = windowFor(f.res, f.cells), cs = lev ? { ...CM[f.cm], elev: ZLEV[lev].e } : CM[f.cm];
  if (CM_SAVED[f.cm] && !S.date) {      // v162: clarity for the picks from Breakline's own copy, like the clarity chart
    await preReady;
    const b = map.getBounds(), zone = PRE && (preZone({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }) || preZoneAt(map.getCenter()));
    const e = zone && preEntry(`${zone}/${CM_SAVED[f.cm]}/latest`);
    if (e?.file) { const g = await preGrid(e, f.conv); return { ...g, win: { ...PRE_BOX[zone], pre: true, stride: 1 }, lev }; }
  }
  // v215: a past day's clarity comes from the global tiles too (or the newest day out, when that one isn't yet)
  if (k === 'clr' && S.date && gtOn()) {
    const g = await gtGrid('zsd', win, f.res, f.conv, (await postedBefore('zsd').catch(() => null)) || S.date).catch(() => null);
    if (g) return { ...g, lev };
  }
  const g = await loadCmems(cs, win, S.date || null);
  return { ...g, win, lev, v: g.v.map((x) => (x === x ? f.conv(x) : x)) };
}
const REGION_OK = { fl: (la, lo) => la < 30.8 && lo > -87.7, north: (la) => la > 34.5, south: (la) => la < 39.8, se: (la) => la < 35.6,
  usse: (la, lo) => la > 24.3 && la < 35.6 && !(la < 27.4 && lo > -79.6),
  gagN: (la, lo) => la > 24.3 && la < 36.0 && !(la < 27.4 && lo > -79.6),   // v303 (Tyler: "there are some grouper in Hatteras"): gag up through Oregon Inlet (35.8N); OBX charters list it   // v261 (round 18): red snapper, gag and triggerfish are US Gulf and Southeast fish, not Caribbean Mexico or the Bahamas
  bsb: (la) => la > 32,
  mang: (la, lo) => la > 17 && la < 35.6 && lo < -64 && lo > -98,   // v276: Florida, the Gulf, the Bahamas and Caribbean, the Carolinas in summer
  gt: (la) => la < 42, sword: (la, lo) => !(lo < -115 && lo > -150 && la > 42),   // v249: golden tile aren't normally in the Gulf of Maine (NOAA longline survey, 2026); West Coast swords are a California fishery, with no record we could find of a rod fishery off Oregon or Washington
  cod: (la, lo) => la > 39.2 && la < 47.5 && lo < -60, had: (la, lo) => la > 40.3 && la < 47.5 && lo > -71 && lo < -60, pol: (la, lo) => la > 40.3 && la < 47.5 && lo > -72.3 && lo < -60 };   // v233
// Which ocean a point is in. The Central American isthmus divide, roughly, from Mexico to Panama.
function oceanAt(lat, lon) {
  if (lat > 10 && lon > -35 && lon < 45) return 'eatl';   // Azores, Canaries, Cape Verde, Spain, the Mediterranean
  if (lon > 100) return 'aus';                      // Australia (east, south and west coasts)
  if (lon > 0) return 'ind';                        // Southern and East Africa
  if (lon < -150) return 'haw';                     // Hawaii
  if (lat > 28.5 && lon < -115.3) return 'cal';     // Southern California and the Pacific side of northern Baja
  if (lon < -98) return 'pac';
  if (lat < 16.2 && lon < -90.5) return 'pac';     // Chiapas, Guatemala
  if (lat < 13.5 && lon < -87.5) return 'pac';     // El Salvador, Gulf of Fonseca, Nicaragua
  if (lat < 11.2 && lon < -84.2) return 'pac';     // Guanacaste, Nicoya, central Pacific Costa Rica
  if (lat < 9.6 && lon < -82.8) return 'pac';      // Osa, Golfito
  if (lat < 9.05 && lon < -77.5) return 'pac';     // Pacific Panama (Panama City sits at 8.9N)
  if (lat < 7.5 && lon > -60) return 'atl';       // Brazil (v101: it was getting the Pacific species list)
  if (lat < 7.5) return 'pac';                      // south of the isthmus: Gulf of Panama and beyond
  return 'atl';
}
// v212 (Tyler: "I don't want to fish for false albacore"): fish unchecked in Settings are left out of every list and suggestion
function speciesFor(ocean, la, lo, all) {
  const L0 = Object.entries(SPECIES).filter(([, v]) => (v.ocean === ocean || v.ocean === 'both' || (Array.isArray(v.ocean) && v.ocean.includes(ocean))) && (!v.region || la == null || REGION_OK[v.region](la, lo)));
  const keep = all || !S.skip.length ? L0 : L0.filter(([k]) => !S.skip.includes(k));
  return keep.length ? keep : L0;
}
function tempFit(t, [a, b, c, d]) { return t < a || t > d ? 0 : t < b ? (t - a) / (b - a) : t > c ? (d - t) / (d - c) : 1; }
// ---------- v262: a normal day for the date (NOAA OISST 1991-2020 monthly means, data/sstclim/MM.bin, 0.25 deg, 60S-66N) ----------
// Tyler: "if it's a normal sailfish day here but it scores x/100, say so". Rank the fish scores each surface fish a second
// time on today's water set to its usual warmth for the date: today's breaks, color and current stay, only the temp level moves.
const CLIM = {};
const climGet = (m) => CLIM[m] || (CLIM[m] = fetch(`data/sstclim/${String(m).padStart(2, '0')}.bin?v=1`).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b && b.byteLength === 504 * 1440 ? new Uint8Array(b) : null)).catch(() => null));
function climMonths(d = new Date()) {                          // the two monthly means around today, and how far toward the second
  const y = d.getFullYear(), a = d.getDate() >= 15 ? d.getMonth() : d.getMonth() - 1;
  const t0 = new Date(y, a, 15).getTime(), t1 = new Date(y, a + 1, 15).getTime(), mo = (m) => (((m % 12) + 12) % 12) + 1;
  return [mo(a), mo(a + 1), (d.getTime() - t0) / (t1 - t0)];
}
async function climReady() { const [a, b, w] = climMonths(); const [A, B] = await Promise.all([climGet(a), climGet(b)]); return A && B ? { A, B, w } : null; }
function climAt(c, la, lo) {                                     // °F, NaN on land
  const y = (la + 59.875) / 0.25, x = ((((lo % 360) + 360) % 360) - 0.125) / 0.25;
  if (!(y >= 0 && y <= 503)) return NaN;
  const j = Math.floor(y), i = Math.floor(x), fy = y - j, fx = x - i; let s = 0, wt = 0;
  for (const [dj, di, ww] of [[0, 0, (1 - fy) * (1 - fx)], [0, 1, (1 - fy) * fx], [1, 0, fy * (1 - fx)], [1, 1, fy * fx]]) {
    const k = Math.min(503, j + dj) * 1440 + (((i + di) % 1440) + 1440) % 1440, a = c.A[k], b = c.B[k];
    if (a === 255 || b === 255 || !(ww > 0)) continue;
    s += ww * ((a + (b - a) * c.w) * 0.15 - 2); wt += ww;
  }
  return wt ? (s / wt) * 1.8 + 32 : NaN;
}
function boxSum(v, nx, ny, r) {
  const t = new Float32Array(v.length), o = new Float32Array(v.length);
  for (let j = 0; j < ny; j++) { let s = 0; const b = j * nx; for (let i = -r; i < nx; i++) { if (i + r < nx) s += v[b + i + r]; if (i - r - 1 >= 0) s -= v[b + i - r - 1]; if (i >= 0) t[b + i] = s; } }
  for (let i = 0; i < nx; i++) { let s = 0; for (let j = -r; j < ny; j++) { if (j + r < ny) s += t[(j + r) * nx + i]; if (j - r - 1 >= 0) s -= t[(j - r - 1) * nx + i]; if (j >= 0) o[j * nx + i] = s; } }
  return o;
}
// today's temps minus today's departure from normal, smoothed over ~25 nm, so the breaks and eddies stay where they are
function normTemps(g, T, c) {
  const n = g.nx * g.ny, d = new Float32Array(n), w = new Float32Array(n), out = new Float32Array(n);
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { const k = j * g.nx + i; if (T[k] !== T[k]) continue; const v = climAt(c, g.lat0 + j * g.dlat, g.lon0 + i * g.dlon); if (v === v) { d[k] = T[k] - v; w[k] = 1; } }
  const r = Math.max(1, Math.round(0.4 / Math.abs(g.dlat))), S1 = boxSum(d, g.nx, g.ny, r), S0 = boxSum(w, g.nx, g.ny, r);
  for (let k = 0; k < n; k++) out[k] = T[k] - (S0[k] > 0.5 ? S1[k] / S0[k] : 0);
  return out;
}
function pctNorm(arr, p = 0.95) { const v = Array.from(arr).filter((x) => x === x && x > 0).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length * p)] || 1 : 1; }
function maxFilter(g, vals, r) {
  const out = new Float32Array(vals.length).fill(NaN);
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    let m = NaN;
    for (let dj = -r; dj <= r; dj++) { const jj = j + dj; if (jj < 0 || jj >= g.ny) continue;
      for (let di = -r; di <= r; di++) { const ii = i + di; if (ii < 0 || ii >= g.nx) continue; const x = vals[jj * g.nx + ii]; if (x === x && !(x <= m)) m = x; } }
    out[j * g.nx + i] = m;
  }
  return out;
}
// Speed: the per-cell sampling (temp, depth, color, currents) doesn't depend on the species, so it's kept and reused
// when only the species changes; finished picks are kept per species too, so switching back is instant.
let GID = 0;
const gid = (o) => (o ? (o.__gid || (o.__gid = ++GID)) : 0);
const FISH_IN = { key: '' }, FISH_OUT = new Map();
// v207: the scoring is its own function so other fish can be scored without changing what's picked (Surface / Bottom
// action, and "try this fish instead"). probe = just the result: nothing on the chart changes and it isn't kept.
function putFish(o) { S.data.fish = o.fishGrid; S.fishT = o.fishT; S.fishCur = o.fishCur; S.fishX = o.fishX; S.fishInfo = o.fishInfo; S.fishSpots = o.fishSpots; S.fishSea = o.fishSea; }
// v254: scoring several fish takes a second or two, and each one is cut to the chart's view. Pinning the view keeps them all on
// one grid when the chart moves meanwhile (a pan, or the zoom to the new spots); it used to drop the mahi/tuna/wahoo ranking then.
let FISH_BOX = null, fishBox = null;                               // FISH_BOX: the pinned view, or null for the chart as it is; fishBox: the view of the picks shown
function inBox(b, fn) { const o = FISH_BOX; FISH_BOX = b; try { return fn(); } finally { FISH_BOX = o; } }
function buildFish() {
  fishBox = FISH_BOX || map.getBounds();
  const o = scoreFish(S.species); if (!o) return;
  S.fishOff = offNow();
  putFish(S.fishOff ? { ...o, fishSpots: [], fishGrid: { ...o.fishGrid, v: new Float32Array(o.fishGrid.v.length).fill(NaN) } } : o);
  if (mixOn()) mixFish(); else { meatFish(); if (S.fishSpots) altFish(); }
  renderSpots();
}
// v275 (Tyler: daytime swords off Palm Beach, Stuart, Fort Pierce): captains drop in 1,200-1,800 ft on humps, ridges and
// ledges with sharp relief, and most bites come within a quarter mile of the front or back of one (Funt, Florida Sportsman;
// Panos, Sport Fishing; Boyle, In The Spread; Marlin 2018: Stuart 20-25 mi out in 1,300-1,500 ft). The chart's depth grid
// is miles wide out there, so the features were found once from NOAA's multibeam mosaic (~110 m, qa/swd-feat.py, not in the repo):
// v275/v299: daytime sword relief files. Row = [lat, lon, depth ft, relief ft against the 1.5 nm around it, 1 rise / -1 low].
// Florida (Fort Pierce to Key West) and the mid-Atlantic (Oregon Inlet to Ocean City MD and the south Jersey canyons).
// lo / best: the depth (ft) where a feature starts to count, and the band that counts in full. Mid-Atlantic captains drop in
// about 900-2,000 ft on the shelf edge and the canyon walls (qa/species-evidence.md).
const SWFILES = [{ box: [24.2, 28.9, -81.4, -79.3], url: 'data/sword_fl.json?v=275', lo: 1100, best: [1300, 1800] },
  { box: [35.0, 39.8, -76.6, -72.4], url: 'data/sword_ma.json?v=299', lo: 900, best: [1000, 1800] }];
const inBoxLL = (b, la, lo) => la > b[0] && la < b[1] && lo > b[2] && lo < b[3];
const SWF = { p: null, hash: null };
const inSwf = (la, lo) => SWFILES.some((f) => inBoxLL(f.box, la, lo));
const relHash = (files) => Promise.all(files.map((f) => fetch(f.url).then((r) => r.json()).then((j) => j.rows.map((r) => { r[5] = f; return r; })))).then((L) => {
  const h = new Map(); for (const rows of L) for (const r of rows) { const key = `${Math.floor(r[0] * 20)}|${Math.floor(r[1] * 20)}`; if (!h.has(key)) h.set(key, []); h.get(key).push(r); }
  return h;
});
const loadSwf = () => (SWF.p ||= relHash(SWFILES).then((h) => { SWF.hash = h; }).catch(() => { SWF.p = null; }));
// how good a feature is for a daytime drop: relief (20 ft adds nothing, 150+ ft is full), depth (the file's best band), and
// a low spot (a hole, the foot of a wall) a bit less than a rise
const swfWorth = (r) => { const f = r[5]; return clamp((r[3] - 20) / 130, 0, 1) * (r[2] < f.best[0] ? 0.35 + 0.65 * clamp((r[2] - f.lo) / (f.best[0] - f.lo), 0, 1) : r[2] > f.best[1] ? Math.max(0.35, 1 - 0.65 * (r[2] - f.best[1]) / 600) : 1) * (r[4] > 0 ? 1 : 0.85); };
// v299: Florida bottom-fish relief (data/bottom_fl.json): ledges, humps and pinnacles in 30-1,000 ft from NOAA's depth surveys,
// Atlantic, Keys and Gulf. Row = [lat, lon, depth ft, relief ft against the 0.4 nm around it, 1 rise / -1 low].
const BTF = { p: null, hash: null }, BTF_BOX = [24.2, 30.8, -87.7, -79.3];
const loadBtf = () => (BTF.p ||= relHash([{ url: 'data/bottom_fl.json?v=299' }]).then((h) => { BTF.hash = h; }).catch(() => { BTF.p = null; }));
// relief counts in full at 10 ft or 5% of the depth (a 6 ft ledge in 60 ft is a lot, in 400 ft it's a bump); only in this fish's depths
const btfWorth = (r, lo, hi) => (r[2] < lo || r[2] > hi ? 0 : clamp(r[3] / Math.max(10, 0.05 * r[2]), 0, 1) * (r[4] > 0 ? 1 : 0.8));
function btfNear(la, lo, nm, dlo, dhi) {
  if (!BTF.hash) return null; const a = Math.floor(la * 20), b = Math.floor(lo * 20), cl = Math.cos(la * Math.PI / 180); let best = null;
  for (let x = a - 1; x <= a + 1; x++) for (let y = b - 1; y <= b + 1; y++) for (const r of BTF.hash.get(`${x}|${y}`) || []) {
    const d = Math.hypot((r[0] - la) * 60, (r[1] - lo) * 60 * cl); if (d > nm) continue;
    const w = btfWorth(r, dlo, dhi) * (d <= 0.2 ? 1 : 1 - 0.6 * (d - 0.2) / Math.max(0.01, nm - 0.2)); if (w > 0 && (!best || w > best.w)) best = { r, w, d };
  }
  return best;
}
function swfNear(la, lo, nm) {
  if (!SWF.hash) return null; const a = Math.floor(la * 20), b = Math.floor(lo * 20), cl = Math.cos(la * Math.PI / 180); let best = null;
  for (let x = a - 1; x <= a + 1; x++) for (let y = b - 1; y <= b + 1; y++) for (const r of SWF.hash.get(`${x}|${y}`) || []) {
    const d = Math.hypot((r[0] - la) * 60, (r[1] - lo) * 60 * cl); if (d > nm) continue;
    const w = swfWorth(r) * (d <= 0.3 ? 1 : 1 - 0.5 * (d - 0.3) / Math.max(0.01, nm - 0.3)); if (!best || w > best.w) best = { r, w, d };
  }
  return best;
}
function scoreFish(spk, probe = false, rank = null, clim = null) {   // clim: score it on a normal day's temps (v262)            // rank(cell, score): pick and order the spots by this instead
  const fdK = S.mix ? S.fishDepth : depFor(spk);   // v311: the depth limit for this fish (a mix uses its own)
  const sst = S.data.sst, sp = tunedSpecies(SPECIES[spk] || SPECIES.yellowfin, spk);   // nudged by your logged catches
  if (!sst) return null;
  // work on a ~2-3 km grid over the SST window
  const f = Math.max(1, Math.round(0.025 / Math.abs(sst.dlat)));
  let g = { nx: Math.floor(sst.nx / f), ny: Math.floor(sst.ny / f), lat0: sst.lat0, lon0: sst.lon0, dlat: sst.dlat * f, dlon: sst.dlon * f };
  // only score what can matter: the view (plus a margin for panning) and everything inside your run from the home port.
  // A saved temp chart can span the whole coast (500k+ cells), which took many seconds on a phone for nothing.
  {
    const vb = (FISH_BOX || map.getBounds()).pad(0.5), hp = PORTS.find((x) => x[0] === S.home);
    let bs = vb.getSouth(), bn = vb.getNorth(), bw = vb.getWest(), be = vb.getEast();
    const la1 = g.lat0 + (g.ny - 1) * g.dlat, lo1 = g.lon0 + (g.nx - 1) * g.dlon;
    const onChart = (la, lo) => la >= Math.min(g.lat0, la1) - 2 && la <= Math.max(g.lat0, la1) + 2 && lo >= Math.min(g.lon0, lo1) - 2 && lo <= Math.max(g.lon0, lo1) + 2;
    const hl = hp ? hp[2] + Math.round((VIEW_LNG - hp[2]) / 360) * 360 : 0;   // v191: the port on the view's side of the dateline
    if (hp && onChart(hp[1], hl)) { const dl = (S.maxRun || 60) / 60 + 0.1, dlo = dl / Math.cos(hp[1] * Math.PI / 180); bs = Math.min(bs, hp[1] - dl); bn = Math.max(bn, hp[1] + dl); bw = Math.min(bw, hl - dlo); be = Math.max(be, hl + dlo); }
    const ix = (lo) => (lo - g.lon0) / g.dlon, jy = (la) => (la - g.lat0) / g.dlat;
    const i0 = Math.max(0, Math.floor(Math.min(ix(bw), ix(be)))), i1 = Math.min(g.nx - 1, Math.ceil(Math.max(ix(bw), ix(be))));
    const j0 = Math.max(0, Math.floor(Math.min(jy(bs), jy(bn)))), j1 = Math.min(g.ny - 1, Math.ceil(Math.max(jy(bs), jy(bn))));
    if (i1 - i0 >= 4 && j1 - j0 >= 4) g = { ...g, nx: i1 - i0 + 1, ny: j1 - j0 + 1, lat0: g.lat0 + j0 * g.dlat, lon0: g.lon0 + i0 * g.dlon };
  }
  const n = g.nx * g.ny;
  const fxS = sp.sub ? subAt(sp.sub[0]) : null, fxB = sp.bot ? S.data.fx_bot : null;
  const fxP = S.data.fx_plk, fxC = S.data.fx_clr, subE = sp.sub ? ZLEV[sp.sub[0]].e : 0;
  const fxF = sp.w.frt ? S.data.fx_frt : null, fxL = sp.w.sal || winterSal(sp) ? S.data.fx_sal : null, ok = oxKey(sp), fxO = ok ? S.data[`fx_${ok}`] : null, oxE = ok ? ZLEV[FX[ok].lev].e : 0, fxM = sp.mld ? S.data.fx_mld : null, fxW = sp.weed && !S.date ? S.data.fx_weed : null;
  const inKey = [g.nx, g.ny, g.lat0.toFixed(4), g.lon0.toFixed(4), gid(sst), gid(S.data.bathy), gid(RUND.z), gid(S.data.goes), gid(S.data.chl), gid(S.data.curb), gid(S.data.hf), gid(S.data.hf1), S.date, S.fc, S.curSrc].join('|');
  const outKey = [inKey, spk, spk === 'swordD' && !!SWF.hash, onBottom(spk) && !!BTF.hash, JSON.stringify([sp.t, sp.w, sp.fm]), gid(fxS), gid(fxB), gid(fxP), gid(fxC), gid(fxF), gid(fxL), gid(fxO), gid(fxM), gid(fxW), gid(S.data.ssh), S.home, S.maxRun, !!S.usOnly, String(fdK), sp.w.hard || sp.reef ? `${WRECKS?.length}/${SPOTS?.length}` : '', sp.rig ? RIGS?.length : '', (sp.w.hard || sp.mud) && SB ? 'sb' : ''].join('|');
  const hit = FISH_OUT.get(outKey);
  if (hit && !rank && !clim) return hit;                                          // same data, same species, same view: nothing to redo
  // Water temp: the hourly GOES reading (newest clear pixel, last 24 h) where it has one, the daily cloud-free map elsewhere
  if (FISH_IN.key !== inKey) {
    const T = new Float32Array(n).fill(NaN), Td = new Float32Array(n).fill(NaN), hourly = new Uint8Array(n);
    const dep = new Float32Array(n).fill(NaN), depV = new Float32Array(n).fill(NaN), lchl = new Float32Array(n).fill(NaN), cur = new Float32Array(n).fill(NaN);
    let nh = 0, nw = 0;
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon, k = j * g.nx + i;
      Td[k] = sample(sst, la, lo); depV[k] = dep[k] = sample(S.data.bathy, la, lo);
      if (!(dep[k] >= 0)) { const x = runDepth(la, lo); if (x === x) dep[k] = x; }      // land on the chart stays land
      const h = S.date ? NaN : sample(S.data.goes, la, lo);
      if (h === h) { T[k] = h; hourly[k] = 1; if (dep[k] < 0) nh++; } else T[k] = Td[k];
      if (dep[k] < 0) nw++;
      const c = sample(S.data.chl, la, lo); if (c > 0) lchl[k] = Math.log10(c);
      const cu = curAt(la, lo); if (cu) cur[k] = Math.hypot(cu[0], cu[1]) * 1.94384;
    }
    // v185: the hourly reading and the daily fill disagree by ~1 F, so where they meet (the edge of the hourly window off
    // Guatemala, cloud edges) the step scored as a temp break and the cooler side won on temp: picks lined up on the
    // seam. Blend hourly into daily over ~10 nm from the nearest daily-only cell so there is no step.
    // v268 (Quepos captains, Dec 10-11 2026: 25+ sailfish raised where the 6 PM hourly read 90-91 F and the daily map 87-88 F):
    // on calm, sunny afternoons the top millimetre of the water heats 2-4 F above the water the fish swim in, all across the
    // area at once. Where the hourly runs warmer than the daily map over most of the water, take that across-the-board
    // difference off (a real break is local, so it survives). Only the warm side: a cold hourly reading is a real change.
    let skin = 0;
    if (nh > 50) {
      const d = []; for (let k = 0; k < n; k++) if (hourly[k] && dep[k] < 0 && Td[k] === Td[k]) d.push(T[k] - Td[k]);
      d.sort((a, b) => a - b); const m = d[d.length >> 1];
      if (m > 1) { skin = m; for (let k = 0; k < n; k++) if (hourly[k]) T[k] -= m; }
    }
    FISH_IN.skin = skin;
    if (nh && nh < nw) {
      const far = distNm(g, (k) => !hourly[k] && Td[k] === Td[k]);
      for (let k = 0; k < n; k++) if (hourly[k] && Td[k] === Td[k]) { const w = clamp(far[k] / 10, 0, 1); T[k] = Td[k] + w * (T[k] - Td[k]); }
    }
    Object.assign(FISH_IN, { key: inKey, T, Td, hourly, dep, depV, lchl, cur, nh, nw, st: {} });
  }
  const { T, Td, hourly, dep, depV, lchl, cur, nh, nw } = FISH_IN;
  const Tsub = new Float32Array(n).fill(NaN), Tbot = new Float32Array(n).fill(NaN), lplk = new Float32Array(n).fill(NaN), clr = new Float32Array(n).fill(NaN);
  const frt = new Float32Array(n).fill(NaN), sal = new Float32Array(n).fill(NaN), oxy = new Float32Array(n).fill(NaN), mix = new Float32Array(n).fill(NaN);
  if (fxS || fxB || fxP || fxC || fxF || fxL || fxO || fxM) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon, k = j * g.nx + i;
    if (fxS && dep[k] < subE - 5) Tsub[k] = sample(fxS, la, lo);          // only where the water is deeper than that level
    if (fxB && dep[k] < 0) Tbot[k] = sample(fxB, la, lo);
    if (fxP) { const x = sample(fxP, la, lo); if (x > 0) lplk[k] = Math.log10(x); }
    if (fxC) clr[k] = sample(fxC, la, lo);
    if (fxF) frt[k] = sample(fxF, la, lo);
    if (fxL) sal[k] = sample(fxL, la, lo);
    if (fxO && dep[k] < oxE - 5) oxy[k] = sample(fxO, la, lo);
    if (fxM && dep[k] < -55 * FATHOM) mix[k] = sample(fxM, la, lo);
  }
  const fishInfo = { hourlyPct: nw ? Math.round(100 * nh / nw) : 0, hour: S.data.goes?.times?.slice(-1)[0], cur: !!(S.data.curb || S.data.hf), sub: !!fxS, bot: !!fxB, plk: !!fxP, clr: !!fxC, frt: !!fxF, sal: !!fxL, ox: !!fxO, mld: !!fxM, weed: !!fxW };
  const grad = (vals, perNm) => {
    const out = new Float32Array(n).fill(NaN);
    for (let j = 1; j < g.ny - 1; j++) {
      const dx = g.dlon * 60 * Math.cos((g.lat0 + j * g.dlat) * Math.PI / 180), dy = g.dlat * 60;
      for (let i = 1; i < g.nx - 1; i++) {
        const k = j * g.nx + i, gx = (vals[k + 1] - vals[k - 1]) / (2 * dx), gy = (vals[k + g.nx] - vals[k - g.nx]) / (2 * dy);
        const m = Math.hypot(gx, gy); if (m === m) out[k] = perNm ? m : m;
      }
    }
    return out;
  };
  const sshUp = S.data.ssh ? (() => { const v = new Float32Array(n).fill(NaN); for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) v[j * g.nx + i] = sample(S.data.ssh, g.lat0 + j * g.dlat, g.lon0 + i * g.dlon); return v; })() : null;
  // spread each structure signal ~4 nm so "near a break" counts, then scale 0-1 by its 95th percentile
  const r = Math.max(1, Math.round(4 / (g.dlat * 60)));
  // Temp breaks from the hourly field, except across the seam where hourly meets the daily fill (that edge isn't a real break)
  // v185: T is blended across the hourly/daily seam now, so its own gradient has no seam step in it
  // v207: breaks, edges and walls are the same for every fish with the same shore and deep-drop rules: work them out once
  // v238: what counts as a strong break or a steep bottom is judged on the water inside your run, not on whatever is on screen: the
  // same haddock spot went from 83 to 100 as you zoomed in, because a wide view pulled in the canyon walls. And a bottom fish's
  // slope is judged against the depths it lives in. No home port on this chart: the whole view, as before.
  const hpN = PORTS.find((x) => x[0] === S.home), hlN = hpN ? hpN[2] + Math.round((VIEW_LNG - hpN[2]) / 360) * 360 : 0, rd = (S.maxRun || 60) / 60, rdo = hpN ? rd / Math.cos(hpN[1] * Math.PI / 180) : 0;
  const normOf = (a, ok) => {
    if (!hpN) return pctNorm(ok ? a.filter((x, k) => ok(k)) : a);
    const inRun = (k) => Math.abs(g.lat0 + Math.floor(k / g.nx) * g.dlat - hpN[1]) <= rd && Math.abs(g.lon0 + (k % g.nx) * g.dlon - hlN) <= rdo && (!ok || ok(k));
    const v = a.filter((x, k) => x > 0 && inRun(k)); return v.length > 150 ? pctNorm(v) : pctNorm(ok ? a.filter((x, k) => ok(k)) : a);
  };
  const at0 = hpN ? [hpN[1], hpN[2]] : (() => { const c = map.getCenter(); return [c.lat, c.lng]; })(), offs = offsAt(spk, sp, at0[0], at0[1]);
  const stKey = [S.home, S.maxRun, offs, !!sp.drop, gid(fxP), gid(S.data.ssh), gid(fxF), gid(fxL), gid(fxW)].join('|');
  const struct0 = FISH_IN.st[stKey] || (FISH_IN.st[stKey] = (() => {
  const gT = grad(T);
  // v183: offshore fish fade the RAW shore edges before they're spread ~4 nm (spreading first carried the Gulf of Nicoya
  // runoff edge out to a pick 3 nm off Punta Coyote): none within 2 nm of land, full from 7 nm. Eddies: none on the shelf.
  const shore = offs ? shoreNm(g, dep) : null;
  // v309 (Tyler: "Some of these pacific spots in El Salvador are literally right on the shoreline... you can't fish from the
  // shore for a sailfish"): live sailfish picks off Bahia del Sol sat in 20-27 fm, 5-8 nm off the beach, on the shelf. Off the
  // Pacific coast of the Americas the fleets run to the shelf edge and beyond for billfish, tuna and mahi, so offshore fish
  // there need 50 fm unless they are 15+ nm out. Everywhere, offshore fish need 100 fm inside 3 nm of land (steep islands
  // like Kona keep their close-in water; a shallow beach doesn't).
  const raw = (a, isEddy) => { if (!shore && !isEddy) return a; for (let k = 0; k < n; k++) { const f = shore ? clamp((shore[k] - 2) / 5, 0, 1) : 1; a[k] *= isEddy && !(dep[k] < -55 * FATHOM) ? 0 : f; } return a; };
  const e0 = { brk: raw(gT), chl: raw(grad(lchl)) };             // the edges themselves, unspread: the Why here playback lights them up
  const brk = maxFilter(g, e0.brk, r), chlE = maxFilter(g, e0.chl, r), bot = maxFilter(g, grad(dep.map((z) => (z < 0 ? -z / FATHOM : NaN))), sp.drop ? Math.max(1, Math.round(1.5 / Math.abs(g.dlat * 60))) : r);   // deep drop: you need to be on the wall itself
  const eddy = sshUp ? maxFilter(g, e0.eddy = raw(grad(sshUp), true), r) : null;
  // plankton edges: the model sees under clouds, so it stands in for color where the satellite couldn't see
  const plkE = fxP ? maxFilter(g, e0.plk = raw(grad(lplk)), r) : null;
  const salE = fxL ? maxFilter(g, e0.sal = raw(grad(sal)), r) : null;
  const frtE = fxF ? maxFilter(g, e0.frt = raw(frt.slice()), r) : null;
  if (frtE) for (let k = 0; k < n; k++) if (!(dep[k] < -55 * FATHOM)) frtE[k] = NaN;
  // v179 (sailfish picks in the coves off Los Suenos, 1-3 nm off the beach): right along the shore, temp breaks (land in
  // the satellite pixel), color edges (runoff is always greener than the sea) and eddy edges (altimetry is unreliable on
  // the shelf) are mostly artifacts. For offshore fish they fade out inside ~6 nm of land; eddies never count on the
  // shelf (inside 55 fm), as in Analysis. Done before the 95th-percentile scaling, so shore artifacts don't shrink the
  // real offshore edges either. Inshore, bottom and nearshore fish (fm < 20: kings, Spanish, cobia, Florida sails) keep them.
  // v181: and the cell itself pays for hugging the beach (pick #4 sat on Playa Las Vueltas with no structure at all and
  // still ranked). v183: x0.5 within 1 nm of land, full credit from 6 nm (was 4: a pick 3 nm off Punta Coyote still won).
  {
    for (let k = 0; k < n; k++) {
      const f = shore ? clamp((shore[k] - 2) / 4, 0, 1) : 1;
      if (f < 1) { brk[k] *= f; chlE[k] *= f; if (plkE) plkE[k] *= f; if (salE) salE[k] *= f; }
      if (eddy) eddy[k] *= dep[k] < -55 * FATHOM ? f : 0;
    }
  }
  let weedE = null;
  if (fxW) {
    const own = new Float32Array(n), mark = new Float32Array(n), ry = Math.ceil(6 / (Math.abs(g.dlat) * 60));
    for (const [la, lo, age] of weedSeen(fxW)) {
      const j = Math.round((la - g.lat0) / g.dlat), i = Math.round((lo - g.lon0) / g.dlon), cx = Math.abs(g.dlon) * 60 * Math.cos(la * Math.PI / 180), rx = Math.ceil(6 / cx);
      if (j >= 0 && j < g.ny && i >= 0 && i < g.nx) mark[j * g.nx + i] = 1;
      for (let y = Math.max(0, j - ry); y <= Math.min(g.ny - 1, j + ry); y++) for (let x = Math.max(0, i - rx); x <= Math.min(g.nx - 1, i + rx); x++) {
        const v = weedWorth(Math.hypot((g.lat0 + y * g.dlat - la) * 60, (g.lon0 + x * g.dlon - lo) / Math.abs(g.dlon) * cx), age), k = y * g.nx + x; if (v > own[k]) own[k] = v;
      }
    }
    e0.weed = mark; weedE = raw(own);
  }
  const nb = normOf(brk), nc = normOf(chlE), ne = eddy ? normOf(eddy) : 1, np = plkE ? normOf(plkE) : 1;
  // scaled like the others, but never by less than a real edge: flat water stays flat instead of its noise counting as one
  const nl = salE ? Math.max(0.02, normOf(salE)) : 1, nf = frtE ? Math.max(0.15, normOf(frtE)) : 1;
  return { shore, brk, chlE, bot, eddy, plkE, salE, frtE, weedE, nb, nc, ne, np, nl, nf, nbo: {}, e0: { g, brk: [e0.brk, nb], chl: [e0.chl, nc], plk: [e0.plk, np], sal: [e0.sal, nl], eddy: [e0.eddy, ne], weed: [e0.weed, 1] } };
  })());
  const { shore, brk, chlE, bot, eddy, plkE, salE, frtE, weedE, nb, nc, ne, np, nl, nf } = struct0;
  const ePac = !!hpN && oceanAt(hpN[1], hpN[2]) === 'pac', eAfr = at0[0] > -27 && at0[0] < 5 && at0[1] > 32 && at0[1] < 52, pinas = at0[0] > 7.2 && at0[0] < 7.9 && at0[1] > -78.6 && at0[1] < -77.9;
  const lag = offs || spk === 'bluefin' ? noOffMask(g) : null;   // v314: lagoons, gulfs and sounds (NO_OFF)   // v309: see the note at shore above
  // v270: rips over the reef (Florida sailfish): HF radar current shear, scaled to the strongest over the reef that day
  let ripE = null, ripSh = null;
  // HF radar first (1 km, then 6 km); where it's down (SE Florida, Dec 11 2026) the satellite/model currents, ~5 nm: they
  // find where the Stream's inside edge rubs the reef, not a narrow rip line
  if (sp.rip && !S.fc && (S.data.hf || S.data.hf1 || S.data.curb)) {
    const U = new Float32Array(n).fill(NaN), V = new Float32Array(n).fill(NaN), fin = new Uint8Array(n), h1 = S.data.hf1, h6 = S.data.hf, cb = S.data.curb, SPC = [cb?.model ? 0.083 : 0.25, 0.055, 0.009];
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i, fm = -dep[k] / FATHOM; if (!(fm > 0.3 && fm < 120)) continue;
      const la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon;
      let u = h1 ? sample(h1, la, lo, h1.u) : NaN, v = h1 ? sample(h1, la, lo, h1.vv) : NaN; fin[k] = 2;
      if (!(u === u && v === v) && h6) { u = sample(h6, la, lo, h6.u); v = sample(h6, la, lo, h6.vv); fin[k] = 1; }
      if (!(u === u && v === v) && cb) { u = sample(cb, la, lo, cb.u); v = sample(cb, la, lo, cb.vv); fin[k] = 0; }
      if (u === u && v === v) { U[k] = u * 1.94384; V[k] = v * 1.94384; }
    }
    ripSh = new Float32Array(n).fill(NaN); const reefSh = [];
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i; if (U[k] !== U[k]) continue;
      const m = Math.max(1, Math.round(SPC[fin[k]] / Math.abs(g.dlat)));   // across the source's own spacing
      if (i < m || j < m || i >= g.nx - m || j >= g.ny - m) continue;
      // central difference, or one-sided where the other side is land (the reef off Palm Beach is 1-2 nm off the beach)
      const ok = (x) => U[x] === U[x] && fin[x] === fin[k], la = g.lat0 + j * g.dlat, cx = g.dlon * 60 * Math.cos(la * Math.PI / 180), cy = g.dlat * 60;
      const d = (a, b, span) => { const A = ok(a), B = ok(b); if (A && B) return [a, b, 2 * span]; if (B) return [k, b, span]; if (A) return [a, k, span]; return null; };
      const dx = d(k - m, k + m, m * cx), dy = d(k - m * g.nx, k + m * g.nx, m * cy); if (!dx || !dy) continue;
      const ux = (U[dx[1]] - U[dx[0]]) / dx[2], vx = (V[dx[1]] - V[dx[0]]) / dx[2], uy = (U[dy[1]] - U[dy[0]]) / dy[2], vy = (V[dy[1]] - V[dy[0]]) / dy[2];
      ripSh[k] = Math.sqrt(ux * ux + uy * uy + vx * vx + vy * vy);
      if (reefFit(-dep[k] / FATHOM, la, g.lon0 + i * g.dlon) > 0.5) reefSh.push(ripSh[k]);
    }
    if (reefSh.length > 10) {
      reefSh.sort((a, b) => a - b); const top = Math.max(0.15, reefSh[Math.floor(reefSh.length * 0.95)]);   // under 0.15 kt/nm nothing is much of a rip
      ripE = new Float32Array(n); for (let k = 0; k < n; k++) if (ripSh[k] === ripSh[k]) ripE[k] = clamp((ripSh[k] - 0.04) / (top - 0.04), 0, 1);
    }
  }
  const zLo = onBottom(spk) ? sp.fm / 2 : 0, zHi = onBottom(spk) ? sp.fmMax || (sp.fmBest ? sp.fmBest[1] * 1.3 : Infinity) : Infinity;
  const nbo = struct0.nbo[`${zLo}|${zHi}`] ??= normOf(bot, (k) => { const f = -dep[k] / FATHOM; return f > zLo && f <= zHi; });
  // Hard bottom (bottom fish): charted reefs, wrecks, rocks and lumps. 2+ in a cell = full credit, next door = 0.6.
  let hard = null;
  if (sp.w.hard || sp.reef) {
    const cnt = new Float32Array(n), HARD = /reef|wreck|rock|lump|ledge|hump|hill|ridge|grounds|tower/i;
    const put = (la, lo) => { const j = Math.round((la - g.lat0) / g.dlat), i = Math.round((lo - g.lon0) / g.dlon); if (j >= 0 && j < g.ny && i >= 0 && i < g.nx) cnt[j * g.nx + i]++; };
    for (const r of WRECKS || []) put(r[0], r[1]);
    for (const r of SPOTS || []) if (HARD.test(r[3] || '')) put(r[0], r[1]);
    // v228: rock and coral from real bottom samples count too
    if (SB && sp.w.hard) for (let q = 0; q < SB.n; q++) if ((SB.c[q] & 15) >= 7) put(SB.la[q] / 100, SB.lo[q] / 100 - 180);
    const own = cnt.map((c) => Math.min(1, c / 2)), near = maxFilter(g, own, 1);
    hard = own.map((v, k) => Math.max(v, 0.6 * (near[k] || 0)));
  }
  let rigE = null;
  if (sp.rig && RIGS) {
    const ry = Math.ceil(sp.rigOut / (Math.abs(g.dlat) * 60));
    for (const [la, lo, , m] of RIGS) {
      if (m < RIG_DEEP) break;
      const j = Math.round((la - g.lat0) / g.dlat), i = Math.round((lo - g.lon0) / g.dlon), cx = Math.abs(g.dlon) * 60 * Math.cos(la * Math.PI / 180), rx = Math.ceil(sp.rigOut / cx);
      for (let y = Math.max(0, j - ry); y <= Math.min(g.ny - 1, j + ry); y++) for (let x = Math.max(0, i - rx); x <= Math.min(g.nx - 1, i + rx); x++) {
        const v = rigWorth(Math.hypot((g.lat0 + y * g.dlat - la) * 60, (g.lon0 + x * g.dlon - lo) / Math.abs(g.dlon) * cx), m, sp.rigOut), k = y * g.nx + x; if (v > 0) { rigE ||= new Float32Array(n); if (v > rigE[k]) rigE[k] = v; }
      }
    }
  }
  const mud = sp.mud && SB ? mudGrid(g) : null, bed = sp.bed && SB ? mudGrid(g, sp.bed) : null;
  const score = new Float32Array(n).fill(NaN);
  const home = PORTS.find((x) => x[0] === S.home), W = sp.w, wAll = W.brk + W.chl + W.bot + W.eddy + (W.hard || 0) + (W.frt || 0) + (W.sal || 0);
  // v216: one formula for the chart, the picks and the Why here playback. With `rec`, it also writes down each part and the
  // running score after it (rec.steps), so the playback always ends on the number shown.
  // v221: where a layer is loaded but has no reading at a spot (cloud, a gap, water too shallow for that depth), it goes by the
  // nearest water that has one, within ~20 nm, then the average. A blank used to count as perfect, so it could beat a spot we know.
  const subWin = sp.sub ? sp.sub[1].slice() : null;
  // the top ~150 ft is usually the same mixed water as the surface, so it can't be "too warm" there at a temp that's right on top
  if (subWin && sp.sub[0] <= 3) { subWin[2] = Math.max(subWin[2], sp.t[2]); subWin[3] = Math.max(subWin[3], sp.t[3]); }
  const fillIn = (on, vals, fit) => {
    if (!on) return null;
    const out = vals.slice(), q = [], far = new Uint8Array(n), max = Math.round(20 / Math.abs(g.dlat * 60)); let t = 0, c = 0;
    for (let k = 0; k < n; k++) if (vals[k] === vals[k]) { q.push(k); if (-dep[k] / FATHOM >= sp.fm && !(sp.fmMax && -dep[k] / FATHOM > sp.fmMax)) { t += fit(vals[k]); c++; } }
    for (let h = 0; h < q.length; h++) { const k = q[h], i = k % g.nx; if (far[k] >= max) continue;
      for (const m of [i ? k - 1 : -1, i < g.nx - 1 ? k + 1 : -1, k - g.nx, k + g.nx]) if (m >= 0 && m < n && dep[m] < 0 && out[m] !== out[m]) { out[m] = out[k]; far[m] = far[k] + 1; q.push(m); } }
    return { fit: (k) => (out[k] === out[k] ? fit(out[k]) : c ? t / c : NaN) };
  };
  const fS = fillIn(fxS, Tsub, (x) => tempFit(x, subWin)), fB = fillIn(fxB, Tbot, (x) => tempFit(x, sp.bot)), fC = fillIn(fxC && sp.clr, clr, (x) => Math.min(1, x / sp.clr));
  // v233: no picks for groundfish inside a closed area, or across the line in Canada for a US boat
  const B0 = window.BLOutlook, noGo = B0?.GROUNDFISH?.has(spk) ? B0.shutAreas(S.date || undefined) : null, usBoat = !!home && home[2] < -66.9, noCod = spk === 'cod' && !!home && !(home[1] < 41.72 && home[2] < -70.3);
  const barred = (k) => { const la = g.lat0 + Math.floor(k / g.nx) * g.dlat, lo = g.lon0 + (k % g.nx) * g.dlon; return noGo.some((a) => B0.inPoly(a[4], la, lo)) || (usBoat && B0.canada(la, lo)) || (noCod && B0.inPoly(B0.NOCOD, la, lo)); };
  // v248: no picks in Cuba's water for a boat from a US port (only the Keys and the southern Gulf ports can reach it)
  const usOnly = S.usOnly && !!home && !!B0?.waters && nearLine();
  const noCuba = !!home && home[1] < 27.5 && home[2] > -87 && home[2] < -79.9 && !!B0?.waters;
  // v272 (Tyler: "I wish you wouldn't suggest yellowfin tuna except going over to the Bahamas / the buoy off Canaveral" from
  // Fort Pierce, Stuart, Palm Beach): on Florida's side the tuna are blackfin, so yellowfin picks from these ports are only in
  // the Bahamas' water or within 25 nm of NDBC buoy 41010 (Canaveral East, 120 nm off the Cape).
  const yfAway = spk === 'yellowfin' && !!home && home[1] > 26.0 && home[1] < 28.0 && home[2] > -80.6 && home[2] < -79.9 && !!B0?.waters;
  // v275: Florida daytime swords: the relief under the boat, from data/sword_fl.json (loaded with the depths)
  if (spk === 'swordD' && !SWF.p && home && inSwf(home[1], home[2])) loadSwf().then(() => { if (SWF.hash && S.prod === 'fish' && S.species === 'swordD') buildFish(); });
  const swFL = spk === 'swordD' && !!SWF.hash && !!home && inSwf(home[1], home[2]);
  // v299: mid-Atlantic daytime swords are dropped from about 900 ft on the shelf edge (Marlin: 900-1,400 ft; FishTalk: 1,000-2,000 ft)
  const swMA = spk === 'swordD' && !!home && inBoxLL(SWFILES[1].box, home[1], home[2]);
  // swDep: the feature's own depth (fm). The grid's depth is a ~1 nm average and reads a wall at 1,336 ft as 1,100 ft (Stuart)
  const swRel = swFL ? new Float32Array(g.nx * g.ny) : null, swDep = swFL ? new Float32Array(g.nx * g.ny) : null;
  if (swRel) for (let k = 0; k < swRel.length; k++) { const la = g.lat0 + Math.floor(k / g.nx) * g.dlat, lo = g.lon0 + (k % g.nx) * g.dlon; if (inSwf(la, lo)) { const b = swfNear(la, lo, 0.9); swRel[k] = b ? b.w : 0; if (b && b.w > 0.3) swDep[k] = b.r[2] / 6; } }
  // v299: Florida bottom fish: surveyed ledges, humps and pinnacles in this fish's depths count as hard bottom in full (a 10 ft
  // ledge is hard bottom whether or not anyone charted it), and as bottom shape the ~1 nm depth grid is too coarse to see.
  // Fish scored on bottom shape alone (blueline tilefish) get it there. Golden tilefish live on mud, so not them.
  const btOn = onBottom(spk) && !sp.mud && !!home && inBoxLL(BTF_BOX, home[1], home[2]);
  if (btOn && !BTF.p) loadBtf().then(() => { if (BTF.hash && S.prod === 'fish' && (S.mix || onBottom(S.species))) buildFish(); });
  const btR = Math.max(0.4, 0.75 * Math.abs(g.dlat) * 60), btLo = zLo * 6, btHi = Math.min(zHi * 6, 1000);
  const btRel = btOn && BTF.hash ? new Float32Array(n) : null, hardC = btRel && hard ? hard.slice() : null;
  if (btRel) for (let k = 0; k < n; k++) { if (!(dep[k] < 0)) continue; const la = g.lat0 + Math.floor(k / g.nx) * g.dlat, lo = g.lon0 + (k % g.nx) * g.dlon; if (!inBoxLL(BTF_BOX, la, lo)) continue; const b = btfNear(la, lo, btR, btLo, btHi); if (b) btRel[k] = b.w; }
  if (btRel && hard) for (let k = 0; k < n; k++) if (btRel[k] > hard[k]) hard[k] = btRel[k];
  const TT = clim ? normTemps(g, T, clim) : T;
  const cell = (k, rec) => {
    if (yfAway) { const la = g.lat0 + Math.floor(k / g.nx) * g.dlat, lo = g.lon0 + (k % g.nx) * g.dlon; if (B0.waters(home, la, lo) !== 'bs' && rangeBearing([28.878, -78.467], [la, lo])[0] > 25) return NaN; }
    if (noGo && barred(k)) return NaN;
    if (sp.latMax && g.lat0 + Math.floor(k / g.nx) * g.dlat > sp.latMax) return NaN;
    if (usOnly && B0.waters(home, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon)) return NaN;
    if (noCuba) { const la = g.lat0 + Math.floor(k / g.nx) * g.dlat; if (la < 25.3 && B0.waters(home, la, g.lon0 + (k % g.nx) * g.dlon) === 'cu') return NaN; }
    if (!(dep[k] < 0) || (TT[k] !== TT[k] && sp.surfW !== 0)) return NaN;   // surfW 0 = surface temp plays no part, so it can be missing
    const fm = swDep && swDep[k] ? swDep[k] : -dep[k] / FATHOM, tfS = tempFit(TT[k], sp.t), tf0 = sp.surfW === 0 ? 1 : sp.surfW != null && !(sp.coldS && TT[k] < sp.t[1]) ? 1 - sp.surfW * (1 - tfS) : tfS, bw = sp.botW || 0.4;
    // the water the fish actually swims in: temp at their feeding depth, or on the bottom for bottom fish
    const sf = Tsub[k] === Tsub[k] ? tempFit(Tsub[k], subWin) : NaN, bf = Tbot[k] === Tbot[k] ? tempFit(Tbot[k], sp.bot) : NaN;
    const sfU = sf === sf ? sf : fS ? fS.fit(k) : NaN, bfU = bf === bf ? bf : fB ? fB.fit(k) : NaN;
    const mS = sfU === sfU ? 0.55 + 0.45 * sfU : 1, mB = bfU === bfU ? 1 - bw + bw * bfU : 1, tf = tf0 * mS * mB;
    const pcC = chlE[k] === chlE[k] ? Math.min(1, chlE[k] / nc) : NaN, pp = plkE && plkE[k] === plkE[k] ? Math.min(1, plkE[k] / np) : 0;
    const pb = Math.min(1, (brk[k] || 0) / nb), pc = pcC === pcC ? Math.max(pcC, 0.6 * pp) : pp, po = swRel ? Math.max(0.3 * Math.min(1, (bot[k] || 0) / nbo), swRel[k]) : btRel ? Math.max(Math.min(1, (bot[k] || 0) / nbo), W.hard ? 0.4 * btRel[k] : btRel[k]) : Math.min(1, (bot[k] || 0) / nbo), pe = eddy ? Math.min(1, (eddy[k] || 0) / ne) : 0;
    const ph = hard ? hard[k] : 0;
    const pf = W.frt && frtE && frtE[k] === frtE[k] ? clamp(frtE[k] / nf, 0, 1) : NaN, pl = W.sal && salE && salE[k] === salE[k] ? Math.min(1, salE[k] / nl) : NaN;
    // no front or salinity reading here: the rest carries the score, as if that layer weren't part of it
    const wk = wAll / (wAll - (W.frt && pf !== pf ? W.frt : 0) - (W.sal && pl !== pl ? W.sal : 0));
    const base = wk * (W.brk * pb + W.chl * pc + W.bot * po + W.eddy * pe + (W.hard || 0) * ph + (pf === pf ? W.frt * pf : 0) + (pl === pl ? W.sal * pl : 0));
    const pw = weedE ? weedE[k] : 0, pr = sp.reef ? reefFit(fm, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon) * (0.7 + 0.3 * ph) : 0, pg = rigE ? rigE[k] : 0, prip = ripE && pr > 0 ? ripE[k] * Math.min(1, pr / 0.7) : 0, structNR = base + (1 - base) * Math.min(1, (sp.weed || 0) * pw + (sp.reef || 0) * pr + (sp.rig || 0) * pg), struct = base + (1 - base) * Math.min(1, (sp.weed || 0) * pw + (sp.reef || 0) * pr + (sp.rig || 0) * pg + (sp.rip || 0) * prip);       // weed closes part of the gap to full: it can only add
    const sw = sp.structW || 0.7;
    let s = 100 * tf * (1 - sw + sw * struct), st = null;
    if (rec) {
      st = rec.steps = []; let t = 100 * tf0 * (1 - sw); const on = (key, v) => st.push([key, t = v]);
      if (sp.surfW !== 0) on('temp', t); if (sfU === sfU) on('sub', t * mS); if (bfU === bfU) on('bot', t * mB);
      const add = (key, w, p) => { if (w && p === p) on(key, t + 100 * tf * sw * wk * w * p); };
      add('brk', W.brk, pb); add(pcC === pcC && pcC >= 0.6 * pp ? 'chl' : fxP ? 'plk' : 'chl', W.chl, pc); add('frt', W.frt, pf); add('sal', W.sal, pl);
      if (eddy) add('ssh', W.eddy, pe); add('wall', W.bot, po); add('hard', W.hard, ph);
      if (pr > 0.02) on('reef', t + 100 * tf * sw * (structNR - base));
      if (pg > 0.02) on('rig', t + 100 * tf * sw * (structNR - base));
      if (fxW && (pw > 0 || weedClear(fxW, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon))) on('weed', t + 100 * tf * sw * (structNR - base));
      if (prip > 0.02) on('rip', t + 100 * tf * sw * (struct - base));
    }
    const on2 = (key) => { if (st) st.push([key, s]); };
    const cf = sp.clr && clr[k] === clr[k] ? Math.min(1, clr[k] / sp.clr) : fC ? fC.fit(k) : NaN;
    if (cf === cf) { s *= 0.75 + 0.25 * cf; on2('clr'); }     // murky water costs pelagics up to a quarter of the score
    if (winterSal(sp) && sal[k] === sal[k]) { const [a, b] = sp.winSal; s *= 0.75 + 0.25 * clamp((sal[k] - a) / (b - a), 0, 1); on2('wsal'); }
    const md = mud ? mud[k] : NaN; if (mud) { s *= 0.7 + 0.3 * (md === md ? md : 0.5); on2('mud'); }
    const gb = bed ? bed[k] : NaN; if (bed) { s *= 0.7 + 0.3 * (gb === gb ? gb : 0.5); on2('bed'); }
    const ox = oxy[k];
    if (ox === ox) { s = Math.min(100, s * (sp.ox === 'up' ? 1 + 0.1 * clamp((OX_UP - ox) / 2, 0, 1) : 1 - 0.5 * clamp((OX_DN - ox) / 1.5, 0, 1))); on2('ox'); }
    const ml = mix[k]; if (ml === ml) { s = Math.min(100, s * mldFit(ml)); on2('mld'); }
    if (rec) Object.assign(rec, { md, gb, pb, pc, po, pe, sf, bf, pp, ph, pf, pl, pw, pr, pg, prip, ox, ml, sal: sal[k], frt: frt[k] });
    if (sp.inshore) { const ftd = fm * 6; if (ftd < sp.ft[0] || ftd > sp.ft[1] * 1.5) s *= 0.3; return s; }
    const s1 = s;
    if (lag && lag[k]) return NaN;
    if (shore) {
      if (shore[k] < 3 && fm < 100) return NaN;
      // v314 (beach sweep): 6 nm in under 50 fm still read as the beach (Antigua 4.4 nm in 16 fm, Vitoria 4.5 nm in 18 fm, Port
      // Stephens 4.7 nm in 34 fm). Not off East Africa, where sails are fished a few miles out in 25-30 fm (Watamu, Malindi).
      if (shore[k] < 6 && fm < 50 && !eAfr) return NaN;
      // v314: Pacific Americas: 100 fm inside 10 nm (Los Suenos 3.3 nm in 68 fm, Puerto Vallarta 2.7-4.5 nm in 63-66 fm, Cabo
      // Blanco 3.3-3.7 nm in 56-75 fm; Peru keeps 0-5 nm for artisanal boats), 50 fm inside 20 nm (was 15: a Bahia del Sol
      // sail at 14.8 nm in 31 fm got through). Pinas Bay keeps Zane Grey Reef, 4 nm out in 50-62 fm.
      if (ePac && shore[k] < 10 && fm < 100 && !pinas) return NaN;
      if (ePac && shore[k] < 20 && fm < 50) return NaN;
      s *= 0.5 + 0.5 * clamp((shore[k] - 1) / 5, 0, 1);
    }
    // v221: surface fish fade out over the shallower half of their minimum depth (it was a straight 75% off one foot inside it)
    const bass = sp.winSal && winterSal(sp) ? bassDepth(g.lat0 + Math.floor(k / g.nx) * g.dlat) : null, fm0 = bass ? bass[0] : swMA ? 150 : sp.fm;
    if (sp.fmFloor && fm < sp.fmFloor) return NaN;   // v312: never a pick shallower than this (blue marlin: 20 fm)
    if (fm < fm0) { if (sp.fmHard) return NaN; s *= sp.bottom ? 0.25 : Math.max(0.25, 1 - 1.5 * (1 - fm / fm0)); }   // fmHard: too shallow to drop for them at all
    if (sp.fmMax && fm > sp.fmMax) { if (probe) return NaN; s *= 0.25; }
    if (sp.fmBest) { const a = bass ? bass[1] : sp.fmBest[0], b = bass ? 75 : sp.fmBest[1]; s *= fm < a ? Math.max(0.4, 0.4 + 0.6 * (fm - fm0) / Math.max(1, a - fm0)) : fm > b ? Math.max(0.35, 1 - 0.65 * (fm - b) / b) : 1; }
    if (sp.deepOff) s *= 1 - sp.deepOff * clamp((fm - 50) / 50, 0, 1);
    if (swFL && fm > 300) s *= Math.max(0.3, 1 - (fm - 300) / 120);   // v275: Florida's daytime drop is 1,200-1,800 ft; 2,400 ft keeps a fifth
    if (swFL && B0.waters(home, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon) === 'bs') s *= 0.8;   // v275: Florida boats work their own side; the Bahamas edge needs their permit
    if (s < s1 * 0.99) on2('depth');
    // Strong current is hard to fish (lines blow out, drift too fast): full credit to 1.2 kt, tapering hard after that.
    // Edges of the Stream still score; the middle of it doesn't.
    // v130: swordfish are fished IN the Stream (Florida's daytime deep drop off Miami and the Keys is right under it, with
    // heavy weights and electric reels; night drifts ride it too): curOk = current they're fished in at full credit.
    const kt = cur[k];
    if (kt === kt) { s *= sp.curOk ? (kt <= sp.curOk ? 1 : Math.max(0.5, 1 - 0.3 * (kt - sp.curOk))) : kt <= 1.2 ? 1 : kt <= 2.5 ? 1 - 0.85 * (kt - 1.2) / 1.3 : Math.max(0.05, 0.15 - 0.2 * (kt - 2.5)); if (swFL && kt > 3.2) s *= Math.max(0.45, 1 - 0.3 * (kt - 3.2)); on2('cur'); }   // v275: the 3.5 kt core of the Stream is a hard day's drop; captains work its edge
    return s;
  };
  for (let k = 0; k < n; k++) score[k] = cell(k);
  // v176: the run is measured by water from the home inlet (seaDist), not as a straight line across land. Cells the
  // depth chart doesn't cover use the built-in 2-minute depth; no depth at all counts as water.
  let sea = null;
  if (home) {
    const coarse = bathyFromStatic({ s: g.lat0, n: g.lat0 + (g.ny - 1) * g.dlat, w: g.lon0, e: g.lon0 + (g.nx - 1) * g.dlon });
    sea = seaDist(g, (k) => depV[k] >= 0 || (depV[k] !== depV[k] && !!coarse && sample(coarse, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon) >= 0), home, S.maxRun);
  }
  const runNm = (k, la, lo) => (sea ? sea[k] : rangeBearing([home[1], home[2]], [la, lo])[0]);
  // top spots: best cells at least 8 nm apart, within the run limit from the home inlet
  let order = Array.from(score.keys()).filter((k) => score[k] > 25).sort((a, b) => score[b] - score[a]);
  // v131: daytime swords: when two walls score about the same, the shorter run wins (don't cross to the Bahamas edge for nothing)
  if (sp.fmHard && home) {
    const adj = new Map(order.slice(0, 4000).map((k) => { const la = g.lat0 + Math.floor(k / g.nx) * g.dlat, lo = g.lon0 + (k % g.nx) * g.dlon, d = runNm(k, la, lo); return [k, score[k] * (1 - 0.006 * Math.max(0, d - 20))]; }));
    order = [...adj.keys()].sort((a, b) => adj.get(b) - adj.get(a));
  }
  // v238: a spot 34 nm closer for one point less is the better trip. 20 nm of running is worth a point: enough to settle near ties, no more
  else if (home) { const adj = new Map(order.map((k) => [k, score[k] - Math.min(S.maxRun, runNm(k, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon)) / 20])); order.sort((a, b) => adj.get(b) - adj.get(a)); }
  if (rank) { const rk = new Map(order.map((k) => [k, rank(k, score[k])])); order = order.filter((k) => rk.get(k) > 0).sort((a, b) => rk.get(b) - rk.get(a)); }
  // v307 (round 21: at Clearwater and Tarpon Springs the charted reefs and wrecks took 7 of the top 8, and survey ledges only
  // showed past 90 nm): a surveyed ledge inside the run that scores at least 50 and 60% of the best pick alternates with the
  // charted spots (up to 3 of the 8), so the list carries a few spots the crowds don't have on their chartplotters
  const srv = btRel ? (k) => btRel[k] > 0.3 && !(hardC && hardC[k] >= 0.6) : () => false;
  if (btRel && !rank && order.length) {
    const inRun = (k) => !home || runNm(k, g.lat0 + Math.floor(k / g.nx) * g.dlat, g.lon0 + (k % g.nx) * g.dlon) <= S.maxRun;
    const best = order.find(inRun), top = best == null ? Infinity : Math.max(50, score[best] * 0.6);
    const sv = order.filter((k) => srv(k) && score[k] >= top && inRun(k));
    // alternate by picks kept, not by cells (most cells fall inside the 8 nm between picks)
    if (sv.length) { const ss = new Set(sv), ch = order.filter((k) => !ss.has(k));
      order = (function* () { let i = 0, j = 0; while (i < ch.length || j < sv.length) yield (spots.length % 2 === 1 && j < sv.length && spots.filter((s) => s.srv).length < 3) || i >= ch.length ? sv[j++] : ch[i++]; })(); }
  }
  const spots = [];
  // v279 (Tyler, Dec 11 2026: 7 sailfish out front of Fort Pierce in 120-130 ft, on the hard bottom where the red snapper are thick;
  // our pick was 2 nm outside it in 190 ft: "we just would have run past this to 150 ft"). Florida sailfish: when charted reef or
  // hard bottom in 100-150 ft within 3 nm scores nearly as well (6 points), the pick goes there. Captains say the same:
  // the reef line in 120-150 ft is where the sails and bait stack up (Florida Sportsman). The score shown is that spot's own.
  const reefSnap = (k0) => {
    if (!sp.reef || !hard) return k0;
    const j0 = Math.floor(k0 / g.nx), i0 = k0 % g.nx, la0 = g.lat0 + j0 * g.dlat, cl = Math.cos(la0 * Math.PI / 180);
    const rj = Math.ceil(3 / (Math.abs(g.dlat) * 60)), ri = Math.ceil(3 / (Math.abs(g.dlon) * 60 * cl));
    let best = k0, bv = -Infinity;
    for (let j = Math.max(0, j0 - rj); j <= Math.min(g.ny - 1, j0 + rj); j++) for (let i = Math.max(0, i0 - ri); i <= Math.min(g.nx - 1, i0 + ri); i++) {
      const c = j * g.nx + i, ft = -dep[c] * 3.2808;
      if (!(score[c] >= score[k0] - 6) || !(ft >= 100 && ft <= 150) || !(hard[c] > 0)) continue;
      if (Math.hypot((j - j0) * g.dlat * 60, (i - i0) * g.dlon * 60 * cl) > 3) continue;
      const v = score[c] + 4 * hard[c]; if (v > bv) { bv = v; best = c; }
    }
    return best;
  };
  // v280 (Tyler: "When you put a number, can you make a zone around it where you think the fishing should be?"): the water joined
  // to the pick that scores within 4 points of it, out to 3 nm, drawn as a dashed outline around the number
  const zoneOf = (k0, s0) => {
    const j0 = Math.floor(k0 / g.nx), i0 = k0 % g.nx, cl = Math.cos((g.lat0 + j0 * g.dlat) * Math.PI / 180);
    const rj = Math.ceil(4 / (Math.abs(g.dlat) * 60)), ri = Math.ceil(4 / (Math.abs(g.dlon) * 60 * cl));
    const jA = Math.max(0, j0 - rj), jB = Math.min(g.ny - 1, j0 + rj), iA = Math.max(0, i0 - ri), iB = Math.min(g.nx - 1, i0 + ri);
    const W = iB - iA + 3, H = jB - jA + 3, m = new Float32Array(W * H), lim = Math.max(25, s0 - 4), q = [k0], seen = new Set(q);
    while (q.length) {
      const c = q.pop(), j = Math.floor(c / g.nx), i = c % g.nx; m[(j - jA + 1) * W + (i - iA + 1)] = 1;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jj = j + a, ii = i + b; if (jj < jA || jj > jB || ii < iA || ii > iB) continue;
        const cc = jj * g.nx + ii; if (seen.has(cc)) continue; seen.add(cc);
        if (score[cc] >= lim && Math.hypot((jj - j0) * g.dlat * 60, (ii - i0) * g.dlon * 60 * cl) <= 3) q.push(cc);
      }
    }
    return contourRings({ nx: W, ny: H, lat0: g.lat0 + (jA - 1) * g.dlat, lon0: g.lon0 + (iA - 1) * g.dlon, dlat: g.dlat, dlon: g.dlon }, m, [0.5])[0]?.rings.map((r) => r.map((p) => [p[0], p[1]])) || [];
  };
  for (const k0 of order) {
    const k = srv(k0) ? k0 : reefSnap(k0), j = Math.floor(k / g.nx), i = k % g.nx, la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon;
    if (home && runNm(k, la, lo) > S.maxRun) continue;
    // v307: a surveyed ledge is its own structure: it may sit 3 nm from a charted pick (8 nm between two of a kind)
    const sk = srv(k); if (spots.some((s) => rangeBearing([s.lat, s.lon], [la, lo])[0] < (sk !== !!s.srv ? 3 : 8))) continue;
    if (sp.curOk && cur[k] > sp.curOk + 1.5) continue;   // v221: for the rest the points do it (2.0 kt keeps 48%, 2.4 kt 22%, under the 25 a pick needs), no second cutoff
    const fmK = swDep && swDep[k] ? swDep[k] : -dep[k] / FATHOM, [dMin, dMax] = fdK;  // your depth range for this fish, if set
    if ((dMin != null && fmK < dMin) || (dMax != null && fmK > dMax)) continue;
    const rec = {}; cell(k, rec); const { pb, pc, po, pe, sf, bf, pp, ph, pf, pl, pw, pr, pg, ox, ml, md, gb } = rec, rig = pg > 0.02 ? rigBest(la, lo, sp.rigOut) : null;
    let weed = null;                                             // the sighting that counted
    if (pw > 0.12) { const cl = Math.cos(la * Math.PI / 180); let best = 0; for (const p of weedSeen(fxW)) { const nm = Math.hypot((p[0] - la) * 60, (p[1] - lo) * 60 * cl), v = weedWorth(nm, p[2]); if (v > best) { best = v; weed = { nm, age: p[2], day: fxW.days[p[2]] || null }; } } }
    const why = sp.surfW === 0 ? [] : [`${T[k].toFixed(1)}°F${hourly[k] ? '' : ' (daily)'}`];
    if (sf === sf) why.push(`${Tsub[k].toFixed(0)}°F at ${ZLEV[sp.sub[0]].l.replace('~', '')}`);
    if (bf === bf) why.push(`${Tbot[k].toFixed(0)}°F on the bottom`);
    if (cur[k] === cur[k]) why.push(`${cur[k].toFixed(1)} kt current`);
    if (pb > 0.6 && sp.w.brk) why.push('on a temp break'); if (pc > 0.6 && sp.w.chl) why.push(pp > 0.6 && !(lchl[k] === lchl[k]) ? 'plankton edge' : 'color edge'); if (po > 0.6) why.push('steep bottom / canyon wall'); if (pe > 0.6 && sp.w.eddy) why.push('eddy edge'); if (pf > 0.6) why.push('on a front'); if (pr > 0.5) why.push('on the reef edge'); if (rig) why.push(`${rig.nm < 1.5 ? 'at' : `${Math.round(rig.nm)} nm from`} ${rig.r[2] ? `the ${rig.r[2]} rig` : 'a deepwater rig'}`); if (weed) why.push(weed.nm < 1.5 ? 'on floating weed' : 'floating weed close by'); if (pl > 0.6) why.push('salinity edge'); if (ox < OX_UP - 0.5 && sp.ox === 'up') why.push('low oxygen below'); if (ox < OX_DN && sp.ox === 'dn') why.push('low oxygen'); if (ml < MLD_LO - 25) why.push('shallow mixed layer'); if (ph > 0.6) why.push('on charted reefs / wrecks');
    if (gb > 0.75) why.push('right bottom');
    if (rec.prip > 0.5) why.push('on a rip over the reef');
    if (md > 0.75) why.push('mud bottom');
    if (sp.clr && clr[k] === clr[k]) why.push(`${Math.round(clr[k])} ft visibility`);
    why.push(fmTxt(fmK));
    if (sp.drop) why.push(`baits on the bottom at ~${(Math.round(fmK * 6 / 50) * 50).toLocaleString()} ft`);
    if (sp.curOk && cur[k] > 2) why.push('in the Stream: heavy weight and a fast drop');
    // v275: put a Florida sword pick on the feature itself, a little down-current of it (where captains say the bites come)
    let pla = la, plo = lo;
    if (swFL) { const f = swfNear(la, lo, 1.3); if (f && f.w > 0.15) { const c = curAt(f.r[0], f.r[1]), sp0 = c ? Math.hypot(c[0], c[1]) : 0, ue = sp0 > 0.05 ? c[0] / sp0 : 0, vn = sp0 > 0.05 ? c[1] / sp0 : 1;
      pla = f.r[0] + vn * 0.15 / 60; plo = f.r[1] + ue * 0.15 / 60 / Math.cos(f.r[0] * Math.PI / 180);
      why.unshift(f.r[4] > 0 ? `just down-current of a ${f.r[3]} ft rise in ${f.r[2].toLocaleString()} ft` : `by a ${f.r[3]} ft drop-off in ${f.r[2].toLocaleString()} ft`); } }
    // v299: a Florida bottom pick that the depth survey made (not a charted reef or wreck) goes on the ledge itself
    let fmP = fmK;
    if (btRel && btRel[k] > 0.3 && !(hardC && hardC[k] >= 0.6)) { const f = btfNear(la, lo, btR, btLo, btHi); if (f) { pla = f.r[0]; plo = f.r[1]; fmP = f.r[2] / 6;
      const iD = why.indexOf(fmTxt(fmK)); if (iD >= 0) why[iD] = fmTxt(fmP);
      why.unshift(f.r[4] > 0 ? `on a ${f.r[3]} ft ledge or hump in ${f.r[2]} ft (NOAA depth survey, not a charted spot)` : `at the foot of a ${f.r[3]} ft ledge in ${f.r[2]} ft (NOAA depth survey, not a charted spot)`); } }
    // v300: check the pick where it ends up, not just its cell: a reef snap or a feature move can carry it over the line
    if (usOnly || noCuba) { const w = B0.waters(home, pla, plo); if (w && (usOnly || w === 'cu')) continue; }
    spots.push({ lat: pla, lon: plo, score: Math.round(score[k]), zone: zoneOf(k, score[k]), why, d: { T: T[k], tf: tempFit(T[k], sp.t), ok: [sp.t[1], sp.t[2]], hourly: !!hourly[k], kt: cur[k], fm: fmK, pb, pc, po, pe, ph,
      sub: sf === sf ? { T: Tsub[k], fit: sf, at: ZLEV[sp.sub[0]].l, ok: [subWin[1], subWin[2]] } : null, bot: bf === bf ? { T: Tbot[k], fit: bf, ok: [sp.bot[1], sp.bot[2]] } : null,
      vis: clr[k] === clr[k] ? clr[k] : NaN, visOk: sp.clr, pp, plkOnly: pp > 0.6 && !(lchl[k] === lchl[k]), pf, pl, pw, weed, weedIn: !fxW ? '' : weedCoast(la, lo) ? 'land' : 'cloud', pr, rig, ox, ml, md, gb, oxAs: sp.ox, oxAt: ok ? ZLEV[FX[ok].lev].l : '', sal: rec.sal, chl: lchl[k] === lchl[k] ? 10 ** lchl[k] : NaN, plk: lplk[k] === lplk[k] ? 10 ** lplk[k] : NaN,
      steps: rec.steps, edges: struct0.e0, info: fishInfo, w: sp.w } });
    if (fmP !== fmK) spots[spots.length - 1].d.fm = fmP;
    if (sk) spots[spots.length - 1].srv = true;
    if (spots.length >= 8) break;
  }
  const fishGrid = { ...g, v: score, date: (S.data.goes?.date || sst.date), times: S.data.goes?.times?.slice(-1) };
  const fishT = { ...g, v: T, mask: hourly, date: fishGrid.date, times: fishGrid.times };
  if (sp.inshore) S.fishT = fishT;                              // the inshore spots read their temps from it
  const out = { fishGrid, fishT, fishCur: { ...g, v: cur }, fishX: { ...g, sub: fxS ? Tsub : null, bot: fxB ? Tbot : null, plk: fxP ? lplk : null, clr: fxC ? clr : null, dep, sp },
    fishInfo, fishSpots: sp.inshore ? inshoreSpots(sp) : spots, fishSea: sea ? { ...g, v: sea } : null };
  if (probe) return out;
  FISH_OUT.set(outKey, out);
  if (FISH_OUT.size > 16) FISH_OUT.delete(FISH_OUT.keys().next().value);
  return out;
}
// ---------- v207: Surface action / Bottom action (the best water for any fish), and a better fish when yours is slow ----------
// S.mix is 'top' or 'bot' while one of the two "any fish" choices is picked; S.species stays a real fish underneath, so
// everything else that reads it (Analysis, Outlook, the emails) is untouched.
const MIX_LBL = { top: 'Surface action (any fish)', bot: 'Bottom action (any fish)' };
const MIX = { tok: 0, key: '', run: '', out: null }, ALT = { tok: 0, key: '', run: '', best: undefined };
const mixOn = () => S.prod === 'fish' && !!S.mix && !PLAY?.fish;
const fishName = () => (S.mix && S.prod === 'fish' ? MIX_LBL[S.mix] : SPECIES[S.species]?.label || '');
const onBottom = (k) => !!SPECIES[k].bottom || k === 'amberjack';       // reef and wreck fish, though scored like the others
// v208: what's usually around by month, and what you mostly can't keep, live in outlook.js (the emails use them too)
const homeLL = () => { const p = PORTS.find((x) => x[0] === S.home), c = map.getCenter(); return p ? [p[1], p[2]] : [c.lat, c.lng]; };
const seasonOff = (k) => window.BLOutlook?.offSeason(k, ...homeLL(), S.date || undefined) || null;
const inSeason = (k) => !seasonOff(k) && !window.BLOutlook?.mostlyClosed(k, ...homeLL(), S.date || undefined);
const rareNow = (k) => (k && !String(k).startsWith('mix:') && window.BLOutlook?.rareHere?.(k, ...homeLL())) || null;   // v266: water can be right for a fish that is seldom caught there
const anyKey = () => `${S.species}|${S.home}`;
// the fish you picked isn't around now: no picks and no heat map, just when they are. "Score it anyway" brings them back.
// v222 (round 14: "Grand Isle red snapper gets picks though the season is closed"): a closed season counts the same way
const shutNow = (k) => window.BLOutlook?.closedNow?.(k, ...homeLL(), S.date || undefined) || null;
function offNow() { return !S.mix && S.anyway !== anyKey() ? seasonOff(S.species) || shutNow(S.species) : null; }
// v261 (round 18): o = any closure, so the warning can stay up after Score it anyway
const offTxt = (o = S.fishOff) => offTxt1(o) + (o.note ? ' ' + tx(o.note) : '');
const offTxt1 = (o) => (o.opens ? tx('{f}: keeping them is closed in {p} until {d}.', { f: tx(SPECIES[S.species].label), p: tx(o.shut), d: tx(o.opens) }) : /all year/.test(o.shut || '') ? tx('{f}: keeping them is closed in {p}.', { f: tx(SPECIES[S.species].label), p: tx(o.shut) }) : o.shut ? tx('{f}: keeping them is closed in {p} now. Check the state rules for the next opening.', { f: tx(SPECIES[S.species].label), p: o.shut }) : offTxt0());
const offTxt0 = () => tx("{f} aren't usually around {p} now. Typical season: {w}.", { f: tx(SPECIES[S.species].label), p: S.home || '', w: S.fishOff.when });
function scoreAnyway() { S.anyway = anyKey(); ALT.key = ''; buildFish(); if (S.prod === 'ana') { buildAnalysis(); renderAnalysis(); } autoRange(true); renderRaster(); drawLegend(); chart.draw(); }
// ---------- v208: billfish with meat fish close by ----------
// Marlin and sailfish water often has mahi, tuna or wahoo on it too, and often doesn't. Each billfish pick lists the ones
// that score 50+ within 5 nm; with S.meat on, only those spots are picked, ranked on both (60% the billfish, 40% the rest).
const BILLFISH = new Set(['white', 'blue', 'sailA', 'striped', 'blueP', 'black', 'sailP', 'spear']);
const MEATFISH = ['mahi', 'dorado', 'yellowfin', 'bigeye', 'bluefin', 'bluefinP', 'blackfin', 'albacore', 'wahoo'];
const MEAT_NM = 5, MEAT = { tok: 0, key: '', run: '', list: null };
const meatable = () => !S.mix && BILLFISH.has(S.species) && !S.fishOff;
function meatPeak(g, r) {                                        // best score within 5 nm of each cell (two passes: across, then down)
  const rj = Math.max(1, Math.round(MEAT_NM / 60 / g.dlat)), ri = Math.max(1, Math.round(MEAT_NM / 60 / g.dlon / Math.cos(g.lat0 * Math.PI / 180)));
  const a = new Float32Array(r.length), b = new Float32Array(r.length);
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { let m = 0; for (let x = Math.max(0, i - ri); x <= Math.min(g.nx - 1, i + ri); x++) { const v = r[j * g.nx + x]; if (v > m) m = v; } a[j * g.nx + i] = m; }
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { let m = 0; for (let y = Math.max(0, j - rj); y <= Math.min(g.ny - 1, j + rj); y++) { const v = a[y * g.nx + i]; if (v > m) m = v; } b[j * g.nx + i] = m; }
  return b;
}
function meatApply() {
  const L0 = MEAT.list || [], g = S.data.fish;
  if (S.meat && L0.length && L0[0].v.length === g.v.length) {
    const top = bestScore(), best = new Float32Array(g.v.length);
    for (const { v } of L0) for (let i = 0; i < best.length; i++) if (v[i] > best[i]) best[i] = v[i];
    const o = inBox(fishBox, () => scoreFish(S.species, true, (k, sc) => (best[k] >= 50 && sc >= top * 0.6 ? sc * 0.6 + best[k] * 0.4 : 0)));
    if (o?.fishSpots.length) S.fishSpots = o.fishSpots;
  }
  for (const s of S.fishSpots || []) {
    const i = Math.round((s.lat - g.lat0) / g.dlat) * g.nx + Math.round((s.lon - g.lon0) / g.dlon);
    s.near = !S.meat ? [] : L0.map(({ k, v }) => [SPECIES[k].label, Math.round(v[i])]).filter(([, x]) => x >= 50).sort((a, b) => b[1] - a[1]).slice(0, 3);
  }
}
const meatPeaks = (list) => list.map(({ k, v, g }) => ({ k, v: meatPeak(g, v) }));
function meatFish() {
  if (PLAY?.fish || !meatable()) { MEAT.tok++; MEAT.run = ''; return; }
  const key = poolKey('meat');
  if (MEAT.key === key) { meatApply(); return; }
  if (S.meat && S.prod === 'fish') S.fishSpots = null;           // the bar says "Scoring the water…"
  if (MEAT.run === key) return;
  sweep(MEAT, 'meat', S.meat ? 100 : 700, (list) => {
    MEAT.list = meatPeaks(list);
    if (!meatable()) return;
    if (!S.fishSpots) { const o = scoreFish(S.species); S.fishSpots = o ? o.fishSpots : []; }
    meatApply(); if (S.meat) altFish(); renderSpots(); chart.draw();
    if (S.prod === 'ana' && S.meat) { buildAnalysis(); renderAnalysis(); }
  });
}
function setMeat(on) {
  S.meat = !!on; store.set('meat', S.meat); map.closePopup();      // a card for a spot that may not be on the new list
  if (!on) status(tx('Spots updated: the best water for {f}, whether or not mahi, tuna or wahoo are close by.', { f: tx(SPECIES[S.species].label).toLowerCase() }));
  buildFish(); if (!on) { for (const s of S.fishSpots || []) s.near = []; renderSpots(); }   // v301: the note and "Close by" lines go at once
  if (S.prod === 'ana') { buildAnalysis(); renderAnalysis(); } chart.draw();
}
function fishPool(grp) {
  const hp0 = PORTS.find((x) => x[0] === S.home), c = map.getCenter(), ins = !!SPECIES[S.species]?.inshore;
  const la = hp0 ? hp0[1] : c.lat, lo = hp0 ? hp0[2] : c.lng;
  if (grp === 'meat') { const L0 = speciesFor(spOcean, la, lo).map(([k]) => k); return MEATFISH.filter((k) => L0.includes(k) && inSeason(k)); }
  const all = speciesFor(spOcean, la, lo).filter(([k, v]) => !(v.drop && !v.bottom) && inSeason(k)).map(([k]) => k);   // daytime swords are their own trip
  if (grp === 'rank') return all.filter((k) => !SPECIES[k].inshore && k !== 'swordN');
  if (grp === 'alt') return all.filter((k) => k !== S.species && !!SPECIES[k].inshore === ins);
  return all.filter((k) => !SPECIES[k].inshore && k !== 'swordN' && onBottom(k) === (grp === 'bot'));
}
// temps at the other depths those fish feed at (the picks themselves only load one)
const SUBS = new Map();
function subAt(lev) {
  const g = S.data.fx_sub; if (g && (g.lev || 0) === lev) return g;
  const h = SUBS.get(lev); return h && h.day === S.date && covers(h.g, FX.sub.res, FX.sub.cells) ? h.g : null;
}
const depthsIn = (k) => (!SPECIES[k].sub || !!subAt(SPECIES[k].sub[0])) && (!SPECIES[k].bot || covers(S.data.fx_bot, FX.bot.res, FX.bot.cells));
async function loadDepths(keys) {
  const jobs = [loadRunDepth()], day = S.date;
  for (const lev of new Set(keys.filter((k) => SPECIES[k].sub).map((k) => SPECIES[k].sub[0]))) if (!subAt(lev)) jobs.push(loadFx('sub', lev).then((g) => SUBS.set(lev, { g, day })));
  for (const x of new Set(keys.map((k) => oxKey(SPECIES[k])).filter(Boolean))) if (!covers(S.data[`fx_${x}`], FX[x].res, FX[x].cells)) jobs.push(loadFx(x, FX[x].lev).then((g) => { if (S.date === day) S.data[`fx_${x}`] = g; }));
  for (const x of ['frt', 'sal']) if (keys.some((k) => SPECIES[k].w[x]) && !covers(S.data[`fx_${x}`], FX[x].res, FX[x].cells)) jobs.push(loadFx(x, 0).then((g) => { if (S.date === day) S.data[`fx_${x}`] = g; }));
  for (const x of ['mld']) if (keys.some((k) => SPECIES[k].mld) && !covers(S.data[`fx_${x}`], FX[x].res, FX[x].cells)) jobs.push(loadFx(x, 0).then((g) => { if (S.date === day) S.data[`fx_${x}`] = g; }));
  if (keys.some((k) => SPECIES[k].weed) && !weedHas(S.data.fx_weed)) jobs.push(loadWeedPicks().then((g) => { if (S.date === day) S.data.fx_weed = g; }));
  if (keys.includes('swordD')) jobs.push(loadSwf());
  if (keys.some((k) => SPECIES[k].bot) && !covers(S.data.fx_bot, FX.bot.res, FX.bot.cells)) jobs.push(loadFx('bot', 0).then((g) => { if (S.date === day) S.data.fx_bot = g; }));
  await Promise.race([Promise.allSettled(jobs), new Promise((z) => setTimeout(z, 9000))]);     // never hold the picks for a slow server
}
// scores fish one at a time, yielding between them so a phone stays responsive. A fish whose feeding-depth temps didn't load
// is left out: without them it would score too high next to the others.
function* scoreEach(keys) { for (const k of keys) { if (!depthsIn(k)) continue; const o = scoreFish(k, true); if (o) yield { k, o }; } }
function mergeFish(list) {
  if (!list.length) return null;
  const g = list[0].o.fishGrid, v = new Float32Array(g.v.length).fill(NaN);
  for (const { o } of list) { const a = o.fishGrid.v; for (let i = 0; i < v.length; i++) if (a[i] === a[i] && !(a[i] <= v[i])) v[i] = a[i]; }
  const all = list.flatMap(({ k, o }) => o.fishSpots.map((s) => ({ ...s, fish: k }))).sort((a, b) => b.score - a.score), spots = [];
  for (const s of all) {
    if (spots.some((x) => rangeBearing([x.lat, x.lon], [s.lat, s.lon])[0] < 8)) continue;
    const i = Math.round((s.lat - g.lat0) / g.dlat) * g.nx + Math.round((s.lon - g.lon0) / g.dlon);
    s.also = list.filter(({ k }) => k !== s.fish).map(({ k, o }) => [SPECIES[k].label, Math.round(o.fishGrid.v[i])]).filter(([, x]) => x >= 50 && x >= s.score - 15).sort((a, b) => b[1] - a[1]).slice(0, 3);
    spots.push(s); if (spots.length >= 8) break;
  }
  return { ...list[0].o, fishGrid: { ...g, v }, fishSpots: spots };
}
const poolKey = (grp) => [grp, spOcean, grp === 'rank' ? '' : S.species, S.skip.join(), FISH_IN.key, S.home, S.maxRun, !!S.usOnly, JSON.stringify(DEPBY), gid(S.data.fx_clr), gid(S.data.fx_plk), gid(S.data.fx_frt), gid(S.data.fx_sal), gid(S.data.fx_ox), gid(S.data.fx_oxb), gid(S.data.fx_mld), gid(S.data.fx_weed), gid(S.data.ssh), WRECKS?.length, SPOTS?.length, RIGS?.length].join('|');
async function sweep(T, grp, wait, done) {
  const box = fishBox, my = ++T.tok, key = T.run = poolKey(grp), live = () => my === T.tok && (S.prod === 'fish' || (S.prod === 'ana' && grp === 'meat')) && !PLAY?.fish;
  try {
    await new Promise((z) => setTimeout(z, wait)); if (!live()) return;
    const keys = fishPool(grp); await loadDepths(keys); if (!live()) return;
    const list = [], it = scoreEach(keys);
    const next = () => inBox(box, () => it.next());
    // v297: let the page breathe between fish (Bottom action froze a wide screen for 11 s in one go)
    for (let x = next(); !x.done; x = (await new Promise((z) => setTimeout(z, 0)), live() ? next() : { done: true })) { if (grp === 'rank') { RANK.n++; paintRank(); } list.push(grp === 'rank' ? rankRow(x.value) : grp === 'alt' ? { k: x.value.k, s: x.value.o.fishSpots[0]?.score || 0 } : grp === 'meat' ? { k: x.value.k, v: x.value.o.fishGrid.v, g: x.value.o.fishGrid } : x.value); await new Promise((z) => setTimeout(z, 0)); if (!live()) return; }
    if (!live()) return;                                          // left mid-sweep: don't keep a partial list
    T.key = key; inBox(box, () => done(list));
  } catch (e) { console.warn('scoring other fish', e); if (my === T.tok) { T.key = key; done([]); } } finally { if (my === T.tok) T.run = ''; }
}
function mixFish() {
  const key = poolKey(S.mix);
  if (MIX.key === key && MIX.out) { putFish(MIX.out); return; }
  S.fishSpots = null;                                           // the bar says "Scoring the water…"
  if (MIX.run === key) return;
  sweep(MIX, S.mix, 150, (list) => {
    const o = mergeFish(list); MIX.out = o || { ...scoreFish(S.species), fishSpots: [] };
    if (!mixOn()) return;
    putFish(MIX.out); renderSpots(); autoRange(true); renderRaster(); drawLegend(); chart.draw();
  });
}
// ---------- v258: every fish in season, ranked by its best water in your run, with the reason ----------
// Asked for by a kite fisherman out of Stuart: "if sailfish is poor but mahi is good, rank them and why, so I set up right at
// sunrise". Each fish gets the score of its own #1 spot, the same number you see when you tap it.
const RANK = { tok: 0, key: '', run: '', on: false, list: null, n: 0, of: 0 };
const rankWord = (s) => (s >= 65 ? ['Good', 'g'] : s >= 50 ? ['Fair', 'f'] : ['Slow', 's']);
function rankRow({ k, o }) {
  const s = o.fishSpots[0], sp = o.fishX.sp, hp = homeRow(), deg = (t) => `${Math.round(t)}°F`;
  if (!s) return { k, s: 0, nm: NaN, why: rankNone(o, sp, deg) };
  const d = s.d, good = [], bad = [];
  if (sp.surfW !== 0 && d.T === d.T) { if (d.tf >= 1) good.push(tx('{t} water, in its range', { t: deg(d.T) })); else if (d.tf < 0.75) bad.push([1 - d.tf, tx(d.T < d.ok[0] ? '{t} water, cooler than it likes' : '{t} water, warmer than it likes', { t: deg(d.T) })]); }
  if (d.sub && d.sub.fit < 0.75) bad.push([0.6 * (1 - d.sub.fit), tx(d.sub.T < d.sub.ok[0] ? 'too cool at {z}' : 'too warm at {z}', { z: d.sub.at.replace('~', '') })]);
  if (d.bot) { if (d.bot.fit >= 1) good.push(tx('{t} on the bottom', { t: deg(d.bot.T) })); else if (d.bot.fit < 0.75) bad.push([0.8 * (1 - d.bot.fit), tx(d.bot.T < d.bot.ok[0] ? 'bottom too cool, {t}' : 'bottom too warm, {t}', { t: deg(d.bot.T) })]); }
  const W = sp.w, edges = [W.brk && d.pb > 0.6 && 'temp break', W.chl && d.pc > 0.6 && (d.plkOnly ? 'plankton edge' : 'color edge'), W.frt && d.pf > 0.6 && 'front', W.eddy && d.pe > 0.6 && 'eddy edge', d.pr > 0.5 && 'reef edge', d.rig && 'deepwater rig', d.weed && d.weed.nm < 5 && 'floating weed', W.hard && d.ph > 0.6 && 'reefs or wrecks', W.bot && d.po > 0.6 && 'steep bottom'].filter(Boolean);
  good.push(...edges.slice(0, 3).map((x) => tx(x)));
  const lim = sp.curOk || 1.2; if (d.kt > lim + 0.3) bad.push([Math.min(0.8, 0.6 * (d.kt - lim)), tx('{k} kt of current', { k: d.kt.toFixed(1) })]);
  if (d.visOk && d.vis < d.visOk * 0.5) bad.push([0.2, tx('murky water')]);
  if (!edges.length) bad.push([0.35, tx('no strong edge close by')]);
  bad.sort((a, b) => b[0] - a[0]);
  const why = s.score >= 65 ? good.slice(0, 3) : s.score >= 50 ? [...good.slice(0, 2), ...bad.slice(0, 1).map((x) => x[1])] : bad.length ? bad.slice(0, 2).map((x) => x[1]) : good.slice(0, 2);
  const rr = rareNow(k);   // v266: rarely caught here: rank it by its odds, not just its water, and say so
  return { k, s: rr ? Math.round(s.score * rr.f) : s.score, water: s.score, f: rr ? rr.f : 1, nm: hp ? rangeBearing([hp[1], hp[2]], [s.lat, s.lon])[0] : NaN, why: why.join(', '), lat: s.lat, lon: s.lon, T: d.T };
}
// nothing in the run scores over 25: say which thing rules it out, if one does
function rankNone(o, sp, deg) {
  const { dep, bot } = o.fishX, T = o.fishT.v, sea = o.fishSea?.v; let n = 0, bt = -1, bT = NaN, bb = -1, bB = NaN;
  const fd = S.mix ? S.fishDepth : depFor(Object.keys(SPECIES).find((x) => SPECIES[x] === sp));
  for (let k = 0; k < T.length; k++) {
    const fm = -dep[k] / FATHOM; if (!(fm >= sp.fm) || (sp.fmMax && fm > sp.fmMax) || (sea && !(sea[k] <= S.maxRun))) continue;
    if (fd[0] != null && fm < fd[0] || fd[1] != null && fm > fd[1]) continue;
    n++; if (T[k] === T[k]) { const f = tempFit(T[k], sp.t); if (f > bt) { bt = f; bT = T[k]; } }
    if (bot && bot[k] === bot[k]) { const f = tempFit(bot[k], sp.bot); if (f > bb) { bb = f; bB = bot[k]; } }
  }
  if (!n) return tx('No water at the right depth in your run');
  if (sp.surfW !== 0 && bt >= 0 && bt < 0.35 && sp.surfW == null) return tx(bT < sp.t[1] ? 'Water too cool: {t} at best, likes {a}-{b}°F' : 'Water too warm: {t} at best, likes {a}-{b}°F', { t: deg(bT), a: sp.t[1], b: sp.t[2] });
  if (bb >= 0 && bb < 0.35) return tx(bB < sp.bot[1] ? 'bottom too cool, {t}' : 'bottom too warm, {t}', { t: deg(bB) });
  return tx('Nothing lines up for it in your run');
}
const homeRow = () => PORTS.find((x) => x[0] === S.home);
function rankFish() {
  if (!RANK.on || S.prod !== 'fish' || S.fishCollapsed || PLAY?.fish || !S.data.fish) return;
  const g = S.data.fish, h = homeRow(), lo = h ? h[2] + Math.round((VIEW_LNG - h[2]) / 360) * 360 : 0;
  RANK.away = !!h && !(h[1] > g.lat0 - 0.5 && h[1] < g.lat0 + g.ny * g.dlat + 0.5 && lo > g.lon0 - 0.5 && lo < g.lon0 + g.nx * g.dlon + 0.5);
  const key = poolKey('rank'); if (RANK.away || RANK.key === key || RANK.run === key) { paintRank(); return; }
  RANK.n = 0; RANK.of = fishPool('rank').length; if (RANK.home !== S.home) { RANK.list = null; RANK.home = S.home; }
  sweep(RANK, 'rank', 60, (list) => { RANK.list = list; RANK.miss = fishPool('rank').filter((k) => !list.some((x) => x.k === k)); paintRank(); rankNormal(list); });
  paintRank();
}
// v262: the same surface fish on a normal day for the date, one at a time after the ranking shows
async function rankNormal(list) {
  const my = RANK.tok, box = fishBox, c = await climReady(); if (!c) return;
  // v307: "warmer than usual" from NOAA Coral Reef Watch's own anomaly map (our global tiles), averaged over ~25 nm; our
  // quarter-degree normal read ~2 F warm on the shelf (round 21: Oregon Inlet +4-5 vs NOAA +1.7). Old way only as a fallback.
  const ga = box && gtOn() ? await Promise.race([gtGrid('ssta', { s: box.getSouth() - 0.5, n: box.getNorth() + 0.5, w: box.getWest() - 0.6, e: box.getEast() + 0.6 }, 0.05, (v) => v * 1.8).catch(() => null), new Promise((ok) => setTimeout(ok, 4000))]) : null;
  if (my !== RANK.tok || RANK.list !== list) return;
  const anomOf = (x) => (x.lat === x.lat ? (ga ? anomGrid(ga, x.lat, x.lon) : anomNear(c, x.lat, x.lon)) : NaN);
  for (const x of list) if (!onBottom(x.k) && x.s && x.anom == null && (x.norm != null || !depthsIn(x.k))) x.anom = anomOf(x);   // v307: fish with no normal-day score still get the line (Venice)
  for (const x of list) {
    if (onBottom(x.k) || !x.s || x.norm != null || !depthsIn(x.k)) continue;
    await new Promise((z) => setTimeout(z, 0)); if (my !== RANK.tok || RANK.list !== list) return;
    const o = inBox(box, () => scoreFish(x.k, true, null, c)); x.norm = Math.round((o?.fishSpots?.[0]?.score || 0) * (x.f || 1));
    x.anom = anomOf(x);
    if (RANK.on) paintRank();
  }
}
// v301 (UAT: "6°F warmer" at Oregon Inlet where NOAA Coral Reef Watch had -1.2 to +1.4): one spot on a sharp edge against a
// quarter-degree normal reads the edge, not the water. Average the departure over ~25 nm, the way NOAA's anomaly maps read.
function anomNear(c, la, lo) {
  const g = S.data.sst; if (!g?.v) return NaN;
  const r = 0.4, cl = Math.cos(la * Math.PI / 180), j0 = Math.round((la - g.lat0) / g.dlat), i0 = Math.round((lo - g.lon0) / g.dlon);
  const rj = Math.ceil(r / Math.abs(g.dlat)), ri = Math.ceil(r / cl / Math.abs(g.dlon)), st = Math.max(1, Math.floor(rj / 8));
  let s = 0, n = 0;
  for (let j = j0 - rj; j <= j0 + rj; j += st) for (let i = i0 - ri; i <= i0 + ri; i += st) {
    if (j < 0 || i < 0 || j >= g.ny || i >= g.nx) continue; const t = g.v[j * g.nx + i]; if (!(t === t)) continue;
    const a = g.lat0 + j * g.dlat, b = g.lon0 + i * g.dlon; if (Math.hypot(a - la, (b - lo) * cl) > r) continue;
    const v = climAt(c, a, b); if (v === v) { s += t - v; n++; }
  }
  return n >= 6 ? s / n : NaN;
}
function anomGrid(g, la, lo) {
  const r = 0.4, cl = Math.cos(la * Math.PI / 180); let s = 0, n = 0;
  const j0 = Math.max(0, Math.floor((la - r - g.lat0) / g.dlat)), j1 = Math.min(g.ny - 1, Math.ceil((la + r - g.lat0) / g.dlat));
  const i0 = Math.max(0, Math.floor((lo - r / cl - g.lon0) / g.dlon)), i1 = Math.min(g.nx - 1, Math.ceil((lo + r / cl - g.lon0) / g.dlon));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const v = g.v[j * g.nx + i]; if (!(v === v)) continue;
    if (Math.hypot(g.lat0 + j * g.dlat - la, (g.lon0 + i * g.dlon - lo) * cl) <= r) { s += v; n++; }
  }
  return n >= 6 ? s / n : NaN;
}
function rankVs(x) {
  if (!x.s) return '';
  if (x.norm == null) {          // v307: no normal-day score for this fish, but the water's departure still helps
    const a = x.anom; if (!(Math.abs(a) >= 1.5)) return '';
    return `<small class="rk-v">${esc(tx(a > 0 ? 'water {t}°F warmer than usual' : 'water {t}°F cooler than usual', { t: Math.round(Math.abs(a)) }))}</small>`;
  }
  const d = x.s - x.norm, a = x.anom, n = x.norm || tx('under 25');
  const t = d >= 5 ? tx('Better than usual. A normal day here this time of year: {n}', { n }) : d <= -5 ? tx('Worse than usual. A normal day here this time of year: {n}', { n }) : tx('About usual. A normal day here this time of year: {n}', { n });
  const w = Math.abs(a) >= 1.5 ? tx(a > 0 ? 'water {t}°F warmer than usual' : 'water {t}°F cooler than usual', { t: Math.round(Math.abs(a)) }) : '';
  return `<small class="rk-v ${d >= 5 ? 'g' : d <= -5 ? 's' : ''}">${esc(t)}${w ? `, ${esc(w)}` : ''}</small>`;
}
function paintRank() {
  const b = $('rankBtn'), el = $('rankBox'); if (!b) return;
  const ins = !!SPECIES[S.species]?.inshore && !S.mix;
  b.hidden = ins; b.setAttribute('aria-expanded', String(RANK.on)); b.textContent = tx(RANK.on ? 'Hide the fish ranking' : 'Rank the fish'); el.hidden = ins || !RANK.on; if (el.hidden) return;
  const L0 = RANK.list, busy = RANK.run && RANK.run !== RANK.key;
  if (RANK.away) { el.innerHTML = `<p class="hint">${tx("You're looking outside your run")}. ${tx('Spots are scored out of {p}', { p: esc(S.home) })}.</p>`; return; }
  if (!L0) { el.innerHTML = `<p class="hint">${tx('Scoring each fish… {a} of {b}', { a: RANK.n, b: RANK.of })}</p>`; return; }
  const row = (x) => { const [w, c] = rankWord(x.s); return `<li><button type="button" data-k="${x.k}"${x.k === S.species && !S.mix ? ' class="on"' : ''}><span class="rk-n"><b>${esc(tx(SPECIES[x.k].label))}</b><small>${esc(x.why)}${x.nm === x.nm ? ` · ${Math.round(x.nm)} nm` : ''}</small>${x.f < 1 ? `<small class="rk-v s">${esc(tx(x.f <= 0.6 ? 'Rarely caught here: the water scores {w}, the score is cut for the odds.' : 'Not often caught here: the water scores {w}, the score is cut for the odds.', { w: x.water }))}</small>` : ''}${rankVs(x)}</span><span class="rk-s ${c}"><b>${tx(w)}</b><small>${x.s ? `${x.s}/100` : tx('under 25')}</small></span></button></li>`; };
  const part = (bot) => { const r = L0.filter((x) => onBottom(x.k) === bot).sort((a, c) => c.s - a.s || (a.nm || 999) - (c.nm || 999)); return r.length ? `<h4>${tx(bot ? 'Bottom fish' : 'Surface fish')}</h4><ol>${r.map(row).join('')}</ol>` : ''; };
  const bot = S.mix ? S.mix === 'bot' : onBottom(S.species), [la, lo] = homeLL();
  const off = speciesFor(spOcean, la, lo).map(([k]) => k).filter((k) => !SPECIES[k].inshore && !inSeason(k)).map((k) => tx(SPECIES[k].label)), sword = speciesFor(spOcean, la, lo).some(([k]) => k === 'swordD' || k === 'swordN');
  el.innerHTML = `<p class="hint">${busy ? tx('Updating with the newest charts…') : tx('Each fish by its best water in your run. It rates the water, not the bite. Tap one to see its spots.')}</p>${part(bot)}${part(!bot)}`
    + `${off.length ? `<p class="hint">${tx('Not the season, or mostly closed: {l}.', { l: esc(off.join(', ')) })}</p>` : ''}${RANK.miss?.length ? `<p class="hint">${tx('Could not be scored right now: {l}.', { l: esc(RANK.miss.map((k) => tx(SPECIES[k].label)).join(', ')) })}</p>` : ''}${sword ? `<p class="hint">${tx('Swordfish are their own trip, so they are not ranked here.')}</p>` : ''}<p class="hint">${tx('A normal day is the same water at its usual warmth for the date (NOAA 1991-2020 average). Bottom fish are not compared.')}</p><p class="hint">${tx('Check the season and limits first')}.</p>`;
  el.querySelectorAll('button[data-k]').forEach((e) => { e.onclick = () => {
    RANK.on = false; map.closePopup(); $('species').value = e.dataset.k; $('species').onchange();
    if (innerWidth <= 1024) setFishCollapsed(true); else $('fishPanel').scrollTop = 0;
  }; });
}
function openRank(on) {
  RANK.on = on; if (on && SPECIES[S.species]?.inshore && !S.mix) { offshoreBase(); $('species').value = S.species; $('species').onchange(); }
  paintRank(); rankFish();
}
// slow for the fish you picked (nothing at 50 or better): see what else in range scores well
const bestScore = () => Math.max(0, ...(S.fishSpots || []).map((s) => s.score));
function altFish() {
  if (S.prod !== 'fish' || PLAY?.fish || S.mix || bestScore() >= 50) { ALT.tok++; ALT.run = ''; ALT.best = undefined; return; }
  const key = poolKey('alt'); if (ALT.key === key || ALT.run === key) return;
  ALT.best = undefined;
  sweep(ALT, 'alt', 900, (list) => {
    // same kind of fishing first: someone rigged to troll hears about another surface fish before a bottom one
    const ok = list.filter((x) => x.s >= 50 && x.s >= bestScore() + 10).sort((x, y) => y.s - x.s);
    ALT.best = ok.find((x) => onBottom(x.k) === onBottom(S.species)) || ok[0] || null; PN_HOOK.paint?.();
  });
}
// v205: the pick stepper (bottom of this file) hangs its functions here: paint(), at(lat, lon), go(i), askOn()
const PN_HOOK = {};
if (S.prod === 'fish') S.fishCollapsed = innerWidth <= 1024;   // reopened on Where to fish
if (S.prod === 'ana') S.anaCollapsed = innerWidth <= 1024;     // v206: the write-up covered half a phone's chart on every reload; tap Analysis to read it
function drawHotspots(ctx) {
  if (PN_HOOK.dayOn?.() || (PN_HOOK.askOn?.() && S.prod === 'fish')) return;   // a day plan's own stops are up, or the assistant's own numbered spots are up: one set of numbers at a time
  ctx.save(); ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // v280: each pick's zone first, so the numbers sit on top
  ctx.save(); ctx.fillStyle = 'rgba(251, 227, 106, 0.18)';
  for (const s of S.fishSpots || []) {
    if (!s.zone?.length) continue; ctx.beginPath();
    for (const r of s.zone) r.forEach(([la, lo], n) => { const [x, y] = project(la, lo); if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath(); ctx.fill('evenodd');
    ctx.setLineDash([]); ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)'; ctx.stroke();
    ctx.setLineDash([7, 5]); ctx.lineWidth = 2.2; ctx.strokeStyle = '#fbe36a'; ctx.stroke();
  }
  ctx.restore();
  (S.fishSpots || []).forEach((s, i) => {
    const [x, y] = project(s.lat, s.lon);
    ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fillStyle = '#fbe36a'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#000'; ctx.stroke();
    ctx.fillStyle = '#000'; ctx.fillText(String(i + 1), x, y + 0.5);
  });
  ctx.restore();
}
// ---------- Inshore tides: NOAA CO-OPS predictions at the nearest station to each pick ----------
let TSTA = null;
const tstaReady = firstDraw.then(() => fetch('data/tide_stations.json')).then((r) => r.json()).then((d) => { TSTA = d.rows; }).catch(() => {});
function nearestStation(lat, lon) {
  let best = null;
  for (const r of TSTA || []) {
    if (Math.abs(r[1] - lat) > 0.4 || Math.abs(r[2] - lon) > 0.5) continue;
    const d = rangeBearing([lat, lon], [r[1], r[2]])[0];
    if (!best || d < best.d) best = { id: r[0], name: r[3], d };
  }
  return best && best.d <= 20 ? best : null;
}
// v110: the tap readout out on open water uses an ocean-side station (pier, beach, jetty, inlet, cape, "(ocean)"),
// not the closest back-bay bridge or creek, whose tide runs hours late and much smaller than the ocean's
const BAYISH = /bridge|creek|river|\bbay\b|harbor|sound|marsh|landing|cove|canal|thorofare|basin|lake|ditch|slough|icww|neck|marina|narrows|bayou/i;
const OCEANISH = /ocean|pier|beach|jetty|cape|inlet|\bpoint\b|island|light/i;
function tideStationFor(lat, lon) {
  let near = null, sea = null;
  for (const r of TSTA || []) {
    if (Math.abs(r[1] - lat) > 0.6 || Math.abs(r[2] - lon) > 0.75) continue;
    const d = rangeBearing([lat, lon], [r[1], r[2]])[0], st = { id: r[0], name: r[3], d };
    if (!near || d < near.d) near = st;
    // pier, jetty, inlet and "(ocean)" stations win over a beach-town name up to 5 nm closer (North Palm Beach is on the lagoon)
    if (OCEANISH.test(r[3]) && !BAYISH.test(r[3])) { const k = d - (/\(ocean\)|pier|jetty|inlet/i.test(r[3]) ? 5 : 0); if (!sea || k < sea.k) sea = { ...st, k }; }
  }
  const open = sample(S.data.bathy, lat, lon) < -10 && near && near.d >= 6;     // out past the beach, no station close by
  if (open) return sea && sea.d <= 30 ? sea : null;
  return near && near.d <= 20 ? near : null;
}
const tideName = (n) => (n === n.toUpperCase() ? n.toLowerCase().replace(/(^|[\s(,-])\w/g, (c) => c.toUpperCase()) : n);
const HILO = new Map();
function hiloFor(id) {
  if (HILO.has(id)) return HILO.get(id);
  const t = new Date(Date.now() - 12 * 3600e3), ymd = `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`;
  const p = fetch(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=${id}&product=predictions&datum=MLLW&interval=hilo&units=english&time_zone=gmt&format=json&begin_date=${ymd}&range=204&application=breakline`)
    .then((r) => r.json()).then((d) => (d.predictions || []).map((x) => ({ t: Date.parse(x.t.replace(' ', 'T') + ':00Z'), ft: +x.v, k: x.type === 'H' ? 'high' : 'low' })))
    .then((v) => { if (!v.length) throw new Error('no tides'); return v; })
    .catch(() => { HILO.delete(id); return null; });          // don't remember a failure; the next look retries
  HILO.set(id, p);
  return p;
}
const hmT = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dayT = (t) => { const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? '' : d.toLocaleDateString('en-US', { weekday: 'short' }) + ' '; };
// Which stage of the tide to fish, by spot type and species
function tidePlan(kind, sp, ft) {
  const flats = (kind === 'shoal' || kind === 'reef') && !(ft > 10);
  if (flats && (sp === 'reddrum' || sp === 'trout')) return { want: 'rising', why: 'rising water pushes fish up onto the flat and the oyster edges' };
  if (kind === 'drop') return { want: 'falling', why: 'falling water pulls bait off the shallows and over the edge' };
  if (kind === 'reef' && ft > 10) return { want: 'moving', why: 'either direction; the reef holds fish best when it runs, and slack is slow' };
  if (sp === 'tarpon' || sp === 'snook') return { want: 'falling', why: 'the outgoing pulls bait out through the pass and past the structure' };
  return { want: 'falling', why: 'the first hours of the outgoing flush bait out; the incoming brings clean water' };
}
// Moving water: the middle of each stage (1-3.5 h after the turn) runs hardest
function tideHtml(pts, kind, spKey, ft) {
  const now = Date.now(), plan = tidePlan(kind, spKey, ft), wins = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], stage = a.k === 'high' ? 'falling' : 'rising';
    const w0 = a.t + Math.min(3600e3, (b.t - a.t) * 0.15), w1 = Math.min(b.t - 3600e3, a.t + 3.5 * 3600e3);
    if (w1 < now || w0 > now + 36 * 3600e3 || w1 <= w0) continue;
    wins.push({ stage, a: Math.max(w0, now), b: w1, best: stage === plan.want || plan.want === 'moving' });
  }
  const turns = pts.filter((x) => x.t > now - 3600e3).slice(0, 4).map((x) => `${x.k === 'high' ? 'High' : 'Low'} ${dayT(x.t)}${hmT(x.t)} (${x.ft.toFixed(1)} ft)`).join(' · ');
  const cur = pts.findIndex((x) => x.t > now), stageNow = cur > 0 ? (pts[cur - 1].k === 'high' ? 'falling' : 'rising') : null;
  const best = wins.filter((w) => w.best)
    .slice(0, plan.want === 'moving' ? 3 : 2).map((w) => (w.a === now ? `now–${hmT(w.b)}` : `${dayT(w.a)}${hmT(w.a)}–${hmT(w.b)}`)).join(', ');
  tideHtml.wins = wins.filter((w) => w.best); tideHtml.stageNow = stageNow;
  return `${stageNow ? `<b>Now ${stageNow}</b> · ` : ''}${turns}${best ? `<br><b>Fish the ${plan.want} tide:</b> ${best} <span class="dim">(${plan.why})</span>` : ''}`;
}
// ---------- Inshore solunar: the next majors/minors at this spot, and whether they line up with the tide to fish ----------
const SOL_LBL = { overhead: 'moon overhead', underfoot: 'moon underfoot', moonrise: 'moonrise', moonset: 'moonset' };
function solunarHtml(lat, lon, pts, tideWins) {
  const now = Date.now(), d = new Date(), t0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const turns = (pts || []).map((x) => ({ t: x.t, k: x.k }));
  const days = [Solunar.summary(t0, lat, lon, turns), Solunar.summary(t0 + 864e5, lat, lon, turns)];
  const wins = days.flatMap((x) => x.windows).filter((w) => w.b > now && w.a < now + 30 * 3600e3).slice(0, 3);
  if (!wins.length) return '';
  const items = wins.map((w) => {
    const tags = w.tags.filter((x) => !/tide/.test(x));
    const lines = (tideWins || []).find((tw) => Math.min(tw.b, w.b) - Math.max(tw.a, w.a, now) >= 30 * 60e3);
    const txt = `${w.kind === 'major' ? 'Major' : 'Minor'} ${w.a <= now ? `now–${hmT(w.b)}` : `${dayT(w.a)}${hmT(w.a)}–${hmT(w.b)}`} <span class="dim">${SOL_LBL[w.why]}${tags.length ? ` + ${tags.join(', ')}` : ''}</span>`;
    return lines ? `<b class="star">★ ${txt} · lines up with your ${lines.stage} tide</b>` : txt;
  });
  const p = days[0];
  return `<br><b>Solunar:</b> ${items.join(' · ')} <span class="dim">(${p.phase}, ${'★'.repeat(p.stars)}${'☆'.repeat(4 - p.stars)})</span>`;
}
// ---------- Wind, rain and seas from NOAA (Tyler 2026-12-04: off Open-Meteo, whose free API is non-commercial only) ----------
// v239: nwOwn (our own copy, wx.py) comes first; what follows is the fallback when it can't be read.
// Wind + rain: NOAA GFS (0.5°, every 3 h, ~7 days). Seas: NOAA WaveWatch III (0.5°, hourly, ~6 days). Both public domain,
// read through PacIOOS' ERDDAP and Breakline's /erddap/ proxy. Every request is snapped to the model's 0.5° grid and starts
// at 00Z today, so the CDN keeps one shared copy per area per day: the first look at an area waits ~2-5 s on NOAA, every
// look after that (anyone's) is ~0.1 s. Everything comes back hourly (3-hourly GFS interpolated) in Open-Meteo's old shape,
// so the forecast table, graph, map layer and tap readout didn't have to change.
const NW_DAY0 = () => `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
const NW_SNAP = (x) => Math.round(x * 2) / 2;
const NW_L360 = (lo) => ((lo % 360) + 360) % 360;
// v239: our own copy of the same models first (outlook.js wxCell): quicker, works when NOAA's server doesn't, and has gusts.
// null when we have none; then nwGrid asks NOAA as before
async function nwOwn(s, n, w, e, st) {
  const z = Math.min(3, Math.log2(st)); if (!Number.isInteger(z) || !(await BLOutlook.wxIndex())) return null;
  const d = 0.5 * st, lats = [], lons = []; s = Math.round((s + 90) / d) * d - 90;      // onto the files' own rows
  for (let a = s; a <= n + 1e-6; a += d) lats.push(a); for (let a = w; a <= e + 1e-6; a += d) lons.push(wrapLon(a));
  const C = await Promise.all(lats.flatMap((a) => lons.map((o) => BLOutlook.wxCell(clamp(a, -89, 89), o, z))));
  const T = C.find(Boolean)?.T; if (!T) return null;
  const hours = []; for (let t = T[0]; t <= T[T.length - 1]; t += 3600e3) hours.push(t);
  const hr = (V) => hours.map((t) => { const x = (t - T[0]) / (T[1] - T[0]), k = Math.min(T.length - 2, Math.floor(x)), f = x - k, a = V[k], b = V[k + 1]; return a != null && b != null ? a + (b - a) * f : f < 0.5 ? a : b; });
  const none = hours.map(() => null);
  const pts = C.map((c, k) => {
    const lat = lats[Math.floor(k / lons.length)], lon = lons[k % lons.length];
    if (!c) return { lat, lon, ws: none, wd: none, wg: none, rain: none, wh: null, wp: null, wdir: null };
    const u = hr(c.u), v = hr(c.v), sea = c.hs.some((x) => x != null);
    return { lat, lon, ws: u.map((x, i) => (x == null ? null : Math.hypot(x, v[i]))), wd: u.map((x, i) => (x == null ? null : (Math.atan2(-x, -v[i]) * 180 / Math.PI + 360) % 360)), wg: hr(c.gust), rain: hr(c.rain),
      wh: sea ? hr(c.hs) : null, wp: sea ? hr(c.tp) : null, wdir: sea ? hours.map((t) => c.dir[Math.min(T.length - 1, Math.round((t - T[0]) / (T[1] - T[0])))]) : null };
  });
  return { hours, lats, lons, nx: lons.length, ny: lats.length, pts };
}
async function nwGrid(s, n, w, e, st) {
  const own = await nwOwn(s, n, w, e, st).catch((err) => { console.warn('own weather', err); return null; }); if (own) return own;
  const d0 = NW_DAY0(), w3 = NW_L360(w), e3 = Math.max(w3, NW_L360(e));
  const box = (lev) => `[(${d0}):${lev}:(last)]${lev === 3 ? '[(0.0)]' : ''}[(${s}):${st}:(${n})][(${w3}):${st}:(${e3})]`;
  const gq = ['ugrd10m', 'vgrd10m', 'pratesfc'].map((v) => `${v}${box(1)}`).join(',');
  const wq = ['Thgt', 'Tper', 'Tdir'].map((v) => `${v}${box(3)}`).join(',');
  const [gt, wt] = await Promise.all([
    getText(`/erddap/pacioos/griddap/ncep_global.asc?${encodeURIComponent(gq).replace(/%2C/g, ',')}`),
    getText(`/erddap/pacioos/griddap/ww3_global.asc?${encodeURIComponent(wq).replace(/%2C/g, ',')}`).catch(() => null),
  ]);
  const G = parseAsc(gt), W = wt ? parseAsc(wt) : null;
  const lats = G['ugrd10m.latitude'], lons = G['ugrd10m.longitude'].map((x) => (x > 180 ? x - 360 : x)), nx = lons.length, ny = lats.length, np = nx * ny;
  const gT = G['ugrd10m.time'].map((x) => x * 1000), wT = W ? W['Thgt.time'].map((x) => x * 1000) : [];
  const wLat = W?.['Thgt.latitude'] || [], wLon = (W?.['Thgt.longitude'] || []).map((x) => (x > 180 ? x - 360 : x));
  // hourly times from the first GFS step to the last one either model has
  const t0 = gT[0], t1 = gT[gT.length - 1], hours = []; for (let t = t0; t <= t1; t += 3600e3) hours.push(t);
  const lerp = (T, vals, off, stride, t) => {       // linear in time; NaN outside
    if (!T.length || t < T[0] || t > T[T.length - 1]) return NaN;
    let k = Math.min(T.length - 2, Math.max(0, Math.floor((t - T[0]) / (T[1] - T[0] || 1))));
    while (k > 0 && T[k] > t) k--; while (k < T.length - 2 && T[k + 1] < t) k++;
    const a = vals[off + k * stride], b = vals[off + (k + 1) * stride], f = T.length > 1 ? (t - T[k]) / (T[k + 1] - T[k]) : 0;
    return a === a && b === b ? a + (b - a) * f : f < 0.5 ? a : b;
  };
  const pts = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const off = j * nx + i, ws = [], wd = [], rain = [];
    for (const t of hours) {
      const u = lerp(gT, G['ugrd10m.ugrd10m'], off, np, t), v = lerp(gT, G['vgrd10m.vgrd10m'], off, np, t), pr = lerp(gT, G['pratesfc.pratesfc'], off, np, t);
      ws.push(u === u ? Math.hypot(u, v) * 1.943844 : null);
      wd.push(u === u ? (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360 : null);     // where the wind comes FROM
      rain.push(pr === pr ? pr * 3600 : null);                                          // mm per hour
    }
    // seas: the WaveWatch cell at this point (nearest sea cell within one step when this one is land)
    let wh = null, wp = null, wdir = null;
    if (W) {
      const wnx = wLon.length, wnp = wnx * wLat.length, H = W['Thgt.Thgt'];
      let best = -1, bd = 9;
      for (let jj = 0; jj < wLat.length; jj++) for (let ii = 0; ii < wnx; ii++) {
        const dd = Math.hypot(wLat[jj] - lats[j], wLon[ii] - lons[i]); if (dd > 0.75 || dd >= bd) continue;
        if (wT.some((_, k) => H[k * wnp + jj * wnx + ii] === H[k * wnp + jj * wnx + ii])) { bd = dd; best = jj * wnx + ii; }
      }
      if (best >= 0) {
        wh = [], wp = [], wdir = [];
        for (const t of hours) {
          const h = lerp(wT, H, best, wnp, t), p = lerp(wT, W['Tper.Tper'], best, wnp, t);
          const k = wT.length ? Math.max(0, Math.min(wT.length - 1, Math.round((t - wT[0]) / (wT[1] - wT[0] || 1)))) : 0;
          wh.push(h === h ? h : null); wp.push(p === p ? p : null); const dd2 = W['Tdir.Tdir'][k * wnp + best]; wdir.push(dd2 === dd2 && t <= wT[wT.length - 1] ? dd2 : null);
        }
      }
    }
    pts.push({ lat: lats[j], lon: lons[i], ws, wd, rain, wh, wp, wdir });
  }
  return { hours, lats, lons, nx, ny, pts };
}
// one spot: the 3x3 cells around it (one CDN copy per half-degree square), then the nearest cell (with seas, if any)
const NWP = new Map();
function nwPoint(lat, lon) {
  lon = wrapLon(lon);   // v188: east of the dateline
  const la = NW_SNAP(lat), lo = NW_SNAP(lon), k = `${la},${lo},${NW_DAY0()}`;
  if (!NWP.has(k)) NWP.set(k, nwGrid(la - 0.5, la + 0.5, lo - 0.5, lo + 0.5, 1).catch((e) => { NWP.delete(k); throw e; }));
  return NWP.get(k).then((g) => {
    const near = (pp) => pp.reduce((a, b) => (Math.hypot(b.lat - lat, b.lon - lon) < Math.hypot(a.lat - lat, a.lon - lon) ? b : a));
    const p = near(g.pts), sea = g.pts.filter((x) => x.wh); const ps = sea.length ? near(sea) : null;
    return { hours: g.hours, ...p, wh: ps?.wh || null, wp: ps?.wp || null, wdir: ps?.wdir || null };
  });
}
// Open-Meteo's old response shape; times as local wall-clock strings (tz: 'local' = this device, 'spot' = the spot's
// own zone (this device's if it's within 2 h of the longitude's, else by longitude), 'gmt')
function nwTzOff(lon) { const dev = -new Date().getTimezoneOffset() * 60e3, byLon = Math.round(lon / 15) * 3600e3; return Math.abs(dev - byLon) <= 2 * 3600e3 ? dev : byLon; }
function nwShape(P, tz) {
  const off = tz === 'gmt' ? 0 : tz === 'spot' ? nwTzOff(P.lon) : -new Date().getTimezoneOffset() * 60e3;
  // start at local midnight today, like the old feed (00Z is the evening before on this side of the Atlantic)
  const today = new Date(Date.now() + off).toISOString().slice(0, 10), i0 = Math.max(0, P.hours.findIndex((t) => new Date(t + off).toISOString().slice(0, 10) >= today));
  if (i0) P = { ...P, hours: P.hours.slice(i0), wg: P.wg?.slice(i0), ws: P.ws.slice(i0), wd: P.wd.slice(i0), rain: P.rain.slice(i0), wh: P.wh?.slice(i0) || null, wp: P.wp?.slice(i0) || null, wdir: P.wdir?.slice(i0) || null };
  const time = P.hours.map((t) => new Date(t + off).toISOString().slice(0, 16));
  const rain3 = P.rain.map((_, i) => { let s = 0, n = 0; for (let k = i; k < i + 3 && k < P.rain.length; k++) if (P.rain[k] != null) { s += P.rain[k]; n++; } return n ? s / 25.4 : null; });   // inches over the next 3 h
  return {
    w: { utc_offset_seconds: off / 1000, hourly: { time, wind_speed_10m: P.ws, wind_direction_10m: P.wd, wind_gusts_10m: P.ws.map((x, i) => (P.wg?.[i] != null ? Math.max(P.wg[i], x) : null)), rain_in: rain3 } },
    m: P.wh ? { hourly: { time, wave_height: P.wh, wave_period: P.wp, wave_direction: P.wdir } } : null,
  };
}
// warm the home port's forecast in the background, so Tomorrow / Forecast / tide-free best times there are instant
setTimeout(() => { try { const h = PORTS.find((x) => x[0] === S.home); if (h) nwPoint(h[1], h[2]).catch(() => {}); } catch (e) { /* nothing */ } }, 6000);

// ---------- Inshore wind (NOAA GFS hourly, knots) ----------
const WIND = new Map();
function windFor(lat, lon) {
  lon = wrapLon(lon);
  const k = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  if (!WIND.has(k)) WIND.set(k, nwPoint(lat, lon)
    .then((P) => P.hours.map((t, i) => ({ t, kt: P.ws[i], dir: P.wd[i], g: null })).filter((x) => x.kt != null && x.t < Date.now() + 3 * 864e5))
    .catch(() => null));
  return WIND.get(k);
}
const windAt = (hrs, t) => hrs.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
const windTxt = (w) => `${card(w.dir)} ${Math.round(w.kt)} kt${w.g > w.kt + 4 ? `, gusts ${Math.round(w.g)}` : ''}`;
// Which way is open water from here: the deepest direction ~1.5 nm out
function seaward(lat, lon) {
  let best = null;
  for (let a = 0; a < 360; a += 30) {
    const r = 1.5 / 60, z = depthAt(lat + r * Math.cos(a * Math.PI / 180), lon + r * Math.sin(a * Math.PI / 180) / Math.cos(lat * Math.PI / 180));
    if (z === z && (!best || z < best.z)) best = { a, z };
  }
  return best ? best.a : null;
}
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
function windNotes(w, kind, sp, lat, lon, stage) {
  const n = [], sea = seaward(lat, lon), onshore = sea != null && angDiff(w.dir, sea) <= 60, offshore = sea != null && angDiff(w.dir, sea) >= 120;
  if (w.kt >= 20) n.push('too much wind for most inshore spots; look for a lee shore');
  else if (kind === 'inlet' && onshore && w.kt >= 12 && stage === 'falling') n.push('wind against the outgoing tide: the inlet stacks up and gets rough');
  else if ((kind === 'shoal' || (kind === 'reef' && sp !== 'flounder')) && w.kt >= 12) n.push('choppy and muddy on the flats; fish the lee side or the wind-blown edge where bait piles up');
  else if (onshore && w.kt >= 8 && ['reddrum', 'trout', 'striper'].includes(sp)) n.push('onshore wind pushes bait against this shoreline: good');
  else if (offshore && w.kt >= 8) n.push('offshore wind: flatter water here, and it lowers the tide a bit');
  else if (w.kt < 6) n.push('light wind: easy to fish and sight fish');
  return n.join('; ');
}
async function addWind(box, s, stageNow) {
  const hrs = await windFor(s.lat, s.lon); if (!hrs?.length || !box.isConnected) return;
  const now = windAt(hrs, Date.now()), win = (tideHtml.winsFor?.get(box) || []).find((w) => w.a > Date.now() + 3600e3);
  let h = `<br><b>Wind now:</b> ${windTxt(now)}`;
  const note = windNotes(now, s.kind, S.species, s.lat, s.lon, stageNow);
  if (win) { const w2 = windAt(hrs, (win.a + win.b) / 2); h += ` · <b>during the ${hmT(win.a)} window:</b> ${windTxt(w2)}`; }
  h += note ? ` <span class="dim">(${note})</span>` : '';
  box.insertAdjacentHTML('beforeend', h);
}
let tideTok = 0;
async function fillTides(el) {
  const my = ++tideTok; await tstaReady;
  for (const li of el.querySelectorAll('li[data-i]')) {
    const s = S.fishSpots[+li.dataset.i], box = li.querySelector('.tides'); if (!s || !box) continue;
    const st = nearestStation(s.lat, s.lon);
    if (!st) { box.innerHTML = 'No NOAA tide station within 20 nm.' + solunarHtml(s.lat, s.lon, null, []); addWind(box, s, null); continue; }
    hiloFor(st.id).then((pts) => {
      if (my !== tideTok) return;
      box.innerHTML = pts?.length ? `<span class="dim">Tides · ${st.name} (${st.d.toFixed(1)} nm)</span><br>${tideHtml(pts, s.kind, S.species, s.ft)}` : 'Tide forecast unavailable right now.';
      (tideHtml.winsFor ||= new WeakMap()).set(box, pts?.length ? tideHtml.wins : []);
      box.insertAdjacentHTML('beforeend', solunarHtml(s.lat, s.lon, pts, pts?.length ? tideHtml.wins : []));
      addWind(box, s, pts?.length ? tideHtml.stageNow : null);
    });
  }
}
// v248: a pick across the line says so (San Diego to Mexico, Florida to the Bahamas)
const watersOf = (la, lo) => { const B = window.BLOutlook, w = B?.waters?.(PORTS.find((x) => x[0] === S.home), la, lo); return w && B.WATERS[w] ? w : ''; };
// v251: can a boat from here reach another country's water inside its run? Then offer to leave those spots out
function nearLine() {
  const p = PORTS.find((x) => x[0] === S.home), B = window.BLOutlook; if (!p || !B?.waters) return false;
  for (const f of [0.33, 0.66, 1]) for (let a = 0; a < 360; a += 15) { const r = f * S.maxRun / 60; if (B.waters(p, p[1] + r * Math.cos(a * Math.PI / 180), p[2] + r * Math.sin(a * Math.PI / 180) / Math.cos(p[1] * Math.PI / 180))) return true; }
  return false;
}
const watersTxt = (la, lo) => { const w = watersOf(la, lo); return w ? tx(window.BLOutlook.WATERS[w]) : ''; };
function renderSpots() {
  paintRank(); rankFish();
  PN_HOOK.hold?.();   // v205: while someone is stepping through the spots, a pan must not renumber them
  const el = $('spotList'); if (!el) return;
  const how = $('fishHow');
  if (how) { how.dataset.def ||= how.textContent; how.textContent = S.species === 'swordD' ? 'Daytime swords: scored only on bottom temp, the wall (steep bottom) and depth, best 250 to 400 fm and nothing under 200 fm. Surface temp does not count. Stream current is fine: the Florida drop is fished in it. Fort Pierce to the Keys: humps, ridges and drop-offs with 100+ ft of relief in 1,200 to 1,800 ft score highest, and the pick sits just down-current of the feature. A starting point, not a promise.' : S.mix === 'top' ? 'The best water in range for any fish you troll or cast to, with the fish that fits each spot. Every one is scored on its own temps, breaks, color, depth and current. Check seasons and limits before you go.' : S.mix === 'bot' ? 'The best bottom in range for any reef, wreck or deep-drop fish, with the fish that fits each spot. Scored on bottom temp, hard bottom, depth and current. Check seasons and limits before you go.' : how.dataset.def; }
  const home = PORTS.find((x) => x[0] === S.home);
  // v240: 25 out of 100 is not a tip. When even the best spot is weak, say so first (50 is the same line the planner uses)
  const weak = S.fishSpots?.length && !SPECIES[S.species]?.inshore && Math.max(...S.fishSpots.map((s) => s.score)) < 50;
  { const n = $('weakNote'); n.hidden = !weak; if (weak) n.textContent = tx('Nothing scores well for this fish in your range right now. These are the best of a weak day, so treat them as long shots.'); }
  const shutAny = !S.mix && S.anyway === anyKey() && S.fishSpots?.length ? shutNow(S.species) : null;   // v261: scored anyway, the closure still shows
  const rare = !S.mix && S.fishSpots?.length ? rareNow(S.species) : null;   // v266: the water scores, but the fish seldom shows up here
  el.innerHTML = (shutAny ? `<li class="off"><small><b>${tx('Season closed.')}</b> ${esc(offTxt(shutAny))} ${tx('Catch and release only.')}</small></li>` : '') + (rare ? `<li class="off rare"><small><b>${tx(rare.head)}</b> ${esc(tx(rare.note))} ${tx('Scores below rate the water only.')}</small></li>` : '') + ((S.fishSpots || []).map((s, i) => {
    const [d, b] = home ? rangeBearing([home[1], home[2]], [s.lat, s.lon]) : [0, 0];
    return `<li data-i="${i}"><b>${i + 1}. ${s.fish ? `${SPECIES[s.fish].label} · ` : ''}${s.score}/100</b>${s.near?.length ? `<small class="near">${tx('Close by:')} ${s.near.map(([l, x]) => `${tx(l)} ${x}`).join(' · ')}</small>` : ''}${!i && home && !S.mix && !meatable() && S.fishSpots.some((x) => x.score > s.score) ? `<small class="near">${tx('First because it scores about as well on a shorter run.')}</small>` : ''}${watersTxt(s.lat, s.lon) ? `<small class="near">${watersTxt(s.lat, s.lon)}</small>` : ''}<small>${s.why.join(' · ')}<br>${posTxt(s.lat, s.lon)}<br>${d.toFixed(0)} nm @ ${Math.round(b)}°T from ${S.home}</small>${SPECIES[S.species]?.inshore ? '<small class="tides">Loading tides…</small>' : ''}</li>`;
  }).join('') || (!S.fishSpots ? '<li><small>Scoring the water…</small></li>' : '') || (S.fishOff ? `<li class="off"><small>${esc(offTxt())}</small><button type="button" id="fishAny">${tx('Score it anyway')}</button></li>` : '') || `<li><small>${(S.fishDepth?.[0] || S.fishDepth?.[1]) ? tx('Nothing scores well inside your depth limits. Check Min and Max depth, or try another species or a longer run.') : tx('Nothing scores well in range. Try another species or a longer run.')}</small></li>`);
  if ($('fishAny')) $('fishAny').onclick = scoreAnyway;
  for (const id of ['meatRow', 'pbMeatRow']) { const e = $(id); e.hidden = !meatable(); e.querySelector('input').checked = S.meat; e.querySelector('input').onchange = (ev) => setMeat(ev.target.checked); }
  { const e = $('usRow'), c = e.querySelector('input'); e.hidden = !nearLine(); c.checked = !!S.usOnly; c.onchange = () => { S.usOnly = c.checked; store.set('usOnly', S.usOnly); map.closePopup(); MIX.key = ALT.key = MEAT.key = ''; buildFish(); if (S.prod === 'ana') { buildAnalysis(); renderAnalysis(); } renderRaster(); chart.draw(); }; }
  { const n = $('meatNote'), on = meatable() && S.meat && !!S.fishSpots?.length; n.hidden = !on;
    if (on) n.textContent = S.fishSpots[0].near?.length ? tx('Ranked on both: the billfish first, then what scores 50 or better within 5 nm.') : tx('No mahi, tuna or wahoo water near the billfish spots right now, so these are the best billfish spots.'); }
  const fi = S.fishInfo;
  const ins = !!SPECIES[S.species]?.inshore;
  if (ins) fillTides(el);
  for (const id of ['maxRun', 'depMin']) $(id).closest('.row2').hidden = ins;
  document.querySelector('#fishPanel .hint.long').hidden = ins;
  if (ins) {
    $('fishBasis').textContent = `Inshore picks: inlets, jetties, piers, reefs, shoals${map.getZoom() >= 12 ? ' and drop-offs (NOAA high-res bottom)' : ''} on screen, scored on water temp and depth for ${SPECIES[S.species].label.toLowerCase()}.${map.getZoom() < 12 ? ' Zoom in closer to add drop-offs.' : ''} Each pick lists the tides at the nearest NOAA station and when to fish them, the solunar periods (★ = lines up with that tide), and the wind.`;
  } else $('fishBasis').textContent = (learned(S.species) ? `Tuned to your ${learned(S.species).n} logged catches. ` : '') + (fi ? (SPECIES[S.species]?.surfW === 0 ? `${fi.bot ? 'Bottom temp from the ocean model.' : 'Bottom temp not loaded, so this is the wall and depth only.'} ${fi.cur ? `Current over ${SPECIES[S.species].curOk} kt counts against a spot.` : ''}` : `Water temp: hourly GOES${fi.hour ? ` (${niceHour(fi.hour)})` : ''} for ${fi.hourlyPct}% of the area, daily cloud-free for the rest. ${fi.cur ? (SPECIES[S.species]?.curOk ? `Current over ${SPECIES[S.species].curOk} kt counts against a spot.` : 'Strong current (over ~1.2 kt) counts against a spot.') : 'Currents not loaded.'}`) : '');
  PN_HOOK.paint?.();
  el.querySelectorAll('li[data-i]').forEach((li) => { li.onclick = () => { const s = S.fishSpots[+li.dataset.i]; if (innerWidth <= 1024) { setFishCollapsed(true); PN_HOOK.go?.(+li.dataset.i, true); return; } map.setView([s.lat, s.lon], Math.max(map.getZoom(), SPECIES[S.species]?.inshore ? 13 : 9)); openPick({ lat: s.lat, lon: s.lon, ...hotWhy(s, +li.dataset.i) }); }; });
}

// ---------- Ocean analysis: outline the features, then write up the water and where to go ----------
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const card = (b) => COMPASS[Math.round(((b % 360) + 360) % 360 / 45) % 8];
let ANA = null;
// one contour level on a grid no wider than ~240 cells; segments over holes/land are flagged so they don't draw
function contourAt(g, level, mask) {
  const step = Math.max(1, Math.ceil(g.nx / 240)), nx = Math.floor((g.nx - 1) / step) + 1, ny = Math.floor((g.ny - 1) / step) + 1;
  const r = { nx, ny, lat0: g.lat0, lon0: g.lon0, dlat: g.dlat * step, dlon: g.dlon * step, v: new Float32Array(nx * ny) };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = g.v[j * step * g.nx + i * step]; r.v[j * nx + i] = mask ? mask(x) : x; }
  const bad = (la, lo) => { const x = sample(r, la, lo); return x !== x || !(sample(S.data.bathy, la, lo) < -15); };
  return contourRings(r, meanFill(r.v), [level]).flatMap((c) => c.rings.map((ring) => ring.map(([la, lo, e]) => [la, lo, e || bad(la, lo)]))
    .filter((ring) => ring.some((p) => !p[2])));
}
function nameNear(lat, lon, nm = 10) {
  let best = null;
  const look = (la, lo, name) => {
    if (Math.abs(la - lat) > 0.2 || Math.abs(lo - lon) > 0.25) return;
    const [d, b] = rangeBearing([la, lo], [lat, lon]); if (d <= nm && (!best || d < best.d)) best = { d, b, name };
  };
  for (const r of SPOTS || []) if (r[3] !== 'reef') look(r[0], r[1], r[2]);
  for (const r of PLACES || []) if (r[3] === 'sea' || r[3] === 'island') look(r[0], r[1], r[2]);
  return best ? (best.d < 1 ? `at ${best.name}` : `${best.d.toFixed(0)} nm ${card(best.b)} of ${best.name}`) : '';
}
function inView(la, lo, pad = 0) { const b = map.getBounds().pad(pad); return la > b.getSouth() && la < b.getNorth() && lo > b.getWest() && lo < b.getEast(); }
function buildAnalysis() {
  const T = S.fishT; if (!T) { ANA = null; return; }
  S.data.ana = T;
  sstGeoFor = null; buildSstGeo(T);                 // breaks on the hourly-where-clear field, seam ignored
  const home = PORTS.find((x) => x[0] === S.home), sp = SPECIES[S.species] || SPECIES.yellowfin;
  // v176: water you can't reach by boat inside the run (the other side of Costa Rica from Los Suenos) is Infinity away
  const SEA = S.fishSea;
  const seaNm = (la, lo) => {
    if (!SEA) return 0;
    lo += Math.round((SEA.lon0 + (SEA.nx - 1) * SEA.dlon / 2 - lo) / 360) * 360;   // v191: either side of the dateline
    const j = Math.round((la - SEA.lat0) / SEA.dlat), i = Math.round((lo - SEA.lon0) / SEA.dlon);
    if (j < 0 || j >= SEA.ny || i < 0 || i >= SEA.nx) return 0;
    let m = Infinity;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const jj = j + a, ii = i + b; if (jj >= 0 && jj < SEA.ny && ii >= 0 && ii < SEA.nx) m = Math.min(m, SEA.v[jj * SEA.nx + ii]); }
    return m;
  };
  const run = (la, lo) => { if (!home) return null; const rb = rangeBearing([home[1], home[2]], [la, lo]); return seaNm(la, lo) === Infinity ? [Infinity, rb[1], rb[0]] : rb; };
  const A = { home, sp, run };
  // water temp across what's on screen
  const tv = []; let warm = null;
  for (let j = 0; j < T.ny; j++) for (let i = 0; i < T.nx; i++) {
    const k = j * T.nx + i, t = T.v[k]; if (t !== t) continue;
    const la = T.lat0 + j * T.dlat, lo = T.lon0 + i * T.dlon; if (!inView(la, lo)) continue;
    tv.push(t);
    if (home && t >= sp.t[1] && t <= sp.t[2]) { const [d, b] = run(la, lo); if (d < Infinity && (!warm || d < warm.d)) warm = { d, b, lat: la, lon: lo, t }; }
  }
  tv.sort((a, b) => a - b);
  A.temps = tv.length ? { lo: tv[Math.floor(tv.length * 0.05)], mid: tv[Math.floor(tv.length / 2)], hi: tv[Math.floor(tv.length * 0.95)] } : null;
  A.warm = warm;
  // temperature breaks: biggest connected fronts on screen, temps on each side
  const gr = S.geo.grad, brks = [];
  for (const cells of S.geo.brkComps || []) {
    let n = 0, sum = 0, best = -1, bm = 0;
    for (const k of cells) {
      const i = k % gr.nx, j = (k - i) / gr.nx, la = gr.lat0 + j * gr.dlat, lo = gr.lon0 + i * gr.dlon;
      if (!inView(la, lo)) continue;
      n++; sum += gr.v[k]; if (gr.v[k] > bm) { bm = gr.v[k]; best = k; }
    }
    if (n < 6) continue;
    const i = best % gr.nx, j = (best - i) / gr.nx, la = gr.lat0 + j * gr.dlat, lo = gr.lon0 + i * gr.dlon;
    const off = 3 / (gr.dlat * 60), ux = gr.ux[best], uy = gr.uy[best];
    const tw = sample(T, la + uy * off * gr.dlat, lo + ux * off * gr.dlon), tc = sample(T, la - uy * off * gr.dlat, lo - ux * off * gr.dlon);
    const east = ux * gr.dlon * Math.cos(la * Math.PI / 180), north = uy * gr.dlat;
    const z = sample(S.data.bathy, la, lo);
    const nl = Math.hypot(east, north) || 1;
    brks.push({ lat: la, lon: lo, len: n * gr.dlat * 60 * 0.85, str: bm, score: n * sum / n * Math.sqrt(n), tw, tc, ne: east / nl, nn: north / nl,
      warmSide: card(Math.atan2(east, north) * 180 / Math.PI), fm: z < 0 ? -z / FATHOM : NaN });
  }
  brks.sort((a, b) => b.score - a.score);
  A.breaks = brks.slice(0, 5).map((b, i) => ({ ...b, id: `B${i + 1}` }));
  // eddies: altimetry highs (warm core) and lows (cold core) over deep water. v108: also the relative ones, a dip
  // ringed by higher water even when the whole area reads above normal (a cool eddy off the Stream at +5 cm with
  // +20-25 cm all round it still spins like a cold eddy and pulls cooler, greener water up), and the matching bumps.
  // v151: zoomed out to zoom 4-5, sea height came in at ~0.06 degree over half an ocean, and the search below (a
  // 0.35-degree box around every cell) took 13+ s on a desktop and froze phones for 30+ s. Altimetry is ~25 km data
  // anyway, so search a copy thinned to about 0.1 degree.
  const ed = [], edB = new Map(), g0 = S.data.ssh, thin = g0 ? Math.max(1, Math.round(0.1 / Math.abs(g0.dlat))) : 1;
  let g = g0;
  if (g0 && thin > 1) {
    const nx = Math.ceil(g0.nx / thin), ny = Math.ceil(g0.ny / thin), v = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = g0.v[j * thin * g0.nx + i * thin];
    g = { ...g0, nx, ny, v, dlat: g0.dlat * thin, dlon: g0.dlon * thin };
  }
  if (g) {
    // shelf cells (shallower than ~55 fm) are left out: altimetry is unreliable there, and a frontal eddy tucked
    // against the shelf break (common south of Hatteras) is only closed on its offshore side
    const R = Math.max(2, Math.round(0.35 / Math.abs(g.dlat))), deep = new Uint8Array(g.nx * g.ny);
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) deep[j * g.nx + i] = sample(S.data.bathy, g.lat0 + j * g.dlat, g.lon0 + i * g.dlon) < -100 ? 1 : 0;
    const at = (j, i) => (deep[j * g.nx + i] ? g.v[j * g.nx + i] : NaN);
    const rim = (j, i) => { const r = []; for (let k = -R; k <= R; k++) for (const [dj, di] of [[-R, k], [R, k], [k, -R], [k, R]]) { const x = at(j + dj, i + di); if (x === x) r.push(x); } return r; };
    for (let j = R; j < g.ny - R; j++) for (let i = R; i < g.nx - R; i++) {
      const v = at(j, i); if (v !== v) continue;
      let isMax = true, isMin = true;
      for (let dj = -R; dj <= R && (isMax || isMin); dj++) for (let di = -R; di <= R; di++) { const x = at(j + dj, i + di); if (x !== x) continue; if (x > v) isMax = false; if (x < v) isMin = false; }
      if (isMax === isMin) continue;   // v151: a flat patch (every neighbour equal) is not an eddy
      const rr = rim(j, i); if (rr.length < 8 * R * 0.45) continue;
      const mean = rr.reduce((a, b) => a + b, 0) / rr.length, rel = v - mean;
      // enclosed: most of the rim at least 4 cm higher (a low) or lower (a high) than the center
      const encl = rr.filter((x) => (isMin ? x - v : v - x) >= 4).length / rr.length;
      const abs = isMax ? v >= 12 : v <= -12, relOk = Math.abs(rel) >= 6 && encl >= 0.75;
      if (!abs && !relOk) continue;
      const la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon;
      if (!inView(la, lo, 0.6) || !(sample(S.data.bathy, la, lo) < (abs ? -200 : -150))) continue;
      // v151: neighbours by 1-degree bucket; checking every eddy found so far was the zoom-4 freeze (thousands of them)
      const bk = (a, b) => `${Math.floor(a)},${Math.floor(b)}`, near = [];
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) near.push(...(edB.get(bk(la + da, lo + db)) || []));
      if (near.some((e) => rangeBearing([e.lat, e.lon], [la, lo])[0] < 35)) continue;
      { const k = bk(la, lo); if (!edB.has(k)) edB.set(k, []); edB.get(k).push({ lat: la, lon: lo }); }
      ed.push({ lat: la, lon: lo, v, rel, warm: isMax, relOnly: !abs, t: sample(T, la, lo) });
    }
  }
  A.eddies = ed.sort((a, b) => Math.max(Math.abs(b.v), Math.abs(b.rel)) - Math.max(Math.abs(a.v), Math.abs(a.rel))).slice(0, 5);
  // v116: cool eddies from the water temp itself (about 2 km, vs 15+ nm for altimetry): a pocket of cooler water ringed
  // by warmer water over deep bottom, like the frontal eddies on the inside edge of the Gulf Stream off Hatteras and the
  // Charleston Gyre. Shelf water is left out of the ring, so a pocket tucked against the shelf break still counts, but
  // the long cool band between the shelf and the Stream doesn't (water along the band is no warmer).
  {
    const b = map.getBounds().pad(0.5), deepAt = (la, lo) => sample(S.data.bathy, la, lo) < -100;   // v118: half a screen past each edge, so an eddy you just panned off stays on the list
    const tAt = (la, lo) => sample(T, la, lo);
    const step = Math.max(0.03, (b.getEast() - b.getWest()) / 160), cands = [];
    for (let la = b.getSouth() + step / 2; la < b.getNorth(); la += step) {
      const cs = Math.cos(la * Math.PI / 180);
      for (let lo = b.getWest() + step / 2; lo < b.getEast(); lo += step) {
        if (!deepAt(la, lo)) continue;
        const cv = [tAt(la, lo), tAt(la + 0.03, lo), tAt(la - 0.03, lo), tAt(la, lo + 0.03), tAt(la, lo - 0.03)].filter((x) => x === x);
        if (cv.length < 4) continue;
        const c = cv.reduce((x, y) => x + y, 0) / cv.length;
        let best = null;
        for (const r of [0.12, 0.22, 0.35]) {
          const ring = [];
          for (let k = 0; k < 16; k++) {
            const an = k * Math.PI / 8, pl = la + r * Math.sin(an), po = lo + r * Math.cos(an) / cs;
            if (!deepAt(pl, po)) continue;
            const x = tAt(pl, po); if (x === x) ring.push(x);
          }
          if (ring.length < 11) continue;
          const mean = ring.reduce((x, y) => x + y, 0) / ring.length, warmer = ring.filter((x) => x - c >= 0.8).length / ring.length;
          if (warmer >= 0.75 && mean - c >= 1.5 && (!best || mean - c > best.dT)) best = { dT: mean - c, r };
        }
        if (best) cands.push({ lat: la, lon: lo, t: c, ...best });
      }
    }
    cands.sort((x, y) => y.dT - x.dT);
    let n = 0;
    for (const q of cands) {
      if (n >= 3) break;
      if (A.eddies.some((e) => rangeBearing([e.lat, e.lon], [q.lat, q.lon])[0] < 25)) continue;
      A.eddies.push({ lat: q.lat, lon: q.lon, v: 0, rel: 0, warm: false, relOnly: true, sst: true, dT: q.dT, t: q.t }); n++;
    }
  }
  // color: blue/green edge (0.25 mg/m3 where both exist, else the median of the view)
  const c = S.data.chl; A.chl = null; A.colorLines = [];
  if (c) {
    const cv = [];
    for (let j = 0; j < c.ny; j++) for (let i = 0; i < c.nx; i++) { const x = c.v[j * c.nx + i]; if (x > 0 && inView(c.lat0 + j * c.dlat, c.lon0 + i * c.dlon)) cv.push(x); }
    if (cv.length > 50) {
      cv.sort((a, b) => a - b);
      const frac = cv.filter((x) => x < 0.25).length / cv.length, lvl = frac > 0.05 && frac < 0.95 ? 0.25 : cv[Math.floor(cv.length / 2)];
      A.colorLines = contourAt(c, Math.log10(lvl), (x) => (x > 0 ? Math.log10(x) : NaN));
      { // the green-water area itself (unfiltered rings, so the fill's inside/outside stays right) for the hatching
        const st = Math.max(1, Math.ceil(c.nx / 300)), nx = Math.floor((c.nx - 1) / st) + 1, ny = Math.floor((c.ny - 1) / st) + 1;
        const r = { nx, ny, lat0: c.lat0, lon0: c.lon0, dlat: c.dlat * st, dlon: c.dlon * st, v: new Float32Array(nx * ny) };
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = c.v[j * st * c.nx + i * st]; r.v[j * nx + i] = x > 0 ? Math.log10(x) : NaN; }
        A.greenRings = contourRings(r, meanFill(r.v), [Math.log10(lvl)])[0]?.rings || [];
      }
      let blue = null;
      if (home) for (let j = 0; j < c.ny; j += 2) for (let i = 0; i < c.nx; i += 2) {
        const x = c.v[j * c.nx + i], la = c.lat0 + j * c.dlat, lo = c.lon0 + i * c.dlon;
        if (!(x > 0 && x < lvl) || !inView(la, lo) || !(sample(S.data.bathy, la, lo) < -20)) continue;
        const [d, b] = run(la, lo); if (d < Infinity && (!blue || d < blue.d)) blue = { d, b, lat: la, lon: lo, x };
      }
      A.chl = { lvl, blueFrac: cv.filter((x) => x < lvl).length / cv.length, blue, date: c.date };
    }
  }
  // current: strongest flow on screen and the 1.5 kt edge (the wall you fish along, not into)
  const cu = S.fishCur; A.cur = null; A.curLines = [];
  if (cu && S.fishInfo?.cur) {
    let mx = null;
    for (let j = 0; j < cu.ny; j += 2) for (let i = 0; i < cu.nx; i += 2) {
      const v = cu.v[j * cu.nx + i], la = cu.lat0 + j * cu.dlat, lo = cu.lon0 + i * cu.dlon;
      if (v === v && inView(la, lo) && (!mx || v > mx.v)) mx = { v, lat: la, lon: lo };
    }
    if (mx) { const uv = curAt(mx.lat, mx.lon); mx.dir = uv ? (Math.atan2(uv[0], uv[1]) * 180 / Math.PI + 360) % 360 : NaN; }
    A.cur = mx;
    if (mx && mx.v > 1.6) A.curLines = contourAt(cu, 1.5);
  }
  // below the surface, clarity and plankton (Copernicus), over what's on screen
  const X = S.fishX; A.deep = null;
  if (X) {
    const sub = [], bot = [], vis = []; let subNear = null, plkHi = null; const spX = X.sp;
    for (let j = 0; j < X.ny; j += 2) for (let i = 0; i < X.nx; i += 2) {
      const k = j * X.nx + i, la = X.lat0 + j * X.dlat, lo = X.lon0 + i * X.dlon; if (!inView(la, lo)) continue;
      if (X.sub && X.sub[k] === X.sub[k]) {
        sub.push(X.sub[k]);
        if (home && X.sub[k] >= spX.sub[1][1] && X.sub[k] <= spX.sub[1][2]) { const [d, b] = run(la, lo); if (d < Infinity && (!subNear || d < subNear.d)) subNear = { d, b, lat: la, lon: lo }; }
      }
      if (X.bot && X.bot[k] === X.bot[k] && X.dep[k] > -100) bot.push(X.bot[k]);   // the shelf, where bottom fish are
      if (X.clr && X.clr[k] === X.clr[k] && X.dep[k] < -20) vis.push(X.clr[k]);
      if (X.plk && X.plk[k] === X.plk[k] && X.dep[k] < -90 && (!home || run(la, lo)[0] <= S.maxRun) && (!plkHi || X.plk[k] > plkHi.v)) plkHi = { v: X.plk[k], lat: la, lon: lo };
    }
    const rng = (a) => { if (a.length < 20) return null; a.sort((x, y) => x - y); return { lo: a[Math.floor(a.length * 0.05)], hi: a[Math.floor(a.length * 0.95)] }; };
    A.deep = { sub: rng(sub), subNear, at: spX.sub ? ZLEV[spX.sub[0]].l : '', subOk: spX.sub?.[1], bot: rng(bot), botOk: spX.bot,
      vis: rng(vis.slice()), clean: spX.clr && vis.length ? vis.filter((v) => v >= spX.clr).length / vis.length : null, clr: spX.clr, plkHi };
  }
  A.asOf = S.date ? nice(S.date) : S.fishInfo?.hour ? niceHour(S.fishInfo.hour) : (T.date ? nice(T.date) : 'latest');
  ANA = A;
  const t0 = performance.now();
  frontAges(A).then((ok) => {
    (window.__perf ||= {}).age = Math.round(performance.now() - t0);
    if (ok && ANA === A && S.prod === 'ana') { renderAnalysis(); chart.draw(); }
  }).catch((e) => console.warn('front ages', e));
}
// ---------- How long each break has held (ROFFS-style "this edge has been here 5 days"), Tyler 2026-12-04 ----------
// Track each break back through the daily MUR copies on our own CDN (up to 8 days per zone, cache-first in the
// service worker): each day, find the strongest gradient within 5 nm of where the break sat the day after; it counts
// while that front is at least ~half as strong as it is in the newest day. Runs after the Analysis paints, never in its way.
const AGE_GRADS = new Map();
function murDayKeys(v) {
  if (!PRE?.items) return null;
  const zs = Object.entries(PRE.zones || PRE_BOX).filter(([, b]) => v.s >= b.s && v.n <= b.n && v.w >= b.w && v.e <= b.e)
    .map(([z]) => Object.keys(PRE.items).filter((k) => k.startsWith(`${z}/sst/mur/`) && !PRE.items[k].none && (!S.date || k.slice(-10) <= S.date)).sort().slice(-8))
    .filter((ks) => ks.length >= 2);
  zs.sort((a, b) => Math.abs(PRE.items[a[0]].dlat) - Math.abs(PRE.items[b[0]].dlat) || b.length - a.length);   // finest grid, then most days
  return zs[0] || null;
}
function cropGrid(g, b) {
  const i0 = Math.max(0, Math.floor((b.w - g.lon0) / g.dlon)), i1 = Math.min(g.nx - 1, Math.ceil((b.e - g.lon0) / g.dlon));
  const j0 = Math.max(0, Math.floor((b.s - g.lat0) / g.dlat)), j1 = Math.min(g.ny - 1, Math.ceil((b.n - g.lat0) / g.dlat));
  const nx = i1 - i0 + 1, ny = j1 - j0 + 1; if (nx < 6 || ny < 6) return null;
  const v = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) v.set(g.v.subarray((j0 + j) * g.nx + i0, (j0 + j) * g.nx + i0 + nx), j * nx);
  return { nx, ny, v, lat0: g.lat0 + j0 * g.dlat, dlat: g.dlat, lon0: g.lon0 + i0 * g.dlon, dlon: g.dlon };
}
// strongest gradient in a corridor across the front (up to `cross` nm either side, `along` nm along it), so the
// search can't slide down the front and call that movement; x = signed offset toward the warm side, in nm
function gradPeak(gr, b, cross, along) {
  const cl = Math.cos(b.lat * Math.PI / 180), R = Math.hypot(cross, along), rj = Math.ceil(R / 60 / gr.dlat), ri = Math.ceil(R / 60 / cl / gr.dlon);
  const jc = Math.round((b.lat - gr.lat0) / gr.dlat), ic = Math.round((b.lon - gr.lon0) / gr.dlon);
  let best = null;
  for (let j = Math.max(1, jc - rj); j <= Math.min(gr.ny - 2, jc + rj); j++) for (let i = Math.max(1, ic - ri); i <= Math.min(gr.nx - 2, ic + ri); i++) {
    const a = gr.lat0 + j * gr.dlat, o = gr.lon0 + i * gr.dlon, dy = (a - b.lat) * 60, dx = (o - b.lon) * 60 * cl;
    const x = dx * b.ne + dy * b.nn, y = -dx * b.nn + dy * b.ne;
    if (Math.abs(x) > cross || Math.abs(y) > along) continue;
    const m = gr.v[j * gr.nx + i]; if (m === m && (!best || m > best.m)) best = { m, x };
  }
  return best;
}
async function frontAges(A) {
  if (!A?.breaks?.length) return false;
  await preReady;
  const r = (x, f) => f(x * 2) / 2;   // snap the box out to 0.5° so panning reuses the same crops
  const v = { s: r(Math.min(...A.breaks.map((b) => b.lat)) - 0.25, Math.floor), n: r(Math.max(...A.breaks.map((b) => b.lat)) + 0.25, Math.ceil),
    w: r(Math.min(...A.breaks.map((b) => b.lon)) - 0.25, Math.floor), e: r(Math.max(...A.breaks.map((b) => b.lon)) + 0.25, Math.ceil) };
  const keys = murDayKeys(v); if (!keys) return false;
  if (AGE_GRADS.size > 60) AGE_GRADS.clear();
  const grads = await Promise.all(keys.map((k) => {
    const ck = `${k}|${v.s},${v.n},${v.w},${v.e}`;
    if (!AGE_GRADS.has(ck)) AGE_GRADS.set(ck, preGrid(PRE.items[k], SST_C).then((g) => { const c = cropGrid(g, v); return c ? gradient(c) : null; }).catch(() => { AGE_GRADS.delete(ck); return null; }));
    return AGE_GRADS.get(ck);
  }));
  const days = keys.map((k) => k.slice(-10)).reverse(); grads.reverse();          // newest first
  const today = S.date || new Date().toISOString().slice(0, 10), dd = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  for (const b of A.breaks) {
    let n = 0, ref = NaN, x = 0;
    for (let d = 0; d < grads.length && grads[d]; d++) {
      if (d && dd(days[d], days[d - 1]) > 1) break;                              // a missing day: stop rather than guess
      const p = gradPeak(grads[d], b, Math.min(12, 4 + 1.5 * d), 2.5);          // fronts move; allow a little more each day back
      if (!d) ref = p?.m;
      if (!p || !(p.m >= Math.max(0.12, 0.45 * ref)) || (d && Math.abs(p.x - x) > 6)) break;   // gone, or jumped to another front
      n++; x = p.x;
    }
    const since = n ? days[n - 1] : null;
    // how far it has moved since then, across the front (x was measured from today's line toward the warm side)
    const mv = -x, dir = mv >= 0 ? Math.atan2(b.ne, b.nn) * 180 / Math.PI : Math.atan2(-b.ne, -b.nn) * 180 / Math.PI;
    b.age = { n, since, days: since ? dd(since, today) + 1 : 0, all: n === grads.length, drift: n > 1 ? [Math.abs(mv), (dir + 360) % 360, mv >= 0 ? 'warm' : 'cold'] : null };
  }
  return true;
}
window.__age = async (m) => { if (m) PRE = m; AGE_GRADS.clear(); const ok = await frontAges(ANA); if (ok) { renderAnalysis(); chart.draw(); } return ANA?.breaks.map((b) => ({ id: b.id, tag: ageTag(b), age: b.age, txt: ageText(b) })); };   // debug: re-run (optionally on another manifest)
const ageTag = (b) => (!b.age ? '' : b.age.days ? `${b.age.days}${b.age.all ? '+' : ''}d` : 'new');
function ageText(b) {
  const g = b.age; if (!g) return '';
  if (!g.days) return ' New: it showed up in the last day, so it may not hold.';
  const dr = !g.drift ? '' : g.drift[0] >= 2 ? `, moving about ${g.drift[0].toFixed(0)} nm ${card(g.drift[1])} (toward its ${g.drift[2]} side) in that time` : ', barely moving';
  return ` It has held in this area for ${g.all ? 'at least ' : ''}${g.days} day${g.days === 1 ? '' : 's'} (since ${nice(g.since)})${dr}.${g.days >= 3 ? ' A break that holds like this is one the bait and fish have had time to set up on.' : ''}`;
}
// ---------- Analysis shading, painted like a hand-drawn offshore analysis (Tyler 2026-12-04) ----------
// The temp field is smoothed (no pixel noise or cloud seams), laid down in flat bands of 0.5-3 °F with soft seams,
// each band edge drawn as a thin labeled isotherm, and the green (off-color) water hatched over.
function anaSmooth(g) {
  if (ANA_SM?.src === g) return ANA_SM.g;
  const { nx, ny } = g, r = clamp(Math.round(0.025 / Math.abs(g.dlat)), 1, 6);   // ~2.5 km
  let v = Float32Array.from(g.v, (x) => (x === x ? x : 0)), w = Float32Array.from(g.v, (x) => (x === x ? 1 : 0));
  const blur = (src, horiz) => {
    const out = new Float32Array(src.length), n = horiz ? nx : ny, m = horiz ? ny : nx;
    for (let b = 0; b < m; b++) {
      let s = 0; const at = (a) => (horiz ? b * nx + a : a * nx + b);
      for (let a = -r; a <= r; a++) if (a >= 0 && a < n) s += src[at(a)];
      for (let a = 0; a < n; a++) {
        out[at(a)] = s / (2 * r + 1);
        const add = a + r + 1, del = a - r; if (add < n) s += src[at(add)]; if (del >= 0) s -= src[at(del)];
      }
    }
    return out;
  };
  for (let pass = 0; pass < 2; pass++) { v = blur(blur(v, true), false); w = blur(blur(w, true), false); }
  const out = new Float32Array(nx * ny);
  for (let k = 0; k < out.length; k++) out[k] = g.v[k] === g.v[k] && w[k] > 0.05 ? v[k] / w[k] : NaN;   // never paints over land or big gaps
  ANA_SM = { src: g, g: { ...g, v: out } };
  return ANA_SM.g;
}
function anaBands() {
  const [lo, hi] = S.range.ana, span = hi - lo;
  const bw = span <= 6 ? 0.5 : span <= 14 ? 1 : span <= 28 ? 2 : 3;
  return { lo: Math.floor(lo / bw) * bw, hi, bw, span: Math.max(span, bw) };
}
function anaRaster(g0) {
  const T0 = performance.now(), g = anaSmooth(g0), tS = (window.__perf ||= {}).smooth = performance.now() - T0, lt = LUTS.ana, B = anaBands(), nb = Math.ceil((B.hi - B.lo) / B.bw);
  const col = (b) => { const t = clamp((b + 0.5) / Math.max(1, nb), 0, 1), i = Math.round(t * 255) * 3; return [lt[i], lt[i + 1], lt[i + 2]]; };
  const cache = new Map(), C = (b) => { let c = cache.get(b); if (!c) cache.set(b, (c = col(b))); return c; };
  return rasterize(g, (lat, lon, o) => {
    const v = sample(g, lat, lon); if (v !== v) return;
    const x = (v - B.lo) / B.bw, b = Math.floor(x), f = x - b, c = C(b);
    const e = Math.min(f, 1 - f), wN = e < 0.14 ? 0.5 * (1 - e / 0.14) : 0;      // soft seam between bands
    if (wN) { const n = C(f < 0.5 ? b - 1 : b + 1); o[0] = c[0] + (n[0] - c[0]) * wN; o[1] = c[1] + (n[1] - c[1]) * wN; o[2] = c[2] + (n[2] - c[2]) * wN; }
    else { o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; }
    o[3] = 255;
  });
}
function anaIsotherms() {
  const g0 = S.data.ana; if (!g0 || !S.range.ana) return [];
  const B = anaBands(), key = `${B.lo}|${B.bw}|${B.hi}`;
  if (ANA_ISO?.src === g0 && ANA_ISO.key === key) return ANA_ISO.lines;
  const g = anaSmooth(g0), step = Math.max(1, Math.ceil(g.nx / 320)), nx = Math.floor((g.nx - 1) / step) + 1, ny = Math.floor((g.ny - 1) / step) + 1;
  const r = { nx, ny, lat0: g.lat0, lon0: g.lon0, dlat: g.dlat * step, dlon: g.dlon * step, v: new Float32Array(nx * ny) };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) r.v[j * nx + i] = g.v[j * step * g.nx + i * step];
  const levels = []; for (let t = B.lo + B.bw; t < B.hi; t += B.bw) levels.push(+t.toFixed(2));
  const vals = meanFill(r.v);
  const lines = contourRings(r, vals, levels).map((c) => ({ value: c.value,
    rings: c.rings.map((ring) => ring.map(([la, lo, e]) => [la, lo, e || sample(r, la, lo) !== sample(r, la, lo)])).filter((ring) => ring.some((p) => !p[2])) }));
  ANA_ISO = { src: g0, key, lines };
  return lines;
}
function drawAnaShading(ctx, size, boxes) {
  // v221: no color range (a minimized window, or a view with almost no water in it) used to throw here and take the chart down
  if (!ANA || !S.range.ana || !ctx.canvas.width || !ctx.canvas.height) return; const T0 = performance.now();
  // green (off-color) water: diagonal hatching, clipped to where the chart has water
  if (ANA.greenRings?.length && ANA_RASTER?.cv) {
    const oc = HATCH?.c && HATCH.c.width === ctx.canvas.width && HATCH.c.height === ctx.canvas.height ? HATCH.c : document.createElement('canvas');
    oc.width = ctx.canvas.width; oc.height = ctx.canvas.height;
    const c2 = oc.getContext('2d'); c2.setTransform(ctx.getTransform());
    if (!HATCH?.p) {
      const t = document.createElement('canvas'); t.width = t.height = 9; const tc = t.getContext('2d');
      tc.strokeStyle = 'rgba(20,45,15,.42)'; tc.lineWidth = 1.3; tc.beginPath(); tc.moveTo(-1, 10); tc.lineTo(10, -1); tc.moveTo(-1, 1); tc.lineTo(1, -1); tc.moveTo(8, 10); tc.lineTo(10, 8); tc.stroke();
      HATCH = { p: c2.createPattern(t, 'repeat') };
    }
    HATCH.c = oc;
    c2.fillStyle = HATCH.p; fillRings(c2, ANA.greenRings);
    const [[s, w], [n, e]] = ANA_RASTER.bounds, p0 = project(n, w), p1 = project(s, e);
    c2.globalCompositeOperation = 'destination-in'; c2.drawImage(ANA_RASTER.cv, p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]); c2.globalCompositeOperation = 'source-over';
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(oc, 0, 0); ctx.restore();
  }
  // isotherms on the band edges, labeled every other one
  const B = anaBands(), lines = anaIsotherms();
  ctx.save(); ctx.font = '700 10.5px system-ui, sans-serif';
  lines.forEach((c) => {
    const k = Math.round((c.value - B.lo) / B.bw), lab = k % 2 === 0;
    ctx.strokeStyle = lab ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.32)'; ctx.lineWidth = lab ? 1 : 0.7;
    const spots = strokeRings(ctx, c.rings, 160);
    if (lab) placeLabels(ctx, spots, `${B.bw < 1 ? c.value.toFixed(1) : Math.round(c.value)}°F`, boxes, size, 420, '#111', 'rgba(255,255,255,.85)');
  });
  ctx.restore(); (window.__perf ||= {}).shade = performance.now() - T0;
}
let ANA_HIT = [], ANA_HL = null;
function drawAnalysis(ctx, size, boxes) {
  ANA_HIT = [];
  if (!ANA) return;
  ctx.save(); ctx.font = '700 10.5px system-ui, sans-serif';
  const line = (rings, col, dash, label) => {
    if (!rings.length) return;
    ctx.setLineDash([]); ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.lineWidth = 4.2; strokeRings(ctx, rings);
    ctx.setLineDash(dash); ctx.strokeStyle = col; ctx.lineWidth = 2.2; const spots = strokeRings(ctx, rings, 200);
    ctx.setLineDash([]); placeLabels(ctx, spots, label, boxes, size, 520, col, 'rgba(0,0,0,.85)');
  };
  line(ANA.colorLines, '#5dff9e', [9, 6], 'color edge');
  line(ANA.curLines, '#ff6ad5', [3, 5], '1.5 kt current');
  flushLabels(ctx);
  ctx.font = '800 11px system-ui, sans-serif';
  const msz = map.getSize(), phone = msz.x <= 640, top = phone ? 112 : 70;
  // tags step down until they're clear of the picks, the break tags and each other
  const clear = (x0, x1, y) => [0, 22, -22, 44, -44].map((d) => y + d).find((q) => !hitsBox([x0, q - 9, x1, q + 9], boxes));
  let chips = 0;
  const ctr = map.getCenter(), far = (e) => rangeBearing([ctr.lat, ctr.lng], [e.lat, e.lon])[0];
  for (const e of [...ANA.eddies].sort((a, b) => far(a) - far(b))) {
    const [x, y] = project(e.lat, e.lon), col = e.warm ? '#c0392b' : '#2457c5';
    if (x < 0 || y < 0 || x > msz.x || y > msz.y) {
      // off screen: a chip on the edge pointing at it, with the distance from the middle of the chart
      if (e.warm || (phone && chips)) continue;                  // a phone has room for one "there's an eddy that way"
      const c = map.getCenter(), [d, br] = rangeBearing([c.lat, c.lng], [e.lat, e.lon]);
      if (d > 150) continue;   // v129: only eddies you could reasonably run to from what you're looking at
      const ARW = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][Math.round(br / 45) % 8];
      const ex = Math.min(msz.x - 150, Math.max(80, x)), ey0 = Math.min(msz.y - 190, Math.max(top, y));
      const txt = `${ARW} ${eddyName(e).toUpperCase()} ${d.toFixed(0)} nm ${card(br)} · TAP TO SEE`;
      ctx.font = '800 11px system-ui, sans-serif';
      const al = x < 0 ? 'left' : 'center', tw = ctx.measureText(txt).width + 10, bx = al === 'left' ? ex : ex - tw / 2, ey = clear(bx, bx + tw, ey0) ?? ey0; chips++;
      tag(ctx, txt, ex, ey, al, col, '#fff');
      ANA_HIT.push({ b: [bx - 4, ey - 13, bx + tw + 4, ey + 13], e }); boxes.push([bx, ey - 9, bx + tw, ey + 9]);
      continue;
    }
    ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke();
    ctx.font = '800 11px system-ui, sans-serif'; ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText(e.warm ? 'W' : 'C', x, y + 0.5);
    const txt = eddyName(e).toUpperCase() + (phone ? '' : ' ' + eddyCm(e));   // the numbers are a tap away on a phone
    const tw = ctx.measureText(txt).width + 10, tx0 = x + 13 + tw > msz.x - 4 ? Math.max(4, x - 13 - tw) : x + 13, ty = clear(tx0, tx0 + tw, y);   // near the right edge: tag on the left
    boxes.push([x - 10, y - 10, x + 10, y + 10]);
    if (ty != null) { tag(ctx, txt, tx0, ty, 'left', col, '#fff'); boxes.push([tx0, ty - 9, tx0 + tw, ty + 9]); }      // no room: the W or C marker still shows it
  }
  // v129: after "tap to see", ring the eddy and circle the picks on its edge for a few seconds
  if (ANA_HL && Date.now() < ANA_HL.until) {
    const [x, y] = project(ANA_HL.e.lat, ANA_HL.e.lon);
    ctx.setLineDash([6, 5]); ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.beginPath(); ctx.arc(x, y, 38, 0, 7); ctx.stroke();
    ctx.lineWidth = 2.4; ctx.strokeStyle = '#7fb4ff'; ctx.stroke(); ctx.setLineDash([]);
    ctx.font = '800 12px system-ui, sans-serif'; tag(ctx, ANA_HL.msg, x, y - 52, 'center', '#2457c5', '#fff');
    for (const i of ANA_HL.idx) {
      const sp = (S.fishSpots || [])[i]; if (!sp) continue; const [px, py] = project(sp.lat, sp.lon);
      ctx.beginPath(); ctx.arc(px, py, 18, 0, 7); ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.stroke(); ctx.lineWidth = 3; ctx.strokeStyle = '#fff15a'; ctx.stroke();
    }
  }
  ctx.font = '800 11px system-ui, sans-serif';
  for (const b of ANA.breaks) if (b.tagAt) tag(ctx, b.tagAt[2], b.tagAt[0], b.tagAt[1], 'center', '#fff', '#000');
  ctx.restore(); ctx.textAlign = 'center';
  drawTomorrow(ctx);
}
// v206: "Infinity nm @ 340°T": the run grid stops at the max run, so water past it (or with no way there by boat) has no distance
function runFrom(r, port) {
  if (!r) return '';
  if (r[0] < Infinity) return `${r[0].toFixed(0)} nm @ ${Math.round(r[1])}°T from ${port}`;
  return r[2] > S.maxRun ? `${r[2].toFixed(0)} nm @ ${Math.round(r[1])}°T from ${port}, past your ${S.maxRun} nm run` : `outside your ${S.maxRun} nm run by boat from ${port}`;
}
function renderAnalysis() {
  const el = $('anaBody'); if (!el) return;
  const A = ANA;
  if (!A) { el.innerHTML = '<p class="hint">Loading the water…</p>'; return; }
  const port = A.home ? A.home[0] : 'port';
  const where = (la, lo) => {
    const r = A.run(la, lo), nm = nameNear(la, lo);
    return `${runFrom(r, port)}${nm ? `, ${nm}` : ''}`;
  };
  const pos = (la, lo) => `<span class="ll" data-ll="${la},${lo}">${posTxt(la, lo)}</span>`;
  const f1 = (x) => (x === x ? x.toFixed(1) : '?');
  const h = [];
  h.push(`<p class="hint">As of ${A.asOf}. ${S.date ? `Water temp is the daily cloud-free map${S.data.sst?.date ? ` from ${nice(S.data.sst.date)}` : ''}.` : `Water temp is hourly GOES where it's clear (${S.fishInfo?.hourlyPct ?? 0}% of the area), daily cloud-free elsewhere.`} Covers what's on your screen.</p>`);
  // The big picture
  const big = [];
  if (A.temps) big.push(`Surface water on the chart runs ${f1(A.temps.lo)} to ${f1(A.temps.hi)}°F, middle of the pack ${f1(A.temps.mid)}°F.`);
  if (A.warm) big.push(`The closest ${A.sp.label.toLowerCase()} water (${A.sp.t[1]}-${A.sp.t[2]}°F) is ${A.warm.d.toFixed(0)} nm @ ${Math.round(A.warm.b)}°T from ${port}${nameNear(A.warm.lat, A.warm.lon) ? `, ${nameNear(A.warm.lat, A.warm.lon)}` : ''}.`);
  else if (A.temps) big.push(`Nothing on the chart sits in the ${A.sp.t[1]}-${A.sp.t[2]}°F band ${A.sp.label.toLowerCase()} like; zoom out or check another species.`);
  if (A.chl) big.push(A.chl.blue ? `Blue water (under ${A.chl.lvl.toFixed(2)} mg/m³ chlorophyll) is ${Math.round(A.chl.blueFrac * 100)}% of the chart; the nearest is ${A.chl.blue.d.toFixed(0)} nm @ ${Math.round(A.chl.blue.b)}°T.` : `Color is mostly green inshore of the chart edge; no clean blue water in view.`);
  if (A.cur) big.push(`Strongest current on screen is ${A.cur.v.toFixed(1)} kt${A.cur.dir === A.cur.dir ? ` setting ${card(A.cur.dir)}` : ''}${A.cur.v > 1.6 ? ' (the pink dotted line is the 1.5 kt edge: fish along it, not in it)' : ''}.`);
  h.push(`<h4>The water</h4><p>${big.join(' ')}</p>`);
  // Below the surface
  const D = A.deep, deep = [];
  if (D?.sub) deep.push(`At ${D.at} the water runs ${f1(D.sub.lo)} to ${f1(D.sub.hi)}°F; ${A.sp.label.toLowerCase()} want ${D.subOk[1]}-${D.subOk[2]}°F down there${D.subNear ? `, and the closest of it is ${D.subNear.d.toFixed(0)} nm @ ${Math.round(D.subNear.b)}°T from ${port}` : ', and none of it is on screen'}.`);
  if (D?.bot) deep.push(`On the shelf, bottom water runs ${f1(D.bot.lo)} to ${f1(D.bot.hi)}°F (${A.sp.label.toLowerCase()} like ${D.botOk[1]}-${D.botOk[2]}°F).`);
  if (D?.vis) deep.push(`Visibility runs about ${Math.round(D.vis.lo)} to ${Math.round(D.vis.hi)} ft${D.clean != null ? `; ${Math.round(D.clean * 100)}% of the offshore water is ${D.clr}+ ft clean, the way ${A.sp.label.toLowerCase()} like it` : ''}.`);
  if (D?.plkHi) deep.push(`Out past 50 fm and inside your ${S.maxRun} nm run, plankton (the food chain's base, from the ocean model, so clouds don't hide it) is richest ${where(D.plkHi.lat, D.plkHi.lon)}; bait gathers where it meets clean water.`);
  if (deep.length) h.push(`<h4>Below the surface</h4><p>${deep.join(' ')}</p><p class="hint">From the Copernicus ocean model (about 9 km) and satellite clarity. The picks use them too.</p>`);
  else h.push(`<h4>Below the surface</h4><p class="hint">Loading temp at depth, plankton and clarity…</p>`);
  // Breaks
  if (A.breaks.length) {
    h.push(`<h4>Temperature breaks</h4><ul>${A.breaks.map((b) => `<li data-ll="${b.lat},${b.lon}"><b>${b.id}</b> ${b.tc === b.tc ? `${f1(b.tc)}→${f1(b.tw)}°F, warm side to the ${b.warmSide}` : ''}, ${b.str.toFixed(1)}°F/nm, about ${b.len.toFixed(0)} nm long${b.fm === b.fm ? `, ${fmTxt(b.fm)}` : ''}.${ageText(b)}<br><small>${where(b.lat, b.lon)} · ${pos(b.lat, b.lon)}</small></li>`).join('')}</ul>`);
  } else h.push(`<h4>Temperature breaks</h4><p>No clean breaks on screen at the current sensitivity (Layers → Sensitivity).</p>`);
  // Eddies
  const onRim = (e) => { const n = (S.fishSpots || []).map((p, i) => [p, i]).filter(([p]) => rangeBearing([e.lat, e.lon], [p.lat, p.lon])[0] < 25).map(([, i]) => `#${i + 1}`); return n.length ? ` <b>Picks ${n.join(', ')} are on its edge.</b>` : ''; };
  if (A.eddies.length) h.push(`<h4>Eddies</h4><ul>${A.eddies.map((e, k) => `<li data-ll="${e.lat},${e.lon}" data-ed="${k}"><b>${eddyName(e)}</b> ${eddyCm(e)}${e.t === e.t ? `, ${f1(e.t)}°F at the center` : ''}. ${e.warm ? 'Bait and fish stack on the edges, mostly where it meets cooler water.' : e.sst ? (e.lon < -81.5 && e.lat > 24.5 ? 'A pocket of cooler water wrapped in warm water, the kind of cold eddy that spins up along the edge of the Loop Current and its warm eddies: it turns' : 'A pocket of cooler water wrapped in warm water, the kind of frontal eddy that spins off the inside edge of the Gulf Stream: it turns')+' counterclockwise and pulls up cooler, greener, bait-rich water. Fish its rim where it meets the warm water.' : e.relOnly ? 'A dip in the sea surface ringed by higher water: it spins like a cold eddy and pulls cooler, greener water up, even this close to the Stream. Fish the rim where it meets the warm water.' : 'Upwelling: look for the color and temp edge on its rim.'}${onRim(e)}<br><small>${where(e.lat, e.lon)}${inView(e.lat, e.lon) ? '' : ' · off your screen, tap to go there'}</small></li>`).join('')}</ul>`);
  // Where to go
  const sp = S.fishSpots || [];
  if (sp.length) {
    const s1 = sp[0], s2 = sp[1], s3 = sp[2];
    const near = (s) => {
      const b = A.breaks.find((x) => rangeBearing([x.lat, x.lon], [s.lat, s.lon])[0] < 8);
      const e = A.eddies.filter((x) => !x.warm).map((x) => ({ x, rb: rangeBearing([x.lat, x.lon], [s.lat, s.lon]) })).filter((o) => o.rb[0] < 25).sort((p, q) => p.rb[0] - q.rb[0])[0];
      return (b ? ` It sits on ${b.id}.` : '') + (e ? ` It's on the edge of the ${eddyName(e.x).toLowerCase()} (${e.rb[0].toFixed(0)} nm ${card(e.rb[1])} of its center), where the eddy meets the warm water.` : '');
    };
    let plan = `Start at <b>#1</b> (${s1.score}/100): ${where(s1.lat, s1.lon)}. ${s1.why.join(', ')}.${near(s1)}${watersTxt(s1.lat, s1.lon) ? ` <b>${watersTxt(s1.lat, s1.lon)}</b>` : ''}`;
    if (s2) { const [d, b] = rangeBearing([s1.lat, s1.lon], [s2.lat, s2.lon]); plan += ` If it's quiet, slide ${d.toFixed(0)} nm ${card(b)} to <b>#2</b> (${s2.why.slice(0, 3).join(', ')}).${near(s2)}`; }
    if (s3) { const [d, b] = rangeBearing([(s2 || s1).lat, (s2 || s1).lon], [s3.lat, s3.lon]); plan += ` Then <b>#3</b> is ${d.toFixed(0)} nm ${card(b)} of that.`; }
    h.push(`<h4>Where I'd go · ${A.sp.label}</h4><p>${plan}</p><ul>${sp.slice(0, 3).map((s, i) => `<li data-ll="${s.lat},${s.lon}"><b>#${i + 1}</b> ${pos(s.lat, s.lon)}</li>`).join('')}</ul><p class="hint">Max run ${S.maxRun} nm from ${port}; species, run and depth are set in Where to fish.</p>`);
  } else if (S.fishOff) h.push(`<h4>Where I'd go</h4><p>${esc(offTxt())} Pick another fish in Where to fish.</p>`);
  else h.push(`<h4>Where I'd go</h4><p>Nothing scores well inside ${S.maxRun} nm for ${A.sp.label.toLowerCase()}. Try a longer run or another species in Where to fish.</p>`);
  h.push(`<p class="hint">Chart key: color bands = water temp (thin labeled lines are the band edges), hatched = green (off-color) water, white lines = temp breaks (B1…, with how many days each has held, or "new"), green dashed = color edge, pink dotted = 1.5 kt current, red/blue rings = altimetry highs/lows. Computer-drawn from satellite data, not a human analyst: check it against what you see.</p>`);
  el.innerHTML = h.join('');
  el.querySelectorAll('[data-ll]').forEach((li) => {
    if (li.tagName !== 'LI') return;
    if (li.dataset.ed) { li.onclick = () => eddyJump(A.eddies[+li.dataset.ed]); return; }
    li.onclick = () => { const [la, lo] = li.dataset.ll.split(',').map(Number); map.setView([la, lo], Math.max(map.getZoom(), 9)); openReading(L.latLng(la, lo), 'Analysis'); };
  });
  buildTomorrow();
}

// ---------- Analysis: tomorrow (prediction) ----------
// Today's features carried 24 h forward by the forecast currents (forward trajectories, 2-hour steps).
// The water keeps its temperature; only its position changes. Eddies themselves crawl a few miles a day.
function makeVel(frames) {
  return (la, lo, t) => {
    const f = clamp(t / 6, 0, frames.length - 1), k = Math.min(frames.length - 2, Math.floor(f)), a = f - k, A = frames[k], B = frames[k + 1] || A;
    const u = (1 - a) * sample(A, la, lo, A.u) + a * sample(B, la, lo, B.u), v = (1 - a) * sample(A, la, lo, A.vv) + a * sample(B, la, lo, B.vv);
    return u === u && v === v ? [v * 3600 / 111320, u * 3600 / (111320 * Math.cos(la * Math.PI / 180))] : null;   // deg per hour
  };
}
function advect(vel, la, lo, H = 24) {
  for (let t = 0; t < H; t += 2) {
    const v1 = vel(la, lo, t); if (!v1) return null;
    const v2 = vel(la + v1[0], lo + v1[1], t + 1) || v1;
    la += v2[0] * 2; lo += v2[1] * 2;
  }
  return [la, lo];
}
let TOM = null, tomToken = 0;
async function buildTomorrow() {
  const my = ++tomToken, A = ANA, el = $('anaTom');
  if (!A || !el) return;
  if (S.date) { TOM = null; el.innerHTML = '<p class="hint">The tomorrow prediction runs off today\'s data. Tap Latest to go back to today.</p>'; return; }
  el.innerHTML = '<p class="hint">Working out tomorrow…</p>';
  let frames;
  try {
    const win = windowFor(0.083, 300);
    frames = await Promise.all([0, 6, 12, 18, 24].map((h) => fcFrame(h, win)));
  } catch (e) { if (my === tomToken) el.innerHTML = '<p class="hint">The current forecast didn\'t load, so there is no prediction right now. Try again in a minute.</p>'; return; }
  if (my !== tomToken) return;
  const vel = makeVel(frames), cache = new Map();
  const mv = (la, lo) => { const k = `${la.toFixed(4)},${lo.toFixed(4)}`; if (!cache.has(k)) cache.set(k, advect(vel, la, lo)); return cache.get(k); };
  // breaks: move every on-screen segment
  const segs = [];
  for (const s of S.geo.breaks) {
    if (!inView(s.a[0], s.a[1], 0.1)) continue;
    const a = mv(s.a[0], s.a[1]), b = mv(s.b[0], s.b[1]); if (a && b) segs.push({ a, b, k: s.k });
    if (segs.length > 4000) break;
  }
  const shift = (la, lo) => { const p = mv(la, lo); if (!p) return null; const [d, b] = rangeBearing([la, lo], p); return { lat: p[0], lon: p[1], d, b }; };
  const brks = A.breaks.map((b) => ({ ...b, to: shift(b.lat, b.lon) }));
  const spots = (S.fishSpots || []).slice(0, 3).map((s, i) => ({ ...s, n: i + 1, to: shift(s.lat, s.lon) }));
  // strongest current tomorrow on screen
  const F = frames[frames.length - 1]; let mx = null;
  for (let j = 0; j < F.ny; j += 2) for (let i = 0; i < F.nx; i += 2) {
    const k = j * F.nx + i, u = F.u[k], v = F.vv[k]; if (u !== u || v !== v) continue;
    const la = F.lat0 + j * F.dlat, lo = F.lon0 + i * F.dlon; if (!inView(la, lo)) continue;
    const kt = Math.hypot(u, v) * 1.94384; if (!mx || kt > mx.kt) mx = { kt, lat: la, lon: lo, dir: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 };
  }
  TOM = { segs, brks, spots, cur: mx, when: fcTime(24) };
  chart.draw();
  renderTomorrow();
  // tomorrow's wind/seas where you'd start, and the best times from your port
  const s1 = spots[0]?.to || spots[0];
  if (s1) tomWeather(s1.lat, s1.lon).then((h) => { if (my === tomToken && $('tomWx')) $('tomWx').innerHTML = h; }).catch(() => { if ($('tomWx')) $('tomWx').textContent = 'Weather forecast unavailable right now.'; });
  if (A.home) bestTimesHtml(A.home[1], A.home[2], 1).then((h) => { if (my === tomToken && $('tomBt')) $('tomBt').innerHTML = h; }).catch(() => {});
}
async function tomWeather(lat, lon) {
  const { w, m } = nwShape(await nwPoint(lat, lon), 'spot');
  const t = w.hourly.time, day = t.find((x) => x.slice(0, 10) > t[0].slice(0, 10))?.slice(0, 10);
  const idx = t.map((x, i) => [x, i]).filter(([x]) => x.slice(0, 10) === day && +x.slice(11, 13) >= 6 && +x.slice(11, 13) <= 14).map(([, i]) => i);
  if (!idx.length) return 'No forecast for tomorrow here.';
  const pick = (arr) => idx.map((i) => arr[i]).filter((x) => x != null);
  const ws = pick(w.hourly.wind_speed_10m), gs = pick(w.hourly.wind_gusts_10m), wd = pick(w.hourly.wind_direction_10m);
  if (!ws.length) return 'No forecast for tomorrow here.';
  const dirAvg = (Math.atan2(wd.reduce((s, d) => s + Math.sin(d * Math.PI / 180), 0), wd.reduce((s, d) => s + Math.cos(d * Math.PI / 180), 0)) * 180 / Math.PI + 360) % 360;
  let seas = '';
  if (m?.hourly) { const hs = pick(m.hourly.wave_height).map((x) => x * 3.28084), ps = pick(m.hourly.wave_period); if (hs.length) seas = `, seas ${Math.min(...hs).toFixed(0)}-${Math.max(...hs).toFixed(0)} ft${ps.length ? ` @ ${Math.round(ps.reduce((a, b) => a + b) / ps.length)} s` : ''}`; }
  const hi = Math.max(...ws), rough = hi >= 20 || (m?.hourly && Math.max(...pick(m.hourly.wave_height)) * 3.28084 >= 6);
  return `${new Date(day + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' })} 6 AM-2 PM at #1: wind ${card(dirAvg)} ${Math.round(Math.min(...ws))}-${Math.round(hi)} kt${gs.length ? `, gusts ${Math.round(Math.max(...gs))}` : ''}${seas}.${rough ? ' <b>Sporty: check it again in the morning.</b>' : ''}`;
}
function renderTomorrow() {
  const el = $('anaTom'), T = TOM, A = ANA; if (!el || !T || !A) return;
  const port = A.home ? A.home[0] : 'port';
  const run = (p) => { return runFrom(A.run(p.lat, p.lon), port); };
  const mvTxt = (to) => (!to ? 'no current data there' : to.d < 1 ? 'stays about where it is' : `moves ${to.d.toFixed(0)} nm ${card(to.b)}`);
  const h = [];
  h.push(`<p class="hint">Prediction for ${niceHour(T.when)}: today's water pushed 24 h by the Copernicus current forecast. Temps don't change in this, only where the water goes. Purple dashed lines on the chart are tomorrow's breaks; arrows show where the top spots' water drifts.</p>`);
  const s = T.spots;
  if (s.length) {
    const s1 = s[0], p1 = s1.to || s1;
    let plan = `The water at today's #1 ${mvTxt(s1.to)}. Tomorrow, start around ${run(p1)}${nameNear(p1.lat, p1.lon) ? `, ${nameNear(p1.lat, p1.lon)}` : ''}.`;
    for (const x of s.slice(1)) plan += ` #${x.n} ${mvTxt(x.to)}${x.to ? ` (${run(x.to)})` : ''}.`;
    h.push(`<h4>Where I'd go tomorrow · ${A.sp.label}</h4><p>${plan}</p><ul>${s.map((x) => { const p = x.to || x; return `<li data-ll="${p.lat},${p.lon}"><b>#${x.n} tomorrow</b> <small>${posTxt(p.lat, p.lon)}</small></li>`; }).join('')}</ul>`);
  }
  if (T.brks.length) h.push(`<h4>Breaks tomorrow</h4><ul>${T.brks.map((b) => `<li data-ll="${(b.to || b).lat},${(b.to || b).lon}"><b>${b.id}</b> ${mvTxt(b.to)}${b.to ? ` (${run(b.to)})` : ''}.</li>`).join('')}</ul>`);
  if (T.cur) h.push(`<h4>Current tomorrow</h4><p>Strongest on screen ${T.cur.kt.toFixed(1)} kt setting ${card(T.cur.dir)}${A.cur ? ` (today ${A.cur.v.toFixed(1)} kt)` : ''}.</p>`);
  if (A.eddies.length) h.push(`<p class="hint">Eddies crawl a few miles a day, so expect them close to where they are today.</p>`);
  h.push(`<h4>Weather tomorrow</h4><p id="tomWx">Loading…</p><h4>Best times tomorrow · ${port}</h4><div id="tomBt" class="hint">Loading…</div>`);
  const keepWx = $('tomWx')?.innerHTML, keepBt = $('tomBt')?.innerHTML;
  el.innerHTML = h.join('');
  if (keepWx && keepWx !== 'Loading…') $('tomWx').innerHTML = keepWx;
  if (keepBt && keepBt !== 'Loading…') $('tomBt').innerHTML = keepBt;
  el.querySelectorAll('li[data-ll]').forEach((li) => { li.onclick = () => { const [la, lo] = li.dataset.ll.split(',').map(Number); map.setView([la, lo], Math.max(map.getZoom(), 9)); openReading(L.latLng(la, lo), 'Tomorrow'); }; });
}
function drawTomorrow(ctx) {
  const T = TOM; if (!T || S.anaView !== 'tom') return;
  ctx.save();
  for (const [col, lw, dash] of [['rgba(0,0,0,.85)', 4.6, []], ['#c39bff', 2.4, [6, 4]]]) {
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash(dash); ctx.beginPath();
    for (const s of T.segs) { const p0 = project(s.a[0], s.a[1]), p1 = project(s.b[0], s.b[1]); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); }
    ctx.stroke();
  }
  ctx.setLineDash([]); ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const s of T.spots) {
    if (!s.to) continue;
    const [x0, y0] = project(s.lat, s.lon), [x1, y1] = project(s.to.lat, s.to.lon);
    ctx.strokeStyle = '#c39bff'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.beginPath(); ctx.arc(x1, y1, 11, 0, 7); ctx.fillStyle = '#c39bff'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#000'; ctx.stroke();
    ctx.fillStyle = '#000'; ctx.fillText(`${s.n}'`, x1, y1 + 0.5);
  }
  ctx.restore();
}

// Fast stand-in for fillNaN when the filled cells are never drawn: put the mean in the holes.
// Contour segments that cross a hole get flagged by the caller, so the fill value never shows.
function meanFill(vals) {
  let s = 0, n = 0; for (const x of vals) if (x === x) { s += x; n++; }
  const m = n ? s / n : 0, out = new Float64Array(vals.length);
  for (let i = 0; i < vals.length; i++) out[i] = vals[i] === vals[i] ? vals[i] : m;
  return out;
}
let sstGeoFor = null;
function buildSstGeo(g) {
  // the gradient/breaks are cheap and always shown; isotherms only when that overlay is on (1 °F steps)
  if (sstGeoFor !== g) { S.geo.grad = gradient(g); buildBreaks(); sstGeoFor = g; S.geo.iso = []; }
  if (S.ov.iso && !S.geo.iso.length) {
    let lo = Infinity, hi = -Infinity; for (const x of g.v) if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; }
    if (lo === Infinity) return;
    const th = []; for (let t = Math.floor(lo); t <= Math.ceil(hi); t += 1) th.push(t);
    S.geo.iso = contourRings(g, meanFill(g.v), th).map((c) => ({ value: c.value, rings: c.rings.map((r) => r.map(([la, lo2, e]) => [la, lo2, e || sample(g, la, lo2) !== sample(g, la, lo2)])) }));
  }
}
// Breaks, Canny-style: keep cells where the gradient is strong AND is the peak across the front
// (non-maximum suppression), link neighboring edge cells into line segments, drop tiny specks.
function buildBreaks() {
  if (!S.geo.grad) { S.geo.breaks = []; return; }
  const r = edgeLines(S.geo.grad, S.brk); S.geo.breaks = r.segs; S.geo.brkComps = r.comps;
}
function edgeLines(gr, thr, lv = [2]) {                          // lv: how many times the threshold makes the next line weight
  const segs = [];
  const { nx, ny } = gr, edge = new Uint8Array(nx * ny);
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i, m = gr.v[k]; if (!(m >= thr)) continue;
    if (gr.mask) {   // where hourly temps meet the daily fill, the step between them is not a real break
      let seam = false;
      for (let d = -2; d <= 2 && !seam; d++) { const a = gr.mask[k + d], b = gr.mask[k + d * nx]; if ((a !== undefined && a !== gr.mask[k]) || (b !== undefined && b !== gr.mask[k])) seam = true; }
      if (seam) continue;
    }
    const la = gr.lat0 + j * gr.dlat, lo = gr.lon0 + i * gr.dlon, ox = gr.ux[k], oy = gr.uy[k];
    const a = sample(gr, la + oy * gr.dlat, lo + ox * gr.dlon), b = sample(gr, la - oy * gr.dlat, lo - ox * gr.dlon);
    if (!(a > m) && !(b >= m)) edge[k] = 1 + lv.filter((x) => m >= thr * x).length;
  }
  // connected components, so isolated specks (< 4 cells) can be dropped
  const comp = new Int32Array(nx * ny).fill(-1), size = [];
  for (let k0 = 0; k0 < edge.length; k0++) {
    if (!edge[k0] || comp[k0] >= 0) continue;
    const id = size.length, stack = [k0]; let n = 0; comp[k0] = id;
    while (stack.length) {
      const k = stack.pop(); n++; const i = k % nx, j = (k - i) / nx;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const kk = jj * nx + ii; if (edge[kk] && comp[kk] < 0) { comp[kk] = id; stack.push(kk); }
      }
    }
    size.push(n);
  }
  const pt = (k) => { const i = k % nx, j = (k - i) / nx; return [gr.lat0 + j * gr.dlat, gr.lon0 + i * gr.dlon]; };
  const comps = new Map();
  for (let k = 0; k < edge.length; k++) if (edge[k] && size[comp[k]] >= 6) { if (!comps.has(comp[k])) comps.set(comp[k], []); comps.get(comp[k]).push(k); }
  for (let k = 0; k < edge.length; k++) {
    if (!edge[k] || size[comp[k]] < 4) continue;
    const i = k % nx;
    for (const d of [1, nx, nx + 1, nx - 1]) {
      const kk = k + d; if (kk >= edge.length || !edge[kk]) continue;
      if ((d === 1 || d === nx + 1) && i === nx - 1) continue; if (d === nx - 1 && i === 0) continue;
      // skip the diagonal when an orthogonal link already covers it (keeps lines 1 cell wide)
      if (d === nx + 1 && (edge[k + 1] || edge[k + nx])) continue;
      if (d === nx - 1 && (edge[k - 1] || edge[k + nx])) continue;
      segs.push({ a: pt(k), b: pt(kk), k: Math.max(edge[k], edge[kk]) });
    }
  }
  return { segs, comps: [...comps.values()] };
}
// ---------- v258: temp break lines (red) and plankton edge lines (green), on any chart ----------
// A SiriusXM user fishes where his red and green lines cross and asked for the same look here. Both are drawn the same way, so a
// line means the same thing: the water changes fast across it, and a thicker line is a stronger change. Plankton is compared as
// a ratio (log10), because 0.1 to 0.2 is as real an edge as 1 to 2.
const LINE_COL = { tl: '#ff2a2a', pl: '#2bff6a' }, LINE_PL = 0.015;    // log10 of mg/m3 per nm: about 5% a mile
const LINES = { tl: {}, pl: {} };
const lineOn = (k) => !!S.ov[k] && !S.weedOnly && !(k === 'pl' && S.fc > 0);   // today's plankton doesn't belong on forecast water
function lineGrid(k) {
  if (k === 'pl') return S.data.chl;
  return (S.prod === 'fish' || S.prod === 'ana') && S.fishT ? S.fishT : PRODUCTS[S.prod].sst ? PG() : S.data.sst;   // on Where to fish: the temps the picks are scored on
}
function lineSegs(k) {
  const g = lineGrid(k), C = LINES[k]; if (!g) return [];
  // v297: keyed on the values, not the grid object: switching fish wraps the same temps in a new object, and re-contouring
  // them froze a wide screen for 6-9 s on every fish change
  if (C.v !== g.v || C.nx !== g.nx || C.lat0 !== g.lat0 || C.lon0 !== g.lon0 || C.b !== S.data.bathy) {
    let v = g.v;
    if (k === 'pl') {
      // shallower than ~20 m (or one pixel off it) the satellite sees the bottom (the Bahamas banks read as green water): no plankton lines there
      // v300: in the clear water of the Bahamas and the Caribbean it sees bottom down to ~40 m (UAT: green lines inside Little Bahama Bank in 5-20 fm)
      const B = S.data.bathy, clear = (la, lo) => la < 28.6 && la > 10 && lo > -80.3 && lo < -59, sh = (k2) => { if (!B) return false; const la = g.lat0 + Math.floor(k2 / g.nx) * g.dlat, lo = g.lon0 + (k2 % g.nx) * g.dlon, c = clear(la, lo), z = c ? -40 : -20, o = c ? 0.09 : 0.045;
        return [[0, 0], [o, 0], [-o, 0], [0, o], [0, -o], [o / 2, o / 2], [-o / 2, -o / 2], [o / 2, -o / 2], [-o / 2, o / 2]].some(([a, b]) => sample(B, la + a, lo + b) > z); };
      v = Float32Array.from(g.v, (x, k2) => (x > 0 && !sh(k2) ? Math.log10(x) : NaN));
    }
    const f = { ...g, v }, sm = lineSmooth(f);
    C.g = g; C.v = g.v; C.nx = g.nx; C.lat0 = g.lat0; C.lon0 = g.lon0; C.b = S.data.bathy; C.gr = gradient(f); C.thr = null;
    // the lines themselves are contours of the smoothed field (1 F apart for temp, 25% apart for plankton), so they run smooth
    let lo = Infinity, hi = -Infinity; for (const x of sm.v) if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; }
    const st = k === 'pl' ? 0.1 : 1, lv = []; if (lo < hi) for (let t = Math.ceil(lo / st) * st; t <= hi && lv.length < 60; t += st) lv.push(+t.toFixed(2));
    C.rings = contourRings(sm, meanFill(sm.v), lv).flatMap((c) => c.rings.map((r) => r.map(([la, ln, e]) => [la, ln, e || sample(sm, la, ln) !== sample(sm, la, ln)])));
  }
  // thinnest line at a third of the Layers sensitivity, so a smooth day still shows its edges; the thickest is a full temp break and more
  const thr = k === 'pl' ? LINE_PL : S.brk / 3;
  if (C.thr !== thr) {
    C.thr = thr; const segs = [], gr = C.gr, cls = (m) => (m >= thr * 3 ? 3 : m >= thr * 1.8 ? 2 : m >= thr ? 1 : 0);
    for (const r of C.rings) for (let i = 1; i < r.length; i++) {
      const p = r[i - 1], q = r[i]; if (p[2] || q[2]) continue;
      const w = cls(sample(gr, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2)); if (w) segs.push({ a: p, b: q, k: w });
    }
    C.segs = segs;
  }
  return C.segs;
}
// a light smoothing (about 3 cells), so a contour follows the water and not the pixels
function lineSmooth(g) {
  const { nx, ny } = g, n = nx * ny, out = new Float32Array(n).fill(NaN);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (g.v[k] !== g.v[k]) continue; let s = 0, c = 0;
    for (let dj = -1; dj <= 1; dj++) { const jj = j + dj; if (jj < 0 || jj >= ny) continue; for (let di = -1; di <= 1; di++) { const ii = i + di; if (ii < 0 || ii >= nx) continue; const x = g.v[jj * nx + ii]; if (x === x) { s += x; c++; } } }
    out[k] = s / c;
  }
  return { ...g, v: out };
}
function drawLines(ctx) {
  for (const k of ['pl', 'tl']) {
    if (!lineOn(k)) continue;
    const segs = lineSegs(k);
    for (const [col, extra] of [['rgba(0,0,0,.75)', 2.6], ['rgba(255,255,255,.9)', 1.2], [LINE_COL[k], 0]]) for (const w of [1, 2, 3]) {   // white edging: red still shows on red water
      ctx.strokeStyle = col; ctx.lineWidth = [0, 2, 3.3, 5][w] + extra; ctx.lineCap = 'round'; ctx.beginPath();
      for (const s of segs) if (s.k === w) { const a = project(s.a[0], s.a[1]), b = project(s.b[0], s.b[1]); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
    }
  }
  ctx.lineCap = 'butt';
}
// what the lines need, when the chart on screen doesn't already load it
function lineLoad(my = loading) {
  for (const [k, prod, nm] of [['tl', 'sst', 'temp break lines'], ['pl', 'chl', 'plankton edge lines']]) {
    const p = PRODUCTS[prod]; if (!S.ov[k] || S.weedOnly || S.prod === prod || (k === 'tl' && PRODUCTS[S.prod].sst) || S.prod === 'fish' || S.prod === 'ana' || covers(S.data[prod], p.res, p.cells)) continue;
    const t = setTimeout(() => { if (my === loading) status(tx(`Loading ${nm}…`)); }, 900), done = () => { clearTimeout(t); if ($('status').textContent === tx(`Loading ${nm}…`)) status(''); };
    firstDraw.then(() => loadGrid(prod)).then((g) => { done(); if (my !== loading) return; S.data[prod] = g; chart.draw(); drawLegend(); },
      (e) => { done(); console.warn(nm, e); if (my === loading) status(tx(`The ${nm} didn't load. Tap here to try again.`), true, () => lineLoad()); });
  }
}
function buildRings(g) {
  // contour on a ~240-wide grid: enough for smooth rings, and the same cost whatever the source resolution
  const f = (g.nx - 1) / 240, rg = f > 1 || g.nx < 120
    ? (() => { const step = g.dlon * Math.max(f, (g.nx - 1) / 240), nx = Math.max(2, Math.round((g.nx - 1) * g.dlon / step) + 1), ny = Math.max(2, Math.round((g.ny - 1) * g.dlat / step) + 1);
      const out = { nx, ny, lat0: g.lat0, lon0: g.lon0, dlat: (g.ny - 1) * g.dlat / (ny - 1), dlon: (g.nx - 1) * g.dlon / (nx - 1), v: new Float32Array(nx * ny) };
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.v[j * nx + i] = sample(g, out.lat0 + j * out.dlat, out.lon0 + i * out.dlon);
      return out; })()
    : g;
  const up = rg, vals = meanFill(up.v);
  let lo = Infinity, hi = -Infinity; for (const x of g.v) if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; }
  if (lo === Infinity) { S.geo.rings = []; return; }
  const th = []; for (let t = Math.floor(lo / 5) * 5; t <= hi; t += 5) th.push(t);
  // hide the parts that run over land/bays (fillNaN invented values there) by flagging them like grid edges
  S.geo.rings = contourRings(up, vals, th).map((c) => ({
    value: c.value,
    rings: c.rings.map((r) => r.map(([la, lo, edge]) => {
      const z = sample(S.data.bathy, la, lo);
      return [la, lo, edge || sample(g, la, lo) !== sample(g, la, lo) || !(z < -20)];
    })).filter((r) => r.some((pt) => !pt[2])),
  }));
}

// ---------- Best times to fish: solunar majors/minors + sun + tides (solunar.js; tides from NOAA CO-OPS stations) ----------
const TIDE_CACHE = new Map();
async function tidesFor(lat, lon) {
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  if (TIDE_CACHE.has(key)) return TIDE_CACHE.get(key);
  // NOAA's tide predictions at the nearest station (U.S. coasts and territories); elsewhere moon + sun only
  const off = nwTzOff(lon);
  const p = tstaReady.then(() => { const st = nearestStation(lat, lon); return st ? hiloFor(st.id) : null; })
    .then((pts) => ({ off, tz: null, turns: (pts || []).map((x) => ({ t: x.t, k: x.k, h: x.ft })) }))
    .catch(() => ({ off, tz: null, turns: [] }));
  TIDE_CACHE.set(key, p);
  return p;
}
async function bestTimesHtml(lat, lon, dayOff = 0) {
  const T = await tidesFor(lat, lon);
  const nowLocal = new Date(Date.now() + T.off);
  const t0 = Date.UTC(nowLocal.getUTCFullYear(), nowLocal.getUTCMonth(), nowLocal.getUTCDate() + dayOff) - T.off;   // local midnight
  const s = Solunar.summary(t0, lat, lon, T.turns);
  const hm = (t) => { const d = new Date(t + T.off); let h = d.getUTCHours(); const m = String(d.getUTCMinutes()).padStart(2, '0'), ap = h >= 12 ? 'p' : 'a'; h = h % 12 || 12; return `${h}:${m}${ap}`; };
  const pct = (t) => clamp((t - t0) / 864e5 * 100, 0, 100);
  const rise = s.events.find((x) => x.k === 'sunrise'), set = s.events.find((x) => x.k === 'sunset');
  const best = s.windows.length ? Math.max(...s.windows.map((w) => w.score)) : 0;
  let bar = '';
  if (rise) bar += `<i class="night" style="left:0;width:${pct(rise.t)}%"></i>`;
  if (set) bar += `<i class="night" style="left:${pct(set.t)}%;right:0"></i>`;
  for (const w of s.windows) bar += `<i class="${w.kind}${w.score === best ? ' best' : ''}" style="left:${pct(w.a)}%;width:${pct(w.b) - pct(w.a)}%"></i>`;
  for (const x of s.tides) if (x.t >= t0 && x.t < t0 + 864e5) bar += `<b class="tide" style="left:${pct(x.t)}%">${x.k === 'high' ? '▲' : '▼'}</b>`;
  if (dayOff === 0 && Date.now() > t0 && Date.now() < t0 + 864e5) bar += `<u style="left:${pct(Date.now())}%"></u>`;
  const label = { overhead: 'moon overhead', underfoot: 'moon underfoot', moonrise: 'moonrise', moonset: 'moonset' };
  const list = s.windows.map((w) => `<li class="${w.score === best ? 'best' : ''}">${w.score === best ? '★ ' : ''}<b>${w.kind === 'major' ? 'Major' : 'Minor'}</b> ${hm(w.a)}–${hm(w.b)} <small>${label[w.why]}${w.tags.length ? ` + ${w.tags.join(', ')}` : ''}</small></li>`).join('');
  const tides = s.tides.filter((x) => x.t >= t0 && x.t < t0 + 864e5).map((x) => `${x.k === 'high' ? 'High' : 'Low'} ${hm(x.t)}`).join(' · ');
  const dayName = dayOff === 0 ? 'Today' : dayOff === 1 ? 'Tomorrow' : new Date(t0 + T.off + 6e7).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return `<div class="bt"><div class="bt-h"><span>${dayName}</span><span>${s.phase} ${Math.round(s.ill.fraction * 100)}% · ${'★'.repeat(s.stars)}${'☆'.repeat(4 - s.stars)}</span></div>
    <div class="bt-bar">${bar}</div><div class="bt-axis"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div>
    <ol class="bt-list">${list || '<li>No solunar periods today</li>'}</ol>
    <div class="hint">${rise ? `Sunrise ${hm(rise.t)}` : ''}${set ? ` · Sunset ${hm(set.t)}` : ''}${tides ? `<br>Tides: ${tides}` : ''}<br>Times are ${T.off === -new Date().getTimezoneOffset() * 60e3 ? `${new Date(t0).toLocaleTimeString('en-US', { timeZoneName: 'short' }).split(' ').pop()}, your time zone` : `local to this spot (UTC${T.off < 0 ? '-' : '+'}${Math.abs(T.off / 3600e3)})`}.${tides ? '' : ' No tide station close by.'}<br>★ = best window (lines up with dawn/dusk or a tide change). Stars: new/full moon days rate highest.</div></div>`;
}
// A best-times card with a tab for each of the next 7 days, rendered into an element
function mountBestTimes(el, lat, lon) {
  let day = 0;
  const draw = async () => {
    el.style.minHeight = `${el.offsetHeight}px`;                 // v233: switching days doesn't make the list jump
    el.innerHTML = `<div class="bt-tabs">${['Today', 'Tmrw', 2, 3, 4, 5, 6].map((t) => (typeof t === 'string' ? t : new Date(Date.now() + nwTzOff(lon) + t * 864e5).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }))).map((t, i) => `<button data-d="${i}" class="${i === day ? 'on' : ''}">${t}</button>`).join('')}</div><div class="bt-body">Loading…</div>`;
    el.querySelectorAll('.bt-tabs button').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); day = +b.dataset.d; draw(); }; });
    try { el.querySelector('.bt-body').innerHTML = await bestTimesHtml(lat, lon, day); } catch (e) { el.querySelector('.bt-body').textContent = 'Couldn\'t work out times right now.'; }
    el.style.minHeight = '';
  };
  draw();
}

// ---------- Weather forecast map layer (NOAA GFS wind + WaveWatch III seas, see nwGrid) ----------
const WX = { grid: null, key: '' };
async function loadWx() {
  const b = map.getBounds().pad(0.15);
  let s = Math.floor(b.getSouth() * 2) / 2, n = Math.ceil(b.getNorth() * 2) / 2, w = Math.floor(b.getWest() * 2) / 2, e = Math.ceil(b.getEast() * 2) / 2;
  // about 6-13 arrows across: stride the 0.5° model grid, and snap the box to it so the CDN copy repeats
  const st = 2 ** Math.max(0, Math.ceil(Math.log2((e - w) / 0.5 / 13)));   // v239: 1, 2, 4... steps, the spacings our own files come in
  s = Math.floor(s / (0.5 * st)) * 0.5 * st; w = Math.floor(w / (0.5 * st)) * 0.5 * st;
  const key = `${s},${n},${w},${e},${st},${NW_DAY0()}`;
  if (WX.key === key && WX.grid) return;
  const g = await nwGrid(s, n, w, e, st);
  const W = g.pts.map((p) => nwShape({ ...p, hours: g.hours }, 'gmt').w), M = g.pts.map((p) => nwShape({ ...p, hours: g.hours }, 'gmt').m);
  WX.grid = { cols: g.nx, rows: g.ny, lat0: g.lats[0], lon0: g.lons[0], dlat: g.ny > 1 ? g.lats[1] - g.lats[0] : 0.5, dlon: g.nx > 1 ? g.lons[1] - g.lons[0] : 0.5,
    t0: `${W[0].hourly.time[0]}:00.000Z`, n: W[0].hourly.time.length, W, M };
  WX.key = key;
}
// hours from the model's first time step to "now"
const wxNowIdx = () => (WX.grid ? Math.max(0, Math.round((Date.now() - new Date(WX.grid.t0)) / 3600e3)) : 0);
function buildWx() {
  const G = WX.grid; if (!G) return;
  const h = clamp(wxNowIdx() + S.wxH, 0, G.n - 1), nx = G.cols, ny = G.rows, v = new Float32Array(nx * ny).fill(NaN), dir = new Float32Array(nx * ny).fill(NaN), gust = new Float32Array(nx * ny).fill(NaN), per = new Float32Array(nx * ny).fill(NaN);
  for (let k = 0; k < nx * ny; k++) {
    if (S.wxMode === 'waves') {
      const mm = G.M[k]?.hourly; if (!mm) continue;
      const ht = mm.wave_height[h]; if (ht == null) continue;
      v[k] = ht * 3.28084; dir[k] = mm.wave_direction[h]; per[k] = mm.wave_period[h];
    } else {
      const ww = G.W[k]?.hourly; if (!ww) continue;
      v[k] = ww.wind_speed_10m[h]; dir[k] = ww.wind_direction_10m[h]; gust[k] = ww.wind_gusts_10m[h];
    }
  }
  S.data.wx = { nx, ny, lat0: G.lat0, lon0: G.lon0, dlat: G.dlat, dlon: G.dlon, v, dir, gust, per, date: new Date(new Date(G.t0).getTime() + h * 3600e3).toISOString().slice(0, 10), times: [new Date(new Date(G.t0).getTime() + h * 3600e3).toISOString()] };
}
// wind barbs-lite: an arrow pointing the way the wind/waves are GOING, with the number
function drawWx(ctx) {
  const g = S.data.wx; if (!g) return;
  ctx.save(); ctx.font = '700 10.5px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // keep arrows ~70 px apart on screen whatever the zoom: zoomed out, skip points instead of piling them up
  const p0 = project(g.lat0, g.lon0), px = project(g.lat0, g.lon0 + g.dlon), py = project(g.lat0 + g.dlat, g.lon0);
  const si = Math.max(1, Math.ceil(70 / Math.max(1, Math.abs(px[0] - p0[0])))), sj = Math.max(1, Math.ceil(60 / Math.max(1, Math.abs(py[1] - p0[1]))));
  for (let j = 0; j < g.ny; j += sj) for (let i = 0; i < g.nx; i += si) {
    const k = j * g.nx + i, val = g.v[k]; if (val !== val) continue;
    const [x, y] = project(g.lat0 + j * g.dlat, g.lon0 + i * g.dlon), to = (g.dir[k] + 180) * Math.PI / 180;   // "from" -> "toward"
    const L0 = 22, dx = Math.sin(to) * L0 / 2, dy = -Math.cos(to) * L0 / 2;
    for (const [c, lw] of [['rgba(0,0,0,.8)', 3.6], ['#fff', 1.6]]) {
      ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x - dx, y - dy); ctx.lineTo(x + dx, y + dy);
      const a = Math.atan2(dy, dx); ctx.lineTo(x + dx - Math.cos(a - 0.5) * 6, y + dy - Math.sin(a - 0.5) * 6); ctx.moveTo(x + dx, y + dy);
      ctx.lineTo(x + dx - Math.cos(a + 0.5) * 6, y + dy - Math.sin(a + 0.5) * 6); ctx.stroke();
    }
    const lbl = S.wxMode === 'waves' ? `${val.toFixed(1)}'${g.per[k] ? `@${Math.round(g.per[k])}s` : ''}` : `${Math.round(val)}${g.gust[k] ? `g${Math.round(g.gust[k])}` : ''}`;
    haloText(ctx, lbl, x, y + 16, '#fff', 'rgba(0,0,0,.8)');
  }
  ctx.restore();
}
// Point forecast for "Forecast here": next 48 h every 3 h, colored for fishability
async function spotForecast(lat, lon) {
  const { w, m } = nwShape(await nwPoint(lat, lon), 'local');
  const t = w.hourly.time, now = Date.now(), dirTxt = (d) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((d % 360) + 360) % 360 / 45) % 8];
  let rows = '', lastDay = '';
  for (let i = 0; i < t.length; i += 3) {
    const tt = new Date(t[i] + (t[i].length === 16 ? ':00' : '')); if (tt < now - 3 * 3600e3) continue;
    if (rows.split('<tr').length > 17) break;
    const ws = w.hourly.wind_speed_10m[i], gs = w.hourly.wind_gusts_10m[i], wd = w.hourly.wind_direction_10m[i];
    const wh = m?.hourly?.wave_height?.[i], wp = m?.hourly?.wave_period?.[i];
    const ft = wh != null ? wh * 3.28084 : null, rain = w.hourly.rain_in?.[i];
    if (ws == null) continue;
    const cls = ws > 20 || (ft != null && ft > 6) ? 'bad' : ws > 14 || (ft != null && ft > 4) ? 'meh' : 'good';
    const day = t[i].slice(0, 10), dayLbl = day !== lastDay ? new Date(t[i]).toLocaleDateString('en-US', { weekday: 'short' }) : ''; lastDay = day;
    rows += `<tr class="${cls}"><td>${dayLbl}</td><td>${new Date(t[i]).toLocaleTimeString('en-US', { hour: 'numeric' })}</td><td>${dirTxt(wd)} ${Math.round(ws)}${gs != null ? `<small> g${Math.round(gs)}</small>` : ''}</td><td>${ft != null ? `${ft.toFixed(1)}'${wp != null ? `<small> ${Math.round(wp)}s</small>` : ''}` : '–'}</td><td>${rain >= 0.01 ? `${rain.toFixed(2)}"` : ''}</td></tr>`;
  }
  return `${wxGraph(t, w.hourly, m?.hourly)}<table class="wxt"><tr><th></th><th>Time</th><th>Wind kt</th><th>Seas</th><th>Rain</th></tr>${rows}</table><div class="hint">Green: under 15 kt and 4 ft. Rain = inches over the next 3 h. ${w.hourly.wind_gusts_10m.some((x) => x != null) ? 'NOAA GFS wind, gusts (g) and rain, ECMWF seas, every 3 h.' : 'NOAA GFS wind (every 3 h, smoothed to hourly) and WaveWatch III seas.'}</div>`;
}
// 7-day graph for one spot: wind line, gusts dotted, seas as bars, green bands where it's fishable (under 15 kt and 4 ft)
function wxGraph(t, wh, mh) {
  const W = 300, H = 120, L = 22, R = 22, T = 14, B = 18, now = Date.now();
  const idx = []; for (let i = 0; i < t.length; i++) { const tt = Date.parse(t[i] + (t[i].length === 16 ? ':00' : '')); if (tt >= now - 3600e3) idx.push([i, tt]); }
  if (idx.length < 6) return '';
  const t0 = idx[0][1], t1 = idx[idx.length - 1][1], X = (tt) => L + (tt - t0) / (t1 - t0) * (W - L - R);
  const ft = (i) => (mh?.wave_height?.[i] != null ? mh.wave_height[i] * 3.28084 : null);
  const kmax = Math.max(20, ...idx.map(([i]) => Math.max(wh.wind_gusts_10m?.[i] || 0, wh.wind_speed_10m[i] || 0))) * 1.05, fmax = Math.max(6, ...idx.map(([i]) => ft(i) || 0)) * 1.1;
  const Yk = (k) => T + (1 - k / kmax) * (H - T - B), Yf = (f) => T + (1 - f / fmax) * (H - T - B);
  let go = '', bars = '', days = '';
  for (let n = 0; n < idx.length; n++) {
    const [i, tt] = idx[n], x0 = X(tt), x1 = n + 1 < idx.length ? X(idx[n + 1][1]) : x0 + 1, f = ft(i);
    if (wh.wind_speed_10m[i] != null && wh.wind_speed_10m[i] < 15 && (f == null || f < 4)) go += `<rect x="${x0.toFixed(1)}" y="${T}" width="${(x1 - x0 + 0.3).toFixed(1)}" height="${H - T - B}" fill="rgba(70,200,120,.16)"/>`;
    if (f != null && n % 3 === 0) bars += `<rect x="${x0.toFixed(1)}" y="${Yf(f).toFixed(1)}" width="${Math.max(1.5, (x1 - x0) * 2.4).toFixed(1)}" height="${(H - B - Yf(f)).toFixed(1)}" fill="rgba(80,160,255,.55)"/>`;
    const d = new Date(tt);
    if (d.getHours() === 0 || n === 0) days += `<line x1="${x0.toFixed(1)}" y1="${T}" x2="${x0.toFixed(1)}" y2="${H - B}" stroke="rgba(255,255,255,.15)"/><text x="${(x0 + 3).toFixed(1)}" y="${H - 5}" fill="#9fb3c8" font-size="9">${n === 0 && d.getHours() > 12 ? '' : d.toLocaleDateString('en-US', { weekday: 'short' })}</text>`;
  }
  const hasG = wh.wind_gusts_10m?.some((x) => x != null), okI = idx.filter(([i]) => wh.wind_speed_10m[i] != null);
  const line = (key) => okI.map(([i, tt], n) => `${n ? 'L' : 'M'}${X(tt).toFixed(1)},${Yk(wh[key][i] || 0).toFixed(1)}`).join('');
  const ax = (y, txt, x, anc) => `<text x="${x}" y="${y}" fill="#9fb3c8" font-size="8.5" text-anchor="${anc}">${txt}</text>`;
  return `<svg class="wxg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="7-day wind and seas forecast">${go}${days}${bars}
    ${hasG ? `<path d="${line('wind_gusts_10m')}" fill="none" stroke="#ffd166" stroke-width="1" stroke-dasharray="2 2"/>` : ''}<path d="${line('wind_speed_10m')}" fill="none" stroke="#ffd166" stroke-width="1.8"/>
    ${ax(T + 3, `${Math.round(kmax)} kt`, L - 2, 'end')}${ax(H - B, '0', L - 2, 'end')}${ax(T + 3, `${Math.round(fmax)} ft`, W - R + 2, 'start')}
    <text x="${L + 2}" y="${T - 4}" fill="#cfd8e3" font-size="9"><tspan fill="#ffd166">wind</tspan>${hasG ? ' (dots = gusts)' : ''} · <tspan fill="#64a8ff">seas</tspan> · <tspan fill="#5fd48a">green = under 15 kt and 4 ft</tspan></text></svg>`;
}

// ---------- Forecasts: currents (Copernicus ocean model, 6-hourly, ~9 days) + where today's temp features drift ----------
const FC_MAX = { cur: 168, sst: 72, goes: 72 };   // how far ahead each chart can go (hours)
const fcBase = () => { const d = new Date(); d.setUTCMinutes(0, 0, 0); d.setUTCHours(Math.floor(d.getUTCHours() / 6) * 6); return d; };
const fcTime = (h) => new Date(fcBase().getTime() + h * 3600e3).toISOString().slice(0, 13) + ':00:00Z';
const FC_CACHE = new Map();
async function fcFrame(h, win) {
  const t = fcTime(h), key = `${t}|${win.s},${win.n},${win.w},${win.e}`;
  if (FC_CACHE.has(key)) return FC_CACHE.get(key);
  const ok = (x) => (Math.abs(x) < 3 ? x : NaN);
  const p = Promise.all([loadCmems(CM.uo6, win, t, 260), loadCmems(CM.vo6, win, t, 260)]).then(([u, v]) => ({ ...u, u: u.v.map(ok), vv: v.v.map(ok), time: t }));
  FC_CACHE.set(key, p); p.catch(() => FC_CACHE.delete(key));
  return p;
}
// Carry today's temps forward with the forecast currents (backward trajectories, 2-hour steps). The water keeps its
// temperature; only its position changes. So breaks, eddy edges and warm tongues move; nothing warms or cools.
function computeDrift(base, frames, H) {
  const stepDeg = Math.max(base.dlon, (base.nx - 1) * base.dlon / 200);
  const nx = Math.max(2, Math.round((base.nx - 1) * base.dlon / stepDeg) + 1), ny = Math.max(2, Math.round((base.ny - 1) * base.dlat / stepDeg) + 1);
  const g = { nx, ny, lat0: base.lat0, lon0: base.lon0, dlat: (base.ny - 1) * base.dlat / (ny - 1), dlon: (base.nx - 1) * base.dlon / (nx - 1), v: new Float32Array(nx * ny).fill(NaN) };
  const vel = (la, lo, t) => {
    const f = clamp(t / 6, 0, frames.length - 1), k = Math.min(frames.length - 2, Math.floor(f)), a = f - k, A = frames[k], B = frames[Math.max(k + 1, 0)] || A;
    const u = (1 - a) * sample(A, la, lo, A.u) + a * sample(B, la, lo, B.u), v = (1 - a) * sample(A, la, lo, A.vv) + a * sample(B, la, lo, B.vv);
    return u === u && v === v ? [v * 3600 / 111320, u * 3600 / (111320 * Math.cos(la * Math.PI / 180))] : null;   // deg per hour
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let la = g.lat0 + j * g.dlat, lo = g.lon0 + i * g.dlon;
    if (sample(base, la, lo) !== sample(base, la, lo)) continue;
    for (let t = H; t > 0; t -= 2) {
      const dt = Math.min(2, t), v1 = vel(la, lo, t); if (!v1) break;
      const v2 = vel(la - v1[0] * dt / 2, lo - v1[1] * dt / 2, t - dt / 2) || v1;
      la -= v2[0] * dt; lo -= v2[1] * dt;
    }
    g.v[j * nx + i] = sample(base, la, lo);
  }
  return { ...g, date: fcTime(H).slice(0, 10), times: [fcTime(H)], drifted: true };
}
async function applyForecast() {
  if (!S.fc) { S.data.curfc = null; S.data.drift = null; return; }
  if (S.prod === 'cur') {
    S.data.curfc = await fcFrame(S.fc, windowFor(0.083, 300));
  } else if (PRODUCTS[S.prod].sst && S.data[S.prod]) {
    const win = windowFor(0.083, 300), hours = []; for (let h = 0; h <= S.fc; h += 6) hours.push(h);
    status(`Forecasting where today's temps will be in ${S.fc} h…`);
    const frames = await Promise.all(hours.map((h) => fcFrame(h, win)));
    S.data.curfc = frames[frames.length - 1];
    S.data.drift = computeDrift(S.data[S.prod], frames, S.fc);
    buildSstGeo(S.data.drift);
  }
}

let loading = 0, hfCool = hfSkip('lo'), hf1Cool = hfSkip('hi'), hf1Busy = null, drawnAt = 0;   // drawnAt: when the current load last put a picture on screen (usage timing)
async function refresh() {
  const my = ++loading, prod0 = S.prod, p = PRODUCTS[prod0];
  status(`Loading ${p.name.toLowerCase()}…`);
  // NOAA can hang for a minute or more. Never sit on "Loading…": at 12 s say so and show the last good chart
  // (this device's copy or Breakline's saved one); at 50 s offer a retry. The live load keeps going underneath.
  const t0 = drawnAt;
  const stuck = () => my === loading && drawnAt === t0;
  setTimeout(async () => {
    if (!stuck()) return;
    let g = null;
    if (!p.computed) { try { const h = await sharpGet(prod0); g = h ? h.g : await preForView(prod0, true); } catch (e) { g = null; } }
    if (!stuck()) return;
    if (g && !S.data[prod0]) { S.data[prod0] = g; if (p.sst) buildSstGeo(g); drawnAt = performance.now(); autoRange(); renderRaster(); renderRelief(); drawLegend(); chart.draw(); updateDate(); firstDrawDone(); }
    status(g ? 'NOAA is slow to answer. Showing the last good chart. Tap here to try again.' : 'NOAA is slow to answer. Still trying. Tap here to try again.', !g, refresh);
  }, 12000);
  setTimeout(() => { if (my === loading && $('status').textContent.startsWith('NOAA is slow')) status(drawnAt !== t0 ? '' : "NOAA still isn't responding. Tap here to try again.", true, drawnAt !== t0 ? null : refresh); }, 30000);
  try {
    const jobs = [];
    const add = (name, pr) => jobs.push(pr.catch((e) => { console.error(name, e); e.message = `${name}: ${e.message}`; throw e; }));
    // Draw each piece the moment it lands instead of waiting for everything
    const partial = () => { if (my !== loading) return; drawnAt = performance.now(); autoRange(); renderRaster(); renderRelief(); drawLegend(); chart.draw(); updateDate(); firstDrawDone(); };
    if (!covers(S.data.bathy, 1 / 240, 620)) add('depth chart', loadBathy(() => { if (my !== loading) return; renderRelief(); chart.draw(); if (S.prod === 'fish' || S.prod === 'ana') rebuild(); }).then(() => { if (my === loading) { renderRelief(); chart.draw(); } }));
    const fresh = (k) => { const pp = PRODUCTS[k]; return covers(S.data[k], pp.res, pp.cells) && (!pp.family || S.data[k].src === S.src[pp.family]); };
    if (!p.computed && !fresh(S.prod)) {
      let live = false;
      const quick = !(p.zlev && S.zlev) && S.prod !== 'goes' && !(p.family && curSrc(p.family).comp);   // any zoom: a far jump draws the saved copy at once
      // the sharp copy on this device if there is one, else Breakline's coarser 10-minute copy
      (async () => { const h = await sharpGet(S.prod); return h ? h.g : quick ? preForView(S.prod, 'quick') : null; })().then((g) => {
        if (!g || live || my !== loading) return;
        S.data[prod0] = g; if (p.sst) buildSstGeo(g); partial();
        status(g.sharp ? `Showing your saved chart from ${new Date(g.savedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}; checking NOAA for newer data…` : 'Showing the saved chart; the sharper live one is on its way…');
      }).catch(() => {});
      add(p.name.toLowerCase(), loadGrid(prod0).then((g) => { live = true; if (S.prod !== prod0) return; S.data[prod0] = g; if (p.sst) buildSstGeo(g); partial(); if (my === loading) status('Loading overlays…'); }));
    }
    else if (p.sst && S.data[S.prod]) buildSstGeo(S.data[S.prod]);
    if (S.prod === 'ftle') add('currents', (async () => {
      const t = await gtFtle().catch((e) => { console.warn('global tile fronts', e); return null; });
      if (t && my === loading && S.prod === 'ftle') { S.data.ftle = t; if (t.fine) return; partial(); }
      try { const c = await loadCurrents(6); S.data.cur6 = c; if (my === loading) S.data.ftle = computeFtle(c); }
      catch (e) { if (!t) throw e; console.warn('Fronts: keeping the tile copy', e); }
    })());
    const fishy = S.prod === 'fish' || S.prod === 'ana';
    // Where to fish / Analysis: draw from the saved copies right away, then redo the picks as the sharper or slower
    // pieces land (NOAA can take 20+ s, and HF radar is often down), instead of waiting on everything before drawing
    const late = []; let built = false, rebT = 0;
    const rebuild = () => {
      if (!built || my !== loading) return; clearTimeout(rebT);
      rebT = setTimeout(() => {
        if (my !== loading) return;
        if (S.prod === 'cur' || S.prod === 'shear') { if (S.prod === 'cur') buildCurGrid(); else buildShear(); autoRange(true); renderRaster(); drawLegend(); chart.draw(); updateDate(); return; }
        if (!(S.prod === 'fish' || S.prod === 'ana')) return;
        buildFish();
        if (S.prod === 'ana') { if (S.data.ssh) buildRings(S.data.ssh); buildAnalysis(); renderAnalysis(); } else showFishTimes();
        autoRange(true); renderRaster(); drawLegend(); chart.draw(); updateDate();
      }, 300);
    };
    // HF radar (often slow or down) never holds the first draw of the picks or the currents: they redraw when it lands
    const soft = (pr) => (fishy || S.prod === 'cur' || S.prod === 'shear' ? late.push(pr.then(rebuild, () => {})) : jobs.push(pr));
    const fast = (key, live, quick) => (!fishy ? live.then((g) => { S.data[key] = g; }) : new Promise((res, rej) => {
      let done = false; const qp = S.date ? Promise.resolve(null) : quick().catch((e) => { console.warn(`${key}: saved copy`, e); return null; });
      const take = (g) => { if (my !== loading) { done = true; res(); return; } if (!g) return; S.data[key] = g; if (done) rebuild(); else { done = true; res(); } };
      qp.then((g) => { if (!done) take(g); });
      live.then(take, (e) => qp.then((g) => { if (!done) { if (g) take(g); else { done = true; rej(e); } } }));
    }));
    // the quick copy: this device's sharp copy, else Breakline's ready-made one (never a composite built on the spot)
    const savedCopy = (prod) => async () => {
      const h = await sharpGet(prod); if (h) return h.g;
      await preReady; const z = PRE && preZoneAt(map.getCenter()); if (!z) return null;
      const g = prod === 'sst' ? await preBlend(z) : prod === 'chl' ? await preChlBest(z) : await preForView(prod, true);
      return g && { ...g, win: { ...PRE_BOX[z], pre: true, stride: 1 } };
    };
    const needSsh = (S.ov.rings && ['ssh', 'sst', 'goes', 'ftle', 'cur', 'sss'].includes(S.prod)) || fishy;
    if (needSsh && S.prod !== 'ssh' && !covers(S.data.ssh, 0.25, 999)) add('eddy rings', fast('ssh', loadGrid('ssh'), savedCopy('ssh')));
    const needCur = S.ov.cur || S.prod === 'cur' || S.prod === 'shear' || fishy;
    if (fishy && !S.date && !covers(S.data.goes, PRODUCTS.goes.res, PRODUCTS.goes.cells)) jobs.push(loadGrid('goes').then((g) => { S.data.goes = g; }).catch((e) => console.warn('hourly SST for fish', e)));
    if (needCur && (!covers(S.data.curb, 0.25, 999) || (S.data.curb.model || 'sat') !== (S.date ? 'sat' : S.curSrc))) add('currents', fast('curb', loadCurrents(1), () => (S.curSrc !== 'sat' ? preModelCurrents(S.curSrc) : preCurrents())));
    // HF radar: after a failure, leave it alone for 5 min instead of waiting on the dead server again on every pan
    if (needCur && Date.now() > hfCool && !covers(S.data.hf, 0.055, 320)) soft(loadHF(false).then((h) => { S.data.hf = h; }).catch((e) => { console.warn('HF radar', e); S.data.hf = null; hfCool = hfSkip('lo', 15 * 60e3); }));
    // v157: the 1 km detail is still asked of NOAA live; its failures cool down on their own, never the saved 6 km map
    // v162 (UAT R8: two E1 asks on one layer switch): one 1 km ask at a time; a load that starts while it's out waits for it
    // v165: the 1 km NOAA detail (ucsdHfrE1) is gone; the saved 6 km map covers every zoom
    if (S.prod === 'wx') add('weather', loadWx().then(() => buildWx()));
    if (fishy) {
      soft(loadRunDepth());
      if (!SB) soft(loadSeabed());                            // v228: bottom samples count for the bottom fish
      for (const [k, lev] of fxNeeded()) soft(loadFx(k, lev).then((g) => { S.data[`fx_${k}`] = g; }).catch((e) => console.warn(`${k} for the picks`, e)));
      if (!covers(S.data.sst, PRODUCTS.sst.res, PRODUCTS.sst.cells) || S.data.sst?.src !== S.src.sst) add('water temp', fast('sst', loadGrid('sst'), savedCopy('sst')));
      if (!covers(S.data.chl, PRODUCTS.chl.res, PRODUCTS.chl.cells) || S.data.chl?.src !== S.src.chl) jobs.push(fast('chl', loadGrid('chl'), savedCopy('chl')).catch(() => {}));
    } else if (S.prod !== 'sst' && !S.data.sst) firstDraw.then(() => loadGrid('sst')).then((g) => { if (!S.data.sst) S.data.sst = g; if (my === loading) chart.draw(); }).catch(() => {});   // side data: never hold this layer's draw for it
    if (S.ov.weed) weedSideLoad(my);
    lineLoad(my);
    const res = await Promise.allSettled(jobs);
    // HF radar and the extra pick layers redraw the picks when they land (rebuild); don't hold the first picks for them
    if (late.length) await Promise.race([Promise.allSettled(late), new Promise((z) => setTimeout(z, 600))]);
    if (my !== loading) return;
    let fail = res.find((r) => r.status === 'rejected' && !r.reason?.plain) || res.find((r) => r.status === 'rejected');
    try { await applyForecast(); } catch (e) { console.error('forecast', e); fail = { reason: new Error(`forecast: ${e.message}`) }; }
    if (my !== loading) return;
    if (S.prod === 'cur') buildCurGrid();
    if (S.prod === 'shear') buildShear();
    if (fishy) buildFish();
    if (S.prod === 'ana') buildAnalysis();
    $('fishPanel').hidden = S.prod !== 'fish' || S.fishCollapsed; PN_HOOK.paint?.();
    $('anaPanel').hidden = S.prod !== 'ana' || S.anaCollapsed;
    if (S.prod === 'fish') showFishTimes();
    if (needSsh && S.data.ssh && S.prod !== 'fish') buildRings(S.data.ssh); else S.geo.rings = [];
    if (S.prod === 'ana') renderAnalysis();
    built = true; setTimeout(() => { if (my === loading) loadRunDepth().catch(() => {}); }, 2500); firstDrawDone(); drawnAt = performance.now();
    autoRange(); renderRaster(); renderRelief(); drawLegend(); chart.draw(); updateDate();
    const gg = S.data[S.prod], ask = gg?.asked ? gg : fishy && S.data.sst?.asked ? S.data.sst : null, md = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (fail) {
      // v151: tapping used to re-run the load against the same switched-off server, fail at once and put the same
      // message back, so it looked dead and never cleared. Now a tap clears the backoff and says it's retrying, and
      // when a chart is on screen the note goes away by itself after 10 s.
      const drawn = !!S.data[S.prod];
      if (netOff()) { status(drawn ? "You're offline: showing the charts saved on this device." : "You're offline, and this chart isn't saved on this device. It loads when you have signal.", true); return; }
      if (fail.reason.plain) { status(fail.reason.plain); return; }
      status(`Some data didn't load (${fail.reason.message}). ${drawn ? 'Showing the last good chart. ' : ''}Tap here to try again.`, true, () => { for (const k in BREAK) delete BREAK[k]; hfCool = hf1Cool = 0; hfSkip('lo', -1); hfSkip('hi', -1); status('Trying the data servers again…'); refresh(); });
      if (drawn) setTimeout(() => { if (my === loading && $('status').classList.contains('retry')) status(''); }, 10000);
    }
    else if (gg?.met) status(`UK Met Office temps for ${md(gg.date)} (NOAA's archive is slow).`);
    else if (gg?.subst) status(`NASA hasn't published MUR cloud-free for ${new Date(S.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} yet (it runs 1-3 days behind), so this is NOAA's ${gg.subst} cloud-free for that day.`);
    else if (ask) status(fishy ? `Daily water temp for ${md(ask.asked)} isn't out yet, so this uses ${md(ask.date)}.` : `${md(ask.asked)} isn't out yet for this layer, so this is ${md(ask.date)}.`);
    else if (S.fc > 0 && p.sst) status(`Today's temps moved ${S.fc} h by the forecast currents: breaks and eddy edges shift; the water itself doesn't warm or cool here.`);
    else if (S.fc > 0) status('Ocean-model current forecast (Copernicus, 9 km). HF radar and satellite only show now.');
    else if (gg?.comp && p.family) status(`${gg.comp}-day composite: ${gg.looks} satellite looks stacked, ${gg.coverPct}% of the area covered${gg.noPolar && p.family === 'sst' ? " (GOES only: NOAA's polar-pass server didn't answer)" : ''}. ${p.family === 'sst' ? 'Each spot shows the warm end of its clear readings (clouds read cold).' : 'Each spot is the average of its clear readings.'}`);
    else if (p.hourly && gg && gg.anyPct < 3) status('Clouds: GOES has had almost no clear view here in the last 24 hours. Use daily Temp.', true);
    else if (cloudNote()) { /* said it */ }
    else if (p.hourly && gg) status(`${gg.clearPct}% clear this hour · rest filled from the last 24 h`);
    else if (S.prod === 'mld' && gg && !gg.via && viewValues(gg).length < 0.3 * gg.nx * gg.ny * 0.5) status('NOAA only computes mixed layer depth in warm (Gulf Stream) water; blank elsewhere.', true);
    else status('');
  } catch (e) {
    console.error(e); if (my === loading) status(`Couldn't load data (${e.message}). Tap here to try again.`, true, refresh);
  }
}

// ---------- UI ----------
// v151: on phones the date bar, Jump to / home port, and the status line are stacked at fixed heights. A long date
// label ("Sat, Dec 5 · 2 days old (newest daily)") or a status message landed on top of Jump to and the home chip.
// Stack them by measurement instead: Jump to under the date bar, the status line under Jump to.
function stackTop() {
  const db = $('datebar'), tl = $('topLeft'), st = $('status'); if (!db || !tl || !st) return;
  if (window.innerWidth > 900) { tl.style.top = ''; st.style.top = ''; document.documentElement.style.removeProperty('--stackB'); return; }
  const dbB = db.getBoundingClientRect().bottom;
  tl.style.top = `${Math.round(Math.max(52, dbB + 6))}px`;
  const tlB = tl.offsetHeight ? tl.getBoundingClientRect().bottom : dbB;
  st.style.top = `${Math.round(Math.max(54, tlB + 6))}px`;
  // v157: an open panel (Spots, Layers...) starts under the whole stack on a tablet, status line included
  document.documentElement.style.setProperty('--stackB', `${Math.round(Math.max(54, tlB + 6) + 34)}px`);
}
if ('ResizeObserver' in window) { const ro = new ResizeObserver(() => stackTop()); ['datebar', 'topLeft'].forEach((id) => $(id) && ro.observe($(id))); }
window.addEventListener('resize', stackTop);
function updateDate() {
  $('dLabel').classList.remove('stale');
  if (S.ov?.radar && typeof syncRadar === 'function') setTimeout(syncRadar, 0);   // forecast radar follows the date
  const p = PRODUCTS[S.prod], g = S.data[S.prod];
  $('datebar').classList.toggle('static', S.prod === 'bottom');
  if (S.prod === 'bottom') { $('dLabel').textContent = 'Seafloor · NOAA ETOPO 2022'; return; }
  $('wxMode').hidden = S.prod !== 'wx';
  $('curMode').hidden = S.prod !== 'cur' || S.fc > 0;
  $('zMode').hidden = !PRODUCTS[S.prod].zlev;
  if (S.prod === 'wx') {
    const t = S.data.wx?.times?.[0];
    $('dLabel').textContent = S.wxH ? `${t ? niceHour(t) : ''} (+${S.wxH} h)` : `Now${t ? ` · ${niceHour(t)}` : ''}`;
    $('dPrev').disabled = S.wxH <= 0; $('dNext').disabled = S.wxH >= 165; $('dLatest').hidden = !S.wxH; $('dLatest').textContent = 'Now';
    return;
  }
  $('dPrev').disabled = false;
  // v119: on charts with no forecast of their own (Analysis, Where to fish, Color...), with radar on, ▶ steps the radar alone
  const rOnly = radarOnlyFc();
  if (!rOnly) S.rfH = 0;
  $('datebar').classList.toggle('forecast', S.fc > 0 || S.rfH > 0);
  if (rOnly && S.rfH > 0) {
    $('dLabel').textContent = `Radar forecast ${niceHour(rfTime())} (+${S.rfH} h) · chart at now`;
    $('dNext').disabled = S.rfH >= 18; $('dNext').title = 'Radar forecast: step ahead 1 hour';
    $('dLatest').hidden = false; $('dLatest').textContent = 'Now'; paintPlayBtn(); return;
  }
  // Where to fish is "as of now": label it with the newest hourly temp and current it used, not yesterday's daily map
  if ((S.prod === 'fish' || S.prod === 'ana') && !S.date) {
    const th = S.data.goes?.times?.slice(-1)[0], tc = S.data.hf?.time;
    const dy = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
    // v235: an hour from another day says which day
    const t = (iso) => (dy(iso) === dy(Date.now()) ? '' : `${dy(iso)}, `) + new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: 'America/New_York' });
    $('dLabel').textContent = innerWidth <= 640 ? (th ? `Temps: ${Date.now() - Date.parse(th) < 20 * 3600e3 ? new Date(th).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: 'America/New_York' }) : dy(th)}` : 'Daily temps') : `Now · temps ${th ? t(th) : 'daily'}${tc ? ` · current ${t(tc)}` : ''} ET`;
    $('dNext').disabled = !rOnly; $('dNext').title = rOnly ? 'Radar forecast: step ahead 1 hour' : 'Next'; $('dLatest').hidden = true; paintPlayBtn(); return;   // v146: the play button says Next 12 h here
  }
  const canFc = FC_MAX[S.prod] && !S.date && !S.hour;   // at "latest", ▶ steps into the forecast
  if (S.fc > 0) {
    $('dLabel').textContent = `Forecast ${niceHour(fcTime(S.fc))} (+${S.fc} h)`;
    $('dNext').disabled = S.fc >= FC_MAX[S.prod]; $('dLatest').hidden = false; $('dLatest').textContent = 'Now';
    return;
  }
  $('dLatest').textContent = 'Latest';
  if (p.hourly) {
    const t = g?.times?.length ? g.times[g.times.length - 1] : S.hour;
    $('dLabel').textContent = t ? niceHour(t) : 'Latest';
    $('dNext').disabled = !canFc && (!S.hour || (S.latestHour && S.hour >= S.latestHour));
    $('dLatest').hidden = !S.hour;
  } else {
    const shown = g?.date || S.date;
    $('dLabel').textContent = shown ? nice(shown) : 'Latest';
    // the cloud-free daily maps post a day or two late: say it's the newest, and where today's water is
    if (!S.date && shown && shown < isoDate(new Date()) && p.family === 'sst' && curSrc('sst').gap) { $('dLabel').textContent = `${nice(shown)} (newest daily)`; $('dLabel').title = "NOAA and NASA post the cloud-free daily maps a day or two late. For today's water use Hourly; ▶ steps the newest map ahead on the currents."; }
    else $('dLabel').title = '';
    // v238: model maps run on UTC days, so in the evening the newest one carries tomorrow's date
    { const n0 = new Date(); if (!S.date && shown && Date.parse(shown) > Date.UTC(n0.getFullYear(), n0.getMonth(), n0.getDate())) { $('dLabel').textContent = `Newest · ${nice(shown)}`; $('dLabel').title = 'This map covers a UTC day, which starts in the evening here.'; } }
    if (!S.date && !S.fc && g?.date) (S.newest ||= {})[S.prod] = g.date;
    if (!S.date && shown && !PRODUCTS[S.prod].future) {        // v149: each layer posts on its own schedule; flag an old one
      // v235: by the day where the boater is, not UTC (which turns over at 7 PM Eastern, so evenings read a day too old)
      const nd = new Date(), age = Math.round((Date.UTC(nd.getFullYear(), nd.getMonth(), nd.getDate()) - Date.parse(shown)) / 864e5);
      // v151: water temp's "(newest daily)" label used to swallow the badge, so it never showed how old it was
      if (age >= 1 && /\(newest daily\)$/.test($('dLabel').textContent)) { $('dLabel').textContent = `${nice(shown)} · ${age === 1 ? '1 day' : `${age} days`} old (newest daily)`; if (age >= 2) $('dLabel').classList.add('stale'); }
      else if (age >= 2) { $('dLabel').classList.add('stale'); if (!/\(/.test($('dLabel').textContent)) { $('dLabel').textContent += ` · ${age} days old`; $('dLabel').title = `The newest ${p.name.toLowerCase()} NOAA has posted is from ${nice(shown)}. Each layer posts on its own schedule.`; } }
      // v236: a phone has room for the day and the age, not the rest (it read "Wed, Dec 9 · 2 days ...")
      if (age >= 1 && innerWidth <= 640) $('dLabel').textContent = `${new Date(shown + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} · ${age === 1 ? '1 day' : `${age} days`} old`;
    }      // v149: remember the newest day posted
    $('dNext').disabled = PRODUCTS[S.prod].future ? (S.date || isoDate(new Date())) >= addDays(isoDate(new Date()), PRODUCTS[S.prod].future) : !canFc && !S.date;
    if (PRODUCTS[S.prod].future && S.date > isoDate(new Date())) $('dLabel').textContent = `${nice(S.date)} (forecast)`;
    $('dLatest').hidden = !S.date;
  }
  $('dNext').title = canFc ? 'Forecast: step ahead 6 hours' : 'Next';
  if (rOnly) { $('dNext').disabled = false; $('dNext').title = 'Radar forecast: step ahead 1 hour'; }
  paintPlayBtn();
}
function invalidateTimeData() { for (const k of ['sst', 'goes', 'chl', 'ssh', 'mld', 'cur', 'curb', 'hf', 'hf1', 'cur6', 'ftle', 'shear', 'sss', 'o2', 'tdep', 'tbot', 'phyc', 'zsd', 'fish', 'ana', 'fx_sub', 'fx_bot', 'fx_plk', 'fx_clr', 'fx_frt', 'fx_sal', 'fx_ox', 'fx_oxb', 'fx_mld', 'fx_weed']) delete S.data[k]; S.geo.iso = []; S.geo.breaks = []; }

// ---------- Chart picker: thumbnails of every source x day for the current view ----------
const PK = { fam: 'sst', items: [], token: 0 };
function pickerItems(fam) {
  const today = S.date ? addDays(S.date, 1) : isoDate(new Date()), items = [];
  if (fam === 'goes') {
    const saved = goesHours(), end = saved[saved.length - 1] || S.latestHour || hourAdd(new Date().toISOString(), -2);
    const hrs = saved.length ? saved.slice(-24).reverse() : Array.from({ length: 12 }, (_, h) => hourAdd(end, -h));
    for (const t of hrs) { items.push({ fam, key: 'goes', t, label: 'GOES-19 hourly', when: niceHour(t), s: { host: 'aoml', id: 'goes19SSThourly', v: 'sst', res: 0.02, asc: true } }); }
    return items;
  }
  const days = fam === 'sst' ? 4 : 7;
  // a satellite feed NOAA has stopped sending (NOAA-21 color since Nov 25 2026, the gap-filled blend since Nov 5):
  // one card saying so, not a week of "no pass that day" or an old map labeled "Latest"
  const zone = PRE && preZoneAt(map.getCenter()), stale = (key, s) => {
    if (!zone || s.comp || s.cm) return null;
    // v163 (UAT R9: Hawaii/SoCal color "33 days old"): the gap-filled blend counts as stopped too once its base is old
    const ks = Object.keys(PRE.items).filter((k) => k.startsWith(`${zone}/${fam}/${key}/`) && PRE.items[k].file);
    if (key === 'dineof') { const t = ks.length && PRE.items[ks[0]].time; return t && t.slice(0, 10) < addDays(isoDate(new Date()), -10) ? t.slice(0, 10) : null; }
    if (!ks.length) return null;
    const last = ks.map((k) => PRE.items[k].time.slice(0, 10)).sort().pop();
    return last < addDays(isoDate(new Date()), -5) ? last : null;
  };
  for (const [key, s] of Object.entries(SRC[fam])) {
    const old = stale(key, s);
    if (old) { items.push({ fam, key, day: null, t: null, stale: old, label: s.label, who: s.who, when: `NOAA stopped sending this after ${nice(old)}`, s }); continue; }
    for (let d = s.own ? 0 : 1; d <= days; d++) {
      if (s.comp) { if (d === 1) items.push({ fam, key, day: null, t: null, latest: true, label: s.label, who: s.who, when: s.comp === 1 ? 'Last 24 h' : `Last ${s.comp} days`, s }); continue; }
      if (key === 'dineof' && d > 1) break;      // gap-filled: just the latest blend
      const day = addDays(today, -d);
      if (s.own && !d && !(zone && PRE.items[`${zone}/${fam}/${key}/${day}`]?.file)) continue;   // today's card only once a pass is saved
      items.push({ fam, key, day: key === 'dineof' ? null : day, t: key === 'dineof' ? null : `${day}T${s.t}`, label: s.label, who: s.who, when: key === 'dineof' ? 'Latest' : nice(day), s });
    }
  }
  // composites lead, then newest day first (sources keep their order within a day), "latest" blends with today
  const dk = (it) => (it.stale ? '' : it.day || (it.latest || it.key === 'dineof' ? '9999' : ''));   // stopped feeds go last
  return items.map((it, i) => [it, i]).sort(([a, i], [b, j]) => (!!b.s.comp - !!a.s.comp) || dk(b).localeCompare(dk(a)) || i - j).map(([it]) => it);
}
function openPicker(fam = PK.fam) {
  PK.fam = fam; const my = ++PK.token;
  $('picker').hidden = false;
  document.querySelectorAll('#pkTabs button').forEach((b) => b.classList.toggle('on', b.dataset.fam === fam));
  const b = map.getBounds(), view = { s: +b.getSouth().toFixed(2), n: +b.getNorth().toFixed(2), w: +b.getWest().toFixed(2), e: +b.getEast().toFixed(2) };
  const aspect = (merc(view.n) - merc(view.s)) / ((view.e - view.w) * Math.PI / 180);
  PK.items = pickerItems(fam); PK.view = view; PK.aspect = aspect;
  const grid = $('pkGrid'); grid.innerHTML = ''; PK.rng = null;
  const vkey = [view.s, view.n, view.w, view.e].map((x) => Math.round(x * 2) / 2).join(',');
  // Only fetch what you can see (plus a screen ahead); fast servers get more parallel requests than slow ones
  const queue = [], busy = { cw: 0, other: 0 };
  const pump = () => {
    if (my !== PK.token) return;
    for (let i = 0; i < queue.length; i++) {
      const it = queue[i], slow = !it.s.cm && it.s.host === 'cw';
      if (slow ? busy.cw >= 2 : busy.other >= 6) continue;
      queue.splice(i--, 1); slow ? busy.cw++ : busy.other++;
      loadThumb(it, vkey).finally(() => { slow ? busy.cw-- : busy.other--; pump(); });
    }
  };
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) { io.unobserve(e.target); const it = e.target._it; if (!it.started) { it.started = true; queue.push(it); } }
    // fast sources first
    queue.sort((a, b) => (a.s.cm ? 0 : a.s.host === 'cw' ? 2 : 1) - (b.s.cm ? 0 : b.s.host === 'cw' ? 2 : 1));
    pump();
  }, { root: $('picker'), rootMargin: '400px' });
  for (const it of PK.items) {
    const card = document.createElement('button'); card.className = 'pk';
    card.innerHTML = `<canvas width="160" height="${Math.round(160 * aspect)}"></canvas><b>${it.label}</b><small>${it.when}${it.who ? ` · ${it.who}` : ''}</small><em>loading…</em>`;
    card.onclick = () => choosePicked(it);
    card._it = it; it.el = card; grid.appendChild(card); io.observe(card);
  }
}
const THUMBS = new Map();   // thumbnails already fetched this session, so reopening the picker is instant
// ---------- Prefetched charts (hourly GitHub Action -> live/*.png on the CDN) ----------
// Where the hourly snapshots live: GitHub Pages in production, the local folder when testing
const LIVE_BASE = 'https://tcsudbrink.github.io/breakline/live/';
let PRE = null;
async function loadManifest() {
  const early = window.__preMan; window.__preMan = null;      // v150: app.html started this one before the scripts loaded
  if (early) { const m = await early; if (m) { PRE = m; return; } }
  try { const r = await fetch(`${LIVE_BASE}manifest.json?t=${Math.floor(Date.now() / 600000)}`); if (r.ok) { PRE = await r.json(); return; } } catch (e) { /* no signal: the offshore pack's copy below */ }
  try { const r = 'caches' in window && await caches.match(`${LIVE_BASE}manifest.json`); if (r && !PRE) PRE = await r.json(); } catch (e) { /* none saved */ }
}
const preReady = loadManifest(); setInterval(loadManifest, 15 * 60 * 1000);
// which prefetch box holds this window (all of it)
function preZone(v) {
  for (const [k, b] of Object.entries(PRE?.zones || PRE_BOX)) if (v.s >= b.s && v.n <= b.n && v.w >= b.w && v.e <= b.e) return k;
  return null;
}
function preEntry(id) { return PRE?.items?.[id] || null; }
// smallest saved-copy box holding a point
function preZoneAt(ll) {
  const boxes = Object.entries(PRE?.zones || PRE_BOX).filter(([, b]) => ll.lat >= b.s && ll.lat <= b.n && ll.lng >= b.w && ll.lng <= b.e);
  boxes.sort((a, c) => (a[1].n - a[1].s) * (a[1].e - a[1].w) - (c[1].n - c[1].s) * (c[1].e - c[1].w));
  return boxes[0]?.[0] || null;
}
// newest prefetched day for a source in a zone
function preLatest(zone, fam, key) {
  const pre = `${zone}/${fam}/${key}/`, days = Object.keys(PRE?.items || {}).filter((k) => k.startsWith(pre) && !PRE.items[k].none).sort();
  return days.length ? days[days.length - 1] : null;
}
const PRE_CACHE = new Map();
// one download per file even when several charts/thumbnails ask for it at once
function preGrid(entry, conv) {
  const src = entry.url || `${LIVE_BASE}${entry.file}`;
  if (!PRE_CACHE.has(src)) PRE_CACHE.set(src, preGridNet(entry, conv, src).catch((e) => { PRE_CACHE.delete(src); throw e; }));
  return PRE_CACHE.get(src);
}
// A 404 means our manifest is older than the files (the prefetch replaced them): fetch a fresh manifest once and
// retry with the new file name for the same chart, instead of greying the layer out.
let preFresh = 0;
async function preRefresh() {
  if (Date.now() - preFresh < 60e3) return false;
  preFresh = Date.now();
  try { const r = await fetch(`${LIVE_BASE}manifest.json?t=${Date.now()}`, { cache: 'no-store' }); if (r.ok) { PRE = await r.json(); return true; } } catch (e) { /* offline */ }
  return false;
}
async function preGridNet(entry, conv, src) {
  let r = await fetch(src).catch(() => null);
  if (r && r.status === 404 && !entry.url && PRE) {
    const id = Object.keys(PRE.items).find((k) => PRE.items[k] === entry || PRE.items[k]?.file === entry.file);
    if (id) {
      await preRefresh();                 // at most once a minute; a refresh another chart already did counts too
      const ne = PRE.items[id];
      if (ne?.file && ne.file !== entry.file) { entry = ne; r = await fetch(`${LIVE_BASE}${ne.file}`).catch(() => null); }
    }
  }
  if (!r || !r.ok) throw new Error('prefetched file missing');
  const bmp = await createImageBitmap(await r.blob()), c = document.createElement('canvas'); c.width = entry.nx; c.height = entry.ny;
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
  const px = ctx.getImageData(0, 0, entry.nx, entry.ny).data, [lo0, hi0, log] = PRE.enc[entry.enc];
  const lo = log ? Math.log10(lo0) : lo0, hi = log ? Math.log10(hi0) : hi0, nx = entry.nx, ny = entry.ny, v = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {         // PNG is north-up; grid rows run south->north
    const q8 = px[((ny - 1 - j) * nx + i) * 4];
    if (q8 <= 1) { v[j * nx + i] = NaN; continue; }   // 0 = no data; 1 = pinned at the floor (the polar passes' cloud/land fill lands here)
    const x = lo + (q8 - 1) / 254 * (hi - lo); v[j * nx + i] = conv(log ? 10 ** x : x);
  }
  return { nx, ny, v, lat0: entry.lat0 + (ny - 1) * entry.dlat, dlat: -entry.dlat, lon0: entry.lon0, dlon: entry.dlon, times: [entry.time], date: entry.time.slice(0, 10), pre: true };
}
// For the main chart: use the prefetched grid when zoomed out over a prefetched zone
// force = the live source failed: use the saved copy at any zoom, for the zone under the middle of the screen
// Permanent archive of the hourly charts (archive.py -> the repo's archive branch), one index per UTC day
const ARCH_BASE = 'https://raw.githubusercontent.com/tcsudbrink/breakline/archive/goes/', ARCH_START = '2026-11-24', ARCH = new Map();
function archDay(day) {
  if (!ARCH.has(day)) ARCH.set(day, fetch(`${ARCH_BASE}${day}/index.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return ARCH.get(day);
}
async function archEntries(zone, hour) {
  const out = {}, d = hour.slice(0, 10);
  for (const day of [addDays(d, -1), d]) {
    const ix = await archDay(day); if (!ix) continue;
    for (const [k, e] of Object.entries(ix.items)) if (k.startsWith(`${zone}/goes/`) && e.file) out[k] = { ...e, url: `${ARCH_BASE}${day}/${e.file}` };
  }
  return out;
}
function goesHours() {
  const zone = PRE && preZoneAt(map.getCenter()); if (!zone) return [];
  return Object.keys(PRE.items).filter((k) => k.startsWith(`${zone}/goes/`) && !PRE.items[k].none).sort().map((k) => k.split('/')[2]);
}
const PRE_LATEST = { ssh: 'ssh/blend', mld: 'mld/ohc', sss: 'sss/smap' };
// After the hourly layer is up, quietly fetch the hour files too, so stepping back an hour and the Charts picker are instant
let goesWarmed = '';
// v168: on a phone's data plan the hour files only load when asked for (stepping hours, Loop), never ahead of time.
// Warm ahead only on Wi-Fi / a wired connection we can actually see; "Low data" (Settings) also stops it everywhere
// and keeps the hourly layer from loading on its own over cellular.
const onWifi = () => ['wifi', 'ethernet'].includes(navigator.connection?.type);
const lowData = () => !!navigator.connection?.saveData || (store.get('lowData', false) && !onWifi());
function warmGoesHours(ENT) {
  const ks = Object.keys(ENT).sort().slice(-24), tag = ks[ks.length - 1] || '';
  if (!tag || goesWarmed === tag || !onWifi() || lowData()) return; goesWarmed = tag;
  setTimeout(() => poolMap(ks.reverse(), 3, (k) => preGrid(ENT[k], SST_C).catch(() => null)), 2500);
}
// which saved Copernicus copy backs this product (null: none)
function cmSavedKey(prod) {
  const p = PRODUCTS[prod]; if (!p || (p.zlev && S.zlev)) return null;
  if (p.cm === 'zsd') return 'zsd/cm';
  if (p.family === 'chl' && curSrc('chl').cm === 'chl_l4') return 'chl/cm_l4';
  if (p.family === 'chl' && curSrc('chl').cm === 'chl_l3') return 'chl/cm_l3';   // v161: the daily pass is copied too
  return null;
}
// Copernicus served some tiles blank or not at all: fill those holes from our saved copy of the same layer
async function cmFillHoles(prod, g) {
  const k = !S.date && cmSavedKey(prod); if (!k) return g;
  await preReady; if (!PRE) return g;
  const c = map.getCenter(), z = preZoneAt(c); const e = z && preEntry(`${z}/${k}/latest`); if (!e?.file) return g;
  const sv = await preGrid(e, k === 'zsd/cm' ? PRODUCTS[prod].conv : CHL).catch(() => null); if (!sv) return g;
  let n = 0; const v = g.v;
  for (let j = 0; j < g.ny; j++) { const la = g.lat0 + j * g.dlat; for (let i = 0; i < g.nx; i++) { const q = j * g.nx + i; if (v[q] === v[q]) continue; const x = sample(sv, la, g.lon0 + i * g.dlon); if (x === x) { v[q] = x; n++; } } }
  if (n) g.filled = n;
  return g;
}
// one saved box's hourly GOES: the prefetch's ready-made fill, or the newest clear pixel across its saved hours
async function preGoesZone(zone, main = true) {
    const ENT = {}; for (const k of Object.keys(PRE.items)) if (k.startsWith(`${zone}/goes/`) && !PRE.items[k].none) ENT[k] = PRE.items[k];
    // "now": the prefetch's ready-made fill (one file) instead of 24 hour files (1-2 MB and 24 decodes: 5+ s on a phone)
    const fill = !S.hour && preEntry(`${zone}/goesfill/latest`), newest = Object.keys(ENT).sort().pop()?.split('/')[2];
    if (fill?.file && fill.hours?.[fill.hours.length - 1] === newest) {
      const g = await preGrid(fill, SST_C);
      if (main) { S.latestHour = newest; warmGoesHours(ENT); }
      return { ...g, times: fill.hours, clearPct: fill.clearPct, anyPct: fill.anyPct, win: { ...PRE_BOX[zone], pre: true, stride: 1 } };
    }
    // newest-clear-pixel fill across the prefetched hours, same as live
    // older than the live copy (~3 days): fill from the permanent daily archive
    const live0 = Object.keys(ENT).sort()[0]?.split('/')[2];
    if (S.hour && (!live0 || S.hour < hourAdd(live0, 24))) Object.assign(ENT, await archEntries(zone, S.hour), ENT);
    const hours = Object.keys(ENT).sort();
    const upto = S.hour ? hours.filter((k) => k.split('/')[2] <= S.hour) : hours;
    const pick = upto.slice(-24); if (!pick.length) return null;
    const got = await Promise.allSettled(pick.map((k) => preGrid(ENT[k], SST_C)));
    const okk = pick.filter((k, i) => got[i].status === 'fulfilled'), grids = got.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    if (!grids.length) return null; pick.splice(0, pick.length, ...okk);
    const last = grids[grids.length - 1], v = last.v.slice();
    for (let k = grids.length - 2; k >= 0; k--) { const sl = grids[k].v; for (let i = 0; i < v.length; i++) if (v[i] !== v[i]) v[i] = sl[i]; }
    let fresh = 0, any = 0; for (let i = 0; i < v.length; i++) { if (last.v[i] === last.v[i]) fresh++; if (v[i] === v[i]) any++; }
    if (!S.hour && main) S.latestHour = pick[pick.length - 1].split('/')[2];
    return { ...last, v, times: pick.map((k) => k.split('/')[2]), clearPct: Math.round(100 * fresh / v.length), anyPct: Math.round(100 * any / v.length), win: { ...PRE_BOX[zone], pre: true, stride: 1 } };
}
async function preForView(prod, force) {
  // Hourly GOES (and the composites built on it) only exist as Breakline's saved copy now: NOAA dropped the hourly
  // feed from ERDDAP in Nov 2026, and the prefetch builds it from the satellite's own files. So use it at any zoom.
  const savedOnly = prod === 'goes' || (PRODUCTS[prod].family && (curSrc(PRODUCTS[prod].family).comp || curSrc(PRODUCTS[prod].family).own));
  if (!force && !savedOnly && map.getZoom() > 8) return null;
  await preReady; if (!PRE) return null;
  const b = map.getBounds(), zone = force || savedOnly ? preZone({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }) || preZoneAt(map.getCenter()) : preZone({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }); if (!zone) return null;
  const p = PRODUCTS[prod];
  if (p.zlev && S.zlev) return null;              // saved copies are surface only
  if (PRE_LATEST[prod]) {
    if (!force) return null;                     // live is sharper (Copernicus 8-14 km); the saved copy is the backup
    const e = preEntry(`${zone}/${PRE_LATEST[prod]}/latest`); if (!e?.file || (S.date && e.time.slice(0, 10) !== S.date)) return null;
    return { ...(await preGrid(e, p.conv)), win: { ...PRE_BOX[zone], pre: true, stride: 1 } };
  }
  if (prod === 'goes') {
    // v187: the hourly copies are saved per box, and a view straddling two boxes used only one (off Guatemala the Central
    // America box starts at 91.5 W, so everything west of it was blank although the Chiapas box has it): stitch every box
    // the view touches, the main one first
    const b2 = { s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() };
    const extra = Object.entries(PRE?.zones || PRE_BOX).filter(([k, x]) => k !== zone && !NO_HOURLY.has(k) && x.s < b2.n && x.n > b2.s && x.w < b2.e && x.e > b2.w)
      .map(([k, x]) => [k, (Math.min(x.n, b2.n) - Math.max(x.s, b2.s)) * (Math.min(x.e, b2.e) - Math.max(x.w, b2.w))])
      .sort((a, c) => c[1] - a[1]).slice(0, 3).map(([k]) => k);
    const [main, ...more] = await Promise.all([zone, ...extra].map((z, i) => preGoesZone(z, !i).catch(() => null)));
    const others = more.filter(Boolean);
    if (!main || !others.length) return main || others[0] || null;
    const all = [main, ...others], d = Math.abs(main.dlat), lo1 = (g) => g.lon0 + (g.nx - 1) * g.dlon, la1 = (g) => g.lat0 + (g.ny - 1) * g.dlat;
    const pad = 1, s0 = Math.max(b2.s - pad, Math.min(...all.map((g) => Math.min(g.lat0, la1(g))))), n0 = Math.min(b2.n + pad, Math.max(...all.map((g) => Math.max(g.lat0, la1(g)))));
    const w0 = Math.max(b2.w - pad, Math.min(...all.map((g) => Math.min(g.lon0, lo1(g))))), e0 = Math.min(b2.e + pad, Math.max(...all.map((g) => Math.max(g.lon0, lo1(g)))));
    const nx = Math.max(2, Math.round((e0 - w0) / d) + 1), ny = Math.max(2, Math.round((n0 - s0) / d) + 1), v = new Float32Array(nx * ny);
    for (let jj = 0; jj < ny; jj++) for (let ii = 0; ii < nx; ii++) {
      const la = s0 + jj * d, lo = w0 + ii * d; let x = NaN;
      for (const g of all) { x = sample(g, la, lo); if (x === x) break; }
      v[jj * nx + ii] = x;
    }
    return { ...main, nx, ny, v, lat0: s0, lon0: w0, dlat: d, dlon: d, win: { s: s0, n: n0, w: w0, e: e0, pre: true, stride: 1 } };
  }
  // Breakline's own copy of Copernicus clarity / gap-free color (prefetch.py run_cmems): the backup when Copernicus fails
  const cmK = !S.date && cmSavedKey(prod);
  if (cmK) {
    if (!force) return null;
    const e = preEntry(`${zone}/${cmK}/latest`);
    if (e?.file) return { ...(await preGrid(e, cmK === 'zsd/cm' ? p.conv : CHL)), win: { ...PRE_BOX[zone], pre: true, stride: 1 }, src: p.family ? S.src[p.family] : 'cmems', via: 'Breakline copy of Copernicus' };
    if (cmK !== 'chl/cm_l4') return null;      // no copy yet: only gap-free color has NOAA's gap-filled copy behind it
  }
  if (!p.family) return null;
  const key = S.src[p.family], s = curSrc(p.family);
  if (s.comp) { if (S.date) return null; const g = await loadComposite(p.family, s.comp, null, zone); return g && { ...g, win: { ...PRE_BOX[zone], pre: true, stride: 1 }, src: key }; }
  if (s.cm && !force) return null;
  const k2 = s.cm ? 'dineof' : key;               // a Copernicus pick that failed: NOAA's gap-filled copy instead
  const id = S.date ? `${zone}/${p.family}/${k2}/${S.date}` : (k2 === 'dineof' ? `${zone}/chl/dineof/latest` : preLatest(zone, p.family, k2));
  const e = id && preEntry(id); if (!e || e.none) return null;
  // a far jump on Copernicus: never flash NOAA's month-old gap-filled copy under Copernicus's name (DINEOF stalled Nov 5)
  // v168 (UAT: Hawaii and SoCal chlorophyll stuck at Nov 5): never stand NOAA's stopped DINEOF feed in for a Copernicus
  // pick at all once it's over 10 days old; the live Copernicus read (or a clear "not saved here" note) beats month-old water
  if (s.cm && e.time && Date.now() - Date.parse(e.time) > (force === 'quick' ? 7 : 10) * 864e5) return null;
  const g = await preGrid(e, p.family === 'chl' ? CHL : SST_C);
  return { ...g, win: { ...PRE_BOX[zone], pre: true, stride: 1 }, src: key };
}

// the newest day any saved chart has of a cloud-free daily source ('9' = unknown: ask as before)
const thumbNewest = (it) => Object.entries(PRE?.items || {}).filter(([k, e]) => e.file && e.time && k.includes(`/${it.fam}/${it.key}/`)).map(([, e]) => e.time.slice(0, 10)).sort().pop() || '9';
async function loadThumb(it, vkey) {
  if (it.stale) { it.el.querySelector('em').textContent = 'not updating right now'; it.el.classList.add('none'); it.el.disabled = true; return; }
  const fam = PK.fam, view = PK.view, conv = fam === 'chl' ? CHL : SST_C, key = `${it.fam}|${it.key}|${it.day || it.t}|${vkey}`;
  try {
    await preReady;
    const zone = preZone(view) || (it.fam === 'goes' ? preZoneAt(L.latLng((view.s + view.n) / 2, (view.w + view.e) / 2)) : null), pid = zone && (it.fam === 'goes' ? `${zone}/goes/${it.t}` : `${zone}/${it.fam}/${it.key}/${it.key === 'dineof' ? 'latest' : it.day}`);
    const pe = pid && preEntry(pid);
    if (THUMBS.has(key)) it.g = THUMBS.get(key);
    else if (pe && pe.none) { it.el.querySelector('em').textContent = pe.cloud ? 'all cloud' : it.s.gap ? 'not out yet' : 'no pass that day'; it.el.classList.add('none'); return; }
    else if (pe && it.fam === 'goes' && lowData()) { it.el.querySelector('em').textContent = 'Low data: tap to load'; return; }   // v168
    else if (pe) it.g = await preGrid(pe, conv);
    else if (it.s.own) { it.el.querySelector('em').textContent = zone ? 'not saved yet' : 'outside the saved areas'; it.el.classList.add('none'); return; }
    else if (it.fam === 'goes') { it.el.querySelector('em').textContent = zone && NO_HOURLY.has(zone) ? 'no hourly satellite here' : zone ? 'not saved yet' : 'outside the hourly areas'; it.el.classList.add('none'); return; }
    else if (it.s.comp) {
      const span = Math.max(view.n - view.s, view.e - view.w);
      it.g = (zone && !S.date && await loadComposite(fam, it.s.comp, null, zone)) || await loadComposite(fam, it.s.comp, { ...view, stride: Math.max(1, Math.ceil(span / it.s.res / 70)) }, null);
    }
    else if (it.s.gap && it.s.id && it.day > thumbNewest(it)) { it.el.querySelector('em').textContent = 'not out yet'; it.el.classList.add('none'); return; }   // v215: don't ask NOAA for it
    else if (it.s.cm) { const g = await loadCmems(CM[it.s.cm], view, it.day, 64); it.g = { ...g, v: g.v.map((x) => (x === x ? conv(x) : x)) }; }
    else {
      const span = Math.max(view.n - view.s, view.e - view.w), stride = Math.max(1, Math.ceil(span / it.s.res / 70));
      it.g = toGrid(parseAsc(await getText(srcUrl(it.s, { ...view, stride }, it.t))), it.s.v, conv);
      // ERDDAP snaps to the nearest date; if that isn't the day asked for, there was no pass that day
      if (it.day && it.g.date && it.g.date !== it.day) { it.g = null; it.el.querySelector('em').textContent = 'no pass that day'; it.el.classList.add('none'); return; }
    }
    THUMBS.set(key, it.g);
    drawThumbs(it);
  } catch (e) { it.el.querySelector('em').textContent = /not published|404/.test(e.message) ? 'not available' : e.message.replace(/ \(coastwatch\.noaa\.gov\)/, ''); it.el.classList.add('none'); }
}
// Draw one new thumbnail; redraw them all only when the shared color range has to widen
function drawThumbs(only) {
  const fam = PK.fam === 'goes' ? 'sst' : PK.fam, p = PRODUCTS[fam];
  if (only) {
    const v = Array.from(only.g.v).filter((x) => x === x).sort((a, b) => a - b);
    if (!v.length) { only.el.querySelector('em').textContent = 'all cloud'; only.el.classList.add('cloudy'); return; }
    const r = [v[Math.floor(v.length * 0.02)], v[Math.floor(v.length * 0.98)]];
    if (p.log) r[0] = Math.max(0.02, r[0]);
    const R = PK.rng;
    if (!R) { PK.rng = r; return drawThumbsAll([only]); }
    const span = p.log ? Math.log10(R[1] / R[0]) : R[1] - R[0];
    const grow = p.log ? Math.max(Math.log10(R[0] / r[0]), Math.log10(r[1] / R[1])) : Math.max(R[0] - r[0], r[1] - R[1]);
    if (grow > span * 0.15) { PK.rng = [Math.min(R[0], r[0]), Math.max(R[1], r[1])]; return drawThumbsAll(PK.items.filter((x) => x.g)); }
    return drawThumbsAll([only]);
  }
  drawThumbsAll(PK.items.filter((x) => x.g));
}
function drawThumbsAll(list) {
  const fam = PK.fam === 'goes' ? 'sst' : PK.fam, p = PRODUCTS[fam], lt = LUTS[fam], rng = PK.rng;
  if (!rng) return;
  const V = PK.view, y0 = merc(V.s), y1 = merc(V.n);
  for (const it of list) {
    if (!it.g) continue;
    const cv = it.el.querySelector('canvas'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height, img = ctx.createImageData(W, H);
    let water = 0, clear = 0;
    for (let py = 0; py < H; py++) {
      const lat = imerc(y1 - (py + 0.5) / H * (y1 - y0));
      for (let px = 0; px < W; px++) {
        const lon = V.w + (px + 0.5) / W * (V.e - V.w), o = (py * W + px) * 4, z = sample(S.data.bathy, lat, lon);
        if (z === z && z >= 0) { img.data.set([43, 47, 51, 255], o); continue; }
        water++;
        const v = sample(it.g, lat, lon);
        if (v !== v) { img.data.set([20, 30, 44, 255], o); continue; }
        clear++;
        const i = Math.round(clamp(tOf(p, v, rng), 0, 1) * 255) * 3; img.data.set([lt[i], lt[i + 1], lt[i + 2], 255], o);
      }
    }
    ctx.putImageData(img, 0, 0);
    const pct = water ? Math.round(100 * clear / water) : 0;
    it.el.querySelector('em').textContent = it.key === 'dineof' ? `base ${nice(it.g.date)} + newer clear passes on load` : it.g.comp ? `${it.g.looks} looks · ${pct}% covered` : `${pct}% clear`;
    it.el.classList.toggle('cloudy', pct < 25);
  }
  $('pkScale').textContent = `Same color scale on every thumbnail: ${fmtTick(p, rng[0])} to ${fmtTick(p, rng[1])} ${p.unit}`;
}
function choosePicked(it) {
  if (it.el.classList.contains('none')) return;
  $('picker').hidden = true; PK.token++;
  if (it.fam === 'goes') { S.prod = 'goes'; S.hour = it.t; }
  else { S.prod = it.fam; S.src[it.fam] = it.key; store.set('src2', S.src); S.date = it.key === 'dineof' || it.latest ? null : it.day; }
  store.set('prod', S.prod); S.auto = true; setWeedOnly(false);
  markActiveProd();
  document.querySelector('.prod.active')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });   // phone: keep the chosen chart's chip in view
  invalidateTimeData(); refresh();
}
$('dPick').onclick = () => {
  if (!$('picker').hidden) { $('picker').hidden = true; PK.token++; return; }
  openPicker(['chl'].includes(S.prod) ? 'chl' : S.prod === 'goes' ? 'goes' : 'sst');
};
$('pkClose').onclick = () => { $('picker').hidden = true; PK.token++; };
document.querySelectorAll('#pkTabs button').forEach((b) => { b.onclick = () => openPicker(b.dataset.fam); });

// Hot-spot panel controls
// Species list follows the ocean on screen; each ocean remembers its own last pick
const spSel = $('species');
let spOcean = null, spKey = null;
// The ocean follows your home port (a Pacific port only gets Pacific fish); no port set -> what's on screen
function fishOcean() {
  const hp2 = PORTS.find((x) => x[0] === S.home);
  if (hp2) return oceanAt(hp2[1], hp2[2]);
  const c = map.getCenter(); return oceanAt(c.lat, c.lng);
}
function fillSpecies() {
  const ocean = fishOcean(), hp3 = PORTS.find((x) => x[0] === S.home), c0 = map.getCenter();
  const la = hp3 ? hp3[1] : c0.lat, lo = hp3 ? hp3[2] : c0.lng, list = speciesFor(ocean, la, lo), key = ocean + list.map(([k]) => k).join();
  if (key === spKey) return false;
  spOcean = ocean; spKey = key; spSel.innerHTML = '';
  const grp = (v) => (v.inshore ? 'in' : v.bottom ? 'bot' : 'off');
  for (const [lbl, ins] of [[ocean === 'pac' ? 'Offshore · Pacific' : 'Offshore', 'off'], ['Bottom', 'bot'], ['Inshore', 'in']]) {
    const og = document.createElement('optgroup'); og.label = lbl;
    for (const [k, v] of list) { if (grp(v) !== ins) continue; const o = document.createElement('option'); o.value = k; o.textContent = v.label; og.appendChild(o); }
    if (og.children.length) spSel.appendChild(og);
  }
  {
    const og = document.createElement('optgroup'); og.label = 'Best overall';
    for (const k of ['top', 'bot']) if (list.some(([x, v]) => !v.inshore && onBottom(x) === (k === 'bot'))) { const o = document.createElement('option'); o.value = `mix:${k}`; o.textContent = MIX_LBL[k]; og.appendChild(o); }
    if (og.children.length) spSel.prepend(og);
  }
  const keep = store.get(`species_${ocean}`, ocean === 'pac' ? 'dorado' : S.species);
  S.species = SPECIES[keep] && list.some(([k]) => k === keep) ? keep : list[0][0];
  if (S.mix && ![...spSel.options].some((o) => o.value === `mix:${S.mix}`)) S.mix = null;
  if (S.mix) offshoreBase();
  spSel.value = S.mix ? `mix:${S.mix}` : S.species; syncAnaSpecies();
  return true;
}
// an inshore fish underneath would turn off Max run and Depth while "any fish" is picked
function offshoreBase() { if (!SPECIES[S.species]?.inshore) return; const o = [...spSel.options].find((x) => SPECIES[x.value] && !SPECIES[x.value].inshore); if (o) S.species = o.value; }
function syncAnaSpecies() { const a = document.getElementById('anaSpecies'); if (!a) return; a.innerHTML = spSel.innerHTML; a.querySelectorAll('option[value^="mix:"]').forEach((o) => (o.parentElement.tagName === 'OPTGROUP' ? o.parentElement : o).remove()); a.value = S.species; }
fillSpecies();
map.on('moveend', () => { if (fillSpecies() && (S.prod === 'fish' || S.prod === 'ana')) { buildFish(); if (S.prod === 'ana') { buildAnalysis(); renderAnalysis(); } autoRange(true); renderRaster(); drawLegend(); chart.draw(); } });
spSel.onchange = () => {
  S.mix = spSel.value.startsWith('mix:') ? spSel.value.slice(4) : null; store.set('mix', S.mix);
  if (S.mix) offshoreBase(); else { S.species = spSel.value; store.set('species', S.species); store.set(`species_${spOcean}`, S.species); }
  syncAnaSpecies(); queueHiDem();
  depBoxes();   // v311: each fish has its own depth limit
  buildFish(); if (S.prod === 'ana') { buildAnalysis(); renderAnalysis(); } autoRange(true); renderRaster(); drawLegend(); chart.draw();
  if ((S.prod === 'fish' || S.prod === 'ana') && fxNeeded().length) { status(`Updating picks for ${(SPECIES[S.species] || {}).label || 'this species'}…`); refresh(); }
};
syncAnaSpecies();
$('anaSpecies').onchange = () => { spSel.value = $('anaSpecies').value; spSel.onchange(); };
document.querySelectorAll('#anaSeg button').forEach((b) => {
  b.onclick = () => {
    S.anaView = b.dataset.v;
    document.querySelectorAll('#anaSeg button').forEach((x) => x.classList.toggle('on', x === b));
    $('anaBody').hidden = S.anaView !== 'now'; $('anaTom').hidden = S.anaView !== 'tom';
    chart.draw();
  };
});
$('maxRun').value = S.maxRun; $('maxRunVal').textContent = `${S.maxRun} nm`;
$('maxRun').oninput = () => { S.maxRun = +$('maxRun').value; $('maxRunVal').textContent = `${S.maxRun} nm`; store.set('maxRun', S.maxRun); };
$('maxRun').onchange = () => { buildFish(); chart.draw(); };
const depBoxes = () => { $('depMin').value = fmBox(S.fishDepth[0]); $('depMax').value = fmBox(S.fishDepth[1]); $('depMin').placeholder = `min ${fmIn()[1]}`; document.querySelectorAll('.depU').forEach((e) => { e.textContent = fmIn()[1]; }); };
depBoxes();
const depChange = () => {
  const v = (x) => (x.value === '' ? null : fmUnbox(Math.max(0, +x.value)));
  S.fishDepth = [v($('depMin')), v($('depMax'))]; store.set('fishDepthBy', DEPBY); buildFish(); chart.draw();
};
$('depMin').onchange = depChange; $('depMax').onchange = depChange;
function stepTime(dir) {
  const p = PRODUCTS[S.prod], g = S.data[S.prod];
  // forecast steps: 6 hours at a time from "now" (no data reload needed for the base chart)
  if (S.prod === 'wx') { S.wxH = clamp(S.wxH + 3 * dir, 0, 165); buildWx(); autoRange(); renderRaster(); drawLegend(); chart.draw(); updateDate(); return; }
  if (radarOnlyFc() && (S.rfH > 0 || dir > 0)) { S.rfH = clamp(S.rfH + dir, 0, 18); updateDate(); return; }
  if (FC_MAX[S.prod] && !S.date && !S.hour && (S.fc > 0 || dir > 0)) {
    S.fc = clamp(S.fc + 6 * dir, 0, FC_MAX[S.prod]); refresh(); return;
  }
  if (p.hourly) {
    const cur = S.hour || g?.times?.[g.times.length - 1] || S.latestHour; if (!cur) return;
    const next = hourAdd(cur, dir), old = goesHours()[0];
    if (dir < 0 && next < `${ARCH_START}T00:00:00Z`) { status(`Hourly temps are saved from ${ARCH_START} on. Switch to daily Temp to go further back.`, true); return; }
    S.hour = S.latestHour && next >= S.latestHour ? null : next;
  } else {
    // showing an older day than the one asked for (not posted yet): step back from what's on screen
    const cur = (dir < 0 && g?.asked && g.date) || S.date || g?.date || isoDate(new Date()); if (!cur) return;
    const next = addDays(cur, dir), today = isoDate(new Date());
    if (p.future) { if (next > addDays(today, p.future)) return; S.date = next === today ? null : next; }
    else { const nw = S.newest?.[S.prod]; S.date = next >= today || (dir > 0 && nw && next >= nw) ? null : next; }
  }
  invalidateTimeData(); refresh();
}
$('dPrev').onclick = () => stepTime(-1);
// Tap the date to open a calendar and jump to any day (back to 2002 for temps; 1993-1997 for the Copernicus archives)
const dp = $('datePick'); dp.max = isoDate(new Date()); dp.min = '2002-06-01';
$('dLabel').onclick = () => {
  if (S.prod === 'bottom' || S.prod === 'wx') return;
  dp.value = S.date || isoDate(new Date());
  try { dp.showPicker(); } catch (e) { dp.focus(); dp.click(); }
};
dp.onchange = () => {
  const d = dp.value; if (!d) return;
  S.fc = 0;
  if (PRODUCTS[S.prod].hourly) {      // hourly GOES only keeps ~5 days: older dates switch to the daily map
    const old = goesHours()[0];
    if (d < ARCH_START) { S.prod = 'sst'; store.set('prod', 'sst'); markActiveProd(); S.hour = null; S.date = d; }
    else { S.hour = `${d}T12:00:00Z`; }
  } else S.date = d >= isoDate(new Date()) ? null : d;
  invalidateTimeData(); refresh();
};
$('dNext').onclick = () => stepTime(1);
$('dLatest').onclick = () => { if (S.rfH) { S.rfH = 0; updateDate(); return; } if (S.fc) { S.fc = 0; refresh(); return; } S.date = null; S.hour = null; invalidateTimeData(); refresh(); };

// Currents source and depth level pickers
document.querySelectorAll('#curMode button').forEach((b) => {
  b.classList.toggle('on', b.dataset.m === S.curSrc);
  b.onclick = () => {
    S.curSrc = b.dataset.m; store.set('curSrc', S.curSrc);
    document.querySelectorAll('#curMode button').forEach((x) => x.classList.toggle('on', x === b));
    delete S.data.curb; delete S.data.cur; refresh();
  };
});
$('zLevel').innerHTML = ZLEV.map((z, i) => `<option value="${i}">${z.l}</option>`).join('');
$('zLevel').value = S.zlev;
$('zLevel').onchange = () => { S.zlev = +$('zLevel').value; store.set('zlev', S.zlev); for (const k of Object.keys(PRODUCTS)) if (PRODUCTS[k].zlev) delete S.data[k]; S.auto = true; refresh(); };
document.querySelectorAll('#wxMode button').forEach((b) => {
  b.classList.toggle('on', b.dataset.m === S.wxMode);
  b.onclick = () => {
    S.wxMode = b.dataset.m; store.set('wxMode', S.wxMode); S.auto = true;
    document.querySelectorAll('#wxMode button').forEach((x) => x.classList.toggle('on', x === b));
    buildWx(); autoRange(true); renderRaster(); drawLegend(); chart.draw();
  };
});
let fishTimesFor = '';
function showFishTimes() {
  const hp3 = PORTS.find((x) => x[0] === S.home), el = $('fishTimes'); if (!el) return;
  if (!hp3) { el.innerHTML = ''; return; }
  if (fishTimesFor === S.home && el.innerHTML) return;
  fishTimesFor = S.home; $('fishTimesHdr').textContent = `Best times · ${S.home}`;
  mountBestTimes(el, hp3[1], hp3[2]);
}
function setFishCollapsed(c) {
  S.fishCollapsed = c; $('fishPanel').hidden = c || S.prod !== 'fish'; PN_HOOK.paint?.(); if (!c) rankFish();
  document.querySelector('.prod[data-prod=fish]')?.classList.toggle('collapsed', c);
}
$('fishClose').onclick = () => setFishCollapsed(true);
$('rankBtn').onclick = () => openRank(!RANK.on);
function setAnaCollapsed(c) {
  S.anaCollapsed = c; $('anaPanel').hidden = c || S.prod !== 'ana';
  document.querySelector('.prod[data-prod=ana]')?.classList.toggle('collapsed', c);
}
$('anaClose').onclick = () => setAnaCollapsed(true);
$('anaCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($(S.anaView === 'tom' ? 'anaTom' : 'anaBody').innerText); $('anaCopy').textContent = 'Copied'; setTimeout(() => { $('anaCopy').textContent = 'Copy write-up'; }, 1500); }
  catch (e) { status('The browser blocked copying.', true); }
};
// Weedlines view (Tyler 2026-12-04): the temp chart, faded, with only the weed on it (satellite sargassum + likely weedlines),
// depth lines and ports. Your own overlay choices are put back when you leave it.
const WEED_OV = { weed: true, depth: true, ports: true, places: true };
S.weedOnly = S.prod === 'sst' && store.get('weedOnly', false);
if (S.weedOnly) { S.ovKeep = store.get('ovKeep', null) || { ...S.ov }; S.ov = { ...WEED_OV }; document.body.classList.add('weedonly'); }
function markActiveProd() {
  if (S.prod !== 'cur') $('curMode').hidden = true;        // it stayed up on Bottom, which loads another way
  document.querySelectorAll('.prod').forEach((x) => x.classList.toggle('active', S.weedOnly ? x.dataset.prod === 'weed' : x.dataset.prod === S.prod));
  paintBreaksBtn();
  if (!$('keyPanel').hidden) openKey();                       // the key follows the chart you switch to
}
// the home port if it's on screen, else the middle of the view
const weedAim = () => { const h = PORTS.find((x) => x[0] === S.home); return h && map.getBounds().contains([h[1], h[2]]) ? [h[1], h[2]] : map.getCenter(); };
function setWeedOnly(on) {
  if (on === !!S.weedOnly) return;
  S.weedOnly = on; store.set('weedOnly', on); document.body.classList.toggle('weedonly', on);
  if (on) { S.ovKeep = { ...S.ov }; store.set('ovKeep', S.ovKeep); S.ov = { ...WEED_OV }; }
  else { S.ov = { ...S.ov, ...(S.ovKeep || store.get('ovKeep', {})) }; S.ovKeep = null; store.set('ov', S.ov); }
  document.querySelectorAll('#layers [data-ov]').forEach((cb) => { cb.checked = !!S.ov[cb.dataset.ov]; });
}
document.querySelectorAll('.prod').forEach((b) => {
  const mine = () => (S.weedOnly ? b.dataset.prod === 'weed' : b.dataset.prod === S.prod);
  b.classList.toggle('active', mine());
  if (mine()) setTimeout(() => b.scrollIntoView({ inline: 'center', block: 'nearest' }), 300);
  b.onclick = () => {
    if (b.dataset.prod === 'weed') {
      if (S.weedOnly) return;
      setWeedOnly(true); if (map.getZoom() < WEED_MINZ && weedWin()) map.setView(weedAim(), Math.ceil(WEED_MINZ), { animate: false });   // v222: weed only draws from here in, so don't open on a blank chart
      S.prod = 'sst'; store.set('prod', 'sst'); S.auto = true; if (S.fc) S.fc = 0;
      markActiveProd(); if (reliefLayer) { map.removeLayer(reliefLayer); reliefLayer = null; }
      status('Weedlines: dots = weed the satellite saw: yellow the newest day, orange the day before, red the day before that, gray earlier this week (tap one for the date), dashed lines = temp breaks the current is pushing together. The temp chart is faded behind them.');
      refresh(); return;
    }
    setWeedOnly(false);
    // a page newer than this script (a saved copy served when the network blinked): reload once to get the matching code
    if (!PRODUCTS[b.dataset.prod]) { if (!sessionStorage.getItem('bl-reloaded')) { sessionStorage.setItem('bl-reloaded', '1'); location.reload(); } return; }
    // tapping Where to fish again just tucks the list away; the numbered spots stay on the chart
    if (b.dataset.prod === 'fish' && S.prod === 'fish' && PN_HOOK.back?.()) return;   // the stepper was closed: bring it back first
    if (b.dataset.prod === 'fish' && S.prod === 'fish') { setFishCollapsed(!S.fishCollapsed); return; }
    // v205: on a phone the list covered the very spots it was listing. The stepper shows first; List & filters opens this
    if (b.dataset.prod === 'fish') { S.fishCollapsed = innerWidth <= 1024; PN_HOOK.fresh?.(); PN_HOOK.setup?.(); }
    if (b.dataset.prod === 'ana' && S.prod === 'ana') { setAnaCollapsed(!S.anaCollapsed); return; }
    if (b.dataset.prod === 'ana') S.anaCollapsed = false;
    S.prod = b.dataset.prod; store.set('prod', S.prod); S.auto = true; PN_HOOK.paint?.();
    if (S.fc && !FC_MAX[S.prod]) S.fc = 0; else if (S.fc) S.fc = Math.min(S.fc, FC_MAX[S.prod]);
    markActiveProd();
    if (reliefLayer) { map.removeLayer(reliefLayer); reliefLayer = null; }
    refresh();
  };
});

function togglePanel(id, btn) {
  const el = $(id), open = el.hidden;
  ['layers', 'wpts', 'fwPanel', 'settings'].forEach((x) => { $(x).hidden = true; });
  ['btnLayers', 'btnWpts', 'btnFind', 'btnSettings'].forEach((x) => $(x).classList.remove('open'));
  el.hidden = !open; btn.classList.toggle('open', open);
}
$('btnLayers').onclick = () => togglePanel('layers', $('btnLayers'));
// v149: one menu at a time where they'd overlap: every panel on a phone, the left-hand menus on a computer
{
  const ps = [...document.querySelectorAll('.panel'), $('picker')], BTN = { layers: 'btnLayers', wpts: 'btnWpts', settings: 'btnSettings', fwPanel: 'btnFind' };
  const shut = (x) => { if (x.id === 'fishPanel') setFishCollapsed(true); else if (x.id === 'anaPanel') setAnaCollapsed(true); else x.hidden = true; if (BTN[x.id]) $(BTN[x.id]).classList.remove('open'); };
  const mo = new MutationObserver((ms) => {
    for (const m of ms) {
      const el = m.target; if (el.hidden) continue;
      const phone = innerWidth <= 640, side = (x) => x.classList.contains('side') || x.id === 'anaPanel';
      // v151: the Charts picker (not a .panel) opened on top of Spots; it now takes turns with every panel
      const pk = (x) => x.id === 'picker';
      ps.forEach((x) => { if (x !== el && !x.hidden && (phone || pk(x) || pk(el) || (!side(x) && !side(el)))) shut(x); });
    }
  });
  ps.forEach((x) => mo.observe(x, { attributes: true, attributeFilter: ['hidden'] }));
}
// Pinned top-right X on Layers / Spots / Settings
const PANEL_BTN = { layers: 'btnLayers', wpts: 'btnWpts', settings: 'btnSettings' };
document.querySelectorAll('.pinx [data-close]').forEach((b) => b.addEventListener('click', () => {
  const id = b.dataset.close; $(id).hidden = true; $(PANEL_BTN[id]).classList.remove('open');
}));
$('btnWpts').onclick = () => togglePanel('wpts', $('btnWpts'));
$('btnSettings').onclick = () => { $('fbEmailIn').hidden = !!ACCT.user; try { notifyUi('st'); } catch {} togglePanel('settings', $('btnSettings')); };
// Feedback (Settings): feature ideas and bug reports go to api/feedback.js, which saves them and emails info@
$('fbSendBtn').onclick = async () => {
  const note = $('fbNote'), msg = $('fbText').value.trim(), email = $('fbEmailIn').value.trim();
  note.classList.add('err');
  if (msg.length < 3) { note.textContent = 'Tell us a little more.'; $('fbText').focus(); return; }
  if (!ACCT.user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('fbEmailIn').hidden = false; note.textContent = 'Add your email so we can get back to you.'; $('fbEmailIn').focus(); return; }
  note.classList.remove('err'); note.textContent = 'Sending…'; $('fbSendBtn').disabled = true;
  try {
    let token = '';
    try { if (ACCT.sb && ACCT.user) token = (await ACCT.sb.auth.getSession()).data.session?.access_token || ''; } catch (e) { /* send without it */ }
    let where = 'app';
    try { const c = map.getCenter(); where = `app · ${innerWidth}x${innerHeight} · map ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)} z${map.getZoom()}`; } catch (e) { /* map not ready */ }
    const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ kind: $('fbKind').value, message: msg, email, page: where }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Could not send. Email info@breaklinefishing.com instead.');
    $('fbText').value = ''; note.textContent = "Thanks, got it. We'll reply by email.";
  } catch (err) { note.classList.add('err'); note.textContent = err.message; }
  $('fbSendBtn').disabled = false;
};

document.querySelectorAll('[data-ov]').forEach((cb) => {
  cb.checked = !!S.ov[cb.dataset.ov];
  cb.onchange = () => {
    S.ov[cb.dataset.ov] = cb.checked; if (!S.weedOnly) store.set('ov', S.ov);
    if (['cur', 'rings', 'weed'].includes(cb.dataset.ov) && cb.checked) refresh();
    if (['tl', 'pl'].includes(cb.dataset.ov)) { if (cb.checked) lineLoad(); drawLegend(); if (!$('keyPanel').hidden) openKey(); }
    if (cb.dataset.ov === 'relief') renderRelief();
    if (cb.dataset.ov === 'iso' && cb.checked && PRODUCTS[S.prod].sst && S.data[S.prod]) buildSstGeo(S.data[S.prod]);
    if (cb.dataset.ov === 'buoys') drawBuoys();
    if (cb.dataset.ov === 'enc') syncEnc();
    if (cb.dataset.ov === 'drop') queueHiDem();
    chart.draw();
  };
});
// Slider reads "sensitivity": right = more breaks (lower threshold)
const brkMin = 0.1, brkMax = 1.5;
$('brkThr').value = brkMax + brkMin - S.brk; $('brkVal').textContent = `${S.brk.toFixed(2)}°F/nm`;
$('brkThr').oninput = () => {
  S.brk = +(brkMax + brkMin - +$('brkThr').value).toFixed(2); $('brkVal').textContent = `${S.brk.toFixed(2)}°F/nm`;
  store.set('brk2', S.brk); buildBreaks(); chart.draw();
};

const gm = $('gridMode'); gm.value = S.grid;
const showTdRow = () => { $('tdRow').style.display = S.grid === 'td' || S.grid === 'both' ? '' : 'none'; };
showTdRow();
gm.onchange = () => { S.grid = gm.value; store.set('grid', S.grid); showTdRow(); chart.draw(); };
$('depthUnit').value = DEPTH_UNIT;
$('depthUnit').onchange = () => { DEPTH_UNIT = $('depthUnit').value; store.set('depthUnit', DEPTH_UNIT); depBoxes(); fwToUi(); drawLegend(); drawWpts(); if (S.prod === 'fish' || S.prod === 'ana') { buildFish(); if (S.prod === 'ana') { buildAnalysis(); renderAnalysis(); } } map.closePopup(); chart.draw(); if (!$('keyPanel').hidden) openKey(); };
const tp = $('tdPair');
for (const [k, l] of [['7980WZ', '7980 W & Z — Grangeville / Carolina Beach (14xxx / 61xxx): Florida'], ['7980WY', '7980 W & Y — Grangeville / Jupiter (14xxx / 43xxx)'], ['7980YZ', '7980 Y & Z — Jupiter / Carolina Beach (43xxx / 61xxx)'], ['7980WX', '7980 W & X — Grangeville / Raymondville: the Gulf'], ['7980XY', '7980 X & Y — Raymondville / Jupiter'], ['XY', 'X & Y — Nantucket / Carolina Beach (26xxx / 42xxx)'], ['WX', 'W & X — Caribou / Nantucket (13xxx / 26xxx)'],
  ['WY', 'W & Y — Caribou / Carolina Beach (13xxx / 42xxx)'], ['YZ', 'Y & Z — Carolina Beach / Dana (42xxx / 59xxx)'], ['XZ', 'X & Z — Nantucket / Dana']]) {
  const o = document.createElement('option'); o.value = k; o.textContent = l; tp.appendChild(o);
}
tp.value = S.tdPair;
tp.onchange = () => { S.tdPair = tp.value; store.set('tdPair', S.tdPair); chart.draw(); };
$('tdOffA').value = S.tdOff[0] || ''; $('tdOffB').value = S.tdOff[1] || '';
const offChange = () => { S.tdOff = [+$('tdOffA').value || 0, +$('tdOffB').value || 0]; store.set('tdOff', S.tdOff); chart.draw(); };
$('tdOffA').onchange = offChange; $('tdOffB').onchange = offChange;
let tdMarker = null;
$('tdGo').onclick = () => {
  const a = parseFloat($('tdA').value), b = parseFloat($('tdB').value), [sa, sb] = pair();
  if (!(a > 0 && b > 0)) return;
  const [, , ch, mine] = pair(), o = mine ? S.tdOff : [0, 0], c = map.getCenter(), pos = Loran.fromTd(a - (+o[0] || 0), sa, b - (+o[1] || 0), sb, [c.lat, c.lng], ch);
  if (!pos) { status('Those TDs don\'t resolve to a spot near here.', true); return; }
  if (tdMarker) map.removeLayer(tdMarker);
  tdMarker = L.circleMarker(pos, { radius: 8, color: '#ffd23f', weight: 3, fillOpacity: 0 }).addTo(map);
  map.setView(pos, Math.max(map.getZoom(), 9));
  openReading(L.latLng(pos[0], pos[1]), `TD ${a} / ${b}`);
};

// v211 (Tyler): every list of ports reads A to Z. PORTS itself keeps its coast order, which lookups and chart labels rely on.
const PORTS_AZ = PORTS.filter((p, i) => PORTS.findIndex((q) => q[0] === p[0]) === i).sort((a, b) => a[0].localeCompare(b[0], 'en'));
const hp = $('homePort');
PORTS_AZ.forEach(([n]) => { const o = document.createElement('option'); o.value = o.textContent = n; hp.appendChild(o); });
hp.value = S.home;
const homeChanged = () => {
  setTimeout(paintSkip, 0);
  ACCT_HOOK.olHome?.();
  if (S.prod === 'fish') showFishTimes();
  if (fillSpecies() && S.prod === 'fish') { buildFish(); autoRange(true); renderRaster(); drawLegend(); }
  else if (S.prod === 'fish') { buildFish(); }
  if (S.prod === 'ana') { buildFish(); buildAnalysis(); renderAnalysis(); }
  chart.draw();
};
// ---------- Home port: searchable, and one per area (Ocean City when you're on the Mid-Atlantic, Palm Beach in Florida) ----------
const hesc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ht = $('homeTop');
function paintHome() {
  ht.innerHTML = `<svg class="hp-ico" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><circle cx="12" cy="4.5" r="2.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.7V21M7.5 10h9M4.5 14a7.5 7.5 0 0 0 15 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span class="hp-name">${hesc(S.home)}</span><span class="hp-car">&#9662;</span>`;
  ht.setAttribute('aria-label', `Home port: ${S.home}. Tap to change.`);
  if (typeof PN_HOOK !== 'undefined') PN_HOOK.ports?.();
}
paintHome();
// Each area (the Jump-to zones) remembers the home port you last picked inside it
// v165: Settings > Language (i18n.js does the translating; this only fills and saves the picker)
{ const ld = $('lowData'); if (ld) { ld.checked = store.get('lowData', false); ld.onchange = () => store.set('lowData', ld.checked); } }
{ const ul = $('uiLang'); if (ul && window.BL_I18N) { ul.innerHTML = BL_I18N.languages.map(([k, n]) => `<option value="${k}"${k === BL_I18N.lang ? ' selected' : ''}>${n}</option>`).join(''); ul.onchange = () => BL_I18N.set(ul.value); } }
const zoneHome = store.get('zoneHome', {});
// v165: 'fl' and 'se' were split; carry a saved home over to the area it most likely meant
for (const [o, nk] of [['fl', 'sefl'], ['se', 'crc']]) { if (zoneHome[o] && !zoneHome[nk]) zoneHome[nk] = zoneHome[o]; delete zoneHome[o]; }
if (store.get('lastZone', null) === 'fl') store.set('lastZone', 'sefl'); if (store.get('lastZone', null) === 'se') store.set('lastZone', 'crc');
const zoneArea = (k) => { const [[s, w], [n, e]] = ZONES[k].view; return (n - s) * (e - w); };
const inZoneView = (k, la, lo, pad) => { const [[s, w], [n, e]] = ZONES[k].view; return la >= s - pad && la <= n + pad && lo >= w - pad && lo <= e + pad; };
const zonesAt = (la, lo, pad = 0.3) => Object.keys(ZONES).filter((k) => inZoneView(k, la, lo, pad)).sort((a, b) => zoneArea(a) - zoneArea(b));
const zoneName = (k) => ZONES[k].label.split(':')[0];
const portRow = (n) => PORTS.find((x) => x[0] === n);
function rememberHome() {
  const p = portRow(S.home); if (!p) return;
  const k1 = zonesAt(p[1], p[2], 0.25), ks = k1.length ? k1 : zonesAt(p[1], p[2], 1), c = map.getCenter(), here = zonesAt(c.lat, c.lng).filter((k) => ks.includes(k)), last = store.get('lastZone', null);
  // the area on screen if the port is in it, else the area you last jumped to, else the smallest area holding the port
  let k = here[0] || (ks.includes(last) ? last : ks[0]);
  if (!k) k = Object.keys(ZONES).sort((a, b) => {
    const d = (z) => { const [[s, w], [n, e]] = ZONES[z].view; return Math.hypot((s + n) / 2 - p[1], (w + e) / 2 - p[2]); };
    return d(a) - d(b);
  })[0];
  zoneHome[k] = S.home; store.set('zoneHome', zoneHome);
}
// v314 (sweep: Northeast Florida opened on Venice Inlet): a remembered port only counts for an area it is actually in
const zoneHomeOk = (k) => { const p = portRow(zoneHome[k]); return !!p && inZoneView(k, p[1], p[2], 0.25); };
function setHome(name, { remember = true, fly = false } = {}) {
  const p = portRow(name); if (!p) return;
  const changed = name !== S.home;
  S.home = name; hp.value = name; store.set('home', name); paintHome();
  if (remember) rememberHome();
  if (changed) { homeChanged(); try { const zk = zonesAt(p[1], p[2], 0.15)[0] || zonesAt(p[1], p[2], 1)[0]; USE_HOOK.region?.('home', zk, name); } catch (e) { /* logging only */ } }
  const at = [p[1], chartLon(p[2])]; if (fly && !map.getBounds().contains(at)) map.setView(at, Math.max(map.getZoom(), 8));
}
hp.onchange = (e) => setHome(hp.value, { fly: !!e?.isTrusted });   // v236: picked by hand in Settings: the chart goes there (a sync or Ask only sets it)

// ---------- v212: Settings > Fish you go for. Unchecked fish never show up in Where to fish, the suggestions, Ask or the emails ----------
const skipNames = () => [...new Set(S.skip.filter((k) => SPECIES[k]).map((k) => SPECIES[k].label))];
function paintSkip() {
  const p = portRow(S.home), c = map.getCenter(), L0 = speciesFor(fishOcean(), p ? p[1] : c.lat, p ? p[2] : c.lng, true), seen = new Set(), names = skipNames();
  const grp = (v) => (v.inshore ? 2 : v.bottom ? 1 : 0), here = L0.filter(([, v]) => !seen.has(v.label) && seen.add(v.label));
  $('skipSum').textContent = names.length ? `${tx('Left out')}: ${names.map((n) => tx(n)).join(', ')}` : tx('Choose fish');
  $('skipList').innerHTML = ['Offshore', 'Bottom', 'Inshore'].map((t, i) => {
    const l = here.filter(([, v]) => grp(v) === i).sort((a, b) => a[1].label.localeCompare(b[1].label, 'en'));
    return l.length ? `<h4>${tx(t)}</h4>${l.map(([, v]) => `<label><input type="checkbox" data-l="${hesc(v.label)}"${names.includes(v.label) ? '' : ' checked'}><span>${hesc(tx(v.label))}</span></label>`).join('')}` : '';
  }).join('');
}
function setSkip(keys) {
  S.skip = keys; store.set('skipFish', keys);
  const was = S.species; homeChanged(); paintSkip();
  if (S.species === was) return;
  // the fish they were on is the one they took out: the next one on the list is now their fish
  store.set('species', S.species); store.set(`species_${spOcean}`, S.species); queueHiDem();
  if ((S.prod === 'fish' || S.prod === 'ana') && fxNeeded().length) refresh();
}
$('skipList').onchange = (e) => {
  const l = e.target.dataset?.l; if (!l) return;
  const ks = Object.keys(SPECIES).filter((k) => SPECIES[k].label === l);      // the same fish can be listed once per ocean
  if (!e.target.checked && document.querySelectorAll('#skipList input:checked').length < 1) { e.target.checked = true; status('Keep at least one fish.', true); return; }
  const y = $('skipList').scrollTop; setSkip(e.target.checked ? S.skip.filter((k) => !ks.includes(k)) : [...new Set([...S.skip, ...ks])]); $('skipList').scrollTop = y;
  [...$('skipList').querySelectorAll('input')].find((x) => x.dataset.l === l)?.focus({ preventScroll: true });
};
$('fishSkip').onclick = () => { if ($('settings').hidden) $('btnSettings').click(); $('skipBox').open = true; setTimeout(() => $('skipHdr').scrollIntoView({ block: 'start' }), 60); };
setTimeout(paintSkip, 0);      // after the rest of this file has loaded

// The picker: search every port by name or area; with no search, your home ports and the ones near the chart
const hpBox = $('homePick'), hpQ = $('hpSearch'), hpL = $('hpList');
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const zMid = (k, la, lo) => { const [[s, w], [n, e]] = ZONES[k].view; return Math.hypot((s + n) / 2 - la, (w + e) / 2 - lo); };
const portZone = (p) => { const by = (ks) => ks.sort((a, b) => zMid(a, p[1], p[2]) - zMid(b, p[1], p[2]))[0]; const k = by(zonesAt(p[1], p[2], 0.15)) || by(zonesAt(p[1], p[2], 1)); return k ? zoneName(k) : ''; };
function hpRender() {
  const q = fold(hpQ.value.trim()), c = map.getCenter(), dist = (p) => rangeBearing([c.lat, c.lng], [p[1], p[2]])[0];
  const nm = (p) => { const d = dist(p); return d < 1 ? 'mid-chart' : `${Math.round(d).toLocaleString()} nm from mid-chart`; };
  const row = (p, sub) => `<button type="button" class="hp-row${p[0] === S.home ? ' on' : ''}" data-p="${hesc(p[0])}"><b>${hesc(p[0])}</b><small>${sub}</small></button>`;
  if (q) {
    const hits = PORTS_AZ.filter((p) => fold(p[0]).includes(q) || fold(portZone(p)).includes(q))
      .sort((a, b) => fold(b[0]).startsWith(q) - fold(a[0]).startsWith(q) || (fold(a[0]).startsWith(q) ? fold(a[0]).replace(/[^a-z0-9 ]/g, '').length - fold(b[0]).replace(/[^a-z0-9 ]/g, '').length : 0)).slice(0, 60);   // v261: "Venice" puts Venice, LA before Venice Inlet
    hpL.innerHTML = hits.length ? hits.map((p) => row(p, `${hesc(portZone(p))} · ${nm(p)}`)).join('') : '<p class="hint">No port by that name. Try the town, the inlet or the area.</p>';
    return;
  }
  const seen = new Set(), mine = Object.entries(zoneHome).filter(([k, n]) => ZONES[k] && portRow(n) && !seen.has(n) && seen.add(n)).sort((a, b) => a[1].localeCompare(b[1], 'en'));
  const close = new Set(PORTS.slice().sort((a, b) => dist(a) - dist(b)).slice(0, 8)), near = PORTS_AZ.filter((p) => close.has(p));
  hpL.innerHTML = (mine.length ? `<h4>Your home ports</h4>${mine.map(([k, n]) => row(portRow(n), `Home for ${hesc(zoneName(k))}`)).join('')}` : '')
    + `<h4>Near the chart</h4>${near.map((p) => row(p, `${hesc(portZone(p))} · ${nm(p)}`)).join('')}`
    + `<h4>All ports, A to Z</h4>${PORTS_AZ.map((p) => row(p, hesc(portZone(p)))).join('')}`;
}
// v129: today's tides for the home port, right in the home port box
let hpTideTok = 0;
function hpTideFill() {
  const el = $('hpTide'), p = PORTS.find((x) => x[0] === S.home); if (!el) return;
  if (!p) { el.hidden = true; return; }
  const my = ++hpTideTok; el.hidden = false; el.innerHTML = `<b>Tides at ${hesc(S.home)}</b><span class="dim">Loading…</span>`;
  tstaReady.then(() => {
    const st = tideStationFor(p[1], p[2]) || nearestStation(p[1], p[2]);
    if (!st) { if (my === hpTideTok) el.innerHTML = `<b>Tides at ${hesc(S.home)}</b><span class="dim">No NOAA tide station near this port.</span>`; return null; }
    return hiloFor(st.id).then((pts) => {
      if (my !== hpTideTok) return;
      const now = Date.now(), nx = (pts || []).filter((x) => x.t > now).slice(0, 4);
      if (!nx.length) { el.innerHTML = `<b>Tides at ${hesc(S.home)}</b><span class="dim">Tide forecast unavailable right now.</span>`; return; }
      const cur = pts.findIndex((x) => x.t > now), prev = cur > 0 ? pts[cur - 1] : null;
      el.innerHTML = `<b>Tides at ${hesc(S.home)}</b>${prev ? `<span>${prev.k === 'high' ? 'Falling' : 'Rising'} now</span>` : ''}<span>${nx.map((x) => `${x.k === 'high' ? 'High' : 'Low'} ${dayT(x.t)}${hmT(x.t)} (${x.ft.toFixed(1)} ft)`).join(' · ')}</span><small class="dim">NOAA ${hesc(tideName(st.name))}, ${st.d.toFixed(0)} nm away</small>`;
    });
  }).catch(() => { if (my === hpTideTok) el.innerHTML = `<b>Tides at ${hesc(S.home)}</b><span class="dim">Tide forecast unavailable right now.</span>`; });
}
function hpOpen(open) {
  hpBox.hidden = !open; if (!open) return;
  hpTideFill();
  hpQ.value = ''; $('hpAuto').checked = store.get('homeAuto2', false); hpRender();
  if (!matchMedia('(hover: none)').matches) setTimeout(() => hpQ.focus(), 0);
}
ht.onclick = (e) => { e.stopPropagation(); hpOpen(hpBox.hidden); };
$('hpClose').onclick = (e) => { e.stopPropagation(); hpOpen(false); };
$('hpOl').onclick = (e) => { e.stopPropagation(); hpOpen(false); olOpen(true); };
hpQ.oninput = hpRender;
hpQ.onkeydown = (e) => { if (e.key === 'Enter') hpL.querySelector('.hp-row')?.click(); if (e.key === 'Escape') hpOpen(false); };
hpL.onclick = (e) => { const b = e.target.closest('.hp-row'); if (!b) return; hpOpen(false); setHome(b.dataset.p, { fly: true }); };
$('hpAuto').onchange = (e) => store.set('homeAuto2', e.target.checked);
$('hpNear').onclick = () => {
  const pick = (la, lo) => { const best = PORTS.slice().sort((a, b) => rangeBearing([la, lo], [a[1], a[2]])[0] - rangeBearing([la, lo], [b[1], b[2]])[0])[0]; hpOpen(false); setHome(best[0], { fly: true }); };
  if (ME.pos) { pick(ME.pos[0], ME.pos[1]); return; }
  if (!navigator.geolocation) { status('This device has no location service.', true); return; }
  $('hpNear').textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition((p) => { $('hpNear').textContent = 'Nearest port to me'; pick(p.coords.latitude, p.coords.longitude); },
    (e) => { $('hpNear').textContent = 'Nearest port to me'; if (e.code === 1) { hpOpen(false); showLocHelp(); } else status('Can\'t get a location fix right now. Try again outside or in a minute.', true); }, { timeout: 15000, maximumAge: 600000, enableHighAccuracy: false });
};
document.addEventListener('pointerdown', (e) => { if (!hpBox.hidden && !hpBox.contains(e.target) && !ht.contains(e.target)) hpOpen(false); });

// Move the chart to another area and the home port follows: your port there if you've picked one, else the area's usual port
let homeAutoT;
map.on('moveend', () => { clearTimeout(homeAutoT); homeAutoT = setTimeout(autoHome, 700); });
setTimeout(autoHome, 1200);   // also on opening the app where you left the chart
function autoHome() {
  if (!store.get('homeAuto2', false) || NAV.on || homeKept) return;   // v149: off unless they turn it on (v190: a jump switches on its own)
  const b = map.getBounds(); if (b.getEast() - b.getWest() > 14) return;          // zoomed out to a whole coast: leave it alone
  const c = map.getCenter(), ks = zonesAt(c.lat, c.lng); if (!ks.length) return;
  const p = portRow(S.home);
  if (p && (ks.some((k) => inZoneView(k, p[1], p[2], 1.5)) || b.pad(0.25).contains([p[1], p[2]]))) return;   // home is in this area
  const k = ks.find((z) => zoneHomeOk(z)) || ks[0], saved = zoneHomeOk(k) ? portRow(zoneHome[k]) : null, name = saved ? saved[0] : ZONES[k].home;
  if (!portRow(name) || name === S.home) return;
  homeSwapNote(S.home, name, zoneName(k));
}

// Zone switcher: jump the view and set that zone's home port (for range/bearing and the hot-spot run limit)
const zs = $('zone');
const ZONE_GROUPS = [['US East Coast', ['ng', 'ne', 'ma', 'obx', 'hat', 'crc', 'sc', 'ga', 'nefl', 'sefl', 'keys']], ['Gulf of Mexico', ['flg', 'gulf', 'tx']],
  ['Atlantic islands & Caribbean', ['bah', 'bda', 'tci', 'pr', 'puntacana', 'drn', 'stlucia', 'lee', 'cancun', 'roa', 'jam']],
  ['Venezuela, Colombia, the ABCs & Trinidad', ['ven', 'ctg', 'abc', 'tt']],
  ['Eastern Atlantic', ['azo', 'mad', 'can', 'cv']], ['Spain', ['gib', 'bal', 'cant']],
  ['Mexico, Central & South America (Pacific)', ['cabo', 'mxp', 'chiapas', 'guat', 'sal', 'cr', 'crs', 'pan', 'ecu', 'col', 'gal', 'per', 'lim', 'chi']], ['Brazil', ['brn', 'bba', 'vix', 'rio']],
  ['Hawaii & U.S. West Coast', ['haw', 'cal', 'ncal', 'pnw']], ['Africa & Indian Ocean', ['zaf', 'moz', 'ken', 'sey', 'mus']], ['Australia & New Zealand', ['qld', 'nsw', 'vic', 'wa', 'nz']], ['South Pacific islands', ['fiji', 'ton', 'sam']]];
for (const [label, keys] of ZONE_GROUPS) {
  const og = document.createElement('optgroup'); og.label = label;
  for (const k of keys.slice().sort((a, b) => ZONES[a].label.localeCompare(ZONES[b].label, 'en'))) { const o = document.createElement('option'); o.value = k; o.textContent = ZONES[k].label; og.appendChild(o); }
  zs.appendChild(og);
}
// v308 (Tyler: "have jump to store your commonly looked at areas up top"): the areas you jump to or spend time on
// go in a "Your areas" group at the top of the list. A jump counts 2; looking around an area counts 1, once a session.
const ZU_MAX = 4, zuSeen = new Set();
function zuBump(k, n) {
  if (!ZONES[k]) return;
  const u = store.get('zoneUse', {}), now = Date.now();
  u[k] = { n: (u[k]?.n || 0) + n, t: now };
  // old visits fade: halve everything not looked at in 60 days, drop what falls to nothing
  for (const [x, v] of Object.entries(u)) if (now - v.t > 60 * 864e5) { v.n = Math.floor(v.n / 2); v.t = now; if (!v.n) delete u[x]; }
  store.set('zoneUse', u); zuFill();
}
const zuTop = () => { const u = store.get('zoneUse', {}); return Object.keys(u).filter((k) => ZONES[k] && u[k].n >= 2).sort((a, b) => u[b].n - u[a].n || u[b].t - u[a].t).slice(0, ZU_MAX); };
function zuFill() { if (!zpBox.hidden) zpRender(); }
// The panel: search every area (name, group) and every port (name, its area); with no search, your areas, then every group
const zpBtn = $('zoneBtn'), zpBox = $('zonePick'), zpQ = $('zpSearch'), zpL = $('zpList');
const T = (x) => (window.BL_I18N ? BL_I18N.t(x) : x);
const zGroup = {}; for (const [g, ks] of ZONE_GROUPS) for (const k of ks) zGroup[k] = g;
function zpRender() {
  const q = fold(zpQ.value.trim());
  const zrow = (k) => `<button type="button" class="hp-row" data-z="${k}"><b>${hesc(ZONES[k].label)}</b><small>${hesc(zGroup[k] || '')}</small></button>`;
  const top = zuTop();
  if (q) {
    const ks = Object.keys(ZONES).filter((k) => zGroup[k] && (fold(ZONES[k].label).includes(q) || fold(zGroup[k]).includes(q)))
      .sort((a, b) => fold(ZONES[b].label).startsWith(q) - fold(ZONES[a].label).startsWith(q) || top.includes(b) - top.includes(a) || ZONES[a].label.localeCompare(ZONES[b].label, 'en'));
    const ps = PORTS_AZ.filter((p) => fold(p[0]).includes(q)).sort((a, b) => fold(b[0]).startsWith(q) - fold(a[0]).startsWith(q)).slice(0, 30);
    zpL.innerHTML = (ks.length ? `<h4>${T('Areas')}</h4>${ks.map(zrow).join('')}` : '')
      + (ps.length ? `<h4>${T('Ports')}</h4>${ps.map((p) => `<button type="button" class="hp-row" data-p="${hesc(p[0])}"><b>${hesc(p[0])}</b><small>${hesc(portZone(p))}</small></button>`).join('')}` : '')
      || `<p class="hint">${T('Nothing by that name. Try a town, an inlet or a country.')}</p>`;
    return;
  }
  zpL.innerHTML = (top.length ? `<h4 class="zu">${T('Your areas')}</h4>${top.map(zrow).join('')}` : '')
    + ZONE_GROUPS.map(([g, ks]) => `<h4>${hesc(g)}</h4>${ks.slice().sort((a, b) => ZONES[a].label.localeCompare(ZONES[b].label, 'en')).map((k) => zrow(k).replace(/<small>.*?<\/small>/, '')).join('')}`).join('');
}
function zpOpen(open) {
  zpBox.hidden = !open; zpBtn.setAttribute('aria-expanded', String(open)); if (!open) return;
  if (!hpBox.hidden) hpOpen(false);
  zpQ.value = ''; zpRender(); zpL.scrollTop = 0;
  if (!matchMedia('(hover: none)').matches) setTimeout(() => zpQ.focus(), 0);
}
const zpJump = (k) => { zs.value = k; zs.onchange(); };
zpBtn.onclick = (e) => { e.stopPropagation(); zpOpen(zpBox.hidden); };
$('zpClose').onclick = (e) => { e.stopPropagation(); zpOpen(false); };
zpQ.oninput = zpRender;
zpQ.onkeydown = (e) => { if (e.key === 'Enter') zpL.querySelector('.hp-row')?.click(); if (e.key === 'Escape') zpOpen(false); };
zpL.onclick = (e) => {
  const b = e.target.closest('.hp-row'); if (!b) return;
  zpOpen(false); if (innerWidth <= 640) hpOpen(false);
  if (b.dataset.z) { zpJump(b.dataset.z); return; }
  // a port: jump to its area, then make it the home port (one tap on the note keeps the old one) and center on it
  const p = portRow(b.dataset.p); if (!p) return;
  const old = S.home, ks = zonesAt(p[1], p[2], 0.15).concat(zonesAt(p[1], p[2], 1)), k = ks.sort((a, c) => zMid(a, p[1], p[2]) - zMid(c, p[1], p[2]))[0];
  if (k) zpJump(k);
  map.setView([p[1], p[2]], Math.max(map.getZoom(), 8), { animate: false });
  if (old !== p[0]) homeSwapNote(old, p[0], k ? zoneName(k) : p[0]);
};
document.addEventListener('pointerdown', (e) => { if (!zpBox.hidden && !zpBox.contains(e.target) && !zpBtn.contains(e.target)) zpOpen(false); });
zuFill();
map.on('moveend', () => {
  const b = map.getBounds(); if (b.getEast() - b.getWest() > 6 || NAV.on) return;     // zoomed out past one area: no count
  const c = map.getCenter(), k = zonesAt(c.lat, c.lng)[0];
  if (k && !zuSeen.has(k)) { zuSeen.add(k); zuBump(k, 1); }
});
zs.onchange = () => {
  const z = ZONES[zs.value]; if (!z) return;
  store.set('lastZone', zs.value);
  const zk = zs.value; zuSeen.add(zk);
  USE_HOOK.region?.('jump', zs.value, null);
  // a jump is a move: stop following the GPS dot, or the next fix drags the chart straight back to where you are
  if (ME.follow) { ME.follow = false; paintLocate(); }
  homeKept = false; map.stop(); map.fitBounds(z.view, { animate: false });
  const name = zoneHomeOk(zs.value) ? zoneHome[zs.value] : z.home, hpr = portRow(S.home);
  const hlo = hpr ? hpr[2] + Math.round(((z.view[0][1] + z.view[1][1]) / 2 - hpr[2]) / 360) * 360 : 0;
  // v314 (sweep: Colombia kept Pinas Bay, Cocos kept Los Suenos): your port is kept only when it sits in this area and its
  // own area is on the same stretch of water (same box), and never for an area with a port of its own to run from (noKeep)
  const hz = hpr ? zonesAt(hpr[1], hlo, 0)[0] : null, keep = !!hpr && !z.noKeep && L.latLngBounds(z.view).pad(0.1).contains([hpr[1], hlo]) && (!hz || hz === zs.value || ZONES[hz].box === z.box);
  if (name !== S.home && !keep) {
    // v190 (Tyler: "When you jump to a new location, you should have a different home port selected for you"): a jump
    // now switches to that area's port (the one you last picked there, else its default), with one tap to keep the old
    // one. Panning still only switches with "auto" on.
    if (portRow(name)) homeSwapNote(S.home, name, zoneName(zs.value));
  }
  zs.value = ''; zuBump(zk, 2);   // after: rebuilding the list would clear the pick if it came from Your areas
};
// Changing the home port changes every range and bearing, so say so plainly, with a one-tap way to keep the old one
function homeSwapNote(old, name, where) {

  setHome(name, { remember: false });
  const msg = `Ranges and bearings are now from ${name} (${where}).${old ? ` Tap here to keep ${old}.` : ''}`;
  ST.hold = 0; status(msg, false, old ? () => { ST.hold = 0; homeKept = true; setHome(old, { remember: false }); status(`Ranges and bearings stay from ${old}.`); setTimeout(() => status(''), 4000); } : null);
  ST.hold = Date.now() + 9500; ST.holdMsg = msg;
  ST.next = null;
  setTimeout(() => { if ($('status').textContent === msg) status(''); const n = ST.next; ST.next = null; if (n && n[0] === S.prod && $('status').hidden && Date.now() > ST.hold) status(n[1], n[2], n[3]); }, 10000);
}
let homeKept = false;   // homeKept: you chose to keep your port here; no more auto-switching until your next jump

let moveTimer;
map.on('dragstart', () => clearTimeout(moveTimer));   // v223: the recalculation after a pan waits for the last drag; it used to freeze the next one
map.on('moveend', () => {
  store.set('view', [map.getCenter().lat, map.getCenter().lng]); store.set('zoom', map.getZoom());
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    const p = PRODUCTS[S.prod];
    const need = !covers(S.data.bathy, 1 / 240, 620) || (!p.computed && !covers(S.data[S.prod], p.res, p.cells)) || ['ftle', 'cur', 'shear', 'fish', 'ana', 'wx'].includes(S.prod) ||
      ((S.ov.cur || S.prod === 'cur' || S.prod === 'shear') && !hfCovers());
    if (need) { refresh(); return; }
    const before = JSON.stringify(S.range[S.prod]); autoRange();
    if (JSON.stringify(S.range[S.prod]) !== before) renderRaster();
    drawLegend(); chart.draw();
  }, 250);
});

// ---------- What each reading means (the (i) notes in the tap box) ----------
// spread = biggest difference between this point and four neighbors d degrees away (a quick break/edge check);
// ratio = compare as a ratio (chlorophyll varies by multiples, not by amounts)
function spread(g, lat, lon, d, ratio) {
  const v = sample(g, lat, lon); if (!(v === v)) return NaN;
  let m = ratio ? 1 : 0;
  for (const [a, b] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
    const x = sample(g, lat + a, lon + b);
    if (x === x) m = Math.max(m, ratio ? Math.max(x / v, v / x) : Math.abs(x - v));
  }
  return m;
}
const P3 = (what, means, expect) => `<b>What it is:</b> ${what}<br><b>What this reading means:</b> ${means}${expect ? `<br><b>What to expect here:</b> ${expect}` : ''}`;
const INFO = {
  temp(v, sp) {
    const s = SPECIES[S.species], nm = s?.label.toLowerCase();
    let fit = '';
    if (s) {
      const [lo, ok0, ok1, hi] = s.t;
      fit = v < lo || v > hi ? `${v.toFixed(0)}°F is outside the range ${nm} will tolerate (${lo}-${hi}°F).` : v >= ok0 && v <= ok1 ? `${v.toFixed(0)}°F is right in the ${nm} sweet spot (${ok0}-${ok1}°F).` : `${v.toFixed(0)}°F is fishable for ${nm} but off their best range (${ok0}-${ok1}°F).`;
    }
    const brk = sp === sp && sp >= 1;
    return P3('Surface water temperature from satellites (clouds leave gaps).',
      fit + (brk ? ` The water changes ${sp.toFixed(1)}°F within about 2 miles: that is a temperature break, where bait gathers and predators patrol the edge.` : ' The water is about the same temperature for a couple of miles around: no sharp break right here.'),
      brk ? 'Work along the break, especially the warm side, and watch for bait, birds and weed lines.' : 'Look for the nearest break on the chart (tightly packed colors) rather than fishing open water.');
  },
  hourly(v, daily) {
    const d = daily === daily ? v - daily : NaN;
    return P3('The latest hourly GOES-19 satellite scan: newer than the daily water temp, but coarser.',
      d === d ? `It reads ${Math.abs(d).toFixed(1)}°F ${d >= 0 ? 'warmer' : 'cooler'} than the daily water temp here.${Math.abs(d) > 2 ? ' A gap that big usually means a cloud edge or afternoon surface heating, so trust the daily map for where the edges are.' : ' The two agree, so the edges on the map are current.'}` : 'Use it to see how the water has moved since the daily map.',
      'Calm, sunny afternoons heat the top inch of water; the real edge is usually where the morning scans put it.');
  },
  chl(v, r) {
    const band = v < 0.1 ? 'Very blue, clear offshore water (Gulf Stream or open ocean). Little food, but billfish and tuna travel it, and fish stack where it meets greener water.'
      : v < 0.3 ? 'Blue-green "transition" water. Often the best color: enough food for bait, clear enough for pelagics to hunt.'
      : v < 1 ? 'Green water: plenty of plankton and bait, but cloudier. Better for bottom fish and bait than for billfish.'
      : 'Dirty coastal or river-plume water: heavy plankton or sediment. Inshore species like it; offshore species avoid it.';
    const edge = r === r && r > 1.6;
    return P3('Chlorophyll is plankton in the water, measured by its color from satellites. It stands in for food and water clarity.',
      band + (edge ? ' The color changes sharply within about 2 miles: a color edge, one of the most reliable places to find fish offshore.' : ''),
      edge ? 'Troll along the line where blue meets green, and look for weed lines and birds.' : 'Find the nearest spot where the color changes on the chart.');
  },
  ssh(v, sp) {
    const kind = Math.abs(v) < 4 ? 'This water is close to normal height: no strong eddy right here.'
      : v > 0 ? `The sea surface is ${v.toFixed(0)} cm higher than normal. Plus (+) means a high: usually a warm-core eddy or Gulf Stream water, turning clockwise. Water piles up and sinks in the middle (downwelling), so the center is warm, clear and low on food.`
      : `The sea surface is ${Math.abs(v).toFixed(0)} cm lower than normal. Minus (-) means a low: usually a cold-core eddy, turning counterclockwise. Water rises from below in the middle (upwelling), bringing up cooler, nutrient-rich water that turns green.`;
    const edge = sp === sp && sp >= 8;
    return P3('Altimetry is the height of the sea surface measured by satellite radar, compared with normal. It shows eddies and currents even under clouds.',
      kind + (edge ? ` The height changes ${sp.toFixed(0)} cm within about 15 miles: you are near an eddy edge, where current runs fastest and fish stack up.` : ''),
      edge ? 'Fish the edge rather than the center. Expect current and a temp or color break nearby.' : v > 4 ? 'Head for the edge of the high, where it meets cooler water.' : v < -4 ? 'The edges of a cold eddy often hold bait. Expect cooler, greener water inside it.' : 'Look on the chart for the nearest red or blue blob and fish its edge.');
  },
  mld(v) {
    return P3('How deep the warm, well-mixed surface layer goes before the water turns colder (the thermocline).',
      v < 60 ? `At about ${Math.round(v)} ft the warm layer is shallow, so bait and fish are squeezed up near the surface.` : v < 150 ? `At about ${Math.round(v)} ft the warm layer is a medium depth.` : `At about ${Math.round(v)} ft the warm layer is deep, so fish can spread out and go deep.`,
      v < 60 ? 'Good for surface trolling and topwater.' : 'Run some baits deeper (planers, downriggers or deep-diving plugs), especially in midday sun.');
  },
  shear(v) {
    return P3('How fast the current changes speed or direction across a mile, worked out from HF radar and satellite currents.',
      v > 0.3 ? 'Strong shear: a rip or current edge, with water sliding past water.' : v > 0.12 ? 'Moderate shear: an edge in the current.' : 'Little shear: the current is even here.',
      v > 0.12 ? 'Rips collect bait, weed and foam. Troll along the edge and watch for a color or temp change with it.' : 'Look for the bright bands nearby.');
  },
  weed(w) {
    return P3('Floating weed (sargassum) seen from space with the floating algae index (USF, NOAA AOML), about 1 mile detail, last 7 days. Clouds hide it, and thin lines narrower than a few hundred yards are often missed.',
      `Weed was seen here ${weedDay(w.age)}.${w.age ? ' It drifts with the current, so expect it nearby rather than in the exact spot.' : ''}`,
      'Mahi, wahoo, tuna and billfish feed under weed lines and patches. Work the edges and any break in the line.');
  },
  ftle(v) {
    return P3('Front strength is worked out from the currents. It shows where water from different directions gets pushed together into a line.',
      v > 0.3 ? 'A strong convergence line: water is being pulled together here.' : v > 0.15 ? 'A moderate convergence line.' : 'No strong convergence right here.',
      v > 0.15 ? 'Expect weed lines, debris, foam and bait collected along the line. Fish along it.' : 'Look for the bright lines on the Fronts chart nearby.');
  },
  o2(v) {
    return P3(`Dissolved oxygen${zlevTxt()}, estimated by the Copernicus ocean model.`,
      v >= 5 ? 'Plenty of oxygen: tuna and billfish are comfortable here.' : v >= 3.5 ? 'Getting low: marlin, sailfish and yellowfin start to avoid water much below this.' : v >= 2 ? 'Low oxygen: most tuna and billfish stay above this layer. Bigeye and swordfish can still dip into it.' : 'Very low oxygen: few fish stay here for long.',
      v < 3.5 ? 'If this water is shallow (under about 300 ft), fish are squeezed up toward the surface above it, which helps trolling and topwater.' : 'Fish can use this depth, so they may be spread out or deeper.');
  },
  sss(v) {
    return P3('How salty the surface water is (PSU, about parts per thousand).',
      v >= 36 ? 'Very salty: typical of Gulf Stream and open subtropical water.' : v >= 34.5 ? 'Normal ocean water.' : v >= 32 ? 'A little fresher than open ocean: shelf water mixed with runoff.' : 'Fresh-influenced water from a river, sound or inlet outflow.',
      v < 34 ? 'Expect off-colored water and inshore species. A sharp salinity change often lines up with a color break.' : 'Clear water where pelagic species are comfortable.');
  },
  score(v) {
    const s = SPECIES[S.species];
    return P3(`Breakline's 0-100 rating of how fishy this spot looks for ${s ? s.label.toLowerCase() : 'the chosen species'}. It weighs temp breaks, color, bottom structure and eddies.`,
      v >= 70 ? 'High score: several good signs line up here.' : v >= 40 ? 'Medium score: a couple of good signs, but not everything lines up.' : 'Low score: little here for this species right now.',
      `It is worked out by computer from satellite data. Treat it as a short list of places to check, not a promise.<br><b>Fishing for something else?</b> <a href="#" class="ppSpecies">Change the species in Where to fish</a> and the score updates.`);
  },
  cur(kt) {
    return P3('Surface current speed and the direction it is flowing toward.',
      kt > 1.5 ? `${kt.toFixed(1)} kt is strong current, likely the Gulf Stream or an eddy edge.` : kt > 0.5 ? `${kt.toFixed(1)} kt is moderate current.` : `${kt.toFixed(1)} kt is light current.`,
      kt > 1.5 ? 'Expect a hard drift and long tag lines. Bottom fishing is tough; trolling the edge is good. Wind against this current stacks up steep seas.' : 'Easy drifts and bottom fishing. Pelagics usually hold on the up-current side of structure, where the current pushes bait up to them; bottom fish tuck into the slack water behind it.');
  },
  wind(kt) {
    return P3('The forecast model wind for right now at this spot: the direction it blows from and its speed (NOAA GFS).',
      kt < 10 ? 'Light wind: comfortable for any boat.' : kt < 15 ? 'Moderate wind: fine for most boats, a little chop.' : kt < 20 ? 'Fresh wind: sporty for smaller boats, uncomfortable running into it.' : 'Strong wind: rough for most recreational boats.',
      'Wind blowing against the current (like a north wind on the Gulf Stream) builds steep, dangerous seas fast.');
  },
  seas(ft, sec) {
    const ok = sec >= ft * 2;
    return P3('The forecast model wave height (feet) and period (seconds between waves).',
      `${ft.toFixed(1)} ft at ${Math.round(sec)} seconds is ${ok ? 'a comfortable ride: the waves are spaced out' : 'choppy: the waves are close together'}. Rule of thumb: it is comfortable when the seconds are at least double the feet.`,
      ft > 6 ? 'Rough for most boats; consider waiting.' : ft > 4 || (!ok && ft >= 2.5) ? 'Expect a wet, bumpy ride: slow down in smaller boats.' : 'Reasonable conditions.');
  },
  spot(kind) {
    const k = { reef: 'An artificial or natural reef', pier: 'A fishing pier', jetty: 'A jetty or rock wall', rock: 'A rock pile or hard bottom', 'shoal/bar': 'A shoal or sandbar', inshore: 'A known inshore spot' }[kind] || 'A known fishing spot';
    return P3(`${k} from public fishing-spot lists.`, 'Structure holds bait, and bait holds fish.', 'Pelagics usually sit on the up-current side, where bait gets pushed up; bottom fish hold in the slack water down-current. Expect other boats on popular spots.');
  },
  rig(g) {
    const deep = g[3] >= RIG_DEEP;
    return P3("An oil and gas platform, from the U.S. government's current list.", deep ? 'Deepwater rigs hold bait and tuna. Yellowfin tagged off Louisiana stayed around one rig for 5 days on average, and longer at the deeper ones.' : 'The legs work like a reef: bait, snapper, amberjack and cobia hold on them.',
      'Start on the up-current side, where bait stacks up. Keep clear of work boats, and expect a few rigs to have moved or gone since the list came out.');
  },
  wreck(kind) {
    return P3(`A charted ${kind.toLowerCase()} from NOAA.`, 'Hard structure on the bottom attracts bait and bottom fish.', 'Bottom fish, amberjack and cobia often hold here. Keep trolling gear clear of it.');
  },
  seabed(b) {
    const soft = 'Soft bottom. Golden tilefish dig their burrows in mud and clay, and flounder and tilefish feed over it. Most reef fish pass it by.';
    return P3('What the bottom is made of, from the closest real sample: a grab, core or camera view logged by USGS, or the bottom note on the NOAA chart.',
      b.none ? 'Nobody has logged a sample within 3 nm of here.' : b.k <= 2 ? soft : b.k <= 4 ? 'Sandy bottom. Good for flounder and for anchoring. Reef fish hold where rock, a wreck or a ledge breaks it up.' : b.k <= 6 ? 'Coarse bottom: gravel or shell. It often sits next to harder bottom, so look around on your sounder.' : 'Hard bottom. Snapper, grouper, sea bass and triggerfish live on it.',
      'It is one sample, and the bottom can change in a few hundred feet. Some samples are decades old. Use your sounder to confirm it.');
  },
  loran: P3('Loran-C time differences (TDs), the old navigation numbers many fishing spots are still written in.', 'Use them to match spots from old logbooks and spot lists.', 'The conversion is good to within a few hundred feet; double check on your sounder.'),
};

// Readout
function readings(lat, lon) {
  const r = [], D = S.data;
  const add = (k, g, f, why) => { const v = sample(g, lat, lon); if (v === v) r.push([k, f(v), why && why(v, g)]); };
  add('Water temp', D.sst, PRODUCTS.sst.fmt, (v, g) => INFO.temp(v, spread(g, lat, lon, 0.03)));
  add('Hourly temp', D.goes, PRODUCTS.goes.fmt, (v) => INFO.hourly(v, sample(D.sst, lat, lon)));
  // v282 (Tyler: "Move depth and current up to below temperature")
  const z = depthAt(lat, lon); if (z === z) r.push(['Depth', z >= 0 ? tx(shoreline(lat, lon, z) ? 'shoreline' : 'land') : depthTxt(z)]);
  const c = curAt(lat, lon, true);
  if (c) { const kt = Math.hypot(c[0], c[1]) * 1.94384; r.push(['Current', `${kt.toFixed(2)} kt toward ${Math.round((Math.atan2(c[0], c[1]) * 180 / Math.PI + 360) % 360)}° (${c[2]})`, INFO.cur(kt)]); }
  add('Chlorophyll', D.chl, PRODUCTS.chl.fmt, (v, g) => INFO.chl(v, spread(g, lat, lon, 0.04, true)));
  add('Altimetry', D.ssh, (v) => `${PRODUCTS.ssh.fmt(v)} <small>${Math.abs(v) < 4 ? 'near normal' : v > 0 ? 'high · downwelling' : 'low · upwelling'}</small>`, (v, g) => INFO.ssh(v, spread(g, lat, lon, 0.25)));
  add('Mixed layer', D.mld, PRODUCTS.mld.fmt, (v) => INFO.mld(v));
  add('Front strength', D.ftle, PRODUCTS.ftle.fmt, (v) => INFO.ftle(v));
  add('Current shear', D.shear, PRODUCTS.shear.fmt, (v) => INFO.shear(v));
  { const w = weedNear(lat, lon); if (w) r.push(['Weed', w.txt, INFO.weed(w)]); }
  add('Salinity', D.sss, PRODUCTS.sss.fmt, (v) => INFO.sss(v));
  add('Oxygen', D.o2, PRODUCTS.o2.fmt, (v) => INFO.o2(v));
  add('Hot-spot score', D.fish, PRODUCTS.fish.fmt, (v) => INFO.score(v));
  const sb = seabedRow(lat, lon); if (sb) r.push(sb);
  for (const [d, b, sp] of spotsNear(lat, lon)) {
    r.push([sp[3] === 'reef' ? 'Reef' : INSHORE_KINDS.has(sp[3]) ? sp[3][0].toUpperCase() + sp[3].slice(1) : 'Spot', `${sp[2]}${sp[6] ? ` · ${sp[6]}` : ''} · ${d.toFixed(2)} nm @ ${Math.round(b)}°T <small>(${sp[4]})</small>`, INFO.spot(sp[3])]);
  }
  for (const [d, b, g] of rigsNear(lat, lon)) r.push(['Rig', `${esc(rigName(g))}${g[2] ? ` (${esc(g[4])})` : ''} · ${tx('in {n} of water', { n: fmTxt(g[3] / FATHOM) })} · ${d.toFixed(1)} nm @ ${Math.round(b)}°T`, INFO.rig(g)]);
  for (const [d, w] of wrecksNear(lat, lon)) {
    const kind = w[2] === 'W' ? 'Wreck' : w[2] === 'F' ? 'Fish haven' : 'Obstruction';
    r.push([kind, `${w[5] ? `${w[5]} · ` : ''}${w[3] || ''}${w[4] != null ? ` · ${Math.round(w[4] * 3.28084)} ft over` : ''} · ${d.toFixed(2)} nm`, INFO.wreck(kind)]);
  }
  if (inLoran(lat, lon)) r.push([`Loran ${tdName(lat, lon)}`, fmtTd(lat, lon), INFO.loran]);
  const home = PORTS.find((x) => x[0] === S.home);
  if (ME.pos) { const [d, b] = rangeBearing(ME.pos, [lat, lon]); r.push(['From you', `${d.toFixed(1)} nm @ ${Math.round(b)}°T`]); }
  if (home) { const [d, b] = rangeBearing([home[1], home[2]], [lat, lon]); r.push([`From ${home[0]}`, `${d.toFixed(1)} nm @ ${Math.round(b)}°T`]); }
  return r;
}

map.on('mousemove', (e) => {
  const { lat, lng } = e.latlng, p = PRODUCTS[S.prod], g = PG();
  const val = S.prod === 'bottom' ? NaN : sample(g, lat, lng), z = depthAt(lat, lng), home = PORTS.find((x) => x[0] === S.home);
  const pos = S.grid === 'td' && inLoran(lat, lng) ? fmtTd(lat, lng) : fmtLL(lat, lng);
  const parts = [`<span class="v">${pos}</span>`];
  if (val === val) parts.push(`<span class="v">${p.fmt(val)}</span>`);
  if (z === z && z < 0) parts.push(depthTxt(z));
  if (S.grid === 'both' && inLoran(lat, lng)) parts.push(`TD ${fmtTd(lat, lng)}`);
  if (home) { const [d, b] = rangeBearing([home[1], home[2]], [lat, lng]); parts.push(`${d.toFixed(1)} nm @ ${Math.round(b)}°T`); }
  $('readout').innerHTML = parts.join('<span class="m">·</span>');
});

// ---------- My location (phone GPS) ----------
// Stays on the device: the position is only used to draw the dot and measure range/bearing.
const ME = { pos: null, watch: null, follow: false, dot: null, ring: null, layer: L.layerGroup().addTo(map) };
// ---------- Map key (Tyler 2026-12-04): the 🔑 button lists every color, line and mark that's on the map right now ----------
function keyHtml() {
  const p = PRODUCTS[S.prod] || {}, g = LAYER_GUIDE[S.prod], sst = !!p.sst, rows = [], row = (sw, txt) => rows.push(`<li><span class="ksw">${KSW[sw]}</span><span>${txt}</span></li>`);
  const wd = (a) => weedDay(a).replace(/^on /, '');
  if (S.weedOnly && weedHere()) { row('weed0', `<b>Weed seen ${wd(0)}</b> by satellite (floating sargassum), the newest pass.`); row('weed1', `<b>Seen ${wd(1)}</b>`); row('weed2', `<b>Seen ${wd(2)}</b>`); row('weed7', '<b>Seen earlier this week.</b> It drifts, so check the edges nearby.'); row('weedL', '<b>Likely weedline:</b> a temp break the current is pushing water onto. Weed collects here even when the satellite can\'t see it.'); }
  if (!S.weedOnly && S.ov.weed && sst && weedHere()) { row('weed0', `Weed seen ${wd(0)}`); row('weed1', `Weed seen ${wd(1)}`); row('weed2', `Weed seen ${wd(2)}`); row('weed7', 'Weed seen earlier this week'); row('weedL', 'Likely weedline (current pushing water onto a temp break)'); }
  if (S.prod === 'ana') { row('bands', '<b>Temp bands.</b> Each color is one band of water temp; the thin labeled lines are the band edges (°F).'); row('hatch', '<b>Green water</b> (off-color, higher chlorophyll). Unhatched is the cleaner blue water.'); row('cline', '<b>Color edge.</b> Green water meets blue along it.'); row('kt15', '<b>1.5 kt current.</b> The edge of the strong current: fish along it, not in it.'); }
  if (lineOn('tl')) row('tl', '<b>Temp break line.</b> Water temp changes fast across it. Thicker line = stronger break.');
  if (lineOn('pl')) row('pl', '<b>Plankton edge line.</b> Plankton changes fast across it: cleaner water on one side, greener on the other. Look where it crosses a red line.');
  if ((S.ov.breaks || S.prod === 'ana') && sst && !lineOn('tl')) row('brk', '<b>Temperature break.</b> Water temp changes fast across it. Thicker line = stronger break.');
  if (S.ov.iso && sst) row('iso', 'Isotherm: a line of equal temperature, every 1°F (labeled every 5°F).');
  if (S.ov.rings || S.prod === 'ana') { row('warm', '<b>Warm eddy</b> and high sea, solid. +10 cm = the water stands 10 cm above normal. Fish its edges.'); row('cold', '<b>Cold eddy</b> and low sea, dashed. -10 cm = 10 cm below normal.'); }
  if (S.ov.cur || S.prod === 'cur') row('cur', 'Current: arrow points the way the water is moving; longer = faster.');
  if (S.ov.depth) row('depth', DEPTH_UNIT === 'ft' ? 'Depth line, in feet.' : DEPTH_UNIT === 'm' ? 'Depth line, in meters.' : DEPTH_UNIT === 'fm' ? 'Depth line, in fathoms (1 fm = 6 ft).' : 'Depth line: fathoms offshore (1 fm = 6 ft), feet inshore. Change it in Settings.');
  if (S.ov.drop) row('drop', 'Drop-off: steep bottom (zoom in to see).');
  if (S.prod === 'fish') row('pick', '<b>Where to fish pick.</b> 1 = best water for your species inside your run.');
  if (S.ov.spots) { row('spot', 'Named fishing spot (lump, hill, canyon tip...).'); row('reef', 'Artificial reef or charted fishing mark.'); row('ins', 'Inshore mark (zoom in).'); }
  if (S.ov.wrecks) { row('wreck', 'Wreck (NOAA chart).'); row('haven', 'Fish haven / artificial reef (NOAA chart).'); row('obst', 'Obstruction (NOAA chart).'); }
  if (S.ov.rigs && (RIGS || []).some((r) => map.getBounds().contains([r[0], r[1]]))) row('rig', 'Oil and gas platform. Bigger = deepwater rig, 1,000 ft or more.');
  if (S.ov.ports) { row('home', 'Your home inlet: range and bearing are measured from here.'); row('port', 'Other inlets and ports.'); }
  row('land', 'Land.');
  const colors = S.weedOnly ? 'Water temp in gray (lighter = warmer), faded back so the weed stands out. Tap <b>Temp</b> for the full colors.'
    : `${hesc(p.name || '')}${g ? `: ${g.what}` : ''} The color bar at the bottom shows the scale; tap the ⓘ there for how to fish it.`;
  return `<button class="x" id="keyX" aria-label="Close">×</button><h3>Map key</h3><p class="kcol"><b>The colors:</b> ${colors}</p>` +
    `<ul class="keyl">${rows.join('')}</ul><p class="hint">Turn any of these on or off under <b>Layers</b>. Tap the water anywhere for an exact reading. Not for navigation.</p><p class="hint credits">Data: ${CREDITS} Radar: NOAA NEXRAD and HRRR via Iowa Env. Mesonet, RainViewer.</p>`;
}
function openKey() {
  const el = $('keyPanel'); el.innerHTML = keyHtml(); el.hidden = false;
  $('keyX').onclick = () => { el.hidden = true; };
}
const KeyCtl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn key-btn');
    b.title = 'Map key: what the colors, lines and marks mean'; b.setAttribute('aria-label', 'Map key'); b.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="4.5" width="4" height="3.4" rx="1" fill="#35c2ff" stroke="none"/><rect x="3" y="10.3" width="4" height="3.4" rx="1" fill="#f2e030" stroke="none"/><rect x="3" y="16.1" width="4" height="3.4" rx="1" fill="#e9472a" stroke="none"/><path d="M10 6.2h11M10 12h11M10 17.8h11" stroke="currentColor"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => { if ($('keyPanel').hidden) openKey(); else $('keyPanel').hidden = true; };
    return b;
  },
});
new KeyCtl().addTo(map);
const LocateCtl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn me-btn');
    b.title = 'Show my location'; b.setAttribute('aria-label', 'Show my location'); b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M3.5 10.8 20.5 3.5 13.2 20.5 11.2 12.8Z" stroke-width="2" stroke-linejoin="round"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => {
      if (ME.watch == null) startLocate();
      else if (!ME.follow) { ME.follow = true; if (ME.pos) map.setView(ME.pos, Math.max(map.getZoom(), 9)); }
      else stopLocate();
      paintLocate();
    };
    ME.btn = b; return b;
  },
});
new LocateCtl().addTo(map);
// Man overboard: one tap marks where you are and steers you back (shows while your location is on)
const MobCtl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn mob-btn'); b.textContent = 'MOB'; b.hidden = true;
    b.title = 'Man overboard: mark this position and steer back to it'; b.setAttribute('aria-label', 'Man overboard');
    L.DomEvent.disableClickPropagation(b); b.onclick = () => mob(); ME.mob = b; return b;
  },
});
new MobCtl().addTo(map);
function destPoint(a, brg, nm) {
  const R = 3440.065, r = Math.PI / 180, d = nm / R, t = brg * r, p1 = a[0] * r, l1 = a[1] * r;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / r, ((l2 / r + 540) % 360) - 180];
}
function paintLocate() { if (ME.mob) ME.mob.hidden = ME.watch == null; if (!ME.btn) return; ME.btn.classList.toggle('on', ME.watch != null); ME.btn.classList.toggle('follow', ME.follow); ME.btn.title = ME.watch == null ? 'Show my location' : ME.follow ? 'Stop tracking' : 'Center on me'; }
function startLocate() {
  if (!navigator.geolocation) { status('This device has no location service.', true); return; }
  ME.follow = true; status('Finding your location…');
  ME.watch = navigator.geolocation.watchPosition(onFix, (e) => {
    if (e.code === 1) { status(''); stopLocate(); showLocHelp(); return; }
    status(e.code === 3 ? 'Still looking for a GPS fix… (works best outside, away from cover)' : 'Can\'t get a location fix right now.', true);
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
// The browser remembers a "Don't Allow" per site, so the fix has to happen in settings; show the steps for this device
function showLocHelp() {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  $('locSteps').innerHTML = ios ? `<ol>
      <li><b>Settings</b> → <b>Privacy &amp; Security</b> → <b>Location Services</b>: turn it <b>On</b>.</li>
      <li>Same screen, scroll to <b>Safari Websites</b> → <b>While Using the App</b>.</li>
      ${standalone ? '<li>Open breaklinefishing.com in <b>Safari</b> once,' : '<li>Back here in Safari,'} tap <b>aA</b> in the address bar → <b>Website Settings</b> → <b>Location</b> → <b>Allow</b>.</li>
      <li>Reload, then tap the locate button again.</li></ol>`
    : android ? `<ol>
      <li>Tap the icon left of the web address → <b>Permissions</b> → <b>Location</b> → <b>Allow</b>.</li>
      <li>Make sure <b>Location</b> is on in your quick settings (swipe down from the top).</li>
      <li>Reload, then tap the locate button again.</li></ol>`
    : `<ol>
      <li>Click the icon left of the web address → <b>Location</b> → <b>Allow</b>.</li>
      <li>Reload, then click the locate button again.</li></ol>`;
  $('locHelp').hidden = false;
}
$('locClose').onclick = () => { $('locHelp').hidden = true; };
$('locRetry').onclick = () => { $('locHelp').hidden = true; startLocate(); paintLocate(); };
function stopLocate() {
  if (ME.watch != null) navigator.geolocation.clearWatch(ME.watch);
  ME.watch = null; ME.follow = false; ME.pos = null; ME.prev = null; ME.layer.clearLayers(); ME.dot = ME.ring = ME.vec = null; paintLocate(); navUpdate();
}
function onFix(p) {
  const { latitude: la, longitude: lo, accuracy, heading, speed } = p.coords, first = !ME.pos;
  ME.pos = [la, lo]; ME.speed = speed; ME.heading = heading;
  { // some phones leave speed/heading empty: work them out from the last fix
    const now = p.timestamp || Date.now(), pr = ME.prev;
    if (pr && now - pr.t > 2000) {
      const [d, b] = rangeBearing(pr.pos, ME.pos), kt = d / ((now - pr.t) / 3600e3);
      if (ME.speed == null) ME.speed = kt / 1.94384;
      if (ME.heading == null && kt > 1) ME.heading = b;
    }
    if (!pr || now - pr.t > 2000) ME.prev = { pos: ME.pos, t: now };
  }
  if (!ME.dot) {
    ME.ring = L.circle(ME.pos, { radius: accuracy, color: '#35c2ff', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(ME.layer);
    ME.dot = L.marker(ME.pos, { icon: L.divIcon({ className: '', html: '<div class="me-tri"><svg viewBox="0 0 24 24" width="26" height="26"><path d="M12 1.5 21 22 12 17 3 22Z"/></svg></div>', iconSize: [26, 26], iconAnchor: [13, 13] }), interactive: false, zIndexOffset: 1000 }).addTo(ME.layer);
  } else { ME.dot.setLatLng(ME.pos); ME.ring.setLatLng(ME.pos).setRadius(accuracy); }
  // boat-style triangle: points along your course when moving, north when stopped
  const tri = ME.dot.getElement()?.querySelector('.me-tri'), moving = ME.heading != null && ME.speed > 0.5;
  if (tri) { tri.style.transform = `rotate(${moving ? ME.heading : 0}deg)`; tri.classList.toggle('moving', moving); }
  // where you'll be in 10 minutes on this course and speed
  if (moving) {
    const end = destPoint(ME.pos, ME.heading, ME.speed * 1.94384 / 6);
    if (ME.vec) ME.vec.setLatLngs([ME.pos, end]); else ME.vec = L.polyline([ME.pos, end], { color: '#ff8c1a', weight: 2.5, dashArray: '2 6', interactive: false }).addTo(ME.layer);
  } else if (ME.vec) { ME.layer.removeLayer(ME.vec); ME.vec = null; }
  navUpdate();
  if (ME.follow) map.setView(ME.pos, first ? Math.max(map.getZoom(), 9) : map.getZoom(), { animate: !first });
  if (first) { // v264 (round 18): inland, the map jumped to blank land with no word why
    status('');
    let np = null, nd = 1e9; for (const x of PORTS) { const d = rangeBearing(ME.pos, [x[1], x[2]])[0]; if (d < nd) { nd = d; np = x; } }
    // only when the fix is on land (the depth for the new view lands a moment later): far offshore is not "inland"
    if (np && nd > 15) setTimeout(() => { const z = ME.pos && depthAt(ME.pos[0], ME.pos[1]); if (z > 0) status(tx(`You're about {n} nm inland from the nearest port ({p}). The charts cover the water, so scroll out to the coast.`, { n: Math.round(nd), p: np[0] }), true); }, 4000);
  }
  paintLocate();
}
map.on('dragstart', () => { if (ME.follow) { ME.follow = false; paintLocate(); } });

// Conditions right now at a tapped point (NOAA GFS + WaveWatch III, this hour; cached 15 min per ~1 km cell)
const NOWC = new Map();
function nowConditions(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)},${Math.floor(Date.now() / 900e3)}`;
  if (NOWC.has(key)) return NOWC.get(key);
  const p = nwPoint(lat, lon).catch(() => null).then((P) => {
    const i = P ? P.hours.findIndex((t) => t >= Date.now() - 1800e3) : -1;
    const w = i >= 0 && P.ws[i] != null ? { current: { wind_speed_10m: P.ws[i], wind_direction_10m: P.wd[i], wind_gusts_10m: P.wg?.[i] != null ? Math.max(P.wg[i], P.ws[i]) : null } } : null;
    const m = i >= 0 && P.wh?.[i] != null ? { current: { wave_height: P.wh[i], wave_period: P.wp[i], wave_direction: P.wdir[i] } } : null;
    return [w, m];
  }).then(([w, m]) => {
    const r = [], dirTxt = (d) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
    const c = w?.current, mc = m?.current;
    if (c?.wind_speed_10m != null) r.push(['Wind now', `${dirTxt(c.wind_direction_10m)} ${Math.round(c.wind_speed_10m)} kt${c.wind_gusts_10m != null ? `, gusts ${Math.round(c.wind_gusts_10m)}` : ''}`, INFO.wind(c.wind_speed_10m)]);
    if (mc?.wave_height != null) r.push(['Seas now', `${(mc.wave_height * 3.28084).toFixed(1)} ft${mc.wave_period != null ? ` @ ${Math.round(mc.wave_period)} s` : ''}${mc.wave_direction != null ? ` from ${dirTxt(mc.wave_direction)}` : ''}`, mc.wave_period != null ? INFO.seas(mc.wave_height * 3.28084, mc.wave_period) : null]);
    if (!r.length) NOWC.delete(key);
    return r;
  });
  NOWC.set(key, p);
  return p;
}
// when you saved it and what the water was then, so it can be compared with the readings below
function spotInfo(w) {
  const d = w.t && new Date(w.t), was = [w.sst ? `${w.sst}°F` : '', w.fm ? fmTxt(w.fm) : ''].filter(Boolean).join(', ');
  const a = [d && d.getTime() === d.getTime() ? `Saved ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : '', was ? `${was} when saved` : ''].filter(Boolean).join(' · ');
  const b = nextBite(w.lat, w.lon);
  return `<div class="pp-spot">${a ? `<small>${a}</small>` : ''}${b ? `<small class="bite">${esc(b)}</small>` : ''}${w.note ? `<p>${esc(w.note)}</p>` : ''}</div>`;
}
function openReading(latlng, title, pick, spot) {
  if (spot) title = `<span class="pp-sico">${spotSvg(iconOf(spot))}</span><span class="pp-sname">${esc(spot.name)}</span>`;
  const { lat, lng } = latlng;
  const rg = !title && !pick && rigsNear(lat, lng).find(([, , r]) => map.latLngToContainerPoint([r[0], r[1]]).distanceTo(map.latLngToContainerPoint([lat, lng])) <= 14)?.[2];   // a tap on a rig: say which
  if (rg) title = `<b>${esc(rigName(rg))}</b>${rg[2] ? ` <small>${esc(rg[4])}</small>` : ''}`;
  // Build the popup as a DOM element (not an HTML string): Leaflet re-renders string content when it pans
  // the map to fit the popup, which would drop these button handlers.
  const el = document.createElement('div'); el.className = 'pp';
  el.innerHTML = `<div class="coord">${title ? `${title}<br>` : ''}${posTxt(lat, lng)}</div>${spot ? spotInfo(spot) : ''}${pick ? `<div class="pp-why">${pick.html}</div>` : ''}<table></table>
    <div class="save"><input class="ppName" placeholder="${esc(`Spot ${S.wpts.length + 1}`)}" value="${esc(spot ? spot.name : pick ? pick.name : rg ? rigName(rg) : '')}" maxlength="80" enterkeyhint="done"><button class="ppSave">${spot ? 'Rename' : pick ? 'Save as spot' : 'Save'}</button></div>${spot ? `<div class="pp-btns"><button class="ppIcon" aria-expanded="false">Change icon</button><button class="ppDel">Delete spot</button></div><div class="ppIcons" hidden>${Object.entries(SPOT_ICON).map(([k, v]) => `<button type="button" data-k="${k}" class="${k === iconOf(spot) ? 'on' : ''}">${spotSvg(k)}<span>${v[0]}</span></button>`).join('')}</div>` : ''}
    <div class="pp-btns"><button class="ppGo" title="Steer here with your GPS">Go to</button><button class="ppbt">Best times here</button><button class="ppwx">Weather forecast</button></div><button class="ppDrift">Drift or troll line from here</button><button class="pp3d">See the bottom in 3-D</button><button class="ppMatch">Find this water again</button><div class="ppBtOut"></div><div class="ppWxOut"></div><div class="ppDrOut"></div>`;
  // v210 (Tyler: "More readings isn't very clear here"): on a phone the readings were cut off mid-row under the write-up.
  // Now the four you check first sit in one row at the top, and a real button under them opens the full list in place.
  let tile = () => {};
  if (window.innerWidth <= 700) {
    el.classList.add('pp-short');
    const now = document.createElement('div'), more = document.createElement('button');
    now.className = 'ppNow'; now.innerHTML = ['Temp', 'Wind', 'Seas', 'Depth'].map((k) => `<div data-k="${k}"><small><span>${k === 'Temp' && tx(k) !== k ? 'Temp.' : tx(k)}</span><i></i></small><b>…</b></div>`).join('');
    tile = (k, v, sub = '') => { const d = now.querySelector(`[data-k="${k}"]`); d.querySelector('b').textContent = v || '–'; d.querySelector('i').textContent = sub; };
    more.type = 'button'; more.className = 'ppMore'; more.setAttribute('aria-expanded', 'false'); more.textContent = tx('See all readings');
    more.onclick = () => {
      const on = el.classList.toggle('pp-full'); more.setAttribute('aria-expanded', on); more.textContent = tx(on ? 'Hide readings' : 'See all readings');
      growPop(pop);
      const c = el.closest('.leaflet-popup-content'); if (c) c.scrollTop = 0;
    };
    (el.querySelector('.pp-spot') || el.querySelector('.coord')).after(now, more, el.querySelector('table'));
    el.querySelector('.ppbt').textContent = 'Best times'; el.querySelector('.ppwx').textContent = 'Weather';
  }
  L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el);
  // v148: a button that removes itself on click (Weather forecast) left Leaflet unable to tell the click came from the popup; stop it here
  ['click', 'dblclick', 'mousedown', 'pointerdown', 'touchstart'].forEach((t) => el.addEventListener(t, (ev) => ev.stopPropagation()));   // v143: taps inside the popup never reach the map
  if (pick?.play) { const b = el.querySelector('.ppPlay'); if (b) b.onclick = () => { map.closePopup(); pick.play(); }; }
  const po = POP_OPTS();
  // a recommended spot is placed just above the stepper first; keep the readout inside the room above it so nothing lands under the bar
  if (pick?.fit) po.maxHeight = Math.max(150, map.latLngToContainerPoint(latlng).y - po.autoPanPaddingTopLeft.y - 56);
  const pop = L.popup(po).setLatLng(latlng).setContent(el);
  const rowEls = ([k, v, info]) => {
    const tr = document.createElement('tr'); tr.dataset.k = k; tr.innerHTML = `<td>${k}</td><td>${v}</td>`;
    if (!info) return [tr];
    const b = document.createElement('button'); b.className = 'ppi'; b.type = 'button'; b.textContent = 'i'; b.title = `What does ${k.toLowerCase()} mean?`;
    tr.firstChild.appendChild(b);
    const note = document.createElement('tr'); note.className = 'ppnote'; note.hidden = true; note.innerHTML = `<td colspan="2">${info}</td>`;
    b.onclick = (e) => { e.stopPropagation(); note.hidden = !note.hidden; b.classList.toggle('on', !note.hidden); growPop(pop); };
    return [tr, note];
  };
  const rows = readings(lat, lng), val = (k) => (rows.find((x) => x[0] === k)?.[1] || '').replace(/<[^>]+>/g, '');
  el.querySelector('table').append(...rows.flatMap(rowEls));
  const shut = window.BLOutlook?.areaAt?.(lat, lng, S.date || undefined);
  if (shut) el.querySelector('table').insertAdjacentHTML('beforebegin', `<p class="pp-shut">${tx('<b>Closed to bottom fishing here.</b> {n}, {a} to {b}. No cod, haddock, pollock or other groundfish. Check {r}.', { n: esc(tx(shut[0])), a: shutDay(shut[1]), b: shutDay(shut[2]), r: shut[3] })}</p>`);
  const dTile = () => tile('Depth', val('Depth'), rows.find((x) => x[0] === 'Bottom type')?.[3] || '');
  tile('Temp', val('Water temp') || val('Hourly temp')); dTile();
  if (!SB) loadSeabed().then(() => {                        // first tap: the bottom samples land a moment later
    const b = !rows.some((x) => x[0] === 'Bottom type') && seabedRow(lat, lng); if (!b || !el.isConnected) return;
    rows.push(b); const dr = [...el.querySelectorAll('table tr')].find((r) => r.dataset.k === 'Depth'); if (dr) dr.after(...rowEls(b)); else el.querySelector('table').append(...rowEls(b));
    dTile(); growPop(pop);
  });
  // v215: opening a spot far from the view reads the chart before that water has loaded, and Temp and Depth stayed blank.
  // Fill them in (and the rest of the list) as the chart lands.
  if (!val('Depth') || !(val('Water temp') || val('Hourly temp'))) {
    const t0 = Date.now(), iv = setInterval(() => {
      if (!el.isConnected || Date.now() - t0 > 20000) { if (Date.now() - t0 > 1500) clearInterval(iv); return; }
      const now = readings(lat, lng), add = now.filter((x) => !rows.some((y) => y[0] === x[0])); if (!add.length) return;
      rows.push(...add);
      const from = [...el.querySelectorAll('table tr')].find((r) => /^(Loran|From )/.test(r.dataset.k || '')), els = add.flatMap(rowEls);
      if (from) from.before(...els); else el.querySelector('table').append(...els);
      tile('Temp', val('Water temp') || val('Hourly temp')); dTile(); growPop(pop);
      if (val('Depth') && (val('Water temp') || val('Hourly temp')) && Date.now() - t0 > 6000) clearInterval(iv);
    }, 500);
  }
  // tide predictions at the nearest NOAA station (within 20 nm), added when they arrive
  tstaReady.then(() => {
    const st = tideStationFor(lat, lng); if (!st) return null;
    return hiloFor(st.id).then((pts) => {
      if (!pts || !pop.isOpen()) return;
      // stage now, when it last turned (if that was in the last 1.5 h), then only the turns still to come
      const now = Date.now(), nx = pts.filter((x) => x.t > now).slice(0, 4);
      if (!nx.length) return;
      const cur = pts.findIndex((x) => x.t > now), prev = cur > 0 ? pts[cur - 1] : null;
      const stage = prev ? `${prev.k === 'high' ? 'Falling' : 'Rising'} now${now - prev.t < 5400e3 ? ` (${prev.k} was ${hmT(prev.t)})` : ''}. Next: ` : 'Next: ';
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>Tide</td><td>${stage}${nx.map((x) => `${x.k === 'high' ? 'High' : 'Low'} ${dayT(x.t)}${hmT(x.t)} (${x.ft.toFixed(1)} ft)`).join(' · ')}<br><small class="dim">Predicted at NOAA ${esc(tideName(st.name))}, ${st.d.toFixed(0)} nm away</small></td>`;
      el.querySelector('table').append(tr); growPop(pop);   // v147: late rows grow the popup in place, never pan the map
    });
  }).catch(() => {});
  el.addEventListener('click', (e) => {
    if (!e.target.closest('.ppSpecies')) return;
    e.preventDefault(); map.closePopup(pop);
    if (S.prod !== 'fish') document.querySelector('.prod[data-prod="fish"]').click();
    setTimeout(() => { setFishCollapsed(false); $('species').focus(); try { $('species').showPicker?.(); } catch { /* needs a fresh tap on some browsers */ } }, 150);
  });
  { // wind + seas right now, slotted in as rows once they arrive
    const tb = el.querySelector('table'), ld = document.createElement('tr');
    ld.innerHTML = '<td>Wind &amp; seas</td><td class="dim">loading…</td>'; tb.prepend(ld);
    nowConditions(lat, lng).then((r) => {
      const w = /^(\S+) (\d+ kt)/.exec(r.find((x) => x[0] === 'Wind now')?.[1] || ''), q = /^([\d.]+ ft)(?: @ (\d+ s))?/.exec(r.find((x) => x[0] === 'Seas now')?.[1] || '');
      tile('Wind', w?.[2], w?.[1]); tile('Seas', q?.[1], q?.[2]);
      if (!r.length) { ld.lastChild.textContent = 'unavailable right now'; return; }
      // v264 (round 18): 26 kt and 9 ft seas were printed as plain text with no warning
      const kt = +(w?.[2] || '0').replace(/\D/g, ''), g = +(/gusts (\d+)/.exec(r.find((x) => x[0] === 'Wind now')?.[1] || '')?.[1] || 0), ft = parseFloat(q?.[1] || '0');
      if (kt >= 20 || g >= 25 || ft >= 6) {
        const wn = document.createElement('p'); wn.className = 'pp-rough';
        wn.textContent = tx(`Rough here right now (${[kt >= 20 || g >= 25 ? `${kt} kt${g > kt ? `, gusts ${g}` : ''}` : '', ft >= 6 ? `${ft} ft seas` : ''].filter(Boolean).join(', ')}). Read the NOAA marine forecast before you go.`);
        tb.before(wn); el.querySelector('.ppNow [data-k="Wind"]')?.classList.toggle('rough', kt >= 20 || g >= 25); el.querySelector('.ppNow [data-k="Seas"]')?.classList.toggle('rough', ft >= 6);
      }
      ld.replaceWith(...r.flatMap(rowEls));
      growPop(pop);
    });
  }
  // v233 (Tyler: "it's not clear that anything happened"): Best times and the forecast open at the bottom of the box, out of
  // sight, so bring them up to the top of it and flash them once. They grow as tides arrive; stop following once you scroll.
  const showOut = (out) => {
    out.classList.remove('pp-new'); void out.offsetWidth; out.classList.add('pp-new');
    let mine = true; const box = el.closest('.leaflet-popup-content'); for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) box?.addEventListener(ev, () => { mine = false; }, { once: true, passive: true }); const c = () => el.closest('.leaflet-popup-content');
    const go = (smooth) => { const b = c(); if (!b || !mine || !out.isConnected) return; el.style.setProperty('--ppfill', `${b.clientHeight - 6}px`); const at = Math.max(0, Math.min(b.scrollTop + out.getBoundingClientRect().top - b.getBoundingClientRect().top - 6, b.scrollHeight - b.clientHeight)); b.scrollTo({ top: at, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' }); };
    el.querySelectorAll('.pp-fill').forEach((x) => x.classList.remove('pp-fill')); out.classList.add('pp-fill');
    growPop(pop); go(true); for (const ms of [700, 2600]) setTimeout(() => { growPop(pop); go(false); }, ms);
  };
  const wb = el.querySelector('.ppwx');
  wb.onclick = async () => {
    wb.disabled = true; wb.textContent = 'Loading forecast…';
    try { el.querySelector('.ppWxOut').innerHTML = `<h5 class="pp-h">${tx('Weather')}</h5>${await spotForecast(lat, lng)}`; setTimeout(() => { wb.remove(); showOut(el.querySelector('.ppWxOut')); }, 0); }
    catch (e) { wb.disabled = false; wb.textContent = `${/overloaded|busy|responding/.test(e.message) ? 'Weather service busy' : 'Forecast unavailable'}: tap to try again`; }
  };
  const bb = el.querySelector('.ppbt');
  bb.onclick = (e) => { e.stopPropagation(); bb.remove(); const o = el.querySelector('.ppBtOut'); o.innerHTML = `<h5 class="pp-h">${tx('Best times')}</h5><div></div>`; mountBestTimes(o.lastChild, lat, lng); requestAnimationFrame(() => showOut(o)); };
  el.querySelector('.ppMatch').onclick = () => matchHere(lat, lng);
  mountDrift(el, lat, lng, pop, showOut);
  el.querySelector('.pp3d').onclick = () => open3D(lat, lng, spot ? spot.name : pick ? pick.name : '');
  el.querySelector('.ppGo').onclick = () => { const n = (el.querySelector('.ppName').value || '').trim() || (title ? String(title).replace(/<[^>]+>/g, '') : 'Spot'); map.closePopup(pop); startNav([{ lat, lon: lng, name: n }], n); };
  if (spot) {
    const box = el.querySelector('.ppIcons'), ib = el.querySelector('.ppIcon'), db = el.querySelector('.ppDel');
    ib.onclick = () => { box.hidden = !box.hidden; ib.setAttribute('aria-expanded', !box.hidden); growPop(pop); if (!box.hidden) setTimeout(() => box.scrollIntoView({ block: 'nearest' }), 30); };
    box.onclick = (e) => {
      const k = e.target.closest('button')?.dataset.k; if (!k) return;
      setSpotIcon(spot, k); el.querySelector('.pp-sico').innerHTML = spotSvg(k);
      box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.k === k));
    };
    db.onclick = () => { if (!db.classList.contains('arm')) { db.classList.add('arm'); db.textContent = 'Tap again to delete'; setTimeout(() => { if (db.isConnected) { db.classList.remove('arm'); db.textContent = 'Delete spot'; } }, 4000); return; } map.closePopup(pop); deleteSpot(spot); };
  }
  // v157 (round 6: typing added to the default, saving "Spot 1ZZ UAT R6"): the box starts empty with "Spot N" as
  // the hint, a suggested name is selected on tap so typing replaces it, and Enter saves
  const nm = el.querySelector('.ppName');
  nm.onfocus = () => nm.select();
  nm.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); el.querySelector('.ppSave').click(); } };
  el.querySelector('.ppSave').onclick = () => {
    if (spot) {                                        // a spot sync may have swapped the object: rename the one in the list now
      const n = el.querySelector('.ppName').value.trim().slice(0, 80), w = S.wpts.find((x) => x.id === spot.id); if (!n || !w) return;
      el.querySelector('.ppName').blur(); if (n === w.name) return;
      w.name = spot.name = n; w.u = Date.now(); saveWpts(); el.querySelector('.pp-sname').textContent = n;
      status(`Renamed to "${n}".`); setTimeout(() => { if ($('status').textContent.startsWith('Renamed to')) status(''); }, 3000);
      return;
    }
    const name = (el.querySelector('.ppName').value || '').trim() || `Spot ${S.wpts.length + 1}`;
    const sst = sample(S.data.sst, lat, lng), z = sample(S.data.bathy, lat, lng), [ta, tb] = tds(lat, lng);
    S.wpts.push({ id: newId(), u: Date.now(), name, lat: +lat.toFixed(5), lon: +lng.toFixed(5), t: new Date().toISOString(),
      sst: sst === sst ? +sst.toFixed(1) : null, fm: z === z && z < 0 ? Math.round(-z / FATHOM) : null, td: `${S.tdPair}:${ta.toFixed(1)}/${tb.toFixed(1)}`, note: pick ? pick.note.slice(0, 500) : undefined });
    saveWpts(); map.closePopup(pop);
    if (pick) status(`Saved "${name}" to your spots.`);
  };
  pop.openOn(map);
}
// ---------- v259: drift and troll lines (Steve, a kite fisherman: "a start and stop of the kite drift or troll") ----------
// Drift: the boat moves with the surface current plus a little of the wind. Start up-current so the drift carries you across
// the spot about a third of the way in, and pick up where the water stops scoring (or after an hour with no score to go by).
// Troll: follow the temp break through the spot a few miles each way, starting at the up-current end.
const DRIFT = { layer: L.layerGroup().addTo(map), LEEWAY: 0.05, STEP: 5 };   // 5% of the wind: about 1 kt of drift in 20 kt, no drift sock
function llMove(la, lo, nmE, nmN) { return [la + nmN / 60, lo + nmE / 60 / Math.cos(la * Math.PI / 180)]; }
function clearDrift(quiet) { DRIFT.layer.clearLayers(); if (!quiet && /drift|troll/i.test($('status').textContent)) status(''); }
const driftWinds = (lat, lon) => Promise.race([nwPoint(lat, lon), new Promise((_, r) => setTimeout(() => r(new Error('slow')), 5000))]).catch(() => null);   // never wait long on wind
function driftWindAt(W, t) {
  if (!W?.hours?.length) return null; let k = 0;
  W.hours.forEach((h, i) => { if (Math.abs(h - t) < Math.abs(W.hours[k] - t)) k = i; });
  const ws = W.ws[k], wd = W.wd[k]; if (ws == null || wd == null || Math.abs(W.hours[k] - t) > 3 * 3600e3) return null;
  const to = (wd + 180) * Math.PI / 180;
  return { kt: ws, from: wd, u: ws * Math.sin(to), v: ws * Math.cos(to) };
}
async function driftWind(lat, lon, at) { return driftWindAt(await driftWinds(lat, lon), at ?? Date.now() + S.fc * 3600e3); }
// v262 (Tyler: "account for wind and tide in your drifts"): our current charts are the ocean model, which has no tide in it.
// Meteo-France SMOC (Open-Meteo marine API, hourly, 1/12 deg) is the total current, tide included. Its tidal part is each
// hour's current minus its own 25-hour average; that goes on top of our current, hour by hour. Off Nantucket it swings
// ~2 kt each way every 6 hours; in the Gulf Stream it is almost nothing.
const TIDE = new Map();
// v300 (UAT: Montauk drifts showed 0.2-0.3 kt of tide where NOAA predicts 1.8-2.7 kt off the point): close to the beach the 1/12 deg
// model smooths the tide away. Within 6 nm of a NOAA tidal current station, its predictions are the tide: max flood, max ebb and
// slack times, with the speed rising and falling on a sine between them (how the current tables are read).
let CURST = null;
const curStations = () => (CURST ||= fetch('data/cur_st.json?v=300').then((r) => (r.ok ? r.json() : [])).catch(() => []));
async function noaaTide(lat, lon) {
  if (lat < 17 || lat > 61 || lon < -170 || lon > -64) return null;
  const st = await curStations(); let best = null, bd = 6;
  for (const s of st) { if (Math.abs(s[1] - lat) > 0.12) continue; const d = rangeBearing([lat, lon], [s[1], s[2]])[0]; if (d < bd) { bd = d; best = s; } }
  if (!best) return null;
  const b = new Date(Date.now() - 864e5), ymd = `${b.getUTCFullYear()}${String(b.getUTCMonth() + 1).padStart(2, '0')}${String(b.getUTCDate()).padStart(2, '0')}`;
  const r = await fetch(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=${best[0]}&product=currents_predictions&begin_date=${ymd}&range=216&interval=MAX_SLACK&units=english&time_zone=gmt&format=json&application=breakline`);
  const cp = r.ok ? (await r.json())?.current_predictions?.cp : null; if (!cp?.length) return null;
  const ev = cp.map((e) => ({ t: Date.parse(e.Time.replace(' ', 'T') + 'Z'), v: +e.Velocity_Major || 0, fd: e.meanFloodDir, ed: e.meanEbbDir })).filter((e) => e.t === e.t).sort((a, c) => a.t - c.t);
  if (ev.length < 4) return null;
  const t0 = Math.ceil(ev[0].t / 3600e3) * 3600e3, n = Math.floor((ev[ev.length - 1].t - t0) / 3600e3) + 1, t = [], u = new Float32Array(n), v = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const tm = t0 + i * 3600e3; t.push(tm); while (j < ev.length - 2 && ev[j + 1].t <= tm) j++;
    const a = ev[j], c = ev[j + 1], w = clamp((tm - a.t) / ((c.t - a.t) || 1), 0, 1);
    const s = a.v === 0 ? c.v * Math.sin(w * Math.PI / 2) : c.v === 0 ? a.v * Math.cos(w * Math.PI / 2) : a.v + (c.v - a.v) * (1 - Math.cos(w * Math.PI)) / 2;
    const dir = (s >= 0 ? (a.fd ?? c.fd) : (a.ed ?? c.ed)) * Math.PI / 180, k = Math.abs(s); if (!(dir === dir)) { u[i] = v[i] = NaN; continue; }
    u[i] = k * Math.sin(dir); v[i] = k * Math.cos(dir);
  }
  return { t, u, v, st: best[0] };
}
function tideAt(lat, lon) {
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`, nk = `n${lat.toFixed(2)},${lon.toFixed(2)}`;
  if (!TIDE.has(nk)) { const m = smocTide(lat, lon, key);       // both at once: never more than the 5 s the model alone could take
    TIDE.set(nk, Promise.race([noaaTide(lat, lon), new Promise((z) => setTimeout(() => z(null), 4500))]).catch(() => null).then((x) => x || m).then((x) => { if (!x) TIDE.delete(nk); return x; })); }
  return TIDE.get(nk);
}
function smocTide(lat, lon, key) {
  if (!TIDE.has(key)) TIDE.set(key, Promise.race([
    fetch(`https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=ocean_current_velocity,ocean_current_direction&past_days=1&forecast_days=7&timezone=GMT&cell_selection=sea`)
      .then((r) => (r.ok ? r.json() : null)).then((d) => {
        const h = d?.hourly; if (!h?.time?.length) return null;
        const n = h.time.length, t = h.time.map((x) => Date.parse(x + 'Z')), u = new Float32Array(n).fill(NaN), v = new Float32Array(n).fill(NaN);
        for (let i = 0; i < n; i++) { const s = h.ocean_current_velocity[i], a = h.ocean_current_direction[i]; if (s == null || a == null) continue; const kt = s / 1.852, r = a * Math.PI / 180; u[i] = kt * Math.sin(r); v[i] = kt * Math.cos(r); }
        const tu = new Float32Array(n).fill(NaN), tv = new Float32Array(n).fill(NaN);
        for (let i = 0; i < n; i++) { let su = 0, sv = 0, c = 0; for (let j = Math.max(0, i - 12); j <= Math.min(n - 1, i + 12); j++) if (u[j] === u[j]) { su += u[j]; sv += v[j]; c++; } if (c >= 19 && u[i] === u[i]) { tu[i] = u[i] - su / c; tv[i] = v[i] - sv / c; } }
        return { t, u: tu, v: tv };
      }),
    new Promise((z) => setTimeout(() => z(null), 5000))]).catch(() => null).then((x) => { if (!x) TIDE.delete(key); return x; }));
  return TIDE.get(key);
}
function tideVec(T, ms) {                                        // the tidal current at that time, kt east and north
  if (!T) return null; const f = (ms - T.t[0]) / 3600e3, i = Math.floor(f); if (!(i >= 0 && i < T.t.length - 1)) return null;
  const w = f - i, a = [T.u[i], T.v[i]], b = [T.u[i + 1], T.v[i + 1]]; if (!(a[0] === a[0] && b[0] === b[0])) return null;
  return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
}
// o: t = when (for the wind), up = minutes up-current to start, max = longest drift in minutes, grid = fish scores to stop on (null: time only)
async function planDrift(lat, lon, o = {}) {
  if (!S.fc && !S.data.curb && !S.data.hf) { try { S.data.curb = await preCurrents(preZoneAt(L.latLng(lat, lon))); } catch (e) { /* none saved here */ } }
  const c0 = curAt(lat, lon); if (!c0) return { err: tx('No current reading here, so I can\'t work out the drift. Try a spot farther offshore.') };
  const t0 = o.t ?? Date.now() + S.fc * 3600e3, UP = o.up ?? 20, MAX = o.max ?? 120;
  const [W, TD] = await Promise.all([driftWinds(lat, lon), tideAt(lat, lon)]);    // both cached, both capped at 5 s
  // the drift starts at t0 at the start point and reaches the spot UP minutes later; wind and tide are read for each step's time
  const vel = (la, lo, ms) => { const c = curAt(la, lo); if (!c) return null; let u = c[0] * 1.94384, v = c[1] * 1.94384; const w = driftWindAt(W, ms), td = tideVec(TD, ms);
    if (w) { u += DRIFT.LEEWAY * w.u; v += DRIFT.LEEWAY * w.v; } if (td) { u += td[0]; v += td[1]; } return [u, v]; };
  const dry = (la, lo) => { const z = sample(S.data.bathy, la, lo); return z === z && z > -2; };
  const step = (p, sgn, ms) => { const w = vel(p[0], p[1], ms); if (!w) return null; const h = DRIFT.STEP / 60 * sgn; const q = llMove(p[0], p[1], w[0] * h, w[1] * h); return dry(q[0], q[1]) ? null : q; };
  const tAt = t0 + UP * 60e3, v0 = vel(lat, lon, tAt), kt = Math.hypot(...v0), wind = driftWindAt(W, tAt), tide = tideVec(TD, tAt);
  // walk back up-current for the start
  let st = [lat, lon]; for (let m = 0; m < UP; m += DRIFT.STEP) { const q = step(st, -1, tAt - m * 60e3); if (!q) break; st = q; }
  const fish = o.grid !== undefined ? o.grid : S.data.fish && ['fish', 'ana'].includes(S.prod) ? S.data.fish : null, s0 = fish ? sample(fish, lat, lon) : NaN;
  const pts = [st]; let p = st, why = 'time';
  for (let m = DRIFT.STEP; m <= MAX; m += DRIFT.STEP) {
    const q = step(p, 1, t0 + (m - DRIFT.STEP / 2) * 60e3); if (!q) { why = 'edge'; break; }
    pts.push(q); p = q;
    if (m >= UP + 10) {
      if (s0 === s0) { const s = sample(fish, q[0], q[1]); if (!(s === s) || s < Math.max(40, s0 - 15)) { why = 'water'; break; } }
      else if (m >= Math.min(60, MAX)) break;
    }
  }
  const mins = (pts.length - 1) * DRIFT.STEP;
  return { kind: 'drift', pts, mins, kt, dir: (Math.atan2(v0[0], v0[1]) * 180 / Math.PI + 360) % 360, cur: Math.hypot(c0[0], c0[1]) * 1.94384, curTo: (Math.atan2(c0[0], c0[1]) * 180 / Math.PI + 360) % 360, wind, tide: tide ? { kt: Math.hypot(...tide), to: (Math.atan2(tide[0], tide[1]) * 180 / Math.PI + 360) % 360 } : null, tideIn: !!TD, why, scored: s0 === s0 };
}
function planTroll(lat, lon) {
  const g = lineGrid('tl') || S.fishT || S.data.sst; if (!g) return { err: tx('No water temp here to find the break on.') };
  const d = 0.03, T = (la, lo) => sample(g, la, lo);
  const grad = (la, lo) => { const nmy = d * 60, nmx = d * 60 * Math.cos(la * Math.PI / 180); const gx = (T(la, lo + d) - T(la, lo - d)) / (2 * nmx), gy = (T(la + d, lo) - T(la - d, lo)) / (2 * nmy); return gx === gx && gy === gy ? [gx, gy] : null; };
  const g0 = grad(lat, lon); if (!g0 || Math.hypot(...g0) < 0.08) return { err: tx('No clear temp break right here, so there is no line to follow. Troll a wide pattern instead, or tap closer to a break.') };
  const run = (sgn) => { const out = []; let p = [lat, lon], dir = [-g0[1] * sgn, g0[0] * sgn];
    for (let k = 0; k < 16; k++) {             // up to 4 nm each way, in quarter miles
      const gr = grad(p[0], p[1]); if (!gr || Math.hypot(...gr) < 0.05) break;
      let t = [-gr[1], gr[0]]; if (t[0] * dir[0] + t[1] * dir[1] < 0) t = [-t[0], -t[1]];
      const n = Math.hypot(...t); dir = [t[0] / n, t[1] / n];
      const q = llMove(p[0], p[1], dir[0] * 0.25, dir[1] * 0.25); const z = sample(S.data.bathy, q[0], q[1]); if (z === z && z > -2) break;
      out.push(q); p = q; }
    return out; };
  let pts = [...run(-1).reverse(), [lat, lon], ...run(1)];
  if (pts.length < 5) return { err: tx('The break is too short here to make a trolling run. Troll a wide pattern instead.') };
  const c = curAt(pts[0][0], pts[0][1]), a = pts[0], b = pts[pts.length - 1];
  if (c) { const ab = [(b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]]; if (ab[0] * c[0] + ab[1] * c[1] < 0) pts = pts.reverse(); }   // start at the up-current end, so a stop on fish drifts you back along the line
  let nm = 0; for (let i = 1; i < pts.length; i++) nm += rangeBearing(pts[i - 1], pts[i])[0];
  return { kind: 'troll', pts, nm, t0: T(lat, lon), up: !!c };
}
function drawDrift(r) {
  clearDrift(true);
  const col = r.kind === 'drift' ? '#ffd23f' : '#5ad1ff';
  L.polyline(r.pts, { color: '#000', weight: 7, opacity: 0.7, interactive: false }).addTo(DRIFT.layer);
  L.polyline(r.pts, { color: col, weight: 3.5, dashArray: r.kind === 'drift' ? '8 6' : null, interactive: false }).addTo(DRIFT.layer);
  // v285 (Tyler: "allow me to click on the troll / drift line to remove it"): a wide, invisible tap target along the line
  L.polyline(r.pts, { color: '#000', weight: 24, opacity: 0, bubblingMouseEvents: false, className: 'drift-hit' })
    .on('click', (e) => {
      const b = document.createElement('div');
      b.innerHTML = `<button type="button" class="btn">${tx(r.kind === 'drift' ? 'Remove drift line' : 'Remove troll line')}</button>`;
      b.firstChild.onclick = () => { map.closePopup(); clearDrift(); };
      L.popup({ closeButton: true, autoPan: false }).setLatLng(e.latlng).setContent(b).openOn(map);
    }).addTo(DRIFT.layer);
  const dot = (p, c, txt) => L.circleMarker(p, { radius: 7, color: '#000', weight: 2, fillColor: c, fillOpacity: 1 }).bindTooltip(txt, { permanent: true, direction: 'right', offset: [8, 0], className: 'wpt-label' }).addTo(DRIFT.layer);
  // a dot every 15 min; a time on it only when it is at least half a mile from the last one labeled, so a slow drift doesn't pile up
  if (r.kind === 'drift') { let last = r.pts[0];
    for (let i = 15 / DRIFT.STEP; i < r.pts.length - 1; i += 15 / DRIFT.STEP) {
      const m = L.circleMarker(r.pts[i], { radius: 3, color: '#000', weight: 1, fillColor: col, fillOpacity: 1, interactive: false }).addTo(DRIFT.layer);
      if (rangeBearing(last, r.pts[i])[0] >= 0.5 && rangeBearing(r.pts[i], r.pts[r.pts.length - 1])[0] >= 0.5) { last = r.pts[i]; m.bindTooltip(`${i * DRIFT.STEP} min`, { permanent: true, direction: 'left', offset: [-5, 0], className: 'wpt-label' }); }
    } }
  dot(r.pts[0], '#3ce07a', tx('Start'));
  dot(r.pts[r.pts.length - 1], '#ff5a5a', tx(r.kind === 'drift' ? 'Pick up' : 'End'));
  { const m = tx(r.kind === 'drift' ? 'Drift line on the chart. Tap here to clear it.' : 'Troll line on the chart. Tap here to clear it.');
    ST.hold = 0; status(m, false, () => clearDrift()); ST.hold = Date.now() + 12000; ST.holdMsg = m; }   // v306: a chart finishing used to wipe it at once
}
function driftHtml(r) {
  const a = r.pts[0], b = r.pts[r.pts.length - 1];
  if (r.kind === 'troll') return `<p>${tx('Follow the {t} break for about {n} nm. Start at the green dot, the up-current end, and troll to the red one.', { t: `${Math.round(r.t0)}°F`, n: r.nm.toFixed(1) })}</p>`
    + `<p class="drf-ll">${tx('Start')}: ${posTxt(a[0], a[1])}<br>${tx('End')}: ${posTxt(b[0], b[1])}</p>`;
  const why = r.why === 'water' ? tx('Pick up there: past it the water scores lower.') : r.why === 'edge' ? tx('Pick up there: the drift runs into shallow water or out of current readings.') : tx(r.scored ? 'Pick up there: it is still good water, but after 2 hours run back up and start again.' : 'Pick up after about an hour, then run back up to the start.');
  return `<p>${tx('You drift about {k} kt toward {d} ({b}°T).', { k: r.kt.toFixed(1), d: dir8(r.dir), b: Math.round(r.dir) })} ${r.kt < 0.3 ? tx('That is very little drift, so bump the motor or let the kites pull you across the spot.') : ''}</p>`
    + `<p>${tx('Start at the green dot, up-current, so the drift carries you over this spot. The drift takes about {m} min.', { m: r.mins })} ${why}</p>`
    + `<p class="drf-ll">${tx('Start')}: ${posTxt(a[0], a[1])}<br>${tx('Pick up')}: ${posTxt(b[0], b[1])}</p>`
    + `<small>${tx('Current {c} kt toward {cd}', { c: r.cur.toFixed(1), cd: dir8(r.curTo) })}${r.wind ? ` · ${tx('wind {w} kt from {wd}', { w: Math.round(r.wind.kt), wd: dir8(r.wind.from) })}` : ` · ${tx('no wind forecast, current only')}`}${r.tide ? ` · ${r.tide.kt < 0.15 ? tx('little tide') : tx('tide {t} kt toward {td}', { t: r.tide.kt.toFixed(1), td: dir8(r.tide.to) })}` : r.tideIn ? '' : ` · ${tx('no tide reading')}`}. ${tx('Assumes a boat that drifts about 1 kt in 20 kt of wind. A drift sock slows it.')}</small>`;
}
function mountDrift(el, lat, lng, pop, showOut) {
  const out = el.querySelector('.ppDrOut'), btn = el.querySelector('.ppDrift');
  const go = async (kind) => {
    out.innerHTML = `<h5 class="pp-h">${tx(kind === 'drift' ? 'Drift line' : 'Troll line')}</h5><p>${tx('Working it out…')}</p>`; btn?.remove();
    const r = kind === 'drift' ? await planDrift(lat, lng) : planTroll(lat, lng);
    if (!out.isConnected) return;
    const other = kind === 'drift' ? 'troll' : 'drift';
    out.innerHTML = `<h5 class="pp-h">${tx(kind === 'drift' ? 'Drift line' : 'Troll line')}</h5>${r.err ? `<p>${esc(r.err)}</p>` : driftHtml(r)}<div class="pp-btns">${r.err ? '' : `<button type="button" class="drSave">${tx('Save start and end as spots')}</button>`}<button type="button" class="drOther">${tx(other === 'drift' ? 'Drift line instead' : 'Troll line instead')}</button></div>`;
    if (!r.err) {
      drawDrift(r);
      out.querySelector('.drSave').onclick = (e) => {
        const nm = (el.querySelector('.ppName')?.value || '').trim() || tx(kind === 'drift' ? 'Drift' : 'Troll'), now = new Date().toISOString();
        [[r.pts[0], tx('start')], [r.pts[r.pts.length - 1], tx(kind === 'drift' ? 'pick up' : 'end')]].forEach(([p, w]) => S.wpts.push({ id: newId(), u: Date.now(), name: `${nm} ${w}`.slice(0, 80), lat: +p[0].toFixed(5), lon: +p[1].toFixed(5), t: now }));
        saveWpts(); e.target.disabled = true; e.target.textContent = tx('Saved to your spots');
      };
    }
    out.querySelector('.drOther').onclick = () => go(other);
    requestAnimationFrame(() => showOut(out));
  };
  if (btn) btn.onclick = (e) => { e.stopPropagation(); go('drift'); };
}
// ---------- Route: tap points to plan a run (legs, bearings, time, fuel), drag them to adjust, save it, then Go ----------
const BOAT = { kts: 25, gph: 0, ...store.get('boat', {}) };
const MEAS = { on: false, pts: [], layer: L.layerGroup().addTo(map), legs: L.layerGroup().addTo(map), name: '', id: null };
const MeasureCtl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn measure-btn');
    b.title = 'Plan a route / measure distance'; b.setAttribute('aria-label', 'Plan a route or measure distance'); b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M3 17 17 3l4 4L7 21z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2" stroke="currentColor" stroke-width="1.6"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => { MEAS.on = !MEAS.on; if (!MEAS.on) clearMeasure(); b.classList.toggle('on', MEAS.on); $('measureBar').hidden = !MEAS.on; drawMeasure(); };
    MEAS.btn = b; return b;
  },
});
new MeasureCtl().addTo(map);
function clearMeasure() { MEAS.pts = []; MEAS.name = ''; MEAS.id = null; MEAS.layer.clearLayers(); MEAS.legs.clearLayers(); drawMeasure(); }
const hm = (h) => { const m = Math.round(h * 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const routeLen = (p) => { let t = 0; for (let i = 1; i < p.length; i++) t += rangeBearing(p[i - 1], p[i])[0]; return t; };
const runTxtFor = (nm) => `${hm(nm / BOAT.kts)} at ${BOAT.kts} kt${BOAT.gph ? ` · ~${Math.round(nm / BOAT.kts * BOAT.gph)} gal` : ''}`;
function drawMeasure() {
  MEAS.layer.clearLayers();
  MEAS.pts.forEach((pt, i) => {
    const m = L.marker(pt, { draggable: true, title: pt[2] || `Point ${i + 1}`, icon: L.divIcon({ className: '', html: `<div class="rt-pt">${i + 1}</div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(MEAS.layer);
    m.on('drag', (e) => { const ll = e.target.getLatLng(); MEAS.pts[i] = [ll.lat, ll.lng]; drawLegs(); });
    m.on('dragend', () => drawMeasure());
  });
  drawLegs();
}
// v230: on a phone a short leg's label sat on its own points; a leg too short to hold it gets the label beside the line
const legShift = (a, b) => {
  const A = map.latLngToContainerPoint(a), B = map.latLngToContainerPoint(b), dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
  if (Math.abs(dx) / len * 62 + Math.abs(dy) / len * 12 + 12 < len / 2) return '';
  let ux = -dy / len, uy = dx / len; if (ux < 0) { ux = -ux; uy = -uy; }
  const room = Math.max(0, map.getSize().x - 60 - (A.x + B.x) / 2), x = Math.min(ux * 72, room), y = uy * 24 + (x < ux * 72 ? (uy < 0 ? -22 : 22) : 0);      // near the right edge: less across, more down
  return ` style="margin-left:${Math.round(x)}px;margin-top:${Math.round(y)}px"`;
};
map.on('zoomend', () => { if (MEAS.on) drawLegs(); });
function drawLegs() {
  MEAS.legs.clearLayers();
  const p = MEAS.pts, ll = p.map((x) => [x[0], x[1]]);
  if (p.length > 1) {
    L.polyline(ll, { color: '#000', weight: 5, opacity: 0.7, interactive: false }).addTo(MEAS.legs);
    L.polyline(ll, { color: '#ffd23f', weight: 2.5, dashArray: '8 6', interactive: false }).addTo(MEAS.legs);
  }
  for (let i = 1; i < p.length; i++) {
    const [d, b] = rangeBearing(p[i - 1], p[i]), mid = [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2];
    L.marker(mid, { interactive: false, icon: L.divIcon({ className: '', html: `<div class="meas-lbl"${legShift(p[i - 1], p[i])}>${d.toFixed(1)} nm · ${Math.round(b)}°T</div>`, iconSize: [0, 0] }) }).addTo(MEAS.legs);
  }
  const total = routeLen(p);
  $('measureTxt').innerHTML = !p.length ? 'Tap the chart to drop points (they snap to your spots and ports)' : p.length === 1 ? 'Tap the next point'
    : `<b>${total.toFixed(1)} nm</b> · ${p.length - 1} leg${p.length > 2 ? 's' : ''} · ${runTxtFor(total)} · there by ${clock(Date.now() + total / BOAT.kts * 3600e3)} if you leave now`;
  $('rtGo').disabled = !p.length; $('rtSave').disabled = p.length < 2; $('measureUndo').disabled = !p.length;
}
// a tap near one of your spots or a port snaps to it and takes its name
function routeTap(latlng) {
  const at = map.latLngToContainerPoint(latlng), near = (la, lo) => at.distanceTo(map.latLngToContainerPoint([la, lo])) < 16;
  const w = S.wpts.find((x) => near(x.lat, x.lon)), pt = w ? [w.lat, w.lon, w.name] : (() => { const q = PORTS.find((x) => near(x[1], x[2])); return q ? [q[1], q[2], q[0]] : [latlng.lat, latlng.lng]; })();
  MEAS.pts.push(pt); drawMeasure();
}
function openRoute(r) {
  MEAS.on = true; MEAS.btn.classList.add('on'); $('measureBar').hidden = false;
  MEAS.pts = r.pts.map((x) => x.slice()); MEAS.name = r.name; MEAS.id = r.id; drawMeasure();
  if (MEAS.pts.length) map.fitBounds(L.latLngBounds(MEAS.pts.map((x) => [x[0], x[1]])).pad(0.2));
  // v306 (round 21): a saved day plan says what the forecast for its day is now, "We'd stay in" included
  const ymd = /^\S.*?(\d{4}-\d\d-\d\d)/.exec(r.name || '')?.[1];
  if (ymd && typeof olLoad === 'function') Promise.race([olLoad().catch(() => null), new Promise((ok) => setTimeout(ok, 6000))]).then((o) => {
    const w = o?.days?.find((x) => x.ymd === ymd); if (!w || MEAS.id !== r.id) return;
    const t = `${w.cls === 'poor' ? `${tx("We'd stay in.")} ` : ''}${w.warn ? `NOAA ${w.warn}. ` : ''}${tx(w.label)}: ${BLOutlook.seasTxt(w)} · ${BLOutlook.windTxt(w)} (${o.port})`;
    status(t, w.cls === 'poor'); setTimeout(() => { if ($('status').textContent === t) status(''); }, 12000);
  });
}
$('rtKts').value = BOAT.kts; $('rtGph').value = BOAT.gph || '';
$('rtKts').onchange = () => { BOAT.kts = clamp(+$('rtKts').value || 25, 3, 80); $('rtKts').value = BOAT.kts; store.set('boat', BOAT); drawLegs(); drawRoutes(); navUpdate(); };
$('rtGph').onchange = () => { BOAT.gph = clamp(+$('rtGph').value || 0, 0, 400); store.set('boat', BOAT); drawLegs(); drawRoutes(); };
$('rtHome').onclick = () => {
  const h = portRow(S.home); if (!h) return;
  if (!(MEAS.pts[0] && MEAS.pts[0][2] === h[0])) MEAS.pts.unshift([h[1], h[2], h[0]]);
  drawMeasure();
};
$('measureUndo').onclick = () => { MEAS.pts.pop(); drawMeasure(); };
$('measureClear').onclick = () => clearMeasure();
$('measureDone').onclick = () => { MEAS.on = false; clearMeasure(); MEAS.btn.classList.remove('on'); $('measureBar').hidden = true; };
$('rtSave').onclick = () => {
  const last = MEAS.pts[MEAS.pts.length - 1], def = MEAS.name || `${MEAS.pts[0][2] || 'Route'} to ${last[2] || `point ${MEAS.pts.length}`}`;
  const name = (prompt('Name this route', def) || '').trim(); if (!name) return;
  const r = { id: MEAS.id || newId(), name: name.slice(0, 80), pts: MEAS.pts.map((x) => [+x[0].toFixed(5), +x[1].toFixed(5), ...(x[2] ? [String(x[2]).slice(0, 60)] : [])]), t: new Date().toISOString() };
  const i = ROUTES.findIndex((x) => x.id === r.id); if (i >= 0) ROUTES[i] = r; else ROUTES.unshift(r);
  MEAS.id = r.id; MEAS.name = r.name; saveRoutes(); status(`Saved route "${r.name}" (Spots > Routes).`); setTimeout(() => status(''), 4000);
};
$('rtGo').onclick = () => {
  const pts = MEAS.pts.map((x, i) => ({ lat: x[0], lon: x[1], name: x[2] || `Point ${i + 1}` })), name = MEAS.name || 'Route';
  $('measureDone').click(); startNav(pts, name);
};

// Saved routes (Spots drawer)
const ROUTES = store.get('routes', []);
function saveRoutes() { store.set('routes', ROUTES); drawRoutes(); }
function drawRoutes() {
  $('rCount').textContent = ROUTES.length ? `(${ROUTES.length})` : '';
  $('rList').innerHTML = ROUTES.map((r, i) => { const d = routeLen(r.pts); return `<li data-i="${i}"><b>${hesc(r.name)}</b><small>${d.toFixed(1)} nm · ${r.pts.length} points · ${runTxtFor(d)}</small>
    <span class="r-btns"><button data-a="go">Go</button><button data-a="edit" class="ghost">Show / edit</button><button data-a="gpx" class="ghost">GPX</button><button data-a="del" class="ghost" title="Delete">&times;</button></span></li>`; }).join('')
    || '<p class="hint">None yet. Plan one with the ruler button on the map, then Save.</p>';
}
$('rList').onclick = (e) => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const i = +b.closest('li').dataset.i, r = ROUTES[i]; if (!r) return;
  const closeDrawer = () => { $('wpts').hidden = true; $('btnWpts').classList.remove('open'); };
  if (b.dataset.a === 'go') { closeDrawer(); startNav(r.pts.map((x, k) => ({ lat: x[0], lon: x[1], name: x[2] || `Point ${k + 1}` })), r.name); }
  if (b.dataset.a === 'edit') { closeDrawer(); openRoute(r); }
  if (b.dataset.a === 'del' && confirm(`Delete the route "${r.name}"?`)) { ROUTES.splice(i, 1); saveRoutes(); }
  if (b.dataset.a === 'gpx') {
    const x = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Breakline" xmlns="http://www.topografix.com/GPX/1/1">\n<rte><name>${x(r.name)}</name>\n${r.pts.map((p, k) => `  <rtept lat="${p[0]}" lon="${p[1]}"><name>${x(p[2] || `WP${k + 1}`)}</name></rtept>`).join('\n')}\n</rte>\n</gpx>\n`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
    a.download = `${r.name.replace(/[^\w-]+/g, '-').slice(0, 40) || 'route'}.gpx`; a.click();
  }
};
drawRoutes();

// ---------- Navigate: steer to a spot, or run a route leg by leg, from your GPS ----------
const NAV = { on: false, pts: [], i: 0, from: null, name: '', armed: false, layer: L.layerGroup().addTo(map), lock: null };
function startNav(pts, name) {
  if (!pts.length) return;
  Object.assign(NAV, { on: true, pts, name, i: pts.length > 1 ? 1 : 0, from: pts.length > 1 ? [pts[0].lat, pts[0].lon] : (ME.pos ? ME.pos.slice() : null), armed: false });
  // a route that starts where you already are skips ahead; one that starts somewhere else steers you to its start first
  if (pts.length > 1 && ME.pos && rangeBearing(ME.pos, [pts[0].lat, pts[0].lon])[0] > 1) { NAV.i = 0; NAV.from = ME.pos.slice(); }
  map.closePopup();
  document.body.classList.add('navigating'); $('navPanel').hidden = false;
  if (ME.watch == null) { startLocate(); } else { ME.follow = true; }
  paintLocate(); navLock(); navUpdate();
  const ll = pts.map((p) => [p.lat, p.lon]).concat(ME.pos ? [ME.pos] : []);
  if (ll.length > 1) map.fitBounds(L.latLngBounds(ll).pad(0.15)); else map.setView(ll[0], Math.max(map.getZoom(), 10));
}
function stopNav() {
  NAV.on = false; NAV.layer.clearLayers(); $('navPanel').hidden = true; document.body.classList.remove('navigating');
  if (NAV.lock) { NAV.lock.release().catch(() => {}); NAV.lock = null; }
}
async function navLock() {
  try { if ('wakeLock' in navigator && NAV.on && !NAV.lock) { NAV.lock = await navigator.wakeLock.request('screen'); NAV.lock.addEventListener('release', () => { NAV.lock = null; }); } } catch (e) { /* not allowed right now */ }
}
document.addEventListener('visibilitychange', () => { if (NAV.on && document.visibilityState === 'visible') navLock(); });
// cross-track: how far off the line from the leg start to the mark you are (+ = right of it), nm
function xte(a, b, p) {
  const R = 3440.065, [d13, b13] = rangeBearing(a, p), b12 = rangeBearing(a, b)[1];
  return Math.asin(Math.sin(d13 / R) * Math.sin((b13 - b12) * Math.PI / 180)) * R;
}
function navGoto(i) {
  NAV.i = clamp(i, 0, NAV.pts.length - 1); NAV.armed = false;
  NAV.from = NAV.i > 0 ? [NAV.pts[NAV.i - 1].lat, NAV.pts[NAV.i - 1].lon] : (ME.pos ? ME.pos.slice() : null);
  navUpdate();
}
function navUpdate() {
  if (!NAV.on) return;
  const t = NAV.pts[NAV.i], tp = [t.lat, t.lon], me = ME.pos, multi = NAV.pts.length > 1;
  if (me && !NAV.from) NAV.from = me.slice();
  const [dtw, brg] = me ? rangeBearing(me, tp) : [NaN, NaN];
  // arrival: within 0.1 nm, once you've been more than 0.2 nm away (so a MOB mark doesn't "arrive" the moment it's dropped)
  if (me && dtw > 0.2) NAV.armed = true;
  if (me && NAV.armed && dtw < 0.1) {
    navigator.vibrate?.([300, 150, 300]);
    if (NAV.i < NAV.pts.length - 1) { status(`At ${t.name}. Next: ${NAV.pts[NAV.i + 1].name}`); setTimeout(() => status(''), 6000); navGoto(NAV.i + 1); return; }
    status(`You're at ${t.name}.`); setTimeout(() => status(''), 8000); stopNav(); return;
  }
  NAV.layer.clearLayers();
  const rest = NAV.pts.slice(NAV.i).map((p) => [p.lat, p.lon]);
  if (multi) L.polyline(NAV.pts.map((p) => [p.lat, p.lon]), { color: '#e040fb', weight: 2, opacity: 0.35, dashArray: '6 6', interactive: false }).addTo(NAV.layer);
  if (rest.length > 1) L.polyline(rest, { color: '#e040fb', weight: 2.5, opacity: 0.8, dashArray: '8 6', interactive: false }).addTo(NAV.layer);
  const leg = me ? [me, tp] : NAV.from ? [NAV.from, tp] : null;
  if (leg) { L.polyline(leg, { color: '#000', weight: 6, opacity: 0.55, interactive: false }).addTo(NAV.layer); L.polyline(leg, { color: '#e040fb', weight: 3.5, interactive: false }).addTo(NAV.layer); }
  L.marker(tp, { interactive: false, icon: L.divIcon({ className: '', html: '<div class="nav-tgt"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) })
    .bindTooltip(t.name, { permanent: true, direction: 'right', offset: [10, 0], className: 'wpt-label' }).addTo(NAV.layer);
  // the numbers
  const sog = ME.speed != null ? ME.speed * 1.94384 : NaN, cog = ME.heading, moving = sog > 1.5 && cog != null;
  let left = me ? dtw : NaN; for (let k = NAV.i + 1; k < NAV.pts.length; k++) left += rangeBearing([NAV.pts[k - 1].lat, NAV.pts[k - 1].lon], [NAV.pts[k].lat, NAV.pts[k].lon])[0];
  const v = sog > 2 ? sog : BOAT.kts, eta = (nm) => `${clock(Date.now() + nm / v * 3600e3)}`;
  $('nvTo').textContent = `${NAV.name && NAV.name !== t.name ? `${NAV.name} · ` : ''}To ${t.name}${multi ? ` (${NAV.i + 1} of ${NAV.pts.length})` : ''}`;
  $('nvDtw').innerHTML = me ? `${dtw < 10 ? dtw.toFixed(2) : dtw.toFixed(1)}<em>nm</em>` : '&ndash;';
  $('nvBrg').innerHTML = me ? `${String(Math.round(brg) % 360).padStart(3, '0')}°<em>T</em>` : '&ndash;';
  $('nvEta').innerHTML = me ? `${eta(dtw)}<em>${hm(dtw / v)}</em>` : '&ndash;';
  const sub = [];
  if (!me) sub.push(ME.watch == null ? 'Turn on your location to navigate' : 'Waiting for a GPS fix…');
  else {
    if (moving) {
      const diff = ((brg - cog + 540) % 360) - 180;
      if (Math.abs(diff) >= 4) sub.push(`<span class="turn">${diff < 0 ? `&#9664; ${Math.round(-diff)}° left` : `${Math.round(diff)}° right &#9654;`}</span>`);
      else sub.push('<span class="turn">On course</span>');
    }
    sub.push(`SOG ${sog === sog ? sog.toFixed(1) : '–'} kt`, `COG ${cog != null && sog > 1 ? `${String(Math.round(cog) % 360).padStart(3, '0')}°T` : '–'}`);
    if (NAV.from && rangeBearing(NAV.from, tp)[0] > 0.3) { const x = xte(NAV.from, tp, me); if (Math.abs(x) >= 0.05) sub.push(`${Math.abs(x).toFixed(2)} nm ${x > 0 ? 'right' : 'left'} of the line`); }
    if (multi && NAV.i < NAV.pts.length - 1) sub.push(`Route: ${left.toFixed(1)} nm, done ${eta(left)}`);
    if (sog !== sog || sog <= 2) sub.push(`times at ${BOAT.kts} kt`);
  }
  $('nvSub').innerHTML = sub.join(' · ');
  $('nvPrev').disabled = NAV.i === 0; $('nvNext').disabled = NAV.i >= NAV.pts.length - 1;
}
$('nvClose').onclick = () => stopNav();
$('nvPrev').onclick = () => navGoto(NAV.i - 1);
$('nvNext').onclick = () => navGoto(NAV.i + 1);
$('nvMob').onclick = () => mob();
function mob() {
  if (!ME.pos) {
    status('MOB needs a GPS fix: turn on your location and wait for the arrow.', true);
    if (ME.watch == null) { startLocate(); paintLocate(); }
    return;
  }
  const t = new Date(), name = `MOB ${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  S.wpts.push({ id: newId(), u: Date.now(), name, lat: +ME.pos[0].toFixed(5), lon: +ME.pos[1].toFixed(5), t: t.toISOString(), note: 'Man overboard mark' });
  saveWpts(); navigator.vibrate?.([500, 200, 500]);
  startNav([{ lat: ME.pos[0], lon: ME.pos[1], name }], name);
  map.setView(ME.pos, Math.max(map.getZoom(), 13));
  status(`${name} marked and saved to your spots. Steering back to it.`);
}

map.on('click', (e) => {
  if ((e.originalEvent?.composedPath?.() || [e.originalEvent?.target]).some((n) => n?.classList?.contains('leaflet-popup') || n?.classList?.contains('leaflet-control'))) return;   // v143/v148: a tap on a popup button is not a tap on the chart, even if the button is gone by now
  if (TRIP.pinning) return;                       // Track my day: this tap places a catch
  if (MEAS.on) { routeTap(e.latlng); return; }
  const eh = ANA_HIT.find((h) => e.containerPoint.x >= h.b[0] && e.containerPoint.x <= h.b[2] && e.containerPoint.y >= h.b[1] && e.containerPoint.y <= h.b[3]);
  if (eh) { eddyJump(eh.e); return; }
  const pk = pickAt(e.containerPoint); if (pk) { openPick(pk); return; }
  openReading(e.latlng);
});

// Waypoints
const wLayer = L.layerGroup().addTo(map);
// v213 (Tyler): tap a saved spot for its card, and give it its own icon. Icons are kept by spot id and travel with the settings.
// key: [name, GPX symbol, drawing]
const SPOT_ICON = {
  pin: ['Diamond', '', '<path d="M12 4.5 19.5 12 12 19.5 4.5 12Z"/>'],
  fish: ['Fish', 'Fishing Hot Spot Facility', '<path d="M2 12C5 6.5 11 5.5 16 10l5.5-4v12L16 14C11 18.500 5 17.500 2 12Z"/><circle cx="7" cy="11" r="1.200" fill="#111" stroke="none"/>'],
  wreck: ['Wreck', 'Shipwreck', '<path d="M2.500 13.500 21.500 10l-3.500 9.500H7Z"/><path d="M11 11.500 9.500 3l7 5.500"/>'],
  reef: ['Reef', 'Reef', '<path d="M2.500 19.500c0-4 3-4.500 3.500-8.500 .5-4.500 5-4.500 5.500-.5 1.500-3 5-2.500 5.500 1 .4 3 4.500 3.500 4.500 8Z"/>'],
  anchor: ['Anchor', 'Anchor', '<g class="ln"><circle cx="12" cy="5" r="2.200"/><path d="M12 7.500V21M7.500 11h9M4 14.500a8 7 0 0 0 16 0"/></g>'],
  buoy: ['Buoy', 'Buoy, White', '<path d="M12 2.500v5"/><path d="M9 7.500h6l2.500 9h-11Z"/><path d="M4 16.500h16l-2 4H6Z"/>'],
  star: ['Star', 'Star', '<path d="m12 2.500 2.900 6.300 6.800.8-5 4.700 1.300 6.800L12 17.700l-6 3.400 1.300-6.800-5-4.700 6.800-.8Z"/>'],
  flag: ['Flag', 'Flag, Blue', '<path d="M6 3h13l-3.500 4.500L19 12H6Z"/><path d="M6 2.500V21.500"/>'],
  birds: ['Birds', 'Birds', '<g class="ln"><path d="M2 9.500c3-3.500 5.500-2.500 7 1 1.500-3.500 4-4.500 7-1M10 17c2.500-3 4.500-2 6 .8 1.300-2.800 3.500-3.800 6-.8"/></g>'],
  x: ['X', 'X', '<g class="ln"><path d="M5.500 5.500l13 13M18.500 5.500l-13 13"/></g>'],
  dock: ['Dock', 'Marina', '<path d="M3 11.500 12 4l9 7.500V20H3Z"/><path d="M10 20v-5h4v5" fill="#111"/>'],
  hazard: ['Hazard', 'Danger Area', '<path d="M12 3 22 20.500H2Z"/><path d="M12 9.500v5M12 17.300v.4"/>'],
};
const spotIcons = store.get('spotIcons', null) || {};
const iconOf = (w) => (SPOT_ICON[spotIcons[w.id]] ? spotIcons[w.id] : 'pin');
const spotSvg = (k) => `<svg class="sp-ico" viewBox="0 0 24 24" aria-hidden="true">${SPOT_ICON[k][2]}</svg>`;
function setSpotIcon(w, k) { spotIcons[w.id] = k; store.set('spotIcons', spotIcons); drawWpts(); }
function openSpot(w, fly) {
  if (fly) map.setView([w.lat, w.lon], Math.max(map.getZoom(), 9), { animate: false });
  openReading(L.latLng(w.lat, w.lon), '', null, w);
}
function deleteSpot(w) {
  const i = S.wpts.findIndex((x) => x.id === w.id); if (i < 0) return;
  const gone = S.wpts.splice(i, 1)[0]; saveWpts();
  status(`Deleted "${gone.name}". Tap here to undo.`, false, () => { const g = store.get('wptsGone', {}); delete g[gone.id]; store.set('wptsGone', g); S.wpts.splice(Math.min(i, S.wpts.length), 0, { ...gone, u: Date.now() }); saveWpts(); status(`"${gone.name}" is back.`); setTimeout(() => status(''), 3000); });
  setTimeout(() => { if ($('status').textContent.startsWith(`Deleted "${gone.name}"`)) status(''); }, 8000);
}
function saveWpts(fromCloud) {
  if (!fromCloud) {
    const now = Date.now(), keep = new Set(S.wpts.map((w) => w.id)), gone = store.get('wptsGone', {});
    for (const id of store.get('wptsIds', [])) if (!keep.has(id)) gone[id] = now;
    for (const w of S.wpts) if (!w.id) { w.id = newId(); w.u = now; }
    store.set('wptsGone', gone);
  }
  store.set('wptsIds', S.wpts.map((w) => w.id));
  store.set('wpts', S.wpts); drawWpts();
  if (!fromCloud) ACCT_HOOK.spots?.();
}
// v149: spot names that would land on top of each other: show the first, hide the rest until you zoom in
function declutterWpts() {
  const els = []; wLayer.eachLayer((m) => { const el = m.getTooltip?.()?.getElement?.(); if (el) { el.style.visibility = ''; els.push(el); } });
  const boxes = [], rs = els.map((el) => el.getBoundingClientRect());
  rs.forEach((r, k) => {
    if (!r.width) return;
    if (boxes.some((b) => r.left < b.right + 3 && r.right > b.left - 3 && r.top < b.bottom + 1 && r.bottom > b.top - 1)) els[k].style.visibility = 'hidden';
    else boxes.push(r);
  });
}
map.on('zoomend moveend', () => requestAnimationFrame(declutterWpts));
var WDEL_ARM = { id: null, until: 0 };   // var, not let: drawWpts can run before this line (the v165 esc trap)
function drawWpts() {
  setTimeout(() => requestAnimationFrame(declutterWpts), 0);
  wLayer.clearLayers();
  const list = $('wList'); list.innerHTML = '';
  $('wCount').textContent = S.wpts.length ? `(${S.wpts.length})` : '';
  S.wpts.forEach((w, i) => {
    const ik = iconOf(w), mk = L.marker([w.lat, w.lon], { title: w.name, zIndexOffset: 600, icon: L.divIcon({ className: 'wpt-hit', html: spotSvg(ik), iconSize: [32, 32], iconAnchor: [16, 16] }) })
      .bindTooltip(esc(w.name), { permanent: true, interactive: true, direction: 'right', offset: [ik === 'pin' ? 4 : 7, 0], className: 'wpt-label' }).addTo(wLayer);
    // planning a route or placing a catch: the tap is a point, same as a tap on the water
    const tap = (e) => { L.DomEvent.stopPropagation(e); if (TRIP.pinning || MEAS.on) map.fire('click', { latlng: mk.getLatLng(), containerPoint: map.latLngToContainerPoint(mk.getLatLng()), originalEvent: {} }); else openSpot(w); };
    mk.on('click', tap); mk.getTooltip().on('click', tap);
    const li = document.createElement('li');
    li.innerHTML = `<b>${spotSvg(ik)}${w.name.replace(/</g, '&lt;')}</b><small>${posTxt(w.lat, w.lon)}${w.sst ? ` · ${w.sst}°F` : ''}${w.fm ? ` · ${fmTxt(w.fm)}` : ''}${w.note ? `<br><i>${w.note.replace(/</g, '&lt;')}</i>` : ''}</small><button class="wGo" title="Steer here with your GPS">Go</button><button class="wDel" title="Delete">&times;</button><button class="wRen" title="Rename">Rename</button>`;
    li.querySelector('b').onclick = () => { if (innerWidth <= 1024) { $('wpts').hidden = true; $('btnWpts').classList.remove('open'); } openSpot(w, true); };
    // v157: rename in place. Enter or tapping away saves, Esc cancels; the edit time syncs to your other devices.
    li.querySelector('.wRen').onclick = (e) => {
      e.stopPropagation();
      const b = li.querySelector('b'), inp = document.createElement('input');
      inp.className = 'wName'; inp.value = w.name; inp.maxLength = 80; inp.setAttribute('enterkeyhint', 'done');
      b.replaceWith(inp); inp.focus(); inp.select();
      let done = false;
      const finish = (keep) => {
        if (done) return; done = true;
        const n = inp.value.trim();
        if (keep && n && n !== w.name) { w.name = n.slice(0, 80); w.u = Date.now(); saveWpts(); status(`Renamed to "${w.name}".`); setTimeout(() => { if ($('status').textContent.startsWith('Renamed to')) status(''); }, 3000); }
        else drawWpts();
      };
      inp.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); finish(true); } else if (ev.key === 'Escape') finish(false); };
      inp.onblur = () => finish(true);
      inp.onclick = (ev) => ev.stopPropagation();
    };
    li.querySelector('.wGo').onclick = () => { $('wpts').hidden = true; $('btnWpts').classList.remove('open'); startNav([{ lat: w.lat, lon: w.lon, name: w.name }], w.name); };
    // two taps to delete (the first turns the x into "Delete?"), then a few seconds to undo
    if (WDEL_ARM && WDEL_ARM.id === w.id && Date.now() < WDEL_ARM.until) { const ab = li.querySelector('.wDel'); ab.classList.add('arm'); ab.textContent = 'Delete?'; }
    li.querySelector('.wDel').onclick = (e) => {
      const btn = e.currentTarget;
      // v166: the armed state lives outside the button, so a list redraw between the two taps (a spot sync landing)
      // no longer resets it and asks for a third tap
      if (!btn.classList.contains('arm') && !(WDEL_ARM && WDEL_ARM.id === w.id && Date.now() < WDEL_ARM.until)) { WDEL_ARM = { id: w.id, until: Date.now() + 4000 }; btn.classList.add('arm'); btn.textContent = 'Delete?'; setTimeout(() => { if (btn.isConnected) { btn.classList.remove('arm'); btn.innerHTML = '&times;'; } }, 4000); return; }
      WDEL_ARM = { id: null, until: 0 };
      deleteSpot(w);
    };
    list.appendChild(li);
  });
}
$('wClear').onclick = () => { if (S.wpts.length && confirm(`Delete all ${S.wpts.length} spots?`)) { S.wpts = []; saveWpts(); } };
$('wGpx').onclick = () => {
  const esc = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const body = S.wpts.map((w) => `  <wpt lat="${w.lat}" lon="${w.lon}"><name>${esc(w.name)}</name><desc>${esc([`TD ${fmtTd(w.lat, w.lon)}`, w.sst && `${w.sst}F`, w.fm && `${w.fm} fm`].filter(Boolean).join(', '))}</desc>${w.note ? `<cmt>${esc(w.note)}</cmt>` : ''}${SPOT_ICON[iconOf(w)][1] ? `<sym>${SPOT_ICON[iconOf(w)][1]}</sym>` : ''}</wpt>`).join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Breakline" xmlns="http://www.topografix.com/GPX/1/1">\n${body}\n</gpx>\n`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
  a.download = `breakline-spots-${isoDate(new Date())}.gpx`; a.click();
};

if (matchMedia('(hover: none)').matches) $('readout').textContent = 'Tap the chart for a reading';
// after the first chart: its install pre-caches ~2 MB of app files, which on a first visit would compete with the chart
if ('serviceWorker' in navigator && location.protocol === 'https:') firstDraw.then(() => setTimeout(() => {
  // v262: a bad signal or a deploy in progress can fail the fetch of sw.js ("An unknown error occurred when fetching the script",
  // 5 sessions on Dec 11). The app works without it, so try once more a minute later instead of logging a script error.
  const reg = (again) => navigator.serviceWorker.register('sw.js').catch(() => { if (again) setTimeout(() => reg(false), 60e3); });
  reg(true);
}, 1500));

// Optional timing (localStorage breakline.perf = 1): logs how long each heavy step takes to window.__perf
if (store.get('perf', 0)) {
  window.__perf = [];
  const wrap = (name, f) => function (...a) {
    const t = performance.now(), r = f.apply(this, a);
    const done = () => window.__perf.push([name, Math.round(performance.now() - t)]);
    if (r && typeof r.then === 'function') r.then(done, done); else done();
    return r;
  };
  buildSstGeo = wrap('sst-geo', buildSstGeo); renderRaster = wrap('raster', renderRaster); renderRelief = wrap('relief', renderRelief);
  getText = wrap('net:erddap', getText); loadCmems = wrap('net:copernicus', loadCmems); loadBathy = wrap('depth', loadBathy);
  drawChart = wrap('chart', drawChart); buildRings = wrap('rings', buildRings); autoRange = wrap('autorange', autoRange);
}
chart = new Chart().addTo(map);
// ---------- Accounts (Supabase): spots + settings follow the user to every device ----------
// The URL and publishable (anon) key are public by design; row-level security on every table keeps each
// user to their own rows (see supabase/schema.sql). Empty = accounts switched off, app works as before.
const SB_URL = 'https://uydsbqqjuxhbhhujhsgd.supabase.co', SB_KEY = 'sb_publishable_qQLZTM_1THgVTToQZAhiYA_IY5IEdL9';
const ACCT = { sb: null, user: null, plan: 'free', busy: false, pushT: 0, place: false, atLink: false };
map.on('dragstart', () => { ACCT.place = false; });   // they're already looking around: leave the chart where they put it
function sbInit() {
  if (ACCT.sb || !window.supabase) return ACCT.sb;
  ACCT.sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'breakline.auth' } });
  ACCT.sb.auth.onAuthStateChange((ev, sess) => {
    if (ev === 'PASSWORD_RECOVERY') { gateMode('recovery'); showGate(true); }
    const u = sess?.user || null, was = ACCT.user?.id;
    ACCT.user = u; paintAcct();
    if (u && ev !== 'PASSWORD_RECOVERY') checkAccess();
    if (!u && ev === 'SIGNED_OUT') { gateMode('signin'); showGate(true); }
    if (u && u.id !== was) setTimeout(() => { claimDevice(u.id); syncAll(true); ACCT_HOOK.alerts?.(); }, 0);
  });
  return ACCT.sb;
}
const sbLoad = () => Promise.resolve(sbInit());
// Spots on this device belong to whoever last signed in here; a different account starts clean
function claimDevice(uid) {
  const last = store.get('lastUid', null);
  // v236: a first sign-in on this device opens the chart at that account's home port (Tyler picked Isla Mujeres, got Oregon Inlet)
  ACCT.place = !ACCT.atLink && !sessionStorage.getItem('bl-at') && (last ? last !== uid : FRESH_VIEW);
  if (last && last !== uid) { S.wpts = []; for (const k of ['wptsIds', 'wptsGone', 'settingsU']) localStorage.removeItem('breakline.' + k); saveWpts(true); }
  store.set('lastUid', uid);
}
const acctMsg = (t, bad) => { const m = $('acctMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); };
function paintAcct() {
  const on = !!ACCT.user;
  $('acct').hidden = !on; $('setSignin').hidden = on;
  if (on) {
    $('acctWho').textContent = ACCT.user.email || 'your account';
    const a = ACCT.access || {}, st = a.status;
    $('acctPlan').textContent = st === 'free' ? 'Free account' : st === 'pro' ? `${a.plan === 'pro_ai' ? 'Pro + AI' : 'Pro'}${a.renews ? ` · ${a.gift ? 'gift, ends' : a.ending ? 'ends' : 'renews'} ${new Date(a.renews).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}`
      : st === 'trial' ? `Free trial · ${daysLeft(a.trial_ends)} day${daysLeft(a.trial_ends) === 1 ? '' : 's'} left` : st === 'expired' ? 'Trial ended' : '';
    $('acctSubscribe').hidden = NATIVE || !(st === 'trial' || st === 'expired');
    $('acctSubscribe').textContent = `Pro · ${PRICE_TXT}`;
    $('acctSubscribeAi').hidden = NATIVE || a.gift || !(st === 'trial' || st === 'expired' || (st === 'pro' && a.plan === 'pro'));
    $('acctSubscribeAi').textContent = st === 'pro' ? `Upgrade to Pro + AI · ${PRICE_AI_TXT}` : `Pro + AI · ${PRICE_AI_TXT}`;
    $('acctManage').hidden = NATIVE || st !== 'pro' || !!a.gift;
    $('acctGift').hidden = NATIVE || st === 'free';
  }
  $('btnWpts').classList.toggle('signed', on);
}
// Spots: last change wins per spot; deletes travel as deleted_at so they reach other devices
async function syncSpots() {
  const sb = ACCT.sb, uid = ACCT.user?.id; if (!sb || !uid) return;
  const { data: rows, error } = await sb.from('spots').select('id,name,lat,lon,td,sst,fm,note,created_at,updated_at,deleted_at');
  if (error) throw error;
  const remote = new Map(rows.map((r) => [r.id, r])), gone = store.get('wptsGone', {}), local = new Map(S.wpts.map((w) => [w.id, w]));
  const up = [], out = [];
  for (const w of S.wpts) {
    const r = remote.get(w.id), ru = r ? Date.parse(r.updated_at) : 0;
    if (r && r.deleted_at && ru >= (w.u || 0)) continue;                      // deleted on another device
    if (r && !r.deleted_at && ru > (w.u || 0)) { out.push({ ...w, name: r.name, lat: r.lat, lon: r.lon, td: r.td, sst: r.sst, fm: r.fm, note: r.note, u: ru }); continue; }
    out.push(w);
    if (!r || ru < (w.u || 0)) up.push({ id: w.id, name: w.name, lat: w.lat, lon: w.lon, td: w.td || null, sst: w.sst ?? null, fm: w.fm ?? null, note: w.note || null, created_at: w.t || new Date(w.u || Date.now()).toISOString(), updated_at: new Date(w.u || Date.now()).toISOString(), deleted_at: null });
  }
  for (const r of rows) {
    if (local.has(r.id) || r.deleted_at) continue;
    if (gone[r.id] && gone[r.id] >= Date.parse(r.updated_at)) { up.push({ ...r, deleted_at: new Date(gone[r.id]).toISOString(), updated_at: new Date(gone[r.id]).toISOString() }); continue; }
    out.push({ id: r.id, name: r.name, lat: r.lat, lon: r.lon, td: r.td, sst: r.sst, fm: r.fm, note: r.note, t: r.created_at, u: Date.parse(r.updated_at) });
  }
  for (const [id, t] of Object.entries(gone)) {
    const r = remote.get(id);
    if (r && !r.deleted_at && t >= Date.parse(r.updated_at) && !up.some((x) => x.id === id)) up.push({ ...r, deleted_at: new Date(t).toISOString(), updated_at: new Date(t).toISOString() });
  }
  if (up.length) { const { error: e2 } = await sb.from('spots').upsert(up.map((x) => ({ ...x, user_id: uid }))); if (e2) throw e2; }
  store.set('wptsGone', {});
  out.sort((a, b) => (Date.parse(a.t) || a.u || 0) - (Date.parse(b.t) || b.u || 0));
  S.wpts = out; saveWpts(true);
}
// Settings: whichever side changed last wins
function applySettings(st) {
  ACCT.applying = true;
  try {
    const fire = (el, ev = 'change') => el.dispatchEvent(new Event(ev));
    if (st.grid && st.grid !== S.grid) { gm.value = st.grid; fire(gm); }
    if (st.tdPair && st.tdPair !== S.tdPair) { tp.value = st.tdPair; fire(tp); }
    if (Array.isArray(st.tdOff)) { $('tdOffA').value = st.tdOff[0] || ''; $('tdOffB').value = st.tdOff[1] || ''; fire($('tdOffA')); }
    if (st.home && st.home !== S.home && PORTS.some((x) => x[0] === st.home)) { hp.value = st.home; fire(hp); }
    if (st.maxRun && st.maxRun !== S.maxRun) { $('maxRun').value = st.maxRun; fire($('maxRun'), 'input'); fire($('maxRun')); }
    if (st.fishDepthBy && typeof st.fishDepthBy === 'object' && !Array.isArray(st.fishDepthBy)) { DEPBY = { ...st.fishDepthBy }; store.set('fishDepthBy', DEPBY); depBoxes(); buildFish(); }   // v311: per fish
    if (st.species && (S.mix || st.species !== S.species) && [...spSel.options].some((o) => o.value === st.species)) { spSel.value = st.species; fire(spSel); }
    if (st.fw && typeof st.fw === 'object') { store.set('fw', st.fw); fwLoad(); fwToUi(); }
    if (st.zoneHome && typeof st.zoneHome === 'object') { Object.assign(zoneHome, st.zoneHome); store.set('zoneHome', zoneHome); }
    if (Array.isArray(st.routes)) { ROUTES.splice(0, ROUTES.length, ...st.routes); store.set('routes', ROUTES); drawRoutes(); }
    if (Array.isArray(st.skipFish) && st.skipFish.join() !== S.skip.join()) setSkip(st.skipFish.filter((k) => SPECIES[k]));
    if (st.spotIcons && typeof st.spotIcons === 'object') { Object.assign(spotIcons, st.spotIcons); store.set('spotIcons', spotIcons); drawWpts(); }
    if (typeof st.inletCall === 'boolean') { store.set('inletCall', st.inletCall); if ($('inletCall')) $('inletCall').checked = st.inletCall; paintOlChip?.(); }
    if (st.boat && typeof st.boat === 'object') { Object.assign(BOAT, st.boat); store.set('boat', BOAT); $('rtKts').value = BOAT.kts; $('rtGph').value = BOAT.gph || ''; }
  } finally { ACCT.applying = false; }
}
function placeHome(name) {
  if (!ACCT.place) return; ACCT.place = false;
  if (portRow(name || S.home)) setHome(name || S.home, { fly: true });
}
const localSettings = () => Object.fromEntries(SYNC_KEYS.map((k) => [k, store.get(k, null)]).filter(([, v]) => v != null));
async function syncSettings(first) {
  const sb = ACCT.sb, uid = ACCT.user?.id; if (!sb || !uid) return;
  const { data: p, error } = await sb.from('profiles').select('settings,updated_at,home_port').eq('id', uid).maybeSingle();
  if (error) throw error;
  const lu = store.get('settingsU', 0), ru = p ? Date.parse(p.updated_at) : 0, has = p && Object.keys(p.settings || {}).length;
  if (has && (first ? ru > lu || !lu : ru > lu)) { applySettings(p.settings); store.set('settingsU', ru); placeHome(); return; }
  placeHome(has ? null : p?.home_port);   // nothing synced yet: the port they signed up with, even if they confirmed on another device
  if (!has || lu > ru) {
    const { error: e2 } = await sb.from('profiles').upsert({ id: uid, settings: localSettings(), updated_at: new Date(lu || Date.now()).toISOString() });
    if (e2) throw e2;
  }
}
// ---------- Access: 5-day free trial, then Pro $100/yr or Pro + AI $200/yr (with Ask Breakline); free_accounts never pay ----------
// v158 (Tyler 2026-12-07): the paywall turns itself on at midnight ET Jan 1 (end of the founding member month), but
// only once Stripe takes real money (GET /api/checkout says live). If going live slips, ended trials keep getting in
// rather than hitting a paywall that can't charge them. Free accounts are never gated (my_access says 'free').
const PAYWALL_FROM = Date.parse('2027-01-01T05:00:00Z'), PRICE_TXT = '$100 a year', PRICE_AI_TXT = '$200 a year';
ACCT.access = store.get('access', null);
ACCT.payLive = store.get('payLive', false);
const paywallOn = () => Date.now() >= PAYWALL_FROM && ACCT.payLive;
async function checkAccess() {
  if (!ACCT.user) return;
  try {
    const { data, error } = await ACCT.sb.rpc('my_access'); if (error) throw error;
    if (data?.status === 'pro') {                    // a gift year (Stripe 'trialing') or a cancelled plan ends instead of renewing
      const { data: s } = await ACCT.sb.from('subscriptions').select('status,cancel_at_period_end').maybeSingle();
      if (s) { data.gift = s.status === 'trialing'; data.ending = !!s.cancel_at_period_end; }
    }
    ACCT.access = data; store.set('access', data);
  } catch (e) { console.warn('access', e); }      // offline: keep the last answer, never lock someone out for no signal
  if (ACCT.access?.status === 'expired' && Date.now() >= PAYWALL_FROM) {
    try { ACCT.payLive = !!(await (await fetch('/api/checkout', { cache: 'no-store' })).json()).live; store.set('payLive', ACCT.payLive); }
    catch (e) { /* offline: keep the last answer */ }
  }
  applyAccess();
}
// a tab left open over New Year re-checks right after midnight ET instead of waiting for the next sync
if (PAYWALL_FROM > Date.now() && PAYWALL_FROM - Date.now() < 3 * 864e5) setTimeout(() => checkAccess(), PAYWALL_FROM - Date.now() + 5000);
function applyAccess() {
  const a = ACCT.access, st = a?.status;
  ACCT.plan = st === 'pro' || st === 'free' ? 'pro' : 'free';
  paintAcct();
  ACCT_HOOK.askPaint?.();
  if (G.mode === 'recovery' && !$('gate').hidden) return;
  if (st === 'expired' && paywallOn()) { gateMode('paywall'); showGate(true); }
  else showGate(false);
  if (ACCT.user && st && store.get('giftCode', '')) giftOpen();
}
// ---------- v255: a gift code (breaklinefishing.com/gift). The card's link brings it in as ?gift=CODE; it waits here through sign-up ----------
const readGift = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
if (!NATIVE) { const g = readGift((location.search.match(/[?&]gift=([^&]*)/) || [])[1]); if (g) { store.set('giftCode', g); history.replaceState(null, '', location.pathname); } }
const giftSay = (t, bad) => { $('giftMsg').textContent = t; $('giftMsg').classList.toggle('bad', !!bad); };
function giftOpen() {
  if (NATIVE || !$('giftBox').hidden) return;       // store rules: no codes that unlock things inside the phone apps
  const c = store.get('giftCode', ''); $('giftCode').value = (c.match(/.{1,4}/g) || []).join('-');
  $('giftForm').hidden = false; $('giftGo').disabled = false; giftSay(''); $('giftClose').textContent = 'Not now'; $('giftBox').hidden = false; $(c ? 'giftGo' : 'giftCode').focus();
}
function giftClose() { $('giftBox').hidden = true; localStorage.removeItem('breakline.giftCode'); }
async function giftUse(e) {
  e.preventDefault(); const redeem = readGift($('giftCode').value), day = (t) => new Date(t).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  if (redeem.length !== 12) { giftSay('A gift code has 12 letters and numbers. Check it and try again.', true); return; }
  $('giftGo').disabled = true; giftSay('Checking your code…');
  try {
    const { data } = await ACCT.sb.auth.getSession();
    const r = await fetch('/api/checkout', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ redeem }) }), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.plan) throw new Error(j.error || 'That did not go through. Try again in a minute.');
    localStorage.removeItem('breakline.giftCode'); $('giftForm').hidden = true; $('giftClose').textContent = 'Done';
    giftSay(j.credit ? tx('Your ${n} gift comes off your next renewal, on {d}.', { n: j.credit, d: day(j.until) }) : j.until ? tx('You have Breakline {p} through {d}. Enjoy it.', { p: j.plan === 'pro_ai' ? 'Pro + AI' : 'Pro', d: day(j.until) }) : tx('That gift is already on your account.'));
    checkAccess();
  } catch (x) { giftSay(x instanceof TypeError ? 'No connection. Check your signal and try again.' : x.message, true); $('giftGo').disabled = false; }
}
// debug: window.__paywall('2027-01-01T06:00:00Z', true, 'expired') -> would the paywall show then? (restores everything)
window.__paywall = (iso, live, status) => {
  const now = Date.now, a = ACCT.access, l = ACCT.payLive, m = G.mode, hid = $('gate').hidden;
  try {
    Date.now = () => Date.parse(iso); ACCT.access = { status }; ACCT.payLive = live; applyAccess();
    return { gated: !$('gate').hidden && G.mode === 'paywall', title: $('gTitle').textContent, pro: $('gGo').textContent, ai: $('gGoAi').hidden ? null : $('gGoAi').textContent };
  } finally { Date.now = now; ACCT.access = a; ACCT.payLive = l; gateMode(m); showGate(!hid); }
};
const daysLeft = (t) => Math.max(0, Math.ceil((Date.parse(t) - Date.now()) / 864e5));
async function payApi(path, body) {
  const { data } = await ACCT.sb.auth.getSession();
  const r = await fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 503) throw new Error('Subscriptions are not switched on yet.');
  if (!r.ok || !j.url) throw new Error(j.error || `Payment page did not open (${r.status}).`);
  location.href = j.url;
}
async function startCheckout(btn, say, plan = 'pro') {
  btn.disabled = true; say(ACCT.access?.status === 'pro' ? 'Switching your plan…' : 'Opening the secure payment page…');
  try { await payApi('/api/checkout', { plan }); } catch (e) { say(e.message, true); btn.disabled = false; }
}
ACCT_HOOK.checkout = startCheckout;
// back from Stripe: the webhook can take a few seconds to land
if (/[?&]paid=1/.test(location.search)) {
  const want = (location.search.match(/[?&]plan=(pro_ai|pro)/) || [])[1];
  history.replaceState(null, '', location.pathname);
  const there = () => ACCT.access?.status === 'pro' && (!want || ACCT.access.plan === want);
  let n = 0; const poll = () => { if (!ACCT.user) { if (n++ < 20) setTimeout(poll, 1500); return; } checkAccess().then(() => { if (!there() && n++ < 12) setTimeout(poll, 2500); else if (there()) { const ai = ACCT.access.plan === 'pro_ai'; status(ai ? 'You are on Pro + AI. Tap Ask to try the assistant. Thank you!' : 'You are subscribed. Thank you!'); adConversion('purchase', { value: ai ? 200 : 100, currency: 'USD' }); } }); };
  setTimeout(poll, 1500);
}
async function syncAll(first) {
  if (!ACCT.user || ACCT.busy) { ACCT.again = true; return; }
  ACCT.busy = true; $('acctSync').textContent = 'Syncing…';
  try {
    await syncSettings(first); await syncSpots(); await tripSync(); await checkAccess().catch(() => {});
    $('acctSync').textContent = `Synced ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  } catch (e) {
    $('acctSync').textContent = !netOff() ? 'Sync failed: will retry' : 'Offline: will sync when you reconnect';
    console.warn('sync', e);
  } finally {
    ACCT.busy = false;
    if (ACCT.again) { ACCT.again = false; setTimeout(() => syncAll(), 1500); }
  }
}
const queueSync = () => { if (!ACCT.user) return; clearTimeout(ACCT.pushT); ACCT.pushT = setTimeout(() => syncAll(), 1200); };
ACCT_HOOK.spots = queueSync;
ACCT_HOOK.settings = () => { if (ACCT.applying) return; store.set('settingsU', Date.now()); queueSync(); };
// ---------- Sign-in screen: the app opens behind it until there's an account ----------
const G = { mode: 'signin' };
const gMsg = (t, bad) => { const m = $('gMsg'); m.innerHTML = t || ''; m.classList.toggle('bad', !!bad); };
function showGate(on) { $('gate').hidden = !on; document.body.classList.toggle('gated', on); }
function gateMode(m) {
  G.mode = m; gMsg('');
  const T = {
    signin: ['Sign in', 'Welcome back. Your spots and settings are waiting. New to Breakline? Create an account below: 5 days free, no card needed.', 'Sign in', 'current-password'],
    signup: ['Start your free trial', '5 days free, no card needed, Ask Breakline included. Then $100 a year, or $200 with the AI assistant. Your spots and settings follow you to every device. We use your phone and email for your account and to check in about your trial.', 'Create account', 'new-password'],
    forgot: ['Reset your password', 'Enter your email and we will send you a link to set a new password.', 'Email me a reset link', ''],
    recovery: ['Set a new password', 'Choose a new password for your account.', 'Save password', 'new-password'],
    paywall: ['Your free trial has ended', `Keep every chart, every layer and your saved spots: Pro is ${PRICE_TXT}, or ${PRICE_AI_TXT} for Pro + AI with the Ask Breakline assistant. Cancel any time.`, `Pro · ${PRICE_TXT}`, ''],
  }[m];
  $('gTitle').textContent = T[0]; $('gSub').textContent = T[1]; $('gGo').textContent = T[2];
  // Founding member month (Tyler 2026-12-07): every trial runs through Dec 31, so say that instead of "5 days"
  if (Date.now() < Date.parse('2027-01-01T05:00:00Z') && (m === 'signup' || m === 'signin')) $('gSub').textContent = $('gSub').textContent.replace('5 days free', 'Free through December 31');
  if (NATIVE) {                                   // store rules: no outside-purchase pitch inside the app
    if (m === 'signup') $('gSub').textContent = `${Date.now() < Date.parse('2027-01-01T05:00:00Z') ? 'Free through December 31' : '5 days free'}, no card needed. Your spots and settings follow you to every device.`;
    // v310 (round 22, Apple 2.1/4.2): say where the account stands and what still works, with no price or buy link
    if (m === 'paywall') $('gSub').textContent = "Your free trial has ended and this account doesn't have an active plan, so the charts are paused. Your spots, routes and settings are saved and come back as soon as the account is active again. If it was renewed, tap Check my account. Questions: info@breaklinefishing.com.";
    $('gGo').hidden = m === 'paywall';
  }
  $('gGoAi').hidden = NATIVE || m !== 'paywall';
  if (!NATIVE && store.get('giftCode', '') && (m === 'signup' || m === 'signin')) { $('gTitle').textContent = 'Use your gift'; $('gSub').textContent = m === 'signup' ? 'Your gift code is saved. Create an account to use it, or sign in if you already have one. No card needed.' : 'Your gift code is saved. Sign in to use it.'; }
  $('gNames').hidden = $('gPhone').hidden = $('gPort').hidden = $('gAbout').hidden = $('gLegal').hidden = m !== 'signup';
  if (m === 'signup' && $('gPort').options.length < 2) {
    // home ports grouped like the Jump-to menu, with the current one picked
    // v211: each port goes under the one area it's in or closest to (the Gulf ports used to land under US East Coast)
    const zKeys = ZONE_GROUPS.flatMap(([, keys]) => keys), off = (v, lo, hi) => Math.max(lo - v, 0, v - hi);
    const areaOf = (p) => zKeys.map((k) => {
      const [[so, w], [n, e]] = ZONES[k].view, lon = p[2] + Math.round(((w + e) / 2 - p[2]) / 360) * 360;   // same side of the dateline
      return [k, Math.hypot(off(p[1], so, n), off(lon, w, e)), Math.hypot((so + n) / 2 - p[1], (w + e) / 2 - lon)];
    }).sort((x, y) => x[1] - y[1] || x[2] - y[2])[0][0];
    const by = {}; for (const p of PORTS_AZ) { let k = areaOf(p); if (k === 'sefl' && p[2] > -79.6) k = 'bah'; (by[k] ||= []).push(p[0]); }   // Bimini, Cat Cay, West End: across the Stream
    $('gPort').innerHTML = '<option value="">Home port…</option>' + ZONE_GROUPS.map(([label, keys]) =>
      `<optgroup label="${label}">${PORTS_AZ.filter((p) => keys.some((k) => by[k]?.includes(p[0]))).map((p) => `<option>${p[0]}</option>`).join('')}</optgroup>`).join('');
  }
  $('gEmail').hidden = m === 'recovery' || m === 'paywall'; $('gPass').hidden = m === 'forgot' || m === 'paywall';
  $('gPayLinks').hidden = m !== 'paywall';
  if (NATIVE) $('gPayCheck').textContent = 'Check my account';
  $('gPass').autocomplete = T[3]; $('gPass').placeholder = m === 'signin' ? 'Password' : 'Password (8+ characters)';
  $('gToSignup').textContent = m === 'signin' ? 'Create an account' : 'I already have an account';
  $('gForgot').hidden = m !== 'signin';
  $('gLinks').hidden = m === 'recovery' || m === 'paywall';
}
const gErr = (e) => {
  const t = e?.message || String(e);
  if (/invalid login/i.test(t)) return 'Wrong email or password.';
  if (/not confirmed/i.test(t)) return 'Confirm your email first: open the link we sent you (check spam too). <a href="#" id="gResend">Send it again</a>';
  if (/rate limit|too many/i.test(t)) return 'Too many emails went out in the last hour. Try again a bit later.';
  if (/already registered/i.test(t)) return 'That email already has an account. Sign in instead.';
  if (/password/i.test(t) && /(short|length|at least)/i.test(t)) return 'Use a password with at least 8 characters.';
  if (/fetch|network/i.test(t)) return !netOff() ? 'Could not reach the sign-in server. Try again.' : 'You are offline. Connect to sign in.';
  return t;
};
// Ad attribution (track.js, shared with the website): where this person first came from, and conversion pings
const adSource = () => { try { return window.blSource ? window.blSource() : null; } catch (e) { return null; } };
const adConversion = (name, extra) => { try { window.blTrack?.(name, extra); } catch (e) { /* never block sign-up */ } };
async function gateSubmit(ev) {
  ev.preventDefault();
  if (G.mode === 'paywall') { startCheckout($('gGo'), gMsg, 'pro'); return; }
  const sb = sbInit(), email = $('gEmail').value.trim(), password = $('gPass').value;
  if (!sb) { gMsg('Could not load sign-in. Reload the page.', true); return; }
  if (G.mode !== 'recovery' && !/^\S+@\S+\.\S+$/.test(email)) { gMsg('Enter your email address.', true); return; }
  const clean = (x) => x.trim().replace(/\s+/g, ' ');
  const first = clean($('gFirst').value), last = clean($('gLast').value), fullName = `${first} ${last}`.trim(), phone = $('gPhone').value.trim(), port = $('gPort').value;
  const about = $('gAbout').value.trim().slice(0, 500);   // v225: optional, in their own words; saved with the sign-up source and shown in the new sign-up email
  if (G.mode === 'signup' && (!first || !last)) { gMsg('Enter your first and last name.', true); return; }
  if (G.mode === 'signup' && phone.replace(/\D/g, '').length < 10) { gMsg(phone ? 'Check the phone number (10 digits, with area code).' : 'Enter your phone number.', true); return; }
  if (G.mode === 'signup' && !port) { gMsg('Pick your home port (the closest inlet if yours isn\'t listed).', true); return; }
  if ((G.mode === 'signup' || G.mode === 'recovery') && password.length < 8) { gMsg('Use a password with at least 8 characters.', true); return; }
  $('gGo').disabled = true; gMsg('One moment…');
  const back = location.origin + '/app';
  try {
    if (G.mode === 'signin') {
      const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; gMsg('');
    } else if (G.mode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: back, data: { full_name: fullName, first_name: first, last_name: last, phone, home_port: port, src: about ? { ...(adSource() || {}), about } : adSource() } } }); if (error) throw error;
      // start them at their home port (this also syncs to the account once they're in)
      if (PORTS.some((x) => x[0] === port)) { hp.value = port; hp.dispatchEvent(new Event('change')); setHome(port, { fly: true }); }
      adConversion('sign_up');
      if (data.session) gMsg('');
      else if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) {
        // Supabase answers a sign-up for an existing email with a fake success and sends nothing
        gateMode('signin'); $('gEmail').value = email;
        gMsg('That email already has a Breakline account. Sign in, or tap <b>Forgot password?</b> if you never set one.', true);
      } else { gateMode('signin'); $('gEmail').value = email; gMsg(`Almost there: we sent a confirmation link to <b>${email.replace(/</g, '&lt;')}</b>. Open it, then sign in here. (Check spam if it doesn't show up.)`); }
    } else if (G.mode === 'forgot') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: back }); if (error) throw error;
      gMsg(`If ${email.replace(/</g, '&lt;')} has an account, a reset link is on its way.`);
    } else if (G.mode === 'recovery') {
      const { error } = await sb.auth.updateUser({ password }); if (error) throw error;
      gMsg(''); showGate(false); status('Password updated.');
    }
  } catch (e) { gMsg(gErr(e), true); }
  finally { $('gGo').disabled = false; }
}
if (SB_URL && SB_KEY) {
  $('gForm').onsubmit = gateSubmit;
  $('gToSignup').onclick = (e) => { e.preventDefault(); gateMode(G.mode === 'signin' ? 'signup' : 'signin'); };
  $('gForgot').onclick = (e) => { e.preventDefault(); gateMode('forgot'); };
  $('gMsg').addEventListener('click', async (e) => {
    if (e.target.id !== 'gResend') return; e.preventDefault();
    const { error } = await ACCT.sb.auth.resend({ type: 'signup', email: $('gEmail').value.trim(), options: { emailRedirectTo: location.origin + '/app' } });
    gMsg(error ? gErr(error) : 'Sent. Open the newest email.', !!error);
  });
  $('acctOutBtn').onclick = async () => {
    if (!confirm('Sign out of Breakline on this device?')) return;
    // scope 'local' (UAT R7): supabase-js's default is 'global', which ends this account's session on EVERY device,
    // so signing out on one phone (or a tester switching accounts) logged out every other browser too.
    await ACCT.sb.auth.signOut({ scope: 'local' }); ACCT.plan = 'free'; ACCT.access = null; localStorage.removeItem('breakline.access'); paintAcct();
  };
  $('acctSyncNow').onclick = () => syncAll();
  // Permanently delete the account (cancels any subscription first): required by the App Store
  $('acctDelete').onclick = async (e) => {
    e.preventDefault();
    const typed = prompt('This permanently deletes your Breakline account: your saved spots, routes, trips, catches, alerts and crews, on every device. '
      + (ACCT.plan === 'pro' ? 'Your subscription is cancelled right away, with no refund for the rest of the year. ' : '')
      + 'This can\'t be undone.\n\nType DELETE to confirm.');
    if (typed == null) return;
    if (typed.trim().toUpperCase() !== 'DELETE') { acctMsg('Not deleted. Type DELETE to confirm.', true); return; }
    acctMsg('Deleting your account…');
    try {
      const { data } = await ACCT.sb.auth.getSession();
      const r = await fetch('/api/account?op=delete', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Couldn't delete the account (${r.status}).`);
      try { await ACCT.sb.auth.signOut({ scope: 'local' }); } catch (err) { /* the user is already gone */ }
      try { localStorage.clear(); } catch (err) { /* private mode */ }
      alert('Your Breakline account has been deleted.');
      location.href = '/';
    } catch (err) { acctMsg(err.message, true); }
  };
  $('acctSubscribe').onclick = () => startCheckout($('acctSubscribe'), acctMsg, 'pro');
  $('acctSubscribeAi').onclick = () => startCheckout($('acctSubscribeAi'), acctMsg, 'pro_ai');
  $('gGoAi').onclick = () => startCheckout($('gGoAi'), gMsg, 'pro_ai');
  $('acctManage').onclick = async () => { $('acctManage').disabled = true; try { await payApi('/api/account?op=portal'); } catch (e) { acctMsg(e.message, true); } $('acctManage').disabled = false; };
  $('giftForm').onsubmit = giftUse; $('giftClose').onclick = giftClose;
  $('acctGift').onclick = giftOpen; $('gPayGift').onclick = (e) => { e.preventDefault(); giftOpen(); }; $('gPayGift').hidden = NATIVE;
  $('gPayOut').onclick = async (e) => { e.preventDefault(); await ACCT.sb.auth.signOut({ scope: 'local' }); };
  $('gPayCheck').onclick = async (e) => { e.preventDefault(); gMsg('Checking…'); await checkAccess(); if (ACCT.access?.status === 'expired') gMsg('No subscription found yet. If you just paid, give it a minute.', true); };
  addEventListener('online', queueSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) queueSync(); });
  gateMode(/[?&]signup/.test(location.search) || store.get('giftCode', '') ? 'signup' : 'signin');
  // a saved session opens straight into the chart; otherwise the sign-in screen waits for the session check
  const had = !!localStorage.getItem('breakline.auth');
  showGate(!had);
  if (had && ACCT.access?.status === 'expired' && paywallOn()) { gateMode('paywall'); showGate(true); }
  if (!sbInit()) { gMsg('Could not load sign-in. Check your connection and reload.', true); showGate(true); }
  else ACCT.sb.auth.getSession().then(({ data }) => { if (!data.session && !/access_token|type=recovery/.test(location.hash)) showGate(true); });
  paintAcct();
} else showGate(false);

drawWpts();
refresh();
window.__S = S; window.__d15 = depth15For; window.__sample = sample; window.__ana = () => ANA; window.__nw = { nwPoint, spotForecast, tomWeather, bestTimesHtml, nowConditions, windFor }; window.__map = map; window.__ACCT = ACCT; window.__weed = () => ({ pts: weedPts().length, fresh: weedPts().filter((p) => p[2]).length, date: WEED?.date, stride: WEED?.win?.stride, likely: PRODUCTS[S.prod].sst && S.geo.breaks.length ? likelyWeed().length : null, breaks: S.geo.breaks.length });
// social water-report captures (?wr=1, signed out): what each loaded layer reads at a spot, and the top picks
if (/[?&]wr=1/.test(location.search)) {
  const txt = (h) => { const d = document.createElement('div'); d.innerHTML = String(h ?? '').replace(/<br\s*\/?>/gi, ' '); return d.textContent.replace(/\s+/g, ' ').trim(); };
  window.__readAt = (lat, lon) => readings(lat, lon).map(([k, v, why]) => [k, txt(v), txt(why)]);
  window.__picks = () => (S.fishSpots || []).slice(0, 8).map((p, i) => {
    const home = PORTS.find((x) => x[0] === S.home), rb = home ? rangeBearing([home[1], home[2]], [p.lat, p.lon]) : null;
    return { n: i + 1, lat: p.lat, lon: p.lon, score: p.score, from_home: rb ? `${rb[0].toFixed(1)} nm @ ${Math.round(rb[1])}°T from ${S.home}` : '' };
  });
}
// inshore layers: NOAA chart + high-res bottom follow the view
syncEnc();
map.on('moveend', queueHiDem);
queueHiDem();

// =====================================================================================================
// Extras (v51): map overlays (protected areas, wind farms, oil rigs), satellite photo, weather radar + loop,
// hourly playback, animated currents, print, GPX import, saved views, bite windows, trip share card, crew.
// =====================================================================================================
const xPane = map.createPane('xover'); xPane.style.zIndex = 455;
const photoPane = map.createPane('photo'); photoPane.style.zIndex = 330; photoPane.style.pointerEvents = 'none';
const radarPane = map.createPane('radar'); radarPane.style.zIndex = 440; radarPane.style.pointerEvents = 'none';
const xRender = L.canvas({ pane: 'xover', padding: 0.3 });

// ---- protected areas, wind leases + turbines (data/overlays.json, built by build_overlays.py) ----
let OVX = null;
const ovxReady = () => OVX || (OVX = fetch('data/overlays.json').then((r) => r.json()).catch(() => null));
const xLayers = { mpa: null, wind: null };
// v233: places closed to bottom fishing for groundfish right now, drawn whenever one of those fish is picked (or the protected areas are on)
var shutLayer = null, shutKey = '', shutReady = true;      // var: the chart can draw before this line has run
function syncShut() {
  if (!shutReady) return;
  const B = window.BLOutlook, want = !!S.ov?.mpa || (S.prod === 'fish' && (S.mix ? S.mix === 'bot' : !!B?.GROUNDFISH?.has(S.species))), list = want && B?.shutAreas ? B.shutAreas(S.date || undefined) : [], key = list.map((a) => a[0]).join('|');
  if (key === shutKey) return; shutKey = key;
  if (shutLayer) { map.removeLayer(shutLayer); shutLayer = null; } if (!list.length) return;
  const said = [];
  shutLayer = L.layerGroup(list.flatMap((a) => {
    const c = L.latLngBounds(a[4]).getCenter(), dup = said.some((p) => Math.abs(p.lat - c.lat) < 0.3 && Math.abs(p.lng - c.lng) < 0.4); said.push(c);
    return [L.polygon(a[4], { renderer: xRender, interactive: false, color: '#ff5d6c', weight: 1.4, dashArray: '5 4', fillColor: '#ff5d6c', fillOpacity: 0.1 }),
      dup ? null : L.marker(c, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'shut-lbl', html: esc(tx('Closed to bottom fishing')), iconSize: [90, 26], iconAnchor: [45, 13] }) })].filter(Boolean);
  })).addTo(map);
}
const shutDay = (md) => new Date(2026, +md.slice(0, 2) - 1, +md.slice(3)).toLocaleDateString({ es: 'es', pt: 'pt-BR' }[window.BL_I18N?.lang] || 'en-US', { month: 'short', day: 'numeric' });
const linkSafe = (u) => (/^https?:\/\//.test(u || '') ? u : null);
async function syncXover() {
  const want = (k) => !!S.ov[k];
  if (!['mpa', 'wind'].some(want)) { for (const k in xLayers) if (xLayers[k]) map.removeLayer(xLayers[k]); return; }
  const d = await ovxReady(); if (!d) return;
  if (want('mpa') && !xLayers.mpa) {
    xLayers.mpa = L.layerGroup(d.mpa.map((m) => L.polygon(m.r.map((r) => r.map(([x, y]) => [y, x])), { renderer: xRender, color: '#ff5d6c', weight: 1.4, dashArray: '5 4', fillColor: '#ff5d6c', fillOpacity: 0.08 })
      .bindPopup(`<b>${esc(m.n || 'Protected area')}</b><br>${esc(m.f || '')}${m.p ? `<br><small>${esc(m.p)}${m.c ? ` · ${esc(m.c)}` : ''}</small>` : ''}${m.a ? `<br><small>${esc(m.a)}</small>` : ''}${linkSafe(m.u) ? `<br><a href="${esc(m.u)}" target="_blank" rel="noopener">Rules for this area</a>` : ''}<br><small>Check current regulations before fishing. Not for navigation.</small>`)));
  }
  if (want('wind') && !xLayers.wind) {
    xLayers.wind = L.layerGroup([
      ...d.wind.map((w) => L.polygon(w.r.map((r) => r.map(([x, y]) => [y, x])), { renderer: xRender, color: '#b48cff', weight: 1.2, fillColor: '#b48cff', fillOpacity: 0.06 }).bindPopup(`<b>Offshore wind lease</b><br>${esc(w.n)}`)),
      ...d.turbines.map(([x, y, n]) => L.circleMarker([y, x], { renderer: xRender, radius: 3, color: '#fff', weight: 1, fillColor: '#b48cff', fillOpacity: 1 }).bindTooltip(`Wind turbine${n ? `: ${esc(n)}` : ''}`)),
    ]);
  }
  for (const k in xLayers) if (xLayers[k]) { if (want(k) && !map.hasLayer(xLayers[k])) xLayers[k].addTo(map); if (!want(k) && map.hasLayer(xLayers[k])) map.removeLayer(xLayers[k]); }
}

// ---- satellite photo (true color, NASA GIBS: VIIRS on NOAA-20 / Suomi NPP, one picture a day) ----
let photoLayer = null, photoKey = '';
function photoDay() {
  if (S.date) return S.date;
  return addDays(isoDate(new Date()), -1);   // NASA finishes processing a day's Americas passes overnight, so yesterday is the newest complete picture
}
function syncPhoto() {
  const on = !!S.ov.photo, key = `${S.ov.photoSat || 'n20'}|${photoDay()}`;
  if (photoLayer && (!on || key !== photoKey)) { map.removeLayer(photoLayer); photoLayer = null; }
  if (!on || photoLayer) return;
  const lyr = (S.ov.photoSat || 'n20') === 'snpp' ? 'VIIRS_SNPP_CorrectedReflectance_TrueColor' : 'VIIRS_NOAA20_CorrectedReflectance_TrueColor';
  photoKey = key;
  photoLayer = L.tileLayer(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${lyr}/default/${photoDay()}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
    { pane: 'photo', maxNativeZoom: 9, maxZoom: 16, opacity: 0.9, attribution: 'NASA GIBS / VIIRS' }).addTo(map);
  status(`Satellite photo: ${nice(photoDay())} (${(S.ov.photoSat || 'n20') === 'snpp' ? 'Suomi NPP' : 'NOAA-20'} VIIRS, one daytime pass). Clouds are white; green and brown water is color you can fish an edge on.`);
}

// ---- weather radar (v113): NEXRAD in the U.S. (Iowa Environmental Mesonet, sharp, reaches ~100-150 nm offshore);
// everywhere else the RainViewer world composite (Bahamas, Caribbean, Mexico, Europe, Australia...), picked by where
// the chart is. One tap from the radar button on the map, or Layers. ----
const RADAR_FRAMES = ['m50m', 'm45m', 'm40m', 'm35m', 'm30m', 'm25m', 'm20m', 'm15m', 'm10m', 'm05m', ''];
const radarUrl = (f) => `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913${f ? `-${f}` : ''}/{z}/{x}/{y}.png`;
const RV = { at: 0, host: '', past: [] };
const rvUrl = (p) => `${RV.host}${p}/256/{z}/{x}/{y}/2/1_1.png`;
async function rvFrames() {
  if (Date.now() - RV.at < 5 * 60e3 && RV.past.length) return RV.past;
  const d = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
  RV.host = d.host; RV.past = (d.radar?.past || []).slice(-12); RV.at = Date.now(); return RV.past;
}
const radarSrc = () => { const c = map.getCenter(); return c.lat > 23 && c.lat < 50.5 && c.lng > -126 && c.lng < -64.5 ? 'nexrad' : 'world'; };
let radarLayer = null, radarLoop = null, radarTick = null, radarOn = null;
// v115: forecast radar. Step the chart into the future (▶ on Temp, Hourly, Currents or Weather) and the radar steps
// with it: NOAA's HRRR model reflectivity (what the radar is forecast to show), U.S. only, out to 18 hours.
const HRRR = { at: 0, init: 0 };
async function hrrrInit() {
  if (Date.now() - HRRR.at < 10 * 60e3 && HRRR.init) return HRRR.init;
  const d = await (await fetch('https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refd_0000.json')).json();
  HRRR.init = Date.parse(d.model_init_utc); HRRR.at = Date.now(); return HRRR.init;
}
function radarOnlyFc() { return !!S.ov?.radar && S.prod !== 'wx' && S.prod !== 'bottom' && !FC_MAX[S.prod] && !S.date && !S.hour && !PRODUCTS[S.prod]?.future; }
function rfTime() { return new Date(Math.round(Date.now() / 3600e3) * 3600e3 + S.rfH * 3600e3).toISOString().slice(0, 13) + ':00:00Z'; }
const radarFuture = () => (S.rfH > 0 && radarOnlyFc() ? Date.parse(rfTime()) : S.prod === 'wx' && S.wxH > 0 ? Date.now() + S.wxH * 3600e3 : S.fc > 0 && FC_MAX[S.prod] ? Date.parse(fcTime(S.fc)) : null);
let radarNote = '';
function paintRadarBtn() {
  const st = !S.ov?.radar ? '' : radarLoop ? (radarLoop.fut ? 'Next 12 h' : 'Last hour') : radarFuture() ? 'Forecast' : 'Rain now';
  if (RadarBtn) { RadarBtn.classList.toggle('on', !!S.ov?.radar); if (st) RadarBtn.dataset.st = st; else delete RadarBtn.dataset.st; }
  const b = $('dRad6'); if (b) b.hidden = !S.ov?.radar || !!radarFuture() || !!S.date || !!S.hour || S.prod === 'bottom';
}
// v129: one tap to the radar 6 hours ahead (Weather and the forecast charts step the whole chart; the rest step the radar alone)
function radarAhead(h) {
  if (S.prod === 'wx') { S.wxH = h; buildWx(); autoRange(); renderRaster(); drawLegend(); chart.draw(); updateDate(); return; }
  if (FC_MAX[S.prod] && !S.date && !S.hour) { S.fc = h; refresh(); return; }
  if (radarOnlyFc()) { S.rfH = h; updateDate(); return; }
  status('Go back to Now first, then the radar can step ahead.', true);
}
async function syncRadar() {
  paintRadarBtn();
  const off = () => { radarStop(); if (radarLayer) map.removeLayer(radarLayer); radarLayer = null; };
  if (!S.ov.radar) { off(); radarOn = null; clearInterval(radarTick); radarTick = null; $('radarPlay').hidden = true; return; }
  const src = radarSrc(), fut = radarFuture();
  let key = src, url = null, nz = 10, attr = 'NEXRAD via Iowa Env. Mesonet', note = '';
  if (fut) {
    if (src !== 'nexrad') { key = 'nofc'; note = 'Forecast radar covers U.S. waters only. Back at Now, the live radar shows here.'; }
    else {
      try {
        const init = await hrrrInit(), min = Math.round((fut - init) / 60e3 / 15) * 15;
        if (min > 1080) { key = 'nofc'; note = 'Forecast radar reaches about 18 hours ahead; this step is past it.'; }
        else { const m = Math.max(15, min); key = `hrrr|${init}|${m}`; url = `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFD-F${String(m).padStart(4, '0')}-0/{z}/{x}/{y}.png`; attr = 'Radar forecast: NOAA HRRR via Iowa Env. Mesonet'; note = 'Radar: forecast (NOAA HRRR model), not live.'; }
      } catch { key = 'nofc'; note = 'Forecast radar isn\'t answering right now.'; }
    }
  }
  $('radarPlay').hidden = !!fut; paintRadarBtn();
  if (radarLayer && radarOn === key) return;
  off(); radarOn = key;
  if (note && note !== radarNote) { status(note); setTimeout(() => { if ($('status').textContent === note) status(''); }, 6000); }
  radarNote = note;
  if (key === 'nofc') return;
  if (url) radarLayer = L.tileLayer(url, { pane: 'radar', opacity: 0.7, maxNativeZoom: 9, maxZoom: 16, attribution: attr }).addTo(map);
  else if (src === 'nexrad') radarLayer = L.tileLayer(radarUrl(''), { pane: 'radar', opacity: 0.7, maxNativeZoom: nz, maxZoom: 16, attribution: attr }).addTo(map);
  else {
    try {
      const f = await rvFrames(); if (!f.length || !S.ov.radar || radarOn !== key) return;
      radarLayer = L.tileLayer(rvUrl(f[f.length - 1].path), { pane: 'radar', opacity: 0.7, maxNativeZoom: 7, maxZoom: 16, attribution: 'Radar: RainViewer' }).addTo(map);
    } catch { status('Radar for this area isn\'t answering right now. Try again in a few minutes.', true); radarOn = null; return; }
  }
  if (!radarTick) radarTick = setInterval(async () => {
    if (!radarLayer || radarLoop || radarFuture()) return;
    if (radarOn === 'nexrad') radarLayer.setUrl(`${radarUrl('')}?t=${Math.floor(Date.now() / 300000)}`);
    else if (radarOn === 'world') { try { const f = await rvFrames(); if (f.length) radarLayer.setUrl(rvUrl(f[f.length - 1].path)); } catch { /* keep the last frame */ } }
  }, 300000);
}
map.on('moveend', () => { if (S.ov.radar && radarOn && !radarFuture() && radarSrc() !== radarOn) syncRadar(); });
// v137: the 4th tap: NOAA's HRRR forecast radar, hour by hour for the next 12 hours (U.S. only)
async function radarFuturePlay() {
  radarPending = true;
  let init; try { init = await hrrrInit(); } catch { radarPending = false; status('Forecast radar is not answering right now.', true); return; }
  if (!radarPending) return; radarPending = false;
  const base = Math.round((Date.now() - init) / 60e3 / 15) * 15, frames = [];
  for (let h = 1; h <= 12; h++) { const m = base + h * 60; if (m > 1080) break; frames.push({ h, m, url: `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFD-F${String(m).padStart(4, '0')}-0/{z}/{x}/{y}.png` }); }
  if (!frames.length) return;
  const layers = frames.map((f) => L.tileLayer(f.url, { pane: 'radar', opacity: 0, maxNativeZoom: 9, maxZoom: 16, keepBuffer: 4 }).addTo(map));
  // v144: load every hour first (with a count), so the loop plays smoothly instead of flashing half-drawn frames
  radarLoop = { layers, fut: true, t: null };
  RadarBtn?.classList.add('looping'); paintRadarBtn();
  let done = 0;
  await Promise.all(layers.map((l) => new Promise((ok) => { const fin = () => { done++; status(`Loading the forecast radar… ${done} of ${layers.length} hours`); ok(); }; l.once('load', fin); setTimeout(ok, 15000); })));
  if (radarLoop?.layers !== layers) return;   // stopped while loading
  if (radarLayer) radarLayer.setOpacity(0);
  const hr = (h) => new Date(Date.now() + h * 3600e3).toLocaleTimeString('en-US', { hour: 'numeric' });
  let i = 0; radarLoop.t = setInterval(() => {
    layers.forEach((l, k) => l.setOpacity(k === i ? 0.7 : 0));
    status(`Radar forecast: +${frames[i].h} h (${hr(frames[i].h)}), NOAA HRRR model. Tap radar again for off.`);
    i = (i + 1) % layers.length;
  }, 1100);
}
let radarPending = false;   // v149: a loop that is still fetching its frames; a tap then stops it instead of starting a second one
function radarStop() { radarPending = false; if (/^(Radar: |Radar forecast: |Loading the forecast radar)/.test($('status').textContent)) status(''); if (!radarLoop) return; clearInterval(radarLoop.t); radarLoop.layers.forEach((l) => map.removeLayer(l)); radarLoop = null; if (radarLayer) radarLayer.setOpacity(0.7); $('radarPlay').innerHTML = '<i class="loop-ic">▶</i> Radar loop'; RadarBtn?.classList.remove('looping'); paintRadarBtn(); }
async function radarPlay() {
  if (radarLoop || radarPending) { radarStop(); return; }
  let frames;
  if (radarOn === 'world') {
    radarPending = true;
    try { frames = (await rvFrames()).map((p) => ({ url: rvUrl(p.path), ago: Math.round((Date.now() / 1000 - p.time) / 60), nz: 7 })); } catch { radarPending = false; return; }
    if (!radarPending) return; radarPending = false;
  } else frames = RADAR_FRAMES.map((f) => ({ url: radarUrl(f), ago: f ? +f.slice(1, 3) : 0, nz: 10 }));
  const layers = frames.map((f) => L.tileLayer(f.url, { pane: 'radar', opacity: 0, maxNativeZoom: f.nz, maxZoom: 16 }).addTo(map));
  if (radarLayer) radarLayer.setOpacity(0);
  let i = 0; radarLoop = { layers, t: setInterval(() => {
    layers.forEach((l, k) => l.setOpacity(k === i ? 0.7 : 0));
    status(i === layers.length - 1 ? 'Radar: now' : `Radar: ${frames[i].ago} min ago`);
    i = (i + 1) % layers.length;
  }, 700) };
  $('radarPlay').innerHTML = '<i class="loop-ic stop">■</i> Stop radar loop'; RadarBtn?.classList.add('looping'); paintRadarBtn();
}
// the radar button on the map (under the key): one tap on, one tap off; it ticks the Layers box so both stay in step
let RadarBtn = null;
const RadarCtl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn radar-btn');
    b.title = 'Weather radar: tap for rain now, the last hour, the next 12 hours, then off'; b.setAttribute('aria-label', 'Weather radar');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 12 19 5"/><path d="M5.6 18.4a9 9 0 1 1 12.8 0"/><path d="M8.5 15.5a5 5 0 1 1 7 0"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    // v119: tap 1 shows the rain, tap 2 loops the last ~hour, tap 3 turns it off (in the forecast there's no loop: tap 2 is off)
    b.onclick = () => {
      if (radarPending) { radarStop(); return; }
      if (S.ov.radar && !radarLoop && !radarFuture() && radarLayer) { radarPlay(); status(`Radar looping the last hour. ${radarOn === 'nexrad' ? 'Tap again to play the forecast radar.' : 'Tap again to turn it off.'}`); return; }
      if (S.ov.radar && radarLoop && !radarLoop.fut && radarOn === 'nexrad') { radarStop(); radarFuturePlay(); return; }
      const cb = document.querySelector('#layers [data-ov="radar"]'), want = !S.ov.radar;
      if (!want && S.rfH) { S.rfH = 0; setTimeout(updateDate, 0); }
      if (cb) { cb.checked = want; cb.dispatchEvent(new Event('change')); } else { S.ov.radar = want; store.set('ov', S.ov); syncRadar(); }
      status(want ? `Radar on: rain and storms in the last 10 minutes${radarSrc() === 'nexrad' ? ' (NOAA NEXRAD)' : ''}. ${radarFuture() ? 'Showing the forecast for this step.' : radarSrc() === 'nexrad' ? 'Tap again to loop the last hour, again for the next 12 hours, again for off.' : 'Tap again to loop it, a third time to turn it off.'}` : 'Radar off.');
      setTimeout(() => { if (/^Radar (on|off|looping)/.test($('status').textContent)) status(''); }, 5000);
    };
    RadarBtn = b; b.classList.toggle('on', !!S.ov.radar); return b;
  },
});
new RadarCtl().addTo(map);
// ---------- v232: Plan my day (dayplan.js, loaded the first time it's opened, or at start when today's plan is saved) ----------
let dayJs = null;
function openDay(show = true) {
  dayJs ||= new Promise((ok, no) => { const v = document.querySelector('script[src*="app.js"]')?.src.split('?')[1] || '', e = document.createElement('script'); e.src = `/dayplan.js${v ? `?${v}` : ''}`; e.onload = () => { try { ok(window.BLDayInit({ ocean: () => spOcean, planDrift, dir8, map, store, portRow, nwTzOff, S, SPECIES, tx, esc, speciesFor, onBottom, invalidateTimeData, refresh, setFishCollapsed, PN, PN_HOOK, loadDepths, depthsIn, scoreFish, inBox, rangeBearing, FATHOM, sample, BOAT, FISH_IN, olLoad, chart, openPick, hotWhy, status, fmtLL: posTxt, watersTxt, fmTxt, open3D, startNav, newId, ROUTES, saveRoutes, clamp })); } catch (x) { no(x); } }; e.onerror = () => { dayJs = null; e.remove(); no(new Error('day plan')); }; document.head.append(e); });
  return dayJs.then((m) => { if (show) m.open(); }).catch((e) => { console.warn(e); if (show) { status(tx("Couldn't load the day planner. Check your signal and try again.")); setTimeout(() => status(''), 5000); } });
}
document.querySelectorAll('.day-open').forEach((b) => { b.onclick = () => openDay(); });
if (store.get('dayPlan', null)) setTimeout(() => openDay(false), 1500);
// ---------- v229: the bottom in 3-D (bottom3d.js, loaded the first time it's opened) ----------
// Opens from the tap box (that spot) or the chart button (where you are if your location is on and in view, else the middle of the chart)
let b3dJs = null;
function load3D() {
  return b3dJs ||= new Promise((ok, no) => { const v = document.querySelector('script[src*="app.js"]')?.src.split('?')[1] || '', e = document.createElement('script'); e.src = `/bottom3d.js${v ? `?${v}` : ''}`; e.onload = () => ok(window.BL3D); e.onerror = () => { b3dJs = null; e.remove(); no(new Error('3-D view')); }; document.head.append(e); });
}
async function open3D(lat, lon, name = '', here = '') {
  if (!(Math.abs(lat) < 78)) return;
  let V3; try { V3 = await load3D(); } catch { status(tx("Couldn't load the 3-D view. Check your signal and try again.")); setTimeout(() => status(''), 5000); return; }
  const z = map.getZoom();
  V3.open({ lat, lon, title: name ? `${tx('3-D bottom')}: ${name}` : tx('3-D bottom'), here: here || name, nm: z >= 13 ? 1 : z >= 11.5 ? 3 : z <= 7.5 ? 12 : 6, tx, fm: fmTxt, ll: fmtLL,
    // contour lines in the depth unit the chart uses: 8 to 20 of them from top to bottom
    step(range) { const u = DEPTH_UNIT === 'm' ? FATHOM : DEPTH_UNIT === 'ft' || (DEPTH_UNIT === 'auto' && range < 10) ? 6 : 1, r = range * u / 8, p = 10 ** Math.floor(Math.log10(r)), m = r / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p / u; },
    pins(b) {
      const near = (la, lo) => la > b.s && la < b.n && lo > b.w && lo < b.e, d = (la, lo) => (la - lat) ** 2 + ((lo - lon) * Math.cos(lat * Math.PI / 180)) ** 2, out = [];
      for (const w of S.wpts) if (near(w.lat, w.lon) && d(w.lat, w.lon) > 1e-7) out.push({ lat: w.lat, lon: w.lon, name: w.name, kind: 'spot' });
      if (S.prod === 'fish') for (const f of S.fishSpots || []) if (near(f.lat, f.lon) && d(f.lat, f.lon) > 1e-7) out.push({ lat: f.lat, lon: f.lon, name: `${Math.round(f.score)}`, kind: 'pick' });
      const c = [];
      for (const r of SPOTS || []) if (near(r[0], r[1])) c.push({ lat: r[0], lon: r[1], name: r[2], kind: spotPass(r) === 'named' ? 'wreck' : 'reef' });
      for (const r of RIGS || []) if (near(r[0], r[1])) c.push({ lat: r[0], lon: r[1], name: rigName(r), kind: 'wreck' });
      for (const r of WRECKS || []) if ((r[2] === 'W' || r[2] === 'F') && near(r[0], r[1])) c.push({ lat: r[0], lon: r[1], name: tx(r[2] === 'W' ? 'wreck' : 'reef'), kind: r[2] === 'W' ? 'wreck' : 'reef' });
      return out.concat(c.sort((a, q) => d(a.lat, a.lon) - d(q.lat, q.lon)).slice(0, 40));
    },
    info(la, lo) { const b = seabedAt(la, lo); return b && !b.none ? `${tx(SEABED[b.k])} (${tx('sampled')} ${seabedOff(b.d)})`.replace(/<[^>]+>/g, '') : ''; },
    go(la, lo) { map.setView([la, lo], Math.max(map.getZoom(), 11)); openReading(L.latLng(la, lo)); } });
}
const Ctl3D = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn b3d-btn');
    b.title = 'See the bottom in 3-D'; b.setAttribute('aria-label', 'See the bottom in 3-D');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M2.5 17.5 8 8l4 5 3.5-6 6 10.5z"/><path d="M5.6 12.2 9 15l3-2 3 2.5 3.4-3"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => { const me = ME.pos && L.latLng(ME.pos); if (me && map.getBounds().contains(me)) open3D(me.lat, me.lng, '', tx('You')); else { const c = map.getCenter(); open3D(c.lat, wrapLon(c.lng), '', tx('Chart center')); } };
    return b;
  },
});
new Ctl3D().addTo(map);

// ---- hourly playback: step through the last 24 saved hours like a movie ----
let PLAY = null;
function playStop() {
  if (!PLAY) return; const wasFish = PLAY.fish; clearTimeout(PLAY.t); PLAY = null; $('dPlay').textContent = '▶'; $('dPlay').classList.remove('playing'); paintPlayBtn();
  if (wasFish && S.prod === 'fish') { buildFish(); renderRaster(); chart.draw(); updateDate(); status(''); }
}
// on a composite, ▶ plays 1-day -> 3-day -> 7-day: watch the clouds fill in and see how far the water moved
function compFam() { const f = PRODUCTS[S.prod]?.family; return f && curSrc(f).comp ? f : null; }
function paintPlayBtn() { try { if (!PLAY) { const fi = S.prod === 'fish', c = !fi && !!compFam(); $('dPlay').title = fi ? 'Play where to fish over the next 12 hours' : c ? 'Play the 1, 3 and 7-day composites' : 'Loop the last 24 hours'; $('dPlay').textContent = fi ? '▶ Next 12 h' : c ? '▶ 1/3/7-day' : '▶'; $('dPlay').classList.toggle('wide', fi || c); } else $('dPlay').classList.remove('wide'); } catch (e) { /* before PLAY exists (first paint) */ } }
async function playComposite() {
  const fam = compFam(); if (!fam) return;
  const keys = ['comp1', 'comp3', 'comp7'], start = S.src[fam];
  PLAY = { i: Math.max(0, keys.indexOf(start)), comp: true }; $('dPlay').textContent = '■'; $('dPlay').classList.add('playing'); $('dPlay').title = 'Stop the loop';
  const step = async () => {
    if (!PLAY || compFam() !== fam) { playStop(); return; }
    S.src[fam] = keys[PLAY.i]; store.set('src2', S.src); invalidateTimeData(); await refresh();
    if (!PLAY) return;
    const g = S.data[S.prod];
    status(`${keys[PLAY.i].slice(4)}-day composite${g?.coverPct != null ? `: ${g.coverPct}% of the area covered` : ''}. ${PLAY.i === 0 ? 'Newest water, most cloud gaps.' : PLAY.i === 1 ? 'More of the gaps filled.' : 'Fullest picture, but the oldest water: breaks may have moved.'}`);
    PLAY.i = (PLAY.i + 1) % keys.length;
    PLAY.t = setTimeout(step, 2600);
  };
  step();
}
async function playHourly() {
  if (PLAY) { playStop(); return; }
  if (S.prod !== 'goes') { document.querySelector('[data-prod="goes"]')?.click(); await new Promise((r) => setTimeout(r, 400)); }
  const hours = goesHours().slice(-24); if (hours.length < 2) { status('Not enough saved hours here to play.', true); return; }
  PLAY = { i: 0 }; $('dPlay').textContent = '■'; $('dPlay').classList.add('playing'); $('dPlay').title = 'Stop the loop';
  const step = async () => {
    if (!PLAY) return;
    const h = hours[PLAY.i]; S.hour = PLAY.i === hours.length - 1 ? null : h;
    invalidateTimeData(); await refresh();
    if (!PLAY) return;
    PLAY.i = (PLAY.i + 1) % hours.length;
    PLAY.t = setTimeout(step, PLAY.i === 0 ? 2500 : 900);
  };
  step();
}

// ---- animated currents: particles drift with the same currents the arrows use (curAt) ----
const flowCv = L.DomUtil.create('canvas', 'flow-canvas'); flowCv.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:445';
map.getContainer().appendChild(flowCv);
let FLOW = null;
function flowSize() { const sz = map.getSize(), r = devicePixelRatio || 1; flowCv.width = sz.x * r; flowCv.height = sz.y * r; flowCv.style.width = `${sz.x}px`; flowCv.style.height = `${sz.y}px`; flowCv.getContext('2d').setTransform(r, 0, 0, r, 0, 0); }
function flowStart() {
  if (FLOW) return; flowSize();
  const sz = map.getSize(), N = Math.round(Math.min(2600, sz.x * sz.y / 260));
  const P = Array.from({ length: N }, () => ({ x: Math.random() * sz.x, y: Math.random() * sz.y, age: Math.random() * 80 }));
  FLOW = { P, raf: 0 };
  const ctx = flowCv.getContext('2d');
  const frame = () => {
    if (!FLOW) return;
    const s2 = map.getSize();
    ctx.globalCompositeOperation = 'destination-in'; ctx.fillStyle = 'rgba(0,0,0,0.9)'; ctx.fillRect(0, 0, s2.x, s2.y);
    ctx.globalCompositeOperation = 'source-over'; ctx.lineWidth = 1.3;
    const k = 3.2;                                          // screen pixels per frame for 1 m/s (~2 kt): same feel at every zoom
    for (const p of P) {
      const ll = map.containerPointToLatLng([p.x, p.y]), c = curAt(ll.lat, ll.lng);
      if (!c || p.age > 90) { p.x = Math.random() * s2.x; p.y = Math.random() * s2.y; p.age = 0; continue; }
      const sp = Math.hypot(c[0], c[1]), nx = p.x + c[0] * k, ny = p.y - c[1] * k;
      ctx.strokeStyle = sp > 1.0 ? 'rgba(255,120,90,0.9)' : sp > 0.5 ? 'rgba(255,230,120,0.85)' : 'rgba(220,240,255,0.75)';
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(nx, ny); ctx.stroke();
      p.x = nx; p.y = ny; p.age++;
      if (p.x < 0 || p.y < 0 || p.x > s2.x || p.y > s2.y) { p.x = Math.random() * s2.x; p.y = Math.random() * s2.y; p.age = 0; }
    }
    FLOW.raf = requestAnimationFrame(frame);
  };
  frame();
}
function flowStop() { if (!FLOW) return; cancelAnimationFrame(FLOW.raf); FLOW = null; flowCv.getContext('2d').clearRect(0, 0, flowCv.width, flowCv.height); }
function syncFlow() {
  if (!S.ov.flow) { flowStop(); return; }
  if (!S.data.curb && !S.data.hf) { S.ov.cur = true; store.set('ov', S.ov); refresh(); }    // needs currents loaded
  flowStart();
}
map.on('movestart zoomstart', () => { if (FLOW) { flowStop(); FLOW = null; } });
map.on('moveend zoomend resize', () => { if (S.ov.flow) { flowSize(); flowStart(); } });

// ---- one listener for the new Layers checkboxes ----
document.querySelectorAll('#layers [data-ov]').forEach((cb) => cb.addEventListener('change', () => {
  const k = cb.dataset.ov;
  if (['mpa', 'wind'].includes(k)) syncXover();
  if (k === 'photo') syncPhoto();
  if (k === 'radar') syncRadar();
  if (k === 'flow') syncFlow();
}));
$('photoSat').value = S.ov.photoSat || 'n20';
$('photoSat').onchange = () => { S.ov.photoSat = $('photoSat').value; store.set('ov', S.ov); syncPhoto(); };
$('radarPlay').onclick = radarPlay;
$('dRad6').onclick = () => radarAhead(6);
$('dPlay').onclick = () => (PLAY ? playStop() : S.prod === 'fish' ? playFish() : compFam() ? playComposite() : playHourly());
map.on('dragstart', () => { if (PLAY?.fish) playStop(); });
syncXover(); syncPhoto(); syncRadar(); if (S.ov.flow) setTimeout(syncFlow, 3000);

// ---- print this chart ----
$('printChart').onclick = () => { $('layers').hidden = true; document.body.classList.add('printing'); setTimeout(() => { window.print(); document.body.classList.remove('printing'); }, 300); };

// ---- GPX import (Garmin, Simrad/Lowrance, Raymarine, Furuno and Navionics all export GPX) ----
// v215: Breakline's own export puts "TD 27161.9 / 40229.4, 60.2F, 12 fm" in <desc> and your note in <cmt>. Read the temp and
// depth back into the spot and keep only the real note (it used to turn the TD line into the note).
function gpxNote(w) {
  const t = (k) => (w.querySelector(k)?.textContent || '').trim(), desc = t('desc'), cmt = t('cmt');
  const m = desc.match(/^TD -?[\d.]+ \/ -?[\d.]+(?:, ([\d.]+)F)?(?:, ([\d.]+) fm)?$/);
  return m ? { note: cmt === desc ? '' : cmt, sst: m[1] ? +m[1] : null, fm: m[2] ? +m[2] : null } : { note: desc || cmt };
}
$('wGpxIn').onchange = async () => {
  const f = $('wGpxIn').files[0]; if (!f) return;
  const doc = new DOMParser().parseFromString(await f.text(), 'application/xml');
  const pts = [...doc.querySelectorAll('wpt')].map((w) => ({ lat: +w.getAttribute('lat'), lon: +w.getAttribute('lon'), name: (w.querySelector('name')?.textContent || '').trim(), ...gpxNote(w), sym: (w.querySelector('sym')?.textContent || '').trim() }))
    .filter((p) => p.lat === p.lat && p.lon === p.lon && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
  const have = new Set(S.wpts.map((w) => `${w.lat.toFixed(5)},${w.lon.toFixed(5)}`));
  let n = 0;
  for (const p of pts) {
    if (have.has(`${p.lat.toFixed(5)},${p.lon.toFixed(5)}`)) continue;
    const id = newId(), ik = p.sym && Object.keys(SPOT_ICON).find((k) => SPOT_ICON[k][1] === p.sym); if (ik) spotIcons[id] = ik;
    S.wpts.push({ id, u: Date.now(), name: (p.name || `Spot ${S.wpts.length + 1}`).slice(0, 80), lat: p.lat, lon: p.lon, sst: p.sst ?? null, fm: p.fm ?? null, note: p.note ? p.note.slice(0, 500) : undefined }); n++;
  }
  $('wGpxIn').value = '';
  if (n) { store.set('spotIcons', spotIcons); saveWpts(); status(`Imported ${n} spot${n === 1 ? '' : 's'} from ${f.name}${pts.length > n ? ` (${pts.length - n} already here)` : ''}.`); }
  else status(pts.length ? 'Those spots are already in your list.' : 'No waypoints found in that file.', true);
};

// ---- saved views: layer + source + overlays + depth + where you were looking, one tap to bring back ----
function viewsUi() {
  const v = store.get('views', []);
  $('viewList').innerHTML = v.map((x, i) => `<li><button class="ghost" data-i="${i}">${esc(x.name)}</button><button class="x" data-del="${i}" title="Delete">&times;</button></li>`).join('') || '<li><small>None yet.</small></li>';
}
$('viewSave').onclick = () => {
  const name = prompt('Name this view:', `${PRODUCTS[S.prod].name.split(' ·')[0]} · ${map.getZoom() >= 8 ? 'zoomed in' : 'wide'}`); if (!name) return;
  const v = store.get('views', []);
  v.push({ name: name.slice(0, 60), prod: S.prod, src: { ...S.src }, ov: { ...S.ov }, zlev: S.zlev || 0, c: [map.getCenter().lat, map.getCenter().lng], z: map.getZoom(), species: S.species });
  store.set('views', v.slice(-30)); viewsUi();
};
$('viewList').onclick = (ev) => {
  const v = store.get('views', []), del = ev.target.dataset.del, i = ev.target.dataset.i;
  if (del != null) { v.splice(+del, 1); store.set('views', v); viewsUi(); return; }
  if (i == null) return; const x = v[+i]; if (!x) return;
  Object.assign(S.src, x.src); Object.assign(S.ov, x.ov); store.set('ov', S.ov); S.zlev = x.zlev || 0; if (x.species) { S.species = x.species; S.mix = null; }
  document.querySelectorAll('#layers [data-ov]').forEach((cb) => { cb.checked = !!S.ov[cb.dataset.ov]; });
  map.setView(x.c, x.z); syncXover(); syncPhoto(); syncRadar(); syncFlow(); syncEnc();
  document.querySelector(`[data-prod="${x.prod}"]`)?.click();
};
viewsUi();

// ---- bite windows on each saved spot (solunar majors/minors, best with sunrise/sunset) ----
function nextBite(lat, lon) {
  const now = Date.now(), t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const wins = [0, 1].flatMap((d) => Solunar.summary(t0.getTime() + d * 864e5, lat, lon, []).windows).filter((w) => w.b > now).sort((a, b) => a.a - b.a);
  const w = wins.find((x) => x.score >= 3) || wins[0]; if (!w) return '';
  const tm = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = new Date(w.a).toDateString() === new Date().toDateString() ? '' : 'tomorrow ';
  return `Next bite window: ${w.a <= now ? 'now until ' + tm(w.b) : `${day}${tm(w.a)}-${tm(w.b)}`}${w.kind === 'major' ? ' (major' : ' (minor'}${w.tags.length ? `, ${w.tags[0]}` : ''})`;
}
const _drawWpts = drawWpts;
drawWpts = function () {
  _drawWpts();
  $('wList').querySelectorAll('li').forEach((li, i) => {
    const w = S.wpts[i]; if (!w) return;
    const sm = li.querySelector('small'), b = nextBite(w.lat, w.lon);
    if (sm && b) sm.insertAdjacentHTML('beforeend', `<br><span class="bite">${esc(b)}</span>`);
    const share = document.createElement('button'); share.className = 'x share'; share.title = 'Share with my crew'; share.textContent = '↗';
    share.onclick = (ev) => { ev.stopPropagation(); crewShareSpot(w); };
    li.appendChild(share);
  });
};
drawWpts();

// ---- trip share card: a picture of your track and the day's numbers, for texts and social ----
async function tripCard(t) {
  const W = 1080, H = 1080, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
  const gr = c.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#06172a'); gr.addColorStop(1, '#0b2c4a'); c.fillStyle = gr; c.fillRect(0, 0, W, H);
  const pts = t.pts.map((p) => [p[1], p[2]]), la = pts.map((p) => p[0]), lo = pts.map((p) => p[1]);
  const s = Math.min(...la), n = Math.max(...la), w = Math.min(...lo), e = Math.max(...lo), kx = Math.cos((s + n) / 2 * Math.PI / 180);
  const span = Math.max((n - s), (e - w) * kx, 0.01), sc = 760 / span, cx = (w + e) / 2, cy = (s + n) / 2;
  const P = ([a, b]) => [W / 2 + (b - cx) * kx * sc, 520 - (a - cy) * sc];
  c.strokeStyle = 'rgba(53,194,255,0.18)'; c.lineWidth = 1; for (let x = 0; x < W; x += 60) { c.beginPath(); c.moveTo(x, 120); c.lineTo(x, 920); c.stroke(); }
  c.strokeStyle = '#35c2ff'; c.lineWidth = 6; c.lineJoin = 'round'; c.beginPath(); pts.forEach((p, i) => { const [x, y] = P(p); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke();
  const fish = S.catches.filter((x) => x.trip_id === t.id && !x.deleted);
  c.fillStyle = '#ffd24a'; for (const f of fish) { const [x, y] = P([f.lat, f.lon]); c.beginPath(); c.arc(x, y, 14, 0, 7); c.fill(); }
  const [sx, sy] = P(pts[0]); c.fillStyle = '#7dffb0'; c.beginPath(); c.arc(sx, sy, 12, 0, 7); c.fill();
  const nm = tripNm(t.pts), dur = hhmm((t.end || Date.now()) - t.start), nF = fish.reduce((a, f) => a + f.n, 0);
  const bySp = {}; for (const f of fish) bySp[spLabel(f.species)] = (bySp[spLabel(f.species)] || 0) + f.n;
  c.fillStyle = '#fff'; c.font = '800 54px system-ui, sans-serif'; c.fillText(new Date(t.start).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), 60, 90);
  c.font = '700 40px system-ui, sans-serif'; c.fillStyle = '#cfe9ff';
  c.fillText(`${nm.toFixed(1)} nm · ${dur} on the water${nF ? ` · ${nF} fish` : ''}`, 60, 990);
  c.font = '500 32px system-ui, sans-serif'; c.fillStyle = '#ffd24a';
  c.fillText(Object.entries(bySp).map(([k, v]) => `${v} ${k}`).join(' · ').slice(0, 60), 60, 1040);
  c.textAlign = 'right'; c.fillStyle = '#35c2ff'; c.font = '800 34px system-ui, sans-serif'; c.fillText('breaklinefishing.com', W - 60, 1040);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const file = new File([blob], `breakline-trip-${isoDate(new Date(t.start))}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'My day on the water' }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
}
$('tripShare').onclick = () => { if (TRIP.review?.pts?.length > 1) tripCard(TRIP.review); else status('No track to share yet.', true); };

// ---- clear-view alert: email me when the satellite gets a clear look at my run ----
$('fwClear').onclick = async () => {
  const sb = ACCT.sb; if (!sb || !ACCT.user) { $('fwMsg').textContent = 'Sign in to save alerts.'; return; }
  const c = fwCriteria(), port = c.port || S.home;
  const pct = +prompt('Email me when the hourly satellite can see at least this % of the water in my run (clouds block the rest):', '60'); if (!pct) return;
  const row = { id: newId(), user_id: ACCT.user.id, name: `Clear view within ${Math.round(c.run)} nm of ${port}`.slice(0, 140),
    criteria: { kind: 'clear', run: c.run, port, portLat: c.portLat, portLon: c.portLon, minClear: Math.max(10, Math.min(100, pct)) }, min_nm2: 1 };
  const { error } = await sb.from('water_alerts').insert(row);
  if (error) { $('fwMsg').textContent = `Couldn't save the alert: ${error.message}`; $('fwMsg').classList.add('err'); return; }
  $('fwMsg').classList.remove('err'); $('fwMsg').innerHTML = `Saved. You'll get an email at ${esc(ACCT.user.email)} when ${pct}% of your run is clear on the hourly satellite (at most every 6 hours).`;
  fetch('/api/check-alerts', { method: 'POST' }).then(() => setTimeout(alertsLoad, 1500)).catch(() => {});
  alertsLoad();
};

// ---- crew: share spots and boat positions with the people you fish with (supabase/crew.sql) ----
const CREW = { list: [], cur: store.get('crew', null), spots: [], boats: [], layer: L.layerGroup().addTo(map), timer: null, sharing: store.get('crewShare', false), lastPos: 0 };
function crewMsg(t, err) { $('crewMsg').textContent = t; $('crewMsg').classList.toggle('err', !!err); }
async function crewLoad() {
  const sb = ACCT.sb; if (!sb || !ACCT.user) { $('crewBox').hidden = true; $('crewSignin').hidden = false; return; }
  $('crewBox').hidden = false; $('crewSignin').hidden = true;
  const { data, error } = await sb.from('crew_members').select('crew_id, name, crews(id, name, code, owner)').eq('user_id', ACCT.user.id);
  if (error) { crewMsg(/relation|does not exist|schema cache/i.test(error.message) ? 'Crew is not switched on yet (the database tables need to be added).' : error.message, true); return; }
  CREW.list = (data || []).map((r) => r.crews).filter(Boolean);
  if (!CREW.list.find((c) => c.id === CREW.cur)) CREW.cur = CREW.list[0]?.id || null;
  store.set('crew', CREW.cur);
  $('crewSel').innerHTML = CREW.list.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $('crewSel').value = CREW.cur || ''; $('crewHave').hidden = !CREW.list.length;
  $('crewShareCb').checked = CREW.sharing;
  await crewPull();
}
async function crewPull() {
  const sb = ACCT.sb; if (!sb || !CREW.cur) { CREW.layer.clearLayers(); $('crewInfo').textContent = ''; return; }
  const c = CREW.list.find((x) => x.id === CREW.cur);
  const [m, sp, bo] = await Promise.all([
    sb.from('crew_members').select('user_id, name').eq('crew_id', CREW.cur),
    sb.from('crew_spots').select('*').eq('crew_id', CREW.cur).is('deleted_at', null).order('created_at', { ascending: false }).limit(300),
    sb.from('crew_pos').select('*').eq('crew_id', CREW.cur),
  ]);
  CREW.spots = sp.data || []; CREW.boats = (bo.data || []).filter((b) => b.user_id !== ACCT.user.id && Date.now() - Date.parse(b.at) < 6 * 3600e3);
  $('crewInfo').innerHTML = `Join code <b>${esc(c?.code || '')}</b> · ${(m.data || []).map((x) => esc(x.name || 'crew')).join(', ')}`;
  CREW.layer.clearLayers();
  for (const s of CREW.spots) L.marker([s.lat, s.lon], { icon: L.divIcon({ className: '', html: '<div class="crew-spot"></div>', iconSize: [12, 12], iconAnchor: [6, 6] }) })
    .bindTooltip(`${esc(s.name)}<br><small>from ${esc(s.by_name || 'crew')}</small>`).bindPopup(`<b>${esc(s.name)}</b><br>${posTxt(s.lat, s.lon)}${s.note ? `<br><i>${esc(s.note)}</i>` : ''}<br><small>Shared by ${esc(s.by_name || 'crew')} ${new Date(s.created_at).toLocaleDateString()}</small>`).addTo(CREW.layer);
  for (const b of CREW.boats) {
    const mins = Math.round((Date.now() - Date.parse(b.at)) / 60000);
    L.marker([b.lat, b.lon], { icon: L.divIcon({ className: '', html: `<div class="crew-boat" style="transform:rotate(${b.cog || 0}deg)"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) })
      .bindTooltip(`${esc(b.name || 'Crew boat')} · ${mins < 2 ? 'now' : `${mins} min ago`}${b.sog != null ? ` · ${(+b.sog).toFixed(1)} kt` : ''}`, { permanent: true, direction: 'right', offset: [10, 0], className: 'wpt-label' }).addTo(CREW.layer);
  }
}
function crewName() { return (ACCT.user?.user_metadata?.first_name || ACCT.user?.email?.split('@')[0] || 'crew').slice(0, 40); }
$('crewCreate').onclick = async () => {
  const name = prompt('Name your crew (your boat name works):'); if (!name) return;
  const { data, error } = await ACCT.sb.rpc('crew_create', { p_name: name.slice(0, 60), p_member: crewName() });
  if (error) { crewMsg(error.message, true); return; }
  CREW.cur = data; store.set('crew', CREW.cur); crewMsg('Crew made. Give your crew the join code below.'); crewLoad();
};
$('crewJoin').onclick = async () => {
  const code = prompt('Join code from your captain:'); if (!code) return;
  const { data, error } = await ACCT.sb.rpc('crew_join', { p_code: code.trim().toUpperCase(), p_member: crewName() });
  if (error) { crewMsg(/no crew/i.test(error.message) ? 'No crew with that code.' : error.message, true); return; }
  CREW.cur = data; store.set('crew', CREW.cur); crewMsg('You are in.'); crewLoad();
};
$('crewLeave').onclick = async () => {
  if (!CREW.cur || !confirm('Leave this crew? Spots you shared stay with them.')) return;
  await ACCT.sb.from('crew_members').delete().eq('crew_id', CREW.cur).eq('user_id', ACCT.user.id);
  await ACCT.sb.from('crew_pos').delete().eq('crew_id', CREW.cur).eq('user_id', ACCT.user.id);
  CREW.cur = null; crewLoad();
};
$('crewSel').onchange = () => { CREW.cur = $('crewSel').value; store.set('crew', CREW.cur); crewPull(); };
$('crewShareCb').onchange = () => {
  CREW.sharing = $('crewShareCb').checked; store.set('crewShare', CREW.sharing);
  if (CREW.sharing && !ME.pos) { if (ME.watch == null) { startLocate(); paintLocate(); } crewMsg('Sharing starts once your GPS has a fix. Keep Breakline open on the water.'); }
  if (!CREW.sharing && CREW.cur) ACCT.sb.from('crew_pos').delete().eq('crew_id', CREW.cur).eq('user_id', ACCT.user.id);
};
async function crewShareSpot(w) {
  if (!ACCT.user) { status('Sign in to share spots with a crew.', true); return; }
  if (!CREW.cur) { status('Make or join a crew first (Spots > Crew).', true); $('btnWpts')?.click(); return; }
  const { error } = await ACCT.sb.from('crew_spots').insert({ id: newId(), crew_id: CREW.cur, user_id: ACCT.user.id, by_name: crewName(), name: w.name.slice(0, 80), lat: w.lat, lon: w.lon, note: w.note?.slice(0, 500) || null });
  status(error ? `Couldn't share: ${error.message}` : `Shared "${w.name}" with ${CREW.list.find((c) => c.id === CREW.cur)?.name || 'your crew'}.`, !!error);
  if (!error) crewPull();
}
let crewPrev = null;
async function crewTick() {
  if (!ACCT.user || !CREW.cur) return;
  if (CREW.sharing && ME.pos && Date.now() - CREW.lastPos > 55e3) {
    let sog = null, cog = null;
    if (crewPrev) { const [d, b] = rangeBearing(crewPrev.p, ME.pos), h = (Date.now() - crewPrev.t) / 3600e3; if (h > 0) { sog = +(d / h).toFixed(1); cog = Math.round(b); } }
    crewPrev = { p: ME.pos.slice ? ME.pos.slice() : [ME.pos.lat, ME.pos.lng], t: Date.now() };
    const [la, lo] = Array.isArray(ME.pos) ? ME.pos : [ME.pos.lat, ME.pos.lng];
    await ACCT.sb.from('crew_pos').upsert({ crew_id: CREW.cur, user_id: ACCT.user.id, name: crewName(), lat: +la.toFixed(5), lon: +lo.toFixed(5), sog, cog, at: new Date().toISOString() });
    CREW.lastPos = Date.now();
  }
  crewPull();
}
CREW.timer = setInterval(crewTick, 60e3);
setTimeout(crewLoad, 2500);
// a tapped reading's popup sits in front of the bottom readout + legend (on phones they cover its Save row)
map.on('popupopen', () => document.body.classList.add('pp-open'));
map.on('popupclose', () => document.body.classList.remove('pp-open'));

// ---------- Numbered picks: tap a yellow (Where to fish) or blue (Find your water) circle to see why, and save it as a spot ----------
const RUN_KT = 25;
const runTxt = (d) => `about ${(d / RUN_KT).toFixed(1)} h at ${RUN_KT} kt`;
const dayTxt = () => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const weedSaid = (w, lang = 'en-US') => (w.day ? new Date(`${w.day}T12:00:00Z`).toLocaleDateString(lang, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'earlier this week');
// v222 (round 14): the whole card goes through tx(), so it reads in Spanish and Portuguese too
const dir8 = (deg) => { const p = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) + 360) % 360 / 45) % 8], l = window.BL_I18N?.lang; return l === 'es' || l === 'pt' ? p.replace('W', 'O').replace(/^E$/, l === 'pt' ? 'L' : 'E') : p; };
function hotWhy(s, i) {
  const spk = s.fish || S.species, spc = SPECIES[spk], nm = spc ? tx(spc.label).toLowerCase() : tx('fish'), n = (S.fishSpots || []).length;
  const home = PORTS.find((x) => x[0] === S.home), [dist, brg] = home ? rangeBearing([home[1], home[2]], [s.lat, s.lon]) : [NaN, NaN];
  const pts = [], tips = [], say = (t, v) => pts.push(tx(t, { f: nm, ...v })), tip = (t, v) => tips.push(tx(t, { f: nm, ...v }));
  if (s.d) {
    const d = s.d, [ok0, ok1] = d.ok;
    if (spc?.surfW !== 0) say(d.tf >= 1 ? '<b>{t}</b> is right in the sweet spot for {f} ({a}-{b}°F).' : '<b>{t}</b> is fishable for {f}, just off their best range ({a}-{b}°F).', { t: `${Math.round(d.T)}°F`, a: ok0, b: ok1 });
    if (!d.hourly && spc?.surfW !== 0) say('Clouds hid the hourly satellite here, so that temp is from the daily blend: check it when you get there.');
    if (d.pb > 0.6) { say('<b>On a temperature break:</b> the water changes fast within a couple of miles. Bait piles up on breaks and predators patrol them.'); tip(onBottom(spk) ? 'Drift or anchor where the break crosses structure: bait gathers there, and the fish under it feed.' : 'Troll along the break, warm side first, and watch for birds, bait and weed.'); }
    else if (d.pb > 0.3) say('A weaker temp break runs close by.');
    if (d.pc > 0.6 && !d.plkOnly) { say('<b>On a color edge:</b> blue water meets greener, food-rich water here.'); tip('Work the line where blue meets green.'); }
    if (d.po > 0.6) { say('<b>Steep bottom:</b> a canyon wall, ledge or the shelf edge pushes current and bait up.'); tip('Start on the up-current side of the drop.'); }
    if (d.md > 0.75) { say('<b>Mud bottom:</b> real samples from here came up mud, which {f} dig their burrows in.'); tip('Look for soft, flat returns on the sounder, and drop where the mud starts to slope.'); }
    if (d.gb > 0.75) say('<b>Right bottom:</b> real samples from here came up the kind of bottom {f} hold on.');
    if (d.w.hard && d.ph > 0.6) { say('<b>Hard bottom:</b> charted reefs, wrecks or rock right here. Bottom fish hold tight to structure.'); tip('Mark the structure on the sounder, then anchor or drift up-current of it so baits fall onto it.'); }
    else if (d.w.hard && d.ph > 0.3) say('Charted reefs or wrecks are a mile or two away: worth checking on the way.');
    if (d.pe > 0.6) { say('<b>On an eddy edge:</b> current runs here and warm and cool water meet.'); tip('Fish the edge of the eddy, not the middle.'); }
    if (d.pf > 0.6) { say('<b>On a front:</b> the currents are pulling water together here, which gathers weed, foam and bait.'); tip('Look for a weedline or foam and work along it.'); }
    if (d.pr > 0.5) { pts.push(txD(d.ph > 0.3 ? '<b>On the reef edge</b> ({n} ft, charted reefs or wrecks close by), where Florida captains fish for them.' : '<b>On the reef edge</b> ({n} ft), where Florida captains fish for them.', { f: nm }, reefTxt(d.fm))); tip('Work up and down the edge, and once you raise one, stay at that depth.'); }
    if (d.rig) {
      const { nm: far, r } = d.rig, v = { n: Math.max(1, Math.round(far)), r: rigName(r), d: fmTxt(r[3] / FATHOM) }, blue = spk === 'blue';
      say(far < 1.5 ? '<b>Right at the {r}</b>, in {d} of water.' : '<b>{n} nm from the {r}</b>, in {d} of water.', { ...v, r: esc(v.r) });
      say(blue ? 'Captains work deepwater rigs for blue marlin because the tuna they eat hold there. No study has measured it, so it only adds a little.' : 'Tagged yellowfin stayed around rigs off Louisiana for 5 days on average, and longer at the deeper ones.');
      const c = curAt(r[0], r[1]), kt = c ? Math.hypot(c[0], c[1]) * 1.94384 : 0;
      if (far > 3) { /* too far off to fish the rig itself from here */ } else if (kt >= 0.2) tip(blue ? 'Work the up-current side of the rig first, {s} of it: mark the bait there, then pull live baits past it.' : 'Work the up-current side of the rig first, {s} of it, where the bait stacks up.', { s: dir8(Math.atan2(-c[0], -c[1]) * 180 / Math.PI) });
      else tip('Find which way the current runs and start on the up-current side of the rig.');
    }
    if (d.weed) {
      say(!d.weed.day ? '<b>Floating weed:</b> the satellite saw it about {n} nm away earlier this week. It drifts, so look around.' : d.weed.nm < 1.5 ? '<b>Floating weed:</b> the satellite saw it right here on {d}.' : '<b>Floating weed:</b> the satellite saw it about {n} nm away on {d}.', { n: Math.max(1, Math.round(d.weed.nm)), d: d.weed.day ? weedSaid(d.weed, window.BL_I18N?.lang || 'en') : '' });
      tip('Run the edge of the weed and pitch baits to anything under it.');
    }
    if (d.pl > 0.6) say('<b>On a salinity edge</b>{n}: two kinds of water meet here.', { n: d.sal === d.sal ? ` (${d.sal.toFixed(1)} PSU)` : '' });
    if (d.ox < OX_UP && d.oxAs === 'up') say('<b>Low oxygen below</b> ({o} mg/L at {z}): it keeps the fish up near the surface.', { o: d.ox.toFixed(1), z: d.oxAt });
    if (d.ox < OX_DN && d.oxAs === 'dn') say('<b>Low oxygen</b> ({o} mg/L at {z}): bottom fish move out of water like this, so the score is cut.', { o: d.ox.toFixed(1), z: d.oxAt });
    if (d.ml < MLD_LO - 25) say('<b>Shallow mixed layer</b> ({n} ft): colder water below pins bait and fish near the surface.', { n: Math.round(d.ml) });
    if (d.ml > MLD_HI + 25) { say('<b>Deep mixed layer</b> ({n} ft): fish can spread out and go deep, so the score is trimmed a little.', { n: Math.round(d.ml) }); tip('Run some baits deeper: planers, downriggers or deep divers.'); }
    if (d.sub) say(d.sub.fit >= 1 ? '<b>{t} at {z}</b>, where {f} feed: right in their range there ({a}-{b}°F).' : '<b>{t} at {z}</b>, where {f} feed: outside their range there ({a}-{b}°F), so the score is trimmed.', { t: `${d.sub.T.toFixed(0)}°F`, z: d.sub.at, a: d.sub.ok[0], b: d.sub.ok[1] });
    if (d.bot) say(d.bot.fit >= 1 ? '<b>{t} on the bottom</b> (in their {a}-{b}°F range).' : '<b>{t} on the bottom</b> (outside their {a}-{b}°F range).', { t: `${d.bot.T.toFixed(0)}°F`, a: d.bot.ok[0], b: d.bot.ok[1] });
    if (d.vis === d.vis && d.visOk) say(d.vis >= d.visOk ? 'About <b>{n} ft of visibility</b>: clean water for {f} to hunt in.' : 'Only about <b>{n} ft of visibility</b>; {f} like {a}+ ft, so the score is trimmed a little.', { n: Math.round(d.vis), a: d.visOk });
    if (d.plkOnly) say('<b>Plankton edge:</b> clouds hid the satellite color here, but the ocean model shows a food edge.');
    if (d.kt === d.kt) say(d.kt <= 1.2 ? '{k} kt of current: easy to fish.' : '{k} kt of current: strong, so expect a fast drift.', { k: d.kt.toFixed(1) });
    pts.push(txD('{n} fm of water.', { f: nm }, fmTxt(d.fm)));
    const W = { brk: 'temp breaks', chl: 'color edges', bot: 'steep bottom', eddy: 'eddy edges', hard: 'reefs and wrecks', frt: 'fronts', sal: 'salinity edges' }, top = Object.entries(spc?.w || {}).sort((a, b) => b[1] - a[1])[0];
    if (top) say('For {f}, Breakline weighs {x} the most.', { x: tx(W[top[0]]) });
  } else pts.push(...s.why.map((x) => esc(x)));
  const fl = (L0, u) => L0.map(([l, x]) => `${tx(l).toLowerCase()} (${x}${u})`).join(', ');
  if (watersTxt(s.lat, s.lon)) pts.unshift(`<b class="wtr">${watersTxt(s.lat, s.lon)}</b>`);
  if (s.also?.length) say('Also good here for {x}.', { x: fl(s.also, '') });
  if (s.near?.length) { pts.splice(1, 0, tx('<b>Meat fish close by:</b> {x} within {n} nm.', { x: fl(s.near, '/100'), n: MEAT_NM })); tip('Mix in a few baits for {x} too.', { x: tx(s.near[0][0]).toLowerCase() }); }
  if (learned(spk)) say('Tuned to your {n} logged {f}.', { n: learned(spk).n });
  if (dist === dist) say('{n} nm @ {b}°T from {p}, about {h} h at {k} kt.', { n: dist.toFixed(0), b: Math.round(brg), p: esc(S.home), h: (dist / RUN_KT).toFixed(1), k: RUN_KT });
  if (!tips.length) tip(spc?.bottom ? 'Drop baits on the bottom over the hardest structure on the sounder; move if nothing bites in 15 minutes.' : spc?.inshore ? 'The tides and best times for this spot are in the Where to fish list.' : 'Troll a wide pattern through the area and look for bait, birds and weed.');
  if (s.fish || spc?.bottom) tip('Check the season and limits for {f} first.');
  return {
    title: `Hot spot ${i + 1} for ${spc ? spc.label.toLowerCase() : 'fish'}`,
    play: s.d?.steps?.length ? () => WHYP.start(s, spk, i) : null,
    html: `${s.d?.steps?.length ? `<button type="button" class="ppPlay">▶ ${tx('Play why')}</button>` : ''}<b>${tx('Why go here:')}</b> ${tx('#{i} of {n}, scores <b>{s}/100</b>.', { i: i + 1, n, s: s.score })}<ul>${pts.map((x) => `<li>${x}</li>`).join('')}</ul> <b>${tx('What to do:')}</b> ${tips.join(' ')}`,
    name: `${spc ? spc.label : 'Hot spot'} ${i + 1} · ${dayTxt()}`,
    note: `Where to fish #${i + 1} for ${spc ? spc.label.toLowerCase() : 'fish'}, ${s.score}/100 on ${dayTxt()}: ${s.why.join(', ')}`,
  };
}
function fwWhy(a, i) {
  const h = S.fwHits, f = S.fw, port = f.port || S.home, fmt1 = (x) => x.toFixed(1), fm0 = (x) => Math.round(x).toLocaleString();
  const pts = [];
  if (a.span.T) pts.push(`Water temp ${fwRange(...a.span.T, fmt1)}°F`);
  if (a.span.chl) pts.push(`Color ${fwRange(...a.span.chl, (x) => x.toFixed(2))} mg/m³`);
  if (a.span.fm) pts.push(`${fmSpan(...a.span.fm)} deep`);
  if (a.span.kt) pts.push(`Current ${fwRange(...a.span.kt, fmt1)} kt`);
  if (a.span.mld) pts.push(`Mixed layer ${fwRange(...a.span.mld, fm0)} ft`);
  if (a.span.sal) pts.push(`Salinity ${fwRange(...a.span.sal, (x) => x.toFixed(2))} PSU`);
  if (f.front?.on) pts.push(f.front.mode === 'off' ? 'Away from temp breaks' : 'On a temperature break');
  if (f.sal?.on && f.sal.mode === 'edge') pts.push('On a salinity edge');
  pts.push(`${a.dist.toFixed(0)} nm @ ${Math.round(a.brg)}°T from ${esc(port)}, ${runTxt(a.dist)}`);
  const nm2 = a.nm2 < 10 ? a.nm2.toFixed(1) : Math.round(a.nm2).toLocaleString();
  return {
    title: `Water match ${i + 1}`,
    html: `<b>Why go here:</b> about <b>${nm2} sq nm</b> of water that fits every setting in your Find your water search (#${i + 1} of ${h.areas.length}, biggest first).<ul>${pts.map((x) => `<li>${x}</li>`).join('')}</ul> <b>What to do:</b> the circle marks the middle of the patch; the whole shaded area matches. Patches move with the current, so work toward the side the current is pushing it.`,
    name: `Water match ${i + 1} · ${dayTxt()}`,
    note: `Find your water match ${i + 1} on ${dayTxt()}: ${pts.join(', ').replace(/<[^>]+>/g, '')}`,
  };
}
function pickAt(pt) {
  // nearest numbered circle under the tap; blue (Find your water) wins a tie since it draws on top
  const R = L.Browser.mobile || innerWidth <= 1024 ? 22 : 16; let best = null;
  const look = (lat, lon, mk, bias) => { const [x, y] = project(lat, lon), d = Math.hypot(x - pt.x, y - pt.y) - bias; if (d <= R && (!best || d < best.d)) best = { d, mk }; };
  (S.fwHits?.areas?.slice(0, 15) || []).forEach((a, i) => look(a.lat, a.lon, () => ({ lat: a.lat, lon: a.lon, ...fwWhy(a, i) }), 0.5));
  if ((S.prod === 'fish' && !PN_HOOK.askOn?.()) || S.prod === 'ana') (S.fishSpots || []).forEach((s, i) => look(s.lat, s.lon, () => ({ lat: s.lat, lon: s.lon, ...hotWhy(s, i) }), 0));
  return best ? best.mk() : null;
}
function openPick(p) { if (PN_HOOK.at?.(p.lat, p.lon)) p.fit = true; openReading(L.latLng(p.lat, p.lon), p.title, p); }

function guideHtml(k) {
  const p = PRODUCTS[k] || { name: k === 'weed' ? 'Weedlines' : k }, g = LAYER_GUIDE[k]; if (!g) return '';
  return `<div class="li-hd"><b>${p.name}</b><button class="ghost li-x" aria-label="Close">✕</button></div>`
    + `<h4>What you're looking at</h4><p>${g.what}</p>`
    + `<h4>What's best for fishing</h4><ul>${g.good.map((x) => `<li>${x}</li>`).join('')}</ul>`
    + (g.watch ? `<h4>Keep in mind</h4><p>${g.watch}</p>` : '')
    + `<p class="li-more"><a href="/guide#${k === 'weed' ? 'ftle' : k}" target="_blank" rel="noopener">Full tutorial &rarr;</a></p>`;
}
function guideShow(open) {
  const el = $('layerInfo'), k = S.weedOnly ? 'weed' : S.prod;
  if (open === undefined) open = el.hidden;
  if (!open || !LAYER_GUIDE[k]) { el.hidden = true; return; }
  el.innerHTML = guideHtml(k); el.dataset.k = k + zlevTxt(); el.hidden = false; el.scrollTop = 0;
}
$('lgTitle').addEventListener('click', (ev) => { if (ev.target.closest('.lg-i')) { ev.stopPropagation(); guideShow(); } });
$('layerInfo').addEventListener('click', (ev) => { if (ev.target.closest('.li-x')) guideShow(false); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('layerInfo').hidden) guideShow(false); });
function guideSync() { const el = $('layerInfo'), key = S.prod + zlevTxt(); if (el.dataset.k !== key) guideShow(true); }

// ---------- Water alerts: save the water you're in (or any Find your water search) and get told when it's back ----------
// Alerts live in the account (water_alerts). After every saved-chart update the server re-runs each one
// (api/check-alerts.js) and emails when the water shows up inside your run; the app shows "matching now".
S.alerts = [];
function fwCriteria() {
  fwFromUi();
  const f = JSON.parse(JSON.stringify(S.fw)), port = PORTS.find((x) => x[0] === f.port) || PORTS.find((x) => x[0] === S.home);
  return { ...f, port: port[0], portLat: port[1], portLon: port[2], run: f.run || S.maxRun };
}
// "Find this water again": the conditions at a tapped spot become Find your water settings
async function matchHere(lat, lng) {
  const [c] = await tripConditions([[lat, lng]]), f = S.fw;
  if (!c || c.T == null) { status('No saved water readings at that spot yet (clouds or outside the saved areas).', true); return; }
  Object.assign(f.temp, { on: true, lo: Math.floor((c.T - 1.5) * 2) / 2, hi: Math.ceil((c.T + 1.5) * 2) / 2 });
  if (c.chl != null) Object.assign(f.chl, { on: true, lo: +(c.chl * 0.7).toFixed(2), hi: +(c.chl * 1.4).toFixed(2) });
  else f.chl.on = false;
  if (c.fm != null) Object.assign(f.depth, { on: c.fm >= 10, lo: Math.round(c.fm * 0.6), hi: Math.round(c.fm * 1.6) });
  if (c.kt != null) Object.assign(f.cur, { on: false, lo: null, hi: +(c.kt + 0.5).toFixed(1) });
  Object.assign(f.front, { on: c.brk >= 0.27, mode: 'on' });
  if (c.sal != null) Object.assign(f.sal, { on: false, mode: 'range', lo: +(c.sal - 0.3).toFixed(1), hi: +(c.sal + 0.3).toFixed(1) });
  f.tempSrc = 'hourly'; if (!f.port) f.port = S.home;
  store.set('fw', f); fwToUi();
  map.closePopup();
  $('fwPanel').hidden = false; $('btnFind').classList.add('open'); $('fishPanel').hidden = true; $('anaPanel').hidden = true; $('tripPanel').hidden = true;
  $('fwMsg').classList.remove('err');
  $('fwMsg').innerHTML = `Set from that spot: ${condTxt(c)}. Tap <b>Find water</b> to see where it is now, or <b>Save as alert</b> to be told when it shows up within ${f.run || S.maxRun} nm of ${esc(f.port || S.home)}.`;
}
async function alertsLoad() {
  const sb = ACCT.sb; if (!sb || !ACCT.user) { S.alerts = []; alertsUi(); return; }
  const { data, error } = await sb.from('water_alerts').select('*').order('created_at');
  if (!error) { S.alerts = data; alertsUi(); }
}
function alertName(c) {
  const p = [];
  if (c.temp.on) p.push(`${c.temp.lo ?? ''}-${c.temp.hi ?? ''}°F`);
  if (c.front.on) p.push(c.front.mode === 'off' ? 'off breaks' : 'on a break');
  if (c.chl.on) p.push(`color ${c.chl.lo ?? ''}-${c.chl.hi ?? ''}`);
  if (c.depth.on) p.push(c.depth.hi == null ? `${fmTxt(c.depth.lo ?? 0)}+` : fmSpan(c.depth.lo ?? 0, c.depth.hi));
  if (c.cur.on) p.push(`current ${c.cur.lo ?? 0}-${c.cur.hi ?? ''} kt`);
  if (c.sal.on) p.push(c.sal.mode === 'edge' ? 'salinity edge' : `${c.sal.lo}-${c.sal.hi} PSU`);
  if (c.mld.on) p.push(`MLD ${c.mld.lo ?? 0}-${c.mld.hi ?? ''} ft`);
  return `${p.join(', ') || 'My water'} within ${Math.round(c.run)} nm of ${c.port}`;
}
async function alertSave() {
  const sb = ACCT.sb; if (!sb || !ACCT.user) { $('fwMsg').textContent = 'Sign in to save alerts.'; return; }
  const c = fwCriteria(); if (!FW_KEYS.some((k) => c[k].on)) { $('fwMsg').textContent = 'Turn on at least one thing to look for first.'; return; }
  const name = prompt('Name this alert:', alertName(c).slice(0, 120)); if (name == null) return;
  const minA = +prompt('Smallest patch worth telling you about (square nautical miles):', '5') || 5;
  const row = { id: newId(), user_id: ACCT.user.id, name: (name.trim() || alertName(c)).slice(0, 140), criteria: c, min_nm2: Math.max(1, Math.min(5000, minA)) };
  const { error } = await sb.from('water_alerts').insert(row);
  if (error) { $('fwMsg').textContent = `Couldn't save the alert: ${error.message}`; $('fwMsg').classList.add('err'); return; }
  $('fwMsg').classList.remove('err');
  $('fwMsg').innerHTML = `Saved. Breakline checks it every time new charts land (up to every 10 minutes) and emails ${esc(ACCT.user.email)} when it shows up.`;
  // ask the server to look right away, so "matching now" fills in
  fetch('/api/check-alerts', { method: 'POST' }).then(() => setTimeout(alertsLoad, 1500)).catch(() => {});
  alertsLoad();
}
function alertsUi() {
  const el = $('fwAlerts'); if (!el) return;
  $('fwAlertsHdr').hidden = !S.alerts.length;
  el.innerHTML = S.alerts.map((a) => {
    const m = a.last_match, when = a.last_checked ? new Date(a.last_checked).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'not yet';
    const st = !a.active ? 'Paused' : a.criteria?.kind === 'clear' ? (m ? `<b class="ok">Clear now</b>: ${m.pct}% of your run` : `Cloudy for now (checked ${when})`)
      : m ? `<b class="ok">Matching now</b>: ${m.nm2.toLocaleString()} sq nm, biggest ${m.dist} nm @ ${m.brg}°T` : `Not showing yet (checked ${when})`;
    return `<li data-id="${a.id}"><b>${esc(a.name)}</b><small>${st}</small><div class="row"><button class="ghost al-show">Show</button><button class="ghost al-pause">${a.active ? 'Pause' : 'Resume'}</button><button class="ghost al-del">Delete</button></div></li>`;
  }).join('');
}
async function alertShow(a) {
  if (a.criteria?.kind === 'clear') { map.setView([a.criteria.portLat, chartLon(a.criteria.portLon)], 7); S.hour = null; document.querySelector('[data-prod="goes"]')?.click(); return; }
  S.fw = { ...FW_DEF, ...JSON.parse(JSON.stringify(a.criteria)) };
  for (const k of FW_KEYS) S.fw[k] = { ...FW_DEF[k], ...(a.criteria[k] || {}) };
  store.set('fw', S.fw); fwToUi();
  $('fwPanel').hidden = false; $('btnFind').classList.add('open'); ['fishPanel', 'anaPanel', 'tripPanel'].forEach((x) => { $(x).hidden = true; });
  await findWater();
}
$('fwAlerts').addEventListener('click', async (ev) => {
  const li = ev.target.closest('li[data-id]'); if (!li) return; const a = S.alerts.find((x) => x.id === li.dataset.id); if (!a) return;
  if (ev.target.classList.contains('al-show')) alertShow(a);
  if (ev.target.classList.contains('al-pause')) { await ACCT.sb.from('water_alerts').update({ active: !a.active, updated_at: new Date().toISOString() }).eq('id', a.id); alertsLoad(); }
  if (ev.target.classList.contains('al-del') && confirm(`Delete the alert "${a.name}"?`)) { await ACCT.sb.from('water_alerts').delete().eq('id', a.id); alertsLoad(); }
});
$('fwAlert').onclick = alertSave;
// the link in an alert email: /app?alert=<id> opens it and shows the matching water
const ALERT_LINK = (location.search.match(/[?&]alert=([0-9a-f-]{36})/i) || [])[1];
async function alertFromLink() {
  if (!ALERT_LINK || !ACCT.user) return;
  history.replaceState(null, '', location.pathname);
  const { data } = await ACCT.sb.from('water_alerts').select('*').eq('id', ALERT_LINK).maybeSingle();
  if (data) alertShow(data);
}
ACCT_HOOK.alerts = () => { alertsLoad(); alertFromLink(); };
// the link in the trial "your water showed up" email: /app?at=<lat>,<lon> centers the chart there and marks it.
// Kept in sessionStorage until the chart is actually open, so a signed-out tap still lands on the spot after sign-in.
{
  const at = location.search.match(/[?&]at=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) { sessionStorage.setItem('bl-at', `${at[1]},${at[2]}`); history.replaceState(null, '', location.pathname + location.search.replace(/[?&]at=[^&]*/, '').replace(/^&/, '?')); }
}
function goAt() {
  const v = sessionStorage.getItem('bl-at'); if (!v || !$('gate').hidden) return;   // still behind sign-in: wait
  sessionStorage.removeItem('bl-at'); ACCT.atLink = true; ACCT.place = false;
  const ll = v.split(',').map(Number);
  setTimeout(() => {
    map.invalidateSize({ pan: false });                     // the map was behind the sign-in screen: measure it again first
    map.setView(ll, Math.max(map.getZoom(), 9), { animate: false });
    L.circleMarker(ll, { radius: 14, color: '#35c2ff', weight: 3, fillOpacity: 0.12 }).addTo(map)
      .bindPopup('<b>The water from your email.</b><br>Tap Where to fish for the ranked spots.').openPopup();
  }, 400);
}
setTimeout(goAt, 300);
new MutationObserver(goAt).observe($('gate'), { attributes: true, attributeFilter: ['hidden'] });   // fires when sign-in closes the gate

// ---------- Track my day: record the run, then at the end ask why you turned and what you caught where ----------
// The track and catches stay on the phone and sync to the account (trips / catches tables). Every catch keeps the
// water it came out of, and once there are 3+ of a species, Where to fish and Find your water tune to them.
// Phones pause web GPS when the screen locks, so recording keeps the screen awake (Wake Lock) while it runs.
const WHY = ['Temp break', 'Color change', 'Weed line', 'Birds', 'Bait', 'Marks on the sounder', 'Bite / hookup', 'Current edge', 'Bottom / structure', 'Other boats', 'Just searching', 'Weather / seas'];
const TRIP = { watch: null, lock: null, layer: L.layerGroup().addTo(map), review: null };
S.trip = store.get('tripLive', null);               // the day being recorded, saved after every point
S.trips = store.get('trips', []);                   // finished days on this device (track thinned)
S.catches = store.get('catches', []);
const tripSave = () => store.set('tripLive', S.trip);
const nmBetween = (a, b) => rangeBearing([a[1], a[2]], [b[1], b[2]])[0];
function tripNm(pts) { let d = 0; for (let i = 1; i < pts.length; i++) d += nmBetween(pts[i - 1], pts[i]); return d; }
const hhmm = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const spLabel = (k) => SPECIES[k]?.label || k;

function tripStart() {
  if (!navigator.geolocation) { status('This device has no location service.', true); return; }
  S.trip = { id: newId(), start: Date.now(), pts: [] }; tripSave();
  tripWatch(); tripUi();
}
async function tripWakeLock() {
  try { if ('wakeLock' in navigator && $('tripAwake').checked && !TRIP.lock) { TRIP.lock = await navigator.wakeLock.request('screen'); TRIP.lock.addEventListener('release', () => { TRIP.lock = null; }); } } catch (e) { /* not allowed right now */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.trip) tripWakeLock(); });
function tripWatch() {
  if (TRIP.watch != null) return;
  tripWakeLock();
  TRIP.watch = navigator.geolocation.watchPosition((p) => {
    if (!S.trip || p.coords.accuracy > 150) return;
    const t = p.timestamp || Date.now(), la = p.coords.latitude, lo = p.coords.longitude, last = S.trip.pts[S.trip.pts.length - 1];
    let kt = p.coords.speed != null ? p.coords.speed * 1.94384 : NaN;
    if (last) {
      const d = nmBetween(last, [0, la, lo]), dt = (t - last[0]) / 3600e3;
      if (kt !== kt && dt > 0) kt = d / dt;
      // keep a point every 20 s once you've moved 30 m, and at least every 2 min
      if (!((t - last[0] > 20e3 && d > 0.016) || t - last[0] > 120e3)) return;
    }
    S.trip.pts.push([t, +la.toFixed(5), +lo.toFixed(5), kt === kt ? +kt.toFixed(1) : null]);
    tripSave(); tripDraw(); tripUi();
  }, (e) => { if (e.code === 1) { showLocHelp(); } }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 60000 });
}
function tripStopWatch() {
  if (TRIP.watch != null) navigator.geolocation.clearWatch(TRIP.watch);
  TRIP.watch = null; try { TRIP.lock?.release(); } catch (e) { /* already released */ } TRIP.lock = null;
}

// Where you stopped (under 2 kt for 8+ minutes) and where you turned hard while moving (60°+ over ~2 minutes).
// Skips the first and last mile out of the inlet so the run out and back doesn't count.
function tripEvents(pts) {
  const ev = [], nearPort = (la, lo) => PORTS.some((p) => rangeBearing([p[1], p[2]], [la, lo])[0] < 1.5);
  const spd = pts.map((p, i) => (p[3] != null ? p[3] : i ? nmBetween(pts[i - 1], p) / Math.max(1e-6, (p[0] - pts[i - 1][0]) / 3600e3) : 0));
  for (let i = 0; i < pts.length;) {
    if (spd[i] >= 2) { i++; continue; }
    let j = i; while (j + 1 < pts.length && spd[j + 1] < 2) j++;
    if (pts[j][0] - pts[i][0] >= 8 * 60e3) {
      const seg = pts.slice(i, j + 1), la = seg.reduce((s, p) => s + p[1], 0) / seg.length, lo = seg.reduce((s, p) => s + p[2], 0) / seg.length;
      if (!nearPort(la, lo)) ev.push({ type: 'stop', t: pts[i][0], t1: pts[j][0], lat: +la.toFixed(5), lon: +lo.toFixed(5) });
    }
    i = j + 1;
  }
  const at = (t) => { let k = 0; while (k + 1 < pts.length && pts[k + 1][0] <= t) k++; return k; };
  const turns = [];
  for (let i = 1; i < pts.length - 1; i++) {
    if (spd[i] < 3) continue;
    const a = pts[at(pts[i][0] - 120e3)], b = pts[i], c = pts[Math.min(pts.length - 1, at(pts[i][0] + 120e3) + 1)];
    if (a === b || b === c || nmBetween(a, b) < 0.1 || nmBetween(b, c) < 0.1) continue;
    const h1 = rangeBearing([a[1], a[2]], [b[1], b[2]])[1], h2 = rangeBearing([b[1], b[2]], [c[1], c[2]])[1];
    const d = Math.abs(((h2 - h1 + 540) % 360) - 180);
    if (d >= 60 && !nearPort(b[1], b[2])) turns.push({ type: 'turn', t: b[0], lat: b[1], lon: b[2], turn: Math.round(d), dir: ((h2 - h1 + 360) % 360) < 180 ? 'right' : 'left' });
  }
  // one question per turn: keep the sharpest within 10 minutes, and none during a stop
  for (const tn of turns.sort((x, y) => y.turn - x.turn)) {
    if (ev.some((e) => Math.abs(e.t - tn.t) < 10 * 60e3 || (e.t1 && tn.t >= e.t && tn.t <= e.t1))) continue;
    ev.push(tn);
  }
  return ev.sort((x, y) => x.t - y.t).slice(0, 20).map((e) => ({ ...e, why: [], note: '' }));
}

// The water at a spot, from Breakline's saved charts (same sources as Find your water)
async function tripConditions(points) {
  await preReady;
  if (points.length) await bathy2For({ s: Math.min(...points.map((p) => p[0])) - 0.2, n: Math.max(...points.map((p) => p[0])) + 0.2, w: Math.min(...points.map((p) => p[1])) - 0.2, e: Math.max(...points.map((p) => p[1])) + 0.2 });
  const out = points.map(() => ({}));
  if (!PRE || !points.length) return out;
  const zone = preZoneAt({ lat: points[0][0], lng: points[0][1] }); if (!zone) return out;
  const [T, Tb, chl, cur, sal] = await Promise.all([preGoesFill(zone), preBlend(zone), preChlBest(zone), preCurrents(zone), preLatestGrid(zone, 'sss/smap', PRODUCTS.sss.conv)].map((p) => p.catch(() => null)));
  const tg = T ? gradNm(T) : Tb ? gradNm(Tb) : null;
  points.forEach(([la, lo], i) => {
    const r = out[i], b = bathyFromStatic({ s: la - 0.1, n: la + 0.1, w: lo - 0.1, e: lo + 0.1 });
    let t = T ? sample(T, la, lo) : NaN; if (t !== t && Tb) t = sample(Tb, la, lo);
    if (t === t) r.T = +t.toFixed(1);
    const z = b ? sample(b, la, lo) : NaN; if (z < 0) r.fm = Math.round(-z / FATHOM);
    const c = chl ? sample(chl, la, lo) : NaN; if (c === c) r.chl = +c.toFixed(3);
    if (cur) { const u = sample(cur, la, lo, cur.u), v = sample(cur, la, lo, cur.vv); if (u === u && v === v) r.kt = +(Math.hypot(u, v) * 1.94384).toFixed(2); }
    const g = tg ? sample(tg, la, lo) : NaN; if (g === g) r.brk = +g.toFixed(2);
    const s = sal ? sample(sal, la, lo) : NaN; if (s === s) r.sal = +s.toFixed(2);
  });
  return out;
}
const condTxt = (c) => [c.T != null && `${c.T}°F`, c.fm != null && fmTxt(c.fm), c.chl != null && `${c.chl < 1 ? c.chl.toFixed(2) : c.chl.toFixed(1)} mg/m³`, c.kt != null && `${c.kt.toFixed(1)} kt`, c.brk >= 0.27 && 'on a break'].filter(Boolean).join(' · ');

async function tripStop() {
  if (!S.trip) return;
  tripStopWatch();
  const t = S.trip; t.end = Date.now();
  t.events = tripEvents(t.pts);
  const conds = await tripConditions(t.events.map((e) => [e.lat, e.lon]));
  t.events.forEach((e, i) => { e.c = conds[i]; });
  TRIP.review = t; S.trip = null; tripSave();
  tripUi(); tripDraw();
  if (t.pts.length > 1) map.fitBounds(L.latLngBounds(t.pts.map((p) => [p[1], p[2]])).pad(0.15));
}
function tripReviewPast(id) {
  const t = S.trips.find((x) => x.id === id); if (!t) return;
  TRIP.review = JSON.parse(JSON.stringify(t)); TRIP.review.saved = true;
  tripUi(); tripDraw();
  if (t.pts.length > 1) map.fitBounds(L.latLngBounds(t.pts.map((p) => [p[1], p[2]])).pad(0.15));
}

// species list for a spot: offshore and inshore species for that ocean, plus anything already logged
function speciesNear(la, lo) {
  const keys = speciesFor(oceanAt(la, lo), la, lo).map(([k]) => k);
  for (const c of S.catches) if (!keys.includes(c.species)) keys.push(c.species);
  return keys;
}
function catchForm(ev, idx) {
  const opts = speciesNear(ev.lat, ev.lon).map((k) => `<option value="${k}">${esc(spLabel(k))}</option>`).join('');
  return `<div class="tc-add" data-i="${idx}"><select class="tc-sp"><option value="">Caught something here?</option>${opts}<option value="__other">Other…</option></select>` +
    `<input class="tc-n" type="number" min="1" max="500" value="1" aria-label="How many"><button class="ghost tc-go">Add</button></div>`;
}
function tripUi() {
  const live = !!S.trip, rv = TRIP.review;
  $('tripIdle').hidden = live || !!rv; $('tripLive').hidden = !live; $('tripReview').hidden = !rv;
  $('tripChip').hidden = !live;
  $('btnTrip').classList.toggle('rec', live);
  if (live) {
    const p = S.trip.pts, el = Date.now() - Math.min(S.trip.start, p[0]?.[0] ?? S.trip.start), nm = tripNm(p);
    $('tripStats').textContent = `${hhmm(el)} on the water · ${nm.toFixed(1)} nm · ${p.length} points${TRIP.watch == null ? ' · GPS paused' : ''}`;
    $('tripChip').textContent = `● Tracking ${hhmm(el)} · ${nm.toFixed(1)} nm`;
  }
  if (rv) {
    const nm = tripNm(rv.pts), mine = S.catches.filter((c) => c.trip_id === rv.id && !c.deleted);
    $('tripSum').textContent = `${new Date(rv.start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${hhmm((rv.end || rv.start) - Math.min(rv.start, rv.pts[0]?.[0] ?? rv.start))} · ${nm.toFixed(1)} nm · ${rv.events.length} stops and turns`;
    $('tripEvents').innerHTML = rv.events.map((e, i) => `<li data-i="${i}">
      <b>${i + 1}. ${e.type === 'stop' ? `Stopped ${hhmm(e.t1 - e.t)}` : `Turned ${e.turn}° ${e.dir}`}</b>
      <small>${new Date(e.t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · ${posTxt(e.lat, e.lon)}${e.c && condTxt(e.c) ? `<br>${condTxt(e.c)}` : ''}</small>
      <div class="why">${e.type === 'stop' ? 'What was here?' : 'Why did you turn?'}</div>
      <div class="chips">${WHY.map((w) => `<button class="chip${e.why.includes(w) ? ' on' : ''}" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>
      <input class="tc-note" placeholder="Anything else? (optional)" value="${esc(e.note || '')}">
      ${mine.filter((c) => c.ev === i).map((c) => `<div class="tc-row">🐟 ${c.n} ${esc(spLabel(c.species))} <button class="x tc-del" data-id="${c.id}" title="Remove">&times;</button></div>`).join('')}
      ${catchForm(e, i)}</li>`).join('') || '<li><small>No stops or hard turns found. Add your catches on the map below.</small></li>';
    $('tripOther').innerHTML = mine.filter((c) => c.ev == null).map((c) => `<div class="tc-row">🐟 ${c.n} ${esc(spLabel(c.species))} · ${posTxt(c.lat, c.lon)} <button class="x tc-del" data-id="${c.id}" title="Remove">&times;</button></div>`).join('');
    $('tripSave').textContent = rv.saved ? 'Save changes' : 'Save my day';
  }
  $('tripList').innerHTML = S.trips.slice(-8).reverse().map((t) => {
    const n = S.catches.filter((c) => c.trip_id === t.id && !c.deleted).reduce((s, c) => s + c.n, 0);
    return `<li><button class="ghost" data-id="${t.id}">${new Date(t.start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${(t.nm || 0).toFixed(0)} nm · ${n} fish</button></li>`;
  }).join('');
  $('tripList').querySelectorAll('button').forEach((b) => { b.onclick = () => tripReviewPast(b.dataset.id); });
  tripLearnTxt();
}
function tripLearnTxt() {
  const sp = S.species, L2 = learned(sp), n = S.catches.filter((c) => !c.deleted && c.species === sp).length;
  $('tripLearn').innerHTML = L2 ? `Where to fish is tuned to your <b>${L2.n} ${esc(spLabel(sp).toLowerCase())}</b> catches: ${L2.T ? `${L2.T[0]}-${L2.T[1]}°F` : ''}${L2.fm ? `, ${fmSpan(...L2.fm)}` : ''}.`
    : `Log ${Math.max(0, 3 - n)} more ${esc(spLabel(sp).toLowerCase())} and Where to fish starts tuning to the water you catch them in.`;
}
function tripDraw() {
  TRIP.layer.clearLayers();
  const t = S.trip || TRIP.review;
  if (t && t.pts.length > 1) L.polyline(t.pts.map((p) => [p[1], p[2]]), { color: S.trip ? '#ff5a5f' : '#ffd23f', weight: 3, opacity: 0.9, interactive: false }).addTo(TRIP.layer);
  if (TRIP.review) TRIP.review.events.forEach((e, i) => L.marker([e.lat, e.lon], { icon: L.divIcon({ className: '', html: `<div class="trip-ev ${e.type}">${i + 1}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] }) })
    .on('click', () => { $('tripPanel').hidden = false; $('tripEvents').querySelector(`li[data-i="${i}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }).addTo(TRIP.layer));
  if (S.ov.catches !== false) for (const c of S.catches) if (!c.deleted) L.marker([c.lat, c.lon], { icon: L.divIcon({ className: '', html: `<div class="catch-pin" title="${esc(`${c.n} ${spLabel(c.species)}`)}">🐟</div>`, iconSize: [20, 20], iconAnchor: [10, 10] }), interactive: false }).addTo(TRIP.layer);
}
async function addCatch(species, n, la, lo, ev) {
  const rv = TRIP.review, e = ev != null && rv ? rv.events[ev] : null;
  const [c] = e?.c ? [e.c] : await tripConditions([[la, lo]]);
  S.catches.push({ id: newId(), trip_id: rv?.id || null, ev, species, n: Math.max(1, Math.min(500, n | 0 || 1)), lat: +la.toFixed(5), lon: +lo.toFixed(5),
    t: new Date(e?.t || Date.now()).toISOString(), why: e?.why || [], c, u: Date.now() });
  store.set('catches', S.catches); tripUi(); tripDraw(); tripSync();
}
// a catch logged on the water: tied to the day being recorded, placed where the boat is now
async function addCatchLive(sp, last) {
  const [c] = await tripConditions([[last[1], last[2]]]);
  S.catches.push({ id: newId(), trip_id: S.trip.id, ev: null, species: sp, n: 1, lat: last[1], lon: last[2], t: new Date(last[0]).toISOString(), why: [], c, u: Date.now() });
  store.set('catches', S.catches); tripDraw(); status(`Logged: ${spLabel(sp)}.`);
}
async function tripSaveDay() {
  const rv = TRIP.review; if (!rv) return;
  rv.nm = +tripNm(rv.pts).toFixed(1);
  // keep the phone's copy small: at most ~1,500 points per day
  if (rv.pts.length > 1500) { const k = Math.ceil(rv.pts.length / 1500); rv.pts = rv.pts.filter((p, i) => i % k === 0 || i === rv.pts.length - 1); }
  // the reasons given at a spot travel with the catches logged there (the model weighs them)
  for (const c of S.catches) if (c.trip_id === rv.id && c.ev != null && rv.events[c.ev]) { c.why = rv.events[c.ev].why; c.u = Date.now(); }
  const i = S.trips.findIndex((x) => x.id === rv.id), copy = { ...rv, u: Date.now() }; delete copy.saved;
  if (i >= 0) S.trips[i] = copy; else S.trips.push(copy);
  store.set('trips', S.trips); store.set('catches', S.catches);
  TRIP.review = null; tripUi(); tripDraw(); tripSync();
  status('Day saved. Your catches now help pick where to fish.');
  if (S.prod === 'fish') buildFish(), chart.draw();
}
// account sync: last change wins, like spots
async function tripSync() {
  const sb = ACCT.sb, uid = ACCT.user?.id; if (!sb || !uid) return;
  try {
    const sent = store.get('tripSent', 0);
    const trips = S.trips.filter((t) => (t.u || 0) > sent).map((t) => ({ id: t.id, user_id: uid, started_at: new Date(t.start).toISOString(), ended_at: t.end ? new Date(t.end).toISOString() : null,
      nm: t.nm, track: t.pts.map((p) => [Math.round(p[0] / 1000), p[1], p[2], p[3]]), events: t.events, updated_at: new Date(t.u).toISOString() }));
    if (trips.length) { const { error } = await sb.from('trips').upsert(trips); if (error) throw error; }
    const cs = S.catches.filter((c) => (c.u || 0) > sent).map((c) => ({ id: c.id, user_id: uid, trip_id: c.trip_id && S.trips.some((t) => t.id === c.trip_id) ? c.trip_id : null, species: c.species, n: c.n,
      lat: c.lat, lon: c.lon, caught_at: c.t, why: c.why || [], conditions: c.c || null, note: c.note || null, deleted_at: c.deleted ? new Date(c.u).toISOString() : null, updated_at: new Date(c.u).toISOString() }));
    if (cs.length) { const { error } = await sb.from('catches').upsert(cs); if (error) throw error; }
    // pull what other devices logged
    const { data: rc, error: e3 } = await sb.from('catches').select('id,trip_id,species,n,lat,lon,caught_at,why,conditions,note,deleted_at,updated_at');
    if (e3) throw e3;
    const have = new Map(S.catches.map((c) => [c.id, c]));
    for (const r of rc) {
      const l = have.get(r.id), ru = Date.parse(r.updated_at);
      if (l && (l.u || 0) >= ru) continue;
      const c = { id: r.id, trip_id: r.trip_id, species: r.species, n: r.n, lat: r.lat, lon: r.lon, t: r.caught_at, why: r.why || [], c: r.conditions, note: r.note, deleted: !!r.deleted_at, u: ru, ev: l?.ev };
      if (l) Object.assign(l, c); else S.catches.push(c);
    }
    const { data: rt, error: e4 } = await sb.from('trips').select('id,started_at,ended_at,nm,track,events,updated_at');
    if (e4) throw e4;
    for (const r of rt) {
      const l = S.trips.find((t) => t.id === r.id), ru = Date.parse(r.updated_at);
      if (l && (l.u || 0) >= ru) continue;
      const t = { id: r.id, start: Date.parse(r.started_at), end: r.ended_at ? Date.parse(r.ended_at) : null, nm: r.nm, pts: (r.track || []).map((p) => [p[0] * 1000, p[1], p[2], p[3]]), events: r.events || [], u: ru };
      if (l) Object.assign(l, t); else S.trips.push(t);
    }
    S.trips.sort((a, b) => a.start - b.start);
    store.set('trips', S.trips); store.set('catches', S.catches); store.set('tripSent', Date.now());
    tripUi(); tripDraw();
  } catch (e) { console.warn('trip sync', e); }
}

// What your catches say about a species: the water you actually caught them in (needs 3+)
const pctl = (a, p) => { const v = a.filter((x) => x != null && x === x).sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))] : null; };
function learned(sp) {
  const cs = (S.catches || []).filter((c) => !c.deleted && c.species === sp && c.c);
  const n = cs.reduce((s, c) => s + 1, 0); if (n < 3) return null;
  const col = (k) => cs.map((c) => c.c[k]).filter((x) => x != null), out = { n };
  const tv = col('T'); if (tv.length >= 3) out.T = [Math.round(pctl(tv, 0.1) - 1), Math.round(pctl(tv, 0.9) + 1)];
  const fv = col('fm'); if (fv.length >= 3) out.fm = [Math.max(0, Math.round(pctl(fv, 0.1) * 0.8)), Math.round(pctl(fv, 0.9) * 1.2)];
  const cv = col('chl'); if (cv.length >= 3) out.chl = [+(pctl(cv, 0.1) * 0.8).toFixed(2), +(pctl(cv, 0.9) * 1.25).toFixed(2)];
  const kv = col('kt'); if (kv.length >= 3) out.kt = [0, +(pctl(kv, 0.9) + 0.3).toFixed(1)];
  const bv = col('brk'); if (bv.length >= 3) out.onBreak = bv.filter((x) => x >= 0.2).length / bv.length;
  const tally = {}; for (const c of cs) for (const w of c.why || []) tally[w] = (tally[w] || 0) + 1;
  out.why = Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, v / n]));
  return out;
}
// Species settings for Where to fish, nudged by your catches: your temp window, and more weight on what you say finds fish
function tunedSpecies(sp, key) {
  const L2 = learned(key); if (!L2) return sp;
  // shrink toward the species' usual window until there are plenty of catches (3 catches = half and half)
  const mix = (mine, usual) => Math.round((mine * L2.n + usual * 3) / (L2.n + 3) * 2) / 2;
  const lo = L2.T ? mix(L2.T[0], sp.t[1]) : sp.t[1], hi = L2.T ? mix(L2.T[1], sp.t[2]) : sp.t[2];
  const t = L2.T ? [Math.min(sp.t[0], lo - 3), lo, hi, Math.max(sp.t[3], hi + 3)] : sp.t;
  const w = { ...sp.w }, sum = Object.values(sp.w).reduce((s, x) => s + x, 0), y = L2.why || {};
  if ((y['Temp break'] || 0) >= 0.3 || (L2.onBreak || 0) >= 0.5) w.brk += 0.1;
  if ((y['Color change'] || 0) >= 0.3) w.chl += 0.1;
  if ((y['Bottom / structure'] || 0) >= 0.3) w.bot += 0.1;
  if ((y['Current edge'] || 0) >= 0.3) w.eddy += 0.1;
  const s2 = Object.values(w).reduce((s, x) => s + x, 0); for (const k in w) w[k] = w[k] * sum / s2;
  return { ...sp, t, w, fm: L2.fm ? Math.min(sp.fm, L2.fm[0]) : sp.fm, tuned: L2 };
}

// v269's catch reports box came out in v271 (Tyler: "I just want to provide you with the reports to help score and train
// your model"): reports he sends are logged in qa/field-reports.md and used to check and tune the scoring instead.
try { localStorage.removeItem('breakline.reports'); } catch { /* private mode */ }
// panel wiring
$('btnTrip').onclick = () => { const open = $('tripPanel').hidden; ['fishPanel', 'anaPanel', 'fwPanel'].forEach((x) => { $(x).hidden = true; }); $('tripPanel').hidden = !open; tripUi(); };
$('tripClose').onclick = () => { $('tripPanel').hidden = true; };
$('tripChip').onclick = () => { $('tripPanel').hidden = false; tripUi(); };
$('tripGo').onclick = tripStart;
$('tripEnd').onclick = () => { if (confirm('Stop tracking and review your day?')) tripStop(); };
$('tripAwake').checked = store.get('tripAwake', true);
$('tripAwake').onchange = () => { store.set('tripAwake', $('tripAwake').checked); if ($('tripAwake').checked) tripWakeLock(); else { try { TRIP.lock?.release(); } catch (e) { /* none */ } } };
$('tripSave').onclick = tripSaveDay;
$('tripDiscard').onclick = () => { if (!TRIP.review) return; if (!TRIP.review.saved && !confirm('Throw this day away? The track and its catches won\'t be saved.')) return;
  if (!TRIP.review.saved) { S.catches = S.catches.filter((c) => c.trip_id !== TRIP.review.id); store.set('catches', S.catches); }
  TRIP.review = null; tripUi(); tripDraw(); };
$('tripEvents').addEventListener('click', (ev) => {
  const li = ev.target.closest('li[data-i]'); if (!li || !TRIP.review) return; const e = TRIP.review.events[+li.dataset.i];
  if (ev.target.classList.contains('chip')) { const w = ev.target.dataset.w; e.why = e.why.includes(w) ? e.why.filter((x) => x !== w) : [...e.why, w]; ev.target.classList.toggle('on'); }
  if (ev.target.classList.contains('tc-go')) {
    const box = ev.target.closest('.tc-add'); let sp = box.querySelector('.tc-sp').value;
    if (sp === '__other') sp = (prompt('What species?') || '').trim().slice(0, 40);
    if (!sp) return; addCatch(sp, +box.querySelector('.tc-n').value, e.lat, e.lon, +li.dataset.i);
  }
  if (ev.target.classList.contains('tc-del')) tripDelCatch(ev.target.dataset.id);
});
$('tripEvents').addEventListener('input', (ev) => { if (!ev.target.classList.contains('tc-note')) return; const li = ev.target.closest('li[data-i]'); TRIP.review.events[+li.dataset.i].note = ev.target.value.slice(0, 300); });
$('tripOther').addEventListener('click', (ev) => { if (ev.target.classList.contains('tc-del')) tripDelCatch(ev.target.dataset.id); });
function tripDelCatch(id) { const c = S.catches.find((x) => x.id === id); if (!c) return; c.deleted = true; c.u = Date.now(); store.set('catches', S.catches); tripUi(); tripDraw(); tripSync(); }
// "Add a catch on the map": the next tap on the chart drops it there
document.querySelectorAll('.tripPin').forEach((b) => { b.onclick = () => {
  // while tracking, log it right where the boat is; otherwise the next tap on the chart places it
  const last = S.trip?.pts[S.trip.pts.length - 1];
  if (S.trip && last && b.closest('#tripLive')) { const sp = prompt(`What did you catch? (${speciesNear(last[1], last[2]).map(spLabel).join(', ')})`); if (sp) { const k = speciesNear(last[1], last[2]).find((x) => spLabel(x).toLowerCase() === sp.trim().toLowerCase()) || sp.trim(); addCatchLive(k, last); } return; }
  TRIP.pinning = true; status('Tap the chart where you caught it.');
}; });
map.on('click', (e) => {
  if (!TRIP.pinning) return; TRIP.pinning = false; status('');
  const keys = speciesNear(e.latlng.lat, e.latlng.lng), ans = prompt(`What did you catch here?\n${keys.map((k, i) => `${i + 1}. ${spLabel(k)}`).join('\n')}\n\nType a number or a name, then how many (e.g. "1 x3").`);
  if (!ans) return;
  const m = ans.trim().match(/^(.+?)(?:\s*x\s*(\d+))?$/i), pick = m[1].trim(), k = /^\d+$/.test(pick) ? keys[+pick - 1] : (keys.find((x) => spLabel(x).toLowerCase() === pick.toLowerCase()) || pick);
  if (k) addCatch(k, +(m[2] || 1), e.latlng.lat, e.latlng.lng, null);
});
if (S.trip) { tripWatch(); }
tripUi(); tripDraw();
ACCT_HOOK.trips = tripSync;

// ---------- Offshore pack: save the last 48 hours of every chart for your area, for use with no signal ----------
// Everything comes from Breakline's saved copies (GitHub Pages). The service worker serves these files from its
// cache, and the manifest falls back to the saved one, so with no signal every chart, Find your water and the
// picker still work; live-only extras (weather, tides, HF radar, the NOAA nautical chart) need a connection.
const OFF_CACHE = 'breakline-data-v2', OFF_HOURS = 48;
const BOX_LABEL = { east: 'East Coast & Gulf of Mexico', fl: 'Florida, Bahamas & Turks and Caicos', cr: 'Costa Rica & Panama', cabo: 'Cabo & Mag Bay',
  chiapas: 'Chiapas & Guatemala', cancun: 'Cancún & Cozumel', puntacana: 'Punta Cana', stlucia: 'St. Lucia', pr: 'Puerto Rico & Virgin Islands' };
// v168: "Save for" picks the area. Home area = the saved zone around the home port, with the zoomed-in detail
// (1 km temps, 15-second depth) for about 1.5 x 2 degrees around the port; This map view = the zones under the map
// on screen, with detail for exactly what's on screen.
function offArea() {
  const what = $('offWhat')?.value || 'home', zs = new Set(), b = map.getBounds();
  const hp = PORTS.find((x) => x[0] === S.home);
  const box = what === 'home' && hp ? { s: hp[1] - 1.5, n: hp[1] + 1.5, w: hp[2] - 2, e: hp[2] + 2 } : { s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() };
  const pts = what === 'home' && hp ? [[hp[1], hp[2]]] : [[(box.s + box.n) / 2, (box.w + box.e) / 2], [box.s, box.w], [box.n, box.e], [box.s, box.e], [box.n, box.w]];
  // v197: every saved box under each point that's about as tight as the tightest, not just the tightest: Punta Cana sits in
  // both the Punta Cana and Puerto Rico boxes, PR is smaller, so the pack lacked the Punta Cana box (and was named for PR).
  // The 2x rule keeps the Keys from pulling in the whole East Coast box.
  const BX = PRE?.zones || PRE_BOX, area = (b2) => (b2.n - b2.s) * (b2.e - b2.w);
  for (const [la, lo] of pts) {
    const under = Object.entries(BX).filter(([, b2]) => la >= b2.s && la <= b2.n && lo >= b2.w && lo <= b2.e);
    const min = Math.min(...under.map(([, b2]) => area(b2)));
    for (const [k, b2] of under) if (area(b2) <= 2 * min) zs.add(k);
  }
  return { what, box, zones: [...zs], name: offName(pts[0][0], pts[0][1], what === 'home' && hp ? hp[0] : null, [...zs]) };
}
// v197: name a saved area for the place, not the data box behind it: the Jump-to area it's in (nearest centre wins)
function offName(la, lo, port, zones) {
  const hits = Object.values(ZONES).filter((z) => z.view && la >= z.view[0][0] && la <= z.view[1][0] && lo >= z.view[0][1] && lo <= z.view[1][1])
    .map((z) => [z, Math.hypot(la - (z.view[0][0] + z.view[1][0]) / 2, lo - (z.view[0][1] + z.view[1][1]) / 2)]).sort((a, b) => a[1] - b[1]);
  const place = hits[0]?.[0].label || zones.map((k) => BOX_LABEL[k] || k).join(', ') || `${la.toFixed(1)}, ${lo.toFixed(1)}`;
  return port ? `${port} (${place})` : place;
}
function offZones() { return offArea().zones; }
// zoomed-in detail for the box: the 1 km MUR tiles, the 15-second depth tiles, and (flag on) the global daily tiles
async function offDetail(box) {
  const urls = [], keys = []; let d15n = 0;
  for (let a = Math.floor(box.s); a < box.n; a++) for (let c = Math.floor(box.w); c < box.e; c++) keys.push(`${a}_${c}`);
  if (keys.length > 600) return urls;
  try {
    const ix = await (await fetch(`${LIVE_BASE}mur/index.json?t=${Date.now()}`, { cache: 'no-store' })).json();
    const days = Object.keys(ix.days || {}).filter((d) => ix.days[d].complete).sort(), day = days[days.length - 1];
    if (day) { const have = new Set(ix.days[day].tiles), tag = day.replace(/-/g, ''); urls.push(`${LIVE_BASE}mur/index.json`); for (const k of keys) if (have.has(k)) urls.push(`${LIVE_BASE}mur/${tag}/${k}.gz`); }
  } catch (e) { /* no 1 km copy reachable */ }
  try {
    const ix = await (await fetch('data/depth15/index.json')).json(), have = new Set(ix.tiles);
    for (const k of keys) if (have.has(k)) { urls.push(new URL(`data/depth15/${k}.gz`, location.origin + '/').href); d15n++; }
  } catch (e) { /* none */ }
  if (gtOn()) {
    try {
      const ix = await gtIndex(); urls.push(`${gtBase()}index.json`);
      for (const [layer, lay] of Object.entries(ix?.layers || {})) {
        if ((layer === 'ftle' || layer === 'depth') && !gtNew()) continue;
        const days = Object.keys(lay.days || {}).sort().slice(layer === 'ugos' || layer === 'vgos' ? -6 : -1);   // Fronts read 6 days of currents
        for (const day of days) {
          const m = await gtMeta(layer, day), tag = day.replace(/-/g, ''); urls.push(`${gtBase()}${layer}/${tag}/meta.json`);
          // v198: the seafloor never changes and its coarse tiles are few, so save every zoom of it: contours came and
          // went offline when zooming out past the three saved levels
          for (let z = layer === 'depth' ? 0 : Math.max(0, m.zmax - 3); z <= m.zmax; z++) {
            if (layer === 'depth' && z >= 6 && d15n) continue;   // the app's own 15 arc-second depth already covers this area
            const S2 = m.n * m.base * 2 ** (7 - z), q = m.zooms[z];
            // v172: coarse tiles (2.5 degrees or wider) also cover 12 degrees around the area: Fronts, currents and the
            // zoomed-out background read a much wider window than the screen (a few dozen small tiles)
            const pad = S2 >= (layer === 'ftle' ? 5 : 2.5) ? 12 : 0, bx = { s: box.s - pad, n: box.n + pad, w: box.w - pad, e: box.e + pad };
            for (let y = Math.max(0, Math.floor((bx.s + 90) / S2)); y <= Math.min(q.ny - 1, Math.floor((bx.n + 90) / S2)); y++) {
              for (let x = Math.floor((bx.w + 180) / S2); x <= Math.floor((bx.e + 180) / S2); x++) { const xw = ((x % q.nx) + q.nx) % q.nx; if (gtHas(m, z, xw, y)) urls.push(`${gtBase()}${layer}/${tag}/${z}/${xw}/${y}.gz`); }
            }
          }
        }
      }
    } catch (e) { console.warn('offline global tiles', e); }
  }
  return urls.map((u) => new URL(u, location.href).href);
}
function offFiles(zones) {
  const cutHour = new Date(Date.now() - OFF_HOURS * 3600e3).toISOString().slice(0, 13), cutDay = cutHour.slice(0, 10);
  const files = [];
  for (const [k, e] of Object.entries(PRE?.items || {})) {
    if (!e.file || !zones.includes(k.split('/')[0])) continue;
    const when = k.split('/').pop();
    // the latest copy of each daily product, plus every scan and pass from the last 48 h (and the day before, for the blends),
    // and v168: all 7 days of the saved Copernicus currents, which Fronts reads 6 days of
    if (when === 'latest' || k.includes('/cur/cm') || (k.includes('/goes/') ? when.slice(0, 13) >= cutHour : when >= addDays(cutDay, -1))) files.push(e.file);
  }
  return files;
}
async function offlinePack() {
  const btn = $('offGo'), msg = (t, err) => { $('offMsg').innerHTML = t; $('offMsg').classList.toggle('err', !!err); };
  if (!('caches' in window)) { msg('This browser can\'t save charts for offline use.', true); return; }
  btn.disabled = true;
  try {
    await loadManifest(); if (!PRE) throw new Error('Couldn\'t reach the saved charts. Try again with signal.');
    const area = offArea(), zones = area.zones; if (!zones.length) throw new Error('Breakline doesn\'t save charts for this area yet.');
    const c = await caches.open(OFF_CACHE), files = offFiles(zones);
    msg('Working out what to save…');
    const detail = await offDetail(area.box);
    const est = await offEstimate(area, detail);
    if (est > OFF_CAP_MB) throw new Error(`That's about ${Math.round(est)} MB, more than the ${OFF_CAP_MB} MB offline limit. Zoom in to a smaller area (Save for: This map view) and try again.`);
    // the manifest, so the app knows what it has with no signal
    await c.put(`${LIVE_BASE}manifest.json`, new Response(JSON.stringify(PRE), { headers: { 'content-type': 'application/json' } }));
    // app files and the shipped depth/wreck/spot data (also cached by the service worker on install)
    const statics = ['app', 'app.html', 'app.js', 'style.css', 'track.js', 'loran.js', 'solunar.js', 'vendor/supabase.js', 'vendor/leaflet.js', 'vendor/leaflet.css',
      'vendor/d3-array.min.js', 'vendor/d3-contour.min.js', 'data/wrecks.json', 'data/spots.json', 'data/rigs.json', 'data/places.json', 'data/tide_stations.json', 'data/seabed.bin',
      // v166: every built-in depth grid (6 MB in all), not 8 of them: wide-zoom contours dropped out offline outside those
      'data/depth15/index.json', ...B2_NAMES.flatMap((n) => [`data/bathy_${n}.json`, `data/bathy_${n}.bin`]),
      // v199: and the exact files this page loaded (app.js?v=199, style.css?v=199, ...), so a reload with no signal finds them
      ...[...document.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="manifest"][href]')].map((x) => x.src || x.href).filter((u) => u.startsWith(location.origin))];
    let done = 0, bytes = 0, failed = 0;
    const todo = [...files.map((f) => `${LIVE_BASE}${f}`), ...detail, ...statics.map((f) => new URL(f, location.origin + '/').href)];
    const one = async (u) => {
      try {
        if (!u.startsWith(location.origin) && !u.endsWith('.json') && await c.match(u)) { done++; return; }   // chart files never change once saved
        const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status);
        const b = await r.clone().blob(); bytes += b.size;
        await c.put(u, r);
        done++;
      } catch (e) { failed++; }
      if ((done + failed) % 4 === 0) msg(`<progress max="${todo.length}" value="${done + failed}"></progress> Saving ${done + failed} of ${todo.length} (${files.length} charts + ${detail.length} zoomed-in tiles + ${statics.length} app files)…`);
    };
    for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(one));
    // drop chart files older than the pack window that nothing points at any more
    const keep = new Set(Object.values(PRE.items).map((e) => e.file).filter(Boolean));
    for (const req of await c.keys()) { const m = req.url.match(/\/live\/([^/?]+\.png)$/); if (m && !keep.has(m[1])) await c.delete(req); }
    const byFile = new Map(Object.values(PRE.items).filter((e) => e.file).map((e) => [e.file, e]));
    const days = files.map((f) => (byFile.get(f)?.time || '').slice(0, 10)).filter(Boolean).sort();
    const id = Date.now().toString(36);
    const info = { id, name: area.name, at: Date.now(), zones, what: area.what, box: area.box, charts: files.length, detail: detail.length, apps: statics.length, mb: +(bytes / 1048576).toFixed(1), failed, newest: days[days.length - 1] || null };
    // v197: several saved areas at once. Saving the same place again replaces it; other places stay
    const packs = offPacks(), same = packs.filter((x) => x.name === info.name);
    for (const x of same) store.set(`offUrls.${x.id}`, null);
    store.set(`offUrls.${id}`, [...files.map((f) => `${LIVE_BASE}${f}`), ...detail]);
    store.set('offPacks', [...packs.filter((x) => x.name !== info.name), info]); offShow(); offBanner();
    if (failed) msg(`Saved ${done} files; ${failed} didn't download. Tap again with better signal to finish.`, true);
  } catch (e) { msg(e.message, true); } finally { btn.disabled = false; }
}
// v166: about how big a download is before it starts (the saved PNGs run ~0.15 bytes per grid cell), a size cap,
// a 7-day life for a saved area, and a Delete button
const OFF_CAP_MB = 300, OFF_KEEP_DAYS = 7;
function offEstimateMb(files) {
  const by = new Map(Object.values(PRE?.items || {}).filter((e) => e.file).map((e) => [e.file, e]));
  return files.reduce((n, f) => n + (by.get(f)?.nx || 500) * (by.get(f)?.ny || 500) * 0.16, 0) / 1048576 + 8;   // + ~8 MB of app files and built-in depth grids
}
// v197: the zoomed-in tiles were guessed at 30 KB each, so Punta Cana read "about 8 MB" and took 18. Weigh a dozen of the
// actual tiles (spread across the list) and scale up; they'd be downloaded by the save anyway
const OFF_EST = new Map();
async function offEstimate(area, detail) {
  const key = JSON.stringify([area.zones, Object.values(area.box).map((x) => +x.toFixed(1))]);
  if (!detail && OFF_EST.has(key)) return OFF_EST.get(key);
  detail ||= await offDetail(area.box);
  const gz = detail.filter((u) => u.endsWith('.gz')); let det = 0;
  if (gz.length) {
    const n = Math.min(12, gz.length), pick = Array.from({ length: n }, (_, i) => gz[Math.floor((i + 0.5) * gz.length / n)]);
    const sz = (await Promise.all(pick.map((u) => fetch(u).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? b.size : null)).catch(() => null)))).filter((x) => x != null);
    det = (sz.length ? sz.reduce((a, b) => a + b, 0) / sz.length : 40000) * gz.length / 1048576;
  }
  const est = offEstimateMb(offFiles(area.zones)) + det; OFF_EST.set(key, est); return est;
}
// v197: saved areas as a list (was one at a time). Each keeps the list of files it saved, so deleting one removes only
// what no other saved area uses
function offPacks() {
  let a = store.get('offPacks', null);
  if (!a) {
    const old = store.get('offPack', null);
    a = old ? [{ ...old, id: 'p0', name: old.zones.map((z) => BOX_LABEL[z] || z).join(', ') }] : [];
    store.set('offPacks', a); store.set('offPack', null);
  }
  return a;
}
async function offDelete(id, note) {
  const packs = offPacks(), rest = id ? packs.filter((x) => x.id !== id) : [];
  try {
    const c = await caches.open(OFF_CACHE);
    if (!rest.length) { for (const req of await c.keys()) if (/\/live\/|\/depth15\/|breakline-tiles\.[^/]*workers\.dev|\/gt\//.test(req.url)) await c.delete(req); }
    else {
      const keep = new Set(rest.flatMap((x) => store.get(`offUrls.${x.id}`, []) || []));
      for (const u of store.get(`offUrls.${id}`, []) || []) if (!keep.has(u)) await c.delete(u);
    }
  } catch (e) { /* nothing saved */ }
  for (const x of packs) if (!rest.includes(x)) store.set(`offUrls.${x.id}`, null);
  store.set('offPacks', rest); offShow(note); offBanner?.();
}
function offShow(note) {
  const el = $('offMsg'); if (!el) return;
  el.classList.remove('err');
  const packs = offPacks(), day = (t) => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const rows = packs.map((p) => {
    const hrs = Math.round((Date.now() - p.at) / 3600e3), left = Math.max(0, Math.ceil(OFF_KEEP_DAYS - (Date.now() - p.at) / 864e5));
    return `<span class="offRow"><b>${hesc(p.name || p.zones.join(', '))}</b><br>Saved ${day(p.at)} (${hrs < 1 ? 'just now' : hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`})`
      + `${p.newest ? ` · data through ${new Date(`${p.newest}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''} · ${p.mb} MB · kept ${left} more day${left === 1 ? '' : 's'}`
      + `${p.failed ? `<br>${p.failed} files didn't download; save this area again with signal to finish.` : ''} <button class="linkish" type="button" data-offdel="${hesc(p.id)}">Delete</button></span>`;
  }).join('<br>');
  el.innerHTML = `${note ? `${hesc(note)}<br>` : ''}${packs.length ? `<b>Saved areas (${packs.length})</b><br>${rows}<br>` : 'Nothing saved yet. Do this at the dock, on Wi-Fi. '}`
    + `<span id="offEst"></span> Each saved area is kept ${OFF_KEEP_DAYS} days; saving a new one keeps the others.`;
  el.querySelectorAll('[data-offdel]').forEach((b) => { b.onclick = () => { const p = packs.find((x) => x.id === b.dataset.offdel); if (confirm(`Delete the saved charts for ${p?.name || 'this area'} from this device?`)) offDelete(b.dataset.offdel, 'Saved area deleted.'); }; });
  if (OFF_EST_LAST) $('offEst').textContent = OFF_EST_LAST;
}
// the size of what "Download" would save, worked out when the panel opens or "Save for" changes (not on every app load)
let OFF_EST_LAST = '', OFF_EST_RUN = 0;
async function offEstimateShow() {
  const run = ++OFF_EST_RUN, set = (t) => { OFF_EST_LAST = t; const e = $('offEst'); if (e) e.textContent = t; };
  if (netOff()) { set(''); return; }
  try {
    await loadManifest(); const area = offArea();
    if (!area.zones.length) { set('Breakline doesn\'t save charts for this map view yet.'); return; }
    const what = area.what === 'home' ? 'Your home area' : 'This map view';
    set(`${what} (${area.name}): working out the size…`);
    const est = await offEstimate(area); if (run !== OFF_EST_RUN) return;
    // v202: the sampled estimate lands within ~20% either way (Punta Cana: 21 est / 18.6 saved, then 16 est / 20.6 saved),
    // so quote a ceiling, rounded up to the next 5 MB, for people on cell data
    set(`${what} (${area.name}) is up to ${Math.ceil(est * 1.3 / 5) * 5} MB.`);
  } catch (e) { if (run === OFF_EST_RUN) set(''); }
}
$('offWhat').addEventListener('change', offEstimateShow);
$('btnWpts').addEventListener('click', () => setTimeout(offEstimateShow, 400));
// v198: "This map view" follows the map: the size line used to keep the last area's number while panning
{ let t = null; map.on('moveend', () => {
  if (($('offWhat')?.value || 'home') !== 'view' || !$('offMsg')?.offsetParent) return;
  const e = $('offEst'); if (e && OFF_EST_LAST) { OFF_EST_LAST = 'Working out the size of this map view…'; e.textContent = OFF_EST_LAST; }
  clearTimeout(t); t = setTimeout(offEstimateShow, 800);
}); }
$('offGo').onclick = offlinePack;
offShow();
{ const p = offPacks().find((x) => Date.now() - x.at > OFF_KEEP_DAYS * 864e5); if (p) offDelete(p.id, `Your saved charts for ${p.name} from ${new Date(p.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} expired after ${OFF_KEEP_DAYS} days.`); }
// with no signal, say so once, so nobody waits on a chart that can't load
addEventListener('offline', () => status(offPacks().length ? 'No signal: showing your saved charts. Weather, tides and HF radar need a connection.' : 'No signal: showing only charts you already opened. Weather, tides and HF radar need a connection.', true));
// v166: a standing "You're offline" banner while there's no connection (the toast above goes away; this stays)
// v197: navigator.onLine only knows whether there's a network interface, not whether anything answers (a phone on a
// boat's dead Wi-Fi, a blocked connection), so the UAT pass cut the network and saw no banner. A tiny HEAD request
// (the service worker never answers those from cache) checks for real: every 60 s, every 15 s while down
async function netCheck() {
  if (NET.busy) return; NET.busy = true; clearTimeout(NET.t);
  let ok = navigator.onLine;
  if (ok) {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 4000);
    try { await NET.raw('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store', signal: ac.signal }); } catch (e) { ok = false; }
    clearTimeout(to);
  }
  NET.busy = false;
  if (NET.down !== !ok) {
    NET.down = !ok; offBanner();
    // a "server is down" note that got in before this check finished: the banner explains it now
    const st = $('status'); if (NET.down && st.classList.contains('err') && !/offline|signal/i.test(st.textContent)) status('');
  }
  if (document.visibilityState === 'visible') NET.t = setTimeout(netCheck, NET.down ? 15000 : 60000);
}
// v198: offline, a dashed outline of each saved area, so it's clear where the saved charts stop when zooming out
function offOutline(show) {
  for (const r of NET.rects) r.remove(); NET.rects = [];
  if (!show) return;
  for (const p of offPacks()) if (p.box) NET.rects.push(L.rectangle([[p.box.s, p.box.w], [p.box.n, p.box.e]], { color: '#ffb74d', weight: 2, dashArray: '6 6', fill: false, interactive: false }).addTo(map));
}
function offBanner() {
  let b = $('offBanner');
  if (!b) { b = document.createElement('div'); b.id = 'offBanner'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
  const packs = offPacks(), p = packs[packs.length - 1];
  b.textContent = `You're offline${p ? ` · showing charts saved ${new Date(p.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}${packs.length > 1 ? ` (${packs.length} areas)` : ''} · dashed line = saved area` : ' · only charts you already opened · save an area for offline in Settings'}`;
  b.hidden = !netOff(); offOutline(!b.hidden);
}
addEventListener('offline', () => { NET.down = true; offBanner(); netCheck(); }); addEventListener('online', netCheck);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') netCheck(); });
offBanner(); netCheck();   // v198: at once (was after 5 s), so an offline reload says so within a few seconds

// ---------- Find your water: search Breakline's saved charts for every patch inside your run that matches ----------
// Runs on our own copies (checked against NOAA every 10 minutes), so it works even when NOAA is down.
const FW_KEYS = ['depth', 'temp', 'front', 'chl', 'cur', 'mld', 'sal'];
const FW_DEF = {
  port: null, run: null, tempSrc: 'hourly', curSrc: 'sat',
  depth: { on: true, lo: 20, hi: null }, temp: { on: true, lo: null, hi: null }, front: { on: false, mode: 'on' },
  chl: { on: false, lo: 0.08, hi: 0.4 }, cur: { on: false, lo: null, hi: 1.5 }, mld: { on: false, lo: null, hi: 150 },
  sal: { on: false, mode: 'range', lo: 35, hi: 36.5 },
};
const FW_CELL = 0.04;                 // ~2.4 nm, the saved charts' grid
// Temp-break cutoffs in °F per nm, set from the saved charts off the Carolinas and Florida (Nov 2026):
// "on" ~ the sharpest 10% of the water, "strong" ~ the sharpest 5%. The blend is smoother, so its cutoffs are lower.
const FW_BRK = { hourly: { on: 0.27, strong: 0.4, off: 0.1 }, blend: { on: 0.15, strong: 0.21, off: 0.06 } };
function fwLoad() {
  const st = store.get('fw', {}) || {};
  S.fw = { ...FW_DEF, ...st };
  for (const k of FW_KEYS) S.fw[k] = { ...FW_DEF[k], ...(st[k] || {}) };
  if (S.fw.temp.lo == null && S.fw.temp.hi == null) { const sp = SPECIES[S.species] || SPECIES.yellowfin; S.fw.temp.lo = sp.t[1]; S.fw.temp.hi = sp.t[2]; }
}
fwLoad();
const fwNum = (el) => (el && el.value.trim() !== '' && isFinite(+el.value) ? +el.value : null);
function fwToUi() {
  const f = S.fw;
  $('fwPort').value = PORTS.some((p) => p[0] === f.port) ? f.port : S.home;
  $('fwRun').value = f.run || S.maxRun;
  document.querySelectorAll('#fwPanel .fwc').forEach((el) => {
    const c = f[el.dataset.k];
    el.querySelector('.on').checked = !!c.on; el.classList.toggle('on', !!c.on);
    if (el.querySelector('.lo')) { const b = el.dataset.k === 'depth' ? fmBox : (x) => x ?? ''; el.querySelector('.lo').value = b(c.lo); el.querySelector('.hi').value = b(c.hi); }
    if (el.querySelector('.mode')) el.querySelector('.mode').value = c.mode;
  });
  document.querySelectorAll('#fwTempSrc button').forEach((b) => b.classList.toggle('on', b.dataset.v === f.tempSrc));
  document.querySelector('#fwPanel .salr').hidden = f.sal.mode !== 'range';
  $('fwCurSrc').value = f.curSrc || 'sat';
}
function fwFromUi() {
  const f = S.fw;
  f.port = $('fwPort').value; f.run = fwNum($('fwRun'));
  document.querySelectorAll('#fwPanel .fwc').forEach((el) => {
    const c = f[el.dataset.k];
    c.on = el.querySelector('.on').checked; el.classList.toggle('on', c.on);
    if (el.querySelector('.lo')) { const b = el.dataset.k === 'depth' ? fmUnbox : (x) => x; c.lo = b(fwNum(el.querySelector('.lo'))); c.hi = b(fwNum(el.querySelector('.hi'))); }
    if (el.querySelector('.mode')) c.mode = el.querySelector('.mode').value;
  });
  document.querySelector('#fwPanel .salr').hidden = f.sal.mode !== 'range';
  f.curSrc = $('fwCurSrc').value;
  store.set('fw', f);
}
async function preLatestGrid(zone, key, conv) {
  const e = preEntry(`${zone}/${key}/latest`);
  return e?.file ? preGrid(e, conv) : null;
}
// Color for searches and alerts: the newest clear satellite pass from the last 3 days at each spot (VIIRS NOAA-20/21,
// Sentinel-3A/B), with NOAA's gap-filled DINEOF under it where clouds blocked every pass (DINEOF runs ~2-3 weeks behind).
async function preChlBest(zone) {
  const base = (await preLatestGrid(zone, 'chl/cm_l4', CHL).catch(() => null)) || await preLatestGrid(zone, 'chl/dineof', CHL).catch(() => null), cut = addDays(isoDate(new Date()), -3);
  const keys = Object.keys(PRE.items).filter((k) => k.startsWith(`${zone}/chl/`) && /\/chl\/(n21|n20|s3a|s3b)\//.test(k) && PRE.items[k].file && k.split('/').pop() >= cut)
    .sort((a, b) => b.split('/').pop().localeCompare(a.split('/').pop()));
  const passes = await Promise.all(keys.map((k) => preGrid(PRE.items[k], CHL)));
  const g0 = base || passes[0]; if (!g0) return null;
  const v = new Float32Array(g0.nx * g0.ny); let fresh = 0, any = 0;
  for (let j = 0; j < g0.ny; j++) for (let i = 0; i < g0.nx; i++) {
    const k = j * g0.nx + i, la = g0.lat0 + j * g0.dlat, lo = g0.lon0 + i * g0.dlon; let x = NaN;
    for (const p of passes) { x = sample(p, la, lo); if (x === x) { fresh++; break; } }
    if (x !== x && base) x = base.v[k];
    v[k] = x; if (x === x) any++;
  }
  return { ...g0, v, date: keys.length ? keys[0].split('/').pop() : base.date, freshPct: any ? Math.round(100 * fresh / any) : 0, gapDate: base?.date };
}
// newest clear GOES-19 look at every pixel over the last 24 saved hours
async function preGoesFill(zone) {
  const hours = Object.keys(PRE.items).filter((k) => k.startsWith(`${zone}/goes/`) && !PRE.items[k].none).sort().slice(-24);
  if (!hours.length) return null;
  const fill = preEntry(`${zone}/goesfill/latest`), newest = hours[hours.length - 1].split('/')[2];
  if (fill?.file && fill.hours?.[fill.hours.length - 1] === newest) return { ...(await preGrid(fill, SST_C)), times: [newest], hourly: true };
  const grids = await Promise.all(hours.map((k) => preGrid(PRE.items[k], SST_C)));
  const last = grids[grids.length - 1], v = last.v.slice();
  for (let k = grids.length - 2; k >= 0; k--) { const sl = grids[k].v; for (let i = 0; i < v.length; i++) if (v[i] !== v[i]) v[i] = sl[i]; }
  return { ...last, v, times: [hours[hours.length - 1].split('/')[2]], hourly: true };
}
async function preBlend(zone) {
  const id = preLatest(zone, 'sst', 'mur') || preLatest(zone, 'sst', 'geopolar');
  return id ? preGrid(PRE.items[id], SST_C) : null;
}
// gradient strength per nautical mile (central difference: spans ~5 nm on the saved charts)
function gradNm(g) {
  const out = new Float32Array(g.nx * g.ny).fill(NaN), dy = g.dlat * 60;
  for (let j = 1; j < g.ny - 1; j++) {
    const dx = g.dlon * 60 * Math.cos((g.lat0 + j * g.dlat) * Math.PI / 180);
    for (let i = 1; i < g.nx - 1; i++) {
      const k = j * g.nx + i, m = Math.hypot((g.v[k + 1] - g.v[k - 1]) / (2 * dx), (g.v[k + g.nx] - g.v[k - g.nx]) / (2 * dy));
      if (m === m) out[k] = m;
    }
  }
  return { ...g, v: out };
}
const fwIn = (x, lo, hi) => x === x && (lo == null || x >= lo) && (hi == null || x <= hi);
const fwRange = (a, b, f) => (f(a) === f(b) ? f(a) : `${f(a)}-${f(b)}`);
async function findWater() {
  fwFromUi();
  const f = S.fw, port = PORTS.find((x) => x[0] === f.port), on = (k) => f[k].on;
  const msg = (t, err) => { $('fwMsg').innerHTML = t; $('fwMsg').classList.toggle('err', !!err); };
  if (!port) return msg('Pick a home port.', true);
  if (!FW_KEYS.some(on)) return msg('Turn on at least one thing to look for.', true);
  const R = clamp(f.run || S.maxRun, 5, 400);
  for (const k of ['depth', 'temp', 'chl', 'cur', 'mld']) if (on(k) && f[k].lo != null && f[k].hi != null && f[k].lo > f[k].hi) return msg('One of the ranges has its min above its max.', true);
  if (on('sal') && f.sal.mode === 'range' && f.sal.lo != null && f.sal.hi != null && f.sal.lo > f.sal.hi) return msg('The salinity range has its min above its max.', true);
  $('fwGo').disabled = true; msg('Searching the saved charts…'); $('fwList').innerHTML = '';
  try {
    await preReady; if (!PRE) await loadManifest();
    if (!PRE) throw new Error('The saved charts didn\'t load. Check your connection and try again.');
    const pla = port[1], plo = port[2], dLa = R / 60, dLo = R / (60 * Math.cos(pla * Math.PI / 180));
    let box = { s: pla - dLa, n: pla + dLa, w: plo - dLo, e: plo + dLo };
    // the saved-chart box holding most of the run (the smaller box wins a tie: same data, less to load)
    const zs = Object.entries(PRE.zones || PRE_BOX).map(([k, b]) => [k, b, Math.max(0, Math.min(b.n, box.n) - Math.max(b.s, box.s)) * Math.max(0, Math.min(b.e, box.e) - Math.max(b.w, box.w)), (b.n - b.s) * (b.e - b.w)])
      .filter((z) => z[2] > 0).sort((a, b) => b[2] - a[2] || a[3] - b[3]);
    if (!zs.length) throw new Error('Breakline doesn\'t have saved charts around that port yet.');
    const [zone, zb] = zs[0];
    box = { s: Math.max(box.s, zb.s), n: Math.min(box.n, zb.n), w: Math.max(box.w, zb.w), e: Math.min(box.e, zb.e) };
    const got = {};
    const tempSrc = f.tempSrc === 'blend' ? 'blend' : 'hourly';
    await Promise.all([
      (on('temp') || on('front')) && (tempSrc === 'hourly' ? preGoesFill(zone) : preBlend(zone)).then((g) => { got.temp = g; }),
      on('chl') && preChlBest(zone).then((g) => { got.chl = g; }),
      on('cur') && (f.curSrc && f.curSrc !== 'sat' ? preModelCurrents(f.curSrc, zone) : preCurrents(zone)).then((g) => { got.cur = g; }),
      on('mld') && preLatestGrid(zone, 'mld/ohc', PRODUCTS.mld.conv).then((g) => { got.mld = g; }),
      on('sal') && preLatestGrid(zone, 'sss/smap', PRODUCTS.sss.conv).then((g) => { got.sal = g; }),
    ].filter(Boolean).map((p) => p.catch((e) => console.warn('find water layer', e))));
    await bathy2For(box); const dep = bathyFromStatic(box);
    const tg = on('front') && got.temp ? gradNm(got.temp) : null, sg = on('sal') && f.sal.mode === 'edge' && got.sal ? gradNm(got.sal) : null;
    const LBL = { depth: 'depth', temp: 'water temp', front: 'temp breaks', chl: 'color', cur: 'currents', mld: 'mixed layer', sal: 'salinity' };
    const have = { depth: !!dep, temp: !!got.temp, front: !!got.temp, chl: !!got.chl, cur: !!got.cur, mld: !!got.mld, sal: !!got.sal };
    const use = FW_KEYS.filter((k) => on(k) && have[k]), missing = FW_KEYS.filter((k) => on(k) && !have[k]);
    if (!use.length) throw new Error(`No saved ${missing.map((k) => LBL[k]).join(', ')} for this area yet. Try again in a few minutes.`);
    const nx = Math.round((box.e - box.w) / FW_CELL) + 1, ny = Math.round((box.n - box.s) / FW_CELL) + 1, n = nx * ny;
    const hit = new Uint8Array(n), V = {};
    for (const k of ['fm', 'T', 'chl', 'kt', 'mld', 'sal']) V[k] = new Float32Array(n).fill(NaN);
    let water = 0, matched = 0, blind = 0;
    // salinity edge: the sharpest 20% of salinity change in this area (SMAP is a 25 km product, so a fixed cutoff fits nowhere)
    let salCut = Infinity;
    if (sg) {
      const xs = [];
      for (let j = 0; j < sg.ny; j++) { const la = sg.lat0 + j * sg.dlat; if (la < box.s || la > box.n) continue;
        for (let i = 0; i < sg.nx; i++) { const lo = sg.lon0 + i * sg.dlon, x = sg.v[j * sg.nx + i]; if (lo >= box.w && lo <= box.e && x === x) xs.push(x); } }
      xs.sort((a, b) => a - b); if (xs.length) salCut = Math.max(0.004, xs[Math.floor(xs.length * 0.8)]);
    }
    const alone = Object.fromEntries(use.map((k) => [k, 0])), seen = {};   // how much water passes each setting by itself / has data
    // v176: inside the run by water, not as the crow flies across land
    const sea = dep ? seaDist({ nx, ny, lat0: box.s, lon0: box.w, dlat: FW_CELL, dlon: FW_CELL }, (k) => sample(dep, box.s + Math.floor(k / nx) * FW_CELL, box.w + (k % nx) * FW_CELL) >= 0, port, R) : null;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const la = box.s + j * FW_CELL, lo = box.w + i * FW_CELL, k = j * nx + i;
      if ((sea ? sea[k] : rangeBearing([pla, plo], [la, lo])[0]) > R) continue;
      const z = dep ? sample(dep, la, lo) : NaN, T = got.temp ? sample(got.temp, la, lo) : NaN;
      if (dep ? !(z < 0) : T !== T) continue;          // land
      water++;
      const fm = -z / FATHOM; V.fm[k] = fm; V.T[k] = T;
      if (on('temp') && have.temp && T !== T) blind++;
      const pass = {};
      if (use.includes('depth')) pass.depth = fwIn(fm, f.depth.lo, f.depth.hi);
      if (use.includes('temp')) pass.temp = fwIn(T, f.temp.lo, f.temp.hi);
      if (tg) { const gr = sample(tg, la, lo), cut = FW_BRK[tempSrc]; pass.front = f.front.mode === 'off' ? gr < cut.off : gr >= cut[f.front.mode]; }
      if (use.includes('chl')) { const x = sample(got.chl, la, lo); V.chl[k] = x; pass.chl = fwIn(x, f.chl.lo, f.chl.hi); }
      if (use.includes('cur')) { const u = sample(got.cur, la, lo, got.cur.u), v = sample(got.cur, la, lo, got.cur.vv), kt = Math.hypot(u, v) * 1.94384; V.kt[k] = kt; pass.cur = fwIn(kt, f.cur.lo, f.cur.hi); }
      if (use.includes('mld')) { const x = sample(got.mld, la, lo); V.mld[k] = x; pass.mld = fwIn(x, f.mld.lo, f.mld.hi); }
      if (use.includes('sal')) { const x = sample(got.sal, la, lo); V.sal[k] = x; pass.sal = f.sal.mode === 'edge' ? sample(sg, la, lo) >= salCut : fwIn(x, f.sal.lo, f.sal.hi); }
      let all = true;
      for (const c of use) if (pass[c]) alone[c]++; else all = false;
      for (const [c, x] of [['temp', T], ['chl', V.chl[k]], ['cur', V.kt[k]], ['mld', V.mld[k]], ['sal', V.sal[k]]]) if (x === x) seen[c] = (seen[c] || 0) + 1;
      if (all) { hit[k] = 1; matched++; }
    }
    // group touching matches into patches
    const lab = new Int32Array(n).fill(-1), areas = [];
    for (let k0 = 0; k0 < n; k0++) {
      if (!hit[k0] || lab[k0] >= 0) continue;
      const a = { cells: [] }, st = [k0], id = areas.length; lab[k0] = id;
      while (st.length) {
        const k = st.pop(), j = Math.floor(k / nx), i = k % nx; a.cells.push(k);
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const jj = j + dj, ii = i + di, kk = jj * nx + ii;
          if (jj >= 0 && jj < ny && ii >= 0 && ii < nx && hit[kk] && lab[kk] < 0) { lab[kk] = id; st.push(kk); }
        }
      }
      areas.push(a);
    }
    for (const a of areas) {
      let sla = 0, slo = 0, nm2 = 0, bb = [90, 180, -90, -180];
      const span = {};
      for (const k of a.cells) {
        const la = box.s + Math.floor(k / nx) * FW_CELL, lo = box.w + (k % nx) * FW_CELL;
        sla += la; slo += lo; nm2 += (FW_CELL * 60) ** 2 * Math.cos(la * Math.PI / 180);
        bb = [Math.min(bb[0], la), Math.min(bb[1], lo), Math.max(bb[2], la), Math.max(bb[3], lo)];
        for (const v of ['fm', 'T', 'chl', 'kt', 'mld', 'sal']) { const x = V[v][k]; if (x === x) { const s = (span[v] ||= [x, x]); s[0] = Math.min(s[0], x); s[1] = Math.max(s[1], x); } }
      }
      const cla = sla / a.cells.length, clo = slo / a.cells.length;
      let best = a.cells[0], bd = Infinity;          // the matching cell nearest the middle of the patch
      for (const k of a.cells) { const d = (box.s + Math.floor(k / nx) * FW_CELL - cla) ** 2 + (box.w + (k % nx) * FW_CELL - clo) ** 2; if (d < bd) { bd = d; best = k; } }
      Object.assign(a, { nm2, bb, span, lat: box.s + Math.floor(best / nx) * FW_CELL, lon: box.w + (best % nx) * FW_CELL });
      [a.dist, a.brg] = rangeBearing([pla, plo], [a.lat, a.lon]);
      delete a.cells;
    }
    areas.sort((a, b) => b.nm2 - a.nm2);
    S.fwHits = { box, nx, ny, hit, areas, port: [pla, plo], R };
    const side = innerWidth > 700 && !$('fwPanel').hidden ? $('fwPanel').offsetWidth + 70 : 20;   // keep the matches out from under the panel
    map.fitBounds([[box.s, box.w], [box.n, box.e]], { paddingTopLeft: [70, 60], paddingBottomRight: [side, 40] });
    chart.draw();
    // what the search used, and how old it is
    const asOf = [];
    if (got.temp) asOf.push(`water temp ${tempSrc === 'hourly' ? `hourly to ${niceHour(got.temp.times[0])}` : `blend ${nice(got.temp.date)}`}`);
    if (got.chl) asOf.push(`color ${nice(got.chl.date)}${got.chl.freshPct < 90 && got.chl.gapDate ? ` (${100 - got.chl.freshPct}% under cloud, filled from ${nice(got.chl.gapDate)})` : ''}`);
    if (got.cur) asOf.push(`currents ${got.cur.model ? `${CUR_SRC[got.cur.model]} ${niceHour(got.cur.time)}` : `satellite ${nice(got.cur.date)}`}`);
    if (got.mld) asOf.push(`mixed layer ${nice(got.mld.date)}`);
    if (got.sal) asOf.push(`salinity ${nice(got.sal.date)}`);
    const total = areas.reduce((s, a) => s + a.nm2, 0);
    let t = matched ? `<b>${areas.length} patch${areas.length === 1 ? '' : 'es'}, about ${Math.round(total).toLocaleString()} sq nm</b> inside ${R} nm of ${port[0]} match.` : `Nothing inside ${R} nm of ${port[0]} matches all of that. Widen a range or turn something off.`;
    // each setting on its own: shows which one is doing the cutting
    if (water && use.length > 1) t += `<br>On its own: ${use.map((c) => `${LBL[c]} ${Math.round(100 * alone[c] / water)}%`).join(' · ')} of the water.`;
    const blank = use.filter((c) => c !== 'depth' && c !== 'front' && !(c === 'temp' && tempSrc === 'hourly') && water && (seen[c] || 0) / water < 0.1);
    if (blank.length) t += `<br>${blank.map((c) => LBL[c]).join(', ')}: NOAA has no reading for most of this area${blank.includes('mld') ? ' (it only computes mixed layer in warm, Gulf Stream-type water)' : ''}, so ${blank.length > 1 ? 'they rule' : 'it rules'} it out. Turn ${blank.length > 1 ? 'them' : 'it'} off here.`;
    if (missing.length) t += `<br>Skipped (no saved data for this area yet): ${missing.map((k) => LBL[k]).join(', ')}.`;
    if (blind && water && blind / water > 0.25) t += `<br>${Math.round(100 * blind / water)}% of the run is under cloud on the hourly temp. Switch to Blend to see through it.`;
    if (asOf.length) t += `<br>Data: ${asOf.join(' · ')}.`;
    msg(t);
    const fmt1 = (x) => x.toFixed(1), fm0 = (x) => Math.round(x).toLocaleString();
    $('fwList').innerHTML = areas.slice(0, 15).map((a, i) => {
      const p = [];
      if (a.span.T) p.push(`${fwRange(...a.span.T, fmt1)}°F`);
      if (a.span.fm) p.push(fmSpan(...a.span.fm));
      if (a.span.chl) p.push(`${fwRange(...a.span.chl, (x) => x.toFixed(2))} mg/m³`);
      if (a.span.kt) p.push(`${fwRange(...a.span.kt, fmt1)} kt`);
      if (a.span.mld) p.push(`MLD ${fwRange(...a.span.mld, fm0)} ft`);
      if (a.span.sal) p.push(`${fwRange(...a.span.sal, (x) => x.toFixed(2))} PSU`);
      return `<li data-i="${i}"><b>${i + 1}. ${a.nm2 < 10 ? a.nm2.toFixed(1) : Math.round(a.nm2).toLocaleString()} sq nm</b><small>${p.join(' · ')}<br>${posTxt(a.lat, a.lon)}<br>${a.dist.toFixed(0)} nm @ ${Math.round(a.brg)}°T from ${port[0]}</small></li>`;
    }).join('') + (areas.length > 15 ? `<li><small>+${areas.length - 15} smaller patches on the chart</small></li>` : '');
    $('fwList').querySelectorAll('li[data-i]').forEach((li) => {
      li.onclick = () => {
        const a = S.fwHits.areas[+li.dataset.i], pad = FW_CELL * 2;
        map.fitBounds([[a.bb[0] - pad, a.bb[1] - pad], [a.bb[2] + pad, a.bb[3] + pad]], { maxZoom: 10, padding: [30, 30] });
        openPick({ lat: a.lat, lon: a.lon, ...fwWhy(a, +li.dataset.i) });
      };
    });
  } catch (e) {
    console.warn('find water', e); msg(e.message || 'Search failed. Try again.', true);
  } finally { $('fwGo').disabled = false; }
}
function drawFindWater(ctx) {
  const h = S.fwHits; if (!h) return;
  ctx.save();
  const [cx, cy] = project(h.port[0], h.port[1]), [, ty] = project(h.port[0] + h.R / 60, h.port[1]);
  ctx.setLineDash([7, 6]); ctx.strokeStyle = 'rgba(53,194,255,.85)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, Math.abs(cy - ty), 0, 7); ctx.stroke(); ctx.setLineDash([]);
  const d = FW_CELL / 2, [x0] = project(h.box.s, h.box.w), [x1] = project(h.box.s, h.box.w + FW_CELL), cw = Math.max(1, x1 - x0) + 0.6;
  ctx.fillStyle = 'rgba(53,194,255,.42)'; ctx.beginPath();
  for (let k = 0; k < h.hit.length; k++) {
    if (!h.hit[k]) continue;
    const la = h.box.s + Math.floor(k / h.nx) * FW_CELL, lo = h.box.w + (k % h.nx) * FW_CELL;
    const [x, ya] = project(la + d, lo - d), [, yb] = project(la - d, lo - d);
    ctx.rect(x, ya, cw, yb - ya + 0.6);
  }
  ctx.fill();
  ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  h.areas.slice(0, 15).forEach((a, i) => {
    const [x, y] = project(a.lat, a.lon);
    ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.fillStyle = '#35c2ff'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#04121d'; ctx.stroke();
    ctx.fillStyle = '#04121d'; ctx.fillText(String(i + 1), x, y + 0.5);
  });
  ctx.restore();
}
// panel wiring
$('fwPort').innerHTML = PORTS_AZ.map((p) => `<option>${p[0]}</option>`).join('');
fwToUi();
$('fwPanel').addEventListener('change', () => fwFromUi());
document.querySelectorAll('#fwTempSrc button').forEach((b) => { b.onclick = () => { S.fw.tempSrc = b.dataset.v; store.set('fw', S.fw); fwToUi(); }; });
$('fwGo').onclick = findWater;
$('fwFill').onclick = () => {
  const sp = SPECIES[S.species] || SPECIES.yellowfin;
  Object.assign(S.fw.temp, { on: true, lo: sp.t[1], hi: sp.t[2] });
  if (!sp.inshore) Object.assign(S.fw.depth, { on: true, lo: sp.fm || null, hi: null });
  store.set('fw', S.fw); fwToUi();
  $('fwMsg').textContent = `Temp ${sp.t[1]}-${sp.t[2]}°F${sp.inshore ? '' : ` and ${fmTxt(sp.fm)}+`} for ${sp.label.toLowerCase()}.`; $('fwMsg').classList.remove('err');
};
$('fwMine').onclick = () => {
  const L2 = learned(S.species), lbl = (SPECIES[S.species]?.label || S.species).toLowerCase();
  if (!L2) { $('fwMsg').textContent = `Log at least 3 ${lbl} with Track my day first (Trip button on the left).`; $('fwMsg').classList.remove('err'); return; }
  if (L2.T) Object.assign(S.fw.temp, { on: true, lo: L2.T[0], hi: L2.T[1] });
  if (L2.fm) Object.assign(S.fw.depth, { on: true, lo: L2.fm[0], hi: L2.fm[1] });
  if (L2.chl) Object.assign(S.fw.chl, { on: true, lo: L2.chl[0], hi: L2.chl[1] });
  if (L2.kt) Object.assign(S.fw.cur, { on: true, lo: null, hi: L2.kt[1] });
  if ((L2.onBreak || 0) >= 0.5) Object.assign(S.fw.front, { on: true, mode: 'on' });
  store.set('fw', S.fw); fwToUi();
  $('fwMsg').textContent = `Set from your ${L2.n} ${lbl} catches.`; $('fwMsg').classList.remove('err');
};
$('fwClear').onclick = () => { S.fwHits = null; $('fwList').innerHTML = ''; $('fwMsg').textContent = ''; chart.draw(); };
$('btnFind').onclick = () => {
  togglePanel('fwPanel', $('btnFind'));
  if (!$('fwPanel').hidden) { $('fishPanel').hidden = true; $('anaPanel').hidden = true; if (!S.fw.port) fwToUi(); }
};
$('fwClose').onclick = () => { $('fwPanel').hidden = true; $('btnFind').classList.remove('open'); };
// ---------- Usage + health for the daily recap (api/usage.js -> public.usage_events; api/daily-recap.js reads it) ----------
// Logs which chart is open, the area being looked at (nearest port to the map center, 0.1° position), how long each
// chart takes to load, error messages the user saw, and script errors. Active time = 1 tick per minute the app is in
// front and was touched in the last 5 minutes. Sent in small batches; never blocks the app.
(() => {
  const sid = newId(), q = [], seen = {};
  let lastTouch = Date.now(), errs = 0;
  const plat = REAL_NATIVE ? (window.Capacitor.getPlatform?.() || 'native') : AS_APP ? 'asapp' : (matchMedia('(display-mode: standalone)').matches ? 'pwa' : 'web');
  const dev = matchMedia('(pointer: coarse)').matches ? (Math.min(screen.width, screen.height) >= 600 ? 'tablet' : 'phone') : 'desktop';
  const where = () => {
    try {
      const c = map.getCenter(), k = Math.cos(c.lat * Math.PI / 180);
      let best = null, bd = 1e9;
      for (const [n, la, lo] of PORTS) { const d = (la - c.lat) ** 2 + ((lo - c.lng) * k) ** 2; if (d < bd) { bd = d; best = n; } }
      return { area: Math.sqrt(bd) * 60 <= 200 ? best : 'Open ocean / elsewhere', lat: +c.lat.toFixed(1), lon: +c.lng.toFixed(1), z: map.getZoom() };
    } catch (e) { return {}; }
  };
  const log = (kind, d = {}) => { if (q.length < 300) q.push({ kind, t: Date.now(), prod: S.prod, ...where(), ...d }); };
  const token = () => { try { const s = JSON.parse(localStorage.getItem('breakline.auth') || 'null'); return s?.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now()) ? s.access_token : ''; } catch (e) { return ''; } };
  const flush = () => {
    if (!q.length || !/^https?:/.test(location.protocol)) return;
    const ev = q.splice(0, q.length), tk = token();
    fetch('/api/usage', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
      body: JSON.stringify({ sid, plat, dev, ev }) }).catch(() => {});
  };
  // v165: which region a session jumps to or sets as home. Anonymous: the server drops the account and the position.
  USE_HOOK.region = (kind, zone, port) => log(kind, { area: zone || null, msg: port || null, lat: null, lon: null, z: null });
  USE_HOOK.tour = (msg) => log('tour', { msg, lat: null, lon: null, z: null });
  USE_HOOK.warn = (msg) => { const k = String(msg).slice(0, 120); if ((seen[k] = (seen[k] || 0) + 1) <= 3) log('warn', { msg: String(msg).slice(0, 300) }); };
  // skip errors that aren't ours: cross-origin "Script error." (no detail) and Android in-app browsers' own bridge errors
  const notOurs = /^Script error\.|Java object is gone|@navigation_performance_logger|@(gtag|gtm|fbevents|analytics)\b/i;
  const onErr = (msg) => { msg = String(msg || 'unknown'); if (notOurs.test(msg)) return; if (++errs <= 10) log('error', { msg: msg.slice(0, 300) }); };
  addEventListener('error', (e) => { if (e.message) onErr(`${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`); });
  addEventListener('unhandledrejection', (e) => onErr(`promise: ${e.reason?.message || e.reason}`));
  for (const ev of ['pointerdown', 'keydown', 'wheel']) addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
  const orig = refresh;
  refresh = async function (...a) {   // time every chart load
    // ms = how long the user waited for a picture (the saved copy counts); msg = when the sharp NOAA copy finished.
    // A load the user already panned away from isn't counted (it used to log 20-50 s for pans nobody was waiting on).
    const t = performance.now(), prod = S.prod, my = loading + 1;
    try { return await orig.apply(this, a); } finally {
      const end = performance.now(), ms = Math.round((drawnAt > t ? drawnAt : end) - t);
      if (loading === my && ms > 30) log('chart', { prod, ms, msg: `full ${Math.round(end - t)}` });
    }
  };
  const t0 = Math.round(performance.now());   // page start -> app code running
  setTimeout(() => log('open', { ms: t0, msg: `${innerWidth}x${innerHeight}` }), 1500);
  setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - lastTouch < 5 * 60e3) log('active'); }, 60e3);
  setInterval(flush, 120e3);
  setTimeout(flush, 20e3);
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', flush);
})();
// ---------- Ask Breakline: the Claude assistant (Pro + AI $200/yr; 5 a day in the free trial) ----------
// api/ask.js makes one Claude call per round; the tools below run here, on the charts already loaded, and move the map.
(() => {
  const panel = $('askPanel'); if (!panel) return;
  const ASK = { msgs: [], busy: false, turn: [], guide: null };
  const log = $('askLog'), input = $('askInput'), go = $('askGo'), ups = $('askUpsell');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const plain = (h) => {
    const d = document.createElement('div');
    d.innerHTML = String(h ?? '').replace(/<\/(li|p|div|tr|h\d)>|<br\s*\/?>/gi, '\n').replace(/<\/td>/gi, ' ');
    return d.textContent.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const sx = (h) => String(h).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // a position in an answer is a button: tap it and the chart goes there
  const LL = /(\d{1,2})°\s?(\d{1,2}(?:\.\d+)?)['′’]?\s?([NS])[\s,/]+(\d{1,3})°\s?(\d{1,2}(?:\.\d+)?)['′’]?\s?([EW])/g;
  const md = (t) => sx(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#+\s*/gm, '').replace(/^\s*[-*] /gm, '• ')
    .replace(LL, (m, a, am, ns, o, om, ew) => `<button type="button" class="ask-ll" data-ll="${((+a + am / 60) * (ns === 'S' ? -1 : 1)).toFixed(5)},${((+o + om / 60) * (ew === 'W' ? -1 : 1)).toFixed(5)}">${m}</button>`);
  // count chart loads in flight so a tool can wait until the map has finished drawing what it asked for
  let RUNNING = 0; const baseRefresh = refresh;
  refresh = async (...a) => { RUNNING++; try { return await baseRefresh(...a); } finally { RUNNING--; } };
  async function settle(max = 15e3) {   // v149 was 45 s: a slow NOAA load held the answer for a minute+
    const t0 = Date.now(); await sleep(1100);          // the map's own moveend refresh starts after a short debounce
    let calm = 0;
    while (Date.now() - t0 < max) { calm = RUNNING ? 0 : calm + 1; if (calm >= 2) return; await sleep(300); }
  }
  function setLayer(prod) {
    if (S.prod === prod) return;
    document.querySelector(`.prod[data-prod="${prod}"]`)?.click();
    S.fishCollapsed = S.anaCollapsed = true;   // v205: their lists opened on top of the chat and closed it mid-answer
  }
  function goTo(lat, lon, zoom) { map.setView([lat, lon], Math.max(5, Math.min(13, zoom ?? map.getZoom())), { animate: false }); }
  const inView = (lat, lon) => map.getBounds().pad(-0.05).contains([lat, lon]);
  const where = (lat, lon) => { const home = PORTS.find((x) => x[0] === S.home); if (!home) return ''; const [d, b] = rangeBearing([home[1], home[2]], [lat, lon]); return `${d.toFixed(1)} nm @ ${Math.round(b)}°T from ${S.home}`; };
  const LAYER = { temp_hourly: 'goes', temp_daily: 'sst', color: 'chl', altimetry: 'ssh', currents: 'cur', weather: 'wx' };
  const TOOL_LABEL = { view_area: 'Looking at the chart', read_point: 'Reading that spot', find_spots: 'Scoring the water', tomorrow: "Checking tomorrow's water", forecast: 'Pulling the forecast', show_on_map: 'Marking it on the map', where_am_i: 'Checking the water where you are', my_drift: 'Looking at your drift', scan_around: 'Scanning the water around you' };

  const TOOLS = {
    async view_area({ lat, lon, zoom, layer }) {
      goTo(lat, lon, zoom); setLayer(LAYER[layer] || 'goes'); await settle();
      const p = PRODUCTS[S.prod], c = map.getCenter();
      return { layer: p.name, data_time: $('dLabel').textContent.trim(), color_scale: `${$('lgMin').textContent} to ${$('lgMax').textContent}${p.unit ? ` ${p.unit}` : ''}`,
        note: $('status').hidden ? '' : $('status').textContent, map_center: fmtLL(c.lat, c.lng), zoom: map.getZoom() };
    },
    async read_point({ lat, lon }) {
      if (!inView(lat, lon)) { goTo(lat, lon, Math.max(map.getZoom(), 8)); await settle(); }
      const need = ['sst', 'goes', 'chl', 'ssh'].filter((k) => !covers(S.data[k], PRODUCTS[k].res, PRODUCTS[k].cells));
      await Promise.race([Promise.allSettled(need.map((k) => loadGrid(k).then((g) => { if (!covers(S.data[k], PRODUCTS[k].res, PRODUCTS[k].cells)) S.data[k] = g; }))), sleep(25e3)]);
      const rows = readings(lat, lon).map(([k, v]) => `${k}: ${plain(v)}`);
      const now = await Promise.race([nowConditions(lat, lon), sleep(12e3).then(() => [])]);
      return { position: fmtLL(lat, lon), readings: [...now.map(([k, v]) => `${k}: ${plain(v)}`), ...rows] };
    },
    async where_am_i() {
      if (!ME.pos) return { error: 'My location is off. Ask them to tap the location button (the circle at the top right of the chart) and allow location, then ask again.' };
      const [lat, lon] = ME.pos;
      const r = await TOOLS.read_point({ lat, lon });
      const sp = SPECIES[S.species];
      return { ...r, boat: ME.speed != null ? `${(ME.speed * 1.94384).toFixed(1)} kt${ME.heading != null && ME.speed > 0.5 ? ` heading ${Math.round(ME.heading)}°T` : ', stopped or drifting'}` : 'speed unknown',
        species: sp ? `${sp.label}: best ${sp.t[1]}-${sp.t[2]}°F, fishable ${sp.t[0]}-${sp.t[3]}°F` : null, lat, lon };
    },
    // v290 (Tyler: "you saw my last drift, how should I set up my next drift ... how much longer should I try to drift, is
    // there more structure ahead of me?"): Track my day's points, split into drifts (under 3 kt) and runs, with the bottom
    // and charted structure along each drift and ahead of the boat. Only sent when they ask (privacy policy: GPS goes out
    // through tools they trigger).
    async my_drift() {
      const P = S.trip?.pts || [];
      if (!S.trip) return { error: 'Track my day is off, so there is no drift to look at. Ask them to tap Trip on the left and Start tracking, then drift and ask again. Meanwhile, where_am_i gives their position and the expected drift there.' };
      if (P.length < 3) return { error: 'Tracking just started: not enough points yet. Ask again after a few minutes of drifting.' };
      if (!covers(S.data.bathy, 1 / 240, 620)) await Promise.race([loadBathy().catch(() => null), sleep(8e3)]);
      const ft = (la, lo) => { const z = depthAt(la, lo); return z === z && z < 0 ? Math.round(-z * 3.28084) : null; };
      const kt = (i) => { const p = P[i]; if (p[3] != null) return p[3]; if (!i) return 0; const dt = (p[0] - P[i - 1][0]) / 3600e3; return dt > 0 ? nmBetween(P[i - 1], p) / dt : 0; };
      // drifts: runs of points under 3 kt, at least 5 minutes long; anything at 5 kt or more (or a 15 min gap) ends one
      const segs = []; let cur = null;
      for (let i = 0; i < P.length; i++) {
        const k = kt(i), gap = i && P[i][0] - P[i - 1][0] > 15 * 60e3;
        if (k < 3 && !gap) { if (!cur) cur = [i, i]; else cur[1] = i; }
        else if (k >= 5 || gap) { if (cur) segs.push(cur); cur = k < 3 ? [i, i] : null; }
      }
      if (cur) segs.push(cur);
      const drifts = segs.filter(([a, b]) => P[b][0] - P[a][0] >= 5 * 60e3);
      const live = drifts.length && Date.now() - P[drifts[drifts.length - 1][1]][0] < 6 * 60e3 && kt(P.length - 1) < 3 ? drifts[drifts.length - 1] : null;
      const done = drifts.filter((d) => d !== live);
      const xy = (o, la, lo) => [(lo - o[1]) * 60 * Math.cos(o[0] * Math.PI / 180), (la - o[0]) * 60];
      const tm = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      const nameOfWreck = (w) => `${w[2] === 'W' ? 'Wreck' : w[2] === 'F' ? 'Fish haven / artificial reef' : 'Obstruction'}${w[5] ? ` ${w[5]}` : ''}${w[3] ? ` (${w[3]})` : ''}${w[4] != null ? `, ${Math.round(w[4] * 3.28084)} ft over it` : ''}`;
      // charted structure within r nm of a straight line a->b: how far along (nm from a), how far off and which side
      const along = (a, b, r) => {
        const o = [a[1], a[2]], [bx, by] = xy(o, b[1], b[2]), L0 = Math.hypot(bx, by) || 1e-6, ux = bx / L0, uy = by / L0, out = new Map();
        for (let s = -0.3; s <= L0 + 0.3; s += 0.1) {
          const la = a[1] + (uy * s) / 60, lo = a[2] + (ux * s) / 60 / Math.cos(a[1] * Math.PI / 180);
          for (const [, w] of wrecksNear(la, lo, r)) out.set(`w${w[0]},${w[1]}`, [w[0], w[1], nameOfWreck(w)]);
          for (const [, , sp] of spotsNear(la, lo, r)) out.set(`s${sp[0]},${sp[1]}`, [sp[0], sp[1], `${sp[3] === 'reef' ? 'Reef' : 'Spot'} ${sp[2]}${sp[6] ? ` (${sp[6]})` : ''}`]);
        }
        return [...out.values()].map(([la, lo, name]) => {
          const [x, y] = xy(o, la, lo), s = x * ux + y * uy, off = x * uy - y * ux;   // off > 0: right of the drift line, looking down-drift
          return { name, lat: +la.toFixed(5), lon: +lo.toFixed(5), position: posTxt(la, lo), nm_along_drift: +s.toFixed(2), nm_off_line: +Math.abs(off).toFixed(2), side: Math.abs(off) < 0.03 ? 'on the line' : off > 0 ? 'right of the line, looking down-drift' : 'left of the line, looking down-drift', depth_ft: ft(la, lo) };
        }).filter((x) => x.nm_off_line <= r).sort((p, q) => p.nm_along_drift - q.nm_along_drift).slice(0, 8);
      };
      const seg = ([i, j]) => {
        const a = P[i], b = P[j], [nm, brg] = rangeBearing([a[1], a[2]], [b[1], b[2]]), mins = (b[0] - a[0]) / 60e3, deps = [];
        for (let k = i; k <= j; k++) { const f = ft(P[k][1], P[k][2]); if (f != null) deps.push(f); }
        const fish = (S.catches || []).filter((c) => !c.deleted && c.trip_id === S.trip.id && Date.parse(c.t) >= a[0] - 60e3 && Date.parse(c.t) <= b[0] + 60e3)
          .map((c) => ({ species: SPECIES[c.species]?.label || c.species, n: c.n, minutes_into_drift: Math.round((Date.parse(c.t) - a[0]) / 60e3), position: posTxt(c.lat, c.lon), depth_ft: ft(c.lat, c.lon) }));
        return { started: tm(a[0]), ended: tm(b[0]), minutes: Math.round(mins), start: { lat: a[1], lon: a[2], position: posTxt(a[1], a[2]), depth_ft: ft(a[1], a[2]) }, end: { lat: b[1], lon: b[2], position: posTxt(b[1], b[2]), depth_ft: ft(b[1], b[2]) },
          nm: +nm.toFixed(2), drift_kt: mins > 0 ? +(nm / (mins / 60)).toFixed(2) : 0, drift_toward_deg: Math.round(brg), shallowest_ft: deps.length ? Math.min(...deps) : null, deepest_ft: deps.length ? Math.max(...deps) : null,
          catches: fish, charted_structure_near_line: along(a, b, 0.4) };
      };
      const last = done.length ? seg(done[done.length - 1]) : null, now = live ? seg(live) : null;
      const here = ME.pos ? [ME.pos[0], ME.pos[1]] : [P[P.length - 1][1], P[P.length - 1][2]];
      const D = now || last;
      // ahead of the boat along the drift: depth every 0.1 nm and charted structure, with minutes at the drift speed
      let ahead = null;
      if (D) {
        const brg = D.drift_toward_deg, sp = Math.max(0.2, D.drift_kt), prof = [];
        for (let d = 0.1; d <= 1.5 + 1e-9; d += 0.1) { const p = destPoint(here, brg, d), f = ft(p[0], p[1]); prof.push({ nm: +d.toFixed(1), minutes: Math.round(d / sp * 60), depth_ft: f }); if (f == null) break; }
        const end = destPoint(here, brg, 1.5), st = along([0, here[0], here[1]], [0, end[0], end[1]], 0.25).filter((x) => x.nm_along_drift > 0).map((x) => ({ ...x, minutes_at_drift_speed: Math.round(x.nm_along_drift / sp * 60) }));
        const d0 = ft(here[0], here[1]), rel = prof.filter((x) => x.depth_ft != null && d0 != null && Math.abs(x.depth_ft - d0) >= 10).slice(0, 1)[0];
        ahead = { from: { lat: +here[0].toFixed(5), lon: +here[1].toFixed(5), position: posTxt(here[0], here[1]), depth_ft: d0 }, toward_deg: brg, at_kt: +sp.toFixed(2), depth_profile: prof, charted_structure_ahead: st,
          first_depth_change_10ft: rel ? `${rel.depth_ft} ft at ${rel.nm} nm (${rel.minutes} min)` : 'none within 1.5 nm', land_or_shoal_ahead: prof.some((x) => x.depth_ft == null) ? `the chart runs out of depth at ${prof[prof.length - 1].nm} nm` : null };
      }
      // the app's own drift forecast from here (current + tide + wind now), to say whether the next drift will set the same way
      const model = await Promise.race([planDrift(here[0], here[1], { t: Date.now(), up: 0, max: 30 }).catch(() => null), sleep(8e3).then(() => null)]);
      return { tracking: true, drifts_today: drifts.length, last_finished_drift: last, current_drift: now, ahead_of_the_boat: ahead,
        model_drift_now: model && !model.err ? { kt: +model.kt.toFixed(2), toward_deg: Math.round(model.dir), current: `${model.cur.toFixed(2)} kt toward ${Math.round(model.curTo)}°`, wind: model.wind ? `${Math.round(model.wind.kt)} kt from ${Math.round(model.wind.from)}°` : null, tide: model.tide ? `${model.tide.kt.toFixed(2)} kt toward ${Math.round(model.tide.to)}°` : 'no tide reading' } : null,
        bottom_note: 'Depths are from the chart (NOAA survey/model grid), good to a few feet; small ledges may not show. Their sounder is the truth.' };
    },
    async scan_around({ lat, lon, radius_nm }) {
      if (lat == null || lon == null) { if (!ME.pos) return { error: 'No position: ask them to turn on My location (the circle at the top right), or give lat/long.' }; [lat, lon] = ME.pos; }
      const R = Math.max(2, Math.min(25, radius_nm || 10));
      if (!map.getBounds().contains(destPoint([lat, lon], 0, R)) || !map.getBounds().contains(destPoint([lat, lon], 180, R))) { goTo(lat, lon, R > 12 ? 8 : 9); await settle(); }
      const need = ['sst', 'goes', 'chl'].filter((k) => !covers(S.data[k], PRODUCTS[k].res, PRODUCTS[k].cells));
      await Promise.race([Promise.allSettled([...need.map((k) => loadGrid(k).then((g) => { if (!covers(S.data[k], PRODUCTS[k].res, PRODUCTS[k].cells)) S.data[k] = g; })),
        covers(S.data.bathy, 1 / 240, 620) ? null : loadBathy()]), sleep(10e3)]);
      const D = S.data, sp = SPECIES[S.species];
      const tAt = (p) => { const h = sample(D.goes, p[0], p[1]); if (h === h) return [h, 'hourly']; const d = sample(D.sst, p[0], p[1]); return d === d ? [d, 'daily'] : [NaN, '']; };
      const cAt = (p) => sample(D.chl, p[0], p[1]);
      const fm = (p) => { const z = depthAt(p[0], p[1]); return z === z && z < 0 ? Math.round(-z / FATHOM) : null; };
      const here = [lat, lon], [T0, src0] = tAt(here), C0 = cAt(here);
      const r1 = (x) => (x === x ? Math.round(x * 10) / 10 : null), r2 = (x) => (x === x ? Math.round(x * 100) / 100 : null);
      const inBand = (t) => sp && t >= sp.t[1] && t <= sp.t[2];
      const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((name, i) => {
        const brg = i * 45, step = 0.5, out = { direction: `${name} (${brg}°T)` };
        let prevT = T0, best = 0, land = false, firstT = null, firstC = null, band = null;
        const marks = {};
        for (let d = step; d <= R + 1e-9; d += step) {
          const p = destPoint(here, brg, d), z = depthAt(p[0], p[1]);
          if (z === z && z >= 0) { land = true; out.hits_land_nm = d; break; }
          const [t] = tAt(p), c = cAt(p);
          if ([1, 3, 5, R].includes(d)) marks[`${d}nm`] = { temp_f: r1(t), chl: r2(c), depth_fm: fm(p) };
          if (t === t && T0 === T0 && !firstT && Math.abs(t - T0) >= 1) firstT = { at_nm: d, temp_f: r1(t), change_f: r1(t - T0) };
          if (c === c && C0 === C0 && !firstC && (c / C0 >= 1.6 || c / C0 <= 0.62)) firstC = { at_nm: d, chl: r2(c), turns: c > C0 ? 'greener' : 'bluer/cleaner' };
          if (t === t && prevT === prevT && Math.abs(t - prevT) / step > best) { best = Math.abs(t - prevT) / step; out.sharpest_break = { at_nm: d, degrees_per_nm: r1(best), from_f: r1(prevT), to_f: r1(t) }; }
          if (!band && sp && !inBand(T0) && inBand(t)) band = { at_nm: d, temp_f: r1(t) };
          prevT = t;
        }
        Object.assign(out, { samples: marks, first_temp_change_1f: firstT || 'none within range', first_color_change: firstC || 'none within range' });
        if (sp && !inBand(T0)) out.reaches_species_band = band || 'not within range';
        if (land) out.note = 'runs into land/shallows';
        return out;
      });
      return { from: fmtLL(lat, lon), here: { temp_f: r1(T0), temp_source: src0, chl: r2(C0), depth_fm: fm(here) },
        species_band: sp ? `${sp.label}: best ${sp.t[1]}-${sp.t[2]}°F` : null, radius_nm: R, directions: dirs,
        note: 'Satellite water: hourly where clear, else the daily blend. The boat gauge is the truth on the spot; use this for which way to look.' };
    },
    async find_spots({ species, near_meat, home_port, max_run_nm, min_depth_fm, max_depth_fm }) {
      if (home_port) {
        const want = home_port.toLowerCase(), port = PORTS.find((p) => p[0].toLowerCase() === want) || PORTS.find((p) => p[0].toLowerCase().includes(want));
        if (!port) return { error: `No port called "${home_port}". Ask which inlet they mean, or use their home port.` };
        if (port[0] !== S.home) { hp.value = port[0]; hp.dispatchEvent(new Event('change')); }
      }
      const home = PORTS.find((x) => x[0] === S.home);
      if (home && !inView(home[1], home[2])) goTo(home[1], home[2], 8);
      if (S.prod !== 'fish') { setLayer('fish'); await settle(); }      // the species list depends on the ocean in view
      if (species) {
        const w = species.toLowerCase(), opts = [...spSel.options];
        const near = opts.find((x) => x.text.toLowerCase() === w) || opts.find((x) => x.text.toLowerCase().includes(w));
        const out = !near && skipNames().find((n) => n.toLowerCase().includes(w) || w.includes(n.toLowerCase().replace(/ \(.*/, '')));
        if (out) return { error: `They left ${out} out of their fish in Settings (Fish you go for), so it isn't scored. Say so, and that they can check it there to bring it back.` };
        const o = near || opts.find((x) => w.includes(x.text.toLowerCase()));
        if (!o) return { error: `"${species}" isn't scored in this area. Available here: ${opts.map((x) => x.text).join(', ')}` };
        if (o.value !== spSel.value) { spSel.value = o.value; spSel.dispatchEvent(new Event('change')); }
      }
      const meat = near_meat ?? store.get('meat', false) === true;   // for this question only: not saved as their setting
      if (meat !== S.meat || S.anyway) { S.meat = meat; S.anyway = null; buildFish(); }      // "Score it anyway" is for the chart: the assistant always goes by the season
      if (max_run_nm) { $('maxRun').value = Math.max(20, Math.min(200, max_run_nm)); $('maxRun').dispatchEvent(new Event('input')); $('maxRun').dispatchEvent(new Event('change')); }
      if (min_depth_fm != null || max_depth_fm != null) { $('depMin').value = min_depth_fm ?? ''; $('depMax').value = max_depth_fm ?? ''; $('depMin').dispatchEvent(new Event('change')); $('depMax').dispatchEvent(new Event('change')); }
      await settle(); await refresh(); await settle();
      if (S.fishOff) return { species: fishName(), home_port: S.home, out_of_season: S.fishOff.shut ? `Keeping ${SPECIES[S.species].label.toLowerCase()} is closed in ${S.fishOff.shut} as of the last check (${S.fishOff.asOf}); ${S.fishOff.opens ? `it opens ${S.fishOff.opens}` : 'the state can reopen it'}. No picks given.` : `${SPECIES[S.species].label} aren't usually around ${S.home} now. Typical season: ${S.fishOff.when}. No picks given.`, usually_around_now: aroundNow() };
      for (let t = 0; (!S.fishSpots || (meatable() && MEAT.run)) && t < 60; t++) await sleep(250);
      const spots = (S.fishSpots || []).slice(0, 8).map((s, i) => ({
        n: i + 1, ...(s.fish ? { fish: SPECIES[s.fish].label } : {}), score: s.score, ...(s.near ? { meat_fish_within_5nm: s.near.map(([l, x]) => `${l} ${x}/100`).join(', ') || 'none scoring 50 or better' } : {}), position: fmtLL(s.lat, s.lon), loran: inLoran(s.lat, s.lon) ? fmtTd(s.lat, s.lon) : null,
        from_home: where(s.lat, s.lon), why: plain(hotWhy(s, i).html).replace(/^(▶\s*)?[^#]{0,60}#/, '#').slice(0, 700),
      }));
      const fish = fishName();
      ASK.turn = ASK.turn.filter((x) => x.set !== fish).concat((S.fishSpots || []).slice(0, 8).map((s, i) => { const o = { lat: s.lat, lon: s.lon, ...hotWhy(s, i) }; return { lat: s.lat, lon: s.lon, n: i + 1, score: s.score, set: fish, fish: s.fish ? SPECIES[s.fish].label : fish, open: () => o }; }));
      if (ASK.turn.length) { PN.setAsk(ASK.turn.slice()); PN.fitAll(innerWidth > 640); }
      return { species: fish, home_port: S.home, max_run_nm: S.maxRun, basis: $('fishBasis').textContent.trim(),
        spots: spots.length ? spots : 'Nothing scores well in range. Try a longer run or another species.' };
    },
    async tomorrow({ lat, lon, zoom }) {
      goTo(lat, lon, zoom ?? 8); setLayer('ana'); await settle();
      document.querySelector('#anaSeg [data-v="tom"]')?.click();
      const t0 = Date.now(); let txt = '';
      // v306 (round 21: 53 s at Ocean City): wait 15 s, not 40, then answer from today's charts
      while (Date.now() - t0 < 15e3) { txt = $('anaTom').innerText.trim(); if (txt && !/loading…|loading\.\.\.|^(working|moving)/i.test(txt)) break; await sleep(800); }
      return txt && !/loading…|loading\.\.\.|^(working|moving)/i.test(txt) ? { tomorrow: txt.slice(0, 4000) } : { error: "Tomorrow's view is still loading. Answer from today's charts and the forecast, and say tomorrow's breaks may have moved a little." };
    },
    async forecast({ lat, lon }) {
      try { return { position: fmtLL(lat, lon), forecast: plain(await spotForecast(lat, lon)).slice(0, 4000) }; }
      catch (e) { return { error: `Forecast unavailable right now (${e.message}).` }; }
    },
    async show_on_map({ lat, lon, label }) {
      let i = PN.near(ASK.turn, lat, lon, 1);
      if (i < 0) { ASK.turn.push({ lat, lon, label, open: () => null }); i = ASK.turn.length - 1; } else ASK.turn[i].star = true;
      const it = ASK.turn[i]; if (!it.n) it.open = () => null;
      PN.setAsk(ASK.turn.slice(), i);
      // v205: on a phone the readout closed the chat before the answer arrived. The spot buttons under the answer open it instead
      PN.select(i, { details: innerWidth > 1024, zoom: ASK.turn.some((x) => x.n) ? undefined : Math.max(map.getZoom(), 9) });
      // v306 (round 21: Fort Pierce got only "I pinned pick 3 on the chart."): a one-line reply is not an answer
      return { shown: true, position: fmtLL(lat, lon), from_home: where(lat, lon), ...(ASK.said < 200 ? { note: 'The person has only seen a line or two from you. Write the full answer now: each spot you recommend with its depth, position, distance and heading, the structure near it, why it, and how to fish it.' } : {}) };
    },
  };

  // ---------- chat UI ----------
  const add = (cls, html) => { log.querySelector('.ask-hello')?.remove(); const d = document.createElement('div'); d.className = cls; d.innerHTML = html; log.append(d); log.scrollTop = log.scrollHeight; return d; };
  function paintLeft(a) {
    a = a || ACCT.access?.ai;
    $('askLeft').textContent = a?.limit ? `${Math.max(0, a.limit - a.used)} of ${a.limit} left today` : '';
  }
  function paintUpsell() {
    const a = ACCT.access?.ai, tier = a?.tier, buy = (label) => (NATIVE ? '' : `<br><button data-plan="pro_ai">${label}</button>`);
    let html = '';
    if (!ACCT.user) html = 'Sign in to use Ask Breakline.';
    else if (NATIVE && (tier === 'upgrade' || tier === 'none')) html = `Ask Breakline isn't part of this account's plan. It answers questions about the water on your chart: where to go, why, and what changes tomorrow. Your charts, picks and saved spots all work without it. If your plan has changed, <a href="#" data-recheck>check again</a>.`;   // v310 (round 22): no price, no buy link
    else if (tier === 'upgrade') html = `Ask Breakline comes with <b>Pro + AI</b>${NATIVE ? '' : ` (${PRICE_AI_TXT}). Upgrade and you only pay the difference for the rest of your year`}.${buy('Upgrade to Pro + AI')}`;
    else if (tier === 'none') html = `Ask Breakline comes with <b>Pro + AI</b>${NATIVE ? '' : ` (${PRICE_AI_TXT})`}.${buy('Get Pro + AI')}`;
    else if (a?.limit && a.used >= a.limit) html = tier === 'trial' ? `That's today's 5 free trial questions${NATIVE ? '. More tomorrow.' : `. Pro + AI (${PRICE_AI_TXT}) gets you 30 a day.`}${buy('Get Pro + AI')}` : "That's 30 questions today. Your allowance resets at midnight Eastern.";
    ups.innerHTML = html; ups.hidden = !html;
    input.disabled = go.disabled = !!html || ASK.busy; panel.classList.toggle('locked', !!html);
  }
  ups.addEventListener('click', (e) => { if (e.target.closest('[data-recheck]')) { e.preventDefault(); ups.textContent = 'Checking…'; checkAccess().then(() => paintUpsell(), () => paintUpsell()); return; } const b = e.target.closest('button[data-plan]'); if (b) ACCT_HOOK.checkout?.(b, (t, bad) => { if (bad) add('ask-msg err', sx(t)); }, b.dataset.plan); });
  function open(on = panel.hidden) {
    panel.hidden = !on; $('btnAsk').classList.toggle('active', on);
    if (on) { if (log.querySelector('.ask-hello') || !log.children.length) hello(); paintLeft(); paintUpsell(); if (!matchMedia('(hover: none)').matches) setTimeout(() => input.focus(), 50); }
  }
  $('btnAsk').onclick = () => open();
  const shut = () => { open(false); if (PN.ask?.length > 1 && innerWidth <= 1024) PN.fitAll(false); };   // the chart was framed for the strip above the chat
  $('askClose').onclick = shut;
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') shut(); });
  // ---------- v205: the chat opens by asking what you're after and where you're leaving from (no question is used up until it has both) ----------
  const POP = ['yellowfin', 'bluefin', 'mahi', 'wahoo', 'bigeye', 'dorado', 'sailA', 'sailP', 'white', 'blue', 'blueP', 'striped', 'striper', 'kingmack', 'cobia', 'reddrum', 'snook', 'tarpon'];
  const IDEAS = ["Where's the nearest temp break to my inlet?", 'Any lesser-known bottom spots near my inlet? Small ledges and wrecks the crowds skip.', 'How do the seas look tomorrow morning?', "I'm out here and the water doesn't look right. Which way?",
    'You saw my last drift. How should I set up my next one?', 'How much longer should I drift? Is there more structure ahead of me?'];
  const chip = (txt, act, v, on) => `<button type="button" class="ask-chip${on ? ' on' : ''}" data-act="${act}" data-v="${sx(v ?? '')}">${sx(txt)}</button>`;
  const fishList = () => [...$('species').options].map((o) => [o.value, o.textContent]);
  function fishChips(all) {
    const L0 = fishList().filter(([k]) => k.startsWith('mix:') || (all ? !seasonOff(k) : inSeason(k))), rank = (k) => (k === $('species').value ? -2 : k.startsWith('mix:') ? -1 : POP.includes(k) ? POP.indexOf(k) : 99);
    const show = all ? L0 : L0.slice().sort((a, b) => rank(a[0]) - rank(b[0])).slice(0, 8);
    return show.map(([k, l]) => chip(tx(l), 'fish', k, k === $('species').value)).join('') + (all || L0.length <= 8 ? '' : chip(tx('More fish…'), 'allfish'));
  }
  function hello() {
    ASK.guide = { step: 'fish' }; log.innerHTML = '';
    const d = document.createElement('div'); d.className = 'ask-hello';
    d.innerHTML = `<div class="ask-msg bot">${sx(tx('What are you fishing for?'))}</div><div class="ask-chips">${fishChips()}</div>
      <p class="ask-or">${sx(tx('Or ask about the water'))}</p><div class="ask-ideas">${IDEAS.map((q) => `<button type="button">${sx(tx(q))}</button>`).join('')}</div>`;
    log.append(d); log.scrollTop = 0; input.placeholder = tx('Type a fish, or ask anything…');
  }
  const dropChips = () => log.querySelectorAll('.ask-chips:not(.ask-spots)').forEach((x) => x.remove());
  const botAsk = (txt, chips) => { add('ask-msg bot', sx(txt)); add('ask-chips', chips); };
  function gFish(k) {
    const l = fishList().find((x) => x[0] === k)?.[1]; if (!l) return;
    ASK.guide = { step: 'port', fish: l }; dropChips(); add('ask-msg me', sx(tx(l)));
    const home = PORTS.find((x) => x[0] === S.home);
    if (home) botAsk(tx('Leaving from {p}?', { p: S.home }), chip(tx('Yes, {p}', { p: S.home }), 'port', S.home, true) + chip(tx('Somewhere else'), 'ports'));
    else gPorts();
    input.placeholder = tx('Or type another inlet or town…');
  }
  function gPorts() {
    ASK.guide.step = 'port'; dropChips();
    const c = map.getCenter(), from = PORTS.find((x) => x[0] === S.home), at = from ? [from[1], from[2]] : [c.lat, c.lng];
    const L0 = PORTS.filter((p) => p[0] !== S.home).map((p) => [rangeBearing(at, [p[1], p[2]])[0], p[0]]).sort((a, b) => a[0] - b[0]).slice(0, 6);
    botAsk(tx('Which inlet or town? Tap one, or type it below.'), L0.map(([, n]) => chip(n, 'port', n)).join(''));
  }
  function gPort(n) {
    Object.assign(ASK.guide, { step: 'day', port: n }); dropChips(); add('ask-msg me', sx(n));
    botAsk(tx('When are you going?'), chip(tx('Today'), 'day', 'today') + chip(tx('Tomorrow'), 'day', 'tomorrow'));
    input.placeholder = tx('Or type a day…');
  }
  function gDay(v, raw) {
    const { fish, port } = ASK.guide; ASK.guide = null; dropChips();
    const name = tx(fish), f = /^(es|pt)$/.test(window.BL_I18N?.lang) ? name.toLowerCase() : fish.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
    ask(raw ? tx('Where should I fish for {f}, leaving from {p}? When: {d}', { f, p: port, d: raw }) : tx(v === 'today' ? 'Where should I fish for {f} today, leaving from {p}?' : 'Where should I fish for {f} tomorrow, leaving from {p}?', { f, p: port }));
  }
  // what anglers type for a fish, by species key (first one scored in their area wins)
  const ALIAS = { yellowfin: 'yft|atun aleta amarilla|aleta amarilla|atum amarelo|albacora laje', bluefin: 'bft|atun rojo|atun azul|atum azul|giants', bigeye: 'bet|patudo', mahi: 'dolphin|dorado|dourado|mahi mahi', dorado: 'dolphin|mahi|dourado|mahi mahi',
    wahoo: 'hoo|peto|cavala aipim', sailA: 'pez vela|agulhao vela', sailP: 'pez vela|agulhao vela', white: 'marlin blanco', blue: 'marlin azul', blueP: 'marlin azul', swordD: 'swordfish|sword|pez espada|espadarte', mangrove: 'mangrove|mangroves|mango|mangos|gray snapper|grey snapper|pargo prieto|caranha', kingmack: 'king|kings|kingfish', striper: 'striper|stripers|rockfish|lubina rayada', reddrum: 'redfish|red|reds|corvina roja', snook: 'robalo', tarpon: 'sabalo|tarpao', trout: 'specks|sea trout|seatrout' };
  // something typed while the chat is asking: an answer if it reads like one, otherwise it's their own question
  function guided(q) {
    const g = ASK.guide; if (!g) return false;
    const w = fold(q.trim()), short = w.split(/\s+/).length <= 4 && !/\?/.test(w); if (!w || !short) return false;
    if (g.step === 'fish') {
      const al = Object.keys(ALIAS).find((k) => ALIAS[k].split('|').includes(w) && fishList().some((x) => x[0] === k)); if (al) { gFish(al); return true; }
      const L0 = fishList().map(([k, l]) => [k, fold(l), fold(tx(l))]), hit = L0.find((x) => x[1] === w || x[2] === w) || L0.find((x) => w.length > 2 && (x[1].includes(w) || x[2].includes(w)));
      if (!hit) return false; gFish(hit[0]); return true;
    }
    if (g.step === 'port') {
      if (/^(y|yes|yep|yeah|si|sim)$/.test(w) && PORTS.some((x) => x[0] === S.home)) { gPort(S.home); return true; }
      if (/^(no|nope|nao|other|another|else|somewhere else|otro|otra|outro|outra)$/.test(w) || w === fold(tx('Somewhere else'))) { add('ask-msg me', sx(q.trim())); gPorts(); return true; }
      const at = (t) => ` ${fold(t).replace(/[^a-z0-9]+/g, ' ')}`.includes(` ${w}`);   // whole words from the start: "no" is not MoNtauk
      const hits = PORTS.filter((p) => at(p[0]) || at(portZone(p))).slice(0, 8);
      if (hits.length === 1 || (hits[0] && fold(hits[0][0]) === w)) { gPort(hits[0][0]); return true; }
      dropChips(); add('ask-msg me', sx(q.trim()));
      if (hits.length) botAsk(tx('Which one?'), hits.map((p) => chip(p[0], 'port', p[0])).join('')); else { botAsk(tx('I don\'t have a port by that name. Try the inlet or the nearest town.'), chip(tx('Show me ports nearby'), 'ports') + chip(tx('Ask it as a question'), 'raw', q.trim())); }
      return true;
    }
    if (/today|hoy|hoje|now|this (morning|afternoon)/.test(w)) gDay('today'); else if (/^(tomorrow|manana|amanha)\b/.test(w)) gDay('tomorrow');
    else if (/\d|sun|mon|tue|wed|thu|fri|sat|week|lun|mar|mie|jue|vie|sab|dom|seg|ter|qua|qui|sex|semana/.test(w)) gDay(null, q.trim()); else return false;
    return true;
  }
  $('askNew').onclick = () => { if (ASK.busy) return; ASK.msgs = []; ASK.turn = []; PN.clearAsk(); PN.paint(); hello(); };
  // a spot from an answer: show it on the chart (on a phone the chat steps aside; Back to chat brings it back)
  function jump(list, i) {
    PN.setAsk(list, i);
    if (innerWidth <= 1024) { open(false); if (list.length > 1) PN.fitAll(false); }
    PN.select(i, { details: true, zoom: list.length > 1 && list.some((x) => x.n) ? undefined : Math.max(map.getZoom(), 9) });
  }
  PN_HOOK.chat = () => open(true);
  function spotRow() {
    const list = ASK.turn.slice(); if (!list.length) return;
    const many = new Set(list.map((x) => x.fish).filter(Boolean)).size > 1;
    const el = add('ask-chips ask-spots', `<p>${sx(tx('Tap a spot to see it on the chart'))}</p>` + list.map((x, i) => { const w = where(x.lat, x.lon).match(/^([\d.]+) nm/); return `<button type="button" class="ask-chip${x.star || !x.n ? ' on' : ''}" data-act="spot" data-v="${i}">${x.n ? `<b>${x.n}</b> ${many ? `${sx(tx(x.fish))} · ` : ''}${x.score}/100` : `<b>★</b> ${sx(x.label)}`}${w ? ` · ${Math.round(w[1])} nm` : ''}</button>`; }).join(''));
    el.spots = list;
    // a long answer plus its buttons: start reading at the top of the answer, not at the buttons
    const a = [...log.querySelectorAll('.ask-msg.bot')].pop(); if (a) log.scrollTop = Math.min(log.scrollTop, a.offsetTop - log.offsetTop - 8);
  }
  log.addEventListener('click', (e) => {
    const ll = e.target.closest('.ask-ll'), c = e.target.closest('.ask-chip'), b = e.target.closest('.ask-ideas button');
    if (ll) {
      const [la, lo] = ll.dataset.ll.split(',').map(Number), rows = [...log.querySelectorAll('.ask-spots')].reverse();
      for (const r of rows) { const i = PN.near(r.spots || [], la, lo, 0.6); if (i >= 0) { jump(r.spots, i); return; } }
      const t = ll.textContent; jump([{ lat: la, lon: lo, label: t, open: () => null }], 0); return;
    }
    if (c?.dataset.act === 'spot') { jump(c.parentElement.spots, +c.dataset.v); return; }
    if (ASK.busy || !ups.hidden) return;            // signed out or out of questions: the note under the chat says why
    if (b) { ASK.guide = null; ask(b.textContent); return; }
    if (!c) return;
    const v = c.dataset.v;
    if (c.dataset.act === 'fish') gFish(v); else if (c.dataset.act === 'allfish') c.parentElement.innerHTML = fishChips(true);
    else if (c.dataset.act === 'port') gPort(v); else if (c.dataset.act === 'raw') ask(v); else if (c.dataset.act === 'ports') gPorts(); else if (c.dataset.act === 'day') gDay(v);
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('askForm').requestSubmit(); } });

  // what's usually around the home port this month, so the assistant never sends someone after a fish that left
  function aroundNow() { return [...$('species').options].map((o) => o.value).filter((k) => SPECIES[k] && !SPECIES[k].inshore && inSeason(k)).map((k) => SPECIES[k].label).join(', '); }
  function ctxLine() {
    const c = map.getCenter(), sp = SPECIES[S.species], tz = { timeZone: 'America/New_York' };
    const day = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', ...tz });
    const tm = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...tz });
    return `[App] ${day}, ${tm} ET. Home port: ${S.home || 'not set'}. Species selected: ${sp ? fishName() : 'none'}. Max run setting: ${S.maxRun} nm. Offshore fish usually around that port now: ${aroundNow()}.${S.skip.length ? ` Fish they never want suggested: ${skipNames().join(', ')}.` : ''} Showing: ${PRODUCTS[S.prod]?.name || S.prod}. Map center ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}, zoom ${map.getZoom()}.`;   // GPS only goes out through where_am_i / scan_around, when they ask about where they are (privacy policy)
  }
  async function post() {
    const { data } = await ACCT.sb.auth.getSession();
    const r = await fetch('/api/ask', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: ASK.msgs }) });
    const j = await r.json().catch(() => ({}));
    return { ...j, ok: r.ok, status: r.status };
  }
  async function ask(q) {
    if (ASK.busy || !q.trim()) return;
    ASK.busy = PN.busy = true; ASK.turn = []; ASK.guide = null; dropChips(); input.placeholder = tx('Ask about the water, a spot or a trip…');
    input.value = ''; input.style.height = 'auto'; paintUpsell();
    add('ask-msg me', sx(q.trim()));
    const start = ASK.msgs.length;
    ASK.msgs.push({ role: 'user', content: [{ type: 'text', text: `${ctxLine()}\n\n${q.trim()}` }] });
    let step = add('ask-step', `${tx('Thinking')}…`), answered = false; ASK.said = 0;
    try {
      for (let round = 0; round < 10; round++) {
        const r = await post();
        if (r.allowance) { if (ACCT.access) ACCT.access.ai = { ...(ACCT.access.ai || {}), ...r.allowance }; paintLeft(r.allowance); }
        if (!r.ok) {
          if (round === 0) ASK.msgs.length = start;                        // the question never reached the assistant
          if (r.status === 429) { paintUpsell(); if (ups.hidden) add('ask-msg err', 'No questions left today.'); }
          else add('ask-msg err', sx(r.error || `The assistant didn't answer (${r.status}).`));
          if (r.code === 'too_long') { ASK.msgs = []; add('ask-msg bot', sx(tx('Starting a fresh chat. Ask again.'))); }
          return;
        }
        ASK.msgs.push({ role: 'assistant', content: r.content });
        // v295/296: text next to a data lookup is the model's working ("Need read_point on a few picks…"), so it stays hidden;
        // text next to show_on_map / view_area is the answer itself (the map move comes last), so it shows
        const shown = r.stop_reason !== 'tool_use' || r.content.filter((x) => x.type === 'tool_use').every((x) => x.name === 'show_on_map' || x.name === 'view_area');
        if (shown) for (const b of r.content) if (b.type === 'text' && b.text.trim()) { step.remove(); add('ask-msg bot', md(b.text.trim())); answered = true; ASK.said += b.text.trim().length; step = add('ask-step', `${tx('Working')}…`); }
        if (r.stop_reason === 'refusal') { add('ask-msg bot', "I can't help with that one. Ask me about the water, a spot or a trip."); break; }
        if (r.stop_reason === 'pause_turn') continue;
        if (r.stop_reason !== 'tool_use') break;
        const calls = r.content.filter((x) => x.type === 'tool_use');
        const run1 = async (b) => {
          let out;
          try { out = TOOLS[b.name] ? await Promise.race([TOOLS[b.name](b.input || {}), sleep(35e3).then(() => ({ error: 'The chart is still loading (NOAA is slow). Answer from what you already have, or say to try again in a minute.' }))]) : { error: 'unknown tool' }; }
          catch (e) { console.warn('ask tool', b.name, e); out = { error: e.message || String(e) }; }
          return { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out), ...(out?.error ? { is_error: true } : {}) };
        };
        // v295: several read_point calls on spots already on screen run at once (they only read), so a 4-spot look takes one wait
        const together = calls.length > 1 && calls.every((b) => b.name === 'read_point' && inView(+b.input?.lat, +b.input?.lon));
        let results = [];
        if (together) { step.remove(); step = add('ask-step', `${tx(TOOL_LABEL.read_point)}…`); results = await Promise.all(calls.map(run1)); }
        else for (const b of calls) { step.remove(); step = add('ask-step', `${tx(TOOL_LABEL[b.name] || 'Working')}…`); results.push(await run1(b)); }
        ASK.msgs.push({ role: 'user', content: results });
        step.remove(); step = add('ask-step', `${tx('Thinking')}…`);
      }
      if (!answered) add('ask-msg bot', 'I lost the thread on that one. Try asking it a different way.');
    } catch (e) {
      console.warn('ask', e);
      add('ask-msg err', !netOff() ? 'Something went wrong. Try again.' : "You're offline. Ask Breakline needs a connection.");
    } finally {
      step?.remove(); spotRow(); ASK.busy = PN.busy = false; paintUpsell();
    }
  }
  $('askForm').addEventListener('submit', (e) => { e.preventDefault(); if (!ASK.busy && guided(input.value)) { input.value = ''; return; } ask(input.value); });
  ACCT_HOOK.askPaint = () => { if (!panel.hidden) { paintLeft(); paintUpsell(); } };
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { window.__askTools = TOOLS; window.__ask = { ASK, hello, jump, spotRow, add, md, unlock() { ups.hidden = true; input.disabled = go.disabled = false; panel.classList.remove('locked'); } }; }   // local testing only
})();
// ---------- Outlook (v99): inlet go/no-go, best times to cross the inlet, a score for each fishing day, your fish
// patterns, and the good-day alert + daily/weekly/monthly/quarterly report settings. Scoring lives in outlook.js,
// shared with the server's emails (api/trial-followup.js ?job=outlook), so the app and the emails agree. ----------
const OL = { data: null, key: '', busy: null, inlets: null, sel: null };
// v288: 4 ft was the old default that got saved along with the wind; move it up to the new 8 ft default once
const olLimits = () => {
  const l = store.get('limits', null);
  if (l && l.seas === 4 && !store.get('limits8', false)) { store.set('limits', { ...l, seas: 8 }); store.set('limits8', true); }
  return { ...BLOutlook.DEFAULT_LIMITS, ...store.get('limits', {}) };
};
const olNotify = () => ({ good: true, min: 62, daily: false, weekly: true, monthly: true, quarterly: true, wrapped: true, ...store.get('notify', {}) });
const olTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { return null; } };
if (olTz() && store.get('tz', null) !== olTz()) store.set('tz', olTz());
const olInlets = () => OL.inlets || (OL.inlets = fetch('data/inlets.json?v=306').then((r) => r.json()).catch(() => ({})));
const RATE_TXT = { go: 'Go', caution: 'Caution', nogo: 'No-go' };
// v200: the inlet go / no-go call is a Settings choice, off unless turned on (Tyler, 2026-12-08). Off, the Outlook chip
// and panel keep the weather and fishing scores and drop the inlet call, its colours and the home-port dot
const inletOn = () => store.get('inletCall', false) === true;
{ const ic = $('inletCall'); if (ic) { ic.checked = inletOn(); ic.onchange = () => { store.set('inletCall', ic.checked); paintOlChip(); if (!$('olPanel').hidden) renderOutlook(); }; } }
// the FISHING score's water half: what today's charts show inside your run for your species (api/_fishwater.js, the same
// reader the emails use), plus your own temperature band once you have a pattern for that species
function olPattern() {
  try { return BLOutlook.patterns(S.catches || [], { home: portRow(S.home), tz: olTz() }).find((x) => x.species === S.species && x.ready) || null; } catch (e) { return null; }
}
function olWater(p, P) {
  const q = new URLSearchParams({ job: 'water', port: p[0], sp: BLOutlook.standIn(S.species || 'yellowfin', p[1], p[2], null, S.skip).key, run: String(Math.round((S.maxRun || 60) / 10) * 10) });
  if (P?.T) { q.set('lo', P.T[0].toFixed(1)); q.set('hi', P.T[2].toFixed(1)); }
  return fetch(`/api/trial-followup?${q}`).then((r) => (r.ok ? r.json() : null)).then((w) => (w && !w.none ? w : null)).catch(() => null);
}
function olLoad(force) {
  const p = portRow(S.home); if (!p || !window.BLOutlook) return Promise.resolve(null);
  const alt = BLOutlook.standIn(S.species || 'yellowfin', p[1], p[2], null, S.skip), P = alt.note ? null : olPattern();   // v208: their fish is out of season: read the water for one that isn't
  const k = `${p[0]}|${JSON.stringify(olLimits())}|${S.species}|${S.maxRun}|${P?.T || ''}|${Math.floor(Date.now() / (30 * 60e3))}`;
  if (!force && OL.key === k) return OL.busy || Promise.resolve(OL.data);
  OL.key = k;
  const water = olWater(p, P);
  OL.busy = olInlets().then((inl) => BLOutlook.outlookFor('', p, inl[p[0]], { limits: olLimits(), tz: olTz(), runNm: 20, keepToday: true }))
    .then(async (d) => {
      if (!d) return d;
      const w = await water; d.water = w;
      const fish = BLOutlook.fishScores(d.days, { water: w, pres: d.pres, turns: d.turns, tz: olTz(), lon: p[2], P, inshore: w?.inshore, run: w?.run || S.maxRun, tideName: d.tide, spLabel: w?.label });
      d.waterLine = BLOutlook.waterLine(w, w?.run || S.maxRun, olTz(), p[2]);
      if (alt.note && d.waterLine) d.waterLine = alt.note([SPECIES[S.species].label, SPECIES[alt.key].label]) + d.waterLine;
      d.days = d.days.map((x, i) => ({ ...x, fish: fish[i] }));
      // v284 (Tyler: "it doesn't have what today's score was"): the forecast drops today after 1 PM, and by evening the
      // model has no daytime hours left for it. Keep today's card from earlier in the day (this device) and show it first.
      try {
        const today = BLOutlook.localParts(Date.now(), olTz(), p[2]).ymd, key = 'olToday', td = d.days.find((x) => x.ymd === today);
        const o = JSON.parse(localStorage.getItem(key) || 'null'), saved = o && o.port === p[0] && o.sp === S.species && o.x?.ymd === today ? { ...o.x, earlier: o.at, cross: null } : null;
        if (td && !td.late) localStorage.setItem(key, JSON.stringify({ port: p[0], sp: S.species, at: Date.now(), x: td }));
        else if (td) d.days = d.days.map((x) => (x === td ? saved || { ...td, cross: null } : x));   // v286: after 1 PM, the morning's card if this device has it, else today scored from the latest run
        else if (saved) d.days = [saved, ...d.days];
      } catch {}
      return d;
    })
    .then((d) => { if (OL.key === k) OL.data = d; return d; })
    .catch((e) => { console.warn('outlook', e); return null; })
    .finally(() => { OL.busy = null; });
  return OL.busy;
}
const olWin = (x) => (x ? `${BLOutlook.hmTxt(x.a, olTz(), x.lon)}-${BLOutlook.hmTxt(x.b, olTz(), x.lon)}` : '');
// v108: on a phone the inlet chip lives inside the home port box (the map was getting crowded); the home port
// button carries a go / caution / no-go dot so the call is still one glance away
function olMirror(c, rate) {
  const m = $('hpOl'), h = $('homeTop'); if (!m || !h) return;
  m.hidden = c.hidden; m.className = c.className; m.innerHTML = c.innerHTML;
  if (rate) h.dataset.rate = rate; else delete h.dataset.rate;
}
const olWarnTag = (x) => (x?.warn ? `<b class="ol-warn${x.warnRank === 2 ? ' hi' : ''}">${esc(x.warn)}</b> ` : '');   // v230: NOAA's warning goes first
function paintOlChip() {
  const c = $('olChip'), d = OL.data;
  if (!d || !d.now) { c.hidden = !d; if (d) c.innerHTML = '<i class="ol-dot"></i>Outlook'; olMirror(c); return; }
  const tom = d.days.find((x) => x.ymd > BLOutlook.localParts(Date.now(), olTz(), d.lon).ymd);
  if (!inletOn()) {
    const fs0 = tom?.fish?.score; c.hidden = false; c.className = '';
    c.innerHTML = `<i class="ol-dot"></i>Outlook${tom ? ` · Tomorrow ${olWarnTag(tom)}<span class="ol-ck">weather <b>${tom.score}</b>${fs0 != null ? ` · fishing <b>${fs0}</b>` : ''}</span>` : ''}`;
    c.setAttribute('aria-label', `Outlook${tom ? `: ${tom.warn ? `NOAA ${tom.warn} tomorrow, ` : ''}tomorrow's weather scores ${tom.score}${fs0 != null ? `, fishing scores ${fs0}` : ''}` : ''}. Tap for the outlook.`);
    olMirror(c); return;
  }
  c.hidden = false; c.className = `ol-${d.now.rate}`;
  const fs = tom?.fish?.score;
  c.innerHTML = `<i class="ol-dot"></i>Inlet: ${RATE_TXT[d.now.rate]}${tom ? ` · Tomorrow ${olWarnTag(tom)}<span class="ol-ck">weather <b>${tom.score}</b>${fs != null ? ` · fishing <b>${fs}</b>` : ''}</span>` : ''}`;
  olMirror(c, d.now.rate);
  c.setAttribute('aria-label', `Inlet ${RATE_TXT[d.now.rate]} now${tom ? `, tomorrow's weather scores ${tom.score}, ${tom.label}${fs != null ? `, fishing scores ${fs}, ${tom.fish.label}` : ''}` : ''}. Tap for the outlook.`);
}
function olHourTxt(h, d) {
  const tz = olTz();
  return `<b>${BLOutlook.localParts(h.t, tz, d.lon).wd} ${BLOutlook.hmTxt(h.t, tz, d.lon)}: ${RATE_TXT[h.rate]}</b> · seas ${h.seas != null ? `${h.seas.toFixed(1)} ft${h.per ? ` @ ${Math.round(h.per)} s` : ''}${h.sdir != null ? ` from ${BLOutlook.card(h.sdir)}` : ''}` : 'n/a'}`
    + ` · wind ${h.wind != null ? `${BLOutlook.card(h.wdir)} ${Math.round(h.wind)} kt` : 'n/a'}${h.stage ? ` · tide ${h.stage === 'falling' ? 'falling (outgoing)' : 'rising (incoming)'}` : ''}${h.why.length ? `<br><span class="dim">${h.why.join('; ')}</span>` : ''}`;
}
function renderOutlook() {
  const d = OL.data, tz = olTz();
  $('olInlet').hidden = !inletOn();
  $('olPort').textContent = S.home ? `· ${S.home}` : '';
  if (!d) { $('olInlet').innerHTML = `<p class="hint">${OL.busy ? 'Loading the inlet and the week ahead…' : 'No forecast for this port right now. Try again in a few minutes.'}</p>`; $('olDays').innerHTML = ''; olPatterns(); return; }
  const now = Date.now(), hrs = d.hours.filter((h) => h.t >= now - 3600e3).slice(0, 48);
  const today = BLOutlook.localParts(now, tz, d.lon).ymd, nowH = BLOutlook.localParts(now, tz, d.lon).h;
  const td = d.days.find((x) => x.ymd === today), tm = d.days.find((x) => x.ymd > today);
  const crossLine = (x, lbl) => (x?.cross ? `<li><b>${lbl}:</b> ${BLOutlook.crossTxt(x.cross, tz, d.lon, x) || 'no forecast'}</li>` : '');
  const h0 = d.now;
  $('olInlet').innerHTML = `${h0 ? `<p class="ol-now ol-${h0.rate}"><i class="ol-dot"></i>Inlet now: <b>${RATE_TXT[h0.rate]}</b>${h0.why.length ? ` <span class="dim">(${h0.why.join('; ')})</span>` : ''}</p>` : ''}`
    + `<div class="ol-strip" role="img" aria-label="Inlet, next 48 hours">${hrs.map((h, i) => { const p = BLOutlook.localParts(h.t, tz, d.lon); return `<i class="ol-${h.rate}${p.h === 0 ? ' mid' : ''}" data-i="${i}" title="${p.wd} ${BLOutlook.hmTxt(h.t, tz, d.lon)}: ${RATE_TXT[h.rate]}">${p.h % 6 === 0 ? `<s>${p.h === 0 ? p.wd : BLOutlook.hmTxt(h.t, tz, d.lon).replace(':00', '')}</s>` : ''}</i>`; }).join('')}</div>`
    + `<p id="olHour" class="hint">Tap an hour for details. Green go, amber caution, red no-go, judged against your limits (${olLimits().seas} ft, ${olLimits().wind} kt).</p>`
    + `<h4>Best times through the inlet</h4><ul class="ol-cross">${nowH < 11 ? crossLine(td, 'Today') : ''}${crossLine(tm, 'Tomorrow')}</ul>`
    + (d.tide ? `<p class="hint">Tides: ${esc(d.tide)}. Running out on the incoming tide is usually the gentler bar.</p>` : '<p class="hint">No NOAA tide station near this port, so the inlet call is wind and seas only.</p>');
  $('olInlet').querySelector('.ol-strip').onclick = (e) => { const i = e.target.closest('i')?.dataset.i; if (i != null) $('olHour').innerHTML = olHourTxt(hrs[+i], d); };
  const spN = esc(d.water?.label || (typeof spLabel === 'function' ? spLabel(S.species) : S.species));
  // v230: where and when the numbers are for, and NOAA's own warnings first (they cover more water than the one model point)
  const al = d.alerts, pt = portRow(S.home), b0 = (d.sea ?? 90) * Math.PI / 180, zla = pt ? pt[1] + 20 / 60 * Math.cos(b0) : 0, zlo = pt ? pt[2] + 20 / 60 * Math.sin(b0) / Math.cos(pt[1] * Math.PI / 180) : 0;
  const noaa = al ? (al.list.length ? `<div class="ol-alerts" role="alert">${al.list.map((w) => `<p class="${w.rank === 2 ? 'hi' : ''}">${esc(BLOutlook.warnTxt(w, tz, d.lon))}</p>`).join('')}</div>` : '')
    + `<p class="hint">${al.ok ? (al.list.length ? '' : tx('No NOAA marine warnings or advisories within about 45 nm right now. "Small craft should exercise caution" is only in the zone forecast, so read it before you go.') + ' ') : "Couldn't check all of NOAA's marine warnings just now. Read the zone forecast before you go. "}<a href="https://forecast.weather.gov/MapClick.php?lat=${zla.toFixed(3)}&lon=${zlo.toFixed(3)}" target="_blank" rel="noopener">NOAA zone forecast</a></p>` : '';
  $('olDays').innerHTML = noaa + (d.days.length ? `<p class="hint"><b>${d.at ? `Seas and wind are for about ${d.at} nm out` : 'Seas and wind are for just outside the inlet'}, 6 AM to 3 PM.</b> Farther out can be rougher.</p><p class="hint ol-key"><i class="ol-sc ol-k"></i> <b>Weather score</b> (round): seas, wind, rain, the inlet. <i class="ol-fs ol-k"></i> <b>Fishing score</b> (square) for ${spN}: the water on today's charts, barometer, moon, tide${olPattern() ? ', your pattern' : ''}.</p>`
    + (d.waterLine ? `<p class="hint ol-water">${esc(d.waterLine)}</p>` : '')
    // v306 (round 21: the v283 barometer line never showed): now vs 7 AM tomorrow, in inches and mb, with the trend
    + (() => { const ty = new Date(Date.now() + ((d.lon ?? -75) / 15) * 3600e3).toISOString().slice(0, 10), tm = d.days.find((x) => x.ymd > ty)?.ymd, t = BLOutlook.baroTxt?.(d.pres, tm, d.lon); return t ? `<p class="hint ol-baro"><b>${tx('Barometer')}:</b> ${esc(t)}</p>` : ''; })()
    + d.days.map((x) => `<div class="ol-day"><span class="ol-lab"><b class="ol-sc ol-${x.cls}" title="Weather ${x.score}: ${x.label}">${x.score}</b><em>Weather</em></span><span class="ol-lab"><b class="ol-fs ol-${x.fish?.cls || 'na'}" title="Fishing ${x.fish?.score ?? 'n/a'}${x.fish?.label ? `: ${x.fish.label}` : ''}">${x.fish?.score ?? '–'}</b><em>Fishing</em></span><div><b>${x.ymd === today ? 'Today' : x.day}</b>${x.earlier ? ` <small class="dim">(${tx('as scored at {t}', { t: BLOutlook.hmTxt(x.earlier, tz, d.lon) })})</small>` : ''} · ${x.label}${x.fish?.label ? ` · fishing ${x.fish.label.toLowerCase()}` : ''}<br>`
    + `<small>${BLOutlook.seasTxt(x)} · ${BLOutlook.windTxt(x)} · ${BLOutlook.rainTxt(x)}${x.fish?.baro ? ` · ${tx('barometer')} ${BLOutlook.baroCard(x.fish.baro)} <span class="dim">(7 AM)</span>` : ''}${x.cross ? ` · ${BLOutlook.crossTxt(x.cross, tz, d.lon, x)}` : ''}</small>${x.why.length ? `<br><small class="dim"><b>Weather:</b> ${esc([...(x.nwarn ? [x.warn] : []), ...x.why.slice(x.nwarn || 0)].join('; '))}</small>` : ''}${x.fish?.why?.length ? `<br><small class="dim"><b>Fishing:</b> ${esc(x.fish.why.join('; '))}</small>` : ''}</div></div>`).join('')
    : '<p class="hint">No forecast days yet.</p>');
  olPatterns();
}
function olPatterns() {
  const pts = BLOutlook.patterns((S.catches || []).map((c) => ({ ...c, deleted: c.deleted })), { home: portRow(S.home), tz: olTz() });
  if (!pts.length) { $('olPat').innerHTML = '<p class="hint">Log your catches (Track my day, or Add a catch on the map) and Breakline learns the water you catch each species in: temperature, depth, breaks, color, current, time of day and moon. Patterns show after 3 catches of a species.</p>'; return; }
  $('olPat').innerHTML = pts.map((P) => `<div class="ol-pat"><b>${esc(typeof spLabel === 'function' ? spLabel(P.species) : P.name)}</b> <small>${P.fish} fish, ${P.logs} log${P.logs === 1 ? '' : 's'}</small>`
    + (P.ready ? `<ul>${P.insights.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : `<p class="hint">${3 - P.logs} more catch${3 - P.logs === 1 ? '' : 'es'} to see a pattern.</p>`) + '</div>').join('');
}
// settings: limits + email alerts/reports (synced to the account as 'limits' and 'notify')
function olSettingsUi() {
  const L = olLimits(), N = olNotify();
  $('olSeas').value = L.seas; $('olWind').value = L.wind;
  notifyUi('ol');
}
// v289: the same email settings at the bottom of Settings ('st') and in the Outlook ('ol')
function notifyUi(p) {
  const N = olNotify();
  $(p + 'Good').checked = !!N.good; $(p + 'Min').value = String(N.min); $(p + 'RepD').checked = !!N.daily; $(p + 'RepW').checked = !!N.weekly; $(p + 'RepM').checked = !!N.monthly; $(p + 'RepQ').checked = !!N.quarterly; $(p + 'RepY').checked = N.wrapped !== false;
  $(p + 'Signin').hidden = !!ACCT.user;
  pushUi(p);
  if (p === 'st') { try { $('stRepYL').hidden = !wrOpenFor(new Date().getFullYear()); } catch {} }
}
const olSaveLimits = () => { store.set('limits', { seas: clamp(+$('olSeas').value || 8, 1, 15), wind: clamp(+$('olWind').value || 18, 8, 40) }); olLoad(true).then(() => { renderOutlook(); paintOlChip(); }); renderOutlook(); };
$('olSeas').onchange = olSaveLimits; $('olWind').onchange = olSaveLimits;
for (const p of ['ol', 'st']) for (const k of ['Good', 'Min', 'RepD', 'RepW', 'RepM', 'RepQ', 'RepY']) $(p + k).onchange = () => {
  store.set('notify', { good: $(p + 'Good').checked, min: +$(p + 'Min').value, daily: $(p + 'RepD').checked, weekly: $(p + 'RepW').checked, monthly: $(p + 'RepM').checked, quarterly: $(p + 'RepQ').checked, wrapped: $(p + 'RepY').checked });
  notifyUi(p === 'ol' ? 'st' : 'ol');
};
// v304 (Tyler: "push notifications for the things that we say we will email"): this device also gets every alert and
// report the account gets by email. Browsers and installed web apps use Web Push; the store apps use the native plugin.
const PUSH_KEY = 'BKtXy2J6ELFnzAZZkXA5KbJa1BARjbyd9nYS1v3i4wmFB_j8XYlRkmM1IfMRKo9iikuaxITDN0k57VsdP-PbShw';
const pushNat = () => (REAL_NATIVE && window.Capacitor?.Plugins?.PushNotifications) || null;
const pushWeb = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iosBrowser = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !REAL_NATIVE && !matchMedia('(display-mode: standalone)').matches && !navigator.standalone;
async function pushApi(body) {
  const { data } = await ACCT.sb.auth.getSession();
  const r = await fetch('/api/account?op=push', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `push ${r.status}`);
  return j;
}
async function pushSub() { try { return await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription(); } catch { return null; } }
async function pushState() {
  if (pushNat()) return store.get('pushTok', null) ? 'on' : 'off';
  if (!pushWeb()) return iosBrowser() ? 'ios' : 'na';
  if (Notification.permission === 'denied') return 'blocked';
  return (await pushSub()) ? 'on' : 'off';
}
const PUSH_NOTE = { on: 'On. Your alerts and reports also show up here as notifications.', blocked: 'Notifications are blocked for Breakline. Allow them in your browser or phone settings, then try again.',
  ios: 'On iPhone, add Breakline to your Home Screen first (Share, then Add to Home Screen), open it from there, and turn this on.', na: "This browser can't show notifications." };
async function pushUi(p) {
  const row = $(p + 'PushRow'), note = $(p + 'PushNote');
  if (!row) return;
  row.hidden = !ACCT.user; note.hidden = true;
  if (!ACCT.user) return;
  const st = await pushState(), b = $(p + 'Push');
  b.textContent = tx(st === 'on' ? 'Turn off' : 'Turn on'); b.disabled = st === 'na' || st === 'ios';
  b.classList.toggle('on', st === 'on');
  if (PUSH_NOTE[st]) { note.textContent = tx(PUSH_NOTE[st]); note.hidden = false; }
}
async function pushOnNative(P) {
  const perm = await P.requestPermissions();
  if (perm.receive !== 'granted') throw new Error(tx(PUSH_NOTE.blocked));
  const token = await new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(tx("Couldn't reach the notification service. Try again."))), 15000);
    P.addListener('registration', (x) => { clearTimeout(t); ok(x.value); });
    P.addListener('registrationError', (e) => { clearTimeout(t); no(new Error(e?.error || 'registration failed')); });
    P.register();
  });
  const kind = window.Capacitor.getPlatform() === 'ios' ? 'apns' : 'fcm';
  await pushApi({ on: true, kind, token, test: true });
  store.set('pushTok', { kind, token });
}
async function pushToggle(p) {
  const b = $(p + 'Push'), P = pushNat(); b.disabled = true;
  try {
    const st = await pushState();
    if (st === 'on') {
      if (P) { const t = store.get('pushTok', null); if (t) await pushApi({ on: false, kind: t.kind, token: t.token }).catch(() => {}); store.set('pushTok', null); await P.unregister?.().catch(() => {}); }
      else { const sub = await pushSub(); if (sub) { await pushApi({ on: false, kind: 'web', sub: sub.toJSON() }).catch(() => {}); await sub.unsubscribe(); } }
    } else if (P) await pushOnNative(P);
    else {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error(tx(PUSH_NOTE.blocked));
      const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(PUSH_KEY.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await pushApi({ on: true, kind: 'web', sub: sub.toJSON(), test: true });
    }
  } catch (e) { status(e.message || String(e), true); setTimeout(() => status(''), 6000); }
  b.disabled = false; pushUi('st'); pushUi('ol');
}
for (const p of ['st', 'ol']) $(p + 'Push').onclick = () => pushToggle(p);
// a tapped notification in the store apps opens its link (the web app's service worker does this itself)
try { pushNat()?.addListener('pushNotificationActionPerformed', (a) => { const u = a?.notification?.data?.url; if (u && /^\/app/.test(u)) location.href = u; }); } catch {}
// past reports (made by the server, kept in user_reports)
async function olReports() {
  const box = $('olReports'), sb = ACCT.sb;
  if (!sb || !ACCT.user) { box.innerHTML = ''; return; }
  const { data, error } = await sb.from('user_reports').select('id,kind,title,created_at').order('created_at', { ascending: false }).limit(24);
  if (error || !data?.length) { box.innerHTML = error ? '' : '<p class="hint">Your reports will show here once the first one is sent.</p>'; return; }
  box.innerHTML = `<h4>Your reports</h4><ul class="ol-reps">${data.map((r) => `<li><button class="ghost" data-id="${r.id}">${esc(r.title)}</button></li>`).join('')}</ul>`;
}
$('olReports').onclick = async (e) => {
  const id = e.target.closest('[data-id]')?.dataset.id; if (!id || !ACCT.sb) return;
  const { data } = await ACCT.sb.from('user_reports').select('title,html').eq('id', id).maybeSingle(); if (!data) return;
  let m = $('olRepView');
  if (!m) { m = document.createElement('div'); m.id = 'olRepView'; m.innerHTML = '<div class="ol-rv"><button class="x" aria-label="Close report">&times;</button><iframe sandbox="allow-popups allow-popups-to-escape-sandbox" title="Report"></iframe></div>'; document.body.appendChild(m); m.querySelector('.x').onclick = () => { m.hidden = true; }; m.onclick = (ev) => { if (ev.target === m) m.hidden = true; }; }
  m.querySelector('iframe').srcdoc = data.html; m.hidden = false;
};
function olOpen(open = true) {
  $('olPanel').hidden = !open; if (!open) return;
  ['fishPanel', 'anaPanel', 'fwPanel', 'tripPanel'].forEach((x) => { if ($(x)) $(x).hidden = true; });
  olSettingsUi(); renderOutlook(); olReports(); wrButton();
  olLoad().then(() => { renderOutlook(); paintOlChip(); });
}
$('olChip').onclick = () => olOpen($('olPanel').hidden);
$('olClose').onclick = () => olOpen(false);
$('tripPat').onclick = () => { olOpen(true); setTimeout(() => $('olPat').scrollIntoView({ block: 'start' }), 50); };
const olRefresh = () => olLoad().then(() => { paintOlChip(); if (!$('olPanel').hidden) renderOutlook(); });
setTimeout(olRefresh, 2500);                                 // after the chart's first paint
setInterval(olRefresh, 30 * 60e3);
ACCT_HOOK.olHome = () => { OL.data = null; paintOlChip(); olRefresh(); };
spSel.addEventListener('change', () => setTimeout(olRefresh, 300));     // a new species changes the fishing score
if (new URLSearchParams(location.search).has('outlook')) setTimeout(() => olOpen(true), 1500);

// ---------- Breakline Wrapped (v101): the year in review, story cards like Spotify Wrapped ----------
// The server builds it (api/_wrapped.js: app use, trips, catches and a score for each fish) so the app and the Dec 31
// email match. The button shows Dec 26 to Jan 31; ?wrapped=2026 opens it any time (the email links there).
const WR = { data: null, i: 0, year: null };
// Wrapped is public from the 2027 season; before that only the preview account sees it (server enforces this too).
const WR_LAUNCH = 2027, WR_PREVIEW = ['7ca1903d-caa0-4bdc-8d08-190b9bd53aef'];
const wrOpenFor = (y) => !!ACCT.user && (y >= WR_LAUNCH || WR_PREVIEW.includes(ACCT.user.id));
const wrYear = () => { const n = new Date(), m = n.getMonth(), d = n.getDate(); return m === 11 && d >= 26 ? n.getFullYear() : m === 0 ? n.getFullYear() - 1 : null; };
function wrButton() { const y = WR.year || wrYear(); $('olWrapped').hidden = !(y && wrOpenFor(y)); if (y) $('olWY').textContent = y;
  $('olRepYL').hidden = !wrOpenFor(new Date().getFullYear()); }
async function wrOpen(year) {
  if (!ACCT.user || !ACCT.sb) { status('Sign in to see your Breakline Wrapped.'); return; }
  const v = $('wrView'); WR.year = year; v.hidden = false; WR.i = 0;
  if (!WR.data || WR.data.year !== year) {
    wrShow(['Breakline Wrapped', 'Pulling your year together…', '']);
    try {
      const { data } = await ACCT.sb.auth.getSession();
      const r = await fetch(`/api/trial-followup?job=wrapped&year=${year}`, { headers: { Authorization: `Bearer ${data.session?.access_token || ''}` } });
      const j = await r.json(); if (!r.ok || !j.cards) throw new Error(j.error || 'no data');
      WR.data = j;
    } catch (e) { wrShow(['Breakline Wrapped', "Couldn't load it right now", String(e.message || e)]); return; }
  }
  wrPaint();
}
function wrShow([k, big, line]) {
  const v = $('wrView'); v.querySelector('.wr-k').textContent = k; v.querySelector('.wr-big').textContent = big; v.querySelector('.wr-line').textContent = line || '';
}
function wrPaint() {
  const c = WR.data.cards, v = $('wrView'), i = WR.i = clamp(WR.i, 0, c.length - 1);
  wrShow(c[i]); v.dataset.n = String(i % 6);
  v.querySelector('.wr-bars').innerHTML = c.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('');
  v.querySelector('.wr-prev').disabled = i === 0; v.querySelector('.wr-next').hidden = i === c.length - 1; v.querySelector('.wr-share').hidden = i !== c.length - 1;
}
const wrStep = (d) => { if (WR.data) { WR.i += d; wrPaint(); } };
// one shareable picture of the year (1080 x 1920, story size)
function wrImage() {
  const W = WR.data, cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1920;
  const g = cv.getContext('2d'), grd = g.createLinearGradient(0, 0, 1080, 1920);
  grd.addColorStop(0, '#062238'); grd.addColorStop(0.55, '#0e4f73'); grd.addColorStop(1, '#12636b'); g.fillStyle = grd; g.fillRect(0, 0, 1080, 1920);
  const t = (txt, x, y, size, w = 'bold', col = '#fff') => { g.fillStyle = col; g.font = `${w} ${size}px system-ui, -apple-system, Segoe UI, sans-serif`; g.fillText(txt, x, y); };
  t('BREAKLINE', 90, 170, 40, 'bold', '#35c2ff'); t(`My ${W.year} Wrapped`, 90, 270, 84);
  const rows = [
    W.app.days && [`${W.app.days}`, `day${W.app.days === 1 ? '' : 's'} on the charts`],
    W.app.hours && [`${W.app.hours}`, 'hours reading the water'],
    W.trips.n && [`${W.trips.n}`, `trip${W.trips.n === 1 ? '' : 's'}, ${W.trips.nm.toLocaleString()} nm`],
    W.fish.n && [`${W.fish.n}`, `fish${W.fish.species[0] ? `, mostly ${W.fish.species[0][0].toLowerCase()}` : ''}`],
    W.fish.scoreAvg != null && [`${W.fish.scoreAvg}`, 'average catch score'],
  ].filter(Boolean).slice(0, 5);
  rows.forEach(([n, l], k) => { const y = 520 + k * 230; t(n, 90, y, 150); t(l, 90, y + 70, 44, '500', '#cfe9f7'); });
  t('My angler type', 90, 1650, 40, '500', '#cfe9f7'); t(W.persona.name, 90, 1730, 72);
  t('breaklinefishing.com', 90, 1840, 36, '500', '#35c2ff');
  return new Promise((res) => cv.toBlob(res, 'image/png'));
}
async function wrShare() {
  const blob = await wrImage(); if (!blob) return;
  const file = new File([blob], `breakline-wrapped-${WR.data.year}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: `My ${WR.data.year} Breakline Wrapped` }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
{
  const v = $('wrView');
  v.querySelector('.wr-x').onclick = () => { v.hidden = true; };
  v.querySelector('.wr-prev').onclick = (e) => { e.stopPropagation(); wrStep(-1); };
  v.querySelector('.wr-next').onclick = (e) => { e.stopPropagation(); wrStep(1); };
  v.querySelector('.wr-share').onclick = (e) => { e.stopPropagation(); wrShare(); };
  v.querySelector('.wr-card').onclick = (e) => { const r = v.getBoundingClientRect(); wrStep(e.clientX - r.left < r.width / 3 ? -1 : 1); };
  document.addEventListener('keydown', (e) => { if (v.hidden) return; if (e.key === 'Escape') v.hidden = true; else if (e.key === 'ArrowRight') wrStep(1); else if (e.key === 'ArrowLeft') wrStep(-1); });
  $('olWrapped').onclick = () => wrOpen(WR.year || wrYear());
  const qy = new URLSearchParams(location.search).get('wrapped');
  if (qy != null) { WR.year = +qy || wrYear() || new Date().getFullYear(); const go = (n) => (ACCT.user ? wrOpen(WR.year) : n > 0 && setTimeout(() => go(n - 1), 1000)); setTimeout(() => go(8), 1500); }
}


// ---------- One panel at a time (v104) ----------
// Spots, Trip, Find water, Settings, Layers, the key, Outlook and Ask Breakline used to stack on top of each other
// (and over the ruler), leaving a sliver of chart on a phone. Opening any one now closes the others and the tap
// readout popup. Where to fish / Analysis fold away too (tap their layer button to bring them back).
(() => {
  // v153 (round 4: Ask Breakline and its "Best break" readout stayed up when Charts opened): the Charts picker takes turns too
  const SOLO = ['layers', 'settings', 'keyPanel', 'wpts', 'askPanel', 'fwPanel', 'olPanel', 'tripPanel', 'dayPanel', 'locHelp', 'picker'];
  let busy = false;
  const BTN = { layers: ['btnLayers', 'open'], wpts: ['btnWpts', 'open'], fwPanel: ['btnFind', 'open'], settings: ['btnSettings', 'open'], askPanel: ['btnAsk', 'active'], olPanel: ['olChip', 'open'] };
  const syncBtns = () => { for (const [id, [b, c]] of Object.entries(BTN)) if ($(b) && $(id)) $(b).classList.toggle(c, !$(id).hidden); };
  const closeOthers = (keep) => {
    if (busy) return; busy = true;
    try {
      for (const id of SOLO) { const el = $(id); if (id !== keep && el && !el.hidden) { el.hidden = true; syncBtns(); } }
      if (!$('fishPanel').hidden) setFishCollapsed(true);
      if (!$('anaPanel').hidden) setAnaCollapsed(true);
      syncBtns(); map.closePopup();
    } finally { busy = false; }
  };
  const mo = new MutationObserver((recs) => { for (const r of recs) if (!r.target.hidden) closeOthers(r.target.id); });
  for (const id of SOLO) { const el = $(id); if (el) mo.observe(el, { attributes: true, attributeFilter: ['hidden'] }); }
  // and the other way: bringing Where to fish / Analysis back closes whatever was open
  for (const id of ['fishPanel', 'anaPanel']) new MutationObserver(() => { if (!$(id).hidden && !busy) { busy = true; try { for (const s of SOLO) if ($(s) && !$(s).hidden) $(s).hidden = true; syncBtns(); } finally { busy = false; } } }).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
  // v230: Escape closes what's open, newest layer first, and puts you back on the button that opened it
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || WHYP.on || !$('layerInfo').hidden || document.querySelector('#tour, #b3d, #wrView:not([hidden])') || (document.activeElement && document.activeElement.matches('#homePick input, #wList input'))) return;
    if (document.querySelector('.leaflet-popup')) { map.closePopup(); return; }
    const id = SOLO.find((s) => $(s) && !$(s).hidden);
    if (id) { $(id).hidden = true; syncBtns(); $(BTN[id]?.[0])?.focus(); return; }
    if (!$('homePick').hidden) { $('hpClose').click(); return; }
    if (!$('fishPanel').hidden) setFishCollapsed(true); else if (!$('anaPanel').hidden) setAnaCollapsed(true);
  }, true);
  // v230 (round 16: at 200% browser zoom Where to fish sat on top of the readout): fold it away when the two overlap
  map.on('popupopen popupclose', () => setTimeout(() => document.body.classList.toggle('popup-on', !!document.querySelector('.leaflet-popup')), 260));
  map.on('popupopen', () => setTimeout(() => {
    const p = document.querySelector('.leaflet-popup-content-wrapper')?.getBoundingClientRect(); if (!p) return;
    for (const [id, fold] of [['fishPanel', setFishCollapsed], ['anaPanel', setAnaCollapsed]]) {
      if ($(id).hidden) continue; const r = $(id).getBoundingClientRect();
      if (Math.min(p.right, r.right) - Math.max(p.left, r.left) > 24 && Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top) > 24) fold(true);
    }
  }, 350));
  // a new tap readout closes the panels on a phone, where they cover the chart
  map.on('popupopen', () => { if (innerWidth < 760 && !busy) { busy = true; try { for (const s of SOLO) if ($(s) && !$(s).hidden && s !== 'keyPanel') $(s).hidden = true; syncBtns(); } finally { busy = false; } } });
})();

// ---------- Temp breaks live in Layers (v106): ticking it while on another product switches to Temp so you see them ----------
function paintBreaksBtn() {}
document.querySelector('#layers [data-ov="breaks"]')?.addEventListener('change', (e) => {
  if (e.target.checked && (!PRODUCTS[S.prod]?.sst || S.weedOnly)) document.querySelector('.prod[data-prod="sst"]')?.click();
});
// ---------- Eddy names for Analysis (v108): relative lows ringed by higher water are "cool eddies" ----------
function eddyName(e) { return e.warm ? 'Warm eddy' : e.relOnly ? 'Cool eddy' : 'Cold eddy'; }
function eddyCm(e) { return e.sst ? `${e.dT.toFixed(1)}°F cooler than the water around it` : e.relOnly ? `${Math.round(Math.abs(e.rel))} cm ${e.warm ? 'above' : 'below'} its rim` : `${e.v > 0 ? '+' : ''}${Math.round(e.v)} cm`; }
// v129: "tap to see" on an eddy: bring the eddy and the picks on its edge into view, and circle them for a few seconds
function eddyJump(e) {
  if (!e) return;
  const idx = (S.fishSpots || []).map((p, i) => [p, i]).filter(([p]) => rangeBearing([e.lat, e.lon], [p.lat, p.lon])[0] < 25).map(([, i]) => i);
  const pts = [[e.lat, e.lon], ...idx.map((i) => [S.fishSpots[i].lat, S.fishSpots[i].lon])];
  const side = [...document.querySelectorAll('.panel:not([hidden])')].reduce((m, p) => Math.max(m, p.getBoundingClientRect().width), 0);
  const pad = innerWidth > 640 ? { paddingTopLeft: [40, 90], paddingBottomRight: [side + 40, 110] } : { paddingTopLeft: [20, 120], paddingBottomRight: [20, 260] };
  map.fitBounds(L.latLngBounds(pts.length > 1 ? pts : [[e.lat - 0.3, e.lon - 0.3], [e.lat + 0.3, e.lon + 0.3]]), { ...pad, maxZoom: 9 });
  ANA_HL = { e, idx, until: Date.now() + 12000, msg: `${eddyName(e).toUpperCase()}${idx.length ? `: PICKS ${idx.map((i) => `#${i + 1}`).join(', ')} ON ITS EDGE` : ''}` };
  status(`${eddyName(e)} (dashed ring)${idx.length ? `: picks ${idx.map((i) => `#${i + 1}`).join(', ')} are on its edge (yellow circles)` : ''}. Fish the rim where it meets the warm water.`);
  setTimeout(() => { chart.draw(); if (/dashed ring/.test($('status').textContent)) status(''); }, 12100);
}
// v140: a popup that grows (best times, forecast) grows in place and scrolls inside: it never drags the map to a new spot
function growPop(pop) {
  if (!pop?.isOpen?.()) return;
  const c = pop.getElement()?.querySelector('.leaflet-popup-content'); if (!c) { pop.update(); return; }
  const y = map.latLngToContainerPoint(pop.getLatLng()).y, room = y - (innerWidth <= 640 ? 132 : 100) - 40;
  // v214: on phones this must beat the stylesheet's own cap, or a long popup grew up behind the date bar and took its X with it
  const cap = innerWidth <= 700 ? Math.max(210, Math.min(innerHeight * 0.46, innerHeight - 330)) : Infinity;
  c.style.setProperty('max-height', `${Math.min(cap, Math.max(220, room))}px`, 'important'); c.style.overflow = 'auto';
  const ap = pop.options.autoPan; pop.options.autoPan = ap !== false && room < 220; pop.update(); pop.options.autoPan = ap;
  // v306 (round 21, 960 x 536: the drift section ran past the right edge): slide the chart sideways so a grown popup fits
  const r = pop.getElement()?.getBoundingClientRect(), m = map.getContainer().getBoundingClientRect();
  if (r) { const dx = r.right > m.right - 8 ? r.right - m.right + 8 : r.left < m.left + 8 ? r.left - m.left - 8 : 0; if (dx) map.panBy([dx, 0], { animate: false }); }
}
// v141: the desktop rail never scrolls: tighten it a step at a time, only as far as this window needs
function fitRail() {
  const b = document.body, p = document.querySelector('#rail .prods'); if (!p) return;
  b.classList.remove('rail-c1', 'rail-c2', 'rail-c3');
  if (innerWidth <= 640) return;
  const n = p.querySelectorAll('button').length, rows = (cols) => Math.ceil(n / cols);
  document.documentElement.style.setProperty('--rows', rows(2));
  for (const c of ['rail-c1', 'rail-c2', 'rail-c3']) {
    if (p.scrollHeight <= p.clientHeight + 1) break;
    b.classList.add(c); if (c === 'rail-c3') document.documentElement.style.setProperty('--rows', rows(3));
  }
  map.invalidateSize();
}
addEventListener('resize', () => { clearTimeout(fitRail.t); fitRail.t = setTimeout(fitRail, 150); });
setTimeout(fitRail, 0); setTimeout(fitRail, 1500);
// v142: Where to fish, the next 12 hours. Today's water is carried along the NOAA forecast currents (the same drift
// the Temp forecast uses), the picks are re-scored every 2 hours on it, then played like a movie.
async function playFish() {
  const sst0 = S.data.sst, goes0 = S.data.goes; if (!sst0 || S.date) { status('Go to Now first, then play.', true); return; }
  PLAY = { fish: true, i: 0 }; $('dPlay').textContent = '■'; $('dPlay').classList.add('playing'); $('dPlay').classList.remove('wide'); $('dPlay').title = 'Stop';
  status('Working out where to fish for the next 12 hours…');
  const win = windowFor(0.083, 300), OFF = [0, 2, 4, 6, 8, 10, 12];
  let frames; try { frames = await Promise.all([0, 6, 12].map((h) => fcFrame(h, win))); } catch (e) { status("The current forecast isn't answering right now. Try again in a minute.", true); playStop(); return; }
  const states = [], curfc0 = S.data.curfc, box = fishBox, key0 = PN_HOOK.key();
  const same = () => PN_HOOK.key() === key0;                        // another fish, port, run or filter: stop, the frames are for the old one
  try {
    for (const o of OFF) {
      if (!PLAY?.fish || S.prod !== 'fish' || !same()) break;
      if (o) { S.fc = o; S.data.curfc = frames[Math.min(2, Math.round(o / 6))]; S.data.sst = computeDrift(sst0, frames, o); S.data.goes = goes0 ? computeDrift(goes0, frames, o) : goes0; }
      inBox(box, () => { buildFish(); if (S.mix) { const m = mergeFish([...scoreEach(fishPool(S.mix))]); if (m) putFish(m); }
      else if (S.meat && meatable()) { MEAT.key = ''; MEAT.list = meatPeaks([...scoreEach(fishPool('meat'))].map(({ k, o }) => ({ k, v: o.fishGrid.v, g: o.fishGrid }))); meatApply(); } });   // v254: scored on this hour's water too
      states.push({ o, fish: S.data.fish, spots: S.fishSpots, T: S.fishT, cur: S.fishCur, X: S.fishX, info: S.fishInfo });
      S.fc = 0; S.data.sst = sst0; S.data.goes = goes0; S.data.curfc = curfc0;
      status(`Working out where to fish for the next 12 hours… ${states.length} of ${OFF.length}`);
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally { S.fc = 0; S.data.sst = sst0; S.data.goes = goes0; S.data.curfc = curfc0; }
  if (!PLAY?.fish || S.prod !== 'fish' || !states.length || !same()) { if (PLAY?.fish) playStop(); return; }
  const hr = (o) => new Date(Date.now() + o * 3600e3).toLocaleTimeString('en-US', { hour: 'numeric' });
  const step = () => {
    if (!PLAY?.fish || S.prod !== 'fish' || !same()) { playStop(); return; }
    const st = states[PLAY.i];
    S.data.fish = st.fish; S.fishSpots = st.spots; S.fishT = st.T; S.fishCur = st.cur; S.fishX = st.X; S.fishInfo = st.info;
    renderSpots(); renderRaster(); chart.draw();
    $('dLabel').textContent = st.o ? `Where to fish +${st.o} h · ${hr(st.o)}` : `Where to fish · now`;
    status(st.o ? `+${st.o} h (${hr(st.o)}): today's water moved by the forecast currents, picks re-scored. Tap ■ to stop.` : 'Now. Then every 2 hours out to 12, as the forecast currents move the water.');
    PLAY.i = (PLAY.i + 1) % states.length;
    PLAY.t = setTimeout(step, PLAY.i === 0 ? 2600 : 1600);
  };
  step();
}
// ---------- v205: step through recommended spots (Where to fish, or the spots Ask Breakline just gave) ----------
// v300: Portuguese writes 1,0 for 1.0 (UAT: "1.0 nós")
const txNum = (x) => (window.BL_I18N?.lang === 'pt' && /^-?\d+\.\d+$/.test(String(x)) ? String(x).replace('.', ',') : x);
const tx = (s, v = {}) => Object.entries(v).reduce((t, [k, x]) => t.replace(`{${k}}`, txNum(x)), window.BL_I18N ? BL_I18N.t(s) : s);
// the part of the chart not covered by a bar or a panel, in map-container pixels
function freeBox() {
  const m = map.getContainer().getBoundingClientRect(), phone = innerWidth <= 640;
  const b = { l: phone ? 14 : 30, t: phone ? 104 : 96, r: m.width - 52, b: m.height - 14 };
  for (const id of ['pickBar', 'askPanel', 'fishPanel', 'foot', 'navPanel']) {
    const el = $(id); if (!el || el.hidden) continue;
    const q = el.getBoundingClientRect(); if (!q.height || !q.width) continue;
    if (phone || id === 'pickBar' || id === 'foot' || id === 'navPanel') b.b = Math.min(b.b, q.top - m.top - 8);
    else if (q.left - m.left > m.width / 2 - 60) b.r = Math.min(b.r, q.left - m.left - 12);
  }
  if (b.b - b.t < 60) b.t = Math.max(10, b.b - 60);
  return b;
}
const PN = { ask: null, i: 0, off: false, fit: S.prod === 'fish', pins: L.layerGroup().addTo(map), ring: null };
{
  const bar = $('pickBar');
  const fishItems = () => (S.fishSpots || []).map((s, i) => ({ lat: s.lat, lon: s.lon, n: i + 1, score: s.score, fish: s.fish ? SPECIES[s.fish].label : '', near: s.near?.[0], why: s.why?.[2] || s.why?.[0] || '', open: () => ({ lat: s.lat, lon: s.lon, ...hotWhy(s, i) }) }));
  const items = () => PN.ask || (S.prod === 'fish' ? fishItems() : []);
  const homeOf = () => { const p = PORTS.find((x) => x[0] === S.home); return p && [p[0], p[1], chartLon(p[2])]; };
  const near = (list, lat, lon, nm = 1.5) => { let best = -1, bd = nm; list.forEach((p, i) => { const d = rangeBearing([lat, lon], [p.lat, p.lon])[0]; if (d <= bd) { bd = d; best = i; } }); return best; };
  function ring(p) {
    if (PN.ring) { map.removeLayer(PN.ring); PN.ring = null; }
    if (p) PN.ring = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, zIndexOffset: -100, icon: L.divIcon({ className: 'pn-ring', html: '<i></i>', iconSize: [40, 40], iconAnchor: [20, 20] }) }).addTo(map);
  }
  // the circles are painted on the chart; these invisible buttons on top make them easy to hit, even under a buoy or a
  // wreck, and give them a hand cursor. A tap goes on to the chart's own handler, so marking a route still works.
  PN.hits = L.layerGroup().addTo(map);
  function hits() {
    const list = !PN.ask && !PN_HOOK.dayOn?.() && (S.prod === 'fish' || S.prod === 'ana') ? S.fishSpots || [] : [], k = list.map((s) => `${s.lat},${s.lon},${s.score}`).join();
    if (k === PN.hitKey) return; PN.hitKey = k; PN.hits.clearLayers();
    list.forEach((s, i) => L.marker([s.lat, s.lon], { bubblingMouseEvents: true, keyboard: false, zIndexOffset: 900 - i, title: `#${i + 1} · ${s.score}/100`, icon: L.divIcon({ className: 'pn-hit', html: '', iconSize: [32, 32], iconAnchor: [16, 16] }) }).addTo(PN.hits));
  }
  function drawPins() {
    PN.pins.clearLayers();
    (PN.ask || []).forEach((p, i) => L.marker([p.lat, p.lon], { title: p.label || `#${p.n}`, icon: L.divIcon({ className: 'pn-pin', html: `<b>${p.n || '★'}</b>`, iconSize: [26, 26], iconAnchor: [13, 13] }) })
      .on('click', () => select(i, { details: true })).addTo(PN.pins));
  }
  // keep the zoom (a new zoom re-scores the picks and renumbers them): move only when the spot is off the clear part of the chart
  function reveal(p, zoom) {
    const b = freeBox(), z = zoom ?? map.getZoom(), pt = map.latLngToContainerPoint([p.lat, p.lon]);
    if (z === map.getZoom() && pt.x > b.l + 16 && pt.x < b.r - 16 && pt.y > b.t + 16 && pt.y < b.b - 16) return;
    if (ME.follow) { ME.follow = false; paintLocate(); }
    const sz = map.getSize(), off = L.point((b.l + b.r) / 2 - sz.x / 2, (b.t + b.b) / 2 - sz.y / 2);
    map.setView(map.unproject(map.project([p.lat, p.lon], z).subtract(off), z), z, { animate: false });
  }
  function fitAll(withHome = true) {
    const L0 = items(); if (!L0.length) return;
    const h = homeOf(), pts = L0.map((p) => [p.lat, p.lon]); if (withHome && h) pts.push([h[1], h[2]]);
    const b = freeBox(), sz = map.getSize(), q = innerWidth <= 640 ? 15 : 22;
    if (ME.follow) { ME.follow = false; paintLocate(); }
    map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [b.l + q, b.t + q], paddingBottomRight: [sz.x - b.r + q, sz.y - b.b + q], maxZoom: SPECIES[S.species]?.inshore ? 13 : 9, animate: false });
  }
  // put the spot near the bottom of the clear chart, so its readout (which opens upward) has room above the bar
  function seat(p) {
    const b = freeBox(), z = map.getZoom(), sz = map.getSize(), off = L.point((b.l + b.r) / 2 - sz.x / 2, b.b - 24 - sz.y / 2);
    if (ME.follow) { ME.follow = false; paintLocate(); }
    map.setView(map.unproject(map.project([p.lat, p.lon], z).subtract(off), z), z, { animate: false });
  }
  const key = () => [S.mix, S.meat, !!S.usOnly, S.skip.join(), S.anyway, S.species, S.home, S.maxRun, String(S.fishDepth), S.date, S.fc].join('|');
  // called before every re-score is shown. Same fish, port and run: keep the list being stepped through. Otherwise start over.
  function hold() {
    if (key() !== PN.key) { PN.key = key(); PN.kept = null; if (!PN.busy) { clearAsk(); PN.at = null; PN.i = 0; PN.fit = true; PN.off = false; } return; }
    if (PN.kept && !PN.busy && !PLAY?.fish) S.fishSpots = PN.kept;
  }
  function select(i, { details, zoom, quiet } = {}) {
    if (!PN.ask && S.prod === 'fish' && S.fishSpots?.length) PN.kept = S.fishSpots;
    const list = items(); if (!list.length) return;
    PN.i = ((i % list.length) + list.length) % list.length; PN.off = false;
    const p = list[PN.i], had = document.body.classList.contains('pp-open');
    PN.at = [p.lat, p.lon];
    paint();
    if (!quiet && !details) reveal(p, zoom); else if (zoom && zoom !== map.getZoom()) map.setView([p.lat, p.lon], zoom, { animate: false });
    if (details || (had && !quiet)) { const o = p.open(); if (o?.html) openPick(o); else { seat(p); openReading(L.latLng(p.lat, p.lon), p.label && !/°/.test(p.label) ? esc(p.label) : ''); } }
    return p;
  }
  // "slow for yellowfin: try black sea bass", in the bar and at the top of the list
  function paintAlt() {
    const b = ALT.best, on = !PN.ask && S.prod === 'fish' && !S.mix && !!S.fishSpots && b !== undefined && bestScore() < 50 && !bar.classList.contains('setup');
    for (const el of [$('pbAlt'), $('fishAlt')]) {
      el.hidden = !on; if (!on) continue;
      el.disabled = !b;
      el.innerHTML = b ? `<span>${S.fishOff ? '' : tx('Slow for {f} right now.', { f: tx(SPECIES[S.species].label) })}</span> <b>${tx('Try {f}, {s}/100', { f: tx(SPECIES[b.k].label), s: b.s })}</b> <small>${tx('Check the season and limits first')}.</small>` : `<span>${S.fishOff ? tx('No other fish scores well in range right now.') : tx('Slow right now, and no other fish scores much better in range.')}</span>`;
      el.onclick = () => { if (!ALT.best) return; map.closePopup(); $('species').value = ALT.best.k; $('species').onchange(); };
      el.title = b ? tx('Check the season and limits first') : '';
    }
  }
  function paint() {
    if (!bar) return;
    paintAlt(); hits();
    const list = items(), fishy = !PN.ask && S.prod === 'fish', on = !PN.off && (!!PN.ask || (fishy && !PN_HOOK.dayOn?.()));
    // the picks were re-scored (new water, new zoom): stay on the same piece of water, not the same number
    if (fishy && PN.at && list.length) { const k = near(list, PN.at[0], PN.at[1], 4); PN.i = k >= 0 ? k : 0; if (k < 0) PN.at = [list[0].lat, list[0].lon]; }
    if (PN.ask) bar.classList.remove('setup');
    const was = bar.hidden;
    bar.hidden = !on; document.body.classList.toggle('picking', on);
    const p = on ? list[PN.i] : null; ring(p);
    if (!on) return;
    const nm = fishName(), busy = fishy && !S.fishSpots;
    bar.classList.toggle('none', !p); bar.classList.toggle('one', list.length < 2);
    // looking at water outside the run isn't the same as nothing scoring: offer the way back
    const hp0 = homeOf(), c0 = map.getCenter(), away = fishy && !busy && !p && hp0 && rangeBearing([c0.lat, c0.lng], [hp0[1], hp0[2]])[0] > (S.maxRun || 60) && !map.getBounds().contains([hp0[1], hp0[2]]);
    bar.classList.toggle('away', !!away); const off = fishy && !busy && !p && !away && S.fishOff; bar.classList.toggle('off', !!off);
    $('pbAll').textContent = away ? tx('Go to my area') : off ? tx('Score it anyway') : tx('Show all');
    if (!p) { $('pbTitle').textContent = busy ? tx('Scoring the water…') : away ? tx("You're looking outside your run") : off ? tx(off.shut ? '{f}: season closed' : '{f}: not the season', { f: tx(nm) }) : tx('Nothing scores well in range'); $('pbSub').textContent = busy ? nm : away ? tx('Spots are scored out of {p}', { p: S.home }) : off ? (off.opens ? tx('Closed in {p} until {d}', { p: tx(off.shut), d: tx(off.opens) }) : off.shut ? tx('Closed in {p}. Check the state rules.', { p: off.shut }) : tx('Usually around {w}', { w: S.fishOff.when })) : tx('Try another fish or a longer run'); }
    else {
      const h = homeOf(), [d, b] = h ? rangeBearing([h[1], h[2]], [p.lat, p.lon]) : [NaN, NaN];
      $('pbTitle').textContent = p.label || `${tx(p.fish || nm)} · ${tx('Spot {i} of {n}', { i: PN.i + 1, n: list.length })}`;
      $('pbSub').textContent = [p.label && list.length > 1 ? tx('Spot {i} of {n}', { i: PN.i + 1, n: list.length }) : '', p.score != null ? `${p.score}/100` : '', d === d ? `${d.toFixed(0)} nm @ ${Math.round(b)}°T` : '', p.near && S.meat ? `+ ${tx(p.near[0]).toLowerCase()}` : ''].filter(Boolean).join(' · ');
    }
    { const w = p && !p.label && watersOf(p.lat, p.lon), e = $('pbWater'); e.hidden = !w; e.textContent = w ? tx(w === 'mx' ? 'Mexico: permit needed' : 'Bahamas: permit needed') : ''; }
    $('pbList').textContent = PN.ask ? tx('Back to chat') : tx('List & filters');
    // first picks after opening Where to fish: bring them into view if most are off the clear part of the chart
    if (fishy && p && PN.fit) {
      PN.fit = false;
      setTimeout(() => {
        const L1 = items(), b = freeBox(); if (PN.ask || S.prod !== 'fish' || !L1.length) return;
        const seen = L1.filter((q) => { const t = map.latLngToContainerPoint([q.lat, q.lon]); return t.x > b.l && t.x < b.r && t.y > b.t && t.y < b.b; }).length;
        const xy = L1.map((q) => map.latLngToContainerPoint([q.lat, q.lon])), span = (k) => Math.max(...xy.map((t) => t[k])) - Math.min(...xy.map((t) => t[k]));
        if (seen < L1.length * 0.75 || !(xy[0].x > b.l + 16 && xy[0].x < b.r - 16 && xy[0].y > b.t + 16 && xy[0].y < b.b - 16) || (L1.length > 2 && Math.max(span('x'), span('y')) < 110)) fitAll(innerWidth > 640);
      }, was ? 60 : 0);
    }
  }
  function clearAsk() { if (!PN.ask) return; PN.ask = null; PN.i = 0; PN.at = null; drawPins(); if (S.prod === 'fish') chart.draw(); }
  Object.assign(PN, { items, select, paint, fitAll, reveal, near, clearAsk,
    setAsk(list, i = 0) { const had = !!PN.ask; PN.ask = list.length ? list : null; PN.i = i; PN.off = false; PN.at = null; drawPins(); if (had !== !!PN.ask && S.prod === 'fish') chart.draw(); paint(); } });
  Object.assign(PN_HOOK, { paint, askOn: () => !!PN.ask, go: (i, details) => { clearAsk(); select(i, { details }); },
    fresh() { if (PN.busy) return; clearAsk(); PN.off = false; PN.at = null; PN.i = 0; PN.fit = true; PN.kept = null; }, hold, key,
    back() { if (!PN.off) return false; PN.off = false; paint(); return true; },
    pad: () => (!bar || bar.hidden || !bar.offsetHeight ? 0 : map.getContainer().getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 8),
    at(lat, lon) {
      const list = items(), k = near(list, lat, lon, 0.05); if (k < 0) return false;
      if (!PN.ask && S.prod === 'fish') PN.kept = S.fishSpots;
      PN.i = k; PN.at = [lat, lon]; PN.off = false; paint(); seat(list[k]); return true;
    } });
  // inshore spots come from what's on screen, so moving the chart by hand asks for a new set
  map.on('dragend', () => { if (SPECIES[S.species]?.inshore) { PN.kept = null; PN.at = null; } });
  if (bar) {
    L.DomEvent.disableClickPropagation(bar);
    $('pbPrev').onclick = () => select(PN.i - 1); $('pbNext').onclick = () => select(PN.i + 1);
    $('pbInfo').onclick = $('pbWhy').onclick = () => select(PN.i, { details: true });
    $('pbAll').onclick = () => { map.closePopup(); if (bar.classList.contains('off')) { scoreAnyway(); return; } if (items().length) { fitAll(innerWidth > 640); return; } const h = homeOf(); if (h) { PN.kept = null; PN.fit = true; map.setView([h[1], h[2]], 8, { animate: false }); } };
    $('pbGo').onclick = () => { const p = items()[PN.i]; if (p) startNav([{ lat: p.lat, lon: p.lon, name: p.label || `#${p.n}` }], p.label || `${p.fish || SPECIES[S.species]?.label || 'Spot'} #${p.n}`); };
    $('pbList').onclick = () => { map.closePopup(); if (PN.ask) PN_HOOK.chat?.(); else setFishCollapsed(!S.fishCollapsed); };
    $('pbX').onclick = () => { map.closePopup(); if (PN.ask) { clearAsk(); PN.off = S.prod === 'fish'; } else PN.off = true; paint(); };
  }
  // v206: Where to fish opens by asking what you're after and where you're leaving from (the list panel shows both on a
  // computer). Once per visit; List & filters changes them later. The picks load behind it, so nothing waits on the answer.
  let asked = false;
  const setupOff = () => bar.classList.remove('setup');
  const ports = () => document.querySelectorAll('.port-btn').forEach((b) => { b.textContent = S.home; });
  const fishSel = () => { $('pbFish').innerHTML = $('species').innerHTML; $('pbFish').value = $('species').value; };
  if (bar) {
    PN_HOOK.setup = (again) => { if (PN_HOOK.touring || (asked && !again) || innerWidth > 1024) return; asked = true; bar.classList.add('setup'); fishSel(); ports(); };
    PN_HOOK.ports = () => { ports(); if (bar.classList.contains('setup')) fishSel(); };
    $('pbFish').onchange = () => { $('species').value = $('pbFish').value; $('species').onchange(); };
    $('pbShow').onclick = () => { setupOff(); PN.fit = true; paint(); if (bar.classList.contains('away')) $('pbAll').onclick(); };   // the chart is off in other water: go to the port's
    $('pbRank').onclick = () => { setupOff(); PN.fit = true; paint(); setFishCollapsed(false); openRank(true); $('rankBtn').scrollIntoView({ block: 'start' }); };
    $('pbSetX').onclick = () => { setupOff(); $('pbX').onclick(); };
    document.querySelectorAll('.port-btn').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); if (innerWidth <= 1024) setFishCollapsed(true); hpOpen(true); }; });
    ports();
  }
  paint();
}
// ---------- v206: tap the color key's arrow to shrink it to one line ----------
{
  const lg = $('legend'), b = $('lgMini');
  const set = (m) => { lg.classList.toggle('mini', m); b.setAttribute('aria-expanded', String(!m)); b.title = m ? 'Show the color key' : 'Shrink the color key'; b.setAttribute('aria-label', b.title); };
  set(store.get('lgMini', false) === true);
  b.onclick = () => { const m = !lg.classList.contains('mini'); set(m); store.set('lgMini', m); };
}
// ---------- v205: on a phone the key, ruler and radar buttons sit behind one "more" button; Jump to moves into the home port box ----------
{
  const corner = map.getContainer().querySelector('.leaflet-top.leaflet-right');
  const MoreCtl = L.Control.extend({ options: { position: 'topright' }, onAdd() {
    const b = L.DomUtil.create('button', 'locate-btn more-btn'); b.title = 'More chart buttons'; b.setAttribute('aria-label', 'More chart buttons'); b.setAttribute('aria-expanded', 'false');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    L.DomEvent.disableClickPropagation(b);
    b.onclick = () => { const o = corner.classList.toggle('more-open'); b.setAttribute('aria-expanded', String(o)); };
    return b;
  } });
  new MoreCtl().addTo(map);
  const z = $('zoneBtn'), home = z.parentElement, after = z.nextSibling;
  const place = () => { const phone = innerWidth <= 640; if (phone && z.parentElement === home) $('homePick').querySelector('.hp-head').after(z); else if (!phone && z.parentElement !== home) home.insertBefore(z, after); };
  place(); addEventListener('resize', place);
}
// ---------- v205/v256: first-time tour. It opens each page on their own water and says what they're looking at and why it
// matters (Tyler 2026-12-11). Runs once on each device for a new account; Settings > Show me around replays it ----------
{
  const prod = (k) => () => { const b = document.querySelector(`.prod[data-prod=${k}]`); if (S.prod !== k || S.weedOnly) b.onclick(); if (k === 'fish') setFishCollapsed(true); };
  // [what to ring, title, what you're looking at, why it matters, what to open]; a step that opens something leaves the chart undimmed
  const STEPS = [
    [null, 'Welcome to Breakline', "This opens each main page on your own water and tells you what you're looking at and why it matters. About 3 minutes. You can stop any time and replay it from Settings."],
    ['#homeTop', 'Your home port', 'This is where you leave from. Tap it to change ports.', 'Distances, bearings and recommended spots are all measured from here, so the spots you get are ones you can reach.'],
    ['.prod[data-prod=sst]', 'Temp', 'The colors are the surface water temperature, measured from space. The scale on the chart shows the degrees.', 'Where the colors change fast is a temperature break. Bait collects along breaks, and tuna, mahi and billfish come to eat it.', prod('sst')],
    ['.prod[data-prod=chl]', 'Color', 'How much plankton is in the water. Blue and purple is clean ocean water. Green and yellow is richer. Orange and red is often dirty water off the coast.', 'Fish hunt along the edge where blue water meets green. That edge can show up even when the temperature looks flat.', prod('chl')],
    ['.prod[data-prod=ssh]', 'Altimetry', 'The height of the sea. Red is high, usually a warm eddy. Blue is low, usually a cold one.', 'Eddies are slow spinning pools of water miles wide. Their edges carry strong current and good breaks, and this chart sees them through clouds.', prod('ssh')],
    ['.prod[data-prod=cur]', 'Currents', 'The colors are how fast the surface water is moving. The arrows are which way.', 'Bait stacks up where current runs into a canyon, ledge or wreck. It also tells you which way you will drift.', prod('cur')],
    ['.prod[data-prod=bottom]', 'Bottom', 'The shape of the sea floor: canyons, ledges and humps.', 'Structure holds bait. The best spots are often where a ledge or canyon sits under a temperature or color edge.', prod('bottom')],
    ['.prod[data-prod=wx]', 'Weather', 'The wind and wave forecast. Use the arrows at the top to step ahead in time.', 'It decides if you go at all. Wind blowing against the current makes the seas steeper. Check the official marine forecast before you leave.', prod('wx')],
    ['.lg-i', 'Not sure what a chart means?', 'Every chart has this i button. It explains the chart and what to look for.', 'There are more charts along the bar, like hourly temps, weedlines and bottom temperature. You can learn each one when you need it.', () => {}],
    ['@fish', 'Where to fish', 'Pick a fish, and Breakline scores the water you can reach from 0 to 100. The numbered circles are the best spots. The arrows step through them.', "It weighs temperature, edges, depth and current together, so you don't have to compare the charts yourself.", prod('fish')],
    ['#pbWhy', 'Why here', 'Every recommended spot has this button. It explains the score and can play it on the chart, one layer at a time.', "You'll know why you're fishing there, and you can judge for yourself if you agree.", () => {}],
    ['map', 'Tap the water', 'Tap anywhere to see the temperature, depth, current, wind and seas right there. You can save it as a spot or steer to it.', 'On a charter, tap where the boat is. You can see what is under you and how the water is changing around you.', () => {}],
    ['#btnTrip', 'Plan my day', 'Open Trip and tap Plan my day. Pick a day and your fish, and it lays out when to leave, each stop, and the run home.', "It checks the wind and seas for that day and tells you when the weather won't work."],
    ['#btnAsk', 'Ask Breakline', 'Ask a question in your own words, like where to find tuna tomorrow. It answers from the charts and marks the spots.', "It's the quickest way to start if the charts are new to you."],
    ['#btnLayers', 'Layers', 'Extra things to draw on any chart: wrecks, live buoys, depth lines, weather radar and areas where fishing is restricted.', 'Wrecks and reefs hold fish, and the restricted areas show where special fishing rules apply.'],
    [null, "You're ready", "Next is Where to fish. Pick your fish and look at the first spot. This tour and the full guide are always in Settings."],
  ];
  let i = 0, el = null, was = null, run = 0;
  const end = (done) => {
    if (!el) return; el.remove(); el = null; clearTimeout(run); store.set('tour', 1); removeEventListener('resize', show); removeEventListener('keydown', key);
    PN_HOOK.touring = false; USE_HOOK.tour?.(done === true ? 'finished' : `left at ${i + 1} of ${STEPS.length}: ${STEPS[i][1]}`);
    if (done === true) { prod('fish')(); if (innerWidth <= 1024) PN_HOOK.setup?.(true); else setFishCollapsed(false); }
    else if (was && (was.weed !== !!S.weedOnly || was.prod !== S.prod)) document.querySelector(`.prod[data-prod=${was.weed ? 'weed' : was.prod}]`)?.onclick();   // stopped early: back to the chart they had
  };
  const key = (e) => {
    if (e.key === 'Tab') { const L0 = [...el.querySelectorAll('button')], k = L0.indexOf(document.activeElement); e.preventDefault(); L0[(k + (e.shiftKey ? -1 : 1) + L0.length) % L0.length]?.focus(); return; }
    if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1);
  };
  const go = (d) => {
    i += d; if (i >= STEPS.length) { i = STEPS.length - 1; end(true); return; }
    i = Math.max(0, i); show(); clearTimeout(run);
    // v261 (round 18: chart a card behind, rings on the wrong button): load sooner, and keep re-measuring while the page and the pick bar settle
    const f = STEPS[i][4], at = i; run = setTimeout(() => { f?.(); [60, 400, 1000, 2000, 3500, 6000].forEach((ms) => setTimeout(() => { if (i === at) show(); }, ms)); }, f ? 120 : 0);   // tapping through fast loads only the page they stop on
  };
  function show() {
    if (!el) return;
    const [sel, title, body, why, live] = STEPS[i], hole = el.querySelector('.tour-hole'), card = el.querySelector('.tour-card'), phone = innerWidth <= 640;
    let r = null;
    const q = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b?.width ? b : null; };
    if (sel === 'map') { const m = map.getContainer().getBoundingClientRect(), w = Math.min(150, m.width * 0.4); r = { left: m.left + m.width / 2 - w / 2, top: m.top + m.height * (phone ? 0.28 : 0.42) - w / 2, width: w, height: w }; }
    else if (sel) { const s = sel === '@fish' ? '.prod[data-prod=fish]' : sel; if (/prod/.test(s)) document.querySelector(s)?.scrollIntoView({ block: 'nearest', inline: 'center' }); r = q(s) || (sel === '#pbWhy' ? q('#pickBar') : null); }   // v261: never the Where to fish button for Why here; no ring until the pick bar is up
    hole.hidden = !r; el.classList.toggle('dim', !r); el.classList.toggle('live', !!live);
    const P = 6;
    if (r) {
      const l = Math.max(2, r.left - P), t = Math.max(2, r.top - P), R = Math.min(innerWidth - 2, r.left + r.width + P), B = Math.min(innerHeight - 2, r.top + r.height + P);
      Object.assign(hole.style, { left: `${l}px`, top: `${t}px`, width: `${R - l}px`, height: `${B - t}px` }); r = { l, t, R, B };
    }
    if (card.dataset.i !== String(i)) {
      card.dataset.i = i;
      card.innerHTML = `<div class="tour-bar"><i style="width:${(i + 1) / STEPS.length * 100}%"></i></div><b>${esc(tx(title))}</b><p>${esc(tx(body))}</p>${why ? `<p class="tour-why"><strong>${esc(tx('Why it matters'))}</strong> ${esc(tx(why))}</p>` : ''}<div class="tour-row"><span>${i + 1} / ${STEPS.length}</span>${i ? `<button type="button" class="ghost" data-d="-1">${esc(tx('Back'))}</button>` : `<button type="button" class="ghost" data-d="x">${esc(tx('Skip'))}</button>`}<button type="button" data-d="1">${esc(tx(i === STEPS.length - 1 ? 'Done' : i ? 'Next' : 'Show me'))}</button></div>${i && i < STEPS.length - 1 ? `<button type="button" class="tour-x" data-d="x" aria-label="${esc(tx('Close'))}">&times;</button>` : ''}`;
      card.querySelector('[data-d="1"]').focus({ preventScroll: true });
    }
    const c = card.getBoundingClientRect(); let x = (innerWidth - c.width) / 2, y = (innerHeight - c.height) / 2;
    if (live && phone) {                     // the chart stays in view: the card sits low, on top of whatever is above the buttons it points at
      const low = Math.min(...['#legend', '#pickBar', '#rail'].map(q).filter((b) => b && b.top > innerHeight * 0.35).map((b) => b.top), innerHeight);
      y = Math.max(12, (sel === 'map' ? q('#rail')?.top ?? innerHeight : Math.min(low, sel === '.lg-i' || sel === '#pbWhy' ? r?.t ?? low : low)) - 10 - c.height);
    } else if (r) {
      x = Math.max(12, Math.min(innerWidth - c.width - 12, (r.l + r.R) / 2 - c.width / 2));
      const rail = live && q('#rail');
      if (rail && rail.width < innerWidth / 2 && r.l < rail.right) { x = rail.right + 14; y = Math.max(70, Math.min(innerHeight - c.height - 12, (r.t + r.B) / 2 - c.height / 2)); }
      else if (r.B + 12 + c.height < innerHeight - 8) y = r.B + 12; else if (r.t - 12 - c.height > 8) y = r.t - 12 - c.height;
      else { y = Math.max(12, Math.min(innerHeight - c.height - 12, (r.t + r.B) / 2 - c.height / 2)); x = r.R + 12 + c.width < innerWidth ? r.R + 12 : Math.max(12, r.l - 12 - c.width); }
    }
    Object.assign(card.style, { left: `${x}px`, top: `${y}px` });
  }
  function start() {
    if (el) return;
    was = { prod: S.prod, weed: !!S.weedOnly }; PN_HOOK.touring = true;
    document.querySelectorAll('.panel, .ask-panel').forEach((x) => { if (x.id === 'fishPanel') setFishCollapsed(true); else if (x.id === 'anaPanel') setAnaCollapsed(true); else x.hidden = true; });
    ['btnLayers', 'btnWpts', 'btnFind', 'btnSettings'].forEach((x) => $(x)?.classList.remove('open')); $('btnAsk').classList.remove('active');
    map.closePopup(); hpOpen(false); $('layerInfo').hidden = true;
    el = document.createElement('div'); el.id = 'tour'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', tx('Show me around')); el.setAttribute('data-noi18n', '');
    el.innerHTML = '<div class="tour-hole" hidden></div><div class="tour-card" aria-live="polite"></div>'; document.body.append(el); i = 0;
    el.addEventListener('click', (e) => { const d = e.target.closest('[data-d]')?.dataset.d; if (d === 'x') end(); else if (d) go(+d); });
    addEventListener('resize', show); addEventListener('keydown', key); show();
  }
  $('tourGo').onclick = start;
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__tour = start;
  // new account (first 7 days), signed in, chart drawn, nothing else open
  let tries = 0;
  const t = setInterval(() => {
    if (store.get('tour', 0) || ++tries > 120) { clearInterval(t); return; }
    const born = Date.parse(ACCT.user?.created_at || ''); if (!born || !$('gate').hidden || !$('giftBox').hidden) return;
    if (Date.now() - born > 7 * 864e5) { clearInterval(t); return; }
    if (document.querySelector('.panel:not([hidden]), .ask-panel:not([hidden])') || document.body.classList.contains('pp-open') || NAV.on) return;
    clearInterval(t); start();
  }, 1500);
}
// ---------- v216: "Why here", played on the chart (Tyler: "play a video showing ... all of the layers for that area") ----------
// Steps through every layer the score used at one pick, on the live chart: the layer fades in, its edges light up, one line
// says what it did, and the score moves by exactly that much (scoreFish's rec.steps). Nothing is fetched: it draws the same
// grids the pick was scored on.
const WHYP = { on: false };
{
  const card = document.createElement('section'); card.id = 'whyCard'; card.hidden = true; card.setAttribute('aria-label', 'Why here');
  card.innerHTML = `<div class="wy-hd"><b id="wyT"></b><button type="button" id="wyVid"></button><button type="button" class="x" id="wyX" aria-label="Close" title="Close">&times;</button></div>
    <div class="wy-row"><b id="wyName"></b><span id="wyD"></span></div><p id="wyTxt" aria-live="polite"></p>
    <div class="wy-sc"><div class="wy-bar"><i id="wyFill"></i></div><b id="wyS"></b></div>
    <div class="wy-ct"><button type="button" id="wyPrev" aria-label="Previous layer" title="Previous layer">&#8249;</button><button type="button" id="wyPlay"></button><button type="button" id="wyNext" aria-label="Next layer" title="Next layer">&#8250;</button><div id="wyDots"></div></div>`;
  $('pickBar').after(card); L.DomEvent.disableClickPropagation(card); L.DomEvent.disableScrollPropagation(card);
  const NAME = { temp: 'Water temp', sub: 'Temp where they feed', bot: 'Bottom temp', brk: 'Temp breaks', chl: 'Chlorophyll', plk: 'Plankton', frt: 'Fronts', sal: 'Salinity', weed: 'Weedlines', reef: 'Reef edge', rip: 'Rip over the reef', rig: 'Deepwater rigs', ssh: 'Altimetry (eddies)', mld: 'Mixed layer', wall: 'Bottom shape', hard: 'Reefs and wrecks', clr: 'Water clarity', ox: 'Dissolved oxygen', mud: 'Bottom type', bed: 'Bottom type', wsal: 'Salinity', depth: 'Depth and distance off', cur: 'Current speed', end: 'The score' };
  const PROD = { temp: 'sst', sub: 'tdep', bot: 'tbot', brk: 'sst', chl: 'chl', plk: 'phyc', frt: 'ftle', sal: 'sss', weed: 'sst', rip: 'shear', ssh: 'ssh', mld: 'mld', wall: 'bottom', hard: 'bottom', reef: 'bottom', rig: 'bottom', clr: 'zsd', ox: 'o2', wsal: 'sss', mud: 'bottom', bed: 'bottom', depth: 'bottom', cur: 'cur', end: 'fish' };
  const EDGE = { brk: 'brk', chl: 'chl', plk: 'plk', sal: 'sal', ssh: 'eddy', weed: 'weed' };
  const dF = (t) => `${t.toFixed(1)}°F`;
  const edge = (p) => tx(p > 0.6 ? 'Right on an edge, the bright line.' : p > 0.3 ? 'An edge runs close by.' : 'No real edge here, so it adds little.');
  // what each layer reads at the spot, in one or two short sentences
  function line(key, d, nm) {
    const v = { f: nm };
    if (key === 'temp') return tx(d.tf >= 1 ? '{t}, right in the range {f} like ({a}-{b}°F).' : '{t}, outside the range {f} like best ({a}-{b}°F).', { ...v, t: dF(d.T), a: d.ok[0], b: d.ok[1] });
    if ((key === 'sub' && !d.sub) || (key === 'bot' && !d.bot) || (key === 'clr' && d.vis !== d.vis)) return tx('No reading here, so it goes by the closest water that has one.');
    if (key === 'sub') return tx(d.sub.fit >= 1 ? '{t} at {z}: right for {f}.' : '{t} at {z}: not ideal for {f}, so points come off.', { ...v, t: `${Math.round(d.sub.T)}°F`, z: d.sub.at });
    if (key === 'bot') return tx(d.bot.fit >= 1 ? '{t} on the bottom: right for {f}.' : '{t} on the bottom: not ideal for {f}, so points come off.', { ...v, t: `${Math.round(d.bot.T)}°F` });
    if (key === 'brk') return tx(d.pb > 0.6 ? 'Right on a temp break, the bright line. Bait stacks up here.' : d.pb > 0.3 ? 'A weaker temp break runs close by.' : 'No temp break here, so it adds little.');
    if (key === 'chl') return `${d.chl === d.chl ? `${d.chl.toFixed(2)} mg/m³. ` : ''}${edge(d.pc)}`;
    if (key === 'plk') return edge(d.pc);
    if (key === 'frt') return tx(d.pf > 0.6 ? 'On a front: currents pull water, weed and bait together here.' : d.pf > 0.3 ? 'A weaker front runs close by.' : 'No front here, so it adds little.');
    if (key === 'sal') return `${d.sal === d.sal ? `${d.sal.toFixed(1)} PSU. ` : ''}${edge(d.pl)}`;
    if (key === 'reef') return txD(d.pr > 0.5 ? (d.ph > 0.3 ? 'On the reef edge in {n} ft, with charted reefs or wrecks close by.' : 'On the reef edge in {n} ft, where captains fish for {f}.') : d.fm < 14 ? 'Just inside the reef edge, in {n} ft. The edge is a little farther out.' : 'Just outside the reef edge, in {n} ft.', { ...v }, reefTxt(d.fm));
    if (key === 'rig') { if (!d.rig) return ''; const a = { ...v, n: Math.max(1, Math.round(d.rig.nm)), r: rigName(d.rig.r) }; return `${tx(d.rig.nm < 1.5 ? 'Right at the {r}.' : '{n} nm from the {r}.', a)} ${tx(WHYP.spk === 'blue' ? 'Captains find {f} where tuna hold on deep rigs.' : 'Tagged {f} stayed at rigs like this for days.', a)}`; }
    if (key === 'weed') {
      if (!d.weed) return tx('No weed seen close by this week, so it adds nothing. Satellites miss thin lines.');
      const a = { ...v, n: Math.max(1, Math.round(d.weed.nm)), d: d.weed.day ? weedSaid(d.weed, window.BL_I18N?.lang || 'en') : '' };
      return tx(!d.weed.day ? 'Floating weed seen {n} nm away earlier this week. It drifts, so look around.' : d.weed.nm < 1.5 ? 'Floating weed seen right here on {d}. A good place to look for {f}.' : 'Floating weed seen {n} nm away on {d}. A good place to look for {f}.', a);
    }
    if (key === 'ssh') return tx(d.pe > 0.6 ? 'On the edge of an eddy, where the current runs.' : d.pe > 0.3 ? 'An eddy edge is close by.' : 'Not near an eddy edge, so it adds little.');
    if (key === 'wall') return `${fmTxt(d.fm)}. ${tx(d.po > 0.6 ? 'Steep bottom pushes bait up here.' : d.po > 0.3 ? 'Some slope close by.' : 'Fairly flat here, so it adds little.')}`;
    if (key === 'hard') return tx(d.ph > 0.6 ? 'Charted reefs or wrecks right here.' : d.ph > 0.3 ? 'Charted reefs or wrecks close by.' : 'None charted close by.');
    if (key === 'clr') return tx(d.vis >= d.visOk ? 'You can see about {n} ft down: clean enough for {f}.' : 'You can see about {n} ft down: murkier than {f} like, so points come off.', { ...v, n: Math.round(d.vis) });
    if (key === 'ox') { const a = { ...v, o: d.ox.toFixed(1), z: d.oxAt }; return d.oxAs === 'up' ? tx(d.ox < OX_UP ? '{o} mg/L at {z}: low, which keeps {f} up near the surface.' : '{o} mg/L at {z}: plenty, so it changes nothing here.', a) : tx(d.ox < OX_DN ? '{o} mg/L at {z}: low, and bottom fish move out of it.' : '{o} mg/L at {z}: plenty, so it changes nothing here.', a); }
    if (key === 'mld') return tx(d.ml < MLD_LO ? '{n} ft deep: shallow, so bait and fish stay near the surface.' : d.ml > MLD_HI ? '{n} ft deep: fish can spread out and go deep, so points come off.' : '{n} ft deep: about average, so it changes nothing here.', { n: Math.round(d.ml) });
    if (key === 'wsal') return tx(d.sal >= SPECIES[WHYP.spk].winSal[1] ? '{n} PSU: salty enough for {f} in winter.' : '{n} PSU: fresher than {f} winter in, so points come off.', { ...v, n: d.sal.toFixed(1) });
    if (key === 'mud') return tx(d.md !== d.md ? 'Nobody has logged a bottom sample close by, so it counts as in between.' : d.md > 0.75 ? 'Real samples here came up mud, which is what {f} dig into.' : d.md > 0.4 ? 'Samples here are a mix of mud and sand, so a few points come off.' : 'Samples here are sand, gravel or rock, not the mud {f} dig into, so points come off.', v);
    if (key === 'bed') return tx(d.gb !== d.gb ? 'Nobody has logged a bottom sample close by, so it counts as in between.' : d.gb > 0.75 ? 'Real samples here came up the kind of bottom {f} hold on.' : d.gb > 0.45 ? 'Samples here are mixed, so a few points come off.' : 'Samples here are mostly not the bottom {f} hold on, so points come off.', v);
    if (key === 'depth') return txD('{n} fm: not the depth or distance from land {f} like best, so points come off.', v, fmTxt(d.fm));
    if (key === 'cur') return tx(d.steps.cut ? '{k} kt: strong and hard to fish, so points come off.' : '{k} kt: easy to fish.', { k: d.kt.toFixed(1) });
    return '';
  }
  // layers that had no say: either they don't matter for this fish, or they weren't loaded here
  function leftOut(d, nm, spk) {
    const has = new Set(d.steps.map((x) => x[0])), no = [], miss = [];
    const put = (k, counts) => { if (!has.has(k)) (counts ? miss : no).push(tx(NAME[k]).toLowerCase()); };
    put('frt', !!d.w.frt); if (!has.has('wsal')) put('sal', !!d.w.sal); put('ox', !!d.oxAs); put('mld', !!SPECIES[spk]?.mld); const noWeed = SPECIES[spk]?.weed && !has.has('weed'); if (noWeed && !d.weedIn) put('weed', true);   // v222: cloud, or not loaded
    return [no.length ? tx("Doesn't count for {f}: {l}.", { f: nm, l: no.join(', ') }) : '', miss.length ? tx('No reading here: {l}.', { l: miss.join(', ') }) : '', noWeed && d.weedIn ? tx(d.weedIn === 'land' ? "Too close to land for the satellite to pick out weed." : 'Clouds hid this water from the weed satellite all week.') : ''].filter(Boolean).join(' ');
  }
  function gridFor(key) {
    const D = S.data, d = WHYP.s.d;
    return { temp: S.fishT, brk: S.fishT, weed: S.fishT, sub: D.fx_sub && d.sub ? (subAt(SPECIES[WHYP.spk].sub[0]) || D.fx_sub) : null, bot: D.fx_bot, chl: D.chl, plk: D.fx_plk, frt: D.fx_frt, sal: D.fx_sal, ssh: D.ssh, mld: D.fx_mld, wall: D.bathy, hard: D.bathy, reef: D.bathy, rig: D.bathy, wsal: D.fx_sal, mud: D.bathy, bed: D.bathy, depth: D.bathy, clr: D.fx_clr, ox: d.oxAs === 'up' ? D.fx_ox : D.fx_oxb, cur: S.fishCur, end: D.fish }[key] || null;
  }
  // only the part on screen (plus a margin), so a frame draws quickly on a phone
  function crop(g, box) {
    const b = box || map.getBounds().pad(0.35), sh = Math.round(((g.lon0 + (g.nx - 1) * g.dlon / 2) - b.getCenter().lng) / 360) * 360, cl = (x, n) => clamp(x, 0, n - 1);
    const i0 = cl(Math.floor((b.getWest() + sh - g.lon0) / g.dlon), g.nx), i1 = cl(Math.ceil((b.getEast() + sh - g.lon0) / g.dlon), g.nx), j0 = cl(Math.floor((b.getSouth() - g.lat0) / g.dlat), g.ny), j1 = cl(Math.ceil((b.getNorth() - g.lat0) / g.dlat), g.ny);
    const nx = i1 - i0 + 1, ny = j1 - j0 + 1; if (nx < 2 || ny < 2) return null;
    const v = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = g.v[(j0 + j) * g.nx + i0 + i];
    return { nx, ny, dlat: g.dlat, dlon: g.dlon, lat0: g.lat0 + j0 * g.dlat, lon0: g.lon0 + i0 * g.dlon, v };
  }
  function paintLayer(key, box) {
    const g0 = gridFor(key), g = g0 && crop(g0, box), pk = PROD[key], p = PRODUCTS[pk], lt = LUTS[pk]; if (!g) return null;
    if (pk === 'bottom') {
      const hi = Math.max(50, ...viewValues(g).filter((z) => z < 0).map((z) => -z / FATHOM).filter((x, i) => i % 7 === 0));
      return rasterize(g, (la, lo, o) => { const z = sample(g, la, lo); if (!(z < 0)) return; const sh = sample(S.data.shade, la, lo), f = sh === sh ? 0.28 + 0.9 * sh : 1, i = Math.round(clamp(Math.sqrt(-z / FATHOM / hi), 0, 1) * 255) * 3; o[0] = Math.min(255, lt[i] * f); o[1] = Math.min(255, lt[i + 1] * f); o[2] = Math.min(255, lt[i + 2] * f); o[3] = 255; });
    }
    const vals = viewValues(g); if (vals.length < 4) return null;
    let lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.floor(vals.length * 0.98)];
    if (p.diverging) { const m = Math.max(Math.abs(lo), Math.abs(hi), 5); lo = -m; hi = m; } else if (p.log) { lo = Math.max(0.01, lo); hi = Math.max(lo * 2, hi); } else if (hi - lo < p.step * 4) hi = lo + p.step * 4;
    const E = WHYP.s.d.edges, e = E && E[EDGE[key]], eg = e?.[0] ? { ...E.g, v: e[0] } : null, dim = key === 'brk' ? 0.62 : key === 'weed' ? 0.45 : 1;
    return rasterize(g, (la, ln, o) => {
      const x = sample(g, la, ln); if (x !== x) return;
      const i = Math.round(clamp(tOf(p, x, [lo, hi]), 0, 1) * 255) * 3, a = eg ? clamp((sample(eg, la, ln) / e[1] - 0.5) / 0.35, 0, 0.92) || 0 : 0;
      o[0] = lt[i] * dim * (1 - a) + 255 * a; o[1] = lt[i + 1] * dim * (1 - a) + 244 * a; o[2] = lt[i + 2] * dim * (1 - a) + 150 * a; o[3] = 255;
    });
  }
  const frame = (i) => { const key = WHYP.steps[i]?.key; if (!key) return null; if (!WHYP.cache.has(key)) { let r = null; try { r = paintLayer(key); } catch (e) { console.warn('why: layer', key, e); } WHYP.cache.set(key, r); } return WHYP.cache.get(key); };
  function show(i, quiet) {
    const n = WHYP.steps.length; WHYP.i = clamp(i, 0, n - 1);
    const st = WHYP.steps[WHYP.i], r = frame(WHYP.i), old = WHYP.img;
    if (r) {
      WHYP.img = L.imageOverlay(r.url, r.bounds, { pane: 'data', className: 'smooth why-img', opacity: 1 }).addTo(map);
      const el = WHYP.img.getElement(); if (old && !quiet) { el.style.opacity = 0; requestAnimationFrame(() => requestAnimationFrame(() => { el.style.opacity = 1; })); }
      if (old) setTimeout(() => map.removeLayer(old), quiet ? 0 : 650);
    }
    $('wyName').textContent = tx(NAME[st.key]); $('wyTxt').textContent = st.txt;
    const dl = st.delta; $('wyD').textContent = st.key === 'end' ? '' : dl > 0 ? `+${dl}` : dl < 0 ? `−${-dl}` : '0'; $('wyD').className = dl > 0 ? 'up' : dl < 0 ? 'dn' : '';
    $('wyFill').style.width = `${st.total}%`; $('wyS').textContent = `${st.total}/100`;
    card.querySelectorAll('#wyDots i').forEach((x, k) => x.classList.toggle('on', k <= WHYP.i));
    $('wyPrev').disabled = WHYP.i === 0; $('wyNext').disabled = WHYP.i === n - 1;
    button(); clearTimeout(WHYP.t);
    setTimeout(() => { if (WHYP.on) frame(WHYP.i + 1); }, 700);           // the next layer is drawn while this one is being read
    if (WHYP.play && WHYP.i < n - 1) WHYP.t = setTimeout(() => show(WHYP.i + 1), Math.max(3000, 1400 + st.txt.length * 38)); else if (WHYP.play) { WHYP.play = false; button(); }
  }
  function button() { const end = WHYP.i === WHYP.steps.length - 1 && !WHYP.play; $('wyPlay').textContent = WHYP.play ? `❚❚ ${tx('Pause')}` : end ? `↻ ${tx('Replay')}` : `▶ ${tx('Play')}`; }
  WHYP.start = (s, spk, i) => {
    if (WHYP.on) stop(); if (PLAY) playStop();
    const d = s.d, nm = tx(SPECIES[spk].label).replace(/ \(.*\)$/, '').toLowerCase(), steps = [];
    d.steps.cut = d.steps.some(([k, t], j) => k === 'cur' && j && Math.round(t) < Math.round(d.steps[j - 1][1]));
    WHYP.spk = spk; let was = 0; for (const [key, t] of d.steps) { const total = Math.round(t); steps.push({ key, total, delta: total - was, txt: line(key, d, nm) }); was = total; }
    // v273 (Tyler): the playback ends by saying a score is the best water on the chart, not a promise of fish
    steps.push({ key: 'end', total: s.score, delta: 0, txt: `${tx('It all adds up to {s}/100 for {f}.', { s: s.score, f: nm })} ${leftOut(d, nm, spk)} ${tx("That doesn't mean they'll be there, but these are the best conditions we found on the chart for {f}.", { f: nm })}`.replace(/\s+/g, ' ').trim() });
    Object.assign(WHYP, { on: true, s, spk, steps, i: 0, play: true, img: null, cache: new Map(), prod: S.prod });
    $('wyT').textContent = `${tx('Why here')} · #${i + 1} ${tx(SPECIES[spk].label)}`;
    $('wyDots').innerHTML = steps.map((x, k) => `<i data-k="${k}" title="${esc(tx(NAME[x.key]))}"></i>`).join('');
    VID.file = null; vidBtn(); card.hidden = false; document.body.classList.add('whyplay');
    if (S.prod === 'fish' && !S.fishCollapsed) { WHYP.list = true; setFishCollapsed(true); } else if (S.prod === 'ana' && !$('anaPanel').hidden) { WHYP.ana = true; $('anaPanel').hidden = true; }
    if (ME.follow) { ME.follow = false; paintLocate(); }
    WHYP.mark = L.marker([s.lat, s.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'pn-ring', html: '<i></i>', iconSize: [40, 40], iconAnchor: [20, 20] }) }).addTo(map);
    // close enough to see the edges, with the spot in the clear part of the chart above the card
    const z = clamp(map.getZoom(), 8, 10), m = map.getContainer().getBoundingClientRect(), q = card.getBoundingClientRect(), sz = map.getSize(), off = L.point(0, ((q.top - m.top) + 90) / 2 - sz.y / 2);
    map.setView(map.unproject(map.project([s.lat, s.lon], z).subtract(off), z), z, { animate: false });
    show(0);
  };
  function stop() {
    if (!WHYP.on) return; WHYP.on = false; VID.tok++; VID.file = null; clearTimeout(WHYP.t); card.hidden = true; document.body.classList.remove('whyplay');
    document.querySelectorAll('.why-img').forEach((x) => x.remove()); if (WHYP.img) map.removeLayer(WHYP.img); if (WHYP.mark) map.removeLayer(WHYP.mark);
    if (WHYP.list && S.prod === 'fish') setFishCollapsed(false); if (WHYP.ana && S.prod === 'ana') $('anaPanel').hidden = false;
    WHYP.list = WHYP.ana = false; WHYP.img = WHYP.mark = WHYP.cache = null; PN_HOOK.paint?.();
  }
  WHYP.stop = stop; WHYP.make = () => vidMake(() => {}, () => false);
  // ---- v217: the same playback as a vertical video to post (1080 x 1920 MP4, made on this device, nothing uploaded).
  // Drawn off screen and encoded faster than it plays. No coordinates are written on it; the chart does show where the spot is.
  const VID = { tok: 0, busy: false, file: null };
  const vidBtn = (t) => { const b = $('wyVid'); b.textContent = t || `⤓ ${tx('Save video')}`; b.classList.toggle('go', !!VID.file); };
  function vidScene(steps, s, spk) {
    const W = 1080, H = 1920, CY = 760, SS = 1.15, span = 2.3;                // span = degrees of longitude across the frame
    const k = W / (span * Math.PI / 180), y0 = merc(s.lat), lon = (lo) => lo + Math.round((s.lon - lo) / 360) * 360;
    const P = (la, lo) => [W / 2 + (lon(lo) - s.lon) * Math.PI / 180 * k, CY - (merc(la) - y0) * k];
    const n = imerc(y0 + CY / k), so = imerc(y0 - (H - CY) / k), box = L.latLngBounds([[so, s.lon - span / 2], [n, s.lon + span / 2]]);
    const top = document.createElement('canvas'); top.width = W * SS; top.height = H * SS; const c = top.getContext('2d'); c.scale(SS, SS); c.lineJoin = c.lineCap = 'round';
    const trace = (rings, close) => { c.beginPath(); for (const ring of rings) ring.forEach(([la, lo, e], i) => { const [x, y] = P(la, lo); i && !(close ? 0 : e && ring[i - 1][2]) ? c.lineTo(x, y) : c.moveTo(x, y); }); };
    const lab = (t, x, y, font, fg, bg = 'rgba(4,14,26,.85)', w = 7) => { c.font = `${font} system-ui, -apple-system, Segoe UI, sans-serif`; c.lineWidth = w; c.strokeStyle = bg; c.strokeText(t, x, y); c.fillStyle = fg; c.fillText(t, x, y); };
    c.textAlign = 'center'; c.textBaseline = 'middle'; const used = [];
    const free = (x, y, w, h) => { const b = [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; if (b[0] < 12 || b[2] > W - 12 || b[1] < 360 || b[3] > 1120 || hitsBox(b, used)) return false; used.push(b); return true; };
    used.push([W / 2 - 50, CY - 50, W / 2 + 50, CY + 50]);
    const depth = S.geo.depth.filter((x) => [20, 50, 100, 500, 1000].includes(x.fm));
    for (const d of depth) { trace(d.rings); c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 5; c.stroke(); c.strokeStyle = 'rgba(8,12,18,.9)'; c.lineWidth = 2.2; c.stroke(); }
    trace(S.geo.land, true); c.fillStyle = '#23282d'; c.fill('evenodd'); trace(S.geo.land); c.strokeStyle = '#c9d1d9'; c.lineWidth = 2; c.stroke();
    (S.fishSpots || []).forEach((q, i) => { const [x, y] = P(q.lat, q.lon); if (x < 20 || x > W - 20 || y < 340 || y > 1130 || (q.lat === s.lat && q.lon === s.lon)) return; c.beginPath(); c.arc(x, y, 21, 0, 7); c.fillStyle = 'rgba(251,227,106,.88)'; c.fill(); c.lineWidth = 3; c.strokeStyle = '#10151b'; c.stroke(); c.fillStyle = '#10151b'; c.font = '800 24px system-ui, sans-serif'; c.fillText(i + 1, x, y + 1); used.push([x - 24, y - 24, x + 24, y + 24]); });
    const ports = PORTS.map((p) => [p[0].replace(/ \(.*\)$/, ''), ...P(p[1], p[2]), p[0] === S.home]).sort((a, b) => b[3] - a[3]);
    for (const [t, x, y, hm] of ports) { if (x < 0 || x > W || y < 340 || y > 1130) continue; c.font = `${hm ? 800 : 600} ${hm ? 34 : 26}px system-ui, sans-serif`; const w = c.measureText(t).width; for (const sd of [-1, 1]) { const lx = x + sd * (w / 2 + 18); if (free(lx, y, w, 34)) { c.beginPath(); c.arc(x, y, hm ? 9 : 6, 0, 7); c.fillStyle = hm ? '#35c2ff' : '#fff'; c.fill(); lab(t, lx, y, `${hm ? 800 : 600} ${hm ? 34 : 26}px`, '#fff'); break; } } }
    for (const d of depth) { let left = 2; for (const ring of d.rings) for (let i = 20; i < ring.length && left; i += 25) { const [x, y] = P(ring[i][0], ring[i][1]); if (free(x, y, 130, 110)) { lab(fmTxt(d.fm), x, y, '700 24px', '#11161c', 'rgba(255,255,255,.92)'); left--; } } }
    // coarse layers (altimetry, mixed layer) come out as blocks at this size: shrink to about one pixel per reading, and let
    // the scale back up blend them
    const soften = (cv, cols) => { const w = Math.round(cols * 1.3); if (!(w < cv.width * 0.8)) return cv; const a = document.createElement('canvas'); a.width = Math.max(8, w); a.height = Math.max(8, Math.round(cv.height * w / cv.width)); const x = a.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(cv, 0, 0, a.width, a.height); return a; };
    const art = new Map(), layer = (key) => { if (!art.has(key)) { let v = null; try { const q = paintLayer(key, box.pad(0.08)); if (q) { q.cols = crop(gridFor(key), box.pad(0.08)).nx; const [[a, b], [d, e]] = q.bounds, p0 = P(d, b), p1 = P(a, e); v = [soften(q.cv, q.cols), p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]]; } } catch (e) { console.warn('why video: layer', key, e); } art.set(key, v); } return art.get(key); };
    return { W, H, CY, top, layer };
  }
  function vidFrame(g, sc, info, T, t) {
    const { W, H, CY, top, layer } = sc, sg = T.segs, i = Math.max(0, sg.findIndex((x) => t < x.b)), q = sg[i], into = t - q.a, fade = clamp(into / 0.45, 0, 1), ease = (x) => 1 - (1 - clamp(x, 0, 1)) ** 3;
    const font = (w, px) => { g.font = `${w} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`; };
    const fit = (txt, w, px, max) => { font(w, px); while (px > 24 && g.measureText(txt).width > max) font(w, px -= 2); g.fillText(txt, g.textAlign === 'center' ? W / 2 : 96, g.__y); };
    const z = 1 + 0.13 * t / T.dur; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#0b1f33'; g.fillRect(0, 0, W, H); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.setTransform(z, 0, 0, z, W / 2 * (1 - z), CY * (1 - z));                    // a slow push in on the spot
    const put = (key, al) => { const v = layer(key); if (v && al > 0) { g.globalAlpha = al; g.drawImage(...v); } };
    if (i && fade < 1) put(sg[i - 1].key, 1); put(q.key, i ? fade : 1); g.globalAlpha = 1; g.drawImage(top, 0, 0, W, H);
    const pulse = (t % 1.6) / 1.6; g.lineWidth = 5; g.strokeStyle = `rgba(53,194,255,${1 - pulse})`; g.beginPath(); g.arc(W / 2, CY, 34 + 46 * pulse, 0, 7); g.stroke();
    g.beginPath(); g.arc(W / 2, CY, 30, 0, 7); g.fillStyle = '#fbe36a'; g.fill(); g.strokeStyle = '#10151b'; g.lineWidth = 4; g.stroke(); g.fillStyle = '#10151b'; g.textAlign = 'center'; g.textBaseline = 'middle'; font(800, 34); g.fillText(info.num, W / 2, CY + 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    let gr = g.createLinearGradient(0, 0, 0, 440); gr.addColorStop(0, 'rgba(4,14,26,.94)'); gr.addColorStop(0.68, 'rgba(4,14,26,.8)'); gr.addColorStop(1, 'rgba(4,14,26,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, 440);
    gr = g.createLinearGradient(0, 1080, 0, 1240); gr.addColorStop(0, 'rgba(4,14,26,0)'); gr.addColorStop(1, 'rgba(4,14,26,.96)'); g.fillStyle = gr; g.fillRect(0, 1080, W, 160); g.fillStyle = 'rgba(4,14,26,.96)'; g.fillRect(0, 1240, W, H - 1240);
    g.textBaseline = 'alphabetic'; g.fillStyle = '#fff'; g.__y = 240; fit(info.title, 800, 64, W - 120); g.fillStyle = '#9fd8f5'; g.__y = 300; fit(info.sub, 600, 38, W - 120);
    g.textAlign = 'left'; g.globalAlpha = i ? ease(into / 0.4) : 1; g.fillStyle = '#fff'; g.__y = 1290; fit(q.name, 800, 60, q.delta == null ? W - 192 : W - 380);
    if (q.delta != null) { g.textAlign = 'right'; font(800, 64); g.fillStyle = q.delta > 0 ? '#7fe3a1' : q.delta < 0 ? '#ff9c8a' : '#93a7ba'; g.fillText(q.delta > 0 ? `+${q.delta}` : q.delta < 0 ? `−${-q.delta}` : '+0', W - 96, 1290); g.textAlign = 'left'; }
    const last = q.key === 'end' && i > 0;   // v273: the closing card carries the 'not a promise' line: smaller, 4 rows, still above the bar
    g.fillStyle = '#dbe8f3'; font(500, last ? 34 : 40); const rows = [''];
    for (const w of q.txt.split(' ')) { const x = rows[rows.length - 1], y = x ? `${x} ${w}` : w; if (g.measureText(y).width > W - 192) rows.push(w); else rows[rows.length - 1] = y; }
    rows.slice(0, last ? 4 : 3).forEach((x, j) => g.fillText(x, 96, 1352 + j * (last ? 44 : 52))); g.globalAlpha = 1;
    g.textAlign = 'center'; g.fillStyle = '#35c2ff'; font(700, 36); g.fillText('breaklinefishing.com', W / 2, 1630); if (!i) return;      // the opening card has no score bar yet
    const tot = q.from + (q.to - q.from) * ease((into - 0.25) / 0.8), bw = W - 192 - 190; g.fillStyle = 'rgba(255,255,255,.15)'; g.beginPath(); g.roundRect(96, 1512, bw, 24, 12); g.fill();
    if (tot > 0.5) { const b = g.createLinearGradient(96, 0, 96 + bw, 0); b.addColorStop(0, '#f0745f'); b.addColorStop(1, '#fbe36a'); g.fillStyle = b; g.beginPath(); g.roundRect(96, 1512, Math.max(24, bw * tot / 100), 24, 12); g.fill(); }
    g.textAlign = 'right'; g.fillStyle = '#fbe36a'; font(800, 52); g.fillText(`${Math.round(tot)}/100`, W - 96, 1543);
  }
  // the smallest MP4 that plays everywhere: one H.264 track, index first
  function mp4(samples, avcC, W, H, fps) {
    const enc = new TextEncoder(), cat = (a) => { const n = a.reduce((x, y) => x + y.length, 0), o = new Uint8Array(n); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
    const u32 = (...v) => { const o = new Uint8Array(v.length * 4), d = new DataView(o.buffer); v.forEach((x, i) => d.setUint32(i * 4, x >>> 0)); return o; }, u16 = (...v) => cat(v.map((x) => Uint8Array.of(x >> 8 & 255, x & 255)));
    const bx = (t, ...a) => { const b = cat(a); return cat([u32(b.length + 8), enc.encode(t), b]); }, full = (t, v, f, ...a) => bx(t, u32(v << 24 | f), ...a);
    const N = samples.length, TS = fps * 1000, D = 1000, mx = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824), dur = N * D;
    const keys = samples.flatMap((x, i) => (x.key ? [i + 1] : [])), cts = samples.map((x, i) => x.n * D - i * D), lag = Math.max(0, -Math.min(...cts)), re = cts.some((x) => x);
    const ftyp = bx('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso2avc1mp41'));
    const avc1 = bx('avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(W, H), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 65535), bx('avcC', avcC), bx('colr', enc.encode('nclx'), u16(1, 1, 1), Uint8Array.of(0)));
    const moov = (off) => bx('moov', full('mvhd', 0, 0, u32(0, 0, TS, dur, 65536), u16(256, 0), u32(0, 0), mx, u32(0, 0, 0, 0, 0, 0, 2)),
      bx('trak', full('tkhd', 0, 3, u32(0, 0, 1, 0, dur, 0, 0), u16(0, 0, 0, 0), mx, u32(W * 65536, H * 65536)),
        ...(lag ? [bx('edts', full('elst', 0, 0, u32(1, dur, lag, 65536)))] : []),
        bx('mdia', full('mdhd', 0, 0, u32(0, 0, TS, dur), u16(0x55c4, 0)), full('hdlr', 0, 0, u32(0), enc.encode('vide'), u32(0, 0, 0), enc.encode('Breakline\0')),
          bx('minf', full('vmhd', 0, 1, u16(0, 0, 0, 0)), bx('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            bx('stbl', full('stsd', 0, 0, u32(1), avc1), full('stts', 0, 0, u32(1, N, D)), ...(re ? [full('ctts', 0, 0, u32(N, ...cts.flatMap((x) => [1, x + lag])))] : []), full('stss', 0, 0, u32(keys.length, ...keys)),
              full('stsc', 0, 0, u32(1, 1, N, 1)), full('stsz', 0, 0, u32(0, N, ...samples.map((x) => x.data.length))), full('stco', 0, 0, u32(1, off)))))));
    const size = samples.reduce((a, x) => a + x.data.length, 0), off = ftyp.length + moov(0).length + 8;
    return new Blob([ftyp, moov(off), u32(size + 8), enc.encode('mdat'), ...samples.map((x) => x.data)], { type: 'video/mp4' });
  }
  async function vidMake(onPct, dead) {
    const { s, spk, steps } = WHYP, sc = vidScene(steps, s, spk), lbl = tx(SPECIES[spk].label).replace(/ \(.*\)$/, ''), num = ((S.fishSpots || []).findIndex((q) => q.lat === s.lat && q.lon === s.lon) + 1) || 1;
    const ymd = S.date || new Date().toLocaleDateString('en-CA'), day = new Date(`${ymd}T12:00:00`).toLocaleDateString(window.BL_I18N?.lang || 'en', { month: 'short', day: 'numeric', year: 'numeric' });
    const info = { num: String(num), title: tx('Why fish here for {f}?', { f: lbl.toLowerCase() }), sub: `${S.home.replace(/ \(.*\)$/, '')} · ${day}` };
    const segs = []; let t = 0; const seg = (x, len) => { segs.push({ ...x, a: t, b: t += len }); };
    seg({ key: 'end', name: tx('Spot #{n}: {s}/100', { n: num, s: s.score }), txt: tx("Here's what the water says."), delta: null, from: 0, to: 0 }, 2.4);
    let was = 0; for (const x of steps) { const end = x.key === 'end'; seg({ key: x.key, name: tx(NAME[x.key]), txt: end ? `${tx('It all adds up to {s}/100 for {f}.', { s: s.score, f: lbl.toLowerCase() })} ${tx("That doesn't mean they'll be there, but these are the best conditions we found on the chart for {f}.", { f: lbl.toLowerCase() })}` : x.txt, delta: end ? null : x.delta, from: was, to: x.total }, end ? 5.6 : clamp(1.2 + x.txt.length * 0.026, 2.2, 3.6)); was = x.total; }
    const T = { segs, dur: t }, cv = document.createElement('canvas'); cv.width = sc.W; cv.height = sc.H; const g = cv.getContext('2d', { alpha: false }), fps = 24, N = Math.round(t * fps);
    let cfg = null; for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42002a']) { const q = { codec, width: sc.W, height: sc.H, bitrate: 7e6, framerate: fps, avc: { format: 'avc' } }; if ((await VideoEncoder.isConfigSupported(q).catch(() => null))?.supported) { cfg = q; break; } }
    if (!cfg) throw new Error('no H.264 encoder');
    const out = []; let desc = null, bad = null;
    const ve = new VideoEncoder({ output: (ch, m) => { if (m?.decoderConfig?.description) { const d = m.decoderConfig.description; desc = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0)); } const data = new Uint8Array(ch.byteLength); ch.copyTo(data); out.push({ data, key: ch.type === 'key', n: Math.round(ch.timestamp * fps / 1e6) }); }, error: (e) => { bad = e; } });
    ve.configure(cfg); let last = performance.now();
    try {
      for (let i = 0; i < N; i++) {
        if (bad) throw bad; if (dead()) return null;
        vidFrame(g, sc, info, T, i / fps); const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) }); ve.encode(f, { keyFrame: i % 48 === 0 }); f.close();
        while (ve.encodeQueueSize > 6 && !bad) await new Promise((z) => setTimeout(z, 4));
        if (performance.now() - last > 40) { onPct(Math.round(100 * i / N)); await new Promise((z) => setTimeout(z, 0)); last = performance.now(); }
      }
      await ve.flush(); if (bad) throw bad;
    } finally { if (ve.state !== 'closed') ve.close(); }
    if (!desc || !out.length) throw new Error('empty video');
    return new File([mp4(out, desc, sc.W, sc.H, fps)], `breakline-${lbl.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ymd}.mp4`, { type: 'video/mp4' });
  }
  const vidSave = (f) => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3); };
  const vidPhone = () => matchMedia('(pointer: coarse)').matches && !!navigator.canShare;
  $('wyVid').onclick = async () => {
    if (VID.busy) return;
    if (VID.file) {                                            // the share sheet only opens from a fresh tap, so phones tap once more
      if (vidPhone() && navigator.canShare({ files: [VID.file] })) { try { await navigator.share({ files: [VID.file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
      vidSave(VID.file); return;
    }
    if (!window.VideoEncoder) { vidBtn(tx('Not on this browser')); $('wyTxt').textContent = tx("This browser can't make videos. Update it, or use Chrome, Edge or Safari."); return; }
    const tok = ++VID.tok; VID.busy = true; if (WHYP.play) { WHYP.play = false; clearTimeout(WHYP.t); button(); }
    $('wyVid').disabled = true; vidBtn(tx('Making video {n}%', { n: 0 }));
    try {
      const f = await vidMake((n) => vidBtn(tx('Making video {n}%', { n })), () => tok !== VID.tok); if (!f) return;
      VID.file = f; if (vidPhone() && navigator.canShare({ files: [f] })) vidBtn(`↗ ${tx('Share video')}`); else { vidSave(f); vidBtn(`✓ ${tx('Saved. Save again')}`); }
    } catch (e) { console.warn('why video', e); if (tok === VID.tok) vidBtn(tx("Couldn't make it. Try again")); } finally { VID.busy = false; $('wyVid').disabled = false; if (tok !== VID.tok) vidBtn(); }
  };
  const hold = (i) => { WHYP.play = false; show(i); };
  $('wyX').onclick = stop; $('wyPrev').onclick = () => hold(WHYP.i - 1); $('wyNext').onclick = () => hold(WHYP.i + 1);
  $('wyPlay').onclick = () => { if (WHYP.play) { WHYP.play = false; clearTimeout(WHYP.t); button(); return; } WHYP.play = true; show(WHYP.i === WHYP.steps.length - 1 ? 0 : WHYP.i + 1); };
  $('wyDots').onclick = (e) => { const k = e.target.dataset?.k; if (k != null) hold(+k); };
  // moving the chart redraws this layer for the new view; picking another chart, opening a readout or Escape ends it
  map.on('moveend', () => { if (!WHYP.on || !WHYP.cache) return; clearTimeout(WHYP.mv); WHYP.mv = setTimeout(() => { if (!WHYP.on) return; WHYP.cache = new Map(); const p = WHYP.play; WHYP.play = false; show(WHYP.i, true); if (p) { WHYP.play = true; button(); WHYP.t = setTimeout(() => show(WHYP.i + 1), 3000); } }, 250); });
  map.on('popupopen', stop);
  document.addEventListener('click', (e) => { if (WHYP.on && e.target.closest?.('#rail button, #tabs button, #dPrev, #dNext, #dLatest, #dPlay')) stop(); }, true);
  document.addEventListener('keydown', (e) => { if (!WHYP.on) return; if (e.key === 'Escape') stop(); else if (e.key === 'ArrowRight') hold(WHYP.i + 1); else if (e.key === 'ArrowLeft') hold(WHYP.i - 1); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && WHYP.on && WHYP.play) { WHYP.play = false; clearTimeout(WHYP.t); button(); } });
}
})();

// v166: set only when every line above ran; a startup error anywhere leaves it unset (checked by the usage log)
window.BL_READY = true;
