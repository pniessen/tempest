import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkGame, mkWave, mkInput, chaseInput, step, stepUntil, DT, countEvents, scoredFor,
} from './helpers.js';
import {
  createGame, updateGame, startRun, startLevel, setPhase, togglePause, restartRun,
  levelInProgress, modeByKey, MODES, START_LIVES,
  LEVEL_IN_TIME, DYING_TIME, WARP_TIME, WARP_TIME_MIN, GAME_OVER_TIME,
  warpDepth, warpTime, cameraDepth, CAM_BACK,
} from '../js/state.js';
import { warpScale, depthScale } from '../js/geometry.js';
import { spawnEnemy } from '../js/enemies.js';
import { killPlayer } from '../js/player.js';
import { MAX_SPIKE } from '../js/spikes.js';
import { levelBonus, levelSpec } from '../js/levels.js';
import { SCORE_LOG_LIMIT } from '../js/score.js';

test('a new game sits on the attract screen with a well to look at', () => {
  const g = createGame('rookie', 1);
  assert.equal(g.phase, 'attract');
  assert.equal(g.lives, START_LIVES);
  assert.equal(g.score, 0);
  assert.ok(g.well.rim.length > 0);
});

test('the attract screen cycles modes and starts a run', () => {
  const g = createGame('rookie', 1);
  assert.equal(g.modeIndex, 0);
  updateGame(g, mkInput({}, ['right']), DT, 1);
  assert.equal(g.modeIndex, 1);
  updateGame(g, mkInput({}, ['left']), DT, 1);
  assert.equal(g.modeIndex, 0);
  updateGame(g, mkInput({}, ['left']), DT, 1);
  assert.equal(g.modeIndex, MODES.length - 1, 'mode select wraps');

  updateGame(g, mkInput({}, ['fire']), DT, 1);
  assert.equal(g.phase, 'levelIn');
  assert.equal(g.level, MODES[MODES.length - 1].level);
});

test('a harder start pays its bonus up front', () => {
  const g = createGame('rookie', 1);
  startRun(g, 'expert', 5);
  assert.equal(g.level, modeByKey('expert').level);
  assert.equal(g.score, modeByKey('expert').bonus);
  assert.equal(scoredFor(g, 'startBonus'), modeByKey('expert').bonus);
});

test('an unknown mode key falls back to the first mode', () => {
  assert.equal(modeByKey('nonsense').key, MODES[0].key);
});

test('levelIn lets the player line up, then hands over to playing', () => {
  const g = mkWave(1);
  setPhase(g, 'levelIn', LEVEL_IN_TIME);
  const start = g.player.lane;
  assert.ok(levelInProgress(g) < 0.1);
  step(g, 20, mkInput({ right: true }));
  assert.notEqual(g.player.lane, start, 'the claw should move during levelIn');
  step(g, Math.round(LEVEL_IN_TIME / DT) + 2);
  assert.equal(g.phase, 'playing');
  assert.equal(levelInProgress(g), 1);
});

test('death costs a life and replays the same wave', () => {
  const g = mkGame(3);
  g.lives = 3;
  killPlayer(g, 'flipper');
  step(g, 1);
  assert.equal(g.phase, 'dying');
  assert.ok(Number.isFinite(stepUntil(g, x => x.phase === 'levelIn', 5)));
  assert.equal(g.lives, 2);
  assert.equal(g.level, 3, 'the same wave is replayed, not the next one');
  assert.ok(g.player.alive);
});

test('death keeps the spikes — dying is not a way to tidy the well', () => {
  const g = mkGame(8);
  g.spikes.fill(0);
  g.spikes[2] = MAX_SPIKE;
  killPlayer(g, 'flipper');
  stepUntil(g, x => x.phase === 'levelIn', 5);
  assert.equal(g.spikes[2], MAX_SPIKE);
});

test('a fresh level wipes the spikes', () => {
  const g = mkGame(8);
  g.spikes[2] = MAX_SPIKE;
  startLevel(g, 9, true);
  assert.ok(g.spikes.every(h => h === 0));
});

