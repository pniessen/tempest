// powerups.js — capsules and the power-up they carry. Pure logic.
//
// Mod layer, not arcade: the original has exactly one special weapon and no
// pickups. Capsules are ejected by tankers and ride the tube up to the rim,
// where you have to be standing in the right lane to take one. That is the
// tension the whole feature exists for — a capsule always surfaces in the
// lane you were not defending.

export const POWERUP_TIME = 12; // seconds a timed power-up lasts
export const CAPSULE_SPEED = 0.34; // depth units per second, toward the rim
/** How far off the capsule's lane you can be and still catch it. */
export const CATCH_LANES = 1;

/**
 * Timed effects, and what reads them:
 *   rapid   player.js   — shorter cooldown, higher on-screen shot limit
 *   spread  player.js   — a shot down each neighbouring lane as well
 *   shield  player.js   — absorbs exactly one death, then breaks
 *   slow    enemies.js  — everything in the tube moves at 55%
 * `zap` is instant instead: it refills the superzapper and is never held.
 */
export const TIMED_TYPES = ['rapid', 'spread', 'shield', 'slow'];
export const POWERUP_TYPES = [...TIMED_TYPES, 'zap'];

export const SLOW_FACTOR = 0.55;

/** Drop table. Shield is rarer than the rest; it is worth a whole life. */
const DROP_TABLE = [
  { type: 'rapid', weight: 26 },
  { type: 'spread', weight: 24 },
  { type: 'zap', weight: 22 },
  { type: 'slow', weight: 18 },
  { type: 'shield', weight: 12 },
];

export function rollCapsuleType(rng) {
  let total = 0;
  for (const e of DROP_TABLE) total += e.weight;
  let r = rng() * total;
  for (const e of DROP_TABLE) {
    if (r < e.weight) return e.type;
    r -= e.weight;
  }
  return DROP_TABLE[DROP_TABLE.length - 1].type;
}

export function spawnCapsule(game, lane, depth, type) {
  game.capsules.push({ lane, depth: Math.min(1, Math.max(0, depth)), type });
  game.events.push('capsuleDrop');
}

/**
 * Ride capsules up the tube. One that reaches the rim uncollected is gone —
 * no bouncing, no second pass. Returns the types collected this step.
 */
export function updateCapsules(game, dt) {
  const collected = [];
  const p = game.player;
  for (let i = game.capsules.length - 1; i >= 0; i--) {
    const c = game.capsules[i];
    c.depth -= CAPSULE_SPEED * dt;
    if (c.depth > 0) continue;

    game.capsules.splice(i, 1);
    const n = game.well.lanes;
    let d = c.lane - p.lane;
    if (game.well.closed) {
      d = ((d % n) + n) % n;
      if (d > n / 2) d -= n;
    }
    if (p.alive && Math.abs(d) <= CATCH_LANES) {
      collected.push(c.type);
      applyPowerup(game, c.type);
      game.fx.push({ kind: 'pickup', u: c.lane + 0.5, depth: 0 });
    } else {
      game.events.push('capsuleMissed');
    }
  }
  return collected;
}

/**
 * Take a power-up. Timed types replace whatever was held rather than
 * stacking — two at once would need a second HUD slot and a rule for which
 * one shield-breaks first, and the game is busy enough.
 */
export function applyPowerup(game, type) {
  game.events.push('powerup');
  if (type === 'zap') {
    game.zapCharges += 1;
    return;
  }
  game.powerup = { type, remaining: POWERUP_TIME };
}

export function updatePowerup(game, dt) {
  if (!game.powerup) return;
  // The shield is a charge, not a clock: it lasts until something kills you.
  // player.js clears it on the hit it absorbs.
  if (game.powerup.type === 'shield') return;
  game.powerup.remaining -= dt;
  if (game.powerup.remaining <= 0) {
    game.powerup = null;
    game.events.push('powerupEnd');
  }
}

/** Speed multiplier everything in the tube is subject to. */
export function timeScale(game) {
  return game.powerup?.type === 'slow' ? SLOW_FACTOR : 1;
}

export function clearCapsules(game) {
  game.capsules.length = 0;
}
