// state.js — the simulation. Owns the game object, the phase machine, and the
// per-step update order. Pure logic: no DOM/canvas/audio imports, so the whole
// game is drivable from `node --test`.
//
// ENTROPY BOUNDARY. This module never calls Date.now() or Math.random(). All
// randomness comes from seeded generators (`game.runRng`, `game.waveRng`);
// the only entropy that ever crosses in is the `seed` argument main.js passes
// to updateGame, and it is consumed on exactly one frame — the one where the
// attract screen's mode select is dismissed. That is what makes a run
// reproducible and this file brute-force testable.
//
// PHASES
//   attract   title, mode select, high score table
//   levelIn   the well flies in; nothing can hurt you yet
//   playing   the wave
//   dying     you are exploding
//   warp      wave cleared: ride the tube down, dodging your own leftover spikes
//   enterScore  initials
//   gameOver  the tally, then back to attract
//
// game.events is the AUDIO channel: strings, cleared once per rendered frame
// by main.js. game.fx is the VISUAL channel: {kind, u, depth} records consumed
// and cleared by the renderer. They are never merged and never cleared
// anywhere else.

import { makeWell, VIEW_W, VIEW_H, HUD_H, wrapLane } from './geometry.js';
import { levelSpec, levelBonus, isBossLevel } from './levels.js';
import { mulberry32 } from './rng.js';
import {
  createPlayer, placePlayer, movePlayer, updatePlayer, killPlayer, explodePlayer, ZAP_CHARGES,
} from './player.js';
import { createCombo, updateCombo, resetCombo } from './combo.js';
import { createSpikes, clearSpikes, spikeTip, spikesRemaining, SPIKE_MIN } from './spikes.js';
import {
  spawnDirector, updateEnemies, contactWithPlayer, waveCleared, superzap, spawnEnemy,
} from './enemies.js';
import { updatePlayerShots, updateEnemyShots, clearShots } from './shots.js';
import { createBoss, updateBoss, clearBoss } from './boss.js';
import { updateCapsules, updatePowerup, clearCapsules } from './powerups.js';
import { award, isHighScore, loadScores, recordScore, INITIALS_LEN } from './score.js';

export { VIEW_W, VIEW_H, HUD_H, INITIALS_LEN };

export const DT = 1 / 60;
export const START_LIVES = 3;

/**
 * The between-wave transition, in two beats that are one continuous camera
 * move: WARP flies you down and OUT through the far end of the well you just
 * cleared, LEVEL_IN brings the next one rushing up to meet you.
 *
 * The durations and both curves are the arcade's, read off the 1981 source.
 * The TOTAL was already about right at 3.85s — the arcade runs 3.55s to 4.06s
 * depending on level. What was wrong was the split and the shape: 70% of the
 * budget went on the slow half, and the arrival DECELERATED into place. The
 * arcade spends ~42% on an accelerating drop where the whole screen is moving,
 * and ~58% on an arrival that is nearly motionless for three quarters of its
 * length and then slams.
 */
export const WARP_TIME = 1.72; // level 1; see warpTime()
export const WARP_TIME_MIN = 1.21; // level 13 and up
export const LEVEL_IN_TIME = 2.3;
export const DYING_TIME = 1.5;

/**
 * The drop shortens as the levels climb — 47 frames at level 1 down to 33 from
 * level 13 on, in the original's terms.
 */
export function warpTime(level) {
  const lv = Math.max(1, Math.floor(level));
  return Math.max(WARP_TIME_MIN, WARP_TIME - (lv - 1) * ((WARP_TIME - WARP_TIME_MIN) / 12));
}

/**
 * The drop's depth curve: uniformly accelerated, not linear and not eased.
 * The arcade gives the claw a small initial velocity and a constant
 * acceleration, which normalises to d = 0.35t + 0.65t^2 — it ends between four
 * and six times faster than it starts. The perspective divide then compounds
 * that into the actual rush; see geometry.js's warpScale.
 */
export function warpDepth(t) {
  const u = Math.min(1, Math.max(0, t));
  return Math.min(1, 0.35 * u + 0.65 * u * u);
}

/**
 * How far behind the new well the camera is thrown at punch-through, in
 * tube-lengths, and where the fly-in flies it back from — at CONSTANT
 * velocity. Constant velocity through a 1/z divide is what produces the
 * arcade's arrival: 90% of the growth happens in the last quarter of a second.
 * Any easing curve applied to the SCALE instead destroys it.
 */