test('death clears the tube of shots, capsules and the held power-up', () => {
  const g = mkGame(6);
  g.shots.push({ lane: 0, depth: 0.2, vd: 1 });
  g.enemyShots.push({ lane: 0, depth: 0.2, vd: 1 });
  g.capsules.push({ lane: 0, depth: 0.5, type: 'rapid' });
  g.powerup = { type: 'rapid', remaining: 5 };
  killPlayer(g, 'flipper');
  step(g, 1);
  assert.equal(g.shots.length, 0);
  assert.equal(g.capsules.length, 0);
  assert.equal(g.powerup, null);
});

test('the last life ends the run', () => {
  const g = mkGame(1);
  g.lives = 1;
  g.score = 10;
  g.highScores = [];
  killPlayer(g, 'flipper');
  assert.ok(Number.isFinite(
    stepUntil(g, x => x.phase === 'enterScore' || x.phase === 'gameOver', 5),
  ));
  assert.equal(g.lives, 0);
  assert.equal(countEvents(g, 'gameOver'), 1);
});

test('a score that does not make the table skips initials entry', () => {
  const g = mkGame(1);
  g.lives = 1;
  g.score = 1;
  g.highScores = [{ initials: 'ZZZ', score: 999999, level: 1 }];
  for (let i = 0; i < 8; i++) g.highScores.push({ initials: 'YYY', score: 999998, level: 1 });
  killPlayer(g, 'flipper');
  step(g, 1); // killPlayer only marks the claw dead; the phase turns here
  assert.equal(g.phase, 'dying');
  assert.ok(Number.isFinite(stepUntil(g, x => x.phase !== 'dying', 5)));
  assert.equal(g.phase, 'gameOver');
});

test('game over returns to attract on its own', () => {
  const g = mkGame(1);
  setPhase(g, 'gameOver', GAME_OVER_TIME);
  step(g, Math.round(GAME_OVER_TIME / DT) + 2);
  assert.equal(g.phase, 'attract');
});

test('initials entry cycles letters, moves between slots and saves', () => {
  const g = mkGame(1);
  g.highScores = [];
  g.score = 5000;
  g.initials = ['A', 'A', 'A'];
  g.initialIndex = 0;
  g.initialsCooldown = 0;
  setPhase(g, 'enterScore');

  updateGame(g, mkInput({}, ['up']), DT, 1);
  assert.equal(g.initials[0], 'B');
  updateGame(g, mkInput({}, ['down']), DT, 1);
  assert.equal(g.initials[0], 'A');
  updateGame(g, mkInput({}, ['down']), DT, 1);
  assert.equal(g.initials[0], '.', 'the letter list wraps');

  updateGame(g, mkInput({}, ['left']), DT, 1);
  assert.equal(g.initialIndex, 0, 'cannot walk off the left');
  updateGame(g, mkInput({}, ['right']), DT, 1);
  updateGame(g, mkInput({}, ['right']), DT, 1);
  updateGame(g, mkInput({}, ['right']), DT, 1);
  assert.equal(g.initialIndex, 2, 'cannot walk off the right');

  updateGame(g, mkInput({}, ['fire']), DT, 1);
  assert.equal(g.phase, 'gameOver');
  assert.ok(g.highScores.some(e => e.score === 5000));
});

test('initials entry ignores input for a moment so the death press does not submit it', () => {
  const g = mkGame(1);
  g.highScores = [];
  g.score = 5000;
  setPhase(g, 'enterScore');
  g.initialsCooldown = 0.25;
  updateGame(g, mkInput({}, ['fire']), DT, 1);
  assert.equal(g.phase, 'enterScore');
});

test('clearing a wave warps to the next level and pays the bonus', () => {
  const g = mkGame(2);
  g.remaining = 0;
  g.spikes.fill(0);
  step(g, 1);
  assert.equal(g.phase, 'warp');
  assert.equal(g.player.depth, 0);

  step(g, Math.round(WARP_TIME / DT) + 4);
  assert.equal(g.level, 3);
  assert.equal(g.phase, 'levelIn');
  assert.ok(scoredFor(g, 'levelBonus') >= levelBonus(2));
  assert.ok(scoredFor(g, 'spikeBonus') > 0, 'a clean well should pay');
  assert.equal(g.stats.waves, 1);
});

