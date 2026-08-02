// enemies.js — the roster and everything it does. Pure logic, Node-testable.
//
// Five arcade types, each with one idea:
//   flipper   climbs the tube and tumbles lane to lane to reach you
//   tanker    ignores you completely, then splits into two of something worse
//   spiker    never comes close, but leaves a spike that can kill you later
//   fuseball  rides the lane BOUNDARIES, and cannot be shot while crossing
//   pulsar    electrifies its whole lane on a beat you have to learn
//
// REACHABILITY IS THE INVARIANT. Every enemy must be killable from the
// player's gun on the path it actually flies — not merely killable by a shot
// hand-placed inside its hitbox. The sibling project shipped a boss that was
// mathematically unhittable because its tests only ever proved the second
// thing. tests/reachability.test.js here flies real shots at real enemies
// from real player positions, and it is the test that matters most.

import { laneDelta, laneOfU, wrapLane, wrapLanePos } from './geometry.js';
import { award, POINTS } from './score.js';
import { comboHit } from './combo.js';
import { growSpike, MAX_SPIKE } from './spikes.js';
import { rollCapsuleType, spawnCapsule, timeScale } from './powerups.js';
import { weightedPick, randInt } from './rng.js';

/** Seconds a lane-to-lane tumble takes. */
export const FLIP_TIME = 0.24;
/** Depth at which an enemy counts as "at the rim" and can grab you. */
export const RIM_DEPTH = 0.012;
/** Enemy shots crawl compared with yours — they have to be dodgeable. */
export const ENEMY_SHOT_SPEED = 0.82;

/** Per-type speed multipliers against the level's base approach rate. */
const SPEED = {
  flipper: 1,
  tanker: 0.78,
  spiker: 0.55,
  fuseball: 0.9,
  pulsar: 0.72,
};

/** Shallowest depth a spiker will climb to. It never reaches you. */
export const SPIKER_LIMIT = 0.18;
/** Trips out to the far end before a spiker becomes a tanker. */
export const SPIKER_PASSES = 3;
/** Pulsar beat: full cycle, and how much of the tail of it is lethal. */
export const PULSE_PERIOD = 1.7;
export const PULSE_HOT = 0.42;

export function createEnemy(game, type, lane, opts = {}) {
  const well = game.well;
  const e = {
    id: game.nextId++,
    type,
    lane: wrapLane(well, lane),
    // `u` is the truth for both drawing and collision — see geometry.js.
    // Lane-dwellers sit at lane+0.5; fuseballs sit on integer boundaries.
    u: 0,
    depth: opts.depth ?? 1,
    hp: 1,
    flip: null,
    flipTimer: 0,
    fireTimer: 0,
    atRim: false,
    // tanker
    cargo: opts.cargo ?? 'flipper',
    carriesCapsule: !!opts.carriesCapsule,
    // spiker
    dir: 1,
    limit: opts.limit ?? SPIKER_LIMIT,
    passes: 0,
    // fuseball
    transit: null,
    bob: 1,
    bobTimer: 0,
    // pulsar
    pulseT: opts.pulseT ?? 0,
    // Bookkeeping: a split child does not count against the wave budget again.
    spawned: !!opts.spawned,
  };
  e.u = type === 'fuseball' ? e.lane : e.lane + 0.5;
  e.flipTimer = flipDelay(game, e);
  e.fireTimer = fireDelay(game, e);
  return e;
}

function flipDelay(game, e) {
  const rate = e.atRim ? game.spec.rimFlipRate : game.spec.flipRate;
  if (rate <= 0) return Infinity;
  // Exponential-ish jitter so a wave of flippers does not tumble in lockstep.
  return (0.35 + game.waveRng() * 1.3) / rate;
}

function fireDelay(game, e) {
  const rate = game.spec.fireRate;
  if (rate <= 0) return Infinity;
  return (0.6 + game.waveRng() * 2.2) / rate;
}

export function spawnEnemy(game, type, lane, opts) {
  const e = createEnemy(game, type, lane, opts);
  game.enemies.push(e);
  game.events.push('spawn');
  return e;
}

// --- the spawn director -----------------------------------------------------

/**
 * Release the wave. `game.remaining` is the wave's budget; when it is spent
 * and the tube is empty the level is clear. Spawns are capped by
 * `spec.maxAlive` so a slow player is crowded, not buried.
 */
