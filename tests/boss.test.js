import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, mkInput, DT, scoredFor, countEvents } from './helpers.js';
import {
  createBoss, updateBoss, hitBoss, bossOccupies, bossAlive, segmentsLeft,
  segmentU, segmentLane, clearBoss, respaceSegments,
  SEGMENTS, BOSS_HALF, DEPTH_NEAR, DEPTH_FAR, ESCORT_CAP,
} from '../js/boss.js';
import { POINTS } from '../js/score.js';
import { killPlayer } from '../js/player.js';
import { updateGame } from '../js/state.js';

function bossGame(level = 5, seed = 3) {
  const g = mkGame(level, seed);
  g.spikes.fill(0);
  g.boss = createBoss(g, level);
  return g;
}

function runBoss(g, seconds) {
  for (let i = 0; i < Math.round(seconds / DT) && g.boss; i++) updateBoss(g, DT);
}

test('a new boss has a full ring and is alive', () => {
  const g = bossGame();
  assert.equal(g.boss.segments.length, SEGMENTS);
  assert.equal(segmentsLeft(g.boss), SEGMENTS);
  assert.ok(bossAlive(g));
});

test('segments are spread out, never stacked in one lane', () => {
  for (const level of [5, 10, 15, 20, 25]) {
    const g = bossGame(level, 7);
    const lanes = g.boss.segments.map(s => segmentLane(g, s));
    assert.equal(new Set(lanes).size, SEGMENTS,
      `level ${level} (${g.spec.shape}): segments collapsed onto ${new Set(lanes).size} lanes`);
  }
});

test('every segment stays on the well, open or closed', () => {
  for (const level of [5, 10, 15, 20]) {
    const g = bossGame(level, 7);
    for (let i = 0; i < Math.round(30 / DT); i++) {
      updateBoss(g, DT);
      if (!g.boss) break;
      for (const s of g.boss.segments) {
        const u = segmentU(g, s);
        assert.ok(u >= 0 && u <= g.well.lanes, `level ${level}: u=${u} off the well`);
        const lane = segmentLane(g, s);
        assert.ok(lane >= 0 && lane < g.well.lanes, `level ${level}: lane=${lane}`);
      }
    }
  }
});

test('the ring breathes but never comes within reach of the rim', () => {
  const g = bossGame();
  let min = 1;
  let max = 0;
  for (let i = 0; i < Math.round(20 / DT); i++) {
    updateBoss(g, DT);
    min = Math.min(min, g.boss.depth);
    max = Math.max(max, g.boss.depth);
  }
  assert.ok(Math.abs(min - DEPTH_NEAR) < 0.02, `nearest ${min}`);
  assert.ok(Math.abs(max - DEPTH_FAR) < 0.02, `farthest ${max}`);
  assert.ok(min > 0.3, 'the boss must never be able to touch the player');
});

test('a shot sweep only counts as a hit inside the depth band', () => {
  const g = bossGame();
  g.boss.depth = 0.6;
  const lane = segmentLane(g, g.boss.segments[0]);
  assert.ok(bossOccupies(g, lane, 0.5, 0.7));
  assert.ok(bossOccupies(g, lane, 0.6 - BOSS_HALF + 0.01, 0.6));
  assert.ok(!bossOccupies(g, lane, 0.1, 0.2), 'well in front of the ring');
  assert.ok(!bossOccupies(g, lane, 0.9, 1.0), 'well behind the ring');
});

test('a lane with no live segment in it is not occupied', () => {
  const g = bossGame();
  g.boss.depth = 0.6;
  const taken = new Set(g.boss.segments.map(s => segmentLane(g, s)));
  const free = [...Array(g.well.lanes).keys()].find(l => !taken.has(l));
  assert.ok(free !== undefined, 'a full ring should still leave gaps');
  assert.ok(!bossOccupies(g, free, 0.5, 0.7));
});