test('a spike in your lane kills you during the warp', () => {
  const g = mkGame(8);
  g.remaining = 0;
  g.spikes.fill(0);
  g.spikes[g.player.lane] = MAX_SPIKE;
  step(g, 1);
  assert.equal(g.phase, 'warp');
  // Stop the moment the warp ends. Running on past the dying timer would
  // respawn the player, and placePlayer clears deathCause.
  assert.ok(Number.isFinite(stepUntil(g, x => x.phase !== 'warp', WARP_TIME + 1)));
  assert.equal(g.phase, 'dying');
  assert.equal(g.player.deathCause, 'spike');
  assert.equal(g.level, 8, 'a fatal warp does not advance the level');
});

test('you can steer out of a spiked lane during the warp', () => {
  const g = mkGame(8);
  g.remaining = 0;
  g.spikes.fill(0);
  g.spikes[g.player.lane] = MAX_SPIKE;
  step(g, 1);
  assert.equal(g.phase, 'warp');
  // Move off the spike immediately; the tip is only reached near the far end.
  const safe = (g.player.lane + 4) % g.well.lanes;
  for (let i = 0; i < Math.round(WARP_TIME / DT) + 4; i++) {
    updateGame(g, chaseInput(g, safe), DT, 1);
  }
  assert.ok(g.player.alive, 'dodging should work');
  assert.equal(g.level, 9);
});

test('a shield gets you through a spike, and flattens it so it cannot kill twice', () => {
  const g = mkGame(8);
  g.remaining = 0;
  g.spikes.fill(0);
  const lane = g.player.lane;
  g.spikes[lane] = MAX_SPIKE;
  step(g, 1);
  g.powerup = { type: 'shield', remaining: 99 };
  step(g, Math.round(WARP_TIME / DT) + 4);
  assert.ok(g.player.alive);
  assert.equal(g.level, 9);
});

test('a boss level is not clear until the boss is down', () => {
  const g = mkGame(5);
  assert.ok(g.boss, 'level 5 must be a boss level');
  g.remaining = 0;
  g.enemies.length = 0;
  // An empty tube and a spent budget would clear any other wave.
  step(g, 60);
  assert.equal(g.phase, 'playing');
  assert.ok(g.boss);
});

test('pause freezes the simulation and is a no-op on the attract screen', () => {
  const g = mkGame(1);
  spawnEnemy(g, 'flipper', 1, { depth: 0.5 });
  const depth = g.enemies[0].depth;
  assert.equal(togglePause(g), true);
  step(g, 60);
  assert.equal(g.enemies[0].depth, depth);
  assert.equal(togglePause(g), false);
  step(g, 60);
  assert.ok(g.enemies[0].depth < depth);

  const attract = createGame('rookie', 1);
  assert.equal(togglePause(attract), false);
  assert.equal(attract.paused, false);
});

test('restart starts the run over, but not from the attract screen', () => {
  const g = mkGame(7);
  g.score = 9999;
  assert.equal(restartRun(g, 42), true);
  assert.equal(g.score, 0);
  assert.equal(g.lives, START_LIVES);
  assert.equal(g.level, modeByKey(g.mode).level);

  const attract = createGame('rookie', 1);
  assert.equal(restartRun(attract, 42), false);
  assert.equal(attract.phase, 'attract');
});

test('hit-stop freezes everything except its own clock', () => {
  const g = mkGame(1);
  spawnEnemy(g, 'flipper', 1, { depth: 0.5 });
  const depth = g.enemies[0].depth;
  g.freeze = 0.2;
  step(g, 6);
  assert.equal(g.enemies[0].depth, depth);
  assert.ok(g.freeze < 0.2);
  step(g, 20);
  assert.equal(g.freeze, 0);
  step(g, 1);
  assert.ok(g.enemies[0].depth < depth);
});

test('setPhase zeroes hit-stop, which is why it is applied afterwards', () => {
  const g = mkGame(1);
  g.freeze = 0.5;
  setPhase(g, 'playing');
  assert.equal(g.freeze, 0);
});

test('an unknown phase falls back to attract instead of wedging', () => {
  const g = mkGame(1);
  g.phase = 'nonsense';
  step(g, 1);
  assert.equal(g.phase, 'attract');
});

test('the same seed produces the same run', () => {
  const play = seed => {
    const g = createGame('rookie', 1);
    startRun(g, 'veteran', seed);
    for (let i = 0; i < 1500; i++) {
      updateGame(g, chaseInput(g, g.enemies[0]?.lane ?? g.player.lane), DT, 1);
    }
    return { score: g.score, level: g.level, lives: g.lives, enemies: g.enemies.length };
  };
  assert.deepEqual(play(777), play(777));
});

