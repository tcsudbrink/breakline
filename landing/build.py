"""Builds Breakline's Google Ads landing pages into the site root. Re-run after editing: python landing/build.py

One page per ad group, so the page headline repeats what the person searched (Quality Score: ad relevance +
landing page experience). Every page leads with a SPOT (Tyler 2026-12-11: "the one that tells you where to go",
not another temperature chart) and works backwards to why. One goal per page: start the free trial.
Ad plan: landing/ADS-PLAN.md. Campaign sheet: marketing/google-ads/make_bulk.py.

Trial copy is written in its normal "5 days free" form. While the founding-member promo is on, run
`python tools/promo_copy.py on` after this script (it swaps the body text to "free through December 31").
"""
import html
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = 'https://www.breaklinefishing.com'

# Shared "what a pick tells you" rows, used on every page under the hero.
PICK_PARTS = [
    ('The spot', 'A numbered pick with lat/long (or Loran TDs), the miles and bearing from your inlet, and the depth.'),
    ('The score', 'Out of 100, for the fish you picked, inside the run you set. The list is ranked, so #1 is where we\'d start.'),
    ('The why', 'Tap a pick and it shows what lines up there: temp break, color edge, current, bottom, eddy edge, bait water.'),
]

PAGES = {
    'where-to-fish-offshore': dict(
        title='Where to Fish Offshore Today: Ranked Spots From Your Inlet · Breakline',
        desc='Breakline tells you where to fish offshore: numbered spots with miles, bearing and depth from your inlet, scored for your fish from today\'s satellite water. 5 days free.',
        kicker='Where to fish offshore', h1='Where to fish offshore,<br>ranked from your inlet.',
        lead='Pick your inlet, your fish and how far you\'ll run. Breakline gives you numbered spots with the miles, bearing and depth to each one, and shows why the water there lines up.',
        shot=('ad-tuna-picks.jpg', 'Breakline Where to fish list for yellowfin tuna out of Ocean City Inlet: pick 1 scores 88 of 100, 61 nm at 138 degrees, on a temp break and color edge', 640, 1164),
        sample=('Yellowfin tuna out of Ocean City Inlet', '1. 88/100', '61 nm @ 138°T · 475 fm', '72.0°F · on a temp break · color edge · canyon wall · 0.4 kt current'),
        points=[('Not another temp chart', 'Other apps show you the ocean and leave the reading to you. Breakline reads it and hands you a spot, then shows the charts behind it.'),
                ('Scored for your fish', 'Tuna, mahi, wahoo, sailfish, marlin, swordfish, kingfish and bottom fish each have their own temp, depth and structure rules.'),
                ('Plan the whole day', 'Plan my day lays out the run: where to troll or kite, optional bottom drops on the way, and the wind and seas for each stop.')],
        faq=[('How does it pick the spots?', 'It scores every patch of water inside your run on the fish\'s temperature window, temp breaks, color edges, current, the bottom, eddies and oxygen, using the newest satellite passes. The best are numbered and ranked.'),
             ('Is it an app?', 'It runs in the browser on your phone, tablet or computer, and you can add it to your home screen. Charts for your area can be saved for use offshore with no signal.')],
    ),
    'sailfish-fishing-charts': dict(
        title='Where to Catch Sailfish in Florida Today · Breakline',
        desc='Sailfish spots off Florida, ranked from your inlet: the reef edge, color change and current line, with miles, bearing and depth to each pick. Kite and troll plans. 5 days free.',
        kicker='Sailfish fishing', h1='Where to catch sailfish,<br>marked from your inlet.',
        lead='Breakline scores the water off your inlet for sailfish: the reef edge, the color change, the current line and the Gulf Stream edge. You get numbered spots with the miles and depth to each one.',
        shot=('ad-sail-picks.jpg', 'Breakline sailfish picks off Jupiter Inlet, pick 1 seven nautical miles north northeast in 25 fathoms', 720, 900),
        sample=('Sailfish out of Jupiter Inlet, Dec 9', 'Pick #1', '7 nm NNE · 25 fm', 'Reef edge · color change · current line · Gulf Stream edge'),
        points=[('Reef edge gets the credit', 'Picks along the reef edge score higher, and the color change and current line count on top of the water temp.'),
                ('Kite or troll', 'Plan my day builds a kite plan with every drift worked out from the current and wind, or a troll along the edge.'),
                ('Hourly water temp', 'GOES-19 scans every hour, so you see where the warm edge pushed in this morning, not yesterday.')],
        faq=[('Where does it cover for sailfish?', 'Florida from Stuart and Jupiter down through Palm Beach, Fort Lauderdale, Miami and the Keys, plus the Gulf, the Bahamas, Mexico, Guatemala, Costa Rica and Panama.'),
             ('What water temp do sailfish like?', 'Breakline scores Atlantic sailfish best in about 76 to 84°F water, fishable from about 71°F. Pacific sailfish get their own, warmer window.')],
    ),
    'mahi-fishing-charts': dict(
        title='Where to Catch Mahi and Wahoo: Weedlines and Temp Breaks · Breakline',
        desc='Mahi and wahoo spots ranked from your inlet: weedlines from satellite, temp breaks and color edges, with miles, bearing and depth to each pick. 5 days free.',
        kicker='Mahi and wahoo', h1='Where to catch mahi,<br>weedlines included.',
        lead='Breakline finds the weedlines from satellite, lays them over the temp breaks and color edges, and ranks the spots inside your run for mahi or wahoo.',
        shot=('phone-weed.jpg', 'Breakline weedline chart off Jupiter Inlet with satellite-detected sargassum marked in yellow', 600, 1088),
        sample=('Mahi out of your inlet', 'Pick #1', 'Miles, bearing and depth', 'Weedline · temp break · blue water edge'),
        points=[('Weedlines from satellite', 'Sargassum detected from space, cleaned up so it shows offshore lines, not the beach.'),
                ('Weed adds to the mahi score', 'A weedline on a temp break scores higher. Thin lines satellites miss never count against a spot.'),
                ('Wahoo and tuna too', 'Switch the fish and the picks move: wahoo ledges and current edges, blackfin and yellowfin water.')],
        faq=[('Can satellites really see weedlines?', 'Big mats and long lines, yes, from NOAA\'s floating algae index. Thin scattered weed is often too small, which is why weed only adds to a score and never takes away.'),
             ('Where does it cover?', 'The Atlantic, the Gulf and the Caribbean for weedlines, and the whole East Coast, Gulf, Bahamas, Bermuda, Caribbean and Pacific Latin America for the picks.')],
    ),
    'tuna-fishing-charts': dict(
        title='Where to Catch Tuna: Tuna Water Temperature and Spots · Breakline',
        desc='Where to catch tuna from your inlet: yellowfin, blackfin, bigeye and bluefin spots scored on water temperature, temp breaks, color edges and the bottom. 5 days free.',
        kicker='Tuna fishing', h1='Where to catch tuna,<br>before you burn the fuel.',
        lead='Pick yellowfin, blackfin, bigeye or bluefin. Breakline scores the water inside your run on tuna water temperature, temp breaks, color edges, canyon walls and eddies, and numbers the best spots.',
        shot=('ad-tuna-picks.jpg', 'Breakline yellowfin tuna picks out of Ocean City Inlet, pick 1 scores 88 of 100 on a temp break and color edge at the canyon wall', 640, 1164),
        sample=('Yellowfin out of Ocean City Inlet', '1. 88/100', '61 nm @ 138°T · 475 fm', '72.0°F · temp break · color edge · canyon wall'),
        points=[('Tuna water temperature, per fish', 'Yellowfin, blackfin, bigeye and bluefin each have their own window, and the temp 150 ft down counts too.'),
                ('Edges that hold bait', 'Temp breaks, blue-green color edges, canyon walls, eddy edges and Gulf rigs are scored, not just drawn.'),
                ('Range and bearing', 'Every pick has miles and bearing from your inlet, lat/long or Loran TDs, and the wind and seas for the day.')],
        faq=[('What water temperature do tuna like?', 'Breakline\'s best windows: yellowfin 71 to 84°F, blackfin 72 to 83°F, bigeye 66 to 79°F (the water down deep counts too) and bluefin 57 to 72°F. Each fish is scored on its own window.'),
             ('Does it cover the Gulf?', 'Yes. Deepwater rigs count for yellowfin, and the Gulf, Florida, the Carolinas, the Mid-Atlantic canyons and the Northeast are all covered.')],
    ),
    'marlin-fishing-charts': dict(
        title='Marlin and Billfish Spots: Where the Edges Are Today · Breakline',
        desc='Blue marlin, white marlin and sailfish spots ranked from your inlet: eddy edges, temp breaks, color and current, with miles, bearing and depth to each pick. 5 days free.',
        kicker='Billfish', h1='Marlin spots,<br>ranked from your inlet.',
        lead='Blue marlin, white marlin, sailfish and Pacific marlin: Breakline finds the eddy edges, temp breaks and color changes they hunt, and numbers the best spots inside your run.',
        shot=('ssh.jpg', 'Breakline altimetry chart showing warm and cold eddies offshore', 1288, 952),
        sample=('Billfish out of your inlet', 'Pick #1', 'Miles, bearing and depth', 'Eddy edge · temp break · color edge · current'),
        points=[('Eddies under the clouds', 'Altimetry shows warm and cold eddies even when clouds hide the water temp, and the edges count in the score.'),
                ('Near the bait', 'Billfish picks can favor water that also scores for mahi, tuna or wahoo, where the bait is.'),
                ('Atlantic and Pacific', 'From the Mid-Atlantic canyons and the Gulf rigs to Cabo, Guatemala, Costa Rica and Panama.')],
        faq=[('Does it show eddies?', 'Yes. Altimetry (sea height) shows warm and cold eddies even under clouds, with the rings drawn on the chart.'),
             ('Where does it cover?', 'Maine to Brazil: the East Coast canyons, Florida, the Gulf, the Bahamas, Bermuda and the Caribbean, Pacific Mexico, Central America and South America.')],
    ),
    'sst-charts': dict(
        title='SST Charts for Fishing, Updated Every Hour · Breakline',
        desc='SST charts for fishing: hourly GOES-19 sea surface temperature, cloud-free blends and temp breaks drawn for you, plus ranked spots from your inlet. 5 days free.',
        kicker='SST charts for fishing', h1='SST charts that tell you<br>where to fish.',
        lead='Hourly sea surface temperature with the breaks drawn for you, and then the part other SST charts leave out: numbered spots from your inlet where the water lines up.',
        shot=('sst.jpg', 'Breakline sea surface temperature chart of the Mid-Atlantic canyons with temp breaks, depth lines and eddy rings', 1288, 952),
        sample=('From the SST to a spot', 'Pick #1', 'Miles, bearing and depth', 'Temp break · color edge · current · bottom'),
        points=[('Every hour, not once a day', 'GOES-19 scans the water every hour. Breakline keeps the newest clear look at every spot and tells you how old it is.'),
                ('Through the clouds', 'Cloud-free daily blends and 1- and 3-day composites fill the holes on a cloudy morning.'),
                ('Breaks drawn, then scored', 'Temp breaks are outlined with their strength, then scored with color, current and the bottom into ranked picks.')],
        faq=[('Where does the SST come from?', 'NOAA GOES-19 (hourly), NOAA and NASA polar-orbiting satellites and the NASA JPL MUR cloud-free analysis, plus Copernicus Marine for color and currents.'),
             ('What about clouds?', 'Clouds block every water-temp satellite. Breakline keeps the newest clear reading for each spot, shows its age, and has cloud-free blends and multi-day composites.')],
    ),
    'offshore-fishing-charts': dict(
        title='Offshore Fishing Charts That Tell You Where to Go · Breakline',
        desc='Offshore fishing charts on your phone: water temp, color, currents and altimetry, plus ranked spots with miles, bearing and depth from your inlet. Works offline. 5 days free.',
        kicker='Offshore fishing charts', h1='Offshore fishing charts<br>that tell you where to go.',
        lead='Water temp, color, currents, altimetry and weedlines on one chart, and a ranked list of spots from your inlet with the miles, bearing and depth to each.',
        shot=('ad-tuna-picks.jpg', 'Breakline offshore fishing chart with the Where to fish list: pick 1 scores 88 of 100, 61 nm at 138 degrees from Ocean City Inlet', 640, 1164),
        sample=('Yellowfin out of Ocean City Inlet', '1. 88/100', '61 nm @ 138°T · 475 fm', '72.0°F · temp break · color edge · canyon wall'),
        points=[('Every layer in one place', 'SST, color, altimetry, currents (satellite, HYCOM and RTOFS), weedlines, salinity, oxygen, wind and seas.'),
                ('A spot, not a picture', 'Every layer feeds one score, so you get numbered picks inside your run instead of a chart to decode.'),
                ('Works with no signal', 'Save your area at the dock and it is all there 80 miles out. Spots in lat/long or Loran, GPX to your plotter.')],
        faq=[('Does it work offshore with no cell service?', 'Yes. Save your area before you leave and the charts are on the phone.'),
             ('Can I use my Loran numbers?', 'Yes. Show the grid in Loran TDs, lat/long or both, and every saved spot keeps its TDs.')],
    ),
}


