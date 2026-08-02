import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame } from './helpers.js';
import {
  createSpikes, spikeTip, spikeAt, growSpike, chipSpike, blockedBySpike,
  spikesRemaining, clearSpikes, MAX_SPIKE, SPIKE_CHIP, SPIKE_MIN,
} from '../js/spikes.js';

test('a fresh well has no spikes', () => {
  const s = createSpikes(16);
  assert.equal(s.length, 16);
  assert.ok(s.every(h => h === 0));
});

test('a spike grows from the far end toward the rim', () => {
  assert.equal(spikeTip(0), 1);
  assert.equal(spikeTip(0.3), 0.7);
  assert.equal(spikeTip(1), 0);
  // A taller spike has a tip closer to the player.
  assert.ok(spikeTip(0.8) < spikeTip(0.2));
});

test('growth is capped at MAX_SPIKE and reports what it actually added', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  assert.ok(Math.abs(growSpike(g, 2, 0.3) - 0.3) < 1e-9);
  assert.ok(Math.abs(spikeAt(g, 2) - 0.3) < 1e-9);
  growSpike(g, 2, 5);
  assert.equal(spikeAt(g, 2), MAX_SPIKE);
  assert.equal(growSpike(g, 2, 1), 0, 'already full');
});

test('a spike blocks a shot from its tip inward, not before', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  g.spikes[3] = 0.4; // tip at 0.6
  assert.ok(!blockedBySpike(g, 3, 0.59));
  assert.ok(blockedBySpike(g, 3, 0.61));
  assert.ok(blockedBySpike(g, 3, 1));
  assert.ok(!blockedBySpike(g, 4, 0.99), 'a clear lane blocks nothing');
});

test('a spike tall enough to reach the rim blocks everything', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  g.spikes[3] = 1;
  assert.ok(blockedBySpike(g, 3, 0));
});

test('chipping shortens the spike and reports the hit', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  g.spikes[1] = 0.5;
  assert.equal(chipSpike(g, 1), true);
  assert.ok(Math.abs(g.spikes[1] - (0.5 - SPIKE_CHIP)) < 1e-9);
  assert.ok(g.events.includes('spikeHit'));
  assert.equal(g.fx.length, 1);
});

test('chipping a lane with nothing in it is a no-op', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  assert.equal(chipSpike(g, 1), false);
  assert.equal(g.events.length, 0);
  assert.equal(g.fx.length, 0);
});

test('a stub below SPIKE_MIN is cleared outright rather than left invisible', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  g.spikes[1] = SPIKE_CHIP + SPIKE_MIN / 2;
  chipSpike(g, 1);
  assert.equal(g.spikes[1], 0, 'a sub-minimum remnant must go to exactly zero');
  assert.equal(chipSpike(g, 1), false);
});

test('spikesRemaining counts only lanes that would actually kill you', () => {
  const g = mkGame(1);
  g.spikes.fill(0);
  assert.equal(spikesRemaining(g), 0);
  g.spikes[0] = 0.5;
  g.spikes[1] = SPIKE_MIN / 2; // too short to matter
  g.spikes[2] = MAX_SPIKE;
  assert.equal(spikesRemaining(g), 2);
});

test('clearSpikes wipes the well', () => {
  const g = mkGame(1);
  g.spikes[0] = 0.5;
  clearSpikes(g);
  assert.equal(spikesRemaining(g), 0);
});
