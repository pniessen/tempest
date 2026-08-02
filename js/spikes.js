// spikes.js — the spikes spikers leave behind in the tube. Pure logic.
//
// A spike is one number per lane: its height in depth units, growing from the
// FAR end toward the rim. A lane with height h is blocked from depth 1 back
// up to depth `1 - h`, which is the spike's tip.
//
// Spikes matter twice. During the wave they stop your shots short, so a lane
// with a tall spike is a lane you cannot clear. At the end of the wave you
// fly down the tube, and a spike in the lane you picked is the last thing you
// ever see. They survive your death — that is the point of them.

export const MAX_SPIKE = 0.86;
/** Height a spiker adds per second while retreating. */
export const SPIKE_GROWTH = 0.16;
/** Height a single player shot knocks off the tip. */
export const SPIKE_CHIP = 0.11;
/** Below this a spike is gone; it is also too short to kill you on the warp. */
export const SPIKE_MIN = 0.02;

export function createSpikes(lanes) {
  return new Array(lanes).fill(0);
}

/** Depth of a spike's tip. A lane with no spike "starts" past the far end. */
export function spikeTip(height) {
  return 1 - Math.max(0, height);
}

export function spikeAt(game, lane) {
  return game.spikes[lane] ?? 0;
}

export function growSpike(game, lane, amount) {
  const before = game.spikes[lane] ?? 0;
  const after = Math.min(MAX_SPIKE, before + amount);
  game.spikes[lane] = after;
  return after - before;
}

/**
 * Knock the tip off the spike in `lane`. Returns true if there was one to
 * hit — the caller uses that to decide whether the shot is consumed.
 */
export function chipSpike(game, lane, amount = SPIKE_CHIP) {
  const h = game.spikes[lane] ?? 0;
  if (h < SPIKE_MIN) return false;
  const next = h - amount;
  game.spikes[lane] = next < SPIKE_MIN ? 0 : next;
  game.fx.push({ kind: 'spark', u: lane + 0.5, depth: spikeTip(h) });
  game.events.push('spikeHit');
  return true;
}

/**
 * Does a shot travelling down `lane` stop at `depth`? A shot is blocked once
 * it reaches the spike's tip.
 */
export function blockedBySpike(game, lane, depth) {
  const h = game.spikes[lane] ?? 0;
  return h >= SPIKE_MIN && depth >= spikeTip(h);
}

/** How many lanes still carry a spike worth flying into. */
export function spikesRemaining(game) {
  let n = 0;
  for (const h of game.spikes) if (h >= SPIKE_MIN) n += 1;
  return n;
}

export function clearSpikes(game) {
  game.spikes.fill(0);
}
