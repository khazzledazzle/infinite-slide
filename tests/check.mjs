// Browser checks for Infinite Slide. Not needed to run or build the app.
//
//   npm i --no-save playwright-core        (once, anywhere on the NODE_PATH)
//   node tests/check.mjs [folder] [--json]
//
// Serves the folder (default: the repo root), opens it in headless Chromium and checks the
// things that have broken or wasted battery before. Uses Playwright's Chromium, or set
// CHROME=/path/to/chrome.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const root = resolve(args.find((a) => !a.startsWith('--')) || join(dirname(fileURLToPath(import.meta.url)), '..'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  if (existsSync(cache)) {
    for (const d of readdirSync(cache).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
      for (const arch of ['chrome-mac-arm64', 'chrome-mac', 'chrome-mac-x64']) {
        const p = join(cache, d, arch, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
        if (existsSync(p)) return p;
      }
    }
  }
  return undefined;   // let Playwright look for its own
}

const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = resolve(join(root, p));
    if (!file.startsWith(root)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + '/';

// Runs in the page before the app: counts draws, fakes the screen wake lock, and lets a test
// slow the frame clock down to 30 a second (what an iPhone does in Low Power Mode).
const probe = () => {
  window.__probe = { draws: 0, locks: 0, rafHz: 0 };
  const d = WebGL2RenderingContext.prototype.drawArrays;
  WebGL2RenderingContext.prototype.drawArrays = function (...a) { window.__probe.draws++; return d.apply(this, a); };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
    request: async () => {
      window.__probe.locks++;
      const s = { released: false, listeners: [], addEventListener(t, f) { this.listeners.push(f); },
        release: async function () { if (!this.released) { this.released = true; window.__probe.locks--; this.listeners.forEach((f) => f()); } } };
      return s;
    } } });
  const raf = window.requestAnimationFrame.bind(window);
  let last = 0;
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (window.__probe.rafHz && t - last < 1000 / window.__probe.rafHz - 2) return window.requestAnimationFrame(cb);
    last = t; cb(t);
  });
};

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: String(detail) }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: findChrome(), args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
async function open() {
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(probe);
  await page.goto(url);
  await page.waitForTimeout(400);
  return { page, errors };
}
const drawsPerSecond = async (page, ms = 1500) => {
  const a = await page.evaluate(() => window.__probe.draws);
  await page.waitForTimeout(ms);
  return Math.round(((await page.evaluate(() => window.__probe.draws)) - a) / (ms / 1000));
};

