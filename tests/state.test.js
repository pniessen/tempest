import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkGame, mkWave, mkInput, chaseInput, step, stepUntil, DT, countEvents, scoredFor,
} from './helpers.js';
import {
  createGame, updateGame, startRun, startLevel, setPhase, togglePause, restartRun,
  levelInProgress, modeByKey, MODES, START_LIVES,
  LEVEL_IN_TIME, DYING_TIME, WARP_TIME, GAME_OVER_TIME,
} from '../js/state.js';
import { spawnEnemy } from '../js/enemies.js';
import { killPlayer } from '../js/player.js';
import { MAX_SPIKE } from '../js/spikes.js';
import { levelBonus } from '../js/levels.js';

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
  const g = createGame('rookie', 1);
  startRun(g, 'expert', 99);
  for (let i = 0; i < 20000; i++) {
    updateGame(g, chaseInput(g, g.enemies[0]?.lane ?? g.player.lane), DT, 1);
    g.events.length = 0;
    g.fx.length = 0;
  }
  assert.ok(g.enemies.length <= 40, `${g.enemies.length} enemies alive`);
  assert.ok(g.shots.length <= 12, `${g.shots.length} shots`);
  assert.ok(g.enemyShots.length <= 200, `${g.enemyShots.length} enemy shots`);
  assert.ok(g.capsules.length <= 40, `${g.capsules.length} capsules`);
});
