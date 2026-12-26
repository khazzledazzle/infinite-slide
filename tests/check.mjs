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
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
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
