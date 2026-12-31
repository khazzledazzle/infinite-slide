// All sound is generated in the browser: wind that follows speed, slow evolving chords, sparse bells,
// and the notes for a caught light. Those are picked from the chord that is sounding at that moment,
// so they always fit the music. Each world has its own instrument and room (see WORLDS in main.js).
window.SlideAudio = (function () {
  const P = .42, FADE = 10 * P;

  const SPACE = {
    tr: 0, tone: 16000, padHz: 1.15, padOct: .38, padTop: .18,
    attack: .008, hold: .024, tail: .95, level: .199, oct: .21,
    space: 1, air: 0, water: 0, cave: 0
  };

  let ctx, master, tone, wind, rush, hiss, noise, pad, bells;
  let speed = 0;
  let muted = false, paused = false, timer = null, sleepTimer;
  let world = SPACE, from = SPACE, changed = 0;
  let origin, nextChord, nextNote, melody = 69;

  const chords = [], sends = [];

  const midi = n => 440 * Math.pow(2, (n - 69) / 12);
  const pick = a => a[Math.floor(Math.random() * a.length)];

  // Bass first, then the five notes of the pad.
  const CHORDS = [
    { bass: 38, notes: [57, 62, 66, 69, 73] },  // Dmaj7
    { bass: 35, notes: [57, 59, 62, 66, 69] },  // Bm7
    { bass: 43, notes: [55, 59, 62, 66, 69] },  // Gmaj9
    { bass: 45, notes: [57, 61, 64, 66, 71] },  // A6/9
    { bass: 42, notes: [57, 61, 64, 66, 69] },  // F#m7
    { bass: 40, notes: [55, 59, 62, 66, 71] },  // Em9
  ];

  const NEXT = [
    [1, 2, 4], [2, 5, 0], [0, 3, 5],
    [0, 1, 4], [1, 2], [3, 0, 2]
  ];

  function gain(dest, level) {
    const g = ctx.createGain();
    g.gain.value = level;
    g.connect(dest);
    return g;
  }

  function filter(type, hz, q) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    return f;
  }

  // The fundamental and its two upper octaves share one oscillator.
  // Keep their combined energy constant as the colour changes.
  function spectrum(oct, top, rms = 1) {
    const s = rms / Math.hypot(1, oct, top);
    return ctx.createPeriodicWave(
      new Float32Array(5),
      new Float32Array([0, s, s * oct, 0, s * top]),
      { disableNormalization: true }
    );
  }

  // Fade the inputs to the effects. Existing tails finish naturally.
  function send(key, dest) {
    const g = gain(dest, world[key]);
    bells.connect(g);
    sends.push({ key, g });
  }

  // Fixed delay times preserve tuning. Each trip around the loop
  // loses energy and passes through the darkening filter again.
  function echo(key, time, hz, wet, feedback) {
    const delay = ctx.createDelay(1);
    delay.delayTime.value = time;

    const dark = filter('lowpass', hz, -3.5);

    send(key, delay);
    delay.connect(dark);
    dark.connect(gain(master, wet));
    dark.connect(gain(delay, feedback));
  }

  // Space has independent left and right reflections.
  // They arrive gradually, bloom, then dissolve over three seconds.
  // A private seed keeps the room consistent across launches and
  // independent of the random choices used for the music.
  function sky() {
    const rate = ctx.sampleRate;
    const ir = ctx.createBuffer(2, Math.ceil(3.2 * rate), rate);
    let seed = 173;

    for (let ch = 0; ch < 2; ch++) {
      const a = ir.getChannelData(ch);
      let energy = 0;

      for (let i = 0; i < a.length; i++) {
        const t = i / rate - .105;
        if (t <= 0) continue;

        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

        const env =
          Math.min(1, t / .42) *
          Math.exp(-t / .88) *
          Math.min(1, (a.length - i) / (.3 * rate));

        a[i] = (seed / 2147483648 - 1) * env;
        energy += a[i] * a[i];
      }

      const scale = 1 / Math.sqrt(energy);
      for (let i = 0; i < a.length; i++) a[i] *= scale;
    }

    const reverb = ctx.createConvolver();
    reverb.normalize = false;
    reverb.buffer = ir;

    send('space', reverb);
    reverb.connect(gain(master, .72));
  }

  function init() {
    if (ctx) { apply(); return; }

    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;

    ctx = new AC();

    // Leave quiet sounds alone. Soften peaks well below full scale.
    const out = ctx.createWaveShaper();
    const curve = new Float32Array(2049);

    for (let i = 0; i < curve.length; i++) {
      const x = i / 1024 - 1, a = Math.abs(x);
      curve[i] = a <= .64 ? x :
        Math.sign(x) * (.64 + .18 * Math.tanh((a - .64) / .18));
    }

    out.curve = curve;
    out.connect(ctx.destination);

    master = gain(out, 0);

    tone = filter('lowpass', world.tone, -5);
    tone.connect(master);

    pad = filter('lowpass', 750 * world.padHz, -4);
    pad.connect(tone);

    // Bells have their own colour controls. The underwater ride
    // filter can stay deep without swallowing the catch.
    bells = gain(master, 1);

    sky();
    echo('cave', .38, 2450, .73, .68);
    echo('water', .158, 1650, .55, .61);

    // One noise buffer supplies both wind and little breaths of air.
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);

    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last = .6 * last + .4 * (Math.random() * 2 - 1);
      data[i] = 1.6 * last;
    }

    const loop = ctx.createBufferSource();
    loop.buffer = noise;
    loop.loop = true;

    wind = filter('bandpass', 150, .7);
    rush = gain(tone, 0);
    hiss = gain(tone, 0);

    loop.connect(wind).connect(rush);
    loop.connect(filter('highpass', 3500, -4)).connect(hiss);
    loop.start();

    origin = nextChord = ctx.currentTime;
    nextNote = origin + 7 * P;

    ctx.onstatechange = schedule;
    apply();
  }

  // Sleep while muted or paused. Leave time for the fade to finish.
  function stopClock() {
    clearInterval(timer);
    timer = null;
  }

  function apply() {
    if (!ctx) return;
    clearTimeout(sleepTimer);

    if (paused || muted) {
      master.gain.setTargetAtTime(
        0, ctx.currentTime, paused ? .004 : .05
      );

      if (paused) stopClock();

      sleepTimer = setTimeout(() => {
        if (paused || muted) {
          stopClock();
          ctx.suspend();
        }
      }, paused ? 35 : 400);

      return;
    }

    master.gain.setTargetAtTime(.85, ctx.currentTime, .016);
    ctx.resume();

    if (timer === null) {
      schedule();
      timer = setInterval(schedule, 200);
    }
  }

  function setMuted(m) {
    muted = !!m;
    apply();
  }

  function pause(p) {
    paused = !!p;
    apply();
  }

  // Speed ranges from 0 at the floor to 1 at the ceiling.
  function setSpeed(n) {
    if (!ctx || muted || paused) return;

    const t = ctx.currentTime;
    speed = n;

    wind.frequency.setTargetAtTime(150 + n * 600, t, .12);
    rush.gain.setTargetAtTime(.006 + n * n * .045, t, .12);
    hiss.gain.setTargetAtTime(n * n * n * .006, t, .12);
    pad.frequency.setTargetAtTime((750 + n * 900) * world.padHz, t, .5);
  }

  // Newly played notes follow the fade between worlds.
  // Keys change only when a new chord is booked.
  function colour(t) {
    const x = Math.exp(-(t - changed) / 1.4);
    const w = {};

    for (const key in SPACE) {
      if (key !== 'tr') {
        w[key] = world[key] + (from[key] - world[key]) * x;
      }
    }

    return w;
  }

  function setWorld(w) {
    if (!ctx) {
      from = world = w;
      return;
    }

    const t = ctx.currentTime;

    from = colour(t);
    changed = t;
    world = w;

    tone.frequency.setTargetAtTime(w.tone, t, 1.4);
    pad.frequency.setTargetAtTime(
      (750 + speed * 900) * w.padHz, t, 1.4
    );

    for (const { key, g } of sends) {
      g.gain.setTargetAtTime(w[key], t, 1.4);
    }
  }

  // Slow linear fades for pads, natural decays for bells and breaths.
  // An optional per-note filter is released with its source.
  function play(src, dest, t, attack, hold, release, peak, slow, extra) {
    const g = gain(dest, 0), a = g.gain;
    const end = t + attack + hold + release;

    a.setValueAtTime(0, t);
    a.linearRampToValueAtTime(peak, t + attack);

    if (hold) {
      a.setValueAtTime(peak, t + attack + hold);
    }

    if (!slow) {
      a.exponentialRampToValueAtTime(peak * .001, end - .008);
    }

    a.linearRampToValueAtTime(0, end);

    src.connect(g);

    src.onended = () => {
      src.disconnect();
      g.disconnect();
      if (extra) extra.disconnect();
    };

    src.start(t);
    src.stop(end + .005);
  }

  function osc(n, wave) {
    const o = ctx.createOscillator();
    if (wave) o.setPeriodicWave(wave);
    o.frequency.value = midi(n);
    return o;
  }

  // Remember the actual pitches and envelopes at scheduling time.
  function book(t) {
    const prev = chords[chords.length - 1], tr = world.tr;
    let index = 0;

    if (prev && prev.tr === tr) {
      index = pick(NEXT[prev.index]);
    } else if (prev) {
      // Into a new key, favour whichever chord shares the most notes.
      const scores = CHORDS.map(c => prev.pcs.filter(p =>
        [c.bass, ...c.notes].some(n => (n + tr) % 12 === p)
      ).length);

      index = scores.indexOf(Math.max(...scores));
    }

    const c = CHORDS[index];
    const notes = [c.bass, ...c.notes].map(n => n + tr);
    const pcs = [...new Set(notes.map(n => n % 12))];
    const change = t + (22 + Math.floor(Math.random() * 10)) * P;

    chords.push({
      index, tr, notes, pcs,
      start: t, change, end: change + FADE
    });

    // Keep the familiar bass and pad levels. Each world has its
    // own balance of fundamental, first octave and second octave.
    const wave = spectrum(world.padOct, world.padTop, .76);

    notes.forEach((n, i) => {
      play(
        osc(n, i ? wave : null), i ? pad : tone, t,
        FADE, change - t - FADE, FADE,
        i ? .035 : .095, true
      );
    });

    nextChord = change;
  }

  function active(t) {
    return chords.filter(c => c.start <= t && t < c.end);
  }

  // During a dissolve, choose from the notes both pads have in common.
  // Discourage adjacent semitones and repeated notes in a run.
  function noteAt(t, target, lo, hi, avoid) {
    const live = active(t);
    let best, cost = Infinity;

    for (let n = lo; n <= hi; n++) {
      if (!live.every(c => c.pcs.includes(n % 12))) continue;

      const gap = avoid == null ? Infinity : Math.abs(n - avoid);
      const d = Math.abs(n - target) +
        (gap === 0 ? 30 : gap === 1 ? 4 : 0);

      if (d < cost) {
        best = n;
        cost = d;
      }
    }

    return best;
  }

  // Water opens and closes a resonant filter around each bell.
  // The changing brightness makes the wobble while the pitch stays put.
  function bubble(n, t, mix) {
    const f = midi(n);
    const lp = filter('lowpass', f, 5 * mix);
    const hz = ratio => f * (ratio * mix + 4 * (1 - mix));

    lp.frequency.setValueAtTime(hz(.54), t);

    for (const [dt, ratio] of [
      [.028, 1.62],
      [.077, .68],
      [.126, 1.24],
      [.205, .57],
      [.280, .93],
      [.400, .50]
    ]) {
      lp.frequency.exponentialRampToValueAtTime(hz(ratio), t + dt);
    }

    lp.connect(bells);
    return lp;
  }

  // Clouds get one soft, falling breath behind the whole figure.
  function breath(t, level) {
    const puff = ctx.createBufferSource();
    puff.buffer = noise;

    const band = filter('bandpass', 3400, .85);
    band.frequency.setValueAtTime(3400, t);
    band.frequency.exponentialRampToValueAtTime(1800, t + .36);
    band.connect(bells);

    play(puff, band, t, .06, .03, .52, level, false, band);
  }

  function bell(n, t, level, w, wave, catchNote) {
    const lp = w.water > .01 ? bubble(n, t, w.water) : null;

    play(
      osc(n, wave), lp || bells, t,
      w.attack, catchNote ? w.hold : 0,
      w.tail, level, false, lp
    );
  }

  function schedule() {
    if (!ctx || muted || paused || ctx.state !== 'running') return;

    const now = ctx.currentTime, horizon = now + .6;

    while (chords.length && chords[0].end <= now) chords.shift();

    if (nextChord < horizon) {
      book(Math.max(now, nextChord));
    }

    // Never replay a backlog of missed notes.
    if (nextNote < now) {
      nextNote = origin + Math.ceil((now - origin) / P) * P;
    }

    while (nextNote < horizon) {
      melody = noteAt(
        nextNote, melody + pick([-4, -2, 2, 4]), 60, 78, melody
      );

      const w = colour(nextNote);
      bell(melody, nextNote, .042, w, spectrum(w.oct, 0), false);

      nextNote += pick([2, 3, 4, 4, 6, 9, 12]) * P;
    }
  }

  // Three bells on a catch. Five on every fifth catch.
  // The first sounds immediately, and the run climbs with the streak.
  // Every onset is checked against the chords sounding at that instant.
  function chime(k, big) {
    if (!ctx || muted || paused || ctx.state !== 'running') return;

    schedule();

    const t = ctx.currentTime + .008;
    const w = colour(t);
    const wave = spectrum(w.oct, .08 * w.cave);

    const levels = big
      ? [.91, .77, .68, .61, .58]
      : [1, .86, .74];

    let n;
    let target = [75, 77, 79, 81, 78][(k - 1) % 5];

    if (w.air > .01) {
      breath(t, w.level * .53 * w.air);
    }

    levels.forEach((v, i) => {
      const at = t + i * .065;

      n = noteAt(at, target, 74, 93, n);

      bell(n, at, w.level * v, w, wave, true);

      // The flourish dips briefly, then reaches for a higher ending.
      target = n + (i === 2 ? -3 : i === 3 ? 7 : 4);

      // One slowly arriving shimmer on the last bell in Space.
      // Its octaves feed the same stereo room as the original note.
      if (i === levels.length - 1 && w.space > .01) {
        play(
          osc(n, spectrum(1.1, .26)), bells, at,
          .32, .08, 2.3, .048 * w.space
        );
      }
    });
  }

  return {
    init, setSpeed, setMuted, pause, setWorld, chime,

    get muted() { return muted; },
    get state() { return ctx ? ctx.state : 'none'; },

    // Read-only snapshots for checking chord changes and crossfades.
    get sounding() {
      if (!ctx) return [];

      const t = ctx.currentTime;

      return active(t).map(c => ({
        index: c.index,
        tr: c.tr,
        notes: c.notes.slice(),
        change: c.change,
        weight: Math.min(1, (t - c.start) / FADE, (c.end - t) / FADE)
      }));
    }
  };
})();
