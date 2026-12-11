"""Builds Breakline's search guide pages into the site root. Re-run after editing: python seo/build.py

Written for both search engines and AI answer engines (GEO): every page opens with a short, quotable answer,
uses real numbers from the app itself (the species temp table is read straight out of app.js, so it never
drifts from what the picks use), carries Article + FAQPage + BreadcrumbList structured data and a visible
"Updated" date, and links to its sibling guides. Also writes llms.txt and refreshes the sitemap.
"""
import html
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = 'https://www.breaklinefishing.com'
UPDATED = '2026-12-05'
UPDATED_TXT = 'December 5, 2026'
# pages revised since: slug -> (date, text)
REVISED = {k: ('2026-12-10', 'December 10, 2026') for k in ('fish-water-temperature-chart', 'bottom-fishing-charts')}
REVISED['gulf-rig-fishing-map'] = ('2026-12-11', 'December 11, 2026')

# ---------- species table straight from app.js ----------
src = open(os.path.join(ROOT, 'app.js'), encoding='utf-8').read()
block = src[src.index('const SPECIES = {'):src.index('const REGION_OK')]
SP = []
for m in re.finditer(r"^\s{2}(\w+): \{ label: '([^']+)', ocean: ([^,\]]+\]?|'[^']+'),(.*)$", block, re.M):
    key, label, ocean, rest = m.groups()
    t = re.search(r"\bt: \[(\d+), (\d+), (\d+), (\d+)\]", rest)
    if not t:
        continue
    bot = re.search(r"\bbot: \[(\d+), (\d+), (\d+), (\d+)\]", rest)
    SP.append(dict(key=key, label=label, ocean=ocean, t=[int(x) for x in t.groups()],
                   bot=[int(x) for x in bot.groups()] if bot else None,
                   inshore='inshore: true' in rest, bottom='bottom: true' in rest))
deep = src[src.index('const DEEP = {'):src.index('for (const [k, v] of Object.entries(SPECIES)) Object.assign')]
for s in SP:
    m = re.search(r"\b%s: \{ bot: \[(\d+), (\d+), (\d+), (\d+)\]" % s['key'], deep)
    if m and not s['bot']:
        s['bot'] = [int(x) for x in m.groups()]
ATL = [s for s in SP if 'atl' in s['ocean'] or 'both' in s['ocean']]


def sp_rows(rows, bottom=False):
    out = []
    for s in rows:
        a, b, c, d = s['t']
        cells = [f"<td>{html.escape(s['label'])}</td>"]
        if bottom:
            ba, bb, bc, bd = s['bot'] or s['t']
            cells += [f'<td><b>{bb}-{bc}°F</b></td>', f'<td>{ba}-{bd}°F</td>']
        else:
            cells += [f'<td><b>{b}-{c}°F</b></td>', f'<td>{a}-{d}°F</td>']
        out.append('<tr>' + ''.join(cells) + '</tr>')
    return '\n'.join(out)


def table(head, rows):
    return f'<div class="tw"><table><thead><tr>{"".join(f"<th>{h}</th>" for h in head)}</tr></thead><tbody>\n{rows}\n</tbody></table></div>'


off = [s for s in ATL if not s['inshore'] and not s['bottom']]
bot = [s for s in ATL if s['bottom']]
ins = [s for s in ATL if s['inshore']]
pac = [s for s in SP if s not in ATL and not s['inshore']]
for s in pac:
    if any(o['label'] == s['label'] for o in ATL):
        s['label'] += ' (Pacific)'

TEMP_TABLES = (
    '<h2>Offshore species</h2>' + table(['Species', 'Best surface temp', 'Fishable range'], sp_rows(off)) +
    '<h2>Bottom species (bottom temperature)</h2><p>Bottom fish care about the water on the bottom, not the surface. These are bottom-temperature windows.</p>' +
    table(['Species', 'Best bottom temp', 'Fishable range'], sp_rows(bot, True)) +
    '<h2>Inshore species</h2>' + table(['Species', 'Best water temp', 'Fishable range'], sp_rows(ins)) +
    '<h2>Pacific and other oceans</h2>' + table(['Species', 'Best surface temp', 'Fishable range'], sp_rows(pac))
)

# ---------- pages ----------
# Each page: title, desc, h1, answer (the quotable short answer), body (html), faq [(q, a)], related [slugs]
PAGES = {}

PAGES['how-to-read-sst-charts'] = dict(
    title='How to Read SST Charts for Offshore Fishing · Breakline',
    desc='How to read a sea surface temperature (SST) chart for fishing: what the colors mean, how to spot a temp break, why clouds leave holes, and how to combine SST with color, altimetry and depth.',
    h1='How to read an SST chart for fishing',
    answer='An SST (sea surface temperature) chart colors the ocean by water temperature. For fishing, the colors matter less than the <b>edges</b>: look for a temp break, where the temperature changes 1-2°F or more within a mile or two, in the temperature range your target species likes, near structure like a canyon wall or the 100-fathom line. Bait and predators stack up on those edges.',
    body='''
<h2>1. Read the scale first</h2>
<p>Every SST chart has a color scale. Find your species' temperature window on it (the <a href="/fish-water-temperature-chart">fish water temperature chart</a> lists them) and note which colors that covers. On Breakline the scale auto-fits to the water you are looking at, so a 2°F change shows as a clear color step instead of one flat blue.</p>
<h2>2. Find the breaks</h2>
<p>A temp break is a line where warm and cool water meet. On the chart it looks like colors bunched tightly together. The tighter the bunching, the stronger the break. As a rule of thumb:</p>
<ul>
<li><b>Under 0.5°F per mile:</b> gradual change, usually not worth a detour.</li>
<li><b>About 1°F per mile:</b> a real break. Worth trolling along.</li>
<li><b>2°F or more per mile:</b> a hard break. These often hold bait, birds and weed.</li>
</ul>
<p>Breakline outlines breaks automatically and shows the strength in degrees per mile, so you do not have to judge color bunching by eye.</p>
<h2>3. Check how old the reading is</h2>
<p>Satellites cannot see water temperature through clouds. A chart is a mix of readings from different times, and a "clear" patch can be a day or two old. Three kinds of SST data, from freshest to most complete:</p>
<ul>
<li><b>Hourly geostationary (GOES-19):</b> a new look every hour, coarser (about 2 km). Best for seeing what the water is doing today.</li>
<li><b>Polar-orbiting passes (VIIRS and others):</b> sharper (about 750 m), a few passes a day, holes where it was cloudy.</li>
<li><b>Composites and cloud-free blends (like NASA's MUR):</b> no holes, but averaged over a day or more, so edges get softened.</li>
</ul>
<p>Use the hourly or pass data to find today's edge and the composite to see the big picture under the clouds.</p>
<h2>4. Add the other layers</h2>
<p>Temperature alone is half the picture. Fish the spots where several things line up:</p>
<ul>
<li><b>Chlorophyll (water color):</b> a blue-to-green edge marks where food-rich water meets clean blue water.</li>
<li><b>Altimetry (sea surface height):</b> shows warm and cold eddies even under clouds. Fish the edges of eddies, not the middle.</li>
<li><b>Currents:</b> breaks where currents push water together collect bait and weed. See <a href="/weedline-sargassum-map">weedlines</a>.</li>
<li><b>Depth:</b> a break that crosses a canyon or the shelf edge is better than one over flat bottom. See the <a href="/mid-atlantic-canyons">Mid-Atlantic canyons</a>.</li>
</ul>
<h2>5. Plan the run</h2>
<p>Pick two or three spots inside your fuel range, ranked, so you have a plan B if the first edge has moved. Edges drift several miles a day, and faster near the <a href="/gulf-stream-chart">Gulf Stream</a>.</p>
''',
    faq=[('What does SST stand for?', 'Sea surface temperature: the temperature of roughly the top millimeter to meter of the ocean, measured by satellites.'),
         ('What is a good temp break for fishing?', 'About 1°F per mile is a real break; 2°F or more per mile is a hard break that often holds bait. It matters most when it falls inside your species\' temperature range and crosses structure.'),
         ('Why does my SST chart have black or blank patches?', 'Those are clouds. Satellites measure water temperature with infrared light, which clouds block. Use a cloud-free blend, a multi-day composite or altimetry to see under them.'),
         ('How often are SST charts updated?', 'The GOES-19 geostationary satellite scans every hour. Polar-orbiting satellites pass a few times a day. Cloud-free blends update once a day.')],
    related=['fish-water-temperature-chart', 'gulf-stream-chart', 'weedline-sargassum-map', 'fishing-chart-glossary'],
)