export function spawnDirector(game, dt) {
  if (game.remaining <= 0) return;
  game.spawnTimer -= dt;
  if (game.spawnTimer > 0) return;
  if (game.enemies.length >= game.spec.maxAlive) {
    // Try again shortly rather than banking up a burst that all arrives the
    // instant one enemy dies.
    game.spawnTimer = 0.25;
    return;
  }

  const pick = weightedPick(game.waveRng, game.spec.mix);
  if (!pick) return;
  const lane = pickSpawnLane(game, pick.type);
  const opts = {};
  if (pick.type === 'tanker') {
    opts.cargo = tankerCargo(game);
    opts.carriesCapsule = game.waveRng() < 0.28;
  }
  if (pick.type === 'pulsar') opts.pulseT = game.waveRng() * PULSE_PERIOD;
  if (pick.type === 'spiker') {
    opts.limit = SPIKER_LIMIT + game.waveRng() * 0.3;
  }
  spawnEnemy(game, pick.type, lane, opts);
  game.remaining -= 1;
  game.spawnTimer = game.spec.spawnInterval * (0.7 + game.waveRng() * 0.6);
}

/**
 * Prefer a lane that is not the one the player is standing in. Not out of
 * mercy: an enemy that materialises directly on top of you at depth 1 reads
 * as unfair even though you have six seconds to deal with it, and the arcade
 * spreads its spawns for the same reason.
 */
export function pickSpawnLane(game, type) {
  const n = game.well.lanes;
  let best = randInt(game.waveRng, n);
  for (let tries = 0; tries < 4; tries++) {
    const lane = randInt(game.waveRng, n);
    const away = Math.abs(laneDelta(game.well, lane, game.player.lane));
    // A spiker in a lane that already has a full-height spike is wasted.
    const spiked = type === 'spiker' && (game.spikes[lane] ?? 0) >= MAX_SPIKE - 0.01;
    if (away >= 2 && !spiked) return lane;
    if (!spiked) best = lane;
  }
  return best;
}

/** What a tanker is carrying. Nastier cargo unlocks with the roster. */
export function tankerCargo(game) {
  const lv = game.spec.level;
  const table = [{ type: 'flipper', weight: 100 }];
  if (lv >= 6) table.push({ type: 'fuseball', weight: 30 });
  if (lv >= 9) table.push({ type: 'pulsar', weight: 34 });
  return weightedPick(game.waveRng, table)?.type ?? 'flipper';
}

// --- per-frame update -------------------------------------------------------

export function updateEnemies(game, dt) {
  const scale = timeScale(game);
  const step = dt * scale;
  for (let i = game.enemies.length - 1; i >= 0; i--) {
    const e = game.enemies[i];
    switch (e.type) {
      case 'flipper': updateFlipper(game, e, step); break;
      case 'tanker': updateTanker(game, e, step); break;
      case 'spiker': updateSpiker(game, e, step); break;
      case 'fuseball': updateFuseball(game, e, step); break;
      case 'pulsar': updatePulsar(game, e, step); break;
      default: break;
    }
    if (e.dead) game.enemies.splice(i, 1);
  }
}

function approach(game, e) {
  return game.spec.approach * (SPEED[e.type] ?? 1);
}

/** Advance an in-progress tumble; start one when the timer comes up. */
function tickFlip(game, e, dt, toward) {
  if (e.flip) {
    e.flip.t += dt / FLIP_TIME;
    if (e.flip.t >= 1) {
      e.lane = wrapLane(game.well, e.flip.from + e.flip.dir);
      e.u = e.lane + 0.5;
      e.flip = null;
      e.flipTimer = flipDelay(game, e);
    } else {
      e.u = wrapLanePos(game.well, e.flip.from + 0.5 + e.flip.dir * e.flip.t);
    }
    return;
  }
  e.flipTimer -= dt;
  if (e.flipTimer > 0) return;

  let dir = 0;
  if (toward != null) {
    const d = laneDelta(game.well, e.lane, toward);
    dir = d === 0 ? 0 : Math.sign(d);
  }
  if (dir === 0) dir = game.waveRng() < 0.5 ? -1 : 1;

  // An open well has ends. Turn around rather than walking off one.
  if (!game.well.closed) {
    const next = e.lane + dir;
    if (next < 0 || next >= game.well.lanes) dir = -dir;
    const alt = e.lane + dir;
    if (alt < 0 || alt >= game.well.lanes) {
      e.flipTimer = flipDelay(game, e);
      return;
    }
  }
  e.flip = { from: e.lane, dir, t: 0 };
  game.events.push('flip');
}

