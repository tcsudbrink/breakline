# Breakline tutorial reels: shared brief (used by the weekly scheduled tasks)

Tyler approved on 2026-12-02: 4 tutorial reels, AI voiceover, one per week (Tuesdays 9 AM ET), each sent to him for approval before posting.

## Format
- 1080x1920 vertical, 30-45 s, 30 fps, H.264 + AAC. File: marketing/reels/<slug>/<slug>.mp4
- Footage = REAL captures of the live app (https://www.breaklinefishing.com/app) via headless Chrome:
  node (%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\node-v26.13.1-win-x64\node.exe) + mobile/store/tools/cdp.mjs.
  cdp.mjs writes shots and results.json into the PLAN file's folder. Capture at w 432, h 768, scale 2.5 (= 1080x1920), mobile true.
  Hide the sign-in gate with: document.getElementById('gate').hidden=true;document.body.classList.remove('gated')
  For tutorials, KEEP the app UI visible (layer buttons, panels, legend) because showing where to tap is the point. Open panels by clicking the real buttons with js steps; look at app.html / app.js for ids. Never reference the app's S object (not global).
  Use storage keys like the water-report plans (breakline.home, breakline.species, breakline.view, breakline.zoom, breakline.prod, breakline.ov, breakline.maxRun). See marketing/water-reports/morehead-bluefin/_raw/plan.json.
  Water temp layer: use the HOURLY one (prod "goes"), Tyler's rule; fall back to "sst" only if clouds blank it.
  Pick an area with clear, interesting water that day (Florida/Gulf Stream in winter usually; check a capture first).
- 5-8 scenes. Each scene: one capture with a slow push-in or pan (ffmpeg zoompan), plus a big on-screen caption (white bold Segoe UI, dark rounded box, upper third, max ~8 words) matching the voice line. Optional: a highlight ring/arrow drawn with PIL on the thing being explained.
- CURSOR CHANGE (Tyler, 2026-12-03, overrides the still-capture + zoompan scenes above): footage is a live screen recording
  with a visible mouse cursor, click ripples and the caption bar, made with mobile/store/tools/record.mjs (read its header;
  template plan marketing/shorts/2026-12-03-demo/plan.json). Write the voice script first, generate the voiceover, then
  size each scene's waits/moves to its voice line so the click lands as the line names it. Show the actual taps the
  tutorial teaches (layer buttons, tapping a spot for the readout, hovering across a break, the picks). Lay the voiceover
  over the recording with ffmpeg (replace the recorder's silent track). Check a contact sheet before sending to Tyler.
- First 2 seconds = the hook (caption + voice). Last scene = "Try Breakline free at breaklinefishing.com" card with the logo (icon-512.png).
- ffmpeg: %LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin\ffmpeg.exe

## Voice
- vidIQ voiceover (mcp vidiq_voiceover_generate), voice "Chris - Charming, Down-to-Earth", voiceId iP95p4xoKVk53GoZ742B. Same voice for every reel.
- Pass scriptLines (one line per scene) so each line gets its own startSeconds; time each scene to its line. ~28 credits per 1,000 characters; a reel script is ~500-700 characters.
- Script voice: a captain explaining it to a buddy at the dock. Plain words, short sentences, no hype, no emojis, no em dashes. Only true claims about what the app does (check app.js / guide.html if unsure). ~90-110 words total.

## Approval (Tyler's rule)
Send Tyler the finished mp4 (SendUserFile) plus the script and the post caption, and ask before posting. Never post without his yes in chat. If he wants changes, revise and re-send.

## Posting (only after his yes), with Claude in Chrome; Tyler is signed in, never type passwords
- Instagram: instagram.com/breaklinefishing, Create > Post (or Reel), upload the mp4, crop Original/9:16, Next, Next, insert caption via a synthetic ClipboardEvent('paste') with javascript_tool (NEVER the system clipboard), Share.
- Facebook: facebook.com/breaklinefishing acting as the Breakline Page, Reel (or Photo/video with the mp4), same caption method, Post; dismiss "Not now" on the Call Now prompt.
- YouTube: studio.youtube.com/channel/UCjySIAkB4WGJXRR_d7_qE8Q/videos/upload?d=ud on the Breakline brand channel (@breaklinefishingcharts; switch account if it shows the personal channel), title "<Topic> #shorts", description = caption + https://www.breaklinefishing.com/?utm_source=youtube&utm_medium=social&utm_campaign=<slug>, "No, it's not made for kids", Next x3, Public, Publish.
Verify each is live, then tell Tyler in a few lines.

## Caption
2-4 short lines on what the reel teaches, then "Try Breakline free at breaklinefishing.com", then 5-7 hashtags (#offshorefishing #fishingcharts #sstcharts #breakline + topic ones). No emojis, no em dashes.