PAGES['fish-water-temperature-chart'] = dict(
    title='Fish Water Temperature Chart: Tuna, Marlin, Mahi, Snapper and More · Breakline',
    desc='Preferred water temperatures for 40+ saltwater species: yellowfin, bluefin, bigeye, mahi, wahoo, marlin, sailfish, swordfish, snapper, grouper, tilefish, sea bass, striped bass, redfish and more.',
    h1='Saltwater fish water temperature chart',
    answer='Most offshore pelagics want warm water: mahi and white marlin about <b>73-84°F</b>, blue marlin about <b>75-84°F</b> and yellowfin tuna about <b>71-84°F</b>, with bluefin tuna much cooler at about <b>57-72°F</b>. Bottom fish follow the bottom temperature instead: red snapper about <b>64-82°F</b> on the bottom, black sea bass about <b>49-76°F</b>, golden tilefish colder still at about <b>49-57°F</b>. The full table is below.',
    body='''
<p>These are the windows Breakline's <b>Where to fish</b> picks use. They were checked in December 2026 against published tagging, catch and survey studies. "Best" is where the species is most often found or caught; "fishable" is the outer edge where you can still find them. Fish follow food as much as temperature, so the best water is usually a temperature in range <i>plus</i> an edge: a temp break, a color change, a canyon wall or an eddy edge. See <a href="/how-to-read-sst-charts">how to read an SST chart</a>.</p>
''' + TEMP_TABLES + '''
<h2>How to use these numbers</h2>
<ul>
<li><b>Look for the edge inside the window.</b> 76°F water next to 72°F water is better for yellowfin than a flat 76°F.</li>
<li><b>Deep feeders look below the surface.</b> Bigeye and swordfish feed hundreds of feet down. Breakline also scores temperature at depth from the Copernicus ocean model for those.</li>
<li><b>Bottom fish ignore the surface.</b> Snapper, grouper, tilefish and sea bass are scored on bottom temperature, depth and charted reefs and wrecks. See <a href="/bottom-fishing-charts">bottom fishing charts</a>.</li>
</ul>
''',
    faq=[('What water temperature do yellowfin tuna like?', next((f"About {s['t'][1]}-{s['t'][2]}°F is best, and they can be caught from about {s['t'][0]}°F to {s['t'][3]}°F." for s in SP if s['key'] == 'yellowfin'), '')),
         ('What water temperature do mahi like?', next((f"About {s['t'][1]}-{s['t'][2]}°F is best, fishable from about {s['t'][0]}°F to {s['t'][3]}°F." for s in SP if s['key'] == 'mahi'), '')),
         ('What water temperature do bluefin tuna like?', next((f"Atlantic bluefin are cool-water fish: about {s['t'][1]}-{s['t'][2]}°F is best, fishable from about {s['t'][0]}°F to {s['t'][3]}°F." for s in SP if s['key'] == 'bluefin'), '')),
         ('What water temperature do red snapper like?', next((f"Red snapper follow bottom temperature: about {s['bot'][1]}-{s['bot'][2]}°F on the bottom is best." for s in SP if s['key'] == 'snapper'), ''))],
    related=['how-to-read-sst-charts', 'bottom-fishing-charts', 'outer-banks-fishing-charts', 'fishing-chart-glossary'],
)

PAGES['gulf-stream-chart'] = dict(
    title='Gulf Stream Chart for Fishing: Where the Stream Is Today · Breakline',
    desc='How to find the Gulf Stream on a fishing chart: the warm-water wall, how far off it runs from Florida to Hatteras and the canyons, eddies and rings, and the current speeds you will see.',
    h1='Gulf Stream chart for fishing',
    answer='The Gulf Stream is a warm, fast current (often <b>2 to 4 knots</b> at its core) that runs north along Florida, sits just a few miles off Jupiter and Palm Beach, leaves the continental shelf near <b>Cape Hatteras</b>, and then turns northeast into open ocean. On an SST chart it is the band of warmest water; its western edge, the "wall", is a hard temp break that holds bait and fish. North of Hatteras it throws off warm-core eddies that drift into the Mid-Atlantic canyons.',
    body='''
<h2>Finding the Stream on the chart</h2>
<ul>
<li><b>Water temp:</b> the Stream is the warmest band, often 75-82°F, with a sharp drop on its inshore (western) side. That drop is the wall.</li>
<li><b>Currents:</b> the fastest arrows on a current chart. Breakline shows HF radar currents near the coast and satellite and model currents offshore.</li>
<li><b>Altimetry:</b> the Stream stands higher than the water around it, so it shows on sea-height charts even under clouds.</li>
</ul>
<h2>How far off is it?</h2>
<ul>
<li><b>Southeast Florida (Jupiter to Miami):</b> the shelf is narrowest here, and the Stream's edge can be just a few miles off the inlets.</li>
<li><b>Georgia and the Carolinas:</b> it runs along the shelf edge, roughly 40-70 miles off.</li>
<li><b>Outer Banks:</b> the closest it comes north of Florida. The western edge is often 20-40 miles off Hatteras and Oregon Inlet. See <a href="/outer-banks-fishing-charts">Outer Banks fishing charts</a>.</li>
<li><b>North of Hatteras:</b> it heads offshore. Mid-Atlantic boats mostly fish the warm eddies and filaments it sends toward the <a href="/mid-atlantic-canyons">canyons</a>, not the Stream itself.</li>
</ul>
<p>The Stream meanders. Its edge can move 10-20 miles in a few days, which is why yesterday's chart can send you to the wrong place.</p>
<h2>Eddies and rings</h2>
<p>North of Hatteras the Stream pinches off <b>warm-core rings</b> (warm water spinning clockwise, pushed into cooler shelf water) and <b>cold-core rings</b> (cool water spinning counterclockwise, to its south). Warm eddies that bump against the canyons are some of the best tuna and billfish water on the East Coast. Fish the edges, where current and temperature change fastest.</p>
<h2>Fishing the Stream safely</h2>
<p>Strong current against the wind stacks up steep seas fast. A north or northeast wind over a 3-knot current can turn a 3-foot day into an ugly one. Check the wind and seas forecast for the spot, not just the inlet. Breakline's picks also avoid the middle of the Stream: lines blow out and the drift is too fast to fish well.</p>
''',
    faq=[('How fast is the Gulf Stream?', 'Often 2 to 4 knots at its core, and faster off southeast Florida. It slows and spreads out as it moves northeast past Cape Hatteras.'),
         ('How far offshore is the Gulf Stream?', 'Just a few miles off southeast Florida, roughly 40-70 miles off Georgia and the Carolinas, and often 20-40 miles off the Outer Banks. North of Hatteras it heads out to sea.'),
         ('What is the Gulf Stream wall?', 'The western edge of the Stream, where water temperature drops sharply over a short distance. It is a hard temp break that collects bait, weed and fish.'),
         ('What is a frontal (cool) eddy?', 'A small eddy that spins up along the inside edge of the Gulf Stream, mostly south of Cape Hatteras: a cooler, often greener pocket ringed by warm Stream water over deep bottom. Its rim collects bait, and it can show up on water temp even when altimetry misses it.'),
         ('What is a warm-core eddy?', 'A ring of warm Gulf Stream water that breaks off and spins clockwise into cooler water. Its edges hold bait and are prime tuna and billfish water in the Mid-Atlantic.')],
    related=['outer-banks-fishing-charts', 'mid-atlantic-canyons', 'how-to-read-sst-charts', 'weedline-sargassum-map'],
)

