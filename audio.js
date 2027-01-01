// All sound is generated in the browser: wind that follows speed, slow evolving chords, sparse bells,
// and the notes for a caught light. Those are picked from the chord that is sounding at that moment,
// so they always fit the music. Each world has its own instrument and room (see WORLDS in main.js).
window.SlideAudio = (function () {
  const P = .42, FADE = 10 * P;

  const SPACE = {
    tr: 0, tone: 16000, padHz: 1.15, padOct: .38, padTop: .18,
    attack: .018, hold: .027, tail: .86, level: .22, oct: .10,
    space: 1, air: 0, water: 0, cave: 0
  };

  let ctx, master, tone, wind, rush, hiss, noise, pad, bells, roomReturn;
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

  // One stereo convolver for both rooms. Shape the sends separately
  // so switching worlds never cuts off a tail or loads another IR.
  function rooms() {
    const rate = ctx.sampleRate;
    const ir = ctx.createBuffer(2, Math.ceil(3.2 * rate), rate);
    let seed = 173;

    for (let ch = 0; ch < 2; ch++) {
      const a = ir.getChannelData(ch);
      let energy = 0, smooth = 0;

      for (let i = 0; i < a.length; i++) {
        const t = i / rate - .065;
        if (t <= 0) continue;

        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = seed / 2147483648 - 1;
        const env = Math.min(1, t / .16) * Math.exp(-t / 1.16) *
          Math.min(1, (a.length - i) / (.2 * rate));

        // Absorb more treble in later reflections. Normalize against
        // the unfiltered noise so damping doesn't boost the low end.
        const hz = 1900 / (1 + .65 * t);
        smooth += (1 - Math.exp(-2 * Math.PI * hz / rate)) * (white - smooth);
        a[i] = smooth * env;
        energy += white * white * env * env;
      }

      const scale = 1 / Math.sqrt(energy);
      for (let i = 0; i < a.length; i++) a[i] *= scale;
    }

    const wash = ctx.createConvolver();
    wash.normalize = false;
    wash.buffer = ir;
    roomReturn = gain(master, 1);
    wash.connect(roomReturn);

    // Keep low-frequency energy out of the long diffuse tail.
    const clean = filter('highpass', 260, -3);
    clean.connect(wash);

    // Cave has a stronger, closer wash behind its discrete echoes.
    const rock = filter('lowpass', 1100, -3);
    send('cave', rock);
    rock.connect(gain(clean, 3.2));

    // Space takes longer to arrive and has a darker send.
    const distance = ctx.createDelay(1);
    distance.delayTime.value = .14;
    send('space', distance);
    distance.connect(filter('lowpass', 830, -4)).connect(gain(clean, 1));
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

    // Both catch notes and background bells pass through this filter
    // before reaching the dry output or any of the effects.
    bells = filter('lowpass', 1450, -3);
    bells.connect(master);

    rooms();
    echo('cave', .38, 1150, .48, .44);
    echo('water', .158, 1050, .49, .54);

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
  // An optional per-note filter or panner is released with its source.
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
  // Favour the requested direction when the harmony permits it.
  function noteAt(t, target, lo, hi, avoid, direction = 0) {
    const live = active(t);
    let best, cost = Infinity;

    for (let n = lo; n <= hi; n++) {
      if (!live.every(c => c.pcs.includes(n % 12))) continue;

      const gap = avoid == null ? Infinity : Math.abs(n - avoid);
      const wrongWay = direction && (n - avoid) * direction <= 0;
      const d = Math.abs(n - target) + (wrongWay ? 19 : 0) +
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

    const band = filter('bandpass', 1200, .85);
    band.frequency.setValueAtTime(1200, t);
    band.frequency.exponentialRampToValueAtTime(650, t + .36);
    band.connect(bells);

    play(puff, band, t, .06, .03, .52, level, false, band);
  }

  function bell(n, t, level, w, catchNote) {
    // A little octave helps low notes carry on a phone speaker.
    // Fade it out entirely by MIDI 77. No second upper octave.
    const oct = w.oct * Math.max(0, Math.min(1, (77 - n) / 6));
    const wave = oct ? spectrum(oct, 0) : null;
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
        nextNote, melody + pick([-4, -2, 2, 4]), 62, 79, melody
      );

      const w = colour(nextNote);
      bell(melody, nextNote, .042, w, false);

      nextNote += pick([2, 3, 4, 4, 6, 9, 12]) * P;
    }
  }

  // These are pitch targets. The sounding chord supplies the notes.
  const RUNS = [
    [62, 66, 70],
    [64, 69, 73],
    [66, 70, 75],
    [68, 72, 76]
  ];

  // Three bells on a catch. Five on every fifth catch.
  // The first sounds immediately, and the run climbs with the streak.
  // Every onset is checked against the chords sounding at that instant.
  function chime(k, big) {
    if (!ctx || muted || paused || ctx.state !== 'running') return;

    schedule();

    const t = ctx.currentTime + .008;
    const w = colour(t);

    // Briefly lower the diffuse return under each new figure.
    // Rapid catches postpone recovery while the room keeps decaying.
    const wet = roomReturn.gain;
    wet.cancelScheduledValues(ctx.currentTime);
    wet.setTargetAtTime(.26, ctx.currentTime, .012);
    wet.setTargetAtTime(1, t + .42, .14);

    const levels = big
      ? [.88, .74, .65, .59, .57]
      : [1, .86, .74];

    // The fifth catch makes a little turn before its final note.
    const targets = big
      ? [72, 75, 69, 74, 79]
      : RUNS[(k - 1) % 5] || RUNS[3];

    if (w.air > .01) {
      breath(t, w.level * .28 * w.air);
    }

    let n;

    levels.forEach((v, i) => {
      const at = t + i * .065;
      const direction = i ? Math.sign(targets[i] - targets[i - 1]) : 0;

      n = noteAt(at, targets[i], 62, 79, n, direction);

      bell(n, at, w.level * v, w, true);

      // Space gets one pure sine that swells and drifts slowly.
      // Keep lower endings in place and fold high endings down an octave.
      if (i === levels.length - 1 && w.space > .01) {
        const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;

        if (pan) {
          const side = k % 2 ? .55 : -.55;
          pan.pan.setValueAtTime(side, at);
          pan.pan.linearRampToValueAtTime(-side, at + 1.55);
          pan.connect(bells);
        }

        play(
          osc(n >= 74 ? n - 12 : n), pan || bells, at,
          .33, .06, 1.9, .054 * w.space, false, pan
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
