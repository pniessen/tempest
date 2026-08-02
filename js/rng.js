// rng.js — deterministic seeded PRNG. Pure logic: no DOM/canvas/audio
// imports, Node-testable in isolation. Every random decision the simulation
// makes goes through one of these so a given seed always replays the same
// wave: see the "entropy boundary" note in docs/BUILD-LOG.md.

// Standard mulberry32 32-bit PRNG. Returns a function that produces floats
// in [0, 1) on each call, deterministic for a given seed.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [0, n). */
export function randInt(rng, n) {
  return Math.floor(rng() * n) % Math.max(1, n);
}

/** Uniform float in [lo, hi). */
export function randRange(rng, lo, hi) {
  return lo + rng() * (hi - lo);
}

/**
 * Weighted pick from `[{weight, ...}]`. Returns the entry, or null for an
 * empty/zero-weight table. Deterministic for a given rng stream.
 */
export function weightedPick(rng, table) {
  let total = 0;
  for (const e of table) total += e.weight > 0 ? e.weight : 0;
  if (total <= 0) return null;
  let r = rng() * total;
  for (const e of table) {
    const w = e.weight > 0 ? e.weight : 0;
    if (r < w) return e;
    r -= w;
  }
  return table[table.length - 1];
}