PAGES['outer-banks-fishing-charts'] = dict(
    title='Outer Banks Fishing Charts: Oregon Inlet and Hatteras · Breakline',
    desc='Offshore fishing charts for the Outer Banks: Oregon Inlet and Hatteras Inlet water temp, the Gulf Stream, The Point, weedlines and bottom fishing, with species seasons and run distances.',
    h1='Outer Banks fishing charts: Oregon Inlet and Hatteras',
    answer='The Outer Banks is where the Gulf Stream comes closest to land north of Florida: its western edge is often <b>20-40 miles</b> off Hatteras and Oregon Inlet. <b>The Point</b>, where the Stream meets the shelf off Cape Hatteras, is about <b>36 nautical miles</b> from Oregon Inlet. Breakline shows OBX water temp every hour, the Stream\'s currents, weedlines and picks for tuna, billfish, mahi, wahoo and bottom fish, with range and bearing from either inlet.',
    body='''
<h2>Why the Outer Banks fishes the way it does</h2>
<p>Off Cape Hatteras, the warm Gulf Stream, the cool Labrador Current water coming down from the north and the narrow continental shelf all meet. That makes hard temp breaks, steep bottom and strong current within a short run of the beach, and it is why the same 30-mile stretch can hold bluefin in winter and blue marlin in summer.</p>
<h2>Runs from the two inlets</h2>
''' + table(['Destination', 'From Oregon Inlet', 'From Hatteras Inlet'], '''
<tr><td>The Point (Stream meets the shelf)</td><td>about 36 nm</td><td>about 50 nm</td></tr>
<tr><td>Gulf Stream western edge</td><td>often 20-40 nm</td><td>often 20-40 nm</td></tr>
<tr><td>Norfolk Canyon</td><td>about 88 nm</td><td>more than 100 nm</td></tr>''') + '''
<p class="fine">Straight-line distances measured on Breakline's chart. The Stream's edge moves every day; check it before you go.</p>
<h2>What is biting when (typical seasons)</h2>
''' + table(['Species', 'Typical OBX season', 'Where'], '''
<tr><td>Yellowfin tuna</td><td>Spring and fall, some winter</td><td>Temp breaks and color edges near the Stream</td></tr>
<tr><td>Bluefin tuna</td><td>Late fall through winter</td><td>Cooler water inshore of the Stream</td></tr>
<tr><td>Mahi</td><td>Late spring through summer</td><td>Weedlines and the warm side of breaks</td></tr>
<tr><td>White and blue marlin, sailfish</td><td>Summer</td><td>The Point, eddy edges, the Stream edge</td></tr>
<tr><td>Wahoo</td><td>Spring and fall</td><td>Steep bottom and the shelf edge</td></tr>
<tr><td>King mackerel, cobia</td><td>Spring through fall</td><td>Nearshore wrecks and shoals</td></tr>
<tr><td>Snapper, grouper, triggerfish, tilefish</td><td>Year round, by regulation</td><td>Hard bottom and ledges, 20-120 fathoms</td></tr>''') + '''
<p class="fine">Seasons vary year to year with water temperature, and federal and North Carolina rules set what you can keep. Check current regulations before you go.</p>
<h2>What to look at on the chart</h2>
<ul>
<li><b>Water temp breaks</b> along the Stream's western wall and where shelf water pushes against it. See <a href="/how-to-read-sst-charts">how to read an SST chart</a>.</li>
<li><b>Currents:</b> HF radar shows the nearshore currents every hour. The Stream's core is too fast to fish well; work its edges.</li>
<li><b>Weedlines:</b> sargassum lines up where currents converge. Mahi and wahoo live under it. See the <a href="/weedline-sargassum-map">weedline map</a>.</li>
<li><b>Wind against current:</b> a northeast wind over the Stream builds steep seas fast. Check the 7-day wind and seas graph for the spot.</li>
</ul>
<p>In the app, tap <b>Jump to</b> and pick <b>OBX: Oregon Inlet</b> or <b>OBX: Hatteras</b> to center the chart and set your home inlet.</p>
''',
    faq=[('How far is the Gulf Stream from Oregon Inlet?', 'Its western edge is often 20-40 miles off, the closest it comes to land north of Florida. The Point, off Cape Hatteras, is about 36 nautical miles from Oregon Inlet.'),
         ('How far is The Point from Hatteras Inlet?', 'About 50 nautical miles in a straight line on Breakline\'s chart.'),
         ('When is the best time to fish offshore on the Outer Banks?', 'It depends on the species: mahi and billfish in summer, yellowfin in spring and fall, bluefin in late fall and winter. Water temperature decides it each year, so check the chart.'),
         ('Does Breakline work offshore with no cell signal?', 'Yes. Download the last 48 hours of charts for your area at the dock and they are on your phone 80 miles out.')],
    related=['gulf-stream-chart', 'weedline-sargassum-map', 'bottom-fishing-charts', 'fish-water-temperature-chart'],
)

