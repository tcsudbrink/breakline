"""Google Ads bulk-upload sheet for the winter search campaign (Tools > Bulk actions > Uploads).
Campaign is created PAUSED. Source plan: landing/ADS-PLAN.md."""
import csv
import os

CAMP = "Breakline - Search - Winter South"
SITE = "https://www.breaklinefishing.com"
COLS = ["Campaign", "Campaign Status", "Campaign Type", "Networks", "Budget", "Budget type", "Bid Strategy Type", "Languages", "EU political ads",
        "Location", "Ad Group", "Ad Group Status", "Max CPC", "Keyword", "Criterion Type", "Status", "Ad type", "Final URL", "Path 1", "Path 2"] \
    + [f"Headline {i}" for i in range(1, 16)] + [f"Description {i}" for i in range(1, 5)]

LOCATIONS = ["Florida, United States", "Alabama, United States", "Mississippi, United States", "Louisiana, United States",
             "Texas, United States", "Puerto Rico"]
NEG = ["jobs", "job", "salary", "career", "navionics", "nautical chart", "navigation", "depth chart", "lake", "lakes", "freshwater",
       "bass", "crappie", "walleye", "ice fishing", "fishing license", "fishing report", "charter", "charters", "boat rental", "rental",
       "recipe", "seafood", "restaurant", "aquarium", "fish tank", "minecraft", "game", "stardew", "tattoo", "weather radar", "hurricane"]
COMMON_H = ["See Tomorrow's Water", "Temp Breaks Drawn for You", "Try It Free for 5 Days", "Color, Altimetry, Currents",
            "Gulf Stream Temps Hourly", "Satellite Fishing Charts", "Works Offshore, No Signal", "Loran or Lat/Long Spots",
            "Find Your Water Fast", "$100 a Year, Every Layer", "Hourly Water Temp Charts"]
D_COMMON = ["Hourly GOES-19 water temp, cloud-free blends and temp breaks drawn for you. 5 days free.",
            "Temp, color, altimetry and currents on one chart, with picks for where to fish. $100/yr.",
            "See where today's breaks will be tomorrow, moved by the current forecast. Try it free."]
GROUPS = [
    ("SST charts", "/sst-charts?utm_source=google&utm_medium=cpc&utm_campaign=sst", "SST", "Charts",
     ["SST Charts for Fishing", "Sea Surface Temp Charts", "Offshore Fishing Charts"],
     "Set your port, run and conditions. Breakline marks every patch of water that matches.",
     [("sst charts", "Phrase"), ("sst charts", "Exact"), ("sea surface temperature charts", "Phrase"), ("sst fishing charts", "Phrase"),
      ("water temperature charts offshore", "Phrase"), ("gulf stream temperature chart", "Phrase"), ("ocean temperature map fishing", "Phrase"), ("sst map", "Phrase")]),
    ("Offshore charts", "/offshore-fishing-charts?utm_source=google&utm_medium=cpc&utm_campaign=offshore", "Offshore", "Charts",
     ["Offshore Fishing Charts", "Satellite Fishing Charts App", "Find Tuna Water Faster"],
     "Set your port, run and conditions. Breakline marks every patch of water that matches.",
     [("offshore fishing charts", "Phrase"), ("offshore fishing app", "Phrase"), ("fishing charts app", "Phrase"), ("satellite fishing charts", "Phrase"),
      ("chlorophyll fishing charts", "Phrase"), ("altimetry fishing charts", "Phrase"), ("fishing satellite maps", "Phrase")]),
    ("Tuna", "/tuna-fishing-charts?utm_source=google&utm_medium=cpc&utm_campaign=tuna", "Tuna", "Charts",
     ["Tuna Fishing Charts", "Find Tuna Water Faster", "Yellowfin Temp Breaks"],
     "Yellowfin, bigeye, bluefin and blackfin temps scored inside your run. 5-day free trial.",
     [("tuna fishing charts", "Phrase"), ("yellowfin tuna charts", "Phrase"), ("where to find tuna offshore", "Phrase"), ("tuna water temperature", "Phrase"),
      ("bluefin tuna charts", "Phrase"), ("blackfin tuna charts", "Phrase")]),
    ("Billfish", "/marlin-fishing-charts?utm_source=google&utm_medium=cpc&utm_campaign=billfish", "Billfish", "Charts",
     ["Marlin & Billfish Charts", "Sailfish Water Temps", "Find the Eddies Fast"],
     "Warm and cold eddies under the clouds, with the edges where bait stacks up. Try it free.",
     [("marlin fishing charts", "Phrase"), ("billfish charts", "Phrase"), ("white marlin water temperature", "Phrase"), ("blue marlin charts", "Phrase"),
      ("sailfish charts", "Phrase")]),
]


def row(**kw):
    r = {c: "" for c in COLS}
    for k, v in kw.items():
        r[k.replace("_", " ")] = v
    return r


def main():
    camp = dict(Campaign=CAMP, Campaign_Status="Paused", Campaign_Type="Search", Networks="Google search", Budget="20", Budget_type="Daily",
                Bid_Strategy_Type="Manual CPC", Languages="en", EU_political_ads="No")
    rows = [row(**camp)]
    rows += [row(**camp, Location=l) for l in LOCATIONS]   # campaign settings repeated so the row reads as a targeting edit
    rows += [row(Campaign=CAMP, Keyword=n, Criterion_Type="Campaign Negative Broad") for n in NEG]
    for name, url, p1, p2, own, d4, kws in GROUPS:
        rows.append(row(Campaign=CAMP, Ad_Group=name, Ad_Group_Status="Enabled", Max_CPC="2.50"))
        rows += [row(Campaign=CAMP, Ad_Group=name, Keyword=k, Criterion_Type=t, Status="Enabled") for k, t in kws]
        heads = list(dict.fromkeys(own + COMMON_H))[:15]
        assert all(len(h) <= 30 for h in heads), [h for h in heads if len(h) > 30]
        descs = D_COMMON + [d4]
        assert all(len(d) <= 90 for d in descs), [d for d in descs if len(d) > 90]
        r = row(Campaign=CAMP, Ad_Group=name, Ad_type="Responsive search ad", Final_URL=SITE + url, Path_1=p1, Path_2=p2, Status="Enabled")
        for i, h in enumerate(heads, 1): r[f"Headline {i}"] = h
        for i, d in enumerate(descs, 1): r[f"Description {i}"] = d
        rows.append(r)
    here = os.path.dirname(os.path.abspath(__file__))
    # Step 1: campaign (Paused), ad groups, keywords, ads. Step 2 (after step 1 is applied): locations.
    # Negative keywords go in by hand (Campaign > Keywords > Negative keywords): bulk upload rejects them.
    core = [r for r in rows if not r["Location"] and "Negative" not in r["Criterion Type"]]
    locs = [{**{c: "" for c in COLS}, "Campaign": CAMP, "Location": l} for l in LOCATIONS]
    for name, part in (("1-campaign.csv", core), ("2-locations.csv", locs)):
        with open(os.path.join(here, name), "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=COLS); w.writeheader(); w.writerows(part)
        print(name, len(part), "rows")
    open(os.path.join(here, "3-negatives.txt"), "w").write(chr(10).join(NEG) + chr(10))


if __name__ == "__main__":
    main()