export const CAM_BACK = 6.75;
export const GAME_OVER_TIME = 3.4;

/**
 * Start levels, the arcade's skill-select in mod clothing. Picking a harder
 * start pays a flat bonus, exactly as the original does — you are buying
 * difficulty, not skipping content.
 */
/**
 * None of these may be a boss wave. VETERAN started on 5, which IS one, so
 * picking the middle difficulty made the Hydra your first screen with no
 * warm-up on the controls — on `vee`, an open ribbon, the shape the boss's
 * formation handles least gracefully. tests/state.test.js pins it.
 */
export const MODES = [
  { key: 'rookie', label: 'ROOKIE', level: 1, bonus: 0 },
  { key: 'veteran', label: 'VETERAN', level: 6, bonus: 2500 },
  { key: 'expert', label: 'EXPERT', level: 11, bonus: 7000 },
];

export function modeByKey(key) {
  return MODES.find(m => m.key === key) ?? MODES[0];
}

export function createGame(modeKey = 'rookie', seed = 1) {
  const mode = modeByKey(modeKey);
  const spec = levelSpec(mode.level);
  const game = {
    mode: mode.key,
    modeIndex: MODES.indexOf(mode),
    phase: 'attract',
    phaseTimer: 0,
    paused: false,
    /** Hit-stop, in seconds. Everything except the timer freezes while > 0. */
    freeze: 0,

    level: mode.level,
    spec,
    well: spec.well,

    player: createPlayer(),
    enemies: [],
    shots: [],
    enemyShots: [],
    capsules: [],
    spikes: createSpikes(spec.well.lanes),
    boss: null,
    powerup: null,

    score: 0,
    lives: START_LIVES,
    livesGranted: 0,
    combo: createCombo(),

    zapCharges: ZAP_CHARGES,
    zapUsedThisWave: false,
    zapFlash: 0,
    bossDefeated: false,

    remaining: 0,
    spawnTimer: 0,
    nextId: 1,

    /**
     * Camera position in tube-lengths: 0 during play, 0 -> 1 through the warp
     * drop, then -CAM_BACK -> 0 through the level-in. Plain state, read by
     * render.js — the renderer owns the projection, the simulation owns where
     * the eye is.
     */
    cam: 0,
    warpTime: WARP_TIME,

    events: [],
    fx: [],
    scoreEvents: [],

    runRng: mulberry32(seed),
    waveRng: mulberry32(seed),
    seed,

    // Initials entry
    initials: ['A', 'A', 'A'],
    initialIndex: 0,
    initialsCooldown: 0,
    highScores: loadScores(),

    // Presentation-only readouts the renderer reads and the sim writes.
    levelFlash: 0,
    stats: { waves: 0 },
  };
  return game;
}

// --- phase plumbing ---------------------------------------------------------

/**
 * The one place `phase` changes. Zeroes `phaseTimer` and `freeze`: hit-stop
 * that must survive a transition has to be applied AFTER the setPhase call,
 * not before it. That ordering trap cost the sibling project a shipped bug.
 */
export function setPhase(game, phase, timer = 0) {
  game.phase = phase;
  game.phaseTimer = timer;
  game.freeze = 0;
}

/**
 * Begin a wave. `fresh` distinguishes a new level from a retry after death:
 * a retry keeps the spikes. They are the standing consequence of every spiker
 * you failed to kill, and wiping them on death would make dying a way to tidy
 * up the well.
 */
export function startLevel(game, level, fresh = true) {
  game.level = level;
  game.spec = levelSpec(level);
  game.well = game.spec.well;

  // A boss you already killed stays killed, even though the death that sent
  // you back here restarted the wave. Reset only on a genuinely new wave.
  if (fresh) game.bossDefeated = false;

  if (fresh || game.spikes.length !== game.well.lanes) {
    game.spikes = createSpikes(game.well.lanes);
  }

  game.enemies.length = 0;
  clearShots(game);
  clearCapsules(game);
  clearBoss(game);
  game.powerup = null;

  // Nothing left to release on a wave whose boss is already down — you did
  // the job, the death after it cost you a life and nothing more.
  game.remaining = game.bossDefeated ? 0 : game.spec.budget;
  game.spawnTimer = game.spec.spawnInterval * 0.6;
  game.zapCharges = ZAP_CHARGES;
  game.zapUsedThisWave = false;
  game.zapFlash = 0;
  resetCombo(game);

  // Wave RNG is reseeded per level from the run RNG: two runs from the same
  // seed play identically, but level 7 does not replay level 3's dice.
  game.waveRng = mulberry32(Math.floor(game.runRng() * 0xffffffff));

  placePlayer(game, Math.floor(game.well.lanes / 2));
  seedSpikers(game);
  if (game.spec.boss && !game.bossDefeated) game.boss = createBoss(game, level);

  game.levelFlash = 1;
  game.cam = -CAM_BACK;
  setPhase(game, 'levelIn', LEVEL_IN_TIME);
  game.events.push('levelStart');
}