PAGES['mid-atlantic-canyons'] = dict(
    title='Mid-Atlantic Canyons Fishing Chart: Norfolk to Hudson · Breakline',
    desc='The Mid-Atlantic offshore canyons for tuna and marlin fishing: Norfolk, Washington, Poorman\'s, Baltimore, Wilmington, Spencer, Lindenkohl and Hudson, with distances from Virginia Beach, Ocean City, Cape May and Barnegat.',
    h1='Mid-Atlantic canyons: Norfolk to Hudson',
    answer='The Mid-Atlantic canyons are underwater valleys cut into the edge of the continental shelf, 55 to 90 miles offshore from Virginia to New Jersey. Current hits the canyon walls and pushes cold, food-rich water up, so bait, tuna, marlin, mahi and swordfish gather there, especially when a warm Gulf Stream eddy pushes against a canyon. From south to north: <b>Norfolk, Washington, Poorman\'s, Baltimore, Wilmington, Spencer, Lindenkohl and Hudson</b>.',
    body='''
<h2>Distances from the nearest inlets</h2>
''' + table(['Canyon', 'Closest inlet', 'Distance', 'Also close to'], '''
<tr><td>Norfolk Canyon</td><td>Rudee Inlet (Virginia Beach)</td><td>about 60 nm</td><td>Ocean City, 76 nm</td></tr>
<tr><td>Washington Canyon</td><td>Ocean City Inlet</td><td>about 58 nm</td><td>Indian River, 73 nm</td></tr>
<tr><td>Poorman's Canyon</td><td>Ocean City Inlet</td><td>about 54 nm</td><td>Indian River, 63 nm</td></tr>
<tr><td>Baltimore Canyon</td><td>Ocean City Inlet</td><td>about 59 nm</td><td>Indian River, 61 nm; Cape May, 64 nm</td></tr>
<tr><td>Wilmington Canyon</td><td>Cape May Inlet</td><td>about 70 nm</td><td>Indian River, 74 nm</td></tr>
<tr><td>Spencer Canyon</td><td>Cape May / Barnegat</td><td>about 83 nm</td><td>Indian River, 90 nm</td></tr>
<tr><td>Lindenkohl Canyon</td><td>Barnegat Inlet</td><td>about 83 nm</td><td>Cape May, 93 nm</td></tr>
<tr><td>Hudson Canyon</td><td>Barnegat Inlet</td><td>about 87 nm</td><td>Manasquan, 91 nm; Montauk, 98 nm</td></tr>''') + '''
<p class="fine">Straight-line distances in nautical miles from each inlet to the canyon tip as charted in Breakline. Your run will be longer if you work your way along an edge.</p>
<h2>What makes a canyon fish</h2>
<ul>
<li><b>A warm eddy on the canyon.</b> When a warm-core ring from the <a href="/gulf-stream-chart">Gulf Stream</a> pushes 72-78°F water against a canyon wall, it is often the best water of the season. Altimetry shows those eddies even under clouds.</li>
<li><b>A temp break crossing the wall.</b> Where a break lies across the 100-fathom line or a canyon tip, bait gets trapped.</li>
<li><b>A color edge.</b> Green shelf water meeting blue eddy water marks the food line.</li>
<li><b>Moderate current.</b> Up to about 1 knot is easy to fish; 2 or more knots blows lines out.</li>
</ul>
<h2>Species and seasons in the canyons</h2>
<p>Typically: yellowfin and bigeye from June into the fall, white marlin peaking in August and September, blue marlin in midsummer, mahi on lobster pots and weed all summer, swordfish year round on the bottom by day and drifting at night, and golden and blueline tilefish on the canyon walls. Water temperature sets the timing each year; see the <a href="/fish-water-temperature-chart">fish water temperature chart</a>.</p>
''',
    faq=[('How far is Baltimore Canyon from Ocean City?', 'About 59 nautical miles from Ocean City Inlet to the canyon tip in a straight line.'),
         ('How far is Norfolk Canyon from Virginia Beach?', 'About 60 nautical miles from Rudee Inlet to the canyon tip in a straight line.'),
         ('How far is Hudson Canyon from New Jersey?', 'About 87 nautical miles from Barnegat Inlet and 91 from Manasquan Inlet, in a straight line.'),
         ('Why do fish gather at offshore canyons?', 'Current hitting the canyon walls pushes cold, nutrient-rich water up, which feeds plankton and bait. Warm eddies pushing against the canyons add the temperature edges that tuna and billfish hunt along.')],
    related=['gulf-stream-chart', 'how-to-read-sst-charts', 'fish-water-temperature-chart', 'outer-banks-fishing-charts'],
)

# the deepwater rigs, straight from the app's own list (build_rigs.py)
RIGS = [r for r in json.load(open(os.path.join(ROOT, 'data', 'rigs.json'), encoding='utf-8'))['rows']]
DEEP_RIGS = [r for r in RIGS if r[3] >= 300]
rig_rows = '\n'.join(f'<tr><td>{html.escape(n)}</td><td>{b}</td><td>{round(m / 0.3048 / 10) * 10:,} ft</td></tr>' for la, lo, n, m, b in sorted(DEEP_RIGS, key=lambda r: (r[4].split()[0], int(r[4].split()[-1]))))

PAGES['gulf-rig-fishing-map'] = dict(
    title='Gulf Oil Rig Fishing Map: Tuna and Blue Marlin · Breakline',
    desc=f'A map of the oil rigs standing in the Gulf today, with names, block numbers and depths, and how to fish them for yellowfin tuna and blue marlin from Venice, Grand Isle, Port Fourchon, Orange Beach and Texas.',
    h1='Gulf oil rig fishing map',
    answer=f'Breakline shows the <b>{round(len(RIGS), -1):,} or so oil and gas platforms</b> standing in the U.S. Gulf on the same chart as water temperature, color and currents, including all {len(DEEP_RIGS)} permanent deepwater rigs by name. Yellowfin tuna hold around the deepwater rigs, usually on the <b>up-current side</b>, and captains work the same rigs for blue marlin. The best ones on a given day are the rigs with clean, warm water and a temperature or color edge close by.',
    body='''
<h2>Why tuna hold on deepwater rigs</h2>
<p>Researchers tagged 110 yellowfin at deepwater rigs off the Mississippi delta. Fish stayed around one rig for about 5 days on average, some for weeks, and longer at the deeper rigs. Half of them moved from one rig to another, one 61 miles away (<a href="https://academic.oup.com/mcf/article/14/4/e210213/7819892" rel="noopener">Price and others, 2022</a>). So a rig that was slow last week can be loaded this week, and the next rig over is worth the run.</p>
<h2>Blue marlin at the rigs</h2>
<p>Nobody has published a study measuring how close blue marlin stay to rigs. A fisheries review says anglers often catch them within 5 km, about 3 miles (<a href="https://archimer.ifremer.fr/doc/00042/15301/12633.pdf" rel="noopener">Franks, 2000</a>), and Gulf captains live-bait the rigs for them because the blackfin and small yellowfin they eat are there. Venice captains start seeing them in April and May, with the best fishing in summer and fall (<a href="https://www.marlinmag.com/story/travel/marlin-fishing-in-venice-louisiana/" rel="noopener">Marlin magazine</a>).</p>
<h2>How to pick a rig</h2>
<ul>
<li><b>Clean, blue water.</b> The Mississippi plume moves with the wind and river. Check the color chart and skip the rigs in green water.</li>
<li><b>An edge close by.</b> A <a href="/how-to-read-sst-charts">temperature break</a>, a color edge or the side of an eddy next to a rig gives you two reasons to be there.</li>
<li><b>Some current.</b> Bait stacks up on the up-current side, so start there. One Marlin magazine captain sets up about 200 yards up-current.</li>
<li><b>Depth.</b> For yellowfin, the tagged fish stayed longer at the deeper rigs.</li>
</ul>
<p>In Breakline, pick yellowfin or blue marlin in Where to fish and your port. Rigs add points to the picks, the water does the rest, and each pick tells you which rig is close and which side to start on.</p>
<h2>Deepwater rigs in the Gulf</h2>
''' + table(['Rig', 'Block', 'Water depth'], rig_rows) + '''
<p class="fine">Permanent rigs in 1,000 feet or more, from the Bureau of Ocean Energy Management, December 2026. Drillships move and aren't listed. Positions are approximate and not for navigation.</p>
''',
    faq=[('Which side of an oil rig do you fish for tuna?', 'Start on the up-current side, where bait stacks up. Captains fish it anywhere from about 100 yards to a mile off the rig, says a Venice captain.'),
         ('Do yellowfin tuna stay at oil rigs?', 'Tagged yellowfin off Louisiana stayed around one deepwater rig for about 5 days on average, up to 68 days, and longer at deeper rigs. Half of them moved between rigs.'),
         ('Can you catch blue marlin at Gulf oil rigs?', 'Yes. Captains live-bait deepwater rigs for them, best in summer and fall. No study has measured how close they stay, so treat it as captains\' experience.'),
         ('Does the map show rigs that have been removed?', 'No. It uses the government\'s current list, so removed rigs such as Nansen, Genesis and Lena are off the chart.')],
    related=['how-to-read-sst-charts', 'fish-water-temperature-chart', 'weedline-sargassum-map', 'gulf-stream-chart'],
)