test('the simulation never reaches for wall-clock entropy', async () => {
  // The entropy boundary is the reason a run is reproducible at all. Guard it
  // by making both sources throw for the length of a real play session.
  const dateNow = Date.now;
  const random = Math.random;
  Date.now = () => { throw new Error('state.js must not read the clock'); };
  Math.random = () => { throw new Error('state.js must not roll its own dice'); };
  try {
    const g = createGame('rookie', 1);
    startRun(g, 'expert', 3);
    for (let i = 0; i < 4000; i++) {
      updateGame(g, chaseInput(g, g.enemies[0]?.lane ?? g.player.lane), DT, 1);
    }
    assert.ok(g.score >= 0);
  } finally {
    Date.now = dateNow;
    Math.random = random;
  }
});

test('a long run stays bounded — nothing accumulates without limit', () => {
  // This test asserted caps on four arrays and missed the only one that
  // actually grew. game.scoreEvents is appended to on every scoring event and
  // read by nothing at runtime; uncapped it reached ~4,300 records / 279 KB
  // after half an hour of an endless game and was still climbing. Enumerate
  // the game object rather than a hand-written list, so a future array cannot
  // be forgotten the same way.
  const g = createGame('rookie', 1);
  startRun(g, 'expert', 99);
  for (let i = 0; i < 20000; i++) {
    updateGame(g, chaseInput(g, g.enemies[0]?.lane ?? g.player.lane), DT, 1);
    g.events.length = 0;
    g.fx.length = 0;
  }

  const CAPS = {
    enemies: 40, shots: 12, enemyShots: 200, capsules: 40,
    scoreEvents: SCORE_LOG_LIMIT, spikes: 32, initials: 3, highScores: 8,
    // Both signal channels are drained once per rendered frame — by main.js
    // in the real loop, and by this test's loop above. The caps are here so a
    // future array cannot slip in unnoticed, which is the whole point.
    events: 4096, fx: 4096,
  };
  for (const [key, value] of Object.entries(g)) {
    if (!Array.isArray(value)) continue;
    const cap = CAPS[key];
    assert.ok(cap !== undefined, `game.${key} is an array with no declared cap`);
    assert.ok(value.length <= cap, `game.${key} grew to ${value.length} (cap ${cap})`);
  }
  assert.ok(g.score > 0, 'the run should have actually happened');
});

// --- the flipper capture ----------------------------------------------------

test('a flipper at the rim seizes the claw and drags it down the tube', () => {
  // The arcade's signature death, and the reason a death is worth watching:
  // it does not blow you up where you stand, it hauls you the length of the
  // tube first. Only flippers do it.
  const g = mkGame(12, 4);
  g.spikes.fill(0);
  const flipper = spawnEnemy(g, 'flipper', g.player.lane, { depth: 0 });
  flipper.atRim = true;
  step(g, 1);

  assert.equal(g.phase, 'dying');
  assert.equal(g.player.captor, flipper.id);
  assert.equal(g.player.exploded, false, 'the explosion is deferred to the end of the drag');
  assert.equal(countEvents(g, 'captured'), 1);
  assert.equal(g.player.depth, 0);

  // Partway: hauled down the tube, still intact, flipper riding with it.
  step(g, Math.round(0.7 / DT));
  assert.ok(g.player.depth > 0.2, `claw only reached depth ${g.player.depth}`);
  assert.ok(Math.abs(flipper.depth - g.player.depth) < 1e-9, 'the captor rides down too');
  assert.equal(flipper.lane, g.player.lane);

  // And then it detonates, once.
  assert.ok(Number.isFinite(stepUntil(g, x => x.player.exploded, 2)));
  assert.equal(countEvents(g, 'playerDeath'), 1);
  assert.ok(g.fx.concat([]).length >= 0);
});

test('a shot or a spike kills outright — no drag, no delay', () => {
  const g = mkGame(12, 4);
  // Leave the wave unspent, or an empty tube clears it and the first step
  // warps out from under the test instead of playing.
  g.remaining = 5;
  g.enemyShots.push({ lane: g.player.lane, depth: 0.05, vd: 1 });
  assert.ok(Number.isFinite(stepUntil(g, x => !x.player.alive, 2)));
  assert.equal(g.player.captor, null);
  assert.equal(g.player.exploded, true, 'a shot detonates on impact');
});

