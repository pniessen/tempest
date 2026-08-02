// player.js — the blaster (the claw at the rim): movement, firing, death.
// Pure logic: no DOM/canvas/audio imports, Node-testable.
//
// Presentation is signalled only through game.events (audio) and game.fx
// (visuals). This module never draws and never reads a key event; it reads
// the same input snapshot the rest of the sim does.

import { wrapLanePos, wrapLane } from './geometry.js';

/** Lanes per second while a direction is held. */
export const LANE_SPEED = 9.5;
export const FIRE_COOLDOWN = 0.11;
export const RAPID_COOLDOWN = 0.055;
export const MAX_SHOTS = 6;
export const RAPID_SHOTS = 10;
/** Depth units per second. A shot crosses the whole tube in just over half a second. */
export const SHOT_SPEED = 1.9;
/** Superzapper charges handed out at the start of every wave. */
export const ZAP_CHARGES = 2;

export function createPlayer() {
  return {
    // The analog accumulator. The claw itself renders and collides SNAPPED to
    // `lane` — the arcade spinner is continuous but the blaster is not, and a
    // claw drawn halfway across a boundary would be lying about which lane it
    // can be killed in.
    lanePos: 0,
    lane: 0,
    cooldown: 0,
    alive: true,
    deathCause: null,
    // Warp depth. 0 for all of normal play; the warp phase drives it to 1,
    // and so does a flipper capture (see killPlayer).
    depth: 0,
    /** Enemy id of the flipper dragging the claw down the tube, if any. */
    captor: null,
    /** Set once the drag has ended in the explosion, so it only fires once. */
    exploded: false,
  };
}

/** Put the claw at a fixed lane (wave start, respawn). */
export function placePlayer(game, lane) {
  const p = game.player;
  p.lanePos = wrapLane(game.well, lane);
  p.lane = p.lanePos;
  p.depth = 0;
  p.cooldown = 0;
  p.alive = true;
  p.deathCause = null;
  p.captor = null;
  p.exploded = false;
}

/** Signed spin from the input snapshot: -1, 0 or +1. */
export function spinFrom(input) {
  return (input.state.right ? 1 : 0) - (input.state.left ? 1 : 0);
}

/**
 * Move the claw. Split out from updatePlayer because the warp phase moves the
 * claw too — dodging spikes on the way down is the whole of that phase — but
 * must not let you fire while you do it.
 */
export function movePlayer(game, input, dt) {
  const p = game.player;
  const spin = spinFrom(input);
  if (spin !== 0) {
    p.lanePos = wrapLanePos(game.well, p.lanePos + spin * LANE_SPEED * dt);
    const lane = wrapLane(game.well, p.lanePos);
    if (lane !== p.lane) {
      p.lane = lane;
      game.events.push('move');
    }
  }
}

export function updatePlayer(game, input, dt) {
  const p = game.player;
  if (!p.alive) return;
  movePlayer(game, input, dt);

  if (p.cooldown > 0) p.cooldown = Math.max(0, p.cooldown - dt);
  if (input.state.fire) fire(game);
}

export function shotLimit(game) {
  return game.powerup?.type === 'rapid' ? RAPID_SHOTS : MAX_SHOTS;
}

function cooldownFor(game) {
  return game.powerup?.type === 'rapid' ? RAPID_COOLDOWN : FIRE_COOLDOWN;
}

/**
 * Fire down the current lane. Returns the number of shots created — 0 when on
 * cooldown or at the on-screen limit.
 *
 * The spread power-up adds a shot down each neighbouring lane. On an open well
 * the neighbours off the end are simply not created rather than clamped onto
 * the player's own lane, which would stack three shots in one place.
 */
export function fire(game) {
  const p = game.player;
  if (!p.alive || p.cooldown > 0) return 0;
  if (game.shots.length >= shotLimit(game)) return 0;

  const lanes = [p.lane];
  if (game.powerup?.type === 'spread') {
    const n = game.well.lanes;
    for (const d of [-1, 1]) {
      const raw = p.lane + d;
      if (game.well.closed) lanes.push(((raw % n) + n) % n);
      else if (raw >= 0 && raw < n) lanes.push(raw);
    }
  }

  // No "is this lane blocked at the rim" guard here. MAX_SPIKE is below 1 on
  // purpose, so a spike can never reach depth 0 — and it must not be able to,
  // because a lane you cannot fire into is a lane you cannot clear, and a
  // maxed spike in front of you would be an unrecoverable soft-lock. A guard
  // for that state was here and was unreachable; the state cannot happen.
  let made = 0;
  for (const lane of lanes) {
    if (game.shots.length >= shotLimit(game)) break;
    game.shots.push({ lane, depth: 0, vd: SHOT_SPEED });
    made += 1;
  }
  if (made > 0) {
    p.cooldown = cooldownFor(game);
    game.events.push('fire');
  }
  return made;
}

/**
 * Kill the player, unless a shield eats it. Returns true if the player
 * actually died — callers use that to decide whether to change phase.
 *
 * `opts.captor` is a flipper that has seized the claw. The arcade's most
 * recognisable death: it does not blow you up where you stand, it drags you
 * the length of the tube first. When there is a captor the explosion is
 * DEFERRED — state.js's updateDying runs the drag and fires it at the end —
 * so the death has a second and a half of something to look at instead of one
 * flipper-sized puff over a silent, empty tube.
 */
export function killPlayer(game, cause, opts = {}) {
  const p = game.player;
  if (!p.alive) return false;
  if (game.powerup?.type === 'shield') {
    game.powerup = null;
    game.events.push('shieldBreak');
    game.fx.push({ kind: 'shield', u: p.lane + 0.5, depth: p.depth });
    return false;
  }
  p.alive = false;
  p.deathCause = cause;
  p.captor = opts.captor?.id ?? null;
  p.exploded = false;
  if (p.captor !== null) {
    game.events.push('captured');
  } else {
    explodePlayer(game);
  }
  return true;
}

/** The explosion itself. Immediate for most deaths, deferred for a capture. */
export function explodePlayer(game) {
  const p = game.player;
  if (p.exploded) return;
  p.exploded = true;
  game.events.push('playerDeath');
  game.fx.push({ kind: 'playerBoom', u: p.lane + 0.5, depth: p.depth });
}
