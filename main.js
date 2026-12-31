(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const canvas = $('c'), intro = $('intro'), toastEl = $('toast'), msg = $('msg');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // ---------- tuning ----------
  const L = 0.8, PERIOD = 8192;
  const V_MIN = 4, V_MAX = 46, V_START = 13, ACCEL = 11;
  const K_MAX = 0.03;                       // strongest bend
  const DEAD_STEER = 3, MAX_STEER = 28;     // degrees of tilt
  const DEAD_PITCH = 4, MAX_PITCH = 26;

  // ---------- settings (remembered on this device) ----------
  const load = (k, d) => { try { const v = localStorage.getItem('slide.' + k); return v === null ? d : v; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem('slide.' + k, v); } catch (e) {} };
  const FEEL = { gentle: 1.35, normal: 1, sharp: 0.72 };             // how far the device must tilt for full effect
  // Picture quality: sharpness cap, motion-blur samples, sky samples, and a 30-a-second cap to save battery.
  const QUALITY = {
    beautiful: { scale: 1.5, blur: 6, sky: 4, cap30: false },         // the original picture
    balanced:  { scale: 1.2, blur: 4, sky: 2, cap30: false },
    saver:     { scale: 1.0, blur: 2, sky: 1, cap30: true },
  };
  // Colour themes: 12 colours the slide cycles through, two accent-panel colours, and a swatch for the button.
  const THEMES = {
    bubblegum: { name: 'Bubblegum', sw: '#ff5fb7,#9a4bff,#4f7bff', acc: [1, .5, .1, 1, .86, .22],
      pal: [1,.36,.72, 1,.10,.78, .60,.26,1, .22,.38,1, .20,.85,1, .50,.30,1, 1,.20,.85, 1,.50,.75, .30,.45,1, .35,1,.70, .72,.30,1, 1,.28,.62] },
    ocean: { name: 'Deep Ocean', sw: '#0b4dff,#00c2f0,#27e6cc', acc: [.6, 1, .9, .9, 1, 1],
      pal: [.10,.45,1, 0,.75,.95, .10,.30,.85, .15,.90,.80, .55,1,.90, .20,.40,1, 0,.65,1, .25,.80,.95, .12,.28,.75, .70,.95,1, .30,.50,1, 0,.85,.75] },
    lava: { name: 'Lava', sw: '#d91420,#ff6a00,#ffe14d', acc: [1, .95, .5, 1, 1, .85],
      pal: [1,.25,.05, 1,.45,0, .85,.08,.10, 1,.65,.10, 1,.90,.30, .95,.20,.15, 1,.35,0, .75,.05,.25, 1,.55,.05, 1,1,.55, .90,.15,.05, 1,.30,.20] },
    aurora: { name: 'Northern Lights', sw: '#26ff8c,#1ad9c0,#7a4dff', acc: [.7, 1, .6, 1, .6, .9],
      pal: [.15,1,.55, .10,.85,.75, .45,.30,1, .20,1,.40, .80,.40,1, .10,.70,.90, .30,1,.65, .55,.25,.95, .10,.95,.80, 1,.45,.85, .25,.90,.50, .35,.45,1] },
    rainbow: { name: 'Rainbow', sw: '#ff3b30,#ffd60a,#34c759,#0a84ff,#bf5af2', acc: [1, 1, 1, 1, .95, .6],
      pal: [1,.15,.15, 1,.50,.05, 1,.88,.10, .60,1,.10, .15,.95,.25, .10,1,.65, .10,.90,1, .10,.55,1, .20,.25,1, .55,.20,1, .95,.15,.90, 1,.15,.50] },
    night: { name: 'Night', sw: '#1c2260,#3a2c7a,#6f7fd9', acc: [.6, .7, 1, .9, .85, 1],
      pal: [.20,.22,.55, .30,.20,.60, .12,.18,.45, .25,.35,.70, .55,.65,1, .18,.15,.45, .28,.25,.62, .15,.25,.55, .22,.20,.50, .75,.70,1, .20,.28,.60, .32,.22,.55] },
  };
  // Worlds outside the slide: light tint, and how each one colours the sound.
  const WORLDS = [
    { name: 'Deep space',       short: 'Space',  light: [1, 1, 1],          audio: { tr: 0, tone: 16000, padHz: 1.15, padOct: .38, padTop: .18, attack: .008, hold: .024, tail: .95, level: .199, oct: .21, space: 1, air: 0, water: 0, cave: 0 } },
    { name: 'Above the clouds', short: 'Clouds', light: [1.08, 1.02, 0.96], audio: { tr: 5, tone: 18000, padHz: 1.5, padOct: .17, padTop: .05, attack: .021, hold: .024, tail: .81, level: .213, oct: .12, space: 0, air: 1, water: 0, cave: 0 } },
    { name: 'Underwater',       short: 'Ocean',  light: [0.80, 1.0, 1.08],  audio: { tr: -2, tone: 1100, padHz: .56, padOct: .48, padTop: .02, attack: .009, hold: .03, tail: .55, level: .154, oct: .55, space: 0, air: 0, water: 1, cave: 0 } },
    { name: 'Crystal cave',     short: 'Cave',   light: [0.95, 0.92, 1.10], audio: { tr: -5, tone: 8500, padHz: .92, padOct: .62, padTop: .25, attack: .005, hold: .035, tail: .44, level: .225, oct: .4, space: 0, air: 0, water: 0, cave: 1 } },
  ];
  const WORLD_SECS = 80, WORLD_FADE = 10;    // a journey spends this long in each world, fading into the next at the end
  const cfg = {
    invx: load('invx', '0'), invy: load('invy', '0'), muted: load('muted', '0'), feel: load('feel', 'normal'),
    theme: load('theme', 'bubblegum'), world: load('world', 'journey'), rings: load('rings', '1'),
    quality: load('quality', 'beautiful'), fps: load('fps', '0'),
  };
  if (!FEEL[cfg.feel]) cfg.feel = 'normal';
  if (!THEMES[cfg.theme]) cfg.theme = 'bubblegum';
  if (cfg.world !== 'journey' && !WORLDS[+cfg.world]) cfg.world = 'journey';
  if (!QUALITY[cfg.quality]) cfg.quality = 'beautiful';

  // ---------- WebGL ----------
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  function cannotDraw(text) { msg.textContent = text; $('start').disabled = true; }
  if (!gl) { cannotDraw('This browser cannot draw the slide (WebGL2 is missing). Update iOS and try again.'); return; }
  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const U = {};
  let glReady = false, dirty = true;        // dirty: the picture needs one more draw (used while paused)
  // Everything the graphics context holds. Run again if the system throws the context away,
  // which iOS does to pages left in the background.
  function setupGL() {
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, window.SLIDE_VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, window.SLIDE_FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    ['uRes', 'uTime', 'uBase', 'uFrac', 'uSpeed', 'uRoll', 'uYaw', 'uSkyPitch', 'uK', 'uCam', 'uLook',
     'uPal', 'uAccA', 'uAccB', 'uHue', 'uBlurN', 'uSkyN', 'uWA', 'uWB', 'uWMix', 'uLight', 'uRing', 'uFlash', 'uBurst']
      .forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
    gl.viewport(0, 0, canvas.width, canvas.height);
    glReady = true; dirty = true;
  }
  try { setupGL(); }
  catch (e) { console.error(e); cannotDraw('This device could not prepare the slide graphics. Reload the page to try again.'); return; }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); glReady = false; });
  canvas.addEventListener('webglcontextrestored', () => { try { setupGL(); } catch (e) { console.error(e); } });

  let Q = QUALITY[cfg.quality];
  let scale0 = Math.min(window.devicePixelRatio || 1, Q.scale);
  let scale = scale0;                       // lowered automatically if frames run slow
  function resize() {
    const w = Math.max(1, Math.round(canvas.clientWidth * scale)), h = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); dirty = true; }
  }

  // ---------- sideways mode ----------
  // iOS will not let a page force landscape. When a touch device is upright (for example with
  // rotation lock on), draw everything turned 90 degrees so it is ridden sideways anyway.
  const stage = $('stage');
  const coarse = matchMedia('(pointer: coarse)').matches;
  let rot = 0;             // 0 = normal, 90 / -90 = drawn turned (device-rotation angle it matches)
  let rotPick = 90;        // which way to turn; set from gravity at Start
  let manual = null;       // set by the turn button: 0, 90 or -90. null = automatic
  function layout() {
    const w = innerWidth, h = innerHeight;
    rot = manual !== null ? manual : (coarse && h > w) ? rotPick : 0;
    document.documentElement.classList.toggle('rot', rot !== 0);
    dirty = true;
    if (!rot) { stage.style.width = '100%'; stage.style.height = '100%'; stage.style.transform = 'none'; return; }
    stage.style.width = h + 'px'; stage.style.height = w + 'px';
    stage.style.transform = rot === 90 ? 'translateX(' + w + 'px) rotate(90deg)' : 'translateY(' + h + 'px) rotate(-90deg)';
  }
  addEventListener('resize', layout);
  if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', layout);
  layout();

  // ---------- state ----------
  const S = { running: false, started: false, speed: V_START, dist: 290, steer: 0, pitch: 0, yaw: 0, time: 0, tilt: false, input: 'none',
    worldT: 0, wa: 0, wb: 0, wmix: 0, hue: 0 };
  window.__slide = S;

  // ---------- input: tilt ----------
  const tilt = { x: 0, y: 0, live: false, zero: null, raw: null, n: 0, at: 0, hold: false };
  const SETTLE = 8;        // steady readings to take before fixing neutral
  const STALE_MS = 600;    // readings older than this are ignored, so a stopped sensor cannot keep steering
  // Forget neutral and the smoothed reading together: after the view turns, the old smoothed
  // reading is in the old axes and would give a wrong neutral that keeps steering or accelerating.
  function resetTilt() { tilt.zero = null; tilt.raw = null; tilt.n = 0; tilt.x = tilt.y = 0; }
  $('invx').onchange = (e) => setCfg('invx', e.target.checked ? '1' : '0');
  $('invy').onchange = (e) => setCfg('invy', e.target.checked ? '1' : '0');
  $('ringsOpt').onchange = (e) => setCfg('rings', e.target.checked ? '1' : '0');

  function screenAngle() {
    if (typeof window.orientation === 'number') return window.orientation;
    if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
    return 0;
  }
  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null || g.y == null || g.z == null) return;
    if (rot && manual === null && !tilt.zero) {
      // Work out which long edge is down so the picture is drawn the right way up.
      const sgn = Math.abs(g.z) > 2 ? (g.z > 0 ? -1 : 1) : 1;
      const pick = g.x * sgn < 0 ? 90 : -90;
      if (pick !== rotPick && Math.abs(g.x) > 3) { rotPick = pick; layout(); resetTilt(); }
    }
    const th = (rot || screenAngle()) * Math.PI / 180;
    let sx = g.x * Math.cos(th) - g.y * Math.sin(th);
    let sy = g.x * Math.sin(th) + g.y * Math.cos(th);
    let sz = g.z;
    const n = Math.hypot(sx, sy, sz);
    if (n < 1) return;
    sx /= n; sy /= n; sz /= n;
    // Low-pass the raw vector to take out hand shake.
    if (!tilt.raw) tilt.raw = [sx, sy, sz];
    else { tilt.raw[0] += (sx - tilt.raw[0]) * 0.25; tilt.raw[1] += (sy - tilt.raw[1]) * 0.25; tilt.raw[2] += (sz - tilt.raw[2]) * 0.25; }
    tilt.live = true; S.tilt = true; tilt.at = performance.now();
    if (!tilt.zero) {
      if (++tilt.n < SETTLE || tilt.hold) return;   // let the reading settle; the Ready screen sets neutral itself
      // Browsers disagree on the sign of this reading. The screen is never facing the floor
      // while someone is looking at it, so use that to pick the sign, then remember neutral.
      const sign = (tilt.raw[1] + tilt.raw[2]) > 0 ? -1 : 1;
      const z = angles(tilt.raw, sign);
      tilt.zero = { sign, steer: z.steer, pitch: z.pitch };
    }
    const a = angles(tilt.raw, tilt.zero.sign);
    let ds = (a.steer - tilt.zero.steer) * 180 / Math.PI;
    let dp = a.pitch - tilt.zero.pitch;
    dp = Math.atan2(Math.sin(dp), Math.cos(dp)) * 180 / Math.PI;
    tilt.x = shape(ds, DEAD_STEER, MAX_STEER * FEEL[cfg.feel]) * (cfg.invx === '1' ? -1 : 1);
    tilt.y = shape(dp, DEAD_PITCH, MAX_PITCH * FEEL[cfg.feel]) * (cfg.invy === '1' ? -1 : 1);
  }
  // Gravity direction in screen axes (x right, y up, z toward the viewer).
  function angles(v, sign) {
    const gx = v[0] * sign, gy = v[1] * sign, gz = v[2] * sign;
    return { steer: Math.asin(clamp(gx, -1, 1)), pitch: Math.atan2(-gz, -gy) };
  }
  function shape(deg, dead, max) {
    const m = Math.abs(deg);
    if (m <= dead) return 0;
    return Math.sign(deg) * clamp((m - dead) / (max - dead), 0, 1);
  }
  function recenter() { resetTilt(); toast(tilt.live ? 'Re-centered' : 'Tilt is not active on this device'); }

  // ---------- input: touch drag and keys ----------
  const DRAG_START = 10;   // px a finger must move before it steers, so a resting thumb leaves tilt alone
  const ptr = { down: false, drag: false, id: null, x0: 0, y0: 0, x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    if (ptr.down) return;
    ptr.down = true; ptr.drag = false; ptr.id = e.pointerId; ptr.x0 = e.clientX; ptr.y0 = e.clientY; ptr.x = 0; ptr.y = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
    if (S.running) SlideAudio.pause(false);   // a touch brings sound back if the system cut it off (a call, Siri)
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!ptr.down || e.pointerId !== ptr.id) return;
    let dx = e.clientX - ptr.x0, dy = e.clientY - ptr.y0;
    if (!ptr.drag && Math.hypot(dx, dy) < DRAG_START) return;
    ptr.drag = true;
    if (rot === 90) { const t = dx; dx = dy; dy = -t; } else if (rot === -90) { const t = dx; dx = -dy; dy = t; }
    ptr.x = clamp(dx / (stage.clientWidth * 0.22), -1, 1);
    ptr.y = clamp(-dy / (stage.clientHeight * 0.28), -1, 1);
  });
  const up = (e) => { if (e.pointerId === ptr.id) { ptr.down = ptr.drag = false; ptr.x = ptr.y = 0; } };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  ['touchmove', 'gesturestart', 'contextmenu'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));

  const keys = {};
  const KEYMAP = { ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'f', ArrowDown: 'b', a: 'l', d: 'r', w: 'f', s: 'b' };
  const keyName = (e) => (e.key.length === 1 ? e.key.toLowerCase() : e.key);   // Caps Lock must not disable the letters
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;            // leave browser shortcuts alone
    const key = keyName(e), k = KEYMAP[key];
    if (k) { keys[k] = true; e.preventDefault(); return; }
    if (e.repeat) return;
    if (key === 'm') toggleMute();
    // Space or P pauses. A focused button already handles Space itself.
    else if ((key === ' ' || key === 'p') && !/^(BUTTON|INPUT)$/.test(e.target.tagName || '')) { e.preventDefault(); setPaused(S.running); }
  });
  addEventListener('keyup', (e) => { const k = KEYMAP[keyName(e)]; if (k) keys[k] = false; });
  // A key-up is never delivered if the window loses focus mid-press, which left the ride steering by itself.
  addEventListener('blur', () => { keys.l = keys.r = keys.f = keys.b = false; ptr.down = ptr.drag = false; ptr.x = ptr.y = 0; });

  function readInput() {
    if (ptr.down && ptr.drag) { S.input = 'touch'; return [ptr.x, ptr.y]; }
    const kx = (keys.r ? 1 : 0) - (keys.l ? 1 : 0), ky = (keys.f ? 1 : 0) - (keys.b ? 1 : 0);
    if (kx || ky) { S.input = 'keys'; return [kx, ky]; }
    if (tilt.live && performance.now() - tilt.at < STALE_MS) { S.input = 'tilt'; return [tilt.x, tilt.y]; }
    S.input = 'none'; return [0, 0];
  }

  // ---------- UI ----------
  let toastTimer = 0;
  function toast(text, ms) {
    toastEl.textContent = text; toastEl.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms || 2600);
  }
  function toggleMute() { setCfg('muted', cfg.muted === '1' ? '0' : '1'); }
  $('mute').onclick = toggleMute;

  // ---------- settings: one place that applies, remembers and shows every choice ----------
  // The pictures on the settings page are little pieces of the ride: glass panels in each theme's
  // own colours, and the view outside in each world.
  function glass(pal) {
    let t = '', n = 0;
    for (let y = 0; y < 2; y++) for (let x = -1; x < 6; x++) {
      const c = 'rgb(' + pal.slice((n * 5 % 12) * 3, (n * 5 % 12) * 3 + 3).map((v) => Math.round(v * 235)) + ')', X = x * 10, Y = y * 20, up = (x + y) & 1;
      t += '<path fill="' + c + '" d="M' + (up ? [X, Y + 20, X + 10, Y, X + 20, Y + 20] : [X, Y, X + 20, Y, X + 10, Y + 20]).join(' ') + 'z"/>'; n++;
    }
    return '<g stroke="#150a2c" stroke-width="1.8" stroke-linejoin="round">' + t + '</g>';
  }
  const VIEWS = [
    // Deep space, Above the clouds, Underwater, Crystal cave
    '<path fill="#0a0620" d="M0 0h60v40H0z"/><path fill="#3b1a6e" opacity=".6" d="M0 30Q25 12 60 22V40H0z"/><g fill="#fff"><circle cx="9" cy="9" r="1"/><circle cx="20" cy="20" r=".7"/><circle cx="28" cy="7" r="1.4"/><circle cx="40" cy="15" r=".8"/><circle cx="51" cy="8" r="1.1"/><circle cx="47" cy="28" r=".9"/><circle cx="13" cy="31" r=".9"/><circle cx="32" cy="27" r=".6"/></g>',
    '<path fill="#3f74d8" d="M0 0h60v14H0z"/><path fill="#c98fb8" d="M0 12h60v9H0z"/><path fill="#ffb184" d="M0 19h60v21H0z"/><circle cx="43" cy="18" r="6" fill="#fff2cf"/><path fill="#fff" opacity=".95" d="M0 31q5-8 13-4 6-8 14-1 7-5 12 2 8-6 21 1V40H0z"/>',
    '<path fill="#023a66" d="M0 0h60v40H0z"/><path fill="#17b6c4" opacity=".55" d="M18 0h10L14 40H-2zM36 0h13l5 40H38z"/><g fill="none" stroke="#d6ffff" stroke-width="1.2"><circle cx="15" cy="25" r="3"/><circle cx="33" cy="13" r="2.2"/><circle cx="46" cy="29" r="4"/><circle cx="26" cy="33" r="1.6"/></g>',
    '<path fill="#120a26" d="M0 0h60v40H0z"/><path fill="#ff5fb7" d="M8 40l3-20 6-5 5 25z"/><path fill="#9a4bff" d="M24 40l5-29 6-4 4 33z"/><path fill="#36c8f4" d="M42 40l2-17 6-5 5 22z"/><path fill="#fff" opacity=".35" d="M17 15l5 25h-6zM35 7l4 33h-6zM50 18l5 22h-6z"/><path fill="#7a4dff" d="M14 0l4 10 5-10zM44 0l3 13 5-13z"/>',
  ];
  const slice = (i) => '<svg x="' + i * 15 + '" width="15" height="40" viewBox="' + [22, 34, 30, 24][i] + ' 0 15 40">' + VIEWS[i] + '</svg>';
  const picture = (key, v) => '<svg viewBox="0 0 60 40" preserveAspectRatio="xMidYMid slice" aria-hidden="true">'
    + (key === 'theme' ? glass(THEMES[v].pal) : v === 'journey' ? [0, 1, 2, 3].map(slice).join('') : VIEWS[+v]) + '</svg>';
  const nameOf = (key, v) => (key === 'theme' ? THEMES[v].name : v === 'journey' ? 'Journey through all four' : WORLDS[+v].name);

  // kind: tiles (pictures), seg (pick one of a few words), switch (on or off; the value that means on)
  const ROWS = [
    ['Colors', 'theme', 'tiles', Object.keys(THEMES)],
    ['World outside', 'world', 'tiles', ['journey'].concat(WORLDS.map((w, i) => String(i)))],
    ['Picture', 'quality', 'seg', [['beautiful', 'Beautiful'], ['balanced', 'Balanced'], ['saver', 'Saver']]],
    ['Tilt feel', 'feel', 'seg', [['gentle', 'Gentle'], ['normal', 'Normal'], ['sharp', 'Sharp']]],
    ['Lights to catch', 'rings', 'switch', '1'],
    ['Sound', 'muted', 'switch', '0'],
    ['Flip steering', 'invx', 'switch', '1'],
    ['Flip forward / back', 'invy', 'switch', '1'],
    ['Show frame rate', 'fps', 'switch', '1'],
  ];
  function chip(key, val, text) {
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.key = key; b.dataset.val = val; b.textContent = text;
    if (key === 'theme') { const d = document.createElement('i'); d.style.background = 'linear-gradient(135deg,' + THEMES[val].sw + ')'; b.prepend(d); }
    return b;
  }
  ROWS.forEach(([label, key, kind, opts]) => {
    const cell = document.createElement(kind === 'switch' ? 'button' : 'div'), name = document.createElement('span');
    cell.className = 'cell ' + kind; name.textContent = label; cell.append(name);
    if (kind === 'switch') {
      cell.dataset.sw = key; cell.dataset.on = opts; cell.setAttribute('role', 'switch');
      cell.append(document.createElement('i'));
    } else {
      const box = document.createElement('div');
      box.className = 'box'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', label);
      if (kind === 'tiles') { const now = document.createElement('b'); now.dataset.now = key; name.append(now); }
      opts.forEach((o) => {
        const [v, t] = kind === 'tiles' ? [o, ''] : o, b = document.createElement('button');
        b.dataset.key = key; b.dataset.val = v; b.textContent = t;
        if (kind === 'tiles') { b.innerHTML = picture(key, v); b.title = nameOf(key, v); b.setAttribute('aria-label', b.title); }
        box.append(b);
      });
      cell.append(box);
    }
    $('settings').append(cell);
  });
  Object.keys(THEMES).forEach((k) => $('themes').appendChild(chip('theme', k, THEMES[k].name)));
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button[data-key]');
    if (b) setCfg(b.dataset.key, b.dataset.val);
    const w = e.target.closest && e.target.closest('button[data-sw]');
    if (w) setCfg(w.dataset.sw, cfg[w.dataset.sw] === '1' ? '0' : '1');
  });
  const palArr = new Float32Array(36), accArr = new Float32Array(6);
  function applyCfg(key) {
    if (key === 'muted') {
      const m = cfg.muted === '1', label = m ? 'Turn sound on' : 'Mute sound';
      SlideAudio.setMuted(m);
      $('mute').setAttribute('aria-label', label); $('mute').title = label;
      $('muteIcon').setAttribute('d', m ? 'M15.5 9.5l5 5M20.5 9.5l-5 5' : 'M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11');
    } else if (key === 'theme') { palArr.set(THEMES[cfg.theme].pal); accArr.set(THEMES[cfg.theme].acc); document.documentElement.style.setProperty('--sw', THEMES[cfg.theme].sw); }
    else if (key === 'quality') {
      Q = QUALITY[cfg.quality];
      scale0 = Math.min(window.devicePixelRatio || 1, Q.scale); scale = scale0;
      scaleLocked = false; firstSlowMean = 0; frames = slow = sum = 0;
    } else if (key === 'rings') { ring.list = []; $('lights').hidden = !(cfg.rings === '1' && S.started); }
    else if (key === 'fps') $('fps').hidden = cfg.fps !== '1';
    $('invx').checked = cfg.invx === '1'; $('invy').checked = cfg.invy === '1'; $('ringsOpt').checked = cfg.rings === '1';
    document.querySelectorAll('button[data-key]').forEach((b) => {
      const on = cfg[b.dataset.key] === b.dataset.val;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    });
    document.querySelectorAll('button[data-sw]').forEach((b) => b.setAttribute('aria-checked', cfg[b.dataset.sw] === b.dataset.on));
    document.querySelectorAll('[data-now]').forEach((n) => { n.textContent = nameOf(n.dataset.now, cfg[n.dataset.now]); });
    dirty = true;
  }
  function setCfg(key, val) { cfg[key] = val; save(key, val); applyCfg(key); }

  // ---------- worlds ----------
  let worldNow = 0;
  const light = [1, 1, 1];
  function stepWorld(dt) {
    if (cfg.world !== 'journey') { S.wa = S.wb = +cfg.world; S.wmix = 0; }
    else {
      if (S.running) S.worldT += dt;
      const p = S.worldT / WORLD_SECS, i = Math.floor(p), e = clamp((p - i - (1 - WORLD_FADE / WORLD_SECS)) / (WORLD_FADE / WORLD_SECS), 0, 1);
      S.wa = i % WORLDS.length; S.wb = (i + 1) % WORLDS.length; S.wmix = e * e * (3 - 2 * e);
    }
    const now = S.wmix > 0.5 ? S.wb : S.wa;
    if (now !== worldNow) {
      worldNow = now; SlideAudio.setWorld(WORLDS[now].audio);
      if (S.started && cfg.world === 'journey') toast(WORLDS[now].name, 3500);
    }
    const A = WORLDS[S.wa].light, B = WORLDS[S.wb].light, boost = ring.rush > 0 ? 1.12 : 1;
    for (let k = 0; k < 3; k++) light[k] = (A[k] + (B[k] - A[k]) * S.wmix) * boost;
  }

  // ---------- lights to catch ----------
  // Hoops hang in the slide ahead: left, middle or right. Steer through one for a burst of colour
  // and a few notes. The count is how many in a row; missing one quietly takes
  // it back to 0. Every fifth in a row sets the whole slide spinning colours.
  const RING_SIDE = 0.36, RING_Y = -0.45, CAM_SWAY = 0.22;
  const RING_CATCH = 0.32;       // how far off still counts: a side light needs about 8 degrees of tilt
  const RING_NEAR = 2;           // a light can be caught from this far ahead, so the timing need not be exact
  const RING_SEEN = 46;          // lights fade in at this distance (matches shader.js)
  const RING_CLOSE = 14;         // once in sight a light comes no faster than this, however fast the ride is
  const RING_GAP = 30;           // and never closer than this behind the one before it
  const ring = { list: [], streak: 0, flash: 0, rush: 0, burst: 0, seed: 0, big: false };
  const BURST_SECS = 0.9;        // the caught light bursts into glass shards for this long
  const ringArr = new Float32Array(12);
  S.rings = ring;
  function stepRings(dt) {
    ring.flash *= Math.exp(-dt * 3.5);
    if (ring.burst > 0) { ring.burst += dt / BURST_SECS; if (ring.burst >= 1) ring.burst = 0; }
    if (ring.rush > 0) { ring.rush -= dt; S.hue = (S.hue + dt * 5) % 12; }
    ringArr.fill(0);
    if (cfg.rings !== '1' || !S.started) return;
    if (S.running) {
      let last = ring.list.length ? ring.list[ring.list.length - 1].d : S.dist + 40;
      while (ring.list.length < 3) {
        last += 55 + Math.random() * 50;
        ring.list.push({ d: last, cx: [-RING_SIDE, 0, RING_SIDE][Math.floor(Math.random() * 3)], done: false });
      }
      let ahead = -Infinity;
      for (const r of ring.list) {
        // Fast rides used to give about a second to react. Lights in sight now drift along with the rider.
        if (!r.done && r.d - S.dist < RING_SEEN) r.d += Math.max(0, S.speed - RING_CLOSE) * dt;
        r.d = Math.max(r.d, ahead + RING_GAP); ahead = r.d;
        const lined = Math.abs(S.steer * CAM_SWAY - r.cx) < RING_CATCH, away = r.d - S.dist;
        // Lined up, the light glides to the rider, so it is seen going through the middle.
        r.pull = (r.pull || 0) + ((lined ? clamp(1 - (away - RING_NEAR) / 8, 0, 1) : 0) - (r.pull || 0)) * (1 - Math.exp(-dt * 10));
        if (r.done || away > RING_NEAR || (!lined && away > 0.3)) continue;
        r.done = true;
        if (lined) {
          ring.streak++;
          const big = ring.streak % 5 === 0;
          ring.flash = big ? 0.8 : 0.45; if (big) ring.rush = 4;
          ring.burst = 0.001; ring.seed = Math.random() * 100; ring.big = big;
          $('lights').classList.remove('pop'); void $('lights').offsetWidth; $('lights').classList.add('pop');
          SlideAudio.chime(ring.streak, big);
        } else ring.streak = 0;
        $('lights').textContent = '\u2728 ' + ring.streak;
      }
      ring.list = ring.list.filter((r) => r.d - S.dist > -0.5);
    }
    // The hoops are drawn as if steering right moves the rider right, which is how it feels.
    ring.list.slice(0, 3).forEach((r, i) => {
      const x = r.cx - 2 * S.steer * CAM_SWAY, rider = -S.steer * CAM_SWAY;
      ringArr.set([r.d - S.dist, x + (rider - x) * (r.pull || 0), RING_Y, r.done ? 0 : 1], i * 4);
    });
  }

  // ---------- Ready, Set, Slide ----------
  // A bubble follows the tilt of the device. Held steady for a moment, it settles in the middle,
  // that grip becomes neutral, and the ride begins. Tap to skip; no tilt sensor skips it by itself.
  function ready() {
    const el = $('ready'), dot = $('bubble');
    const wrap = (r) => Math.atan2(Math.sin(r), Math.cos(r));
    el.hidden = false; tilt.hold = true; resetTilt();
    return new Promise((done) => {
      const t0 = performance.now();
      let steadySince = 0, ref = null, over = false;
      const finish = (zero) => {
        if (over) return;
        over = true; clearInterval(id); el.hidden = true; el.onclick = null; tilt.hold = false;
        if (zero) tilt.zero = zero; else resetTilt();
        done();
      };
      el.onclick = () => finish(null);
      const id = setInterval(() => {
        const now = performance.now();
        if (!tilt.live || now - tilt.at > STALE_MS) { if (now - t0 > 1200) finish(null); return; }
        if (!tilt.raw || tilt.n < SETTLE) return;
        const sign = (tilt.raw[1] + tilt.raw[2]) > 0 ? -1 : 1, a = angles(tilt.raw, sign);
        if (!ref) ref = { steer: a.steer, pitch: a.pitch };
        ref.steer += (a.steer - ref.steer) * 0.07; ref.pitch += wrap(a.pitch - ref.pitch) * 0.07;
        const dx = (a.steer - ref.steer) * 180 / Math.PI, dy = wrap(a.pitch - ref.pitch) * 180 / Math.PI;
        dot.style.transform = 'translate(' + clamp(dx * 5, -70, 70) + 'px,' + clamp(-dy * 5, -70, 70) + 'px)';
        const steady = Math.hypot(dx, dy) < 2.5;
        if (!steady) steadySince = 0; else if (!steadySince) steadySince = now;
        el.classList.toggle('steady', steady);
        if ((steadySince && now - steadySince > 700) || now - t0 > 6000) finish({ sign, steer: a.steer, pitch: a.pitch });
      }, 33);
    });
  }

  // Pause: freezes the ride and the sound; the same button resumes.
  function setPaused(p) {
    if (!S.started) return;
    S.running = !p;
    $('paused').hidden = !p;
    if (p) toastEl.classList.remove('show');      // it would show through the settings
    $('pauseIcon').setAttribute('d', p ? 'M8 5l11 7-11 7z' : 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z');
    $('pause').setAttribute('aria-label', p ? 'Resume' : 'Pause'); $('pause').title = p ? 'Resume' : 'Pause';
    SlideAudio.pause(p);
    if (p) letSleep(); else keepAwake();
    lastT = 0; dirty = true;
  }
  $('pause').onclick = () => setPaused(S.running);
  $('resume').onclick = () => setPaused(false);
  $('recenter').onclick = recenter;
  // Turn button: each tap turns the picture a quarter turn, then re-centers tilt for the new grip.
  $('turn').onclick = () => {
    const order = [0, 90, -90];
    manual = order[(order.indexOf(rot) + 1) % 3];
    layout();
    resetTilt();
    toast(manual === 0 ? 'View: upright' : 'View: turned sideways. Hold it how you want, then tap re-center.');
  };

  const root = document.documentElement;
  const reqFS = root.requestFullscreen || root.webkitRequestFullscreen;
  const standalone = navigator.standalone === true || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (reqFS && !standalone && (document.fullscreenEnabled || document.webkitFullscreenEnabled)) {
    $('fs').hidden = false;
    $('fs').onclick = () => {
      const el = document.fullscreenElement || document.webkitFullscreenElement;
      if (el) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else { const p = reqFS.call(root); if (p && p.catch) p.catch(() => toast('Full screen is not available here')); }
    };
  }

  // Keep the screen on while riding only. Paused or in the background, the screen may sleep.
  let wake = null, wakeWanted = false;
  async function keepAwake() {
    wakeWanted = true;
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || (wake && !wake.released)) return;
    try {
      const w = await navigator.wakeLock.request('screen');
      if (wakeWanted && !(wake && !wake.released)) wake = w; else w.release();   // paused while the request was in flight
    } catch (e) {}
  }
  function letSleep() {
    wakeWanted = false;
    if (wake) { try { wake.release(); } catch (e) {} wake = null; }
  }
  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState !== 'visible';
    SlideAudio.pause(hidden || !S.running);
    if (!hidden && S.running) keepAwake();
    lastT = 0; dirty = true;
  });

  let starting = false;
  async function start() {
    if (starting || S.started) return;      // a double tap must not start twice
    starting = true;
    let denied = false;
    // iOS only allows these two requests from inside a tap. Sound goes first: after the wait for
    // the motion question the tap may no longer count, and the ride would start silent.
    // (Unpause it too: leaving the page before Start had paused it.)
    try { SlideAudio.pause(false); SlideAudio.init(); } catch (e) { console.warn('sound is off', e); }   // ride anyway if sound cannot start
    try {
      if (window.SLIDE_NO_TILT) { /* host blocks motion sensors */ }
      else if (window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function') {
        const r = await DeviceMotionEvent.requestPermission();
        if (r !== 'granted') denied = true;
      }
    } catch (e) { denied = true; }
    if (!denied && !window.SLIDE_NO_TILT) addEventListener('devicemotion', onMotion);
    keepAwake();
    intro.hidden = true;
    const noTilt = denied || window.SLIDE_NO_TILT;
    if (coarse && !noTilt) await ready(); else resetTilt();
    S.running = true; S.started = true; $('pause').hidden = false; lastT = 0;
    SlideAudio.pause(document.visibilityState !== 'visible');
    $('lights').hidden = cfg.rings !== '1';
    if (window.SLIDE_NO_TILT) toast('Drag on the screen to steer: up to dive and speed up, down to climb and slow down.', 7000);
    else if (denied) toast('Tilt was not allowed. Drag on the screen to steer. To turn tilt on, reload the page, tap Start, then Allow.', 9000);
    else setTimeout(() => { if (S.running && !tilt.live) toast('No tilt sensor found. Drag on the screen or use the arrow keys.', 6000); }, 1500);
  }
  $('start').onclick = start;

  // ---------- main loop ----------
  let lastT = 0, slow = 0, frames = 0, sum = 0, firstSlowMean = 0, scaleLocked = false;
  // Drop resolution a step when the device cannot hold the frame rate. If it is still just as
  // slow at the lowest step, the frame rate is capped by the system (iPhone Low Power Mode
  // runs pages at 30 a second), not by the picture: put the sharpness back and stop adjusting.
  function adaptScale(ms) {
    frames++; sum += ms; if (ms > 24) slow++;
    if (frames < 90) return;
    const mean = sum / frames, wasSlow = slow > 45;
    frames = slow = sum = 0;
    if (!wasSlow) return;
    if (!firstSlowMean) firstSlowMean = mean;
    if (scale > 0.6) scale = Math.max(0.6, scale * 0.8);
    else if (mean > firstSlowMean * 0.9) { scale = scale0; scaleLocked = true; }
  }
  // Frame-rate readout, off unless switched on in the settings.
  let meterT = 0, meterN = 0;
  function meter(t) {
    meterN++;
    if (t - meterT < 500) return;
    if (cfg.fps === '1' && meterT) $('fps').textContent = Math.round(meterN * 1000 / (t - meterT)) + ' fps \u00b7 ' + canvas.width + '\u00d7' + canvas.height + ' \u00b7 ' + cfg.quality;
    meterT = t; meterN = 0;
  }
  function frame(t) {
    requestAnimationFrame(frame);
    const paused = S.started && !S.running;
    if (!glReady || (paused && !dirty)) { lastT = 0; return; }   // paused: keep the last picture, draw nothing
    if (Q.cap30 && lastT && t - lastT < 31) return;              // battery saver: 30 pictures a second
    const dt = paused ? 0 : lastT ? Math.min((t - lastT) / 1000, 0.05) : 0.016;
    if (lastT && S.running && !scaleLocked && !Q.cap30) adaptScale(t - lastT);
    meter(t);
    lastT = t;
    resize();
    dirty = false;

    const inp = S.running ? readInput() : [0, 0];
    const ease = 1 - Math.exp(-dt * 5);
    S.steer += (inp[0] - S.steer) * ease;
    S.pitch += (inp[1] - S.pitch) * ease;
    if (S.running) S.speed = clamp(S.speed + inp[1] * ACCEL * dt, V_MIN, V_MAX);
    const v = S.running ? S.speed : S.started ? 0 : 6;   // slow drift behind the start screen, still when paused
    S.dist += v * dt;
    if (S.running || !S.started) S.time += dt;
    const kx = S.steer * K_MAX, ky = -S.pitch * K_MAX;
    S.yaw += 2 * kx * v * dt;
    stepWorld(dt);
    stepRings(dt);

    const rings = S.dist / L, base = Math.floor(rings);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uTime, S.time % 3600);
    gl.uniform1f(U.uBase, base % PERIOD);
    gl.uniform1f(U.uFrac, (rings - base) * L);
    gl.uniform1f(U.uSpeed, v);
    gl.uniform1f(U.uRoll, S.steer * 0.2);
    gl.uniform1f(U.uYaw, S.yaw % (Math.PI * 2));
    gl.uniform1f(U.uSkyPitch, -S.pitch * 0.25);
    gl.uniform2f(U.uK, kx, ky);
    gl.uniform2f(U.uCam, -S.steer * 0.22, -0.5);
    gl.uniform2f(U.uLook, kx * 7, ky * 7 + 0.06);
    gl.uniform3fv(U.uPal, palArr);
    gl.uniform3f(U.uAccA, accArr[0], accArr[1], accArr[2]);
    gl.uniform3f(U.uAccB, accArr[3], accArr[4], accArr[5]);
    gl.uniform1f(U.uHue, S.hue);
    gl.uniform1i(U.uBlurN, Q.blur);
    gl.uniform1i(U.uSkyN, Q.sky);
    gl.uniform1i(U.uWA, S.wa);
    gl.uniform1i(U.uWB, S.wb);
    gl.uniform1f(U.uWMix, S.wmix);
    gl.uniform3f(U.uLight, light[0], light[1], light[2]);
    gl.uniform4fv(U.uRing, ringArr);
    gl.uniform1f(U.uFlash, ring.flash);
    gl.uniform3f(U.uBurst, ring.burst, ring.seed, ring.big ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (S.running) SlideAudio.setSpeed((S.speed - V_MIN) / (V_MAX - V_MIN));
  }
  Object.keys(cfg).forEach(applyCfg);
  requestAnimationFrame(frame);
})();
