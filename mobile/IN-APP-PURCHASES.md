# In-app purchases: setup

The code is in the app and switched off. It turns on when the two RevenueCat app keys are filled in (`RC_KEY` in app.js).
Until then the phone apps sell nothing and show no prices.

How it works: Apple or Google takes the payment, RevenueCat checks the receipt, `api/_store.js` writes the same
`public.subscriptions` row Stripe writes. One plan per account: the website won't sell to someone with a store plan,
and the app won't sell to someone with a website plan or gift.

## Names to use exactly
| | Pro | Pro + AI |
|---|---|---|
| Product id (both stores) | `breakline_pro_yearly` | `breakline_pro_ai_yearly` |
| Length | 1 year | 1 year |
| US price | $100.00, same as the website | $200.00, same as the website |
| Google base plan id | `yearly` | `yearly` |

Website, Google and Apple all charge the same US price. Google rounds a bulk price to $99.99 / $199.99, so set the US row by hand.
Google: both plans made and activated 2026-12-15. Apple: not made yet; choose the $100.00 and $200.00 price points.

The app itself is listed as **Free** on both stores. "Paid" means paying before the download, which would block the trial.
Product ids can never be reused once made, even after deleting, so copy them exactly.

No free trial or intro offer in the stores: the 5-day trial already runs in the app.

## Steps, once both developer accounts are open
1. **App Store Connect:** accept the Paid Apps agreement and enter bank and tax details (Tyler). Apply for the Small Business Program (15% fee).
   Make one subscription group, "Breakline", with Pro + AI as level 1 and Pro as level 2, so moving up takes effect right away.
   Each product needs a display name, description, price and a review screenshot.
2. **Play Console:** finish the payments profile for selling (Tyler). A build with the purchases plugin has to be uploaded to
   internal testing before subscriptions can be added. Then make the two subscriptions, each with an auto-renewing yearly base plan.
3. **RevenueCat:** create the account and one project (Tyler). Add the iOS and Android apps (`com.breaklinefishing.app`), upload the
   store credentials it asks for, import both products, and put both in one **current** offering as two packages.
   For Google this is a service account key file (guide: revenuecat.com/docs/service-credentials/creating-play-service-credentials). It can take up to 36 hours to start working, so do it early.
   Restore behavior: transfer to the new app user id (the default).
   Done 2026-12-15: project, Android app, both Google products, and the `default` offering (packages `pro_yearly`, `pro_ai_yearly`).
   No entitlements needed: the server reads subscriptions. Google Cloud project, service account and Play Console access (Breakline only) are done too. Key file uploaded, credentials valid, both products Published, Google real-time notifications connected and tested 2026-12-15. Still to do: the iOS app and its products.
4. **RevenueCat webhook:** `https://www.breaklinefishing.com/api/account?op=store-hook`, all events, production and sandbox,
   with an Authorization header value Tyler makes up (long and random).
5. **Vercel env (Tyler pastes):** `REVENUECAT_SECRET_KEY` (RevenueCat secret API key, v1) and `REVENUECAT_WEBHOOK_AUTH` (the same header value). Redeploy.
6. **app.js (Android done in v349, 2026-12-15; iPhone waits for Apple):** put the two public app keys (`appl_...`, `goog_...`) in `RC_KEY`, bump the version, release.
7. **Test with sandbox buyers on real phones:** buy Pro, upgrade, cancel, restore, sign in on a second account. Owner alerts say [TEST].

Submit the two Apple subscriptions together with the first app version that has them.

`MainActivity` must stay `launchMode="singleTop"`: with singleTask, Android can cancel a purchase while the buyer approves it in their bank app.

## Checks
- `node uat/store.test.mjs` (server rules, everything faked)
- Database change: `supabase/store-purchases.sql` (adds `subscriptions.store`). It must run BEFORE this code goes live.

## iPhone (done 2026-12-24)
- App Store Connect subscription group "Breakline": Pro + AI Yearly (`breakline_pro_ai_yearly`, level 1, $200) and Pro Yearly (`breakline_pro_yearly`, level 2, $100). Both still need a purchase-screen review screenshot and must go to review with an app version.
- RevenueCat app "Breakline (App Store)", bundle com.breaklinefishing.app, In-App Purchase key uploaded. Products added by hand (no App Store Connect API key, so no import) and attached to the `default` offering packages `pro_ai_yearly` and `pro_yearly`.
- `RC_KEY.ios` set in app.js (v435). No new app build needed: the iOS app loads the live site and build 126 has the Purchases plugin.
