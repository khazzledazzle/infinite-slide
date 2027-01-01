// All sound is generated in the browser: wind that follows speed, slow evolving chords, sparse bells,
// and the notes for a caught light. Those are picked from the chord that is sounding at that moment,
// so they always fit the music. Each world has its own instrument and room (see WORLDS in main.js).
window.SlideAudio = (function () {
  const P = .42, FADE = 10 * P;

  const SPACE = {
    tr: 0, tone: 16000, padHz: 1.15, padOct: .38, padTop: .18,
    attack: .018, hold: .14, tail: .86, level: .244, oct: .10,
    space: 1, air: 0, water: 0, cave: 0
  };

  let ctx, master, tone, wind, breeze, rush, hiss, noise, pad, bells, air, roomReturn;
  let speed = 0;
  let muted = false, paused = false, timer = null, sleepTimer;
  let world = SPACE, from = SPACE, changed = 0;
  let origin, nextChord, nextNote, melody = 69;

  const chords = [], sends = [];

  const midi = n => 440 * Math.pow(2, (n - 69) / 12);
  const pick = a => a[Math.floor(Math.random() * a.length)];

  // Each row is a pentatonic scale, aligned by melodic position.
  // Column ranges never touch, even between rows or across the octave.
  const SCALES = {
    0: [62, 64, 66, 69, 71],
    5: [62, 64, 67, 69, 71],
    '-2': [62, 64, 67, 69, 72],
    '-5': [61, 64, 66, 69, 71]
  };

  // D6, Bm7, Asus2, E7sus4 and Dadd9/F#. The first voice is the bass.
  const CHORDS = [
    [38, 57, 62, 66, 69, 71],
    [35, 54, 59, 62, 66, 69],
    [45, 52, 57, 59, 64, 69],
    [40, 57, 59, 62, 64, 69],
    [42, 57, 62, 64, 66, 69]
  ];

  let key, first = -1, lastK = 0, lastCatch = -Infinity;
  const tails = [];
  const pc = n => n % 12;
  const scale = tr => SCALES[tr].map(pc);
  const pitch = (tr, i) => SCALES[tr][i % 5] + (i >= 5 ? 12 : 0);
  const clash = (a, b) => [1, 11].includes(Math.abs(pc(a) - pc(b)));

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

    air = filter('lowpass', 2000, -4);
    air.connect(master);          // past the bells' own filter, which would close it again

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

    breeze = filter('lowpass', world.air ? 1700 : 18000, -3.5);
    loop.connect(wind).connect(breeze).connect(rush);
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

    // In Clouds the breeze slowly rises and falls with the air.
    // Remove the bright wind layer completely at full sky colour.
    const sky = colour(t).air, drift = Math.sin(t * .38);

    wind.frequency.setTargetAtTime(
      150 + n * 600 + sky * (115 + 90 * drift), t, .12
    );
    rush.gain.setTargetAtTime(
      (.006 + n * n * .045) * (1 + sky * (.47 + .18 * drift)), t, .12
    );
    hiss.gain.setTargetAtTime(n * n * n * .006 * (1 - sky), t, .12);
    pad.frequency.setTargetAtTime((750 + n * 900) * world.padHz, t, .5);
  }

  // Newly played notes follow the fade between worlds.
  // The bridge handles pitch separately from timbre.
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

    breeze.frequency.setTargetAtTime(w.air ? 1700 : 18000, t, 1.4);
    tone.frequency.setTargetAtTime(w.tone, t, 1.4);
    pad.frequency.setTargetAtTime(
      (750 + speed * 900) * w.padHz, t, 1.4
    );

    for (const { key, g } of sends) {
      g.gain.setTargetAtTime(w[key], t, 1.4);
    }
  }

  // Slow linear fades for pads, natural decays for bells and breaths.
  // Optional per-note filters and panners leave with their source.
  function play(src, dest, t, attack, hold, release, peak, slow, extra, finish, second) {
    const g = gain(dest, 0), a = g.gain;
    const end = t + attack + hold + release;

    a.setValueAtTime(0, t);
    a.linearRampToValueAtTime(peak * (finish ? .72 : 1), t + attack);

    if (hold) {
      a.linearRampToValueAtTime(
        peak * (finish ? .94 : 1), t + attack + hold
      );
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
      if (second) second.disconnect();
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

  function active(t) {
    return chords.filter(c => c.start <= t && t < c.end);
  }

  // A change of key starts with a chord shared by both scales.
  // Wait for the old pad and any conflicting bell or catch tails.
  function advance(t) {
    while (tails.length && tails[0].end <= t) tails.shift();

    const c = chords[chords.length - 1];
    if (!c || c.tr === key || t < c.start + FADE) return;

    // Move one place along the circle of fifths at a time. Only one
    // scale degree changes per step, so a busy ride can modulate too.
    const route = [-2, 5, 0, -5];

    while (key !== c.tr) {
      const i = route.indexOf(key);
      const next = route[i + Math.sign(route.indexOf(c.tr) - i)];

      if (tails.some(v => scale(next).some(p => clash(p, v.n)))) break;

      key = next;
    }
  }

  // Does a climb from position i end on the same note in both keys?
  const shared = (tr, i) => pc(pitch(key, i + 4)) === pc(pitch(tr, i + 4));

  function bridge(tr) {
    const common = scale(key).filter(p => scale(tr).includes(p));

    // E and A are shared by every pair of keys. Spread the rest
    // above an open fifth, doubling when the intersection is small.
    const other = common.filter(p => p !== 4 && p !== 9);

    return [
      45, 52, 57,
      ...other.map(p => 57 + (p + 3) % 12),
      64, 69, 76
    ].slice(0, 6);
  }

  function book(t) {
    const prev = chords[chords.length - 1];
    let tr = world.tr;
    if (key == null) key = tr;

    // A key change waits for an unfinished climb, unless both keys
    // share its last note. The next climb is planned to end on one.
    if (key !== tr && lastK % 5 && !shared(tr, first)) tr = key;

    let index = 0, notes;

    if (key !== tr) {
      index = CHORDS.length;
      notes = bridge(tr);
    } else {
      if (prev) {
        const landing = pitch(tr, first + 4);
        let choices = CHORDS.map((_, i) => i).filter(i => i !== prev.index);

        if (lastK % 5) {
          // Keep the planned resolution in the incoming pad.
          choices = choices.filter(i =>
            CHORDS[i].some(n => pc(n + tr) === pc(landing))
          );
        }

        index = pick(choices);
      }

      notes = CHORDS[index].map(n => n + tr);
    }

    const change = t + (22 + Math.floor(Math.random() * 10)) * P;
    const pcs = [...new Set(notes.map(pc))];

    chords.push({
      index, tr, notes, pcs,
      start: t, change, end: change + FADE
    });

    const wave = spectrum(world.padOct, world.padTop, .76);

    notes.forEach((n, i) => {
      // The floating upper voices move slowly past one another.
      // The bass remains centred and steady.
      const pan = i && world.air
        ? drift(pad, t, change + FADE, i % 2 ? .52 : -.52)
        : null;

      play(
        osc(n, i ? wave : null),
        pan || (i ? pad : tone),
        t, FADE, change - t - FADE, FADE,
        i ? (pan ? .0495 : .035) : .095,
        true, pan
      );
    });

    nextChord = change;
  }

  // Each possible phrase occupies five consecutive positions in an
  // eight-position ladder. Every position has its own pitch class.
  // The key can change between rings without reversing the climb,
  // repeating a pitch class or exhausting the available register.
  //
  // Prefer a chord tone at the start and the root or fifth at the end.
  // Include the next booked chord and vary consecutive phrases.
  function plan(t) {
    const live = active(t);

    const score = i => {
      const start = pc(pitch(key, i));
      const end = pc(pitch(key, i + 4));
      const latest = chords[chords.length - 1];

      let s = (i === first ? -30 : 0) +
        (latest.pcs.includes(end) ? 100 : 0) +
        (shared(latest.tr, i) && shared(world.tr, i) ? 200 : 0);

      for (const c of chords) {
        const root = pc(c.notes[0]);
        const weight = live.includes(c)
          ? Math.min(1, (t - c.start) / FADE, (c.end - t) / FADE)
          : .35;

        s += weight * (
          (c.pcs.includes(start) ? 2 : 0) +
          (c.pcs.includes(end) ? 6 : 0) +
          (end === root ? 3 : end === pc(root + 7) ? 2 : 0)
        );
      }

      return s;
    };

    const order = [0, 1, 2, 3];
    return order.sort((a, b) => score(b) - score(a))[0];
  }

  // During a dissolve, the background melody uses shared chord tones.
  // Leave a little silence if there is no fresh shared note available.
  function background(t) {
    const live = active(t);
    const target = melody + pick([-4, -2, 2, 4]);
    const choices = [];

    for (let n = 62; n <= 79; n++) {
      if (n !== melody && live.every(c => c.pcs.includes(pc(n)))) {
        choices.push(n);
      }
    }

    return choices.sort(
      (a, b) => Math.abs(a - target) - Math.abs(b - target)
    )[0];
  }

  function drift(dest, t, end, side) {
    if (!ctx.createStereoPanner) return null;

    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(side, t);
    pan.pan.linearRampToValueAtTime(-side, end);
    pan.connect(dest);

    return pan;
  }

  // Water opens and closes a resonant filter around each bell.
  // The changing brightness makes the wobble while the pitch stays put.
  function bubble(n, t, mix) {
    const f = midi(n);
    const lp = filter('lowpass', f, 5 * mix * mix);
    const hz = ratio => f * (ratio * mix + 1.13 * (1 - mix));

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

  // A soft jet of air follows the flute. Two filters keep the
  // breath below the bright part of the spectrum.
  function breath(t, amount, finish) {
    const puff = ctx.createBufferSource();
    puff.buffer = noise;

    const band = filter('bandpass', 1100, 1.1);
    band.frequency.setValueAtTime(1100, t);
    band.frequency.exponentialRampToValueAtTime(1700, t + .13);
    band.frequency.exponentialRampToValueAtTime(750, t + .55);
    band.connect(air);

    play(
      puff, band, t,
      .07, finish ? .12 : .035, .55,
      amount, false, band
    );
  }

  function bell(n, t, w, caught, finish = false) {
    // Protect the note through its decay and audible room reflections.
    tails.push({ n, end: t + FADE });

    // The small upper harmonic belongs to the same oscillator.
    // Remove it completely on the highest notes.
    const oct = w.oct * Math.max(0, Math.min(1, (77 - n) / 6)) +
      (caught ? .3 * Math.max(0, Math.min(1, (71 - n) / 7)) : 0);
    const wave = oct ? spectrum(oct, 0) : null;
    const lp = w.water > .01 ? bubble(n, t, w.water) : null;

    // Space retains its drifting sound on the single melody voice.
    const side = caught && w.space > .01
      ? w.space * (finish ? .4 : .28)
      : 0;

    const pan = side
      ? drift(lp || bells, t, t + .85, lastK % 2 ? side : -side)
      : null;

    // Compensate for the ear's lower sensitivity to the bottom
    // of the melody, keeping the higher notes gentle.
    const level = caught
      ? w.level * Math.pow(10, (69 - n) * .018)
      : .042;

    // Let the fifth tone open up over a longer breath.
    // One continuous voice with no re-attack or octave double.
    const hold = caught ? w.hold + (finish ? .105 : 0) : 0;
    const tail = w.tail + (caught ? .25 * w.space : 0) +
      (finish ? .4 : 0);

    play(
      osc(n, wave),
      pan || lp || bells,
      t, w.attack, hold, tail,
      level * (pan ? Math.SQRT2 : 1),
      false, pan || lp, finish, pan && lp
    );

    if (caught && w.air > .01) {
      breath(t, .11 * w.air, finish);
    }
  }

  function schedule() {
    if (!ctx || muted || paused || ctx.state !== 'running') return;

    const now = ctx.currentTime, horizon = now + .6;

    advance(now);

    while (chords.length && chords[0].end <= now) chords.shift();

    if (nextChord < horizon) {
      book(Math.max(now, nextChord));
    }

    // Never replay a backlog of missed notes.
    if (nextNote < now) {
      nextNote = origin + Math.ceil((now - origin) / P) * P;
    }

    while (nextNote < horizon) {
      const n = background(nextNote);

      if (n != null) {
        melody = n;
        bell(n, nextNote, colour(nextNote), false);
      }

      nextNote += pick([2, 3, 4, 4, 6, 9, 12]) * P;
    }
  }

  // One note per ring. The streak determines the position, so a
  // miss starts a fresh phrase without needing a separate API call.
  // A miss lets go of the unfinished climb. It makes no sound.
  function miss() { lastK = 0; }

  function chime(k, big) {
    if (!ctx || muted || paused || ctx.state !== 'running') return;

    schedule();

    const t = ctx.currentTime + .008;
    const step = (k - 1) % 5;

    if (!step || first < 0 || k < lastK || k - step > lastK) {
      first = plan(t);
    }

    lastK = k;

    const fast = t - lastCatch < .62;
    lastCatch = t;

    const w = colour(t);

    // Allow a little extra headroom when cave echoes overlap rapidly.
    if (fast) w.level *= 1 - .08 * w.cave;

    // Preserve the room itself. Hold its existing duck a little
    // longer when another catch is already arriving.
    const wet = roomReturn.gain;
    wet.cancelScheduledValues(ctx.currentTime);
    wet.setTargetAtTime(.26, ctx.currentTime, .012);
    wet.setTargetAtTime(1, t + (fast ? .52 : .42), .14);

    bell(pitch(key, first + step), t, w, true, step === 4);
  }

  return {
    init, setSpeed, setMuted, pause, setWorld, chime, miss,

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