test('a segment takes its hit points before it dies, and pays once', () => {
  const g = bossGame(20, 3); // tier 4 -> 3 hp per segment
  const seg = g.boss.segments[0];
  assert.ok(seg.maxHp > 1, 'a late boss should be armoured');
  const lane = segmentLane(g, seg);
  for (let i = 0; i < seg.maxHp - 1; i++) {
    assert.equal(hitBoss(g, lane), false);
    assert.ok(seg.alive);
  }
  assert.equal(hitBoss(g, lane), true);
  assert.ok(!seg.alive);
  assert.equal(scoredFor(g, 'bossSegment'), POINTS.bossSegment);
  assert.equal(g.combo.count, 1);
});

test('hitting an empty lane does nothing', () => {
  const g = bossGame();
  const taken = new Set(g.boss.segments.map(s => segmentLane(g, s)));
  const free = [...Array(g.well.lanes).keys()].find(l => !taken.has(l));
  assert.equal(hitBoss(g, free), false);
  assert.equal(segmentsLeft(g.boss), SEGMENTS);
});

test('phase two arrives at half a ring, with faster fire and escorts', () => {
  const g = bossGame();
  assert.equal(g.boss.phase, 1);
  for (const s of g.boss.segments.slice(0, SEGMENTS / 2)) s.alive = false;
  updateBoss(g, DT);
  assert.equal(g.boss.phase, 2);
  assert.equal(countEvents(g, 'bossPhase'), 1);

  runBoss(g, 20);
  if (g.boss) assert.ok(g.enemies.length > 0, 'phase two should call escorts');
  assert.ok(g.enemies.length <= ESCORT_CAP);
});

test('the last segment starts the death beat, and the payout follows it', () => {
  const g = bossGame();
  for (const s of g.boss.segments) {
    if (s.alive) hitBoss(g, segmentLane(g, s));
  }
  assert.equal(segmentsLeft(g.boss), 0);
  assert.ok(g.boss.dying > 0, 'the wreck gets a beat before it clears');
  // Paid on the killing hit, NOT when the beat ends. Deferring it was an
  // exploit — see the test below and hitBoss's comment.
  assert.ok(scoredFor(g, 'boss') > 0, 'the payout lands with the killing hit');
  assert.ok(g.bossDefeated);
  assert.ok(countEvents(g, 'bossDown') === 1);
  assert.ok(g.freeze > 0, 'the last hit gets hit-stop');

  const paid = scoredFor(g, 'boss');
  runBoss(g, 2);
  assert.equal(g.boss, null);
  assert.equal(scoredFor(g, 'boss'), paid, 'and only once');
  assert.equal(countEvents(g, 'bossCleared'), 1);
});

test('dying during the death beat cannot re-run the boss or pay twice', () => {
  // The window between the last segment dying and the wreck clearing is still
  // 'playing', with the boss's shots and escorts live. Dying in it used to pay
  // the bounty AND rebuild a full-health Hydra, repeatable indefinitely — a
  // net-positive loop against a persistent high-score table.
  const g = bossGame(5, 2);
  g.remaining = 0;
  g.enemies.length = 0;
  for (const s of g.boss.segments) {
    s.hp = 1;
    hitBoss(g, segmentLane(g, s));
  }
  const paid = scoredFor(g, 'boss');
  assert.ok(paid > 0);

  killPlayer(g, 'shot');
  for (let i = 0; i < Math.round(10 / DT); i++) updateGame(g, mkInput(), DT, 1);

  assert.equal(scoredFor(g, 'boss'), paid, 'paid twice');
  assert.equal(bossAlive(g), false, 'a killed Hydra came back');
  assert.equal(g.lives, 2, 'the death should still cost a life');
});