/** Spikers already at work when the wave opens. */
function seedSpikers(game) {
  for (let i = 0; i < game.spec.seedSpikers; i++) {
    const lane = wrapLane(game.well, Math.floor(game.waveRng() * game.well.lanes));
    spawnEnemy(game, 'spiker', lane, { spawned: true, limit: 0.3 + game.waveRng() * 0.3 });
  }
}

export function startRun(game, modeKey, seed) {
  const mode = modeByKey(modeKey);
  game.mode = mode.key;
  game.modeIndex = MODES.indexOf(mode);
  game.score = 0;
  game.lives = START_LIVES;
  game.livesGranted = 0;
  game.stats = { waves: 0, kills: 0 };
  game.combo = createCombo();
  game.scoreEvents.length = 0;
  game.seed = seed;
  game.runRng = mulberry32(seed);
  game.nextId = 1;
  game.player = createPlayer();
  if (mode.bonus) award(game, mode.bonus, 'startBonus');
  startLevel(game, mode.level, true);
}

export function togglePause(game) {
  if (game.phase === 'attract' || game.phase === 'gameOver') return false;
  game.paused = !game.paused;
  game.events.push(game.paused ? 'pause' : 'unpause');
  return game.paused;
}

export function restartRun(game, seed) {
  if (game.phase === 'attract') return false;
  startRun(game, game.mode, seed >>> 0 || 1);
  return true;
}

// --- the update -------------------------------------------------------------

/**
 * One fixed simulation step.
 *
 * @param {object} game
 * @param {{state:object, pressed:(n:string)=>boolean}} input
 * @param {number} dt   always DT; passed in so tests can step irregularly
 * @param {number} seed entropy from the caller. Read only on the frame the
 *   attract screen is dismissed — see the ENTROPY BOUNDARY note at the top.
 */
export function updateGame(game, input, dt, seed = 1) {
  if (game.paused) return;

  // Hit-stop. The timer still runs; nothing else does.
  if (game.freeze > 0) {
    game.freeze = Math.max(0, game.freeze - dt);
    return;
  }

  if (game.zapFlash > 0) game.zapFlash = Math.max(0, game.zapFlash - dt);
  if (game.levelFlash > 0) game.levelFlash = Math.max(0, game.levelFlash - dt * 1.4);
  game.phaseTimer = Math.max(0, game.phaseTimer - dt);

  switch (game.phase) {
    case 'attract': updateAttract(game, input, seed); break;
    case 'levelIn': updateLevelIn(game, input, dt); break;
    case 'playing': updatePlaying(game, input, dt); break;
    case 'dying': updateDying(game, dt); break;
    case 'warp': updateWarp(game, input, dt); break;
    case 'enterScore': updateEnterScore(game, input, dt); break;
    case 'gameOver': updateGameOver(game); break;
    default: setPhase(game, 'attract'); break;
  }
}

function updateAttract(game, input, seed) {
  if (input.pressed('left')) {
    game.modeIndex = (game.modeIndex + MODES.length - 1) % MODES.length;
    game.events.push('menu');
  }
  if (input.pressed('right')) {
    game.modeIndex = (game.modeIndex + 1) % MODES.length;
    game.events.push('menu');
  }
  if (input.pressed('fire') || input.pressed('start')) {
    game.highScores = loadScores();
    startRun(game, MODES[game.modeIndex].key, (seed >>> 0) || 1);
  }
}

/**
 * The well flies in. The player can already move — lining up before the first
 * spawn is a real decision and taking it away would just be a loading screen.
 */
function updateLevelIn(game, input, dt) {
  movePlayer(game, input, dt);
  // Linear in CAMERA POSITION. The reciprocal projection turns that into the
  // arrival: barely moving for most of it, then slamming home. Easing the
  // scale directly — which is what this used to do — cannot produce it.
  game.cam = -CAM_BACK * (1 - levelInProgress(game));
  if (game.phaseTimer <= 0) {
    game.cam = 0;
    setPhase(game, 'playing');
  }
}

