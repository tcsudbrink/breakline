// Captains' notes for Ask Breakline (v370). Short facts in our own words, pulled from public fishing podcasts, seminars and weekly
// offshore reports (Dec 2026). They are captains' experience, not measured data. No quotes, names or sources by design.
// r = region. pick() returns the few notes that fit a question: its place (named in the question, else the map center), its fish
// and its month. Deterministic, so the same question always gets the same notes (keeps the prompt cache stable).
export const BOX = { ne: [38.5, 45.5, -75, -64], ma: [32, 39.5, -78.5, -70], sef: [23.3, 28.6, -82.7, -76], gom: [18, 31, -98, -82.3], car: [10, 23, -75, -59],
  cam: [0, 17, -92, -77], mex: [15, 32.5, -118, -104], socal: [30.5, 35, -121, -116.5], haw: [18, 23, -161, -154], bra: [-32, 2, -52, -30],
  peru: [-45, -2, -82, -69], wafr: [10, 42, -36, -8], aus: [-47, -9, 110, 180], med: [30, 46, -6, 37], ak: [52, 72, -180, -129] };
const PLACE = { ne: /northeast|new england|cape cod|long island|montauk|block island|vineyard|nantucket|hudson|canyons? off (new york|jersey)|new jersey|manasquan|barnegat|shinnecock|gulf of maine|stellwagen|maine|rhode island/i,
  ma: /mid-?atlantic|outer banks|obx|hatteras|oregon inlet|carolina|charleston|ocean city|virginia|chincoteague|cape may|norfolk|wilmington|morehead/i,
  sef: /florida keys|the keys|islamorada|marathon|key west|miami|palm beach|stuart|jupiter|fort lauderdale|boynton|fort pierce|bahamas|bimini/i,
  gom: /gulf of mexico|the gulf|venice|louisiana|texas|galveston|orange beach|destin|panama city|mississippi/i, car: /puerto rico|caribbean|dominican|punta cana|virgin islands|st\.? thomas|grenada|aruba|bonaire|venezuela/i,
  cam: /costa rica|panama|guatemala|nicaragua|los sue|quepos|golfito|pi[nñ]as/i, mex: /mexico|cabo|baja|cortez|magdalena|mazatl|vallarta/i,
  socal: /southern california|san diego|socal|los angeles/i, haw: /hawaii|kona|oahu|maui/i, bra: /brazil|vit[oó]ria/i, peru: /peru|chile/i,
  wafr: /cape verde|azores|madeira|canary|morocco|portugal|senegal|west africa/i, aus: /australia|new zealand|cairns|great barrier/i, med: /mediterranean|spain|italy|greece/i, ak: /alaska/i };
const FISH = [['bluefin', /bluefin|giants?\b|school tuna/i], ['yellowfin', /yellowfin|\byft\b/i], ['bigeye', /big ?eye/i], ['tuna', /\btunas?\b/i], ['blackfin', /blackfin/i], ['albacore', /albacore|longfin/i],
  ['white marlin', /white marlin|\bwhites\b/i], ['blue marlin', /blue marlin|\bblues\b/i], ['black marlin', /black marlin/i], ['striped marlin', /striped marlin|stripers?\b/i], ['marlin', /marlin|billfish/i],
  ['sailfish', /sailfish|\bsails?\b/i], ['swordfish', /sword/i], ['mahi', /mahi|dolphin|dorado/i], ['wahoo', /wahoo/i], ['king mackerel', /king mackerel|kingfish|\bkings\b/i],
  ['shark', /shark|mako|thresher/i], ['snapper', /snapper|grouper|tilefish|bottom fish/i], ['amberjack', /amberjack/i]];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SEAS = [/winter/i, /winter/i, /spring|winter/i, /spring/i, /spring/i, /summer|spring/i, /summer/i, /summer/i, /fall|autumn|summer/i, /fall|autumn/i, /fall|autumn|winter/i, /winter|fall/i];
