// audio.js — synthesized sound. No audio files: every sound is oscillators
// and noise built at runtime.
//
// Presentation layer. It reads `game.events` and a little of `game` and reacts;
// it never writes to either.
//
// There is no tune. Tempest has no melody — what it has is a rising,
// pulsing drone that tightens as the wave gets worse, and that is what
// updateBed() synthesizes: a two-oscillator detuned pulse whose rate and pitch
// are driven by how far up the tube the nearest enemy has got. It is the
// game's tension meter, played out loud.
//
// Gain graph:  sfxGain  \
//                         -> masterGain -> destination
//              musicGain /
//
// Mute is masterGain -> 0 on a short ramp, not ctx.suspend(), so the bed's
// scheduler keeps running underneath and unmuting is instant and click-free.

const STORAGE_KEY = 'tempest-audio';
const SCHEDULE_AHEAD = 0.12; // seconds of bed scheduled per processEvents call

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw);
    return {
      muted: typeof p.muted === 'boolean' ? p.muted : undefined,
      musicOn: typeof p.musicOn === 'boolean' ? p.musicOn : undefined,
      sfxOn: typeof p.sfxOn === 'boolean' ? p.sfxOn : undefined,
    };
  } catch {
    return {};
  }
}

function defaultContextFactory() {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  return Ctx ? new Ctx() : null;
}

/**
 * @param {() => (AudioContext|null)} [contextFactory] constructs the context in
 *   resume(). Exposed so a Node test can inject a fake exposing the same shape
 *   and drive the real scheduling code without a WebAudio implementation.
 */
