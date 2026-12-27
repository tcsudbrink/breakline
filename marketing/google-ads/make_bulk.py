"""Google Ads bulk-upload sheet for the winter search campaign (Tools > Bulk actions > Uploads). Campaign stays PAUSED.
Rebuilt 2026-12-12 from Keyword Planner volumes. 14 of the first 26 keywords were "Low search volume" and could never
serve. The rebuild leads with a spot ("tells you where to go"): one ad group per search intent, each pointing at a
landing page whose H1 repeats the search (landing/build.py). Plan + reasoning: landing/ADS-PLAN.md.

Outputs:
  1-campaign.csv   old 4 ad groups -> Paused; 9 new ad groups, keywords, one RSA each (Competitors starts Paused)
  2-locations.csv  adds NC, SC, GA (upload after 1)
  3-negatives.txt  paste into Tools > Shared library > Negative keyword lists, then apply the list to the campaign
"""
import csv
import os

CAMP = "Breakline - Search - Winter South"
SITE = "https://www.breaklinefishing.com"
COLS = ["Campaign", "Location", "Ad Group", "Ad Group Status", "Max CPC", "Keyword", "Criterion Type", "Status", "Ad type",
        "Final URL", "Path 1", "Path 2"] + [f"Headline {i}" for i in range(1, 16)] + [f"Description {i}" for i in range(1, 5)]

OLD_GROUPS = ["SST charts", "Offshore charts", "Tuna", "Billfish"]
NEW_LOCATIONS = ["North Carolina, United States", "South Carolina, United States", "Georgia, United States"]

# Shared headlines: the positioning (a spot, then why), the offer, the proof. 10 shared + 5 per group = 15.
COMMON_H = ["Tells You Where to Fish", "Spots Ranked From Your Inlet", "Miles, Bearing and Depth", "See Why Each Spot Scores",
            "Free Trial, No Card Needed", "$100 a Year for Every Chart", "Hourly Satellite Water Temp",
            "Works Offshore With No Signal", "Plan Your Day Before You Run", "Not Just Another Temp Chart"]
COMMON_D = ["Breakline hands you a spot: miles, bearing and depth from your inlet, scored for the fish.",
            "Each pick shows why: temp break, color edge, current and the bottom. Free trial, no card."]