def page(slug, p):
    e = html.escape
    pts = ''.join(f'<div class="card"><h3>{e(h)}</h3><p>{e(t)}</p></div>' for h, t in p['points'])
    parts = ''.join(f'<div class="card"><h3>{e(h)}</h3><p>{e(t)}</p></div>' for h, t in PICK_PARTS)
    qa = p['faq'] + [
        ('How does the free trial work?', 'Create an account and you get everything for 5 days, no card needed. Then it\'s $100 a year to keep going. Cancel any time.'),
        ('Can I navigate with it?', 'No. Breakline is a fishing planning tool. Always navigate with proper charts and your own electronics.')]
    faq = ''.join(f'<details><summary>{e(q)}</summary><p>{e(a)}</p></details>' for q, a in qa)
    img, alt, iw, ih = p['shot']
    tall = ' tall' if ih > iw else ''
    s_where, s_rank, s_nav, s_why = p['sample']
    ld = json.dumps({'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': [
        {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in qa]}, ensure_ascii=False)
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b1622">
<title>{e(p['title'])}</title>
<meta name="description" content="{e(p['desc'])}">
<link rel="canonical" href="{SITE}/{slug}">
<meta property="og:title" content="{e(p['title'])}">
<meta property="og:description" content="{e(p['desc'])}">
<meta property="og:image" content="{SITE}/img/{img}">
<link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" as="image" href="img/{img}" fetchpriority="high">
<link rel="stylesheet" href="site.css">
<script src="track.js"></script>
<script type="application/ld+json">{ld}</script>
</head>
<body class="landing">
<!-- Google Ads landing page ({slug}); built by landing/build.py -->
<header class="nav">
  <a class="brand" href="/"><img src="icon.svg" alt="" width="30" height="30"><span>Breakline</span></a>
  <div class="cta"><a class="btn ghost" href="/app">Sign in</a><a class="btn" href="/app?signup">Start free trial</a></div>
</header>

<section class="hero">
  <div class="hero-copy">
    <p class="kicker">{e(p['kicker'])}</p>
    <h1>{p['h1']}</h1>
    <p class="lead">{e(p['lead'])}</p>
    <div class="pick-card" aria-label="Example pick">
      <p class="pick-where">{e(s_where)}</p>
      <p class="pick-main"><b>{e(s_rank)}</b><span>{e(s_nav)}</span></p>
      <p class="pick-why">{e(s_why)}</p>
    </div>
    <div class="hero-btns"><a class="btn big" href="/app?signup">Start your 5-day free trial</a></div>
    <p class="fine">5 days free, no card needed. Then $100 a year. Phone, tablet and computer.</p>
  </div>
  <figure class="hero-shot shot{tall}"><img src="img/{img}" alt="{e(alt)}" width="{iw}" height="{ih}" fetchpriority="high"></figure>
</section>

<section class="band">
  <p class="kicker">What a pick tells you</p>
  <h2>A spot first. The charts are the reasons.</h2>
  <div class="grid three">{parts}</div>
</section>

<section class="band">
  <div class="grid three">{pts}</div>
</section>

<section class="band">
  <p class="kicker">Also in every plan</p>
  <h2>Built for the run out and back</h2>
  <div class="grid three">
    <div class="card"><h3>Find your water</h3><p>Set the temp, depth, color, current and breaks you want, and every patch inside your run that matches is marked.</p></div>
    <div class="card"><h3>Offshore, no signal</h3><p>Save your area at the dock and the charts are on the phone 80 miles out.</p></div>
    <div class="card"><h3>Inlet and weather</h3><p>Wind, seas and a fishing score for each day from NOAA forecasts, so you pick the day before you pick the spot.</p></div>
    <div class="card"><h3>Works when NOAA doesn't</h3><p>Breakline keeps its own copy of every chart, checked every 10 minutes, so an outage doesn't cost you the morning.</p></div>
  </div>
  <p class="sub center">Covers Maine to Brazil: the canyons, the Carolinas, Florida, the Gulf, the Bahamas, Bermuda and the Caribbean, Cabo, Central and South America. <a href="/#coverage">See every port</a>.</p>
</section>

<section class="band pricing">
  <h2>Pick a plan after the trial</h2>
  <div class="plans">
    <div class="plan">
      <div class="plan-head"><h3>Breakline Pro</h3><p class="price">$100<small>/year</small></p></div>
      <p class="fine plan-sub">Every chart, the ranked spots, Plan my day, alerts and offline. About $8.33 a month, billed yearly.</p>
      <a class="btn big" href="/app?signup">Start your 5-day free trial</a>
    </div>
    <div class="plan plan-ai">
      <div class="plan-head"><h3>Pro + AI</h3><p class="price">$200<small>/year</small></p></div>
      <p class="fine plan-sub">Everything in Pro, plus Ask Breakline: ask where to go tomorrow and it answers from the same charts.</p>
      <a class="btn big ghost" href="/app?signup">Start your 5-day free trial</a>
    </div>
  </div>
  <p class="fine center">5 days free, no card needed. Cancel any time.</p>
</section>

<section class="band faq">
  <h2>Questions</h2>
  {faq}
</section>

<section class="final">
  <h2>See where you'd fish tomorrow.</h2>
  <a class="btn big" href="/app?signup">Start your 5-day free trial</a>
</section>

<footer>
  <div class="brand"><img src="icon.svg" alt="" width="22" height="22"><span>Breakline</span></div>
  <p>Satellite data from NOAA, NASA and Copernicus Marine. Not for navigation.</p>
  <p><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/feedback">Send feedback</a></p>
  <p>&copy; 2026 Breakline, LLC</p>
</footer>
</body>
</html>
'''


def merge_sitemap():
    """Add these pages to sitemap.xml without dropping the guide pages seo/build.py put there."""
    sm = os.path.join(ROOT, 'sitemap.xml')
    s = open(sm, encoding='utf-8').read() if os.path.exists(sm) else ''
    have = set(re.findall(r'<loc>([^<]+)</loc>', s))
    lines = re.findall(r'  <url>.*?</url>', s)
    for slug in PAGES:
        if f'{SITE}/{slug}' not in have:
            lines.insert(1 if lines else 0, f'  <url><loc>{SITE}/{slug}</loc></url>')
    open(sm, 'w', encoding='utf-8', newline='\n').write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + '\n'.join(lines) + '\n</urlset>\n')


if __name__ == '__main__':
    for slug, p in PAGES.items():
        open(os.path.join(ROOT, f'{slug}.html'), 'w', encoding='utf-8', newline='\n').write(page(slug, p))
    merge_sitemap()
    print('built', len(PAGES), 'pages; sitemap merged')
