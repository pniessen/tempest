// combo.js — the chain multiplier. Pure logic, Node-testable.
//
// Kill things quickly and the multiplier climbs; stop for COMBO_WINDOW
// seconds and it falls back to x1. score.js applies `game.combo.mult`, which
// is the only thing the rest of the game reads out of here.
//
// DESIGN NOTE. The sibling project inferred combo actions by scanning the
// event log with cursors, and shipped two bugs doing it — double counting on
// a multi-tick frame, and posthumous kills building combo after death. This
// version has no cursors and no inference: the kill sites call comboHit()
// directly, exactly once, and phases that must not build combo simply never
// call it. There is nothing to keep in sync.

export const COMBO_WINDOW = 2.4; // seconds a chain survives with no new kill

/** [kills needed, multiplier], checked highest-first. */
const THRESHOLDS = [
  [36, 8],
  [26, 6],
  [18, 5],
  [12, 4],
  [7, 3],
  [3, 2],
];

export const MAX_MULT = THRESHOLDS[0][1];

function multFor(count) {
  for (const [min, mult] of THRESHOLDS) {
    if (count >= min) return mult;
  }
  return 1;
}

export function createCombo() {
  return { count: 0, mult: 1, timer: 0, best: 1 };
}

/**
 * One link in the chain. Call this once per kill, from the kill site, AFTER
 * award() has run for that kill — a kill is scored at the multiplier it
 * arrived at, never at the one it creates. That ordering is what stops a
 * chain from paying itself a bonus for existing.
 *
 * Emits 'comboUp' only when the multiplier actually steps up, not on every
 * kill once a threshold is held.
 */
export function comboHit(game) {
  const c = game.combo;
  c.count += 1;
  c.timer = COMBO_WINDOW;
  const next = multFor(c.count);
  if (next > c.mult) {
    c.mult = next;
    c.best = Math.max(c.best, next);
    game.events.push('comboUp');
  }
}

/**
 * Tick the window down. Emits 'comboLost' only if the multiplier had actually
 * been raised — an idle x1 chain times out silently.
 */
export function updateCombo(game, dt) {
  const c = game.combo;
  if (c.timer <= 0) return;
  c.timer -= dt;
  if (c.timer > 0) return;
  const wasBoosted = c.mult > 1;
  c.count = 0;
  c.mult = 1;
  c.timer = 0;
  if (wasBoosted) game.events.push('comboLost');
}

/**
 * Death reset: silent, because dying is not a "chain lost" cue — the player
 * has quite enough feedback already. Keeps `best` for the end-of-run stats.
 */
export function resetCombo(game) {
  const c = game.combo;
  c.count = 0;
  c.mult = 1;
  c.timer = 0;
}