PAGES['weedline-sargassum-map'] = dict(
    title='Weedline and Sargassum Map for Offshore Fishing · Breakline',
    desc='Find weedlines offshore: a satellite sargassum map (AFAI) from the 1-day and 7-day passes, plus the temp breaks where currents push weed together. Where mahi, wahoo and billfish feed.',
    h1='Weedline and sargassum map',
    answer='Weedlines are lines of floating sargassum seaweed that collect where ocean currents push water together, often along a temperature break. Mahi, tripletail, wahoo, tuna and billfish feed under them. Breakline maps weed two ways: <b>satellite-detected sargassum</b> (the AFAI index from the USF / NOAA AOML sargassum watch, 1-day and 7-day) and <b>likely weedlines</b>, the temp breaks where current data shows the water converging.',
    body='''
<h2>Why weed lines up</h2>
<p>Floating weed goes wherever the surface water goes. Where two currents meet and push into each other (a convergence), the water sinks and the weed stays on top, so it piles into a line. Those convergences often sit on temp breaks and color edges, which is why a weedline on a break is one of the best spots offshore.</p>
<h2>What the satellite can and cannot see</h2>
<ul>
<li><b>It sees:</b> big mats and long windrows, roughly a mile across or more in total, in clear weather.</li>
<li><b>It misses:</b> thin lines and scattered patches, and anything under clouds.</li>
<li><b>Masked out:</b> Breakline hides detections shallower than 30 fathoms and within about 4 miles of land, where sediment and the bottom fool the sensor.</li>
</ul>
<p>That is why Breakline also draws <b>likely weedlines</b>: temp breaks where the current field shows water converging, which is where small lines form even when the satellite cannot see them.</p>
<h2>How old is the weed on the map?</h2>
<p>Weed moves every day, so the date it was seen matters as much as where. Breakline colors each satellite detection by the day it was seen:</p>
<ul>
<li><b style="color:#fff15a">Yellow:</b> the newest satellite day, usually yesterday.</li>
<li><b style="color:#ff9f1c">Orange:</b> the day before that.</li>
<li><b style="color:#ff4d4d">Red:</b> the day before that.</li>
<li><b style="color:#c9d3dd">Gray:</b> seen earlier in the week (the 7-day composite), so it has probably drifted.</li>
</ul>
<p>The map key lists the actual date for each color. Fresh yellow weed lying along a temp break is the best bet; gray weed tells you where the weed has been collecting this week.</p>
<h2>How to fish a weedline</h2>
<ul>
<li>Troll along the edge of the line, not through it, so your baits stay clean.</li>
<li>Look for the "rip" side, where the weed is tight and the water color changes.</li>
<li>Big mats and debris hold mahi; drop back a bait and see if the school follows.</li>
<li>Check the 7-day sargassum map for the general area and the 1-day map and likely weedlines for today.</li>
</ul>
''',
    faq=[('What is a weedline in fishing?', 'A line of floating sargassum seaweed that forms where ocean currents converge. Bait hides under it and mahi, wahoo, tuna and billfish feed along it.'),
         ('Can you see sargassum from satellites?', 'Yes, the larger mats and windrows. The Alternative Floating Algae Index (AFAI) from NASA and NOAA satellites detects floating weed in clear weather. Thin lines and anything under clouds are missed.'),
         ('Where do weedlines form?', 'Where currents push surface water together: along temp breaks, color edges, eddy edges and the edge of the Gulf Stream.'),
         ('What fish live under weedlines?', 'Mahi above all, plus tripletail, wahoo, juvenile tuna and the billfish that hunt them.'),
         ('How old is satellite sargassum data?', 'The newest daily pass is usually from the day before. Breakline colors weed by the day it was seen: yellow for the newest day, orange the day before, red the day before that, and gray for earlier in the week.')],
    related=['gulf-stream-chart', 'how-to-read-sst-charts', 'outer-banks-fishing-charts', 'fishing-chart-glossary'],
)

PAGES['swordfish-fishing-charts'] = dict(
    title='Daytime Swordfishing Charts: Depth, Bottom Temp and the Wall · Breakline',
    desc='Where to daytime swordfish: the depths (about 250-400 fathoms), bottom temperatures and steep walls swordfish hold on by day, why surface temp does not matter on the drop, and how night drifting differs.',
    h1='Daytime swordfishing charts',
    answer='By day, swordfish sit deep, usually on or near the bottom in roughly <b>1,500 to 2,400 feet (250 to 400 fathoms)</b>, along steep walls and ledges. What matters is <b>bottom temperature</b> (about <b>44-56°F</b> is best), <b>steep bottom</b> and <b>depth</b>, not the surface. Breakline scores daytime swordfish on exactly those three, ignores surface temp, never picks water shallower than 200 fathoms, and lets picks sit in the Gulf Stream itself, which is where the drop is off South Florida.',
    body='''
<h2>Why surface temp does not matter by day</h2>
<p>A daytime swordfish is feeding a quarter mile down, below the thermocline. The 80°F water on top tells you nothing about the 50°F water on the bottom where your bait is. That is why a regular SST chart is the wrong tool for the deep drop, and why Breakline's daytime swordfish picks give surface temperature no weight at all.</p>
<h2>What Breakline scores</h2>
<ul>
<li><b>Bottom temperature:</b> from the Copernicus Marine ocean model, scored against a best window of about 44-56°F (fishable about 40-62°F).</li>
<li><b>The wall:</b> steep bottom, where the depth drops fast. Swords hold on the edges of ledges, canyon walls and the slope.</li>
<li><b>Depth:</b> 250 to 400 fathoms scores best. Nothing shallower than 200 fathoms is ever a pick.</li>
<li><b>Current:</b> a drop is fishable in a few knots of current, so picks are allowed in the Gulf Stream. Scores fall off only when the current gets strong enough to make holding bottom hard.</li>
<li><b>Run:</b> when two spots score close, the shorter run wins.</li>
</ul>
<h2>Where people daytime swordfish</h2>
<ul>
<li><b>South Florida and the Keys:</b> the drop is close in, often in the Stream itself, off Miami, Islamorada, Fort Lauderdale and the Palm Beaches. From Fort Pierce and Stuart the deep water is farther out, so expect a longer run.</li>
<li><b>The Outer Banks and the Mid-Atlantic canyons:</b> the canyon walls and the slope in 250 to 400 fathoms. See the <a href="/mid-atlantic-canyons">canyons guide</a>.</li>
<li><b>The Gulf:</b> the slope and the edges of the deep canyons and knolls.</li>
</ul>
<h2>Night drifting is different</h2>
<p>At night swordfish rise to feed, so night drifts fish shallower baits over deep water, often 100 to 600 fathoms, and surface temp and temp breaks matter again. Breakline treats them as two species: <b>Swordfish (daytime, deep drop)</b> and <b>Swordfish (night, drift)</b>.</p>
''',
    faq=[('How deep do you fish for swordfish during the day?', 'Usually on or near the bottom in about 1,500 to 2,400 feet (250 to 400 fathoms). Breakline never picks water shallower than 200 fathoms for daytime swordfish.'),
         ('Does water temperature matter for daytime swordfishing?', 'Surface temperature does not. Bottom temperature does: about 44-56°F is the best window. Breakline scores daytime swords on bottom temp, steep bottom and depth only.'),
         ('Can you daytime swordfish in the Gulf Stream?', 'Yes. Off South Florida the drop is often in the Stream itself. Drifting a deep bait works in a few knots of current, so Breakline allows picks there.'),
         ('What is the wall in swordfishing?', 'Steep bottom where the depth drops fast, like a ledge, canyon wall or the continental slope. Swordfish hold along it by day.')],
    related=['mid-atlantic-canyons', 'gulf-stream-chart', 'fish-water-temperature-chart', 'bottom-fishing-charts'],
)

