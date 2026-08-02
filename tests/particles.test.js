import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createParticles, emit, updateParticles, fade, clearParticles, MAX_PARTICLES,
} from '../js/particles.js';

const DT = 1 / 60;

test('a burst emits particles at the point it was fired from', () => {
  const p = createParticles(1);
  const n = emit(p, 'boom', 4.5, 0.6, '#fff');
  assert.ok(n > 0);
  assert.equal(p.items.length, n);
  for (const q of p.items) {
    assert.equal(q.u, 4.5);
    assert.equal(q.depth, 0.6);
    assert.equal(q.color, '#fff');
    assert.ok(q.life > 0 && q.life === q.ttl);
  }
});

test('an unknown burst kind is ignored rather than thrown', () => {
  const p = createParticles(1);
  assert.equal(emit(p, 'not-a-burst', 0, 0, '#fff'), 0);
  assert.equal(p.items.length, 0);
});

test('the pool is capped', () => {
  const p = createParticles(1);
  for (let i = 0; i < 200; i++) emit(p, 'bossDown', 1, 0.5, '#fff');
  assert.equal(p.items.length, MAX_PARTICLES);
});

test('particles age out and are removed', () => {
  const p = createParticles(1);
  emit(p, 'spark', 1, 0.5, '#fff');
  for (let i = 0; i < Math.round(2 / DT); i++) updateParticles(p, DT);
  assert.equal(p.items.length, 0);
});

test('particles stay inside the tube instead of escaping it', () => {
  const p = createParticles(7);
  emit(p, 'bossDown', 2, 0.02, '#fff');
  emit(p, 'bossDown', 2, 0.98, '#fff');
  for (let i = 0; i < Math.round(1.2 / DT); i++) {
    updateParticles(p, DT);
    for (const q of p.items) {
      assert.ok(q.depth >= 0 && q.depth <= 1, `depth ${q.depth} left the tube`);
    }
  }
});

test('drag settles a burst instead of letting it fly forever', () => {
  const p = createParticles(3);
  emit(p, 'boom', 5, 0.5, '#fff');
  const speed0 = Math.max(...p.items.map(q => Math.abs(q.du)));
  for (let i = 0; i < 15; i++) updateParticles(p, DT);
  const speed1 = Math.max(...p.items.map(q => Math.abs(q.du)));
  assert.ok(speed1 < speed0, 'particles should slow down');
});

test('fade runs from 1 to 0 over a particle life', () => {
  const p = createParticles(1);
  emit(p, 'spark', 1, 0.5, '#fff');
  const q = p.items[0];
  assert.ok(Math.abs(fade(q) - 1) < 1e-9);
  q.life = q.ttl / 2;
  assert.ok(Math.abs(fade(q) - 0.5) < 1e-9);
  q.life = -1;
  assert.equal(fade(q), 0);
});

test('the same seed gives the same burst', () => {
  const a = createParticles(42);
  const b = createParticles(42);
  emit(a, 'boom', 1, 0.5, '#fff');
  emit(b, 'boom', 1, 0.5, '#fff');
  assert.deepEqual(a.items, b.items);
});

test('the pool never reaches for Math.random', () => {
  const random = Math.random;
  Math.random = () => { throw new Error('particles.js must use its own seeded rng'); };
  try {
    const p = createParticles(5);
    for (let i = 0; i < 20; i++) {
      emit(p, 'boom', i, 0.5, '#fff');
      updateParticles(p, DT);
    }
    assert.ok(p.items.length > 0);
  } finally {
    Math.random = random;
  }
});

test('clearParticles empties the pool', () => {
  const p = createParticles(1);
  emit(p, 'boom', 1, 0.5, '#fff');
  clearParticles(p);
  assert.equal(p.items.length, 0);
});
