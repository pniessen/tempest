// boss.js — the Hydra, the mod layer's stage boss. Pure logic.
//
// A ring of armoured segments that rotates around the tube at a fixed depth
// band, shooting down whichever lanes it currently covers. Shoot the segments
// off; when the last one goes, so does the Hydra.
//
// IT IS REACHABLE BY CONSTRUCTION, and that is the entire design. The ring
// spins continuously, so every lane is covered by a live segment within one
// rotation no matter where the player stands; the band sits between depth
// 0.4 and 0.8, which every player shot passes through on its way to the far
// end. There is no configuration of player position and boss state in which
// firing is pointless. The sibling project shipped a boss that failed all
// three of those conditions at once and was mathematically unkillable, and
// tests/reachability.test.js exists to keep that from happening twice.
//
// It also never reaches the rim, so it can never touch you: the Hydra kills
// only through its shots and its escorts, both of which you can dodge.

import { laneOfU, wrapLanePos, laneDelta } from './geometry.js';
import { award, POINTS } from './score.js';
import { comboHit } from './combo.js';
import { spawnEnemy, ENEMY_SHOT_SPEED } from './enemies.js';

export const SEGMENTS = 8;
/** Half-height of the ring's hitbox, in depth units. */
export const BOSS_HALF = 0.07;
export const DEPTH_NEAR = 0.42;
export const DEPTH_FAR = 0.8;
export const DEPTH_PERIOD = 5.4; // seconds for a full in-and-out cycle
export const SPIN_BASE = 1.15; // lanes per second
export const REVERSE_EVERY = 4.2;
export const ESCORT_CAP = 3;

export function createBoss(game, level) {
  const tier = Math.max(1, Math.floor(level / 5));
  const segHp = Math.min(4, 1 + Math.floor(tier / 2));
  const well = game.well;

  // A ring only makes sense on a closed well. On an open one — five of the
  // sixteen wells, and boss levels land on them regularly — the same segments
  // become a BAR one lane apart that slides across the ribbon and bounces off
  // both ends. Without this the ring's positions get clamped at the ribbon's
  // edge, three segments pile into the last lane, and a player standing
  // anywhere else can never hit them: the exact unwinnable-boss failure this
  // file's header is about.
  const spacing = well.closed ? well.lanes / SEGMENTS : 1;
  const span = (SEGMENTS - 1) * spacing;

  return {
    // `offset` is in lane units from the ring's base position, so the whole
    // formation moves by moving `u0`.
    segments: Array.from({ length: SEGMENTS }, (_, i) => ({
      offset: i * spacing,
      hp: segHp,
      maxHp: segHp,
      alive: true,
      flash: 0,
    })),
    u0: 0,
    span,
    /** Open wells only: the far end of the bar's travel. */
    maxU0: Math.max(0, well.lanes - 1 - span),
    spin: SPIN_BASE + tier * 0.18,
    spinDir: 1,
    reverseTimer: REVERSE_EVERY,
    depth: DEPTH_FAR,
    depthT: 0,
    fireTimer: 1.4,
    fireInterval: Math.max(0.5, 1.5 - tier * 0.16),
    escortTimer: 4,
    phase: 1,
    tier,
    dying: 0,
  };
}

export function bossAlive(game) {
  return !!game.boss && game.boss.segments.some(s => s.alive);
}

export function segmentsLeft(boss) {
  return boss.segments.filter(s => s.alive).length;
}

/**
 * Close ranks: re-space the surviving segments evenly and re-derive the
 * formation's span and travel. Called every time a segment dies.
 *
 * This is a reachability fix, not a flourish. On an OPEN well the bar slides
 * between 0 and `maxU0`, so an individual segment only ever visits the lanes
 * in [offset, offset + maxU0] — a window, not the whole ribbon. A full
 * formation covers every lane between them, but shoot out the middle and the
 * survivors are three segments whose windows share no lane with wherever the
 * player happens to be standing: the fight stalls with the boss alive and the
 * player's shots passing through empty tube forever.
 *
 * Re-packing live segments onto contiguous offsets 0..n-1 makes the span
 * shrink as the formation thins, and the travel grow to match. That restores
 * the invariant permanently: from ANY lane, at least one live segment is
 * reachable, at every stage of attrition. tests/boss.test.js checks exactly
 * that, exhaustively.
 */
export function respaceSegments(game) {
  const b = game.boss;
  const well = game.well;
  const live = b.segments.filter(s => s.alive);
  if (!live.length) return;
  const spacing = well.closed ? well.lanes / live.length : 1;
  live.forEach((s, i) => { s.offset = i * spacing; });
  b.span = (live.length - 1) * spacing;
  b.maxU0 = Math.max(0, well.lanes - 1 - b.span);
  if (!well.closed) b.u0 = Math.min(Math.max(0, b.u0), b.maxU0);
}

/**
 * Vertex-space position of a segment right now. Open wells are NOT wrapped
 * or clamped here — the bounce in updateBoss keeps `u0` inside the ribbon, so
 * every segment is already in range and clamping would only hide a bug.
 */
export function segmentU(game, seg) {
  const u = game.boss.u0 + seg.offset + 0.5;
  return game.well.closed ? wrapLanePos(game.well, u) : u;
}

export function segmentLane(game, seg) {
  return laneOfU(game.well, segmentU(game, seg));
}

