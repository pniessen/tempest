// Shared test scaffolding. Not named *.test.js on purpose — the suite is run
// with `node --test tests/*.test.js` and this file holds no tests.

import { createGame, startLevel, setPhase, updateGame, DT } from '../js/state.js';
import { laneDelta } from '../js/geometry.js';

export { DT };

/**
 * An input snapshot. `held` is the continuous state, `once` the set of
 * just-pressed actions — the same two-part shape input.js hands the sim.
 */
export function mkInput(held = {}, once = []) {
  return {
    state: {
      left: false, right: false, fire: false, zap: false,
      up: false, down: false, pause: false, start: false,
      ...held,
    },
    pressed: n => once.includes(n),
    endFrame() {},
  };
}

/**
 * A game parked in `playing` on `level`, with the tube emptied of the wave's
 * seed spikers and its spawn budget spent, so a test only ever sees the
 * entities it puts there itself.
 */
export function mkGame(level = 1, seed = 1) {
  const g = createGame('rookie', seed);
  startLevel(g, level, true);
  g.enemies.length = 0;
  g.remaining = 0;
  g.spawnTimer = Infinity;
  setPhase(g, 'playing');
  return g;
}

/** Like mkGame, but leaves the wave's budget and seeded spikers intact. */
export function mkWave(level = 1, seed = 1) {
  const g = createGame('rookie', seed);
  startLevel(g, level, true);
  setPhase(g, 'playing');
  return g;
}

export function step(game, frames = 1, input = mkInput()) {
  for (let i = 0; i < frames; i++) updateGame(game, input, DT, 1);
}

/**
 * An autopilot: walk toward `targetLane()` and hold fire. This is what makes
 * the reachability tests real — they drive the game through the same input
 * surface a player does instead of teleporting shots into hitboxes.
 */
export function chaseInput(game, targetLane, extra = {}) {
  const d = laneDelta(game.well, game.player.lane, targetLane);
  return mkInput({
    left: d < -0.001,
    right: d > 0.001,
    fire: true,
    ...extra,
  });
}

/** Total points logged under `tag`. */
export function scoredFor(game, tag) {
  return game.scoreEvents.filter(e => e.tag === tag).reduce((a, e) => a + e.gained, 0);
}

export function countEvents(game, name) {
  return game.events.filter(e => e === name).length;
}
