# Breakline Google Ads plan (rebuilt 2026-12-12)

Account 628-399-7701. Campaign **Breakline - Search - Winter South**: PAUSED, $20/day, Manual CPC, Search only.
Locations: FL, AL, MS, LA, TX, PR, plus NC, SC and GA (added 2026-12-12; most early sign-ups are Hatteras and Oregon Inlet).
**Launch gate (Tyler 2026-12-14): stays paused until the app is live in the App Store / Play Store.** The $500 credit needs $500 spent by 2027-01-29, so if launch lands after about Jan 4, raise the daily budget to finish $500 in time (or accept losing the credit).
Built from `marketing/google-ads/make_bulk.py` (bulk upload) and `landing/build.py` (pages).

## What changed and why

- **Keyword Planner (US, Dec 2025 to Nov 2026):** the "chart" keywords people would type for an app like this barely get searched. 14 of the first 26 keywords were flagged *Low search volume*, so Google would never have shown them. The demand is in **fish + place + water** searches. These run 1K-10K a month with top-of-page bids of $0.50-$1.60: sailfish, swordfish, mahi, tuna water temperature, kite fishing, the Gulf Stream map and oil rig fishing.
- **Positioning:** every ad and page leads with the spot ("tells you where to go"), and the charts are the reasons why.
- **Quality Score levers:**
  - **Ad relevance:** one ad group per search intent, with the keyword in 3-5 headlines.
  - **Landing page:** the H1 repeats the search, an example pick sits under the H1, the trial button is above the fold on phones, there is FAQ schema, and both plans are shown.
  - **Expected CTR:** 6 sitelinks, 7 callouts and a structured snippet. Before this the account had no assets at all.

## Ad groups

| Ad group | Max CPC | Landing page | Search volume (US) |
|---|---|---|---|
| Where to Fish | $2.00 | /where-to-fish-offshore (new) | small, highest intent |
| Sailfish | $1.50 | /sailfish-fishing-charts (new) | 100-1K per term; FL winter peak |
| Swordfish | $1.50 | /swordfish-fishing-charts | "swordfish fishing" 1K-10K |
| Tuna Spots | $1.50 | /tuna-fishing-charts | "tuna water temperature" was already eligible |
| Mahi & Wahoo | $1.25 | /mahi-fishing-charts (new) | "mahi fishing" 1K-10K |
| Gulf Rigs | $1.50 | /gulf-rig-fishing-map | "oil rig fishing" 100-1K |
| SST & Satellite | $2.00 | /sst-charts | "sst map" 1K-10K, "sst charts" 100-1K |
| Gulf Stream | $1.50 | /gulf-stream-chart | "gulf stream map" 1K-10K |
| Competitors | $2.50, **PAUSED** | /where-to-fish-offshore | roffs 1K-10K; ripcharts and hilton's cost $7-38 a click |
| Brand (added 2026-12-14) | $1.00 | / (home) | "breakline fishing", app, charts; FB posts say "search Breakline Fishing" |

Competitors also got 8 more names on 2026-12-14 (breakpoint maps, sofs/salty offshore charts, fishtrack charts, sirius fish mapping), via 4-brand.csv.

Conversion tracking checked 2026-12-14: Sign-up and Purchase actions exist (Primary, "Awaiting conversions"), and the live track.js carries AW-18605254684 + the sign_up label.

The old 4 ad groups (SST charts, Offshore charts, Tuna, Billfish) are paused, not deleted.

**Negatives:** 116 at campaign level (3-negatives.txt): freshwater, inshore gear, food, jobs, beach, games, "wicked tuna", "gulfstream park", aircraft and similar. The old broad "game" negative was removed because it blocked "big game fishing". make_bulk.py asserts that no negative blocks one of our own keywords.

## Turning it on (Tyler only: it spends money)

1. Campaign > Enable. The $500 credit needs $500 spent by 2027-01-29: $20/day from mid-December gets there.
2. Leave Competitors paused for the first week. Then enable it if the rest is converting.
3. **Day 3:** Insights > Search terms. Add junk as negatives and add converting terms as phrase keywords.
4. **Day 14:**
   - Pause keywords with 30+ clicks and no sign-up.
   - Raise bids on ad groups that sign people up.
   - Read Quality Score (Keywords > Columns > Quality Score). It shows after a keyword has enough impressions.
5. At about 15 sign-ups, switch to Maximize conversions. At 30 or more, switch to Target CPA.

## Copy rules

- No "free through December 31" in ads. Ads say "Free Trial, No Card Needed", which stays true after Jan 1. The pages still swap their own copy with tools/promo_copy.py.
- No competitor names in ad text. Bidding on the names is allowed.
- Headlines are 30 characters or fewer and descriptions 90 or fewer; make_bulk.py asserts both.

## Reading results

- Supabase `profiles.signup_source` holds the campaign, the keyword, the gclid and the landing page. Final URLs carry utm_campaign=winter-south&utm_content=<page>.
- Supabase `follow_up` lists lapsed trials to call.