P = "?utm_source=google&utm_medium=cpc&utm_campaign=winter-south&utm_content="
# (name, status, max cpc, landing slug, path1, path2, 5 own headlines, 2 own descriptions, [(keyword, match)])
GROUPS = [
    ("Where to Fish", "Enabled", "2.00", "where-to-fish-offshore", "Offshore", "Spots",
     ["Where to Fish Offshore Today", "Offshore Fishing Spots App", "Offshore Fishing Map & Spots", "Saltwater Fishing App",
      "Your Next Offshore Spot"],
     ["Set your inlet, fish and run. Get numbered offshore spots, ranked from today's satellite.",
      "Tuna, mahi, wahoo, sailfish, marlin, swordfish and bottom fish. Saves for use offshore."],
     [(k, "Phrase") for k in ["where to fish offshore", "offshore fishing spots", "offshore fishing map", "offshore fishing app",
                              "best offshore fishing app", "saltwater fishing app", "best saltwater fishing app", "deep sea fishing app",
                              "fishing spots app", "fishing points app", "fishing map app", "where to fish app", "offshore fishing forecast",
                              "saltwater fishing forecast", "gps fishing spots", "fishing coordinates", "offshore fishing gulf of mexico"]]
     + [("where to fish offshore", "Exact"), ("offshore fishing app", "Exact")]),
    ("Sailfish", "Enabled", "1.50", "sailfish-fishing-charts", "Sailfish", "Spots",
     ["Where to Catch Sailfish", "Sailfish Spots From Your Inlet", "Florida Sailfish Spots Today", "Kite Fishing Plans for Sails",
      "Reef Edge & Color Change"],
     ["Sailfish picks on the reef edge, color change and current line, ranked from your inlet.",
      "Kite or troll: Plan my day works out every drift from the current and wind. Try it free."],
     [(k, "Phrase") for k in ["sailfish fishing", "sailfish florida", "where to catch sailfish", "sailfish water temperature",
                              "sailfish charts", "sailfish spots", "kite fishing for sailfish", "kite fishing florida", "sailfish season"]]),
    ("Swordfish", "Enabled", "1.50", "swordfish-fishing-charts", "Swordfish", "Spots",
     ["Daytime Swordfishing Spots", "Where to Catch Swordfish", "Swordfish Drops, Ranked", "Florida Swordfish Charts",
      "Bottom Temp at Every Drop"],
     ["Daytime swordfish drops scored on depth, the wall and bottom temp, ranked from your inlet.",
      "Florida swords use NOAA multibeam relief from Fort Pierce to the Keys. Free trial."],
     [(k, "Phrase") for k in ["swordfish fishing", "swordfish fishing florida", "daytime swordfishing", "daytime swordfish",
                              "where to catch swordfish", "swordfish water temperature", "swordfish fishing spots", "deep drop swordfish",
                              "swordfish fishing charts"]]),
    ("Tuna Spots", "Enabled", "1.50", "tuna-fishing-charts", "Tuna", "Spots",
     ["Where to Catch Tuna", "Tuna Water Temperature", "Yellowfin & Blackfin Spots", "Tuna Spots From Your Inlet",
      "Temp Breaks & Color Edges"],
     ["Yellowfin, blackfin, bigeye and bluefin scored on tuna water temp, breaks and color edges.",
      "Canyon walls, eddy edges and Gulf rigs count too. Every pick has miles, bearing, depth."],
     [(k, "Phrase") for k in ["tuna water temperature", "where to catch tuna", "where to find tuna", "yellowfin tuna fishing",
                              "blackfin tuna fishing", "yellowfin tuna water temperature", "bluefin tuna water temperature",
                              "tuna fishing charts", "tuna fishing app", "tuna fishing gulf of mexico", "tuna fishing florida",
                              "tuna fishing outer banks"]]),
    ("Mahi & Wahoo", "Enabled", "1.25", "mahi-fishing-charts", "Mahi", "Weedlines",
     ["Where to Catch Mahi", "Weedlines From Satellite", "Mahi & Wahoo Spots Today", "Find the Weedline Faster",
      "Wahoo Spots From Your Inlet"],
     ["Weedlines found from satellite and laid over temp breaks, then ranked for mahi or wahoo.",
      "Switch the fish and the picks move: mahi, wahoo, blackfin, yellowfin. Try it free."],
     [(k, "Phrase") for k in ["mahi fishing", "mahi mahi fishing florida", "where to catch mahi", "mahi water temperature",
                              "wahoo fishing", "where to catch wahoo", "wahoo water temperature", "weedline map", "weedline fishing",
                              "sargassum fishing"]]),
    ("Gulf Rigs", "Enabled", "1.50", "gulf-rig-fishing-map", "Gulf-Rigs", "Map",
     ["Gulf Oil Rig Fishing Map", "Every Deepwater Gulf Rig", "Rigs Scored for Yellowfin", "Gulf Tuna & Blue Marlin Spots",
      "Oil Rig Fishing Spots"],
     ["Gulf platforms on the chart. Deepwater rigs add to the yellowfin and blue marlin scores.",
      "See which rigs sit on a temp break or color edge today, ranked from your port. Free trial."],
     [(k, "Phrase") for k in ["oil rig fishing", "gulf oil rig map", "oil rig fishing gulf of mexico", "gulf of mexico oil rig map",
                              "oil rig map gulf", "rig fishing gulf", "deep sea fishing gulf of mexico", "blue marlin gulf of mexico",
                              "yellowfin tuna gulf of mexico"]]),
    ("SST & Satellite", "Enabled", "2.00", "sst-charts", "SST", "Charts",
     ["SST Charts for Fishing", "Hourly SST Charts", "SST Charts + Where to Fish", "Sea Surface Temp Charts",
      "Satellite Fishing Charts"],
     ["Hourly GOES-19 SST, cloud-free blends and temp breaks drawn for you, then ranked spots.",
      "Color, currents, altimetry and weedlines on the same chart. Free trial, no card needed."],
     [("sst charts", "Exact")] + [(k, "Phrase") for k in [
         "sst charts", "sst chart", "sst map", "sst fishing", "sst fishing charts", "sea surface temperature fishing",
         "sea surface temperature charts", "water temperature charts offshore", "offshore water temperature",
         "ocean temperature map florida", "satellite fishing", "satellite fishing charts", "fishing satellite maps",
         "chlorophyll fishing charts", "fishing charts florida", "offshore fishing charts"]]),
    ("Gulf Stream", "Enabled", "1.50", "gulf-stream-chart", "Gulf-Stream", "Map",
     ["Gulf Stream Map Today", "Where the Gulf Stream Is Now", "Gulf Stream Water Temps", "Gulf Stream Edge Spots",
      "Gulf Stream Fishing Charts"],
     ["See where the Gulf Stream edge is now from hourly satellite water temp and currents.",
      "Then get ranked spots along the edge, with miles, bearing and depth from your inlet."],
     [(k, "Phrase") for k in ["gulf stream map", "where is the gulf stream", "gulf stream location", "gulf stream temperature",
                              "gulf stream water temperature", "gulf stream chart", "gulf stream current", "gulf stream fishing",
                              "distance to gulf stream"]]),
    ("Competitors", "Paused", "2.50", "where-to-fish-offshore", "Fishing", "Charts",
     ["Fishing Charts That Pick Spots", "Offshore Fishing Charts", "Satellite Fishing Charts App", "Charts Plus Ranked Spots",
      "Switch for $100 a Year"],
     ["Other charts show you the ocean. Breakline reads it and hands you a ranked spot.",
      "SST, color, altimetry, currents and weedlines, plus spots from your inlet. $100 a year."],
     [(k, "Phrase") for k in ["ripcharts", "rip charts", "roffs", "hiltons offshore", "hilton's realtime navigator", "fishtrack",
                              "salty offshore", "terrafin", "siriusxm fish mapping"]]),
]

