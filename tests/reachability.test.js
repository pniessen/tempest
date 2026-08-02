// The test that matters most.
//
// Every enemy, the boss included, must be killable from the player's gun
// along the path it actually flies — driven through the real input surface,
// not by hand-placing a shot inside a hitbox. A unit test that asserts
// "damageEnemy kills it" proves nothing about whether a shot can ever get
// there. The sibling project shipped a boss that was mathematically
// unhittable and had a full green suite saying otherwise.
//
// So: an autopilot walks to the target's lane and holds fire, and we assert
// the thing dies. If a future change breaks geometry, shot speed, hitbox
// depth, flip pathing or the boss's sweep, this is what notices.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, mkInput, chaseInput, step, DT } from './helpers.js';
import { spawnEnemy, enemyLanes, isVulnerable } from '../js/enemies.js';
import { createBoss, bossAlive, segmentLane } from '../js/boss.js';
import { SHAPE_ORDER } from '../js/levels.js';
import { updateGame, setPhase } from '../js/state.js';

const TYPES = ['flipper', 'tanker', 'spiker', 'fuseball', 'pulsar'];

/**
 * Chase and shoot until the tube is empty or `seconds` run out.
 * @returns {number} seconds elapsed, or Infinity if it never died.
 */
function huntEnemy(game, seconds = 14) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    const e = game.enemies[0];
    if (!e) return i * DT;
    // Aim at whichever lane the target currently answers to. For a fuseball
    // that is one of the two lanes its boundary borders.
    const lanes = enemyLanes(game, e);
    const target = lanes[0];
    updateGame(game, chaseInput(game, target), DT, 1);
    if (!game.player.alive) return Infinity;
  }
  return game.enemies.length === 0 ? steps * DT : Infinity;
}

for (const type of TYPES) {
  test(`a ${type} can be hunted down and killed on a closed well`, () => {
    // Level 12: the full roster is unlocked and everything moves fast.
    const g = mkGame(12, 3);
    g.spikes.fill(0);
    // Spawn on the far side of the well so the player has to travel.
    const lane = (g.player.lane + Math.floor(g.well.lanes / 2)) % g.well.lanes;
    spawnEnemy(g, type, lane, {});
    const t = huntEnemy(g);
    assert.ok(Number.isFinite(t), `${type} survived the hunt`);
    assert.equal(g.enemies.length, 0);
  });
}

test('every well shape lets the player reach and kill a flipper', () => {
  // A flipper spawned as far away as the well allows, on each of the sixteen
  // silhouettes — including the open ribbons, where the player cannot wrap
  // around and has to walk the long way.
  for (let i = 0; i < SHAPE_ORDER.length; i++) {
    const g = mkGame(i + 1, 11);
    g.spikes.fill(0);
    const far = (g.player.lane + Math.floor(g.well.lanes / 2)) % g.well.lanes;
    spawnEnemy(g, 'flipper', far, {});
    const t = huntEnemy(g, 16);
    assert.ok(Number.isFinite(t), `${SHAPE_ORDER[i]}: flipper unreachable`);
  }
});

test('a spiker deep in the tube is reachable past its own spike', () => {
  // A spiker builds a spike under itself, and shots stop at spike tips. If
  // the spike could ever outrun the spiker, the spiker would hide behind it
  // forever and the wave could never be cleared.
  const g = mkGame(8, 5);
  g.spikes.fill(0);
  spawnEnemy(g, 'spiker', g.player.lane, { depth: 1, limit: 0.2 });
  const t = huntEnemy(g, 20);
  assert.ok(Number.isFinite(t), 'spiker hid behind its own spike');
});

test('a fuseball is killable despite its transit invulnerability', () => {
  const g = mkGame(12, 9);
  g.spikes.fill(0);
  spawnEnemy(g, 'fuseball', (g.player.lane + 5) % g.well.lanes, {});
  const t = huntEnemy(g, 20);
  assert.ok(Number.isFinite(t), 'fuseball never left its invulnerable window');
});

test('the transit window really is invulnerable while it lasts', () => {
  const g = mkGame(12, 4);
  const e = spawnEnemy(g, 'fuseball', 3, {});
  e.transit = { from: 3, dir: 1, t: 0.5 };
  assert.equal(isVulnerable(e), false);
  e.transit = null;
  assert.equal(isVulnerable(e), true);
});

