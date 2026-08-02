import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, mkWave, mkInput, step, DT, scoredFor } from './helpers.js';
import {
  spawnEnemy, createEnemy, updateEnemies, damageEnemy, splitTanker, superzap,
  contactWithPlayer, waveCleared, spawnDirector, enemyLanes, isVulnerable,
  isPulsing, pulseCharge, tankerCargo, pickSpawnLane,
  RIM_DEPTH, PULSE_PERIOD, PULSE_HOT, FLIP_TIME, SPIKER_LIMIT,
} from '../js/enemies.js';
import { MAX_SPIKE } from '../js/spikes.js';
import { POINTS } from '../js/score.js';
import { laneOfU } from '../js/geometry.js';

function run(g, seconds, input = mkInput()) {
  for (let i = 0; i < Math.round(seconds / DT); i++) updateEnemies(g, DT);
}

test('a new enemy sits on its lane centre; a fuseball sits on a boundary', () => {
  const g = mkGame(12);
  const f = createEnemy(g, 'flipper', 3);
  assert.equal(f.u, 3.5);
  const fb = createEnemy(g, 'fuseball', 3);
  assert.equal(fb.u, 3);
});

test('a flipper climbs to the rim and stops there', () => {
  const g = mkGame(1);
  const e = spawnEnemy(g, 'flipper', 2, {});
  assert.equal(e.depth, 1);
  run(g, 20);
  assert.ok(g.enemies.includes(e));
  assert.equal(e.depth, 0);
  assert.ok(e.atRim);
});

test('a flipper tumbles toward the player, not away', () => {
  const g = mkGame(12);
  g.player.lane = 0;
  g.player.lanePos = 0;
  const e = spawnEnemy(g, 'flipper', 4, {});
  const before = Math.abs(laneOfU(g.well, e.u) - 0);
  run(g, 6);
  const after = Math.min(
    Math.abs(laneOfU(g.well, e.u) - 0),
    g.well.lanes - Math.abs(laneOfU(g.well, e.u) - 0),
  );
  assert.ok(after < before, `flipper went from ${before} lanes away to ${after}`);
});

test('a tumble takes FLIP_TIME and lands exactly one lane over', () => {
  const g = mkGame(12);
  const e = spawnEnemy(g, 'flipper', 5, {});
  e.flip = { from: 5, dir: 1, t: 0 };
  const steps = Math.ceil(FLIP_TIME / DT);
  for (let i = 0; i < steps; i++) updateEnemies(g, DT);
  assert.equal(e.flip, null);
  assert.equal(e.lane, 6);
  assert.equal(e.u, 6.5);
});

test('nothing tumbles off the end of an open well', () => {
  const g = mkGame(4); // flat, open
  const e = spawnEnemy(g, 'flipper', 0, {});
  g.player.lane = 0;
  g.player.lanePos = 0;
  run(g, 12);
  for (const x of g.enemies) {
    assert.ok(x.lane >= 0 && x.lane < g.well.lanes, `lane ${x.lane} off the ribbon`);
    assert.ok(x.u >= 0 && x.u <= g.well.lanes, `u ${x.u} off the ribbon`);
  }
});

test('a tanker splits into two of its cargo at the rim, without scoring', () => {
  const g = mkGame(6);
  const t = spawnEnemy(g, 'tanker', 4, { cargo: 'flipper' });
  run(g, 25);
  assert.ok(!g.enemies.includes(t));
  assert.equal(g.enemies.filter(e => e.type === 'flipper').length, 2);
  assert.equal(scoredFor(g, 'tanker'), 0, 'reaching the rim is not a kill');
});

test('a tanker shot down splits AND scores', () => {
  const g = mkGame(6);
  const t = spawnEnemy(g, 'tanker', 4, { cargo: 'flipper', depth: 0.5 });
  damageEnemy(g, t, 'shot');
  assert.equal(g.enemies.filter(e => e.type === 'flipper').length, 2);
  assert.equal(scoredFor(g, 'tanker'), POINTS.tanker);
});