function tickFire(game, e, dt) {
  if (game.spec.fireRate <= 0) return;
  // Point blank shots are unfair and near the far end they are pointless.
  if (e.depth < 0.12 || e.depth > 0.92) return;
  e.fireTimer -= dt;
  if (e.fireTimer > 0) return;
  e.fireTimer = fireDelay(game, e);
  game.enemyShots.push({ lane: laneOfU(game.well, e.u), depth: e.depth, vd: ENEMY_SHOT_SPEED });
  game.events.push('enemyFire');
}

function updateFlipper(game, e, dt) {
  if (!e.atRim) {
    e.depth -= approach(game, e) * dt;
    if (e.depth <= RIM_DEPTH) {
      e.depth = 0;
      e.atRim = true;
      e.flipTimer = flipDelay(game, e);
      game.events.push('reachRim');
    }
  }
  tickFlip(game, e, dt, game.player.lane);
  if (!e.atRim) tickFire(game, e, dt);
}

function updateTanker(game, e, dt) {
  // Tankers never flip and never shoot. They are a delivery mechanism, and
  // the threat is entirely in what happens when they arrive.
  e.depth -= approach(game, e) * dt;
  e.u = e.lane + 0.5;
  if (e.depth <= RIM_DEPTH) {
    e.depth = 0;
    splitTanker(game, e);
    e.dead = true;
  }
}

function updateSpiker(game, e, dt) {
  e.u = e.lane + 0.5;
  e.depth -= approach(game, e) * dt * e.dir;
  if (e.dir > 0 && e.depth <= e.limit) {
    e.depth = e.limit;
    e.dir = -1;
  } else if (e.dir < 0 && e.depth >= 1) {
    e.depth = 1;
    e.dir = 1;
    e.passes += 1;
    // Each pass out to the far end shortens the next climb, so a spiker left
    // alone tops out instead of sawing at full stroke forever.
    e.limit = Math.min(0.62, e.limit + 0.09);
    // ...and after three passes it graduates into a tanker, exactly as the
    // arcade's does. Leaving a spiker alone is supposed to cost you: without
    // this it is a stationary fifty points that only ever gets less dangerous.
    if (e.passes >= SPIKER_PASSES) {
      e.dead = true;
      spawnEnemy(game, 'tanker', e.lane, {
        depth: 1, spawned: true, cargo: tankerCargo(game),
      });
      game.events.push('split');
    }
  }
  // The spike reaches as far up the tube as the spiker has ever climbed.
  const want = Math.min(MAX_SPIKE, 1 - e.depth);
  const have = game.spikes[e.lane] ?? 0;
  if (want > have) growSpike(game, e.lane, want - have);
}

function updateFuseball(game, e, dt) {
  // Depth: a drunken walk toward the rim. It gets there, but never on a
  // schedule you can plan around.
  if (e.atRim) {
    e.depth = 0;
  } else {
    e.bobTimer = (e.bobTimer ?? 0) - dt;
    if (e.bobTimer <= 0) {
      e.bobTimer = 0.25 + game.waveRng() * 0.5;
      e.bob = game.waveRng() < 0.72 ? 1 : -0.6;
    }
    e.depth -= approach(game, e) * dt * e.bob;
    if (e.depth >= 1) e.depth = 1;
    if (e.depth <= RIM_DEPTH) {
      e.depth = 0;
      e.atRim = true;
      game.events.push('reachRim');
    }
  }

  // Sideways: fuseballs ride the boundaries between lanes, and while crossing
  // from one to the next they cannot be shot. That window is the whole reason
  // they are worth 250 points.
  if (e.transit) {
    e.transit.t += dt / (FLIP_TIME * 1.5);
    if (e.transit.t >= 1) {
      e.lane = wrapLane(game.well, e.transit.from + e.transit.dir);
      e.u = wrapLanePos(game.well, e.lane);
      e.transit = null;
      e.flipTimer = flipDelay(game, e);
    } else {
      e.u = wrapLanePos(game.well, e.transit.from + e.transit.dir * e.transit.t);
    }
    return;
  }
  e.u = wrapLanePos(game.well, e.lane);
  e.flipTimer -= dt;
  if (e.flipTimer > 0) return;

  const d = laneDelta(game.well, e.lane, game.player.lane);
  let dir = d === 0 ? (game.waveRng() < 0.5 ? -1 : 1) : Math.sign(d);
  if (!game.well.closed) {
    const n = game.well.lanes;
    if (e.lane + dir < 0 || e.lane + dir > n - 1) dir = -dir;
    if (e.lane + dir < 0 || e.lane + dir > n - 1) {
      e.flipTimer = flipDelay(game, e);
      return;
    }
  }
  e.transit = { from: e.lane, dir, t: 0 };
}