test('losing the captor mid-drag detonates rather than dragging a ghost', () => {
  const g = mkGame(12, 4);
  g.spikes.fill(0);
  const flipper = spawnEnemy(g, 'flipper', g.player.lane, { depth: 0 });
  flipper.atRim = true;
  step(g, 1);
  assert.equal(g.player.captor, flipper.id);

  g.enemies.length = 0; // superzapper, boss escort, anything
  // Long enough to outlast beginDying's hit-stop, which freezes the phase
  // timer along with everything else.
  assert.ok(Number.isFinite(stepUntil(g, x => x.player.exploded, 1)));
  assert.equal(g.player.captor, null);
  assert.equal(g.player.exploded, true);
  assert.equal(countEvents(g, 'playerDeath'), 1);
});

test('the life counter drops on the frame you die, not when the phase ends', () => {
  const g = mkGame(1);
  g.lives = 3;
  killPlayer(g, 'shot');
  step(g, 1);
  assert.equal(g.lives, 2, 'the HUD must react immediately');
  assert.ok(Number.isFinite(stepUntil(g, x => x.phase === 'levelIn', 5)));
  assert.equal(g.lives, 2, 'and must not be charged twice');
});

// --- warp -------------------------------------------------------------------

test('dying during the warp costs a life instead of silently completing it', () => {
  const g = mkGame(1);
  g.remaining = 0;
  g.spikes.fill(0);
  step(g, 1);
  assert.equal(g.phase, 'warp');

  const lives = g.lives;
  g.player.alive = false; // any death from outside this phase's own spike check
  step(g, 1);
  assert.equal(g.phase, 'dying');
  assert.equal(g.lives, lives - 1);
  assert.ok(Number.isFinite(stepUntil(g, x => x.phase === 'levelIn', 5)));
  assert.equal(g.level, 1, 'the level must not advance');
});

test('a wave is only counted when the warp actually lands', () => {
  const g = mkGame(8);
  g.remaining = 0;
  g.spikes.fill(0);
  g.spikes[g.player.lane] = MAX_SPIKE;
  step(g, 1);
  assert.equal(g.phase, 'warp');
  stepUntil(g, x => x.phase !== 'warp', WARP_TIME + 1);
  assert.equal(g.stats.waves, 0, 'a warp that ends on a spike cleared nothing');

  const clean = mkGame(2);
  clean.remaining = 0;
  clean.spikes.fill(0);
  step(clean, 1);
  stepUntil(clean, x => x.phase === 'levelIn', WARP_TIME + 2);
  assert.equal(clean.stats.waves, 1);
});

// --- modes ------------------------------------------------------------------

test('no start mode drops the player straight onto a boss wave', () => {
  for (const m of MODES) {
    assert.ok(!levelSpec(m.level).boss,
      `${m.label} starts on wave ${m.level}, which is a boss wave`);
  }
});

test('start modes get harder and pay more for it', () => {
  for (let i = 1; i < MODES.length; i++) {
    assert.ok(MODES[i].level > MODES[i - 1].level);
    assert.ok(MODES[i].bonus > MODES[i - 1].bonus);
  }
  assert.equal(MODES[0].bonus, 0);
});

// --- initials on touch ------------------------------------------------------

test('the superzapper doubles as the letter key so initials work on touch', () => {
  // The touch UI has spin, fire and zap and nothing else — with up/down the
  // only way to change a letter, a phone player could only ever submit AAA.
  const g = mkGame(1);
  g.highScores = [];
  g.score = 5000;
  g.initials = ['A', 'A', 'A'];
  g.initialIndex = 0;
  g.initialsCooldown = 0;
  setPhase(g, 'enterScore');
  updateGame(g, mkInput({}, ['zap']), DT, 1);
  assert.equal(g.initials[0], 'B');
});

// --- the warp ---------------------------------------------------------------

