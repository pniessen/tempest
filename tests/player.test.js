import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, mkInput, step, DT } from './helpers.js';
import {
  createPlayer, placePlayer, movePlayer, updatePlayer, fire, killPlayer,
  shotLimit, spinFrom, LANE_SPEED, MAX_SHOTS, RAPID_SHOTS, FIRE_COOLDOWN,
} from '../js/player.js';
import { createGame, startLevel, setPhase } from '../js/state.js';
import { MAX_SPIKE, blockedBySpike } from '../js/spikes.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('a new player is a documented shape', () => {
  assert.deepEqual(createPlayer(), {
    lanePos: 0, lane: 0, cooldown: 0, alive: true, deathCause: null, depth: 0,
    captor: null, exploded: false,
  });
});

test('spinFrom reads both directions and cancels when both are held', () => {
  assert.equal(spinFrom(mkInput({ right: true })), 1);
  assert.equal(spinFrom(mkInput({ left: true })), -1);
  assert.equal(spinFrom(mkInput({ left: true, right: true })), 0);
  assert.equal(spinFrom(mkInput()), 0);
});

test('holding a direction moves at LANE_SPEED lanes per second', () => {
  const g = mkGame(1);
  placePlayer(g, 4);
  for (let i = 0; i < 60; i++) movePlayer(g, mkInput({ right: true }), DT);
  assert.ok(near(g.player.lanePos, 4 + LANE_SPEED, 1e-6));
});

test('the claw wraps on a closed well and stops dead on an open one', () => {
  const closed = mkGame(1); // circle
  assert.ok(closed.well.closed);
  placePlayer(closed, closed.well.lanes - 1);
  for (let i = 0; i < 30; i++) movePlayer(closed, mkInput({ right: true }), DT);
  assert.ok(closed.player.lanePos < closed.well.lanes);

  const open = mkGame(4); // flat
  assert.ok(!open.well.closed);
  placePlayer(open, open.well.lanes - 1);
  for (let i = 0; i < 120; i++) movePlayer(open, mkInput({ right: true }), DT);
  assert.equal(open.player.lane, open.well.lanes - 1);
  assert.equal(open.player.lanePos, open.well.lanes - 1);

  for (let i = 0; i < 600; i++) movePlayer(open, mkInput({ left: true }), DT);
  assert.equal(open.player.lane, 0);
  assert.equal(open.player.lanePos, 0);
});

test('a lane change emits exactly one move cue', () => {
  const g = mkGame(1);
  placePlayer(g, 4);
  g.events.length = 0;
  // Just under half a lane: no crossing yet.
  for (let i = 0; i < 2; i++) movePlayer(g, mkInput({ right: true }), DT);
  assert.equal(g.events.filter(e => e === 'move').length, 0);
  for (let i = 0; i < 6; i++) movePlayer(g, mkInput({ right: true }), DT);
  assert.equal(g.events.filter(e => e === 'move').length, 1);
});

test('firing is limited by cooldown and by shots on screen', () => {
  const g = mkGame(1);
  assert.equal(fire(g), 1);
  assert.equal(fire(g), 0, 'still on cooldown');
  for (let i = 0; i < 200; i++) {
    g.player.cooldown = 0;
    fire(g);
  }
  assert.equal(g.shots.length, MAX_SHOTS);
  assert.equal(shotLimit(g), MAX_SHOTS);
});

test('rapid fire raises both the limit and the rate', () => {
  const g = mkGame(1);
  g.powerup = { type: 'rapid', remaining: 10 };
  assert.equal(shotLimit(g), RAPID_SHOTS);
  for (let i = 0; i < 200; i++) {
    g.player.cooldown = 0;
    fire(g);
  }
  assert.equal(g.shots.length, RAPID_SHOTS);

  const plain = mkGame(1);
  fire(plain);
  assert.ok(near(plain.player.cooldown, FIRE_COOLDOWN));
  const fast = mkGame(1);
  fast.powerup = { type: 'rapid', remaining: 10 };
  fire(fast);
  assert.ok(fast.player.cooldown < FIRE_COOLDOWN);
});