PAGES['offshore-weather-radar'] = dict(
    title='Offshore Weather Radar for Fishing: Live, Loop and 12-Hour Forecast · Breakline',
    desc='Weather radar on your fishing chart: live rain, a one-hour loop to see where storms are heading, and NOAA HRRR forecast radar for the next 12 hours, out to about 100-150 miles offshore.',
    h1='Offshore weather radar for fishing',
    answer='Shore-based NOAA NEXRAD radar sees rain and storms out to about <b>100 to 150 nautical miles</b> offshore. Breakline lays it right on your fishing chart in three ways: <b>rain now</b>, a <b>one-hour loop</b> to see which way storms are moving, and NOAA\'s <b>HRRR forecast radar</b> played hour by hour for the <b>next 12 hours</b> in U.S. waters. Outside the U.S. (the Bahamas, the Caribbean, Mexico and beyond) it uses a worldwide radar composite.',
    body='''
<h2>Rain now, the last hour, the next 12</h2>
<ul>
<li><b>Rain now:</b> the latest radar scan over whatever chart you are on, so you can see a storm next to the temp break you want to fish.</li>
<li><b>Last hour:</b> a loop of the past hour. The direction the cells move is the best short-term forecast there is.</li>
<li><b>Next 12 hours:</b> NOAA's HRRR model forecast of what the radar will show, hour by hour. Use it to plan the run home before the afternoon storms build.</li>
</ul>
<p>In Breakline each tap of the radar button moves to the next one (rain now, last hour, next 12 hours, off), and a label beside the button says which you are seeing. With radar on you can also jump it six hours ahead, or step it an hour at a time out to about 18 hours.</p>
<h2>What radar does not see</h2>
<ul>
<li><b>Range:</b> past about 100 to 150 nm the beam is too high to see low rain. Far offshore, a clear radar does not mean clear skies.</li>
<li><b>Wind and seas:</b> radar shows rain, not wind. Check the wind and wave forecast too.</li>
<li><b>Forecast radar is a model:</b> it gets the pattern right more often than the exact cell. Trust the trend, not the pixel.</li>
</ul>
<h2>Summer storms offshore</h2>
<p>From Florida to the Carolinas, summer thunderstorms often build over land in the afternoon and push off the beach toward evening. Watch the loop and the forecast together: if cells are building between you and the inlet, start in early.</p>
''',
    faq=[('How far offshore does weather radar reach?', 'NOAA NEXRAD sees rain out to about 100 to 150 nautical miles offshore. Farther out the beam passes over low rain, so a clear radar far offshore does not guarantee clear skies.'),
         ('Is there a forecast weather radar?', 'Yes. NOAA\'s HRRR model forecasts what the radar will look like each hour. Breakline plays it for the next 12 hours over your fishing chart in U.S. waters.'),
         ('Can I see radar in the Bahamas?', 'Breakline uses a worldwide radar composite outside the U.S., including the Bahamas, the Caribbean and Mexico.'),
         ('Does weather radar show wind?', 'No, it shows rain and storms. Use a wind and wave forecast alongside it, and always check the NOAA marine forecast before you go.')],
    related=['gulf-stream-chart', 'outer-banks-fishing-charts', 'how-to-read-sst-charts', 'fishing-chart-glossary'],
)

PAGES['bottom-fishing-charts'] = dict(
    title='Bottom Fishing Charts: Snapper, Grouper, Tilefish and Sea Bass · Breakline',
    desc='Bottom fishing charts for red snapper, gag and red grouper, gray triggerfish, black sea bass, cod, haddock, pollock and tilefish: bottom temperature, depth and thousands of charted reefs and wrecks.',
    h1='Bottom fishing charts: snapper, grouper, tilefish and sea bass',
    answer='Bottom fish follow <b>bottom temperature, depth and hard structure</b>, not surface temperature. Breakline scores the bottom for red snapper, gag and red grouper, gray triggerfish, black sea bass, cod, haddock, pollock and blueline and golden tilefish using the Copernicus ocean model\'s bottom temperature, depth from NOAA bathymetry, and thousands of charted wrecks and reef sites.',
    body='''
<h2>Depth and bottom temperature by species</h2>
''' + table(['Species', 'Best bottom temp', 'Where Breakline looks'], '\n'.join(
        f"<tr><td>{html.escape(s['label'])}</td><td><b>{s['bot'][1]}-{s['bot'][2]}°F</b></td><td>{d}</td></tr>" for s, d in zip(bot, [
            'Hard bottom and wrecks, best 11-55 fathoms (65-330 ft); Hatteras south and the Gulf',
            'Ledges and reefs, best 8-40 fathoms (50-240 ft); Hatteras south and the Gulf',
            'Hard bottom, best 15-40 fathoms (90-240 ft); Hatteras south and the Gulf',
            'Reefs and wrecks, best 10-35 fathoms (60-210 ft); Hatteras south and the Gulf',
            'Wrecks, reefs and rock, best 5-55 fathoms (30-330 ft); the Carolinas north, deeper in winter',
            'Ledges, gravel and rock, best 16-80 fathoms (95-480 ft); New Jersey to Maine. Check the season: federal water is open only part of the year, and none may be kept south and west of Cape Cod',
            'Gravel, pebble and smooth hard sand, best 27-82 fathoms (160-490 ft); the Gulf of Maine, Nantucket Shoals and Georges Bank',
            'Steep ledges and the edges of banks, best 41-96 fathoms (250-575 ft); Block Island to Maine',
            'Steep walls and the shelf edge, best 45-120 fathoms (270-720 ft)',
            'Clay slopes on the outer shelf and canyons, best 80-200 fathoms (480-1,200 ft)',
        ]))) + '''
<p class="fine">Federal and state rules set seasons, size and bag limits for every one of these fish, and some areas are closed. Check current regulations before you go.</p>
<h2>How the picks work</h2>
<ul>
<li><b>Bottom temperature</b> from the Copernicus Marine ocean model (about 9 km grid), checked against each species' range.</li>
<li><b>Hard bottom:</b> charted wrecks from NOAA electronic charts plus artificial reefs, rocks, lumps and ledges from public reef programs and fishing charts. Two or more marks in the same spot score highest.</li>
<li><b>Steep bottom:</b> ledges, walls and the shelf break from bathymetry. Tilefish lean hardest on this.</li>
<li><b>Depth:</b> each species has a best depth band, and scores taper outside it.</li>
</ul>
<p>Surface temperature counts for only a little, mostly because it tells you whether the boat ride will be comfortable for the bait and the crew. For pelagics see the <a href="/fish-water-temperature-chart">fish water temperature chart</a>.</p>
<h2>On the water</h2>
<ul>
<li>Mark the structure on your sounder before you drop; charted wreck positions can be off by a few hundred feet.</li>
<li>Anchor or set your drift up-current so baits fall onto the structure.</li>
<li>If nothing bites in 15 minutes, move to the next pick. Breakline ranks several within your run.</li>
</ul>
''',
    faq=[('What depth are red snapper in?', 'Most are found in about 65-330 feet (11-55 fathoms) over hard bottom and wrecks, though they range shallower and deeper.'),
         ('What bottom temperature do black sea bass like?', next((f"About {s['bot'][1]}-{s['bot'][2]}°F on the bottom. They move offshore to deeper, warmer bottom water in winter." for s in SP if s['key'] == 'seabass'), '')),
         ('How deep are golden tilefish?', 'Usually about 480-1,200 feet (80-200 fathoms) on clay slopes along the outer shelf and canyons, in bottom water around the low to mid 50s °F.'),
         ('Does surface temperature matter for bottom fishing?', 'Very little. Bottom fish live in the bottom water, which can be 10-20°F colder than the surface in summer. Breakline scores them on bottom temperature instead.')],
    related=['fish-water-temperature-chart', 'outer-banks-fishing-charts', 'mid-atlantic-canyons', 'fishing-chart-glossary'],
)