# Added 2026-12-14 (Tyler: "yes, update it"): Brand group (Facebook posts say "search Breakline Fishing") and more
# competitor names. Uploaded on their own as 4-brand.csv so the 9 groups above are not duplicated.
BRAND = ("Brand", "Enabled", "1.00", "", "Breakline", "Fishing",
         ["Breakline Fishing Official", "Breakline: Where to Fish", "Breakline Fishing Charts", "Breakline Fishing App",
          "Try Breakline Free"],
         ["Breakline tells you where to go: ranked offshore spots with miles, bearing and depth.",
          "Pick your fish and your inlet. Tap #1 and see exactly why it scores. Free trial."],
         [(k, m) for k in ["breakline fishing", "breakline fishing app", "breakline fishing charts", "breakline app",
                           "breakline charts", "breaklinefishing", "breakline offshore"] for m in ("Phrase", "Exact")])
MORE_COMPETITORS = ["breakpoint maps", "breakpoint fishing app", "breakpoint fishing maps", "sofs charts",
                    "salty offshore charts", "fishtrack charts", "sirius fish mapping", "sirius marine fish mapping"]

NEG = """jobs job salary career hiring navionics "nautical chart" navigation "depth chart" nfl football fantasy
lake lakes river pond creek freshwater bass crappie walleye trout catfish carp "ice fishing" "fly fishing" pier kayak
license regulations "fishing report" charter charters rental rent "for sale" used rod reel lure lures tackle
recipe recipes cook cooking grill sushi poke canned steak "price per pound" mercury seafood restaurant
aquarium "fish tank" pet minecraft "video game" stardew "animal crossing" toy tattoo drawing coloring wallpaper clipart png
shirt hat sticker decal "wicked tuna" episode "tv show" netflix youtube video "weather radar" hurricane "el nino" "la nina"
"climate change" "global warming" cancun "punta cana" beach surf surfing swim swimming scuba "gulfstream park" racing casino
jet aircraft g650 g700 aerospace stock definition meaning worksheet homework quiz kids explosion "deepwater horizon" spill
cruise hotel resort""".split()


def neg_list():
    out, buf = [], None
    for w in NEG:  # re-join the quoted phrases
        if buf is not None:
            buf.append(w)
            if w.endswith('"'): out.append(' '.join(buf).strip('"')); buf = None
        elif w.startswith('"') and not w.endswith('"'): buf = [w]
        else: out.append(w.strip('"'))
    return out