const monRe = ['January|Jan', 'February|Feb', 'March|Mar', 'April|Apr', 'May', 'June|Jun', 'July|Jul', 'August|Aug', 'September|Sept?', 'October|Oct', 'November|Nov', 'December|Dec'].map((m) => new RegExp(`\\b(${m})\\b`));   // case-sensitive: 'marlin' is not March
export function pick(question, ctx) {
  const q = String(question || ''), c = String(ctx || '');
  let r = Object.keys(PLACE).find((k) => PLACE[k].test(q));
  if (!r) { const m = /Map center (-?[\d.]+), (-?[\d.]+)/.exec(c); if (m) { const la = +m[1], lo = +m[2]; r = Object.keys(BOX).find((k) => { const b = BOX[k]; return la >= b[0] && la <= b[1] && lo >= b[2] && lo <= b[3]; }); } }
  if (!r) return [];
  let fish = FISH.filter(([, re]) => re.test(q)).map(([f]) => f);
  if (!fish.length) { const m = /Species selected: ([^.]+)\./.exec(c); if (m && m[1] !== 'none') fish = FISH.filter(([, re]) => re.test(m[1])).map(([f]) => f); }
  // a named marlin or tuna keeps out the generic word (a blue marlin question should not pull white marlin notes)
  if (fish.some((f) => / marlin/.test(f))) fish = fish.filter((f) => f !== 'marlin');
  if (fish.some((f) => /bluefin|yellowfin|bigeye|blackfin|albacore/.test(f))) fish = fish.filter((f) => f !== 'tuna');
  const mm = /(January|February|March|April|May|June|July|August|September|October|November|December)/.exec(q) || /(January|February|March|April|May|June|July|August|September|October|November|December)/.exec(c);
  const mi = mm ? MON.indexOf(mm[1].slice(0, 3).toLowerCase()) : -1;
  const fishRe = fish.map((f) => FISH.find(([g]) => g === f)[1]);
  const scored = [], moon = /\bmoon|lunar|solunar/i.test(q);
  NOTES.forEach((n, i) => {
    if (n.r !== r && n.r !== 'gen') return;
    const fh = fishRe.length ? fishRe.some((re) => re.test(n.t)) : false;
    if (fishRe.length && !fh && !(moon && /moon/i.test(n.t))) return;
    let s = (fh ? 3 : 0) + (n.r === r ? 1 : 0);
    if (mi >= 0) {   // named months decide it (this month or the one either side); otherwise the season words
      const ms = MON.map((m, j) => j).filter((j) => monRe[j].test(n.t)), near = (j) => Math.abs(((j - mi + 18) % 12) - 6) <= 1;
      if (ms.length) s += ms.some(near) ? 3 : -4; else if (SEAS[mi].test(n.t)) s += 1.5; else if (SEAS.some((re) => re.test(n.t))) s -= 4;
    }
    if (moon && /moon/i.test(n.t)) s += 4; else if (moon && n.r === 'gen') return;   // v377: a moon question gets the moon notes first
    if (n.r === 'gen' && !fh && !(moon && /moon/i.test(n.t))) return;
    if (s > 0) scored.push([s, i]);
  });
  return scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 10).map(([, i]) => NOTES[i].t);
}
export const NOTES = [
{
"r": "gen",
"t": "Moon, across many captains: no firm rule, and the water (temperature, color, bait, current) matters more than the moon; good captains log moon and tide on their good days and use the moon as a tiebreaker"
},
{
"r": "gen",
"t": "Tuna around the full moon (bluefin, yellowfin, bigeye): they often feed through the bright night and bite finicky by day, and the strong full-moon tides can shut the bite off; daytime surface action tends to come back toward the new moon"
},
{
"r": "gen",
"t": "Night tuna trolling or chunking (bigeye, bluefin, yellowfin) works best on bright, clear moon nights; on full-moon nights inshore, chunking can catch the fish that won't bite by day"
},
{
"r": "gen",
"t": "Night swordfish bites often come around moonset or with the moon overhead or underfoot (the solunar majors)"
},
{
"r": "car",
"t": "Caribbean blue marlin (Dominican Republic, Bahamas, Puerto Rico, St. Lucia, Curacao): fleets plan around the full moon, about 4 days either side, from October through the winter; some recent seasons favored the back half of the moon"
},
{
"r": "sef",
"t": "South Florida wahoo: the full moon matters July through September (about a week either side) and much less in winter"
},
{
"r": "sef",
"t": "South Florida bottom fish and the moon: mutton snapper spawn on the May to July full moons; cubera snapper bite on night wrecks around the August full moon; queen snapper deep drops are best on the September full moon"
},
{
"r": "ma",
"t": "Mid-Atlantic white marlin often show on the July and September moons; a mid-June moon lined up with an eddy can be excellent"
},
{
"r": "cam",
"t": "Costa Rica and Panama: Breakline keeps the captains' daily sailfish reports and learns which moon phases ran best there as the reports add up; no firm moon rule yet"
},
{
"r": "ne",
"t": "Late June satellite look at warm eddies approaching from the east (plus others already sitting at Welker and farther south) pointed to a northern-canyon year; the eddy farthest east held the best marlin and bigeye fishing"
},
{
"r": "ne",
"t": "Early July (Massachusetts-area tournament): bigeye marked at 350-400 ft on the front/east side of a small eddy pressed into Welker canyon, east of the break; the bigeye came up to bite late in the day (evening)"
},
{
"r": "ne",
"t": "Yellowfin crowd the lines inland of the offshore marlin water; whites and blues were found farther out toward deeper water with big sonar marks"
},
{
"r": "ne",
"t": "Northern canyon with roughly a 10 F break just inside the canyon, cold water pushed against hot, strong bottom structure, bait and birds present: excellent bigeye and white marlin fishing"
},
{
"r": "ne",
"t": "Bigeye over canyon structure: stacked marks on the bottom sounder (and predators like whales and squid) hint at where big fish hold; the best boats sit on one spot for long periods rather than roaming"
},
{
"r": "ne",
"t": "2025 summer: a huge eddy sat off Massachusetts/New England with little warm water between Cape Hatteras and there, giving excellent bigeye and white marlin fishing in early July (one boat released dozens of whites in a day)"
},
{
"r": "ne",
"t": "Birds such as petrels and shearwaters working over a hard change from green to blue water are a top sign of fish at the northern canyons"
},
{
"r": "ne",
"t": "Bigeye and big fish favor canyon corners (a southwest or east corner depending on side) at the sharpest drop and hard rocky bottom where squid live, not the canyon tip; each canyon has one rocky spot"
},
{
"r": "ne",
"t": "Bottom stays about 41-43 F year-round at 600-900 ft, so live bottom stays consistent while the surface changes"
},
{
"r": "ne",
"t": "Trawlers and lobster gear sit on the live bottom spots (north side of them), a hint for productive structure"
},
{
"r": "ne",
"t": "Surface water can differ by about 17 F between canyons (63 F Wilmington area vs 80 F Norfolk) in the same week"
},
{
"r": "ne",
"t": "Blue marlin are caught in water as cool as about 67 F in the north; the cold-water fish may be fewer but bigger"
},
{
"r": "ne",
"t": "Northern-canyon eddies: used to be 3-5 major eddies a summer, recently only 1-2 and staying east of the Hudson; eddies arrive in June (hitting the edge about June 20), and the marlin window is roughly June 25 to July 10 once an eddy settles for 7-10 days"
},
{
"r": "ne",
"t": "Blue marlin follow skipjack and small yellowfin into the settled eddy, stay roughly 2-3 weeks, then fizzle out; the July moon has been the most consistent for marlin"
},
{
"r": "ne",
"t": "Two big currents shape the Northeast: the Gulf Stream and the cold Labrador current; the fishing is where they mix and in eddies that spin counterclockwise and roll down the 100-fathom curve, where squid, upwelling and bottom structure concentrate food"
},
{
"r": "ne",
"t": "Food is generally on the cold side of a break (breaks of roughly 65 to 75 F); for blue and white marlin fish clean offshore water, for tuna and mixed fish work the blend"
},
{
"r": "ne",
"t": "Offshore squid absence for several years kept whites and blues off the bank and tuna inshore; tuna generally live in 30-40 fathoms and bluefin like about 35 fathoms from Stellwagen through New York"
},
{
"r": "ne",
"t": "Bluefin schools sit in the 1,000 fathom zone in summer as well as inshore"
},
{
"r": "ne",
"t": "Heavy sargassum and grass piles clog the water in warm eddy water; fog banks separate the cold side (calm, 2-3 ft seas in June) from the hot side (southwest wind, heavy seas)"
},
{
"r": "ne",
"t": "Night swordfish baits drift 200 ft down; nights often bring unknown bites"
},
{
"r": "ne",
"t": "Fall: boats ran from New Jersey out to the Hydrographer, Atlantis and similar canyons when eddies came in, where big eye and blue marlin on the teaser are possible; sight-fishing for whites off Nantucket in September in slick calm water just before a high-pressure system works as fish sit on the edge of cold and warm water; best day 12 whites"
},
{
"r": "ne",
"t": "Northern canyons: Gulf Stream water with big breaks, bait and birds gives giant bluefin and wahoo in successive passes; Atlantis-type canyon always has upwelling and something going on"
},
{
"r": "ne",
"t": "Giant tuna are plentiful and sneaky in the canyons, with slurping bites in 78 F water; big bigeye are marked on sonar"
},
{
"r": "ne",
"t": "Northeast mahi (3-15 lb typically) arrive each June in eddy water carrying sargassum from the Gulf Stream east of the coast; fish follow the water, not a southern migration"
},
{
"r": "ne",
"t": "Single-bait spreads are favored for big fish, while spreader bars catch lots of small fish"
},
{
"r": "ne",
"t": "Spring/early summer canyon method: start watching eddies in May; eddy surface can be as cool as 61-62 F and still hold fish, and a 57-to-64 F change on a satellite shot marks the edge (the eddy may be 73 F at depth)"
},
{
"r": "ne",
"t": "The best water is the blend (blue-green curtain) where squid and mackerel stack on the cold side; fish hold on the clean side of the curtain and then feed in; dirty green bay water or pure oceanic blue is not what to fish"
},
{
"r": "ne",
"t": "Work close to the 100-fathom curve, with 200 fathoms the outer limit; fishing out in 500 fathoms is okay but never great"
},
{
"r": "ne",
"t": "Aim to arrive after sunrise with fog burned off for sight fishing in spring eddies; the warm side usually brings strong wind"
},
{
"r": "ne",
"t": "Each spring trip catches 7-8 species (bluefin, elephants, bigeye, whites, mahi); scouts like mahi and small tuna come first as the eddy moves 20 miles closer onto new bottom features"
},
{
"r": "ne",
"t": "Eddy counts have fallen from 6-7 a summer to about 3 (only 1-2 in some years); mid-June to mid-July is the peak with enormous tuna schools in 200-300 fathoms"
},
{
"r": "ne",
"t": "An eddy arriving from the east can actually progress east, and fish move opposite to what a chart would predict"
},
{
"r": "ne",
"t": "West Atlantis canyon is called the single best spot, always with upwelling; one boat alone there caught a 240 lb bigeye in a tournament; in one-eddy years the fish sit at the front line of the eddy against the canyon wall"
},
{
"r": "ne",
"t": "Bigeye and bluefin at night in canyon corner, 77 F, nine bluefin and five bigeye caught around 350-400 ft marks in the dark within a small tight knot of fish"
},
{
"r": "ne",
"t": "Daytime and night bigeye marks are around 350 ft; bluefin giants sit deep in 75 F water over 40 F deep water"
},
{
"r": "ne",
"t": "Lack of offshore squid for the last 3 years changed canyon fishing; squid cycles on and off"
},
{
"r": "ne",
"t": "Swordfish biting at night with baits dropped 2,000 ft; bites tend to arrive at major/minor tide (moon overhead or underfoot)"
},
{
"r": "ne",
"t": "Fall (Sept-Oct): bluefin, yellowfin and giant blue marlin follow trawlers hauling back squid; trawlers working a southwest corner attract bluefin and brown sharks; eddy water in fall moves back out"
},
{
"r": "ne",
"t": "Near shore: bluefin in summer in 70-80 ft and 78 F water south of Block Island; bluefin and yellowfin inshore fishing best ever; giant bluefin within 3 miles of the inlet; schools of pogies and whales mark them"
},
{
"r": "ne",
"t": "A big bluefin bite came on a rough day with north wind and north current: fish surf down-sea and feed into the tide (rough seas with swell and wind against current)"
},
{
"r": "ne",
"t": "Mid-June to early August 2025: an algal bloom made the water ugly and silty, hurting inshore herring"
},
{
"r": "ne",
"t": "Bigeye depth range on northern canyon edges varies by year: 125-500 fathoms in general, mostly about 500 fathoms in one year, 125-200 fathoms in another, and tight on the bank at 100-110 fathoms in another when the warm water sat on the bank"
},
{
"r": "ne",
"t": "Fishing a cold-water change just inside warm water was productive for hours when the water set up moving from east to west; the cold side, a mile or two inside it, held birds and fish while warm water stayed dead"
},
{
"r": "ne",
"t": "Bigeye bite best in the first three and last three hours of light and deeper at midday; pilot whales and acres of skipjack are strong positive signs; yellowfin can bite best in the last two hours of darkness"
},
{
"r": "ne",
"t": "Fall (Sept-Oct) at the Hudson canyon brings crowds of 100 boats a night"
},
{
"r": "ne",
"t": "Squid and bait clouds on the sounder from 0-900 ft rise at dusk; set up there for the night tuna bite; best night chunking is close to the edge at 600-1,000 ft, anchored or stationary, on the front (uptide) end of the group"
},
{
"r": "ne",
"t": "Fish may arrive on the bank only at 3-4 a.m., having come in from 400-500 fathoms to feed on squid"
},
{
"r": "ne",
"t": "A spring surface temperature of 64 F with fog can sit over 70 F eddy water at depth; marks stay deep and fish rise only a few times a day to feed on squid"
},
{
"r": "ne",
"t": "Gulf Stream water at 78 F is poor for tuna; hard 3-degree edges also bring sharks, pilot whales and trash; commercial longliners want a soft half-degree to 1-degree break"
},
{
"r": "ne",
"t": "Canyon fishing peaks May through July and often collapses in the last week of July and August (after the big tri-state tournament and with the moon and storms)"
},
{
"r": "ne",
"t": "Bluefin 70-90 inch fish are offshore in June; inshore fishing within about 40 fathoms and 25-30 miles has grown strong"
},
{
"r": "ne",
"t": "A big July bigeye bite at West Atlantis lasted about two weeks (11 bigeye in one trip) and the boats that stayed found it"
},
{
"r": "ne",
"t": "Big tuna and bigeye fishing here shuts off in fall around 65 F water; one fall day drew boats to an east-elbow edge with 69 F warm water on the corners and trawlers working"
},
{
"r": "ne",
"t": "Canyon season now begins around early May instead of mid-June; bluefin are the spring anchor and yellowfin and bigeye are mixing in earlier each year"
},
{
"r": "ne",
"t": "Night swordfish run from mid-August to October when fish arrive on the bank in the evening; bait on 25-50 fathoms; squid and mackerel baits; fishing is bait-driven"
},
{
"r": "ne",
"t": "Daytime squid jigging over the bottom in canyon water gets live bait for the night; tuna switch from trolling to chunking at night in summer (July-Aug) on a sudden shift, often tied to the moon (one night zero, next night 35 fish)"
},
{
"r": "ne",
"t": "Bigeye over 90 lb are loosely herd-based while those over 200 lb are loners; bigeye caught at night tend to be hammers; they come off the deep scattering layer only 2-3 times a day"
},
{
"r": "ne",
"t": "Hudson-area night bigeye trolling bite ran about 8 p.m. to 1 a.m., tied to the moon"
},
{
"r": "ne",
"t": "Big schools of bigeye can leave a spot within a day after heavy catches (12 caught, then nothing the next two days)"
},
{
"r": "ne",
"t": "Large bluefin appear in the canyons May-July and, with seasonal timing, the New York area gets a push of 110-inch-plus fish in mid-July with 90-inch fish in August"
},
{
"r": "ne",
"t": "Few blue marlin showed in 2020 in the northern canyons, which seem to depend on which eddy brings Gulf Stream water"
},
{
"r": "ne",
"t": "Late May start in 68 F blue water: mostly bluefin with bigeye around dark; fish were found in 1,000 fathoms in early season by locating bait and a break; the area then pressed to the 100-fathom line from Ocean City up, and fish then sat on the 100-fathom line all summer with squid on it"
},
{
"r": "ne",
"t": "Inshore tuna chunking to the 30-35 fathom line (mid-August to late October in 2020) produced yellowfin and bluefin at about 40 miles out; Ocean City inshore chunk bite lasted into the first week of September"
},
{
"r": "ne",
"t": "Canyon rhythm: a pronounced bite at first light and last light; stay in place if water is right and no bite by noon; leave if no whales, bait, or birds after an hour or two"
},
{
"r": "ne",
"t": "Wide-tracker bars imitate rain-bait half beaks east of the bank"
},
{
"r": "ma",
"t": "Far offshore (about 1,100-1,200 fathoms) off the Mid-Atlantic: boat found a current rip and a roughly 1 F break, birds working over yellowfin, grass and dolphin; a day there gave a triple and 10 white marlin bites with 6 caught"
},
{
"r": "ma",
"t": "The warm-eddy location was found by plotting current rips and temperature on charts while everything else looked stagnant"
},
{
"r": "ma",
"t": "2025: Ocean City season started very slowly, then the north eddy produced; an early-season big eddy was expected to hold all the marlin"
},
{
"r": "ma",
"t": "A tiny 1.5 F change in an area with nothing else to fish on held huge white marlin numbers (15 of 25) right after a tournament; subtle breaks within bounds can be better than the obvious eddy"
},
{
"r": "ma",
"t": "On slow days, kites over a weed rip about 12-15 miles out in around 1,200 ft have paid off for tournament boats"
},
{
"r": "ma",
"t": "Late-season Gulf Stream now sits closer in and fewer eddies spin down south of Norfolk than in the past"
},
{
"r": "ma",
"t": "In Ocean City, white marlin fishing was best when cooler greener water sat next to a piece of blue water; more whites were in the larger greener, cooler water"
},
{
"r": "ma",
"t": "Ocean City 2024: little wind or an easterly wind later in the summer helped after a stretch of southwest winds"
},
{
"r": "ma",
"t": "Whites and blues often sit in different areas; one trip got 6 of 12 sailfish and few blues, while 80 miles west the next day was 5 of 10 whites"
},
{
"r": "ma",
"t": "Conditions at 60-100 miles offshore build and fall apart on a roughly tidal rhythm, with edges and faint grass lines or 0.75 F changes showing up while the bite is on"
},
{
"r": "ma",
"t": "Best days are when two minor and one major tide periods (or the reverse) fall in daylight"
},
{
"r": "ma",
"t": "Moon: no firm rule; some see the back half of the moon in July-September best in Ocean City, and marlin sometimes bite better on certain moon phases when tuna are slow, but conditions matter more than moon"
},
{
"r": "ma",
"t": "Circular eddy water means current and fish drift may move differently; hard to relocate fish the next day"
},
{
"r": "ma",
"t": "Sept: white marlin found on a small grass edge with only a quarter to three-quarter degree change, with birds working and no bait visible on sonar; the fish were stacked there"
},
{
"r": "ma",
"t": "Sept: inshore of the Baltimore canyon in 45-50 fathoms a fleet got 11 whites in a day; the next day a full-degree change nearby, close to a squid dragger, held lots of sailfish/whites"
},
{
"r": "ma",
"t": "Cooler, greener water next to a pocket of blue is productive for whites; on one edge the cold side with bait fished better than the warm side with no bait"
},
{
"r": "ma",
"t": "Late summer with a small grass line and small temperature changes, with birds wheeling, marked the spot to fish when boats spaced miles apart reported it"
},
{
"r": "ma",
"t": "Aug tournament: bigeye were taken in small notches on the northeast corner of the Wilmington canyon and the Washington canyon corner, in tight on the bottom, with bait and pilot whales around"
},
{
"r": "ma",
"t": "Aug: whites held in broad bland water without a clear grass edge, blue-green change or degree break; giant yellowfin and small bait were mixed in with them"
},
{
"r": "ma",
"t": "Canyon order from Ocean City: Baltimore, Wilmington, Spencer, Lindenkohl, Carteret; the Carteret is small but productive"
},
{
"r": "ma",
"t": "Bigeye are caught trolling in the middle of the day as well as at night; the largest daytime bigeye of the tournament was 305 lb"
},
{
"r": "ma",
"t": "Offshore whites often are in deep water (a thousand fathoms) in isolated pockets of nice water up the beach; SW wind held eddies up north in July"
},
{
"r": "ma",
"t": "After July 4, a pocket of whites gave 8 of 12-14 in one day; there was no bait at the first flurry yet fish were there"
},
{
"r": "ma",
"t": "Three eddies spun up in mid-July, with epic tuna fishing and decent marlin fishing up north while a persistent southwest wind kept the water from sliding south"
},
{
"r": "ma",
"t": "A Gulf Stream pocket moves opposite the stream's north-northeast flow; whites follow the nice piece of water"
},
{
"r": "ma",
"t": "Ocean City marlin are often found in blended green and funky water rather than pure blue water; the fish build up where subtle stable water comes down from the north"
},
{
"r": "ma",
"t": "Tournament day with no grass and no blue water: marlin bites all came from a small rip over school-size elephant tuna, found far offshore of the dump site between Wilmington and Baltimore; marlin were around tuna schools; moved to the leading edge of the fish batch next day"
},
{
"r": "ma",
"t": "Fish batches get pushed around by pressure; boaters aim for the leading edge of the group for cleaner bites"
},
{
"r": "ma",
"t": "Ocean City fall fishing used to be strong with the best boats landing 10-20 whites a day"
},
{
"r": "ma",
"t": "Running 115-120 miles northeast from Ocean City to blended blue water in mid-July found fish when others had nothing"
},
{
"r": "ma",
"t": "October: a band of 81 F blue water pushed in from the Gulf Stream from the Norfolk canyon up to the Wilmington gave tuna, wahoo and white marlin; fishing slowed once the moon passed and the water slowed"
},
{
"r": "ma",
"t": "Mid-Atlantic lobster-pot FADs hold mahi in fall; a canyon corner at the Washington always has tuna, sharks and whales"
},
{
"r": "ma",
"t": "Early-season (May-June) tuna schools out of Ocean City follow the boat for a long time and dredges slowed the commitment"
},
{
"r": "ma",
"t": "Late Sept 2023: fleet found fish on the northeast corner of the Wilmington after moving 20-30 miles; sailfish were also caught off Ocean City that fall"
},
{
"r": "ma",
"t": "A hurricane and an eddy that slid south in September helped bring yellowfin down toward New Jersey; northern boats had July white and blue marlin as well as 170 lb yellowfin"
},
{
"r": "ma",
"t": "Sailfish off Morehead City and the Carolinas around September produce 20 a day and continue into mid-December"
},
{
"r": "ma",
"t": "Mid-Atlantic whites sometimes sit near bait found just outside the Lindenkohl canyon, where the fleet can be 50-80 boats"
},
{
"r": "ma",
"t": "Spring in North and South Carolina: very consistent blue marlin fishing for a couple of years running, with 4-5 blues in a day not unusual; many white marlin slams in spring there foreshadowed a better white marlin year up north"
},
{
"r": "ma",
"t": "Late fall sailfish run down the Carolina coast: Oct-Dec double-digit days off Charleston and Hatteras, with wahoo mixed in; boats get 15-20 sail bites; sails also show in May with blue marlin"
},
{
"r": "ma",
"t": "Winter wahoo fishing is a fall-winter fishery; one Carolina operation finds its best wahoo in October"
},
{
"r": "ma",
"t": "Wahoo show as perfectly symmetrical marks on the bottom machine, unlike the offset look of marlin"
},
{
"r": "sef",
"t": "Sailfish, Feb, Delray area: after a month of warm southeast-wind weather, a change in weather and current set off a huge bite (about 70 bites in a day) while the day before gave only 7 bites in 6 hours"
},
{
"r": "sef",
"t": "Sailfish: good in still or green water just inshore of the edge, poor in hard-rolling royal blue water when it was ripping north; 17 of about 24 fish came from still water between about 10:30 and 2:30"
},
{
"r": "sef",
"t": "Sailfish like a thin, shallow, boiling layer of current where several colors mix together, with fish holding just under that layer; a deep layer of current is bad"
},
{
"r": "sef",
"t": "Hard north current in the Miami area gives poor sailfish bites, with only blackfin and mahi eating"
},
{
"r": "sef",
"t": "Sailfish: current direction matters; south current from the Lake Worth area made Delray the spot while light north current had been fine the day before, though the water was green"
},
{
"r": "sef",
"t": "Fishing around 180 ft near Delray wrecks, with blue marlin feeding at the surface in about 200 ft"
},
{
"r": "sef",
"t": "Sails in South Florida also found on the ledge off Stuart, with kingfish mixed in during good days; wind turning more north can shift the bite"
},
{
"r": "sef",
"t": "Winter season for sailfish is late January through February in South Florida"
},
{
"r": "sef",
"t": "Palm Beach sailfish in January: fish followed a big bait mass moving several miles north each day, from the beach out to about 70-80 ft and to 200 ft, in ugly water with fast current"
},
{
"r": "sef",
"t": "Sailfish guys position for the start of the outgoing tide, when bay water pushes nutrients onto the edge; tide timing is a factor in Florida and the Bahamas"
},
{
"r": "sef",
"t": "Current swing: bite shut off with a north current and came alive when the current swung out of the east (the Gulf), then faded when it swung back"
},
{
"r": "sef",
"t": "Summer sailfish off Southeast Florida: in 65-145 ft of water, usually 5-7 bites a day and a good chance of double digits, with bycatch of heavy blackfin and occasional wahoo; fish often group up in threes and fours during summer spawn"
},
{
"r": "sef",
"t": "Summer sails trolled at about 1.4-1.6 knots across 65-145 ft; fish are spread over a wide depth range, even 65 ft inshore"
},
{
"r": "sef",
"t": "Summer sails can be in the nastiest green water in 40-50 ft, over schools of baitfish; going deeper to 110 ft gave no bites"
},
{
"r": "sef",
"t": "Summer fish are less mobile and mill around a bottom area, so fish a known body of water rather than chasing every rip"
},
{
"r": "sef",
"t": "Ideal sailfish setup anytime of year: decent piece of water with a decent edge and scattered grass over known bottom; follow an edge found in 130 ft down to the 70 ft bite"
},
{
"r": "sef",
"t": "Historically, January sailfish bit a mile off the beach in about 30 ft of water on threadfins"
},
{
"r": "sef",
"t": "A sail on a live bait often freezes briefly; twitching the bait restarts the bite"
},
{
"r": "sef",
"t": "Fall (Oct-Nov) in Florida: ballyhoo showers bring big mahi, blackfin and sailfish, with sails coming out of mullet schools; one of the best periods now"
},
{
"r": "sef",
"t": "Mid-summer (July) sailfish off Fort Pierce/Port St. Lucie: calm slick days with fins and heads showing; fish can be picked up on a bottom bait when nothing shows on top; summer spawning aggregation"
},
{
"r": "sef",
"t": "South Florida blue marlin are more available on the reef in January and again in May-June"
},
{
"r": "sef",
"t": "Between Palm Beach and Miami the 90-180 ft shelf is wide in the north and gets tight and sharp south of Palm Beach; current runs south to north"
},
{
"r": "sef",
"t": "Sailfish ideal: northbound current pushing over about 100-120 ft of bottom from Miami to Palm Beach; but too much north current (around 4 knots at Palm Beach) makes fish rest tight inshore out of the current"
},
{
"r": "sef",
"t": "A hard-current body of water pushed in from offshore turned on a spectacular bite in Key Largo, with about 12 fish in the last hour; the fish had not come down the coast from Palm Beach"
},
{
"r": "sef",
"t": "Sailfish both sit in current and tuck inshore out of it (30-50 ft on the reef) depending on the day"
},
{
"r": "sef",
"t": "Blue water and plenty of current on wrecks can look perfect yet fish slowly when fish are not home; conditions alone are not a guarantee"
},
{
"r": "sef",
"t": "Blue-water eddies off the Gulf Stream can be traps with nothing in them"
},
{
"r": "sef",
"t": "Sailfish in Miami/Lauderdale: December and January used to be great; now the pushes come in March and April, with April the biggest and tournaments done by May; Stuart summer fishing has been the best on the Florida coast for the last 3-4 years in slick calm conditions"
},
{
"r": "sef",
"t": "Southern Bahamas in spring is similar to the DR and consistent"
},
{
"r": "sef",
"t": "South Florida sailfish seasons have been slower and later without early cold fronts; December used to give 8-10 a day; strong winters set up the water for white marlin up north"
},
{
"r": "sef",
"t": "Stuart-area summer sailfish are mostly resident fish living on abundant bait"
},
{
"r": "gom",
"t": "Great fishing in Texas in August"
},
{
"r": "gom",
"t": "Gulf (Louisiana) season: current shows first on the west side of the Mississippi (Green Canyon area), then the east side later; east side slows once water exceeds 85-86 F, while west side keeps fish to about 92 F"
},
{
"r": "gom",
"t": "In very hot Gulf water fish sit below the thermocline with no surface activity, yet blue marlin bites still come on sonar-marked fish"
},
{
"r": "gom",
"t": "Gulf shelf water stays about 72-73 F in winter; bigeye show up only in the cold season and are all big; daytime swordfish rigs work at oil rigs with good current"
},
{
"r": "gom",
"t": "Predators sit on the up-current side of the bait at rigs; fish bite equally whether trolled up or down current"
},
{
"r": "gom",
"t": "Sharks are a growing problem at Gulf rigs, even in deep water"
},
{
"r": "gom",
"t": "Fall (Oct-Nov) shelf rigs 60-80 miles out gave red-hot fishing, e.g. 13 blue/white marlin bites converted from 19 over 3.5 days; 140-150 miles out was slow with few marks"
},
{
"r": "gom",
"t": "Gulf fish pick up when surface water drops to 85 F or less; in Jul-Aug with 91-92 F water, fish sit deep and the thermocline is deep; 82 F is a good number"
},
{
"r": "gom",
"t": "Good southwest current paralleling the shelf edge turns the area on; the 100-fathom curve near the first big rig and a small ditch there held white marlin"
},
{
"r": "gom",
"t": "Blue marlin marks are usually 120-170 ft deep and white marlin 90-130 ft; looking higher in the water column on sonar found more fish"
},
{
"r": "gom",
"t": "Fish often swim straight from one rig to the next and are unresponsive when cruising steadily at a fast pace; fish between rigs that turn back toward a rig bite quickly when they return"
},
{
"r": "gom",
"t": "Sonar range: 1,000 ft works at rigs, about 1,400 ft in open water for blues; whites are harder to see beyond about 1,200 ft"
},
{
"r": "gom",
"t": "Blue marlin were sometimes one coming straight from 1,000 ft out to a bait after night bait catching near a weather buoy"
},
{
"r": "gom",
"t": "Gulf rigs hold blue marlin and swordfish all 12 months; winter water at 100+ miles out in 7,000 ft rarely falls below the mid 70s"
},
{
"r": "gom",
"t": "Fall (Oct): bigeye show up and a handful of 700-800 lb blue marlin are around; a La Nina December gave 24-26 blue marlin bites in six days plus lots of 150 lb yellowfin"
},
{
"r": "gom",
"t": "Gulf weather windows get shorter in fall, but leaving as a north wind lays down gives 2-3 slick days"
},
{
"r": "gom",
"t": "Close to the shelf (500-2,000 ft) green water held white marlin and sailfish from June 1 through October as long as clean green water and some current were present; fish also fed on the second sandbar in early fall"
},
{
"r": "gom",
"t": "Open-water fish are much more aggressive than fish at rigs; at rigs there is already lots of bait, so fish are less eager; sometimes bait caught at the rig and run 20-30 miles to quiet water works better"
},
{
"r": "gom",
"t": "Live-bait fishing in summer is hard until surface temperature drops to about 80 F; baits die by about 9 a.m. in hotter water"
},
{
"r": "gom",
"t": "Mississippi River outflow creates opposing currents with a couple of degrees difference, a very sharp rip, and the best fishing is on the outgoing tide change just before it stops"
},
{
"r": "gom",
"t": "Rig fishing: current direction decides which side of a canyon or rig is best (e.g., southeast current hitting one side), so patience on a known-good setup pays"
},
{
"r": "gom",
"t": "Bait boils on top and stays happy between the tide changes; around the major and minor periods everything goes quiet and fish show on sonar; bites cluster around the major/minor"
},
{
"r": "gom",
"t": "Marlin tagged and released at a rig often sit in the eddy on the down-current side of the structure"
},
{
"r": "gom",
"t": "Reading water: chlorophyll and temperature first, current inferred from wind and charts; watercolor often matters more than temperature"
},
{
"r": "gom",
"t": "Blue marlin large in the fall follow big tuna that arrive; the Mongo giant-blue window is often September"
},
{
"r": "car",
"t": "Dominican Republic blue marlin: fleet fishes the drop, about 20 boats at a tournament, only 3-4 boats left in October; October moon can be strong; the author pays attention to the moon: 4 days before to 4 days after the full moon is the traditional window"
},
{
"r": "car",
"t": "DR and Caribbean: fish found on the green side of a blue/green edge with a weed line, up to a mile into green water that was not very dirty; water coming from the west (Puerto Rico side) and east differed"
},
{
"r": "car",
"t": "Off the north DR coast there is lots of untouched FAD and current water; Off-moon days have less pressure and allow good fishing on FADs"
},
{
"r": "car",
"t": "Dominican Republic reef Fish: big blue marlin come to spawn on part of the reef and swim offshore after release"
},
{
"r": "car",
"t": "Dominican Republic: Oct-Dec moon is very consistent; fish FADs in strings and move to fresh strings after a couple days; fish are called in by each catch, so pressure builds; the bait on a FAD matters most, pass empty FADs"
},
{
"r": "car",
"t": "DR in spring (April-June) was fished on bottom structure with rocks before FADs; Mona Island region and Cap Cana also fish well; BVI best Aug-Sep"
},
{
"r": "car",
"t": "Live-bait marlin fishing: when marked bait rises to 30-40 ft from 90 ft the marlin strike the bait ball"
},
{
"r": "mex",
"t": "Isla Mujeres: unexplored options for blue marlin include a weather buoy ~125 miles south in 15,000 ft, and the San Antonio Bank (Cuban side) 85-100 miles away with wahoo and flyers where current eddies out; grass lines and temperature changes are present there"
},
{
"r": "mex",
"t": "Isla Mujeres sailfish fishing used to start in April-June; whites in a mixed bag (5-8 whites a day) happen at a nearby bank"
},
{
"r": "cam",
"t": "Panama (Zane Grey Reef area): sails in the 14-a-day range, some around 100 lb; black marlin on live bait right at first light about 8 miles out; reef really turns on in Dec-Jan when bait schools form, starting around October"
},
{
"r": "cam",
"t": "Panama: the marlin season ends when the water flips from about 85 F to around 60 F overnight (upwelling); after that snapper and swordfish show on the surface"
},
{
"r": "cam",
"t": "Golfito, Costa Rica: sailfish bites daily with the odd blue marlin"
},
{
"r": "cam",
"t": "Los Sueños January: sails (16 by noon) and blues with huge numbers of mahi; best bite came from a 15-mile move toward fish seen the day before; sails and fish stack up where structure comes from 1000-2000 ft up to about 100 ft"
},
{
"r": "cam",
"t": "Blue marlin and fish like to be up-current of the bait or structure, sometimes half to a mile up current; troll up current of the spot, and cut across in front of blue marlin which face into the current"
},
{
"r": "cam",
"t": "Sail 23 in a day by fishing a pocket where structure funnels together"
},
{
"r": "cam",
"t": "El Salvador and Guatemala are best Oct-Dec, before Costa Rica gets going in January; shelf is only 35 miles out; a bluer water mass was chased first two days of a tournament, but mahi swarms for about 2.5 days made baits unfishable"
},
{
"r": "cam",
"t": "El Salvador tournament days: 9 sails day 1, 1-2 on day 2, 20 on the last day; a few blue marlin (5-6) tournament-wide"
},
{
"r": "cam",
"t": "Guatemala is very consistent for sailfish and was better than Costa Rica for sail numbers in recent years; Valentine's Day period is best in Costa Rica waters per the speaker"
},
{
"r": "haw",
"t": "Hawaii (Kona) summer: May through August live-bait and lure blue marlin fishing with small bonito and aku as bait"
},
{
"r": "bra",
"t": "Blue marlin, small white marlin and sailfish work a long offshore bank (about 45 miles long) whose top rises to roughly 45 ft and drops to 3000 ft; the effective zone is 150-600 ft, since shallower water fills the sonar with wahoo, tuna and mahi clutter"
},
{
"r": "bra",
"t": "On that bank the current runs steadily north to south; the boat works one side (the north side) of the bank"
},
{
"r": "bra",
"t": "Sonar over the bank shows a clear thermocline and lots of bait riding the current, which draws billfish in to feed briefly"
},
{
"r": "bra",
"t": "Fish can sit stacked at one spot (about 23 miles out) for two weeks; the season runs about six months from early Oct to late March, with roughly 90% of days fishable"
},
{
"r": "bra",
"t": "Peak on the bank is late November, from 2-3 days before to 2-3 days after the full moon"
},
{
"r": "bra",
"t": "Rio/Cabo Frio area: season Oct to end of Dec; cold bottom water upwells near Cabo Frio, giving an obvious water change within about 10 miles of shore and morning fog where cold water meets warm air"
},
{
"r": "bra",
"t": "Rio area: in summer the blue water comes in as close as 1 mile from the beach, but blue water alone does not mean fish are there"
},
{
"r": "bra",
"t": "Rio: sailfish are found shallow, while marlin need a longer run to deeper water because the current sits far offshore"
},
{
"r": "bra",
"t": "Brazil: swordfish can be caught in daytime on the bottom at about 600-800 ft"
},
{
"r": "wafr",
"t": "White marlin off Morocco: best Aug 15 to Sep 15 with 10+ fish a day typical, peak around the moon; one season gave 357 releases in 45 fishing days"
},
{
"r": "wafr",
"t": "Fish appear to move south with the current: Azores and the banks in July, Portugal late July/early Aug, Morocco Aug-Sep; they stay until cold water arrives, then leave"
},
{
"r": "wafr",
"t": "Morocco bottom is flat with no structure; fishing is all about current and bait, mostly in about 390-490 ft, sometimes as shallow as ~295 ft where good water pushes in"
},
{
"r": "wafr",
"t": "Morocco: look for deep, clear purple-tinged blue water, 70-72 F (21-22 C) and a strong moon; blue water means bait and fish"
},
{
"r": "wafr",
"t": "Whites there key on mackerel-type bait over small sardines; scouting for the mackerel is the main job"
},
{
"r": "wafr",
"t": "Morocco bite window is short and tied to tide; fish often come up in bursts of many at once for a few minutes then vanish"
},
{
"r": "wafr",
"t": "Nutrient-rich water spills out of the Strait of Gibraltar 100-150 miles north of the fishing"
},
{
"r": "wafr",
"t": "Morocco calendar: bluefin mid-May to mid-June, blue marlin June-July, white marlin Aug-Sep; no yellowfin, lots of mahi"
},
{
"r": "wafr",
"t": "Slow summers (green water, poor conditions) in the Mid-Atlantic are not caused by fish moving to Morocco; fish show where right bottom and bait meet blue water"
},
{
"r": "wafr",
"t": "Mid-Atlantic whites: Cape Hatteras to Massachusetts, far offshore in eddies spun off the Gulf Stream; they do not like to feed in heavy current; best near 400-600 ft when squid and mackerel are on the bottom, otherwise search deep"
},
{
"r": "wafr",
"t": "Cold fronts push warm water out of the Gulf Stream and make the early season slow (1-3 fish a day), improving through summer"
},
{
"r": "wafr",
"t": "Algarve coast of Portugal, around September: white marlin fed only about 4 miles off the beach, with 10-20 fish per boat found by chance while trolling for mahi; big blues also caught there; one outing met cold 17 C (about 63 F) water and was poor"
},
{
"r": "wafr",
"t": "Azores: bluefin and bigeye tuna are present all the time, and the area has dense bait, birds and tuna"
},
{
"r": "wafr",
"t": "A small-island October blue marlin event: fleet runs about 3 miles to the reef, trolls out to about 12 miles, circles 10-12 times and returns; hookups came in anywhere from 120 ft to 600 ft"
},
{
"r": "wafr",
"t": "Madeira fishing window for a private boat ran from about June 10 to late August"
},
{
"r": "wafr",
"t": "Cold, green current pushed in once and shut off a whole marlin season at one island destination"
},
{
"r": "wafr",
"t": "Azores: lots of life every day: whales, dolphins, birds, squid, bluefin, bigeye, and big blue marlin, in low 70s F water (21-23 C); find whales and the tuna are with them"
},
{
"r": "wafr",
"t": "Cape Verde: blue marlin can be caught as early as February 2 miles off the harbor when the current is pushing in; the season usually starts in March as warmer water arrives and runs through July with August-September possibly strong; calmer weather from July"
},
{
"r": "wafr",
"t": "Cape Verde: big fish arrive in waves; locals report big yellowfin and bigeye in August-September; a July 964-lb blue was caught on a northwest bank about 16 miles off an island after scouting big bait schools elsewhere with no bites"
},
{
"r": "wafr",
"t": "Cape Verde: current pushing from the west and warm water in March seem to drive the fish"
},
{
"r": "aus",
"t": "Wanganella Banks (far offshore of New Zealand, about 390 nm run): a seamount 18 nautical miles long, top at about 300 ft, steep on the west side and tapered on the east; striped marlin in big numbers over bait with birds, sonar needed to see bait"
},
{
"r": "aus",
"t": "Wanganella striped marlin are caught in about 21.5 C (about 70 F) water; blue marlin are rare there, and when one species dominates the others are scarce"
},
{
"r": "aus",
"t": "Wanganella prime months April and May with only a couple of weather windows each month; yellowfin show up in November"
},
{
"r": "aus",
"t": "Bay of Islands NZ is central for big swordfish, striped marlin, some blue marlin and bluefin; February is the ideal month"
},
{
"r": "med",
"t": "Mediterranean spearfish trolling off southern Europe runs roughly April through July (some caught every month); fish are taken on small ballyhoo or sardines pitched, plus tiny lures; swordfish were seen free-jumping at the surface there"
},
{
"r": "med",
"t": "Bluefin tuna and Mediterranean spearfish share the same grounds; bluefin season there is mid-May to mid-June"
},
{
"r": "gen",
"t": "Hatteras: May-June brings marlin, tuna and mahi, which extends the season for Oregon Inlet boats"
},
{
"r": "gen",
"t": "Oman is described as strong for black marlin, yellowfin, GT and sailfish"
},
{
"r": "gen",
"t": "Dominican Republic and Bahamas spring season has expanded; the spring and fall DR bite is tracked by moon"
},
{
"r": "gen",
"t": "A first-time light-tackle trip to a mid-Atlantic island group found big bluefin foaming with 150-200 lb bigeye mixed in"
},
{
"r": "ne",
"t": "Bluefin (giants plus mixed sizes) arrive off NJ in mid Oct when huge schools of adult bunker sit just off the beaches; striper run arriving at the same time; drone spotters see tuna working the bunker. Dirty water plus bunker is the setup for poppers, stickbaits and big soft plastics"
},
{
"r": "ne",
"t": "Early Nov loop off Manasquan for giant bluefin worked the prior year, with sizes from about 40 to 100 inches mixed together"
},
{
"r": "ne",
"t": "Mid Oct: first fall bluefin released in the lanes off Barnegat and Shinnecock-area; every Long Island inlet showing bass, bunker and bluefin interaction; bluefin follow bait, so find bunker and find tuna"
},
{
"r": "ne",
"t": "Mid Oct NJ headboats found mahi, tilefish and night swordfish while tuna were absent"
},
{
"r": "ne",
"t": "Late Sep: bluefin seen near boats fishing bunker for stripers off Fire Island; if bait is on the south-facing Long Island beaches, giant bluefin odds are good"
},
{
"r": "ne",
"t": "Late Sep: the Hudson area had mahi only in 71-72 F water after a nor'easter; boats worked the east elbow, 100 square and southwest corner"
},
{
"r": "ne",
"t": "Late Sep: Ocean City fleet found 68 F green blended water near the Washington; daytime swordfish bites were few right after the blow"
},
{
"r": "ne",
"t": "Right after a big blow the fishing needs a day or two to unwind and fish need time to settle; coverage after storms is thin"
},
{
"r": "ne",
"t": "Late Sep: sea bass up to 4-5 lb on 10-20 fathom bottom off NJ was the easy nearshore option"
},
{
"r": "ne",
"t": "A nor'easter in mid Sep with an 8 F water-temperature drop killed a yellowfin bite before; one earlier storm dropped water to about 62 F and the tuna shut off"
},
{
"r": "ne",
"t": "Early Oct: little schooly bluefin bite at the oil rack before the nor'easter; afterwards nothing; expected bluefin to turn on from south of Fire Island down the lanes to Barnegat Ridge within two to three weeks once weather allowed"
},
{
"r": "ne",
"t": "Early Oct: NJ mid-shore yellowfin were fed live peanut bunker on structure in prior years (live chumming), usually starting in September"
},
{
"r": "ne",
"t": "Mid Sep: yellowfin hand-fed scoops of peanut bunker at the boat on mid-Atlantic structure; chunking beginning"
},
{
"r": "ne",
"t": "Mid Sep: windmill area off NJ full of false albacore, some small bluefin on jigs and peanut bunker; mahi in the Mud Hole"
},
{
"r": "ne",
"t": "Late Sep: a boat with fresh or live peanut bunker in buckets got double-digit bluefin on a three-mile drift over a wreck while 75 other boats had nothing; schools migrate through in pulses"
},
{
"r": "ne",
"t": "Late Sep: nothing at the Coimbra, Virginia, Maine and Creek grounds; giants hooked daily on live blues or bunker right along the beach, in 15 ft of water, mostly between Shinnecock and Montauk"
},
{
"r": "ne",
"t": "Mid Sep: giants off Long Island and wreck bluefin close to shore; Long Island had the best fall of the region; Cape Cod was frustrating for rec bluefin"
},
{
"r": "ne",
"t": "Late Sep: striper-heavy bays make it hard to keep bunker/macaroni alive; a 700 lb bluefin was taken by bringing bluefish out into the bay as bait"
},
{
"r": "ne",
"t": "Early Sep: squid draggers expected to set up on the shelf and yellowfin find them; fish usually migrate through the Mud Hole side, Bacardi Tower and into the Hudson in late Sep"
},
{
"r": "ne",
"t": "Early Sep: small schooly bluefin mixed in with big false albacore on the CIA ground; albie and bluefin schools move inshore to feed on estuary bait; 1 in 2 of 10 boats at CIA/Habs got a tuna"
},
{
"r": "ne",
"t": "Early Sep: yellowfin jig bite on a spot southeast of the fleet; jigging failed on a day with fast drift and rough sea"
},
{
"r": "ne",
"t": "Early Sep: windmills had lots of false albacore, Spanish mackerel and bonito; mahi at lobster/sea-bass pots; mahi more on the eastern end"
},
{
"r": "ne",
"t": "Late Aug-early Sep: bluefin in 80 ft of water off Fire Island, Moriches and Shinnecock; Habs and CIA were the only productive midshore spots; boats got 1 per outing"
},
{
"r": "ne",
"t": "Early Sep (after full moon): bluefin 47-55 inches bit for a roughly two-hour window then shut off, 11 for 13 on jigs on the south shore of Long Island; many windows short; mix of 30-40 inch tuna moved inshore"
},
{
"r": "ne",
"t": "Early Sep: weed lines or tuna chick (bird) clues needed to find fish at CIA in 4 ft seas with short period; slow-working jig half crank or two off bottom, and fish wanted presentation changes"
},
{
"r": "ne",
"t": "Early Sep: full moon night chunking inshore gets the bite since fish feed at night under moonlight and bite less by day"
},
{
"r": "ne",
"t": "Early Sep: south of Montauk midshore bluefin liking very slow jigs and bait on the bottom in mud"
},
{
"r": "ne",
"t": "Early Sep: bluefin and yellowfin mixed at the Cornfield overs and unders; yellowfin pop-ups near whales and porpoises when trolling or popping; Tom's Canyon and the Dip gave yellowfin"
},
{
"r": "ne",
"t": "Late Aug: bluefin small and mixed with albies 10 miles offshore; mahi on floating structure 20-30 miles off NJ, 10-12 lb fish; mahi quit when no hooked fish left in the water; squid strips on circle hooks got finicky mahi"
},
{
"r": "ne",
"t": "Late Aug: jig bite 120-150 g glass and pink-glow colors, bouncing bottom with a chunk imitation; after a funk possibly tied to the moon"
},
{
"r": "ne",
"t": "Late Aug: the CIA and Habs area was the only consistent midshore bluefin spot; bluefin pushed out of the 20 fathom line"
},
{
"r": "ne",
"t": "Late Aug: yellowfin shifted from Coimbra bite to the Bacardi area; mostly jig and bait"
},
{
"r": "ne",
"t": "Mid Aug: yellowfin in 800 ft of water, then a wolf pack of nine bigeye hits in 1100 ft under circling tuna chicks at 8 a.m., 61-65 inch fish"
},
{
"r": "ne",
"t": "Mid Aug: midshore yellowfin 60-100 lb at the Coimbra on jigs, poppers and live squid; yellowfin mixing with bluefin after the new moon; small mahi reaching lobster pots"
},
{
"r": "ne",
"t": "Mid Aug: south of Montauk, temperature breaks plus tuna chicks and slicks gave yellowfin and bluefin that ate live squid; seven-ounce pink-tail soft plastic worked"
},
{
"r": "ne",
"t": "Mid Aug: southern bluefin bite on the lumps off Maryland/NJ (Massey's, Ham Bone) died in a few days; only three bigeye in a 350-boat tournament; one or two bluefin per day at Cigar/Lamp Keys"
},
{
"r": "ne",
"t": "Mid Aug: elephant bluefin and some yellowfin settled inshore in 30 fathoms on squid; 4-6 hour trips, 3-4 elephants per boat, ~100 boat fleet; jig or drop live squid to the bottom"
},
{
"r": "ne",
"t": "Mid Aug: south of Montauk/Long Island inshore bluefin 47-56 inches on jigs glued to the bottom; heavy 7-10 oz soft plastic heads help hold bottom in drift"
},
{
"r": "ne",
"t": "Mid Aug: Atlantic sailfish seen about 200 yards off a Nantucket Sound beach feeding on bonito baitfish; one seen in the shallows near 73-74 F water"
},
{
"r": "ne",
"t": "Early Aug: midshore bluefin all along the 20-30 fathom line; fish feeding through the moonlit night made daytime bites finicky; jig, UVT, popper when on top; yellowfin midshore nonexistent"
},
{
"r": "ne",
"t": "Early Aug: tough conditions when weather allows everyone out; move a few miles off the crowd and look for tuna chicks and slicks; bluefin everywhere along 20-30 fathoms"
},
{
"r": "ne",
"t": "Early Aug: the dump had 26-inch bluefin on poppers at the southeast corner in the morning, small rats on the troll at northeast corner, white marlin in rough seas"
},
{
"r": "ne",
"t": "Early Aug: the full moon makes tides aggressive and giants harder to catch; later in day bigger fish replace smaller ones on the bank"
},
{
"r": "ne",
"t": "Late Jul: school bluefin spread along the 20-fathom curve for about 280 miles from Maryland/Virginia border to Montauk, around every hump (Jack Spot off Ocean City, Sea Isle Ridge, Barnegat Ridge, Toms Lump, Seaside Lump, Klondike, Augie's Lump, Lindy rack); small mahi arriving at 25 fathoms"
},
{
"r": "ne",
"t": "Late Jul: boats stuck inside 20 fathoms because a stalled front hovered over the shelf edge for a week; rough canyon seas; jig-and-pop bluefin bite was best off central Jersey and Long Island"
},
{
"r": "ne",
"t": "Late Jul: bait shifted mostly to sand eels with some squid; surface feeds turning into jig bite; Coimbra gave a few yellowfin on poppers in 65-68 F water"
},
{
"r": "ne",
"t": "Late Jul: best bluefin bite near the tide change; 25-58 inch fish on jigs and soft plastics on chicks-and-slick; hoped for next moon to bring yellowfin"
},
{
"r": "ne",
"t": "Late Jul: cobia as bycatch jigging for bluefin in South Jersey; 30-40 lb cobia very good"
},
{
"r": "ne",
"t": "Mid-late Jul: small bluefin 30-60 inch everywhere from Barnegat Ridge to Coimbra; recreational bluefin migrating south of Block Island and Montauk; yellowfin near Bacardi vanished with a chlorophyll break"
},
{
"r": "ne",
"t": "Mid Jul: bluefin bite is bait-driven (sand eels, half beaks, squid) from Virginia up to Habs Ledge; shifted from jig-and-pop to live bait; good fish near whales and dolphins; scattered fish call for staying mobile and working slicks"
},
{
"r": "ne",
"t": "Mid Jul: bluefin under 47 inches near Montauk fed on surface sand eels; spreader bars and green machines worked when nothing showed on top; clean water and solid temperature breaks"
},
{
"r": "ne",
"t": "Mid Jul: Cox's Ledge to Tuna Ridge held giants with possible rec fish; bait building"
},
{
"r": "ne",
"t": "Mid Jul: 50-70 inch bluefin in the NJ lanes a traditional pop-up spot; one or two caught"
},
{
"r": "ne",
"t": "Early Jul: bluefin moved fast through NJ midshore, then concentrated off Long Island between the Virginia and the Coimbra; small paddle tails and pink/blue jigs after feeds died; live squid lining nearly guaranteed with bait around"
},
{
"r": "ne",
"t": "Early Jul: Montauk bluefin bite technical, there one day and gone the next; downsizing to small paddle tails and sirens; smaller bluefin on fly in surface sand eel feeds; bigeye on a trolled glow-tip lure mid-morning"
},
{
"r": "ne",
"t": "Early Jul: Red drum 40-50 lb in big schools off Sea Isle ridge heading north; Baltimore canyon yellowfin, Wilmington dried up, Toms most productive; Cape May banner yellowfin year with first white marlin early July"
},
{
"r": "ne",
"t": "Early Jul: bluefin showed up off central NJ and travel along the 20-25 fathom lines north, Cornfield and beyond; they pick a depth where sand eels leave the mud"
},
{
"r": "ne",
"t": "Early Jul: bluefin 46-53 inch on squid at midshore ground, poppers and paddle tails; early-season bite is high in the water and scattered; green early-season water usually does not hold fish"
},
{
"r": "ne",
"t": "Early Jul: boats using underwater lights to attract squid and staying overnight on bluefin ground; chunk before first light off Cape May yields yellowfin and bluefin just as the horizon brightens"
},
{
"r": "ne",
"t": "Late Jun: bluefin chased up the 25-fathom line from the Hot Dog/12 mile area to the Cigar and Lobster Claw, moving 15-20 miles overnight; nothing north of that yet; cold green and an algae bloom off NJ kept fish away; bluefin stayed shallower than last year"
},
{
"r": "ne",
"t": "Late Jun: nearest bluefin bite was 100 miles out from Barnegat and Long Island; dirty water 40 miles east of Montauk with birds on sand eel feeds"
},
{
"r": "ne",
"t": "Late Jun-early Jul: yellowfin from Wilmington to Poor Man's roamed aimlessly with no feature until they moved to the 100 fathom line; wide-ranging fish; best day shifted between spots"
},
{
"r": "ne",
"t": "Mid Oct 2025: NJ yellowfin chunk bite with butterfish chunks, fish schooled up below the boat, jigs also work; full boat limits; stays hot while water is upper 60s F and may leave below 65 F"
},
{
"r": "ne",
"t": "Oct 2025: 95% of tuna taken at midshore grounds from the Triple Wrecks hills up through Bacardi, Tower and Coimbra with no temperature break, just heavy bait; live or fresh dead peanut bunker critical; Coimbra dried up in week 15-16; CIA grounds good with live bait drift; bluefin 40-120 ft off Rockaway and south of Shinnecock"
},
{
"r": "ne",
"t": "Oct 2025: Hudson draggers set up on the east wall of the canyon and daytime yellowfin chunking started; lanes bluefin focus Rockaway east"
},
{
"r": "ne",
"t": "Oct 2025: fall bluefin in the NJ lanes arrive; Cape and Long Island 2025 mid-shore headboats caught little by late Oct as cool water arrived; boats releasing bluefin in lanes into mid-Dec"
},
{
"r": "ne",
"t": "2025: season recap: yellowfin chunk bite off NJ in Sep-Oct (limits), draggers south of Montauk/Shinnecock following squid; wintertime Mid-Atlantic bluefin extends to Dec-Jan off Maryland"
},
{
"r": "ne",
"t": "2025: bluefin showed early July with an explosive widespread bite; bluefin offshore bite switched off then inshore bluefin followed 6-36 hours later; fish moved along 60-70 fathoms"
},
{
"r": "ne",
"t": "Late Sep 2025: south-of-Long-Island midshore yellowfin 50-70 lb gorging on peanut bunker, squid and butterfish; yellowfin pulled from behind squid draggers daily; find the dragger with the smallest crowd; draggers between Coimbra-Bacardi-Tower-Triples"
},
{
"r": "ne",
"t": "Late Sep 2025: a storm that drops water about 8 F can flush yellowfin; check where good water went afterward; post-storm first trips risky"
},
{
"r": "ne",
"t": "Mid-Sep 2025: NJ midshore yellowfin 5-6 per drift on jigs, then chunk bite with butterfish flats and hand-feeding near the Texas Tower; crowds of 150 boats killed the bite while 15 boats got double digits next day"
},
{
"r": "ne",
"t": "Mid-Sep 2025: inside the dump near 400 ft and 69.5 F, trolling spread caught yellowfin quickly with no other boats; a container ship anchored there possibly acted like a fish attractor"
},
{
"r": "ne",
"t": "Mid-Sep 2025: south of Long Island inshore yellowfin 50-60 lb, nine bluefin around 50 inches released"
},
{
"r": "ne",
"t": "Sep 2025: Hudson 100 square had a bigeye bite and chunk yellowfin at night; bluefin 85 inch on bluefish in the shipping lane donut hole in September; South of Montauk dragger bite on giants and school bluefin"
},
{
"r": "ne",
"t": "Sep 2025: bluefin one fish every other day on weather buoy/Rockaway Reef grounds, improving into Oct-Dec in the lanes"
},
{
"r": "ne",
"t": "Sep 2025: mahi blanketing south of Montauk, Habs, the Ranger; squid draggers expected to bring tuna; yellowfin behind draggers two of last three Septembers"
},
{
"r": "ne",
"t": "Sep 2025: Long Island inshore yellowfin 40-50 miles out on chunk, some popping; inshore giants 10-15 miles out on live bait"
},
{
"r": "ne",
"t": "Late Aug 2025: giant bluefin 12 miles off Shinnecock; 60-100 inch fish near the shipping lane; bluefin bite slows after a storm; a rare double-new-moon month possibly changing things"
},
{
"r": "ne",
"t": "Mid Aug 2025: yellowfin 30-40 miles out of Montauk with giants mixed in on trolling, jigs, poppers; chunk bite starting with sardine and butterfish flats selling out; mahi 15 miles out on pots/floaters"
},
{
"r": "ne",
"t": "Mid Aug 2025: Triple Rex yellowfin trolling with whales and dolphin pods around, 200 ft; white marlin on a chatter lure; yellowfin on the 40 fathom line off Shark River"
},
{
"r": "ne",
"t": "Mid Aug 2025: Wayne's World (inside Norfolk) best yellowfin spot south of the Hudson for a month; 20-30 fathoms food court tuna move between the Hot Dog, Ham Bone, Pork Chop, Teacup on birds and whales; Cigar bluefin; Triple wrecks and east of Bacardi yellowfin early week"
},
{
"r": "ne",
"t": "Mid Aug 2025: south of Shinnecock 12 miles scattered giants and 47-72 inch bluefin; south of Block and windmills rec bluefin; white marlin south of Martha's Vineyard/Nantucket; white marlin attack on baitfish near the windmills"
},
{
"r": "ne",
"t": "Mid Oct: Hudson dead zone for weeks, one or two day boats of 20-30 with fish; the elephant tuna were far to the east on a big bubble of mid-60s F water about 115 miles wide east of Corsair to Oceanographer"
},
{
"r": "ne",
"t": "Mid Oct: bigeye caught by boats from several states in the Dip and Tails area east of the Hudson on the old eddy; eddy moving south-southwest off the bank"
},
{
"r": "ne",
"t": "Early Oct: Gulf Stream chlorophyll shows a finger pushing north; old eddy elongating and being absorbed by the Stream; a 65-mile edge could move up onto the bank in a week"
},
{
"r": "ne",
"t": "Early Oct: yellowfin and bigeye still biting at the eastern canyons after a storm; daytime swordfish steady with 7-9 bites per boat; Hudson expected to fire in October since fish pile in each fall"
},
{
"r": "ne",
"t": "Early Oct: yellowfin pods were 30-inch rats at some spots; big mix at the edge, fish roamed spot to spot and ignored epoxy jigs; only bait on the bottom caught finicky tuna"
},
{
"r": "ne",
"t": "Early Oct: nighttime swordfish bite on the moon set around 10:30 p.m. gave two swords quickly"
},
{
"r": "ne",
"t": "Late Sep: Veach/Hydro area break held 72 F confirmed; shortly after Sep 30 boats headed to Veach and a break near the Shop canyon"
},
{
"r": "ne",
"t": "Late Sep: Hudson Canyon the worst September in decades; one boat in 30 had a decent trip; Atlantis, West Atlantis, Tails and Dip one in ten boats; one boat on a good day then 50 boats with nothing"
},
{
"r": "ne",
"t": "Late Sep: the eddy had been parked within about 70 miles since May; the backside held the best fishing; hope that a storm would shove it 75-100 miles west to feed Wilmington, Hudson and Tails"
},
{
"r": "ne",
"t": "Late Sep: yellowfin on robbers/jigs; canyon swordfish improving each week of fall; blue marlin and white marlin pushed south to Virginia/Norfolk area"
},
{
"r": "ne",
"t": "Mid Sep: yellowfin 30-37 inch on jigs near Coimbra; big hauls at Hydro and Welker with 60-90 lb yellowfin, bigeye 100-200 lb and swordfish; eddy going elliptical about 100x50 miles and backfilling toward Welker"
},
{
"r": "ne",
"t": "Mid Sep: a vein of water spinning in from the deep with good yellowfin is the target; the water is king at midshore breaks"
},
{
"r": "ne",
"t": "Mid Sep: Atlantis sporadic yellowfin, East Atlantis slow; Gulf Stream feature sucked into the eddy"
},
{
"r": "ne",
"t": "Early Sep: a sharp green/blue gradient (double edge) near Hydrographer was the only productive area in a large blue-water region; the region held white marlin and wahoo but not yellowfin"
},
{
"r": "ne",
"t": "Early Sep: break spinning in from Hydro canyon toward the dump held wahoo and white marlin; a wahoo came on a deep-diving plug in 72 F; the dump holds this break surprise"
},
{
"r": "ne",
"t": "Early Sep: flying fish and half beaks near the break with no skipjack; wahoo on plug with wire hook"
},
{
"r": "ne",
"t": "Late Aug-early Sep: Hydro/Welker sharp eight-degree edge, much weed, the eddy wrap; Hudson predicted to improve as eddy rotates; blue marlin and white marlin there"
},
{
"r": "ne",
"t": "Late Aug: Hudson edge near 74-76 F; eddy parked about three months at 77 F; sharpest break at Oceanographer; 50 yellowfin in one overnight there"
},
{
"r": "ne",
"t": "Mid Aug: elephant yellowfin in the Dip and Tails, bigeye west of Lanes up to 260 lb on hand presentations; Hydro, Welker, Oceanographer on big yellowfin, white and blue marlin"
},
{
"r": "ne",
"t": "Late Aug: marlin fishing great in Toms-to-Lindenkohl; blue marlin heavy in Hudson-Toms corner; biggest blue marlin (1,260 lb) caught near East Atlantis near birds, weeds and a 100 ft deep wall of baitfish on the sounder"
},
{
"r": "ne",
"t": "Late Aug-early Sep: yellowfin chunk bites at night in the mid-Atlantic, 40-60 inch fish"
},
{
"r": "ne",
"t": "Mid Aug: only eddy of the season parked far east; blue-water filaments and fringes pushing in; 73-74 F water on the fringe; yellowfin had left canyons that earlier held 20-40 per boat; Hudson quiet"
},
{
"r": "ne",
"t": "Mid Aug: Hudson, 10-yellowfin boat vs zero boat; yellowfin gone from good-looking canyon water; best bigeye of the year expected after the new moon through end of Aug"
},
{
"r": "ne",
"t": "Early Aug: Veach front side of the eddy gave 12 for 18 yellowfin, 80 lb plus; night chunking slow with lots of squid; Atlantis yellowfin on trolling late afternoon; swordfish deep dropped at 1500 ft on a small ledge"
},
{
"r": "ne",
"t": "Early Aug: Hudson bigeye/yellowfin bite and big mahi up to 30 lb; sharp edge over 10 F across Oceanographer, Gilbert, Lydonia, Powell with mixed-size yellowfin; Hydro bigeye; 50-fish trips in meal-boat canyons"
},
{
"r": "ne",
"t": "Early Aug: Lydonia gave a 67-inch mahi and some bigeye; Massachusetts mahi near state record"
},
{
"r": "ne",
"t": "Late Jul: blue water south of the Nantucket canyons did not hold yellowfin even though it looked good; edge bluefin; marlin bite from hydrographer east"
},
{
"r": "ne",
"t": "Mid-late Jul: yellowfin up to 100+ lb; short-fin squid everywhere around boats at night; night swordfish hard to hook with squid blanketing top 250 ft"
},
{
"r": "ne",
"t": "Mid-late Jul: tight patch of Gulf Stream water at 1500 fathoms off Mid-Atlantic held big yellowfin and giant bluefin; Toms to Lindenkohl pocket held yellowfin; pocket of blue water 200-300 fathoms east of Fishtails held bigeye and yellowfin in the Montauk Canyon Challenge"
},
{
"r": "ne",
"t": "Mid-late Jul: Oceanographer/Welker/Gilbert elephants; accessible canyons holding fish this year instead of the far east; eddy reabsorbed and shedding"
},
{
"r": "ne",
"t": "Mid Jul: Hudson Canyon big bigeye and yellowfin, plus white marlin; yellowfin average 60 lb; fish spread beyond the southwest corner; the Fishtails-West Atlantis flats gave quality elephants"
},
{
"r": "ne",
"t": "Mid Jul: big eddy reconnected to the Gulf Stream, water pushed west onto the bank to the Fishtails; Oceanographer/Welker had yellowfin everywhere and 78 F purple water; Ocean City tournament boats found yellowfin by chasing birds at 1000 fathoms with omni sonar"
},
{
"r": "ne",
"t": "Early Jul: Hudson area big plume of 220 miles blue water; northern mid-Atlantic canyons (Toms, Lindenkohl) pro double digit yellowfin, big swords; yellowfin starting to step into the 35-fathom area on blue-water edge; Atlantis east saw 70 yellowfin per member; sharp 20-mile band of water"
},
{
"r": "ne",
"t": "Early Jul: temp at the Gulf Stream 80 F, mid-Atlantic mid 70s, east low 70s to upper 60s; clean blue water in satellite chlorophyll is key; water too warm in the mid-upper 70s makes tuna deep and sluggish"
},
{
"r": "ne",
"t": "Early Jul: Atlantis to Welker all good, no defined temp break needed; bluefin pushed toward shore from the canyons"
},
{
"r": "ne",
"t": "Early Jul: Gulf Stream eddy broken off, forecast to push water north to the bank in a four-day AI forecast; June 30 eddy a perfect classic"
},
{
"r": "ne",
"t": "Late Jun: yellowfin 80 lb average east of the Tails to Atlantis; best early canyon season since 2020; yellowfin found in both 65 F and 70 F water, both sides of a break; if catching small ones, move away from them to find larger"
},
{
"r": "ne",
"t": "Late Jun: Hydro area yielded a break from 59 to 75 F around a small eddy rotating cold water; double-digit elephants and multiple bigeye per boat; a dozen giant bluefin at night on live squid in one place"
},
{
"r": "ne",
"t": "Late Jun: early-season canyon fishing has many giant bluefin as nuisance; move away from them; yellowfin off Baltimore Canyon moved 10 miles south as water moved; squid vortex in boat lights at night with bigeye ripping through"
},
{
"r": "ne",
"t": "Late Jun: yellowfin 1200 fathoms out on a weak break only gave 3-5 bites per boat; omni sonar looking half a mile out finds them"
},
{
"r": "ne",
"t": "2025: bigeye troll bite east of Hudson consistent, billfish heavy east of Montauk, slower south; swordfish slower year tied to lack of blue water pushing southwest; seasonal pattern: yellowfin migrate up the 100 fathom curve from NC from mid-May"
},
{
"r": "ne",
"t": "2025: Atlantic canyon fishing tapered off around mid Sep; daytime swordfish good out east in fall; any temperature edge holds bait and fish"
},
{
"r": "ne",
"t": "Oct 2025: eddy that sat for three months falling apart; Hudson swordfish poor; long boat trips of 30-36 hours for 3-4 tuna at edge"
},
{
"r": "ne",
"t": "Late Sep 2025: Atlantis west wall at the canyon mouth held swordfish at a 2000 ft plateau; troll caught bigeye on the temp break; water 66 F (68-69 F sought); porpoises ate chunks"
},
{
"r": "ne",
"t": "Late Sep 2025: Hudson blacked out with effort but sparse results, west elbow/triple rocks had squid fleet; bigeye 200+ lb in the Dip; yellowfin at 69-70 F; squid arrival expected to push fish into the Hudson within a month"
},
{
"r": "ne",
"t": "Late Sep 2025: lobstering down 30% and everything shifted east, not southwest of the Hudson"
},
{
"r": "ne",
"t": "Late Sep 2025: backside of three-month-old eddy east of Oceanographer to Atlantis gave great fishing and it fell off by Sunday as the eddy pushed west into the Hudson; Hudson is the place from late Sep through Oct historically"
},
{
"r": "ne",
"t": "Late Sep 2025: bigeye surge on troll with big diving plugs, jigs and chunks; wahoo on a diving plug; swordfish on overnight chunk; canyon yellowfin limits and big bigeye"
},
{
"r": "ne",
"t": "Mid-Sep 2025: far-east canyon bite on the cold side of the break; bait and fish on cold side; bigeye strategy: search midday by sounder, then pound the spot at dawn and dusk when they rise; night bite strong at Atlantis/West Atlantis"
},
{
"r": "ne",
"t": "Mid-Sep 2025: eddy pulled in cold 67-68 F water and warm 71-72 F water; yellowfin 20-40 per boat; boats working edge at night with jigs, trolling dawn and dusk for bigeye; eddy pulled off bank to southwest"
},
{
"r": "ne",
"t": "Early Sep 2025: eddy sharp edge, boats trolling east from Veach along the edge; 20 to 100 yellowfin per boat; 25 swordfish in one night; chunking and jigging day and night; bigeye on troll; best in years tied to one dramatic temperature break and fresh eddy"
},
{
"r": "ne",
"t": "Early Sep 2025: Hudson had few yellowfin, mostly bigeye at the SW corner and corners; eddy cut-off had no fish; Toms had a few tuna; wahoo showing as blue water pushed into the Elephant Trunk"
},
{
"r": "ne",
"t": "Early Sep 2025: Gulf Stream water at ~125 miles of Montauk; double-digit bigeye up to 275 lb at Veach-Atlantis; Dip/Fishtails limited with some bigeye"
},
{
"r": "ne",
"t": "Early Sep 2025: Lindenkohl white marlin at 600 fathoms one day, inside the canyon next day"
},
{
"r": "ne",
"t": "Late Aug 2025: waters pushing hard south after hurricane; Spencer bites; Hydro, Welker, Gilbert back edge eddy water moved 36 miles in a week; yellowfin and bigeye at Veach through Hydro on the back edge; Hudson star of the show but sporadic; Toms had big yellowfin; Tails and West Atlantis best"
},
{
"r": "ne",
"t": "Late Aug 2025: lanes bluefin and Hudson mahi; storm timing in late Aug often helps by sharpening edges; late Sept-Oct storms push fish south/out"
},
{
"r": "ne",
"t": "Mid Aug 2025: canyons with blue water fish well; Hydro/Welker/Oceanographer textbook set-up on the back edge of mid-70s F blue water; daytime swordfish picking up; 100 miles of white marlin on the 100 to 1100 fathom line"
},
{
"r": "ne",
"t": "Mid Aug 2025: a canyon trip at Saturday afternoon to Sunday found ~80-90 lb yellowfin on troll, no wolf-pack bigeye; swordfish bite one hour fight lost; found mahi 30 under flotsam; ~100 boats in the same canyon"
},
{
"r": "ne",
"t": "Mid Aug 2025: Oceanographer big eyes, yellowfin, blue marlin; Hudson and West Atlantis phenomenal white marlin; bigeye on the SW corner and between the Dip and Block Canyon; longfin appear in fall; yellowfin at Atlantis/West Atlantis"
},
{
"r": "ma",
"t": "Mid Oct: Oregon Inlet in 75-79 F water, blackfin, sailfish, swords, bigeye; Hatteras area white marlin and mahi in 70 F; Charleston/Morehead good for sailfish in fall"
},
{
"r": "ma",
"t": "Mid Oct: Washington/Norfolk deep-drop swordfish and bigeye multiple chances per day; big blackfin over 20 lb in the 35 lump area in 66-68 F water"
},
{
"r": "ma",
"t": "Late Sep: Virginia Beach/triple zero area mid-70s F water with white marlin and dolphin; NC still 80 F"
},
{
"r": "ma",
"t": "Mid Sep: record billfish bite at Oregon Inlet and Virginia Beach; Norfolk tuna very good (bigeye, yellowfin, swords); Ocean City white marlin; wahoo at Baltimore/Wilmington lanes"
},
{
"r": "ma",
"t": "Late Aug: NC Point area strong bigeye and yellowfin on fast current edge; yellowfin/bigeye 100-200 lb; marlin great off Norfolk and Washington; wahoo picking up at Ocean City 20-35 fathom curve"
},
{
"r": "ma",
"t": "Late Aug: Spencer canyon 170 lb blue marlin; white marlin at Poor Man's"
},
{
"r": "ma",
"t": "Late Aug-Sep: marlin first, then mahi and tilefish, from the Toms south to Norfolk and Outer Banks"
},
{
"r": "ma",
"t": "Mid Aug: Ocean City fleet marlin plus wahoo in midshore humps; blue marlin catches at tournament 112 (record)"
},
{
"r": "ma",
"t": "Early Sep: Maryland pot-fishing mahi; wahoo and white marlin in blue water"
},
{
"r": "ma",
"t": "Late Sep: marlin pushed hard south between the Washington and Norfolk; sailfish and blue marlin there; slow wahoo, plenty of mahi on pots, no tuna; chlorophyll showed little"
},
{
"r": "ma",
"t": "Mid Aug: south of Hudson billfish plus mahi, north and east marlin mahi and tuna; blue marlin more numerous than prior years"
},
{
"r": "ma",
"t": "Late Jul: marlin around Norfolk to triple zeros, Outer Banks, to Poor Man's; white marlin piling into canyons off Ocean City with yellowfin and bluefin"
},
{
"r": "ma",
"t": "Early Aug: marlin at the 100 fathom line near squid, not the usual 1000 fathoms; releases of 31-37 white marlin per boat from Ocean City; 20 fathoms bluefin overs and unders; mahi on inshore gear; double-digit marlin below Norfolk"
},
{
"r": "ma",
"t": "Mid Aug: whites and blues strong at Oregon Inlet; sharks heavy; Norfolk to poor man's random blue and white; wahoo caught at a break when high-speed trolling pushed to a sharp temp break up inside a canyon"
},
{
"r": "ma",
"t": "Mid-late Jul: Oregon Inlet tuna, mahi and billfish; bigeye and yellowfin near the Point; Virginia Compass Rose area 30 fathoms decent"
},
{
"r": "ma",
"t": "Late Jun: yellowfin 100 mile runs to Ocean City canyons (65 miles out) but not yet settled; Outer Banks yellowfin and bigeye bite good in spring"
},
{
"r": "ma",
"t": "Early Jul: Oregon Inlet sharks heavy, any hooked tuna eaten; tile and marlin instead; dirty water at the Washington; Ocean City fleet to the Wilmington"
},
{
"r": "ma",
"t": "2025: North Carolina offers yellowfin or bigeye almost year-round; SST mid-70s at Cape Hatteras, slope water low 60s in May; good local early June fishing with bluefin and yellowfin spread between inshore edge and 100 fathom edge; mid-Aug tuna inshore of Norfolk (Wayne's World) three weeks"
},
{
"r": "ma",
"t": "2025: poor mid-Atlantic blue water year; Gulf Stream pocket small; white marlin and blue marlin steady Jul-Aug"
},
{
"r": "ma",
"t": "Late Sep 2025: Gulf Stream 84.5-85 F against low-80s slope water at Oregon Inlet; blackfin and occasional yellowfin; marlin and sailfish moving south off Morehead/Wilmington in Oct-Nov"
},
{
"r": "ma",
"t": "Late Sep 2025: small yellowfin chunk bite at Wayne's World inside Norfolk, hit or miss; marlin and mahi; mahi on floating structure; tile fish"
},
{
"r": "ma",
"t": "Late Sep 2025: blue water at the 100 fathom line holds marlin; marlin boats fishing 70-180 fathoms and 50 fathoms, not 500-1400 fathoms like early August; best marlin day near Norfolk; daytime sword bite not yet on; Teacup/Hot Dog wahoo"
},
{
"r": "ma",
"t": "Early Sep 2025: NC white and blue marlin on the 100 fathom edge, best in 10+ years; Morehead wahoo in 82 F water at 20-30 fathoms; Washington to Poor Man's 70-200 fathoms, 2-15 whites per day, up to 30"
},
{
"r": "ma",
"t": "Early Sep 2025: Lindenkohl white marlin; Ocean City fleet behind Washington/Poor Man's, double digit whites, wahoo beginning as blue water covers Elephant Trunk"
},
{
"r": "ma",
"t": "Late Aug 2025: 100 miles (135 nm) of white marlin from the 100 to 1,100 fathom lines; mid-Atlantic tournament boats got 300 releases in one day; marlin at 80-100 fathoms; sporadic tuna; Oregon Inlet marlin and mahi; squid fleet at Norfolk; mahi 20-35 lb year"
},
{
"r": "ne",
"t": "Mid Oct: giants around the Cape continuing, but windows tighter; flurry at sundown; plan: Southwest corner of Stellwagen, Peaked Hill, middle bank, Double L's"
},
{
"r": "ne",
"t": "Mid Oct: giants east of Chatham, in Cape Cod Bay, east of Chatham on kite (110 inch) and behind draggers near Regal Sword, Crab Ledge, Nauset"
},
{
"r": "ne",
"t": "Early Oct: giants reopened early Oct; Stellwagen, east of Chatham, off Long Island; after first slack tide on the bank the bite fades"
},
{
"r": "ne",
"t": "Early Oct: October is the classic late-fall giant month at Stellwagen, from Columbus Day to Veterans Day"
},
{
"r": "ne",
"t": "Late Sep: boats fish the inshore ledge zone from Strawberry ledge to the weather buoy in Cape Cod Bay; Jeffreys Ledge; NW corner, SW corner, middle bank, Double L's on Stellwagen"
},
{
"r": "ne",
"t": "Late Sep: wreck bluefin (small) just north of the Cape on Stellwagen squid; half-beak feeds off Cape Cod; October is the top-water bluefin month on the outer Cape"
},
{
"r": "ne",
"t": "Mid Sep: tournament out of Green Harbor: 88 boats, 44 giants, biggest 948 lb dressed; Stellwagen giants; butterfish with Sargassum weed east of Chatham in late Sep-Nov make bluefin finicky"
},
{
"r": "ne",
"t": "Early Sep: giants consistent on Stellwagen, Chatham, Cape Cod Bay and Long Island; squid year up north of the Cape"
},
{
"r": "ne",
"t": "Early Sep: giants close to the beach in 60-80 ft off Point Judith with late afternoon bite, 1-2 fish a day; giants behind draggers near Nantucket; regal sword slower"
},
{
"r": "ne",
"t": "Late Aug: giants blitzing off Maine near bait in rough weather days with most action; stripers on the surface compete; bluefin pulses in Gulf of Maine; Maine giant tuna on live squid suspended at 200 ft within 10 miles; a swordfish 529 lb"
},
{
"r": "ne",
"t": "Late Aug: giant bluefin 100+ inches south and east of Nantucket; East of Nantucket recreational bluefin 3-6 fish per trip on jigs, arriving in recent days"
},
{
"r": "ne",
"t": "Late Aug: giants at Regal Sword, Great Point, Stellwagen and Jeffreys; big fish"
},
{
"r": "ne",
"t": "Mid Aug: Maine water dropped about 10 F in 4 days and feeds still strong; stripers mixed in"
},
{
"r": "ne",
"t": "Late Aug: surface action best near the new moon coming out of a full moon"
},
{
"r": "ne",
"t": "Mid Aug: giants behind draggers south and east of Nantucket; Stellwagen hot and cold with squid stealing baits; Maine water rose from low 60s to upper 60s-low 70s in a week and bite turned back on; pogies broken up but some schools offshore; humpbacks and sharks with bluefin"
},
{
"r": "ne",
"t": "Early Aug: giants 80-110 inches south of Nantucket, Cox's Ledge, Dump area; Regal Sword and Crab Ledge good; Stellwagen and Jeffreys 100-inch class; fish moving up off Maine; pogey bite in Cape Cod Bay quieted"
},
{
"r": "ne",
"t": "Late Jul: giants from Block Island to Cox's/Shark's Ledge, crabs ledge, Regal Sword to Stellwagen with bigger fish further north; 30 boats landing fish 70 inches plus"
},
{
"r": "ne",
"t": "Mid-late Jul: tuna on pogies in 150-200 ft of water from Stellwagen/Stoney Ledge to Gloucester; tuna in Boston Light area; inside Jeffreys ledge; water dropped 7 F on Jeffreys; squid in tuna stomachs"
},
{
"r": "ne",
"t": "Mid Jul: tuna within three miles of Boston beaches on pogies; rec-size fish (under 47 inches) at BB buoy; Crab Ledge and Regal Sword hold larger fish; fish east of Boone Island on pogies and squid; Jeffreys, Boone productive"
},
{
"r": "ne",
"t": "Mid Jul: rec-size bluefin under 80 ft is rare; prior big bunker school off Plymouth drew giants into shallow water"
},
{
"r": "ne",
"t": "Late Jul: tuna in Cape Cod Bay hitting a blitz; bait diets swing between herring, menhaden and squid year to year"
},
{
"r": "ne",
"t": "Early Jul: giants at Crab Ledge and Regal Sword and Chatham; mackerel midwater under balloons works; big bait from SE corner of Stellwagen to Crab Ledge; Nantucket Shoals checked"
},
{
"r": "ne",
"t": "Early Jul: giant bluefin 80 ft of water off Nauset (cars visible on beach road); Crab Ledge firehouse, 100+ inch fish, up to 20 a day"
},
{
"r": "ne",
"t": "Early Jul: first giants at Stellwagen SW corner, Regal Sword, Crab Ledge earlier than last year; New Hampshire/Maine giants between Boone Island and the Mud Hole on pogies; mackerel everywhere"
},
{
"r": "ne",
"t": "Early Jul: bluefin on half beaks 50-60 inch mixed with giants; stickbait or straight-tail plastics"
},
{
"r": "ne",
"t": "2025: Cape Cod to Maine quadrant slow on small bluefin until the August moon; the switch usually turns on around Jul 4; fall giant bite Oct at Regal Sword with 18 fish in 4 days; Regal Sword to 10 miles south; Stellwagen the secondary spot"
},
{
"r": "ne",
"t": "Oct 2025: Cape giants on Sunday 150 boats fishing; October quota fills fast; small rec fish found farther east/south in deeper water on top"
},
{
"r": "ne",
"t": "Late Sep-Oct 2025: Scantum (NE corner) and Jeffreys giants a pick not a bite; blue sharks heavy at 64-65 F; threshers arrive on mackerel schools as water cools; Boone Ledge off York prime in Sep-Oct; mackerel the main bait"
},
{
"r": "ne",
"t": "Late Sep 2025: east of Chatham giant fall bite: dense schools marked 50-150 ft up from the bottom, shearwaters thick; metal jigs, stickbaits, poppers worked"
},
{
"r": "ne",
"t": "Early Sep 2025: giants spread around Scantum NE corner, inner Jeffreys; mini migration pattern; bluefish on a kite; sweet spot 90-150 ft Plymouth to Scituate on peanut bunker and macks; no herring forcing fish nearer shore"
},
{
"r": "ne",
"t": "Sep 2025: Regal Sword tournament 50 giants in two days; Regal Sword best of year; giants 70-95 inches at Crab Ledge and Regal Sword; also Stellwagen and Cape Cod Bay"
},
{
"r": "ne",
"t": "Sep 2025: fish in Westport/Rhode Island inshore bluefin on pogy and mackerel balls a few miles out are memorable from Sep through Nov"
},
{
"r": "ne",
"t": "Sep 2025: squid dropped from the Piscataqua river gave a bite on Jeffreys; best surface action post-storm"
},
{
"r": "ne",
"t": "Sep 2025: boats staying on Regal Sword; Stellwagen SW corner somewhat better than NW; Point Judith bite every year"
},
{
"r": "ne",
"t": "Late Aug 2025: Cape Cod Bay giants right after a storm, tight to shore at the weather buoy on floater pogies; early-morning bite; a 110 inch fish caught early on live mackerel; Regal Sword and Crab Ledge very good"
},
{
"r": "ne",
"t": "Late Aug 2025: rec-size jumpers in Ipswich Bay on the way to Jeffreys; herring present some days; bait varying; Ipswich Bay and flags had the best activity"
},
{
"r": "ne",
"t": "Mid Aug 2025: giants every commercial day from the fingers on northern Jeffreys down through the curl and Pigeon Hill; Scantum producing as herring moved in; surface water 74 F; blue sharks heavy; threshers expected in Sept; Stellwagen middle bank sharks, big fish on the north end; fish SW corner to P-town forming"
},
{
"r": "gen",
"t": "Early Sep: long-fin albacore reported off Alaska in the 60s F near a temp break offshore"
},
{
"r": "gen",
"t": "Late Jun: 2026 squid boom (long-fin and short-fin) from NJ to north of the Cape and out to canyons; stripers beached on squid; tuna feed on them"
},
{
"r": "gen",
"t": "Early Jul: sailfish shown near Cape Cod beaches, Atlantic sailfish at 200 yards in Nantucket Sound, in 73-74 F; tied to warm-water incursions"
},
{
"r": "ma",
"t": "Yellowfin worked north from Carolina waters in April-May, reached Norfolk, then spread through every canyon from there to Atlantis with modest numbers per boat in 2025"
},
{
"r": "ma",
"t": "Early July: the yellowfin push moved up the coast roughly 20 miles a day, from NC toward the Toms/Spencer/Lindenkohl region"
},
{
"r": "ma",
"t": "2025 started far stronger than 2024: Ocean City boats had landed more yellowfin by June 29 than in all of 2024"
},
{
"r": "ma",
"t": "Mid-July 2025: a short yellowfin limit bite at an area about 20 fm deep off VA/MD, then crowds shut it down; some boats moved ~10 miles and found fish again later the same day"
},
{
"r": "ma",
"t": "A 20 fm inshore spot off VA/Chincoteague/Ocean City held some of the largest yellowfin of mid-July 2025; more yellowfin sat in 30-40 fm while the canyons lacked clean blue water"
},
{
"r": "ma",
"t": "Washington Canyon, early July 2025, SST mid-70s: a ~1.5 F break near 100 fm gave bigeye and yellowfin"
},
{
"r": "ma",
"t": "Same week, 30 and 42 fm lumps northeast of Ocean City were very good between Baltimore and Wilmington"
},
{
"r": "ma",
"t": "Inshore bluefin over Massey's Canyon and other lumps in 15-30 fm during a mid-July 2024 tournament; mostly taken on skirted ballyhoo trolled"
},
{
"r": "ma",
"t": "Mid-July 2024: bluefin trolled on the 12 and 19 fm lumps and the Food Court; first double-digit white marlin days of 2024 in the deep water from Baltimore to Norfolk; much green water was blamed for slow yellowfin"
},
{
"r": "ma",
"t": "Early July 2024: scattered bluefin/yellowfin on the 19 fm lump and Massey's, one or two a day, with fish sliding inshore; those lumps were called the meat lumps"
},
{
"r": "ma",
"t": "July 3, 2024: Wilmington and Baltimore overnighters made double-digit yellowfin; best troll bite was the southwest corner of Baltimore down to Poor Man's"
},
{
"r": "ma",
"t": "Same day a small puddle of blue water down south gave white marlin double digits in 1,100-1,500 fm; most yellowfin were shallower than 600 ft, 50-70 fm"
},
{
"r": "ma",
"t": "Mid-June 2024: a finger of Gulf Stream water pushed to the 100-200 fm range off Wilmington; fishing was good while it stayed, then faded as it slid south and dissipated"
},
{
"r": "ma",
"t": "Wilmington: big eye notch gave a bigeye bite about every other day in late July 2024"
},
{
"r": "ma",
"t": "Wilmington bigeye bite turned on at dusk with a trolled bar; the fish's stomach was full of squid"
},
{
"r": "ma",
"t": "Wilmington bigeye turned on in a July 2024 tournament on the Sunday after a yellowfin-only Friday; 191 lb bigeye won"
},
{
"r": "ma",
"t": "Wilmington bigeye catches came mostly at dusk or dawn; midday boats rarely connected"
},
{
"r": "ma",
"t": "Late July 2025 Wilmington: lots of sign and whales, very few fish"
},
{
"r": "ma",
"t": "Mid-June 2024: several bigeye daily from Toms down to Spencer; 100 boats stacked in one stretch and nothing happened that day"
},
{
"r": "ma",
"t": "Late July 2024: bigeye 2-4 per trip, 100-200+ lb, as the Mid-Atlantic canyons finally picked up; wahoo also showed"
},
{
"r": "ma",
"t": "Mid-July 2024: chunk bite starting off NJ, DE and MD"
},
{
"r": "ma",
"t": "Late July 2024 day trips to the southern canyons caught tuna by chunking with butterfish and sardines, surprising for daytime"
},
{
"r": "ma",
"t": "Mid-June 2024: yellowfin pushed inshore off Ocean City; stud yellowfin to 120 lb near the Norfolk; blue and white marlin present"
},
{
"r": "ma",
"t": "Late June 2024: a Gulf Stream bubble of 75-78 F water at 1,200-1,500 fm had yellowfin on top but they ignored baits; catches came once fish moved shallower"
},
{
"r": "ma",
"t": "Mid-Atlantic marlin: white marlin double digits per boat became normal in early-mid September 2024, some boats 40 whites and 65 bites; blue marlin and sailfish best in over a decade"
},
{
"r": "ma",
"t": "Mid-September 2024: Washington to Baltimore deep water gave teens of white marlin per boat; blue marlin also seen"
},
{
"r": "ma",
"t": "Late Aug 2024: marlin and tuna bite slow around the full moon, improving after it passed"
},
{
"r": "ma",
"t": "Hot Dog, Hambone, Elephants Trunk and Food Court gave limits of yellowfin in mid-Sept 2024 by trolling, a green-stick, and chunking"
},
{
"r": "ma",
"t": "Early Oct 2024: Norfolk Canyon had some of the best white marlin days of the year, 20-30 bites, with fish 10-15 miles south as well; the marlin bite slides south down the coast in fall"
},
{
"r": "ma",
"t": "Early Oct 2024: daytime swordfish started to work from Washington to Wilmington, 2-4 bites per dedicated boat"
},
{
"r": "ma",
"t": "Oct 2024: Ocean City area had great mahi, a few yellowfin and nice bluefin, plus day and night swordfish; no tuna south of Hudson in most canyons"
},
{
"r": "ma",
"t": "Aug 2025: marlin fishing was good at 80-100 fm off Wilmington; bigeye also worked there"
},
{
"r": "ma",
"t": "Late July 2025: a small finger of blue water had boats with double-digit white marlin; blue marlin fished in 500 fm"
},
{
"r": "ma",
"t": "Late July 2025: Baltimore area tuna action dried up after a roughly eight-week great run; one bigeye and a couple of yellowfin overnight only"
},
{
"r": "ma",
"t": "Aug 2024 tournament week: southern canyons gave bigeye at Wilmington, blue and white marlin, and mahi from pots"
},
{
"r": "ma",
"t": "Aug 2024: Spencer to Wilmington had tremendous catches once water slid south from the Toms/Lindenkohl; south of that was a dead zone"
},
{
"r": "ma",
"t": "Late July 2024: Washington midshore had a double-digit yellowfin troll bite early in the week in a clean blue piece of water"
},
{
"r": "ma",
"t": "Wahoo: 38 lb off Ocean City in early July 2025; Poor Man's wahoo in July 2024; wahoo in the Mud Hole / Glory Hole area in Sept 2024"
},
{
"r": "ma",
"t": "Mahi stack on pots, lumps and the Cigar area; wahoo began showing there in early Aug 2024"
},
{
"r": "ne",
"t": "Mid-July 2025: a big push of small bluefin (30-45 in) into NJ midshore; they sit as hundreds in nervous water, flash 10-15 ft down, take poppers, soft plastics and jigs"
},
{
"r": "ne",
"t": "Little Italy area gave 60-75 in bluefin daily, several a day, for about three weeks in July-Aug 2025, with some 40-45 in fish arriving in early Aug"
},
{
"r": "ne",
"t": "Little Italy squid on the bottom arrived with the smaller bluefin; live squid and trolling both worked in Aug 2025; area is 15 miles from the inlets"
},
{
"r": "ne",
"t": "Late July 2025: Little Italy held mostly giants plus a few high-60 to low-70 in fish"
},
{
"r": "ne",
"t": "Late July 2024: Little Italy bluefin 60-90 in on jigs, poppers and troll; the bite came at first light and gray light, 65-80 in fish, 80-90 percent before sunrise"
},
{
"r": "ne",
"t": "Early Aug 2024: Little Italy 3-6 school bluefin per trip, bluefin 5-20 per trip off Long Island, about 15 miles off the beach in a persistent southwest wind"
},
{
"r": "ne",
"t": "Late July 2024: shipping lanes out to Little Italy, 20-40 miles out, bluefin 50-100 in; dead-sticked straight-tail soft plastics worked well on 3-6 oz heads"
},
{
"r": "ne",
"t": "Oct 2024: bluefin in the lanes through December; Little Italy fish first took trolled bait behind planers, then jigs in the last days; Rockaway also held them"
},
{
"r": "ne",
"t": "Late Sept 2024: Rockaway giant bite on a Monday-Tuesday, big fleet, few hookups; lanes bluefin continuing to Thanksgiving"
},
{
"r": "ne",
"t": "Late Aug 2024: lanes fishing \"between the lanes\" on structure was a go-to when weather limited range"
},
{
"r": "ne",
"t": "Sept 2024: lanes bluefin 27-40 in and 25-in babies up to giants through western Long Island; giants at western LI out to 15 nm tied to life"
},
{
"r": "ne",
"t": "Early Aug 2025: yellowfin 10:1 over bluefin in a zone that had held fish since the last week of June; it covered ground from the Toms south through the triple wrecks and due east of the Carteret area"
},
{
"r": "ne",
"t": "Mid-July 2025: Carteret area to triple wrecks \"elephant\" yellowfin were lights-out on poppers, jigs and trolling"
},
{
"r": "ne",
"t": "Late July 2025: that same wide area produced fish for about five weeks because of bait, not blue water; mostly yellowfin there, more bluefin north"
},
{
"r": "ne",
"t": "Early July 2024: Atlantic Princess area gave 90-100 lb yellowfin on jigs and poppers feeding on tiny two-inch bait"
},
{
"r": "ne",
"t": "Mid-July 2024: Atlantic Princess to Chicken Canyon full of life with undersized bluefin on troll, jig and now chunk; yellowfin spotty"
},
{
"r": "ne",
"t": "Late July 2024: yellowfin from earlier in July thinned from the Princess and Razor areas; they seemed to head to the canyons"
},
{
"r": "ne",
"t": "Mid-July 2024: a boat 40-50 miles out over lumps and wrecks found 75-77 F water; birds led to school bluefin at 150-200 ft"
},
{
"r": "ne",
"t": "Mid-July 2024: midshore double-digit yellowfin by jigging and popping early in the week; 60-100 boats later killed it"
},
{
"r": "ne",
"t": "Sept 2024: triple wrecks, Atlantic Princess, Haskell and Parker area held large yellowfin, 1-4 per boat on jig, popper, chunk and troll"
},
{
"r": "ne",
"t": "Early July 2025: school bluefin and yellowfin chunk and jig settled in the 30-40 fm midshore after leaving the canyon; next move expected into 30 then 20 fm"
},
{
"r": "ne",
"t": "Early July 2025: the Haskell area inshore of the Toms was productive and yellowfin worked 40 fm for three days"
},
{
"r": "ne",
"t": "Late July 2024: blue water pushing inshore to the 35 fm lumpy bottom gave one boat about 12 yellowfin on the troll; word spread and the next day slowed"
},
{
"r": "ne",
"t": "Aug 2024: small bluefin about mid-30 in were 20-30 miles out, plentiful until a blow, then tapered"
},
{
"r": "ne",
"t": "Aug 2024: yellowfin pushed further out off NJ than usual; the small bluefin were abundant mixed with bigger fish midshore"
},
{
"r": "ne",
"t": "Mid-Aug 2024: hot-and-cold yellowfin bite off NJ, steadier bluefin; birds and acres of yellowfin on top earlier in the month with fish 10-15 per day on poppers"
},
{
"r": "ne",
"t": "Mid-July 2024: sand eels blanketed the surface east of Little Italy; sand eels run 6-8 in off NJ this year"
},
{
"r": "ne",
"t": "Late Aug 2024: mahi as close as a mile off the NJ beach, mostly peanuts"
},
{
"r": "ne",
"t": "Late July 2025: mahi just starting off NJ as water warms"
},
{
"r": "ne",
"t": "Aug 2024: yellowfin showed up south edge of the lanes, due south of the race between Block and Montauk, in clean blue-green 72 F water late in the day"
},
{
"r": "ne",
"t": "Early Oct 2024: inshore albacore and bonito but no tuna or mahi after about 14 days of east wind cooled the inshore water"
},
{
"r": "ne",
"t": "Aug 2024: eight days of southwest wind cooled the inshore water below 70 (68 F in early Aug); mahi left, then returned to pots by week end"
},
{
"r": "ne",
"t": "Early Oct 2024: mahi retreat to the canyons once water falls under about 68-70 F"
},
{
"r": "ne",
"t": "Mid-July 2025: mahi bulls around Ocean City, up to 39 lb, quality over quantity"
},
{
"r": "ne",
"t": "July 2025: more than 30 bluefin and yellowfin on poppers 50 miles south of Fire Island behind whales and dolphins, plus a few 90-in fish on jigs"
},
{
"r": "ne",
"t": "Mid-July 2025: big bluefin, 65-100 in, glued to the bottom south of Fire Island eating sand eels and squid; jigs worked best"
},
{
"r": "ne",
"t": "Late July 2025: bluefin 30-70 lb 15-40 miles off the east end of Long Island, jigging best, trolling still catching; Montauk fish found at first light 30 miles out with petrels over them"
},
{
"r": "ne",
"t": "Mid-July 2025: eight miles from the Montauk tip the Habs / Inner Butterfish Hole square held fish two weeks; trolling out-caught jigging until the jig bite overtook it"
},
{
"r": "ne",
"t": "Early July 2025: huge schools of 30-50 lb bluefin poured out of the canyons into the south shore, pinning sand eels at the surface with feeds stretching for miles"
},
{
"r": "ne",
"t": "Early July 2025: bluefin found bait at Block Island, 40-60 lb, scattered, no surface feeds yet; Tuna Ridge, Gully, Horns, Ranger and Habs were loaded with small bluefin"
},
{
"r": "ne",
"t": "Aug 2024: Montauk bluefin 15-18 miles out, sizes 20-100 lb mostly small, on sand eels with whales; people left at midday and returned with 10 fish"
},
{
"r": "ne",
"t": "July 2024: giants 400-500 lb 15 miles off the point on live mackerel and bluefish; whales are the key to finding them"
},
{
"r": "ne",
"t": "Aug 2024: 15 miles south of Montauk had whales, dolphins, bonito, small and 60-65 in bluefin, and giants feeding at 150-300 ft; yellowfin 70-100 lb and bluefin 100-130 lb took poppers"
},
{
"r": "ne",
"t": "Early Aug 2024: Ranger to Inner Butterfish Hole had very good schoolies, closer to shore as the week went on; schoolers mixing with giants"
},
{
"r": "ne",
"t": "Habs Ledge / CIA grounds: giants in a whale feed on live bluefish, early July 2024"
},
{
"r": "ne",
"t": "Sept 2024: Montauk triangle (Habs, weather buoy) held large bluefin but bite became sporadic; bring live and dead bait plus jigs"
},
{
"r": "ne",
"t": "Sept 2024: Coimbra, Montauk buoy, Ranger area had big fish and many over bluefin 60 in and up"
},
{
"r": "ne",
"t": "Late Sept to early Oct 2024: Coimbra wreck and the area south of Montauk Point held overs, six to eight per boat, for two months"
},
{
"r": "ne",
"t": "Early Oct 2024: around 170-180 ft near the old weather buoy area gave a chunk-and-jig bite on bluefin and yellowfin; summer hotspots slide west in fall"
},
{
"r": "ne",
"t": "Sept 2024: Habs Ledge (12 miles out) and south of the Montauk buoy were the spots boats could reach in a storm window; Fishtails Ledge also held fish after a temperature change plus a color change"
},
{
"r": "ne",
"t": "Oct 2024: Gully still all bluefin up to 60-65 in, but giant bites faded at Habs Edge; Tuna Ridge held fish but not like Montauk"
},
{
"r": "ne",
"t": "Late Aug 2024: south Montauk was the place for small bluefin, 32-35 in, with the fleet crowded"
},
{
"r": "ne",
"t": "South-shore bunker came back mid-July 2024 and giants arrived with them"
},
{
"r": "ne",
"t": "Early July 2025: school bluefin and yellowfin inshore of the lanes; reports of yellowfin inside the lanes were encouraging for a repeat of two years back"
},
{
"r": "ne",
"t": "Mid-June 2024: small bluefin on 71 F water east of the dump; scattered 35-40 in fish"
},
{
"r": "ne",
"t": "Mid-June 2024: 68 F water was pushing into 66.5 F water and meeting the 30 fm contour (about 180 ft) south of Block and the Vineyard, a classic early-season line"
},
{
"r": "ne",
"t": "Late July 2024: yellowfin showed signs of arriving south of the Vineyard when 70-73 F inshore water appeared; a 71.6 F contour with a strong temperature front was being pushed toward Tuna Ridge and the dump"
},
{
"r": "ne",
"t": "Same week: squid and butterfish found overnight, smaller bluefin (max about 44 in) 7-for-9 south of the dump on the troll; yellowfin in 60-70 F water in fall, but above 70 F as they first move in"
},
{
"r": "ne",
"t": "Late July 2024: school bluefin jig bite and some yellowfin around the southern dump and Tuna Ridge; Tuna Ridge had 3-6 bluefin per boat and squid arrived with a dragger; crowds spoiled it"
},
{
"r": "ne",
"t": "Mid-Aug 2024: dump east side held fields of pogies; some good yellowfin between Fishtails and the dump; quality yellowfin about five miles south of the dump"
},
{
"r": "ne",
"t": "Late Aug 2024: the dump area at 140-200 ft; afternoon bite fired; yellowfin and bluefin on troll and jig; yellowfin on the south lane edge; the east dump had small bluefin"
},
{
"r": "ne",
"t": "Late Aug 2024: 72 F clean blue-green water between the southern dump and northern lanes gave yellowfin and a bluefin in late afternoon"
},
{
"r": "ne",
"t": "Aug 2024: wind farm structure held mahi, bonito and triggerfish; mahi also around the bluefin fleets from Gully to Habs"
},
{
"r": "ne",
"t": "Sept 2024: southwest side of the windmill area (Cox Ledge) had a bluefin bite for a couple days then went quiet; the Owl south of Nantucket held 60 in bluefin on half beaks"
},
{
"r": "ne",
"t": "Sept 2024: south of the lanes (about 20 miles shy of the canyons) had big mahi, big yellowfin and the first steady wahoo of the year, mainly trolling"
},
{
"r": "ne",
"t": "Sept 2024: yellowfin bite south of the Vineyard turned to bluefin when colder water moved in"
},
{
"r": "ne",
"t": "Late June 2024: a day trip through the Owl, dump and lanes found milky green water, almost no life, only a single small bluefin; mid-July 2024 another run to the lanes found fast bluefin on dolphins but no bait; half beaks were seen for the first time that year"
},
{
"r": "ne",
"t": "Mid-July 2024: a southwest corner of the dump with scattered bait balls late afternoon gave a 42-43 in bluefin on a spreader bar after a dead day"
},
{
"r": "ne",
"t": "White marlin south of the Vineyard/Nantucket: casting to them works in slick calm, double digits per boat on the 35 fm line in early Aug 2024; mid-Aug fish at 50 fm gave 6-for-6 and 5-for-9; 15-20 bites per half day for 3-6 weeks"
},
{
"r": "ne",
"t": "Aug 2025: white marlin showed up south of the Vineyard and southwest of Nantucket in a two-to-three week window"
},
{
"r": "ne",
"t": "Aug 2024: white marlin sight-cast off the Vineyard/Nantucket needed a slick calm sea"
},
{
"r": "ne",
"t": "Early Aug 2024: white marlin bite shaped up from the Gully to where warm water bumps cold shoal water"
},
{
"r": "ne",
"t": "Late July 2025: whales and dolphins setting up south of Block Island and Montauk; best fishing last year began around now into early August"
},
{
"r": "ne",
"t": "Hudson tip: unusual run of 200-260 lb bigeye on the first troll of a late-July 2024 trip; ten more bigeye the next day; yellowfin 3-14 per boat afterward; 70 boats a day"
},
{
"r": "ne",
"t": "Hudson canyon year-round tuna; Oct 2024 yellowfin to 90 lb on headboat trips, avg about 70 lb, plus swordfish"
},
{
"r": "ne",
"t": "Early Oct 2024: Hudson chunk on yellowfin 6-12 per party boat; bait scarce; no tuna elsewhere south of Hudson"
},
{
"r": "ne",
"t": "Oct 2024: front edge of the eddy over Hudson gave boats 40-50 yellowfin, 4-5 bigeye and 5-6 swordfish per boat"
},
{
"r": "ne",
"t": "Early Aug 2024: Hudson area bigeye in a tournament, fish to 200+ lb; Toms to Hudson great mahi; longfin on troll"
},
{
"r": "ne",
"t": "Mid-Aug 2024: tip of Hudson had a lot of yellowfin, a fair number of bigeye and night swordfish; Virginia wreck gave yellowfin on chunk"
},
{
"r": "ne",
"t": "Early July 2025: Hudson small break 69 to 72 F, bigeye at night, tilefish effort"
},
{
"r": "ne",
"t": "Early July 2024: 150 boats in the Hudson; fish came from the Zigzag (between Hudson and Dip), tip, bombs and West Wall shallows; bigeye, blue marlin, and a bluefin-heavy catch"
},
{
"r": "ne",
"t": "Late July 2024: yellowfin on the flats inside the canyon on jigs; 120-150 g jigs in pink glow"
},
{
"r": "ne",
"t": "Hudson on the flats in late July 2024: yellowfin thick enough to jig; yellowfin 40-50 lb out of Atlantis to Fishtails"
},
{
"r": "ne",
"t": "Late July 2024: a hot SST of 77-79 F gave no break at Hudson; plankton fronts and the tip offered the best odds"
},
{
"r": "ne",
"t": "Hudson in 2025: at the start of August nobody fished Hudson while boats went north; a 100 fm line west of the Hudson tip fished well for weeks"
},
{
"r": "ne",
"t": "Mid-June 2024 report: Toms to Lindenkohl, a thin finger of warm water slid up the line; yellowfin 70-90 fm, 3-7 per boat, one with 12; bigeye in deep water"
},
{
"r": "ne",
"t": "Mid-June 2024: Toms and Lindenkohl gave bigeye and yellowfin when a warm tongue passed"
},
{
"r": "ne",
"t": "Early July 2025: Spencer to Toms area fish scattered; the main bite was NW of the Toms with large bluefin and yellowfin; water finger pushed up as bluefin pushed north"
},
{
"r": "ne",
"t": "Early July 2025 pre-storm: after warmth, SST was 70 across the north and 80 in the south; chlorophyll was a better tool than temperature"
},
{
"r": "ne",
"t": "Early July 2025: boats on the eddy front out east did best; bigeye bites spread everywhere 150-200 fm at sunrise"
},
{
"r": "ne",
"t": "Dip and Fishtails, late June 2024: spectacular eddy produced yellowfin, bluefin, bigeye, white and blue marlin and mahi; expected to stay strong for a month then push midshore"
},
{
"r": "ne",
"t": "Block Canyon (Dip/Fishtails) 6/29/24: a 69-70 F to 75.2 F break from flats to deep water, with convergence of currents, matched modeled tuna zones"
},
{
"r": "ne",
"t": "Block Canyon late June 2024: 72 to 76 F over about six miles; yellowfin 20-45 lb everywhere; whales at the lanes in 68 F water; chunk from the east wall caught three yellowfin; dawn troll gave fish"
},
{
"r": "ne",
"t": "Fishtails Sept 2024: drift set on the east wall with wind against the current, crossed to the west wall; ten yellowfin of larger size on chunks at 60 ft, 2:15 to 5 am; mahi by a ball in 900 ft; wahoo on troll"
},
{
"r": "ne",
"t": "Fishtails early July 2025: a slug of water a degree and a half different (green vs blue) west of the canyon was poor; the eastern side gave bigeye, yellowfin and large bluefin 60-70 in"
},
{
"r": "ne",
"t": "Dip/Fishtails/West Atlantis late Aug 2024: green water, sporadic; up to 20 yellowfin chunked in a night"
},
{
"r": "ne",
"t": "Fishtails ledge/Atlantis, late July 2024: a gradual break, cold water pushing juicy water, dead; random wolf packs of bigeye still saved trips; thermocline rising brought big eyes up to troll baits"
},
{
"r": "ne",
"t": "Mid-June 2024: Regal Sword jig bite on 60-70 in bluefin (12 of 15 fish); started as troll bite closer to Chatham; about 10 days earlier than the prior year"
},
{
"r": "ne",
"t": "Early/mid-June 2024: Crab Ledge in about 140 ft with herring on the bottom, mackerel everywhere and whales; bite was shut down by the strong full moon tides; live bait with floaters under balloons 75-80 ft deep worked"
},
{
"r": "ne",
"t": "Early June 2024: bluefin jig and troll bite east of Chatham and at the Regal Sword in 100 ft with birds; mackerel and whiting on jigs; a 60 in fish on live mackerel"
},
{
"r": "ne",
"t": "Early July 2025: a delayed start; mackerel everywhere; Regal Sword to Crab Ledge area getting regular rec fish, few elsewhere"
},
{
"r": "ne",
"t": "Late July 2025: a late but building giant bite off Crab Ledge, fish growing from 70 in to 80-100 in"
},
{
"r": "ne",
"t": "Mid-July 2025: Crab Ledge had everything but the tuna bite; school tuna expected to move in soon from 500 fm"
},
{
"r": "ne",
"t": "July 2024: Crab Ledge and Regal Sword two good days, one bad day; mainly Peaked Hill was consistent"
},
{
"r": "ne",
"t": "Aug 2025: Crab Ledge/Regal Sword fishing had a couple of good days; last year giants stayed south of a buoy until the third week of August on huge bait; Gloucester boats traveled down"
},
{
"r": "ne",
"t": "Aug 2024: Cape Cod/Crab Ledge/Regal Sword was lottery-style with big fish 90-105 in; few school fish"
},
{
"r": "ne",
"t": "Early Oct 2024: Crab Ledge slow until a few bites; commercial giant season opening brings effort"
},
{
"r": "ne",
"t": "Late July 2024: bluefin east of Chatham slow even though the cold Gulf of Maine water meets warm water there; whale bubble feeds a couple miles off the beach at Chatham"
},
{
"r": "ne",
"t": "Sept 2024: south of Crab Ledge/Regal Sword 68 F water was friendlier for tuna than the cold water on the ledge; half-beak feeds were the likely topwater"
},
{
"r": "ne",
"t": "Aug 2024 and Oct 2024: east of Chatham delivered rare 100+ in fish; sharky; baits hard to find"
},
{
"r": "ne",
"t": "Sept 2024: Chatham larger fish, few small ones; Cape Cod Bay a top producer; live bait, trolling slowed"
},
{
"r": "ne",
"t": "Cape Cod Bay giants: bunker piled in the bay in June-July, giants 90-100 in cast-at-them; giants at 160-170 ft with whiting on the bottom"
},
{
"r": "ne",
"t": "Early Aug 2024: giants fed on bunker in 30-40 ft water inside harbors; humpbacks and minkes are signs; tuna were in 30-40 ft near the power plant area; Plymouth to Duxbury pogy feeds"
},
{
"r": "ne",
"t": "Aug 2024: 40 boats on bunker blitz in 40 ft water for one hookup; the fish come from deep to feed"
},
{
"r": "ne",
"t": "Mid-Aug 2024: giants at the bay in evening, kites with bluefish; the bay spread out; Stellwagen SW corner best on the high ground"
},
{
"r": "ne",
"t": "Early July 2024: giants seen smashing pogies from deep water off Gloucester to inside the bay; mackerel big year even in Vineyard Sound"
},
{
"r": "ne",
"t": "Early July 2024: giants in Mass Bay on small pogy schools at 120 ft; north shore to Plymouth; Plymouth, Scituate area"
},
{
"r": "ne",
"t": "Late July 2025: giants blasting pogies from Fishermans Ledge to Barnstable, but too much bait meant nobody got bit"
},
{
"r": "ne",
"t": "Aug 2025: all giants stuck in one area; bluefin tied to NJ were not present as schoolies"
},
{
"r": "ne",
"t": "Early Aug 2024: Plymouth/Barnstable pogey feeds going off; Middle Bank had life on one side and little on the other"
},
{
"r": "ne",
"t": "Mid-July 2024: Peaked Hill Bar and Middle Bank best for rec fish; lots of pogies inshore off Plymouth"
},
{
"r": "ne",
"t": "Early July 2024: Nauset area drift bite on mackerel; giants off Nauset trolled bars; planers shoots with bars"
},
{
"r": "ne",
"t": "Mid-June 2024: giants three per day off Provincetown; Stellwagen NW and NE corners productive, three size classes at 65, 80 and 105 in"
},
{
"r": "ne",
"t": "Late July 2025: haddock great on the Stellwagen; Atlantic halibut 40 lb at 230 ft east of Middle Bank, behind Stellwagen"
},
{
"r": "ne",
"t": "Oct 2024 Stellwagen: SW corner bite on floaters 30 ft under a balloon on mackerel; bite by 10 am or stay for 3-5 pm; Stony Ledge and Fishermans Ledge off the canal also held fish"
},
{
"r": "ne",
"t": "Oct 2024 Stellwagen/Middle Bank: best bite is in the morning and often over by the end of gray light; just fish whatever area is nearest"
},
{
"r": "ne",
"t": "Oct 2024: shallower Stellwagen high ground gave giants, deeper water gave rec fish; bait sparse on NE/NW corners"
},
{
"r": "ne",
"t": "Early Oct 2024: east of the Cape was quiet; butterfish bite traditionally starts late September under floating sargassum and runs to mid-November; recreational bluefin sporadic"
},
{
"r": "ne",
"t": "Sept 2024: Middle Bank, SE corner of Stellwagen, SW corner: overs and plenty of bait; Pigeon Hill early fall small fish"
},
{
"r": "ne",
"t": "July 2024: Jeffreys full of porbeagles making live bait fishing hard; bait everywhere"
},
{
"r": "ne",
"t": "Early July 2024: northern bluefin delayed by cold water; surface 64 F was rising; giants not snapping yet; biomass of sand eels fattening herring and mackerel on Jeffreys"
},
{
"r": "ne",
"t": "Early July 2025: wreck-size fish with brief surface feeds on pogies behind the Isles of Shoals, then they sound; 200-400 lb jumpers about 120 ft line off Gloucester"
},
{
"r": "ne",
"t": "Late July 2025: wreck-size bluefin mixed with stripers from the Isles of Shoals to Boon Island; Boon Island ledge held fish; Jeffreys gave 100+ in fish; sharks a problem"
},
{
"r": "ne",
"t": "Mid-July 2025: bluefin between Isles of Shoals and Scantum; feed fish are on pogies when they are up north, but bunker in 200 ft can dive away quickly"
},
{
"r": "ne",
"t": "Mid-July 2024: pogy schools moved out; bait 20 ft off bottom needed at Jeffreys/Pigeon Hill; northeast Scantum whale activity for commercial fish; a rec bluefin on stand-up in 140 ft off southern Maine"
},
{
"r": "ne",
"t": "Early July 2024: a mile off Rye on pogies 50-60 in fish; Anderson Ledge steadiest; rec fish follow bait concentration; shoals to Boon best"
},
{
"r": "ne",
"t": "Early July 2024: Sacco to southern Jeffreys 5-mile line out gave commercial-class fish; bait bite on herring and mackerel; haddock strong on north tip of Jeffreys"
},
{
"r": "ne",
"t": "Early Aug 2024: Jeffreys broke wide open one day; Boon Island 75 in on mackerel in 100 ft"
},
{
"r": "ne",
"t": "Mid-Aug 2024: giants spread across Jeffreys; most bites 90-120 ft on mackerel, even better on haddock; haddock stress quickly in 70 F surface water; scaling leader down helped"
},
{
"r": "ne",
"t": "Mid-Aug 2024: Pigeon Hill rec fish on butterfish; half beaks start to show late Aug/Sept"
},
{
"r": "ne",
"t": "Sept 2024: giants feeding deep 100-120 ft with a preference for groundfish bait; squid a favorite; whale activity marks feeds; first strong showing of herring and squid"
},
{
"r": "ne",
"t": "Sept 2024: northern Jeffreys less sharky; Boon Island ledge 140 ft at the lobster trap line along the drop-off; mud hole had good bait"
},
{
"r": "ne",
"t": "Sept 2024: first sustainable wreckfish on Jeffreys by jig and troll; small fish on mackerel; many blue sharks and threshers"
},
{
"r": "ne",
"t": "Early Oct 2024: Jeffreys 64 F water prime for blue sharks; bite expected to improve as water cools"
},
{
"r": "ne",
"t": "Oct 2024: giants on the 30 fm curve on Jeffreys 75-85 in, bites 120-150 ft deep; Pigeon Hill rec fish at 100-150 ft on live mackerel; surface under 60 F cut blue sharks"
},
{
"r": "gen",
"t": "Tilefish: golden and blueline on Hudson, jumbo blueline at Lindenkohl in June 2024; goldens to 25 lb at No Name in Aug 2024"
},
{
"r": "gen",
"t": "Early Aug 2025: yellowfin trips in a fleet: drift anywhere and be patient; fish are everywhere in the fleet area"
},
{
"r": "gen",
"t": "Mahi and bait: floating debris, buoys (those with growth hold more), pots, weeds; mahi retreat inshore and offshore with temperature"
},
{
"r": "gen",
"t": "2025 mahi in canyons were fewer but large, bulls to 29 lb"
},
{
"r": "gen",
"t": "Fall 2024: mahi bigger on average; fish to 20-30 lb would not eat; mahi to 8-10 lb common"
},
{
"r": "gen",
"t": "Swordfish: day drops in canyons, night drift; sword at 3:30 am just over the tip of a canyon, 750 ft bottom, downrod 100 ft off the bottom"
},
{
"r": "gen",
"t": "Swordfish: night spread with baits at 250 and 150 ft; the bite came on the 150 ft bait around 3 am near the thermocline"
},
{
"r": "gen",
"t": "Night chunk bite improves as fall deepens, peaks mid to late September into October, then reverts to a daytime chunk in November; one fish per hour overnight in a Sept 2024 trip"
},
{
"r": "gen",
"t": "Overnight chunk, Aug 2024: 14 bites over seven hours; typical canyon trips just two or three fish on a 16-18 hour run"
},
{
"r": "gen",
"t": "Longfin albacore appear in late summer in canyons and take the spread; albie/false albacore nuisance inshore in Aug"
},
{
"r": "gen",
"t": "Water reading in summer: when SST is flat 76-80 F, use chlorophyll or plankton fronts; plankton front plus temperature break coincide for best odds"
},
{
"r": "gen",
"t": "Avoid green or algal-bloom water; seek blue water"
},
{
"r": "gen",
"t": "Wind shift can change breaks; narrow weather windows this season; persistent southwest wind"
},
{
"r": "gen",
"t": "Giant sharks feeding on bluefin in fleets; sharks eat tuna more as summer proceeds"
},
{
"r": "gen",
"t": "Squid arrival near shore pulls big yellowfin inshore; they were absent in fall 2024"
},
{
"r": "gen",
"t": "Half-beak feeds and butterfish (in sargassum) used to be the fall surface bite for bluefin; both were rare recently"
},
{
"r": "gen",
"t": "Yellowfin tagging scientists unsure about migration path; may be multi-year"
},
{
"r": "gen",
"t": "Crowding: fleets of 100+ boats rarely catch; step away from the fleet"
},
{
"r": "gen",
"t": "Sonar-equipped boats concentrate on featureless bigeye water, which can empty the fish"
},
{
"r": "ne",
"t": "Best setup per satellite analysts: a water-mass boundary (warm meets cool) sitting over good bottom for several days in a row; bait stacks up along it"
},
{
"r": "ne",
"t": "Count of consecutive days an edge has sat over good bottom matters: around 8 days beats 2; by about 10 days the predators and the fleet have found it and it gets squirrelly"
},
{
"r": "ne",
"t": "Giant clockwise eddies form east of Georges Bank and drift west then southwest; one example was about 68 F, 60 miles wide, roughly 160-180 miles east of Nantucket and drifting toward the canyons for weeks"
},
{
"r": "ne",
"t": "The Charleston bump kicks the Gulf Stream offshore and spawns 40-60 mile eddies between Charleston and Hatteras; one sat out front for about a week at Big Rock time"
},
{
"r": "ne",
"t": "Eddies shed off the Gulf Stream south of Hatteras move fast (2-4 mph stream); plan for the feature to be in a given spot only a couple of hours and keep moving with it"
},
{
"r": "ne",
"t": "Leading edges of eddy filaments where blue water is just pushing inshore are the best spots; for a south-moving eddy sit on its southwest corner, for a Gulf Stream eddy sit on its northwest corner"
},
{
"r": "ne",
"t": "Blue marlin did best in blue water coming straight off the Gulf Stream from the south/east; white marlin and tuna did better in the calmer, slower, blended eddy water to the north"
},
{
"r": "ne",
"t": "Marlin want 74 F or warmer and cleaner Gulf Stream water; tuna tolerate blended water over bottom and bait; giant bluefin in spring can be anywhere, including 82 F blue water"
},
{
"r": "ne",
"t": "A half-degree edge can be huge; watch the relative change on the temp gauge, not an absolute number, since the surface warms through the day"
},
{
"r": "ne",
"t": "Green inshore water can heat from 68 to 73-74 F in one day, faster than stable Gulf Stream blue water"
},
{
"r": "ne",
"t": "A big rain can push a green plume 20-30 miles south overnight off the Hudson-to-Hydrographer stretch"
},
{
"r": "ne",
"t": "A day of 4 blue marlin from 5 bites came from a faint weed line on 78-80 F water; calm surface helps you see such features"
},
{
"r": "ne",
"t": "White marlin day (8 for 18 near the 42-200 / outside Wilmington): fish rode in on an incoming current, bites were on the east edge of the fleet pointing into the current; a quieter pocket south with less current but bait and tuna gave another 6 bites"
},
{
"r": "ne",
"t": "Similar surface conditions would be a mid-July pattern; late September fishing was as good as it got that year"
},
{
"r": "ne",
"t": "Hard edge with muddy bay runoff inside and blue water over the southwest corner of the Washington after a couple days of east wind gave 6-8 white marlin per boat"
},
{
"r": "ne",
"t": "Early season: look for blue water buttoned up against cold green; fish are corralled in the warm pocket because the cold side is too cold"
},
{
"r": "ne",
"t": "Fish sometimes just hold in a canyon (e.g. the Washington with pilot whales) no matter how the water moves"
},
{
"r": "ne",
"t": "Water here flows east to west until the Hudson, then northeast to southwest along the 100 fathom line toward Norfolk"
},
{
"r": "ne",
"t": "When no satellite shot is available for days, salinity charts help: higher salinity tracks the blue water"
},
{
"r": "ne",
"t": "Giant bluefin are not bound by depth, temperature or color; one was caught 3 miles off the beach near Oregon Inlet in cold water, and they show up at the New York harbor mouth"
},
{
"r": "ne",
"t": "Bigeye spend most daylight hours below roughly 600-800 ft, so bites are rare and short windows; the big ones live in canyon notches, smaller 80-120 lb packs roam offshore at 300-500 fathoms"
},
{
"r": "ne",
"t": "Different canyons get the big bigeye in different years (Washington one year, Wilmington or Hudson another)"
},
{
"r": "ne",
"t": "Fall: squid boats working about 35 fathoms south of Long Island concentrate yellowfin (limit of 18 in 90 minutes); by October the boats and tuna move to the Hudson, where bigeye bit in 60-90 fathoms drifting behind draggers"
},
{
"r": "ne",
"t": "A squid boat is a good sign; make 10-15 passes from different angles, the bite comes in windows and fish may leave and return hours later"
},
{
"r": "ne",
"t": "Full moon July night trolling about 6 rods in the Hudson area produced 8 bigeye on 12 bites in the dark; moon-bright clear nights are said to be best for night bigeye"
},
{
"r": "ne",
"t": "Tri-State style events give a 135 mile range from Block Island, so the eastern canyons (Hudson/Hydrographer) in the last week of July are very good for yellowfin"
},
{
"r": "ne",
"t": "A deep-water 110-115 lb bigeye bite sat around 800 fathoms just south of Poor Man's"
},
{
"r": "ne",
"t": "Up to 30 white marlin in a day just south of a canyon in clean blue water, while tuna were hard to find"
},
{
"r": "ne",
"t": "Northeast canyons June-August: yellowfin 50-120 lb, bigeye with a nine-over-200 lb trip, white marlin; runs of 120 miles are normal"
},
{
"r": "ne",
"t": "Weather buoys about 85 miles out once held a huge school of ~100 lb bigeye until the buoys were removed"
},
{
"r": "ne",
"t": "Wahoo 70-100+ lb show up in the Northeast on eddy spin-offs of the Gulf Stream; tracking eddies from April and following longline boats is how some teams place"
},
{
"r": "ne",
"t": "Being on the leading edge of where the water is going beats reports; reading water columns, chlorophyll and temperature changes decides which canyon to run to"
},
{
"r": "ne",
"t": "Ocean City sees a short season; runs of about 100 miles for a handful of white marlin bites are normal, e.g. 58 miles to the northwest corner of a canyon, 85 from Cape May"
},
{
"r": "ne",
"t": "A white marlin that jumps and spits squid usually has another fish beneath it; turn back through it"
},
{
"r": "ne",
"t": "Late July-August Ocean City: giant bluefin, eddy water 80-90 miles out; winter swordfish deep drop, giant bluefin off Outer Banks Feb-March, yellowfin in April"
},
{
"r": "ne",
"t": "Cape Cod harpoon fishery: giant bluefin push up in shallow water (60-65 ft off the cape, 60-100 ft) feeding on bunker/pogies in summer starting July"
},
{
"r": "ne",
"t": "Cape fishing is best when it is calm enough for fish to push up and when they feed on pogy balls; a cold harsh winter and early June gave few fish, and feeding came in periods rather than all day"
},
{
"r": "ne",
"t": "A bank on the northeast shelf rises to about 200 ft before dropping off"
},
{
"r": "ne",
"t": "Northeast canyons in early July: bigeye, yellowfin and blue marlin mixed; Bermuda also hot for yellowfin and blue marlin at the same time"
},
{
"r": "ne",
"t": "Mahi caught in cool northern water (about 62 F) are rated better eating than warm-water fish; not a location factor"
},
{
"r": "ma",
"t": "Charleston May is prime blue marlin time; 40-60 mile runs can give 3-7 fish a day, and one day gave 7 blue marlin with a lot of current bites"
},
{
"r": "ma",
"t": "Charleston is a chase-the-water fishery rather than structure: temperature breaks, color edges, and holding over particular depths; around 360 ft is a depth where marlin and sail bites cluster"
},
{
"r": "ma",
"t": "Charleston mahi (20-25 lb) were biting 15-40 per day in early May"
},
{
"r": "ma",
"t": "Charleston ledges for charters, spring: chase the water with mahi and marlin to about 60 miles; ledge runs around 45 miles"
},
{
"r": "ma",
"t": "Charleston seasonality: April-July best, still good August-September, tapering in October"
},
{
"r": "ma",
"t": "August in Charleston: mahi first, wahoo just starting, sails and some blues deeper offshore"
},
{
"r": "ma",
"t": "Sailfish and marlin were still biting in South Carolina in August; a swordfish tournament ran August through mid-September"
},
{
"r": "ma",
"t": "Charleston ledge in late June: bait on the ledge produced tuna and wahoo within an hour, weeds were blowing on the water after several windy days"
},
{
"r": "ma",
"t": "Jacksonville: wahoo are 60-75 miles out depending on the Gulf Stream; the Gulf Stream is closer to St. Augustine than Mayport"
},
{
"r": "ma",
"t": "Jacksonville winter kingfish/wahoo events (about February, north-wind season): schools of bait on top, kingfish and wahoo underneath, diamond-jig small baits and fish them live"
},
{
"r": "ma",
"t": "Jacksonville swordfish: about 110 miles out in around 2000 ft; daytime fish seen on top; nights produce too"
},
{
"r": "ma",
"t": "Outer Banks inlet fishing: yellowfin, bigeye and big wahoo are all within day range; one pass can give a wahoo, the next a pile of bigeye"
},
{
"r": "ma",
"t": "Oregon Inlet bluefin season starts early January with many fish under 73 in; winter temperature breaks and the inlet itself concentrate fish"
},
{
"r": "ma",
"t": "Georgetown/southern SC bottom fishing: grouper season opens May 1; trolling bite is slow until fall when sail fishing improves"
},
{
"r": "sef",
"t": "SE Florida sailfish season runs Nov-April; bites ramp up with cold fronts and north wind; the winter tournaments (January through April) can have record days"
},
{
"r": "sef",
"t": "A hard north wind plus swell plus an outgoing-tide current edge off Palm Beach (Juno ledge) is the recipe for tailing sailfish"
},
{
"r": "sef",
"t": "More current improves the chance of tailing; wind directly against the current helps; a west wind with lots of current can shut it down"
},
{
"r": "sef",
"t": "Purple, fast-moving water with flying fish can still fish; but if the water is moving 3 knots with no bait, move to green"
},
{
"r": "sef",
"t": "Choose current over water color: a good north current covers ground and holds fish, blue water without current has fish bobbing in one spot"
},
{
"r": "sef",
"t": "If a drift or depth does not work, try different depths for a few passes, then cancel that depth"
},
{
"r": "sef",
"t": "Sailfish can show up well offshore (around 500 ft) when the barometer or sea state shifts; before a front they may drift with weed lines"
},
{
"r": "sef",
"t": "Fifteen years ago, September brought steady sails in 1000 ft of water moving north with hawks and sardine schools"
},
{
"r": "sef",
"t": "November: showering ballyhoo can cover the whole ocean from 400 ft inward, which meant good sail fishing"
},
{
"r": "sef",
"t": "Palm Beach fall (Nov-Dec): little bait offshore, slow; coastal species like jacks come inshore"
},
{
"r": "sef",
"t": "Summer sailfish off Palm Beach bite in deeper water, calm, and are easier; winter requires a rough north wind and is colder"
},
{
"r": "sef",
"t": "Skipjack and bonito schools that once fed surface swordfish off Palm Beach are largely gone; baitfish migrate offshore in fall"
},
{
"r": "sef",
"t": "Jupiter ledge produced a 14-for-20 sailfish day when the boat first ran up there"
},
{
"r": "sef",
"t": "Fishing close along the edge: sonar adds little for sails; radar and frigate birds are the key tools (a frigate bird can change the day)"
},
{
"r": "sef",
"t": "October-November: showering ballyhoo sprays in 40-50 ft right off the beach give nonstop sight casting with live ballyhoo"
},
{
"r": "sef",
"t": "In Florida summer, mahi fishing off Fort Lauderdale is run-and-gun along weed lines, throwing jigs or live bait"
},
{
"r": "sef",
"t": "Florida winter trolling dead baits starts in November, all of December and most of January; kites are used spring and summer"
},
{
"r": "sef",
"t": "Keys sailfish season relies on live bait: ballyhoo on the reef in fall and winter, filter-herring/pilchards in spring when sails tail and migrate; live bait catches 30-40 fish to 1-2 on dead bait"
},
{
"r": "sef",
"t": "Keys sail days: fall/winter 10 a day is great, spring 25-30, best ever about 70 when everything lines up; a cold front restarts the bite after summer"
},
{
"r": "sef",
"t": "Keys spring: giant bluefin tailing with sailfish over the reef in about 60 ft; hooked fish run out to 400 ft then return shallow; one 750 lb fish caught in February"
},
{
"r": "sef",
"t": "Keys bluefin cruise the reef in spring near Key Largo with yellowtail baits"
},
{
"r": "sef",
"t": "Key Largo sails: shallow 30-40 ft clear water, spot frigate birds over bait, pitch live baits; in very clear water switch to lighter 20 lb leader after fish refuse 30 lb"
},
{
"r": "sef",
"t": "Keys sails: when sails tail down the Keys in a run, one day gave 67 fish"
},
{
"r": "sef",
"t": "Marathon deep-drop runs: about 165 miles, in 450-1200 ft, drifting for tilefish, queen snapper, wahoo, tuna; overnight trips"
},
{
"r": "sef",
"t": "Key West in late summer: water 90 F even in 20 ft; livewells and pens need sinking to cool bait; a cold snap in 2010 killed bait at Duck Key"
},
{
"r": "sef",
"t": "Bahamas corner (Walker's Cay): winter blue marlin, wahoo up to 82 lb; blue marlin bites 4 for 5 in a day"
},
{
"r": "sef",
"t": "Spring at Walker's Cay: tuna bird piles, dorado and a buoy 100 miles away that produces about 7 of 10 trips"
},
{
"r": "sef",
"t": "Abaco bite was still going in winter and spring; early dates fished better than later"
},
{
"r": "sef",
"t": "Cat Island (Bahamas) April: white marlin, sailfish and blue; April a bit better than May; roughly a billfish a day"
},
{
"r": "sef",
"t": "Long Island/Crooked Island Bahamas in spring: wahoo to 108 lb in the morning then marlin gear"
},
{
"r": "sef",
"t": "Elbow Cay/Abacos in late summer: slow troll along 600 ft to the canyon; bottom fishing fills the box; summer billfish fishing is normally poor"
},
{
"r": "sef",
"t": "Far-side (Bahamas from Florida) yellowfin run April-August, with some as early as mid-March"
},
{
"r": "sef",
"t": "Bimini in June: yellowfin birds found 50+ miles away toward the Northwest Channel; live bait worked after dead bait was ignored"
},
{
"r": "sef",
"t": "Local bait shortages off Stuart-Jupiter: sailfish and mahi follow bait, they will leave if bait is scarce"
},
{
"r": "gom",
"t": "Winter yellowfin sit close to the river mouth where bait pours out; short runs (about 20 miles from the pass), cast-net mullet and pogies, and often the whole fleet holds on one rig"
},
{
"r": "gom",
"t": "East wind pushes bait out of the river and west; different tuna groups 10 miles apart behave differently"
},
{
"r": "gom",
"t": "Winter ledges get sharky; wahoo bite on ledges"
},
{
"r": "gom",
"t": "Winter bait is flushed out of the river and sits near its mouth; the dock is 20 miles upriver, so runs from the dock are long but offshore runs are short"
},
{
"r": "gom",
"t": "Big tuna bite lasted through about mid-February in a prior year"
},
{
"r": "gom",
"t": "Season for Venice yellowfin: mid-late January starts, February-March packed, March fine"
},
{
"r": "gom",
"t": "A good winter day starts at rigs for tuna, then switch to the swordfish grounds if tuna are absent; 200+ lb yellowfin more common now"
},
{
"r": "gom",
"t": "Direct-drop swordfishing works because current is weak; sacrificial rebar weight drops bait right to the bottom; short leaders in about 100 ft; sword depths about 1500 ft"
},
{
"r": "gom",
"t": "Swordfish about 18 miles from South Pass in 1500 ft of water; average sword 120 lb with several bites a day"
},
{
"r": "gom",
"t": "Swordfish marks 600-900 ft up in 1500 ft are often sharks; best is lead in the mud and bait up through the dust cloud"
},
{
"r": "gom",
"t": "Venice lump season is Feb-March; the old salt-dome live bottom rises to about 200 ft; tuna now travel on the shelf, with fish as shallow as 75 ft south of the Chandeleur Islands"
},
{
"r": "gom",
"t": "Winter cold pushes pogies and mullet offshore to warmer saltier water; yellowfin hit them from the shallows; run about 20-35 miles"
},
{
"r": "gom",
"t": "Wahoo to 110 lb can show with the giant tuna in Feb-March"
},
{
"r": "gom",
"t": "Water color and temperature are deceiving off Venice: dirty layers sit over clear water; fish can be below the surface layer; trolling in dirty top water is less effective, so get baits down"
},
{
"r": "gom",
"t": "Summer with no wind, dirty river water drifts offshore: cobalt blue water 70-80 miles out, but tuna not necessarily that far"
},
{
"r": "gom",
"t": "Winter sharks in Feb-March follow tuna/mullet balls; one day 0 for 7 on jumbo tuna"
},
{
"r": "gom",
"t": "Fall (about October): mullet and pogy balls 10-20 miles out with giant yellowfin picking them off, away from the fleet"
},
{
"r": "gom",
"t": "Sharks beef up gear needs in winter; poppers on spinning rods work in Feb-March"
},
{
"r": "gom",
"t": "Live-baiting blue marlin at rigs is productive; baits are gathered on the shelf and chummed offshore to create baitballs"
},
{
"r": "gom",
"t": "Rigs: summer tuna are tough; fall (Sep-Nov) is a favorite time, big fish Oct-Feb"
},
{
"r": "gom",
"t": "Summer yellowfin sparse when bait is the issue"
},
{
"r": "gom",
"t": "Gulf rigs need current: if water is not moving at a rig, move on"
},
{
"r": "gom",
"t": "Rig tactics: marlin pile at one rig (6-7 of 11 blues at one rig), 300-400 lb; teasers and sonar, then fire live bait down on marks"
},
{
"r": "gom",
"t": "Stay at a rig through the major feeding period then move; fish away from crowds"
},
{
"r": "gom",
"t": "Gulf reading: loop current edge, upwellings, chlorophyll; watch eddies near the rigs"
},
{
"r": "gom",
"t": "Gulf bluefin in April-May appear in the northern Gulf"
},
{
"r": "gom",
"t": "If rigs were removed you would fish salinity, temperature, altimetry, chlorophyll and current; rigs just hold the bait where conditions line up"
},
{
"r": "gom",
"t": "The rip off the mouth of the Mississippi where water mixes produces year-round"
},
{
"r": "gom",
"t": "Skip grass patches and color breaks near the river; they are not worth stopping for; go to the rig, then the next rig"
},
{
"r": "gom",
"t": "Green Canyon about 120-150 miles southwest of Venice has many rigs; usually overnight trips"
},
{
"r": "gom",
"t": "Fall bait: mullet rafts push 30-50 miles offshore in fall when river drops and cold hits"
},
{
"r": "gom",
"t": "Blue marlin sit around rigs at overnight trips; trolling plugs works when live bait does not bring bites at the rig"
},
{
"r": "gom",
"t": "Winter wahoo near shore rigs in calm weather"
},
{
"r": "gom",
"t": "Wahoo around rigs and ledges: deep-diving lures; fish the line of current moving through the rig"
},
{
"r": "gom",
"t": "Satellite apps that backdate three weeks of chlorophyll/SST/FSLE give edges even when clouds hide the data; FSLE shows front lines where bait and predators gather"
},
{
"r": "car",
"t": "Puerto Rico light-tackle season runs October through the second week of February; no FADs or structure needed, with up to 20 fish a day seen"
},
{
"r": "car",
"t": "All billfish available in Puerto Rico in-season: sailfish, white, blue, occasional spearfish"
},
{
"r": "car",
"t": "Dominican Republic: November-January had strong reports for several years, sometimes double-digit blue marlin days; sailfish and whites also around"
},
{
"r": "car",
"t": "DR fish are fast and aggressive; the FAD area has very little current, so fish are fully energized"
},
{
"r": "car",
"t": "DR sonar marks sat at 80-150 ft; a shallow thermocline (40-60 ft) is reported to slow fishing"
},
{
"r": "car",
"t": "Barracuda biting teasers/baits was a sign of more blue marlin bites in the DR"
},
{
"r": "car",
"t": "DR runs are windy in the morning (steady 20) and drop off by afternoon"
},
{
"r": "car",
"t": "White marlin from northern and southern loops converge in the DR; the DR may be a nursery for blues and whites"
},
{
"r": "car",
"t": "Isla Mujeres: sailfish season is winter, with fish right out front from mid-December through January; white marlin in spring (March to May moons)"
},
{
"r": "car",
"t": "Isla Mujeres sail fishing can produce 10-15 sails a day; fish started out front near the town"
},
{
"r": "car",
"t": "Edge fishing about 15-16 miles out at Isla Mujeres, a 50 minute run"
},
{
"r": "car",
"t": "Isla Mujeres March moon brought thick fish out front when none could be found north"
},
{
"r": "car",
"t": "St. Thomas: a grand slam day with five or six blues came from a drift overnight with live bait"
},
{
"r": "car",
"t": "Bermuda yellowfin and blue marlin fishing hot in July"
},
{
"r": "cam",
"t": "Costa Rica far FAD about 145 miles out: two good days gave 12 blue marlin, 2 sails and 2 yellowfin on 20 bites; moving to a nearer FAD in rough weather dropped results"
},
{
"r": "cam",
"t": "Costa Rica main season runs about December through May"
},
{
"r": "cam",
"t": "Costa Rica/Panama winter can give 600-1000 billfish October-February"
},
{
"r": "cam",
"t": "Panama winter: first month caught about 450 sails and several marlin on a traveling program"
},
{
"r": "cam",
"t": "Tournaments in Costa Rica are bounded away from FADs, which limits numbers"
},
{
"r": "cam",
"t": "FAD day trips 60 miles out with seven blue marlin bites from ten in four hours; 70-130 fathom depths; sonar finds baitballs"
},
{
"r": "cam",
"t": "FADs still need work to entice a blue marlin off them, same in Costa Rica and the DR"
},
{
"r": "mex",
"t": "Southern Mexican Pacific: black marlin 400-500 lb Dec through May on skipjack baits; tuna year round; a kite fishery for 200 lb tuna January-April about 20-30 miles out"
},
{
"r": "mex",
"t": "Water was 88-89 F in the El Nino year; striped marlin were more common two years earlier when water was 79-80 F"
},
{
"r": "mex",
"t": "Striped marlin bait bites reached 12 of 15; best season November-May; hurricane season after June"
},
{
"r": "mex",
"t": "Cabo events: East Cape July, Los Cabos Offshore in October, and the Black and Blue in the third week of October"
},
{
"r": "mex",
"t": "One very good Cabo day produced 17 striped marlin; stripes were all over the surface; other days were weaker"
},
{
"r": "mex",
"t": "Magdalena Bay stripes: hungry fish gave a day with 121 releases"
},
{
"r": "socal",
"t": "El Nino brought blue marlin and strong striped marlin plus big bluefin and yellowfin to SoCal in fall, including striped marlin at Newport in mid-November and wahoo close to the beach"
},
{
"r": "socal",
"t": "Late summer: stripes crashed live yellowfin on humps, 50 mile runs, dozens of bites for party boats"
},
{
"r": "socal",
"t": "Full moon slows bluefin because they chase squid at night"
},
{
"r": "socal",
"t": "Patty hopping on kelp, humps rising from 3000 ft to 300 ft, lee side of Catalina; sardine bait scarce in El Nino, anchovies abundant"
},
{
"r": "haw",
"t": "Hawaii leeward side: 1000 fathoms is 8-10 miles out, 500-750 fathoms about 5-6 miles, often just outside the harbor"
},
{
"r": "haw",
"t": "Trade winds blow constantly in summer; the west side acts as a shelter like a mini corner; a main pinnacle about 14 miles out can be flat when wind angle is right"
},
{
"r": "haw",
"t": "Blue marlin follow the tuna season and arrive later; stripes are a winter fish; late-season marlin about 200 lb start around September"
},
{
"r": "haw",
"t": "FADs off Honolulu about 18 miles can be fished all day with few boats; yellowfin 40-60 lb late in a year"
},
{
"r": "haw",
"t": "Slow to about six knots in rough water to keep lures in the water"
},
{
"r": "bra",
"t": "Subsurface techniques that worked in Madeira and the Azores failed badly in Brazil on a first trip"
},
{
"r": "bra",
"t": "Brazil: giant blue marlin and daytime surface swordfish in rough conditions; birds are not a tool there"
},
{
"r": "wafr",
"t": "Cape Verde blue marlin fishing from March through August, still good through September, some boats fish all winter"
},
{
"r": "wafr",
"t": "Fish are mostly open water now, 7-8 miles out in 8-10k ft; they used to be on banks with bait; sonar needed"
},
{
"r": "wafr",
"t": "Low numbers mean bigger fish: slow weeks produce 450-750 lb fish"
},
{
"r": "wafr",
"t": "Trade winds fall off at the end of June; July-September is calmer; about 75 percent of the time it is rough"
},
{
"r": "wafr",
"t": "Moon: fish move with moon and current; about three days around the moon are finicky and fish dog baits; not predictable"
},
{
"r": "wafr",
"t": "A tie line, current line and temperature change are visible on the chart and the boat"
},
{
"r": "wafr",
"t": "Omni sonar helps identify marks close to a current line or temperature break"
},
{
"r": "wafr",
"t": "Daytime sight-fishing swordfish prime from 10 am to 4 pm"
},
{
"r": "wafr",
"t": "Madeira in summer is best; Azores also productive in August-September; bait declines mean following bait through the islands"
},
{
"r": "wafr",
"t": "Azores bluefin, bigeye and yellowfin all feed at a spot with huge bird counts and several whale species"
},
{
"r": "wafr",
"t": "Cape Verde to Canaries to Madeira to Azores are likely the same big fish; bigger ones keep moving"
},
{
"r": "aus",
"t": "NSW black marlin: late January-March run of small blacks from 15-100 kg can come down to Sydney Harbour; bait balls south and stripes on the shelf"
},
{
"r": "aus",
"t": "NSW shelf is 10-15 miles out; blue marlin sporadic"
},
{
"r": "aus",
"t": "Fraser Island top end gives shallow black marlin in 2-3 m water over sand"
},
{
"r": "aus",
"t": "Southern bluefin run in cool water, Portland upwelling; dolphinfish at 61 F; fish thick at 59-61 F"
},
{
"r": "aus",
"t": "Marlin prime water 72-73 F; winter 64-66 F water holds yellowfin and southern bluefin at 59-61 F"
},
{
"r": "aus",
"t": "Port Stephens season runs Feb-April; Cairns-area black marlin Sep-Dec; ribbon reefs closed until August"
},
{
"r": "aus",
"t": "Bass Canyon swordfish: bait on bottom at 300 fathoms; calm weather required; wind kills drift"
},
{
"r": "aus",
"t": "Blue marlin troll the drop-off from 100 to 400 fathoms; yellowfin found at 400-800 fathoms; a tuna patch always carries blue marlin; 75 F water in season"
},
{
"r": "aus",
"t": "East Australian current is warming fast and pushing fisheries south"
},
{
"r": "aus",
"t": "Slimy mackerel bait in 30-60 fathoms; sinker drop at the marlin on sonar marks at 45 fathoms"
},
{
"r": "aus",
"t": "Lizard Island October: black marlin on big baits skipped on surface; trip lasted 8 fishing days"
},
{
"r": "aus",
"t": "Galapagos stripes at far humps"
},
{
"r": "aus",
"t": "NZ marlin: Christmas through May; Three Kings Islands best day 8, stripes 250-380 lb"
},
{
"r": "aus",
"t": "Wanganella Bank rises to about 60 fathoms mid-ocean; yellowtail bait; 16 striped marlin in one day"
},
{
"r": "peru",
"t": "Peru marlin season starts about December near Cabo Blanco; stripes 250 lb; surface swordfish with squid and seals; bank edge 200-300 ft with 3000 ft nearby"
},
{
"r": "peru",
"t": "Historic black marlin fishery off Peru/Chile died when Humboldt current alignment and bait failed"
},
{
"r": "gen",
"t": "Billfish follow bait; where bait is missing the fish are not there, regardless of other conditions"
},
{
"r": "ne",
"t": "Giant bluefin charters in the Mass/Cape Cod area run on stripers until early July, then bluefin until about Halloween; some fishing continues into Nov-Dec"
},
{
"r": "ne",
"t": "Bluefin are fished right on the biggest herd of bait (herring is the prize; mackerel matters less); roughly 3 of 4 trips find bait in the same spots they fish"
},
{
"r": "ne",
"t": "Productive bluefin spots are tiny, about 100-yard pockets; within 5 miles there may be around 10 such spots and only 2-3 are hot on a given day"
},
{
"r": "ne",
"t": "Bank edge fished in about 95-130 ft, dropping to 250-300 ft farther out; shifting 75-100 ft or a few feet deeper on the sounder can turn on a bite"
},
{
"r": "ne",
"t": "Anchoring on the edge is tide dependent: the bait must swing over only about a 50-ft stretch of productive bottom, and much of a 6-hour tide is dead"
},
{
"r": "ne",
"t": "Late-season surface temps in the Cape area topped out around 74-77 F on calm bluebird days with no west wind; visibility about 40 ft on a flat sunny day"
},
{
"r": "ne",
"t": "Bluefin bites cluster at slack tide, plus a short 10-15 min window just before peak current or just as a long strong tide starts to ease; strong-tide stretches of 3-4 days sharpen this"
},
{
"r": "ne",
"t": "Stretches of 2-3 hours, whole tides, or whole days can be dead even when fish are present"
},
{
"r": "ne",
"t": "Late August brought very heavy shark pressure; sharks bite all day while tuna come in the windows, so bait management around the windows matters"
},
{
"r": "ne",
"t": "Giants attack from below and will streak up 100+ ft to a bait at night; bites in December darkness came on baits 50-60 ft down"
},
{
"r": "ne",
"t": "Bluefin at a canyon tip were found on a 68-72 F break during a two-day canyon event; the fish was a ~100 inch bluefin on a trolled spread"
},
{
"r": "ne",
"t": "Bluefin also hit trolled baits in about 500-1000 fathoms off the Hudson's southwest corner, and a boil in ~500 fathoms"
},
{
"r": "ne",
"t": "Late June-early July big stripers arrive and bluefin are hooked from small boats near shore; one fish was hooked in ~120 ft and died in ~300 ft after an 8.5-mile, 6-hour chase"
},
{
"r": "ne",
"t": "In October bluefin were being caught from Rhode Island to Nova Scotia at the same time"
},
{
"r": "ne",
"t": "Cape Cod's bluefin habit comes from abundant forage, bottom relief, cold upwellings, the Labrador Current, Gulf Stream proximity, and Nantucket Shoals ending where the cold current ends; fish enter from the east via the canyons and the northern channel"
},
{
"r": "ne",
"t": "White marlin sit on the green side of the water edge, inside the weed line, about 6-7 miles off Nantucket Shoals; they are spooky and need light leader"
},
{
"r": "ne",
"t": "Those whites were found in about 62-65 F green water, as cool as 64 F, near the 25-fathom line, with blue canyon water sometimes pushing in"
},
{
"r": "ne",
"t": "White marlin push in with fingers of warm canyon water in late June-early August, signaled by half-beaks, turtles and sargassum; some years yellowfin and wahoo appeared in 90 ft inside by late June"
},
{
"r": "ne",
"t": "Strong southwest wind patterns (repeated Bermuda highs, 25-30 kt) push blue water and warm-water species far north, even to the north side of the Cape"
},
{
"r": "ne",
"t": "Mola mola and other life hold on an edge where 45-50 F Labrador water meets 65-68 F water"
},
{
"r": "ne",
"t": "Very deep water (900 ft) lies within 25 miles of Cape Cod, so canyon-type species come close"
},
{
"r": "ne",
"t": "Bluefin reached the Cape unusually early in one year (July 2-3), arriving from the east, not from NY/NJ; satellite tags showed they reach the Hudson Canyon within about 3 weeks"
},
{
"r": "ne",
"t": "Early-July fish were being caught within a mile of shore on top in ~125 ft; size classes split by region (smaller north, larger south)"
},
{
"r": "ne",
"t": "Sand eel declines and a mackerel boom shifted bluefin feeding to different spots; areas that held fish years ago can be empty for 20 miles"
},
{
"r": "ne",
"t": "A temperature chart for the Cape area shows ~60s F water against mid-to-high 40s F in July, canyon-like breaks close to shore"
},
{
"r": "ne",
"t": "August fog is common; at a wreck about 35 miles from Chatham, fish marked 50-60 ft down took poppers"
},
{
"r": "ne",
"t": "Birds, whales and radar are used to find fish; marking bait on bottom and mid-column leads to fish"
},
{
"r": "ne",
"t": "Offshore temperature can differ by about 15 F between nearby spots, and tides run hard"
},
{
"r": "ne",
"t": "In one season fish stayed to early November, still 100 miles north, versus leaving around Oct 23-25 the year before"
},
{
"r": "ne",
"t": "Butterfish show Sept to early Nov and influence leader and bait choices"
},
{
"r": "ne",
"t": "A tiny square mile at the corner of a mid-Atlantic canyon can be loaded with tuna while miles around are empty"
},
{
"r": "ne",
"t": "Big bluefin are accessible nearly year-round now, with a winter fishery off the Carolinas and summer/fall in New England"
},
{
"r": "ma",
"t": "A good Ocean City-area blue marlin day came outside a canyon on a temperature break with a grass edge and small break (about 76-78 F, one degree), with scattered grass and dolphin on the weed line; six fish seen by about 2:30 pm"
},
{
"r": "ma",
"t": "Best bluefin and yellowfin days there in late May-June can run 18-24 fish when water is right; east wind pushes the water back"
},
{
"r": "ma",
"t": "A half-degree temperature break shown on a line graph can be productive, and temperature is considered super important"
},
{
"r": "ma",
"t": "A good white marlin day came on a slick calm day: follow a current or bubble edge about 6 miles, plus a small temperature edge with debris; 7 of 9 whites on one such day"
},
{
"r": "ma",
"t": "Calm days with an empty sonar call for running around looking for grass edges; bites also appeared to progress north to south through the fleet"
},
{
"r": "ma",
"t": "White marlin were found on a smaller piece of not-very-green water about 90 miles out in roughly 1200 fathoms behind a canyon"
},
{
"r": "ma",
"t": "Two or three weather events in April-May can decide the season; by September the mid-Atlantic season could be poor"
},
{
"r": "ma",
"t": "A pulse of blended blue water in early June brought fish; after that blue water was scarce"
},
{
"r": "ma",
"t": "An eddy spun off the Gulf Stream 85-90 miles out gave blended (not electric) blue water, produced 3 of 6 whites plus a sailfish, and faded in days"
},
{
"r": "ma",
"t": "Best white marlin fishing in the area normally runs mid-August to mid/late September, though recent Septembers disappointed and July was better"
},
{
"r": "ma",
"t": "White marlin in July can jump on a July moon (10-15 fish) and September is the other peak"
},
{
"r": "ma",
"t": "A white marlin day was won by running past a bait-rich green-water spot to a blue water edge with a degree-and-a-half change and faint grass; four of five whites from 11-1"
},
{
"r": "ma",
"t": "Green water full of bait was not where the whites were; the fish were on the temperature edge"
},
{
"r": "ma",
"t": "A one-day overnighter went to a canyon 60 miles southeast of Ocean City for tuna and dolphin"
},
{
"r": "ma",
"t": "In a poor year the best bluefin/tuna water was far east of Montauk (150 miles)"
},
{
"r": "ma",
"t": "A year with east winds and clear water at a Virginia Beach canyon tip gave huge tuna and dolphin numbers; lobster-pot buoys at the tip held mahi eaten by white marlin"
},
{
"r": "ma",
"t": "Condition-driven: good water reaching a canyon at the Wilmington end can pile up white marlin, but years with decent water have still disappointed"
},
{
"r": "ma",
"t": "In one earlier year whites were easier to catch than tuna by running a canyon near shore (5 miles out)"
},
{
"r": "ma",
"t": "Virginia Beach shallow fishing: small yellowfin and blue marlin on top in about 38-42 fathoms"
},
{
"r": "ma",
"t": "Offshore blue water was expected mainly from the Washington southward in poor years, with water late in the year"
},
{
"r": "ma",
"t": "In the 1980s white marlin years were weak when bait was scarce: tuna are thick when squid are thick, whites when small sardines are thick"
},
{
"r": "ma",
"t": "Whites arrive mid-July through September near Ocean City"
},
{
"r": "ma",
"t": "Good bottom structure and canyons lie to the north; people travel 100 miles to find water"
},
{
"r": "ma",
"t": "Daytime swordfishing in the fall (Oct-Nov) works when blue water is gone; drifting out with bigeye as a bonus"
},
{
"r": "ma",
"t": "A fish-ratio of blue to white marlin was about 1:10 in the good white marlin years and about 1:4 more recently"
},
{
"r": "ma",
"t": "Oregon Inlet season sequence: bluefin to about April, mahi April-May, tuna mid-May to mid-July, marlin July-August"
},
{
"r": "ma",
"t": "The Hatteras current eddies up in front of Oregon Inlet; when it does, early season tuna and later-season white marlin fishing is excellent; eddies were weak in one recent year"
},
{
"r": "ma",
"t": "Best Oregon Inlet mixed billfish depth is around 60 fathoms; blue marlin more often deeper, 100+ fathoms"
},
{
"r": "ma",
"t": "December and early winter have been best for the winter bluefin fishery lately and October seems later"
},
{
"r": "ma",
"t": "The winter bluefin fishery off the Outer Banks runs Feb-March (Oregon Inlet) and fish are 60 ft deep near Morehead in December"
},
{
"r": "ma",
"t": "A 10-12 F temperature break with steam rising is possible just south of Cape Hatteras"
},
{
"r": "ma",
"t": "At Hatteras, tuna come on the green side inside the change and dolphin in blue water; kite fishing in 3 knots of current works"
},
{
"r": "ma",
"t": "Hatteras wahoo fishing can be a heavy bite for about a month in winter (Sept-Nov good for iron) and bluefin and king mackerel fill the cold months"
},
{
"r": "ma",
"t": "Big bluefin sit offshore at 500 fathoms in the dark and also 100 ft deep; sharks very bad on bottom fish in a recent year"
},
{
"r": "ma",
"t": "Blue marlin are caught every month of the year; April-June is best; sailfish into October-December; a fall sailfish tournament once needed 12-15 sails to win"
},
{
"r": "ma",
"t": "Season progression: blackfin tuna and wahoo on the 35-fathom ledge from March; when the mahi show, blue marlin follow; then fish deeper looking for weed lines and temperature breaks"
},
{
"r": "ma",
"t": "Best conditions are a spin-off from the Gulf Stream with a little south tide or none; fishing is poor in 3.5 knots of Gulf Stream current"
},
{
"r": "ma",
"t": "The Gulf Stream edge has sat about 75 miles offshore in recent years, versus about 100-150 fathoms in the past"
},
{
"r": "ma",
"t": "Marlin in May: a good day was 4 of 6 blues; dolphin signal blue marlin"
},
{
"r": "ma",
"t": "Sails were mostly in 1000-1200 ft of water in one year, yet free-jumpers in 80-90 ft near shore; a quad came at 400 ft in mid-July"
},
{
"r": "ma",
"t": "Working far offshore 1200 ft and riding around watching sonar gave 2-3 bites a day; wahoo covered the surface about 120 miles offshore in roughly 2000 ft"
},
{
"r": "ma",
"t": "Strong west wind blows blue water off; green water was poorer; look for blue water with flyers and bait and little northeast tide"
},
{
"r": "ma",
"t": "April-May weather is described as the best in this area; hot by July-August"
},
{
"r": "ma",
"t": "A push of blue marlin in April-June can give 4-5 bites a day; sailfish and whites arrive later in the season"
},
{
"r": "sef",
"t": "Palm Beach-to-Miami sailfish: a sharp blue-to-green edge with blue water pushed tight to the reef under an east-northeast wind makes the best kite bites"
},
{
"r": "sef",
"t": "A north wind is the other classic trigger, but cold and 40 F air with north wind can shut it down"
},
{
"r": "sef",
"t": "Miami sailfish fishing has weakened in winter in recent years; fall has had more bait, small fish and double-digit days; fish have held in Palm Beach more"
},
{
"r": "sef",
"t": "Current coming in is more consistent in the south (Miami) than farther up the coast; ugly green slack water is slow"
},
{
"r": "sef",
"t": "Bluefin pass off Miami in March-April on rough days with hard northeast wind, north swell and blue water pushed tight; they take pitched baits, skipping bonita worked"
},
{
"r": "sef",
"t": "Sailfish on a green/blue edge in about 50-60 ft: in a tournament the winning moves were edges in 50 ft, crisp edge pushing inside a boil, free jumpers; open blue water without an edge or wreck gave few fish"
},
{
"r": "sef",
"t": "Heavy grass in front of the beach hurt one day; fishing an edge was better"
},
{
"r": "sef",
"t": "Charter fishermen note fish don't care about water color if bait and edges are there"
},
{
"r": "sef",
"t": "A defined edge in about 120 ft near a reef line gave fish on kites with a southeast wind; pushing down the edge south with baits kept up"
},
{
"r": "sef",
"t": "Sailfish drop off at night and were never seen near night lights; sharks and bait stock are blamed for weaker fishing"
},
{
"r": "sef",
"t": "In October-November results have been strong lately, December tapers, January and February tough, March improves"
},
{
"r": "sef",
"t": "For wahoo, the Pompano area planer fleet takes wahoo in winter; busy weekends around moon"
},
{
"r": "sef",
"t": "East wind: fish a tide line at an inlet on the outbound tide; SW wind used to be clockwork for certain reefs"
},
{
"r": "sef",
"t": "Sailfish in the spring bite near the sea buoy on slick calm days with good current"
},
{
"r": "sef",
"t": "Blue marlin on high-speed wahoo lures were caught inside 400 ft of water"
},
{
"r": "sef",
"t": "A southern Abaco point with a sheer drop to 1000+ ft held yellowfin and sailfish when wide ground was slow"
},
{
"r": "sef",
"t": "A boat from South Florida found a triple and quad of 100-200 lb blue marlin on the edge in late March; marlin came after a first brief teaser look, then more arrived 15 minutes later"
},
{
"r": "sef",
"t": "Walker's Cay in spring: good fishing, mutton snapper bite and yellowfin; blues roll in; usually calm"
},
{
"r": "sef",
"t": "A cold front in October at Stuart is early; in recent years the first front was January; summer-type bites occur in winter"
},
{
"r": "sef",
"t": "Bahamas April-May can still be rough, with east-southeast winds and 30 knots; outgoing tide through cuts is dangerous"
},
{
"r": "sef",
"t": "Chub Cay area: wahoo run is good; big blue marlin days around moon; tournaments in March-April"
},
{
"r": "sef",
"t": "A Long Island (Bahamas) pinnacle about 11 miles offshore; fish can be found within 3 miles; fewer boats late season (summer)"
},
{
"r": "sef",
"t": "200 lb blue marlin triple raised late afternoon at Long Island; tuna packs draw sharks, which strip hooked yellowfin"
},
{
"r": "sef",
"t": "Walker's Cay area: cold water quiet; marlin at 3000+ ft; wrecks stacked near the bank edge"
},
{
"r": "sef",
"t": "Marlin move fast on a moon-timed bite: crews judge moon by whether the high-volume boats are catching"
},
{
"r": "sef",
"t": "Bluefin pass; mid-winter lumps; a spearfisher bluefin off Florida in Feb"
},
{
"r": "sef",
"t": "Tailing sailfish runs occur in the Keys in April-May and some years in late September, with 10-20 fish days on a calm day"
},
{
"r": "sef",
"t": "Daytime swordfishing occurs in about 1200-2000 ft along the shelf, working long drifts with a few big bites a day"
},
{
"r": "sef",
"t": "Swordfish bites vary through winter; one stretch gave 20 fish in 2 days in December"
},
{
"r": "sef",
"t": "Bigeye tuna and giant bluefin are occasional bycatch on swordfish drops, mostly in the fall"
},
{
"r": "sef",
"t": "Keys billfish also show up around the Christmas period; one boat landed a sailfish and swordfish in a day"
},
{
"r": "sef",
"t": "Heavy sargassum and a soft spring made a poor year; fish come in a late September surge sometimes"
},
{
"r": "sef",
"t": "Blue marlin and wahoo were taken in a Keys spring around wrecks and reefs"
},
{
"r": "gom",
"t": "Venice big yellowfin season: late January through February and into early March, and again early Nov; October-November also busy"
},
{
"r": "gom",
"t": "Typical day: about 20-mile run out a pass, 10-15 miles to the first rig for bait, then 50-80 miles to tuna rigs, roughly 100 miles one way when fish are far offshore"
},
{
"r": "gom",
"t": "Which rigs hold fish depends on temperature, loop current and clarity; a crowded rig can go from hot to dead"
},
{
"r": "gom",
"t": "Yellowfin rarely eat jigs by day; they can be jigged at night; live bait is the key"
},
{
"r": "gom",
"t": "Western Gulf off Tuxpan: marlin season May-Aug/Sept; typically 1 strike a day, and green coastal water cuts marlin fishing; inshore rigs 50-60 m deep"
},
{
"r": "gom",
"t": "Moving rigs about 60 miles out in 3000-4000 ft hold big tuna and blue marlin after they have been there a month"
},
{
"r": "gom",
"t": "A seamount off Tampico rising from 1000-1200 ft to 200-300 ft within half a mile is the marlin spot"
},
{
"r": "gom",
"t": "Winter: swordfish give 1-2 strikes a day on calm days; waves 2-3 ft (good) vs 6-7 ft"
},
{
"r": "car",
"t": "DR blue marlin: October-November best, December-February strong; Cap Cana, Casa de Campo FADs; moon periods"
},
{
"r": "car",
"t": "DR: blue marlin were small (<30 lb) in Cap Cana in the January moon versus bigger at Casa de Campo"
},
{
"r": "car",
"t": "DR: a February moon went dead with dirty water, no bait and no bite at a southern spot; the fleet moved west"
},
{
"r": "car",
"t": "DR: FADs can be 65-70 miles apart and fish shifts; winter rough, grass bad"
},
{
"r": "car",
"t": "DR March-May typical 4-8 blue marlin bites per day off the south coast; January-February still good at Cap Cana"
},
{
"r": "car",
"t": "Mid-October to Nov: marks near a FAD are not always bites; groups 1 mile off the FAD, away from bait, bite better than fish tight on the rope"
},
{
"r": "car",
"t": "Fish can mark at 250-300 ft and still come up to bite in warm uniform water; mark but no bite is common; tide and current timing matter"
},
{
"r": "car",
"t": "Heavy sargassum in summer in the DR can make it unfishable"
},
{
"r": "car",
"t": "A grass-heavy FAD trip offshore: dredges hung over half the time; whites on FADs not out front in 120 ft; Puerto Rican boats fish near shore"
},
{
"r": "car",
"t": "Cap Cana: a rip east of a shallow spot on tide change near 140 ft held bait; days of whites"
},
{
"r": "car",
"t": "St. Lucia: FADs about 6-7 miles west of the marina; fish in 1200-1500 ft; FADs 2-3 miles apart; blue marlin like the shallower FADs while FADs in 4000-5000 ft yield mainly yellowfin"
},
{
"r": "car",
"t": "St. Lucia: a structure about 4 miles inside the FADs held fish; the first week was 5-6 blues a day; best trips Oct-Dec (new moon/full moon)"
},
{
"r": "car",
"t": "St. Lucia channel current can be strong enough to drop trolling speed by half and pull FADs underwater; wind-against-current conditions are bad"
},
{
"r": "car",
"t": "Tobago: shallow (300-400 ft), affected by green river water from the south, so check color and temperature charts; 3-4 marlin shots a day on a great week"
},
{
"r": "car",
"t": "Grenada: reef southwest with wahoo 10-15 per day; birds and big yellowfin; big blues; bait holds fish more than FADs"
},
{
"r": "car",
"t": "Grenada/Tobago season Jan-May; summer up north; Barbados FADs best Nov-Mar"
},
{
"r": "car",
"t": "Windward islands fishing from small boats found temperature breaks with sails and tuna and uncharted FADs; big marlin 25 miles east toward Barbados"
},
{
"r": "car",
"t": "Curacao: blue marlin right out the inlet in 200-250 ft; good Oct-Nov, Dec-Jan; best with current and moon"
},
{
"r": "car",
"t": "Aruba: north side deeper, bigger blues and whites; the south flats and shallows hold sails; west side leeward fishing is best when the current comes from the west, pushing bait to shore (600-1500 ft)"
},
{
"r": "car",
"t": "Bonaire is best in January-February"
},
{
"r": "car",
"t": "Currents have drifted farther offshore; March brings rough seas but dolphin and birds"
},
{
"r": "car",
"t": "Venezuela coast: daily 15-20 white marlin bites, 2-5 blue, 3-6 sails in the good days; offshore stuff 25-30 miles, inshore 15-16 miles"
},
{
"r": "car",
"t": "Turks and Caicos banks 50-60 miles out gave yellowfin, dolphin, wahoo and occasional blue marlin"
},
{
"r": "cam",
"t": "Costa Rica: sea surface temps varied 3 degrees over 5 miles during a tournament; a third consecutive La Nina held water cool (84.5 F instead of 87-88 F); a captain keeps to one spot and returns to it"
},
{
"r": "cam",
"t": "Water holding color farther west helped in that tournament; clean water and a temperature edge matter"
},
{
"r": "cam",
"t": "Blue marlin tend to be bigger toward the ends of Costa Rica (Golfito and Flamingo); fish catches improved after commercial pressure dropped"
},
{
"r": "cam",
"t": "Pacific currents set 2-3 miles per day; the plan moves up current"
},
{
"r": "cam",
"t": "FADs: seven blue marlin by 10:30 am in the rainy season"
},
{
"r": "cam",
"t": "Rainy season (July) FAD trips from the marina work when green water inshore is poor"
},
{
"r": "cam",
"t": "Satellite-tagged blue marlin from Costa Rica and Guatemala mostly stayed in the area for months, sticking to FADs; low oxygen at depth limits diving"
},
{
"r": "cam",
"t": "Panama (Tropic Star): wet season debris lines with floaters held blue marlin, dolphin and sailfish; fish the floater and the line"
},
{
"r": "cam",
"t": "Black marlin on the reef in Nov-Jan; a best day was 3 of 4 on New Year's Day; they also bite in green water if bait is present"
},
{
"r": "cam",
"t": "Pinnacles in 30-50 fathoms; blues also fished along edges in 50-100 fathoms"
},
{
"r": "cam",
"t": "Blue marlin up to a dozen bites a day; moon phases pattern action; end of March gave 5 of 10"
},
{
"r": "cam",
"t": "Coastal debris lines show up in the wet season at river mouths"
},
{
"r": "mex",
"t": "Offshore banks off Baja held enormous numbers of mahi in the summer, with wahoo fishing around them"
},
{
"r": "mex",
"t": "Squid dredge-type teasers needed live bait or lures trolled slowly at Cabo, per a local view"
},
{
"r": "haw",
"t": "Striped marlin at an offshore mud bank (shallow about 100 ft) near Norfolk Island: 23 in a day and a half and 28 in a day, ~300 lb; red bait balls draw them"
},
{
"r": "haw",
"t": "South Pacific islands: trade winds 15-25 knots most days, long runs (35 miles), big sailfish and 500-700 lb blues; marlin around Tonga in 2000 fathoms and an uncharted shallow reef"
},
{
"r": "haw",
"t": "A 14-blue-marlin crossing day from Hawaii toward Fiji trolling straight line; best fish came when slowing under sail"
},
{
"r": "haw",
"t": "Kona marlin move south across the equator, but in La Nina years they stop at the northern equatorial current edge"
},
{
"r": "aus",
"t": "Great Barrier Reef off Cairns: black marlin season to end of November; a boat had 91 bites and 44 fish in 38-40 days"
},
{
"r": "aus",
"t": "Port Stephens: inshore black marlin, shelf striped marlin (10-15 shots a day), blue marlin past the edge; slam possible in one day"
},
{
"r": "aus",
"t": "Big black marlin (950 lb) took a single lure in about 60 m water at Linden Bank near Cairns"
},
{
"r": "aus",
"t": "Qld offshore seamounts hold tuna aggregations in calm weather"
},
{
"r": "aus",
"t": "Southern bluefin and swordfish off Tasmania in 1400-2000 ft near the shelf, closer to land than Florida"
},
{
"r": "wafr",
"t": "Azores blue marlin fish when water is about 71-72 F (22 C); cold water shuts it down; huge bluefin also there; storm-prone"
},
{
"r": "wafr",
"t": "Cape Verde big marlin catch; Bermuda marlin fish often head toward the NE US/Grand Banks then cross to Africa"
},
{
"r": "wafr",
"t": "Bermuda tuna/wahoo uncertain year to year"
},
{
"r": "wafr",
"t": "Weak catches in Ghana-type travel fisheries came with thin fish"
},
{
"r": "med",
"t": "Sardinia event in early July: spearfish, albacore, mahi, bluefin"
},
{
"r": "gen",
"t": "Eddies spun off fast currents retain nutrients and larvae; sailfish spawn in a nearshore eddy off the Keys; spring-summer into early fall"
},
{
"r": "gen",
"t": "East sides of oceans hold the biggest fish due to upwelling and denser prey"
},
{
"r": "gen",
"t": "Marlin gather at seamounts, canyons and FADs where upwelling and shear concentrate prey; hot spots are where the known fishing spots are"
},
{
"r": "gen",
"t": "Tuna and blue marlin keep to warm water layer; with warm water over cold, fish stay up top; mark depth under 150 ft normally"
},
{
"r": "gen",
"t": "A wind shift of 15-20 degrees can move the productive area 70-100 miles; sea surface temperature, subsurface chlorophyll and current direction charts are used for planning"
},
{
"r": "gen",
"t": "Captains who keep notes log wind, moon, tide and sea temperature on good days"
},
{
"r": "gen",
"t": "Daytime swordfish work: swordfish may hold in a narrow area; a captain noted bluefish and other bycatch at 250 ft at night"
},
{
"r": "gen",
"t": "Marlin tend to be first seen at the start of the day and a first bait often gets hit as soon as lines are set"
},
{
"r": "gen",
"t": "Blue marlin on squid dredges can be fished at 8.5-9 knots; artificial dredges allow faster troll"
},
{
"r": "gen",
"t": "Sharks are spooking free jumpers and removing tuna in packs; relevant to bite quality"
},
{
"r": "gen",
"t": "Yellowfin and bluefin catches of night fish are tied to slack tide windows"
},
{
"r": "ne",
"t": "Haddock fishing out of the Gloucester area runs from mid-April to about mid-June over 120-350 ft; tuna only start showing up around mid-June"
},
{
"r": "ne",
"t": "Late-fall (November) bigeye trips to one specific canyon spot work because the fish arrive with the squid draggers; a ~78 inch bigeye came from there"
},
{
"r": "ne",
"t": "Giant bluefin can feed hard for hours on chum, refuse hooked baits, then leave and return roughly six hours later; a live bait sent down to about 200 ft finally got the bite"
},
{
"r": "ne",
"t": "Huge schools of striped bass sit offshore on Georges Bank some seasons, thick enough that baits get eaten by stripers only"
},
{
"r": "ne",
"t": "Long Island day-trip season: stripers in March, bluefin more and more often by mid-April, though May bluefin are unreliable (fog, fish there a few days then gone)"
},
{
"r": "ne",
"t": "Bluefin settle in solidly from mid-June to early September on the roughly 30-fathom curve where sand eels concentrate; they stay as long as the eels do"
},
{
"r": "ne",
"t": "Yellowfin replace bluefin around mid-July (one year on July 4th, another year not at all) and bite through October with dozen-fish days"
},
{
"r": "ne",
"t": "Jigging for tunas only works to about 240 ft; the 180-240 ft band is where sand eels, yellowfin and bluefin stack up, so canyon runs only when a topwater bite is known"
},
{
"r": "ne",
"t": "Inshore bluefin sit in low-60s to low-70s F water into July; once it warms to the high 70s they clear out"
},
{
"r": "ne",
"t": "Sept to early Oct false albacore, then stripers/blues, then a short December bluefin run of fish migrating south past New York a few miles off the beach; those fish are hard to get to eat"
},
{
"r": "ne",
"t": "A Gulf Stream eddy that breaks off and drifts inshore brings almost purple water; white marlin were hooked on topwater plugs in about 220 ft there"
},
{
"r": "ne",
"t": "Giant bluefin held within about a 10-mile area for two months in murky, brown inshore water loaded with bunker; clean blue water was not needed"
},
{
"r": "ne",
"t": "Eddies spun off the Gulf Stream, ideally warm blue water ringed by cooler green water, drive where canyon boats run (up to 100-130 miles out of Montauk/Ocean City)"
},
{
"r": "ne",
"t": "Montauk-based canyon boats mostly troll; night bigeye bite has faded in recent years, daytime chunking takes over late Oct to Dec"
},
{
"r": "ne",
"t": "Mid-summer into August is usually the strongest canyon bigeye period; big bigeye sit tight on one small spot and can draw 200 boats overnight"
},
{
"r": "ne",
"t": "Tournament bigeye boats work the corners of canyons and fight over the same few spots"
},
{
"r": "ne",
"t": "Satellite shots from Hatteras north show big cold-core eddies coming down from the north; marlin seem to ride in them once south of the Hudson"
},
{
"r": "ne",
"t": "In spring (May), steady water above about 60 F is enough; the fish live near bottom in the deep scattering layer eating squid and a warm eddy overhead matters more than a specific temperature"
},
{
"r": "ne",
"t": "White marlin tend to arrive around the September moon between Hatteras and the Hudson; mid-June with a moon and an eddy lined up can be superb"
},
{
"r": "ne",
"t": "Recent years shifted the fishery: May-June strong, July/August/early September weak, tuna in nearly every month"
},
{
"r": "ne",
"t": "Blue marlin can sit in the dirty-water change line where squid congregate; big ones often hold on that edge rather than in clean oceanic blue"
},
{
"r": "ne",
"t": "Sargassum shows up in the Northeast only after big late-August storms"
},
{
"r": "ne",
"t": "Bigeye over canyon edges bite three to five at a time, 150-250 lb; nights can be a long wait for one bite"
},
{
"r": "ne",
"t": "Daytime swordfish drops in canyons around 1,700 ft need only a pound or two of lead when there is no current; same spots reproduce every year (squid and mud bottom)"
},
{
"r": "ne",
"t": "Eddies from north bring cold water alongside Gulf Stream water, giving a setup where big blue marlin live; the fishery is under-targeted"
},
{
"r": "ne",
"t": "Tiles (golden and blueline) and sea bass can be caught at the canyon corner about 60 miles out in 300-500 ft with the boat stemming the current"
},
{
"r": "ma",
"t": "Ocean City boats routinely run 80-110 miles, fish \"water\" (edges, blue water, eddies) more than structure, and run main season from mid-June to October (some years from mid-May)"
},
{
"r": "ma",
"t": "Best bigeye setup: northeast corners and notches of canyons with bait over a steep ledge, with pilot whales a sign; no strong current so patterns repeat; stay and grind"
},
{
"r": "ma",
"t": "A year with splotches of blue water pushing in from the east is generally a decent season; 2016-2019 lacked it and tuna fishing was poor"
},
{
"r": "ma",
"t": "One year the best fishing meant staying on the cold side of a break and following it west for about 50 miles each day"
},
{
"r": "ma",
"t": "Keeping a daily log with a satellite screenshot and what was caught helped identify repeat conditions"
},
{
"r": "ma",
"t": "On a tournament last day, a run north found cold green water with bait that was dead; a further 15 miles southeast produced a grass edge and a temperature break where fish were"
},
{
"r": "ma",
"t": "Boats still prefer pretty blue water with current and bait, but white marlin do bite in green water; when conditions are poor, find the best current/bait or work a wreck"
},
{
"r": "ma",
"t": "Blue water starts pushing in around July; a July moon was expected to help; tuna tournaments end then focus turns to billfish"
},
{
"r": "ma",
"t": "Late August through September an eddy rolling down from the north can give very good white marlin fishing near Ocean City"
},
{
"r": "ma",
"t": "Norfolk Canyon area: yellowfin to ~80 lb but heavy shark losses; moving to blue water further offshore produced white and blue marlin in the evening"
},
{
"r": "ma",
"t": "Dolphin fishing around lobster-pot buoys/pots is very strong in summer; cold-water eddies off the beach bring clean-water pelagics inshore"
},
{
"r": "ma",
"t": "Outer Banks (Oregon Inlet): bluefin and yellowfin start in March; cold fronts that cool the water kill the yellowfin bite"
},
{
"r": "ma",
"t": "Oregon Inlet below the \"point\" you are in Gulf Stream conditions (current, blue water, flying fish); above it can be calm green water with fish too"
},
{
"r": "ma",
"t": "Oregon Inlet year: big gaffer dolphin in spring shrinking through summer; blue marlin from May-June; dolphin and marlin Aug-Sep; tuna again Oct-Nov"
},
{
"r": "ma",
"t": "Grass lines found mid-spread can switch the day from tuna to dolphin to blue marlin"
},
{
"r": "ma",
"t": "Giant bluefin charter season out of the Carolinas starts around Feb 1"
},
{
"r": "sef",
"t": "Palm Beach sailfish season runs about Nov 1 to May 31; April bite in Miami area is reliable; Keys tailing may or may not happen and can occur as late as June"
},
{
"r": "sef",
"t": "Sailfish pushes historically followed strong cold fronts in Dec-Jan; recent years show weaker fronts, fewer December fish, and May-June as the best months"
},
{
"r": "sef",
"t": "Tournament sailfishing in January favored cold, rough, easterly-blown days that make the fish feed"
},
{
"r": "sef",
"t": "Tailing sailfish that are dark blue-black are hungry and eat; gray-colored fish are not feeding and ignore baits"
},
{
"r": "sef",
"t": "Off Stuart, summer sailfish catches (July-August) can exceed December-January catches; wrecks and bottom structure hold bait"
},
{
"r": "sef",
"t": "Day-two winning fish in one Jupiter tournament came from a purple-blue edge offshore; day one fish came from green water off Lake Worth with little surface activity"
},
{
"r": "sef",
"t": "Dead-bait trolling is the Stuart/Palm Beach approach; live bait takes over south of that line and when water is clear and shallow"
},
{
"r": "sef",
"t": "Sonar tests in 200-250 ft off the Stuart area worked less well than past 100 fathoms"
},
{
"r": "sef",
"t": "Wintertime sailfish can show in 15 ft of water with ballyhoo, in schools that move quickly through"
},
{
"r": "sef",
"t": "Sailfish-to-blue-marlin transition: a big blue marlin line-up sometimes shows in January off Palm Beach, and giant bluefin move down the Keys in winter"
},
{
"r": "sef",
"t": "Bahamas (Cat Island, Crooked Island) blue marlin fishing is best fished tight to the edge and structure; spring is the favored season"
},
{
"r": "sef",
"t": "Staniel Cay area: a modest current edge gave two blue marlin in one day to a captain who was told there were none"
},
{
"r": "sef",
"t": "Bahamas spring tournaments can produce long weather-limited runs (small-boat 5 mile crossings in 10 ft seas)"
},
{
"r": "sef",
"t": "Best Keys sailfish conditions are a hard northeast or east wind with the current running against the wind (\"tailing\" water)"
},
{
"r": "sef",
"t": "A 70+ sailfish day happened south of Islamorada/Marathon area after a wind-driven condition pushed up the chain; fish appeared as soon as the reef was crossed, with a lull at the tide change and a restart when the tide settled"
},
{
"r": "sef",
"t": "Sailfish packs travel the coast within days, so reports from up the coast tell you when they will arrive; a north wind pushes them south"
},
{
"r": "sef",
"t": "Late-winter bites with purple water, east-running current and big bait balls draw sails to specific shoals"
},
{
"r": "sef",
"t": "Wave of bluefin seen off the Keys on kites some winters; bait nervousness gave a warning before a very large fish ate"
},
{
"r": "sef",
"t": "Reef-edge bait with frigate birds low over the schools is the sign; the birds track sailfish pushing bait onto the reef"
},
{
"r": "sef",
"t": "Pocket good only after a couple of days of southeast wind"
},
{
"r": "sef",
"t": "The big mid-April sailfish day (64 fish) varied by year; peak can be March, April or May depending on the migration timing"
},
{
"r": "sef",
"t": "Powder-blue, northeast-pushing current water moving onto the reef drew an all-day sailfish bite one April"
},
{
"r": "sef",
"t": "Fall (Oct-Dec) sailfish in ~20 ft water on the shoals off Key Largo, found by watching frigate birds; later in the season fish slide to Islamorada"
},
{
"r": "sef",
"t": "Sharks near live baits can make sailfish spook off; a late bite (May 31) produced 22 of 30 hooked"
},
{
"r": "gom",
"t": "Gulf blue marlin are fished with live bait around oil rigs and, more recently, a few FADs on bottom structure; runs of 100-200 miles with an overnight start are normal"
},
{
"r": "gom",
"t": "Bait is the main limit; catching it in the dark before dawn at the first rig is critical (first boat there gets the bait)"
},
{
"r": "gom",
"t": "Blue marlin rarely bite at night; one or two night hookups heard of in over 20 years"
},
{
"r": "gom",
"t": "Swordfish buoy gear is fished in 1,600-1,800 ft with baits 100-300 ft down"
},
{
"r": "gom",
"t": "Bite windows at a rig often start suddenly around 10:30 AM after hours of marked, non-biting fish; a rise in current, small tunas popping and bait on top signals it. Cause unclear (tide, moon, current)"
},
{
"r": "gom",
"t": "Sailfish and billfish bites at Abaco events turn on mid-morning for the whole fleet, then shut off for a few hours"
},
{
"r": "gom",
"t": "Fish marked on FADs are not always willing; marked shallow fish bit readily, and with many FADs you do a few passes then move on"
},
{
"r": "gom",
"t": "Late summer (Aug-Oct) white marlin show 30-40 miles off Orange Beach, with a six-week stretch of 6-8 shots a day"
},
{
"r": "gom",
"t": "The Gulf has little bottom structure (a few named edges and a canyon-like spur), so charts of altimetry and currents guide the fishing"
},
{
"r": "gom",
"t": "Moving 6-7 miles to another rig and re-setting often restarts the bite"
},
{
"r": "gom",
"t": "Texas: deep rigs in 5,000-10,000 ft for blue marlin and tuna, and the ledge at 100 fathoms to 1,500-2,000 ft; inshore rigs run dredges"
},
{
"r": "gom",
"t": "Texas peak is July through early September, up to a dozen billfish on a good day"
},
{
"r": "gom",
"t": "Deep rigs give bigger fish but fewer bites; inshore rigs give more bites (whites and sails)"
},
{
"r": "gom",
"t": "Bluefin tuna in Texas are typically a March-April fishery, gone by May"
},
{
"r": "gom",
"t": "Rig fishing from Destin: closest rigs about 100 miles, cluster at 120 and 160 miles, Green Canyon farther"
},
{
"r": "gom",
"t": "A giant blue marlin was seen riding a swell on a ledge inshore of the first rigs"
},
{
"r": "car",
"t": "Venezuela season runs roughly June to November/December; spring blue marlin fishing there is a well-kept secret"
},
{
"r": "car",
"t": "Winter water under about 78 F brings big yellowfin; when it warms to about 79.5 F and turns blue the marlin show up"
},
{
"r": "car",
"t": "A Venezuelan bank drops from 150 to 1,000 ft quickly; fish a bit away from the edge to avoid barracuda and wahoo; green cold water pushing in brings wahoo"
},
{
"r": "car",
"t": "Venezuela blue marlin November-December with birds and yellowfin on top; keep heavy gear ready"
},
{
"r": "car",
"t": "DR south coast white marlin fishing in 40-60 ft in April-May, 12-for-12 days; sailfish Jan-Feb with cold fronts and rough seas"
},
{
"r": "car",
"t": "FADs off Casa de Campo sit about 15-17 miles out; they swing around with the current by up to 1,500 ft or more, and the current can submerge them for days"
},
{
"r": "car",
"t": "Casa de Campo FAD fishing lasted through February; with more FADs and fewer storms, fish stay"
},
{
"r": "car",
"t": "Typical FAD pattern: bait about 100 yards down-current of the FAD, fish another 100-300 yards beyond; when surface and deep currents differ, bait leaves the FAD and fishing is on/off"
},
{
"r": "car",
"t": "Backside of the moon has been better for DR fishing for the past year and a half; front of the moon somewhat good"
},
{
"r": "car",
"t": "Magic sonar depth is around 200-240 ft; fish at that depth come straight to dredge/chain"
},
{
"r": "car",
"t": "Take notes on which FADs held fish and which way the current ran"
},
{
"r": "car",
"t": "Punta Cana FADs hold some larger summer fish (~300 lb)"
},
{
"r": "car",
"t": "Juvenile blue marlin showed up in a December day in the DR (25 fish)"
},
{
"r": "car",
"t": "Puerto Rico: January proved an outstanding blue marlin month; fishing is planned around moon and weather"
},
{
"r": "car",
"t": "St. Thomas has long been a summer moon fishery with large blues (400 lb class) and fewer bites than DR"
},
{
"r": "car",
"t": "Grenada: wintertime (Dec-March) best; fish 5-20 miles out in 6,000-8,000 ft; sails and blues share the same water; chase bird piles"
},
{
"r": "car",
"t": "Grenada: balling bait is brief; in deep water bait balls disappear after 20-30 minutes; 25 sail bites a day is very good"
},
{
"r": "car",
"t": "Island blue marlin mostly follow currents and chlorophyll; one trip had blues on full-moon green water with heavy current at a FAD"
},
{
"r": "car",
"t": "Troll slow in Grenada but fast in DR; every island has different norms"
},
{
"r": "car",
"t": "Curacao: a small hump about a mile off the south coast produces fish; yellowfin there bite 4-6 AM and want baits far behind the boat"
},
{
"r": "car",
"t": "Tobago-area bay fishery is April-May; a tournament bite died when the water greened up"
},
{
"r": "car",
"t": "Japan (Yokohama/Okinawa) has a warm current with strong blue marlin fishing"
},
{
"r": "cam",
"t": "Costa Rica sailfish season about seven months with blue marlin and tuna; blue marlin FAD/seamount fishery year-round, best June-September"
},
{
"r": "cam",
"t": "Seamount buoys need about two months to gather bait; deploy Jan-March to be fishing by May"
},
{
"r": "cam",
"t": "Seamounts rise from about 10,000 ft to tops around 1,400-2,800 ft"
},
{
"r": "cam",
"t": "Two opposing circulations produce unpredictable curved drifts; more current means better fishing"
},
{
"r": "cam",
"t": "Best days 20-34 blue marlin; mostly small juveniles of tuna, bonito and dorado around the buoy"
},
{
"r": "cam",
"t": "Late June into July the FADs fire, 20-40 fish days common in the summer; December-January only 5-10 shots"
},
{
"r": "cam",
"t": "Floating logs 80-100 miles out loaded with bait and fish are a major target; bonito/skipjack on planers as bait"
},
{
"r": "cam",
"t": "Pacific sailfish/blue marlin season picks up in January; March-April tuna arrive, then marlin follow; trash lines and floaters hold sails and blues"
},
{
"r": "cam",
"t": "A circuit of Jan-Aug in Costa Rica then Cabo from mid-August is common"
},
{
"r": "cam",
"t": "Panama in winter produced about 450 sails in a first month"
},
{
"r": "cam",
"t": "Guatemala late January-early February gives 10-40 sail bites a day"
},
{
"r": "cam",
"t": "Black marlin hold on the Hannibal Bank reef in March-April with tuna"
},
{
"r": "cam",
"t": "Peru coast where the Humboldt and Ecuadorian currents meet holds big bills and big striped marlin"
},
{
"r": "mex",
"t": "Cabo programs fish September through June; black marlin end Oct-Nov, striped marlin and tuna winter-spring"
},
{
"r": "mex",
"t": "Striped marlin sight-casting from the bow is best late fall through spring as water cools"
},
{
"r": "mex",
"t": "Striped marlin float and tail in the wind in the afternoon after eating squid in the morning; green water, wind lines, shear lines and break points are the setups"
},
{
"r": "mex",
"t": "Dredge fishing beats live bait on days when the fish aren't floating; when floating, live baits equalize"
},
{
"r": "mex",
"t": "Magdalena Bay: first good day mid-Sept to Oct 1 starts a run that lasts to Thanksgiving"
},
{
"r": "mex",
"t": "Yellowfin and bigeye bite in May-June in the area"
},
{
"r": "mex",
"t": "Black marlin sit on shallow stones and rocky structure in 100-250 ft; a hurricane blowing out the water (green, heavy current) ruined a tournament"
},
{
"r": "mex",
"t": "Sea of Cortez: in May a first-day bite in green water around 300 fathoms just outside the 100-fathom line; sails and stripes came on a 100-120 ft pocket when the water cleaned up and bait pushed in; fish through July"
},
{
"r": "mex",
"t": "The pocket was 55 miles from the marina; Mag Bay has no fuel dock so boats anchor out"
},
{
"r": "mex",
"t": "In the Pacific, if no activity is visible on the surface it usually isn't happening, though one big day came with no birds or bait, just known tuna depth"
},
{
"r": "mex",
"t": "Water 2.5 F warmer blue and the cold green 50-fathom water two distinct areas each fished well"
},
{
"r": "mex",
"t": "Southern California bluefin season is spring through fall (strongest summer-fall); runs from 5 to 120 miles one way over layered banks"
},
{
"r": "mex",
"t": "2014-15 El Nino brought blue marlin and wahoo to SoCal; warm cycles correlate with bluefin return"
},
{
"r": "mex",
"t": "Bluefin winter 100-200 miles south of the border; Mexican quotas fill by January"
},
{
"r": "mex",
"t": "In Cabo, boats are on the water at 5 AM to catch bait in the dark; being first on the bait school is decisive"
},
{
"r": "aus",
"t": "Cairns season Sept-early Dec; charters run changeovers at the north end, fish Lizard Island region in Oct and early Nov, then move south to Opal Ridge and Linden Bank"
},
{
"r": "aus",
"t": "Outer reef is about 33-35 miles from the mainland; plan to bait fish inside the reef and fish deep water outside"
},
{
"r": "aus",
"t": "The best water is purple-blue ocean water pushed hard onto the reef edge by current from the north opposing the southeast trade; whale sharks indicate it"
},
{
"r": "aus",
"t": "September and October are windier; fish north of Lizard where the reef curves west for lee"
},
{
"r": "aus",
"t": "Big black marlin season peaks Oct into early Nov; a week can mean one or two fish, depending on moon and tide"
},
{
"r": "aus",
"t": "Typically 5-6 fish over 1,000 lb are caught in a good 70-90 day season"
},
{
"r": "aus",
"t": "A zone is trolling-only Sept-Dec under reef park rules"
},
{
"r": "aus",
"t": "In the off season boats move to Port Stephens for striped marlin of 150-200 lb"
},
{
"r": "aus",
"t": "Fishing starts late morning (9:30-10) because bait and visibility on the reef take time"
},
{
"r": "ma",
"t": "Redfish tailing on flood tides needs about a 5.3-5.4 ft tide in summer; as marsh grass grows tall, winter fish need roughly 6.5 ft; fish are catchable year-round, bigger fish Sept-Nov"
}
];
