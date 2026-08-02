// particles.js — the debris pool. Pure logic, Node-testable.
//
// Particles live in TUBE space (u, depth), not screen space, and the renderer
// projects them like everything else. That is not a stylistic choice: the
// well's silhouette changes every level and open wells are not centred on the
// vanishing point, so a spray stored in screen pixels would drift off the
// tube it came out of. Stored as (u, depth) it hugs the surface it was born
// on for free.
//
// The pool carries its own seeded PRNG so the whole visual layer stays
// deterministic and this module never reaches for Math.random.

import { mulberry32 } from './rng.js';

export const MAX_PARTICLES = 320;

/**
 * Burst recipes. `du` is spread along the rim in lane units per second, `dd`
 * along the tube in depth units per second.
 */
const BURSTS = {
  boom: { n: 14, ttl: [0.35, 0.75], du: 2.6, dd: 0.55, size: [1.2, 2.6] },
  spark: { n: 5, ttl: [0.14, 0.3], du: 1.5, dd: 0.3, size: [1, 1.8] },
  bossDown: { n: 34, ttl: [0.5, 1.2], du: 4.5, dd: 0.9, size: [1.5, 3.4] },
  // Your own death. Deliberately larger and longer-lived than `boom`: losing a
  // life should not look like killing a flipper.
  playerBoom: { n: 30, ttl: [0.6, 1.3], du: 3.6, dd: 0.8, size: [1.4, 3.2] },
  bossPhase: { n: 18, ttl: [0.3, 0.7], du: 5.5, dd: 0.25, size: [1.2, 2.4] },
  pickup: { n: 10, ttl: [0.25, 0.5], du: 2.2, dd: 0.4, size: [1, 2] },
  shield: { n: 16, ttl: [0.25, 0.55], du: 3.4, dd: 0.35, size: [1.2, 2.2] },
  warp: { n: 8, ttl: [0.2, 0.45], du: 0.8, dd: 1.2, size: [1, 2] },
};

export function createParticles(seed = 0x5eed) {
  return { items: [], rng: mulberry32(seed) };
}

function range(rng, [lo, hi]) {
  return lo + rng() * (hi - lo);
}

/**
 * Emit a burst. Silently no-ops on an unknown kind — the fx channel is
 * open-ended by design and a new visual event should not be able to throw
 * inside the render loop.
 */
export function emit(pool, kind, u, depth, color) {
  const spec = BURSTS[kind];
  if (!spec) return 0;
  const rng = pool.rng;
  let made = 0;
  for (let i = 0; i < spec.n; i++) {
    if (pool.items.length >= MAX_PARTICLES) break;
    const ttl = range(rng, spec.ttl);
    pool.items.push({
      u,
      depth,
      du: (rng() * 2 - 1) * spec.du,
      dd: (rng() * 2 - 1) * spec.dd,
      life: ttl,
      ttl,
      size: range(rng, spec.size),
      color,
    });
    made += 1;
  }
  return made;
}

/**
 * Age the pool. Particles are clamped into the tube rather than deleted at
 * its ends: debris piling up against the rim is what an explosion in a well
 * actually looks like, and a particle that vanished on contact would read as
 * a rendering glitch.
 */
export function updateParticles(pool, dt) {
  const items = pool.items;
  for (let i = items.length - 1; i >= 0; i--) {
    const p = items[i];
    p.life -= dt;
    if (p.life <= 0) {
      items.splice(i, 1);
      continue;
    }
    p.u += p.du * dt;
    p.depth += p.dd * dt;
    if (p.depth < 0) { p.depth = 0; p.dd *= -0.4; }
    if (p.depth > 1) { p.depth = 1; p.dd *= -0.4; }
    // Drag, so bursts bloom and settle instead of flying off at a constant rate.
    p.du *= 1 - Math.min(1, dt * 2.4);
    p.dd *= 1 - Math.min(1, dt * 2.4);
  }
}

/** 0..1, for the renderer's alpha ramp. */
export function fade(p) {
  return Math.max(0, Math.min(1, p.life / p.ttl));
}

export function clearParticles(pool) {
  pool.items.length = 0;
}