function updatePulsar(game, e, dt) {
  e.pulseT = (e.pulseT + dt) % PULSE_PERIOD;
  if (!e.atRim) {
    e.depth -= approach(game, e) * dt;
    if (e.depth <= RIM_DEPTH) {
      e.depth = 0;
      e.atRim = true;
      e.flipTimer = flipDelay(game, e);
      game.events.push('reachRim');
    }
  }
  // A pulsar will not tumble mid-pulse: the lane it is electrifying has to
  // stay put long enough for you to read it and get out.
  if (!isPulsing(e)) tickFlip(game, e, dt, game.player.lane);
  tickFire(game, e, dt);
}

/** True while a pulsar's lane is live. */
export function isPulsing(e) {
  return e.type === 'pulsar' && e.pulseT >= PULSE_PERIOD - PULSE_HOT;
}

/** 0..1 charge ramp, for the renderer and the audio cue. */
export function pulseCharge(e) {
  if (e.type !== 'pulsar') return 0;
  return Math.min(1, e.pulseT / PULSE_PERIOD);
}

// --- damage and death -------------------------------------------------------

/** Can this enemy be shot right now? */
export function isVulnerable(e) {
  if (e.dead) return false;
  // A fuseball crossing between boundaries is untouchable. This is the one
  // invulnerability window in the game and it is deliberate.
  if (e.type === 'fuseball' && e.transit) return false;
  return true;
}

/**
 * Which lane a shot has to be in to hit this enemy. A fuseball straddles the
 * boundary it rides, so it can be hit from either side — that is the trade
 * for the transit window above.
 */
export function enemyLanes(game, e) {
  const n = game.well.lanes;
  if (e.type === 'fuseball' && !e.transit) {
    // It rides boundary `b`, which separates lane b-1 from lane b.
    const b = Math.round(e.u);
    const out = [];
    for (const raw of [b - 1, b]) {
      const lane = game.well.closed ? ((raw % n) + n) % n : raw;
      if (lane >= 0 && lane < n && !out.includes(lane)) out.push(lane);
    }
    return out;
  }
  return [laneOfU(game.well, e.u)];
}

/** Half-height of an enemy's hitbox in depth units. */
export const HIT_DEPTH = 0.055;

/**
 * What an enemy is worth right now. Flat for everything except the fuseball,
 * which the arcade pays 250/500/750 for depending on how close to the rim you
 * take it. That tier is the whole risk/reward of the fuseball — it is the one
 * enemy you are rewarded for letting come to you — and flattening it to 250
 * threw the design away.
 */
export function pointsFor(e) {
  const base = POINTS[e.type] ?? 100;
  if (e.type !== 'fuseball') return base;
  if (e.depth < 0.3) return base * 3;
  if (e.depth < 0.6) return base * 2;
  return base;
}

/**
 * Apply one hit. Handles scoring, the combo link, splitting and capsule
 * drops. `source` is 'shot' | 'zap' | 'boss' and only affects presentation.
 *
 * @returns {boolean} true if this hit killed it.
 */
export function damageEnemy(game, e, source = 'shot') {
  if (e.dead) return false;
  e.hp -= 1;
  if (e.hp > 0) {
    game.fx.push({ kind: 'spark', u: e.u, depth: e.depth });
    return false;
  }
  e.dead = true;

  award(game, pointsFor(e), e.type);
  comboHit(game);
  game.fx.push({ kind: 'boom', u: e.u, depth: e.depth });
  game.events.push(source === 'zap' ? 'zapKill' : 'kill');

  if (e.type === 'tanker') splitTanker(game, e);
  else if (e.carriesCapsule) dropCapsule(game, e);
  return true;
}

