# Store image tools

1. Capture real app screens (headless Chrome, live site, usage logging blocked):
   `node cdp.mjs p_phone.json` (430x780 @3), `node cdp.mjs p_ipad.json` (1032x1376 @2), `node cdp.mjs p_fg.json` (1024x500 @2).
   Move the `raw_*.png` files into `raw/` here.
2. `python compose.py` writes the finished images to `mobile/store/`:
   - `ios-6.9/` 1320x2868 (App Store iPhone 6.9")
   - `ios-ipad-13/` 2064x2752 (App Store iPad 13"; the iOS app targets iPad too)
   - `play-phone/` 1080x1920 (Google Play phone)
   - `play-feature-graphic.png` 1024x500, `play-icon-512.png`
No prices or trial wording in any image (Apple 3.1.1). The gate is hidden in the capture so signed-out screens show the chart.