test('split children spawn either side, and stay on the ribbon at its ends', () => {
  const closed = mkGame(6);
  const t = closed.enemies[closed.enemies.push(createEnemy(closed, 'tanker', 0)) - 1];
  splitTanker(closed, t);
  const lanes = closed.enemies.filter(e => e.type === 'flipper').map(e => e.lane).sort((a, b) => a - b);
  assert.deepEqual(lanes, [1, closed.well.lanes - 1]);

  const open = mkGame(4);
  const t2 = open.enemies[open.enemies.push(createEnemy(open, 'tanker', 0)) - 1];
  splitTanker(open, t2);
  for (const e of open.enemies.filter(e => e.type === 'flipper')) {
    assert.ok(e.lane >= 0 && e.lane < open.well.lanes);
  }
});

test('a spiker never comes near the rim, and builds a spike as it goes', () => {
  const g = mkGame(8);
  g.spikes.fill(0);
  const e = spawnEnemy(g, 'spiker', 3, { limit: SPIKER_LIMIT });
  let shallowest = 1;
  for (let i = 0; i < Math.round(30 / DT); i++) {
    updateEnemies(g, DT);
    shallowest = Math.min(shallowest, e.depth);
  }
  assert.ok(shallowest >= SPIKER_LIMIT - 1e-9, `spiker reached depth ${shallowest}`);
  assert.ok(g.spikes[3] > 0.4, `spike only reached ${g.spikes[3]}`);
  assert.ok(g.spikes[3] <= MAX_SPIKE);
});

test('a spike never grows past the shallowest point its spiker reached', () => {
  // The spike is a high-water mark, so it must be checked against the
  // shallowest depth the spiker has EVER reached, not its current one — it
  // legitimately stays put while the spiker falls back toward the far end.
  const g = mkGame(8);
  g.spikes.fill(0);
  const e = spawnEnemy(g, 'spiker', 3, { limit: 0.5 });
  let shallowest = 1;
  for (let i = 0; i < Math.round(6 / DT); i++) {
    updateEnemies(g, DT);
    shallowest = Math.min(shallowest, e.depth);
    assert.ok(g.spikes[3] <= 1 - shallowest + 1e-9,
      `spike ${g.spikes[3]} outran its spiker's reach of ${1 - shallowest}`);
  }
  assert.ok(g.spikes[3] > 0, 'the spiker should have built something');
});

test('a fuseball is invulnerable in transit and hittable from both sides otherwise', () => {
  const g = mkGame(12);
  const e = spawnEnemy(g, 'fuseball', 5, {});
  e.transit = null;
  e.u = 5;
  assert.ok(isVulnerable(e));
  assert.deepEqual(enemyLanes(g, e).sort((a, b) => a - b), [4, 5]);
  e.transit = { from: 5, dir: 1, t: 0.4 };
  assert.ok(!isVulnerable(e));
});

test('a fuseball on boundary 0 of an open well only borders lane 0', () => {
  const g = mkGame(4);
  const e = spawnEnemy(g, 'fuseball', 0, {});
  e.u = 0;
  assert.deepEqual(enemyLanes(g, e), [0]);
});

test('a pulsar is only lethal during the tail of its beat', () => {
  const g = mkGame(12);
  const e = spawnEnemy(g, 'pulsar', 3, { pulseT: 0 });
  assert.ok(!isPulsing(e));
  e.pulseT = PULSE_PERIOD - PULSE_HOT - 0.01;
  assert.ok(!isPulsing(e));
  e.pulseT = PULSE_PERIOD - PULSE_HOT + 0.01;
  assert.ok(isPulsing(e));
  assert.ok(pulseCharge(e) > 0.7 && pulseCharge(e) <= 1);
});

test('a pulsar kills down its whole lane, from any depth', () => {
  const g = mkGame(12);
  g.player.lane = 3;
  g.player.lanePos = 3;
  const e = spawnEnemy(g, 'pulsar', 3, { pulseT: PULSE_PERIOD - 0.01, depth: 0.9 });
  const hit = contactWithPlayer(g);
  assert.equal(hit.cause, 'pulsar');
  assert.equal(hit.enemy, e);
  assert.equal(hit.grab, false, 'a pulsar kills at range; it does not seize the claw');
  g.player.lane = 4;
  g.player.lanePos = 4;
  assert.equal(contactWithPlayer(g), null);
});

test('a pulsar holds its lane while it is pulsing', () => {
  const g = mkGame(12);
  const e = spawnEnemy(g, 'pulsar', 3, { pulseT: PULSE_PERIOD - PULSE_HOT + 0.05 });
  e.flipTimer = 0;
  const lane = e.lane;
  for (let i = 0; i < 10; i++) updateEnemies(g, DT);
  assert.equal(e.lane, lane, 'a pulsar must not tumble mid-pulse');
  assert.equal(e.flip, null);
});