function dropCapsule(game, e) {
  spawnCapsule(game, laneOfU(game.well, e.u), Math.max(0.12, e.depth), rollCapsuleType(game.waveRng));
}

/**
 * A tanker becomes two of its cargo, one to each side. Children are marked
 * `spawned` so they are not charged against the wave budget a second time —
 * that budget counts what the wave RELEASES, and a split is not a release.
 *
 * On an open well both children can end up on the same side; that is correct.
 * Splitting at the very end of a ribbon should not teleport one of them.
 */
export function splitTanker(game, e) {
  const n = game.well.lanes;
  const home = laneOfU(game.well, e.u);
  const depth = Math.max(0.02, e.depth);
  const offsets = game.well.closed ? [-1, 1] : pickOpenOffsets(home, n);
  for (const off of offsets) {
    const lane = game.well.closed ? wrapLane(game.well, home + off) : home + off;
    if (lane < 0 || lane >= n) continue;
    const child = spawnEnemy(game, e.cargo, lane, { depth, spawned: true });
    // Inherit the capsule so shooting a tanker early does not deny the drop.
    if (e.carriesCapsule && off === offsets[0]) child.carriesCapsule = true;
  }
  game.events.push('split');
}

function pickOpenOffsets(home, n) {
  if (home <= 0) return [0, 1];
  if (home >= n - 1) return [-1, 0];
  return [-1, 1];
}

// --- superzapper ------------------------------------------------------------

/**
 * The superzapper. The first charge of a wave clears everything in the tube;
 * every charge after that kills exactly one enemy — the nearest, since that
 * is the one about to kill you. Two charges per wave, and the arcade's rule
 * that the second one is nearly useless is preserved deliberately: it is what
 * stops the button from being the whole game.
 *
 * @returns {number} enemies destroyed.
 */
export function superzap(game) {
  if (game.zapCharges <= 0) return 0;
  game.zapCharges -= 1;
  game.zapFlash = 0.4;
  game.events.push('superzap');

  const live = game.enemies.filter(e => !e.dead);
  if (!live.length) return 0;

  if (!game.zapUsedThisWave) {
    game.zapUsedThisWave = true;
    let n = 0;
    for (const e of live) if (damageEnemy(game, e, 'zap')) n += 1;
    game.enemies = game.enemies.filter(e => !e.dead);
    return n;
  }

  // A RANDOM enemy, not the nearest. Picking the nearest would make the
  // second charge a reliable get-out-of-jail card; the arcade's is close to
  // useless, and that uselessness is what stops the button being the game.
  const victim = live[randInt(game.waveRng, live.length)];
  const killed = damageEnemy(game, victim, 'zap') ? 1 : 0;
  game.enemies = game.enemies.filter(e => !e.dead);
  return killed;
}

// --- contact ----------------------------------------------------------------

/**
 * Anything at the rim touching the player's lane, plus any pulsar currently
 * electrifying it from any depth.
 *
 * @returns {{cause:string, enemy:object, grab:boolean}|null}
 *   `grab` marks the arcade's flipper capture: a flipper that lands on you
 *   does not kill you outright, it seizes the claw and drags it down the tube
 *   first. Only flippers do it. A pulsar kills at range down its whole lane,
 *   which is not a grab, and a fuseball just detonates.
 */
export function contactWithPlayer(game) {
  const p = game.player;
  if (!p.alive) return null;
  for (const e of game.enemies) {
    if (e.dead) continue;
    if (isPulsing(e) && laneOfU(game.well, e.u) === p.lane) {
      return { cause: 'pulsar', enemy: e, grab: false };
    }
    if (e.depth > RIM_DEPTH * 3) continue;
    if (e.type === 'spiker' || e.type === 'tanker') continue;
    if (enemyLanes(game, e).includes(p.lane)) {
      return { cause: e.type, enemy: e, grab: e.type === 'flipper' };
    }
  }
  return null;
}

/** Is the tube empty of everything the wave still owes you? */
export function waveCleared(game) {
  return game.remaining <= 0 && game.enemies.length === 0 && !game.boss;
}