GLOSS = [
    ('SST', 'Sea surface temperature, measured by satellites in infrared. Clouds block it.'),
    ('Temp break', 'A line where water temperature changes quickly, measured in degrees per mile. About 1°F per mile is a real break, 2°F or more is a hard break.'),
    ('Chlorophyll (color)', 'A satellite measure of plankton in the water. Green water is food-rich; blue water is clean. The line between them is a color edge.'),
    ('Color edge', 'Where green, food-rich water meets clean blue water. Bait gathers along it.'),
    ('Altimetry (SSH)', 'Sea surface height from radar satellites. Warm eddies stand higher, cold eddies lower. It sees through clouds.'),
    ('Warm-core eddy (ring)', 'A ring of warm Gulf Stream water spinning clockwise into cooler water. Its edges are prime tuna and billfish water.'),
    ('Cold-core eddy', 'A ring of cool water spinning counterclockwise. Upwelling on its edges can bring food up.'),
    ('Cool (frontal) eddy', 'A cooler pocket ringed by warmer water over deep bottom, like the frontal eddies on the inside edge of the Gulf Stream south of Hatteras. It can read above normal and still be cooler and greener than the water around it. Fish the rim.'),
    ('The wall', 'Steep bottom where the depth drops fast, like a canyon wall or the edge of the shelf. Daytime swordfish and deep-drop bottom fish hold on it.'),
    ('HRRR', 'NOAA High-Resolution Rapid Refresh, an hourly weather model. Breakline uses its forecast radar to show where rain and storms will be over the next 12 to 18 hours in U.S. waters.'),
    ('Gulf Stream wall', 'The sharp western edge of the Gulf Stream, a hard temp break.'),
    ('Convergence', 'Where surface currents push into each other. Weed and bait collect there.'),
    ('Weedline', 'A line of floating sargassum that forms on a convergence. Mahi live under it.'),
    ('Sargassum / AFAI', 'Floating seaweed, and the Alternative Floating Algae Index satellites use to detect it.'),
    ('Current shear', 'How fast the current changes over a short distance. High shear marks rips and current edges.'),
    ('HF radar', 'Shore-based radar that measures surface currents near the coast every hour.'),
    ('Mixed layer depth', 'How deep the warm, stirred surface layer goes. A shallow mixed layer keeps bait near the top.'),
    ('Thermocline', 'The depth where temperature drops quickly below the mixed layer. Deep feeders like bigeye hunt around it.'),
    ('Fathom', 'Six feet. The 100-fathom line (600 ft) is roughly the edge of the continental shelf in the Mid-Atlantic.'),
    ('Shelf edge / shelf break', 'Where the shallow continental shelf drops off into deep water. Current hitting it pushes bait up.'),
    ('Canyon', 'An underwater valley cut into the shelf edge. See the Mid-Atlantic canyons.'),
    ('Composite', 'A chart that combines several days of satellite passes to fill in clouds, at the cost of softening edges.'),
    ('GOES-19', 'NOAA\'s geostationary weather satellite over the Americas. It scans water temperature every hour.'),
    ('VIIRS', 'A sharper water-temperature and color sensor on polar-orbiting satellites, a few passes a day.'),
    ('Loran TDs', 'Old Loran-C time-difference numbers many East Coast captains still use for spots. Breakline converts them to and from lat/long.'),
]

PAGES['fishing-chart-glossary'] = dict(
    title='Offshore Fishing Chart Glossary: SST, Breaks, Altimetry and More · Breakline',
    desc='Plain-English definitions of offshore fishing chart terms: SST, temp break, chlorophyll, altimetry, warm-core eddy, Gulf Stream wall, weedline, current shear, thermocline, fathom, Loran TDs.',
    h1='Offshore fishing chart glossary',
    answer='The words captains and fishing charts use for ocean conditions, in plain English. The ones that matter most: a <b>temp break</b> (water temperature changing quickly), a <b>color edge</b> (green water meeting blue), an <b>eddy</b> (a spinning ring of warm or cool water) and a <b>weedline</b> (floating sargassum on a current convergence).',
    body='<dl class="gloss">' + ''.join(f'<dt id="{re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")}">{html.escape(t)}</dt><dd>{html.escape(d)}</dd>' for t, d in GLOSS) + '</dl>',
    faq=[(f'What does "{t.split(" (")[0]}" mean on a fishing chart?', d) for t, d in GLOSS[:5]],
    related=['how-to-read-sst-charts', 'gulf-stream-chart', 'weedline-sargassum-map', 'fish-water-temperature-chart'],
)

NAMES = {k: v['h1'].replace('<br>', ' ') for k, v in PAGES.items()}

CSS = '''<style>
  .art { max-width: 820px; margin: 0 auto; padding: clamp(28px, 5vw, 56px) clamp(16px, 4vw, 32px) 40px; }
  .art h1 { font-size: clamp(30px, 4.2vw, 44px); margin: 0 0 8px; line-height: 1.12; }
  .art .upd { color: var(--muted); font-size: 14px; margin: 0 0 22px; }
  .art .answer { background: linear-gradient(180deg, #11263a, var(--card)); border: 1px solid rgba(53,194,255,.35); border-radius: 12px; padding: 18px 20px; font-size: 18px; color: #dde6ee; }
  .art .answer::before { content: 'Short answer'; display: block; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); font-weight: 800; margin-bottom: 6px; }
  .art h2 { font-size: clamp(22px, 2.6vw, 28px); margin: 36px 0 10px; }
  .art p, .art li, .art dd { color: #c4d1de; }
  .art li { margin: 6px 0; }
  .art a { color: var(--accent); }
  .tw { overflow-x: auto; margin: 14px 0; }
  .art table { border-collapse: collapse; width: 100%; font-size: 15px; }
  .art th, .art td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
  .art th { color: var(--muted); font-size: 12.5px; letter-spacing: .08em; text-transform: uppercase; }
  .art td b { color: #fff; }
  .gloss dt { font-weight: 800; color: #fff; margin: 18px 0 2px; scroll-margin-top: 84px; }
  .gloss dd { margin: 0; }
  .cta-box { margin: 40px 0 0; padding: 22px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); }
  .cta-box h2 { margin: 0 0 6px; font-size: 22px; }
  .rel { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; margin-top: 12px; }
  .rel a { display: block; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; text-decoration: none; color: var(--text); font-weight: 650; }
  .rel a:hover { border-color: var(--accent); }
  .crumbs { font-size: 13.5px; color: var(--muted); margin: 0 0 14px; }
  .crumbs a { color: var(--muted); }
</style>'''


def strip(s):
    return re.sub(r'<[^>]+>', '', s).replace('&#x27;', "'")


