import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, DT, countEvents } from './helpers.js';
import { createCombo, comboHit, updateCombo, resetCombo, COMBO_WINDOW, MAX_MULT } from '../js/combo.js';
import { award } from '../js/score.js';

test('a fresh chain is x1', () => {
  assert.deepEqual(createCombo(), { count: 0, mult: 1, timer: 0, best: 1 });
});

test('the multiplier climbs through its thresholds', () => {
  const g = mkGame(1);
  const at = n => {
    const h = mkGame(1);
    for (let i = 0; i < n; i++) comboHit(h);
    return h.combo.mult;
  };
  assert.equal(at(1), 1);
  assert.equal(at(2), 1);
  assert.equal(at(3), 2);
  assert.equal(at(7), 3);
  assert.equal(at(12), 4);
  assert.equal(at(18), 5);
  assert.equal(at(26), 6);
  assert.equal(at(36), 8);
  assert.equal(at(500), MAX_MULT, 'the multiplier is capped');
});

test('comboUp fires on each step up, not on every kill', () => {
  const g = mkGame(1);
  for (let i = 0; i < 8; i++) comboHit(g);
  assert.equal(countEvents(g, 'comboUp'), 2, 'x2 at 3 kills, x3 at 7');
});

test('the chain times out after COMBO_WINDOW and says so', () => {
  const g = mkGame(1);
  for (let i = 0; i < 4; i++) comboHit(g);
  assert.equal(g.combo.mult, 2);
  for (let i = 0; i < Math.round((COMBO_WINDOW + 0.1) / DT); i++) updateCombo(g, DT);
  assert.equal(g.combo.mult, 1);
  assert.equal(g.combo.count, 0);
  assert.equal(countEvents(g, 'comboLost'), 1);
});

test('an idle x1 chain times out silently', () => {
  const g = mkGame(1);
  comboHit(g);
  for (let i = 0; i < Math.round((COMBO_WINDOW + 0.1) / DT); i++) updateCombo(g, DT);
  assert.equal(countEvents(g, 'comboLost'), 0);
});

test('each kill refreshes the window', () => {
  const g = mkGame(1);
  for (let round = 0; round < 6; round++) {
    comboHit(g);
    for (let i = 0; i < Math.round((COMBO_WINDOW * 0.8) / DT); i++) updateCombo(g, DT);
  }
  assert.equal(g.combo.count, 6);
  assert.equal(g.combo.mult, 2);
});

test('updateCombo on a dead chain does nothing and cannot go negative', () => {
  const g = mkGame(1);
  for (let i = 0; i < 200; i++) updateCombo(g, DT);
  assert.equal(g.combo.timer, 0);
  assert.equal(g.combo.mult, 1);
  assert.equal(countEvents(g, 'comboLost'), 0);
});

test('death resets the chain silently but keeps the run best', () => {
  const g = mkGame(1);
  for (let i = 0; i < 12; i++) comboHit(g);
  assert.equal(g.combo.mult, 4);
  const events = g.events.length;
  resetCombo(g);
  assert.equal(g.combo.mult, 1);
  assert.equal(g.combo.count, 0);
  assert.equal(g.combo.timer, 0);
  assert.equal(g.events.length, events, 'a death is not a "chain lost" cue');
  assert.equal(g.combo.best, 4);
});

test('the multiplier applies to points, and end-of-level tallies are exempt', () => {
  const g = mkGame(1);
  for (let i = 0; i < 3; i++) comboHit(g);
  assert.equal(g.combo.mult, 2);
  award(g, 100, 'flipper');
  assert.equal(g.score, 200);
  award(g, 500, 'levelBonus');
  assert.equal(g.score, 700, 'a level bonus must not ride the chain');
  award(g, 100, 'spikeBonus');
  assert.equal(g.score, 800);
});

test('a kill is scored at the multiplier it arrived at, not the one it creates', () => {
  // Two kills held at x1; the third is what pushes to x2, and it must still
  // be paid at x1. Otherwise a chain pays itself a bonus for existing.
  const g = mkGame(1);
  for (let i = 0; i < 2; i++) {
    award(g, 100, 'flipper');
    comboHit(g);
  }
  assert.equal(g.score, 200);
  award(g, 100, 'flipper');
  comboHit(g);
  assert.equal(g.score, 300);
  assert.equal(g.combo.mult, 2);
  award(g, 100, 'flipper');
  assert.equal(g.score, 500);
});