def row(**kw):
    r = {c: "" for c in COLS}
    for k, v in kw.items(): r[k.replace("_", " ")] = v
    return r


def main():
    rows = [row(Campaign=CAMP, Ad_Group=g, Ad_Group_Status="Paused") for g in OLD_GROUPS]
    allk = {}
    for name, st, cpc, slug, p1, p2, own_h, own_d, kws in GROUPS:
        heads = list(dict.fromkeys(own_h + COMMON_H))
        descs = own_d + COMMON_D
        assert len(heads) == 15, (name, len(heads))
        assert all(len(h) <= 30 for h in heads), [h for h in heads if len(h) > 30]
        assert all(len(d) <= 90 for d in descs), [(d, len(d)) for d in descs if len(d) > 90]
        assert len(p1) <= 15 and len(p2) <= 15
        for k, m in kws:
            assert (k, m) not in allk, ("duplicate keyword", k, m, allk.get((k, m)), name)
            allk[(k, m)] = name
        rows.append(row(Campaign=CAMP, Ad_Group=name, Ad_Group_Status=st, Max_CPC=cpc))
        rows += [row(Campaign=CAMP, Ad_Group=name, Keyword=k, Criterion_Type=m, Status="Enabled") for k, m in kws]
        r = row(Campaign=CAMP, Ad_Group=name, Ad_type="Responsive search ad", Final_URL=f"{SITE}/{slug}{P}{slug}",
                Path_1=p1, Path_2=p2, Status="Enabled")
        for i, h in enumerate(heads, 1): r[f"Headline {i}"] = h
        for i, d in enumerate(descs, 1): r[f"Description {i}"] = d
        rows.append(r)
    negs = neg_list()
    for k, _ in allk:  # no negative may block one of our own keywords
        hit = [n for n in negs if f" {n} " in f" {k} "]
        assert not hit, (k, hit)
    here = os.path.dirname(os.path.abspath(__file__))
    for fname, part in (("1-campaign.csv", rows), ("2-locations.csv", [row(Campaign=CAMP, Location=l) for l in NEW_LOCATIONS])):
        with open(os.path.join(here, fname), "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=COLS); w.writeheader(); w.writerows(part)
        print(fname, len(part), "rows")
    open(os.path.join(here, "3-negatives.txt"), "w", encoding="utf-8").write("\n".join(negs) + "\n")
    brows = []
    name, st, cpc, slug, p1, p2, own_h, own_d, kws = BRAND
    heads = list(dict.fromkeys(own_h + COMMON_H)); descs = own_d + COMMON_D
    assert len(heads) == 15 and all(len(h) <= 30 for h in heads), [h for h in heads if len(h) > 30]
    assert all(len(d) <= 90 for d in descs), [(d, len(d)) for d in descs if len(d) > 90]
    brows.append(row(Campaign=CAMP, Ad_Group=name, Ad_Group_Status=st, Max_CPC=cpc))
    brows += [row(Campaign=CAMP, Ad_Group=name, Keyword=k, Criterion_Type=m, Status="Enabled") for k, m in kws]
    r = row(Campaign=CAMP, Ad_Group=name, Ad_type="Responsive search ad", Final_URL=f"{SITE}/{P}brand",
            Path_1=p1, Path_2=p2, Status="Enabled")
    for i, h in enumerate(heads, 1): r[f"Headline {i}"] = h
    for i, d in enumerate(descs, 1): r[f"Description {i}"] = d
    brows.append(r)
    for k in MORE_COMPETITORS:
        assert (k, "Phrase") not in allk, k
        brows.append(row(Campaign=CAMP, Ad_Group="Competitors", Keyword=k, Criterion_Type="Phrase", Status="Enabled"))
    for k, _ in kws + [(k, 0) for k in MORE_COMPETITORS]:
        hit = [n for n in negs if f" {n} " in f" {k} "]; assert not hit, (k, hit)
    with open(os.path.join(here, "4-brand.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLS); w.writeheader(); w.writerows(brows)
    print("4-brand.csv", len(brows), "rows")
    print("3-negatives.txt", len(negs), "negatives;", len(allk), "keywords in", len(GROUPS), "ad groups")


if __name__ == "__main__":
    main()