def page(slug, p):
    url = f'{SITE}/{slug}'
    ld = [
        {'@context': 'https://schema.org', '@type': 'Article', 'headline': strip(p['h1']), 'description': p['desc'],
         'datePublished': UPDATED, 'dateModified': REVISED.get(slug, (UPDATED,))[0], 'mainEntityOfPage': url, 'image': f'{SITE}/img/sst.jpg',
         'author': {'@type': 'Organization', 'name': 'Breakline', 'url': SITE},
         'publisher': {'@type': 'Organization', 'name': 'Breakline', 'url': SITE, 'logo': {'@type': 'ImageObject', 'url': f'{SITE}/icon.svg'}}},
        {'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': [
            {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': strip(a)}} for q, a in p['faq']]},
        {'@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
            {'@type': 'ListItem', 'position': 1, 'name': 'Breakline', 'item': SITE + '/'},
            {'@type': 'ListItem', 'position': 2, 'name': 'Fishing guides', 'item': SITE + '/fishing-guides'},
            {'@type': 'ListItem', 'position': 3, 'name': strip(p['h1']), 'item': url}]},
    ]
    faq = ''.join(f'<details><summary>{html.escape(q)}</summary><p>{a}</p></details>' for q, a in p['faq'])
    rel = ''.join(f'<a href="/{r}">{html.escape(NAMES[r])}</a>' for r in p['related'])
    e = html.escape
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b1622">
<title>{e(p['title'])}</title>
<meta name="description" content="{e(p['desc'])}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="article">
<meta property="og:title" content="{e(p['title'])}">
<meta property="og:description" content="{e(p['desc'])}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}/img/sst.jpg">
<meta property="article:modified_time" content="{REVISED.get(slug, (UPDATED,))[0]}">
<link rel="icon" href="icon.svg">
<link rel="stylesheet" href="site.css">
<script src="track.js"></script>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
{CSS}
</head>
<body>
<!-- Search guide page ({slug}); built by seo/build.py -->
<header class="nav">
  <a class="brand" href="/"><img src="icon.svg" alt="" width="30" height="30"><span>Breakline</span></a>
  <nav class="links"><a href="/fishing-guides">Guides</a><a href="/guide">How to use it</a></nav>
  <div class="cta"><a class="btn ghost" href="/app">Sign in</a><a class="btn" href="/app?signup">Start free trial</a></div>
</header>
<main class="art">
  <p class="crumbs"><a href="/">Breakline</a> › <a href="/fishing-guides">Fishing guides</a></p>
  <h1>{p['h1']}</h1>
  <p class="upd">Updated {REVISED.get(slug, (0, UPDATED_TXT))[1]} · By the Breakline team</p>
  <p class="answer">{p['answer']}</p>
  {p['body']}
  <section class="faq"><h2>Questions</h2>{faq}</section>
  <div class="cta-box">
    <h2>See it on today's chart</h2>
    <p>Breakline puts water temp, color, altimetry, currents, weedlines and picks for 40+ species on one chart, with fresh water temps every hour. Free through December 31, no card needed, then $100 a year.</p>
    <a class="btn big" href="/app?signup">Start free through December 31</a>
  </div>
  <h2>Related guides</h2>
  <div class="rel">{rel}</div>
</main>
<footer>
  <div class="brand"><img src="icon.svg" alt="" width="22" height="22"><span>Breakline</span></div>
  <p>Satellite data from NOAA, NASA and Copernicus Marine. Not for navigation.</p>
  <p><a href="/fishing-guides">Fishing guides</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/feedback">Send feedback</a> · <a href="https://www.instagram.com/breaklinefishing" rel="noopener">Instagram</a> · <a href="https://www.facebook.com/breaklinefishing" rel="noopener">Facebook</a> · <a href="https://www.youtube.com/@breaklinefishingcharts" rel="noopener">YouTube</a> · <a href="mailto:info@breaklinefishing.com">info@breaklinefishing.com</a></p>
  <p>&copy; 2026 Breakline, LLC</p>
</footer>
</body>
</html>
'''


def hub():
    cards = ''.join(f'<a href="/{k}"><b>{html.escape(NAMES[k])}</b><span>{html.escape(v["desc"])}</span></a>' for k, v in PAGES.items())
    p = dict(title='Offshore Fishing Guides: Charts, Temps, Canyons and Weedlines · Breakline',
             desc='Free guides to reading offshore fishing charts: SST, the Gulf Stream, the Mid-Atlantic canyons, the Outer Banks, weedlines, daytime swordfishing, offshore weather radar, bottom fishing and the water temperatures each species likes.')
    body = f'''<style>.hub {{ display: grid; gap: 12px; margin-top: 20px; }} .hub a {{ display: block; padding: 16px 18px; border: 1px solid var(--line); border-radius: 12px; text-decoration: none; background: var(--card); }} .hub a:hover {{ border-color: var(--accent); }} .hub b {{ color: #fff; font-size: 18px; display: block; }} .hub span {{ color: var(--muted); font-size: 14.5px; }}</style>
<div class="hub">{cards}</div>'''
    ld = {'@context': 'https://schema.org', '@type': 'CollectionPage', 'name': 'Breakline fishing guides', 'url': f'{SITE}/fishing-guides',
          'hasPart': [{'@type': 'Article', 'name': NAMES[k], 'url': f'{SITE}/{k}'} for k in PAGES]}
    out = page('fishing-guides', dict(p, h1='Offshore fishing guides', answer='Short, practical guides to reading offshore fishing charts and finding fish: what each chart layer shows, where the Gulf Stream and canyons are, and what water each species wants.', body=body, faq=[], related=[]))
    out = out.replace('<section class="faq"><h2>Questions</h2></section>', '').replace('<h2>Related guides</h2>\n  <div class="rel"></div>', '')
    out = re.sub(r'<script type="application/ld\+json">.*?</script>', f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>', out, flags=re.S)
    return out


def main():
    for slug, p in PAGES.items():
        open(os.path.join(ROOT, f'{slug}.html'), 'w', encoding='utf-8', newline='\n').write(page(slug, p))
    open(os.path.join(ROOT, 'fishing-guides.html'), 'w', encoding='utf-8', newline='\n').write(hub())
    # sitemap: keep the existing URLs, add the guides, stamp lastmod on the guides
    sm = os.path.join(ROOT, 'sitemap.xml')
    urls = re.findall(r'<loc>([^<]+)</loc>', open(sm, encoding='utf-8').read())
    for slug in ['fishing-guides', *PAGES]:
        if f'{SITE}/{slug}' not in urls:
            urls.append(f'{SITE}/{slug}')
    lines = [f'  <url><loc>{u}</loc>' + (f'<lastmod>{REVISED.get(u.rsplit(chr(47), 1)[-1], (UPDATED,))[0]}</lastmod>' if u.rsplit('/', 1)[-1] in PAGES or u.endswith('fishing-guides') else '') + '</url>' for u in urls]
    open(sm, 'w', encoding='utf-8', newline='\n').write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + '\n'.join(lines) + '\n</urlset>\n')
    # llms.txt: a plain map of the site for AI crawlers and answer engines
    ll = ['# Breakline', '',
          '> Breakline (breaklinefishing.com) is a satellite fishing chart app for offshore and inshore anglers: hourly sea surface temperature with automatic temperature breaks and 1, 3 and 7-day composites, chlorophyll, altimetry, currents, weedlines, current shear, NOAA tide predictions, live, looping and 12-hour forecast weather radar, weedlines colored by the day they were seen, cool (frontal) eddy detection, and depths in feet, fathoms or meters, with species-tuned "Where to fish" picks for 40+ species (played forward 12 hours on the forecast currents; daytime swordfish scored on bottom temp, the wall and depth) from Maine to Brazil and Chile, plus Hawaii, California, Africa and Australia. Web app on phone, tablet and computer; works offline. 5-day free trial, then $100 a year (Pro) or $200 a year (Pro + AI assistant).', '',
          '## Guides', *[f'- [{NAMES[k]}]({SITE}/{k}): {PAGES[k]["desc"]}' for k in PAGES], '',
          '## Product', f'- [Home and pricing]({SITE}/): what Breakline does, coverage and plans',
          f'- [How to use Breakline]({SITE}/guide): tutorials for every feature (radar, Where to fish playback, Ocean analysis and eddies, weedlines, Find your water, alerts, Track my day, offshore mode)',
          f'- [SST charts]({SITE}/sst-charts)', f'- [Offshore fishing charts]({SITE}/offshore-fishing-charts)',
          f'- [Tuna fishing charts]({SITE}/tuna-fishing-charts)', f'- [Marlin fishing charts]({SITE}/marlin-fishing-charts)', '',
          '## Data sources', '- NOAA GOES-19 hourly SST, VIIRS passes and NASA JPL MUR; NOAA CoastWatch chlorophyll and blended altimetry; Copernicus Marine ocean model (temperature at depth and on the bottom, plankton, clarity, currents); HF radar surface currents; USF / NOAA AOML AFAI sargassum; NOAA bathymetry and ENC wrecks; BOEM/BSEE oil and gas platforms in the Gulf.', '']
    open(os.path.join(ROOT, 'llms.txt'), 'w', encoding='utf-8', newline='\n').write('\n'.join(ll))
    print('built', len(PAGES) + 1, 'pages;', len(SP), 'species in the temp table')


if __name__ == '__main__':
    main()