function updatePlaying(game, input, dt) {
  updatePlayer(game, input, dt);
  if (input.pressed('zap')) superzap(game);

  spawnDirector(game, dt);
  updateEnemies(game, dt);
  if (game.boss) updateBoss(game, dt);
  updatePlayerShots(game, dt);
  updateEnemyShots(game, dt);
  updateCapsules(game, dt);
  updatePowerup(game, dt);

  // Contact is checked AFTER everything has moved, so a flipper that arrives
  // in your lane and a shot you fired at it on the same step resolve in the
  // order they actually happened: the shot moved first.
  if (game.player.alive) {
    const hit = contactWithPlayer(game);
    if (hit && killPlayer(game, hit.cause, { captor: hit.grab ? hit.enemy : null })) {
      beginDying(game);
    }
  }

  if (!game.player.alive && game.phase === 'playing') beginDying(game);

  // Combo last: a kill this step is scored at the multiplier it arrived at,
  // and the window it opens applies from the next step onward.
  updateCombo(game, dt);

  if (game.player.alive && waveCleared(game)) beginWarp(game);
}

function beginDying(game) {
  game.cam = 0;
  resetCombo(game);
  clearShots(game);
  clearCapsules(game);
  game.powerup = null;
  // Decremented HERE rather than when the dying phase ends, so the life
  // counter reacts on the frame you die instead of a second and a half later
  // — for most of which the old code left the HUD claiming you were fine.
  game.lives -= 1;
  setPhase(game, 'dying', DYING_TIME);
  // Applied after setPhase, which zeroes it. See setPhase's docstring.
  game.freeze = 0.14;
}

/** How far through the dying phase we are, 0..1. */
function dyingProgress(game) {
  return 1 - game.phaseTimer / DYING_TIME;
}

/** Fraction of the dying phase the capture drag occupies. */
const DRAG_PORTION = 0.68;

function updateDying(game, dt) {
  // The tube keeps moving while you burn — the wave does not politely wait.
  updateEnemies(game, dt);
  if (game.boss) updateBoss(game, dt);
  updateEnemyShots(game, dt);
  updateCapture(game);

  if (game.phaseTimer > 0) return;

  if (game.lives > 0) {
    // Retry the same wave. `fresh: false` keeps the spikes.
    startLevel(game, game.level, false);
    return;
  }
  endRun(game);
}

/**
 * The flipper capture: the claw is dragged the length of the tube and blows
 * up at the bottom. The captor rides down with it, which is why it is pinned
 * to the player here — updateEnemies has already run this step and would
 * otherwise have carried on flipping it along the rim without you.
 */
function updateCapture(game) {
  const p = game.player;
  if (p.alive || p.captor === null) return;

  const t = Math.min(1, dyingProgress(game) / DRAG_PORTION);
  p.depth = 0.92 * t;

  const captor = game.enemies.find(e => e.id === p.captor && !e.dead);
  if (captor) {
    captor.lane = p.lane;
    captor.u = p.lane + 0.5;
    captor.depth = p.depth;
  } else {
    // Something killed the captor mid-drag (a superzapper, a boss escort
    // collision). Let go and detonate rather than dragging an invisible ghost.
    p.captor = null;
    explodePlayer(game);
    return;
  }
  if (t >= 1) explodePlayer(game);
}

function endRun(game) {
  game.events.push('gameOver');
  if (isHighScore(game.score, game.highScores)) {
    game.initials = ['A', 'A', 'A'];
    game.initialIndex = 0;
    game.initialsCooldown = 0.25;
    setPhase(game, 'enterScore');
  } else {
    setPhase(game, 'gameOver', GAME_OVER_TIME);
  }
}

/**
 * The victory lap, and the one time your own leftover spikes can kill you.
 * You ride the tube from the rim to the far end and can still steer, so a
 * well full of spikes is a lane-picking puzzle rather than a coin flip.
 */
function beginWarp(game) {
  clearShots(game);
  game.player.depth = 0;
  game.cam = 0;
  game.warpTime = warpTime(game.level);
  setPhase(game, 'warp', game.warpTime);
  game.events.push('warpStart');
}

