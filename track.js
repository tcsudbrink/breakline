// Breakline ad tracking, shared by the website and the app.
// 1. Remembers where a visitor came from (UTM tags and Google Ads click ids). Sign-up saves it on the account,
//    so you can see which ads bring paying customers (Supabase -> profiles -> signup_source).
// 2. Once ADS_ID and the labels are filled in, loads Google's tag and reports sign-ups and purchases to Google Ads.
//    Google Ads -> Goals -> Conversions -> New conversion action -> Website -> "Add manually with code":
//    copy the AW-... id into ADS_ID and each action's label into LABELS.
// 3. Once META_PIXEL is filled in, loads the Meta (Facebook/Instagram) pixel: PageView on every page, plus
//    CompleteRegistration on sign-up and Purchase on payment, so Meta ads can optimize for sign-ups and build
//    retargeting audiences. Meta Events Manager -> Connect data -> Web -> Meta Pixel: copy the numeric dataset id.
(() => {
  const ADS_ID = 'AW-18605254684';                    // Google Ads 628-399-7701 (Breakline)
  const LABELS = { sign_up: 'Y0VKCNuWhsMdEJzQ1qdF', purchase: '1mrXCNiWhsMdEJzQ1qdF' };
  const META_PIXEL = '';                               // Meta pixel / dataset id (digits only); empty = off
  const META_EVENTS = { sign_up: 'CompleteRegistration', purchase: 'Purchase' };
  const KEY = 'breakline.adsrc', PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid'];
  const q = new URLSearchParams(location.search), hit = {};
  for (const k of PARAMS) if (q.get(k)) hit[k] = q.get(k).slice(0, 150);
  let src = null;
  try { src = JSON.parse(localStorage.getItem(KEY)); if (!src || !src.at) src = null; } catch (e) { src = null; }
  // a new ad click replaces the old one; otherwise keep the first visit
  if (Object.keys(hit).length || !src) {
    let ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { /* bad referrer */ }
    if (ref === location.hostname) ref = '';
    src = { ...hit, landing: location.pathname, ref, at: new Date().toISOString() };
    try { localStorage.setItem(KEY, JSON.stringify(src)); } catch (e) { /* private mode */ }
  }
  window.blSource = () => src;

  // Inside the iOS / Android app (Capacitor injects window.Capacitor before page scripts): no Google Ads tag and no
  // Meta pixel. Apple counts third-party ad pixels as tracking (App Tracking Transparency prompt + "Data Used to
  // Track You" label); keeping them website-only avoids both. The first-party ad source above is still saved.
  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (NATIVE) { window.blTrack = () => {}; return; }

  if (ADS_ID) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', ADS_ID);
    const s = document.createElement('script'); s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${ADS_ID}`;
    document.head.appendChild(s);
  }
  if (/^\d{6,20}$/.test(META_PIXEL)) {
    /* Meta's standard loader, unminified */
    const fbq = window.fbq = function fbq() { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments); };
    if (!window._fbq) window._fbq = fbq;
    fbq.push = fbq; fbq.loaded = true; fbq.version = '2.0'; fbq.queue = [];
    const s = document.createElement('script'); s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(s);
    fbq('init', META_PIXEL);
    fbq('track', 'PageView');
  }
  window.blTrack = (name, extra = {}) => {
    if (ADS_ID && LABELS[name] && window.gtag) window.gtag('event', 'conversion', { send_to: `${ADS_ID}/${LABELS[name]}`, ...extra });
    if (window.fbq && META_EVENTS[name]) window.fbq('track', META_EVENTS[name], extra.value ? { value: extra.value, currency: extra.currency || 'USD' } : {});
  };
})();

// Founding member month (Tyler 2026-12-07): the site pages say "free through December 31" (tools/promo_copy.py on).
// From 2027-01-01 (midnight ET) this puts the normal "5 days free" copy back in the browser, in case the pages
// haven't been reverted yet with tools/promo_copy.py off.
(() => {
  if (Date.now() < Date.parse('2027-01-01T05:00:00Z') || /\/app/.test(location.pathname)) return;
  const PAIRS = [
    ['Create an account and you get everything free through December 31, no card needed', 'Create an account and you get everything for 5 days, no card needed'],
    ['Try everything free through December 31, AI assistant included, no card needed', 'Try everything free for 5 days, AI assistant included, no card needed'],
    ['Open the full chart: free through December 31', 'Open the full chart: 5 days free'],
    ['Start free through December 31', 'Start your 5-day free trial'],
    ['Free through December 31, no card needed', '5 days free, no card needed'],
    ['Free through December 31, then $100 a year', '5 days free, then $100 a year'],
    ['free trial through December 31, then $100 per year', '5-day free trial, then $100 per year'],
  ];
  const fix = () => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (/December 31/.test(n.nodeValue)) { let v = n.nodeValue; for (const [a, b] of PAIRS) v = v.split(a).join(b); n.nodeValue = v; }
  };
  if (document.body) fix(); else document.addEventListener('DOMContentLoaded', fix);
})();
