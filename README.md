# Infinite Slide

An endless first-person ride down a glowing slide. Static web page: no build step, no libraries.

## Files
- `index.html` — page, start screen, buttons
- `shader.js` — the slide visuals (WebGL2 fragment shader): slide, color themes, the four worlds outside, the lights to catch
- `main.js` — tilt / touch / keyboard input, speed, settings, worlds, lights, full screen, wake lock
- `audio.js` — whoosh and generated music, a different sound for each world, and the notes for a caught light, played from the chord that is sounding
- `sw.js` — keeps a copy on the device so the ride starts with no signal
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
Opens the app in a hidden Chromium and runs 62 checks: things that have gone wrong before, and every setting. It cannot stand in for a real iPhone.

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

## Settings
Pause the ride to change any of these mid-ride. All are remembered on the device.
- **Colors** — Bubblegum (the original), Deep Ocean, Lava, Northern Lights, Rainbow, Night. Also on the start screen.
- **World outside** — Journey drifts through Deep space, Above the clouds, Underwater and Crystal cave, 80 seconds each with a 10 second fade; or pick one to stay in. Each world has its own light and sound.
- **Picture** — Beautiful (the original), Balanced, Saver (softer, 30 pictures a second).
- **Tilt feel** — Gentle, Normal, Sharp: how far the device must tilt.
- **Lights to catch** — glowing hoops on the left, middle or right. On by default. A slight tilt toward one catches it: it bursts into glass shards and plays the next note up; five in a row finish the chord, then the climb starts again on whatever chord is playing. Each world has its own sound. The count at the bottom left is your streak; a miss takes it back to 0. Every fifth in a row sets the colors spinning. Missing one does nothing.
- **Flip steering**, **Flip forward / back**, **Sound**.
- **Show frame rate** — off unless switched on; shows pictures a second, picture size and quality.

On a phone or tablet with a tilt sensor, Start shows a bubble that follows the tilt. Hold steady and the ride begins with that grip as neutral. Tap to skip.

## On the TV
A web page cannot send its picture to an Apple TV by itself (Safari only AirPlays ordinary video files). What works with no extra code: turn rotation lock **off**, hold the iPhone sideways, then Control Center > Screen Mirroring > the Apple TV. The phone stays the controller and the TV shows the ride. With rotation lock on, the TV shows the ride turned on its side. Not tried on a real Apple TV yet.

## Not tested yet
Tilt on a real iPhone or iPad, home-screen full screen, and frame rate on device.