function updateWarp(game, input, dt) {
  const p = game.player;
  // updatePlaying has the same belt-and-braces line; this one did not, so a
  // death from any source other than this phase's own spike check let the warp
  // run to completion — level bonus paid, level advanced, player quietly
  // revived, no life lost.
  if (!p.alive) {
    beginDying(game);
    return;
  }
  movePlayer(game, input, dt);
  updateCapsules(game, dt);
  updatePowerup(game, dt);

  // Driven off the phase clock rather than integrated, so the curve is exact
  // and the arrival lands on the same frame the timer does. `player.depth` is
  // the CAMERA's depth as well as the claw's — render.js flies the picture to
  // it, and the claw rides along at the rim.
  // The camera is WELDED to the claw for the whole drop, which is why the claw
  // holds its size and screen position while the tube streams past it. Driven
  // off the phase clock rather than integrated, so the curve is exact.
  p.depth = warpDepth(warpProgress(game));
  game.cam = p.depth;

  const h = game.spikes[p.lane] ?? 0;
  if (h >= SPIKE_MIN && p.depth >= spikeTip(h)) {
    if (killPlayer(game, 'spike')) {
      beginDying(game);
      return;
    }
    // A shield got you through. Flatten the spike so you are not killed
    // again on the very next step by the same one.
    game.spikes[p.lane] = 0;
  }

  if (game.phaseTimer <= 0) {
    // Punch-through. One frame: the camera is thrown clear behind the next
    // well and the sound hard-cuts. Counted on ARRIVAL, not on departure — a
    // warp that ends on a spike is not a wave cleared, and counting it at the
    // start also counted it twice when the retry succeeded.
    p.depth = 1;
    game.stats.waves += 1;
    game.events.push('warpBreak');
    const cleared = game.well.lanes - spikesRemaining(game);
    award(game, levelBonus(game.level), 'levelBonus');
    if (cleared > 0) award(game, cleared * 25, 'spikeBonus');
    startLevel(game, game.level + 1, true);
  }
}

/** Initials entry: up/down cycle a letter, left/right pick the slot. */
function updateEnterScore(game, input, dt) {
  if (game.initialsCooldown > 0) {
    game.initialsCooldown = Math.max(0, game.initialsCooldown - dt);
    return;
  }
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ .';
  const cycle = step => {
    const cur = letters.indexOf(game.initials[game.initialIndex]);
    const next = (cur + step + letters.length) % letters.length;
    game.initials[game.initialIndex] = letters[next];
    game.events.push('menu');
  };
  // ZAP doubles as "next letter" so the screen is finishable on touch, where
  // there is no up/down at all — a phone player could otherwise only ever
  // submit AAA.
  if (input.pressed('up') || input.pressed('zap')) cycle(1);
  if (input.pressed('down')) cycle(-1);
  if (input.pressed('left') && game.initialIndex > 0) {
    game.initialIndex -= 1;
    game.events.push('menu');
  }
  if (input.pressed('right') && game.initialIndex < INITIALS_LEN - 1) {
    game.initialIndex += 1;
    game.events.push('menu');
  }
  if (input.pressed('fire') || input.pressed('start')) {
    game.highScores = recordScore(
      game.initials.join(''), game.score, game.level, game.highScores,
    );
    game.events.push('scoreSaved');
    setPhase(game, 'gameOver', GAME_OVER_TIME);
  }
}

function updateGameOver(game) {
  if (game.phaseTimer > 0) return;
  game.highScores = loadScores();
  setPhase(game, 'attract');
  game.events.push('attract');
}

// --- readouts for the renderer ---------------------------------------------

/** 0..1 through the level-in flourish. 1 = fully arrived. */
export function levelInProgress(game) {
  if (game.phase !== 'levelIn') return 1;
  return 1 - game.phaseTimer / LEVEL_IN_TIME;
}

/** 0..1 through the warp drop. */
export function warpProgress(game) {
  if (game.phase !== 'warp') return 0;
  return Math.min(1, Math.max(0, 1 - game.phaseTimer / game.warpTime));
}

/**
 * The camera position the renderer should project through. Read from the phase
 * rather than trusting `game.cam` directly, so a stale value from an
 * interrupted transition can never leak into a phase that has no camera move.
 */
export function cameraDepth(game) {
  return game.phase === 'warp' || game.phase === 'levelIn' ? game.cam : 0;
}

export function isPlayable(game) {
  return game.phase === 'playing' || game.phase === 'levelIn' || game.phase === 'warp';
}

export { isBossLevel, spikeTip };