try {
  // 1. Loads, starts, pauses.
  {
    const { page, errors } = await open();
    check('start screen is drawn', (await drawsPerSecond(page, 800)) > 5, 'draws behind the start screen');
    await page.click('#start');
    await page.waitForTimeout(500);
    check('Start hides the start screen', await page.evaluate(() => document.getElementById('intro').hidden), '');
    const running = await drawsPerSecond(page);
    check('ride is drawn while running', running > 20, running + ' draws a second');
    const d0 = await page.evaluate(() => window.__slide.dist);
    await page.keyboard.down('ArrowUp'); await page.waitForTimeout(700); await page.keyboard.up('ArrowUp');
    check('arrow keys speed the ride up', await page.evaluate(() => window.__slide.speed) > 14, 'speed ' + (await page.evaluate(() => window.__slide.speed)).toFixed(1));
    check('the ride moves forward', await page.evaluate(() => window.__slide.dist) > d0, '');
    check('screen is kept awake while riding', await page.evaluate(() => window.__probe.locks) === 1, (await page.evaluate(() => window.__probe.locks)) + ' wake lock(s)');

    await page.click('#pause');
    await page.waitForTimeout(1500);                         // let the picture settle
    const paused = await drawsPerSecond(page, 2000);
    check('nothing is drawn while paused', paused === 0, paused + ' draws a second while paused');
    check('screen may sleep while paused', await page.evaluate(() => window.__probe.locks) === 0, (await page.evaluate(() => window.__probe.locks)) + ' wake lock(s) held while paused');
    await page.click('#pause');
    await page.waitForTimeout(300);
    check('resume draws again', (await drawsPerSecond(page, 800)) > 20, '');
    check('screen is kept awake again after resume', await page.evaluate(() => window.__probe.locks) === 1, '');

    // Keys must not stay stuck if the window loses focus mid-press.
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(200);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForTimeout(1500);
    const steer = await page.evaluate(() => window.__slide.steer);
    check('a held key lets go when the window loses focus', Math.abs(steer) < 0.05, 'steer ' + steer.toFixed(2));
    await page.keyboard.up('ArrowRight');

    // Capital letters (Caps Lock) and the space bar.
    await page.keyboard.press('M');
    check('capital M mutes', await page.evaluate(() => window.SlideAudio.muted), '');
    await page.keyboard.press('m');
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    check('space bar pauses', await page.evaluate(() => !window.__slide.running), '');
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    check('space bar resumes', await page.evaluate(() => window.__slide.running), '');

    // The graphics context is thrown away by the system now and then (iOS does it in the background).
    const lost = await page.evaluate(async () => {
      const gl = document.getElementById('c').getContext('webgl2');
      const ext = gl.getExtension('WEBGL_lose_context');
      if (!ext) return 'no extension';
      ext.loseContext(); await new Promise((r) => setTimeout(r, 300));
      ext.restoreContext(); await new Promise((r) => setTimeout(r, 600));
      return gl.isContextLost() ? 'still lost' : 'restored';
    });
    await page.waitForTimeout(300);
    const before = errors.length;
    const after = await drawsPerSecond(page, 1000);
    const glErr = await page.evaluate(() => document.getElementById('c').getContext('webgl2').getError());
    check('ride comes back after the graphics context is lost', lost === 'restored' && after > 20 && glErr === 0 && errors.length === before,
      lost + ', ' + after + ' draws a second, GL error ' + glErr);
    check('no errors in the console', errors.length === 0, errors.join(' | ') || 'none');
    await page.close();
  }

  // 2. A resting thumb must not switch tilt steering off.
  {
    const { page } = await open();
    await page.click('#start');
    await page.waitForTimeout(300);
    await page.mouse.move(450, 300); await page.mouse.down(); await page.waitForTimeout(300);
    const resting = await page.evaluate(() => window.__slide.input);
    await page.mouse.move(560, 300, { steps: 4 }); await page.waitForTimeout(600);
    const dragging = await page.evaluate(() => [window.__slide.input, window.__slide.steer]);
    await page.mouse.up();
    check('a finger resting on the screen does not take over steering', resting !== 'touch', 'input while resting: ' + resting);
    check('dragging still steers', dragging[0] === 'touch' && dragging[1] > 0.2, 'input ' + dragging[0] + ', steer ' + dragging[1].toFixed(2));
    await page.close();
  }

  // 2b. Tilt: neutral must be right after the view is turned, and a sensor that stops must let go.
  {
    const { page } = await open();
    await page.click('#start');
    await page.evaluate(() => {
      window.__feed = (x, y, z) => { const e = new Event('devicemotion'); e.accelerationIncludingGravity = { x, y, z }; window.dispatchEvent(e); };
      window.__hold = (x, y, z, ms) => new Promise((done) => { const t0 = performance.now(); const id = setInterval(() => { window.__feed(x, y, z); if (performance.now() - t0 > ms) { clearInterval(id); done(); } }, 16); });
    });
    await page.evaluate(() => window.__hold(0, -7, -7, 500));           // held steady, screen facing the rider
    await page.evaluate(() => window.__hold(3.5, -6, -7, 700));         // rolled to one side
    const tilted = await page.evaluate(() => [window.__slide.input, Math.abs(window.__slide.steer)]);
    check('tilting steers', tilted[0] === 'tilt' && tilted[1] > 0.2, 'input ' + tilted[0] + ', steer ' + tilted[1].toFixed(2));
    await page.click('#turn');                                           // view turned: same grip is the new neutral
    await page.evaluate(() => window.__hold(3.5, -6, -7, 1500));
    const speed0 = await page.evaluate(() => window.__slide.speed);
    await page.evaluate(() => window.__hold(3.5, -6, -7, 1000));
    const afterTurn = await page.evaluate(() => [window.__slide.steer, window.__slide.speed]);
    check('holding still after turning the view is neutral', Math.abs(afterTurn[0]) < 0.05 && Math.abs(afterTurn[1] - speed0) < 0.01,
      'steer ' + afterTurn[0].toFixed(2) + ', speed change ' + (afterTurn[1] - speed0).toFixed(2));
    await page.click('#turn'); await page.click('#turn');                // back to upright
    await page.evaluate(() => window.__hold(0, -7, -7, 500));
    await page.evaluate(() => window.__hold(0, -9.5, -2, 600));          // tipped forward, then the sensor stops
    await page.waitForTimeout(1500);
    const s1 = await page.evaluate(() => window.__slide.speed);
    await page.waitForTimeout(600);
    const s2 = await page.evaluate(() => window.__slide.speed);
    check('a sensor that stops reporting lets go', Math.abs(s2 - s1) < 0.01, 'speed change with no readings: ' + (s2 - s1).toFixed(2));
    await page.close();
  }

  // 2b2. Leaving the page before Start must not leave the ride silent.
  {
    const { page } = await open();
    await page.evaluate(() => { let v = 'hidden'; Object.defineProperty(document, 'visibilityState', { get: () => v });
      document.dispatchEvent(new Event('visibilitychange')); v = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
    await page.click('#start'); await page.waitForTimeout(600);
    const st = await page.evaluate(() => window.SlideAudio.state);
    check('sound plays after leaving and coming back before Start', st === 'running', st);
    await page.close();
  }

  // 2c. Muted sound must stop working, not just go quiet.
  {
    const { page } = await open();
    await page.click('#start');
    await page.waitForTimeout(600);
    const playing = await page.evaluate(() => window.SlideAudio.state);
    await page.keyboard.press('m');
    await page.waitForTimeout(1200);
    const mutedState = await page.evaluate(() => window.SlideAudio.state);
    await page.keyboard.press('m');
    await page.waitForTimeout(500);
    const back = await page.evaluate(() => window.SlideAudio.state);
    check('sound engine sleeps while muted and wakes after', playing === 'running' && mutedState === 'suspended' && back === 'running', playing + ' -> ' + mutedState + ' -> ' + back);
    await page.close();
  }

  // 2d. Settings: changed on the pause screen, applied at once, remembered after a reload.
  {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(probe);
    await page.goto(url); await page.waitForTimeout(400);
    const pick = async (k, v) => {
      const sw = page.locator('#settings [data-sw="' + k + '"]');
      if (!(await sw.count())) return page.click('#settings button[data-key="' + k + '"][data-val="' + v + '"]');
      if ((await sw.getAttribute('aria-checked') === 'true') !== (v === await sw.getAttribute('data-on'))) await sw.click();
    };
    const pixel = async () => { await page.waitForTimeout(250); return (await page.screenshot({ clip: { x: 0, y: 300, width: 120, height: 80 } })).toString('base64').slice(-60); };   // a corner with no buttons
    check('start screen offers six color themes', await page.locator('#themes button').count() === 6, '');
    await page.click('#start'); await page.waitForTimeout(400);
    const w0 = await page.evaluate(() => document.getElementById('c').width);
    await page.click('#pause'); await page.waitForTimeout(300);
    check('pause screen shows the settings and fits the screen', await page.evaluate(() => {
      const r = document.getElementById('resume').getBoundingClientRect(), h = document.querySelector('#paused h1').getBoundingClientRect();
      return document.querySelectorAll('#settings .cell').length === 9 && h.top >= 0 && r.bottom <= innerHeight; }), '');
    await pick('theme', 'lava'); await pick('quality', 'saver'); await pick('fps', '1'); await pick('invx', '1'); await pick('feel', 'gentle'); await pick('world', '2'); await pick('rings', '0'); await pick('muted', '1');
    await page.click('#resume'); await page.waitForTimeout(1500);
    check('Keep riding resumes', await page.evaluate(() => window.__slide.running), '');
    const w1 = await page.evaluate(() => document.getElementById('c').width);
    check('battery saver lowers sharpness', w1 < w0, 'canvas width ' + w0 + ' -> ' + w1);
    const saverRate = await drawsPerSecond(page, 2000);
    check('battery saver draws about 30 a second', saverRate >= 24 && saverRate <= 34, saverRate + ' draws a second');
    check('frame rate readout appears only when switched on', /fps/.test(await page.textContent('#fps')) && await page.isVisible('#fps'), await page.textContent('#fps'));
    check('fixed world is applied', await page.evaluate(() => window.__slide.wa === 2 && window.__slide.wmix === 0), '');
    check('sound setting mutes', await page.evaluate(() => window.SlideAudio.muted), '');
    await page.reload(); await page.waitForTimeout(500);
    const kept = await page.evaluate(() => ['theme', 'quality', 'fps', 'invx', 'feel', 'world', 'rings', 'muted'].map((k) => localStorage.getItem('slide.' + k)).join(' '));
    check('settings are remembered after a reload', kept === 'lava saver 1 1 gentle 2 0 1' && await page.isChecked('#invx') && !(await page.isChecked('#ringsOpt'))
      && await page.evaluate(() => document.querySelector('#themes button.on').dataset.val === 'lava') && !(await page.isVisible('#fps')) === false, kept);
    // Themes change the picture; the first theme puts the original back.
    await page.evaluate(() => { ['quality', 'world', 'rings', 'fps', 'muted', 'invx', 'feel'].forEach((k) => localStorage.removeItem('slide.' + k)); });
    await page.reload(); await page.waitForTimeout(500);
    await page.click('#start'); await page.waitForTimeout(300); await page.click('#pause'); await page.waitForTimeout(300);
    const lava = await pixel(); await pick('theme', 'bubblegum'); const gum = await pixel(); await pick('theme', 'lava'); const lava2 = await pixel();
    check('color themes change the picture', lava !== gum && lava === lava2, lava === gum ? 'no change' : 'changed, and changed back');
    check('no errors in the console with the new settings', errors.length === 0, errors.join(' | ') || 'none');
    await ctx.close();
  }

  // 2d2. The settings page fits every screen, turned sideways or not, with nothing cut off or overlapping.
  for (const [w, h, touch] of [[844, 390, 0], [667, 375, 0], [568, 320, 0], [1180, 820, 0], [1440, 900, 0], [390, 844, 1], [820, 1180, 1]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: !!touch, isMobile: !!touch });
    const page = await ctx.newPage();
    await page.goto(url); await page.waitForTimeout(200);
    await page.evaluate(() => { document.getElementById('paused').hidden = false; document.getElementById('intro').hidden = true; });
    const bad = await page.evaluate(() => {
      const box = (e) => e.getBoundingClientRect(), out = [];
      const all = [...document.querySelectorAll('#paused h1, #settings button, #settings span, #resume')];
      all.forEach((e) => { const r = box(e); if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push('off screen: ' + (e.textContent || e.title)); });
      const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const btn = [...document.querySelectorAll('#settings button, #resume, #hud button')].filter((e) => box(e).width);
      btn.forEach((a, i) => btn.slice(i + 1).forEach((b) => { if (hit(box(a), box(b))) out.push('overlap: ' + (a.textContent || a.title) + ' / ' + (b.textContent || b.title)); }));
      return out;
    });
    check('settings fit ' + w + 'x' + h, bad.length === 0, bad.slice(0, 3).join('; ') || 'all inside');
    await ctx.close();
  }

  // 2e. Lights to catch, and the journey through worlds.
  {
    const { page, errors } = await open();
    check('lights to catch are on by default', await page.isChecked('#ringsOpt'), '');
    await page.click('#start'); await page.waitForTimeout(300);
    check('light counter shows when lights are on', await page.isVisible('#lights'), '');
    const put = (cx) => page.evaluate((cx) => { const S = window.__slide; S.rings.list = [{ d: S.dist + 8, cx, done: false }]; }, cx);
    await page.evaluate(() => { window.__blinks = 0; document.getElementById('lights').addEventListener('animationstart', () => window.__blinks++); });
    await put(0);
    const burst = await page.evaluate(() => new Promise((done) => { let top = 0; const t0 = performance.now(), id = setInterval(() => {
      top = Math.max(top, window.__slide.rings.burst); if (performance.now() - t0 > 2200) { clearInterval(id); done([top, window.__slide.rings.burst]); } }, 10); }));
    check('a caught light bursts, then the picture clears', burst[0] > 0.8 && burst[1] === 0, 'reached ' + burst[0].toFixed(2));
    const mid = await page.evaluate(() => window.__slide.rings.streak);
    await page.evaluate(() => { const A = window.SlideAudio, f = A.miss; window.__missed = 0; A.miss = () => { window.__missed++; f(); }; });
    await put(0.36); await page.waitForTimeout(1200);
    const missed = await page.evaluate(() => [document.getElementById('lights').textContent, window.__slide.speed > 3]);
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(700);
    await put(0.36); await page.waitForTimeout(1200);
    await page.keyboard.up('ArrowRight');
    const right = await page.evaluate(() => window.__slide.rings.streak);
    const shown = await page.textContent('#lights');
    check('the count changes without blinking', await page.evaluate(() => window.__blinks) === 0, '');
    // Easy enough for kids: a slight tilt is enough, and top speed still leaves time to react.
    await page.evaluate(() => { window.__tilt = 0; setInterval(() => { const a = window.__tilt * Math.PI / 180, e = new Event('devicemotion');
      e.accelerationIncludingGravity = { x: 9.8 * Math.sin(a), y: -6.9 * Math.cos(a), z: -6.9 * Math.cos(a) }; window.dispatchEvent(e); }, 16); });
    await page.waitForTimeout(900);
    await page.evaluate(() => { window.__tilt = 9; });
    await page.waitForTimeout(1200);
    const lean = await page.evaluate(() => Math.sign(window.__slide.steer));
    await put(0.36 * lean); await page.waitForTimeout(1200);
    const slight = await page.evaluate(() => [window.__slide.rings.streak, window.__slide.steer]);
    const seen = await page.evaluate(() => new Promise((done) => { const S = window.__slide; S.speed = 46; window.__tilt = 0;
      S.rings.list = [{ d: S.dist + 45, cx: 0, done: false }]; const r = S.rings.list[0], t0 = performance.now();
      const id = setInterval(() => { S.speed = 46; if (r.done || performance.now() - t0 > 8000) { clearInterval(id); done((performance.now() - t0) / 1000); } }, 10); }));
    check('a slight tilt (9 degrees) catches a side light', slight[0] === 2, slight[0] + ' caught, steer ' + slight[1].toFixed(2));
    check('at top speed a light is in sight for over 2.5 seconds', seen > 2.5 && seen < 8, seen.toFixed(1) + ' s');
    check('riding straight catches a middle light', mid === 1, mid + ' caught');
    check('a miss lets the music start a new climb', await page.evaluate(() => window.__missed) >= 1, '');
    check('missing a light takes the streak back to 0', /\b0$/.test(missed[0]) && missed[1], 'shows ' + missed[0] + ', ride carries on');
    check('steering right catches a light on the right', right === 1 && /\b1$/.test(shown), 'streak ' + right + ', shows ' + shown);
    // Five rings in a row climb through the chord that is playing: always higher, never the same note
    // twice, never a sour semitone against the music, and never high enough to hurt.
    const climb = await page.evaluate(async () => {
      const A = window.SlideAudio, make = BaseAudioContext.prototype.createOscillator, out = [];
      let made = [];
      BaseAudioContext.prototype.createOscillator = function () { const o = make.call(this); made.push(o); return o; };
      const S = window.__slide;          // keep the ride's own lights far away, or a miss restarts the climb
      S.rings.list = [1, 2, 3].map((i) => ({ d: S.dist + i * 1e5, cx: 0, done: false }));
      for (let w = 0; w < 4; w++) {
        document.querySelector('#settings [data-key=world][data-val="' + w + '"]').click();
        const run = []; let sour = 0;
        for (let k = 1; k <= 5; k++) {
          await new Promise((r) => setTimeout(r, 250));
          A.chime(k, k === 5);            // the first call may also book the next chord's pad notes
          made = []; A.chime(k, k === 5);
          const n = made.map((o) => Math.round(69 + 12 * Math.log2(o.frequency.value / 440)));
          run.push(n.length === 1 ? n[0] : NaN);
          for (const c of A.sounding) if (c.weight > 0.3) for (const p of c.notes) if ([1, 11].includes(Math.abs(p - n[0]) % 12)) sour++;
        }
        out.push({ run, sour });
      }
      BaseAudioContext.prototype.createOscillator = make;
      S.rings.list = [];
      document.querySelector('#settings [data-key=world][data-val=journey]').click();
      return out;
    });
    const said = climb.map((c) => c.run.join(' ')).join(' | ');
    check('five catches in a row climb without repeating a note, in every world', climb.every((c) => c.run.every((n, i) => n > (i ? c.run[i - 1] : 0))), said);
    check('catch notes never clash with the chord that is playing', climb.every((c) => c.sour === 0), '');
    check('catch notes stay low enough to be easy on the ears', climb.every((c) => Math.max(...c.run) <= 79), '');
    await page.evaluate(() => { window.__slide.worldT = 76; });
    await page.waitForTimeout(700);
    const fading = await page.evaluate(() => [window.__slide.wa, window.__slide.wb, window.__slide.wmix]);
    await page.evaluate(() => { window.__slide.worldT = 81; });
    await page.waitForTimeout(500);
    const arrived = await page.evaluate(() => [window.__slide.wa, document.getElementById('toast').textContent]);
    check('the journey fades from one world into the next', fading[0] === 0 && fading[1] === 1 && fading[2] > 0.2 && fading[2] < 1, 'mix ' + fading[2].toFixed(2));
    check('arriving in a new world names it', arrived[0] === 1 && arrived[1] === 'Above the clouds', arrived[1]);
    for (const w of [2, 3]) { await page.evaluate((w) => { window.__slide.worldT = 80 * w + 5; }, w); await page.waitForTimeout(400); }
    check('every world draws without errors', errors.length === 0 && await page.evaluate(() => document.getElementById('c').getContext('webgl2').getError()) === 0, errors.join(' | ') || 'none');
    await page.close();
  }

  // 2f. Ready, Set, Slide on a touch device with a tilt sensor.
  {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto(url); await page.waitForTimeout(300);
    await page.evaluate(() => { window.__g = [2.5, -7, -7]; window.__wobble = 2; setInterval(() => { const e = new Event('devicemotion');
      e.accelerationIncludingGravity = { x: window.__g[0] + window.__wobble * Math.sin(performance.now() / 130), y: window.__g[1], z: window.__g[2] }; window.dispatchEvent(e); }, 16); });
    await page.tap('#start'); await page.waitForTimeout(1500);
    const waiting = await page.evaluate(() => [!document.getElementById('ready').hidden, window.__slide.running]);
    check('ready screen waits while the device is moving', waiting[0] && !waiting[1], 'ready shown ' + waiting[0] + ', riding ' + waiting[1]);
    await page.evaluate(() => { window.__wobble = 0; });
    await page.waitForTimeout(2600);
    const go = await page.evaluate(() => [document.getElementById('ready').hidden, window.__slide.running, Math.abs(window.__slide.steer)]);
    check('held steady, the ride begins with that grip as neutral', go[0] && go[1] && go[2] < 0.05, 'riding ' + go[1] + ', steer ' + go[2].toFixed(2));
    await page.close();
    const p2 = await ctx.newPage();
    await p2.goto(url); await p2.waitForTimeout(300);
    await p2.tap('#start'); await p2.waitForTimeout(2000);
    check('no tilt sensor: the ready screen steps aside by itself', await p2.evaluate(() => document.getElementById('ready').hidden && window.__slide.running), '');
    await ctx.close();
  }

  // 2g. Works with no signal after one visit. (The single-file copy has no sw.js and is skipped.)
  if (existsSync(join(root, 'sw.js'))) {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 } });
    const page = await ctx.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(800);
    const told = await page.isVisible('#offline');
    await ctx.setOffline(true);
    let ok = false;
    try { await page.reload(); await page.waitForTimeout(500); await page.click('#start'); await page.waitForTimeout(500);
      ok = await page.evaluate(() => window.__slide.running && !document.getElementById('c').getContext('webgl2').isContextLost()); } catch (e) { ok = false; }
    check('the ride starts with no signal after one visit', ok && told, ok ? 'reloaded and started offline' : 'failed offline');
    await ctx.close();
  }

  // 3. A steady 30 frames a second (Low Power Mode) is not "slow": sharpness must stay.
  {
    const { page } = await open();
    await page.click('#start');
    await page.waitForTimeout(300);
    const w0 = await page.evaluate(() => document.getElementById('c').width);
    await page.evaluate(() => { window.__probe.rafHz = 30; });
    await page.waitForTimeout(16000);
    const w1 = await page.evaluate(() => document.getElementById('c').width);
    check('picture stays sharp at a steady 30 frames a second', w1 === w0, 'canvas width ' + w0 + ' -> ' + w1);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
if (asJson) console.log(JSON.stringify(results, null, 1));
else {
  for (const r of results) console.log((r.ok ? 'ok    ' : 'FAIL  ') + r.name + (r.detail ? '  (' + r.detail + ')' : ''));
  console.log('\n' + (results.length - failed.length) + ' of ' + results.length + ' passed');
}
process.exit(failed.length ? 1 : 0);
