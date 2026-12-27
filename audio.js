// All sound is generated in the browser: a wind whoosh that follows speed,
// plus slow evolving pad chords and sparse bell notes.
window.SlideAudio = (function () {
  let ctx = null, master, musicBus, whooshGain, whooshFilter, hissGain, padFilter, delay, wetGain, fbGain, tone, fx;
  // The world the ride is in colours the sound: key (tr, semitones), brightness, echo, and an overall tone filter.
  let world = { tr: 0, bright: 1, wet: 0.35, fb: 0.42, tone: 18000 };
  let muted = false, paused = false, timer = null, sleepTimer = 0;
  let nextChord = 0, nextNote = 0, chordIdx = 0, melodyPos = 2;

  const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
  // D major family. Each chord: bass note, then pad voicing.
  const CHORDS = [
    { bass: 38, notes: [57, 62, 66, 69, 73] },  // Dmaj7
    { bass: 35, notes: [57, 59, 62, 66, 69] },  // Bm7
    { bass: 43, notes: [55, 59, 62, 66, 69] },  // Gmaj7
    { bass: 45, notes: [57, 61, 64, 66, 71] },  // A6/9
    { bass: 42, notes: [57, 61, 64, 66, 69] },  // F#m7
    { bass: 40, notes: [55, 59, 62, 66, 71] },  // Em9
  ];
  const NEXT = [[1, 2, 4], [2, 5, 0], [0, 3, 5], [0, 1, 4], [1, 2], [3, 0, 2]];
  const SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83, 86];  // D major pentatonic

  function init() {
    if (ctx) { apply(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = world.tone; tone.Q.value = 0.3;
    master.connect(tone).connect(comp).connect(ctx.destination);

    // Catch sounds skip the world's tone filter, so they stay bright underwater.
    fx = ctx.createGain(); fx.gain.value = 0.9; fx.connect(comp);

    // Whoosh: looped noise through a band-pass that opens with speed.
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = last * 0.6 + w * 0.4; data[i] = last * 1.6; }
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    whooshFilter = ctx.createBiquadFilter(); whooshFilter.type = 'bandpass'; whooshFilter.Q.value = 0.7;
    whooshGain = ctx.createGain(); whooshGain.gain.value = 0;
    const hissFilter = ctx.createBiquadFilter(); hissFilter.type = 'highpass'; hissFilter.frequency.value = 3500;
    hissGain = ctx.createGain(); hissGain.gain.value = 0;
    noise.connect(whooshFilter).connect(whooshGain).connect(master);
    noise.connect(hissFilter).connect(hissGain).connect(master);
    noise.start();

    // Music bus with a soft echo.
    musicBus = ctx.createGain(); musicBus.gain.value = 0.55;
    padFilter = ctx.createBiquadFilter(); padFilter.type = 'lowpass'; padFilter.frequency.value = 900; padFilter.Q.value = 0.5;
    delay = ctx.createDelay(1.5); delay.delayTime.value = 0.42;
    const fb = fbGain = ctx.createGain(); fb.gain.value = world.fb;
    const wet = wetGain = ctx.createGain(); wet.gain.value = world.wet;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2200;
    delay.connect(dlp).connect(fb).connect(delay);
    dlp.connect(wet).connect(musicBus);
    padFilter.connect(musicBus);
    musicBus.connect(master);

    nextChord = ctx.currentTime + 0.1;
    nextNote = ctx.currentTime + 3;
    apply();
  }

  // The sound engine only runs while it can be heard: not while paused, and not while muted.
  function apply() {
    if (!ctx) return;
    clearTimeout(sleepTimer);
    if (paused) { stopClock(); ctx.suspend(); return; }
    if (muted) { sleepTimer = setTimeout(() => { if (muted && ctx) { stopClock(); ctx.suspend(); } }, 400); return; }   // after the fade-out
    ctx.resume();
    if (!timer) timer = setInterval(schedule, 200);
  }
  function stopClock() { clearInterval(timer); timer = null; }

  function voice(dest, type, freq, t, attack, hold, release, peak, detune) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq; o.detune.value = detune || 0;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + attack + hold + release + 0.1);
  }

  function schedule() {
    if (!ctx || ctx.state !== 'running') return;
    const horizon = ctx.currentTime + 0.6;
    while (nextChord < horizon) {
      const c = CHORDS[chordIdx], dur = 9 + Math.random() * 4;
      c.notes.forEach((n, i) => {
        if (Math.random() < 0.15) return;                       // leave notes out now and then
        const f = midi(n + world.tr + (Math.random() < 0.2 ? 12 : 0));
        voice(padFilter, 'sawtooth', f, nextChord + i * 0.3, 3.5, dur - 4, 5.5, 0.030, -7);
        voice(padFilter, 'triangle', f, nextChord + i * 0.3, 3.5, dur - 4, 5.5, 0.045, 6);
      });
      voice(musicBus, 'sine', midi(c.bass + world.tr), nextChord, 2.5, dur - 3, 4, 0.16, 0);
      const opts = NEXT[chordIdx];
      chordIdx = opts[Math.floor(Math.random() * opts.length)];
      nextChord += dur;
    }
    while (nextNote < horizon) {
      melodyPos += Math.floor(Math.random() * 5) - 2;
      melodyPos = Math.max(0, Math.min(SCALE.length - 1, melodyPos));
      const f = midi(SCALE[melodyPos] + world.tr), g = 0.05 + Math.random() * 0.04;
      [musicBus, delay].forEach((dst) => {
        voice(dst, 'sine', f, nextNote, 0.02, 0.05, 2.2, g, 0);
        voice(dst, 'triangle', f * 2, nextNote, 0.01, 0.02, 0.9, g * 0.25, 3);
      });
      const r = Math.random();
      nextNote += r < 0.25 ? 0.42 : r < 0.6 ? 0.84 : r < 0.85 ? 1.68 : 3.4 + Math.random() * 3;
    }
  }

  // n: speed from 0 (floor) to 1 (ceiling).
  function setSpeed(n) {
    if (!ctx || muted || paused) return;
    const t = ctx.currentTime;
    whooshFilter.frequency.setTargetAtTime(150 + n * 600, t, 0.12);
    whooshGain.gain.setTargetAtTime(0.006 + n * n * 0.045, t, 0.12);
    hissGain.gain.setTargetAtTime(n * n * n * 0.006, t, 0.12);
    padFilter.frequency.setTargetAtTime((750 + n * 900) * world.bright, t, 0.5);
  }
  function setMuted(m) {
    muted = m;
    if (ctx) [master, fx].forEach((n) => n.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.05));
    apply();
  }
  function pause(p) { paused = !!p; apply(); }
  // Move the sound into another world over a few seconds. New chords pick up the new key as they come.
  function setWorld(w) {
    world = w;
    if (!ctx) return;
    const t = ctx.currentTime;
    wetGain.gain.setTargetAtTime(w.wet, t, 2); fbGain.gain.setTargetAtTime(w.fb, t, 2);
    tone.frequency.setTargetAtTime(w.tone, t, 2);
  }
  // A short rising bell figure, for catching a light. k: how many in a row, big: the fifth-in-a-row flourish.
  function chime(k, big) {
    if (!ctx || muted || paused || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.01, start = 3 + ((k - 1) % 5), count = big ? 7 : 4;
    // A soft thump, a quick run of bells that climbs with each light in a row, and glass sparkle on top.
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(62, t + 0.22);
    g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(fx); o.start(t); o.stop(t + 0.35);
    for (let i = 0; i < count; i++) {
      const f = midi(SCALE[Math.min(SCALE.length - 1, start + i)] + 12 + world.tr), at = t + i * 0.065;
      voice(fx, 'sine', f, at, 0.004, 0.03, 0.9, 0.2, 0);
      voice(fx, 'triangle', f * 2.76, at, 0.002, 0.01, 0.25, 0.05, 0);   // the off-key overtone that makes it glassy
      voice(delay, 'sine', f, at, 0.01, 0.03, 1.2, 0.12, 0);
    }
    for (let i = 0; i < (big ? 14 : 7); i++)
      voice(fx, 'sine', 2600 + Math.random() * 3800, t + 0.08 + Math.random() * 0.45, 0.002, 0.01, 0.14, 0.022, 0);
  }
  return { init, setSpeed, setMuted, pause, setWorld, chime, get muted() { return muted; }, get state() { return ctx ? ctx.state : 'none'; } };
})();