export function updateBoss(game, dt) {
  const b = game.boss;
  if (!b) return;

  if (b.dying > 0) {
    b.dying -= dt;
    if (b.dying <= 0) finishBoss(game);
    return;
  }

  const speed = b.spin * (b.phase === 2 ? 1.5 : 1);
  if (game.well.closed) {
    // A closed ring already covers the whole well every time it advances one
    // lane, so it can afford to reverse on a random timer — that just stops a
    // player who has parked in one lane from learning the rhythm.
    b.reverseTimer -= dt;
    if (b.reverseTimer <= 0) {
      b.reverseTimer = REVERSE_EVERY * (0.7 + game.waveRng() * 0.7);
      b.spinDir = -b.spinDir;
    }
    b.u0 = wrapLanePos(game.well, b.u0 + b.spinDir * speed * dt);
  } else {
    // The open-well bar covers only its own span, so it reverses at the ENDS
    // and nowhere else. A random reversal here would let it hover mid-ribbon
    // and leave the outer lanes unvisited for as long as the dice liked —
    // which is to say, it would be a safe parking spot.
    b.u0 += b.spinDir * speed * dt;
    if (b.u0 <= 0) {
      b.u0 = 0;
      b.spinDir = 1;
    } else if (b.u0 >= b.maxU0) {
      b.u0 = b.maxU0;
      b.spinDir = -1;
    }
  }

  // Depth: a slow breath in and out. Never past DEPTH_NEAR, so it cannot
  // reach the rim and cannot touch the player.
  b.depthT = (b.depthT + dt) % DEPTH_PERIOD;
  const t = (1 - Math.cos((b.depthT / DEPTH_PERIOD) * Math.PI * 2)) / 2;
  b.depth = DEPTH_FAR + (DEPTH_NEAR - DEPTH_FAR) * t;

  for (const s of b.segments) if (s.flash > 0) s.flash = Math.max(0, s.flash - dt);

  // Phase 2 once the ring is half gone: faster spin, faster fire, escorts.
  if (b.phase === 1 && segmentsLeft(b) <= SEGMENTS / 2) {
    b.phase = 2;
    game.events.push('bossPhase');
    game.fx.push({ kind: 'bossPhase', u: b.u0, depth: b.depth });
  }

  b.fireTimer -= dt;
  if (b.fireTimer <= 0) {
    b.fireTimer = b.fireInterval * (b.phase === 2 ? 0.6 : 1) * (0.7 + game.waveRng() * 0.6);
    bossFire(game);
  }

  if (b.phase === 2) {
    b.escortTimer -= dt;
    if (b.escortTimer <= 0) {
      b.escortTimer = 3.4;
      if (game.enemies.length < ESCORT_CAP) {
        const lane = laneOfU(game.well, b.u0 + b.span / 2);
        spawnEnemy(game, 'flipper', lane, { depth: b.depth, spawned: true });
      }
    }
  }
}

/**
 * Fire from a live segment. Aims at the player's lane when a segment happens
 * to be near it, and otherwise fires from a random live segment — so standing
 * still is punished but the ring is not a homing turret.
 */
function bossFire(game) {
  const b = game.boss;
  const live = b.segments.filter(s => s.alive);
  if (!live.length) return;
  let pick = live[Math.floor(game.waveRng() * live.length) % live.length];
  for (const s of live) {
    if (Math.abs(laneDelta(game.well, segmentLane(game, s), game.player.lane)) <= 1) {
      pick = s;
      break;
    }
  }
  game.enemyShots.push({
    lane: segmentLane(game, pick),
    depth: Math.max(0.05, b.depth - BOSS_HALF),
    vd: ENEMY_SHOT_SPEED * 1.15,
  });
  game.events.push('bossFire');
}

/**
 * Does a shot sweeping `from`->`to` down `lane` cross a live segment?
 * Used by shots.js before it checks anything else — the ring is in front of
 * whatever is behind it.
 */
export function bossOccupies(game, lane, from, to) {
  const b = game.boss;
  if (!b || b.dying > 0) return false;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (hi < b.depth - BOSS_HALF || lo > b.depth + BOSS_HALF) return false;
  return b.segments.some(s => s.alive && segmentLane(game, s) === lane);
}

/** Apply one player shot. Returns true if it destroyed a segment. */
export function hitBoss(game, lane) {
  const b = game.boss;
  if (!b || b.dying > 0) return false;
  const seg = b.segments.find(s => s.alive && segmentLane(game, s) === lane);
  if (!seg) return false;

  seg.hp -= 1;
  seg.flash = 0.16;
  if (seg.hp > 0) {
    game.fx.push({ kind: 'spark', u: segmentU(game, seg), depth: b.depth });
    game.events.push('bossHit');
    return false;
  }

  seg.alive = false;
  respaceSegments(game);
  award(game, POINTS.bossSegment, 'bossSegment');
  comboHit(game);
  game.fx.push({ kind: 'boom', u: segmentU(game, seg), depth: b.depth });
  game.events.push('bossSegmentDown');

  if (!b.segments.some(s => s.alive)) {
    // Paid HERE, on the hit that kills the last segment — not when the death
    // animation finishes. `dying` is now purely a presentation beat.
    //
    // Deferring the payout to the end of the beat was an exploit: for those
    // 0.9s the phase is still 'playing' and the boss's shots and escorts are
    // still live, so dying in the window ran updateDying -> updateBoss ->
    // payout, and THEN startLevel rebuilt a full-health Hydra because the
    // level spec still said boss. Score and boss, repeatable, indefinitely.
    // `bossDefeated` is what stops the rebuild; see state.js's startLevel.
    game.bossDefeated = true;
    award(game, POINTS.boss * b.tier, 'boss');
    comboHit(game);
    b.dying = 0.9;
    game.freeze = Math.max(game.freeze, 0.18);
    game.events.push('bossDown');
    game.fx.push({ kind: 'bossDown', u: b.u0, depth: b.depth });
  }
  return true;
}

/** Clear the wreck once the death beat has run. Pays nothing; hitBoss did. */
function finishBoss(game) {
  game.boss = null;
  game.events.push('bossCleared');
}

export function clearBoss(game) {
  game.boss = null;
}