test('spread fires down both neighbouring lanes as well', () => {
  const g = mkGame(1);
  placePlayer(g, 5);
  g.powerup = { type: 'spread', remaining: 10 };
  assert.equal(fire(g), 3);
  assert.deepEqual(g.shots.map(s => s.lane).sort((a, b) => a - b), [4, 5, 6]);
});

test('spread at the end of an open well makes two shots, not three stacked', () => {
  const g = mkGame(4); // flat, open
  placePlayer(g, 0);
  g.powerup = { type: 'spread', remaining: 10 };
  assert.equal(fire(g), 2);
  assert.deepEqual(g.shots.map(s => s.lane).sort((a, b) => a - b), [0, 1]);
});

test('spread wraps round a closed well', () => {
  const g = mkGame(1);
  placePlayer(g, 0);
  g.powerup = { type: 'spread', remaining: 10 };
  fire(g);
  assert.deepEqual(g.shots.map(s => s.lane).sort((a, b) => a - b), [0, 1, g.well.lanes - 1]);
});

test('a spike can never block a lane all the way to the rim', () => {
  // MAX_SPIKE is below 1 on purpose, and it is load-bearing: a lane you cannot
  // fire into is a lane you cannot clear, so a spike reaching depth 0 in front
  // of you would be an unrecoverable soft-lock. fire() used to carry a guard
  // for that state; the state cannot occur, and the guard was dead code that
  // only a test hand-setting an impossible height could reach.
  const g = mkGame(1);
  placePlayer(g, 3);
  g.spikes[3] = MAX_SPIKE;
  assert.ok(MAX_SPIKE < 1);
  assert.ok(!blockedBySpike(g, 3, 0), 'the rim must always be firable');
  assert.equal(fire(g), 1);
  assert.equal(g.shots.length, 1);
});

test('a dead player neither moves nor fires', () => {
  const g = mkGame(1);
  g.player.alive = false;
  updatePlayer(g, mkInput({ right: true, fire: true }), DT);
  assert.equal(g.player.lanePos, g.player.lane);
  assert.equal(g.shots.length, 0);
  assert.equal(fire(g), 0);
});

test('a shield absorbs exactly one death, then breaks', () => {
  const g = mkGame(1);
  g.powerup = { type: 'shield', remaining: 99 };
  assert.equal(killPlayer(g, 'flipper'), false);
  assert.equal(g.powerup, null);
  assert.ok(g.player.alive);
  assert.ok(g.events.includes('shieldBreak'));

  assert.equal(killPlayer(g, 'flipper'), true);
  assert.ok(!g.player.alive);
  assert.equal(g.player.deathCause, 'flipper');
  assert.ok(g.events.includes('playerDeath'));
});

test('killing an already dead player is a no-op', () => {
  const g = mkGame(1);
  killPlayer(g, 'flipper');
  const before = g.events.length;
  assert.equal(killPlayer(g, 'spike'), false);
  assert.equal(g.events.length, before);
  assert.equal(g.player.deathCause, 'flipper');
});

test('placePlayer resets the whole claw, including a warp in progress', () => {
  const g = mkGame(1);
  g.player.depth = 0.7;
  g.player.alive = false;
  g.player.cooldown = 5;
  placePlayer(g, 2);
  assert.deepEqual(
    { ...g.player },
    {
      lanePos: 2, lane: 2, cooldown: 0, alive: true, deathCause: null, depth: 0,
      captor: null, exploded: false,
    },
  );
});

test('a run starts the claw somewhere on the well', () => {
  const g = createGame('rookie', 5);
  startLevel(g, 1, true);
  setPhase(g, 'playing');
  assert.ok(g.player.lane >= 0 && g.player.lane < g.well.lanes);
  assert.ok(g.player.alive);
});
