import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, mkInput, DT, scoredFor } from './helpers.js';
import { updatePlayerShots, updateEnemyShots, clearShots, reapEnemies, ENEMY_SHOT_HIT } from '../js/shots.js';
import { spawnEnemy, HIT_DEPTH, ENEMY_SHOT_SPEED } from '../js/enemies.js';
import { fire, SHOT_SPEED } from '../js/player.js';
import { POINTS } from '../js/score.js';
import { MAX_SPIKE, SPIKE_CHIP, spikeTip } from '../js/spikes.js';

test('a player shot crosses the tube and is retired at the far end', () => {
  const g = mkGame(1);
  fire(g);
  assert.equal(g.shots.length, 1);
  for (let i = 0; i < Math.round(1.2 / DT); i++) updatePlayerShots(g, DT);
  assert.equal(g.shots.length, 0);
});

test('a shot kills an enemy in its lane at any depth on the way', () => {
  for (const depth of [0, 0.15, 0.5, 0.9, 1]) {
    const g = mkGame(12);
    g.spikes.fill(0);
    const e = spawnEnemy(g, 'flipper', g.player.lane, { depth });
    fire(g);
    for (let i = 0; i < Math.round(1.2 / DT) && g.enemies.length; i++) {
      updatePlayerShots(g, DT);
    }
    assert.equal(g.enemies.length, 0, `enemy at depth ${depth} survived`);
  }
});

test('a shot ignores enemies in other lanes', () => {
  const g = mkGame(12);
  g.spikes.fill(0);
  spawnEnemy(g, 'flipper', (g.player.lane + 3) % g.well.lanes, { depth: 0.5 });
  fire(g);
  for (let i = 0; i < Math.round(1.2 / DT); i++) updatePlayerShots(g, DT);
  assert.equal(g.enemies.length, 1);
});

test('collision is swept, so a fast shot cannot tunnel through a thin target', () => {
  // Deliberately absurd shot speed: a point test at the new position would
  // step straight over a target sitting mid-tube.
  const g = mkGame(12);
  g.spikes.fill(0);
  spawnEnemy(g, 'flipper', g.player.lane, { depth: 0.5 });
  fire(g);
  g.shots[0].vd = 40;
  updatePlayerShots(g, DT);
  assert.equal(g.enemies.length, 0, 'shot tunnelled through the enemy');
});

test('one shot kills one enemy, not everything stacked in the lane', () => {
  const g = mkGame(12);
  g.spikes.fill(0);
  spawnEnemy(g, 'flipper', g.player.lane, { depth: 0.5 });
  spawnEnemy(g, 'flipper', g.player.lane, { depth: 0.5 });
  fire(g);
  for (let i = 0; i < Math.round(1.2 / DT); i++) updatePlayerShots(g, DT);
  assert.equal(g.enemies.length, 1);
});

test('a shot cancels an enemy shot in the same lane, and scores for it', () => {
  const g = mkGame(12);
  g.spikes.fill(0);
  g.enemyShots.push({ lane: g.player.lane, depth: 0.4, vd: ENEMY_SHOT_SPEED });
  fire(g);
  for (let i = 0; i < Math.round(0.6 / DT) && g.enemyShots.length; i++) {
    updatePlayerShots(g, DT);
  }
  assert.equal(g.enemyShots.length, 0);
  assert.equal(g.shots.length, 0, 'the clash consumes both');
  assert.equal(scoredFor(g, 'enemyShot'), POINTS.enemyShot);
});

test('an enemy shot kills the player only in the player lane', () => {
  const g = mkGame(12);
  g.enemyShots.push({ lane: g.player.lane, depth: 0.2, vd: ENEMY_SHOT_SPEED });
  for (let i = 0; i < Math.round(0.6 / DT) && g.player.alive; i++) {
    updateEnemyShots(g, DT);
  }
  assert.ok(!g.player.alive);
  assert.equal(g.player.deathCause, 'shot');

  const g2 = mkGame(12);
  g2.enemyShots.push({ lane: (g2.player.lane + 2) % g2.well.lanes, depth: 0.2, vd: ENEMY_SHOT_SPEED });
  for (let i = 0; i < Math.round(0.6 / DT); i++) updateEnemyShots(g2, DT);
  assert.ok(g2.player.alive);
  assert.equal(g2.enemyShots.length, 0, 'a missed shot is still retired');
});

test('an enemy shot cannot kill a player who has already warped away', () => {
  // During the warp the player is down the tube, not at the rim.
  const g = mkGame(12);
  g.player.depth = 0.8;
  g.enemyShots.push({ lane: g.player.lane, depth: 0.2, vd: ENEMY_SHOT_SPEED });
  for (let i = 0; i < Math.round(0.6 / DT); i++) updateEnemyShots(g, DT);
  assert.ok(g.player.alive);
});

test('a shot stops at a spike tip, chips it and scores', () => {
  const g = mkGame(8);
  g.spikes.fill(0);
  g.spikes[g.player.lane] = 0.5;
  const before = g.spikes[g.player.lane];
  fire(g);
  for (let i = 0; i < Math.round(1.2 / DT) && g.shots.length; i++) updatePlayerShots(g, DT);
  assert.equal(g.shots.length, 0);
  assert.ok(g.spikes[g.player.lane] < before);
  assert.ok(Math.abs(g.spikes[g.player.lane] - (before - SPIKE_CHIP)) < 1e-9);
  assert.equal(scoredFor(g, 'spike'), POINTS.spike);
});

test('an enemy in front of a spike is hit before the spike is', () => {
  const g = mkGame(8);
  g.spikes.fill(0);
  g.spikes[g.player.lane] = 0.5; // tip at depth 0.5
  spawnEnemy(g, 'flipper', g.player.lane, { depth: 0.3 });
  fire(g);
  for (let i = 0; i < Math.round(1.2 / DT) && g.shots.length; i++) updatePlayerShots(g, DT);
  assert.equal(g.enemies.length, 0);
  assert.equal(g.spikes[g.player.lane], 0.5, 'the spike should be untouched');
});

test('a spike can be chipped all the way away', () => {
  const g = mkGame(8);
  g.spikes.fill(0);
  g.spikes[g.player.lane] = MAX_SPIKE;
  for (let round = 0; round < 40 && g.spikes[g.player.lane] > 0; round++) {
    g.player.cooldown = 0;
    fire(g);
    for (let i = 0; i < Math.round(1.2 / DT); i++) updatePlayerShots(g, DT);
  }
  assert.equal(g.spikes[g.player.lane], 0);
});

test('shots are cleared wholesale on demand', () => {
  const g = mkGame(1);
  fire(g);
  g.enemyShots.push({ lane: 0, depth: 0.5, vd: 1 });
  clearShots(g);
  assert.equal(g.shots.length, 0);
  assert.equal(g.enemyShots.length, 0);
});

test('reapEnemies removes only the dead', () => {
  const g = mkGame(12);
  const a = spawnEnemy(g, 'flipper', 1, {});
  const b = spawnEnemy(g, 'flipper', 2, {});
  a.dead = true;
  reapEnemies(g);
  assert.deepEqual(g.enemies, [b]);
});

test('a shot travels the whole tube in under a second', () => {
  // The feel of the game depends on this: a slow shot turns a duel into a
  // guess about where the flipper will be.
  assert.ok(1 / SHOT_SPEED < 0.7);
  assert.ok(ENEMY_SHOT_SPEED < SHOT_SPEED, 'your shots must outrun theirs');
});
