import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, DT, countEvents } from './helpers.js';
import {
  spawnCapsule, updateCapsules, applyPowerup, updatePowerup, timeScale,
  rollCapsuleType, clearCapsules, POWERUP_TYPES, TIMED_TYPES, POWERUP_TIME,
  CAPSULE_SPEED, CATCH_LANES, SLOW_FACTOR,
} from '../js/powerups.js';
import { mulberry32 } from '../js/rng.js';
import { ZAP_CHARGES } from '../js/player.js';

function rideToRim(g) {
  for (let i = 0; i < Math.round(1.2 / CAPSULE_SPEED / DT) + 4 && g.capsules.length; i++) {
    updateCapsules(g, DT);
  }
}

test('a capsule rides up the tube and is caught in the right lane', () => {
  const g = mkGame(6);
  g.player.lane = 4;
  g.player.lanePos = 4;
  spawnCapsule(g, 4, 1, 'rapid');
  assert.equal(g.capsules.length, 1);
  rideToRim(g);
  assert.equal(g.capsules.length, 0);
  assert.equal(g.powerup.type, 'rapid');
  assert.ok(countEvents(g, 'powerup') > 0);
});

test('a capsule is catchable one lane either side, and no further', () => {
  for (const off of [-1, 0, 1]) {
    const g = mkGame(6);
    g.player.lane = 5;
    g.player.lanePos = 5;
    spawnCapsule(g, 5 + off, 0.4, 'rapid');
    rideToRim(g);
    assert.ok(g.powerup, `offset ${off} should be catchable`);
  }
  const miss = mkGame(6);
  miss.player.lane = 5;
  miss.player.lanePos = 5;
  spawnCapsule(miss, 5 + CATCH_LANES + 1, 0.4, 'rapid');
  rideToRim(miss);
  assert.equal(miss.powerup, null);
  assert.ok(countEvents(miss, 'capsuleMissed') > 0);
});

test('catching wraps round a closed well', () => {
  const g = mkGame(6);
  assert.ok(g.well.closed);
  g.player.lane = 0;
  g.player.lanePos = 0;
  spawnCapsule(g, g.well.lanes - 1, 0.3, 'rapid');
  rideToRim(g);
  assert.ok(g.powerup, 'a capsule one lane away across the seam is still one lane away');
});

test('a missed capsule is gone, not bounced', () => {
  const g = mkGame(6);
  g.player.lane = 0;
  g.player.lanePos = 0;
  spawnCapsule(g, 8, 0.2, 'rapid');
  rideToRim(g);
  assert.equal(g.capsules.length, 0);
  assert.equal(g.powerup, null);
});

test('a dead player catches nothing', () => {
  const g = mkGame(6);
  g.player.alive = false;
  spawnCapsule(g, g.player.lane, 0.2, 'rapid');
  rideToRim(g);
  assert.equal(g.powerup, null);
});

test('zap is instant and refills the superzapper instead of being held', () => {
  const g = mkGame(6);
  g.zapCharges = 0;
  applyPowerup(g, 'zap');
  assert.equal(g.zapCharges, 1);
  assert.equal(g.powerup, null, 'zap is never held');
});

test('timed power-ups expire, and say so exactly once', () => {
  const g = mkGame(6);
  applyPowerup(g, 'rapid');
  assert.equal(g.powerup.remaining, POWERUP_TIME);
  for (let i = 0; i < Math.round((POWERUP_TIME + 1) / DT); i++) updatePowerup(g, DT);
  assert.equal(g.powerup, null);
  assert.equal(countEvents(g, 'powerupEnd'), 1);
});

test('the shield is a charge, not a clock', () => {
  const g = mkGame(6);
  applyPowerup(g, 'shield');
  for (let i = 0; i < Math.round(120 / DT); i++) updatePowerup(g, DT);
  assert.equal(g.powerup.type, 'shield', 'the shield must not tick away');
});

test('a second power-up replaces the first rather than stacking', () => {
  const g = mkGame(6);
  applyPowerup(g, 'rapid');
  applyPowerup(g, 'spread');
  assert.equal(g.powerup.type, 'spread');
});

test('slow scales time, and nothing else does', () => {
  const g = mkGame(6);
  assert.equal(timeScale(g), 1);
  applyPowerup(g, 'slow');
  assert.equal(timeScale(g), SLOW_FACTOR);
  assert.ok(SLOW_FACTOR > 0 && SLOW_FACTOR < 1);
  applyPowerup(g, 'rapid');
  assert.equal(timeScale(g), 1);
});

test('the drop table only ever yields known types, and covers all of them', () => {
  const rng = mulberry32(99);
  const seen = new Set();
  for (let i = 0; i < 4000; i++) {
    const t = rollCapsuleType(rng);
    assert.ok(POWERUP_TYPES.includes(t), `unknown type ${t}`);
    seen.add(t);
  }
  assert.equal(seen.size, POWERUP_TYPES.length, `never rolled ${
    POWERUP_TYPES.filter(t => !seen.has(t))}`);
});

test('the timed list and the full list agree with what player.js reads', () => {
  assert.ok(TIMED_TYPES.every(t => POWERUP_TYPES.includes(t)));
  assert.ok(!TIMED_TYPES.includes('zap'));
  assert.equal(ZAP_CHARGES, 2);
});

test('clearCapsules empties the tube', () => {
  const g = mkGame(6);
  spawnCapsule(g, 1, 0.5, 'rapid');
  clearCapsules(g);
  assert.equal(g.capsules.length, 0);
});
