// main.js — boot and the game loop. Owns the canvas element, the fixed
// timestep, and nothing else: simulation lives in state.js, drawing in
// render.js, sound in audio.js.

import { createInput } from './input.js';
import {
  createGame, updateGame, togglePause, restartRun, DT, VIEW_W, VIEW_H,
} from './state.js';
import { createRenderer, render, toggleCrt } from './render.js';
import { createAudio } from './audio.js';

const screen = document.getElementById('screen');
const touchRoot = document.getElementById('touch-ui');

const input = createInput(touchRoot);
const renderer = createRenderer(screen);
const game = createGame('rookie', 1);
const audio = createAudio();

// Browsers refuse to start an AudioContext outside a user gesture, so create
// it on the first real input of any kind and then get out of the way.
function resumeAudioOnce() {
  audio.resume();
  removeEventListener('keydown', resumeAudioOnce);
  removeEventListener('pointerdown', resumeAudioOnce);
  removeEventListener('touchstart', resumeAudioOnce);
}
addEventListener('keydown', resumeAudioOnce);
addEventListener('pointerdown', resumeAudioOnce);
addEventListener('touchstart', resumeAudioOnce, { passive: true });

/**
 * The backing store tracks the DISPLAYED size, at device pixel ratio. This is
 * a vector game: there is no source resolution to preserve, so the lines are
 * rasterised at whatever the display actually offers and stay sharp at any
 * window size. render.js maps the 480x360 design space onto it.
 *
 * DPR is capped at 2. Beyond that the extra pixels are invisible and the
 * three-pass glow — which is fill-rate bound, not geometry bound — starts to
 * cost real frames on phones.
 */
function resizeCanvas() {
  const viewport = document.getElementById('viewport');
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const availW = viewport.clientWidth;
  const availH = viewport.clientHeight;
  const scale = Math.min(availW / VIEW_W, availH / VIEW_H);
  const cssW = Math.max(1, Math.round(VIEW_W * scale));
  const cssH = Math.max(1, Math.round(VIEW_H * scale));

  screen.style.width = `${cssW}px`;
  screen.style.height = `${cssH}px`;

  const bw = Math.max(1, Math.round(cssW * dpr));
  const bh = Math.max(1, Math.round(cssH * dpr));
  // Guarded: assigning width/height clears the canvas and forces render.js to
  // rebuild its cached CRT overlay, so a same-size resize event must not.
  if (screen.width !== bw || screen.height !== bh) {
    screen.width = bw;
    screen.height = bh;
  }
}

addEventListener('resize', resizeCanvas);
addEventListener('orientationchange', resizeCanvas);
resizeCanvas();

let acc = 0;
let last = performance.now();

function loop(t) {
  const elapsed = Math.min((t - last) / 1000, 0.25); // clamp: no spiral of death
  last = t;
  acc += elapsed;

  let steps = 0;
  while (acc >= DT) {
    steps += 1;

    // Every one-shot toggle is read HERE, inside the fixed-timestep loop, and
    // not once per rendered frame. input.pressed() means "went down during
    // this simulation step" and is aged away by endFrame() at the bottom of
    // this block. A rendered frame can contain zero, one or several steps, so
    // checking outside the loop would both miss presses that happened in an
    // earlier step this frame and double-fire on frames carrying two.
    if (input.pressed('pause')) togglePause(game);
    if (input.pressed('restart')) restartRun(game, Date.now());
    if (input.pressed('mute')) audio.toggleMuted();
    if (input.pressed('music')) audio.setMusicOn(!audio.musicOn);
    if (input.pressed('sfx')) audio.setSfxOn(!audio.sfxOn);
    if (input.pressed('crt')) toggleCrt(renderer);

    // The 4th argument is the ONLY place wall-clock entropy reaches state.js,
    // which otherwise never calls Date.now() or Math.random() — see that
    // file's ENTROPY BOUNDARY note. It is read every step but consumed on
    // exactly one: the frame the attract screen's mode select is dismissed,
    // seeding that run.
    updateGame(game, input, DT, Date.now());

    input.endFrame();
    acc -= DT;
  }

  // 4th argument: the simulation time this frame actually advanced. The effect
  // layer ages by that rather than by an assumed one-step-per-frame, so
  // particles and screen shake run at the same speed on a 60Hz and a 144Hz
  // display. Forced to 0 while paused: `steps` still counts the loop's
  // iterations even when updateGame made every one of them a no-op, so passing
  // the real steps*DT would keep the effect layer aging through a pause the
  // simulation is correctly frozen for.
  render(renderer, game, acc / DT, game.paused ? 0 : steps * DT);

  // Audio consumes this frame's events after render (render itself does not
  // read game.events) and before the single clear point below. Skipped while
  // paused so the drone's scheduler stops queueing notes and the bed rings
  // off; resuming cannot burst, because updateBed discards a stale nextTime
  // rather than walking it forward.
  if (!game.paused) audio.processEvents(game.events, game);
  game.events.length = 0;

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