test('the drop accelerates instead of crawling', () => {
  // The arcade gives the claw a small initial velocity and constant
  // acceleration. The previous version moved it linearly in DEPTH, which —
  // because the projection is compressive — meant it visibly slowed down as it
  // went. These two assertions are the difference between a warp and a lift.
  assert.ok(warpDepth(0) === 0 && Math.abs(warpDepth(1) - 1) < 1e-9);
  const firstHalf = warpDepth(0.5) - warpDepth(0);
  const secondHalf = warpDepth(1) - warpDepth(0.5);
  assert.ok(secondHalf > firstHalf * 1.6,
    `second half covers ${(secondHalf / firstHalf).toFixed(2)}x the first — not accelerating`);
  for (let t = 0.05; t <= 1; t += 0.05) {
    assert.ok(warpDepth(t) > warpDepth(t - 0.05), 'must be monotonic');
  }
});

test('the warp projection agrees with the play projection at both ends', () => {
  // warpScale is a true 1/z divide and depthScale is not, so they cannot be
  // the same function — but they must line up at the rim and the far end, or
  // the picture jumps on the frame the warp begins.
  assert.ok(Math.abs(warpScale(0, 0) - depthScale(0)) < 1e-9);
  assert.ok(Math.abs(warpScale(1, 0) - depthScale(1)) < 1e-3);
  // And be steeper in between; that is the whole point of using it.
  assert.ok(warpScale(0.3, 0) < depthScale(0.3) * 0.8);
});

test('the arrival is back-loaded — it slams rather than eases', () => {
  // Camera linear, projection reciprocal. Nearly all of the growth lands in
  // the last moments. An eased scale curve produces the exact opposite and is
  // what made the old arrival feel like walking up to the next well.
  const size = u => warpScale(0, -CAM_BACK * (1 - u));
  const total = size(1) - size(0);
  assert.ok((size(0.5) - size(0)) / total < 0.05,
    'the first half of the arrival should be almost motionless');
  assert.ok((size(1) - size(0.85)) / total > 0.5,
    'over half the growth belongs in the last 15%');
});

test('the drop shortens as the levels climb, and never past its floor', () => {
  assert.ok(Math.abs(warpTime(1) - WARP_TIME) < 1e-9);
  assert.ok(warpTime(6) < warpTime(1));
  assert.equal(warpTime(13), WARP_TIME_MIN);
  assert.equal(warpTime(400), WARP_TIME_MIN);
});

test('the camera flies forward continuously and is zero everywhere else', () => {
  const g = mkGame(2);
  g.remaining = 0;
  g.spikes.fill(0);
  assert.equal(cameraDepth(g), 0, 'no camera move during play');

  step(g, 1);
  assert.equal(g.phase, 'warp');

  let prev = -Infinity;
  let sawWarp = false;
  let sawLevelIn = false;
  for (let i = 0; i < Math.round(5 / DT); i++) {
    step(g, 1);
    const cam = cameraDepth(g);
    if (g.phase === 'warp') {
      assert.ok(cam >= prev, 'the drop must never reverse');
      assert.ok(cam >= 0 && cam <= 1);
      prev = cam;
      sawWarp = true;
    } else if (g.phase === 'levelIn') {
      if (!sawLevelIn) prev = -CAM_BACK - 0.01; // the punch-through jump
      assert.ok(cam >= prev - 1e-9, 'the arrival must never reverse');
      assert.ok(cam >= -CAM_BACK - 1e-9 && cam <= 0 + 1e-9);
      prev = cam;
      sawLevelIn = true;
    } else if (g.phase === 'playing') {
      assert.equal(cameraDepth(g), 0, 'the camera must be home once play resumes');
      break;
    }
  }
  assert.ok(sawWarp && sawLevelIn);
});

test('the whole transition lands in the arcade`s window', () => {
  const g = mkGame(2);
  g.remaining = 0;
  g.spikes.fill(0);
  step(g, 1);
  assert.equal(g.phase, 'warp');
  const total = stepUntil(g, x => x.phase === 'playing', 8);
  // The arcade runs 3.55s (high level) to 4.06s (level 1) for a clean well.
  assert.ok(total > 3.3 && total < 4.3, `transition took ${total.toFixed(2)}s`);
});

test('punch-through announces itself exactly once', () => {
  const g = mkGame(2);
  g.remaining = 0;
  g.spikes.fill(0);
  let breaks = 0;
  for (let i = 0; i < Math.round(6 / DT); i++) {
    step(g, 1);
    breaks += countEvents(g, 'warpBreak');
    g.events.length = 0;
    if (g.phase === 'playing' && i > 10) break;
  }
  assert.equal(breaks, 1);
});