test('only rim-level threats make contact, and spikers and tankers never do', () => {
  const g = mkGame(12);
  g.player.lane = 2;
  g.player.lanePos = 2;
  const far = spawnEnemy(g, 'flipper', 2, { depth: 0.5 });
  assert.equal(contactWithPlayer(g), null);
  far.depth = 0;
  const hit = contactWithPlayer(g);
  assert.equal(hit.cause, 'flipper');
  assert.equal(hit.grab, true, 'a flipper at the rim seizes the claw');

  const g2 = mkGame(12);
  g2.player.lane = 2;
  g2.player.lanePos = 2;
  spawnEnemy(g2, 'spiker', 2, { depth: 0 });
  spawnEnemy(g2, 'tanker', 2, { depth: 0 });
  assert.equal(contactWithPlayer(g2), null);
});

test('a dead player cannot make contact', () => {
  const g = mkGame(12);
  g.player.lane = 2;
  g.player.alive = false;
  spawnEnemy(g, 'flipper', 2, { depth: 0 });
  assert.equal(contactWithPlayer(g), null);
});

test('the first superzapper of a wave clears the tube; the second takes one', () => {
  const g = mkGame(12);
  for (let i = 0; i < 5; i++) spawnEnemy(g, 'flipper', i, { depth: 0.5 - i * 0.05 });
  assert.equal(g.zapCharges, 2);

  assert.equal(superzap(g), 5);
  assert.equal(g.enemies.length, 0);
  assert.equal(g.zapCharges, 1);

  for (let i = 0; i < 4; i++) spawnEnemy(g, 'flipper', i, { depth: 0.9 - i * 0.2 });
  assert.equal(superzap(g), 1);
  assert.equal(g.enemies.length, 3);
  assert.equal(g.zapCharges, 0);
});

test('the second superzapper takes a random enemy, not the most convenient one', () => {
  // Deliberately NOT the nearest. Nearest-first would make the second charge
  // a reliable panic button; the arcade's second charge is close to useless,
  // and that is what stops the button from being the whole game.
  const taken = new Set();
  for (let seed = 0; seed < 40; seed++) {
    const g = mkGame(12, seed);
    g.zapUsedThisWave = true;
    g.zapCharges = 1;
    for (let i = 0; i < 4; i++) spawnEnemy(g, 'flipper', i, { depth: 0.9 - i * 0.2 });
    const before = g.enemies.map(e => e.depth);
    superzap(g);
    const after = new Set(g.enemies.map(e => e.depth));
    taken.add(before.findIndex(d => !after.has(d)));
  }
  assert.ok(taken.size > 1, `always killed the same slot: ${[...taken]}`);
});

test('a spiker left alone graduates into a tanker', () => {
  // The arcade's escalation: ignoring a spiker is supposed to cost you, not
  // hand you a stationary fifty points that gets less dangerous every pass.
  const g = mkGame(8, 3);
  g.spikes.fill(0);
  const e = spawnEnemy(g, 'spiker', 3, { limit: SPIKER_LIMIT });
  let sawTanker = false;
  for (let i = 0; i < Math.round(120 / DT) && !sawTanker; i++) {
    updateEnemies(g, DT);
    sawTanker = g.enemies.some(x => x.type === 'tanker');
  }
  assert.ok(sawTanker, 'spiker never became a tanker');
  assert.ok(!g.enemies.includes(e), 'the spiker itself should be gone');
});

test('a fuseball pays more the closer to the rim you take it', () => {
  const near = mkGame(12);
  const mid = mkGame(12);
  const far = mkGame(12);
  damageEnemy(near, spawnEnemy(near, 'fuseball', 1, { depth: 0.1 }), 'shot');
  damageEnemy(mid, spawnEnemy(mid, 'fuseball', 1, { depth: 0.45 }), 'shot');
  damageEnemy(far, spawnEnemy(far, 'fuseball', 1, { depth: 0.9 }), 'shot');
  assert.equal(far.score, POINTS.fuseball);
  assert.equal(mid.score, POINTS.fuseball * 2);
  assert.equal(near.score, POINTS.fuseball * 3);
  // Nothing else is tiered.
  const flip = mkGame(12);
  damageEnemy(flip, spawnEnemy(flip, 'flipper', 1, { depth: 0.1 }), 'shot');
  assert.equal(flip.score, POINTS.flipper);
});

