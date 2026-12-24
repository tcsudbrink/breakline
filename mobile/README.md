# Breakline for iOS and Android

A Capacitor shell around https://www.breaklinefishing.com/app. The app loads the live site, so every web update
reaches the phones with no app-store release. It adds native location permission prompts, the app icon and splash,
and an offline screen. Inside the app, Stripe and gift buttons are always hidden (App Store / Play rules: digital
subscriptions sold in an app must go through Apple / Google billing). In-app purchases: see IN-APP-PURCHASES.md.

## Builds (GitHub Actions: .github/workflows/mobile.yml)
Runs on every push that touches `mobile/`, or by hand (Actions > mobile > Run workflow).
- **Android:** artifact `breakline-android-debug-apk`. Download, unzip, copy the .apk to an Android phone, open it
  (allow "install unknown apps" once). For Google Play add these repo secrets and it also builds a signed `.aab`:
  `ANDROID_KEYSTORE_B64` (base64 of a .jks upload key), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- **iOS:** artifact `breakline-ios-simulator-app` (proves it compiles; runs in the Xcode simulator on a Mac).
  Job `ios-release`: signed App Store build uploaded to App Store Connect / TestFlight. Needs secrets APPLE_TEAM_ID,
  APPLE_API_KEY_ID, APPLE_API_ISSUER_ID, APPLE_API_KEY_P8 (App Store Connect API key, Admin). Build number = 100 + run number.

## Store checklist
- Google Play Console ($25 one-time), app id `com.breaklinefishing.app`, privacy policy URL, data-safety form (location: on device only).
- Apple Developer Program, App Store Connect record with bundle id `com.breaklinefishing.app`, privacy labels, screenshots.
- Apple may reject an app that is "just a website" (guideline 4.2); location + navigation + MOB help.

## Local
`npm install`, then `npx cap sync`. `npx cap open android` needs Android Studio; iOS needs a Mac with Xcode.
`node make_assets.cjs && npx capacitor-assets generate` rebuilds the icon and splash from ../icon.svg.