test('a dying boss cannot be hit again, and stops firing', () => {
  const g = bossGame();
  for (const s of g.boss.segments) if (s.alive) hitBoss(g, segmentLane(g, s));
  const shots = g.enemyShots.length;
  const score = g.score;
  for (let l = 0; l < g.well.lanes; l++) {
    assert.equal(hitBoss(g, l), false);
    assert.equal(bossOccupies(g, l, 0, 1), false);
  }
  assert.equal(g.score, score);
  runBoss(g, 0.5);
  assert.equal(g.enemyShots.length, shots, 'a dying boss must not keep shooting');
});

test('later bosses are tougher', () => {
  const early = bossGame(5).boss;
  const late = bossGame(25).boss;
  assert.ok(late.segments[0].maxHp >= early.segments[0].maxHp);
  assert.ok(late.spin > early.spin);
  assert.ok(late.fireInterval <= early.fireInterval);
  assert.ok(late.tier > early.tier);
});

test('the boss shoots down a lane it actually occupies', () => {
  const g = bossGame();
  g.boss.fireTimer = 0;
  updateBoss(g, DT);
  assert.equal(g.enemyShots.length, 1);
  const shot = g.enemyShots[0];
  const lanes = g.boss.segments.filter(s => s.alive).map(s => segmentLane(g, s));
  assert.ok(lanes.includes(shot.lane), 'a shot from nowhere');
  assert.ok(shot.depth > 0 && shot.depth < g.boss.depth + BOSS_HALF);
});

test('updateBoss and clearBoss are safe with no boss present', () => {
  const g = mkGame(1);
  assert.doesNotThrow(() => updateBoss(g, DT));
  assert.doesNotThrow(() => clearBoss(g));
  assert.equal(bossAlive(g), false);
});

test('from any lane, a live segment is always reachable — at every stage of attrition', () => {
  // The precise invariant respaceSegments() exists to hold. Checked
  // exhaustively rather than by playing: for each boss well, kill segments off
  // one at a time and, after each death, sweep the formation through its whole
  // travel and confirm every lane sees a live segment at some point.
  //
  // The aggregate "the formation covers every lane" check is NOT this
  // property, and passing it while failing this one is exactly what happened:
  // a full bar covers every lane between its ends, but shoot out the middle
  // and the survivors' windows can share no lane with where the player stands.
  for (const level of [5, 10, 15, 20]) {
    const g = bossGame(level, 5);
    const n = g.well.lanes;

    while (segmentsLeft(g.boss) > 0) {
      const seen = new Set();
      const b = g.boss;
      const u0 = b.u0;
      // Walk the whole travel rather than relying on the clock: a closed ring
      // wraps, an open bar runs 0..maxU0.
      const steps = 400;
      for (let i = 0; i <= steps; i++) {
        b.u0 = g.well.closed ? (i / steps) * n : (i / steps) * b.maxU0;
        for (const s of b.segments) if (s.alive) seen.add(segmentLane(g, s));
      }
      b.u0 = u0;

      assert.equal(
        seen.size, n,
        `level ${level} (${g.spec.shape}, ${g.well.closed ? 'closed' : 'open'}) with ` +
        `${segmentsLeft(b)} segments left: only ${seen.size} of ${n} lanes reachable`,
      );

      const victim = b.segments.find(s => s.alive);
      hitBoss(g, segmentLane(g, victim));
      if (victim.alive) { victim.hp = 1; hitBoss(g, segmentLane(g, victim)); }
    }
  }
});

test('closing ranks keeps the formation evenly spaced', () => {
  const g = bossGame(5, 5);
  for (let kill = 0; kill < 5; kill++) {
    const victim = g.boss.segments.find(s => s.alive);
    victim.hp = 1;
    hitBoss(g, segmentLane(g, victim));
    const live = g.boss.segments.filter(s => s.alive);
    if (live.length < 2) break;
    const gaps = [];
    for (let i = 1; i < live.length; i++) gaps.push(live[i].offset - live[i - 1].offset);
    const spread = Math.max(...gaps) - Math.min(...gaps);
    assert.ok(spread < 1e-9, `uneven gaps after ${kill + 1} kills: ${gaps}`);
  }
});