test('the boss can be shot down from a standing start', () => {
  const g = mkGame(5, 2);
  g.spikes.fill(0);
  g.boss = createBoss(g, 5);
  assert.ok(bossAlive(g));

  // Stand still and hold fire. The ring spins across every lane, so even a
  // player who never moves must be able to grind it down.
  //
  // The fight is isolated down to exactly that question: the boss's shots and
  // its phase-2 escorts are swept every step, and a death is rolled back
  // before its 'dying' timer can expire and restart the level. Without that
  // last part an escort kill silently restarts the wave with a fresh full
  // ring, and the test measures nothing at all while still looking plausible.
  const steps = Math.round(90 / DT);
  let i = 0;
  for (; i < steps && bossAlive(g); i++) {
    g.enemyShots.length = 0;
    g.enemies.length = 0;
    updateGame(g, mkInput({ fire: true }), DT, 1);
    if (!g.player.alive) {
      g.player.alive = true;
      setPhase(g, 'playing');
    }
  }
  assert.ok(!bossAlive(g), 'boss survived 90 seconds of continuous fire');
  assert.ok(i * DT < 60, `boss took ${(i * DT).toFixed(1)}s to kill`);
});

test('a boss level is winnable by an autopilot that also has to dodge', () => {
  // The complement of the test above: nothing is swept, nothing is rolled
  // back. It only has to be survivable often enough to finish, so the
  // autopilot gets its three real lives and the assertion is on the wave
  // being cleared, not on a time.
  const g = mkGame(5, 17);
  g.spikes.fill(0);
  g.boss = createBoss(g, 5);
  let cleared = false;
  for (let i = 0; i < Math.round(150 / DT) && !cleared; i++) {
    const target = g.boss
      ? segmentLane(g, g.boss.segments.find(s => s.alive) ?? g.boss.segments[0])
      : g.player.lane;
    updateGame(g, chaseInput(g, target), DT, 1);
    if (g.phase === 'warp') cleared = true;
    if (g.phase === 'gameOver' || g.phase === 'enterScore') break;
  }
  assert.ok(cleared, 'boss level never cleared');
});

test('the boss formation sweeps every lane, on open wells as well as closed', () => {
  // Level 5 is `vee` and level 10 is `hex` — one open, one closed. Both are
  // real boss levels, and the open one is where a naive ring gets clamped
  // into a corner of the ribbon and becomes unhittable.
  for (const level of [5, 10, 15, 20]) {
    const g = mkGame(level, 2);
    g.boss = createBoss(g, level);
    const seen = new Set();
    for (let i = 0; i < Math.round(40 / DT); i++) {
      updateGame(g, mkInput(), DT, 1);
      if (!g.boss) break;
      for (const s of g.boss.segments) if (s.alive) seen.add(segmentLane(g, s));
    }
    assert.equal(
      seen.size, g.well.lanes,
      `level ${level} (${g.spec.shape}, ${g.well.closed ? 'closed' : 'open'}): ` +
      `formation only ever covered ${seen.size} of ${g.well.lanes} lanes`,
    );
  }
});

test('the boss never reaches the rim, so it cannot touch the player', () => {
  const g = mkGame(5, 2);
  g.boss = createBoss(g, 5);
  let min = 1;
  for (let i = 0; i < Math.round(40 / DT); i++) {
    updateGame(g, mkInput(), DT, 1);
    if (!g.boss) break;
    min = Math.min(min, g.boss.depth);
  }
  assert.ok(min > 0.3, `boss came to depth ${min}`);
});

test('a whole wave can be cleared by an autopilot', () => {
  // End to end: no hand-placed entities, no cleared budget. The wave spawns
  // whatever it likes and the autopilot has to finish it.
  const g = mkGame(6, 21);
  g.remaining = g.spec.budget;
  g.spawnTimer = 0;

  const steps = Math.round(180 / DT);
  let cleared = false;
  for (let i = 0; i < steps && !cleared; i++) {
    const target = g.enemies.length
      ? enemyLanes(g, nearest(g))[0]
      : g.player.lane;
    updateGame(g, chaseInput(g, target), DT, 1);
    // Immortal autopilot: this asserts the wave is *finishable*, not that a
    // bot can survive it.
    if (!g.player.alive) {
      g.player.alive = true;
      g.player.depth = 0;
    }
    g.enemyShots.length = 0;
    if (g.phase === 'warp' || g.phase === 'levelIn') cleared = true;
  }
  assert.ok(cleared, `wave not cleared in 180s; ${g.enemies.length} left, ${g.remaining} unspawned`);
});

function nearest(g) {
  let best = g.enemies[0];
  for (const e of g.enemies) if (e.depth < best.depth) best = e;
  return best;
}
