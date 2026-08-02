// shots.js — projectiles in both directions, and everything they collide
// with. Pure logic, Node-testable.
//
// Player shots run from the rim (depth 0) to the far end (depth 1). Enemy
// shots run the other way and kill you if they arrive in your lane.
//
// Collision is SWEPT, not sampled at the shot's new position: a shot moves
// ~0.032 depth units per step and hitboxes are 0.11 deep, so a point test
// would survive today and start tunnelling the moment anything gets faster.
// Swept from the start.

import { award, POINTS } from './score.js';
import { blockedBySpike, chipSpike, spikeTip } from './spikes.js';
import { damageEnemy, enemyLanes, isVulnerable, HIT_DEPTH } from './enemies.js';
import { hitBoss, bossOccupies } from './boss.js';
import { killPlayer } from './player.js';
import { timeScale } from './powerups.js';

/** Half-depth of an enemy shot's hitbox against the player. */
export const ENEMY_SHOT_HIT = 0.05;

function sweepHits(from, to, target, pad) {
  const lo = Math.min(from, to) - pad;
  const hi = Math.max(from, to) + pad;
  return target >= lo && target <= hi;
}

/**
 * Advance player shots and resolve what they hit. Precedence at a given depth
 * is boss, then enemies, then spikes — a shot that reaches a spike has
 * already passed everything in front of it.
 */
export function updatePlayerShots(game, dt) {
  for (let i = game.shots.length - 1; i >= 0; i--) {
    const s = game.shots[i];
    const from = s.depth;
    s.depth += s.vd * dt;
    const to = s.depth;

    if (game.boss && bossOccupies(game, s.lane, from, to)) {
      hitBoss(game, s.lane);
      game.shots.splice(i, 1);
      continue;
    }

    let consumed = false;

    // Enemy shots are targets too: a well-timed shot cancels one out.
    for (let j = game.enemyShots.length - 1; j >= 0; j--) {
      const es = game.enemyShots[j];
      if (es.lane !== s.lane) continue;
      if (!sweepHits(from, to, es.depth, ENEMY_SHOT_HIT)) continue;
      game.enemyShots.splice(j, 1);
      award(game, POINTS.enemyShot, 'enemyShot');
      game.fx.push({ kind: 'spark', u: s.lane + 0.5, depth: es.depth });
      game.events.push('shotClash');
      consumed = true;
      break;
    }
    if (consumed) {
      game.shots.splice(i, 1);
      continue;
    }

    for (const e of game.enemies) {
      if (!isVulnerable(e)) continue;
      if (!enemyLanes(game, e).includes(s.lane)) continue;
      if (!sweepHits(from, to, e.depth, HIT_DEPTH)) continue;
      damageEnemy(game, e, 'shot');
      consumed = true;
      break;
    }
    if (consumed) {
      game.shots.splice(i, 1);
      continue;
    }

    // Spikes stop shots at their tip. Chipping one is what clears the lane
    // for the warp at the end of the wave.
    if (blockedBySpike(game, s.lane, to)) {
      const tip = spikeTip(game.spikes[s.lane]);
      if (chipSpike(game, s.lane)) award(game, POINTS.spike, 'spike');
      s.depth = tip;
      game.shots.splice(i, 1);
      continue;
    }

    if (s.depth >= 1) game.shots.splice(i, 1);
  }
  reapEnemies(game);
}

/**
 * Advance enemy shots. They are subject to the `slow` power-up along with
 * everything else that came out of the tube — the pickup would feel like a
 * lie if the bullets kept their speed.
 */
export function updateEnemyShots(game, dt) {
  const step = dt * timeScale(game);
  const p = game.player;
  for (let i = game.enemyShots.length - 1; i >= 0; i--) {
    const s = game.enemyShots[i];
    const from = s.depth;
    s.depth -= s.vd * step;

    if (s.depth > 0) continue;
    game.enemyShots.splice(i, 1);
    if (p.alive && s.lane === p.lane && sweepHits(from, s.depth, p.depth, ENEMY_SHOT_HIT)) {
      killPlayer(game, 'shot');
    }
  }
}

/** Drop everything marked dead. Called once, after all collision passes. */
export function reapEnemies(game) {
  for (let i = game.enemies.length - 1; i >= 0; i--) {
    if (game.enemies[i].dead) game.enemies.splice(i, 1);
  }
}

export function clearShots(game) {
  game.shots.length = 0;
  game.enemyShots.length = 0;
}