export function createAudio(contextFactory = defaultContextFactory) {
  const prefs = loadPrefs();
  const a = {
    muted: prefs.muted ?? false,
    musicOn: prefs.musicOn ?? true,
    sfxOn: prefs.sfxOn ?? true,
  };

  let ctx = null;
  let master = null;
  let musicGain = null;
  let sfxGain = null;
  let noise = null;

  const bed = { nextTime: 0, step: 0, on: false };
  /** The warp drop's oscillator, so punch-through can cut it dead. */
  let warpBed = null;

  function stopWarpBed() {
    if (!warpBed || !ctx) return;
    try {
      warpBed.g.gain.cancelScheduledValues(ctx.currentTime);
      warpBed.g.gain.setValueAtTime(0.0001, ctx.currentTime);
      warpBed.o.stop(ctx.currentTime + 0.02);
    } catch {
      // Already stopped. Nothing to do.
    }
    warpBed = null;
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        muted: a.muted, musicOn: a.musicOn, sfxOn: a.sfxOn,
      }));
    } catch {
      // Preference not persisted. Not worth a broken frame.
    }
  }

  function buildNoise() {
    const len = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Math.random is legitimate here: this is presentation, outside the
    // simulation's entropy boundary, and a noise buffer is not game state.
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  a.resume = () => {
    if (!ctx) {
      ctx = contextFactory();
      if (!ctx) return;
      master = ctx.createGain();
      master.gain.value = a.muted ? 0 : 0.9;
      master.connect(ctx.destination);
      musicGain = ctx.createGain();
      musicGain.gain.value = 0.34;
      musicGain.connect(master);
      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.62;
      sfxGain.connect(master);
      noise = buildNoise();
      bed.nextTime = ctx.currentTime + 0.05;
    }
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
  };

  a.toggleMuted = () => {
    a.muted = !a.muted;
    if (master) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(a.muted ? 0 : 0.9, t + 0.06);
    }
    savePrefs();
    return a.muted;
  };

  a.setMusicOn = v => { a.musicOn = !!v; savePrefs(); return a.musicOn; };
  a.setSfxOn = v => { a.sfxOn = !!v; savePrefs(); return a.sfxOn; };

  // --- primitives -----------------------------------------------------------

  function tone(freq, dur, opts = {}) {
    if (!ctx || !a.sfxOn) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = opts.type ?? 'square';
    const t = ctx.currentTime + (opts.delay ?? 0);
    o.frequency.setValueAtTime(freq, t);
    if (opts.to) o.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t + dur);
    const peak = opts.gain ?? 0.3;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(opts.bus ?? sfxGain);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function burst(dur, opts = {}) {
    if (!ctx || !a.sfxOn || !noise) return;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filt = ctx.createBiquadFilter();
    filt.type = opts.filter ?? 'bandpass';
    const t = ctx.currentTime + (opts.delay ?? 0);
    filt.frequency.setValueAtTime(opts.freq ?? 900, t);
    if (opts.to) filt.frequency.exponentialRampToValueAtTime(Math.max(40, opts.to), t + dur);
    filt.Q.value = opts.q ?? 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(opts.gain ?? 0.35, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(sfxGain);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  function chord(freqs, dur, opts = {}) {
    freqs.forEach((f, i) => tone(f, dur, { ...opts, delay: (opts.delay ?? 0) + i * (opts.stagger ?? 0) }));
  }

  // --- event table ----------------------------------------------------------
  //
  // A plain object would be reachable through the prototype chain: an event
  // named 'constructor' or 'toString' would find a function and be called
  // with the wrong arguments. game.events only ever carries strings this file
  // knows about today, but a null-prototype map costs nothing and makes that
  // structurally impossible.
  const HANDLERS = Object.assign(Object.create(null), {
    fire: () => tone(880, 0.07, { to: 300, type: 'square', gain: 0.13 }),
    kill: () => {
      burst(0.16, { freq: 1600, to: 220, gain: 0.3 });
      tone(320, 0.1, { to: 90, type: 'sawtooth', gain: 0.16 });
    },
    zapKill: () => burst(0.22, { freq: 2400, to: 160, gain: 0.28 }),
    shotClash: () => tone(1500, 0.05, { to: 900, type: 'square', gain: 0.12 }),
    flip: () => tone(220, 0.05, { to: 300, type: 'triangle', gain: 0.06 }),
    spawn: () => tone(120, 0.06, { to: 180, type: 'sine', gain: 0.05 }),
    split: () => burst(0.14, { freq: 700, to: 1500, gain: 0.2 }),
    reachRim: () => tone(150, 0.16, { to: 240, type: 'sawtooth', gain: 0.14 }),
    enemyFire: () => tone(300, 0.08, { to: 160, type: 'sawtooth', gain: 0.1 }),
    spikeHit: () => tone(1200, 0.04, { to: 800, type: 'square', gain: 0.08 }),
    superzap: () => {
      burst(0.55, { freq: 60, to: 5000, gain: 0.4, q: 3 });
      tone(90, 0.5, { to: 1400, type: 'sawtooth', gain: 0.2 });
    },
    // The claw being seized — a rising alarm, distinct from the detonation
    // that follows it a second later.
    captured: () => {
      tone(180, 0.9, { to: 900, type: 'sawtooth', gain: 0.26 });
      burst(0.9, { freq: 400, to: 2600, gain: 0.24, q: 2.5 });
    },
    playerDeath: () => {
      burst(0.8, { freq: 1800, to: 60, gain: 0.45, q: 0.8 });
      tone(400, 0.7, { to: 40, type: 'sawtooth', gain: 0.3 });
    },
    shieldBreak: () => {
      burst(0.3, { freq: 3000, to: 700, gain: 0.3 });
      tone(1200, 0.25, { to: 400, type: 'triangle', gain: 0.2 });
    },
    move: () => tone(70, 0.02, { type: 'square', gain: 0.03 }),
    menu: () => tone(660, 0.05, { type: 'square', gain: 0.12 }),
    powerup: () => chord([523, 659, 880], 0.22, { type: 'triangle', gain: 0.2, stagger: 0.05 }),
    powerupEnd: () => tone(440, 0.14, { to: 220, type: 'triangle', gain: 0.12 }),
    capsuleDrop: () => tone(1046, 0.08, { to: 1400, type: 'sine', gain: 0.12 }),
    capsuleMissed: () => tone(300, 0.1, { to: 180, type: 'sine', gain: 0.08 }),
    comboUp: () => chord([784, 988], 0.12, { type: 'square', gain: 0.14, stagger: 0.03 }),
    comboLost: () => tone(420, 0.16, { to: 200, type: 'square', gain: 0.1 }),
    extraLife: () => chord([523, 659, 784, 1046], 0.3, { type: 'square', gain: 0.22, stagger: 0.07 }),
    levelStart: () => chord([196, 294, 392], 0.5, { type: 'sawtooth', gain: 0.16, stagger: 0.06 }),
    // The two-part warp. Both halves are RECIPROCAL sweeps — 1/(a - bt), the
    // same shape as the visual zoom — and they go in OPPOSITE directions,
    // which is the whole trick. The previous version swept a tone and a noise
    // band upward simultaneously over the same 1.6s, so the arrival's sound
    // fought its picture instead of selling it.
    //
    // Stepped by hand rather than with exponentialRampToValueAtTime, which
    // gives constant semitones per second. The arcade's is constant PERIOD
    // change per second and accelerates far harder at the top.
    warpStart: game => {
      stopWarpBed();
      if (!ctx || !a.sfxOn) return;
      const dur = game?.warpTime ?? 1.7;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      // Sawtooth stands in for the original's 5-bit-poly buzz: raspy and
      // harmonically dense rather than a clean tone.
      o.type = 'sawtooth';
      const t0 = ctx.currentTime;
      const STEPS = 48;
      for (let i = 0; i <= STEPS; i++) {
        const t = (i / STEPS) * dur;
        // 140Hz climbing away to nothing, hyperbolically.
        o.frequency.setValueAtTime(27000 / Math.max(4, 193 - 118 * t), t0 + t);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.2, t0 + 0.05);
      o.connect(g);
      g.connect(sfxGain);
      o.start(t0);
      o.stop(t0 + dur + 0.4);
      warpBed = { o, g };
    },

    // Punch-through: the drop's buzz is CUT, not faded, and replaced by a wide
    // noise wash that darkens as the next well comes up. It deliberately
    // outlasts the arrival by half a second.
    warpBreak: () => {
      stopWarpBed();
      if (!ctx || !a.sfxOn || !noise) return;
      const t0 = ctx.currentTime;
      const DUR = 2.86;
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.7;
      const STEPS = 48;
      for (let i = 0; i <= STEPS; i++) {
        const t = (i / STEPS) * DUR;
        lp.frequency.setValueAtTime(54000 / (17 + 22.4 * t), t0 + t);
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.2, t0 + 0.02);
      g.gain.setValueAtTime(0.2, t0 + DUR * 0.75);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + DUR);
      src.connect(lp);
      lp.connect(g);
      g.connect(sfxGain);
      src.start(t0);
      src.stop(t0 + DUR + 0.05);
      tone(120, 0.18, { to: 40, type: 'square', gain: 0.22 });
    },
    gameOver: () => chord([392, 294, 196, 131], 0.55, { type: 'sawtooth', gain: 0.24, stagger: 0.16 }),
    scoreSaved: () => chord([659, 880, 1318], 0.3, { type: 'square', gain: 0.2, stagger: 0.06 }),
    bossHit: () => tone(180, 0.07, { to: 120, type: 'square', gain: 0.12 }),
    bossSegmentDown: () => {
      burst(0.28, { freq: 1200, to: 180, gain: 0.32 });
      tone(220, 0.2, { to: 70, type: 'sawtooth', gain: 0.2 });
    },
    bossFire: () => tone(240, 0.1, { to: 120, type: 'sawtooth', gain: 0.13 }),
    bossPhase: () => chord([147, 175, 208], 0.6, { type: 'sawtooth', gain: 0.24, stagger: 0.04 }),
    bossDown: () => {
      burst(1.2, { freq: 3000, to: 50, gain: 0.5, q: 0.7 });
      tone(300, 1.1, { to: 35, type: 'sawtooth', gain: 0.3 });
    },
    bossCleared: () => chord([392, 523, 659, 784], 0.45, { type: 'square', gain: 0.24, stagger: 0.08 }),
    pause: () => tone(330, 0.1, { to: 220, type: 'triangle', gain: 0.14 }),
    unpause: () => tone(220, 0.1, { to: 330, type: 'triangle', gain: 0.14 }),
    attract: () => {},
  });

  /**
   * The drone. Two detuned pulses on a beat whose rate and pitch track the
   * nearest enemy's depth: distant wave = slow and low, something at the rim =
   * fast and sharp. During a boss it drops a fifth and doubles up.
   */
  function updateBed(game) {
    if (!ctx || !a.musicOn) return;
    const now = ctx.currentTime;
    // A backgrounded tab stops calling us; when it comes back, nextTime is far
    // in the past. Walking it forward step by step would schedule a burst of
    // hundreds of stale notes all at once, so discard the gap instead.
    if (bed.nextTime < now) bed.nextTime = now + 0.02;

    const threat = nearestThreat(game);
    const boss = !!game.boss;
    const rate = (boss ? 0.34 : 0.5) - threat * (boss ? 0.16 : 0.28);
    const root = (boss ? 49 : 55) * (1 + threat * 0.55);

    while (bed.nextTime < now + SCHEDULE_AHEAD) {
      const t = bed.nextTime;
      const accent = bed.step % 4 === 0;
      for (const mul of [1, 1.005]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(root * mul * (accent ? 1 : 0.5), t);
        const peak = (accent ? 0.3 : 0.16) * (0.55 + 0.45 * threat);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + rate * 0.9);
        o.connect(g);
        g.connect(musicGain);
        o.start(t);
        o.stop(t + rate + 0.05);
      }
      bed.nextTime += rate;
      bed.step += 1;
    }
  }

  /** 0..1: how close the most advanced enemy has got to the rim. */
  function nearestThreat(game) {
    let best = 1;
    for (const e of game.enemies) if (e.depth < best) best = e.depth;
    if (game.boss) best = Math.min(best, game.boss.depth);
    return Math.max(0, Math.min(1, 1 - best));
  }

  // The warp and the arrival are NOT backed by the drone — they get the two
  // sweeps above and nothing else, so the hard cut at punch-through lands in
  // something close to silence.
  const BED_PHASES = new Set(['playing', 'dying']);

  a.processEvents = (events, game) => {
    if (!ctx) return;
    for (const name of events) {
      const h = HANDLERS[name];
      if (typeof h === 'function') h(game);
    }
    if (game && BED_PHASES.has(game.phase)) updateBed(game);
    else bed.nextTime = ctx.currentTime + 0.02;
  };

  return a;
}
