import test from 'node:test';
import assert from 'node:assert/strict';
import {
  levelSpec, levelBonus, isBossLevel, SHAPE_ORDER, WELL_COLORS, BOSS_EVERY,
} from '../js/levels.js';
import { SHAPE_NAMES } from '../js/geometry.js';

test('the shape order names every well exactly once', () => {
  assert.equal(SHAPE_ORDER.length, SHAPE_NAMES.length);
  assert.deepEqual([...SHAPE_ORDER].sort(), [...SHAPE_NAMES].sort());
});

test('shape cycles on 16 and colour on 7, so the pairing runs 112 levels', () => {
  assert.equal(levelSpec(1).shape, levelSpec(17).shape);
  assert.equal(levelSpec(1).color, levelSpec(8).color);
  assert.notEqual(levelSpec(1).color, levelSpec(17).color);
  assert.equal(levelSpec(1).color, levelSpec(113).color);
  assert.equal(levelSpec(1).shape, levelSpec(113).shape);
  assert.equal(WELL_COLORS.length, 7);
});

test('every level builds a usable well', () => {
  for (let lv = 1; lv <= 60; lv++) {
    const s = levelSpec(lv);
    assert.ok(s.well.rim.length >= 12, `level ${lv} rim`);
    assert.ok(s.budget > 0 && s.maxAlive > 0, `level ${lv} budget`);
    assert.ok(s.approach > 0 && s.spawnInterval > 0, `level ${lv} rates`);
    assert.ok(s.mix.length > 0, `level ${lv} mix`);
  }
});

test('a fresh well object is handed out each call', () => {
  const a = levelSpec(1);
  const b = levelSpec(1);
  assert.notEqual(a.well, b.well, 'wells must not be shared');
  assert.deepEqual(a.well.rim, b.well.rim);
});

test('the roster unlocks one type at a time', () => {
  const types = lv => levelSpec(lv).mix.map(m => m.type);
  assert.deepEqual(types(1), ['flipper']);
  assert.deepEqual(types(2), ['flipper']);
  assert.ok(types(3).includes('tanker'));
  assert.ok(!types(3).includes('spiker'));
  assert.ok(types(4).includes('spiker'));
  assert.ok(!types(5).includes('fuseball'));
  assert.ok(types(6).includes('fuseball'));
  assert.ok(!types(8).includes('pulsar'));
  assert.ok(types(9).includes('pulsar'));
});

test('difficulty rises then flattens instead of running away', () => {
  // Non-boss levels only: a boss wave overrides budget and spawn interval
  // outright (it trickles escorts instead of running a wave), so comparing
  // one against a normal level measures the override, not the ramp.
  const a = levelSpec(1);
  const b = levelSpec(21);
  const c = levelSpec(399);
  for (const s of [a, b, c]) assert.ok(!s.boss);
  assert.ok(b.approach > a.approach);
  assert.ok(b.spawnInterval < a.spawnInterval);
  assert.ok(c.approach >= b.approach);
  // Clamped: level 400 must still be a game, not a wall of instant death.
  assert.ok(c.approach < 0.5, `approach ran away to ${c.approach}`);
  assert.ok(c.spawnInterval > 0.3, `spawn interval collapsed to ${c.spawnInterval}`);
  assert.ok(c.budget <= 40 && c.maxAlive <= 12);
});

test('the first two levels never shoot back', () => {
  assert.equal(levelSpec(1).fireRate, 0);
  assert.equal(levelSpec(2).fireRate, 0);
  assert.ok(levelSpec(3).fireRate > 0);
});

test('boss levels land every fifth wave and carry a thinner escort', () => {
  for (const lv of [5, 10, 15, 20]) {
    assert.ok(isBossLevel(lv), `level ${lv}`);
    assert.ok(levelSpec(lv).boss);
    assert.ok(levelSpec(lv).budget < levelSpec(lv + 1).budget, `level ${lv} budget`);
  }
  for (const lv of [1, 4, 6, 9, 11]) assert.ok(!isBossLevel(lv));
  assert.equal(BOSS_EVERY, 5);
  assert.ok(!isBossLevel(0));
});

test('level 0 and negatives clamp to level 1 rather than breaking', () => {
  assert.equal(levelSpec(0).level, 1);
  assert.equal(levelSpec(-9).level, 1);
  assert.equal(levelSpec(2.7).level, 2);
});

test('the level bonus grows with the level', () => {
  assert.ok(levelBonus(2) > levelBonus(1));
  assert.equal(levelBonus(1), 350);
});