test('the superzapper does nothing with no charges left', () => {
  const g = mkGame(12);
  g.zapCharges = 0;
  spawnEnemy(g, 'flipper', 1, {});
  assert.equal(superzap(g), 0);
  assert.equal(g.enemies.length, 1);
});

test('zapping an empty tube still burns the charge', () => {
  const g = mkGame(12);
  assert.equal(superzap(g), 0);
  assert.equal(g.zapCharges, 1);
});

test('the wave is clear only when the budget is spent and the tube is empty', () => {
  const g = mkGame(1);
  g.remaining = 0;
  assert.ok(waveCleared(g));
  spawnEnemy(g, 'flipper', 1, {});
  assert.ok(!waveCleared(g));
  g.enemies.length = 0;
  g.remaining = 3;
  assert.ok(!waveCleared(g));
  g.remaining = 0;
  g.boss = { segments: [] };
  assert.ok(!waveCleared(g), 'a live boss keeps the wave open');
});

test('the spawn director spends the budget and respects the alive cap', () => {
  const g = mkWave(7, 42);
  g.enemies.length = 0;
  const budget = g.spec.budget;
  g.remaining = budget;
  g.spawnTimer = 0;
  let spawned = 0;
  for (let i = 0; i < Math.round(300 / DT); i++) {
    const before = g.enemies.length;
    spawnDirector(g, DT);
    if (g.enemies.length > before) spawned += 1;
    assert.ok(g.enemies.length <= g.spec.maxAlive, 'alive cap exceeded');
    // Pretend the player is clearing them so the cap does not deadlock.
    if (g.enemies.length >= g.spec.maxAlive) g.enemies.shift();
  }
  assert.equal(spawned, budget);
  assert.equal(g.remaining, 0);
});

test('spawn lanes prefer somewhere the player is not standing', () => {
  const g = mkWave(7, 4);
  g.player.lane = 5;
  g.player.lanePos = 5;
  let onTop = 0;
  for (let i = 0; i < 300; i++) {
    if (Math.abs(pickSpawnLane(g, 'flipper') - 5) < 2) onTop += 1;
  }
  assert.ok(onTop < 60, `${onTop}/300 spawns landed on the player`);
});

test('tanker cargo escalates with the level', () => {
  const early = mkWave(3, 1);
  for (let i = 0; i < 40; i++) assert.equal(tankerCargo(early), 'flipper');
  const late = mkWave(12, 1);
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(tankerCargo(late));
  assert.ok(seen.has('pulsar') || seen.has('fuseball'), `only ever saw ${[...seen]}`);
});

test('damage awards, links the combo, and only kills once', () => {
  const g = mkGame(12);
  const e = spawnEnemy(g, 'flipper', 1, { depth: 0.5 });
  assert.equal(damageEnemy(g, e, 'shot'), true);
  assert.equal(g.combo.count, 1);
  assert.equal(scoredFor(g, 'flipper'), POINTS.flipper);
  assert.equal(damageEnemy(g, e, 'shot'), false, 'a corpse cannot be killed again');
  assert.equal(g.combo.count, 1);
});

test('a killed tanker hands its capsule to a child rather than dropping it twice', () => {
  const g = mkGame(6);
  const t = spawnEnemy(g, 'tanker', 4, { cargo: 'flipper', carriesCapsule: true, depth: 0.5 });
  damageEnemy(g, t, 'shot');
  assert.equal(g.capsules.length, 0, 'the tanker itself must not drop it');
  // The tanker's corpse is still in the array — it is reaped by a later pass,
  // not by damageEnemy — so only live entities count as carriers.
  const carriers = g.enemies.filter(e => e.carriesCapsule && !e.dead);
  assert.equal(carriers.length, 1);
  damageEnemy(g, carriers[0], 'shot');
  assert.equal(g.capsules.length, 1);
});

test('the same seed replays the same wave', () => {
  const a = mkWave(9, 1234);
  const b = mkWave(9, 1234);
  for (let i = 0; i < 600; i++) {
    spawnDirector(a, DT);
    updateEnemies(a, DT);
    spawnDirector(b, DT);
    updateEnemies(b, DT);
  }
  assert.deepEqual(
    a.enemies.map(e => [e.type, e.lane, +e.depth.toFixed(9)]),
    b.enemies.map(e => [e.type, e.lane, +e.depth.toFixed(9)]),
  );
});
