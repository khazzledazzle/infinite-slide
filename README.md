# Infinite Slide

An endless first-person ride down a glowing slide. Static web page: no build step, no libraries.

## Files
- `index.html` — page, start screen, buttons
- `shader.js` — the slide visuals (WebGL2 fragment shader)
- `main.js` — tilt / touch / keyboard input, speed, full screen, wake lock
- `audio.js` — whoosh and generated music
- `manifest.webmanifest`, `icon-*.png` — home-screen app setup
- `a2hs/` — home-screen walkthrough pop-up (philfung/add-to-homescreen 4.6.0, MIT); shows on phones (not iPad) in a browser, up to 3 times, never in the home-screen app
- `build.py` — rebuilds `dist/` (single-file copy and site zip) from the files above; run `python3 build.py` after every change
- `reference/` — photos of the real slide
- `tests/check.mjs` — browser checks (pause, tilt, keys, sound, graphics recovery); not part of the app

## Run on the Mac
```bash
python3 -m http.server 8765 --bind 127.0.0.1
```
Open http://127.0.0.1:8765/ — arrow keys or WASD steer, drag works too, `M` mutes, Space or `P` pauses.

## Check it still works
```bash
npm i --no-save playwright-core
node tests/check.mjs
```
Opens the app in a hidden Chromium and checks 23 things that have gone wrong before. It cannot stand in for a real iPhone.

## Test on iPhone / iPad (needs an https address)
1. Open the https link in Safari.
2. Share > Add to Home Screen, then open it from the new icon.
3. Hold the device sideways the way you want to ride and tap Start.
4. Tap Allow when asked for Motion & Orientation access.
5. Check: left/right tilt steers, forward dives and speeds up, back climbs and slows,
   blur grows with speed, the roof opens and closes, sound plays (ringer switch must be on).
6. If a direction is backwards: reload, tick "Flip steering" or "Flip forward / back" on the start screen.

## Controls
- Neutral is the angle you hold when you tap Start. The target button re-centers.
- Speed never drops below a slow crawl and tops out at a ceiling.
- A finger resting on the screen does nothing; drag about a centimetre to steer by touch.
- Paused, the ride stops drawing and the screen is allowed to sleep. Muted, the sound engine stops.

## Not tested yet
Tilt on a real iPhone or iPad, home-screen full screen, and frame rate on device.
