import test from 'node:test';
import assert from 'node:assert/strict';
import { mkGame, countEvents } from './helpers.js';
import {
  award, checkExtraLife, POINTS, EXTRA_LIFE_EVERY, MAX_LIVES,
  isHighScore, recordScore, loadScores, DEFAULT_SCORES, HIGH_SCORE_SLOTS, INITIALS_LEN,
} from '../js/score.js';

test('award adds points and logs a complete record', () => {
  const g = mkGame(1);
  const gained = award(g, 150, 'flipper');
  assert.equal(gained, 150);
  assert.equal(g.score, 150);
  assert.deepEqual(g.scoreEvents, [
    { tag: 'flipper', base: 150, mult: 1, gained: 150, score: 150 },
  ]);
});

test('every roster entry has a value, and the risky ones pay more', () => {
  for (const t of ['flipper', 'tanker', 'spiker', 'fuseball', 'pulsar']) {
    assert.ok(POINTS[t] > 0, `${t} has no value`);
  }
  assert.ok(POINTS.fuseball > POINTS.flipper, 'the invulnerable one must pay best');
  assert.ok(POINTS.boss > POINTS.bossSegment * 8);
});

test('an extra life is granted on each threshold crossed', () => {
  const g = mkGame(1);
  g.lives = 3;
  award(g, EXTRA_LIFE_EVERY - 1, 'flipper');
  assert.equal(g.lives, 3);
  award(g, 1, 'flipper');
  assert.equal(g.lives, 4);
  assert.equal(countEvents(g, 'extraLife'), 1);
});

test('a single huge award that vaults two thresholds grants two lives', () => {
  // This is why the grant is driven off a counter rather than off
  // score % EXTRA_LIFE_EVERY: an x8 boss kill really can cross two at once.
  const g = mkGame(1);
  g.lives = 1;
  award(g, EXTRA_LIFE_EVERY * 2, 'boss');
  assert.equal(g.lives, 3);
  assert.equal(countEvents(g, 'extraLife'), 2);
});

test('lives are capped, but the thresholds are still consumed', () => {
  const g = mkGame(1);
  g.lives = MAX_LIVES;
  award(g, EXTRA_LIFE_EVERY, 'flipper');
  assert.equal(g.lives, MAX_LIVES);
  assert.equal(g.livesGranted, 1);
  // Dropping to 5 must not immediately re-grant from the same threshold.
  g.lives = MAX_LIVES - 1;
  checkExtraLife(g);
  assert.equal(g.lives, MAX_LIVES - 1);
});

test('the default table is a full, sorted board', () => {
  const list = loadScores();
  assert.equal(list.length, HIGH_SCORE_SLOTS);
  for (let i = 1; i < list.length; i++) {
    assert.ok(list[i - 1].score >= list[i].score, 'table must be sorted');
  }
  assert.ok(list.every(e => e.initials.length === INITIALS_LEN));
});

test('isHighScore compares against the bottom of the table', () => {
  const list = DEFAULT_SCORES.map(e => ({ ...e }));
  const worst = list[list.length - 1].score;
  assert.ok(isHighScore(worst + 1, list));
  assert.ok(!isHighScore(worst, list));
  assert.ok(!isHighScore(0, list));
  assert.ok(!isHighScore(-5, list));
  assert.ok(isHighScore(1, []), 'an empty table takes anything above zero');
});

test('recordScore inserts in order and keeps the table at its size', () => {
  const list = DEFAULT_SCORES.map(e => ({ ...e }));
  const next = recordScore('ZZZ', 999999, 42, list);
  assert.equal(next.length, HIGH_SCORE_SLOTS);
  assert.equal(next[0].initials, 'ZZZ');
  assert.equal(next[0].score, 999999);
  assert.equal(next[0].level, 42);
});

test('initials are sanitised rather than trusted', () => {
  const cases = [
    ['ab', 'AB '],
    ['abcdef', 'ABC'],
    ['<script>', 'SCR'],
    ['', '   '],
    ['a1b', 'AB '],
  ];
  for (const [input, want] of cases) {
    const next = recordScore(input, 500000, 1, []);
    assert.equal(next[0].initials, want, `input ${JSON.stringify(input)}`);
  }
});

test('a nonsense entry cannot corrupt the table', () => {
  const next = recordScore('AAA', Number.NaN, -3, []);
  assert.equal(next[0].score, 0);
  assert.equal(next[0].level, 1);
});

test('loadScores survives a hostile localStorage', () => {
  const original = globalThis.localStorage;
  const cases = ['not json', '{}', '[]', '[{"score":"x"}]', 'null'];
  try {
    for (const raw of cases) {
      globalThis.localStorage = { getItem: () => raw, setItem() {} };
      const list = loadScores();
      assert.ok(Array.isArray(list) && list.length > 0, `raw ${raw}`);
      assert.ok(list.every(e => Number.isFinite(e.score)));
    }
    // A storage that throws on access — Safari private mode.
    globalThis.localStorage = {
      get getItem() { throw new Error('denied'); },
    };
    assert.equal(loadScores().length, HIGH_SCORE_SLOTS);
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('a partly valid stored table keeps the good rows', () => {
  const original = globalThis.localStorage;
  try {
    globalThis.localStorage = {
      getItem: () => JSON.stringify([
        { initials: 'AAA', score: 100, level: 1 },
        { initials: 'BBB', score: 'nope', level: 1 },
        { initials: 'CCC', score: 300, level: 2 },
      ]),
      setItem() {},
    };
    const list = loadScores();
    assert.equal(list.length, 2);
    assert.equal(list[0].initials, 'CCC');
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('saving never throws, even when storage refuses', () => {
  const original = globalThis.localStorage;
  try {
    globalThis.localStorage = {
      getItem: () => null,
      setItem() { throw new Error('quota'); },
    };
    assert.doesNotThrow(() => recordScore('AAA', 100, 1, []));
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});
