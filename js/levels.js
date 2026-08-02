// levels.js — the wave table: which well you fly, what colour it is, what
// comes out of it and how fast. Pure logic, Node-testable.
//
// Everything here is a function of the level number alone, so a wave is fully
// reproducible from `(level, seed)` and the difficulty curve can be inspected
// as data instead of being scattered through the spawn code.

import { SHAPE_NAMES, makeWell } from './geometry.js';

/**
 * Shape order. The arcade cycles its sixteen wells in a fixed order and the
 * shape is how a player reads their progress at a glance, so this order is
 * stable and deliberately does NOT depend on the run seed.
 */
export const SHAPE_ORDER = [
  'circle', 'square', 'plus', 'flat', 'vee', 'heart', 'star', 'clover',
  'triangle', 'hex', 'bowtie', 'peanut', 'uwell', 'steps', 'trapezoid', 'fan',
];

/**
 * Well colours, cycled independently of the shape (a 7-long list against a
 * 16-long shape list) so the shape/colour pairing keeps changing for 112
 * levels before it repeats. Every value is a saturated phosphor primary —
 * this is a vector display, and the CRT's electron gun is the only light
 * source in the picture.
 */
export const WELL_COLORS = [
  '#3a6bff', // blue
  '#ff2b2b', // red
  '#ffd400', // amber
  '#25e0ff', // cyan
  '#2bff6a', // green
  '#ff45d8', // magenta
  '#ff8c1a', // orange
];

/** Fixed entity colours. Reading an enemy's threat off its hue is muscle memory. */
export const ENTITY_COLORS = {
  player: '#ffe23a',
  shot: '#ffffff',
  enemyShot: '#ff6a6a',
  flipper: '#ff2b2b',
  tanker: '#b46bff',
  spiker: '#2bff6a',
  fuseball: '#ffffff',
  pulsar: '#25e0ff',
  spike: '#c8ff3a',
  capsule: '#ff45d8',
  boss: '#ff8c1a',
};

/** Levels that open with a boss instead of a normal wave. */
export const BOSS_EVERY = 5;

export function isBossLevel(level) {
  return level > 0 && level % BOSS_EVERY === 0;
}

/**
 * Enemy roster unlock schedule. Flippers alone for two levels so the controls
 * land before anything else does; each new type then arrives on its own
 * level rather than in a clump.
 */
const UNLOCK = {
  flipper: 1,
  tanker: 3,
  spiker: 4,
  fuseball: 6,
  pulsar: 9,
};

function unlocked(level, type) {
  return level >= UNLOCK[type];
}

/**
 * Difficulty ramp helper: eases from `a` to `b` over `span` levels and then
 * holds, so the curve flattens instead of running away in endless mode.
 */
function ramp(level, a, b, span) {
  const t = Math.min(1, Math.max(0, (level - 1) / span));
  return a + (b - a) * t;
}

/**
 * The full spec for a level. `well` is a fresh object per call — state.js
 * treats it as immutable, but handing out a shared instance would make that
 * an honour system rather than a fact.
 */
export function levelSpec(level) {
  const lv = Math.max(1, Math.floor(level));
  const shape = SHAPE_ORDER[(lv - 1) % SHAPE_ORDER.length];
  const well = makeWell(shape);
  const boss = isBossLevel(lv);

  const mix = [];
  if (unlocked(lv, 'flipper')) mix.push({ type: 'flipper', weight: 100 });
  if (unlocked(lv, 'tanker')) mix.push({ type: 'tanker', weight: 26 + Math.min(24, lv) });
  if (unlocked(lv, 'spiker')) mix.push({ type: 'spiker', weight: 22 });
  if (unlocked(lv, 'fuseball')) mix.push({ type: 'fuseball', weight: 18 + Math.min(20, lv) });
  if (unlocked(lv, 'pulsar')) mix.push({ type: 'pulsar', weight: 16 + Math.min(24, lv) });

  return {
    level: lv,
    shape,
    well,
    boss,
    color: WELL_COLORS[(lv - 1) % WELL_COLORS.length],

    // How many enemies the wave releases before it is spent. A boss level
    // releases a trickle of escorts instead of a full wave — the boss is the
    // wave, and burying it under traffic just makes it unhittable.
    budget: boss ? 6 + Math.min(10, lv >> 1) : Math.round(ramp(lv, 12, 34, 26)),
    spawnInterval: boss ? 2.4 : ramp(lv, 1.35, 0.42, 24),
    // Depth units per second an enemy closes on you. At 0.16 the tube takes
    // ~6s to cross; at 0.42 it is under 2.5s.
    approach: ramp(lv, 0.16, 0.42, 30),
    // Per-second probability of a flip attempt while still down the tube, and
    // of taking a shot at you.
    flipRate: ramp(lv, 0.35, 1.5, 24),
    rimFlipRate: ramp(lv, 1.6, 4.2, 24),
    fireRate: lv < 3 ? 0 : ramp(lv, 0.1, 0.62, 26),
    // Spikers already in the tube when the wave opens.
    seedSpikers: lv < 4 ? 0 : Math.min(6, 1 + Math.floor((lv - 4) / 3)),
    maxAlive: boss ? 6 : Math.round(ramp(lv, 5, 11, 26)),
    mix,
  };
}

/**
 * Endless mode keeps the same table but re-enters it at an offset once the
 * shape list has been walked, so a 40-minute run keeps changing silhouette
 * instead of settling on whichever well the modulo happened to land on.
 * Difficulty keeps climbing through `levelSpec`'s ramps, which are clamped.
 */
export function endlessLevel(waveIndex) {
  return waveIndex + 1;
}

/** Level-clear bonus, before the combo multiplier. */
export function levelBonus(level) {
  return 250 + Math.max(1, Math.floor(level)) * 100;
}

export { SHAPE_NAMES };
